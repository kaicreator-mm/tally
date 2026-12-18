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
    return {id,name,draft:r, tested:empty?null:copy(r),
      revisions:empty?[]:[{n:1,r:copy(r),synced:true}], jobs:[], live:null, history:[],
      orders:[], quotes:[], note:'', incident:false, model:'关闭', queue:null, tech:[],
      goal:'员工提交采购申请，超额交主管审批。普通商品按价表报价。'};
  }
  function graph(d,v) {
    const ref=id=>({'@id':'urn:tally:'+d.id+':'+id});
    const node=(id,type,attrs)=>({...ref(id),'@type':type,...attrs});
    const r=v.r;
    return {'@context':{'@vocab':'urn:tally:review:'},
      '@graph':[
        node('C8','Case',{amount:+r.limit,expected:outcome(r,r.limit),checks:ref('R17')}),
        node('Q2','Quote',{source:ref('S5'),unitPrice:+r.price}),
        node('R17','Rule',{source:ref('S3'),op:r.op,threshold:+r.limit}),
        node('S3','Source',{title:r.policy}),node('S5','Source',{title:r.catalog}),
        node('W1','Root',{includes:r.pricing===false?[ref('W4')]:[ref('Q2'),ref('W4')]}),
        node('W4','Approval',{rule:ref('R17'),handler:'主管端',forbidSelf:true})
      ].filter(x=>r.pricing!==false||x['@type']!=='Quote'&&!x['@id'].endsWith(':S5'))};
  }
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
    if (same(d.live.r,v.r)) return 'same';
    return d.live.r.op===v.r.op && engine.pricing(d.live.r)===engine.pricing(v.r)?'policy':'logic';
  }
  // A parameter-only release has no factory job and preserves package identities.
  function applyAssets(d,v) {
    if (!v || !v.synced || !d.revisions.includes(v) || d.queue || pending(d) || d.incident ||
        kind(d,v)!=='policy' || gaps(v.r).length) return false;
    d.live={...d.live,n:v.n,r:copy(v.r)};
    d.history.push(copy(d.live));
    d.tech.push(fmt(v.n)+' · 仅启用资产，新增工程任务 0');
    return true;
  }
  function pending(d) { return d.jobs.find(j=>!['active','cancelled'].includes(j.stage)); }
  function submit(d,v,online) {
    if (!v || pending(d) || d.queue || !d.revisions.includes(v) || ['same','policy'].includes(kind(d,v)) || gaps(v.r).length) return false;
    if (!online || !v.synced) { d.queue=v.n; return 'queued'; }
    const type=kind(d,v);
    const j={n:v.n,id:d.jobs.length+1,type,stage:'plan',
      previous:copy(d.live),r:copy(v.r),model:d.model};
    d.jobs.push(j);
    return engine.pin(d,v,j);
  }
  function sync(d) {
    d.revisions.forEach(v=>v.synced=true);
    const v=d.revisions.find(v=>v.n===d.queue);
    d.queue=null;
    if (v) return submit(d,v,true);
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
  const engine=factory({copy,same,pending,graph,outcome,quote,order,approve,fmt});
  return {copy,same,integer,fmt,outcome,quote,gaps,seed,graph,save,kind,pending,submit,sync,
    applyAssets,order,approve,...engine};
})();
if (typeof module!=='undefined' && module.exports) module.exports=demo;
