import {createServer as httpServer} from 'node:http';
import {createServer as httpsServer} from 'node:https';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';

export const pagePolicy="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const single=['host','origin','cookie','content-type','if-match','idempotency-key','x-csrf-token','x-file-size','x-file-name'];
const methods=new Set(['GET','POST','PUT','DELETE']);
const MiB=1024*1024;

function send(res,{status=200,headers,body}) {
  if(res.destroyed)return;
  let bytes=body;
  if(body instanceof Uint8Array)bytes=Buffer.from(body.buffer,body.byteOffset,body.byteLength);
  else if(body!==undefined && typeof body!=='string'){
    bytes=JSON.stringify(body);
    res.setHeader('content-type','application/json; charset=utf-8');
  }
  res.writeHead(status,headers);
  res.end(bytes);
}

// 提前拒绝时不复用尚未读完的连接。先发出可识别的错误，再由 HTTP 层关闭。
function fail(req,res,status,code) {
  if(res.destroyed)return;
  if(res.headersSent)return res.destroy();
  if(!req.complete){
    res.setHeader('connection','close');
    req.resume();
  }
  const traceId=randomUUID();
  send(res,{status,headers:{'x-request-id':traceId},body:{code,traceId}});
}

export function transport({origin,https,dispatch,pages=new Map()}) {
  const site=new URL(origin);
  if(site.origin!==origin || site.protocol!==(https?'https:':'http:') ||
     (!https && !['localhost','127.0.0.1'].includes(site.hostname)))throw Error('服务地址与协议不符');
  const options={headersTimeout:15000,requestTimeout:60000,connectionsCheckingInterval:1000};
  const server=https ? httpsServer({...options,cert:https.cert,key:https.key}) : httpServer(options);
  let inFlight=0;
  async function respond(req,res) {
    res.setHeader('cache-control','no-store');
    res.setHeader('x-content-type-options','nosniff');
    res.setHeader('referrer-policy','no-referrer');
    res.setHeader('content-security-policy',pagePolicy);
    const {headers,url,method}=req;
    if(single.some(name=>req.headersDistinct[name]?.length>1))return fail(req,res,400,'INVALID_HEADERS');
    if(headers.host!==site.host)return fail(req,res,403,'ORIGIN_DENIED');
    const path=url.split('?',1)[0];
    const api=path.startsWith('/api/v1/') && methods.has(method);
    const page=pages.get((method==='HEAD'?'GET':method)+' '+path);
    if(!api && !page)return fail(req,res,404,'NOT_FOUND');
    if(api && (headers.origin!==undefined || method!=='GET') && headers.origin!==origin)
      return fail(req,res,403,'ORIGIN_DENIED');
    const limit=method==='POST' && url.endsWith('/assets') ? 8*MiB : MiB;
    if(Number(headers['content-length'])>limit)return fail(req,res,413,'REQUEST_LIMIT');
    if(inFlight>=32)return fail(req,res,503,'UNAVAILABLE');
    inFlight++;
    try {
      if(req.headers.expect)res.writeContinue();
      const chunks=[];
      let size=0;
      // 分块上传没有预先声明的长度。中途越界时保留响应通道，避免客户端只收到断开。
      for await(const chunk of req.iterator({destroyOnReturn:false})){
        size+=chunk.length;
        if(size>limit)return fail(req,res,413,'REQUEST_LIMIT');
        chunks.push(chunk);
      }
      if(!req.complete || res.destroyed)return;
      const request={url,method,headers,bytes:Buffer.concat(chunks,size)};
      send(res,api ? await dispatch(request) : await page(request));
    } finally {
      inFlight--;
    }
  }
  function handle(req,res) {
    respond(req,res).catch(()=>fail(req,res,503,'UNAVAILABLE'));
  }
  server.on('request',handle);
  server.on('checkContinue',handle);
  return server;
}

export async function listenLocal(server,port) {
  server.listen({port,host:'127.0.0.1'});
  await once(server,'listening');
  return server.address();
}

export async function closeLocal(server) {
  if(!server.listening)return;
  const closed=server[Symbol.asyncDispose]();
  const timeout=setTimeout(()=>server.closeAllConnections(),5000);
  try {await closed;} finally {clearTimeout(timeout);}
}
