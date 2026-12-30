import {randomUUID} from 'node:crypto';
import {decodeJsonDocument} from '../scripts/content/json.mjs';
import {RequestError, check, fields} from './errors.mjs';
import {sessions, cookie, cookieName} from './session.mjs';
import {prepareImage} from './assets.mjs';
import {decodeFrontMatter} from '../scripts/content/frontmatter.mjs';
import {splitSource} from './text.mjs';

export function api({origin, account, clock, storage}) {
  const host = new URL(origin).host;
  const auth = sessions(account, clock);
  return async function handle({method, url, headers, bytes = Buffer.alloc(0)}) {
    const traceId = randomUUID();
    const out = {'cache-control':'no-store', 'x-request-id':traceId,
      'x-content-type-options':'nosniff', 'content-security-policy':"default-src 'none'; sandbox",
      'cross-origin-resource-policy':'same-origin'};
    const reply = (status, body, extra) => ({status, body, headers:{...out, ...extra}});
    try {
      const write = method !== 'GET';
      check(headers.host === host && (!headers.origin || headers.origin === origin)
        && (!write || headers.origin === origin), 403, 'ORIGIN_DENIED');
      const id = headers.cookie?.split(/;\s*/).find(x => x.startsWith(cookieName+'='))?.slice(cookieName.length+1);
      const session = url === '/api/v1/session';
      const login = session && method === 'POST';
      const user = login ? null : auth.lookup(id,!session);
      if (write && !login) check(headers['x-csrf-token'] === user.csrf, 403, 'CSRF_REQUIRED');
      let input,image;
      if (method==='POST' && url.endsWith('/assets')) {
        image=prepareImage(headers,bytes);
        input={name:image.name,digest:image.digest};
      } else if (write && method !== 'DELETE') {
        check(/^application\/json(?:;\s*charset=utf-8)?$/i.test(headers['content-type']), 415, 'JSON_REQUIRED');
        check(bytes.length <= 1024 * 1024, 413, 'REQUEST_LIMIT');
        try { input = decodeJsonDocument({bytes, sourcePath:'request.json'}); }
        catch { throw new RequestError(400, 'INVALID_JSON'); }
      }
      if (login) {
        fields(input, ['password']);
        const result = await auth.login(input.password, id);
        return reply(200, {csrf: result.csrf}, {'set-cookie':cookie(result.id)});
      }
      if (session && !write) return reply(200, {csrf:user.csrf});
      if (session && method === 'DELETE') {
        auth.logout(id);
        return reply(204, undefined, {'set-cookie':cookie('')});
      }
      check(url.startsWith('/api/v1/projects'), 404, 'NOT_FOUND');
      let metadata;
      if(method==='PUT' && typeof input?.source==='string' && splitSource(input.source)?.header) {
        try {
          metadata=(await decodeFrontMatter({fileContent:input.source,filePath:'draft.md',sourcePath:'draft.md'})).frontMatter;
        } catch(e) {
          if(!['CONTENT_FRONTMATTER_PARSE','CONTENT_FRONTMATTER_SHAPE'].includes(e.code))throw e;
          // 尚未写完的卷首允许保留为私稿，不以原文字段替换数据库身份。
          metadata=null;
        }
      }
      const result = await storage({method, url, headers, input, image, metadata, actor:'author', checkSession:()=>auth.lookup(id)});
      auth.lookup(id);
      return reply(result.status ?? 200, result.body, method==='PUT'
        ? {...result.headers,'idempotency-key':headers['idempotency-key']} : result.headers);
    } catch (e) {
      if (e instanceof RequestError) return reply(e.status, {...e.body, traceId});
      return reply(503, {code:'SERVICE_UNAVAILABLE', traceId});
    }
  };
}
