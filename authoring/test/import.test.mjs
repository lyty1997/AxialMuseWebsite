import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fixture} from './fixture.mjs';
import {prepareImport,selectImages,importBody} from '../import.mjs';
import {prepareImage} from '../assets.mjs';
import {splitSource} from '../text.mjs';
import {Draft} from '../save.mjs';

test('先选甲再移动甲，导入同名图、重开重试和恢复旧版只影响甲',t=>{
  const {req,db,restart}=fixture(t,false);
  const tree=()=>req('GET','',null,null,null,'p/tree');
  const write=input=>req('POST','',input,tree().headers.etag,undefined,'p/tree').body;
  const create=title=>write({op:'create',title,parentId:null,beforeId:null}).nodeId;
  const a=create('甲'),b=create('乙');
  const read=(id,suffix='')=>req('GET',suffix,null,null,null,'p/docs/'+id);
  function upload(id,color){
    const bytes=Buffer.from('47494638396101000100800000'+color+'ffffff2c00000000010001000002024401003b','hex');
    const image=prepareImage({'content-type':'image/gif','x-file-name':'a.gif','x-file-size':String(bytes.length)},bytes);
    const {name,digest}=image;
    const response=req('POST','/assets',{name,digest},undefined,undefined,'p/docs/'+id,image);
    return {...response.body,bytes};
  }
  const put=(id,tag,source,picture,op)=>req('PUT','',{source,sourceName:id===a?'article-a':'article-b',
    assets:{'a.gif':picture.assetId}},tag,op,'p/docs/'+id);
  const old=upload(a,'000000'),otherImage=upload(b,'00ff00');
  const ref='\n![图](./assets/a.gif)\n',header=splitSource(read(a).body.source).header;
  put(b,read(b).headers.etag,read(b).body.source+ref,otherImage);
  for(let rev=2;rev<=18;rev++)put(a,read(a).headers.etag,header+'甲稿'+rev+ref,old);
  const selected=read(a),other=read(b);
  assert.equal(selected.body.rev,18);
  const file=Buffer.from('---\r\ntitle: 忽略\r\nauthor: 外部\r\n---\r\n选中的正文😺\r\n'+ref);
  const incoming=prepareImport(file,selected.body,'p');
  assert.equal(incoming.lineOffset,4);
  assert.deepEqual(Buffer.from(incoming.source),Buffer.concat([Buffer.from(header),file.subarray(file.indexOf('选'))]));
  write({op:'move',nodeId:a,parentId:b,beforeId:null});
  const moved=tree();
  assert.equal(moved.body.children[0].children[0].nodeId,a);
  assert.deepEqual(read(a),selected);
  const image=upload(a,'ff0000');
  assert.notEqual(image.digest,old.digest);
  assert.throws(()=>read(a,'/assets/'+image.assetId),{status:404});
  const submit=()=>put(a,selected.headers.etag,incoming.source,image,'confirm');
  const accepted=submit();
  assert.equal(accepted.body.rev,19);
  restart();
  assert.deepEqual(submit(),accepted);
  const same=upload(a,'ff0000');
  assert.equal(same.assetId,image.assetId);
  assert.equal(put(a,read(a).headers.etag,incoming.source,same).body.changed,false);
  assert.equal(read(a).body.rev,19);
  assert.equal(read(a).body.source,incoming.source);
  assert.equal(read(a).body.sourceName,'article-a');
  assert.equal(read(a,'/history').body.length,19);
  assert.equal(db.prepare('SELECT count(*) AS n FROM images').get().n,3);
  const bytes=(id,suffix='')=>read(id,'/assets/'+read(id,suffix).body.assets['a.gif']).body;
  assert.deepEqual(bytes(a),image.bytes);
  assert.deepEqual(bytes(a,'?rev=18'),old.bytes);
  req('POST','/restore',{expectedTag:read(a).headers.etag,fromRev:18},undefined,undefined,'p/docs/'+a);
  assert.deepEqual(read(a).body,{...selected.body,rev:20});
  assert.deepEqual(bytes(a),old.bytes);
  assert.deepEqual(bytes(a,'?rev=19'),image.bytes);
  assert.deepEqual(read(b),other);
  assert.deepEqual(bytes(b),otherImage.bytes);
  assert.deepEqual(tree(),moved);
});

