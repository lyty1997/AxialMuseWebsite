import {randomUUID,randomUUIDv7} from 'node:crypto';
import {fields,check} from './errors.mjs';
import {fieldRange} from './text.mjs';

export function flatten(children) {
  const out=new Map();
  const pending=[...children].reverse();
  while(pending.length) {
    const node=pending.pop();
    check(!out.has(node.nodeId),422,'INVALID_TREE');
    out.set(node.nodeId,node);
    for(let i=node.children.length-1;i>=0;i--) pending.push(node.children[i]);
  }
  return out;
}

function insert(roots,node,{parentId,beforeId}) {
  // 先摘掉整个子树，再找父节点和直属锚点。后代无法成为自己的父级。
  const list=parentId===null ? roots : flatten(roots).get(parentId)?.children;
  check(list,422,'INVALID_PARENT');
  const index=beforeId===null ? list.length : list.findIndex(n=>n.nodeId===beforeId);
  check(index>=0,422,'INVALID_ANCHOR');
  list.splice(index,0,node);
}

export function treeStore(db,requireVersion) {
  db.exec(`CREATE TABLE IF NOT EXISTS trees(
    project TEXT NOT NULL,rev INTEGER NOT NULL,children TEXT NOT NULL,saved TEXT,restored INTEGER,
    PRIMARY KEY(project,rev)
  ) STRICT;`);
  const read=(p,rev)=> {
    const row=rev===undefined
      ? db.prepare('SELECT * FROM trees WHERE project=? ORDER BY rev DESC LIMIT 1').get(p)
      : db.prepare('SELECT * FROM trees WHERE project=? AND rev=?').get(p,rev);
    if(!row && (rev===undefined || rev===1)) return {treeRev:1,children:[],projectId:p};
    check(row,404,'NOT_FOUND');
    return {treeRev:row.rev,children:JSON.parse(row.children),projectId:p};
  };
  function create(p,title,saved) {
    check(typeof title==='string' && title.trim() && title.length<=200 && !/[\r\n\0]/.test(title));
    const nodeId=randomUUID(),articleId=randomUUIDv7();
    const source=`---\narticleId: "${articleId}"\ntitle: ${JSON.stringify(title)}\nsummary: ""\npublicationStatus: "draft"\nclassification:\n  project: ${p}\n---\n\n`;
    db.prepare('INSERT INTO documents VALUES(?,?,?,NULL,1)').run(nodeId,p,articleId);
    db.prepare('INSERT INTO versions VALUES(?,1,?,NULL,?, ?,NULL)').run(nodeId,source,'{}',saved);
    return {nodeId,label:null,intro:null,children:[]};
  }
  const tag=(p,rev)=>`"tree-${p}-r${rev}"`;
  return function tree({method,headers,input},p,path,saved) {
    const tree=read(p);
    const current=tag(p,tree.treeRev);
    const docs=()=>db.prepare(`SELECT id,head,source FROM documents JOIN versions
      ON node=id AND rev=head WHERE project=?`).all(p);
    if(method==='GET') {
      if(path==='/outline') return {body:{...tree,treeTag:current,documents:docs().map(d=>({
        nodeId:d.id,rev:d.head,title:fieldRange(d.source,'title')?.text || '未命名',status:'draft'
      }))}};
      const history=/^\/tree\/history(?:\?before=([1-9]\d*))?$/.exec(path);
      if(history) {
        const before=Number(history[1] ?? tree.treeRev+1);
        check(Number.isSafeInteger(before));
        return {body:db.prepare(`SELECT rev,saved AS savedAt,restored AS restoredFrom,'作者' AS author
          FROM trees WHERE project=? AND rev<? ORDER BY rev DESC LIMIT 30`).all(p,before)};
      }
      const found=/^\/tree(?:\?rev=([1-9]\d*))?$/.exec(path);
      check(found,404,'NOT_FOUND');
      if(found[1]) check(Number.isSafeInteger(Number(found[1])));
      const data=found[1]?read(p,Number(found[1])):tree;
      return {headers:{etag:tag(p,data.treeRev)},body:data};
    }
    check(method==='POST' && ['/tree','/tree/restore'].includes(path),404,'NOT_FOUND');
    const restore=path.endsWith('/restore');
    requireVersion(restore?input?.expectedTag:headers['if-match'],current,tree.treeRev,'tree');
    const before=JSON.stringify(tree.children);
    const nodes=flatten(tree.children);
    let created;
    if(restore) {
      fields(input,['expectedTag','fromRev','placements']);
      check(Number.isSafeInteger(input.fromRev) && input.fromRev>0 && Array.isArray(input.placements));
      tree.children=read(p,input.fromRev).children;
      for(const placement of input.placements) {
        fields(placement,['nodeId','parentId','beforeId']);
        const node=nodes.get(placement.nodeId);
        check(node && !flatten(tree.children).has(node.nodeId),422,'INVALID_PLACEMENT');
        insert(tree.children,{...node,children:[]},placement);
      }
    } else if(input?.op==='create') {
      fields(input,['op','title','parentId','beforeId']);
      created=create(p,input.title,saved);
      insert(tree.children,created,input);
    } else if(input?.op==='move') {
      fields(input,['op','nodeId','parentId','beforeId']);
      const node=nodes.get(input.nodeId);
      check(node,404,'NOT_FOUND');
      for(const list of [tree.children,...Array.from(nodes.values(),n=>n.children)]) {
        const i=list.indexOf(node);
        if(i>=0) {list.splice(i,1);break;}
      }
      insert(tree.children,node,input);
    } else {
      fields(input,['op','nodeId','value']);
      check(['setIntro','setLabel'].includes(input.op));
      const node=nodes.get(input.nodeId);
      check(node,404,'NOT_FOUND');
      check(input.value===null || (typeof input.value==='string' && input.value.trim() && input.value.length<=1000));
      node[input.op==='setIntro'?'intro':'label']=input.value;
    }
    const after=flatten(tree.children);
    const all=db.prepare('SELECT id FROM documents WHERE project=?').all(p);
    check(after.size===all.length && all.every(d=>after.has(d.id)),422,'INVALID_TREE');
    const serialized=JSON.stringify(tree.children);
    const changed=restore || before!==serialized;
    if(changed) db.prepare('INSERT INTO trees VALUES(?,?,?,?,?)').run(p,++tree.treeRev,serialized,saved,restore?input.fromRev:null);
    return {status:created?201:200,body:{changed,treeRev:tree.treeRev,nextMatch:tag(p,tree.treeRev),savedAt:saved,
      ...(created?{nodeId:created.nodeId,rev:1}:{}),...(restore?{restoredFrom:input.fromRev}:{})}};
  };
}
