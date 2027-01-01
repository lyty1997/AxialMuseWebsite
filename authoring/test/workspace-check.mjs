import {base,doc,transition,paint,interrupted,input,fixture} from './browser-fixture.mjs';
import {syncChecks} from './sync-check.mjs';
import {dialogChecks} from './dialog-check.mjs';

async function lateCreate(mode,ui,api){
  const {make,find,wait,verify,button,nodeName,atRevision,versionButton}=ui;
  const {real,read,create,append}=api;
  const a=await create('甲');
  await append(a,'甲的修改');
  transition();
  await wait('existing',()=>nodeName(a));
  const held=Promise.withResolvers();
  let b,opened=false;
  const restored=[];
  window.fetch=async(path,options)=>{
    if(path===doc(b))opened=true;
    if(path.endsWith('/restore'))restored.push(path);
    const response=await real(path,options);
    if(path===base+'tree' && options?.method==='POST' && response.ok){
      b=(await response.clone().json()).nodeId;
      await held.promise;
    }
    return response;
  };
  const prompt=window.prompt;
  window.prompt=()=> '乙';
  (mode==='sidebar'?nodeName(a).closest('.project').querySelector('[title="新建文档"]'):make).click();
  window.prompt=prompt;
  await wait('created-before-reply',()=>b);
  await append(b,'乙的修改');
  if(mode==='early'){
    held.resolve();
    await wait('created-opened',()=>atRevision(b,2));
  }
  nodeName(a).click();
  await wait('open-a',()=>atRevision(a,2));
  if(mode==='selection' || mode==='import-target'){
    if(mode==='import-target'){
      button('导入文章').click();
      const picker=await wait('pick-for-a',()=>find('dialog input[type=file]'));
      ui.chooseFile(picker,new File(['只导入甲'],'draft.md'));
      await wait('confirm-a',()=>button('确认导入为私稿'));
    }
    held.resolve();
    await wait('created-listed',()=>nodeName(b));
    await paint();
    verify('selection-owned',!opened && atRevision(a,2));
    if(mode==='import-target'){
      button('确认导入为私稿').click();
      await wait('imported-a',()=>atRevision(a,3) && !find('dialog'));
      verify('only-a', (await read(doc(a))).body.source.endsWith('只导入甲') && (await read(doc(b))).body.rev===2);
    }
    return;
  }
  button('历史').click();
  (await wait('old-a',()=>versionButton(1))).click();
  const restore='将此版正文及配图恢复为新版本';
  await wait('choose-a',()=>button(restore) && !find('.versions button').disabled);
  held.resolve();
  await wait('outline-b',()=>nodeName(b));
  await paint();
  if(opened && mode!=='early')await wait('unexpected-open',()=>atRevision(b,2) && !find('.versions button:disabled'));
  button(restore).click();
  await wait('restore-reply',()=>!find('dialog') || find('dialog [role=alert]')?.textContent);
  const first=(await read(doc(a))).body,second=(await read(doc(b))).body;
  verify('restore-target',restored.length===1 && restored[0]===doc(a)+'/restore'
    && first.rev===3 && !first.source.includes('甲的修改') && second.rev===2 && second.source.endsWith('乙的修改')
    && atRevision(a,3) && !find('dialog'));
}

async function switchDraft(mode,ui,api){
  const {find,wait,verify,button,nodeName,atRevision}=ui;
  const {real,read,create}=api;
  const a=await create('先改甲'),b=await create('后看乙');
  transition();
  (await wait('loaded',()=>nodeName(b) && nodeName(a))).click();
  await wait('selected-a',()=>atRevision(a,1));
  const held=Promise.withResolvers();
  let blocked=false,requests=0,offline=false,refreshes=0;
  window.fetch=async(path,options)=>{
    if(offline && path.startsWith('/api/v1/')){
      if(mode==='denied-read')return interrupted(404);
      if(mode==='expired-read')return interrupted(401);
      if(mode==='forbidden')return Response.json({code:'NOT_FOUND'},{status:404});
      if(mode==='expired')return Response.json({code:'SESSION_REQUIRED'},{status:401});
      throw new TypeError('Failed to fetch');
    }
    if(path===doc(a) && options?.method==='PUT'){
      requests++;
      if(requests===1){
        blocked=true;await held.promise;
        if(mode==='lost')await real(path,options);
        if(mode!=='receipt'){offline=true;throw new TypeError('Failed to fetch')}
      }
    }
    const result=await real(path,options);
    if(path===base+'outline')refreshes++;
    return result;
  };
  input(find('.title'),'甲的新标题');
  find('.status').click();
  await wait('held-put',()=>blocked);
  nodeName(b).click();
  await wait('selected-b',()=>atRevision(b,1));
  transition();
  await wait('older-outline',()=>refreshes && nodeName(a).title==='先改甲');
  await paint();
  held.resolve();
  if(mode==='receipt'){
    await wait('tree-updated',()=>nodeName(a).title==='甲的新标题' && !nodeName(a).textContent.includes('●'));
    verify('kept-b',atRevision(b,1) && (await read(doc(a))).body.rev===2);
  }else{
    await wait('disconnected',()=>offline);
    nodeName(a).click();
    if(mode==='expired' || mode==='expired-read'){
      await wait('session-closed',()=>find('.login') && !find('.workspace'));
      return;
    }
    if(mode==='forbidden' || mode==='denied-read'){
      await wait('access-denied',()=>find('article [role=alert]') && atRevision(b,1));
      offline=false;
      window.dispatchEvent(new Event('online'));
      await wait('pending-saved',()=>!nodeName(a).textContent.includes('●'));
      return;
    }
    await wait('local-draft',()=>find('.status.retry') && find('.title')?.value==='甲的新标题');
    let copy;
    Object.defineProperty(navigator.clipboard,'writeText',{value:async value=>{copy=value},configurable:true});
    button('复制原文').click();
    verify('local-copy',copy?.includes('甲的新标题') && requests===1);
    delete navigator.clipboard.writeText;
    offline=false;
    window.dispatchEvent(new Event('online'));
    await wait('saved-again',()=>atRevision(a,2) && find('.status.saved'));
    verify('same-operation',requests===2 && (await read(doc(a))).body.source===copy && (await read(doc(b))).body.rev===1);
  }
}

