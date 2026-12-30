import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {flatten} from '../tree.mjs';
import {setField} from '../text.mjs';

test('跨父级整棵移动，竞争、跨项目和锚点错误不写树或改文',t=>{
  const {req,db,restart}=fixture(t,false);
  const tree=(project='p')=>req('GET','',null,null,null,project+'/tree');
  const post=(command,tag=tree().headers.etag,op)=>req('POST','',command,tag,op,'p/tree');
  const create=(title,parentId=null)=>post({op:'create',title,parentId,beforeId:null}).body.nodeId;
  const a=create('甲'),b=create('乙'),c=create('丙'),d=create('丁',a),e=create('戊',b),f=create('己',b);
  const foreign=req('POST','',{op:'create',title:'另一项目',parentId:null,beforeId:null},
    tree('q').headers.etag,undefined,'q/tree').body.nodeId;
  const docs=()=>[a,b,c,d,e,f].map(id=>req('GET','',null,null,null,'p/docs/'+id));
  const before=docs(),other=tree('q'),first=tree(),second=tree();
  const count=()=>db.prepare('SELECT count(*) AS n FROM operations').get().n;
  const saved=count();
  const intent={op:'move',nodeId:b,parentId:a,beforeId:d};
  for(const change of [{parentId:e},{parentId:f},{parentId:b},{parentId:foreign},{beforeId:e},
    {beforeId:b},{beforeId:c},{beforeId:foreign},{nodeId:foreign}]){
    assert.throws(()=>post({...intent,...change}),{status:change.nodeId?404:422});
    assert.deepEqual(tree(),first);
    assert.equal(count(),saved);
  }
  const write=()=>post(intent,first.headers.etag,'move');
  const moved=write();
  assert.equal(moved.body.treeRev,first.body.treeRev+1);
  assert.throws(()=>post({...intent,nodeId:c},second.headers.etag),{status:412});
  restart();
  assert.deepEqual(write(),moved);
  assert.equal(count(),saved+1);
  assert.deepEqual(tree('q'),other);
  assert.deepEqual(docs(),before);
  const order=children=>children.map(n=>[n.nodeId,order(n.children)]);
  assert.deepEqual(order(tree().body.children),[[a,[[b,[[e,[]],[f,[]]]],[d,[]]]],[c,[]]]);
  assert.deepEqual(req('GET','?rev='+first.body.treeRev,null,null,null,'p/tree'),first);
  assert.equal(post(intent).body.changed,false);
  assert.equal(tree().body.treeRev,first.body.treeRev+1);
});

test('清空别名和推荐语后再改标题，只推进正文条件',t=>{
  const {req}=fixture(t,false);
  const tree=()=>req('GET','',null,null,null,'p/tree');
  const post=input=>req('POST','',input,tree().headers.etag,undefined,'p/tree');
  const {nodeId}=post({op:'create',parentId:null,beforeId:null,title:'原题'}).body;
  const outline=()=>req('GET','',null,null,null,'p/outline').body;
  const doc=()=>req('GET','',null,null,null,'p/docs/'+nodeId);
  const rename=value=>{
    const initial=doc();
    const source=setField(initial.body.source,'title',value);
    req('PUT','',{source,sourceName:null,assets:{}},initial.headers.etag,undefined,'p/docs/'+nodeId);
  };
  post({op:'setLabel',nodeId,value:'别名'});
  post({op:'setIntro',nodeId,value:'推荐'});
  const named=tree();
  rename('另题');
  assert.deepEqual(tree(),named);
  assert.equal(outline().children[0].label,'别名');
  assert.equal(outline().children[0].intro,'推荐');
  for(const op of ['setLabel','setIntro'])post({op,nodeId,value:null});
  const cleared=tree();
  rename('新题');
  const view=outline();
  assert.equal(view.children[0].label,null);
  assert.equal(view.children[0].intro,null);
  assert.equal(view.documents[0].title,'新题');
  assert.equal(view.documents[0].rev,3);
  assert.equal(view.treeTag,cleared.headers.etag);
  assert.deepEqual(tree(),cleared);
});

