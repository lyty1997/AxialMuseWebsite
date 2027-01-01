import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {prepareImage} from '../assets.mjs';
import {imageFormat} from '../image-name.mjs';
import {DatabaseSync} from 'node:sqlite';
import {Draft} from '../save.mjs';

test('本地与上传端按同一字节范围检查文件签名、类型和扩展名',()=>{
  // 只构造文件头尾，像素解码另由浏览器中的真实 PNG 和 GIF 覆盖。
  const png=Buffer.alloc(48);
  png.write('\x89PNG\r\n\x1a\n',0,'latin1');png.write('IHDR',12);png.write('IEND',40);
  const jpeg=Buffer.from('ffd8ff0000000000000000000000ffd9','hex');
  const webp=Buffer.from('RIFF\x10\0\0\0WEBPVP8X12345678','latin1');
  const gif=Buffer.from('GIF89a123456789;');
  for(const [name,type,bytes] of [['a.png','image/png',png],['b.JPG','image/jpeg',jpeg],
    ['a.jpeg','image/jpeg',jpeg],['c.webp','image/webp',webp],['d.gif','image/gif',gif]]){
    const slice=Uint8Array.from(Buffer.concat([Buffer.from([1]),bytes,Buffer.from([2])])).subarray(1,-1);
    const headers={'content-type':type,'x-file-name':name,'x-file-size':String(bytes.length)};
    assert.equal(imageFormat(name,type,slice),true);
    assert.equal(prepareImage(headers,bytes).type,type);
    assert.equal(imageFormat(name,'image/svg+xml',slice),false);
    assert.throws(()=>prepareImage({...headers,'content-type':'image/svg+xml'},bytes),{status:422});
    slice[0]=0;
    assert.equal(imageFormat(name,type,slice),false);
    assert.throws(()=>prepareImage(headers,Buffer.from(slice)),{status:422});
  }
  assert.equal(imageFormat('a.png','image/png',Buffer.from('<svg/>')),false);
  assert.equal(imageFormat('a.svg','image/svg+xml',png),false);
});

test('恢复请求发出前核对文章身份、目标条件和历史范围',()=>{
  const current={nodeId:'a',articleId:'x',rev:2,source:'甲二'};
  const first={...current,rev:1,source:'甲一'};
  const d=new Draft(current,'"r2"',()=>{},()=>{});
  d.checkRestore(first,'"r2"');
  for(const diff of [{nodeId:'b'},{articleId:'y'},{rev:0},{rev:2},{rev:1.5}]){
    assert.throws(()=>d.checkRestore({...first,...diff},'"r2"'),/不符/);
  }
  assert.throws(()=>d.checkRestore(first,'"old"'),/不符/);
  d.pause();
  assert.throws(()=>d.checkRestore(first,'"r2"'),/不符/);
  assert.equal(d.base,current);
});

test('恢复只采用所选版本的原文和图片，错回执不得改变当前私稿',()=>{
  const current={nodeId:'n',articleId:'a',sourceName:'new-name',rev:20,source:'乙',assets:{'a.gif':'b'}};
  const old={...current,sourceName:'old-name',source:'甲',assets:{'a.gif':'a'},rev:19};
  const receipt={nodeId:'n',rev:21,nextMatch:'"r21"',changed:true,restoredFrom:19};
  const d=new Draft(current,'"r20"',()=>{},()=>{});
  for(const diff of [{nodeId:'m'},{rev:22},{restoredFrom:18},{changed:false},{nextMatch:'"r20"'}]){
    assert.throws(()=>d.restored(old,'"r20"',{...receipt,...diff}),/不符/);
    assert.equal(d.base,current);
    assert.equal(d.tag,'"r20"');
  }
  d.restored(old,'"r20"',receipt);
  assert.deepEqual(d.value,{...old,rev:21,sourceName:current.sourceName});
  assert.equal(d.tag,'"r21"');
});

function upload(req,color) {
  const data=Buffer.from('47494638396101000100800000'+color+'ffffff2c00000000010001000002024401003b','hex');
  const image=prepareImage({'content-type':'image/gif','x-file-name':'a.gif','x-file-size':String(data.length)},data);
  const id=req('POST','/assets',{digest:image.digest,name:image.name},undefined,undefined,undefined,image).body.assetId;
  return {id,data};
}

