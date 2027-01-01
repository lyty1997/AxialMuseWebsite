import {base,doc,transition,paint,interrupted,input} from './browser-fixture.mjs';

async function lostReceipt(mode,ui,{real,read,create,append}){
  const {wait,find,verify,nodeName,atRevision,button,login}=ui;
  const id=await create('原稿'),path=doc(id);
  await append(id,'第二版');
  transition();
  (await wait('replay-entry',()=>nodeName(id))).click();
  await wait('replay-open',()=>atRevision(id,2));
  const attempts=[];
  const conflict=mode==='session-conflict',denied=mode==='session-denied';
  window.fetch=async(url,options)=>{
    if(url!==path || options.method!=='PUT')return real(url,options);
    const {headers,body}=options;
    attempts.push({id:headers['Idempotency-Key'],tag:headers['If-Match'],body});
    if(attempts.length===2){
      if(mode==='session-unknown')return interrupted(403);
      if(denied)return Response.json({code:'ORIGIN_DENIED'},{status:403});
      if(mode==='session-expired')return Response.json({code:'SESSION_REQUIRED'},{status:401});
      return Response.json({code:'CSRF_REQUIRED'},{status:403});
    }
    const response=await real(url,options);
    if(attempts.length===1 && response.ok)throw new TypeError('Failed to fetch');
    return response;
  };
  input(find('.title'),'甲');find('.status').click();
  await wait('replay-lost',()=>find('.status.retry'));
  const stored=(await read(path)).body;
  verify('replay-stored',stored.rev===3 && stored.source.includes('甲'));
  if(conflict)await append(id,'另一页');
  input(find('.title'),'甲乙');find('.status').click();
  if(denied){
    await wait('replay-denied',()=>find('.status.invalid'));
    window.dispatchEvent(new Event('online'));
    await paint();
    verify('no-forbidden-retry',attempts.length===2 && find('.title').value==='甲乙' && (await read(path)).body.rev===3);
    return;
  }
  await wait('replay-lock',()=>!find('.workspace') && find('.login input'));
  verify('replay-paused',attempts.length===2);
  login();
  await wait('replay-result',()=>find('.status.invalid') || find('.status.conflict') || atRevision(id,4));
  if(mode==='session-unknown'){
    window.dispatchEvent(new Event('online'));
    await paint();
    verify('replay-unknown',find('.status.invalid') && attempts.length===2 && find('.title').value==='甲乙'
      && (await read(path)).body.rev===3);
    return;
  }
  const [first,second,replay,more]=attempts;
  const same=op=>op && op.id===first.id && op.tag===first.tag && op.body===first.body;
  verify('replay-order',attempts.length===4 && first.id && first.tag && same(second) && same(replay)
    && more.id!==first.id && more.tag!==first.tag && JSON.parse(more.body).source.includes('甲乙'));
  const final=(await read(path)).body;
  if(conflict){
    await wait('replay-compare',()=>button('保存合并结果'));
    verify('replay-real-conflict',find('dialog textarea').value.includes('甲乙') && final.rev===4 && final.source.endsWith('另一页'));
  }else{
    verify('replay-saved',find('.status.saved') && !find('dialog') && final.rev===4 && final.source===JSON.parse(more.body).source);
  }
}

