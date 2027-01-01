import React,{useEffect,useLayoutEffect,useRef,useState} from 'react';
import {containTabs,focusVisible} from './focus';
import {request,Data,Version,Snapshot} from './api';
import {Comparison,version} from './comparison';
import {bindings,type Draft} from '../save.mjs';
import {editVisibleBuffer,normalize,textBuffer} from '../text.mjs';

// 暂停动作期间保留键盘位置。永久不可用的选择仍使用原生 disabled。
export function DialogAction({busy,onClick,...props}:React.ComponentProps<'button'> & {busy:boolean}){
  return <button {...props} type="button" aria-disabled={busy||undefined} onClick={busy?undefined:onClick}/>;
}

export function Dialog({title,children,close,returnTo,notice,busy=false}:{
  title:string,children:React.ReactNode,close:()=>void,returnTo?:HTMLElement|null,notice?:string,busy?:boolean
}) {
  const ref=useRef<HTMLDialogElement>(null);
  const scroll=useRef<HTMLDivElement>(null);
  const feedback=useRef<HTMLParagraphElement>(null);
  const lastControl=useRef<HTMLElement|null>(null);
  useLayoutEffect(()=>{
    const dialog=ref.current!;
    const origin=returnTo??document.activeElement;
    const host=dialog.closest('article,aside');
    dialog.showModal();
    focusVisible(dialog.querySelector('[data-dialog-focus]'));
    return ()=>{
      dialog.close();
      if(focusVisible(origin))return;
      for(const selector of ['.entry.selected .name','.row .name','.status','.menu']){
        if(focusVisible(host?.querySelector(selector)))break;
      }
    };
  },[]);
  useLayoutEffect(()=>{
    // 合并和重试可能互换整组控件。仅当原焦点随控件移除时，才交给新面板的入口。
    const dialog=ref.current!;
    if(dialog.open && lastControl.current && !lastControl.current.isConnected && document.activeElement===document.body){
      if(!focusVisible(dialog.querySelector('[data-dialog-focus]')))focusVisible(dialog.querySelector('header button'));
    }
  });
  useLayoutEffect(()=>{
    const alert=feedback.current,panel=scroll.current;
    if(!alert || !panel || !notice)return;
    alert.scrollTop=0;
    const active=document.activeElement;
    let top=panel.scrollTop;
    const fit=()=>{
      // 图片和日期可能晚于错误到达。只在作者尚未滚动或移焦时保留操作位置。
      if(active && document.activeElement===active && panel.contains(active) && panel.scrollTop===top){
        active.scrollIntoView({block:'nearest'});
        top=panel.scrollTop;
      }
      alert.tabIndex=alert.scrollHeight>alert.clientHeight?0:-1;
    };
    fit();
    const resize=new ResizeObserver(fit);
    resize.observe(alert);
    resize.observe(panel.firstElementChild!);
    return ()=>{resize.disconnect();alert.removeAttribute('tabindex')};
  },[notice]);
  // 长对照只滚动内容，另给反馈留出空间。即使错误相同，也不需要移动焦点来重新提示。
  const content=<><header><h2>{title}</h2><DialogAction busy={busy} onClick={close}>关闭</DialogAction></header>{children}</>;
  return <dialog ref={ref} onKeyDown={containTabs} onCancel={e=>{e.preventDefault();if(!busy)close()}} aria-label={title}
    onFocusCapture={e=>{lastControl.current=e.target}} className={notice===undefined?undefined:'with-notice'}>
    {notice===undefined?content:<>
      <div ref={scroll} className="dialog-body"><div>{content}</div></div>
      <p ref={feedback} role="alert">{notice}</p>
    </>}
  </dialog>;
}

