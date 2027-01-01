// 编辑器统一显示 LF。以 UTF-16 区间编辑文字，单独保留各行的原换行。
export const normalize = text => text.replace(/\r\n?/g, '\n');

// 面板和合并框都只提供一次变化后的可见字符串。找出共同前后缀，避免改写未编辑的行。
export function visibleChange(old,next) {
  let i=0,j=0;
  while(i<Math.min(next.length,old.length) && next[i]===old[i])i++;
  if(i>0 && !old.slice(0,i).isWellFormed())i--;
  while(j<Math.min(next.length,old.length)-i && next.at(-1-j)===old.at(-1-j))j++;
  if(j>0 && !old.slice(-j).isWellFormed())j--;
  return {from:i,to:old.length-j,insert:next.slice(i,next.length-j)};
}

export function editVisible(raw,next) {
  return editVisibleBuffer(textBuffer(raw),next).source;
}

export function editVisibleBuffer(previous,next) {
  return editBuffer(previous,[visibleChange(normalize(previous.source),normalize(next))]);
}

// 历史仅保存换行样式，不复制整篇正文。撤销、重做时文本仍以编辑器的变更为准。
export function lineEndings(raw) {
  return (raw.match(/\r\n?|\n/g)??[]).map(s=>s==='\r\n'?'b':s==='\r'?'r':'n').join('');
}

export function textBuffer(source,endings=lineEndings(source)) {
  return {source,endings};
}

export function restoreEndings(text,styles) {
  let i=0;
  const result=normalize(text).replace(/\n/g,(_,offset,doc)=>{
    const style=styles[i++];
    if(style==='b')return '\r\n';
    if(style==='r')return '\r';
    // 删除中间的字会让独立 CR、LF 相邻。仅在输出时补 CR 以保留两行，
    // 不能让这个临时字节把原 LF 永久变成 CRLF。
    if(style==='n')return styles[i-2]==='r' && doc[offset-1]==='\n'?'\r\n':'\n';
    throw new RangeError('撤销时换行记录不完整');
  });
  if(i!==styles.length)throw new RangeError('撤销时换行记录不匹配');
  return result;
}

export function applyEdits(raw,changes) {
  return editBuffer(textBuffer(raw),changes).source;
}

export function editBuffer({source,endings},changes) {
  const doc=normalize(source);
  const count=part=>part.match(/\n/g)?.length??0;
  let cursor=0,line=0,text='',styles='';
  function append(to,replacement) {
    if(!Number.isSafeInteger(to) || to<cursor)throw new RangeError('编辑范围重叠');
    if(to>doc.length)throw new RangeError('编辑位置超出原文');
    const before=doc.slice(cursor,to),after=replacement??before;
    if(!before.isWellFormed() || !after.isWellFormed())throw new RangeError('编辑区间拆开了字符');
    const end=line+count(before);
    text+=after;
    styles+=after===before?endings.slice(line,end):(endings[0]??'n').repeat(count(after));
    cursor=to;
    line=end;
  }
  for (const {from,to,insert} of changes) {
    append(from);
    append(to,normalize(insert));
  }
  append(doc.length);
  if(line!==endings.length)throw new RangeError('换行记录与原文不符');
  return textBuffer(restoreEndings(text,styles),styles);
}

export function splitSource(raw) {
  const open = /^\uFEFF?---[ \t]*(?:\r\n?|\n|$)/.exec(raw);
  if (!open) return {header:'',body:raw};
  const end = /^---[ \t]*(?:\r\n?|\n|$)/gm;
  end.lastIndex = open[0].length;
  if (!end.exec(raw)) return null;
  return {header:raw.slice(0,end.lastIndex),body:raw.slice(end.lastIndex)};
}

// 编辑器坐标按 LF 计算。卷首未闭合或分隔行缺少行尾时，不能在其后直接写正文。
export function bodyStart(text) {
  const parts=splitSource(text);
  if(!parts || (parts.header && !/[\r\n]$/.test(parts.header)))return null;
  return normalize(parts.header).length;
}

// 即时模式的命令可能越过不可见的卷首。单个跨界替换只作用于正文，
// 跨界调序等复合操作不能仅执行其中一半。
export function bodyChanges(start,length,changes) {
  if(start===null)return [];
  if(changes.every(change=>change.from>=start))return changes;
  if(changes.length!==1)return [];
  const {from,to,insert}=changes[0];
  if(to<=start && !(from===0 && to===length && to===start && insert))return [];
  return [{from:start,to,insert}];
}