test('图片问题定位文件与原文行，合规相对路径中的 SVG 仍不接收',()=>{
  const svg='./assets/坐标.svg',gif='./assets/a.gif',lines=new Map([[svg,12],[gif,17]]);
  const inspect=(path,files=[])=>selectImages([path],files,{},false,lines);
  assert.throws(()=>inspect(svg),e=>/第 12 行.*坐标\.svg.*不支持 SVG/.test(e.message) && !e.message.includes('路径'));
  assert.throws(()=>inspect(gif),/第 17 行.*缺少图片.*a.gif/);
  assert.throws(()=>inspect(gif,[{name:'a.gif'},{name:'a.gif'}]),/第 17 行.*重复.*a.gif/);
  assert.throws(()=>inspect(gif,[{name:'a.gif',size:8388609}]),/第 17 行.*a.gif.*超过/);
  for(const invalid of ['../a.gif','./assets/../a.gif','https://example.invalid/a.gif','./ASSETS/a.gif','./assets/a.gif?x']){
    assert.throws(()=>inspect(invalid),/路径/);
  }
  assert.throws(()=>prepareImage({'x-file-name':encodeURIComponent('坐标.svg')},Buffer.from('<svg/>')),{status:422});
  const file={name:'a.gif'};
  assert.deepEqual([...selectImages([gif,gif],[file],{},false).selected],[[file.name,file]]);
});

test('无法确定 UTF-8、目标卷首或追加分界时，不截断正文或覆盖属性',()=>{
  const header='---\r\ntitle: "保留"\r\n---';
  const read=(bytes,source)=>prepareImport(Buffer.from(bytes),{source},'p');
  assert.throws(()=>read([0xc3,0x28],'原稿'),/UTF-8/);
  assert.throws(()=>read('正文',header),/分界/);
  assert.throws(()=>read('---\n不完整','原稿'),/卷首/);
  assert.throws(()=>read('正文','---\n未完成'),/卷首/);
  assert.throws(()=>read('---\ntitle: 外部\n---\n---\ntitle: 偷换\n---\n正文','原稿'),/分界/);
  const mixed='正文😺\r\n二\n三\r';
  assert.equal(read(mixed,header+'\r\n旧文').source,header+'\r\n'+mixed);
  assert.equal(importBody({source:header+'\n旧'},'新'),header+'\n新');
});

test('文件提交在独立队列等待确认，丢包时不污染工作稿，重试复用原操作',async()=>{
  const doc={articleId:'a',nodeId:'n',rev:18,source:'旧稿',assets:{}};
  const operations=[];
  const newQueue=()=>new Draft(doc,'"r18"',async sent=>{
    operations.push(sent);
    if(operations.length===1)throw Error('提交后未收到响应');
    return {nodeId:'n',rev:19,changed:true,nextMatch:'"r19"'};
  },()=>{});
  const draft=newQueue(),transfer=newQueue();
  transfer.edit({source:'导入正文'});
  await transfer.flush();
  assert.equal(transfer.state,'retry');
  assert.throws(()=>draft.adoptImport(draft.tag,transfer),/目标/);
  assert.equal(draft.value,doc);
  await transfer.flush();
  assert.equal(operations[0],operations[1]);
  draft.adoptImport('"r18"',transfer);
  assert.equal(draft.base.rev,19);
  assert.equal(draft.value.source,'导入正文');
  assert.equal(draft.tag,'"r19"');
});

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
  write({op:'move',nodeId:a,parentId:b,beforeId:null});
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
  const path='./assets/ai-scaffold-layers.svg';
  assert.ok(source.split(/\r\n?|\n/)[65].includes(path));
  assert.throws(()=>selectImages([path],[],{},false,new Map([[path,66]])),/第 66 行.*ai-scaffold-layers\.svg.*不支持 SVG/);
  assert.throws(()=>prepareImport(bytes,doc,'docrestore'),/身份/);
});
test('缺图、同名选择、路径越界和显式沿用',()=>{
  const ref=['./assets/a.png'],file={name:'a.png'},old={'a.png':'a'};
  assert.throws(()=>selectImages(ref,[],old,false),/缺少/);
  assert.throws(()=>selectImages(ref,[file,file],old,false),/重复/);
  assert.throws(()=>selectImages(['../a.png'],[],old,true),/路径/);
  assert.deepEqual(selectImages(ref,[],old,true).assets,old);
});
