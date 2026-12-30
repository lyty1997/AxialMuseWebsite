import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openStore} from '../store.mjs';

export function fixture(t,seed=true) {
  const dir=mkdtempSync(join(tmpdir(),'writing-'));
  const path=join(dir,'private.db');
  const open=()=>openStore(path,[{id:'p',title:'测试'},{id:'q',title:'其他'}]);
  let store=open();
  const db=new DatabaseSync(path);
  t.after(()=>{db.close();store.close();rmSync(dir,{recursive:true});});
  if(seed) db.exec(`BEGIN;
    INSERT INTO documents VALUES ('n','p','article',NULL,18);
    INSERT INTO versions VALUES ('n',18,'甲',NULL,'{}','2026-01-01',NULL);
    COMMIT;`);
  function req(method='GET',trail='',input,tag,op=randomUUID(),target='p/docs/n',image) {
    return store.request({method,url:'/api/v1/projects/'+target+trail,input,image,
      headers:{'idempotency-key':op,'if-match':tag},checkSession:()=>{},actor:'author'});
  }
  const save=(source,tag,op,assets={})=>req('PUT','',{source,sourceName:null,assets},tag,op);
  return {db,req,save,storage:request=>store.request(request),restart(){store.close();store=open();}};
}