// 行首键还可能位于未闭合的引号或流式集合中。只识别项目生成的分行映射、
// 列表和完整的单行标量，遇到无法确认的前文时交给源码。
function topLevel(prefix) {
  for(const row of prefix.split(/\r\n?|\n/).slice(1)){
    if(/^[ \t]*(?:#.*)?$/.test(row))continue;
    const entry=row.replace(/^ +/,'');
    const item=/^-(?:[ \t]+|$)/.exec(entry);
    const text=entry.slice(item?.[0].length??0);
    // 缩进并不能证明这是裸文本。未识别的映射可能正在开启多行值。
    const pair=/^[\p{L}\p{N}_][\p{L}\p{N}_. -]*:(?:[ \t]+(.*))?$/u.exec(text);
    if(!pair && !item)return false;
    const value=pair?pair[1]??'':text;
    if(!value || value.startsWith('#'))continue;
    if(value.startsWith('"')){
      if(!/^"(?:[^"\\]|\\.)*"(?:[ \t]+#.*)?[ \t]*$/.test(value))return false;
    }else if(value.startsWith("'")){
      if(!/^'(?:[^']|'')*'(?:[ \t]+#.*)?[ \t]*$/.test(value))return false;
    }else{
      // 普通标量允许路径、负数和尾注。不能把另一层映射或集合当成已结束的值。
      const plain=value.replace(/[ \t]#.*/,'');
      if(/^(?:[!&*?{}\[\]|>,%@`:]|-(?:[ \t]|$))/.test(plain) || /:(?:[ \t]|$)/.test(plain))return false;
    }
  }
  return true;
}

// 仅允许对单行、可确定原始区间的字段作局部修改。
export function fieldRange(raw, key) {
  const header = splitSource(raw)?.header;
  if (!header || !['title','summary'].includes(key)) return null;
  if(!/^\uFEFF?---[ \t]*\r?\n/.test(header) || !header.includes('\n---'))return null;
  // 显式或带转义的键可能与普通键重名。未经语义验证的写法只留给源码。
  if (/^(?:["'?!&*]|<<[ \t]*:)|[\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u2028\u2029]/m.test(header)) return null;
  const matches = [...header.matchAll(new RegExp('^'+key+'[ \\t]*:[ \\t]*(.*)$','gm'))];
  if (matches.length !== 1) return null;
  const match = matches[0];
  if(!topLevel(header.slice(0,match.index)))return null;
  if(!/^[a-z]+[ \t]*:[ \t]/.test(match[0]))return null;
  let end=match[1].length;
  while(end && /[ \t]/.test(match[1][end-1]))end--;
  const value=match[1].slice(0,end);
  const from = match.index + match[0].length - match[1].length;
  const following=header.slice(from+match[1].length).split(/\r\n?|\n/).find(line=>!/^[ \t]*(?:#.*)?$/.test(line));
  if (following && /^[ \t]/.test(following)) return null;
  let text = value;
  if (value.startsWith('"')) {
    try { text=JSON.parse(value); } catch {return null;}
  } else if (value.startsWith("'")) {
    if (!/^'(?:[^']|'')*'$/.test(value)) return null;
    text=value.slice(1,-1).replaceAll("''","'");
  } else if (!/^[\p{L}_][^:#[\]{}]*$/u.test(value) || /^(true|false|null)$/i.test(value)) {
    // 只开放明确的单行字符串。数组、数字、日期和注释保留给源码视图。
    return null;
  }
  if(/[\r\n]/.test(text) || !text.isWellFormed())return null;
  return {from,to:from+value.length,text,quote:value[0]};
}

export function setField(raw,key,value) {
  const range=fieldRange(raw,key);
  if (!range || !value.isWellFormed() || /[\0-\x08\x0a-\x1f\x7f-\x9f\u2028\u2029]/.test(value)) {
    throw new Error('字段含无法安全回写的字符或格式，请在源码中检查');
  }
  if (value===range.text) return raw;
  const encoded = range.quote==="'" ? "'"+value.replaceAll("'","''")+"'" : JSON.stringify(value);
  return raw.slice(0,range.from)+encoded+raw.slice(range.to);
}