async function readAhead(mode,ui,{real,create,read,write}){
  const {wait,find,verify,nodeName,atRevision}=ui;
  const a=await create('始终打开的甲'),b=await create('乙的原题');
  const alias=mode==='sync-alias',ordered=mode==='sync-order',failed=mode==='sync-retry';
  const setAlias=async value=>write(base+'tree','POST',(await read(base+'tree')).tag,{op:'setLabel',nodeId:b,value});
  if(alias)await setAlias('乙的别名');
  transition();
  (await wait('sync-entries',()=>nodeName(b) && nodeName(a))).click();
  await wait('sync-first',()=>atRevision(a,1));
  if(mode==='sync-reused'){
    nodeName(b).click();await wait('sync-b1',()=>atRevision(b,1));
    nodeName(a).click();await wait('sync-a1',()=>atRevision(a,1));
  }
  const before=(await read(base+'tree')).body.treeRev;
  const peer=document.createElement('iframe');
  peer.src='/peer';peer.width='260';peer.height='220';document.body.append(peer);
  (await wait('sync-second',()=>nodeName(b,peer.contentDocument))).click();
  await wait('sync-open-b',()=>atRevision(b,1,peer.contentDocument));
  verify('sync-visible',!document.hidden && !peer.contentDocument.hidden);
  const release=Promise.withResolvers();
  let held=false,outlines=0,reads=0;
  window.fetch=async(url,options)=>{
    const result=await real(url,options);
    if(url===doc(b) && options.method==='GET')reads++;
    if(url===base+'outline'){
      outlines++;
      if(failed && outlines===1)return Response.json({code:'RETRY'},{status:503});
      if(ordered && !held){held=true;await release.promise}
    }
    return result;
  };
  if(ordered){transition();await wait('sync-held',()=>held)}
  input(peer.contentDocument.querySelector('.title'),'乙的新标题');
  peer.contentDocument.querySelector('.status').click();
  await wait('sync-committed',()=>atRevision(b,2,peer.contentDocument));
  verify('sync-prior',nodeName(b).title===(alias?'乙的别名':'乙的原题'));
  nodeName(b).click();
  await wait('sync-loaded',()=>atRevision(b,2) && find('.title').value==='乙的新标题');
  const label=alias?'乙的别名':'乙的新标题';
  if(failed){
    const retry=await wait('sync-retry',()=>ui.button('刷新目录'));
    verify('sync-no-spin',outlines===1 && nodeName(b).title==='乙的原题');
    retry.click();
  }
  await wait('sync-tree-title',()=>nodeName(b).title===label && (!alias || outlines>0));
  release.resolve();
  await paint();
  verify('sync-no-regression',nodeName(b).title===label && (await read(base+'tree')).body.treeRev===before);
  const prior=outlines;
  nodeName(a).click();await wait('sync-return',()=>atRevision(a,1));
  nodeName(b).click();await wait('sync-reopen',()=>atRevision(b,2));
  await paint();
  verify('sync-bounded',nodeName(b).title===label && reads===2 && prior===1+Number(ordered||failed) && outlines===prior);
  if(alias){
    await setAlias(null);
    transition();
    await wait('sync-default',()=>nodeName(b).title==='乙的新标题');
  }
  peer.remove();
}

async function pendingSelection(mode,ui,{real,create,read,append}){
  const {wait,find,verify,nodeName,atRevision}=ui;
  const a=await create('甲'),b=await create('乙');
  await append(a,'第二版');
  transition();
  await wait('intent-entries',()=>nodeName(a) && nodeName(b));
  const unchanged=mode==='intent-same',finished=mode==='intent-end',offline=mode==='intent-offline';
  const cancelled=mode==='intent-cancel',body=mode==='intent-body';
  const hold=Promise.withResolvers();
  let held=false,delivered=false,opened=false,aReads=0;
  const sent=[];
  window.fetch=async(url,options)=>{
    if(url===doc(b) && offline && options.method==='PUT' && !delivered)throw new TypeError('Failed to fetch');
    if(url===doc(a) && options.method==='PUT')sent.push(JSON.parse(options.body).source);
    const response=await real(url,options);
    if(url===doc(a) && options.method==='GET')aReads++;
    if(url===doc(b) && options.method==='GET' && opened && !held){
      held=true;await hold.promise;
      if(offline){delivered=true;throw new TypeError('Failed to fetch')}
      const json=response.json.bind(response);
      response.json=async()=>{const value=await json();delivered=true;return value};
    }
    return response;
  };
  if(offline){
    nodeName(b).click();await wait('intent-local',()=>atRevision(b,1));
    input(find('.title'),'乙的内存修改');find('.status').click();
    await wait('intent-local-retry',()=>find('.status.retry'));
  }
  nodeName(a).click();await wait('intent-selected',()=>atRevision(a,2));
  opened=true;
  nodeName(b).click();await wait('intent-held',()=>held);
  if(!unchanged)await append(a,'第三版');
  const rev=unchanged?2:3;
  transition();
  await wait('intent-updated',()=>aReads>=2 && atRevision(a,rev));
  const title=find('.title');
  const field=body?find('.live .cm-content'):title;
  field.focus();
  field.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
  if(body){
    const clipboardData=new DataTransfer();
    clipboardData.setData('text/plain','下');
    field.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData}));
  }else input(title,'甲xia');
  const provisional=()=>body?field.textContent.includes('下'):title.value==='甲xia';
  await wait('intent-ime',()=>find('.status.dirty') && provisional());
  async function finish(){
    field.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:cancelled?'':'下'}));
    if(!body)input(title,cancelled?'甲':'甲下');
    await wait('intent-stable',()=>!find('article footer button').disabled);
    if(cancelled)return;
    find('.status').click();
    await wait('intent-commit',()=>atRevision(a,rev+1));
  }
  if(finished)await finish();
  hold.resolve();
  await wait('intent-delivered',()=>delivered);
  await paint();
  if(!finished){
    verify('intent-blocked',atRevision(a,rev) && find('.title')===title && provisional()
      && !find('.live .cm-content').textContent.includes('articleId:') && sent.length===0);
    await finish();
    nodeName(b).click();
  }
  await wait('intent-next',()=>atRevision(b,1));
  if(offline){
    verify('intent-offline-value',find('.title').value==='乙的内存修改');
    find('.status').click();await wait('intent-offline-write',()=>atRevision(b,2));
  }
  nodeName(a).click();
  await wait('intent-back',()=>atRevision(a,rev+Number(!cancelled)));
  const saved=(await read(doc(a))).body;
  verify('intent-visible',find('.title').value===(body||cancelled?'甲':'甲下') && !find('article footer button').disabled
    && !find('.live .cm-content').textContent.includes('articleId:') && !saved.source.includes('xia')
    && (cancelled?sent.length===0:sent.length===1 && saved.source===sent[0] && saved.source.includes('下')));
}

