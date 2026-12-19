'use strict';

// Public, synthetic procurement fixtures. No SDK, repository, model or host access.
const demo = (() => {
  const copy = value => JSON.parse(JSON.stringify(value));
  const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
  const integer = n => /^[1-9]\d{0,7}$/.test(String(n));
  const validAmount = n => /^[1-9]\d{0,8}$/.test(String(n));
  const fmt = n => 'v1.' + (n-1) + '.0';
  const requires = (r,n) => r.op === 'gte' ? n >= +r.limit : n > +r.limit;
  function outcome(r,n,valid=true) {
    if (!validAmount(n)) return '拒绝';
    if (!valid || !r.policy.trim() || !integer(r.limit)) return '待补证';
    return requires(r,+n) ? '待主管审批' : '免主管审批';
  }
  function quote(r,qty,kind='normal') {
    if (!integer(qty) || +qty>9999) return '拒绝';
    if (kind==='bulk') return '优惠未就绪';
    if (!r.catalog.trim() || !integer(r.price) || kind!=='normal') return '待补证';
    return +qty * +r.price;
  }
  function gaps(r) {
    const issues = [];
    if (!r.policy.trim()) issues.push('S3 缺少制度来源');
    if (r.pricing!==false && !r.catalog.trim()) issues.push('S5 缺少价表来源');
    if (!integer(r.limit)) issues.push('R17 阈值需为 1 至 8 位正整数');
    if (r.pricing!==false && !integer(r.price)) issues.push('Q2 单价需为 1 至 8 位正整数');
    if (!r.root) issues.push('W1 未指定业务根流程');
    if (!r.manager) issues.push('W4 缺少唯一审批端');
    return issues;
  }
  function seed(name='采购协同',id='PO',empty=false) {
    const r={policy:empty?'':'采购管理制度 · 第 3 条',catalog:empty?'':'标准商品价目表 · 12 月',
      limit:empty?'':'1000',op:'gt',price:empty?'':'1250',root:!empty,manager:!empty};
    return {id,name,draft:r,env:resources.initial(), tested:empty?null:copy(r),
      revisions:empty?[]:[{n:1,r:copy(r),synced:true}], jobs:[], live:null, history:[],
      orders:[], quotes:[], note:'', incident:false, model:resources.model(resources.defaults().llm), queue:null, tech:[],
      goal:'员工提交采购申请，超额交主管审批。普通商品按价表报价。'};
  }
  const archive=(typeof makeArchive==='function'?makeArchive:require('./archive.js'))();
  const resources=(typeof makeResources==='function'?makeResources:require('./resources.js'))({archive,copy,same});
  const kb=(typeof makeKnowledge==='function'?makeKnowledge:require('./blueprint.js'))({archive,outcome,fmt});
  const gov=(typeof makeGovernance==='function'?makeGovernance:require('./governance.js'))({archive,kb,copy,same,outcome,integer});
  const graph=kb.graph;
  function save(d,online) {
    if (gaps(d.draft).length || !same(d.draft,d.tested)) return false;
    const latest=d.revisions[d.revisions.length-1];
    if (latest && same(latest.r,d.draft)) return false;
    const v={n:d.revisions.length+1,r:copy(d.draft),synced:online};
    d.revisions.push(v);
    return v;
  }
  function kind(d,v) {
    if (!d.live) return 'initial';
    if(!same(d.live.components,resources.pins(d,v.r)))return 'components';
    if (same(d.live.r,v.r)) return 'same';
    return d.live.r.op===v.r.op && engine.pricing(d.live.r)===engine.pricing(v.r)?'policy':'logic';
  }
  // A parameter-only release has no factory job and preserves package identities.
  function applyAssets(d,v) {
    if (!v || !v.synced || !d.revisions.includes(v) || d.queue || pending(d) || d.incident ||
        kind(d,v)!=='policy' || gaps(v.r).length) return false;
    if(d.feedback&&d.feedback.n>=v.n)return false;
    const projected={...d.live,n:v.n,r:copy(v.r)};
    const check=engine.checks(projected,false);
    if(!engine.healthy(check))return false;
    d.assetReview={source:kb.bundle(d,v).manifest.sourceTree,n:v.n,job:d.live.job,coverage:check,when:new Date().toISOString()};
    if(d.feedback)delete d.feedback;
    d.live=projected;
    d.history.push(copy(d.live));
    d.tech.push(fmt(v.n)+' · 仅启用资产，新增工程任务 0');
    return true;
  }
  function pending(d) { return d.jobs.find(j=>!['active','cancelled'].includes(j.stage)); }
  function submit(d,v,online) {
    if (!v || pending(d) || d.queue || !d.revisions.includes(v) || ['same','policy'].includes(kind(d,v)) || gaps(v.r).length) return false;
    if(d.feedback&&d.feedback.n>=v.n)return false;
    const type=kind(d,v),pinned=resources.snapshot(d,v.r);
    if (!online || !v.synced) { d.queue=v.n;d.sendSnapshot={type,pinned};return 'queued'; }
    return receive(d,v,type,pinned);
  }
  function receive(d,v,type,pinned){
    const j={resources:pinned,n:v.n,id:d.jobs.length+1,type,stage:'plan',
      previous:copy(d.live),r:copy(v.r),model:pinned.label};
    if(d.feedback){j.resubmission=d.feedback;delete d.feedback;}
    d.jobs.push(j);
    return engine.pin(d,v,j);
  }
  function sync(d) {
    d.revisions.forEach(v=>v.synced=true);
    const v=d.revisions.find(v=>v.n===d.queue);
    const queued=d.sendSnapshot;
    d.queue=null;delete d.sendSnapshot;
    if (v) return queued?receive(d,v,queued.type,queued.pinned):submit(d,v,true);
  }
  function order(d,amount) {
    if (!d.live || d.incident || !validAmount(amount)) return false;
    const o={id:d.orders.length+1,amount:+amount,at:copy(d.live),
      state:outcome(d.live.r,amount),unknown:false,events:0};
    d.orders.push(o);
    return o;
  }
  function approve(d,o,role,lost=false) {
    if (d.incident || !o || o.unknown || o.state!=='待主管审批' || role!=='manager') return false;
    o.events++;
    o.state='已批准';
    o.unknown=lost;
    return true;
  }
  const factory=typeof makeEngineering==='function'?makeEngineering:require('./workflow.js');
  const engine=factory({resources,archive,kb,gov,copy,same,pending,graph,outcome,quote,order,approve,fmt});
  return {resources,archive,kb,gov,copy,same,integer,fmt,outcome,quote,gaps,seed,graph,save,kind,pending,submit,sync,
    applyAssets,order,approve,...engine};
})();
if (typeof module!=='undefined' && module.exports) module.exports=demo;
