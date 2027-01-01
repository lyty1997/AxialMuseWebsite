import React,{useEffect,useLayoutEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {request,address,draftFor,Outline,invalidateSession,advanceSessionView,SessionChanged,Disconnected} from './api';
import {fieldRange,setField} from '../text.mjs';
import {Draft} from '../save.mjs';
import {Editor} from './editor';
import {Project} from './sidebar';
import {Compare,History,Dialog} from './dialogs';
import {Import} from './import-dialog';
import {containTabs,focusVisible} from './focus';

function Login({login}:{login:(password:FormDataEntryValue|null)=>Promise<void>}){
  const [message,say]=useState('');
  const [pending,setPending]=useState(false);
  // 同一轮事件可连续触发两次提交，不能等按钮重新渲染后才拒绝第二次。
  const submitting=useRef(false);
  return <div className="login"><form onSubmit={async e=>{
    e.preventDefault();
    const form=e.currentTarget;
    if(submitting.current){form.reset();return}
    const password=new FormData(form).get('password');form.reset();
    submitting.current=true;setPending(true);say('');
    try{await login(password)}catch(e){say(String(e))}
    finally{submitting.current=false;setPending(false)}
  }}><strong>Axial Muse</strong><h1>私有写作空间</h1><label>作者口令<input required type="password" minLength={12} name="password" autoComplete="current-password" autoFocus/></label>
  <button className="primary" disabled={pending}>登录</button><p role="alert">{message}</p></form></div>
}

const labels:Record<string,string>={dirty:'未保存',saved:'私稿已保存',saving:'保存中…',retry:'保存未确认 · 重试',invalid:'保存失败 · 重试',conflict:'版本冲突 · 对照'};
function saveLabel(draft:Draft){
  return draft.state==='retry' && draft.failure instanceof Disconnected?'连接中断 · 重试':labels[draft.state];
}
type Group={id:string,title:string,tree:Outline};
type Notice=string|{action:'refresh'|'pending',message:string};
type Panel={kind:'history'|'conflict'|'import'|'meta',draft:Draft,path:string,tag:string,returnTo?:HTMLElement|null};
function Workspace(){
  const [sessionView,enter]=useState(0);
  const ready=sessionView!==0;
  const [groups,groupsTo]=useState<Group[]>([]);
  const [selected,choose]=useState({p:'',n:''});
  const {p,n}=selected;
  const [drawer,expand]=useState(false);
  const [dialog,setDialog]=useState<Panel>();
  const activePanel=useRef<Panel|undefined>(undefined);
  const shownConflict=useRef<Error|null>(null);
  const authorized=useRef(false);
  const [error,report]=useState<Notice>('');
  const [source,toggle]=useState(false);
  const [version,bump]=useState(0);
  const [,redraw]=useState(0);
  const drafts=useRef(new Map<string,Draft>()).current;
  const reading=useRef(0),loading=useRef(0);
  const menu=useRef<HTMLButtonElement>(null);
  const sidebar=useRef<HTMLElement>(null);
  const wasOpen=useRef(false);
  function closeDrawer(){expand(false)}
  useLayoutEffect(()=>{
    if(!ready)return;
    const compact=matchMedia('(max-width:820px)');
    const resize=()=>{
      // 宽屏不遮挡正文。转为窄屏时，已打开的目录弹窗仍须有可见的宿主。
      expand(compact.matches && !!sidebar.current?.querySelector('dialog[open]'));
    };
    compact.addEventListener('change',resize);
    return ()=>compact.removeEventListener('change',resize);
  },[ready]);
  useLayoutEffect(()=>{
    const previous=wasOpen.current;
    wasOpen.current=drawer;
    if(!ready || !authorized.current || document.querySelector('dialog[open]'))return;
    if(drawer && !previous){
      const list=sidebar.current;
      if(!focusVisible(list?.querySelector('.entry.selected .name')) && !focusVisible(list?.querySelector('.row .name'))){
        focusVisible(list?.querySelector('.drawer-close'));
      }
    }else if(!drawer && previous){
      // 等 React 移除正文的 inert 再归还焦点。
      focusVisible(menu.current);
    }
  },[drawer,ready]);
  const channel=useRef<BroadcastChannel|null>(null);
  function reveal(current:()=>boolean){
    if(!current())return;
    authorized.current=true;
    // 页面返回时工作台可能仍挂载。每次通过复核都要重新读取暂停期间的队列状态。
    enter(view=>view+1);
  }
  async function login(password:FormDataEntryValue|null){
    const current=advanceSessionView();
    await request('/session','POST',{password});
    reveal(current);
  }
  const path=address(p,n);
  const draft=drafts.get(path);
  const active=groups.find(g=>g.id===p);
  const latestRev=active?.tree.documents.find(doc=>doc.nodeId===n)?.rev;
  const notify=()=>redraw(x=>x+1);
  const dirty=(route:string)=>drafts.has(route)&&drafts.get(route)?.state!=='saved';
  const unsaved=()=>Array.from(drafts.keys()).some(dirty);
  // 选稿从点击或新建开始。异步回执只能使用当时取得的序号，不能重新领取。
  function navigation(start=true){
    const ticket=start?++loading.current:loading.current;
    return ()=>authorized.current && ticket===loading.current && !activePanel.current;
  }
  function panel(kind:Panel['kind']|'',trigger?:HTMLElement){
    if(kind && (!authorized.current || !draft || draft.ime || draft!==drafts.get(path)))return;
    if(!kind && activePanel.current?.kind==='meta')activePanel.current.draft.interruptComposition();
    loading.current++;
    const next=kind && draft?{kind,draft,path,tag:draft.tag,returnTo:drawer?menu.current:trigger}:undefined;
    if(next?.kind==='conflict')shownConflict.current=next.draft.failure;
    if(next)closeDrawer();
    activePanel.current=next;
    setDialog(next);
  }
  function hide(){
    authorized.current=false;
    loading.current++;reading.current++;advanceSessionView();
    document.documentElement.classList.add('conceal');
    for(const draft of drafts.values())draft.pause();
  }
  function lock(){
    hide();
    invalidateSession();
    enter(0);panel('');report('');groupsTo([]);expand(false);
    for(const [id,d] of drafts)if(d.state==='saved')drafts.delete(id);
    choose(old=>drafts.has(address(old.p,old.n))?old:{p:'',n:''});
  }
  async function refresh(){
    if(!authorized.current)return;
    const id=++reading.current;
    try{
      const projects:{id:string,title:string}[]=(await request('/projects')).body;
      const list=await Promise.all(projects.map(async x=>({...x,tree:(await request('/projects/'+x.id+'/outline')).body})));
      if(id===reading.current)groupsTo(list);
    }catch(e){if(id===reading.current)report({action:'refresh',message:String(e)})}
  }
  async function open(project:string,node:string,select?:()=>boolean){
    const current=select??navigation(false);
    if(!current())return;
    const leaving=drafts.get(path);
    if(leaving?.ime){report('请先完成当前输入');return}
    if(select && leaving?.state==='dirty')void leaving.flush();
    // 等待期间可见性同步可能换入同一篇稿件的新版本。每次离开都要核对当前输入。
    const canFinish=()=>current() && !drafts.get(path)?.ime;
    const route=address(project,node);
    const display=()=>{
      choose({p:project,n:node});expand(false);report('');
    };
    try{
      const latest=await request(route);
      if(!canFinish())return;
      const previous=drafts.get(route);
      if(latest.body.nodeId!==node || (previous && latest.body.articleId!==previous.base.articleId))throw Error('读取结果与所选文稿不符');
      if(!previous || (!previous.ime && previous.state==='saved' && latest.body.rev>previous.base.rev)){
        // 首次读到的版本也可能已领先目录。读入和后续保存共用一个推进点，
        // 由服务端目录决定默认名称和显式别名，迟到的旧目录由 reading 排除。
        const outline=groups.find(group=>group.id===project)?.tree;
        let known=outline?.documents.find(doc=>doc.nodeId===node)?.rev??0;
        const changed=()=>{
          if(!authorized.current || drafts.get(route)!==attached)return;
          notify();
          if(known<attached.base.rev){
            known=attached.base.rev;
            void refresh();
          }
        };
        const attached:Draft=draftFor(route,latest,changed);
        drafts.set(route,attached);
        changed();
      }
      if(select)display();
    }catch(e){
      if(!canFinish())return;
      const local=drafts.get(route);
      // 只有连接失败才取回本页未送达输入。拒绝访问和会话失效不能退回缓存。
      if(select && e instanceof Disconnected && local && !local.paused && local.state!=='saved')display();
      else report(String(e));
    }
  }
  useEffect(()=>{
    if(ready && !dialog && draft?.state==='saved' && !draft.ime && latestRev && latestRev>draft.base.rev){
      void open(p,n);
    }
  },[ready,dialog,n,draft?.state,draft?.ime,latestRev,draft?.base.rev]);
  // 在表单可交互前发起初查。登录、隐藏或退出后，旧查询的成功和失败都不能再切换视图。
  useLayoutEffect(()=>{
    const otherTabs=new BroadcastChannel('author-session');
    channel.current=otherTabs;
    otherTabs.onmessage=lock;
    const check=async()=>{
      const current=advanceSessionView();
      try{
        await request('/session');
        reveal(current);
      }catch(e){if(current() && !(e instanceof SessionChanged))lock()}
    };
    const resume=(event:PageTransitionEvent)=>{if(event.persisted)void check()};
    window.addEventListener('locked',lock);
    window.addEventListener('pagehide',hide);
    window.addEventListener('pageshow',resume);
    void check();
    return ()=>{advanceSessionView();otherTabs.close();window.removeEventListener('locked',lock);window.removeEventListener('pagehide',hide);window.removeEventListener('pageshow',resume)};
  },[]);
  useLayoutEffect(()=>{
    if(!ready || !authorized.current)return;
    for(const draft of drafts.values())draft.resume();
    document.documentElement.classList.remove('conceal');
  },[sessionView]);
  useEffect(()=>{
    if(!ready || !authorized.current)return;
    void refresh();
    if(n)void open(p,n);
  },[sessionView]);
  useEffect(()=>{
    if(!ready)return;
    const sync=()=>{
      if(!authorized.current)return;
      if(document.hidden){
        for(const d of drafts.values())if(d.state==='dirty')void d.flush();
      } else {
        void refresh();
        if(n && !dialog && !dirty(path))void open(p,n);
      }
    };
    const retry=()=>{
      if(!authorized.current)return;
      for(const d of drafts.values())if(d.state==='retry')void d.flush();
    };
    const timer=setInterval(()=>{if(authorized.current && !document.hidden)void request('/session').catch(()=>{})},60000);
    window.addEventListener('online',retry);
    document.addEventListener('visibilitychange',sync);
    return ()=>{clearInterval(timer);window.removeEventListener('online',retry);document.removeEventListener('visibilitychange',sync)};
  },[ready,n,dialog]);
  const pending=unsaved();
  useEffect(()=>{
    if(!pending){
      report(current=>typeof current!=='string' && current.action==='pending'?'':current);
      return;
    }
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true};
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[pending]);
  useEffect(()=>{
    if(!ready || draft?.state!=='conflict'){shownConflict.current=null;return}
    // 同一笔拒绝只自动展示一次。等待目录操作结束，已关闭的对照可从状态按钮重新打开。
    if(shownConflict.current!==draft.failure && !draft.ime && !drawer && !dialog && !document.querySelector('dialog[open]'))panel('conflict');
  },[ready,draft,draft?.failure,draft?.state,draft?.ime,drawer,dialog]);
  if(!ready)return <Login login={login}/>;
  async function logout(){
    if(unsaved()){report({action:'pending',message:'仍有未送达的修改，请先保存或处理冲突。'});return}
    try{await request('/session','DELETE');channel.current?.postMessage('logout');window.dispatchEvent(new Event('locked'))}
    catch(e){report(String(e))}
  }
  const bound=dialog && dialog.draft===draft && dialog.path===path?dialog:undefined;
  const props=bound && {...bound,
    assertActive:()=>{
      if(!authorized.current || activePanel.current!==bound || drafts.get(path)!==bound.draft
        || bound.draft.paused || bound.draft.tag!==bound.tag)throw Error('操作目标已变化，请重新打开');
    },
    close:()=>{if(activePanel.current===bound)panel('')},
    updated:()=>{
      if(activePanel.current!==bound)return;
      bump(x=>x+1);panel('');void refresh();
    }};
  const title=draft && fieldRange(draft.value.source,'title');
  const summary=draft && fieldRange(draft.value.source,'summary');
  function metadata(key:string,value:string){
    if(!draft)return;
    try{draft.edit({source:setField(draft.compositionSource??draft.value.source,key,value),endings:draft.value.endings})}
    catch(e){report(String(e))}
  }
  const disabled=draft?.state!=='saved' || !!draft?.ime;
  const action=typeof error==='string'?'dismiss':error.action;
  const notice=error && <div role="alert">{typeof error==='string'?error:error.message}
    <button onClick={()=>{
      report('');
      if(action==='refresh')void refresh();
      if(action==='pending' && drawer)closeDrawer();
    }}>{action==='refresh'?'刷新目录':action==='pending' && drawer?'返回写作':'关闭提示'}</button>
  </div>;
  return <div className="workspace" onKeyDown={e=>{if(e.key==='Escape'&&drawer&&!document.querySelector('dialog[open]'))closeDrawer()}}>
    {drawer&&<div className="shade" aria-hidden="true" onClick={closeDrawer}/>}
    <aside ref={sidebar} id="project-list" className={drawer?'open':''} aria-label="项目目录"
      role={drawer?'dialog':undefined} aria-modal={drawer||undefined} onKeyDown={drawer?containTabs:undefined}>
      <div className="brand"><svg aria-hidden="true" width="29" height="29" viewBox="0 0 32 32"><path fill="#173d5e" d="M2 8L14 13V30L2 25Z"/><path fill="#4e7896" d="M30 8L18 13V30L30 25Z"/><path fill="#af5e28" d="M16 1L21 5L16 9L11 5Z"/></svg>Axial Muse
        {drawer && <button className="drawer-close" aria-label="关闭目录" onClick={closeDrawer}>×</button>}</div>
      {drawer && notice}
      <div className="caption">项目专栏</div>
      <nav>{groups.map(g=><Project key={g.id} title={g.title} tree={g.tree} current={g.id===p?n:''}
        dirty={id=>dirty(address(g.id,id))} refresh={refresh} navigation={navigation}
        open={(id,intent)=>open(g.id,id,intent)} report={report}/>)}</nav>
      <button disabled={!draft || disabled} onClick={e=>panel('import',e.currentTarget)}>⇩　导入文章</button>
      <footer><span className="avatar">A</span><div>我的写作空间<br/><small>私网 · 单作者</small></div><button onClick={logout}>退出</button></footer>
    </aside>
    <article inert={drawer}>
      <header><button className="menu" ref={menu} aria-expanded={drawer} aria-controls="project-list" onClick={()=>expand(true)} aria-label="项目目录">☰</button>
        <span className="crumb">{active && active.title+'　›　'}写作</span>
        {draft&&<><button className={'status '+draft.state} onClick={e=>draft.state==='conflict'?panel('conflict',e.currentTarget):draft.flush()}>{saveLabel(draft)}</button>
          <button disabled={disabled} onClick={e=>panel('history',e.currentTarget)}>历史</button>
          <button className="primary" disabled={disabled} onClick={e=>panel('import',e.currentTarget)}>导入文章</button></>}
      </header>
      {!drawer && notice}
      {!draft ? <div className="paper"><small>私有草稿</small><h1>开始写作</h1><p>从项目目录打开文章，或者新建一篇私稿。</p>
        {groups.map(g=><button className="create" key={g.id} onClick={async()=>{
          const title=prompt('文档标题')?.trim();
          if(!title)return;
          const intent=navigation();
          try{
            const r=await request('/projects/'+g.id+'/tree','POST',{op:'create',title,parentId:null,beforeId:null},g.tree.treeTag);
            await refresh();await open(g.id,r.body.nodeId,intent);
          }catch(e){if(intent())report(String(e))}
        }}>＋　{g.title}</button>)}</div> :
      <>{['invalid','retry'].includes(draft.state)&&<div role="alert" className="save-warning">
          <strong>{draft.error}</strong>
          <div>本页仍保留修改。请用顶部按钮重试，离开前可先复制原文。</div>
        </div>}
      <div className="scroll" key={n}><div className="paper">
        <div className="meta"><b>▣ 私有草稿</b>　{active?.title}　第 {draft.base.rev} 版</div>
        {!source && (title?<textarea className="title" rows={1} aria-label="文章标题" value={title.text} placeholder="未命名"
          onCompositionStart={()=>draft.composing(true)} onCompositionEnd={()=>draft.finishComposition()}
          onChange={e=>metadata('title',e.target.value.replace(/[\r\n]/g,' '))}/>:<button onClick={()=>toggle(true)}>请检查源码中的标题</button>)}
        <Editor draft={draft} base={path} source={source} version={version}/>
      </div></div>
      <footer><button disabled={draft.ime} aria-pressed={source} onClick={()=>toggle(!source)}>{source?'返回即时编辑':'‹/›　Markdown 源码'}</button>
        <button disabled={draft.ime} onClick={e=>panel('meta',e.currentTarget)}>文档属性</button><button onClick={()=>void navigator.clipboard.writeText(draft.value.source).catch(()=>report('复制失败，请切换源码手动复制'))}>复制原文</button></footer>
      {props?.kind==='meta' && <Dialog title="文档属性" close={props.close} returnTo={props.returnTo}>
        <label>摘要<textarea disabled={!summary} value={summary?.text??''}
          onCompositionStart={()=>draft.composing(true)} onCompositionEnd={()=>draft.finishComposition()}
          onChange={e=>metadata('summary',e.target.value.replace(/[\r\n]/g,' '))}/></label>
        {!summary && <p>无法确定摘要的完整范围，请在 Markdown 源码中检查。</p>}
        <p>项目 · {active?.title}</p><small>{draft.value.articleId}</small></Dialog>}
      {props?.kind==='history'&&<History key={path} {...props}/>}
      {props?.kind==='conflict'&&<Compare key={path} {...props}/>}
      {props?.kind==='import'&&<Import key={path} {...props}/>}</>}
    </article>
  </div>
}
createRoot(document.querySelector('main')!).render(<Workspace/>);