async function foreignHistory(ui,{real,read,create,append}){
  const {wait,verify,find,button,nodeName,atRevision,versionButton}=ui;
  const id=await create('历史归属');
  await append(id,'第二版');
  transition();
  (await wait('history-target',()=>nodeName(id))).click();
  await wait('current-target',()=>atRevision(id,2));
  let writes=0;
  window.fetch=async(path,options)=>{
    if(path.endsWith('/restore'))writes++;
    if(path===doc(id)+'?rev=1'){
      const {body}=await read(path);
      return Response.json({...body,articleId:crypto.randomUUID()});
    }
    return real(path,options);
  };
  button('历史').click();
  (await wait('foreign-version',()=>versionButton(1))).click();
  await wait('identity-blocked',()=>find('dialog [role=alert]')?.textContent || button('将此版正文及配图恢复为新版本'));
  verify('foreign-rejected',!button('将此版正文及配图恢复为新版本') && writes===0 && (await read(doc(id))).body.rev===2);
}

async function interruptedInput(mode,ui,{real,read,create}){
  const {wait,find,verify,nodeName,atRevision,button,login}=ui;
  const id=await create('合成文章');
  transition();
  (await wait('ime-node',()=>nodeName(id))).click();
  await wait('ime-open',()=>atRevision(id,1));
  const before=(await read(doc(id))).body;
  const peer=document.createElement('iframe');
  peer.src='/peer';peer.hidden=true;document.body.append(peer);
  const leave=await wait('ime-peer',()=>peer.contentDocument.querySelector('aside footer button'));
  const sent=[];
  const flight=mode==='ime-flight',held=Promise.withResolvers();
  let stored=false;
  window.fetch=async(path,options)=>{
    if(path===doc(id) && options?.method==='PUT'){
      sent.push(JSON.parse(options.body).source);
      if(flight && sent.length===1){
        const response=await real(path,options);
        stored=response.ok;
        await held.promise;
        return response;
      }
    }
    return real(path,options);
  };
  const meta=mode==='ime-summary' || mode==='ime-close';
  if(meta)button('文档属性').click();
  const body=mode==='ime-body';
  const field=await wait('ime-field',()=>find(body?'.live .cm-content':meta?'dialog textarea':'.title'));
  if(flight){
    input(field,'先发送');
    find('.status').click();
    await wait('ime-held',()=>stored);
  }
  const changed=mode==='ime-stable' || flight;
  if(changed)input(field,'已完成');
  const stable=field.value;
  if(body)field.focus();
  field.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
  if(body){
    // 用粘贴驱动一次真实文档事务，不模拟操作系统候选窗口。
    const data=new DataTransfer();
    data.setData('text/plain','xia');
    field.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}));
  }else input(field,stable+'xia');
  await wait('ime-visible',()=>(body?field.textContent.includes('xia'):field.value.endsWith('xia'))
    && find(flight?'.status.saving':'.status.dirty'));
  await paint();
  const mayLeave=()=>window.dispatchEvent(new Event('beforeunload',{cancelable:true}));
  verify('ime-warn',!mayLeave());
  if(mode==='ime-close'){
    button('关闭').click();
    await wait('ime-dialog-closed',()=>!find('dialog') && find('.status.saved'));
  }
  if(mode==='ime-cancel'){
    field.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:''}));
    input(field,stable);
    await wait('ime-cancelled',()=>find('.status.saved'));
  }
  leave.click();
  await wait('ime-locked',()=>!find('.workspace') && find('.login input'));
  peer.remove();
  login();
  await wait('ime-resumed',()=>nodeName(id));
  nodeName(id).click();
  held.resolve();
  await wait('ime-saved',()=>find('.status.saved'));
  const after=(await read(doc(id))).body;
  verify('ime-no-stale-warning',mayLeave());
  if(flight)verify('ime-replay',sent[0]===sent[1] && sent[0].includes('先发送'));
  verify('only-stable-text',sent.length===(flight?3:Number(changed)) && sent.every(s=>!s.includes('xia'))
    && after.rev===before.rev+(flight?2:Number(changed)) && (changed?after.source.includes('已完成') && !after.source.includes('xia'):before.source===after.source));
}

async function complexFields({wait,verify,find,button,nodeName,atRevision},{create,write,read},nested){
  const id=await create('原题'),path=doc(id);
  const {tag,body}=await read(path);
  const source=body.source.replace(/^title: .*$/m,nested?'x:\n  a.b: "首行\ntitle: 疑似\n第二行"':'title: 首行\n\n  第二行')
    .replace(/^summary: .*$/m,nested?'y:\n  some key: "概要\nsummary: 疑似\n补充"':'summary: 概要\n\n  补充');
  await write(path,'PUT',tag,{source,assets:body.assets,sourceName:body.sourceName});
  transition();
  (await wait('complex-node',()=>nodeName(id))).click();
  await wait('complex-open',()=>atRevision(id,2));
  verify('complex-title',!find('.title') && button('请检查源码中的标题'));
  verify('complex-label',nodeName(id).title==='未命名');
  button('文档属性').click();
  await wait('complex-summary',()=>find('dialog textarea')?.disabled && find('dialog').textContent.includes('源码'));
  button('关闭').click();
  await wait('complex-close',()=>!find('dialog'));
  button('请检查源码中的标题').click();
  await wait('complex-source',()=>find('.source .cm-content')?.textContent.includes('第二行'));
  const after=(await read(path)).body;
  verify('complex-preserved',after.rev===2 && after.source===source && after.articleId===body.articleId);
}

