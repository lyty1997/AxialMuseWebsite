import type {Node,Outline} from './api';

export type Move={nodeId:string,parentId:string|null,beforeId:string|null};
type Position={
  node:Node,parent?:Position,index:number,number:string,trail:string,name:string,duplicate:boolean
};

// 编号和路径仅用于核对这一版目录。写入始终传节点标识和直属锚点。
export function outlinePositions(tree:Outline,project:string){
  const titles=new Map(tree.documents.map(d=>[d.nodeId,d.title]));
  const label=(node:Node)=>node.label??titles.get(node.nodeId)??'未命名';
  const positions=new Map<string,Position>();
  function visit(nodes:Node[],parent?:Position){
    const counts=new Map<string,number>();
    for(const node of nodes)counts.set(label(node),(counts.get(label(node))??0)+1);
    nodes.forEach((node,index)=>{
      const name=label(node);
      const number=(parent?parent.number+'.':'')+(index+1);
      const trail=(parent?.trail??project)+' / '+name;
      const item={node,parent,index,number,trail,name,duplicate:counts.get(name)!>1};
      positions.set(node.nodeId,item);
      visit(node.children,item);
    });
  }
  visit(tree.children);
  const path=(id:string|null)=>{
    if(id===null)return project+' · 项目根目录';
    const p=positions.get(id);
    return p?p.number+' · '+p.trail:'';
  };
  function preview(move:Move){
    const {nodeId,parentId,beforeId}=move;
    const source=positions.get(nodeId);
    const parent=parentId===null?undefined:positions.get(parentId);
    if(!source || (parentId!==null && !parent))return;
    for(let ancestor=parent;ancestor;ancestor=ancestor.parent)if(ancestor===source)return;
    // 与服务端一致，先摘下整个子树，再找目标父级下的前后文稿。
    const siblings=(parent?.node.children??tree.children).filter(n=>n.nodeId!==nodeId);
    const index=beforeId===null?siblings.length:siblings.findIndex(n=>n.nodeId===beforeId);
    if(index<0)return;
    return {
      source:path(nodeId),parent:path(parentId),previous:siblings[index-1]?.nodeId,next:siblings[index]?.nodeId,
      same:source.parent===parent && source.index===index
    };
  }
  return {positions,label,path,preview};
}
