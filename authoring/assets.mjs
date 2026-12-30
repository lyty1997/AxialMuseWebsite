import {createHash, randomUUID} from 'node:crypto';
import {check} from './errors.mjs';

export function prepareImage(headers,bytes) {
  let name;
  try { name=decodeURIComponent(headers['x-file-name']); } catch { check(false); }
  check(/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,120}\.(png|jpe?g|webp|gif)$/iu.test(name),422,'IMAGE_NAME');
  check(bytes.length<=8*1024*1024,413,'IMAGE_LIMIT');
  check(String(bytes.length)===headers['x-file-size'],422,'IMAGE_SIZE');
  const ext=name.toLowerCase().split('.').at(-1).replace(/^jpg$/,'jpeg');
  const type='image/'+ext;
  const ascii=(a,b)=>bytes.toString('latin1',a,b);
  const matches={
    png:bytes.length>44 && bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'
      && ascii(12,16)==='IHDR' && ascii(bytes.length-8,bytes.length-4)==='IEND',
    jpeg:bytes.length>12 && bytes[0]===255 && bytes[1]===216 && bytes[2]===255
      && bytes.at(-2)===255 && bytes.at(-1)===217,
    gif:bytes.length>13 && /^GIF8[79]a$/.test(ascii(0,6)) && bytes.at(-1)===59,
    webp:bytes.length>20 && ascii(0,4)==='RIFF' && ascii(8,12)==='WEBP'
      && bytes.readUInt32LE(4)+8===bytes.length && ascii(12,15)==='VP8'
  };
  check(matches[ext] && headers['content-type']===type,422,'IMAGE_FORMAT');
  return {bytes,type,name,digest:createHash('sha256').update(bytes).digest('hex')};
}

export function imageStore(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS blobs(
    project TEXT,digest TEXT,bytes BLOB NOT NULL,type TEXT NOT NULL,PRIMARY KEY(project,digest)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS images(
    id TEXT PRIMARY KEY,node TEXT NOT NULL REFERENCES documents(id),name TEXT NOT NULL,
    project TEXT NOT NULL,digest TEXT NOT NULL,FOREIGN KEY(project,digest) REFERENCES blobs(project,digest),
    UNIQUE(node,name,digest)
  ) STRICT;`);
  const get=db.prepare(`SELECT i.name,i.digest FROM images i
    JOIN blobs b ON b.project=i.project AND b.digest=i.digest
    WHERE i.id=? AND i.node=? AND i.project=?`);
  return {
    put(doc,{bytes,name,type,digest}) {
      db.prepare('INSERT OR IGNORE INTO blobs VALUES(?,?,?,?)').run(doc.project,digest,bytes,type);
      db.prepare('INSERT OR IGNORE INTO images VALUES(?,?,?,?,?)').run(randomUUID(),doc.id,name,doc.project,digest);
      const {id}=db.prepare('SELECT id FROM images WHERE node=? AND name=? AND digest=?').get(doc.id,name,digest);
      return {status:201,body:{assetId:id,name,digest,size:bytes.length}};
    },
    validate(doc,assets) {
      check(assets && typeof assets==='object' && !Array.isArray(assets));
      for(const [name,id] of Object.entries(assets)) {
        check(typeof id==='string' && get.get(id,doc.id,doc.project)?.name===name,422,'IMAGE_OWNER');
      }
    },
    read(doc,id) {
      const item=get.get(id,doc.id,doc.project);
      check(item && db.prepare(`SELECT 1 FROM versions v,json_each(v.assets) a
        WHERE v.node=? AND a.value=? LIMIT 1`).get(doc.id,id),404,'NOT_FOUND');
      const blob=db.prepare('SELECT type,bytes FROM blobs WHERE project=? AND digest=?').get(doc.project,item.digest);
      return {body:Buffer.from(blob.bytes),headers:{'content-type':blob.type}};
    }
  };
}