async function photoChoice(mode,ui,{create,read,write,real}){
  const {wait,verify,find,button,nodeName,atRevision,versionButton,chooseFile}=ui;
  const name='offset.png',ref='\n\n![坐标](./assets/'+name+')\n';
  const path=doc(await create('截图校准')),id=path.split('/').at(-1);
  const asset=path+'/assets';
  async function image(color){
    const canvas=document.createElement('canvas');
    canvas.width=168;canvas.height=96;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle=color;ctx.fillRect(0,0,168,96);
    ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.strokeRect(28,14,112,68);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    return new File([blob],name,{type:'image/png',lastModified:Date.UTC(2026,5,1)});
  }
  const [blue,orange,green]=await Promise.all(['#315eae','#d57729','#29825a'].map(image));
  const session=(await read('/api/v1/session')).body;
  async function version(file,text){
    const upload=await real(asset,{method:'POST',body:file,headers:{
      'Content-Type':file.type,'X-File-Name':name,'X-File-Size':String(file.size),
      'Idempotency-Key':crypto.randomUUID(),'X-CSRF-Token':session.csrf
    }});
    if(!upload.ok)throw Error();
    const {assetId}=await upload.json();
    const {body,tag}=await read(path);
    const source=body.source.slice(0,body.source.indexOf('\n---\n')+5)+text+ref;
    await write(path,'PUT',tag,{source,sourceName:body.sourceName,assets:{[name]:assetId}});
    return assetId;
  }
  const first=await version(blue,'打开时的标注');
  transition();
  (await wait('photo-entry',()=>nodeName(id))).click();
  await wait('photo-open',()=>atRevision(id,2));
  let uploads=0,puts=0,pending;
  const retry=mode.includes('-retry');
  const repeated=mode.startsWith('photo-repeat');
  const identical=mode.startsWith('photo-import-retry-same');
  const twice=mode.startsWith('photo-import-retry-twice');
  const loseAt=twice?3:2;
  const noPictures=['photo-import-retry-add','photo-import-retry-drop','photo-import-retry-before'].includes(mode);
  const beforeWrite=mode==='photo-import-retry-before';
  const packets=[];
  let packet;
  window.fetch=async(url,options)=>{
    const saving=url===path && options?.method==='PUT';
    const key=saving && [options.headers['Idempotency-Key'],options.headers['If-Match'],options.body].join('\n');
    if(saving && beforeWrite && puts===1){puts++;packet=key;throw new TypeError('合成断线')}
    const result=await real(url,options);
    if(url===asset && options?.method==='POST'){
      uploads++;
      if(result.ok)pending=(await result.clone().json()).assetId;
    }
    if(saving){
      puts++;
      packets.push({key:options.headers['Idempotency-Key'],tag:options.headers['If-Match'],
        asset:JSON.parse(options.body).assets[name],status:result.status});
      if(retry && puts===loseAt && result.ok){packet=key;throw new TypeError('合成丢回执')}
      if(retry && puts===loseAt+1 && packet!==key)throw Error();
    }
    return result;
  };
  const errors=[];
  async function colors(stage,expected,revisions){
    await paint();
    const sides=[...document.querySelectorAll('.compare section')];
    const actual=[];
    const versions=(await read(path+'/history')).body;
    await wait('photo-times',()=>sides.every(side=>side.querySelector('time')?.dateTime));
    for(const [index,side] of sides.entries()){
      const stamp=side.querySelector('time').dateTime;
      const rev=revisions?revisions[index]:index===0?2:stage==='history'?4:index===2?3:undefined;
      if(rev)verify('photo-version-time',stamp===new Date(versions.find(v=>v.rev===rev).savedAt).toISOString());
      else if(mode.startsWith('photo-import') && stage!=='retry')verify('photo-file-time',stamp===new Date(Date.UTC(2026,5,2)).toISOString());
    }
    for(const side of sides){
      const preview=side.querySelector('img,canvas');
      if(!preview)continue;
      preview.scrollIntoView();
      await wait('photo-visible',()=>preview.naturalWidth>0 || preview.localName==='canvas' && preview.width>0);
      const ctx=document.createElement('canvas').getContext('2d');
      ctx.drawImage(preview,0,0);
      const [r,g,b]=ctx.getImageData(2,2,1,1).data;
      actual.push(r>g&&r>b?'橙':g>r&&g>b?'绿':b>r&&b>g?'蓝':'未知');
    }
    await wait('photo-'+stage+'-'+actual.length,()=>true);
    if(actual.join('')!==expected)errors.push(stage);
    verify('photo-width',find('dialog').scrollWidth<=find('dialog').clientWidth+1);
  }
  async function bytes(file,assetId){
    const result=await real(asset+'/'+assetId);
    const actual=new Uint8Array(await result.arrayBuffer());
    const expected=new Uint8Array(await file.arrayBuffer());
    verify('photo-bytes',result.ok && actual.length===expected.length && actual.every((v,i)=>v===expected[i]));
  }
  const importing=mode.startsWith('photo-import');
  const latest=mode.endsWith('latest');
  const removing=mode==='photo-import-remove';
  const chosen=()=>find('.compare section.kept');
  const localURL=()=>find('.compare section:last-child img')?.src;
  async function released(url){
    await paint();
    verify('photo-released',url?.startsWith('blob:') && !await real(url).then(()=>true,()=>false));
  }
  if(importing){
    button('导入文章').click();
    const picker=await wait('photo-markdown',()=>find('dialog input[type=file]'));
    if(noPictures){
      const keep=mode!=='photo-import-retry-drop';
      chooseFile(picker,new File(['无图文件'],'校准.md',{lastModified:Date.UTC(2026,5,2)}));
      await wait('no-photo-ready',()=>button('确认导入为私稿')?.disabled===false);
      await colors('confirm','蓝');
      const unbind=()=>Array.from(document.querySelectorAll('dialog p')).some(p=>p.textContent.includes('解除') && p.textContent.includes(name));
      verify('no-photo-write',unbind() && !errors.length && !uploads && !puts && (await read(path)).body.rev===2);
      const {body,tag}=await read(path);
      const source=body.source.replace(/^title: .*$/m,'title: "第三版标题"');
      await write(path,'PUT',tag,{source,assets:body.assets,sourceName:body.sourceName});
      button('确认导入为私稿').click();
      const area=await wait('no-photo-merge',()=>find('dialog textarea'));
      if(keep){
        input(area,'合并正文'+ref);
        find('dialog input[type=checkbox]').click();
        await wait('no-photo-restored',()=>find('.image-choice')?.textContent.includes(name));
      }
      button('保存合并结果').click();
      const again=await wait('no-photo-retry',()=>button('重试原导入')?.disabled===false && button('重试原导入'));
      await paint();
      const dialog=find('dialog'),decision=find('.image-choice')?.textContent??'';
      const detail=dialog.textContent;
      const consistent=keep?!unbind() && decision.includes(name) && chosen()?.textContent.includes('第 3 版配图'):
        unbind() && decision.includes('不保留配图') && !chosen()?.querySelector('img');
      const uncertain=detail.includes('写入结果未确认') && !detail.includes('尚未保存') && !detail.includes('本页未保存');
      const current=find('.compare section:first-child b').textContent.includes('第 3 版') && !detail.includes('当前正文 · 第 2 版')
        && find('dialog h2').textContent.includes('第三版标题');
      await colors('retry',keep?'蓝蓝':'蓝',[3]);
      const expected=keep?'合并正文'+ref:'无图文件';
      verify('no-photo-payload',find('.compare section:last-child pre').textContent===expected
        && puts===2 && !uploads && (await read(path)).body.rev===(beforeWrite?3:4));
      again.click();
      await wait('no-photo-confirmed',()=>atRevision(id,4) && !find('dialog'));
      const saved=(await read(path)).body;
      verify('no-photo-final',puts===3 && !uploads && saved.rev===4 && saved.source.includes('第三版标题')
        && saved.source.endsWith(expected) && (keep?saved.assets[name]===first:!Object.keys(saved.assets).length)
        && (await read(path+'/history')).body.length===4);
      await bytes(blue,first);
      verify('no-photo-decision',consistent);
      verify('no-photo-status',uncertain);
      verify('no-photo-baseline',current && !errors.length);
      return;
    }
    chooseFile(picker,new File(['文件中的标注'+ref],'校准.md',{lastModified:Date.UTC(2026,5,2)}));
    const pictures=await wait('photo-files',()=>find('dialog input[multiple]'));
    if(mode==='photo-import-reuse'){
      find('dialog input[type=checkbox]').click();
      await wait('photo-reuse',()=>button('确认导入为私稿')?.disabled===false);
      await colors('reuse','蓝蓝');
      verify('photo-reused',!errors.length && chosen().textContent.includes('沿用原图'));
      button('确认导入为私稿').click();
      await wait('photo-reused-save',()=>atRevision(id,3));
      verify('photo-reused-id',uploads===0 && puts===1 && (await read(path)).body.assets[name]===first);
      return;
    }
    if(mode==='photo-import-swap'){
      const hold=Promise.withResolvers(),bytes=orange.arrayBuffer.bind(orange);
      let delayed=false;
      orange.arrayBuffer=async()=>{delayed=true;await hold.promise;return bytes()};
      chooseFile(pictures,orange);
      await wait('photo-delayed',()=>delayed && button('确认导入为私稿').disabled);
      chooseFile(pictures,green);
      await wait('photo-reselected',()=>!button('确认导入为私稿').disabled);
      hold.resolve();await paint();
      await colors('reselected','蓝绿');
      const url=localURL();
      chooseFile(pictures,blue);
      await wait('photo-same',()=>chosen()?.textContent.includes('字节相同'));
      await released(url);
      await colors('same','蓝蓝');
      const second=localURL();
      chooseFile(pictures,new File(['<svg/>'],name,{type:'image/png'}));
      await wait('photo-invalid',()=>find('dialog [role=alert]').textContent.includes(name) && button('确认导入为私稿').disabled);
      await released(second);
      verify('photo-selection',!errors.length && !localURL() && uploads===0 && puts===0);
      button('关闭').click();
      return;
    }
    chooseFile(pictures,orange);
    await wait('photo-ready',()=>button('确认导入为私稿')?.disabled===false);
    await colors('confirm','蓝橙');
    verify('photo-replacement',chosen()?.textContent.includes('替换同名原图') && find('.image-choice').textContent.includes(name));
    verify('photo-no-write',uploads===0 && puts===0 && (await read(path)).body.rev===2);
    if(mode==='photo-import-lock'){
      const url=localURL();
      window.dispatchEvent(new Event('locked'));
      await wait('photo-locked',()=>!find('.workspace') && find('.login'));
      await released(url);
      verify('photo-paused',!errors.length && !find('dialog') && uploads===0 && puts===0);
      return;
    }
    if(mode==='photo-import-cancel'){
      const url=localURL();
      button('关闭').click();
      await wait('photo-closed',()=>!find('dialog'));
      await released(url);
      verify('photo-cancel',uploads===0 && puts===0 && (await read(path)).body.rev===2);
      await bytes(blue,first);
      verify('photo-confirmed-preview',!errors.length);
      return;
    }
  }
  const remote=identical?orange:green;
  const last=await version(remote,'另一页校准');
  if(importing)button('确认导入为私稿').click();
  else {input(find('.title'),'本页校准');find('.status').click()}
  await wait('photo-three',()=>document.querySelectorAll('.compare section').length===3 && button('保存合并结果'));
  await colors('conflict',identical?'蓝橙橙':importing?'蓝橙绿':'蓝蓝绿');
  if(repeated){
    const fromThird=mode.includes('-first');
    const choice=fromThird?last:first,rev=fromThird?3:2;
    verify('photo-first-origin',chosen().querySelector('figcaption').textContent.includes('第 2 版配图'));
    const orangeId=await version(orange,'又一页校准');
    if(fromThird){find('dialog input[type=checkbox]').click();await paint()}
    input(find('dialog textarea'),find('dialog textarea').value+'第一次合并');
    button('保存合并结果').click();
    await wait('photo-again',()=>find('.compare section:last-child b')?.textContent.includes('第 4 版'));
    await colors('again',fromThird?'绿绿橙':'绿蓝橙',[3,undefined,4]);
    const local=chosen(),caption=local.querySelector('figcaption').textContent;
    const origin=caption.includes('第 '+rev+' 版配图');
    verify('photo-again-text',local.textContent.includes('第一次合并') && local.textContent.includes('本页修改')
      && find('.compare section:first-child b').textContent.includes('第 3 版'));
    if(latest){find('dialog input[type=checkbox]').click();await paint()}
    verify('photo-again-choice',chosen().textContent.includes(latest?'最新私稿':'本页修改'));
    button('保存合并结果').click();
    await wait('photo-again-saved',()=>atRevision(id,5) && !find('dialog'));
    const target=latest?orangeId:choice;
    verify('photo-again-orders',uploads===0 && puts===3 && packets.map(x=>x.status).join(',')==='412,412,200'
      && packets[0].asset===first && packets[1].asset===choice && packets[2].asset===target
      && new Set(packets.map(x=>x.key)).size===3 && new Set(packets.map(x=>x.tag)).size===3);
    const saved=(await read(path)).body;
    verify('photo-again-body',saved.source.endsWith('第一次合并') && saved.assets[name]===target);
    for(const [version,file,key] of [[2,blue,first],[3,green,last],[4,orange,orangeId],[5,latest?orange:fromThird?green:blue,target]]){
      const snapshot=(await read(path+'?rev='+version)).body;
      verify('photo-again-snapshot',snapshot.rev===version && snapshot.assets[name]===key);
      await bytes(file,key);
    }
    verify('photo-again-pixels',errors.length===0);
    verify('photo-again-origin',origin);
    return;
  }
  if(identical){
    verify('photo-shared-id',pending===last && uploads===1);
    await wait('photo-recomputed',()=>chosen()?.textContent.includes('与原图字节相同'));
  }else if(importing){
    verify('photo-not-requested',pending && !performance.getEntriesByType('resource').some(e=>e.name.endsWith(asset+'/'+pending)));
    verify('photo-not-bound',(await real(asset+'/'+pending)).status===404);
  }
  if(twice){
    const fourth=await version(blue,'更新的第四版');
    find('dialog input[type=checkbox]').click();
    input(find('dialog textarea'),'合并批注'+ref);
    button('保存合并结果').click();
    await wait('photo-next-conflict',()=>find('.compare section:last-child b')?.textContent.includes('第 4 版'));
    await colors('conflict','蓝橙蓝',[2,undefined,4]);
    verify('photo-next-merge',find('dialog textarea').value==='合并批注'+ref && puts===2 && uploads===1);
    find('dialog input[type=checkbox]').click();await paint();
    button(latest?'保存合并结果':'采用文件正文和配图').click();
    const again=await wait('photo-next-retry',()=>button('重试原导入')?.disabled===false && button('重试原导入'));
    await colors('retry',latest?'蓝蓝':'蓝橙',[4]);
    const expected=(latest?'合并批注':'文件中的标注')+ref;
    verify('photo-next-source',chosen().textContent.includes(latest?'第 4 版配图':'所选文件配图')
      && chosen().querySelector('pre').textContent===expected && chosen().textContent.includes('写入结果未确认'));
    again.click();
    await wait('photo-next-confirmed',()=>atRevision(id,5) && !find('dialog'));
    const saved=(await read(path)).body;
    verify('photo-next-result',!errors.length && uploads===1 && puts===4 && saved.source.endsWith(expected)
      && packets.map(p=>p.status).join(',')==='412,412,200,200' && packets[1].asset===last
      && saved.assets[name]===(latest?fourth:pending) && (await read(path+'/history')).body.length===5);
    await bytes(latest?blue:orange,saved.assets[name]);
    await bytes(blue,first);await bytes(green,last);await bytes(blue,fourth);
    return;
  }
  if(latest){find('dialog input[type=checkbox]').click();await paint()}
  const resultLabel=latest?'最新私稿':importing?'文件正文':'本页修改';
  verify('photo-selected',chosen()?.textContent.includes(resultLabel) && find('.image-choice').textContent.includes(resultLabel));
  if(removing){
    input(find('dialog textarea'),'不再使用图片');
    await wait('photo-remove',()=>find('.image-choice')?.textContent.includes('不保留配图') && !find('.compare .chosen'));
  }
  button('保存合并结果').click();
  if(retry){
    const again=await wait('photo-retry',()=>button('重试原导入')?.disabled===false && button('重试原导入'));
    // 此次提交以已读到的第 3 版为条件。第 2 版仍在最初的三方对照和历史中验证。
    await colors('retry',identical?'橙橙':latest?'绿绿':'绿橙',[3]);
    verify('photo-retry-source',chosen()?.textContent.includes(latest?'第 3 版配图':'所选文件配图'));
    verify('photo-retry-identity',chosen().querySelector('img').src.startsWith('blob:')===!latest
      && chosen().textContent.includes('写入结果未确认'));
    again.click();
  }
  await wait('photo-final',()=>atRevision(id,4) && !find('dialog'));
  const after=(await read(path)).body;
  if(removing){
    verify('photo-removed',!errors.length && !Object.keys(after.assets).length && after.source.endsWith('不再使用图片'));
    await bytes(blue,first);await bytes(green,last);
    return;
  }
  verify('photo-destination',uploads===Number(importing) && puts===(retry?3:2) && after.assets[name]===(latest?last:importing?pending:first));
  await bytes(latest?remote:importing?orange:blue,after.assets[name]);
  await bytes(blue,first);
  await bytes(remote,last);
  button('历史').click();
  (await wait('photo-version',()=>versionButton(2))).click();
  await wait('photo-history-ready',()=>document.querySelectorAll('.compare section').length===2);
  await colors('history',identical?'蓝橙':latest?'蓝绿':importing?'蓝橙':'蓝蓝');
  verify('photo-previews-'+errors.join('-'),!errors.length);
}

