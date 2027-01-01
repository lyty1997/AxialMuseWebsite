import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalize,applyEdits,splitSource,setField,fieldRange,lineEndings,restoreEndings,editVisible,
  textBuffer,editBuffer,editVisibleBuffer} from '../text.mjs';
import {Draft} from '../save.mjs';

test('合并框返回 LF 时保留未改段落的字节与表情边界',()=>{
  const old='第一行\r\n第二行\r第三行\n导入正文😺';
  assert.equal(editVisible(old,normalize(old)),old);
  for(const [a,b] of [['导入','合并'],['😺','😸'],['第二行','😺'],['三','']]){
    const value=editVisible(old,normalize(old).replace(a,b));
    assert.deepEqual(Buffer.from(value),Buffer.from(old.replace(a,b)));
  }
});

test('暂时相邻的 CR 和 LF 与原有 CRLF 可区分，逐笔输入和直接替换一致',()=>{
  for(const prefix of ['','题\n','题\r','题\r\n'])for(const left of ['\r','\n','\r\n']){
    for(const right of ['\n','\r\n','\r']){
      const raw=prefix+'a'+left+'x'+right+'b';
      const original=textBuffer(raw),p=normalize(raw).indexOf('x');
      const edit=(value,from,to,insert)=>editBuffer(value,[{from,to,insert}]);
      const blank=edit(original,p,p+1,'');
      assert.equal(blank.endings,lineEndings(raw));
      assert.equal(blank.source,prefix+'a'+left+(left==='\r' && right==='\n'?'\r\n':right)+'b');
      const next=raw.replace('x','y');
      assert.equal(edit(blank,p,p,'y').source,next);
      assert.equal(edit(original,p,p+1,'y').source,next);
      const visible=editVisibleBuffer(original,normalize(raw).replace('x',''));
      assert.deepEqual(visible,blank);
      assert.equal(editVisibleBuffer(visible,normalize(next)).source,next);
      const entered=edit(original,p+1,p+1,'\n');
      assert.equal(normalize(entered.source),normalize(raw).replace('x','x\n'));
      assert.deepEqual(edit(entered,p+1,p+2,''),original);
      assert.deepEqual(editVisibleBuffer(editVisibleBuffer(original,normalize(entered.source)),normalize(raw)),original);
    }
  }
  assert.notEqual(textBuffer('a\r\r\nb').endings,textBuffer('a\rx\nb').endings);
  assert.throws(()=>editBuffer({source:'a\rb',endings:'rn'},[]),RangeError);
});

test('已确认稿、组词和普通切稿复用行尾来源，恢复历史时换回该版原文',async()=>{
  const first=textBuffer('a\rx\nb');
  const draft=new Draft({nodeId:'a',articleId:'i',rev:1,source:first.source},'"v1"',
    ()=>({nodeId:'a',rev:2,changed:true,nextMatch:'"v2"'}),()=>{});
  draft.composing(true);
  draft.edit(editVisibleBuffer(first,'a\n\nb'));
  draft.composing(false);
  await draft.flush();
  assert.equal(draft.state,'saved');
  const reopened=textBuffer(draft.value.source,draft.value.endings);
  assert.equal(editVisibleBuffer(reopened,'a\ny\nb').source,'a\ry\nb');
  draft.restored({nodeId:'a',articleId:'i',rev:1,source:'a\r\r\nb'},'"v2"',
    {nodeId:'a',rev:3,changed:true,nextMatch:'"v3"',restoredFrom:1});
  const restored=textBuffer(draft.value.source,draft.value.endings);
  assert.equal(editVisibleBuffer(restored,'a\ny\nb').source,'a\ry\r\nb');
});

