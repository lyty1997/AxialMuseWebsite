// 在合成页面内控制回执交付，读回真实服务状态。只向测试控制台报告固定的检查名。
const base='/api/v1/projects/docrestore/';
const doc=id=>base+'docs/'+id;
const transition=()=>document.dispatchEvent(new Event('visibilitychange'));
const paint=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
function interrupted(status){
  const stream=new ReadableStream({start(controller){controller.error(new TypeError('Failed to fetch'))}});
  return new Response(stream,{status});
}
function input(field,value){
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,value);
  field.dispatchEvent(new Event('input',{bubbles:true}));
}

async function fixture(){
  const real=window.fetch.bind(window);
  const csrf=(await (await real('/api/v1/session')).json()).csrf;
  async function read(path){
    const response=await real(path);
    if(!response.ok)throw Error();
    return {body:await response.json(),tag:response.headers.get('etag')};
  }
  async function write(url,method,tag,data){
    const r=await real(url,{method,headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,
      'Idempotency-Key':crypto.randomUUID(),'If-Match':tag},body:JSON.stringify(data)});
    if(!r.ok)throw Error();
    return r.json();
  }
  async function create(title){
    const {tag}=await read(base+'tree');
    return (await write(base+'tree','POST',tag,{op:'create',title,parentId:null,beforeId:null})).nodeId;
  }
  async function append(id,text){
    const {tag,body:{source,assets,sourceName}}=await read(doc(id));
    await write(doc(id),'PUT',tag,{source:source+text,assets,sourceName});
  }
  return {real,read,write,create,append};
}

export {base,doc,transition,paint,interrupted,input,fixture};
