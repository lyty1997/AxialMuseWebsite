import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalize,applyEdits,splitSource,setField,fieldRange} from '../text.mjs';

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
  for(const line of ['title: |\n  X','title: a\ntitle: b','title: "未完成']) {
    assert.equal(fieldRange('---\n'+line+'\n---','title'),null);
  }
});
