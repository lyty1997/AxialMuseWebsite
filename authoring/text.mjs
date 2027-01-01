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
  if(i!==styles.length || lineEndings(result)!==styles)throw new RangeError('撤销时换行记录不匹配');
  return result;
}

export function applyEdits(raw, changes) {
  let start = 0, cursor = 0, normalized = 0;
  const output = [];
  function append(part) {
    if(!part)return;
    // 相邻片段末尾的 CR 和开头的 LF 各占一行，拼接后也必须保留两个行界。
    if(output.at(-1)?.endsWith('\r') && part.startsWith('\n'))output.push('\r');
    output.push(part);
  }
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
    const text=normalize(insert);
    append(raw.slice(start,a));
    append(normalize(before)===text?before:text.replaceAll('\n',newline));
    start = b;
  }
  append(raw.slice(start));
  return output.join('');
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
    const entry=row.replace(/^ +(?:-[ \t]+)?/,'');
    const pair=/^[\p{L}_][\p{L}\p{N}_-]*[ \t]*:(?:[ \t]+(.*))?$/u.exec(entry);
    if(!pair && !row.startsWith(' '))return false;
    const value=pair?pair[1]??'':entry;
    if(/^[!&*?{\[]|^-[ \t]/.test(value))return false;
    if(value.startsWith('"') && !/^"(?:[^"\\]|\\.)*"(?:[ \t]+#.*)?[ \t]*$/.test(value))return false;
    if(value.startsWith("'") && !/^'(?:[^']|'')*'(?:[ \t]+#.*)?[ \t]*$/.test(value))return false;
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
