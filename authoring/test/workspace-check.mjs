// 在合成页面内控制回执交付，读回真实服务状态。只向测试控制台报告固定的检查名。
const base='/api/v1/projects/docrestore/';
const doc=id=>base+'docs/'+id;
const transition=()=>document.dispatchEvent(new Event('visibilitychange'));
const paint=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
function input(field,value){
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,value);
  field.dispatchEvent(new Event('input',{bubbles:true}));
}

async function fixture(){
  const real=window.fetch.bind(window);
  const csrf=(await (await real('/api/v1/session')).json()).csrf;
  async function read(path){
    const response=await real(path);
    if(!response.ok)throw Error();
    return {body:await response.json(),tag:response.headers.get('etag')};
  }
  async function write(url,method,tag,data){
    const r=await real(url,{method,headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,
      'Idempotency-Key':crypto.randomUUID(),'If-Match':tag},body:JSON.stringify(data)});
    if(!r.ok)throw Error();
    return r.json();
  }
  async function create(title){
    const {tag}=await read(base+'tree');
    return (await write(base+'tree','POST',tag,{op:'create',title,parentId:null,beforeId:null})).nodeId;
  }
  async function append(id,text){
    const {tag,body:{source,assets,sourceName}}=await read(doc(id));
    await write(doc(id),'PUT',tag,{source:source+text,assets,sourceName});
  }
  return {real,read,write,create,append};
}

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
    if(mode==='expired'){
      await wait('session-closed',()=>find('.login') && !find('.workspace'));
      return;
    }
    if(mode==='forbidden'){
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

async function complexFields({wait,verify,find,button,nodeName,atRevision},{create,write,read}){
  const id=await create('原题'),path=doc(id);
  const {tag,body}=await read(path);
  const source=body.source.replace(/^title: .*$/m,'title: 首行\n\n  第二行')
    .replace(/^summary: .*$/m,'summary: 概要\n\n  补充');
  await write(path,'PUT',tag,{source,assets:body.assets,sourceName:body.sourceName});
  transition();
  (await wait('complex-node',()=>nodeName(id))).click();
  await wait('complex-open',()=>atRevision(id,2));
  verify('complex-title',!find('.title') && button('请检查源码中的标题'));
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
  let packet;
  window.fetch=async(url,options)=>{
    const result=await real(url,options);
    if(url===asset && options?.method==='POST'){
      uploads++;
      if(result.ok)pending=(await result.clone().json()).assetId;
    }
    if(url===path && options?.method==='PUT'){
      puts++;
      const key=[options.headers['Idempotency-Key'],options.headers['If-Match'],options.body].join('\n');
      if(retry && puts===2 && result.ok){packet=key;throw new TypeError('合成丢回执')}
      if(puts===3 && packet!==key)throw Error();
    }
    return result;
  };
  const errors=[];
  async function colors(stage,expected){
    await paint();
    const sides=[...document.querySelectorAll('.compare section')];
    const actual=[];
    const versions=(await read(path+'/history')).body;
    await wait('photo-times',()=>sides.every(side=>side.querySelector('time')?.dateTime));
    for(const [index,side] of sides.entries()){
      const stamp=side.querySelector('time').dateTime;
      const rev=index===0?2:stage==='history'?4:index===2?3:undefined;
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
  const last=await version(green,'另一页校准');
  if(importing)button('确认导入为私稿').click();
  else {input(find('.title'),'本页校准');find('.status').click()}
  await wait('photo-three',()=>document.querySelectorAll('.compare section').length===3 && button('保存合并结果'));
  await colors('conflict',importing?'蓝橙绿':'蓝蓝绿');
  if(importing){
    verify('photo-not-requested',pending && !performance.getEntriesByType('resource').some(e=>e.name.endsWith(asset+'/'+pending)));
    verify('photo-not-bound',(await real(asset+'/'+pending)).status===404);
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
    await colors('retry',latest?'蓝绿':'蓝橙');
    verify('photo-retry-source',chosen()?.textContent.includes(latest?'第 3 版配图':'所选文件配图'));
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
  await bytes(latest?green:importing?orange:blue,after.assets[name]);
  await bytes(blue,first);
  await bytes(green,last);
  button('历史').click();
  (await wait('photo-version',()=>versionButton(2))).click();
  await wait('photo-history-ready',()=>document.querySelectorAll('.compare section').length===2);
  await colors('history',latest?'蓝绿':importing?'蓝橙':'蓝蓝');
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

export async function exercise(mode,ui){
  const api=await fixture();
  try{
    if(['early','welcome','sidebar','selection','import-target'].includes(mode))return await lateCreate(mode,ui,api);
    if(['receipt','offline','lost','forbidden','expired'].includes(mode))return await switchDraft(mode,ui,api);
    if(mode==='foreign')return await foreignHistory(ui,api);
    if(['move-matching','move-stale','move-race'].includes(mode))return await matchingMoves(mode,ui,api);
    if(['photo-import','photo-import-latest','photo-import-cancel','photo-import-reuse','photo-import-swap',
      'photo-import-lock','photo-import-retry','photo-import-retry-latest',
      'photo-import-remove','photo-page','photo-page-latest'].includes(mode))return await photoChoice(mode,ui,api);
    if(mode==='fields')return await complexFields(ui,api);
    if(['ime-title','ime-summary','ime-stable','ime-cancel','ime-close','ime-flight','ime-body'].includes(mode))return await interruptedInput(mode,ui,api);
    throw Error();
  }finally{window.fetch=api.real}
}
