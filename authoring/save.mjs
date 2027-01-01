// 同一判据供会话视图和保存队列使用。权限拒绝不能因登录而自动重放。
export function sessionInterrupted(error) {
  return error.status===401 || (error.status===403 && error.code==='CSRF_REQUIRED');
}

// 合并可以选用旧稿的图，但以新版为写入条件。来源随本页选用的映射一起传递。
export function bindings(doc,assets=doc.assets) {
  return {assets,assetRev:doc.rev};
}

function onVersion(value,rev) {
  const {assetRev,...doc}=value;
  return {...doc,rev};
}

// 一个实例只对应一篇稿件。发出的快照在明确收到结果前保持不变。
export class Draft {
  constructor(doc,tag,send,notify) {
    this.base=doc;
    this.stable=doc;
    this.tag=tag;
    this.send=send;
    this.notify=notify;
    this.seq=0;
    this.status='saved';
  }
  // 组词只覆盖呈现值。回执、重试和重新登录只接触已结束的输入。
  get ime(){return !!this.composition}
  get error(){return this.failure?.message}
  get value(){return this.composition?.value??this.stable}
  get images(){
    const {assets,assetRev}=this.value;
    return {assets,assetRev:assetRev??this.base.rev};
  }
  get compositionSource(){return this.composition?.initial}
  get state(){
    return this.status==='saved' && this.ime && this.value.source!==this.stable.source?'dirty':this.status;
  }
  composing(active) {
    if(active){
      if(this.paused)return;
      if(this.endTimer)this.composing(false);
      if(this.ime)return;
      clearTimeout(this.timer);
      this.composition={initial:this.stable.source,value:this.stable};
      this.notify();
      return;
    }
    if(!this.ime)return;
    clearTimeout(this.endTimer);
    this.endTimer=undefined;
    const {source,endings}=this.value;
    this.composition=undefined;
    if(source!==this.stable.source)return this.edit({source,endings});
    if(this.state==='dirty')this.schedule();
    this.notify();
  }
  finishComposition() {
    if(!this.ime)return;
    // compositionend 与最后的 input 可能相邻到达。新一轮组词会取消旧的结束回调。
    clearTimeout(this.endTimer);
    this.endTimer=setTimeout(()=>this.composing(false),0);
  }
  interruptComposition() {
    if(!this.ime)return;
    if(!this.endTimer)this.composition.value=this.stable;
    this.composing(false);
  }
  pause() {
    this.interruptComposition();
    this.paused=true;
    clearTimeout(this.timer);
  }
  resume() {
    // 旧请求可能在重登后才返回。只为这笔尚未确认的操作补一次重试。
    if(this.paused && this.flight)this.recheck=this.sent;
    this.paused=false;
    if(this.state==='dirty' || this.state==='retry')void this.flush();
  }
  edit(changes) {
    if(this.paused)return;
    // 行尾记录只属于这一份原文。完整换稿时不能沿用另一份文字的记录。
    const next={...this.value,...changes};
    if('source' in changes && !('endings' in changes))delete next.endings;
    if('assets' in changes && !('assetRev' in changes))delete next.assetRev;
    if(this.composition){
      this.composition.value=next;
      this.notify();
      return;
    }
    this.stable=next;
    this.editedAt=Date.now();
    this.seq++;
    if(!this.sent && this.state!=='conflict') {
      this.status='dirty';
      this.schedule();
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
    const {endings,...current}=this.base;
    this.base=this.stable={...current,source:old.source,assets:old.assets,rev:receipt.rev};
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
    this.base=this.stable=doc;
    this.tag=transfer.tag;
    this.notify();
  }
  async flush() {
    if(this.paused || this.ime || this.state==='conflict' || this.state==='saved') return;
    if(this.flight) return this.flight;
    clearTimeout(this.timer);
    this.since=null;
    this.sent ??= {value:this.stable,seq:this.seq,id:crypto.randomUUID(),tag:this.tag};
    const sent=this.sent;
    this.failure=undefined;
    this.status='saving';
    this.flight=Promise.resolve().then(()=>{
      if(this.paused)throw Error('等待重新登录');
      return this.send(sent);
    }).then(receipt=>{
      if(this.sent!==sent)throw Error('保存操作已变化');
      this.verifyReceipt(sent.tag,receipt);
      this.tag=receipt.nextMatch;
      this.base=onVersion(sent.value,receipt.rev);
      this.sent=null;
      this.status=this.seq===sent.seq?'saved':'dirty';
      if(this.status==='saved') this.stable=this.base;
      else if(this.stable.assets===sent.value.assets && this.stable.assetRev===sent.value.assetRev){
        // 等待回执时只改过文字，保留新输入，已确认的配图则属于刚保存的版本。
        this.stable=onVersion(this.stable,receipt.rev);
      }
    }).catch(error=>{
      this.failure=error;
      if(error.status===412) {
        this.status='conflict';
        this.sent=null;
      } else if(error.status>=400 && error.status<500 && !sessionInterrupted(error)) {
        this.sent=null;
        this.status='invalid';
      } else this.status='retry';
    }).finally(()=>{
      const retry=this.recheck===sent && this.status==='retry';
      this.recheck=undefined;
      this.flight=null;
      this.notify();
      if(retry || this.status==='dirty') return this.flush();
    });
    // 先登记在途操作。状态订阅者可能在通知内同步请求立即保存。
    this.notify();
    return this.flight;
  }
  resolve(latest,tag,chosen) {
    if(this.paused || this.ime || this.state!=='conflict') throw Error('请先对照版本');
    if(latest.nodeId!==this.base.nodeId || latest.articleId!==this.base.articleId || latest.rev<=this.base.rev || !Number.isSafeInteger(latest.rev)
      || tag===this.tag || !/^"[a-z0-9._-]+"$/i.test(tag))throw Error('对照版本与当前稿不符');
    this.base=latest;
    this.tag=tag;
    this.stable=latest;
    this.status='saved';
    if(chosen) this.edit(chosen);
    else this.notify();
  }
}
