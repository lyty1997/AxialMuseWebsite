import {transport,listenLocal,closeLocal} from './http.mjs';
import {Worker,workerData,isMainThread,parentPort} from 'node:worker_threads';
import {readFileSync,lstatSync,writeFileSync,mkdirSync,realpathSync,existsSync,renameSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {api} from './api.mjs';
import {verifier} from './session.mjs';
import {openStore} from './store.mjs';

const local=fileURLToPath(new URL('.',import.meta.url));
if(!isMainThread) {
  const projects=JSON.parse(readFileSync(join(local,'../docs/contracts/projects.json'),'utf8'))
    .projects.map(({id,title})=>({id,title}));
  const store=openStore(workerData.path,projects);
  const dispatch=api({...workerData,storage:store.request});
  parentPort.on('message',async ({key,req})=>{
    req.bytes=Buffer.from(req.bytes);
    parentPort.postMessage({key,result:await dispatch(req)});
  });
  parentPort.postMessage({ready:true});
}

export async function app({path,origin,account,https},samples=new Map()) {
  // 本机初始化、停服恢复和工作线程均不需要加载浏览器编译器。
  const {buildClient}=await import('./build-client.mjs');
  const bundle=await buildClient();
  const css=readFileSync(join(local,'client/style.css'));
  const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>写作空间 · Axial Muse</title><link rel="stylesheet" href="/style.css"><main></main><script src="/app.js" defer></script></html>';
  const asset=(type,body)=>()=>({headers:{'content-type':type+'; charset=utf-8'},body});
  const pages=new Map([
    ...samples,
    ['GET /',asset('text/html',html)],
    ['GET /style.css',asset('text/css',css)],
    ['GET /app.js',asset('text/javascript',bundle)]
  ]);
  const server=transport({origin,https,dispatch,pages});
  const worker=new Worker(new URL(import.meta.url),{workerData:{path,origin,account}});
  const pending=new Map();
  const ready=Promise.withResolvers();
  let stopped=false;
  function stop() {
    stopped=true;
    ready.reject(Error('工作线程不可用'));
    for(const {reject} of pending.values())reject(Error('工作线程不可用'));
    pending.clear();
  }
  function dispatch(req) {
    if(stopped)throw Error('工作线程不可用');
    const key=randomUUID();
    return new Promise((resolve,reject)=>{
      pending.set(key,{resolve,reject});
      try {worker.postMessage({key,req});}
      catch(error){pending.delete(key);reject(error);}
    });
  }
  worker.on('error',stop);
  worker.on('exit',stop);
  worker.once('message',ready.resolve);
  try {
    const message=await ready.promise;
    if(!message.ready)throw Error('工作线程未就绪');
  } catch(error) {
    await worker.terminate();
    throw error;
  }
  worker.on('message',({key,result})=>{
    pending.get(key)?.resolve(result);
    pending.delete(key);
  });
  let starting,closing;
  async function shutdown() {
    // listenLocal 在解析回环地址时尚未持有监听句柄。等待绑定结束，失败由 listen 返回。
    try {
      if(starting)await Promise.allSettled([starting]);
      await closeLocal(server);
    }
    finally {stop();await worker.terminate();}
  }
  const close=()=>closing??=shutdown();
  return {
    async listen(port) {
      if(closing || starting)throw Error('服务不可重复启动');
      starting=listenLocal(server,port);
      try {return await starting;}
      catch(error){await close();throw error;}
    },
    close
  };
}

async function main() {
  const [command,folder,cert,key]=process.argv.slice(2);
  if (!folder || !['init','reset','serve'].includes(command)) throw Error('用法错误');
  process.umask(0o077);
  const dir=resolve(folder);
  if(realpathSync(dirname(dir))!==dirname(dir))throw Error('需要真实目录');
  for(let ancestor=dirname(dir);;ancestor=dirname(ancestor)){
    if(existsSync(join(ancestor,'.git')) || ancestor===resolve(local,'..'))throw Error('数据目录必须在工作区外');
    if(ancestor===dirname(ancestor))break;
  }
  if(command==='init') mkdirSync(dir,{mode:0o700});
  const info=lstatSync(dir);
  if(!info.isDirectory() || info.uid!==process.getuid() || info.mode&0o077
     || existsSync(join(dir,'.git'))) throw Error('目录必须私有');
  const file=join(dir,'account.json');
  if(command!=='serve'){
    if(process.stdin.isTTY) throw Error('请使用标准输入管道');
    const account=await verifier(readFileSync(0,'utf8').replace(/\r?\n$/,''));
    if(command==='reset' && !lstatSync(file).isFile()) throw Error('未初始化');
    const staged=join(dir,randomUUID());
    writeFileSync(staged,JSON.stringify(account),{flag:'wx',mode:0o600,flush:true});
    renameSync(staged,file);
    return;
  }
  const server=await app({account:JSON.parse(readFileSync(file)),path:join(dir,'drafts.sqlite'),
    origin:'https://localhost:9443',https:{cert:readFileSync(cert),key:readFileSync(key)}});
  await server.listen(9443);
  const shutdown=()=>server.close().catch(()=>{process.exitCode=1;});
  process.once('SIGTERM',shutdown);
  process.once('SIGINT',shutdown);
}
if(isMainThread && process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  main().catch(()=>{console.error('写作空间启动或初始化失败，请核对本机目录、输入及运行环境。');process.exit(1);});
}