async function returningPage(mode,ui,{real,create,read,append}){
  const {wait,find,verify,nodeName,atRevision}=ui;
  const id=await create('返回页面'),path=doc(id);
  await append(id,'第二版');
  transition();
  (await wait('return-entry',()=>nodeName(id))).click();
  await wait('return-initial',()=>atRevision(id,2));
  const ack=Promise.withResolvers(),session=Promise.withResolvers();
  const late=mode==='return-late',more=mode==='return-more',lost=mode==='return-lost';
  const denied=mode==='return-denied',visible=mode==='return-visible';
  let stored=false,delivered=false,checking=false,paused=false,priorRequests=0;
  const writes=[];
  window.fetch=async(url,options)=>{
    if(url==='/api/v1/session' && options.method==='GET'){
      const response=await real(url,options);
      checking=true;
      await session.promise;
      return denied?Response.json({code:'SESSION_REQUIRED'},{status:401}):response;
    }
    if(paused && url.startsWith('/api/v1/'))priorRequests++;
    if(url===path && options.method==='PUT'){
      writes.push(options.headers['Idempotency-Key']);
      const response=await real(url,options);
      if(writes.length===1){
        stored=response.ok;
        await ack.promise;
        if(lost){delivered=true;throw new TypeError('Failed to fetch')}
        const json=response.json.bind(response);
        response.json=async()=>{const value=await json();delivered=true;return value};
      }
      return response;
    }
    return real(url,options);
  };
  const page=type=>window.dispatchEvent(new PageTransitionEvent(type,{persisted:true}));
  const concealed=()=>document.documentElement.classList.contains('conceal');
  const mayLeave=()=>window.dispatchEvent(new Event('beforeunload',{cancelable:true}));
  input(find('.title'),'甲');find('.status').click();
  await wait('return-stored',()=>stored && find('.status.saving'));
  if(more)input(find('.title'),'甲乙');
  verify('return-warning',!mayLeave() && (await read(path)).body.rev===3);
  paused=true;
  page('pagehide');
  async function deliver(){
    ack.resolve();await wait('return-delivered',()=>delivered);await paint();
  }
  if(!late)await deliver();
  page('pageshow');
  await wait('return-checking',()=>checking);
  if(!visible)transition();
  if(lost)window.dispatchEvent(new Event('online'));
  await paint();
  verify('return-paused',concealed() && priorRequests===0 && writes.length===1);
  paused=false;
  session.resolve();
  if(denied){
    await wait('return-locked',()=>find('.login') && !find('.workspace'));
    verify('return-not-visible',concealed() && writes.length===1);
    return;
  }
  await wait('return-restored',()=>!concealed());
  if(visible)transition();
  if(late)await deliver();
  const rev=more?4:3;
  await wait('return-settled',()=>find('.status.saved') && atRevision(id,rev) && nodeName(id).title===(more?'甲乙':'甲'));
  await paint();
  const final=(await read(path)).body;
  verify('return-may-leave',mayLeave());
  verify('return-result',final.rev===rev && final.source.includes(more?'甲乙':'甲')
    && writes.length===1+Number(more||lost) && (!lost || writes[0]===writes[1]) && (!more || writes[0]!==writes[1]));
}

export const syncChecks=new Map();
for(const mode of ['return-hidden','return-visible','return-late','return-more','return-lost','return-denied'])syncChecks.set(mode,returningPage);
for(const mode of ['intent-same','intent-new','intent-end','intent-offline','intent-body','intent-cancel'])syncChecks.set(mode,pendingSelection);
for(const mode of ['session-csrf','session-expired','session-denied','session-unknown','session-conflict'])syncChecks.set(mode,lostReceipt);
for(const mode of ['sync-head','sync-order','sync-alias','sync-reused','sync-retry'])syncChecks.set(mode,readAhead);
