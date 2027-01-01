import {Annotation,EditorSelection,EditorState,StateEffect,StateField,Transaction} from '@codemirror/state';
import {invertedEffects} from '@codemirror/commands';
import {applyEdits,bodyChanges,bodyStart,lineEndings,restoreEndings} from '../text.mjs';

export const fromPanel=Annotation.define<string>();
const breaks=StateEffect.define<string>();

export const boundary=StateField.define<number|null>({
  create:state=>bodyStart(state.doc.toString()),
  update:(previous,tr)=>tr.docChanged?bodyStart(tr.newDoc.toString()):previous
});

export const liveBody=[boundary,EditorState.transactionFilter.of(tr=>{
  if(!tr.docChanged || tr.annotation(fromPanel)!==undefined)return tr;
  const start=tr.startState.field(boundary);
  if(start===null)return [];
  if(!start || !tr.changes.touchesRange(0,start-1))return tr;
  const edits:{from:number,to:number,insert:string}[]=[];
  tr.changes.iterChanges((from,to,_a,_b,text)=>edits.push({from,to,insert:text.toString()}),true);
  const changes=bodyChanges(start,tr.startState.doc.length,edits);
  if(changes===edits)return tr;
  if(!changes.length)return [];
  const change=changes[0];
  return {changes:change,selection:{anchor:start+change.insert.length},
    scrollIntoView:tr.scrollIntoView,userEvent:tr.annotation(Transaction.userEvent)};
})];

// 撤销和重做绕过普通过滤器。保留完整历史，在交给视图前统一映射最终选区。
export function visibleTransactions(transactions:readonly Transaction[]){
  const state=transactions.at(-1)?.state;
  const start=state?.field(boundary,false);
  if(!state || !start || state.selection.ranges.every(r=>r.from>=start))return transactions;
  const ranges=state.selection.ranges.map(r=>r.from>=start?r:
    EditorSelection.range(Math.max(start,r.anchor),Math.max(start,r.head)));
  return [...transactions,state.update({selection:EditorSelection.create(ranges,state.selection.mainIndex),
    annotations:Transaction.addToHistory.of(false)})];
}

export function originalText(initial:string){
  const raw=StateField.define<string>({
    create:()=>initial,
    update(previous,tr){
      const panel=tr.annotation(fromPanel);
      if(panel!==undefined)return panel;
      if(!tr.docChanged)return previous;
      // 合并的撤销组按新到旧携带效果，最早一笔的记录才对应撤销目标。
      const saved=tr.effects.findLast(effect=>effect.is(breaks));
      if(saved)return restoreEndings(tr.newDoc.toString(),saved.value);
      const changes:{from:number,to:number,insert:string}[]=[];
      tr.changes.iterChanges((from,to,_b,_e,s)=>changes.push({from,to,insert:s.toString()}));
      return applyEdits(previous,changes);
    }
  });
  const remember=invertedEffects.of(tr=>{
    if(!tr.docChanged)return [];
    // 删空一行也可能让原先分开的 CR 和 LF 相邻。逆操作要能对称地重做。
    let preserve=tr.effects.some(effect=>effect.is(breaks));
    tr.changes.iterChanges((from,to,_b,_e,text)=>{
      const line=tr.startState.doc.lineAt(from);
      if(text.lines>1 || to>line.to || (!text.length && from===line.from && to===line.to))preserve=true;
    });
    return preserve?[breaks.of(lineEndings(tr.startState.field(raw)))]:[];
  });
  return {raw,remember};
}
