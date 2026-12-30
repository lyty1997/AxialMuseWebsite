import {readAndValidateLockfile} from '../scripts/quality/lib/supply-chain/lockfile.mjs';
import {readAndValidateManifest} from '../scripts/quality/lib/supply-chain/config.mjs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

export const requested = Object.freeze({
  webpack:'5.108.4','@codemirror/state':'6.7.6',
  '@codemirror/view':'6.44.5','@codemirror/language':'6.13.1',
  '@codemirror/commands':'6.11.2','@codemirror/lang-markdown':'6.5.3'
});

function graph(root) {
  const manifest=readAndValidateManifest(root);
  const {packages}=readAndValidateLockfile(root,manifest);
  return packages;
}

// SPDX 会按包身份合并路径。这里要检查同一消费者能否仍找到原安装位置，
// 包括原来没有解析到、现在却被新增节点满足的可选依赖。
function location(packages,consumer,name) {
  let parent=consumer;
  for(;;){
    const key=(parent?parent+'/':'')+'node_modules/'+name;
    if(Object.hasOwn(packages,key))return key;
    if(!parent)return null;
    const i=parent.lastIndexOf('/node_modules/');
    parent=i<0?'':parent.slice(0,i);
  }
}

// 只区分候选差异，不能签发准入证据或修改锁文件。
export function compare(before,after) {
  const paths=o=>Object.keys(o).filter(Boolean);
  const old=paths(before);
  const added=paths(after).filter(k=>!Object.hasOwn(before,k));
  const removed=old.filter(k=>!Object.hasOwn(after,k));
  const moved=old.filter(k=>after[k] && before[k].version!==after[k].version);
  const changedBytes=old.filter(k=>after[k] && before[k].version===after[k].version &&
    before[k].integrity!==after[k].integrity);
  // webpack 原本已由主站间接引入。仅找到同版节点不能证明作者端声明了它。
  const dev=after['']?.devDependencies;
  const missing=Object.keys(requested).filter(k=>dev?.[k]!==requested[k] ||
    after['node_modules/'+k]?.version!==requested[k]);
  // 复用原有 TypeScript 声明，不能只保留同版的传递依赖或扩大允许的版本范围。
  if(!dev?.typescript || dev.typescript!==before['']?.devDependencies?.typescript ||
    after['node_modules/typescript']?.version!=='6.0.3')missing.push('typescript');
  const residual=paths(after).filter(k=>/(?:^|\/)node_modules\/(?:esbuild|@esbuild\/[^/]+|fastify|@fastify\/[^/]+|abstract-logging)$/.test(k));
  const redirected=[];
  for(const [consumer,entry] of Object.entries(before)) {
    if(!after[consumer]) continue;
    const dependencies={...entry.dependencies,...entry.optionalDependencies,...entry.peerDependencies,
      ...(!consumer && entry.devDependencies)};
    for(const name of Object.keys(dependencies)){
      const from=location(before,consumer,name),to=location(after,consumer,name);
      if(from!==to)redirected.push({consumer,name,from,to});
    }
  }
  return {added,removed,moved,changedBytes,missing,residual,redirected};
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const [a,b]=process.argv.slice(2);
  if(!a || !b) throw Error('须指定基线与候选的根目录');
  const result=compare(graph(resolve(a)),graph(resolve(b)));
  console.log(Object.fromEntries(Object.entries(result).map(([k,v])=>[k,v.length])));
  if(result.moved.length||result.removed.length||result.changedBytes.length||result.missing.length||result.residual.length||result.redirected.length)process.exitCode=1;
}
