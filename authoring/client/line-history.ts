import {Annotation,StateEffect,StateField} from '@codemirror/state';
import {invertedEffects} from '@codemirror/commands';
import {applyEdits,lineEndings,restoreEndings} from '../text.mjs';

export const fromPanel=Annotation.define<string>();
const breaks=StateEffect.define<string>();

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
    let multiline=false;
    tr.changes.iterChanges((from,to,_b,_e,text)=>{
      if(text.lines>1 || tr.startState.doc.lineAt(from).number!==tr.startState.doc.lineAt(to).number)multiline=true;
    });
    return multiline?[breaks.of(lineEndings(tr.startState.field(raw)))]:[];
  });
  return {raw,remember};
}