async function matchingMoves(mode,ui,{read,write,real,create}){
  const {wait,verify,find,button,nodeName,atRevision}=ui;
  const route=base+'tree';
  const selected=await create('一篇长标题用于检查目录能否完整显示和换行'.repeat(3));
  const parentIds=[],targets=[];
  let last;
  for(let i=0;i<4;i++){
    const parent=await create('同名图文');
    parentIds.push(parent);targets.push(parent);
    if(i>=2)continue;
    for(let j=0;j<4;j++){
      const {tag}=await read(route);
      last=(await write(route,'POST',tag,{op:'create',title:'同名图文',parentId:parent,beforeId:null})).nodeId;
      targets.push(last);
    }
  }
  transition();
  if(innerWidth<=820)find('.menu').click();
  (await wait('move-node',()=>nodeName(selected))).click();
  await wait('move-open',()=>atRevision(selected,1));
  if(innerWidth<=820)find('.menu').click();
  await wait('move-sidebar',()=>nodeName(selected).getClientRects().length);
  const before=await read(route),draft=await read(doc(selected));
  let writes=0;
  window.fetch=async(url,options)=>{
    if(url===route && options?.method==='POST')writes++;
    return real(url,options);
  };
  const source=nodeName(selected),trigger=source.parentElement.lastElementChild;
  trigger.focus();trigger.click();
  const select=await wait('move-options',()=>find('.project dialog select'));
  const options=[...select.options].filter(o=>targets.includes(o.value));
  const distinct=new Set(options.map(o=>o.textContent)).size;
  await wait('move-distinct-'+distinct,()=>true);
  select.value=parentIds[1];select.dispatchEvent(new Event('change',{bubbles:true}));
  await wait('move-target',()=>writes || find('.move-preview'));
  await paint();
  const after=await read(route);
  await wait('move-writes-'+writes,()=>true);
  verify('move-no-early-write',!writes && after.tag===before.tag);
  verify('move-readable',distinct===12 && options.length===12 && options.every(o=>o.textContent.includes('同名图文'))
    && source.scrollWidth<=source.clientWidth+1);
  const preview=find('.move-preview');
  verify('move-details',preview.dataset.parent===parentIds[1] && preview.dataset.previous===last && !preview.dataset.next
    && ['目标父级','前一篇','后一篇','同名图文','末尾'].every(s=>preview.textContent.includes(s)));
  if(mode==='move-stale'){
    const update=await write(route,'POST',before.tag,{op:'setLabel',nodeId:last,value:'另一页的别名'});
    transition();
    await wait('move-stale',()=>find('dialog [role=alert]')?.textContent.includes('变化'));
    button('确认移动').click();
    await paint();
    verify('move-no-stale-write',!writes && (await read(route)).tag===update.nextMatch);
    button('关闭').click();return;
  }
  if(mode==='move-race'){
    const other=await write(route,'POST',before.tag,{op:'setLabel',nodeId:last,value:'新邻居'});
    button('确认移动').click();
    await wait('move-rejected',()=>find('dialog [role=alert]')?.textContent.includes('变化') && nodeName(last)?.title==='新邻居');
    verify('move-race',writes===1 && (await read(route)).tag===other.nextMatch && atRevision(selected,1));
    button('关闭').click();return;
  }
  button('关闭').click();
  await wait('move-cancelled',()=>!find('dialog'));
  verify('move-cancel-safe',!writes && (await read(route)).tag===before.tag);
  trigger.click();
  const again=await wait('move-again',()=>find('.project dialog select'));
  verify('move-reset',!find('.move-preview'));
  again.value=parentIds[1];again.dispatchEvent(new Event('change',{bubbles:true}));
  (await wait('move-confirm',()=>button('确认移动'))).click();
  await wait('move-done',()=>!find('dialog') && document.activeElement===nodeName(selected));
  const result=(await read(route)).body;
  const children=result.children.find(n=>n.nodeId===parentIds[1]).children;
  verify('move-only-once',writes===1 && result.treeRev===before.body.treeRev+1
    && children.at(-1).nodeId===selected && children.at(-2).nodeId===last
    && atRevision(selected,1) && JSON.stringify((await read(doc(selected))).body)===JSON.stringify(draft.body));
  const moved=nodeName(selected);
  moved.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',altKey:true,bubbles:true,cancelable:true}));
  await wait('move-keyboard-preview',()=>button('确认移动') && document.activeElement===button('确认移动'));
  button('关闭').click();
  await wait('move-keyboard-return',()=>!find('dialog') && document.activeElement===moved);
  verify('move-keyboard-cancel',writes===1 && (await read(route)).body.treeRev===result.treeRev);
}

