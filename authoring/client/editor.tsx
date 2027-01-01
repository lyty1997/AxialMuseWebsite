import React, {useLayoutEffect,useRef} from 'react';
import {EditorState,Compartment,StateField} from '@codemirror/state';
import {EditorView,Decoration,WidgetType,keymap,drawSelection} from '@codemirror/view';
import {history,historyKeymap,defaultKeymap,indentWithTab} from '@codemirror/commands';
import {markdown,markdownLanguage} from '@codemirror/lang-markdown';
import {syntaxTree} from '@codemirror/language';
import {bodyStart,normalize,splitSource,textBuffer,visibleChange} from '../text.mjs';
import {boundary,fromPanel,liveBody,originalText,visibleTransactions} from './line-history';
import {imageAddress} from './api';
import type {Draft} from '../save.mjs';
import type {EditorSelection} from '@codemirror/state';
const positions=new WeakMap<Draft,{text:string,selection:EditorSelection}>();

class Picture extends WidgetType {
  constructor(readonly src:string,readonly label:string){super()}
  eq(other:Picture){return this.src===other.src && this.label===other.label}
  toDOM(){
    const img=document.createElement('img');
    img.alt=this.label;
    img.src=this.src;
    img.onerror=()=>{img.title='无法读取，点击重试';img.onclick=()=>{img.src=this.src}};
    return img;
  }
}

export function imageReferences(text:string,lines?:Map<string,number>,lineOffset=0) {
  const state=EditorState.create({doc:text,extensions:[markdown({base:markdownLanguage})]});
  const references:string[]=[];
  markdownLanguage.parser.parse(state.doc.toString()).iterate({enter(node){
    if(node.name!=='Image')return;
    const url=node.node.getChild('URL');
    const line=lineOffset+state.doc.lineAt(node.from).number;
    if(!url)throw Error('第 '+line+' 行 · 请改用行内图片引用');
    const path=state.sliceDoc(url.from,url.to);
    if(lines && !lines.has(path))lines.set(path,line);
    references.push(path);
  }});
  return references;
}

function rendered(base:string,assets:Record<string,string>) {
  function decorate(state:EditorState) {
    const spans=[];
    const {from,to}=state.selection.main;
    const start=state.doc.lineAt(from).from,end=state.doc.lineAt(to).to;
    const offset=state.field(boundary)??0;
    if(offset) {
      spans.push(Decoration.replace({block:true,inclusiveEnd:false}).range(0,offset));
    }
    syntaxTree(state).iterate({enter(node){
      const {name,from:a,to:b}=node;
      if(a<offset && name!=='Document')return false;
      if(name==='FencedCode'||name==='CodeBlock'){
        const first=state.doc.lineAt(a),last=state.doc.lineAt(b);
        const closed=name==='FencedCode' && node.node.getChildren('CodeMark').length===2;
        const fold=closed && first.from===a && last.number>first.number+1 && (b<start || a>end);
        if(fold){
          // 保留行界，吞掉换行会使下一行的代码块样式失效。
          spans.push(Decoration.replace({block:true}).range(first.from,first.to));
          spans.push(Decoration.replace({block:true}).range(last.from,last.to));
        }
        for(let n=first.number+Number(fold);n<=last.number-Number(fold);n++) {
          spans.push(Decoration.line({class:'code'}).range(state.doc.line(n).from));
        }
        return false;
      }
      if(/^ATXHeading/.test(name)) spans.push(Decoration.line({class:'heading level'+name.slice(-1)}).range(a));
      if(name==='Table') {
        for(let n=state.doc.lineAt(a).number;n<=state.doc.lineAt(b).number;n++) {
          spans.push(Decoration.line({class:'tableLine'}).range(state.doc.line(n).from));
        }
      }
      if(name==='StrongEmphasis'||name==='Emphasis'||name==='InlineCode'||name==='Link') {
        spans.push(Decoration.mark({class:name}).range(a,b));
      }
      if(b>=start && a<=end) {
        if(name==='Image')return false;
        return;
      }
      if(['HeaderMark','EmphasisMark','CodeMark','LinkMark','URL'].includes(name) && a<b) {
        spans.push(Decoration.replace({}).range(a,b));
      }
      if(name==='Image') {
        const url=node.node.getChild('URL');
        const path=url && state.sliceDoc(url.from,url.to);
        const key=path?.startsWith('./assets/')?path.slice(9):'';
        if(key && Object.hasOwn(assets,key)) spans.push(Decoration.replace({
          widget:new Picture(imageAddress(base,assets[key]!),key)
        }).range(a,b));
        return false;
      }
    }});
    return Decoration.set(spans,true);
  }
  return StateField.define({create:decorate,update:(prior,tr)=>
    tr.docChanged||tr.selection||syntaxTree(tr.startState)!==syntaxTree(tr.state)?decorate(tr.state):prior,
    provide:f=>EditorView.decorations.from(f)});
}

type Props={draft:Draft,base:string,source:boolean,version:number};
export function Editor({draft,base,source,version}:Props) {
  const element=useRef<HTMLDivElement>(null);
  const instance=useRef<EditorView|null>(null);
  const mode=useRef(new Compartment());
  useLayoutEffect(()=>{
    const raw=draft.value.source;
    const original=originalText(raw,draft.value.endings);
    const start=source?0:bodyStart(raw)??0;
    const restored=positions.get(draft);
    const selection=restored && restored.text===normalize(raw)?restored.selection:{anchor:start};
    const view=new EditorView({parent:element.current!,
      dispatchTransactions:(transactions,editor)=>editor.update(visibleTransactions(transactions)),
      state:EditorState.create({
      doc:normalize(raw),selection,extensions:[
        original.raw,original.remember,history(),drawSelection(),keymap.of([...historyKeymap,...defaultKeymap,indentWithTab]),
        EditorView.contentAttributes.of({'aria-label':'文章正文',spellcheck:'false'}),
        markdown({base:markdownLanguage}),EditorView.lineWrapping,mode.current.of([]),
        EditorView.domEventHandlers({
          compositionstart(){draft.composing(true)},
          compositionend(){draft.finishComposition()}
        }),
        EditorView.updateListener.of(update=>{
          const next=update.state.field(original.raw);
          if(next===update.startState.field(original.raw) || update.transactions.some(t=>t.annotation(fromPanel)!==undefined))return;
          if(next.source!==draft.value.source || next.endings!==draft.value.endings)draft.edit(next);
        })
      ]})});
    instance.current=view;
    return ()=>{
      positions.set(draft,{text:view.state.doc.toString(),selection:view.state.selection});
      view.destroy();instance.current=null
    };
  },[draft,version]);
  const incomplete=!source && bodyStart(draft.value.source)===null;
  useLayoutEffect(()=>{
    if(draft.ime)return;
    const view=instance.current!;
    const raw=normalize(draft.value.source);
    if(raw!==view.state.doc.toString()) {
      view.dispatch({annotations:fromPanel.of(textBuffer(draft.value.source,draft.value.endings)),
        changes:visibleChange(view.state.doc.toString(),raw)});
    }
    const extensions=incomplete?[EditorState.readOnly.of(true),EditorView.editable.of(false)]:[rendered(base,draft.value.assets)];
    view.dispatch({effects:mode.current.reconfigure(source?[]:[liveBody,extensions])});
  },[source,draft,version,draft.ime,draft.value.assets,incomplete,splitSource(draft.value.source)?.header]);
  return <>{incomplete && <p role="alert">卷首分隔行不完整，请切换到 Markdown 源码检查分隔符和换行。</p>}
    <div className={source?'source':'live'} ref={element}/></>;
}
