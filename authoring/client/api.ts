import {Draft,sessionInterrupted} from '../save.mjs';
let csrf='';
let generation=0;
// 页面返回时只让最新一次会话确认更新凭据。隐藏不取消已送出的文稿保存。
let sessionView=0;
export function advanceSessionView(){
  const ticket=++sessionView;
  return ()=>ticket===sessionView;
}
export function invalidateSession(){
  generation++;
  csrf='';
}
export type Data={source:string,sourceName:string|null,assets:Record<string,string>,nodeId:string,articleId:string,rev:number};
export type Node={nodeId:string,label:string|null,intro:string|null,children:Node[]};
export type Outline={projectId:string,children:Node[],treeTag:string,treeRev:number,documents:{nodeId:string,title:string,rev:number}[]};
export type Version={rev:number,savedAt:string,restoredFrom:number|null};
export type Snapshot={body:Data,tag:string};
export class Failure extends Error {
  constructor(readonly status:number,message:string,readonly code?:string){super(message)}
}
export class SessionChanged extends Failure {
  constructor(){super(401,'会话已更换')}
}
export class Disconnected extends Error {
  constructor(){super('连接中断，请检查网络后重试')}
}
const messages:Record<string,string>={
  MANAGED_FIELD:'不能修改文章身份、所属项目或发布信息',
  INVALID_ANCHOR:'目标位置已改变',INVALID_PARENT:'不能移动到自身或后代',
  REVISION_CONFLICT:'已有新版，请重新对照',IMAGE_FORMAT:'图片类型与内容不符',
  IMAGE_NAME:'请检查文件名和图片格式',SESSION_REQUIRED:'登录已过期',LOGIN_LIMIT:'请稍后再登录',
  LOGIN_FAILED:'登录失败',REQUEST_LIMIT:'文件过大',IMAGE_LIMIT:'图片超过限制',
  INVALID_TREE:'请为后建文档指定位置',CSRF_REQUIRED:'请重新登录'
};
function rejection(status:number,code?:string){
  const detail=code && messages[code];
  const error=new Failure(status,detail || '请求失败（HTTP '+status+'），请重新核对后重试',code);
  // 无法读取 403 的具体原因时仍隐藏私稿，但不能据此把业务拒绝视作可重放。
  if(sessionInterrupted(error) || (status===403 && !code))window.dispatchEvent(new Event('locked'));
  return error;
}
export async function request(path:string, method='GET',data?:unknown, tag?:string,id?:string) {
  if(path==='/session' && method==='POST')invalidateSession();
  const started=generation,view=sessionView;
  const headers:Record<string,string>={};
  if(method!=='GET') {
    if(csrf) headers['X-CSRF-Token']=csrf;
    if(tag) headers['If-Match']=tag;
    headers['Idempotency-Key']=id??crypto.randomUUID();
    if(data instanceof File){
      headers['Content-Type']=data.type;
      headers['X-File-Name']=encodeURIComponent(data.name);
      headers['X-File-Size']=String(data.size);
    }else if(data) headers['Content-Type']='application/json';
  }
  const bodyBytes=data instanceof File?data:JSON.stringify(data);
  const assertCurrent=()=>{
    if(started!==generation || (path==='/session' && method!=='DELETE' && view!==sessionView))throw new SessionChanged();
  };
  let response:Response|undefined,body;
  try{
    response=await fetch('/api/v1'+path,{method,headers,cache:'no-store',
      body:bodyBytes,signal:AbortSignal.timeout(30000)});
    body=response.status===204?{}:await response.json();
  }catch(e){
    // 先排除旧会话。已收到的拒绝不因响应体中断而变成可取回本页输入的断线。
    assertCurrent();
    if(response && !response.ok)throw rejection(response.status);
    if(e instanceof TypeError || (e instanceof DOMException && e.name==='TimeoutError'))throw new Disconnected();
    if(e instanceof SyntaxError)throw Error('服务器回执无法解析，请重试');
    throw e;
  }
  assertCurrent();
  if(!response.ok)throw rejection(response.status,body?.code);
  if(path==='/session')csrf=body.csrf??'';
  if(method!=='GET' && path!=='/session' && response.headers.get('idempotency-key')!==headers['Idempotency-Key']){
    throw new Error('保存回执与操作不符，请重试');
  }
  return {body,tag:response.headers.get('etag')??''};
}
export function draftFor(path:string,s:Snapshot,notify:()=>void,beforeWrite?:()=>void) {
  if(!s.body.nodeId || !s.body.articleId || !path.endsWith('/docs/'+s.body.nodeId))throw Error('读取结果与所选文稿不符');
  return new Draft(s.body,s.tag,async({value,id,tag}:{value:Data,id:string,tag:string})=>{
    beforeWrite?.();
    if(value.nodeId!==s.body.nodeId || value.articleId!==s.body.articleId)throw Error('保存目标与所选文稿不符');
    const {source,sourceName,assets}=value;
    return (await request(path,'PUT',{source,sourceName,assets},tag,id)).body;
  },notify);
}
export const address=(p:string,n:string)=>'/projects/'+p+'/docs/'+n;
export const imageAddress=(path:string,id:string)=>'/api/v1'+path+'/assets/'+encodeURIComponent(id);

export async function imageBytes(path:string,id:string,signal:AbortSignal){
  const started=generation;
  const response=await fetch(imageAddress(path,id),{cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(30000)])});
  if(started!==generation)throw new SessionChanged();
  if(response.status===401)window.dispatchEvent(new Event('locked'));
  if(!response.ok)throw new Failure(response.status,'旧图读取失败');
  const bytes=new Uint8Array(await response.arrayBuffer());
  if(started!==generation)throw new SessionChanged();
  return bytes;
}
