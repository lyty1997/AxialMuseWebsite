import {splitSource} from './text.mjs';

export function prepareImport(bytes,doc,project) {
  const source=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  const incoming=splitSource(source);
  const local=splitSource(doc.source);
  if (!incoming || !local || source.includes('\0')) throw Error('无法可靠区分卷首和正文，请检查源码');
  if (incoming.header) {
    // 选文件时还没有上传。浏览器只识别项目生成的普通键名和分行映射，
    // 不把未识别的 YAML 键、合并或行内对象当成“没有声明身份”。
    const rows=incoming.header.trimEnd().split(/\r\n?|\n/).slice(1,-1);
    const uncertain=rows.some(row=>{
      if(/^\s*(?:#.*)?$/.test(row))return false;
      if(/^ +- +\S/.test(row))return false;
      const pair=/^( *)([a-zA-Z][\w-]*)[ \t]*:(?:[ \t]+(.*))?$/.exec(row);
      if(!pair)return true;
      const [,indent,key,value='']=pair;
      if(indent && ['articleId','slug','classification'].includes(key))return true;
      if(key==='classification' && value.trim())return true;
      return /^[!&*{]/.test(value);
    });
    const ids=rows.filter(x=>/^articleId\s*:/.test(x));
    const projects=rows.filter(x=>/^\s*project\s*:/.test(x));
    function match(lines,expected) {
      if (!lines.length) return true;
      const v=lines[0].slice(lines[0].indexOf(':')+1).trim();
      return lines.length===1 && [expected,JSON.stringify(expected),"'"+expected+"'"].includes(v);
    }
    const slugs=rows.filter(x=>/^slug\s*:/.test(x));
    const existing=local.header.split(/\r\n?|\n/).find(x=>/^slug\s*:/.test(x));
    if (uncertain || !match(ids,doc.articleId) || !match(projects,project)
      || (slugs.length && (slugs.length!==1 || slugs[0]!==existing))) {
      throw Error('文档或项目身份不符。请核对目标，或另选纯正文。');
    }
  }
  return {source:local.header+incoming.body,ignored:incoming.header,body:incoming.body};
}

export function selectImages(references,files,previous,keep) {
  const names=new Set();
  const selected=new Map();
  for (const path of references) {
    const match=/^\.\/assets\/([\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,120}\.(png|jpe?g|webp|gif))$/iu.exec(path);
    if(!match) throw Error('图片需使用文档内的 ./assets/ 相对路径');
    names.add(match[1]);
  }
  for (const file of files) {
    if (!names.has(file.name) || selected.has(file.name)) throw Error('图片名称重复或未引用 · '+file.name);
    selected.set(file.name,file);
  }
  const assets={};
  for (const name of names) {
    if (selected.has(name)) continue;
    if (keep && Object.hasOwn(previous,name)) assets[name]=previous[name];
    else throw Error('缺少图片 · '+name);
  }
  return {assets,selected};
}
