import test from 'node:test';
import assert from 'node:assert/strict';
import {request as http} from 'node:http';
import {once} from 'node:events';
import {transport,listenLocal,closeLocal} from '../http.mjs';
import {client} from './transport.mjs';

const origin='http://localhost';
const MiB=1024*1024;

async function start(t,dispatch){
  const server=transport({origin,dispatch});
  t.after(()=>closeLocal(server));
  const {port}=await listenLocal(server,0);
  return {server,port,request:client(port)};
}

function failure(response,status,code){
  assert.equal(response.statusCode,status);
  assert.equal(response.headers['cache-control'],'no-store');
  assert.match(response.headers['x-request-id'],/^[0-9a-f-]{36}$/);
  assert.deepEqual(response.json(),{code,traceId:response.headers['x-request-id']});
}

test('HTTP 只接收预定来源和方法，拒绝重复条件，异常不回显',async t=>{
  assert.throws(()=>transport({origin:'https://localhost'}),/协议/);
  assert.throws(()=>transport({origin:'http://example.invalid'}),/协议/);
  let called=0;
  const {request}=await start(t,()=>{called++;throw Error('内部异常');});
  const send=(headers,method='POST')=>request({method,headers,url:'/api/v1/session'});
  failure(await send({host:'other.invalid',origin}),403,'ORIGIN_DENIED');
  failure(await send({origin:'https://example.invalid'}),403,'ORIGIN_DENIED');
  failure(await send({}),403,'ORIGIN_DENIED');
  failure(await send({origin},'PATCH'),404,'NOT_FOUND');
  failure(await send({origin,'if-match':['"1"','"2"']}),400,'INVALID_HEADERS');
  assert.equal(called,0);
  failure(await send({origin}),503,'UNAVAILABLE');
  assert.equal(called,1);
});

test('声明过大、分块越界和中断均不分发，恰好达到上限的内容逐字节传递',async t=>{
  const received=[];
  const {port,request}=await start(t,({bytes})=>{
    received.push(bytes);
    return {status:204};
  });
  const path='/api/v1/projects/p/docs/d';
  for(const [url,limit] of [[path,MiB],[path+'/assets',8*MiB]]){
    const body=Buffer.alloc(limit,113);
    const fixed=await request({method:'POST',url,headers:{origin},payload:body});
    assert.equal(fixed.statusCode,204);
    assert.ok(received.pop().equals(body));
    const headers={host:'localhost',origin,expect:'100-continue'};
    const declared=http({host:'127.0.0.1',port,path:url,method:'POST',
      headers:{...headers,'content-length':limit+1},agent:false});
    let accepted=false;
    declared.once('continue',()=>{accepted=true;});
    const [rejected]=await once(declared,'response');
    assert.equal(accepted,false);
    assert.equal(rejected.statusCode,413);
    assert.equal(rejected.headers.connection,'close');
    rejected.resume();
    declared.end();
    const over=await request({method:'POST',url,headers:{origin,'transfer-encoding':'chunked'},
      payload:Buffer.concat([body,Buffer.from([1])])});
    failure(over,413,'REQUEST_LIMIT');
    assert.equal(received.length,0);
  }
  const partial=http({host:'127.0.0.1',port,path,method:'PUT',agent:false,
    headers:{host:'localhost',origin,'content-length':1024,expect:'100-continue'}});
  await once(partial,'continue');
  partial.on('error',()=>{});
  partial.write('短片段');
  partial.destroy();
  const next=await request({url:path});
  assert.equal(next.statusCode,204);
  assert.deepEqual(received.map(b=>b.length),[0]);
});

test('32 个在途请求占满时立即拒绝，放行后可复用，停服等待已开始的写入', {timeout:15000},async t=>{
  const full=Promise.withResolvers(),release=Promise.withResolvers();
  let calls=0;
  const {server,request}=await start(t,async()=>{
    if(++calls===32)full.resolve();
    await release.promise;
    return {status:204};
  });
  const send=()=>request({url:'/api/v1/projects',method:'PUT',headers:{origin},payload:{}});
  const pending=Array.from({length:32},send);
  try{
    await full.promise;
    failure(await send(),503,'UNAVAILABLE');
    assert.equal(calls,32);
  }finally{release.resolve();}
  assert.ok((await Promise.all(pending)).every(r=>r.statusCode===204));
  assert.equal((await send()).statusCode,204);
  const active=once(server,'request');
  const last=send();
  await active;
  const closing=closeLocal(server);
  assert.equal((await last).statusCode,204);
  await closing;
  assert.equal(server.listening,false);
});

test('接收请求超时不分发未完成的正文，后续请求正常', {timeout:10000},async t=>{
  let calls=0;
  const server=transport({origin,dispatch:()=>{calls++;return {status:204};}});
  t.after(()=>closeLocal(server));
  assert.equal(server.headersTimeout,15000);
  assert.equal(server.requestTimeout,60000);
  // 缩短测试的接收窗口，沿用同一原生超时检查。
  server.headersTimeout=200;
  server.requestTimeout=400;
  const {port}=await listenLocal(server,0);
  const req=http({host:'127.0.0.1',port,path:'/api/v1/projects',method:'PUT',agent:false,
    headers:{host:'localhost',origin,'content-length':1024}});
  req.write('partial');
  const [res]=await once(req,'response');
  res.resume();
  req.end();
  assert.equal(res.statusCode,408);
  assert.equal(calls,0);
  assert.equal((await client(port)({url:'/api/v1/projects'})).statusCode,204);
  assert.equal(calls,1);
});
