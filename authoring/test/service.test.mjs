import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Worker} from 'node:worker_threads';
import {verifier} from '../session.mjs';
import {app} from '../server.mjs';
import {client,testCertificate} from './transport.mjs';
import {decodeFrontMatter} from '../../scripts/content/frontmatter.mjs';
import {fieldRange,setField} from '../text.mjs';

test('按实际卷首解码结果核对多行字段与单行回写',async()=>{
  async function metadata(fileContent){
    return (await decodeFrontMatter({fileContent,filePath:'draft.md',sourcePath:'draft.md'})).frontMatter;
  }
  for(const key of ['title','summary']){
    const raw='---\narticleId: abc\n'+key+': 首行\n\n  第二行\n---\n正文';
    assert.equal((await metadata(raw))[key],'首行\n第二行');
    assert.equal(fieldRange(raw,key),null);
    assert.throws(()=>setField(raw,key,'改'),/源码/);
    const simple=raw.replace('\n  第二行','');
    const written=setField(simple,key,'改 "标题"');
    assert.deepEqual(await metadata(written),{...await metadata(simple),[key]:'改 "标题"'});
    assert.equal(written,simple.replace('首行','"改 \\"标题\\""'));
    for(const rows of ['other: "上行\n'+key+': 疑似\n结尾"','catalog: {\n'+key+': 疑似\n}']){
      const nested='---\n'+rows+'\n---\n正文';
      assert.equal((await metadata(nested))[key],undefined);
      assert.equal(fieldRange(nested,key),null);
    }
    const space=simple.replace('首行','值　 ');
    assert.equal(fieldRange(space,key).text,(await metadata(space))[key]);
  }
});

test('嵌套标量中的行首文本不属于字段，完整映射后的顶层字段可局部回写',async()=>{
  const decode=async fileContent=>(await decodeFrontMatter({fileContent,filePath:'draft.md',sourcePath:'draft.md'})).frontMatter;
  for(const key of ['title','summary']){
    for(const prefix of ['slug: /draft','x: -2','x:\n  name: -2','x: a # note: x']){
      const raw='---\n'+prefix+'\n'+key+': 真实\n---\n正文';
      const before=await decode(raw);
      assert.equal(fieldRange(raw,key)?.text,before[key]);
      assert.deepEqual(await decode(setField(raw,key,'改')),{...before,[key]:'改'});
    }
    for(const name of ['n','a.b','some key','10','键 一']){
      for(const quote of ['"',"'"]){
        const prefix='---\nx:\n  '+name+': '+quote+'首行';
        const raw=prefix+'\n'+key+': 疑似\n末行'+quote+'\n---\n正文';
        const original=await decode(raw);
        assert.equal(Object.hasOwn(original,key),false);
        assert.match(original.x[name],/疑似/);
        assert.equal(fieldRange(raw,key),null);
        assert.throws(()=>setField(raw,key,'误写'),/源码/);
        const direct=prefix+quote+'\n'+key+': "真实"\n---\n正文';
        const before=await decode(direct);
        assert.equal(before[key],'真实');
        assert.equal(fieldRange(direct,key).text,before[key]);
        const after=setField(direct,key,'改 "一"');
        assert.equal(after,direct.replace('"真实"',JSON.stringify('改 "一"')));
        assert.deepEqual(await decode(after),{...before,[key]:'改 "一"'});
      }
    }
  }
});

