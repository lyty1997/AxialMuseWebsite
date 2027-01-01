import test from 'node:test';
import assert from 'node:assert/strict';
import {outlinePositions} from '../client/placement.ts';
import {fixture} from './fixture.mjs';

const n=(nodeId,...children)=>({nodeId,children,label:'同名'});
const tree={documents:[],children:[n('a',n('a1'),n('a2')),n('b',n('b1')),n('c'),n('d')]};

test('同名父级与同名直接子稿的路径不同，预览明确前后邻居',()=>{
  const index=outlinePositions(tree,'项目');
  const paths=[...index.positions.keys()].map(index.path);
  assert.equal(new Set(paths).size,7);
  assert.equal(index.path('a2'),'1.2 · 项目 / 同名 / 同名');
  const before=JSON.stringify(tree);
  const plan=index.preview({nodeId:'b',parentId:'a',beforeId:'a2'});
  assert.deepEqual(plan,{source:'2 · 项目 / 同名',parent:'1 · 项目 / 同名',previous:'a1',next:'a2',same:false});
  assert.equal(JSON.stringify(tree),before);
  assert.equal(index.positions.get('a1').duplicate,true);
  assert.equal(index.positions.get('b1').duplicate,false);
});

test('按先移出后定位的顺序预览同级、跨层、首尾和无效目标',()=>{
  const {preview}=outlinePositions(tree,'项目');
  const at=(parentId,beforeId)=>preview({nodeId:'b',parentId,beforeId});
  assert.equal(at(null,'c').same,true);
  assert.equal(at(null,'a').previous,undefined);
  assert.equal(at(null,'d').previous,'c');
  assert.equal(at(null,null).previous,'d');
  assert.equal(at('a',null).previous,'a2');
  assert.equal(at('a',null).next,undefined);
  for(const [parent,before] of [['b',null],['b1',null],[null,'b'],['a','c'],['missing',null],[null,'missing']]){
    assert.equal(at(parent,before),undefined);
  }
});

test('五稿同名树的 180 组父级和锚点组合与实际写入一致',t=>{
  const {req}=fixture(t,false);
  const read=()=>req('GET','',null,null,null,'p/tree');
  const post=command=>req('POST','',command,read().headers.etag,undefined,'p/tree').body;
  const create=parentId=>post({op:'create',parentId,beforeId:null,title:'同名'}).nodeId;
  const a=create(null),b=create(null),a1=create(a),a2=create(a),a11=create(a1);
  const ids=[a,b,a1,a2,a11],options=[null,...ids];
  const initial=read().body;
  const {preview}=outlinePositions(req('GET','',null,null,null,'p/outline').body,'项目');
  function find(nodes,id,parent=null){
    for(const [index,node] of nodes.entries()){
      if(node.nodeId===id)return {parent,previous:nodes[index-1]?.nodeId,next:nodes[index+1]?.nodeId};
      const child=find(node.children,id,node.nodeId);
      if(child)return child;
    }
  }
  for(const nodeId of ids)for(const parentId of options)for(const beforeId of options){
    const command={op:'move',nodeId,parentId,beforeId},expected=preview(command);
    const before=read();
    assert.deepEqual(before.body.children,initial.children);
    if(!expected){
      assert.throws(()=>post(command),{status:422});
      assert.deepEqual(read(),before);
      continue;
    }
    const result=post(command);
    assert.equal(result.changed,!expected.same);
    const after=read();
    assert.equal(after.body.treeRev,before.body.treeRev+Number(!expected.same));
    assert.deepEqual(find(after.body.children,nodeId),
      {parent:parentId,previous:expected.previous,next:expected.next});
    if(!expected.same)req('POST','/restore',
      {fromRev:initial.treeRev,expectedTag:after.headers.etag,placements:[]},null,undefined,'p/tree');
  }
});
