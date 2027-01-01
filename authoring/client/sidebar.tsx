import React,{useLayoutEffect,useMemo,useRef,useState} from 'react';
import {Outline,Node,request,Version} from './api';
import {Dialog} from './dialogs';
import {outlinePositions,type Move} from './placement';

type Props={
  title:string,tree:Outline,current:string,open:(id:string,current:()=>boolean)=>void,
  navigation:()=>()=>boolean,
  dirty:(id:string)=>boolean,refresh:()=>Promise<void>,report:(s:string)=>void
};
function flat(nodes:Node[]):Node[]{
  return nodes.flatMap(n=>[n,...flat(n.children)]);
}
const icons={
  folded:'M9 5l7 7-7 7',open:'M5 9l7 7 7-7',create:'M12 4v16M4 12h16',
  history:'M4 10a8 8 0 1 1 1.4 7M4 4v6h6M12 8v5l3 2',
  page:'M6 3h8l4 4v14H6zM10 11h4M10 15h4',more:'M5 12h.4M12 12h.4M19 12h.4'
};
function Icon({name}:{name:keyof typeof icons}){
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={name==='more'?3.5:2.2} strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]}/></svg>;
}
export function Project({tree,title,current,open,dirty,refresh,report,navigation}:Props){
  const [fold,toggle]=useState(false);
  const [closed,collapse]=useState<string[]>([]);
  const [item,edit]=useState<Node & {treeTag:string}>();
  const [proposed,plan]=useState<{command:Move,direct:boolean}>();
  const [older,show]=useState<{versions:Version[],treeTag:string,more:boolean}>();
  const [busy,lock]=useState(false);
  const [error,fail]=useState('');
  const section=useRef<HTMLElement>(null);
  const returnTo=useRef<HTMLElement|null>(null);
  const focusAfterMove=useRef('');
  const dragging=useRef<{id:string,tag:string}|null>(null);
  const {positions,label,path,preview}=useMemo(()=>outlinePositions(tree,title),[tree,title]);
  const items=Array.from(positions.values(),position=>position.node);
  const descendants=new Set(item?flat([item]).map(n=>n.nodeId):[]);
  const url='/projects/'+tree.projectId+'/tree';
  const parentOf=(id:string)=>positions.get(id)?.parent?.node;
  const condition=item?.treeTag??older?.treeTag??tree.treeTag;
  const stale=condition!==tree.treeTag;
  const target=proposed && preview(proposed.command);
  useLayoutEffect(()=>{
    if(proposed && !proposed.direct)section.current?.querySelector('.move-preview')?.scrollIntoView({block:'nearest'});
  },[proposed]);
  function closeItem(){
    edit(undefined);plan(undefined);
  }
  useLayoutEffect(()=>{
    if(busy || !focusAfterMove.current)return;
    const id=focusAfterMove.current;
    focusAfterMove.current='';
    // 跨层后 React 会重建树行。期间已回正文输入时，不抢回作者的焦点。
    if(document.activeElement!==document.body && !section.current?.contains(document.activeElement))return;
    section.current?.querySelector<HTMLButtonElement>('[data-node="'+CSS.escape(id)+'"]')?.focus();
  },[tree,busy]);
  async function commit(command:object,restore=false,moving?:{id:string,parent:string|null},created?:()=>boolean){
    if(busy || stale)return;
    lock(true);fail('');
    try{
      const {body}=await request(url+(restore?'/restore':''),'POST',command,restore?undefined:condition);
      if(moving){
        focusAfterMove.current=moving.id;
        const ancestors=new Set<string>();
        for(let parent=moving.parent;parent;parent=parentOf(parent)?.nodeId??null)ancestors.add(parent);
        collapse(previous=>previous.filter(id=>!ancestors.has(id)));
      }
      await refresh();
      if(created && !created())return;
      closeItem();show(undefined);toggle(false);
      if(created && body.nodeId)open(body.nodeId,created);
    }catch(e){fail(String(e));report(String(e));await refresh()}
    finally{lock(false)}
  }
  function create(parentId:string|null) {
    const title=prompt('文档标题')?.trim();
    if(title)void commit({op:'create',title,parentId,beforeId:null},false,undefined,navigation());
  }
  async function history(){
    if(busy || stale)return;
    const current=navigation();
    lock(true);
    try{
      fail('');
      const before=older?.versions.at(-1)?.rev;
      const rows:Version[]=(await request(url+'/history'+(before?'?before='+before:''))).body;
      if(!current())return;
      const versions=[...older?.versions??[],...rows];
      if(versions.length)show({versions,treeTag:condition,more:rows.length===30});
      else report('此项目暂无目录历史');
    }
    catch(e){fail(String(e));report(String(e))}
    finally{lock(false)}
  }
  async function restore(rev:number) {
    const current=navigation();
    try{
      const saved:Node[]=(await request(url+'?rev='+rev)).body.children;
      if(!current())return;
      const seen=new Set(flat(saved).map(n=>n.nodeId));
      const extra=items.filter(x=>!seen.has(x.nodeId));
      if(!confirm('恢复目录到第 '+rev+' 版？正文不变。'+(extra.length?'以下后建文档将依次放在根目录末尾：'+extra.map(label).join('、'):'')))return;
      await commit({fromRev:rev,expectedTag:condition,placements:extra.map(n=>({
        nodeId:n.nodeId,parentId:null,beforeId:null
      }))},true);
    }catch(e){fail(String(e))}
  }
  function move(nodeId:string,parentId:string|null,beforeId:string|null){
    if(busy || stale)return;
    const command={nodeId,parentId,beforeId};
    const source=positions.get(nodeId);
    if(!source || !preview(command)){report('无法移动到此处，请检查父级和相邻文章');return}
    if(!item){
      navigation();fail('');
      returnTo.current=section.current?.querySelector('[data-node="'+CSS.escape(nodeId)+'"]')??null;
      edit({...source.node,treeTag:tree.treeTag});
    }
    plan({command,direct:!item});
  }
  function confirmMove(){
    if(!proposed || !target || target.same || stale || busy || item?.nodeId!==proposed.command.nodeId)return;
    const {nodeId,parentId}=proposed.command;
    void commit({op:'move',...proposed.command},false,{id:nodeId,parent:parentId});
  }
  function neighbor(id:string,offset:-1|1) {
    const parent=parentOf(id);
    const siblings=parent?.children??tree.children;
    const i=siblings.findIndex(n=>n.nodeId===id);
    if(i<0 || !siblings[i+offset])return;
    const anchor=offset===-1?siblings[i-1]:siblings[i+2];
    return ()=>move(id,parent?.nodeId??null,anchor?.nodeId??null);
  }
  function changeLevel(id:string,indent:boolean) {
    const parent=parentOf(id);
    if(indent){
      const siblings=parent?.children??tree.children;
      const previous=siblings[siblings.findIndex(n=>n.nodeId===id)-1];
      if(previous)return move(id,previous.nodeId,null);
    }else if(parent){
      const grandparent=parentOf(parent.nodeId);
      const siblings=grandparent?.children??tree.children;
      const next=siblings[siblings.indexOf(parent)+1];
      return move(id,grandparent?.nodeId??null,next?.nodeId??null);
    }
  }
  function branch(nodes:Node[],parentId:string|null):React.ReactNode {
    return <ul>{nodes.map(n=>{
      const id=n.nodeId;
      const hidden=closed.includes(id);
      const position=positions.get(id)!;
      return <li key={id}>
        <div className={'entry '+(id===current?'selected':'')} draggable onDragStart={e=>{
          dragging.current={id,tag:tree.treeTag};
          e.dataTransfer.setData('text/x-axial-'+tree.projectId,id);
        }} onDragEnd={()=>{dragging.current=null}}
          onDragOver={e=>e.preventDefault()} onDrop={e=>{
            e.preventDefault();const from=e.dataTransfer.getData('text/x-axial-'+tree.projectId);
            const start=dragging.current;
            dragging.current=null;
            if(!start || start.id!==from || from===id)return;
            if(start.tag!==tree.treeTag){report('拖动时目录已变化，请重新选择位置');return}
            void move(from,e.shiftKey?id:parentId,e.shiftKey?null:id);
          }}>
          {n.children.length?<button aria-label={(hidden?'展开':'折叠')+path(id)+'的子文章'} aria-expanded={!hidden}
            onClick={()=>collapse(hidden?closed.filter(k=>k!==id):[...closed,id])}><Icon name={hidden?'folded':'open'}/></button>
            :<span className="leaf"><Icon name="page"/></span>}
          <button className="name" data-node={id} title={label(n)} aria-current={id===current?'page':undefined}
            aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight" onClick={()=>open(id,navigation())} onKeyDown={e=>{
            if(!e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing)return;
            if(e.key==='ArrowUp'||e.key==='ArrowDown'){
              e.preventDefault();void neighbor(id,e.key==='ArrowUp'?-1:1)?.();
            }else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
              e.preventDefault();void changeLevel(id,e.key==='ArrowRight');
            }
          }}>{dirty(id)?'● ':''}{label(n)}{position.duplicate && <small className="ordinal">{position.number}</small>}</button>
          <button aria-label={'管理 '+path(id)} onClick={event=>{
            returnTo.current=event.currentTarget;
            navigation();fail('');plan(undefined);edit({...n,treeTag:tree.treeTag});
          }}><Icon name="more"/></button>
        </div>
        {!hidden && !!n.children.length && branch(n.children,id)}
      </li>;
    })}</ul>
  }
  return <section ref={section} className="project">
    <div className="row"><button className="name" aria-expanded={!fold} onClick={()=>toggle(!fold)}><Icon name={fold?'folded':'open'}/>{title}</button>
      <button title="目录历史" aria-label="目录历史" disabled={busy} onClick={event=>{returnTo.current=event.currentTarget;void history()}}><Icon name="history"/></button>
      <button title="新建文档" aria-label={'新建'+title+'文档'} disabled={busy} onClick={()=>create(null)}><Icon name="create"/></button>
    </div>
    {!fold && branch(tree.children,null)}
    {item && <Dialog title={proposed?.direct?'核对移动位置':'管理文稿'} returnTo={returnTo.current} close={()=>{if(!busy)closeItem()}}>
      <fieldset disabled={busy||stale}>
      {!proposed?.direct && <>
      <p className="node-path">当前文稿 · {path(item.nodeId)}</p>
      <button onClick={()=>{closeItem();collapse(closed.filter(id=>id!==item.nodeId));create(item.nodeId)}}>＋ 新建子文档</button>
      {([-1,1] as const).map(offset=>{
        const action=neighbor(item.nodeId,offset);
        return <button key={offset} disabled={busy||!action} onClick={action}>{offset===-1?'上移':'下移'}</button>;
      })}
      <label>移到目标父级的末尾<select value={proposed?.command.beforeId===null?proposed.command.parentId??'':''} disabled={busy} onChange={e=>move(item.nodeId,e.target.value,null)}>
        <option value="" disabled>选择父级</option>
        {items.filter(n=>!descendants.has(n.nodeId)).map(n=><option key={n.nodeId} value={n.nodeId}>{path(n.nodeId)}</option>)}
      </select></label>
      <button onClick={()=>move(item.nodeId,null,null)}>移至项目根目录末尾</button>
      </>}
      {proposed && target && <div className="move-preview" aria-live="polite"
        data-parent={proposed.command.parentId??''} data-previous={target.previous??''} data-next={target.next??''}>
        <dl>
          {proposed.direct && <><dt>移动文稿</dt><dd>{target.source}</dd></>}
          <dt>目标父级</dt><dd>{target.parent}</dd>
          <dt>前一篇</dt><dd>{target.previous?path(target.previous):'无，放在首位'}</dd>
          <dt>后一篇</dt><dd>{target.next?path(target.next):'无，放在末尾'}</dd>
        </dl>
        {target.same && <p>已经在这个位置。</p>}
        <button className="primary" data-dialog-focus={proposed.direct?'':undefined}
          disabled={busy||stale||target.same} onClick={confirmMove}>确认移动</button>
      </div>}
      {!proposed?.direct && <>
      <p>编号是当前目录顺序。拖到目标文章之前，按住 Shift 拖动可移到其子文档末尾。聚焦标题后，按 Alt + ↑ 或 ↓ 调序，Alt + → 移入上一篇，Alt + ← 移到父文之后。核对位置后确认移动。</p>
      {(['label','intro'] as const).map(key=><form key={key} onSubmit={e=>{
        e.preventDefault();
        const value=String(new FormData(e.currentTarget).get('value')).trim()||null;
        void commit({op:key==='label'?'setLabel':'setIntro',nodeId:item.nodeId,value});
      }}><label>{key==='label'?'目录别名':'项目推荐语'}<input name="value" defaultValue={item[key]??''} placeholder={key==='label'?'默认使用标题':'默认使用摘要'}/></label><button disabled={busy}>保存</button></form>)}
      </>}
      </fieldset>
      <p role="alert">{stale?'目录已变化，请关闭后重新核对位置和文案':error}</p>
    </Dialog>}
    {older && <Dialog title="目录历史" returnTo={returnTo.current} close={()=>{if(!busy){navigation();show(undefined)}}}>
      {older.versions.map(v=><button key={v.rev} disabled={busy||stale||v.rev===tree.treeRev} onClick={()=>restore(v.rev)}>恢复第 {v.rev} 版 · {new Date(v.savedAt).toLocaleString()}</button>)}
      {older.more && <button disabled={busy||stale} onClick={history}>更早版本</button>}
      <p role="alert">{stale?'目录已变化，请关闭后重新查看历史':error}</p>
    </Dialog>}
  </section>
}
