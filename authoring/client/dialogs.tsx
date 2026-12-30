import React,{useEffect,useRef,useState} from 'react';
import {request,Data,Version,Snapshot,imageAddress} from './api';
import {imageReferences} from './editor';
import {prepareImport,selectImages} from '../import.mjs';
import type {Draft} from '../save.mjs';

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
function Comparison({docs,path}:{docs:[string,Data][],path?:string}) {
  return <div className="compare">{docs.map(([title,d])=><section key={title}><b>{title}</b>
    <pre>{d.source}</pre>{path?Object.entries(d.assets).map(([name,id])=>
      <VersionImage key={id} src={imageAddress(path,id)} name={name}/>)
      :<small>{Object.keys(d.assets).join(' · ')}</small>}</section>)}</div>;
}
type Props={draft:Draft,path:string,close:()=>void,updated:()=>void};
export function Compare({draft,path,close,updated}:Props){
  const [remote,set]=useState<Snapshot>();
  const [text,edit]=useState(draft.value.source);
  const [useLatest,preferLatest]=useState(false);
  const [error,fail]=useState('');
  useEffect(()=>{request(path).then(set).catch(e=>fail(e.message))},[path]);
  return <Dialog title="另一页已修改这篇文章" close={close}>
    {error && <p role="alert">{error}</p>}
    {remote && <>
      <Comparison docs={[[`原稿 · ${draft.base.rev}`,draft.base],['本页',draft.value],[`最新 · ${remote.body.rev}`,remote.body]]}/>
      <label>合并结果<textarea value={text} onChange={e=>edit(e.target.value)}/></label>
      <label><input type="checkbox" checked={useLatest} onChange={e=>preferLatest(e.target.checked)}/> 使用最新稿的配图，未勾选时保留本页配图</label>
      <footer><button onClick={()=>{if(confirm('放弃本页改动并采用最新私稿？')){
        draft.resolve(remote.body,remote.tag,null);updated();
      }}}>采用最新稿</button>
      <button className="primary" onClick={()=>{
        draft.resolve(remote.body,remote.tag,{source:text,assets:useLatest?remote.body.assets:draft.value.assets,sourceName:draft.value.sourceName});
        updated();void draft.flush();
      }}>保存合并结果</button></footer>
    </>}
  </Dialog>;
}
export function History({draft,path,updated,close}:Props){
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
      set(existing=>before?[...existing,...entries]:entries);
      paginate(entries.length===30);
    }catch(e){fail(String(e))}finally{lock(false)}
  }
  useEffect(()=>{void more()},[path]);
  async function restore(){
    if(!old || busy)return;
    lock(true);fail('');
    try {
      const tag=draft.tag;
      const result=await request(path+'/restore','POST',{fromRev:old.rev,expectedTag:tag},undefined,op.current);
      draft.restored(old,tag,result.body);
      updated();
    }catch(e){fail(String(e));lock(false)}
  }
  return <Dialog title="版本历史" close={()=>{if(!busy)close()}}>
    <div className="versions">{list.map(x=><button key={x.rev} disabled={busy} onClick={async()=>{
      lock(true);fail('');select(undefined);
      try{
        const snapshot=(await request(path+'?rev='+x.rev)).body;
        if(snapshot.rev!==x.rev || snapshot.nodeId!==draft.base.nodeId)throw Error('历史版本与选择不符');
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

export function Import({draft,path,close,updated}:Props){
  const [selected,set]=useState<{source:string,ignored:string,body:string}>();
  const [files,choose]=useState<File[]>([]);
  const [keep,reuse]=useState(false);
  const [error,fail]=useState('');
  const [busy,lock]=useState(false);
  const initial=useRef({doc:draft.base,tag:draft.tag}).current;
  const [feedback,show]=useState('');
  async function load(file?:File) {
    set(undefined);fail('');show('');choose([]);reuse(false);
    if(!file)return;
    lock(true);
    try {
      if(!/\.md$/i.test(file.name)||file.size>1048576)throw Error('请选择不超过 1 MiB 的 Markdown 文件');
      set(prepareImport(new Uint8Array(await file.arrayBuffer()),initial.doc,path.split('/')[2]));
    }catch(e){fail(String(e))}finally{lock(false)}
  }
  let reason='',plan:ReturnType<typeof selectImages>|undefined;
  let references:string[]=[];
  if(selected)try{
    references=imageReferences(selected.body);
    plan=selectImages(references,files,initial.doc.assets,keep);
  }catch(e){reason=String(e)}
  async function save() {
    if(!plan || !selected || busy)return;
    lock(true);fail('');
    try{
      const assets:Record<string,string>={...plan.assets};
      for(const [name,file] of plan.selected) {
        const upload=await request(path+'/assets','POST',file);
        assets[name]=upload.body.assetId;
      }
      if(initial.tag!==draft.tag || draft.state!=='saved')throw Error('目标版本已变化，请重新选择文件');
      if(selected.source===initial.doc.source && JSON.stringify(assets)===JSON.stringify(initial.doc.assets)){
        show('内容一致，版本未变化');return;
      }
      draft.edit({source:selected.source,assets});
      await draft.flush();
      updated();
    }catch(e){fail(String(e))}finally{lock(false)}
  }
  const removed=Object.keys(initial.doc.assets).filter(name=>!references.includes('./assets/'+name));
  return <Dialog title={'导入文章 · 第 '+initial.doc.rev+' 版'} close={()=>{if(!busy)close()}}>
    <label>选择本地 Markdown<input type="file" accept=".md" disabled={busy} onChange={e=>load(e.target.files?.[0])}/></label>
    {selected && <>
      {selected.ignored && <details><summary>以下文件属性不导入，保留目标稿原属性</summary><pre>{selected.ignored}</pre></details>}
      <Comparison docs={[[ '当前私稿',initial.doc],['导入结果',{...initial.doc,source:selected.source,assets:{}}]]}/>
      {references.length>0 && <>
        <label>配图 · {references.join('、')}<input type="file" multiple disabled={busy} accept=".png,.jpg,.jpeg,.webp,.gif" onChange={e=>choose(Array.from(e.target.files??[]))}/></label>
        <label><input type="checkbox" checked={keep} disabled={busy} onChange={e=>reuse(e.target.checked)}/> 未选择的同名图明确沿用当前版本</label>
      </>}
      {files.map((f,i)=><p key={i}>{initial.doc.assets[f.name]?'替换':'新增'} · {f.name} · {f.size} 字节</p>)}
      {removed.length>0 && <p>解除当前绑定，历史保留 · {removed.join('、')}</p>}
      <p role="alert">{reason}</p>
      <button className="primary" disabled={!plan||busy} onClick={save}>确认导入为私稿</button>
    </>}
    <p role="status">{feedback}</p><p role="alert">{error}</p>
  </Dialog>;
}
