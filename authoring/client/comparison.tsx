import React,{useEffect,useState} from 'react';
import {imageAddress,imageBytes,request,type Data,type Version} from './api';
import {imageFormat} from '../image-name.mjs';

type RecordOfImages=Record<string,string|File>;
export type Side={label:string,source:string,assets:RecordOfImages,assetRev?:number} & (
  {rev:number,savedAt?:string}|{file:File}|{editedAt?:number,result?:string}
);
export const version=(label:string,doc:Data,savedAt?:string):Side=>
  ({label,source:doc.source,assets:doc.assets,rev:doc.rev,savedAt});

type Checked={input:File[],previous:Data['assets'],problem:string,changes:Map<File,string>};
export function useLocalImages(path:string,previous:Data['assets'],files:File[],valid:boolean){
  const [checked,done]=useState<Checked>();
  useEffect(()=>{
    if(!valid || !files.length)return;
    const controller=new AbortController();
    const {signal}=controller;
    const changes=new Map<File,string>();
    async function check(){
      for(const file of files){
        if(signal.aborted)return;
        const bytes=new Uint8Array(await file.arrayBuffer());
        if(!imageFormat(file.name,file.type,bytes))throw Error(file.name+' · 图片类型与内容不符');
        const id=previous[file.name];
        if(!id){changes.set(file,'新增配图');continue}
        try{
          const old=await imageBytes(path,id,signal);
          const same=old.length===bytes.length && old.every((v,i)=>v===bytes[i]);
          changes.set(file,same?'与原图字节相同':'替换同名原图');
        }catch{
          changes.set(file,'将采用本地文件，原图字节未能核对');
        }
      }
    }
    check().then(()=>{
      if(!signal.aborted)done({input:files,previous,problem:'',changes});
    }).catch(e=>{
      if(!signal.aborted)done({input:files,previous,problem:e instanceof Error?e.message:'本地图片读取失败',changes});
    });
    return ()=>controller.abort();
  },[path,previous,files,valid]);
  return valid && checked?.input===files && checked.previous===previous?checked:undefined;
}

function Time({label,value}:{label:string,value:number|string}){
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))return <small>{label}时间未知</small>;
  return <small>{label} <time dateTime={date.toISOString()}>{date.toLocaleString('zh-CN',{hour12:false})}</time></small>;
}

function SavedTime({path,rev,known}:{path:string,rev:number,known?:string}){
  const [time,setTime]=useState(known);
  useEffect(()=>{
    if(known)return;
    let active=true;
    request(path+'/history?before='+(rev+1)).then(({body})=>{
      if(active)setTime(body.find((item:Version)=>item.rev===rev)?.savedAt??'');
    }).catch(()=>{if(active)setTime('')});
    return ()=>{active=false};
  },[path,rev,known]);
  const saved=known??time;
  return saved===undefined?<small>正在读取保存时间…</small>:<Time label="私稿保存" value={saved}/>;
}

function Picture({path,name,media,change}:{path:string,name:string,media:File|string,change:string}){
  const [failed,fail]=useState(false);
  const [local,show]=useState<{file:File,url:string}>();
  useEffect(()=>{
    fail(false);
    if(typeof media==='string')return;
    const url=URL.createObjectURL(media);
    show({file:media,url});
    return ()=>URL.revokeObjectURL(url);
  },[media]);
  const url=typeof media==='string'?imageAddress(path,media):local?.file===media?local.url:undefined;
  return <figure>
    {failed?<button onClick={()=>fail(false)}>图片读取失败，重试</button>:
      url && <img key={url} src={url} alt={name} loading="lazy" onError={()=>fail(true)}/>}
    <figcaption>{name} · {change}
      {typeof media!=='string' && <Time label="图片修改" value={media.lastModified}/>}
    </figcaption>
  </figure>;
}

type Decision={index:number,action:string,names?:string[],against?:number,submitted?:boolean};
export function Comparison({path,sides,decision,changes}:{path:string,sides:Side[],decision?:Decision,changes?:Map<File,string>}){
  const target=decision && sides[decision.index];
  const kept=target && (decision?.names??Object.keys(target.assets));
  const baseline=decision?.against??0;
  // 保留和解除必须来自同一次选择，比较对象是这次写入使用的版本。
  const retained=new Set(kept);
  const removed=decision?.against===undefined?[]:Object.keys(sides[baseline].assets).filter(name=>!retained.has(name));
  const hasImages=sides.some(side=>Object.keys(side.assets).length>0);
  return <>
    <div className="compare">{sides.map((side,i)=><section key={side.label} className={target===side?'kept':''}>
      <b>{side.label}{target===side && !!kept?.length && <span className="chosen">选用配图</span>}</b>
      {'rev' in side?<SavedTime key={path+':'+side.rev} path={path} rev={side.rev} known={side.savedAt}/>:
        'file' in side?<Time label="文件修改" value={side.file.lastModified}/>:
        side.editedAt?<Time label={'本页编辑 · '+(side.result??'尚未保存')} value={side.editedAt}/>:<small>{side.result??'本页未保存'}</small>}
      <pre>{side.source}</pre>
      <div>{Object.entries(side.assets).map(([name,media])=>{
        const original=sides[baseline].assets[name];
        const change=typeof media!=='string'?'所选文件配图 · '+(changes?.get(media)??'本地文件'):
          (side.assetRev?'第 '+side.assetRev+' 版配图 · ':'')+
          (i===baseline?'私稿配图':i===0?'打开时的配图':media===original?'沿用原图':original?'替换同名原图':'新增配图');
        return <Picture key={typeof media==='string'?media:name} path={path} name={name} media={media} change={change}/>;
      })}</div>
    </section>)}</div>
    {hasImages && target && kept && decision && <p className="image-choice" aria-live="polite">
      {decision.action}{!decision.submitted && '将'}{kept.length?'使用「'+target.label+'」的配图 · '+kept.join('、'):'不保留配图'}
      {!!removed.length && <span> · 解除绑定，历史保留 · {removed.join('、')}</span>}
    </p>}
  </>;
}
