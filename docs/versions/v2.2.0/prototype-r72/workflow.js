'use strict';

// Local, deterministic fixtures for design review. Every task produces data used downstream.
function makeEngineering(api) {
  const {archive:A,kb,gov,copy, same, pending, graph, outcome, quote, order, approve, fmt}=api;
  const at=()=>new Date().toISOString();
  const pricing=r=>r.pricing!==false;
  const symbol=r=>r.op==='gte'?'≥':'>';
  const stamp=obj=>{
    // Short display key for the prototype. Exact data is compared separately.
    let n=2166136261;
    for(const c of JSON.stringify(obj)) n=Math.imul(n^c.codePointAt(0),16777619);
    return (n>>>0).toString(16).padStart(8,'0');
  };
  function task(id,title,owner,refs,deps,file,tip,accept,method) {
    return {id,title,owner,refs,deps,file,tip,accept,method,status:'waiting',runs:[],out:null};
  }
  const find=(j,id)=>j.tasks.find(t=>t.id===id);
  function plan(j) {
    if (!j||j.stage!=='plan') return false;
    if(j.review.phase!=='design'||!gov.validSource(j)||!same(j.review.design,gov.design(j))||gov.openNotes(j).length)return false;
    const price=pricing(j.r),makePrice=price&&!j.previous?.quoteArtifact;
    const quoteRefs=price?['Q2','S5']:[];
    const ids=j.blueprint['@graph'].map(n=>n['@id'].split(':').pop());
    const tasks=[
      task('T01','定义行为契约','Tally', ['D0','E0','E1','G1','SAP0','SAP1','SAPG','P1','W1','W4','S3','R17','C8',...quoteRefs],[],
        'engineering/approval.contract.json','从来源提取输入、判断条件和异常出口，区分审批决策与写入权限。','缺证不能默认免审，禁止申请人自批。','W02 · W03 · K01'),
      task('T02','生成审批包','Domain Forge',['E1','K1','P1','R17','S3'],['T01'],
        'packages/approval/decide.json','将比较方式固化，运行时传入策略阈值。只返回决策，不写入订单。','金额、阈值有效。契约与 C8 等额输入一致。','W05 · W12 · K03'),
      task('T03','绑定申请与审批端','Domain UX',['W1','W4','G1','R17','SAP0'],['T01'],
        'apps/reviewer/bindings.json','申请端显示申请结果，审批端按同一决策筛选待办。结果不明先查询。','等额订单在两端可见性一致，禁用自批。','W07 · W12 · K03'),
      task('T04','生成边界场景','Domain Simulator',['C8','C9','C10','R17','SAP1','SAPG'],['T01'],
        'tests/scenarios/approval.json','固定小于、等于、大于阈值与缺证输入，不修改实现。','阈值为 1 时下界 0 应拒绝。保留缺证出口。','W14 · K05'),
      ...(makePrice?[task('T05','生成报价包','Domain Forge',['E2','Q2','S5','SAP2','C12'],['T01'],
        'packages/quote/calculate.json','按最小货币单位计算普通报价。无价或价目冲突时不返回金额。','三件合计正确，负数拒绝，不能默认使用普通价计算优惠。','W12 · K03')]:[]),
      ...(j.review.extra.length?[task('T08','补充回归样本','Domain Simulator',['R17','SAP1'],['T01'],
        'tests/scenarios/supplement.json','按本批补充要求固定输入及公开预期。','每项补充对应一个独立的 X 用例。','W14 · 补充验证')]:[]),
      task('TV1','独立消费验包','验证 Agent',['E1','SAP1','C8','G1',...(price?['SAP2']:[])],
        ['T02','T04',...(makePrice?['T05']:[]),...(j.review.extra.length?['T08']:[])],
        'tests/consumer/receipt.json','用公开入口和场景样本核对包。这里仅运行隔离数据样例，不调用生产 SDK。','入口、等额、缺证及报价适用项全部通过。','W13 · 消费端验包'),
      task('T06','组装应用','本地 Agent',['W1','W4',...quoteRefs],['T02','T03','T04','TV1',...(makePrice?['T05']:[]),...(j.review.extra.length?['T08']:[])],
        'apps/admin/assembly.json','从前置产物读取契约、端绑定和公开场景，保留原后台与历史订单。','装配清单中包、蓝图及使用端均可追溯。','W17 · K08'),
      task('T07','封装候选','Tally',['W1','C8'],['T06'],
        'dist/release-manifest.json','锁定本次组合，交给测试工作区。每次修复都新建候选。','写入应用、包、快照、场景及目标环境。单独运行交付测试。','W13 · W19 · K07')
    ];
    if (tasks.some(t=>t.refs.some(k=>!ids.includes(k)))) return false;
    j.tasks=gov.decorate(j,tasks);j.review.draft=copy(gov.proposal(j));j.review.phase='plan'; j.stage='planning'; j.selected='T01'; j.runs=[]; j.candidates=[];
    j.tab='dag'; j.repair=0; j.stale=false;
    gov.event(j,'Planner','生成待审计划',j.tasks.length+' 个任务',A.oid(j.review.draft));return true;
  }
  function ready(j) {
    if(j.stage!=='tasks')return;
    for(const t of j.tasks) if(['waiting','ready'].includes(t.status))
      t.status=t.deps.every(id=>find(j,id).status==='done')?'ready':'waiting';
  }
  const recent=t=>t.runs[t.runs.length-1];
  const accepted=t=>t.status==='done'&&recent(t)?.decision?.pass?recent(t):null;
  function intact(j,t){
    const a=accepted(t);
    return !!a&&a.decision.sha===a.sha&&a.plan===j.planId&&same(t.out,a.output)&&
      j.repo.some(c=>c.sha===a.sha&&c.changes[t.file]===A.json(t.out))&&
      t.deps.every((id,i)=>a.inputs[i].sha===accepted(find(j,id))?.sha);
  }
  const log=(r,text)=>r.log.push(at()+'  '+text);
  function freezePlan(j,why){
    if(!gov.freeze(j,why))return false;
    ready(j);return true;
  }
  function start(j,id,answer='') {
    if(j?.stage!=='tasks'||!gov.current(j))return false;
    ready(j);
    const t=find(j,id);
    if(j.tasks.filter(other=>other.status==='running').length>=+j.resources.config.agent.parallel)return false;
    if(!t||!['ready','failed','paused'].includes(t.status)||
      !t.deps.every(dep=>intact(j,find(j,dep)))||
      j.tasks.some(x=>x!==t&&['running','paused','review'].includes(x.status)&&(x.file===t.file||x.agent===t.agent)))return false;
    const rejected=t.status==='failed'&&recent(t)?.decision?.pass===false?recent(t):null;
    if(rejected&&!answer.trim())return false;
    if(t.status==='paused')log(recent(t),'恢复当前尝试 · 重新检查输入和写入范围');
    else{
      const n=t.runs.length+1,claim=j.key+'-'+id+'-A'+n;
      const cfg=j.resources.config, branchKey=cfg.github.mode==='按任务分支'?id:'run-'+claim;
      const role=({T01:'planner',T04:'tester',T08:'tester',TV1:'validator',T06:'tools',T07:'tools'})[id]||'builder';
      const policy=role==='tools'?'仅确定性工具':cfg.agent[role];
      const a={n,claim,agent:t.agent,started:at(),branch:'sample/'+j.key+'/'+branchKey+'-a'+n,
        worktree:'worktrees/'+claim,plan:j.planId,model:policy==='继承工程模型'?j.model:policy,log:[],
        runner:cfg.agent.runner,host:cfg.agent.host,toolchain:j.resources.key,components:copy(t.components),target:t.target,
        inputs:t.deps.map(x=>({id:x,sha:accepted(find(j,x)).sha,file:find(j,x).file}))};
      if(rejected){
        a.response={previous:rejected.sha,objection:rejected.decision.reason,action:answer.trim()};
        log(a,'重试依据 '+rejected.sha+' · '+a.response.objection+' → '+a.response.action);
        if(id==='T03')j.stale=false;
      }
      t.runs.push(a);
      log(a,'领取 '+claim+' · '+a.agent+' / '+t.owner);
      log(a,a.runner+' / '+a.host+' · '+a.model+' · 时限 '+cfg.agent.limit+' 分钟');
      log(a,'目标 '+a.target+' · 配置 '+a.toolchain);
      if(t.components.length)log(a,'引用 '+t.components.join(', '));
      log(a,'核对输入树 '+j.source+' · 计划 '+j.planId);
      for(const p of a.inputs)log(a,'读取 '+p.id+' '+p.file+' @ '+p.sha);
      log(a,'工作区 '+a.worktree+' · 写入授权 '+t.file);
      log(a,'执行中 · '+t.title+' · '+t.tip);
      gov.event(j,t.agent,'领取 '+id,claim,j.planId);
    }
    t.status='running';return true;
  }
  function pause(j,id) {
    const t=find(j,id);
    if(j.stage!=='tasks'||t?.status!=='running')return false;
    log(recent(t),'暂停 · 保留工作区与输入');t.status='paused';return true;
  }
  function decide(j,id,pass,reason,automatic=false){
    if(j?.stage!=='tasks'||!gov.current(j)||!reason.trim())return false;
    const t=find(j,id),a=t&&recent(t);
    if(!a||t.status!=='review'||(automatic&&t.human)||!a.sha||!a.check||
        !j.repo.some(c=>c.sha===a.sha&&c.changes[t.file]===A.json(a.output))||
        !t.deps.every(dep=>intact(j,find(j,dep))))return false;
    const actor=automatic?t.validator:(t.reviewRequest?.role||'人工复核人');
    a.decision={who:actor,pass,reason,sha:a.sha,time:at()};a.ok=pass;
    log(a,actor+' · '+(pass?'通过':'驳回')+' · '+reason);
    gov.event(j,actor,(pass?'接受 ':'驳回 ')+id,reason,a.sha);
    if(!pass){t.status='failed';t.out=null;return true;}
    t.out=copy(a.output);t.status='done';
    if(id==='T07'){j.candidates.push(copy(t.out));j.stage='built';if(j.resources.config.ci.trigger==='候选生成时自动运行')verify(j);}
    ready(j);return true;
  }
  function complete(j,id,broken=false){
    if(j?.stage!=='tasks'||!gov.current(j))return false;
    const t=find(j,id);
    if(t?.status!=='running'||!t.deps.every(dep=>intact(j,find(j,dep))))return false;
    const a=recent(t);a.ended=at();
    if(broken&&t.owner==='Domain Forge'){
      log(a,'Forge 无回执 · 核对本地提交目录，无产物。重连后单独重试。');
      a.ok=false;t.status='failed';gov.event(j,a.agent,id+' 失联','无提交，下游等待');return false;
    }
    a.output=copy(produce(j,t));
    if(t.components.length)a.output.dependencies=copy(t.components);
    if(a.response)a.output.reviewResponse=copy(a.response);
    log(a,'生成 '+t.file+' · '+A.blob(A.json(a.output)));
    a.check=id==='TV1'?a.output.ok:id==='T02'?a.output.op===j.r.op:id==='T06'?a.output.validation.ok:
      id==='T03'?a.output.requester==='approval.decide'&&!a.output.self:!!a.output;
    log(a,t.validator+' · '+(a.check?'PASS':'FAIL')+' · '+(id==='T03'?'公开入口与身份约束，等额实测留给 I02':t.accept));
    if(!a.check){a.ok=false;t.status='failed';gov.event(j,t.validator,'检查失败 '+id,'未发布产物');return false;}
    const prior=t.runs.slice().reverse().find(x=>x.sha);
    const parents=[...new Set([...(prior?[prior.sha]:[]),...(a.inputs.length?a.inputs.map(x=>x.sha):[j.planCommit])])];
    a.sha=A.commit(j.repo,a.branch,t.agent,j.key+' '+id+' · '+t.title+' · A'+a.n,a.ended,parents,{[t.file]:A.json(a.output)});
    log(a,'记录提交 '+a.sha+' · '+a.branch);
    t.status='review';
    if(t.human){log(a,'等待人工查看差异并批准该提交');gov.event(j,t.agent,id+' 提请复核',t.accept,a.sha);return true;}
    return decide(j,id,true,'样例检查通过，按已确认的自动策略接收',true);
  }
  function runReady(j,broken=false,all=false){
    if(j?.stage!=='tasks')return;
    for(let i=0;i<j.tasks.length;i++){
      const batch=j.tasks.filter(t=>t.status==='ready'&&start(j,t.id));
      if(!batch.length)break;
      for(const t of batch)complete(j,t.id,broken);
      if(!all)break;
    }
    const next=j.tasks.find(t=>['failed','review','running','paused'].includes(t.status))||j.tasks.find(t=>t.status==='ready');
    j.selected=next?.id||'T07';
  }
  // Only for loading the explicitly labelled synthetic examples.
  function fixturePlan(j,policy='auto'){
    return gov.approveSource(j,j.r.op,'预置样例 · 核对合成条款')&&
      gov.confirmDesign(j,policy,'parallel','预置样例 · 确认复用与接口')&&plan(j)&&freezePlan(j,'预置样例 · 已检查任务写集与依赖');
  }

  function produce(j,t) {
    const r=j.r, get=id=>find(j,id)?.out;
    const rule=get('T01'), threshold=+r.limit;
    switch(t.id) {
      case 'T01': return {design:A.oid(j.review.design),source:r.policy,amount:'positive integer',op:r.op,missing:'待补证',
        equal:r.op==='gte'?'待主管审批':'免主管审批',allowSelf:false,pricing:pricing(r)};
      case 'T02': return {entry:'approval.decide',op:rule.op,parameter:'policy.limit',sideEffects:[],
        package:'1.'+(j.id-1)+'.0'};
      case 'T03': return {requester:'approval.decide',reviewerOp:j.stale?(rule.op==='gt'?'gte':'gt'):rule.op,
        route:'review/inbox',self:rule.allowSelf,revision:j.repair+1};
      case 'T04': return {cases:[threshold-1,threshold,threshold+1,null],equal:rule.equal,missing:rule.missing};
      case 'T05': return {entry:'quote.calculate',package:'1.0.0',mode:'integer',bulk:false};
      case 'T08':return {cases:copy(j.review.extra)};
      case 'TV1':{
        const pkg=get('T02'),sample=get('T04'),b={...r,op:pkg.op};
        const checks=[['公开入口',pkg.entry==='approval.decide'],['等额',outcome(b,sample.cases[1])===sample.equal],
          ['缺证',outcome(b,threshold,false)===sample.missing]];
        if(pricing(r))checks.push(['报价',(get('T05')||j.previous?.quoteArtifact)?.entry==='quote.calculate'&&quote(r,3)===3*Number(r.price)]);
        for(const c of get('T08')?.cases||[])checks.push([c.id,outcome(b,c.amount)===c.expected]);
        return {checks,ok:checks.every(x=>x[1]),consumer:'本地独立数据样例 · SDK NOT_RUN'};
      }
      case 'T06': return {admin:j.domain+'-ADMIN',pkg:get('T02'),ux:get('T03'),scenarios:get('T04'),validation:get('TV1'),additional:get('T08')?.cases||[],
        pricing:get('T05')||(pricing(r)?j.previous?.quoteArtifact:null),blueprint:j.input};
      case 'T07': return {key:j.key+'-RC'+(j.candidates.length+1),assembly:get('T06'),
        source:j.source,plan:j.planId,toolchain:j.resources.key,components:copy(j.resources.components),commits:j.tasks.filter(q=>q.id!=='T07').map(q=>[q.id,accepted(q).sha]),version:fmt(j.n),target:'staging',inputs:j.tasks.filter(x=>x.id!=='T07').map(x=>[x.id,stamp(x.out)])};
    }
  }
  const latest=j=>j?.candidates?.[j.candidates.length-1];
  function candidate(j) {
    const c=latest(j),a=c.assembly;
    return {components:copy(c.components),toolchain:c.toolchain,n:j.n,r:copy(j.r),pkg:a.pkg.package,app:j.previous&&!j.repair&&j.type!=='components'?j.previous.app:'1.'+(j.id-1)+'.'+j.repair,
      quote:a.pricing?.package||null,quoteArtifact:a.pricing||null,job:j.id,rc:c.key,artifact:stamp(c),ux:a.ux};
  }
  function suites(j) {
    const rc=latest(j), a=rc.assembly, r=j.r, b={...r,op:a.pkg.op};
    const threshold=+r.limit;
    const cases=[];
    function check(id,group,title,source,task,input,expected,value) {
      cases.push({id,group,title,source,task,input,expected:String(expected),actual:String(value),
        status:expected===value?'PASS':'FAIL'});
    }
    const testOrder=(who,repeat)=>{
      const fixture={live:{...candidate(j),r:b},orders:[]};
      const o=order(fixture,threshold+1);
      if(!o || o.state!=='待主管审批') return '未进入审批';
      approve(fixture,o,who,repeat);
      if(repeat){o.unknown=false;approve(fixture,o,who);}
      return o.events;
    };
    const [low,equal,high]=a.scenarios.cases;
    const match=r.op==='gte'?'待主管审批':'免主管审批';
    check('U01','单元','阈值下界','R17','T02',low,low===0?'拒绝':'免主管审批',outcome(b,low));
    check('U02','单元','等额判定','C8','T02',equal,match,outcome(b,equal));
    check('U03','单元','超过阈值','R17','T02',high,'待主管审批',outcome(b,high));
    check('U04','单元','缺证不放行','S3','T04','缺少制度','待补证',outcome(b,high,false));
    check('I01','集成','审批包公开入口','R17','T02','加载入口','approval.decide',a.pkg.entry);
    check('I02','集成','审批端等额待办','W4','T03',equal,match,outcome({...b,op:a.ux.reviewerOp},equal));
    check('I03','集成','管理后台身份','W1','T06','apps/admin/',j.domain+'-ADMIN',a.admin);
    check('E01','端到端','申请人自批','W4','T06','同一身份 · 事件数',0,testOrder('self',false));
    check('E02','端到端','写后断连再查询','W4','T06','重复确认 · 事件数',1,testOrder('manager',true));
    check('R01','回归','原策略不漂移','R17','T04','旧版等额',j.previous?.r.op==='gte'?'待主管审批':'免主管审批',
      outcome(j.previous?.r||{...r,op:'gt'},j.previous?.r.limit||r.limit));
    if(pricing(r)) {
      check('R02','回归','普通报价','Q2',find(j,'T05')?'T05':'T06','3 件',3*Number(r.price),a.pricing?quote(r,3):'缺包');
      check('R03','回归','负数量拒绝','Q2',find(j,'T05')?'T05':'T06','−1 件','拒绝',quote(r,-1));
      check('R04','回归','优惠未就绪','S5',find(j,'T05')?'T05':'T06','批量','优惠未就绪',quote(r,3,'bulk'));
    }
    for(const [i,ref] of j.resources.rules.entries()){
      if((j.previous?.components||api.resources.initial().pins)[ref.id]===ref.v)continue;
      const key=ref.id+'@'+ref.v,consumed=find(j,ref.task).out.dependencies||[];
      check('C'+String(i+1).padStart(2,'0'),'回归','组件版本与任务产物一致',ref.id,ref.task,key,key,
        consumed.find(x=>x===key&&rc.components[ref.id]===ref.v)||'未绑定');
    }
    for(const extra of a.additional)check(extra.id,'回归','补充 · '+extra.why,'SAP1','T08',extra.amount,extra.expected,outcome(b,extra.amount));
    return cases;
  }
  const lastRun=j=>j?.runs?.[j.runs.length-1];
  function ciReceipt(j,c,n,rows,offline){
    const k=j.resources.config.ci;
    return {provider:k.provider,pipeline:k.pipeline,runner:k.runner,run:j.key+'-CI-'+n,subject:A.oid(c),
      commit:accepted(find(j,'T07'))?.sha,profile:j.resources.key,
      state:offline?'NO_RUNNER':rows.some(r=>r.status==='FAIL')?'FAILED':rows.some(r=>r.status!=='PASS')?'PARTIAL':'PASSED'};
  }
  function gate(j) {
    const run=lastRun(j),c=latest(j);
    if (!run||!c||!same(c,run.manifest)||run.target!==c.target||c.target!=='staging'||
      !gov.current(j)||!c.assembly.validation.ok||!j.tasks.every(t=>intact(j,t))||j.input!==stamp(j.blueprint)||c.assembly.blueprint!==j.input||
      c.version!==fmt(j.n)||!same(c,find(j,'T07').out)) return false;
    const expected=suites(j);
    return same(run.ci,ciReceipt(j,c,run.id,expected,false)) && expected.length>0 && same(run.rows,expected) && expected.every(r=>r.status==='PASS');
  }
  function verify(j,group='全部',offline=false) {
    if (!j||!['built','mismatch','verified'].includes(j.stage)) return false;
    const c=latest(j);
    const rows=suites(j).map(x=>!offline&&(group==='全部'||x.group===group)?x:{...x,actual:'—',status:'NOT_RUN'});
    const run={id:j.runs.length+1,manifest:copy(c),target:c.target,time:at(),rows};
    run.ci=ciReceipt(j,c,run.id,rows,offline);
    j.runs.push(run);gov.event(j,'测试负责人','运行测试 · '+group,rows.filter(r=>r.status==='PASS').length+'/'+rows.length+' 通过',c.key);
    const pass=gate(j);
    j.stage=pass?'verified':rows.some(x=>x.status==='FAIL')?'mismatch':'built';
    return pass;
  }
  function repair(j) {
    if(j?.stage!=='mismatch'||!lastRun(j).rows.some(x=>x.id==='I02'&&x.status==='FAIL')) return false;
    gov.event(j,'测试负责人','从 I02 创建修复','保留原候选，重建失效范围',latest(j).key);
    j.stale=false; j.repair++; j.stage='tasks'; j.selected='T03'; j.tab='dag';
    const invalid=new Set(['T03']);
    for(const t of j.tasks)if(t.deps.some(dep=>invalid.has(dep)))invalid.add(t.id);
    j.invalidated=[...invalid];
    for (const t of j.tasks) if(invalid.has(t.id)) {
      t.out=null; t.status='waiting';
    }
    ready(j);
    return true;
  }
  function release(d,reason='样例发布负责人确认') {
    const j=pending(d);
    if (!j||!reason.trim()||j.stage!=='verified'||!gate(j)||!qualification.qualified(j)||!same(d.live,j.previous)||d.incident) return false;
    gov.event(j,'发布负责人','锁定交付','测试 #'+lastRun(j).id+' · '+reason.trim(),latest(j).key);j.stage='delivered';
    j.lock={candidate:copy(latest(j)),test:lastRun(j).id,packet:qualification.packageIndex(j),reason:reason.trim(),role:'发布负责人（角色演练）',when:at()};
    j.deployment={phase:'waiting',checks:[]};
    return true;
  }
  function checks(x,bad,broken=false) {
    const r=x.r;
    return [
      ['加载审批包','v'+x.pkg,'v'+x.pkg],
      ['订单存储读写','可用',broken?'写入超时':'可用'],
      ['审批端绑定',symbol(r),bad?'未绑定':symbol({op:x.ux.reviewerOp})],
      ['等额业务回放',outcome(r,r.limit),bad?'无响应':outcome({...r,op:x.ux.reviewerOp},r.limit)],
      ...(pricing(r)?[['普通报价 × 3',String(3*Number(r.price)),String(quote(r,3))]]:[])
    ].map(([label,expected,actual])=>({label,expected,actual,ok:expected===actual}));
  }
  const healthy=rows=>rows.length>0&&rows.every(x=>x.ok);
  function deploy(d,bad=false) {
    const j=pending(d);
    if (!j||j.stage!=='delivered'||j.lock.test!==lastRun(j)?.id||!same(j.lock.candidate,latest(j))||!gate(j)||!lockCurrent(j)||d.incident||!same(d.live,j.previous)) return false;
    const rows=checks(candidate(j),bad);
    j.deployment.checks.push({time:at(),rows});
    gov.event(j,'运维负责人','部署并冒烟',healthy(rows)?'通过':'保留原版本',latest(j).key);j.deployment.phase=healthy(rows)?'canary':'failed';
    d.tech.push(latest(j).key+' · 预发布冒烟'+(healthy(rows)?'通过':'失败'));
    return healthy(rows);
  }
  function activate(d) {
    const j=pending(d);
    if (d.incident||j?.stage!=='delivered'||j.deployment.phase!=='canary'||!gate(j)||!lockCurrent(j)||
        !same(j.deployment.checks.slice(-1)[0]?.rows,checks(candidate(j),false))||
        j.lock.test!==lastRun(j)?.id||!same(j.lock.candidate,latest(j))||!same(d.live,j.previous)) return false;
    gov.event(j,'运维负责人','确认切换','启用并回读',latest(j).key);d.live=candidate(j);d.history.push(copy(d.live));j.stage='active';
    d.tech.push(d.live.rc+' · 已切换并回读');return true;
  }
  function incident(d) {
    if(!d.live||d.incident) return false;
    d.incident=true;
    d.faults=d.faults||[];
    d.faults.push({rc:d.live.rc,when:at(),phase:'alert',runs:[]});
    d.tech.push(d.live.rc+' · 写入超时，已暂停业务写入');
    return true;
  }
  function diagnose(d,action) {
    if(!d.incident) return false;
    const f=d.faults[d.faults.length-1];
    if (action==='fix' && f.phase==='isolated') {
      f.phase='patched';d.tech.push('恢复连接池配置 · 等待回归');return true;
    }
    if (action!=='probe') return false;
    const rows=checks(d.live,false,f.phase!=='patched');
    f.runs.push({time:at(),rows});
    f.phase=healthy(rows)?'closed':'isolated';
    d.incident=!healthy(rows); d.tech.push(d.incident?'定位存储写入超时':'回归通过 · 恢复写入');
    return true;
  }
  function rollback(d) {
    if(d.history.length<2||pending(d)||d.queue||d.incident) return false;
    const prev=d.history[d.history.length-2];
    const rows=checks(prev,false);
    if (!healthy(rows)) return false;
    d.history.pop();d.live=copy(prev);
    d.rollbackCheck={when:at(),n:prev.n,rows};d.tech.push('回退至 '+fmt(prev.n)+' · 已复验');return true;
  }
  function pin(d,v,j) {
    j.blueprint=graph(d,v);j.input=stamp(j.blueprint);j.domain=d.id;
    j.key=d.id+'-B'+String(j.id).padStart(2,'0');j.tab='analysis';j.tasks=[];
    return gov.begin(d,v,j);
  }
  const factory=typeof makeQualification==='function'?makeQualification:require('./qualification.js');
  const qualification=factory(api,{latest,lastRun,gate,candidate,accepted,find,checks,healthy});
  const lockCurrent=j=>qualification.qualified(j)&&same(j.lock?.packet,qualification.packageIndex(j));
  return {qualification,pricing,stamp,plan,freezePlan,decide,fixturePlan,accepted,intact,find,start,complete,pause,runReady,latest,candidate,suites,lastRun,
    gate,verify,repair,release,deploy,activate,checks,healthy,incident,diagnose,rollback,pin};
}
if(typeof module!=='undefined' && module.exports) module.exports=makeEngineering;
