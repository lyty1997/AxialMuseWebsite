// 独立的本机回归样本，只用内存数据库和一次性合成作者，不接收真实运行参数。
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pagePolicy} from '../http.mjs';
import {app} from '../server.mjs';
import {verifier} from '../session.mjs';

const origin='http://localhost:8935';
const value=randomUUID();
const script=readFileSync(new URL('./page-check.mjs',import.meta.url),'utf8');
const pages=new Map();
function page(path,body,policy,type='text/html'){
  pages.set('GET '+path,()=>({body,headers:{'content-type':type+'; charset=utf-8','content-security-policy':policy}}));
}
// 只有合成样本允许在本站的多尺寸自测页内展示。正式入口仍禁止嵌套。
page('/mobile','<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>窄屏回归</title><link rel="stylesheet" href="/style.css"><iframe title="样稿" frameborder="0" width="390" height="844" src="/sample"></iframe></html>',
  "default-src 'none'; style-src 'self'; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'");
page('/layout','<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>写作空间 · 布局回归</title><p>正在检查页面</p><iframe title="样稿"></iframe><script src="/layout.js"></script></html>',
  "default-src 'none'; script-src 'self'; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'");
page('/layout.js',readFileSync(new URL('./layout.mjs',import.meta.url),'utf8'),pagePolicy,'text/javascript');
const nested=pagePolicy.replace("frame-ancestors 'none'","frame-ancestors 'self'");
page('/peer','<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>第二个编辑窗口</title><link rel="stylesheet" href="/style.css"><main></main><script src="/app.js" defer></script></html>',nested);
page('/sample','<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>写作空间 · 合成样稿</title><link rel="stylesheet" href="/style.css"><main></main><script src="/app.js" defer></script><script src="/check.js" defer></script></html>',nested+"; frame-src 'self'");
page('/check.js','const sample='+JSON.stringify(value)+';\n'+script,pagePolicy,'text/javascript');
page('/workspace.js',readFileSync(new URL('./workspace-check.mjs',import.meta.url),'utf8'),pagePolicy,'text/javascript');
for(const name of ['browser-fixture.mjs','sync-check.mjs','dialog-check.mjs']){
  page('/'+name,readFileSync(new URL(name,import.meta.url),'utf8'),pagePolicy,'text/javascript');
}
// 必须先装入时序控制器，才能在表单第一次可见时提交并完整观察启动查询。
page('/login-check','<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>会话时序回归</title><link rel="stylesheet" href="/style.css"><main></main><script src="/login-check.js" defer></script><script src="/app.js" defer></script></html>',pagePolicy);
page('/login-check.js','const sample='+JSON.stringify(value)+';\n'+readFileSync(new URL('./session-check.mjs',import.meta.url),'utf8'),pagePolicy,'text/javascript');
pages.set('POST /check',req=>{
  const line=req.bytes.toString();
  if(req.headers.origin===origin && /^[a-z0-9 :._-]{1,120}$/i.test(line))console.log('page',line);
  return {status:204};
});
const instance=await app({path:':memory:',origin,account:await verifier(value)},pages);
await instance.listen(8935);
console.log('sample ready');
setTimeout(()=>instance.close(),20*60*1000);