async function resizeDialog({wait,verify,nodeName},{create}){
  const id=await create('目录输入中切换宽度');
  const peer=document.createElement('iframe');
  peer.src='/peer';peer.width='1366';peer.height='820';
  document.body.append(peer);
  try{
    const node=await wait('resize-node',()=>nodeName(id,peer.contentDocument));
    const page=peer.contentDocument;
    const trigger=node.parentElement.lastElementChild;
    trigger.click();
    const input=await wait('resize-edit',()=>page.querySelector('aside dialog[open] form input'));
    input.focus();input.value='暂未提交';input.setSelectionRange(1,3);
    const border=peer.offsetWidth-peer.clientWidth;
    for(const width of [320,1366,820,821,390]){
      peer.width=String(width+border);
      const compact=width<=820;
      await wait('resize-'+width+'-border-'+border,()=>peer.contentWindow.innerWidth===width
        && page.querySelector('article').inert===compact && !!page.querySelector('aside.open')===compact);
      verify('resize-input',page.activeElement===input && input.value==='暂未提交' && input.selectionStart===1 && input.selectionEnd===3);
    }
    page.querySelector('dialog header button').click();
    await wait('resize-dismiss',()=>!page.querySelector('dialog') && page.activeElement===trigger);
  }finally{peer.remove()}
}

