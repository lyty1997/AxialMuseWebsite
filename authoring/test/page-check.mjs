// 仅针对本目录的合成样稿。向本机报告固定检查名与尺寸，不发送页面内容。
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const log=label=>fetch('/check',{method:'POST',body:label});
const find=selector=>document.querySelector(selector);
const button=name=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===name);
let stage='load';
async function wait(name,read) {
  stage=name;
  for(let i=0;i<160;i++){
    if(read()) {await log(name+' ok');return read()}
    await delay(75);
  }
  throw Error(name);
}
async function logoutRace(){
  const peer=document.createElement('iframe');
  peer.src='/peer';
  peer.hidden=true;
  document.body.append(peer);
  const other=selector=>peer.contentDocument.querySelector(selector);
  (await wait('pair-ready',()=>other('.entry .name'))).click();
  await wait('pair-open',()=>other('.title'));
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
async function paired(){
  // 两个独立的 React 根和保存队列，共用同一浏览器作者会话。
  const peer=document.createElement('iframe');
  peer.src='/peer';
  peer.hidden=true;
  document.body.append(peer);
  const other=selector=>peer.contentDocument.querySelector(selector);
  const entry=await wait('peer',()=>other('.project li:last-child .name'));
  entry.click();
  await wait('same-base',()=>other('.meta')?.textContent.includes('4 版'));
  function change(field,text){
    const win=field.ownerDocument.defaultView;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set.call(field,text);
    field.dispatchEvent(new win.Event('input',{bubbles:true}));
  }
  change(other('.title'),'第二页先保存');
  other('.status').click();
  await wait('first-write',()=>other('.meta')?.textContent.includes('5 版'));
  change(find('.title'),'本页保留的修改');
  find('.status').click();
  await wait('conflict',()=>find('dialog textarea')?.value.includes('本页保留的修改')
    && find('.compare section:last-child pre')?.textContent.includes('第二页先保存'));
  button('保存合并结果').click();
  await wait('merge',()=>find('.meta')?.textContent.includes('6 版'));
  peer.remove();
  button('历史').click();
  const row=await wait('old',()=>[...document.querySelectorAll('.versions button')].find(b=>b.textContent.startsWith('第 4 版')));
  row.click();
  (await wait('choose-old',()=>button('将此版正文及配图恢复为新版本'))).click();
  await wait('restore',()=>find('.meta')?.textContent.includes('7 版') && find('.title')?.value.startsWith('裁掉页眉'));

  const promptBefore=window.prompt;
  window.prompt=()=> '坐标转换的边界条件';
  find('.project .row button:last-child').click();
  window.prompt=promptBefore;
  await wait('new-doc',()=>find('.title')?.value==='坐标转换的边界条件');
  const entries=()=>[...document.querySelectorAll('.project:first-child .entry')];
  const last=()=>entries().at(-1);
  last().querySelector('.name').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',altKey:true,bubbles:true}));
  await wait('keyboard',()=>entries().at(-2)?.classList.contains('selected'));
  const dataTransfer=new DataTransfer();
  last().dispatchEvent(new DragEvent('dragstart',{dataTransfer,bubbles:true}));
  entries().at(-2).dispatchEvent(new DragEvent('drop',{dataTransfer,bubbles:true,cancelable:true}));
  await wait('drag',()=>last().classList.contains('selected'));
  find('.project [aria-label="目录历史"]').click();
  const previous=await wait('tree-history',()=>find('dialog>button:not(:disabled)'));
  const confirmBefore=window.confirm;
  window.confirm=()=>true;
  previous.click();
  await wait('tree-restore',()=>!find('dialog') && entries().at(-2)?.classList.contains('selected'));
  window.confirm=confirmBefore;
  last().querySelector('.name').click();
  await wait('reopen',()=>find('.meta')?.textContent.includes('7 版') && find('.cm-content')?.textContent.includes('坐标系对齐后再画框。'));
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
  const old=window.prompt;
  window.prompt=()=> '坐标为什么偏了？';
  make.click();
  window.prompt=old;
  await wait('open',()=>find('.cm-content'));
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
  await wait('cancel-ime',()=>find('.status.saved') && !find('[aria-pressed]').disabled && find('.meta')?.textContent.includes('1 版'));
  title.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
  input.call(title,'裁掉页眉，高亮框为什么偏了？');
  title.dispatchEvent(new Event('input',{bubbles:true}));
  await delay(1200);
  if(!find('.status.dirty') || !find('.meta')?.textContent.includes('1 版'))throw Error('composition');
  title.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));
  await wait('title',()=>find('.meta')?.textContent.includes('2 版'));
  button('导入文章').click();
  const file=await wait('picker',()=>find('dialog input[type=file]'));
  const rejected=new DataTransfer();
  rejected.items.add(new File(['---\n"slug": /writing/other\n---\n错误目标'], 'other.md',{type:'text/markdown'}));
  file.files=rejected.files;
  file.dispatchEvent(new Event('change',{bubbles:true}));
  await wait('identity',()=>find('dialog [role=alert]')?.textContent.includes('身份') && !button('确认导入为私稿'));
  button('关闭').click();
  await wait('cancel',()=>!find('dialog') && find('.meta')?.textContent.includes('2 版'));
  button('导入文章').click();
  const chosen=await wait('reselect',()=>find('dialog input[type=file]'));
  const data=new DataTransfer();
  data.items.add(new File(['正文中的 **原图坐标**。\n\n## 把坐标换回原图\n\n局部坐标加上裁切量。\n\n```ts\nconst pageY = localY + cropY\n```\n'], 'sample.md',{type:'text/markdown'}));
  chosen.files=data.files;
  chosen.dispatchEvent(new Event('change',{bubbles:true}));
  const submit=await wait('preview',()=>button('确认导入为私稿'));
  submit.click();
  await wait('import',()=>find('.meta')?.textContent.includes('3 版'));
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
  await wait('autosave',()=>find('.meta')?.textContent.includes('4 版'));
  if(location.search==='?logout')return logoutRace();
  if(location.search==='?paired')await paired();
  if(innerWidth<=820){
    const menu=find('.menu');
    menu.click();
    const current=await wait('drawer',()=>find('aside.open .entry.selected .name'));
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
