import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {api} from '../api.mjs';
import {verifier} from '../session.mjs';
import {check} from '../errors.mjs';
import {client} from './transport.mjs';
import {transport,listenLocal,closeLocal} from '../http.mjs';

test('会话、来源、归属和登出均在取图前核对', async () => {
  const password = randomUUID();
  const origin = 'https://localhost';
  let now = 0, reads = 0;
  const handle = api({origin, clock:()=>now, account:await verifier(password), storage:({url})=>{
    check(url === '/api/v1/projects/x/docs/y/assets/a', 404, 'NOT_FOUND');
    reads++;
    return {body:Buffer.from([1])};
  }});
  const headers = {host:'localhost',origin,'content-type':'application/json'};
  const session = '/api/v1/session';
  const url = '/api/v1/projects/x/docs/y/assets/a';
  const req = (url,method='GET',h={},data={})=>handle({url,method,headers:{...headers,...h},bytes:Buffer.from(JSON.stringify(data))});
  assert.equal((await req(url)).status,401);
  assert.equal((await req(session,'POST',{origin:'https://example.invalid'},{password})).status,403);
  assert.equal((await req(session,'POST',{}, {password:randomUUID()})).status,401);
  async function login(){
    const r=await req(session,'POST',{}, {password});
    assert.equal(r.status,200);
    assert.match(r.headers['set-cookie'],/Secure; HttpOnly; SameSite=Strict/);
    headers.cookie=r.headers['set-cookie'].split(';')[0];
    headers['x-csrf-token']=r.body.csrf;
  }
  await login();
  const old = headers.cookie;
  await login();
  assert.equal((await req(url,'GET',{cookie:old})).status,401);
  const image=await req(url);
  assert.equal(image.headers['cache-control'],'no-store');
  assert.deepEqual(image.body,Buffer.from([1]));
  assert.equal((await req(url.replace('/x/', '/z/'))).status,404);
  assert.equal((await req(session,'DELETE',{'x-csrf-token':''})).status,403);
  assert.equal((await req(session,'DELETE')).status,204);
  assert.equal((await req(url)).status,401);
  await login();
  now+=43199000;
  assert.equal((await req(session)).status,200);
  now+=1000;
  assert.equal((await req(url)).status,401);
  assert.equal(reads,1);
});

test('HTTP 入口不接受伪造归属、重复键或不完整写请求，限流不回显输入', async t => {
  const origin='http://localhost';
  const password=randomUUID();
  const server=transport({origin,dispatch:api({origin,account:await verifier(password),storage:()=>({body:[]})})});
  t.after(()=>closeLocal(server));
  const request=client((await listenLocal(server,0)).port);
  const send=payload=>request({url:'/api/v1/session',method:'POST',headers:{origin,'content-type':'application/json'},payload});
  assert.equal((await send('{"a":1,"a":2}')).statusCode,400);
  assert.equal((await send(JSON.stringify({password,actor:'author'}))).statusCode,400);
  const ok=await send(JSON.stringify({password}));
  assert.equal(ok.statusCode,200);
  assert.equal((await request({url:'/api/v1/projects',
    headers:{cookie:ok.headers['set-cookie'][0].split(';')[0]}
  })).statusCode,200);
  for(let n=0;n<6;n++){
    const response=await send(JSON.stringify({password:'x'}));
    assert.equal(response.statusCode,n===5?429:401);
    const error=await response.json();
    assert.deepEqual(Object.keys(error).sort(),['code','traceId']);
    assert.equal(response.headers['x-request-id'],error.traceId);
  }
});
