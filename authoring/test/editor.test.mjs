import test from 'node:test';
import assert from 'node:assert/strict';
import {buildClient} from '../build-client.mjs';
import webpack from 'webpack';
import {runInNewContext} from 'node:vm';
import {readFileSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import {selectImages} from '../import.mjs';

test('CodeMirror 跨段粘贴、撤销、重做与反向选区还原',async()=>{
  const {EditorState}=await import('@codemirror/state');
  const {history,undo,redo}=await import('@codemirror/commands');
  const {originalText}=await import('../client/line-history.ts');
  const {normalize}=await import('../text.mjs');
  const raw="\uFEFF---\r\ntitle: '甲'\n---\r\n一😺\r二\n三\r\n";
  const doc=normalize(raw),from=doc.indexOf('一'),to=doc.indexOf('三');
  const original=originalText(raw);
  let state=EditorState.create({doc,selection:{anchor:to,head:from},extensions:[original.raw,original.remember,history()]});
  const dispatch=tr=>{state=tr.state};
  dispatch(state.update({...state.replaceSelection('新\n段'),userEvent:'input.paste'}));
  const after=raw.replace('一😺\r二\n','新\r\n段');
  assert.equal(state.field(original.raw),after);
  assert.ok(undo({state,dispatch}));
  assert.deepEqual(Buffer.from(state.field(original.raw)),Buffer.from(raw));
  assert.deepEqual([state.selection.main.anchor,state.selection.main.head],[to,from]);
  assert.ok(redo({state,dispatch}));
  assert.equal(state.field(original.raw),after);
});

test('作者端编译失败后关闭编译器，重试成功也不写构建目录',async t=>{
  const proto=webpack.Compiler.prototype;
  const closed=t.mock.method(proto,'close');
  const emitted=t.mock.method(proto,'emitAssets');
  await assert.rejects(buildClient({entry:'./client/missing-entry.tsx'}),/作者端编译失败/);
  assert.equal(closed.mock.callCount(),1);
  const bundle=await buildClient();
  assert.equal(closed.mock.callCount(),2);
  assert.equal(emitted.mock.callCount(),0);
  assert.ok(bundle.includes('/api/v1'));
  assert.ok(!/sourceMappingURL=|node:sqlite|node:worker_threads|\/test\/page-check|__Host-author/.test(bundle));
  assert.ok(!/^;\/\/ .*node_modules\//m.test(bundle),'不能在串接注释中暴露依赖的本地路径');
});

test('用实际编辑器语法树提取配图，不读取正文里的代码样例', async ()=>{
  const result=await buildClient({entry:'./client/editor.tsx',library:'editor'});
  const context={};
  runInNewContext(result,context);
  const {imageReferences}=context.editor;
  const text='`![甲](./assets/a.png)`\n\n````md\n![乙](./assets/b.png)\n````\n\n![丙](./assets/c.png)';
  assert.deepEqual([...imageReferences(text)],['./assets/c.png']);
  const source=readFileSync(new URL('../../site-content/writing/ai-coding-scaffold-engineering-loop/index.md',import.meta.url),'utf8');
  const begin=performance.now();
  const lines=new Map();
  const list=imageReferences(source,lines);
  console.log('原文长度',source.length,'引用数',list.length,'解析毫秒',Math.round(performance.now()-begin));
  assert.equal(list.length,4);
  assert.deepEqual([...lines.values()],[66,72,86,102]);
  assert.throws(()=>selectImages(list,[],{},false,lines),/第 66 行.*ai-scaffold-layers\.svg.*不支持 SVG/);
  const partial=new Map();
  imageReferences(text,partial,3);
  assert.equal(partial.get('./assets/c.png'),10);
});
