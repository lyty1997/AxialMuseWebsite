import {randomBytes, scrypt, timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {check} from './errors.mjs';

const derive = promisify(scrypt);
const random = () => randomBytes(32).toString('base64url');
const hour = 3600000;
export const cookieName = '__Host-author';
export const cookie = id => `${cookieName}=${id}; Path=/; Secure; HttpOnly; SameSite=Strict${id ? '' : '; Max-Age=0'}`;

function hash(value, salt) {
  check(typeof value === 'string' && value.length >= 12 && value.length <= 256, 401, 'LOGIN_FAILED');
  return derive(value, salt, 64, {N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024});
}

// 只能由本机初始化入口调用。重设时先停服务，旧进程的内存会话随之销毁。
export async function verifier(value) {
  const salt = random();
  return {salt, hash: (await hash(value, salt)).toString('hex')};
}

export function sessions(account, clock = Date.now) {
  const active = new Map();
  let busy = false;
  let failures = [];
  function lookup(id,touch=true) {
    const now = clock();
    for (const [key, s] of active) {
      if (now - s.last >= 12 * hour || now - s.start >= 168 * hour) active.delete(key);
    }
    const s = active.get(id);
    check(s, 401, 'SESSION_REQUIRED');
    if(touch) s.last = now;
    return s;
  }
  return {
    async login(value, old) {
      const now = clock();
      failures = failures.filter(time => now - time < 60000);
      check(!busy && failures.length < 5, 429, 'LOGIN_LIMIT');
      busy = true;
      try {
        failures.push(now);
        const actual = await hash(value, account.salt);
        check(timingSafeEqual(actual, Buffer.from(account.hash, 'hex')), 401, 'LOGIN_FAILED');
        failures = [];
        active.delete(old);
        const id = random();
        const csrf = random();
        active.set(id, {csrf, start: now, last: now});
        return {id, csrf};
      } finally {
        busy = false;
      }
    },
    lookup,
    logout(id) { active.delete(id); }
  };
}
