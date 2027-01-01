// 一个实例只对应一篇稿件。发出的快照在明确收到结果前保持不变。
export class Draft {
  constructor(doc,tag,send,notify) {
    this.base=doc;
    this.value=doc;
    this.tag=tag;
    this.send=send;
    this.notify=notify;
    this.seq=0;
    this.state='saved';
  }
  composing(active) {
    clearTimeout(this.endTimer);
    this.compositionSource=active?this.value.source:undefined;
    this.ime=active;
    if(active)clearTimeout(this.timer);
    if(!active && this.state==='dirty'){
      if(this.value.source===this.base.source && this.value.assets===this.base.assets && this.value.sourceName===this.base.sourceName){
        this.state='saved';
        this.since=null;
      }else this.schedule();
    }
    this.notify();
  }
  finishComposition() {
    // compositionend 与最后的 input 可能相邻到达。新一轮组词会取消旧的结束回调。
    clearTimeout(this.endTimer);
    this.endTimer=setTimeout(()=>this.composing(false),0);
  }
  pause() {
    this.paused=true;
    clearTimeout(this.timer);
    clearTimeout(this.endTimer);
    this.ime=false;
    this.compositionSource=undefined;
  }
  resume() {
    this.paused=false;
    if(this.state==='dirty' || this.state==='retry')void this.flush();
  }
  edit(changes) {
    this.value={...this.value,...changes};
    this.seq++;
    if(!this.sent && this.state!=='conflict') {
      this.state='dirty';
      if(!this.ime) this.schedule();
    }
    this.notify();
  }
  schedule() {
    if(this.paused)return;
    this.since ??= Date.now();
    clearTimeout(this.timer);
    this.timer=setTimeout(()=>this.flush(),Math.max(0,Math.min(1000,this.since+5000-Date.now())));
  }
  verifyReceipt(tag,{nodeId,nextMatch,rev,changed}) {
    if(nodeId!==this.base.nodeId || this.tag!==tag
      || typeof changed!=='boolean' || !Number.isSafeInteger(rev) || rev!==this.base.rev+Number(changed)
      || typeof nextMatch!=='string' || !/^"[a-z0-9._-]+"$/i.test(nextMatch)
      || changed===(nextMatch===tag))throw Error('回执与原操作不符');
  }
  checkRestore(old,tag) {
    if(this.paused || this.state!=='saved' || this.ime || this.tag!==tag
      || old.nodeId!==this.base.nodeId || old.articleId!==this.base.articleId
      || !Number.isSafeInteger(old.rev) || old.rev<1 || old.rev>=this.base.rev)throw Error('所选历史与当前文稿不符');
  }
  restored(old,tag,receipt) {
    this.checkRestore(old,tag);
    this.verifyReceipt(tag,receipt);
    if(!receipt.changed || receipt.restoredFrom!==old.rev)throw Error('恢复结果与所选版本不符');
    this.base=this.value={...this.base,source:old.source,assets:old.assets,rev:receipt.rev};
    this.tag=receipt.nextMatch;
    this.notify();
  }
  adoptImport(tag,transfer) {
    // 文件对照使用独立保存队列，只有已确认的快照可以替换打开的稿件。
    const doc=transfer.base;
    if(this.tag!==tag || this.ime || this.state!=='saved' || transfer.state!=='saved'
      || doc.nodeId!==this.base.nodeId || doc.articleId!==this.base.articleId
      || !Number.isSafeInteger(doc.rev) || doc.rev<this.base.rev
      || (doc.rev===this.base.rev)!==(transfer.tag===tag))throw Error('导入目标已变化，请重新读取');
    this.base=this.value=doc;
    this.tag=transfer.tag;
    this.notify();
  }
  async flush() {
    if(this.paused || this.ime || this.state==='conflict' || this.state==='saved') return;
    if(this.flight) return this.flight;
    clearTimeout(this.timer);
    this.since=null;
    this.sent ??= {value:this.value,seq:this.seq,id:crypto.randomUUID(),tag:this.tag};
    const sent=this.sent;
    this.state='saving';
    this.flight=Promise.resolve().then(()=>this.send(sent)).then(receipt=>{
      if(this.sent!==sent)throw Error('保存操作已变化');
      this.verifyReceipt(sent.tag,receipt);
      this.tag=receipt.nextMatch;
      this.base={...sent.value,rev:receipt.rev};
      this.sent=null;
      this.state=this.seq===sent.seq?'saved':'dirty';
      if(this.state==='saved') this.value=this.base;
    }).catch(error=>{
      this.error=error.message;
      if(error.status===412) {
        this.state='conflict';
        this.sent=null;
      } else if(error.status>=400 && error.status<500 && error.status!==401) {
        this.sent=null;
        this.state='invalid';
      } else this.state='retry';
    }).finally(()=>{
      this.flight=null;
      this.notify();
      if(this.state==='dirty') return this.flush();
    });
    // 先登记在途操作。状态订阅者可能在通知内同步请求立即保存。
    this.notify();
    return this.flight;
  }
  resolve(latest,tag,chosen) {
    if(this.state!=='conflict') throw Error('请先对照版本');
    if(latest.nodeId!==this.base.nodeId || latest.articleId!==this.base.articleId || latest.rev<=this.base.rev || !Number.isSafeInteger(latest.rev)
      || tag===this.tag || !/^"[a-z0-9._-]+"$/i.test(tag))throw Error('对照版本与当前稿不符');
    this.base=latest;
    this.tag=tag;
    this.value=latest;
    this.state='saved';
    if(chosen) this.edit(chosen);
    else this.notify();
  }
}
