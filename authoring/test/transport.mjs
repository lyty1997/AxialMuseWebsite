// 测试仅连接本机回环地址。证书和密钥在子进程管道与测试内存间传递。
import {spawnSync} from 'node:child_process';
import {request as http} from 'node:http';
import {request as https} from 'node:https';

export function testCertificate(){
  const {stdout,status}=spawnSync('openssl',[
    'req','-x509','-newkey','rsa:2048','-noenc','-keyout','-','-out','-','-days','1',
    '-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1'
  ]);
  const split=stdout?.indexOf('-----BEGIN CERTIFICATE-----');
  if(status!==0 || !(split>0))throw Error('无法在内存生成测试证书');
  return {key:stdout.subarray(0,split),cert:stdout.subarray(split)};
}

export function client(port,ca) {
  return ({url,method='GET',headers={},payload})=>new Promise((resolve,reject)=>{
    const data=payload && !Buffer.isBuffer(payload) && typeof payload!=='string'
      ? JSON.stringify(payload) : payload;
    const request=(ca ? https : http)({
      host:'127.0.0.1',port,method,path:url,ca,agent:false,
      headers:{host:'localhost',...(data!==payload && {'content-type':'application/json'}),...headers}
    },async response=>{
      try{
        const chunks=[];
        for await(const part of response)chunks.push(part);
        const rawPayload=Buffer.concat(chunks);
        const body=rawPayload.toString();
        resolve({statusCode:response.statusCode,headers:response.headers,body,rawPayload,json:()=>JSON.parse(body)});
      } catch(error){reject(error);}
    });
    request.on('error',reject);
    request.end(data);
  });
}
