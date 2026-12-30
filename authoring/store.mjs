import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {treeStore} from './tree.mjs';
import {check, fields} from './errors.mjs';
import {fieldRange} from './text.mjs';
import {imageStore} from './assets.mjs';

const missing = value => check(value,404,'NOT_FOUND');
const validRev = n => Number.isSafeInteger(n) && n>0;
const docTag = (id,rev) => `"doc-${id}-r${rev}"`;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function canonical(key,value) {
  if (value && typeof value==='object' && !Array.isArray(value)) {
    return Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]]));
  }
  return value;
}

function validateManaged(doc,metadata) {
  if(metadata) {
    check((metadata.articleId===undefined || metadata.articleId===doc.article)
      && (metadata.classification?.project===undefined || metadata.classification.project===doc.project)
      && (metadata.publicationStatus===undefined || metadata.publicationStatus==='draft')
      && !['publishedAt','updatedAt'].some(k=>Object.hasOwn(metadata,k)),422,'MANAGED_FIELD');
  }
}

function requireVersion(condition,current,rev,target='document') {
  check(condition!==undefined,428,'CONDITION_REQUIRED');
  check(typeof condition==='string' && /^"[a-z0-9._-]+"$/i.test(condition),400,'INVALID_CONDITION');
  check(condition===current,412,'REVISION_CONFLICT',{
    target,currentRev:rev,expectedRev:Number(/-r(\d+)"$/.exec(condition)?.[1] ?? 0)
  });
}

export function openStore(path, projects) {
  const db = new DatabaseSync(path,{timeout:2000});
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS documents(
      id TEXT PRIMARY KEY, project TEXT NOT NULL, article TEXT UNIQUE NOT NULL,
      name TEXT UNIQUE, head INTEGER NOT NULL,
      FOREIGN KEY(id,head) REFERENCES versions(node,rev) DEFERRABLE INITIALLY DEFERRED
    ) STRICT;
    CREATE TABLE IF NOT EXISTS versions(
      node TEXT REFERENCES documents(id) NOT NULL,rev INTEGER NOT NULL,source TEXT NOT NULL,
      name TEXT,assets TEXT NOT NULL,saved TEXT NOT NULL,restored INTEGER,PRIMARY KEY(node,rev)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS operations(
      actor TEXT,op TEXT,digest TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(actor,op)
    ) STRICT;`);
  check(db.prepare('PRAGMA foreign_keys').get().foreign_keys===1,503,'DATABASE_UNAVAILABLE');
  const images=imageStore(db);
  const tree=treeStore(db,requireVersion);
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  function append(doc,source,name,assets,saved,restored=null) {
    const rev=doc.head+1;
    if(name) check(!one('SELECT 1 FROM documents WHERE name=? AND id<>?',name,doc.id),422,'NAME_TAKEN');
    run('INSERT INTO versions VALUES(?,?,?,?,?,?,?)',doc.id,rev,source,name,assets,saved,restored);
    const result=run('UPDATE documents SET head=?,name=? WHERE id=? AND head=?',rev,name,doc.id,doc.head);
    check(result.changes===1,412,'REVISION_CONFLICT');
    return rev;
  }

  function documentCommand({method,headers,input,image,metadata,restoringSource},doc,suffix,saved) {
    if(suffix==='/assets' && method==='POST') return images.put(doc,image);
    const asset=/^\/assets\/([a-z0-9-]+)$/.exec(suffix);
    if(asset && method==='GET') return images.read(doc,asset[1]);
    const history=/^\/history(?:\?before=([1-9]\d*))?$/.exec(suffix);
    if(history && method==='GET') {
      const before=Number(history[1] ?? doc.head+1);
      check(validRev(before));
      return {body:db.prepare(`SELECT rev,saved AS savedAt,restored AS restoredFrom,'作者' AS author
        FROM versions WHERE node=? AND rev<? ORDER BY rev DESC LIMIT 30`).all(doc.id,before)};
    }
    const version=rev=>one('SELECT * FROM versions WHERE node=? AND rev=?',doc.id,rev);
    if(suffix==='/restore' && method==='POST') {
      fields(input,['fromRev','expectedTag']);
      requireVersion(input.expectedTag,docTag(doc.id,doc.head),doc.head);
      check(validRev(input.fromRev));
      const old=version(input.fromRev);
      missing(old);
      check(metadata!==null && (restoringSource===undefined || restoringSource===old.source),422,'MANAGED_FIELD');
      validateManaged(doc,metadata);
      images.validate(doc,JSON.parse(old.assets));
      const rev=append(doc,old.source,doc.name,old.assets,saved,old.rev);
      return {body:{nodeId:doc.id,rev,changed:true,restoredFrom:old.rev,nextMatch:docTag(doc.id,rev),savedAt:saved,issues:[]}};
    }
    const tag=docTag(doc.id,doc.head);
    if(method==='GET') {
      const read=/^(?:\?rev=([1-9]\d*))?$/.exec(suffix);
      missing(read);
      const rev=Number(read[1] ?? doc.head);
      check(validRev(rev));
      const row=version(rev);
      missing(row);
      return {headers:{etag:docTag(doc.id,rev)},body:{nodeId:doc.id,articleId:doc.article,rev,
        sourceName:row.name,source:row.source,assets:JSON.parse(row.assets)}};
    }
    missing(method==='PUT' && !suffix);
    const current=version(doc.head);
    fields(input,['source','sourceName','assets']);
    requireVersion(headers['if-match'],tag,doc.head);
    const {source,sourceName:name,assets}=input;
    validateManaged(doc,metadata);
    check(typeof source==='string' && source.isWellFormed() && !source.includes('\0'));
    check(name===null || (typeof name==='string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) && name.length<=100));
    images.validate(doc,assets);
    const mapping=JSON.stringify(assets,canonical);
    const changed=source!==current.source || name!==doc.name || mapping!==current.assets;
    const rev=changed ? append(doc,source,name,mapping,saved) : doc.head;
    const issues=fieldRange(source,'title')?.text.trim() ? [] : [{field:'title',code:'METADATA_INCOMPLETE'}];
    if(!metadata)issues.push({field:'frontMatter',code:'METADATA_INCOMPLETE'});
    return {body:{nodeId:doc.id,rev,changed,nextMatch:docTag(doc.id,rev),savedAt:changed?saved:current.saved,issues}};
  }
  function request(req) {
    const {method,url,headers,input,actor,checkSession}=req;
    const write=method!=='GET';
    const op=headers['idempotency-key'];
    const digest=write && hash(JSON.stringify([method,url,headers['if-match'],input],canonical));
    db.exec(write?'BEGIN IMMEDIATE':'BEGIN');
    try {
      checkSession();
      check(actor==='author',403,'ACCESS_DENIED');
      if(!write && url==='/api/v1/projects') {
        db.exec('COMMIT');
        return {body:projects};
      }
      const match=/^\/api\/v1\/projects\/([a-z0-9-]+)(\/.*)$/.exec(url);
      missing(match && projects.some(p=>p.id===match[1]));
      const [,project,path]=match;
      const target=/^\/docs\/([a-z0-9-]+)(.*)$/.exec(path);
      const doc=target && one('SELECT * FROM documents WHERE id=? AND project=?',target[1],project);
      if(target) missing(doc);
      if(write) {
        check(typeof op==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(op),400,'OPERATION_REQUIRED');
        const receipt=one('SELECT * FROM operations WHERE actor=? AND op=?',actor,op);
        if(receipt) {
          check(receipt.digest===digest,409,'OPERATION_REUSED');
          db.exec('COMMIT');
          return JSON.parse(receipt.result);
        }
      }
      const saved=new Date().toISOString();
      const result=doc ? documentCommand(req,doc,target[2],saved) : tree(req,project,path,saved);
      if(write) run('INSERT INTO operations VALUES(?,?,?,?)',actor,op,digest,JSON.stringify(result));
      db.exec('COMMIT');
      return result;
    } catch(e) {
      if(db.isTransaction) db.exec('ROLLBACK');
      throw e;
    }
  }
  return {request,close:()=>db.close()};
}
