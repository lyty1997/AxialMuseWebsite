import test from 'node:test';
import assert from 'node:assert/strict';
import {buildClient} from '../build-client.mjs';
import webpack from 'webpack';
import {runInNewContext} from 'node:vm';
import {readFileSync} from 'node:fs';
import {performance} from 'node:perf_hooks';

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
  const list=imageReferences(source);
  console.log('原文长度',source.length,'引用数',list.length,'解析毫秒',Math.round(performance.now()-begin));
  assert.equal(list.length,4);
});