async function drawerConflict({wait,verify,find,button,nodeName,atRevision},{real,create,append,read}){
  const id=await create('目录中的冲突');
  transition();
  const menu=find('.menu');
  menu.click();
  (await wait('conflict-node',()=>nodeName(id))).click();
  await wait('conflict-base',()=>atRevision(id,1));
  await append(id,'另一页');
  const release=Promise.withResolvers();
  window.fetch=async(url,options)=>{
    if(url===doc(id) && options?.method==='PUT')await release.promise;
    return real(url,options);
  };
  input(find('.title'),'本页暂存');
  find('.status').click();
  menu.click();
  await wait('conflict-drawer',()=>find('aside.open') && find('.status.saving'));
  nodeName(id).parentElement.lastElementChild.click();
  const alias=await wait('conflict-alias',()=>find('aside dialog form input'));
  alias.focus();
  release.resolve();
  await wait('conflict-pending',()=>find('.status.conflict'));
  await paint();
  verify('conflict-no-interrupt',!find('article dialog') && document.activeElement===alias);
  find('dialog header button').click();
  await wait('conflict-drawer-return',()=>!find('dialog'));
  find('.drawer-close').click();
  await wait('conflict-ready',()=>button('保存合并结果'));
  verify('conflict-label',find('article>header').scrollWidth<=innerWidth && find('.status').clientHeight<=44);
  find('dialog header button').click();
  await wait('conflict-dismissed',()=>!find('dialog'));
  menu.click();
  (await wait('conflict-reopen-drawer',()=>find('.drawer-close'))).click();
  await wait('conflict-closed-drawer',()=>!find('aside.open'));
  await paint();
  verify('conflict-stays-dismissed',!find('dialog') && document.activeElement===menu);
  find('.status').click();
  (await wait('conflict-explicit',()=>button('保存合并结果'))).click();
  await wait('conflict-saved',()=>find('.status.saved') && atRevision(id,3));
  verify('conflict-result',(await read(doc(id))).body.source.includes('本页暂存'));
}

