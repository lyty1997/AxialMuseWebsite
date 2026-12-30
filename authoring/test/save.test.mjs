import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {Draft} from '../save.mjs';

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
  draft.resolve(latest.body,latest.headers.etag,{source:'合并'});
  await draft.flush();
  assert.equal(req().body.source,'合并');
  assert.equal(req().body.rev,21);
});
