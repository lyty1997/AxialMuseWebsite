import React,{useState} from 'react';
import {Outline,Node,request,Version} from './api';
import {Dialog} from './dialogs';

type Props={
  title:string,tree:Outline,current:string,open:(id:string)=>void,
  dirty:(id:string)=>boolean,refresh:()=>Promise<void>,report:(s:string)=>void
};
function flat(nodes:Node[]):Node[]{
  return nodes.flatMap(n=>[n,...flat(n.children)]);
}
export function Project({tree,title,current,open,dirty,refresh,report}:Props){
  const [fold,toggle]=useState(false);
  const [closed,collapse]=useState<string[]>([]);
  const [item,edit]=useState<Node>();
  const [older,show]=useState<Version[]>([]);
  const [busy,lock]=useState(false);
  const [error,fail]=useState('');
  const items=flat(tree.children);
  const meta=new Map(tree.documents.map(x=>[x.nodeId,x.title]));
  const url='/projects/'+tree.projectId+'/tree';
  const label=(n:Node)=>n.label??meta.get(n.nodeId);
  async function commit(command:object,restore=false){
    if(busy)return;
    lock(true);fail('');
    try{
      const {body}=await request(url+(restore?'/restore':''),'POST',command,restore?undefined:tree.treeTag);
      await refresh();
      edit(undefined);show([]);toggle(false);
      if(body.nodeId)open(body.nodeId);
    }catch(e){fail(String(e));report(String(e));await refresh()}
    finally{lock(false)}
  }
  function create(parentId:string|null) {
    const title=prompt('文档标题')?.trim();
    if(title)void commit({op:'create',title,parentId,beforeId:null});
  }
  async function history(){
    try{show((await request(url+'/history')).body)}
    catch(e){report(String(e))}
  }
  async function restore(rev:number) {
    try{
      const saved:Node[]=(await request(url+'?rev='+rev)).body.children;
      const seen=new Set(flat(saved).map(n=>n.nodeId));
      const extra=items.filter(x=>!seen.has(x.nodeId));
      if(!confirm('恢复目录到第 '+rev+' 版？正文不变。'+(extra.length?'以下后建文档将依次放在根目录末尾：'+extra.map(label).join('、'):'')))return;
      await commit({fromRev:rev,expectedTag:tree.treeTag,placements:extra.map(n=>({
        nodeId:n.nodeId,parentId:null,beforeId:null
      }))},true);
    }catch(e){fail(String(e))}
  }
  const move=(nodeId:string,parentId:string|null,beforeId:string|null)=>commit({op:'move',nodeId,parentId,beforeId});
  function neighbor(id:string,offset:-1|1) {
    const parent=items.find(n=>n.children.some(child=>child.nodeId===id));
    const siblings=parent?.children??tree.children;
    const i=siblings.findIndex(n=>n.nodeId===id);
    if(i<0 || !siblings[i+offset])return;
    const anchor=offset===-1?siblings[i-1]:siblings[i+2];
    return ()=>move(id,parent?.nodeId??null,anchor?.nodeId??null);
  }
  function branch(nodes:Node[],parentId:string|null):React.ReactNode {
    return <ul>{nodes.map(n=>{
      const id=n.nodeId;
      const hidden=closed.includes(id);
      return <li key={id}>
        <div className={'entry '+(id===current?'selected':'')} draggable onDragStart={e=>e.dataTransfer.setData('text/x-axial-'+tree.projectId,id)}
          onDragOver={e=>e.preventDefault()} onDrop={e=>{
            e.preventDefault();const from=e.dataTransfer.getData('text/x-axial-'+tree.projectId);
            if(from && from!==id)void move(from,e.shiftKey?id:parentId,e.shiftKey?null:id);
          }}>
          {n.children.length?<button aria-label="展开或折叠子文章" aria-expanded={!hidden} onClick={()=>collapse(hidden?closed.filter(k=>k!==id):[...closed,id])}>{hidden?'▸':'▾'}</button>:<span className="leaf">▤</span>}
          <button className="name" title={label(n)} onClick={()=>open(id)} onKeyDown={e=>{
            if(!e.altKey)return;
            if(e.key==='ArrowUp'||e.key==='ArrowDown'){
              e.preventDefault();void neighbor(id,e.key==='ArrowUp'?-1:1)?.();
            }
          }}>{dirty(id)?'● ':''}{label(n)}</button>
          <button aria-label={'管理'+label(n)} onClick={()=>{fail('');edit(n)}}>···</button>
        </div>
        {!hidden && !!n.children.length && branch(n.children,id)}
      </li>;
    })}</ul>
  }
  return <section className="project">
    <div className="row"><button className="name" aria-expanded={!fold} onClick={()=>toggle(!fold)}>{fold?'▸':'▾'}　{title}</button>
      <button title="目录历史" aria-label="目录历史" onClick={history}>↺</button>
      <button title="新建文档" aria-label={'新建'+title+'文档'} disabled={busy} onClick={()=>create(null)}>＋</button>
    </div>
    {!fold && branch(tree.children,null)}
    {item && <Dialog title={label(item)??''} close={()=>edit(undefined)}>
      <button onClick={()=>{edit(undefined);collapse(closed.filter(id=>id!==item.nodeId));create(item.nodeId)}}>＋ 新建子文档</button>
      {([-1,1] as const).map(offset=>{
        const action=neighbor(item.nodeId,offset);
        return <button key={offset} disabled={busy||!action} onClick={action}>{offset===-1?'上移':'下移'}</button>;
      })}
      <label>移动到以下节点末尾<select defaultValue="" disabled={busy} onChange={e=>void move(item.nodeId,e.target.value||null,null)}>
        <option value="" disabled>选择父级</option>
        {items.filter(n=>!flat([item]).includes(n)).map(n=><option key={n.nodeId} value={n.nodeId}>{label(n)}</option>)}
      </select></label>
      <button onClick={()=>move(item.nodeId,null,null)}>移至项目根目录末尾</button>
      <p>拖到同级文章上方排序，按住 Shift 拖动可设为子文档。键盘使用 Alt + ↑ / ↓。</p>
      {(['label','intro'] as const).map(key=><form key={key} onSubmit={e=>{
        e.preventDefault();
        const value=String(new FormData(e.currentTarget).get('value')).trim()||null;
        void commit({op:key==='label'?'setLabel':'setIntro',nodeId:item.nodeId,value});
      }}><label>{key==='label'?'目录别名':'项目推荐语'}<input name="value" defaultValue={item[key]??''} placeholder={key==='label'?'默认使用标题':'默认使用摘要'}/></label><button disabled={busy}>保存</button></form>)}
      <p role="alert">{error}</p>
    </Dialog>}
    {older.length>0 && <Dialog title="目录历史" close={()=>show([])}>
      {older.map(v=><button key={v.rev} disabled={busy||v.rev===tree.treeRev} onClick={()=>restore(v.rev)}>恢复第 {v.rev} 版 · {new Date(v.savedAt).toLocaleString()}</button>)}
      <p role="alert">{error}</p>
    </Dialog>}
  </section>
}