test('跨段替换和撤销保留混合行尾、BOM、选区外字节',()=>{
  const raw="\uFEFF---\r\ntitle: '甲'\n---\r\n一😺\r二\n三\r\n";
  const text=normalize(raw),from=text.indexOf('一'),to=text.indexOf('三'),insert='新\n段';
  const after=applyEdits(raw,[{from,to,insert}]);
  assert.deepEqual(Buffer.from(after),Buffer.from(raw.replace('一😺\r二\n','新\r\n段')));
  const back=applyEdits(after,[{from,to:from+insert.length,insert:text.slice(from,to)}]);
  assert.notEqual(back,raw);
  assert.deepEqual(Buffer.from(restoreEndings(back,lineEndings(raw))),Buffer.from(raw));
  assert.equal(restoreEndings(normalize(after),lineEndings(after)),after);
  assert.throws(()=>restoreEndings('甲\n乙',''),RangeError);
  assert.throws(()=>restoreEndings('甲','n'),RangeError);
});

test('取消组词后不发请求，新一轮组词不被前一轮结束打断',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const sent=[];
  const d=new Draft({source:'甲',nodeId:'n'},'v1',s=>{
    sent.push(s.value.source);
    return {nodeId:'n',rev:2,changed:true,nextMatch:'"v2"'};
  },()=>{});
  d.composing(true);
  d.edit({source:'甲zh'});d.finishComposition();d.edit({source:'甲'});
  t.mock.timers.tick(2000);
  assert.equal(d.state,'saved');
  d.composing(true);d.edit({source:'甲z'});d.finishComposition();
  d.composing(true);d.edit({source:'甲zh'});
  t.mock.timers.tick(6000);await d.flush();
  assert.equal(d.ime,true);
  assert.deepEqual(sent,[]);
  d.finishComposition();d.edit({source:'甲中'});
  t.mock.timers.tick(1);await d.flush();
  assert.deepEqual(sent,['甲中']);
});

test('混合换行、表情、中文和四反引号保持原始区间',()=>{
  const sample = readFileSync(new URL('../../site-content/writing/ai-coding-scaffold-engineering-loop/index.md',import.meta.url),'utf8');
  const raw = sample+'\r\n😀甲乙\r|a|b|\n````\r\n![图](a.svg)\n````\n\n';
  assert.equal(applyEdits(raw,[]),raw);
  const start=performance.now();
  const big=raw.repeat(50);
  const position=normalize(big).lastIndexOf('甲乙');
  assert.equal(applyEdits(big,[{from:position,to:position+1,insert:'丙'}]),raw.repeat(49)+raw.replace('甲乙','丙乙'));
  console.log('长文单次区间替换（含断言）毫秒',Math.round(performance.now()-start));
  const index=normalize(raw).indexOf('甲乙');
  const edit=applyEdits(raw,[{from:index,to:index+1,insert:'丙'}]);
  assert.deepEqual(Buffer.from(edit),Buffer.from(raw.replace('甲乙','丙乙')));
  assert.equal(applyEdits(raw,[{from:0,to:normalize(raw).length,insert:normalize(raw)}]),raw);
  assert.throws(()=>applyEdits(raw,[{from:index,to:index-1,insert:''}]));
  assert.throws(()=>applyEdits(raw,[{from:index-1,to:index,insert:''}]));
  assert.equal(applyEdits(raw,[{from:0,to:0,insert:'甲'}, {from:index,to:index+1,insert:'乙'}]),'甲'+raw.replace('甲乙','乙乙'));
});
test('字段只改指定行，未知布局保留源码',()=>{
  const raw="---\r\ntitle: '甲'\r\nsummary: \"原文\"\n---\n正文";
  assert.equal(setField(raw,'title',"乙'"),raw.replace("'甲'","'乙'''"));
  assert.equal(splitSource(raw).body,'正文');
  assert.equal(splitSource('---\n标题'),null);
  assert.equal(setField('---\ntitle: ABC\n---','title','ABC'),'---\ntitle: ABC\n---');
  assert.equal(fieldRange('---\ntitle: ABC\n"title": B\n---','title'),null);
  for(const value of ['true','[a, b]','null','2026-01-01','a: b','42','"跨\\n行"']){
    assert.equal(fieldRange('---\ntitle: '+value+'\n---\n正文','title'),null);
  }
  assert.equal(fieldRange("---\ntitle: '甲 # 乙'\n---\n正文",'title').text,'甲 # 乙');
  for(const line of ['title: |\n  X','title: a\ntitle: b','title: "未完成']) {
    assert.equal(fieldRange('---\n'+line+'\n---','title'),null);
  }
});
