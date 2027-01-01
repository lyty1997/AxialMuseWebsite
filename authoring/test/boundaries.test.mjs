import test from 'node:test';
import assert from 'node:assert/strict';
import {normalize,applyEdits,editVisible,lineEndings,restoreEndings,fieldRange,setField,bodyStart,bodyChanges} from '../text.mjs';

test('即时命令保留卷首。源码命令仍可编辑原文',()=>{
  for(const line of ['\n','\r','\r\n']){
    const header=['\uFEFF---','articleId: abc','title: 甲','---',''].join(line);
    const raw=header+'首句\n\n结尾';
    const start=bodyStart(raw),length=normalize(raw).length;
    const live=(...changes)=>applyEdits(raw,bodyChanges(start,length,changes));
    assert.equal(start,normalize(header).length);
    assert.equal(live({from:start-1,to:start,insert:''}),raw);
    const removed=live({from:start-1,to:start+2,insert:''});
    assert.equal(normalize(removed),normalize(header)+'\n\n结尾');
    assert.ok(removed.startsWith(header) && removed.endsWith('\n\n结尾'));
    assert.equal(live({from:0,to:length,insert:'r'}),header+'r');
    assert.equal(live({from:0,to:length,insert:''}),header);
    assert.equal(live({from:start,to:start,insert:'新'}),header+'新首句\n\n结尾');
    assert.equal(live({from:start-4,to:start,insert:''},{from:start+2,to:start+2,insert:'\n---'}),raw);
    assert.equal(applyEdits(raw,[{from:0,to:length,insert:'r'}]),'r');
    assert.equal(bodyStart(header.trimEnd()),null);
    assert.equal(bodyStart('---\narticleId: abc'),null);
    assert.equal(applyEdits(header,bodyChanges(start,start,[{from:0,to:start,insert:'r'}])),header+'r');
  }
});

test('单独 CR 后插入 LF，保留两个可见换行和后续末尾位置',()=>{
  const raw='甲\n乙\r丙',next='甲\n乙\n\n丙';
  for(const result of [applyEdits(raw,[{from:4,to:4,insert:'\n'}]),editVisible(raw,next)]){
    assert.equal(normalize(result),next);
    assert.ok(result.startsWith('甲\n乙\r'));
    assert.equal(applyEdits(result,[{from:6,to:6,insert:'末'}]),result+'末');
    assert.equal(restoreEndings(editVisible(result,normalize(raw)),lineEndings(raw)),raw);
  }
});

test('插入、删除、替换和相邻操作以可见行数为准，不合并两侧行尾',()=>{
  const endings=['\n','\r','\r\n'];
  for(const first of endings)for(const left of endings)for(const right of endings){
    const prefix='一'+first+'甲'+left,suffix=right+'乙'+first;
    const raw=prefix+'中'+suffix;
    const old=normalize(raw);
    const start=old.indexOf('中');
    for(const [from,to,insert] of [[start,start,'\n'],[start+1,start+1,'\n'],[start,start+1,''],
      [start,start+1,'\n'],[start,start+1,'\r\n\r'],[start,start+1,'\n新\n']]){
      const expected=old.slice(0,from)+normalize(insert)+old.slice(to);
      const result=applyEdits(raw,[{from,to,insert}]);
      assert.equal(normalize(result),expected);
      assert.equal(normalize(editVisible(raw,expected)),expected);
      assert.ok(result.startsWith(prefix) && result.endsWith(suffix));
      assert.equal(restoreEndings(normalize(result),lineEndings(result)),result);
    }
    const batch=applyEdits(raw,[{from:start,to:start+1,insert:''},{from:start+1,to:start+1,insert:'\n'}]);
    assert.equal(normalize(batch),old.replace('中','\n'));
  }
});

