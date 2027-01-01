import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {bindings,Draft} from '../save.mjs';
import {randomUUID} from 'node:crypto';
import {api} from '../api.mjs';
import {verifier} from '../session.mjs';
import {transport,listenLocal,closeLocal} from '../http.mjs';
import {client} from './transport.mjs';

test('回环并发写第 18 版只有一个成功，重开后回放成功操作不增版',async t=>{
  const {db,storage,restart}=fixture(t);
  const origin='http://localhost',password=randomUUID();
  const server=transport({origin,dispatch:api({origin,account:await verifier(password),storage})});
  t.after(()=>closeLocal(server));
  const {port}=await listenLocal(server,0);
  const a=client(port),b=client(port);
  const login=await a({url:'/api/v1/session',method:'POST',headers:{origin},payload:{password}});
  const headers={origin,cookie:login.headers['set-cookie'][0].split(';')[0],'x-csrf-token':login.json().csrf};
  const url='/api/v1/projects/p/docs/n';
  const views=await Promise.all([a({url,headers}),b({url,headers})]);
  const writes=views.map((view,i)=>({url,method:'PUT',
    headers:{...headers,'if-match':view.headers.etag,'idempotency-key':randomUUID()},
    payload:{source:['甲稿','乙稿'][i],sourceName:null,assets:{}}}));
  assert.deepEqual(views.map(v=>v.json().rev),[18,18]);
  const replies=await Promise.all([a(writes[0]),b(writes[1])]);
  assert.deepEqual(replies.map(r=>r.statusCode).sort(),[200,412]);
  const i=replies.findIndex(r=>r.statusCode===200);
  assert.equal(replies[1-i].json().code,'REVISION_CONFLICT');
  assert.equal(replies[i].json().rev,19);
  restart();
  const replay=await b(writes[i]);
  assert.equal(replay.headers['idempotency-key'],writes[i].headers['idempotency-key']);
  assert.deepEqual(replay.json(),replies[i].json());
  assert.equal((await a({...writes[i],payload:writes[1-i].payload})).statusCode,409);
  assert.equal((await a({url,headers})).json().source,writes[i].payload.source);
  assert.equal(db.prepare('SELECT count(*) AS n FROM operations').get().n,1);
  assert.equal(db.prepare('SELECT count(*) AS n FROM versions').get().n,2);
});

test('按稿分配单个在途请求，逆序回执只推进自己的快照',async()=>{
  const pending=[];
  function make(nodeId){
    let reentered=false;
    const draft=new Draft({nodeId,rev:18,source:'初稿'},'"r18"',sent=>{
      const result=Promise.withResolvers();
      pending.push({sent,resolve:result.resolve});
      return result.promise;
    },()=>{
      if(!reentered && draft.state==='saving'){
        reentered=true;
        void draft.flush();
      }
    });
    return draft;
  }
  const a=make('a'),b=make('b');
  a.edit({source:'甲一'});
  const first=a.flush();
  b.edit({source:'乙一'});
  const second=b.flush();
  a.edit({source:'甲二'});
  await Promise.resolve();
  assert.equal(pending.length,2);
  const receipt=nodeId=>({nodeId,rev:19,changed:true,nextMatch:'"r19"'});
  pending[1].resolve(receipt('b'));await second;
  assert.equal(b.state,'saved');
  assert.deepEqual([a.base.rev,a.value.source,a.state],[18,'甲二','saving']);
  pending[0].resolve(receipt('a'));
  await new Promise(r=>setImmediate(r));
  assert.equal(pending.length,3);
  assert.deepEqual([a.base.rev,a.base.source,a.value.source,a.state],[19,'甲一','甲二','saving']);
  const last=pending[2].sent;
  assert.equal(last.tag,'"r19"');
  assert.notEqual(last.id,pending[0].sent.id);
  assert.equal(last.value.source,'甲二');
  pending[2].resolve({...receipt('a'),rev:20,nextMatch:'"r20"'});
  await first;
  assert.deepEqual([a.base.rev,b.base.rev,b.base.source],[20,19,'乙一']);
});

test('错误节点、倒退、跳版、弱条件和错误无变化回执不确认输入',async()=>{
  const valid={nodeId:'a',rev:19,changed:true,nextMatch:'"r19"'};
  for(const wrong of [{nodeId:'b'},{rev:12},{rev:20},{nextMatch:'W/"r19"'},{nextMatch:'"r18"'},{changed:false}]){
    const sent=[];
    const d=new Draft({nodeId:'a',rev:18,source:'甲'},'"r18"',s=>{
      sent.push(s);return sent.length===1?{...valid,...wrong}:valid;
    },()=>{});
    d.edit({source:'乙'});await d.flush();
    assert.deepEqual([d.state,d.base.rev,d.value.source],['retry',18,'乙']);
    await d.flush();
    assert.equal(sent[0],sent[1]);
    assert.equal(d.state,'saved');
  }
});

test('连续输入在五秒边界发送，静止一秒后发送，无变化不增版',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:10000});
  const sent=[];
  const d=new Draft({nodeId:'a',rev:18,source:'甲'},'"r18"',s=>{
    sent.push(s);
    return {nodeId:'a',rev:19,changed:sent.length===1,nextMatch:'"r19"'};
  },()=>{});
  for(let i=0;i<10;i++){d.edit({source:'字'+i});t.mock.timers.tick(500)}
  assert.equal(d.state,'saving');
  await d.flight;
  assert.equal(sent[0].value.source,'字9');
  d.edit({source:'字9'});t.mock.timers.tick(999);
  assert.equal(d.state,'dirty');
  t.mock.timers.tick(1);await d.flight;
  assert.deepEqual([d.base.rev,d.state,sent.length],[19,'saved',2]);
});