export type Props={draft:Draft,path:string,tag:string,returnTo?:HTMLElement|null,assertActive:()=>void,close:()=>void,updated:()=>void};
const versionError=(e:unknown)=>e instanceof Error?e.message:'版本操作未完成，请核对后重试';
export function Compare({draft,path,close,updated,assertActive,returnTo}:Props){
  const [remote,set]=useState<Snapshot>();
  const [text,edit]=useState(()=>textBuffer(draft.value.source,draft.value.endings));
  const [useLatest,preferLatest]=useState(false);
  const [error,fail]=useState('');
  useEffect(()=>{request(path).then(latest=>{
    assertActive();
    if(latest.body.nodeId!==draft.base.nodeId || latest.body.articleId!==draft.base.articleId)throw Error('对照稿件不符');
    set(latest);
  }).catch(e=>fail(versionError(e)))},[path]);
  function resolve(chosen:object|null){
    if(!remote)return;
    try{
      assertActive();
      draft.resolve(remote.body,remote.tag,chosen);
      updated();
      if(chosen)void draft.flush();
    }catch(e){fail(versionError(e))}
  }
  return <Dialog title="另一页已修改这篇文章" close={close} returnTo={returnTo} notice={error}>
    {remote && <>
      <Comparison path={path} decision={{index:useLatest?2:1,action:'合并后'}} sides={[
        version(`原稿 · 第 ${draft.base.rev} 版`,draft.base),
        {label:'本页修改',source:draft.value.source,editedAt:draft.editedAt,...draft.images},
        version(`最新私稿 · 第 ${remote.body.rev} 版`,remote.body)
      ]}/>
      <label>合并结果<textarea value={normalize(text.source)} onChange={e=>edit(editVisibleBuffer(text,e.target.value))}/></label>
      <label><input type="checkbox" checked={useLatest} onChange={e=>preferLatest(e.target.checked)}/> 使用最新稿的配图，未勾选时保留本页配图</label>
      <footer><button onClick={()=>{if(confirm('放弃本页改动并采用最新私稿？')){
        resolve(null);
      }}}>采用最新稿</button>
      <button className="primary" onClick={()=>{
        resolve({...text,...(useLatest?bindings(remote.body):draft.images),sourceName:draft.value.sourceName});
      }}>保存合并结果</button></footer>
    </>}
  </Dialog>;
}
export function History({draft,path,tag,updated,close,assertActive,returnTo}:Props){
  const [list,set]=useState<Version[]>([]);
  const [hasMore,paginate]=useState(false);
  const [firstAdded,remember]=useState<number>();
  const [old,select]=useState<Data>();
  const [error,fail]=useState('');
  const [busy,lock]=useState(false);
  const op=useRef(crypto.randomUUID());
  async function more(before?:number){
    lock(true);fail('');
    try {
      const entries=(await request(path+'/history'+(before?'?before='+before:''))).body;
      assertActive();
      set(existing=>before?[...existing,...entries]:entries);
      if(before)remember(entries[0]?.rev??before);
      paginate(entries.length===30);
    }catch(e){fail(versionError(e))}finally{lock(false)}
  }
  useEffect(()=>{void more()},[path]);
  async function restore(){
    if(!old || busy)return;
    lock(true);fail('');
    try {
      assertActive();
      draft.checkRestore(old,tag);
      const result=await request(path+'/restore','POST',{fromRev:old.rev,expectedTag:tag},undefined,op.current);
      assertActive();
      draft.restored(old,tag,result.body);
      updated();
    }catch(e){fail(versionError(e));lock(false)}
  }
  const before=list.at(-1)?.rev;
  return <Dialog title="版本历史" busy={busy} close={close} returnTo={returnTo} notice={error}>
    <div className="versions" aria-busy={busy}>{list.map(x=><DialogAction key={x.rev} busy={busy}
      data-dialog-focus={x.rev===firstAdded?'':undefined} onClick={async()=>{
      lock(true);fail('');select(undefined);
      try{
        const snapshot=(await request(path+'?rev='+x.rev)).body;
        assertActive();
        if(snapshot.rev!==x.rev || snapshot.nodeId!==draft.base.nodeId || snapshot.articleId!==draft.base.articleId)throw Error('历史版本与选择不符');
        select(snapshot);op.current=crypto.randomUUID()
      }
      catch(e){fail(versionError(e))}finally{lock(false)}
    }}>第 {x.rev} 版 · {new Date(x.savedAt).toLocaleString()}{x.restoredFrom?' · 恢复自 '+x.restoredFrom:''}</DialogAction>)}
    {hasMore && <DialogAction key={'before-'+before} busy={busy} onClick={()=>more(before)}>更早版本</DialogAction>}</div>
    {old && <><Comparison path={path} decision={{index:0,action:'恢复后'}} sides={[
      version(`第 ${old.rev} 版`,old,list.find(v=>v.rev===old.rev)?.savedAt),
      version('当前私稿 · 第 '+draft.base.rev+' 版',draft.value,list.find(v=>v.rev===draft.base.rev)?.savedAt)
    ]}/>
      <DialogAction className="primary" busy={busy} disabled={old.rev===draft.base.rev}
        onClick={restore}>将此版正文及配图恢复为新版本</DialogAction></>}
  </Dialog>;
}
