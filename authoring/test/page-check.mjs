// 仅针对本目录的合成样稿。向本机报告固定检查名与尺寸，不发送页面内容。
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const log=label=>fetch('/check',{method:'POST',body:label});
const find=selector=>document.querySelector(selector);
const button=name=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===name);
const selected=(doc=document)=>doc.querySelector('.entry.selected > .name[data-node]');
const nodeName=(id,doc=document)=>doc.querySelector('.entry > .name[data-node="'+CSS.escape(id)+'"]');
const nodeRow=id=>nodeName(id)?.closest('.entry');
const atRevision=(id,rev,doc=document)=>selected(doc)?.dataset.node===id
  && doc.querySelector('.meta')?.textContent.includes('第 '+rev+' 版');
const versionButton=rev=>[...document.querySelectorAll('.versions button')].find(b=>b.textContent.startsWith('第 '+rev+' 版'));
let stage='load';
async function wait(name,read) {
  stage=name;
  for(let i=0;i<160;i++){
    if(read()) {await log(name+' ok');return read()}
    await delay(75);
  }
  throw Error(name);
}
async function openPeer(id,ready,opened){
  const peer=document.createElement('iframe');
  peer.src='/peer';
  peer.hidden=true;
  document.body.append(peer);
  (await wait(ready,()=>nodeName(id,peer.contentDocument))).click();
  await wait(opened,()=>atRevision(id,4) && atRevision(id,4,peer.contentDocument) && peer.contentDocument.querySelector('.title'));
  return peer;
}
async function logoutRace(id){
  const peer=await openPeer(id,'pair-ready','pair-open');
  const other=selector=>peer.contentDocument.querySelector(selector);
  const win=peer.contentWindow;
  const real=win.fetch.bind(win);
  let release;
  win.fetch=async(...args)=>{
    const response=await real(...args);
    if(args[0]==='/api/v1/session'){
      win.fetch=real;
      await new Promise(done=>{release=done});
    }
    return response;
  };
  const transition=name=>win.dispatchEvent(new win.PageTransitionEvent(name,{persisted:true}));
  transition('pagehide');
  if(win.getComputedStyle(other('.workspace')).visibility!=='hidden')throw Error();
  transition('pageshow');
  await wait('delayed-session',()=>release);
  button('退出').click();
  await wait('pair-locked',()=>find('.login') && other('.login') && !other('.workspace'));
  let appeared=false;
  const observer=new MutationObserver(()=>{if(other('.workspace'))appeared=true});
  observer.observe(other('main'),{childList:true,subtree:true});
  release();
  await delay(400);
  observer.disconnect();
  if(appeared || !other('.login'))throw Error();
  peer.remove();
  await log('passed');
}
async function confirmMove(id,parent,previous,next){
  const preview=await wait('move-preview',()=>find('.project dialog .move-preview'));
  if(preview.dataset.parent!==(parent??'') || preview.dataset.previous!==(previous??'')
    || preview.dataset.next!==(next??'') || !nodeName(id) || !preview.textContent.includes(nodeName(id).title))throw Error();
  button('确认移动').click();
  await wait('move-committed',()=>!find('.project dialog'));
}
async function paired(original){
  // 两个独立的 React 根和保存队列，共用同一浏览器作者会话。
  const peer=await openPeer(original,'peer','same-base');
  const other=selector=>peer.contentDocument.querySelector(selector);
  function change(field,text){
    const win=field.ownerDocument.defaultView;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set.call(field,text);
    field.dispatchEvent(new win.Event('input',{bubbles:true}));
  }
  change(other('.title'),'第二页先保存');
  other('.status').click();
  await wait('first-write',()=>atRevision(original,5,peer.contentDocument) && atRevision(original,4));
  change(find('.title'),'本页保留的修改');
  find('.status').click();
  await wait('conflict',()=>find('dialog textarea')?.value.includes('本页保留的修改')
    && find('.compare section:last-child pre')?.textContent.includes('第二页先保存'));
  button('保存合并结果').click();
  await wait('merge',()=>atRevision(original,6));
  peer.remove();
  button('历史').click();
  const row=await wait('old',()=>versionButton(4));
  row.click();
  (await wait('choose-old',()=>button('将此版正文及配图恢复为新版本'))).click();
  await wait('restore',()=>atRevision(original,7) && find('.title')?.value.startsWith('裁掉页眉'));

  const project=nodeName(original).closest('.project');
  const existing=new Set([...project.querySelectorAll('.name[data-node]')].map(item=>item.dataset.node));
  const promptBefore=window.prompt;
  window.prompt=()=> '坐标转换的边界条件';
  project.querySelector('.row [title="新建文档"]').click();
  window.prompt=promptBefore;
  const created=await wait('new-doc',()=>{
    const id=selected()?.dataset.node;
    return id && !existing.has(id) && atRevision(id,1) && find('.title')?.value==='坐标转换的边界条件' && id;
  });
  // 用相邻根节点核对顺序，不把嵌套的末尾子稿当作项目的末篇。
  function endsWith(left,right){
    const a=nodeName(left)?.closest('li'),b=nodeName(right)?.closest('li');
    return a && b && a.parentElement.parentElement===project && a.nextElementSibling===b && !b.nextElementSibling && atRevision(created,1);
  }
  if(!endsWith(original,created))throw Error();
  const previousRoot=nodeName(original).closest('li').previousElementSibling?.querySelector('.name')?.dataset.node;
  nodeName(created).dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',altKey:true,bubbles:true}));
  await confirmMove(created,null,previousRoot,original);
  await wait('keyboard',()=>endsWith(created,original));
  const readTree=async()=>{
    const response=await fetch('/api/v1/projects/docrestore/tree');
    if(!response.ok)throw Error();
    return response.json();
  };
  const keyboardTree=await readTree();
  const dataTransfer=new DataTransfer();
  nodeRow(original).dispatchEvent(new DragEvent('dragstart',{dataTransfer,bubbles:true}));
  nodeRow(created).dispatchEvent(new DragEvent('drop',{dataTransfer,bubbles:true,cancelable:true}));
  await confirmMove(original,null,previousRoot,created);
  await wait('drag',()=>endsWith(original,created));
  project.querySelector('[aria-label="目录历史"]').click();
  const previous=await wait('tree-history',()=>[...project.querySelectorAll('dialog>button:not(:disabled)')]
    .find(b=>b.textContent.startsWith('恢复第 '+keyboardTree.treeRev+' 版')));
  const confirmBefore=window.confirm;
  window.confirm=()=>true;
  previous.click();
  await wait('tree-restore',()=>!find('dialog') && endsWith(created,original));
  window.confirm=confirmBefore;
  const restored=await readTree();
  if(restored.treeRev!==keyboardTree.treeRev+2 || JSON.stringify(restored.children)!==JSON.stringify(keyboardTree.children))throw Error();
  nodeName(original).click();
  await wait('reopen',()=>atRevision(original,7) && find('.cm-content')?.textContent.includes('坐标系对齐后再画框。'));
}
function chooseFile(input,file){
  const data=new DataTransfer();
  data.items.add(file);
  input.files=data.files;
  input.dispatchEvent(new Event('change',{bubbles:true}));
}
async function versionImages(){
  const id=selected().dataset.node;
  for(const [color,rev] of [['000000',2],['ff0000',3]]){
    button('导入文章').click();
    const file=await wait('article-file',()=>find('dialog input[type=file]'));
    chooseFile(file,new File(['合成图\n\n![同名图](./assets/a.gif)\n'],'sample.md'));
    const picture=await wait('image-file',()=>find('dialog input[multiple]'));
    const hex='47494638396101000100800000'+color+'ffffff2c00000000010001000002024401003b';
    const bytes=Uint8Array.from(hex.match(/../g),pair=>parseInt(pair,16));
    chooseFile(picture,new File([bytes],'a.gif',{type:'image/gif'}));
    (await wait('selected',()=>button('确认导入为私稿')?.disabled===false && button('确认导入为私稿'))).click();
    await wait('saved-image',()=>!find('dialog') && atRevision(id,rev));
  }
  button('历史').click();
  const version=await wait('version',()=>versionButton(2));
  if(version!==document.querySelectorAll('.versions button')[1])throw Error();
  version.click();
  async function color(section){
    const img=await wait('version-image',()=>find('.compare section:'+section+'-child img'));
    img.scrollIntoView();
    await wait('image-loaded',()=>img.complete && img.naturalWidth===1);
    return new Uint8Array(await (await fetch(img.src)).arrayBuffer())[13];
  }
  if(await color('first')!==0 || await color('last')!==255)throw Error();
  button('将此版正文及配图恢复为新版本').click();
  await wait('restored-image',()=>!find('dialog') && atRevision(id,4));
  button('历史').click();
  const latest=await wait('new-version',()=>versionButton(4));
  if(latest!==find('.versions button'))throw Error();
  latest.click();
  if(await color('first')!==0 || await color('last')!==0)throw Error();
  await log('passed');
}
async function treeMovement(){
  // 首个项目和新建稿都来自本次内存样本。以相同树内容分别执行拖放和键盘命令。
  const base='/api/v1/projects/docrestore/';
  const csrf=(await (await fetch('/api/v1/session')).json()).csrf;
  async function api(path,body,tag){
    const response=await fetch(base+path,body?{method:'POST',body:JSON.stringify(body),
      headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'Idempotency-Key':crypto.randomUUID(),
        ...(tag?{'If-Match':tag}:{})}}:{});
    if(!response.ok)throw Error();
    return response.json();
  }
  const tree=()=>api('outline');
  const create=async(title,parentId=null)=>(await api('tree',{op:'create',title,parentId,beforeId:null},(await tree()).treeTag)).nodeId;
  const a=selected().dataset.node;
  const a1=await create('甲的子稿',a),b=await create('乙'),b1=await create('乙的子稿',b),c=await create('丙');
  const original=await tree();
  const snapshot=async()=>JSON.stringify(await Promise.all([a,a1,b,b1,c].map(id=>api('docs/'+id))));
  const docs=await snapshot(),address=location.href;
  const shape=nodes=>nodes.map(n=>[n.nodeId,shape(n.children)]);
  const expected=structuredClone(original.children);
  const index=expected.findIndex(node=>node.nodeId===b);
  if(index<1 || expected[index-1].nodeId!==a || expected[index+1]?.nodeId!==c)throw Error();
  const [moved]=expected.splice(index,1);
  expected[index-1].children.push(moved);
  const current=()=>{
    const item=selected();
    return item?.dataset.node===b?item:null;
  };
  const beside=id=>{
    const item=current();
    return item && item.closest('ul')===nodeName(id)?.closest('ul');
  };
  const drawer=()=>{if(innerWidth<=820 && !find('aside.open'))find('.menu').click()};
  document.dispatchEvent(new Event('visibilitychange'));
  drawer();
  const labels=[[a,'坐标为什么偏了？'],[a1,'甲的子稿'],[b,'乙'],[b1,'乙的子稿'],[c,'丙']];
  await wait('loaded-children',()=>labels.every(([id,title])=>nodeName(id)?.title===title));
  nodeName(b).click();
  await wait('target',()=>current() && find('.title')?.value==='乙');
  const real=window.fetch.bind(window);
  const commands=[];
  let release;
  window.fetch=async(url,options)=>{
    if(options?.method==='PUT')await new Promise(done=>{release=done});
    if(url===base+'tree' && options?.method==='POST')commands.push(JSON.parse(options.body));
    return real(url,options);
  };
  const title=find('.title');
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(title,'暂未送达');
  title.dispatchEvent(new Event('input',{bubbles:true}));
  find('.status').click();
  await wait('holding-input',()=>release);
  drawer();
  await wait('menu-ready',()=>innerWidth>820 || find('aside.open'));
  const parent=()=>nodeRow(a);
  const key=direction=>current().dispatchEvent(new KeyboardEvent('keydown',{key:'Arrow'+direction,altKey:true,bubbles:true,cancelable:true}));
  for(const method of ['drag','keyboard']){
    const before=await tree();
    if(JSON.stringify(before.children)!==JSON.stringify(original.children))throw Error();
    parent().querySelector('[aria-expanded=true]')?.click();
    await wait('closed-parent',()=>parent().querySelector('[aria-expanded=false]'));
    current().focus();
    if(method==='drag'){
      const dataTransfer=new DataTransfer();
      current().parentElement.dispatchEvent(new DragEvent('dragstart',{dataTransfer,bubbles:true}));
      parent().dispatchEvent(new DragEvent('drop',{dataTransfer,bubbles:true,cancelable:true,shiftKey:true}));
    }else key('Right');
    await confirmMove(b,a,a1,null);
    await wait(method+'-moved',()=>beside(a1));
    if(document.activeElement!==current() || !current().textContent.includes('●') || find('.title')!==title
      || title.value!=='暂未送达' || location.href!==address || await snapshot()!==docs)throw Error();
    const after=await tree();
    if(after.treeRev!==before.treeRev+1 || JSON.stringify(shape(after.children))!==JSON.stringify(shape(expected)))throw Error();
    if(method==='drag'){
      await api('tree/restore',{fromRev:original.treeRev,expectedTag:after.treeTag,placements:[]});
      document.dispatchEvent(new Event('visibilitychange'));
    }else{
      key('Left');
      await confirmMove(b,null,a,c);
    }
    await wait('move-back',()=>beside(c));
  }
  if(commands.length!==3 || JSON.stringify(commands[0])!==JSON.stringify(commands[1])
    || JSON.stringify((await tree()).children)!==JSON.stringify(original.children))throw Error();
  window.fetch=real;
  release();
  await wait('input-saved',()=>find('.status.saved') && atRevision(b,2));
  if(!(await api('docs/'+b)).source.includes('暂未送达'))throw Error();
  // 打开管理菜单后，其他页面先改了别名。刷新摘要不能替换表单原有条件。
  await wait('saved-title',()=>current()?.title==='暂未送达');
  current().parentElement.querySelector('button:last-child').click();
  const field=await wait('edit-label',()=>find('.project dialog form input'));
  field.value='过期别名';
  const {treeTag}=await tree();
  const change=await api('tree',{op:'setLabel',nodeId:b,value:'另一页的别名'},treeTag);
  document.dispatchEvent(new Event('visibilitychange'));
  await wait('peer-label',()=>current()?.title==='另一页的别名');
  field.form.requestSubmit();
  await wait('stale-label',()=>find('.project dialog [role=alert]')?.textContent);
  if((await tree()).treeTag!==change.nextMatch || current().title!=='另一页的别名')throw Error();
  button('关闭').click();
  await wait('close-menu',()=>!find('dialog'));
  current().parentElement.querySelector('button:last-child').click();
  const reset=await wait('reset-label',()=>find('.project dialog form input'));
  if(reset.value!=='另一页的别名')throw Error();
  reset.value='';
  reset.form.requestSubmit();
  await wait('default-label',()=>!find('dialog') && current()?.title==='暂未送达');
  if(innerWidth<=820){
    if(!find('aside.open'))throw Error();
    current().focus();
    current().dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    await wait('return-focus',()=>!find('aside.open') && document.activeElement===find('.menu'));
  }
  await log('passed');
}
async function fileImport(){
  const real=window.fetch.bind(window);
  const base='/api/v1/projects/docrestore/';
  const headers={'Content-Type':'application/json','X-CSRF-Token':(await (await real('/api/v1/session')).json()).csrf};
  const read=async path=>{
    const response=await real(base+path);
    return {body:await response.json(),tag:response.headers.get('etag')};
  };
  async function write(path,tag,body){
    const r=await real(base+path,{method:path==='tree'?'POST':'PUT',
      headers:{...headers,'If-Match':tag,'Idempotency-Key':crypto.randomUUID()},body:JSON.stringify(body)});
    if(!r.ok)throw Error();
    return r.json();
  }
  const nodeId=selected().dataset.node;
  const path='docs/'+nodeId;
  let uploads=0,lost,puts=0;
  window.fetch=async(url,options)=>{
    const r=await real(url,options);
    if(url===base+path+'/assets' && options?.method==='POST')uploads++;
    if(url===base+path && options?.method==='PUT'){
      const packet=JSON.stringify([options.body,options.headers['If-Match'],options.headers['Idempotency-Key']]);
      if(++puts===1 && r.ok){lost=packet;throw Error('合成丢包')}
      if(puts===2 && packet!==lost)throw Error();
    }
    return r;
  };
  async function pick(text){
    button('导入文章').click();
    const input=await wait('import-picker',()=>find('dialog input[type=file]'));
    chooseFile(input,new File([text],'example.md'));
  }
  const alert=()=>[...document.querySelectorAll('dialog [role=alert]')].map(n=>n.textContent).join('');
  for(const [text,reason] of [
    ['---\r\ntitle: 不导入\r\n---\r\n第一行\n![图](./assets/坐标.svg)',/第 5 行.*坐标\.svg.*SVG/],
    ['![图](https://example.invalid/a.gif)',/第 1 行.*路径/],
    ['![图](./assets/a.gif)',/第 1 行.*缺少图片/],
    ['---\narticleId: wrong\n---\n正文',/身份/],
    ['---\n未完成',/卷首/]
  ]){
    await pick(text);
    await wait('blocked-file',()=>reason.test(alert()) && (!button('确认导入为私稿') || button('确认导入为私稿').disabled));
    button('关闭').click();
    await wait('closed',()=>!find('dialog'));
  }
  const article='---\ntitle: 忽略此标题\n---\n正文😺\r\n\n![图](./assets/a.gif)\n';
  async function selectArticle(){
    await pick(article);
    const input=await wait('import-picture',()=>find('dialog input[multiple]'));
    const hex='47494638396101000100800000000000ffffff2c00000000010001000002024401003b';
    chooseFile(input,new File([Uint8Array.from(hex.match(/../g),s=>parseInt(s,16))],'a.gif',{type:'image/gif'}));
    await wait('ready',()=>button('确认导入为私稿')?.disabled===false);
  }
  await selectArticle();
  button('关闭').click();
  await wait('cancelled',()=>!find('dialog'));
  if(uploads || puts || (await read(path)).body.rev!==1)throw Error();
  await selectArticle();
  const parent=await write('tree',(await read('tree')).tag,{op:'create',title:'新父文',parentId:null,beforeId:null});
  const moved=await write('tree',parent.nextMatch,{op:'move',nodeId,parentId:parent.nodeId,beforeId:null});
  button('确认导入为私稿').click();
  (await wait('retry-confirm',()=>button('重试原导入')?.disabled===false && atRevision(nodeId,1) && button('重试原导入'))).click();
  await wait('import-saved',()=>!find('dialog') && atRevision(nodeId,2));
  if(puts!==2 || uploads!==1 || (await read('tree')).tag!==moved.nextMatch)throw Error();
  await selectArticle();
  button('确认导入为私稿').click();
  await wait('unchanged',()=>find('dialog [role=status]')?.textContent.includes('内容一致'));
  if(puts!==3 || uploads!==2 || (await read(path+'/history')).body.length!==2)throw Error();
  button('关闭').click();
  await wait('unchanged-close',()=>!find('dialog'));
  for(const choice of ['采用文件正文和配图','保存合并结果']){
    const before=await read(path);
    const payload='第一行\r\n第二行\r第三行\n导入正文'+before.body.rev;
    await pick(payload);
    await wait('conflict-ready',()=>button('确认导入为私稿')?.disabled===false);
    const title='另一页的标题'+before.body.rev;
    const source=before.body.source.replace(/^title: .*$/m,'title: "'+title+'"');
    await write(path,before.tag,{source,sourceName:'stable-name',assets:before.body.assets});
    button('确认导入为私稿').click();
    await wait('three-sides',()=>find('.compare section:last-child pre')?.textContent.includes(title)
      && document.querySelectorAll('.compare section').length===3 && button(choice));
    const merge=find('dialog textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(merge,merge.value.replace('导入','合并'));
    merge.dispatchEvent(new Event('input',{bubbles:true}));
    button(choice).click();
    await wait('resolved',()=>!find('dialog') && atRevision(nodeId,before.body.rev+2) && find('.title')?.value===title);
    const current=(await read(path)).body;
    stage='merged-line-breaks';
    if(current.sourceName!=='stable-name' || current.rev!==before.body.rev+2
      || !current.source.endsWith(choice==='保存合并结果'?payload.replace('导入','合并'):payload))throw Error();
  }
  if((await read('tree')).tag!==moved.nextMatch || (await read('docs/'+parent.nodeId)).body.rev!==1)throw Error();
  window.fetch=real;
  button('历史').click();
  const firstImport=await wait('import-history',()=>versionButton(2));
  firstImport.click();
  (await wait('restore-import',()=>button('将此版正文及配图恢复为新版本'))).click();
  await wait('import-restored',()=>!find('dialog') && atRevision(nodeId,7));
  const restored=(await read(path)).body;
  if(restored.rev!==7 || restored.sourceName!=='stable-name' || !restored.source.endsWith(article.slice(article.indexOf('正文')))
    || (await read('tree')).tag!==moved.nextMatch)throw Error();
  const link=base+path+'/assets/'+restored.assets['a.gif'];
  if(new Uint8Array(await (await real(link)).arrayBuffer())[13]!==0)throw Error();
  if(innerWidth<=820){
    find('.menu').click();
    await wait('import-menu',()=>find('aside.open'));
  }
  button('退出').click();
  await wait('import-logout',()=>!find('.workspace') && find('.login'));
  if((await real(link)).status!==401 || (await real(base+path)).status!==401)throw Error();
  await log('passed');
}
async function run(){
  await log('viewport '+innerWidth+' '+innerHeight);
  await delay(500);
  if(find('.login')){
    const password=find('.login input');
    password.value=sample;
    find('.login form').requestSubmit();
  }
  const make=await wait('projects',()=>find('.create'));
  const scenario=new URLSearchParams(location.search).get('case');
  if(scenario){
    const {exercise}=await import('/workspace.js');
    await exercise(scenario,{make,wait,find,button,selected,nodeName,atRevision,versionButton,chooseFile,
      login:()=>{find('.login input').value=sample;find('.login form').requestSubmit()},
      verify:(label,condition)=>{stage=label;if(!condition)throw Error(label)}});
    await log('passed');
    return;
  }
  const old=window.prompt;
  window.prompt=()=> '坐标为什么偏了？';
  make.click();
  window.prompt=old;
  if(['?import','?tree','?images'].includes(location.search)){
    await wait('draft',()=>find('.title') && selected());
    if(location.search==='?import')return fileImport();
    if(location.search==='?tree')return treeMovement();
    return versionImages();
  }
  await wait('open',()=>find('.cm-content') && selected());
  const id=selected().dataset.node;
  const title=find('.title');
  if(!title || title.value!=='坐标为什么偏了？')throw Error();
  const input=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;
  const original=title.value;
  title.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
  input.call(title,'临时拼音');
  title.dispatchEvent(new Event('input',{bubbles:true}));
  title.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:''}));
  input.call(title,original);
  title.dispatchEvent(new Event('input',{bubbles:true}));
  await wait('cancel-ime',()=>find('.status.saved') && !find('[aria-pressed]').disabled && atRevision(id,1));
  title.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
  input.call(title,'裁掉页眉，高亮框为什么偏了？');
  title.dispatchEvent(new Event('input',{bubbles:true}));
  await delay(1200);
  if(!find('.status.dirty') || !atRevision(id,1))throw Error('composition');
  title.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));
  await wait('title',()=>atRevision(id,2));
  button('导入文章').click();
  const file=await wait('picker',()=>find('dialog input[type=file]'));
  const rejected=new DataTransfer();
  rejected.items.add(new File(['---\n"slug": /writing/other\n---\n错误目标'], 'other.md',{type:'text/markdown'}));
  file.files=rejected.files;
  file.dispatchEvent(new Event('change',{bubbles:true}));
  await wait('identity',()=>find('dialog [role=alert]')?.textContent.includes('身份') && !button('确认导入为私稿'));
  button('关闭').click();
  await wait('cancel',()=>!find('dialog') && atRevision(id,2));
  button('导入文章').click();
  const chosen=await wait('reselect',()=>find('dialog input[type=file]'));
  const data=new DataTransfer();
  data.items.add(new File(['正文中的 **原图坐标**。\n\n## 把坐标换回原图\n\n局部坐标加上裁切量。\n\n```ts\nconst pageY = localY + cropY\n```\n'], 'sample.md',{type:'text/markdown'}));
  chosen.files=data.files;
  chosen.dispatchEvent(new Event('change',{bubbles:true}));
  const submit=await wait('preview',()=>button('确认导入为私稿'));
  submit.click();
  await wait('import',()=>atRevision(id,3));
  await wait('heading',()=>find('.cm-line.heading'));
  await wait('fence',()=>find('.live .code')?.textContent.includes('const pageY') && !find('.live .cm-content').textContent.includes('```'));
  const source=await wait('toggle',()=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Markdown')));
  source.click();
  await wait('source',()=>find('.source .cm-content')?.textContent.includes('articleId') && find('.source .cm-content').textContent.includes('```ts'));
  button('返回即时编辑').click();
  await wait('live',()=>find('.live .cm-content'));
  button('历史').click();
  await wait('history',()=>document.querySelectorAll('.versions button').length===3);
  button('关闭').click();
  const live=await wait('editor',()=>!find('dialog')&&find('.live .cm-content'));
  live.focus();
  const payload=new DataTransfer();
  payload.setData('text/plain','坐标系对齐后再画框。');
  live.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:payload}));
  await wait('paste',()=>live.textContent.includes('坐标系对齐后再画框。'));
  await wait('autosave',()=>atRevision(id,4));
  if(location.search==='?logout')return logoutRace(id);
  if(location.search==='?paired')await paired(id);
  if(innerWidth<=820){
    const menu=find('.menu');
    menu.click();
    const current=await wait('drawer',()=>selected()?.dataset.node===id && find('aside.open .entry.selected .name'));
    current.click();
    await wait('focus',()=>!find('aside.open') && document.activeElement===menu);
  }
  await delay(350);
  stage='width';
  const article=find('article');
  if(find('.title').scrollHeight>find('.title').clientHeight+1)throw Error('title');
  await log('width '+innerWidth+' '+document.documentElement.scrollWidth+' '+article.clientWidth+' '+article.scrollWidth);
  if(document.documentElement.scrollWidth>innerWidth+1 || article.scrollWidth>article.clientWidth+1)throw Error();
  await log('passed');
}
run().then(()=>parent.postMessage('passed',location.origin),async()=>{
  await log('failed '+stage);
  parent.postMessage('failed',location.origin);
});
