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
    this.ime=active;
    if (!active && this.state==='dirty') this.schedule();
  }
  pause() {
    this.paused=true;
    clearTimeout(this.timer);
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
  async flush() {
    if(this.paused || this.ime || this.state==='conflict' || this.state==='saved') return;
    if(this.flight) return this.flight;
    clearTimeout(this.timer);
    this.since=null;
    this.sent ??= {value:this.value,seq:this.seq,id:crypto.randomUUID(),tag:this.tag};
    const sent=this.sent;
    this.state='saving';
    this.notify();
    this.flight=Promise.resolve().then(()=>this.send(sent)).then(receipt=>{
      if(receipt.nodeId!==this.base.nodeId || !receipt.nextMatch) throw Error('回执与原操作不符');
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
    return this.flight;
  }
  resolve(latest,tag,chosen) {
    if(this.state!=='conflict') throw Error('请先对照版本');
    this.base=latest;
    this.tag=tag;
    this.value=latest;
    this.state='saved';
    if(chosen) this.edit(chosen);
    else this.notify();
  }
}