test('回执写入中断时，历史、指针和回执一起回滚', t=>{
  const {db,req,save}=fixture(t);
  const original=req();
  db.exec("CREATE TRIGGER stop BEFORE INSERT ON operations BEGIN SELECT RAISE(ABORT,'stop'); END");
  assert.throws(()=>save('未提交',original.headers.etag,'a'),/stop/);
  assert.deepEqual(req(),original);
  db.exec("DROP TRIGGER stop");
  assert.equal(save('重新保存',original.headers.etag,'a').body.rev,19);
  assert.throws(()=>req('GET','',null,null,null,'q/docs/n'),{status:404});
});

test('两个标签页同一条件写，丢响应重启后仅回放一次',t=>{
  const {db,req,save,restart}=fixture(t);
  const tag=req().headers.etag;
  const a=save('乙',tag,'a');
  restart();
  assert.equal(a.body.rev,19);
  assert.deepEqual(save('乙',tag,'a'),a);
  assert.throws(()=>save('丙',tag,'b'),{status:412});
  assert.throws(()=>save('丙',tag,'a'),{status:409});
  assert.throws(()=>save('丙'),{status:428});
  assert.throws(()=>save('丙','*'),{status:400});
  assert.equal(req().body.source,'乙');
  assert.equal(save('乙',a.body.nextMatch,'c').body.changed,false);
  assert.equal(db.prepare('SELECT count(*) AS n FROM versions').get().n,2);
});
test('两版沿用同一份映射也不能把来源改成写入基线',async()=>{
  const initial={nodeId:'a',articleId:'i',rev:2,source:'旧',assets:{'offset.png':'蓝'}};
  const latest={...initial,rev:3,source:'新'};
  const draft=new Draft(initial,'"v2"',()=>{throw Object.assign(Error('冲突'),{status:412})},()=>{});
  draft.edit({source:'本页'});await draft.flush();
  draft.resolve(latest,'"v3"',{source:'合并',...draft.images});await draft.flush();
  assert.equal(draft.base.rev,3);
  assert.equal(draft.images.assetRev,2);
});

test('反复合并的写入基线与配图来源独立，成功回执后来源随绑定推进',async()=>{
  const doc=(rev,color)=>({nodeId:'a',articleId:'i',source:'第'+rev+'版',rev,assets:{'offset.png':color}});
  for(const latest of [false,true]){
    const submitted=Promise.withResolvers();
    const actions=[];
    const draft=new Draft(doc(2,'蓝'),'"v2"',op=>{
      actions.push(op);
      if(actions.length!==3)throw Object.assign(Error('另一页保存'),{status:412});
      return submitted.promise;
    },()=>{});
    draft.edit({source:'本页'});await draft.flush();
    const third=doc(3,'绿'),fourth=doc(4,'橙');
    draft.resolve(third,'"v3"',{source:'合并一',...(latest?bindings(third):draft.images)});
    await draft.flush();
    assert.equal(draft.state,'conflict');
    assert.equal(draft.base.rev,3);
    assert.equal(draft.images.assetRev,latest?3:2);
    draft.resolve(fourth,'"v4"',{source:'合并二',...draft.images});
    const saved=draft.flush();await Promise.resolve();
    draft.edit({source:'又改'});
    assert.equal(draft.images.assetRev,latest?3:2);
    submitted.resolve({nodeId:'a',rev:5,nextMatch:'"v5"',changed:true});
    await saved;
    assert.equal(draft.state,'conflict');
    assert.equal(draft.base.rev,5);
    assert.equal(draft.value.source,'又改');
    assert.equal(draft.images.assetRev,5);
    assert.deepEqual(actions.map(o=>o.tag),['"v2"','"v3"','"v4"','"v5"']);
    const color=latest?'绿':'蓝';
    assert.deepEqual(actions.map(o=>o.value.assets['offset.png']),['蓝',color,color,color]);
    assert.equal(actions[2].value.assetRev,latest?3:2);
  }
});

test('输入法、回执丢失和后续编辑交错',async t=>{
  const {req,save}=fixture(t);
  const first=req();
  const calls=[];
  const draft=new Draft(first.body,first.headers.etag,s=>{
    calls.push(s);
    const receipt=save(s.value.source,s.tag,s.id);
    if(calls.length===1) throw Error('断线');
    if(calls.length===2) save('另一页',receipt.body.nextMatch,'another');
    return receipt.body;
  },()=>{});
  draft.composing(true);
  draft.edit({source:'乙'});
  await draft.flush();
  assert.equal(calls.length,0);
  draft.composing(false);
  const flight=draft.flush();
  draft.edit({source:'丙'});
  await flight;
  assert.equal(draft.state,'retry');
  await draft.flush();
  assert.equal(calls[0],calls[1]);
  assert.equal(draft.base.source,'乙');
  assert.equal(draft.value.source,'丙');
  assert.equal(draft.state,'conflict');
  const latest=req();
  assert.throws(()=>draft.resolve({...latest.body,nodeId:'other'},latest.headers.etag,null),/不符/);
  assert.equal(draft.state,'conflict');
  draft.resolve(latest.body,latest.headers.etag,{source:'合并'});
  await draft.flush();
  assert.equal(req().body.source,'合并');
  assert.equal(req().body.rev,21);
});
