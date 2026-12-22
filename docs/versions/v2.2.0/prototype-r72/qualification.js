'use strict';

// Product-review fixtures only. None of these records is real ADS qualification.
function makeQualification(api,flow) {
  const {archive:A,copy,same,pending,outcome,order,approve,quote,gov}=api;
  const {latest,lastRun,gate,candidate,accepted,find,checks,healthy}=flow;
  const now=()=>new Date().toISOString();
  const history=j=>j.qualification||(j.qualification={previews:[],reviews:[],freezes:[],independent:[]});
  const subject=j=>{
    const c=latest(j),run=lastRun(j);
    if(!c||!run)return null;
    return {candidate:c.key,digest:A.oid(c),commit:accepted(find(j,'T07'))?.sha,tree:j.repo.find(r=>r.sha===accepted(find(j,'T07'))?.sha)?.root,
      test:run.id,source:j.source,plan:j.planId,configuration:j.resources.key,target:c.target,sdk:j.resources.config.sdk.version};
  };
  const isCurrent=(j,r)=>!!r&&same(r.subject,subject(j));
  const ready=(d,j)=>j?.stage==='verified'&&gate(j)&&!d.incident&&same(d.live,j.previous);
  const row=(id,title,expected,actual,source)=>({id,title,expected:String(expected),actual:String(actual),status:expected===actual?'PASS':'FAIL',source});
  function preview(j,bad=false) {
    const c=candidate(j),rc=latest(j),r=c.r,base=j.previous;
    // Isolated sample of an old order, a pending draft and a manually added extension.
    const original={admin:j.domain+'-ADMIN',orders:base?[{id:17,amount:1000,at:copy(base),state:outcome(base.r,1000),events:0}]:[],
      draft:{memo:'未提交的业务草稿'},extension:'manual/export-report'};
    const snapshot=copy(original),workspace=copy(snapshot);
    workspace.admin=rc.assembly.admin;
    if(bad)workspace.extension='';
    const restored=copy(snapshot);
    const trial={live:c,orders:copy(workspace.orders)};
    const submitted=order(trial,+r.limit+1),equal=order(trial,+r.limit);
    let forbidden=approve(trial,submitted,'self');
    const confirmed=approve(trial,submitted,'manager',true);
    if(submitted)submitted.unknown=false;
    const repeat=approve(trial,submitted,'manager');
    const expected=outcome(r,r.limit),observed=outcome({...r,op:c.ux.reviewerOp},r.limit);
    const rows=[
      row('Q01','独立消费验包回执','true',String(rc.assembly.validation.ok),'TV1'),
      row('Q02','候选与提交清单完整',rc.commits.length,rc.commits.filter(([id,sha])=>accepted(find(j,id))?.sha===sha).length,'T07'),
      row('Q03','隔离宿主安装及加载',c.pkg,bad?'连接失败':c.pkg,'模拟安装'),
      row('Q04','试迁移保留同一后台、旧记录、草稿和扩展',A.oid(original),A.oid(workspace),'快照比较'),
      row('Q05','从备份恢复',A.oid(original),A.oid(restored),'恢复演练'),
      row('Q06','等额输入两端一致',expected,observed,'C8/W4'),
      row('Q07','主管批准与断连回读','已批准 / 1',submitted?submitted.state+' / '+submitted.events:'未提交','W1/W4'),
      row('Q08','自批和重复请求拒绝','false/true/false',[forbidden,confirmed,repeat].join('/'),'SAPG'),
      row('Q09','申请端实际判断',expected,equal?equal.state:'未提交','C8')
    ];
    if(c.quote)rows.push(row('Q10','报价三件',3*+r.price,quote(r,3),'Q2'));
    return {rows,sample:{backup:A.oid(snapshot),restoredDigest:A.oid(restored),admin:workspace.admin,oldOrders:original.orders.length,
      retained:workspace.extension===original.extension,original,workspace,restored,
      orders:trial.orders.map(o=>({id:o.id,amount:o.amount,state:o.state,events:o.events})),equal:{amount:r.limit,requester:equal?.state,reviewer:observed}},
      environment:'sample-clean-host / staging / 零真实外部依赖',steps:['加载候选与公开依赖','创建隔离备份，试迁移','在隔离数据提交和确认','恢复备份并比较摘要']};
  }
  function prepare(d,bad=false){
    const j=pending(d);if(!ready(d,j))return false;
    const q=history(j),data=preview(j,bad);
    const record={id:q.previews.length+1,subject:subject(j),when:now(),...data};
    q.previews.push(record);
    gov.event(j,'验收执行者','执行交付预览与恢复验证',record.rows.every(r=>r.status==='PASS')?'样例通过':'样例失败',record.subject.digest);
    return record.rows.every(r=>r.status==='PASS');
  }
  function currentPreview(j){
    const p=j.qualification?.previews.slice(-1)[0];
    return isCurrent(j,p)?p:null;
  }
  function previewOK(j,p=currentPreview(j)) {
    return !!p&&same({rows:p.rows,sample:p.sample,environment:p.environment,steps:p.steps},preview(j,false))&&p.rows.every(r=>r.status==='PASS');
  }
  function currentReview(j,kind,p=currentPreview(j)){
    const r=j.qualification?.reviews.filter(r=>r.kind===kind).slice(-1)[0];
    return isCurrent(j,r)&&r.preview===p?.id?r:null;
  }
  function review(d,kind,pass,reason){
    const j=pending(d),p=j&&currentPreview(j);if(!ready(d,j)||!previewOK(j,p)||!['technical','business'].includes(kind)||!reason.trim())return false;
    const q=history(j),r={id:q.reviews.length+1,subject:subject(j),preview:p.id,kind,pass:!!pass,reason:reason.trim(),when:now(),
      role:kind==='technical'?'独立技术 Reviewer（角色演练）':'领域验收人（角色演练）'};
    q.reviews.push(r);gov.event(j,r.role,pass?'接受交付证据':'拒绝交付证据',r.reason,r.subject.digest);
    return true;
  }
  const reviewOK=r=>!!r?.pass&&!!r.reason?.trim();
  function currentFreeze(j){
    const f=j.qualification?.freezes.slice(-1)[0],p=currentPreview(j);
    return isCurrent(j,f)&&f.preview===p?.id&&f.technical===currentReview(j,'technical',p)?.id&&f.business===currentReview(j,'business',p)?.id?f:null;
  }
  function freeze(d,reason){
    const j=pending(d),p=j&&currentPreview(j);if(!ready(d,j)||!previewOK(j,p)||!reason.trim()||!reviewOK(currentReview(j,'technical',p))||!reviewOK(currentReview(j,'business',p)))return false;
    const q=history(j),f={id:q.freezes.length+1,subject:subject(j),preview:p.id,technical:currentReview(j,'technical',p).id,
      business:currentReview(j,'business',p).id,reason:reason.trim(),when:now(),manifest:copy(latest(j))};
    q.freezes.push(f);gov.event(j,'发布负责人','冻结候选样例',reason,f.subject.digest);return true;
  }
  function independentCases(j){
    const c=candidate(j),r=c.r;
    // Public prototype demonstration of an independent gate. No confidential cases.
    return [
      row('HV-demo-01','候选边界复验','拒绝',outcome(r,0),'输入范围'),
      row('HV-demo-02','缺少依据不放行','待补证',outcome(r,+r.limit+1,false),'证据边界'),
      row('HV-demo-03','候选端判断一致',outcome(r,+r.limit),outcome({...r,op:c.ux.reviewerOp},+r.limit),'跨端一致')
    ];
  }
  function independent(d,mode='run'){
    const j=pending(d),f=j&&currentFreeze(j);
    if(!ready(d,j)||!f||!same(f.manifest,latest(j)))return false;
    const rows=independentCases(j);
    if(mode==='missing')for(const r of rows){r.status='NOT_RUN';r.actual='—';}
    const q=history(j),r={id:q.independent.length+1,subject:subject(j),freeze:f.id,rows,when:now(),environment:'样例独立执行池',operator:'Validator-Release / 模拟',mode};
    q.independent.push(r);gov.event(j,'独立验证者（角色演练）','独立验证样例',mode==='missing'?'无回执':'生成验证记录',f.subject.digest);
    return rows.every(r=>r.status==='PASS');
  }
  function currentIndependent(j){
    const r=j.qualification?.independent.slice(-1)[0];
    return isCurrent(j,r)&&r.freeze===currentFreeze(j)?.id?r:null;
  }
  function report(j){
    const p=currentPreview(j),t=currentReview(j,'technical',p),b=currentReview(j,'business',p),f=currentFreeze(j),i=currentIndependent(j);
    const status=(ok,r)=>ok?'PASS':!r?'NOT_RUN':r.status||'FAIL';
    return [
      ['ci','完整可见测试 / CI',gate(j)?'PASS':lastRun(j)?.rows.some(r=>r.status==='FAIL')&&same(lastRun(j).manifest,latest(j))?'FAIL':'NOT_RUN'],
      ['preview','安装、业务旅程与迁移恢复',status(previewOK(j,p),p)],
      ['technical','独立技术审查',status(reviewOK(t),t)],
      ['business','业务验收',status(reviewOK(b),b)],
      ['freeze','候选冻结',status(!!f&&same(f.manifest,latest(j)),f)],
      ['independent','冻结后独立验证',i?.mode==='missing'?'NOT_RUN':status(!!i&&same(i.rows,independentCases(j))&&i.rows.every(r=>r.status==='PASS'),i)]
    ].map(([id,title,status])=>({id,title,status}));
  }
  const qualified=j=>report(j).every(r=>r.status==='PASS');
  function packageIndex(j) {
    const c=latest(j),s=subject(j),f=currentFreeze(j),i=currentIndependent(j);
    const sampleFiles=A.deliveryFiles(j);
    const evidence=gov.bundleOf(j);
    const files=[
      ['exchange/manifest.json','蓝图范围与引用',evidence.exchange['exchange/manifest.json']],
      ['exchange/blueprint.jsonld','生成的蓝图图谱',evidence.exchange['exchange/blueprint.jsonld']],
      ['evidence/plan.json','批准的工程计划',A.json(j.lockedPlan)],
      ['evidence/test-runs.json','CI 与测试回执',A.json(j.runs)],
      ['history.fi','可回读 Git 历史',A.stream(j.repo)],
      ...Object.entries(sampleFiles).map(([path,content])=>[path,path.startsWith('candidate-files/')?'对应提交的样例产物':({
        'evidence/qualification.json':'独立验证与人工判定','dist/release-manifest.json':'候选版本组合',
        'release/rollback.json':'恢复目标与切换边界','release/notes.json':'变更及发布说明'})[path],content])
    ];
    return {sample:true,identity:s,freeze:f?.id||null,independent:i?.id||null,gate:report(j),rollback:j.previous?.rc||'原后台骨架',
      files:files.map(([path,description,content])=>({path,description,digest:A.blob(content)}))};
  }
  function fixtureQualify(d){
    return prepare(d)&&review(d,'technical',true,'样例技术审查：清单与独立消费回执已核对')&&review(d,'business',true,'样例业务验收：已核对申请、主管与回读')
      &&freeze(d,'样例冻结：可见检查均通过')&&independent(d);
  }
  function returnBusiness(d,reason){
    const j=pending(d);
    if(j?.stage!=='verified'||!reason.trim()||currentReview(j,'business')?.pass!==false)return false;
    gov.event(j,'领域验收人','业务验收退回蓝图',reason,latest(j).key);
    j.stage='cancelled';d.feedback={batch:j.key,n:j.n,reason,file:'C8',issues:[]};return true;
  }
  return {subject,prepare,currentPreview,previewOK,currentReview,review,freeze,currentFreeze,independent,currentIndependent,report,qualified,packageIndex,fixtureQualify,returnBusiness};
}
if(typeof module!=='undefined'&&module.exports)module.exports=makeQualification;
