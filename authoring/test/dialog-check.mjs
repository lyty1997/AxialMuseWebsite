import {doc,input,paint,transition} from './browser-fixture.mjs';

// 不主动滚向错误。既核对几何边界，也核对文字所在处确实未被遮挡。
function visible(element){
  const outer=element.closest('dialog').getBoundingClientRect();
  const rect=element.getBoundingClientRect();
  const x=rect.left+rect.width/2;
  return rect.width>0 && rect.height>0 && rect.top>=Math.max(0,outer.top) && rect.bottom<=Math.min(innerHeight,outer.bottom)
    && rect.left>=Math.max(0,outer.left) && rect.right<=Math.min(innerWidth,outer.right)
    && [rect.top+2,rect.bottom-2].every(y=>element.contains(document.elementFromPoint(x,y)));
}

async function importFeedback(mode,ui,{create,append,read,real}){
  const {button,nodeName,atRevision,wait,find,verify,chooseFile}=ui;
  const id=await create('导入对照'),path=doc(id);
  const text=mode==='notice-short'?'短稿':'核对这两篇文章中的原始段落。\n\n'.repeat(50);
  const source=text+'\n\n![示意](./assets/offset.png)\n';
  await append(id,text);
  transition();
  (await wait('notice-entry',()=>nodeName(id))).click();
  await wait('notice-open',()=>atRevision(id,2));
  const uploads=[],writes=[];
  const pending=Promise.withResolvers();
  window.fetch=async(url,options)=>{
    if(url===path+'/assets' && options.method==='POST'){
      uploads.push(options.headers['Idempotency-Key']);
      if(mode==='notice-reselect' && uploads.length===1){await pending.promise;throw new TypeError()}
      if(mode==='notice-upload' && uploads.length<=2)throw new TypeError();
    }
    if(url===path && options.method==='PUT'){
      writes.push([options.headers['Idempotency-Key'],options.headers['If-Match'],options.body].join('\n'));
      if(mode==='notice-merge-retry' && writes.length===2)throw new TypeError();
      if(mode==='notice-write' && writes.length<=2)return Response.json({code:'STORE_UNAVAILABLE'},{status:503});
    }
    return real(url,options);
  };
  button('导入文章').click();
  const markdown=await wait('notice-md',()=>find('dialog input[type=file]'));
  chooseFile(markdown,new File([source],'对照.md'));
  const picker=await wait('notice-picker',()=>find('dialog input[multiple]'));
  const submit=()=>button('确认导入为私稿')??button('重试原导入');
  const dialog=find('dialog');
  const error=pattern=>Array.from(dialog.querySelectorAll('[role=alert]')).find(n=>n.textContent && (!pattern || pattern.test(n.textContent)));
  async function atBottom(control,action=submit()){
    control.focus();
    action.scrollIntoView({block:'end'});
    await paint();
    verify('notice-action-visible',visible(action) && visible(control));
  }
  async function check(label,pattern,rev=2){
    const alert=await wait(label,()=>error(pattern));
    await paint();
    await wait(label+'-painted',()=>true);
    verify(label+'-visible',visible(alert) && [dialog,alert,...dialog.children].every(e=>e.scrollWidth<=e.clientWidth+1));
    verify(label+'-untouched',(await read(path)).body.rev===rev);
    return alert;
  }
  const canvas=document.createElement('canvas');
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#315eae';ctx.fillRect(0,0,canvas.width,canvas.height);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  const png=(name,data=blob)=>new File([data],name,{type:'image/png'});
  if(mode==='notice-long'){
    await atBottom(picker);
    chooseFile(picker,png('other-'+'图'.repeat(110)+'.png'));
    const alert=await check('notice-name',/未引用.*other-.*png/);
    verify('notice-pick-again',visible(picker) && document.activeElement===picker);
    if(alert.scrollHeight>alert.clientHeight){
      alert.focus();
      verify('notice-scroll-keys',alert.tabIndex>=0 && document.activeElement===alert);
      alert.scrollTop=alert.scrollHeight;
      verify('notice-scroll-end',alert.scrollTop>0 && visible(alert));
    }
  }
  if(['notice-picker','notice-short','notice-format'].includes(mode)){
    for(let i=0;i<2;i++){
      await atBottom(picker);
      const format=mode==='notice-format';
      chooseFile(picker,format?png('offset.png','无效图片'):png('other.png'));
      await check('notice-selection',format?/offset\.png.*类型与内容不符/:/未引用.*other\.png/);
      verify('notice-selection-focus',document.activeElement===picker && visible(picker) && submit().disabled);
    }
  }
  chooseFile(picker,png('offset.png'));
  await wait('notice-ready',()=>submit()?.disabled===false && !error());
  verify('notice-no-post',!uploads.length && !writes.length);
  if(mode==='notice-reselect'){
    const action=submit();
    await atBottom(action);
    action.click();
    await wait('notice-pending',()=>uploads.length===1);
    action.click();
    button('关闭').click();
    await paint();
    verify('notice-locked',document.activeElement===action && uploads.length===1 && !writes.length && dialog.open);
    pending.resolve();
    await check('notice-stage',/offset\.png.*连接中断/);
    await atBottom(picker);
    chooseFile(picker,png('other.png'));
    await paint();
    verify('notice-new-cause',submit().disabled && !error(/连接中断/) && error(/未引用.*other\.png/));
    await check('notice-updated',/未引用.*other\.png/);
    chooseFile(picker,png('offset.png'));
    await wait('notice-corrected',()=>submit()?.disabled===false && !error());
  }
  if(mode.startsWith('notice-merge')){
    await append(id,'另一页');
    await atBottom(submit());
    submit().click();
    const field=await wait('notice-field',()=>find('dialog textarea'));
    const action=button('保存合并结果');
    await atBottom(field,action);
    input(field,source.replace('offset.png','missing.png'));
    await check('notice-merge',/缺少图片.*missing\.png/,3);
    verify('notice-field-focus',document.activeElement===field && visible(field) && action.disabled);
    input(field,source);
    await wait('notice-merged',()=>!error(/缺少图片/) && !action.disabled);
    await atBottom(action,action);
    action.click();
    if(mode==='notice-merge-retry'){
      await check('notice-merged-save',/连接中断/,3);
      await wait('notice-merged-image',()=>find('dialog img')?.naturalHeight);
      await paint();
      verify('notice-merged-retry',visible(submit()) && document.activeElement===submit());
      submit().click();
    }
    await wait('notice-accepted',()=>atRevision(id,4) && !find('dialog'));
    const saved=(await read(path)).body;
    verify('notice-merged-result',saved.source.endsWith(source) && saved.assets['offset.png'] && uploads.length===1
      && (mode==='notice-merge'?writes.length===2:writes.length===3 && writes[1]===writes[2]));
    return;
  }
  if(['notice-upload','notice-write'].includes(mode)){
    for(let i=0;i<2;i++){
      await atBottom(submit());
      submit().click();
      await paint();
      await wait('notice-response',()=>(mode==='notice-upload'?uploads:writes).length===i+1 && submit()?.disabled===false);
      await check('notice-failure',mode==='notice-upload'?/offset\.png.*连接中断/:/503/);
      verify('notice-retry',submit()?.disabled===false && visible(submit()));
      verify('notice-retry-focus',document.activeElement===submit());
    }
  }
  await atBottom(submit());
  submit().click();
  await wait('notice-saved',()=>atRevision(id,3) && !find('dialog'));
  const saved=(await read(path)).body;
  verify('notice-result',saved.source.endsWith(source) && saved.assets['offset.png']
    && (await read(path+'/history')).body.length===3 && uploads.length===(mode==='notice-upload'?3:mode==='notice-reselect'?2:1)
    && writes.length===(mode==='notice-write'?3:1) && new Set(uploads).size===(mode==='notice-reselect'?2:1)
    && new Set(writes).size===1);
}

