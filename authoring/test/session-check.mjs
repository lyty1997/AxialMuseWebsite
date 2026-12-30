// 仅加载在合成服务的 /login-check。各未登录用例从独立的空白浏览器配置开始。
const mode=location.search.slice(1)||'fast';
const session='/api/v1/session';
const real=window.fetch.bind(window);
const find=selector=>document.querySelector(selector);
const report=line=>real('/check',{method:'POST',body:line});
const transition=name=>window.dispatchEvent(new PageTransitionEvent(name,{persisted:true}));
const paint=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
const first=Promise.withResolvers(),resume=Promise.withResolvers();
const immediate=mode==='fast'||mode==='double';
let reads=0,writes=0,opened=0,stage='start',initial,sent;

function submit(){
  const input=find('.login input');
  if(!input)return;
  input.value=sample;
  input.form.requestSubmit();
}
async function wait(label,read){
  stage=label;
  for(let i=0;i<160;i++){
    if(read())return;
    await new Promise(resolve=>setTimeout(resolve,75));
  }
  throw Error();
}
window.fetch=async(path,options)=>{
  if(path==='/api/v1/projects')opened++;
  if(path!==session)return real(path,options);
  if(options.method==='GET' && ++reads===1){
    const response=await real(path,options);
    initial=response.status;
    first.resolve();
    if(['late','network','json','return'].includes(mode)){
      await resume.promise;
      if(mode==='network')throw new TypeError('合成断线');
      if(mode==='json')return new Response('{',{status:401});
    }
    return response;
  }
  if(options.method==='POST'){
    writes++;
    // 即使旧实现先提交，也让启动查询先得到未登录响应。
    await first.promise;
    if(mode==='retry' && writes===1)return Response.json({code:'LOGIN_FAILED'},{status:401});
    const response=await real(path,options);
    sent=response.status;
    if(mode==='hide')await resume.promise;
    return response;
  }
  return real(path,options);
};

async function check(){
  if(!immediate && !['late','network','json','return','hide','retry','signed'].includes(mode))throw Error();
  if(immediate){
    const observer=new MutationObserver(()=>{
      if(!find('.login input'))return;
      observer.disconnect();
      submit();
      if(mode==='double')submit();
    });
    observer.observe(document.querySelector('main'),{childList:true,subtree:true});
  }
  await wait('initial',()=>initial);
  if(initial!==(mode==='signed'?200:401))throw Error();
  if(mode==='return'){
    // 隐藏期间同源另一页完成登录，返回复核成功后旧的 401 才交给工作台。
    transition('pagehide');
    const peer=await real(session,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:sample})});
    if(!peer.ok)throw Error();
    transition('pageshow');
  }else if(mode!=='signed' && !immediate){
    if(mode==='retry' || mode==='hide')await wait('locked',()=>document.documentElement.classList.contains('conceal'));
    submit();
    if(mode==='retry'){
      await wait('retry',()=>find('.login [role=alert]')?.textContent.includes('登录失败') && !find('.login button').disabled);
      submit();
    }
    if(mode==='hide'){
      await wait('sent',()=>sent);
      if(sent!==200)throw Error();
      transition('pagehide');
      resume.resolve();
      await wait('released',()=>find('.workspace') || find('.login button:not(:disabled)'));
      await paint();
      if(opened || find('.workspace') || !find('.login'))throw Error();
      transition('pageshow');
    }
  }
  await wait('opened',()=>find('.create'));
  resume.resolve();
  // 在释放挂起的响应后读回服务端会话，并确认界面仍可用。
  const status=(await real(session)).status;
  await paint();
  stage='settled';
  if(status!==200 || !find('.create') || document.documentElement.classList.contains('conceal')
     || (writes && sent!==200)
     || writes!==({signed:0,return:0,retry:2}[mode]??1)
     || reads!==(['return','hide'].includes(mode)?2:1))throw Error();
  await report('login '+mode+' passed');
}
check().catch(()=>report('failed login '+stage));
