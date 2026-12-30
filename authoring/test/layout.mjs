const frame=document.querySelector('iframe');
const summary=document.querySelector('p');
const widths=[1366,820,390,320];
let index=0;
function next(){
  frame.width=widths[index];
  frame.height=800;
  frame.src='/sample?width='+widths[index];
}
window.addEventListener('message',event=>{
  if(event.origin!==location.origin || event.source!==frame.contentWindow || index>=widths.length)return;
  if(!['passed','failed'].includes(event.data))return;
  summary.textContent+=' · '+widths[index]+(event.data==='passed'?' 通过':' 失败');
  if(++index<widths.length)next();
});
next();