async function historyFocus(mode,ui,{create,append,read,real}){
  const {find,nodeName,atRevision,versionButton,button,wait,verify}=ui;
  const id=await create('键盘选版'),path=doc(id);
  const paging=mode.startsWith('history-page'),restoring=mode==='history-restore';
  const error=mode==='history-failure'||restoring;
  const signOut=mode==='history-lock'||mode==='history-relogin';
  const full=mode==='history-page-full',bounds=mode==='history-bounds';
  const current=paging?(full?60:mode==='history-page-end'?30:31):3;
  for(let n=2;n<=current;n++)await append(id,'版次'+n+'\n');
  transition();
  (await wait('keys-node',()=>nodeName(id))).click();
  await wait('keys-open',()=>atRevision(id,current));
  const origin=button('历史');
  origin.focus();origin.click();
  await wait('keys-list',()=>versionButton(current) && (!paging || button('更早版本')));
  const close=find('dialog header button');
  const restore=()=>button('将此版正文及配图恢复为新版本');
  const selected=rev=>find('.compare section:first-child b')?.textContent.startsWith('第 '+rev+' 版');
  verify('keys-initial',document.activeElement===close);
  if(['history-same','history-next','history-failure','history-restore'].includes(mode)){
    const initial=mode==='history-same'||restoring?2:1;
    versionButton(initial).click();
    await wait('keys-first',()=>selected(initial));
  }
  const target=mode==='history-current'?current:2;
  const action=paging?button('更早版本'):restoring?restore():versionButton(target);
  function wrap(last){
    for(const [from,to,shiftKey] of [[last,close,false],[close,last,true]]){
      from.focus();
      const event=new KeyboardEvent('keydown',{key:'Tab',shiftKey,bubbles:true,cancelable:true});
      from.dispatchEvent(event);
      verify('keys-wrap',event.defaultPrevented && document.activeElement===to);
    }
  }
  const held=Promise.withResolvers();
  const requests=[],writes=[];
  let received=false,returned=false;
  window.fetch=async(url,options)=>{
    if(url===path+'/restore')writes.push([options.headers['Idempotency-Key'],options.body].join('\n'));
    if(url.startsWith(path+'?rev=') || url===path+'/restore' || url.startsWith(path+'/history?before=')){
      requests.push(url);
      if(requests.length===1){
        const snapshot=signOut?await real(url,options):undefined;
        received=!!snapshot?.ok;
        await held.promise;
        if(snapshot){returned=true;return snapshot}
        if(error)return Response.json({code:'STORE_UNAVAILABLE'},{status:503});
      }
    }
    return real(url,options);
  };
  const keep=mode==='history-static',move=mode==='history-move'||mode==='history-page-move';
  if(!keep)action.focus();
  action.click();
  await wait('keys-pending',()=>requests.length>0);
  await paint();
  const during=document.activeElement===(keep?close:action);
  if(bounds){
    verify('keys-busy',action.ariaDisabled==='true' && close.ariaDisabled==='true' && !action.disabled);
    wrap(versionButton(1));
    action.focus();
  }
  if(move)close.focus();
  action.click();versionButton(current).click();
  await paint();
  verify('keys-exclusive',requests.length===1 && (restoring||!restore()));
  if(signOut){
    await wait('keys-held',()=>received);
    const peer=document.createElement('iframe');
    peer.hidden=true;peer.src='/peer';document.body.append(peer);
    (await wait('keys-peer',()=>peer.contentDocument.querySelector('aside footer button'))).click();
    const login=await wait('keys-locked',()=>!find('dialog,.workspace') && find('.login input'));
    verify('keys-lock-focus',document.activeElement===login && during);
    const reopen=mode==='history-relogin';
    if(reopen){
      ui.login();
      (await wait('keys-signed-in',()=>nodeName(id))).click();
      await wait('keys-again',()=>atRevision(id,current));
      button('历史').click();
      const first=await wait('keys-new-panel',()=>versionButton(1));
      first.focus();first.click();
      await wait('keys-new-selected',()=>selected(1));
    }
    held.resolve();
    await wait('keys-delivered',()=>returned);
    await paint();
    verify('keys-stale',!writes.length && (reopen?
      selected(1) && document.activeElement===versionButton(1) && !find('dialog [role=alert]')?.textContent:
      !find('dialog,.workspace') && document.activeElement===login));
    if(reopen){
      button('关闭').click();
      await wait('keys-new-close',()=>!find('dialog') && document.activeElement===button('历史'));
    }
    return;
  }
  held.resolve();
  if(error){
    const alert=await wait('keys-failure',()=>find('dialog [role=alert]')?.textContent.includes('503') && find('dialog [role=alert]'));
    verify('keys-no-restore',visible(alert) && !!restore()===restoring && (await read(path)).body.rev===current);
  }else if(paging)await wait('keys-page',()=>!!button('更早版本')===full && versionButton(1));
  else await wait('keys-loaded',()=>selected(target) && restore());
  await paint();
  const expected=move||keep?close:paging?versionButton(full?30:1):action;
  verify('keys-after',document.activeElement===expected && visible(expected));
  verify('keys-during',during);
  if(error)verify('keys-reason',!find('dialog [role=alert]').textContent.includes('Error:'));
  verify('keys-target',requests.length===1 && requests[0]===path+(restoring?'/restore':paging?'/history?before='+(current-29):'?rev='+target));
  if(bounds){
    verify('keys-ready',action.ariaDisabled!=='true' && close.ariaDisabled!=='true');
    wrap(restore());
  }
  if(target===current){
    verify('keys-current',restore().disabled && !writes.length);
    restore().click();
  }
  if(restoring){
    action.click();
    await wait('keys-restored',()=>atRevision(id,4) && !find('dialog'));
    const saved=(await read(path)).body;
    verify('keys-saved',writes.length===2 && writes[0]===writes[1] && saved.source===(await read(path+'?rev=2')).body.source
      && (await read(path+'/history')).body[0].restoredFrom===2);
  }else{
    if(error||paging){
      const next=versionButton(error?2:1);
      next.focus();next.click();
      await wait('keys-recover',()=>selected(error?2:1) && restore());
      verify('keys-retained',document.activeElement===next && !find('dialog [role=alert]')?.textContent);
    }
    verify('keys-read-only',!writes.length && (await read(path)).body.rev===current);
    close.click();
    await wait('keys-closed',()=>!find('dialog'));
  }
  verify('keys-returned',document.activeElement===origin);
}

export const dialogChecks=new Map();
for(const mode of ['notice-picker','notice-short','notice-format','notice-upload','notice-write',
  'notice-long','notice-reselect','notice-merge','notice-merge-retry'])dialogChecks.set(mode,importFeedback);
for(const mode of ['history-static','history-select','history-same','history-next','history-move','history-failure','history-current',
  'history-page','history-page-end','history-page-full','history-page-move','history-restore','history-bounds',
  'history-lock','history-relogin'])dialogChecks.set(mode,historyFocus);
