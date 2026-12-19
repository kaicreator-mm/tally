'use strict';
function makeGovernance({archive:A,kb,copy,same,outcome,integer}) {
  const now=()=>new Date().toISOString();
  const event=(j,role,action,detail,subject=j.source)=>j.audit.push({n:j.audit.length+1,time:now(),role,action,detail,subject});
  function begin(d,v,j){
    const b=kb.bundle(d,v);
    j.name=d.name;j.goal=d.goal;j.source=b.manifest.sourceTree;j.manifest=b.manifest;
    j.audit=[];j.repo=[];j.file='S3';j.comments={};j.review={phase:'source',issues:[],extra:[],manual:[],policy:'key',mode:'parallel',round:1};
    j.base=A.commit(j.repo,'sample/'+j.key+'/source','Domain-Admin',j.key+' · 交接 '+b.manifest.revision,now(),[],b.files);
    event(j,'领域后台','提交只读蓝图',b.items.length+' 个文件 · '+b.manifest.scope.join('、'),j.base);
    return j;
  }
  const bundleOf=j=>kb.bundle({id:j.domain,name:j.name,goal:j.goal},j);
  function validSource(j){
    const b=bundleOf(j);
    return !b.errors.length&&same(b.manifest,j.manifest)&&same(j.blueprint,b.graph)&&j.source===b.manifest.sourceTree;
  }
  const openNotes=j=>j.review.issues.filter(x=>x.status!=='closed');
  function comment(j,file,text,blocking=true){
    if(j.stage!=='plan'||!text.trim()||!j.manifest.selected.includes(file))return false;
    const x={id:j.review.issues.length+1,file,text:text.trim(),blocking,status:blocking?'open':'closed'};
    j.review.issues.push(x);
    event(j,'业务复核人',blocking?'提出阻断意见':'补充说明',file+' · '+x.text);
    if(blocking){j.review.phase='source';j.review.semantic=null;j.review.design=null;}
    return true;
  }
  function resolve(j,id,answer){
    const x=j.review.issues.find(i=>i.id===+id);
    if(j.stage!=='plan'||!x||x.status==='closed')return false;
    if(x.status==='open'){
      if(!answer?.trim())return false;
      x.answer=answer.trim();x.status='answered';event(j,'领域维护人','提交答复',x.file+' · '+x.answer);
    }else{
      x.status='closed';event(j,'业务复核人','关闭意见',x.file+' · #'+id+' · '+x.text);
    }
    return true;
  }
  function approveSource(j,op,reason){
    const a=j.review;
    if(j.stage!=='plan'||a.phase!=='source'||!validSource(j)||openNotes(j).length||!reason.trim()||!['gt','gte'].includes(op))return false;
    if(j.r.op!==op){
      comment(j,'R17','来源复核与 R17 判断不一致。'+reason);
      return false;
    }
    a.semantic={source:j.source,op,reason,time:now()};
    a.phase='design';j.tab='design';event(j,'业务复核人','确认本次语义范围',reason);
    return true;
  }
  function supplement(j,amount,why){
    const a=j.review;
    if(j.stage!=='plan'||a.phase!=='design'||!integer(amount)||!why.trim()||a.extra.some(c=>c.amount===+amount))return false;
    const x={id:'X'+String(a.extra.length+1).padStart(2,'0'),amount:+amount,why:why.trim(),expected:outcome(j.r,amount)};
    a.extra.push(x);
    event(j,'工程负责人','增加回归要求',x.id+' · '+amount+' → '+x.expected+' · '+x.why);
    return true;
  }
  function requireReview(j,id,role,question){
    const a=j.review;
    if(j.stage!=='plan'||a.phase!=='design'||!['T01','T02','T03','T04','TV1','T06','T07'].includes(id)||
       !role.trim()||!question.trim()||a.manual.some(m=>m.id===id))return false;
    a.manual.push({id,role:role.trim(),question:question.trim()});
    event(j,'工程负责人','指定人工复核 '+id,role+' · '+question);
    return true;
  }
  function design(j){
    const r=j.r;
    return {resources:copy(j.resources),source:j.source,semantic:copy(j.review.semantic),clarifications:copy(j.review.issues),manual:copy(j.review.manual),extra:copy(j.review.extra),policy:j.review.policy,mode:j.review.mode,
      target:'apps/admin',environment:'本地样例 · staging',contracts:[
        {sap:'SAP1',entry:'approval.decide',io:'金额、策略 → 免审 / 主管审批 / 待补证 / 拒绝',effect:'只读 · '+(r.op==='gt'?'>':'≥')+' P1',tests:['U01','U02','U03','U04','I01','R01'],task:'T02'},
        {sap:'SAP0',entry:'review/inbox',io:'申请编号、决定 → 待办和回读结果',effect:'两端同一决定',tests:['I02','I03'],task:'T03'},
        {sap:'SAPG',entry:'approval.confirm',io:'申请编号、身份、回执 → 确认或拒绝',effect:'最多一次写入，未知先查',tests:['E01','E02'],task:'T06'},
        ...(r.pricing===false?[]:[{sap:'SAP2',entry:'quote.calculate',io:'有效价目、数量 → 金额或缺口',effect:j.previous?.quote?'复用原报价包':'只读 · 新建包',tests:['R02','R03','R04'],task:j.previous?.quote?'T06':'T05'}]),
        ...(j.review.extra.length?[{sap:'SAP1',entry:'approval.decide / 追加',io:'补充输入 → 与批准的判断一致',effect:'独立回放',tests:j.review.extra.map(x=>x.id),task:'T08'}]:[])
      ]};
  }
  function confirmDesign(j,policy,mode,reason){
    const a=j.review;
    if(j.stage!=='plan'||a.phase!=='design'||a.semantic?.source!==j.source||openNotes(j).length||
        !['key','all','auto'].includes(policy)||!['parallel','serial'].includes(mode)||!reason.trim()||!validSource(j))return false;
    a.mode=mode;a.policy=policy;a.design=design(j);a.note=reason;
    event(j,'工程负责人','确认执行契约和拆分方式',mode+' / '+policy+' · '+reason,A.oid(a.design));
    return true;
  }
  function returnSource(d,j,reason){
    if(!reason.trim()||!['plan','planning'].includes(j.stage))return false;
    event(j,'领域负责人','退回原后台',reason);
    j.stage='cancelled';d.feedback={batch:j.key,n:j.n,reason,issues:copy(j.review.issues),file:j.file};
    return true;
  }
  function decorate(j,tasks){
    const agents={T01:'Planner-01',T02:'Forge-A',T03:'UX-A',T04:'Simulator-A',T05:'Forge-B',T08:'Simulator-B',TV1:'Validator-01',T06:'Integrator-01',T07:'Release-01'};
    for(const [i,t] of tasks.entries()){
      if(j.review.mode==='serial'&&i&&!t.deps.includes(tasks[i-1].id))t.deps.push(tasks[i-1].id);
      t.reviewRequest=j.review.manual.find(m=>m.id===t.id)||null;
      t.components=j.resources.rules.filter(row=>row.task===t.id).map(row=>row.id+'@'+row.v);
      t.executor=j.resources.config.agent.runner;t.agent=agents[t.id];t.human=!!t.reviewRequest||j.review.policy==='all'||j.review.policy==='key'&&['T01','TV1'].includes(t.id);
      t.validator=t.id==='TV1'?'Consumer-QA':'Check-'+t.id;
      t.allowed=[t.file];t.forbidden='不能改蓝图、其他工作包或测试预期';
      t.target=j.resources.repository+'@'+j.resources.config.github.branch;t.stop='契约不符、前置未通过、写入越界或回执缺失时停止';
      t.gates=['前置与输入绑定','写集核对','产物检查',t.human?'人工审核提交':'自动样例复核'];
      t.reason=t.deps.map(dep=>[dep,dep==='T01'?'共享契约':dep==='TV1'?'验包结论':dep==='T06'?'集成结果':t.id==='T06'?'组装输入':t.id==='TV1'?'消费复验':'串行资源限制']);
    }
    return tasks;
  }
  function levels(tasks){
    const seen=new Set(),out=[];
    while(seen.size<tasks.length){
      const layer=tasks.filter(t=>!seen.has(t.id)&&t.deps.every(dep=>seen.has(dep)));
      if(!layer.length)return [];
      out.push(layer);layer.forEach(t=>seen.add(t.id));
    }
    return out;
  }
  const pack=t=>{const {runs,status,out,response,...spec}=t;return spec;};
  const proposal=j=>({batch:j.key,revision:j.review.round,design:j.review.design,tasks:j.tasks.map(pack)});
  function problems(j){
    const all=j.tasks,errors=[];
    if(!all.length||new Set(all.map(x=>x.id)).size!==all.length)errors.push('任务缺失或 ID 重复');
    if(!levels(all).length)errors.push('存在环或悬空依赖');
    if(new Set(all.map(t=>t.file)).size!==all.length)errors.push('写集重叠');
    for(const t of all)if(!t.agent||!t.accept||!t.file||!t.refs.every(id=>j.manifest.selected.includes(id)))errors.push(t.id+' 缺责任方、引用或验收依据');
    if(!same(j.review.design,design(j))||openNotes(j).length||!validSource(j))errors.push('蓝图或设计结论失效');
    if(!same(j.review.draft,proposal(j)))errors.push('计划已变更，请退回重新生成');
    return errors;
  }
  function revisePlan(j,reason){
    if(j.stage!=='planning'||!reason.trim())return false;
    const a=j.review;
    event(j,'计划复核人','退回工程设计',reason,A.oid(a.draft));
    (a.history||(a.history=[])).push({draft:a.draft,reason});
    a.phase='design';a.design=null;a.round++;j.tasks=[];j.tab='design';j.stage='plan';
    return true;
  }
  function freeze(j,why){
    if(j.stage!=='planning'||!why.trim()||problems(j).length)return false;
    j.lockedPlan=copy(proposal(j));j.planId=A.oid(j.lockedPlan);
    j.liveEdges=j.tasks.flatMap(t=>t.deps.map(x=>[x,t.id]));
    j.planCommit=A.commit(j.repo,'sample/'+j.key+'/plan','Plan-Review',j.key+' · 确认计划 R'+j.review.round,now(),[j.base],
      {'engineering/task-plan.json':A.json(j.lockedPlan)});
    j.review.phase='approved';j.stage='tasks';
    event(j,'计划复核人','批准计划 · 本地执行图已核对',why,j.planCommit);return true;
  }
  function current(j){
    return !!j.lockedPlan&&same(j.lockedPlan,proposal(j))&&same(j.review.design,design(j))&&
      same(j.liveEdges,j.tasks.flatMap(t=>t.deps.map(x=>[x,t.id])))&&validSource(j)&&!openNotes(j).length;
  }
  return {begin,requireReview,bundleOf,validSource,event,comment,resolve,approveSource,supplement,confirmDesign,returnSource,
    design,openNotes,decorate,levels,pack,proposal,problems,revisePlan,freeze,current};
}
if(typeof module!=='undefined'&&module.exports)module.exports=makeGovernance;
