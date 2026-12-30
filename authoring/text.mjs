// 编辑器统一显示 LF。每次只映射命中的 UTF-16 区间，保留其余行的原换行。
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
  return applyEdits(raw,[visibleChange(normalize(raw),normalize(next))]);
}

// 历史仅保存换行样式，不复制整篇正文。撤销、重做时文本仍以编辑器的变更为准。
export function lineEndings(raw) {
  return (raw.match(/\r\n?|\n/g)??[]).map(s=>s==='\r\n'?'b':s==='\r'?'r':'n').join('');
}

export function restoreEndings(text,styles) {
  let i=0;
  const result=text.replace(/\r\n?|\n/g,()=>{
    const style=styles[i++];
    if(style==='b')return '\r\n';
    if(style==='r')return '\r';
    if(style==='n')return '\n';
    throw new RangeError('撤销时换行记录不完整');
  });
  if(i!==styles.length)throw new RangeError('撤销时换行记录不匹配');
  return result;
}

export function applyEdits(raw, changes) {
  let start = 0, cursor = 0, normalized = 0;
  const output = [];
  function offset(position) {
    if (!Number.isSafeInteger(position) || position < normalized) throw new RangeError('编辑范围重叠');
    while (normalized < position && cursor < raw.length) {
      if (raw[cursor] === '\r' && raw[cursor+1] === '\n') cursor++;
      cursor++;
      normalized++;
    }
    if (position !== normalized) throw new RangeError('编辑位置超出原文');
    return cursor;
  }
  const newline = raw.match(/\r\n?|\n/)?.[0] ?? '\n';
  for (const {from,to,insert} of changes) {
    const a = offset(from), b = offset(to);
    const before = raw.slice(a,b);
    if (!insert.isWellFormed() || !raw.slice(start,a).isWellFormed() || !before.isWellFormed()) {
      throw new RangeError('编辑区间拆开了字符');
    }
    output.push(raw.slice(start,a), normalize(before) === insert ? before : insert.replaceAll('\n',newline));
    start = b;
  }
  return output.join('') + raw.slice(start);
}

export function splitSource(raw) {
  const open = /^\uFEFF?---[ \t]*(?:\r\n?|\n|$)/.exec(raw);
  if (!open) return {header:'',body:raw};
  const end = /^---[ \t]*(?:\r\n?|\n|$)/gm;
  end.lastIndex = open[0].length;
  if (!end.exec(raw)) return null;
  return {header:raw.slice(0,end.lastIndex),body:raw.slice(end.lastIndex)};
}

// 仅允许对单行、可确定原始区间的字段作局部修改。
export function fieldRange(raw, key) {
  const header = splitSource(raw)?.header;
  if (!header || !['title','summary'].includes(key)) return null;
  if (new RegExp('^["\']'+key+'["\'][ \\t]*:', 'm').test(header)) return null;
  const matches = [...header.matchAll(new RegExp('^'+key+'[ \\t]*:[ \\t]*(.*)$','gm'))];
  if (matches.length !== 1) return null;
  const match = matches[0];
  const value = match[1].trimEnd();
  const from = match.index + match[0].length - match[1].length;
  if (/^[ \t]/.test(header.slice(from+match[1].length).replace(/^(?:\r\n?|\n)/,'').split(/[\r\n]/)[0])) return null;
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
  if (!range || /[\r\n]/.test(value)) throw new Error('请在源码中编辑该字段');
  if (value===range.text) return raw;
  const encoded = range.quote==="'" ? "'"+value.replaceAll("'","''")+"'" : JSON.stringify(value);
  return raw.slice(0,range.from)+encoded+raw.slice(range.to);
}
