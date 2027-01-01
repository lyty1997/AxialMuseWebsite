import React,{useEffect,useRef,useState} from 'react';
import {request,Data,Version,Snapshot,imageAddress} from './api';
import type {Draft} from '../save.mjs';
import {editVisible,normalize} from '../text.mjs';

export function Dialog({title,children,close}:{title:string,children:React.ReactNode,close:()=>void}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{ref.current!.showModal()},[]);
  return <dialog ref={ref} onCancel={e=>{e.preventDefault();close()}} aria-label={title}>
    <header><h2>{title}</h2><button onClick={close}>关闭</button></header>{children}
  </dialog>;
}

function VersionImage({src,name}:{src:string,name:string}){
  const [failed,fail]=useState(false);
  return <figure>{failed?<button onClick={()=>fail(false)}>图片读取失败，重试</button>:
    <img src={src} alt={name} loading="lazy" onError={()=>fail(true)}/>}<figcaption>{name}</figcaption></figure>;
}
export function Comparison({docs,path}:{docs:[string,Data][],path?:string}) {
  return <div className="compare">{docs.map(([title,d])=><section key={title}><b>{title}</b>
    <pre>{d.source}</pre>{path?Object.entries(d.assets).map(([name,id])=>
      <VersionImage key={id} src={imageAddress(path,id)} name={name}/>)
      :<small>{Object.keys(d.assets).join(' · ')}</small>}</section>)}</div>;
}
export type Props={draft:Draft,path:string,tag:string,assertActive:()=>void,close:()=>void,updated:()=>void};
export function Compare({draft,path,close,updated,assertActive}:Props){
  const [remote,set]=useState<Snapshot>();
  const [text,edit]=useState(draft.value.source);
  const [useLatest,preferLatest]=useState(false);
  const [error,fail]=useState('');
  useEffect(()=>{request(path).then(latest=>{
    assertActive();
    if(latest.body.nodeId!==draft.base.nodeId || latest.body.articleId!==draft.base.articleId)throw Error('对照稿件不符');
    set(latest);
  }).catch(e=>fail(e.message))},[path]);
  function resolve(chosen:object|null){
    if(!remote)return;
    try{
      assertActive();
      draft.resolve(remote.body,remote.tag,chosen);
      updated();
      if(chosen)void draft.flush();
    }catch(e){fail(String(e))}
  }
  return <Dialog title="另一页已修改这篇文章" close={close}>
    {error && <p role="alert">{error}</p>}
    {remote && <>
      <Comparison docs={[[`原稿 · ${draft.base.rev}`,draft.base],['本页',draft.value],[`最新 · ${remote.body.rev}`,remote.body]]}/>
      <label>合并结果<textarea value={normalize(text)} onChange={e=>edit(editVisible(text,e.target.value))}/></label>
      <label><input type="checkbox" checked={useLatest} onChange={e=>preferLatest(e.target.checked)}/> 使用最新稿的配图，未勾选时保留本页配图</label>
      <footer><button onClick={()=>{if(confirm('放弃本页改动并采用最新私稿？')){
        resolve(null);
      }}}>采用最新稿</button>
      <button className="primary" onClick={()=>{
        resolve({source:text,assets:useLatest?remote.body.assets:draft.value.assets,sourceName:draft.value.sourceName});
      }}>保存合并结果</button></footer>
    </>}
  </Dialog>;
}
export function History({draft,path,tag,updated,close,assertActive}:Props){
  const [list,set]=useState<Version[]>([]);
  const [hasMore,paginate]=useState(false);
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
      paginate(entries.length===30);
    }catch(e){fail(String(e))}finally{lock(false)}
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
    }catch(e){fail(String(e));lock(false)}
  }
  return <Dialog title="版本历史" close={()=>{if(!busy)close()}}>
    <div className="versions">{list.map(x=><button key={x.rev} disabled={busy} onClick={async()=>{
      lock(true);fail('');select(undefined);
      try{
        const snapshot=(await request(path+'?rev='+x.rev)).body;
        assertActive();
        if(snapshot.rev!==x.rev || snapshot.nodeId!==draft.base.nodeId || snapshot.articleId!==draft.base.articleId)throw Error('历史版本与选择不符');
        select(snapshot);op.current=crypto.randomUUID()
      }
      catch(e){fail(String(e))}finally{lock(false)}
    }}>第 {x.rev} 版 · {new Date(x.savedAt).toLocaleString()}{x.restoredFrom?' · 恢复自 '+x.restoredFrom:''}</button>)}
    {hasMore && <button disabled={busy} onClick={()=>more(list.at(-1)?.rev)}>更早版本</button>}</div>
    {old && <><Comparison path={path} docs={[[`第 ${old.rev} 版`,old],['当前私稿',draft.value]]}/>
      <button className="primary" disabled={busy || old.rev===draft.base.rev} onClick={restore}>将此版正文及配图恢复为新版本</button></>}
    <p role="alert">{error}</p>
  </Dialog>;
}