async function surface(mode,ui,api){
  const {wait,verify,find,button,nodeName,atRevision}=ui;
  const {real,create,read}=api;
  const compact=matchMedia('(max-width:820px)').matches;
  if(mode==='surface-lock')verify('needs-drawer',compact);
  const active=()=>document.activeElement;
  const tab=(from,to,shiftKey=false)=>{
    from.focus();
    const event=new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:'Tab',shiftKey});
    from.dispatchEvent(event);
    verify('focus-boundary',event.defaultPrevented && active()===to);
  };
  const close=async trigger=>{
    find('dialog header button').click();
    await wait('focus-return',()=>!find('dialog') && active()===trigger);
  };
  verify('empty-path',find('.crumb').textContent.trim()==='写作');
  const title='坐标与像素'.repeat(9)+'File'.repeat(36);
  const id=await create(title);
  transition();
  const menu=find('.menu');
  if(compact)menu.click();
  (await wait('surface-node',()=>nodeName(id))).click();
  await wait('surface-open',()=>atRevision(id,1) && !find('aside.open'));
  const field=find('.title');
  const fits=el=>el.scrollWidth<=el.clientWidth+1 && el.scrollHeight<=el.clientHeight+1;
  verify('title-fits',field.value===title && fits(field));
  if(compact){
    menu.click();
    const drawer=await wait('drawer-open',()=>find('aside.open'));
    verify('drawer-initial',active()===nodeName(id));
    find('.status').focus();
    verify('drawer-isolation',drawer.contains(active()) && find('article').inert);
    const first=drawer.querySelector('button'),last=drawer.querySelector('footer button');
    tab(last,first);tab(first,last,true);
    const manage=nodeName(id).parentElement.lastElementChild;
    manage.click();
    const header=await wait('nested-dialog',()=>find('aside dialog[open] header button'));
    const save=Array.from(document.querySelectorAll('dialog form button')).at(-1);
    tab(save,header);tab(header,save,true);
    if(mode==='surface-lock'){
      const peer=document.createElement('iframe');
      peer.src='/peer';peer.hidden=true;document.body.append(peer);
      (await wait('surface-peer',()=>peer.contentDocument.querySelector('aside footer button'))).click();
      await wait('surface-locked',()=>find('.login input') && !find('.workspace,dialog,[inert]'));
      verify('focus-login',active()===find('.login input'));
      ui.login();
      await wait('surface-login',()=>find('.create'));
      verify('surface-clear',!find('aside.open,dialog,[inert],.title'));
      return;
    }
    await close(manage);
    drawer.querySelector(':scope > button').click();
    await wait('drawer-import',()=>find('article dialog[open]') && !find('aside.open,[inert]'));
    await close(menu);
  }
  for(const label of ['历史','文档属性','导入文章']){
    field.focus();
    const trigger=button(label);
    trigger.click();
    await wait('article-dialog',()=>find('article dialog[open]')?.contains(active()));
    if(label==='历史')await wait('history-ready',()=>find('.versions button:not(:disabled)'));
    await close(trigger);
  }
  const attempts=[];
  window.fetch=async(url,options)=>{
    if(url===doc(id) && options?.method==='PUT'){
      attempts.push(options.headers['Idempotency-Key']);
      if(attempts.length===1){
        if(mode==='surface-receipt'){
          const response=await real(url,options);
          verify('receipt-accepted',response.ok);
          return interrupted(response.status);
        }
        if(mode==='surface-service')return new Response('无法读取',{status:503});
        throw new TypeError('Failed to fetch');
      }
    }
    return real(url,options);
  };
  input(field,title+'改');
  const scroll=find('.scroll');
  scroll.scrollTop=scroll.scrollHeight;
  find('.status').click();
  await wait('surface-retry',()=>find('.status.retry'));
  await paint();
  const lines=element=>{
    const r=document.createRange();
    r.selectNodeContents(element);
    return new Set(Array.from(r.getClientRects(),rect=>rect.y)).size;
  };
  const actions=Array.from(document.querySelectorAll('article>header button')).filter(b=>b.getClientRects().length);
  const warning=find('article [role=alert]');
  const alert=warning?.textContent;
  verify('surface-labels',actions.length===(compact?4:3) && actions.every(b=>lines(b)===1 && fits(b))
    && fits(find('article>header')) && fits(field) && document.documentElement.scrollWidth<=innerWidth);
  verify('surface-cause',alert?.includes('保留') && alert.includes('重试') && !alert.includes('Failed to fetch')
    && (mode==='surface-service'?alert.includes('503') && !find('.status').textContent.includes('连接中断'):alert.includes('连接中断')));
  verify('surface-visible',warning.getBoundingClientRect().top>=find('article>header').getBoundingClientRect().bottom
    && warning.getBoundingClientRect().bottom<=innerHeight);
  verify('surface-kept',field.value===title+'改' && (await read(doc(id))).body.rev===(mode==='surface-receipt'?2:1));
  if(mode==='surface-service'){
    if(compact){
      menu.click();
      await wait('surface-drawer-again',()=>find('aside.open'));
    }
    find('aside footer button').click();
    const notice=await wait('surface-unsaved',()=>Array.from(document.querySelectorAll('[role=alert]'))
      .find(n=>n.textContent.includes('未送达')));
    verify('surface-action',!notice.textContent.includes('刷新目录') && attempts.length===1 && field.value===title+'改');
    if(compact){
      button('返回写作').click();
      await wait('surface-return',()=>!find('aside.open') && active()===menu);
    }
  }
  find('.status').click();
  await wait('surface-saved',()=>find('.status.saved') && atRevision(id,2));
  verify('surface-result',attempts.length===2 && attempts[0] && attempts[0]===attempts[1]
    && !find('article [role=alert]') && (await read(doc(id))).body.source.includes(title+'改'));
  if(mode==='surface-service'){
    await wait('surface-tree-saved',()=>nodeName(id).title===title+'改');
    let reloads=0;
    window.fetch=async(url,options)=>{
      if(url==='/api/v1/projects' && ++reloads===1)throw new TypeError('Failed to fetch');
      return real(url,options);
    };
    transition();
    (await wait('surface-tree-retry',()=>button('刷新目录'))).click();
    await wait('surface-tree-reloaded',()=>reloads===2 && !find('article [role=alert]') && atRevision(id,2));
  }
}

