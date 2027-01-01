import React,{useMemo,useRef,useState} from 'react';
import {draftFor,request,type Data,type Snapshot} from './api';
import {Dialog,DialogAction,type Props} from './dialogs';
import {Comparison,version,useLocalImages} from './comparison';
import {imageReferences} from './editor';
import {importBody,prepareImport,referencedNames,selectImages} from '../import.mjs';
import {fieldRange,editVisibleBuffer,lineEndings,normalize,splitSource,textBuffer} from '../text.mjs';
import {bindings,type Draft} from '../save.mjs';

type FileDraft=ReturnType<typeof prepareImport> & {file:File};
type Transfer={queue:Draft,file:Data,local:Map<string,File>};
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

export function Import({draft,path,close,updated,assertActive,returnTo}:Props){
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
  const [merged,edit]=useState(()=>textBuffer(''));
  const [useLatest,preferLatest]=useState(false);
  // 请求反馈只属于当时的提交内容，更换输入后重新显示当前校验结果。
  function clearResult(){fail('');show('')}
  async function load(file?:File){
    set(undefined);clearResult();choose([]);reuse(false);
    if(!file)return;
    lock(true);
    try{
      if(!/\.md$/i.test(file.name)||file.size>1048576)throw Error('请选择不超过 1 MiB 的 Markdown 文件');
      const input=prepareImport(new Uint8Array(await file.arrayBuffer()),original,project);
      assertActive();
      set({...input,file});
      edit(textBuffer(input.body));
    }catch(e){fail(message(e))}finally{lock(false)}
  }
  const {paths,lines,problem}=useMemo(()=>inspect(selected),[selected]);
  let reason=problem,plan:ReturnType<typeof selectImages>|undefined;
  if(selected && !reason)try{
    plan=selectImages(paths,files,original.assets,keep,lines);
  }catch(e){reason=message(e)}
  const baseline:Data=latest?.body??transfer?.queue.base??original;
  const attempt=transfer && !latest?transfer.queue:undefined;
  const checked=useLocalImages(path,baseline.assets,files,!!plan && (!attempt || attempt.images.assetRev===original.rev));
  const checking=!transfer && !!plan && !!files.length && !checked;
  if(!transfer && plan && checked?.problem)reason=checked.problem;
  const ready=!!plan && !checking && !reason;
  // 同名同字节可能复用一个标识。仅在确实选用本地文件时以它预览，绝不读取暂存地址。
  function preview(assets:Data['assets'],assetRev:number){
    const result:Record<string,string|File>={...assets};
    if(transfer && assetRev===original.rev)for(const [name,file] of transfer.local){
      if(transfer.file.assets[name]===assets[name])result[name]=file;
    }
    return result;
  }
  const proposed=transfer?preview(transfer.file.assets,original.rev):
    ready && plan?{...plan.assets,...Object.fromEntries(plan.selected)}:{};
  const merge=useMemo(()=>{
    if(!latest || !transfer)return;
    try{
      const at=new Map<string,number>();
      const chosen=useLatest?latest.body.assets:transfer.file.assets;
      const assets=selectImages(imageReferences(merged.source,at),[],chosen,true,at).assets;
      return {assets,problem:''};
    }catch(e){return {problem:message(e)}}
  },[latest,transfer,merged,useLatest]);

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
    queue.edit({source:file.source,...bindings(file)});
    return {queue,file,local:images.selected};
  }
  async function save(choice:Choice){
    if(!selected || busy)return;
    lock(true);clearResult();
    try{
      assertActive();
      if(initial.tag!==draft.tag || draft.state!=='saved')throw Error('目标版本已变化，请重新打开导入');
      let operation=transfer;
      if(!operation){
        if(!ready || !plan)return;
        operation=await stage(selected,plan);
      }
      assertActive();
      const {queue,file}=operation;
      retain(operation);
      if(latest && queue.state==='conflict'){
        // 新版的标题、路径和署名仍归当前私稿。只有作者选定的正文与图片参与合并。
        const body=choice==='file'?textBuffer(selected.body):merged;
        const current=latest.body;
        if(selected.ignored)prepareImport(new TextEncoder().encode(selected.ignored+selected.body),current,project);
        const assets=choice==='file'?file.assets:merge?.assets;
        if(!assets)throw Error(merge?.problem||'请核对合并配图');
        const source=importBody(current,body.source);
        const endings=lineEndings(source.slice(0,source.length-body.source.length))+body.endings;
        const images=bindings(choice==='merge' && useLatest?current:file,assets);
        queue.resolve(current,latest.tag,{source,endings,sourceName:current.sourceName,...images});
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
  const title=fieldRange(baseline.source,'title')?.text||'未命名';
  const result=attempt?.state==='conflict'?'版本冲突，未写入':busy?'正在确认写入':'写入结果未确认';
  return <Dialog title={'导入文章 · '+title+' · 第 '+baseline.rev+' 版'} close={cancel} returnTo={returnTo}
    busy={busy} notice={error||reason||merge?.problem||''}>
    {!transfer && <label>选择本地 Markdown<input type="file" accept=".md" disabled={busy} onChange={e=>load(e.target.files?.[0])}/></label>}
    <p role="status">{checking?'正在核对本地配图…':feedback}</p>
    {selected && <>
      <p>所选文件 · {selected.file.name}</p>
      {selected.ignored && <details><summary>以下文件属性不导入，保留目标稿原属性</summary><pre>{selected.ignored}</pre></details>}
      {latest && transfer ? <>
        <p role="alert">另一页已保存。请对照正文和配图，保留最新私稿的属性。</p>
        <Comparison path={path} changes={checked?.changes} sides={[
          version('原私稿 · 第 '+original.rev+' 版',original),
          {label:'文件正文',file:selected.file,source:selected.body,assets:proposed,assetRev:original.rev},
          version('最新私稿 · 第 '+latest.body.rev+' 版',latest.body)
        ]} decision={merge?.assets?{index:useLatest?2:1,action:'合并后',against:2,names:Object.keys(merge.assets)}:undefined}/>
        <label>合并后的正文<textarea disabled={busy} value={normalize(merged.source)}
          onChange={e=>{clearResult();edit(editVisibleBuffer(merged,e.target.value))}}/></label>
        <label><input type="checkbox" checked={useLatest} disabled={busy}
          onChange={e=>{clearResult();preferLatest(e.target.checked)}}/> 合并时使用最新稿配图，未勾选时用导入配图</label>
        <footer><DialogAction busy={busy} onClick={cancel}>保留最新私稿</DialogAction>
          <DialogAction busy={busy} onClick={()=>save('file')}>采用文件正文和配图</DialogAction>
          <DialogAction className="primary" busy={busy} disabled={!merge?.assets} onClick={()=>save('merge')}>保存合并结果</DialogAction></footer>
      </>:<>
        <Comparison path={path} changes={checked?.changes} sides={[
          version((attempt?'写入基线':'打开时正文')+' · 第 '+baseline.rev+' 版',bodyOnly(baseline)),
          attempt?{label:'本次提交稿',editedAt:attempt.editedAt,result,assetRev:attempt.images.assetRev,
            source:bodyOnly(attempt.value).source,assets:preview(attempt.images.assets,attempt.images.assetRev)}:
            {label:'导入正文',file:selected.file,source:selected.body,assets:proposed,assetRev:original.rev}
        ]} decision={attempt || ready?{index:1,against:0,action:attempt?'本次提交':'导入后',submitted:!!attempt}:undefined}/>
        {!transfer && paths.length>0 && <>
          <label>配图 · {paths.join('、')}<input type="file" multiple disabled={busy} accept=".png,.jpg,.jpeg,.webp,.gif"
            onChange={e=>{clearResult();choose(Array.from(e.target.files??[]))}}/></label>
          <label><input type="checkbox" checked={keep} disabled={busy}
            onChange={e=>{clearResult();reuse(e.target.checked)}}/> 未选择的同名图明确沿用当前版本</label>
        </>}
        <DialogAction className="primary" busy={busy} disabled={!transfer && !ready} data-dialog-focus={attempt?'':undefined}
          onClick={()=>save('submit')}>{busy?'正在确认…':!transfer?'确认导入为私稿':
          transfer.queue.state==='conflict'?'重新读取最新稿':'重试原导入'}</DialogAction>
      </>}
    </>}
  </Dialog>;
}
