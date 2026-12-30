const frame=document.querySelector('iframe');
const summary=document.querySelector('p');
// 混跑时保留前一页创建的同名稿、嵌套分支和目录历史。
const mixed=location.search==='?mixed';
const cases=mixed
  ? [[1366,'images'],[1366,'tree'],[1366,'paired'],[390,'tree']]
  : [1366,820,390,320].map(width=>[width,'width='+width]);
let index=0;
function next(){
  const [width,query]=cases[index];
  frame.width=width;
  frame.height=800;
  frame.src='/sample?'+query;
}
window.addEventListener('message',event=>{
  if(event.origin!==location.origin || event.source!==frame.contentWindow || index>=cases.length)return;
  if(!['passed','failed'].includes(event.data))return;
  const [width,query]=cases[index];
  const label=mixed?query+' '+width:width;
  summary.textContent+=' · '+label+(event.data==='passed'?' 通过':' 失败');
  if(++index<cases.length)next();
});
next();