for(const command of ['save','restore'])for(const failure of ['full','interrupt']){
  test(`${command} 遇到 ${failure} 后重开，正文、图片与回执同进退`,t=>{
    const {req,save,db,restart}=fixture(t);
    const a=upload(req,'000000'),b=upload(req,'ff0000');
    const long='长文'.repeat(24000);
    const restoring=command==='restore';
    const old=save(restoring?long:'甲',req().headers.etag,'first',{'a.gif':a.id});
    if(restoring)save('乙',old.body.nextMatch,'second',{'a.gif':b.id});
    const original=req(),versions=req('GET','/history').body;
    const read=id=>req('GET','/assets/'+id).body;
    const attempt=()=>restoring
      ?req('POST','/restore',{expectedTag:original.headers.etag,fromRev:19},undefined,'attempt')
      :save(long,original.headers.etag,'attempt',{'a.gif':b.id});
    const receipts=()=>db.prepare("SELECT count(*) AS n FROM operations WHERE op='attempt'").get().n;
    if(failure==='full'){
      // 仅限制写连接。必须由真实 SQLite 返回 SQLITE_FULL，不占满宿主机。
      const exec=DatabaseSync.prototype.exec;
      const limit=t.mock.method(DatabaseSync.prototype,'exec',function(sql){
        if(sql==='BEGIN IMMEDIATE')exec.call(this,'PRAGMA max_page_count=1');
        return exec.call(this,sql);
      });
      try{assert.throws(attempt,{errcode:13})}finally{limit.mock.restore()}
    }else{
      db.exec("CREATE TRIGGER stop BEFORE INSERT ON operations BEGIN SELECT RAISE(ABORT,'stop'); END");
      assert.throws(attempt,/stop/);
      db.exec('DROP TRIGGER stop');
    }
    restart();
    assert.deepEqual(req(),original);
    assert.deepEqual(req('GET','/history').body,versions);
    assert.equal(receipts(),0);
    assert.deepEqual(read(a.id),a.data);
    if(restoring)assert.deepEqual(read(b.id),b.data);
    else assert.throws(()=>read(b.id),{status:404});
    const accepted=attempt();
    restart();
    assert.deepEqual(attempt(),accepted);
    assert.equal(receipts(),1);
    assert.equal(req().body.rev,original.body.rev+1);
    assert.equal(req().body.source,long);
    assert.equal(req('GET','/history').body.length,versions.length+1);
    assert.deepEqual(read(req().body.assets['a.gif']),restoring?a.data:b.data);
    for(const [rev,image] of [[19,a],[20,b]]){
      const snapshot=req('GET','?rev='+rev).body;
      assert.deepEqual(read(snapshot.assets['a.gif']),image.data);
    }
  });
}

test('历史映射缺少实际图片时拒绝恢复，不推进版本',t=>{
  const {db,req,save}=fixture(t);
  const image=upload(req,'000000');
  const old=save('甲',req().headers.etag,'old',{'a.gif':image.id});
  save('乙',old.body.nextMatch,'latest');
  const before=req();
  // 只在独立故障注入连接制造缺失字节，业务连接继续强制外键。
  db.exec('PRAGMA foreign_keys=OFF; DELETE FROM blobs; PRAGMA foreign_keys=ON');
  assert.throws(()=>req('POST','/restore',{expectedTag:before.headers.etag,fromRev:19},undefined,'broken'),{status:422});
  assert.deepEqual(req(),before);
  assert.equal(db.prepare("SELECT count(*) AS n FROM operations WHERE op='broken'").get().n,0);
});

test('同名替图后历史恢复，只有已绑定的资源可读',t=>{
  const {req,save,db,restart}=fixture(t);
  const a=upload(req,'000000'),b=upload(req,'ff0000');
  const read=id=>req('GET','/assets/'+id).body;
  assert.throws(()=>read(a.id),{status:404});
  assert.equal(req().body.rev,18);
  const map=id=>({'a.gif':id});
  const r=save('图片甲',req().headers.etag,'a',map(a.id));
  assert.throws(()=>save('移花接木',r.body.nextMatch,'b',{'b.gif':a.id}),{status:422});
  const s=save('图片乙',r.body.nextMatch,'c',map(b.id));
  restart();
  const restore=()=>req('POST','/restore',{expectedTag:s.body.nextMatch,fromRev:19},undefined,'op');
  db.exec("CREATE TRIGGER full BEFORE UPDATE ON documents BEGIN SELECT RAISE(ABORT,'full'); END");
  assert.throws(restore,/full/);
  assert.equal(req().body.rev,20);
  db.exec('DROP TRIGGER full');
  assert.equal(restore().body.rev,21);
  assert.equal(restore().body.rev,21);
  assert.equal(req().body.source,'图片甲');
  assert.deepEqual(read(req().body.assets['a.gif']),a.data);
  assert.deepEqual(read(req('GET','?rev=20').body.assets['a.gif']),b.data);
  assert.deepEqual(req('GET','/history?before=21').body.map(x=>x.rev),[20,19,18]);
  assert.throws(()=>req('POST','/restore',{expectedTag:s.body.nextMatch,fromRev:19}),{status:412});
  assert.throws(()=>prepareImage({'x-file-name':'../a.gif'},a.data),{status:422});
  assert.throws(()=>prepareImage({'x-file-name':'a.png','x-file-size':String(a.data.length),'content-type':'image/png'},a.data),{status:422});
});
