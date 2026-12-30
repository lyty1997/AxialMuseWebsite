import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fixture} from './fixture.mjs';
import {prepareImport,selectImages} from '../import.mjs';
test('手动导入保留元数据、选定身份和位置，过期条件失败',t=>{
  const {req}=fixture(t,false);
  const tree=()=>req('GET','',null,null,null,'p/tree');
  const write=cmd=>req('POST','',cmd,tree().headers.etag,undefined,'p/tree').body.nodeId;
  const create=title=>write({op:'create',parentId:null,beforeId:null,title});
  const a=create('甲'),b=create('乙');
  const get=id=>req('GET','',null,null,null,'p/docs/'+id);
  const original=get(a),other=get(b);
  const load=source=>prepareImport(Buffer.from(source),original.body,'p');
  const imported=load('---\ntitle: 外部稿\n---\n正文\r\n');
  assert.match(imported.source,/title: "甲"/);
  assert.ok(imported.source.endsWith('正文\r\n'));
  assert.throws(()=>load(other.body.source),/身份/);
  assert.throws(()=>load('---\nslug: /writing/elsewhere\n---\n正文'),/身份/);
  for(const line of ['"slug": /writing/elsewhere','  articleId: other','project: q',
    'classification : {project: q}','{articleId: other}','articleId: '+original.body.articleId+'\nslug: /writing/elsewhere']){
    assert.throws(()=>load('---\n'+line+'\n---\n正文'),/身份/);
  }
  assert.equal(load(original.body.source).source,original.body.source);
  assert.throws(()=>load('---\n不完整'),/卷首/);
  assert.deepEqual(get(a),original);
  write({op:'move',nodeId:b,parentId:a,beforeId:null});
  const pos=tree();
  const put=tag=>req('PUT','',{source:imported.source,sourceName:null,assets:{}},tag,undefined,'p/docs/'+a);
  assert.equal(put(original.headers.etag).body.rev,2);
  assert.throws(()=>put(original.headers.etag),{status:412});
  assert.equal(put(get(a).headers.etag).body.changed,false);
  assert.deepEqual(get(b),other);
  assert.deepEqual(tree(),pos);
});
test('现有公开文章的作者、主题和来源列表不影响同篇身份核对',()=>{
  const bytes=readFileSync(new URL('../../site-content/writing/ai-coding-scaffold-engineering-loop/index.md',import.meta.url));
  const source=bytes.toString();
  const doc={source,articleId:/^articleId: "([^"]+)"/m.exec(source)[1]};
  const result=prepareImport(bytes,doc,'vibecoding-project-scaffold');
  assert.equal(result.source,source);
  assert.throws(()=>prepareImport(bytes,doc,'docrestore'),/身份/);
});
test('缺图、同名选择、路径越界和显式沿用',()=>{
  const ref=['./assets/a.png'],file={name:'a.png'},old={'a.png':'a'};
  assert.throws(()=>selectImages(ref,[],old,false),/缺少/);
  assert.throws(()=>selectImages(ref,[file,file],old,false),/重复/);
  assert.throws(()=>selectImages(['../a.png'],[],old,true),/路径/);
  assert.deepEqual(selectImages(ref,[],old,true).assets,old);
});
