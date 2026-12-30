import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {api} from '../api.mjs';
import {verifier} from '../session.mjs';
import {check} from '../errors.mjs';
import {client} from './transport.mjs';
import {transport,listenLocal,closeLocal} from '../http.mjs';
import {cpSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {openStore} from '../store.mjs';
import {Draft} from '../save.mjs';

test('无构建依赖初始化，停服恢复后旧会话不能读写私稿或图片',async t=>{
  // Linux 私有内存目录。初始化拒绝任何带 .git 的祖先，开发机的 /tmp 下也可能存在该标记。
  const dir=mkdtempSync('/dev/shm/author-reset-');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const cwd=join(dir,'source');
  for(const name of ['server','api','session','store','tree','text','assets','image-name','http','errors']){
    cpSync(new URL('../'+name+'.mjs',import.meta.url),join(cwd,'authoring',name+'.mjs'));
  }
  for(const name of ['frontmatter','json']){
    cpSync(new URL('../../scripts/content/'+name+'.mjs',import.meta.url),join(cwd,'scripts/content',name+'.mjs'));
  }
  const home=join(dir,'private');
  const initial=randomUUID(),replacement=randomUUID();
  function local(command,input){
    const r=spawnSync(process.execPath,['authoring/server.mjs',command,home],{cwd,input});
    assert.equal(r.status,0);
    assert.equal(r.stdout.length+r.stderr.length,0);
  }
  let store,handle;
  const origin='https://localhost';
  const headers={host:'localhost',origin,'content-type':'application/json'};
  function start(){
    const account=JSON.parse(readFileSync(join(home,'account.json')));
    store=openStore(join(home,'drafts.sqlite'),[{id:'p',title:'合成项目'},{id:'q',title:'对照'}]);
    handle=api({origin,account,storage:store.request});
  }
  t.after(()=>store?.close());
  async function call(url,method='GET',data={},extra={}){
    const bytes=Buffer.isBuffer(data)?data:Buffer.from(JSON.stringify(data));
    const result=await handle({method,url:'/api/v1'+url,bytes,headers:{...headers,'idempotency-key':randomUUID(),...extra}});
    assert.equal(result.headers['cache-control'],'no-store');
    if(result.status>=400)assert.deepEqual(Object.keys(result.body).sort(),['code','traceId']);
    if(result.status>=400)assert.equal(result.body.traceId,result.headers['x-request-id']);
    return result;
  }
  async function login(password){
    const r=await call('/session','POST',{password});
    assert.equal(r.status,200);
    headers.cookie=r.headers['set-cookie'].split(';')[0];
    headers['x-csrf-token']=r.body.csrf;
  }
  local('init',initial);start();await login(initial);
  const tree='/projects/p/tree';
  const created=await call(tree,'POST',{op:'create',title:'合成文章',parentId:null,beforeId:null},
    {'if-match':(await call(tree)).headers.etag});
  assert.equal(created.status,201);
  const doc='/projects/p/docs/'+created.body.nodeId;
  const image=Buffer.from('47494638396101000100800000000000ffffff2c00000000010001000002024401003b','hex');
  const upload=await call(doc+'/assets','POST',image,{'content-type':'image/gif','x-file-name':'a.gif','x-file-size':String(image.length)});
  const link=doc+'/assets/'+upload.body.assetId;
  const payload={source:'合成稿',sourceName:null,assets:{'a.gif':upload.body.assetId}};
  const change={'if-match':(await call(doc)).headers.etag,'idempotency-key':randomUUID()};
  const saved=await call(doc,'PUT',payload,change);
  assert.equal(saved.headers['idempotency-key'],change['idempotency-key']);
  assert.deepEqual((await call(doc,'PUT',payload,change)).body,saved.body);
  assert.equal(saved.body.rev,2);
  assert.deepEqual((await call(link)).body,image);
  assert.equal((await call(link.replace('/p/','/q/'))).status,404);
  store.close();store=null;handle=null;
  local('reset',replacement);start();
  for(const path of ['/session',doc,link])assert.equal((await call(path)).status,401);
  assert.equal((await call(doc,'PUT',{...payload,source:'拒绝'}, {'if-match':saved.body.nextMatch})).status,401);
  assert.equal((await call('/session','POST',{password:initial})).status,401);
  await login(replacement);
  assert.equal((await call(doc)).body.source,payload.source);
  assert.equal((await call(doc+'/history')).body.length,2);
  assert.deepEqual((await call(link)).body,image);
});

test('退出时冻结未送达缓冲，旧回执不触发下一次写入',async()=>{
  const flight=Promise.withResolvers();
  const calls=[];
  const draft=new Draft({nodeId:'n',rev:18,source:'甲'},'"v18"',sent=>{
    calls.push(sent);
    return calls.length===1?flight.promise:{nodeId:'n',rev:20,changed:true,nextMatch:'"v20"'};
  },()=>{});
  draft.edit({source:'乙'});
  const first=draft.flush();
  await Promise.resolve();
  draft.edit({source:'丙'});
  draft.pause();
  flight.resolve({nodeId:'n',rev:19,changed:true,nextMatch:'"v19"'});
  await first;
  assert.equal(calls.length,1);
  assert.equal(draft.value.source,'丙');
  draft.resume();
  await draft.flush();
  assert.equal(calls.length,2);
  assert.equal(calls[1].tag,'"v19"');
});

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