test('原生 HTTPS 与工作线程的创建、竞争写入、图片读取和登出',async t=>{
  const password=randomUUID();
  const origin='https://localhost';
  const https=testCertificate();
  const instance=await app({account:await verifier(password),origin,path:':memory:',https});
  t.after(()=>instance.close());
  const {port,address}=await instance.listen(0);
  assert.equal(address,'127.0.0.1');
  const request=client(port,https.cert);
  await assert.rejects(client(port,[])({url:'/'}),{code:'DEPTH_ZERO_SELF_SIGNED_CERT'});
  const headers={host:'localhost',origin};
  const script=await request({url:'/app.js',headers});
  assert.equal(script.statusCode,200);
  assert.equal(script.headers['cache-control'],'no-store');
  assert.match(script.headers['content-type'],/^text\/javascript/);
  assert.match(script.body,/\/api\/v1/);
  assert.ok(!script.body.includes(password));
  assert.equal((await request({url:'/app.js.map',headers})).statusCode,404);
  assert.equal((await request({url:'/sample',headers})).statusCode,404);
  function send(path,method='GET',payload,extra={}) {
    return request({method,url:'/api/v1'+path,headers:{...headers,'idempotency-key':randomUUID(),...extra},payload});
  }
  const p='/projects/docrestore';
  assert.equal((await send(p+'/tree')).statusCode,401);
  const auth=await send('/session','POST',{password});
  assert.equal(auth.statusCode,200);
  const cookie=auth.headers['set-cookie'][0];
  assert.ok(cookie.endsWith('; Path=/; Secure; HttpOnly; SameSite=Strict'));
  headers.cookie=cookie.split(';')[0];
  headers['x-csrf-token']=auth.json().csrf;
  const tree=await send(p+'/tree');
  const create=await send(p+'/tree','POST',{op:'create',title:'例子',parentId:null,beforeId:null},{'if-match':tree.headers.etag});
  assert.equal(create.statusCode,201);
  const url=p+'/docs/'+create.json().nodeId;
  const draft=await send(url);
  const changedIdentity=await send(url,'PUT',{source:draft.json().source.replace(draft.json().articleId,randomUUID()),
    sourceName:null,assets:{}},{'if-match':draft.headers.etag});
  assert.equal(changedIdentity.statusCode,422);
  assert.equal(changedIdentity.json().code,'MANAGED_FIELD');
  const bytes=Buffer.from('47494638396101000100800000000000ffffff2c00000000010001000002024401003b','hex');
  const asset=await send(url+'/assets','POST',bytes,{'content-type':'image/gif','x-file-name':'a.gif','x-file-size':String(bytes.length)});
  assert.equal(asset.statusCode,201);
  const a=asset.json().assetId;
  const uri=url+'/assets/'+a;
  assert.equal((await send(uri)).statusCode,404);
  const put=content=>send(url,'PUT',{source:draft.json().source+content,sourceName:null,assets:{'a.gif':a}},{'if-match':draft.headers.etag});
  const responses=await Promise.all([put('甲'),put('乙')]);
  assert.deepEqual(responses.map(x=>x.statusCode).sort(),[200,412]);
  const image=await send(uri);
  assert.deepEqual(image.rawPayload,bytes);
  assert.equal(image.headers['content-type'],'image/gif');
  const latestTree=await send(p+'/tree');
  const second=await send(p+'/tree','POST',{op:'create',title:'另一篇',parentId:null,beforeId:null},
    {'if-match':latestTree.headers.etag});
  const other=p+'/docs/'+second.json().nodeId;
  const untouched=await send(other);
  assert.equal((await send(other+'/assets/'+a)).statusCode,404);
  const stolen=await send(other,'PUT',{source:untouched.json().source,sourceName:null,assets:{'a.gif':a}},
    {'if-match':untouched.headers.etag});
  assert.equal(stolen.statusCode,422);
  assert.equal(stolen.json().code,'IMAGE_OWNER');
  assert.deepEqual((await send(other)).json(),untouched.json());
  const secondImage=await send(other+'/assets','POST',bytes,{'content-type':'image/gif','x-file-name':'a.gif','x-file-size':String(bytes.length)});
  assert.notEqual(secondImage.json().assetId,a);
  assert.equal((await send(other+'/assets/'+secondImage.json().assetId)).statusCode,404);
  const complex='---\ntitle: 2026-01-01\n---\n保留源码';
  const raw=await send(other,'PUT',{source:complex,sourceName:null,assets:{}},{'if-match':untouched.headers.etag});
  assert.equal(raw.statusCode,200);
  assert.ok(raw.json().issues.some(x=>x.field==='frontMatter'));
  assert.equal((await send(other)).json().source,complex);
  const headerless=await send(other,'PUT',{source:'不改身份',sourceName:'stable-name',assets:{}},
    {'if-match':raw.json().nextMatch});
  const damaged=await send(other+'/restore','POST',{expectedTag:headerless.json().nextMatch,fromRev:2});
  assert.equal(damaged.statusCode,422);
  assert.equal(damaged.json().code,'MANAGED_FIELD');
  assert.equal((await send(other)).json().rev,3);
  const restoreId=randomUUID();
  const restore=()=>send(other+'/restore','POST',{expectedTag:headerless.json().nextMatch,fromRev:1},
    {'idempotency-key':restoreId});
  const restored=await restore();
  assert.equal(restored.statusCode,200);
  assert.equal(restored.headers['idempotency-key'],restoreId);
  assert.equal(restored.json().rev,4);
  assert.deepEqual((await restore()).json(),restored.json());
  assert.deepEqual((await send(other)).json(),{...untouched.json(),sourceName:'stable-name',rev:4});
  assert.equal((await send(url+'/history')).json().length,2);
  const logout=await send('/session','DELETE');
  assert.equal(logout.statusCode,204);
  assert.equal(logout.rawPayload.length,0);
  assert.ok(logout.headers['set-cookie'][0].endsWith('; Max-Age=0'));
  assert.equal((await send(uri)).statusCode,401);
  // 在已经登记回调、尚未返回结果时结束真实工作线程。当前和后续请求都要明确失败。
  const interrupted=t.mock.method(Worker.prototype,'postMessage',function(){void this.terminate();},{times:1});
  for(let i=0;i<2;i++){
    const response=await send('/session');
    assert.equal(response.statusCode,503);
    assert.ok(response.headers['x-request-id']);
    assert.deepEqual(response.json(),{code:'UNAVAILABLE',traceId:response.headers['x-request-id']});
  }
  assert.equal(interrupted.mock.callCount(),1);
  await instance.close();
  await assert.rejects(request({url:'/'}),{code:'ECONNREFUSED'});
});

test('监听尚未就绪即停服，关闭完成后没有遗留的监听端口',async t=>{
  const instance=await app({path:':memory:',origin:'http://localhost',account:await verifier(randomUUID())});
  t.after(()=>instance.close());
  const starting=instance.listen(0);
  const closing=instance.close();
  const {port}=await starting;
  await closing;
  await assert.rejects(client(port)({url:'/'}),{code:'ECONNREFUSED'});
  await assert.rejects(instance.listen(0),/不可重复启动/);
});