test('树条件、移动、后建节点恢复和新建回滚',t=>{
  const {db,req}=fixture(t,false);
  const read=()=>req('GET','',null,null,null,'p/tree');
  const post=(command,tag=read().headers.etag)=>req('POST','',command,tag,undefined,'p/tree').body;
  const pos={parentId:null,beforeId:null};
  const create=(title,parentId=null)=>post({op:'create',title,...pos,parentId}).nodeId;
  const a=create('甲'),b=create('乙',a);
  const fromRev=read().body.treeRev;
  const c=create('丙');
  const doc=()=>req('GET','',null,null,null,'p/docs/'+b);
  const original=doc();
  const move={op:'move',nodeId:b,...pos,beforeId:a};
  const old=read().headers.etag;
  assert.throws(()=>post({...move,parentId:b,beforeId:null}),{status:422});
  assert.throws(()=>post({...move,beforeId:'missing'}),{status:422});
  assert.throws(()=>post(move,original.headers.etag),{status:412});
  assert.throws(()=>post({...move,nodeId:a,parentId:b,beforeId:null}),{status:422});
  assert.throws(()=>create('不应留下','bad'),{status:422});
  assert.equal(db.prepare('SELECT count(*) AS n FROM documents').get().n,3);
  post(move);
  assert.throws(()=>post(move,old),{status:412});
  assert.deepEqual([...flatten(read().body.children).keys()],[b,a,c]);
  const restore=placements=>req('POST','/restore',{expectedTag:read().headers.etag,fromRev,placements},null,undefined,'p/tree');
  assert.throws(()=>restore([]),{status:422});
  restore([{nodeId:c,...pos}]);
  assert.deepEqual([...flatten(read().body.children).keys()],[a,b,c]);
  assert.deepEqual(doc(),original);
  assert.equal(req('GET','',null,null,null,'p/outline').body.documents.find(x=>x.nodeId===b).title,'乙');
  assert.throws(()=>req('GET','',null,null,null,'q/docs/'+a),{status:404});
  assert.equal(post({op:'setLabel',value:'新标题',nodeId:b}).changed,true);
  assert.equal(post({op:'setLabel',value:null,nodeId:b}).changed,true);
  assert.deepEqual(doc(),original);
});

test('树历史跨页不重复，恢复旧版必须安放全部后建节点',t=>{
  const {req}=fixture(t,false);
  const get=(trail='')=>req('GET',trail,null,null,null,'p/tree');
  const post=input=>req('POST','',input,get().headers.etag,undefined,'p/tree').body;
  const create=title=>post({op:'create',parentId:null,beforeId:null,title}).nodeId;
  const parent=create('父文'),child=create('后建'),sibling=create('更晚');
  for(let i=1;i<=31;i++)post({op:'setLabel',nodeId:parent,value:'别名'+i});
  const first=get('/history').body,second=get('/history?before='+first.at(-1).rev).body;
  assert.equal(first.length,30);
  assert.deepEqual([...first,...second].map(row=>row.rev),Array.from({length:34},(_,i)=>35-i));
  const initial=get();
  const restore=(fromRev,placements)=>req('POST','/restore',{fromRev,placements,expectedTag:initial.headers.etag},null,undefined,'p/tree');
  const under=nodeId=>({nodeId,parentId:parent,beforeId:null});
  assert.throws(()=>restore(0,[]),{status:422});
  assert.throws(()=>restore(2,[under(child)]),{status:422});
  assert.throws(()=>restore(2,[under(child),under(child)]),{status:422});
  assert.deepEqual(get(),initial);
  const result=restore(2,[under(sibling),{...under(child),beforeId:sibling}]);
  assert.equal(result.body.restoredFrom,2);
  assert.equal(result.body.treeRev,36);
  assert.deepEqual(get().body.children.map(n=>[n.nodeId,n.label,n.children.map(x=>x.nodeId)]),[[parent,null,[child,sibling]]]);
});
