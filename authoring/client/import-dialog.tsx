import React,{useMemo,useRef,useState} from 'react';
import {draftFor,request,type Data,type Snapshot} from './api';
import {Comparison,Dialog,type Props} from './dialogs';
import {imageReferences} from './editor';
import {importBody,prepareImport,referencedNames,selectImages} from '../import.mjs';
import {fieldRange,editVisible,normalize,splitSource} from '../text.mjs';
import type {Draft} from '../save.mjs';

type FileDraft=ReturnType<typeof prepareImport> & {name:string};
type Transfer={queue:Draft,file:Data};
type Choice='submit'|'file'|'merge';
const message=(e:unknown)=>e instanceof Error?e.message:'无法完成导入，请核对文件后重试';
const bodyOnly=(doc:Data)=>({...doc,source:splitSource(doc.source)?.body??doc.source});

function inspect(file?:FileDraft){
  const lines=new Map<string,number>();
  try{
    const paths=file?imageReferences(file.body,lines,file.lineOffset):[];
    referencedNames(paths,lines);
    return {lines,paths,problem:''};
  }catch(e){return {lines,paths:[],problem:message(e)}}
}

export function Import({draft,path,close,updated,assertActive}:Props){
  const initial=useRef<Snapshot>({body:draft.base,tag:draft.tag}).current;
  const original=initial.body;
  const project=path.split('/')[2];
  const [selected,set]=useState<FileDraft>();
  const [files,choose]=useState<File[]>([]);
  const uploads=useRef(new WeakMap<File,string>()).current;
  const [keep,reuse]=useState(false);
  const [error,fail]=useState('');
  const [busy,lock]=useState(false);
  const [feedback,show]=useState('');
  const [transfer,retain]=useState<Transfer>();
  const [latest,compare]=useState<Snapshot>();
  const [merged,edit]=useState('');
  const [useLatest,preferLatest]=useState(false);
  async function load(file?:File){
    set(undefined);fail('');show('');choose([]);reuse(false);
    if(!file)return;
    lock(true);
    try{
      if(!/\.md$/i.test(file.name)||file.size>1048576)throw Error('请选择不超过 1 MiB 的 Markdown 文件');
      const input=prepareImport(new Uint8Array(await file.arrayBuffer()),original,project);
      assertActive();
      set({...input,name:file.name});
      edit(input.body);
    }catch(e){fail(message(e))}finally{lock(false)}
  }
  const {paths,lines,problem}=useMemo(()=>inspect(selected),[selected]);
  let reason=problem,plan:ReturnType<typeof selectImages>|undefined;
  if(selected && !reason)try{
    plan=selectImages(paths,files,original.assets,keep,lines);
  }catch(e){reason=message(e)}
  const removed=Object.keys(original.assets).filter(name=>!lines.has('./assets/'+name));

  async function stage(input:FileDraft,images:ReturnType<typeof selectImages>) {
    const assets:Record<string,string>={...images.assets};
    for(const [name,file] of images.selected){
      const op=uploads.get(file)??crypto.randomUUID();
      uploads.set(file,op);
      try{
        assertActive();
        const {body}=await request(path+'/assets','POST',file,undefined,op);
        assertActive();
        if(body.name!==name || body.size!==file.size || !body.assetId)throw Error('图片回执不符');
        assets[name]=body.assetId;
      }catch(e){throw Error(name+' · '+message(e))}
    }
    const file={...original,source:input.source,assets};
    const queue=draftFor(path,initial,()=>{},assertActive);
    queue.edit({source:file.source,assets});
    return {queue,file};
  }
  async function save(choice:Choice){
    if(!plan || !selected || busy)return;
    lock(true);fail('');show('');
    try{
      assertActive();
      if(initial.tag!==draft.tag || draft.state!=='saved')throw Error('目标版本已变化，请重新打开导入');
      const attempt=transfer??await stage(selected,plan);
      assertActive();
      const {queue,file}=attempt;
      retain(attempt);
      if(latest && queue.state==='conflict'){
        // 新版的标题、路径和署名仍归当前私稿。只有作者选定的正文与图片参与合并。
        const body=choice==='file'?selected.body:merged;
        const current=latest.body;
        if(selected.ignored)prepareImport(new TextEncoder().encode(selected.ignored+selected.body),current,project);
        const chosen=choice==='merge' && useLatest?current.assets:file.assets;
        const at=new Map<string,number>();
        const assets=selectImages(imageReferences(body,at),[],chosen,true,at).assets;
        queue.resolve(current,latest.tag,{source:importBody(current,body),sourceName:current.sourceName,assets});
        compare(undefined);
      }
      // 即使和打开时逐字相同，也要由服务端检查同一个强条件。断线后沿用在途操作。
      await queue.flush();
      assertActive();
      if(queue.state==='conflict'){
        const fresh=await request(path);
        assertActive();
        if(fresh.body.nodeId!==original.nodeId || fresh.body.articleId!==original.articleId
          || fresh.body.rev<=queue.base.rev)throw Error('请重新核对目标文章和版本');
        compare(fresh);preferLatest(false);
        return;
      }
      if(queue.state!=='saved'){
        if(queue.state==='invalid')retain(undefined);
        throw Error(queue.error??'请重试导入');
      }
      draft.adoptImport(initial.tag,queue);
      if(queue.base.rev===original.rev){
        retain(undefined);show('内容一致，版本未变化');return;
      }
      updated();
    }catch(e){fail(message(e))}finally{lock(false)}
  }
  function cancel(){
    if(busy)return;
    if(transfer?.queue.state==='retry' && !confirm('尚未确认写入结果。关闭后将重新读取私稿，仍要关闭吗？'))return;
    if(transfer)updated();
    else close();
  }
  const title=fieldRange(original.source,'title')?.text||'未命名';
  return <Dialog title={'导入文章 · '+title+' · 第 '+original.rev+' 版'} close={cancel}>
    {!transfer && <label>选择本地 Markdown<input type="file" accept=".md" disabled={busy} onChange={e=>load(e.target.files?.[0])}/></label>}
    <p role="alert">{error||reason}</p>
    <p role="status">{feedback}</p>
    {selected && <>
      <p>所选文件 · {selected.name}</p>
      {selected.ignored && <details><summary>以下文件属性不导入，保留目标稿原属性</summary><pre>{selected.ignored}</pre></details>}
      {latest && transfer ? <>
        <p role="alert">另一页已保存。请对照正文和配图，保留最新私稿的属性。</p>
        <Comparison docs={[[ '原私稿 · '+original.rev,original],['文件正文',{...transfer.file,source:selected.body}],['最新私稿 · '+latest.body.rev,latest.body]]}/>
        <label>合并后的正文<textarea disabled={busy} value={normalize(merged)} onChange={e=>edit(editVisible(merged,e.target.value))}/></label>
        <label><input type="checkbox" checked={useLatest} disabled={busy} onChange={e=>preferLatest(e.target.checked)}/> 合并时使用最新稿配图，未勾选时用导入配图</label>
        <footer><button disabled={busy} onClick={cancel}>保留最新私稿</button>
          <button disabled={busy} onClick={()=>save('file')}>采用文件正文和配图</button>
          <button className="primary" disabled={busy} onClick={()=>save('merge')}>保存合并结果</button></footer>
      </>:<>
        <Comparison docs={[[ '当前正文',bodyOnly(original)],['导入正文',transfer?bodyOnly(transfer.queue.value):{...original,source:selected.body,assets:{}}]]}/>
        {!transfer && paths.length>0 && <>
          <label>配图 · {paths.join('、')}<input type="file" multiple disabled={busy} accept=".png,.jpg,.jpeg,.webp,.gif" onChange={e=>choose(Array.from(e.target.files??[]))}/></label>
          <label><input type="checkbox" checked={keep} disabled={busy} onChange={e=>reuse(e.target.checked)}/> 未选择的同名图明确沿用当前版本</label>
        </>}
        {files.map((f,i)=><p key={i}>{original.assets[f.name]?'同名图片，内容不同时替换':'新增'} · {f.name} · {f.size} 字节</p>)}
        {!problem && removed.length>0 && <p>解除当前绑定，历史保留 · {removed.join('、')}</p>}
        <button className="primary" disabled={!plan||busy} onClick={()=>save('submit')}>{busy?'正在确认…':!transfer?'确认导入为私稿':
          transfer.queue.state==='conflict'?'重新读取最新稿':'重试原导入'}</button>
      </>}
    </>}
  </Dialog>;
}
