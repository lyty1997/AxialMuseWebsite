import {splitSource} from './text.mjs';
import {imageNameIssue} from './image-name.mjs';

export function importBody(doc,body) {
  const local=splitSource(doc.source);
  if(!local || !body.isWellFormed() || body.includes('\0'))throw Error('无法可靠区分卷首和正文，请检查源码');
  const source=local.header+body;
  const check=splitSource(source);
  if(check?.header!==local.header || check.body!==body)throw Error('导入会改变目标卷首分界，请检查分隔符和行尾');
  return source;
}

export function prepareImport(bytes,doc,project) {
  let source;
  try{source=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)}
  catch{throw Error('无法按 UTF-8 读取，请检查文件编码')}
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
  return {source:importBody(doc,incoming.body),ignored:incoming.header,body:incoming.body,
    lineOffset:incoming.header.match(/\r\n?|\n/g)?.length??0};
}

export function referencedNames(references,lines=new Map()) {
  const names=new Map();
  for (const path of references) {
    const at=lines.has(path)?'第 '+lines.get(path)+' 行 · ':'';
    const match=/^\.\/assets\/([^/\\?#\r\n]+)$/u.exec(path);
    if(!match)throw Error(at+'图片路径需为 ./assets/ 下的单个文件，不能使用网址或其他目录');
    const name=match[1];
    const problem=imageNameIssue(name);
    if(problem)throw Error(at+name+' · '+problem);
    names.set(name,at);
  }
  return names;
}

export function selectImages(references,files,previous,keep,lines=new Map()) {
  const names=referencedNames(references,lines);
  const selected=new Map();
  for (const file of files) {
    if(!names.has(file.name))throw Error('正文未引用图片 · '+file.name);
    if(selected.has(file.name))throw Error(names.get(file.name)+'图片名称重复 · '+file.name);
    if(file.size>8*1024*1024)throw Error(names.get(file.name)+file.name+' · 图片超过 8 MiB');
    selected.set(file.name,file);
  }
  const assets={};
  for (const [name,at] of names) {
    if (selected.has(name)) continue;
    if (keep && Object.hasOwn(previous,name)) assets[name]=previous[name];
    else throw Error(at+'缺少图片 · '+name);
  }
  return {assets,selected};
}
