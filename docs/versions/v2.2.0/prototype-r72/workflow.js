'use strict';

// Local, deterministic fixtures for design review. Every task produces data used downstream.
function makeEngineering(api) {
  const {copy, same, pending, graph, outcome, quote, order, approve, fmt}=api;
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
    if (!same(j.blueprint,graph({id:j.domain},j)) || j.input!==stamp(j.blueprint)) return false;
    const price=pricing(j.r),makePrice=price&&!j.previous?.quoteArtifact;
    const quoteRefs=price?['Q2','S5']:[];
    const ids=j.blueprint['@graph'].map(n=>n['@id'].split(':').pop());
    const tasks=[
      task('T01','定义行为契约','Tally', ['W1','W4','S3','R17','C8',...quoteRefs],[],
        'engineering/approval.contract.json','从来源提取输入、判断条件和异常出口，区分审批决策与写入权限。','缺证不能默认免审，禁止申请人自批。','W02 · W03 · K01'),
      task('T02','生成审批包','Domain Forge',['R17','S3'],['T01'],
        'packages/approval/decide.json','将比较方式固化，运行时传入策略阈值。只返回决策，不写入订单。','金额、阈值有效。契约与 C8 等额输入一致。','W05 · W12 · K03'),
      task('T03','绑定申请与审批端','Domain UX',['W1','W4','R17'],['T01'],
        'apps/reviewer/bindings.json','申请端显示申请结果，审批端按同一决策筛选待办。结果不明先查询。','等额订单在两端可见性一致，禁用自批。','W07 · W12 · K03'),
      task('T04','生成边界场景','Domain Simulator',['C8','R17'],['T01'],
        'tests/scenarios/approval.json','固定小于、等于、大于阈值与缺证输入，不修改实现。','阈值为 1 时下界 0 应拒绝。保留缺证出口。','W14 · K05'),
      ...(makePrice?[task('T05','生成报价包','Domain Forge',['Q2','S5'],['T01'],
        'packages/quote/calculate.json','按最小货币单位计算普通报价。无价或价目冲突时不返回金额。','三件合计正确，负数拒绝，不能默认使用普通价计算优惠。','W12 · K03')]:[]),
      task('T06','组装应用','本地 Agent',['W1','W4',...quoteRefs],['T02','T03','T04',...(makePrice?['T05']:[])],
        'apps/admin/assembly.json','从前置产物读取契约、端绑定和公开场景，保留原后台与历史订单。','装配清单中包、蓝图及使用端均可追溯。','W17 · K08'),
      task('T07','封装候选','Tally',['W1','C8'],['T06'],
        'dist/release-manifest.json','锁定本次组合，交给测试工作区。每次修复都新建候选。','写入应用、包、快照、场景及目标环境。单独运行交付测试。','W13 · W19 · K07')
    ];
    if (tasks.some(t=>t.refs.some(k=>!ids.includes(k)))) return false;
    j.tasks=tasks; j.stage='tasks'; j.selected='T01'; j.runs=[]; j.candidates=[];
    j.tab='dag'; j.repair=0; j.stale=false;
    ready(j);
    return true;
  }
  function ready(j) {
    for(const t of j.tasks) if(['waiting','ready'].includes(t.status))
      t.status=t.deps.every(id=>find(j,id).status==='done')?'ready':'waiting';
  }
  function start(j,id) {
    if (!j||j.stage!=='tasks') return false;
    ready(j);
    const t=find(j,id);
    if(!t||!['ready','failed','paused'].includes(t.status)||
        !t.deps.every(dep=>find(j,dep).status==='done')||
        j.tasks.some(x=>x.status==='running'&&x.file===t.file)) return false;
    if (t.status!=='paused') t.runs.push({n:t.runs.length+1,started:at(),model:j.model,
      log:['读取 '+j.key+' · '+j.input,'写入范围 '+t.file,
        ...t.deps.map(k=>'读取 '+k+' / '+stamp(find(j,k).out))]});
    else t.runs[t.runs.length-1].log.push('继续当前尝试');
    t.status='running';
    return true;
  }
  function pause(j,id) {
    const t=find(j,id);
    if (j.stage!=='tasks'||!t||t.status!=='running') return false;
    t.runs[t.runs.length-1].log.push('保留输入并暂停'); t.status='paused'; return true;
  }
  function produce(j,t) {
    const r=j.r, get=id=>find(j,id)?.out;
    const rule=get('T01'), threshold=+r.limit;
    switch(t.id) {
      case 'T01': return {source:r.policy,amount:'positive integer',op:r.op,missing:'待补证',
        equal:r.op==='gte'?'待主管审批':'免主管审批',allowSelf:false,pricing:pricing(r)};
      case 'T02': return {entry:'approval.decide',op:rule.op,parameter:'policy.limit',sideEffects:[],
        package:'1.'+(j.id-1)+'.0'};
      case 'T03': return {requester:'approval.decide',reviewerOp:j.stale?(rule.op==='gt'?'gte':'gt'):rule.op,
        route:'review/inbox',self:rule.allowSelf,revision:j.repair+1};
      case 'T04': return {cases:[threshold-1,threshold,threshold+1,null],equal:rule.equal,missing:rule.missing};
      case 'T05': return {entry:'quote.calculate',package:'1.0.0',mode:'integer',bulk:false};
      case 'T06': return {admin:j.domain+'-ADMIN',pkg:get('T02'),ux:get('T03'),scenarios:get('T04'),
        pricing:get('T05')||(pricing(r)?j.previous?.quoteArtifact:null),blueprint:j.input};
      case 'T07': return {key:j.key+'-RC'+(j.candidates.length+1),assembly:get('T06'),
        version:fmt(j.n),target:'staging',inputs:j.tasks.filter(x=>x.id!=='T07').map(x=>[x.id,stamp(x.out)])};
    }
  }
  function complete(j,id,broken=false) {
    if(!j||j.stage!=='tasks') return false;
    const t=find(j,id);
    if(t?.status!=='running') return false;
    const run=t.runs[t.runs.length-1];
    run.ended=at();
    const error=broken&&t.owner==='Domain Forge';
    if (error) {
      run.log.push('Forge 无回执 · 无产物，下游等待'); t.status='failed';
    } else {
      t.out=produce(j,t);
      run.output=copy(t.out); run.log.push('生成 '+t.file+' · '+stamp(t.out)); t.status='done';
    }
    run.ok=!error;
    if(id==='T07'&&!error) {
      j.candidates.push(copy(t.out)); j.stage='built';
    }
    ready(j);
    return !error;
  }
  function runReady(j,broken=false,all=false) {
    if(j?.stage!=='tasks') return;
    for (let i=0;i<j.tasks.length;i++) {
      const batch=j.tasks.filter(t=>t.status==='ready');
      if(!batch.length) break;
      batch.forEach(t=>start(j,t.id));
      batch.forEach(t=>complete(j,t.id,broken));
      if(!all) break;
    }
    const next=j.tasks.find(t=>['failed','running','paused'].includes(t.status))||j.tasks.find(t=>t.status==='ready');
    j.selected=next?.id||'T07';
  }
  const latest=j=>j?.candidates?.[j.candidates.length-1];
  function candidate(j) {
    const c=latest(j),a=c.assembly;
    return {n:j.n,r:copy(j.r),pkg:a.pkg.package,app:j.previous&&!j.repair?j.previous.app:'1.'+(j.id-1)+'.'+j.repair,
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
    return cases;
  }
  const lastRun=j=>j?.runs?.[j.runs.length-1];
  function gate(j) {
    const run=lastRun(j),c=latest(j);
    if (!run||!c||!same(c,run.manifest)||run.target!==c.target||c.target!=='staging'||
      !same(j.blueprint,graph({id:j.domain},j))||j.input!==stamp(j.blueprint)||c.assembly.blueprint!==j.input||
      c.version!==fmt(j.n)||!same(c,find(j,'T07').out)) return false;
    const expected=suites(j);
    return expected.length>0 && same(run.rows,expected) && expected.every(r=>r.status==='PASS');
  }
  function verify(j,group='全部') {
    if (!j||!['built','mismatch','verified'].includes(j.stage)) return false;
    const c=latest(j);
    const rows=suites(j).map(x=>group==='全部'||x.group===group?x:{...x,actual:'—',status:'NOT_RUN'});
    const run={id:j.runs.length+1,manifest:copy(c),target:c.target,time:at(),rows};
    j.runs.push(run);
    const pass=gate(j);
    j.stage=pass?'verified':rows.some(x=>x.status==='FAIL')?'mismatch':'built';
    return pass;
  }
  function repair(j) {
    if(j?.stage!=='mismatch'||!lastRun(j).rows.some(x=>x.id==='I02'&&x.status==='FAIL')) return false;
    j.stale=false; j.repair++; j.stage='tasks'; j.selected='T03'; j.tab='dag';
    for (const t of j.tasks) if(['T03','T06','T07'].includes(t.id)) {
      t.out=null; t.status='waiting';
    }
    ready(j);
    return true;
  }
  function release(d) {
    const j=pending(d);
    if (!j||j.stage!=='verified'||!gate(j)||!same(d.live,j.previous)||d.incident) return false;
    j.stage='delivered';
    j.lock={candidate:copy(latest(j)),test:lastRun(j).id,when:at()};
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
    if (!j||j.stage!=='delivered'||j.lock.test!==lastRun(j)?.id||!same(j.lock.candidate,latest(j))||!gate(j)||d.incident||!same(d.live,j.previous)) return false;
    const rows=checks(candidate(j),bad);
    j.deployment.checks.push({time:at(),rows});
    j.deployment.phase=healthy(rows)?'canary':'failed';
    d.tech.push(latest(j).key+' · 预发布冒烟'+(healthy(rows)?'通过':'失败'));
    return healthy(rows);
  }
  function activate(d) {
    const j=pending(d);
    if (d.incident||j?.stage!=='delivered'||j.deployment.phase!=='canary'||!gate(j)||
        !same(j.deployment.checks.slice(-1)[0]?.rows,checks(candidate(j),false))||
        j.lock.test!==lastRun(j)?.id||!same(j.lock.candidate,latest(j))||!same(d.live,j.previous)) return false;
    d.live=candidate(j);d.history.push(copy(d.live));j.stage='active';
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
    return j;
  }
  return {pricing,stamp,plan,find,start,complete,pause,runReady,latest,candidate,suites,lastRun,
    gate,verify,repair,release,deploy,activate,checks,healthy,incident,diagnose,rollback,pin};
}
if(typeof module!=='undefined' && module.exports) module.exports=makeEngineering;
