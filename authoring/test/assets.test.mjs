import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {prepareImage} from '../assets.mjs';
import {DatabaseSync} from 'node:sqlite';

test('SQLite 达到页数上限，恢复失败不移动指针或留下回执，重新打开后可重试',t=>{
  const {req,save,db,restart}=fixture(t);
  const long='旧稿'.repeat(24000);
  const old=save(long,req().headers.etag,'long');
  const latest=save('短稿',old.body.nextMatch,'short');
  const restore=()=>req('POST','/restore',{expectedTag:latest.body.nextMatch,fromRev:old.body.rev},undefined,'restore');
  // 仅限制下一次写事务所用的本地连接，实际失败来自 SQLite。
  const exec=DatabaseSync.prototype.exec;
  const limited=t.mock.method(DatabaseSync.prototype,'exec',function(sql){
    if(sql==='BEGIN IMMEDIATE')exec.call(this,'PRAGMA max_page_count=1');
    return exec.call(this,sql);
  });
  assert.throws(restore,{errcode:13});
  limited.mock.restore();
  restart();
  assert.equal(req().body.source,'短稿');
  assert.equal(req().body.rev,latest.body.rev);
  assert.equal(req('GET','/history').body.length,3);
  assert.equal(db.prepare("SELECT count(*) AS n FROM operations WHERE op='restore'").get().n,0);
  assert.equal(restore().body.rev,latest.body.rev+1);
  assert.equal(req().body.source,long);
});

test('同名替图后历史恢复，只有已绑定的资源可读',t=>{
  const {req,save,db,restart}=fixture(t);
  function upload(color) {
    const data=Buffer.from('47494638396101000100800000'+color+'ffffff2c00000000010001000002024401003b','hex');
    const image=prepareImage({'content-type':'image/gif','x-file-name':'a.gif','x-file-size':String(data.length)},data);
    const id=req('POST','/assets',{digest:image.digest,name:image.name},undefined,undefined,undefined,image).body.assetId;
    return {id,data};
  }
  const a=upload('000000'),b=upload('ff0000');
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