async function mergeLines(mode,ui,{read,create,append}){
  const {find,wait,verify,button,nodeName,atRevision,chooseFile}=ui;
  const importing=mode.startsWith('lines-import'),natural=mode.endsWith('crlf');
  const body='a\rx'+(natural?'\r\n':'\n')+'b';
  const id=await create('行尾');
  await append(id,body);
  transition();
  (await wait('lines-entry',()=>nodeName(id))).click();
  await wait('lines-open',()=>atRevision(id,2));
  if(importing){
    button('导入文章').click();
    chooseFile(await wait('lines-file',()=>find('dialog input[type=file]')),new File([body],'lines.md'));
    await wait('lines-ready',()=>button('确认导入为私稿')?.disabled===false);
  }
  await append(id,'另一页');
  if(importing)button('确认导入为私稿').click();
  else {input(find('.title'),'本页行尾');find('.status').click()}
  const field=await wait('lines-compare',()=>find('dialog textarea'));
  const prefix=field.value.slice(0,-5);
  verify('lines-origin',field.value===prefix+'a\nx\nb');
  input(field,prefix+'a\n\nb');
  await paint();
  verify('lines-two',field.value===prefix+'a\n\nb');
  input(field,prefix+'a\ny\nb');
  button('保存合并结果').click();
  await wait('lines-saved',()=>atRevision(id,4) && !find('dialog'));
  const {source}=(await read(doc(id))).body;
  verify('lines-bytes',source.endsWith(body.replace('x','y')) && source.includes(importing?'行尾':'本页行尾'));
}

export async function exercise(mode,ui){
  const api=await fixture();
  try{
    if(dialogChecks.has(mode))return await dialogChecks.get(mode)(mode,ui,api);
    if(syncChecks.has(mode))return await syncChecks.get(mode)(mode,ui,api);
    if(['lines-page','lines-import','lines-page-crlf','lines-import-crlf'].includes(mode))return await mergeLines(mode,ui,api);
    if(mode==='surface-resize')return await resizeDialog(ui,api);
    if(mode==='surface-conflict')return await drawerConflict(ui,api);
    if(['surface','surface-lock','surface-receipt','surface-service'].includes(mode))return await surface(mode,ui,api);
    if(['early','welcome','sidebar','selection','import-target'].includes(mode))return await lateCreate(mode,ui,api);
    if(['receipt','offline','lost','forbidden','expired','denied-read','expired-read'].includes(mode))return await switchDraft(mode,ui,api);
    if(mode==='foreign')return await foreignHistory(ui,api);
    if(['move-matching','move-stale','move-race'].includes(mode))return await matchingMoves(mode,ui,api);
    if(['photo-repeat','photo-repeat-latest','photo-repeat-first','photo-repeat-first-latest',
      'photo-import','photo-import-latest','photo-import-cancel','photo-import-reuse','photo-import-swap',
      'photo-import-lock','photo-import-retry','photo-import-retry-latest',
      'photo-import-retry-add','photo-import-retry-drop','photo-import-retry-before',
      'photo-import-retry-same','photo-import-retry-same-latest',
      'photo-import-retry-twice','photo-import-retry-twice-latest',
      'photo-import-remove','photo-page','photo-page-latest'].includes(mode))return await photoChoice(mode,ui,api);
    if(mode==='fields' || mode==='nested-fields')return await complexFields(ui,api,mode==='nested-fields');
    if(['ime-title','ime-summary','ime-stable','ime-cancel','ime-close','ime-flight','ime-body'].includes(mode))return await interruptedInput(mode,ui,api);
    throw Error();
  }finally{window.fetch=api.real}
}
