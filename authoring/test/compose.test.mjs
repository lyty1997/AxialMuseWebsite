import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Draft} from '../save.mjs';

const original={nodeId:'a',articleId:'a1',source:'正文',assets:{},rev:1};
const receipt={nodeId:'a',rev:2,changed:true,nextMatch:'"v2"'};
function capture(send){
  const calls=[];
  const draft=new Draft(original,'"v1"',op=>{calls.push(op);return send?.(op)??receipt},()=>{});
  return {draft,calls};
}

for(const source of ['正文','title: 标题','summary: 摘要']){
  test('会话中断仅保留已完成输入 · '+source,async()=>{
    const {draft,calls}=capture();
    if(source!==original.source)draft.edit({source});
    draft.composing(true);
    draft.edit({source:source+'xia'});
    assert.equal(draft.value.source,source+'xia');
    draft.pause();
    draft.finishComposition();
    draft.resume();
    await draft.flush();
    assert.deepEqual(calls.map(s=>s.value.source),source===original.source?[]:[source]);
    assert.equal(draft.value.source,source);
  });
}

test('上笔在途，组词中收到回执不能覆盖输入，暂停后只保留稳定值',async()=>{
  const pending=Promise.withResolvers();
  const {draft,calls}=capture(()=>pending.promise);
  draft.edit({source:'已确认输入'});
  const saved=draft.flush();
  await Promise.resolve();
  draft.composing(true);
  draft.edit({source:'已确认输入xia'});
  pending.resolve(receipt);
  await saved;
  assert.equal(draft.value.source,'已确认输入xia');
  draft.pause();draft.resume();await draft.flush();
  assert.equal(draft.value.source,'已确认输入');
  assert.equal(draft.base.rev,2);
  assert.equal(calls.length,1);
});

test('丢回执后重登先重放原快照，再发送完成的后续编辑',async()=>{
  const {draft,calls}=capture(op=>{
    if(calls.length===1)throw Error('合成断线');
    return op.tag==='"v1"'?receipt:{...receipt,nextMatch:'"v3"',rev:3};
  });
  draft.edit({source:'一'});
  await draft.flush();
  draft.edit({source:'二'});
  draft.composing(true);
  draft.edit({source:'二xia'});
  draft.pause();
  draft.resume();await draft.flush();
  assert.equal(calls[0],calls[1]);
  assert.deepEqual(calls.map(op=>op.value.source),['一','一','二']);
  assert.equal(draft.base.rev,3);
});

test('重放中断只为明确的会话错误保留操作，业务拒绝与真冲突不自动重试',async()=>{
  for(const [status,code,expected] of [[401,'SESSION_REQUIRED','retry'],[403,'CSRF_REQUIRED','retry'],
    [403,'ORIGIN_DENIED','invalid'],[403,undefined,'invalid'],[400,'CSRF_REQUIRED','invalid'],
    [409,'OPERATION_REUSED','invalid'],[412,'REVISION_CONFLICT','conflict']]){
    const {draft,calls}=capture(op=>{
      if(calls.length===1)throw Error('回执丢失');
      if(calls.length===2){
        draft.pause();
        throw Object.assign(Error('合成拒绝'),{status,code});
      }
      return op.tag==='"v1"'?receipt:{...receipt,rev:3,nextMatch:'"v3"'};
    });
    draft.edit({source:'甲'});await draft.flush();
    draft.edit({source:'甲乙'});await draft.flush();
    assert.equal(draft.state,expected);
    assert.equal(calls[0],calls[1]);
    draft.resume();await draft.flight;
    assert.equal(draft.value.source,'甲乙');
    if(expected==='retry'){
      assert.equal(calls.length,4);
      assert.equal(calls[0],calls[2]);
      assert.notEqual(calls[3].id,calls[0].id);
      assert.equal(calls[3].tag,'"v2"');
      assert.equal(draft.base.source,'甲乙');
      assert.equal(draft.base.rev,3);
    }else{
      assert.equal(draft.state,expected);
      assert.equal(calls.length,2);
    }
  }
});

test('组词已经结束，最后一笔输入与暂停相邻时不漏字',async()=>{
  const {draft,calls}=capture();
  draft.composing(true);draft.edit({source:'正文xia'});
  draft.finishComposition();draft.edit({source:'正文下'});
  draft.pause();draft.resume();await draft.flush();
  assert.deepEqual(calls.map(s=>s.value.source),['正文下']);
});

test('已登记保存但尚未发出时暂停，重登仍只发完整值',async()=>{
  const {draft,calls}=capture();
  draft.edit({source:'一'});
  const queued=draft.flush();
  draft.composing(true);draft.edit({source:'一xia'});draft.pause();
  draft.edit({source:'卸载过程中到达的输入'});
  await queued;
  assert.deepEqual(calls,[]);
  draft.resume();await draft.flush();
  assert.deepEqual(calls.map(s=>s.value.source),['一']);
});

test('相邻两次组词，打断只取消未结束的一次',async()=>{
  const {draft,calls}=capture();
  draft.composing(true);draft.edit({source:'正文下'});draft.finishComposition();
  draft.composing(true);draft.edit({source:'正文下p'});
  draft.composing(true);draft.edit({source:'正文下pi'});
  draft.pause();draft.resume();await draft.flush();
  assert.deepEqual(calls.map(s=>s.value.source),['正文下']);
});

test('组词中上笔发生冲突，先保留完整改动，再允许对照',async()=>{
  const pending=Promise.withResolvers();
  const {draft,calls}=capture(()=>pending.promise);
  draft.edit({source:'本页'});const sent=draft.flush();
  await Promise.resolve();
  draft.composing(true);draft.edit({source:'本页xia'});
  pending.reject(Object.assign(Error('冲突'),{status:412}));await sent;
  const other={...original,rev:2,source:'另一页'};
  assert.throws(()=>draft.resolve(other,'"v2"',null),/对照/);
  draft.pause();draft.resume();await draft.flush();
  assert.equal(draft.value.source,'本页');
  assert.equal(draft.state,'conflict');
  assert.equal(calls.length,1);
  draft.resolve(other,'"v2"',null);
  assert.equal(draft.value.source,'另一页');
});

test('重新登录后才收到旧会话失效通知，核对同一操作后再保存后续完整输入',async()=>{
  const pending=Promise.withResolvers();
  const {draft,calls}=capture(op=>{
    if(calls.length===1)return pending.promise;
    return op.tag==='"v1"'?receipt:{...receipt,nextMatch:'"v3"',rev:3};
  });
  draft.edit({source:'已发送'});
  const first=draft.flush();await Promise.resolve();
  draft.edit({source:'后续'});
  draft.composing(true);draft.edit({source:'后续xia'});
  draft.pause();draft.resume();
  pending.reject(Object.assign(Error('会话已更换'),{status:401}));
  await first;
  await draft.flight;
  assert.equal(calls[0],calls[1]);
  assert.deepEqual(calls.map(op=>op.value.source),['已发送','已发送','后续']);
  assert.equal(draft.base.rev,3);
});

test('重登时旧操作仍在途，再次断线只补一次核对',async()=>{
  const pending=Promise.withResolvers();
  const {draft,calls}=capture(()=>pending.promise);
  draft.edit({source:'完成'});
  const sent=draft.flush();await Promise.resolve();
  draft.pause();draft.resume();
  pending.reject(Error('合成断线'));await sent;
  assert.equal(draft.state,'retry');
  assert.equal(calls.length,2);
  assert.equal(calls[0],calls[1]);
});