test('标题和摘要遇到隔空行续写、模糊键和复杂值都留给源码',()=>{
  for(const key of ['title','summary'])for(const eol of ['\r','\n','\r\n']){
    for(const rest of [['','  第二行'],['   ','','  第二行'],['  直接续行'],['', '  # 注释','  续行']]){
      const raw=['---',key+': 首行',...rest,'articleId: id','---','正文'].join(eol);
      assert.equal(fieldRange(raw,key),null);
      assert.throws(()=>setField(raw,key,'修改'),/源码/);
    }
    const valid=['---',key+': 首行','','articleId: id','---','正文'].join(eol);
    if(eol==='\r')assert.equal(fieldRange(valid,key),null);
    else assert.equal(setField(valid,key,'修改'),valid.replace('首行','"修改"'));
  }
});

test('不把其他字段的续行、嵌套集合或带转义的重复键当作单行标题',()=>{
  for(const rows of ['other: "上行\ntitle: 疑似\n结尾"', "other: '上行\ntitle: 疑似\n结尾'",
    'catalog: {\ntitle: 疑似\n}', 'catalog: [\ntitle: 疑似\n]',
    'title: 甲\n"ti\\u0074le": 乙','title:无分隔','title: 无效\x07']){
    assert.equal(fieldRange('---\n'+rows+'\n---\n正文','title'),null);
  }
  const raw='---\nauthors:\n  - "作者"\nclassification:\n  project: local\ntitle: 标题　 \nsummary: 简介\n---\n正文';
  assert.equal(fieldRange(raw,'title').text,'标题　');
  assert.equal(fieldRange(raw,'summary').text,'简介');
  assert.equal(setField(raw,'title','修改'),raw.replace('标题　','"修改"'));
  for(const value of ['a\x00b','\uD800','a\u2028b'])assert.throws(()=>setField(raw,'title',value),/源码/);
});

test('前置映射、列表和未知布局不能把跨行值中的文字当成顶层控件',()=>{
  for(const key of ['title','summary']){
    for(const start of ['  a.b: ','  some key: ','  10: ','  - some key: ','  - - key: ','  "字段": ','  @未知: ','  - ']){
      for(const open of ['"首行',"'首行",'[','{']){
        const raw='---\nx:\n'+start+open+'\n'+key+': 疑似\n结尾"\n---\n正文';
        assert.equal(fieldRange(raw,key),null);
        assert.throws(()=>setField(raw,key,'误写'),/源码/);
      }
    }
    const safe='---\nx:\n  - "文字: 字段"\n  - a.b: 完整\n  - some key: 10\n'+key+': 正确\n---\n正文';
    assert.equal(setField(safe,key,'改'),safe.replace('正确','"改"'));
  }
});

test('枚举短文所有区间，以独立拆行结果核对正反向编辑和合并',()=>{
  const samples=[''];
  for(let n=1;n<=5;n++)for(const prefix of samples.filter(s=>s.length===n-1)){
    for(const char of ['L','甲','\r','\n'])samples.push(prefix+char);
  }
  const lines=s=>s.split(/\r\n|\r|\n/).join('\n');
  for(const raw of samples){
    const old=lines(raw);
    for(let from=0;from<=old.length;from++)for(let to=from;to<=old.length;to++){
      for(const insert of ['','\n','\r\n\r','新','\n新\n']){
        const next=old.slice(0,from)+lines(insert)+old.slice(to);
        const result=applyEdits(raw,[{from,to,insert}]);
        assert.equal(lines(result),next);
        assert.equal(lines(editVisible(raw,next)),next);
        assert.equal(restoreEndings(next,lineEndings(result)),result);
        const back=applyEdits(result,[{from,to:from+lines(insert).length,insert:old.slice(from,to)}]);
        assert.equal(restoreEndings(back,lineEndings(raw)),raw);
      }
      const sides=applyEdits(raw,[{from:0,to:from,insert:'\n'},{from:to,to:old.length,insert:'\n'}]);
      assert.equal(lines(sides),'\n'+old.slice(from,to)+'\n');
    }
  }
});
