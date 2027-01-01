import test from 'node:test';
import assert from 'node:assert/strict';
import {buildClient} from '../build-client.mjs';
import webpack from 'webpack';
import {runInNewContext} from 'node:vm';
import {readFileSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import {selectImages} from '../import.mjs';

async function editor(raw){
  const {EditorState,Compartment}=await import('@codemirror/state');
  const {history,undo,redo,undoDepth,redoDepth,selectAll,moveLineUp}=await import('@codemirror/commands');
  const {originalText,fromPanel,liveBody,visibleTransactions}=await import('../client/line-history.ts');
  const {normalize,bodyStart,visibleChange,setField,textBuffer}=await import('../text.mjs');
  const original=originalText(raw),mode=new Compartment();
  let state=EditorState.create({doc:normalize(raw),selection:{anchor:bodyStart(raw)},
    extensions:[original.raw,original.remember,history(),mode.of(liveBody)]});
  const source=()=>state.field(original.raw).source;
  const dispatch=tr=>{
    state=visibleTransactions([tr]).at(-1).state;
    assert.equal(state.doc.toString(),normalize(source()));
  };
  const run=command=>assert.ok(command({state,dispatch}));
  const change=spec=>dispatch(state.update(spec));
  return {change,source,selection:()=>state.selection.main,undoDepth:()=>undoDepth(state),redoDepth:()=>redoDepth(state),
    live:yes=>change({effects:mode.reconfigure(yes?liveBody:[])}),
    title:text=>{
      const next=setField(source(),'title',text);
      const panel=textBuffer(next,state.field(original.raw).endings);
      change({annotations:fromPanel.of(panel),changes:visibleChange(state.doc.toString(),normalize(next))});
    },
    replace:text=>change({...state.replaceSelection(text),userEvent:'input.paste'}),
    undo:()=>run(undo),redo:()=>run(redo),all:()=>run(selectAll),up:()=>run(moveLineUp)};
}

test('即时编辑的全选、退格、调序、替换、撤销和源码共用文档历史',async()=>{
  const header='---\narticleId: abc\ntitle: "文章"\n---\n',body='首句\n\n结尾';
  const raw=header+body,start=header.length;
  const d=await editor(raw);
  d.change({changes:{from:start-1,to:start},selection:{anchor:start-1},userEvent:'delete.backward'});
  assert.equal(d.source(),raw);
  assert.equal(d.selection().head,start);
  d.up();
  assert.equal(d.source(),raw);
  d.all();
  assert.deepEqual([d.selection().anchor,d.selection().head],[start,raw.length]);
  d.replace('r');
  assert.equal(d.source(),header+'r');
  d.undo();assert.equal(d.source(),raw);
  d.redo();assert.equal(d.source(),header+'r');
  d.change({selection:{anchor:start+1,head:0}});
  assert.deepEqual([d.selection().anchor,d.selection().head],[start+1,start]);
  d.replace('整篇\n新正文');
  assert.equal(d.source(),header+'整篇\n新正文');
  d.change({changes:{from:0,to:d.source().length,insert:'跨界替换'},userEvent:'input.paste'});
  assert.equal(d.source(),header+'跨界替换');
  d.title('长一些的标题');
  const titled=d.source();
  assert.equal(titled,header.replace('文章','长一些的标题')+'跨界替换');
  d.live(false);d.all();
  assert.equal(d.selection().from,0);
  d.replace('仅源码');
  assert.equal(d.source(),'仅源码');
  d.live(true);d.undo();
  assert.equal(d.source(),titled);
  assert.equal(d.selection().from,titled.indexOf('跨界替换'));
  d.live(false);d.change({selection:{anchor:1}});d.live(true);
  assert.equal(d.selection().head,titled.indexOf('跨界替换'));
  d.change({changes:{from:0,to:titled.length},userEvent:'delete.cut'});
  assert.equal(d.source(),titled.slice(0,titled.indexOf('跨界替换')));
  d.replace('补写');
  assert.equal(d.source(),titled.replace('跨界替换','补写'));
});

test('单独 CR 附近插入与删空行的换行样式可逆，后续位置仍有效',async()=>{
  const header='---\narticleId: abc\ntitle: 甲\n---\n';
  for(const [body,from,to,insert] of [['上行\r下行',3,3,'\n'],['上行\r中\n下行',3,4,'']]){
    const raw=header+body,d=await editor(raw);
    d.change({changes:{from:header.length+from,to:header.length+to,insert},userEvent:'input.paste'});
    const result=d.source();
    assert.equal(result,header+'上行\r\r\n下行');
    d.undo();assert.equal(d.source(),raw);
    d.redo();assert.equal(d.source(),result);
    d.change({changes:{from:header.length+6,insert:'末'},userEvent:'input.paste'});
    assert.equal(d.source(),result+'末');
    d.undo();d.undo();assert.equal(d.source(),raw);
  }
});

test('连续删字和输入、回车再退格在分组撤销和重做后保留原始行尾',async()=>{
  for(const header of ['','---\ntitle: "甲"\n---\n','---\r\ntitle: "甲"\r\n---\r\n']){
    for(const suffix of ['\nb','\r\nb']){
      const raw=header+'a\rx'+suffix;
      const p=header.replaceAll('\r\n','\n').length+2;
      for(const mode of ['replace','steps','enter','panel']){
        if(mode==='panel' && !header)continue;
        const d=await editor(raw);
        const remove=i=>d.change({changes:{from:i,to:i+1},userEvent:'delete.backward'});
        const type=(i,insert)=>d.change({changes:{from:i,insert},userEvent:'input.type'});
        if(mode==='enter'){
          type(p+1,'\n');remove(p+1);
        }else if(mode==='replace'){
          d.change({changes:{from:p,to:p+1,insert:'y'},userEvent:'input.type'});
        }else{
          remove(p);
          assert.equal(d.source(),header+'a\r\r\nb');
          if(mode==='panel'){d.title('乙');d.live(false);d.live(true)}
          type(p,'y');
        }
        const expected=mode==='enter'?raw:raw.replace('x','y').replace('甲',mode==='panel'?'乙':'甲');
        assert.equal(d.source(),expected);
        const depth=d.undoDepth();
        assert.ok(depth>0 && depth<=3);
        for(let i=0;i<depth;i++)d.undo();
        assert.equal(d.undoDepth(),0);
        assert.equal(d.source(),raw);
        assert.equal(d.redoDepth(),depth);
        for(let i=0;i<depth;i++)d.redo();
        assert.equal(d.source(),expected);
      }
    }
  }
});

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
  assert.equal(state.field(original.raw).source,after);
  assert.ok(undo({state,dispatch}));
  assert.deepEqual(Buffer.from(state.field(original.raw).source),Buffer.from(raw));
  assert.deepEqual([state.selection.main.anchor,state.selection.main.head],[to,from]);
  assert.ok(redo({state,dispatch}));
  assert.equal(state.field(original.raw).source,after);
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
