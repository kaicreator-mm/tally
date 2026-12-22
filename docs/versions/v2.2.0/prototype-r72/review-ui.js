const G=demo.gov,A=demo.archive,K=demo.kb;
const short=sha=>sha?'<code>'+esc(sha.slice(0,10))+'</code>':'—';
const taskBtn=id=>btn('task:'+id,id,'','link');
const fileBtn=id=>btn('file:'+id,id,'','link');
const shaBtn=sha=>sha?btn('commit:'+sha,short(sha),'','link'):'尚无提交';
const sourceLabel=x=>x.review.phase==='source'?'领域复核':'工程设计';
const stageOf=x=>x.stage==='plan'?sourceLabel(x):stages[x.stage];
const dt=s=>s?new Date(s).toLocaleString('zh-CN',{hour12:false}):'—';
function nextStep(x){
  if(x.stage==='plan')return x.review.phase==='source'?['analysis','业务复核人','读来源、处理阻断、确认口径']:['design','工程负责人','补用例、审契约、生成计划'];
  if(x.stage==='planning')return ['dag','计划复核人','检查依赖与写入范围，批准或退回'];
  if(x.stage==='tasks'){
    const waiting=x.tasks.filter(t=>t.status==='review');
    if(waiting.length)return ['dag','人工复核人',waiting.map(x=>x.id).join('、')+' 待核对提交',waiting[0].id];
    const err=x.tasks.find(t=>t.status==='failed');
    if(err)return ['dag','执行负责人',err.id+' 处理驳回或重试',err.id];
    return ['runs','执行负责人','查看并发任务、日志与提交'];
  }
  if(x.stage==='active'||x.stage==='delivered')return ['ops','运维负责人',x.stage==='active'?'巡检、诊断与恢复':'冒烟通过后确认切换'];
  return ['release','测试与发布负责人',x.stage==='verified'?'完成独立验收、冻结与发布资格核查':x.stage==='mismatch'?'定位失败用例并决定修复':'执行同一候选的完整测试'];
}
function workQueue(){
  const lines=state.domains.map((item,i)=>{
    const job=demo.pending(item);
    if(!job&&!item.feedback&&!item.incident)return '';
    const [tab,who,what,id]=item.incident?['ops','运维负责人','恢复写入']:item.feedback?['rules','领域维护人','退回补充 · '+item.feedback.file]:nextStep(job);
    const agents=(job?.tasks||[]).filter(t=>t.status==='running').map(t=>t.agent+' / '+t.id);
    return row('ClipboardCheck',esc(item.name)+'　'+who,esc(what)+(agents.length?'　·　执行中 '+agents.join('、'):''),
      btn('resume:'+i,'处理','ArrowRight','link'));
  }).join('');
  return lines?panel('需要处理',lines,pill('本地角色演练','blue')):'';
}
function glossary(){
  return `<details><summary>查看 BP/0.2 蓝图规范与读法</summary>
    <p>后台维护唯一知识版本。以 D0 为入口，按稳定 ID 递归收齐依赖。每个 YAML 文件采用 YAML 1.2 允许的 JSON 子集。布局不影响语义，缺少来源、引用或语义验证资料会阻止交接。</p>
    ${list(['层次','定义位置','核对内容'],[
      ['业务要求','domain、concepts、knowledge','业务根、目标、术语、断言、选区与排除项'],
      ['判据','sources、rules、policies','来源、成立条件、参数及无效时的出口'],
      ['业务组织','workflows、elements、relationships','协作端、职责与全局不变量。补证可回环'],
      ['语义验证 SAP','assurance、scenarios','独立问题、适用来源、正例、反例与异常预期'],
      ['只读交换','exchange','JSON-LD 与清单，绑定源树、文件版本及引用闭包'],
      ['工程转换','Tally 工程设计','从 SAP 提取执行验证 ECP，另行派生无环任务依赖']
    ])}
    <p>源树与文件编号是 Git 对象号。样例证据仅供推演，独立审查和正式 SDK 资格未验证。完整规范随蓝图 ZIP 一同导出。</p></details>`;
}
function explorer(x=null){
  const b=x?G.bundleOf(x):K.bundle(d,v),n=x?x.n:v.n,holder=x||d;
  const compareTo=d.revisions.find(p=>p.n===n-1);
  const diff=K.changes(b,compareTo?K.bundle(d,compareTo):null),items=b.items;
  const file=items.find(n=>n.id===holder.file)||items.find(n=>n.id==='S3');
  const mode=holder.view||'files',flag=b.errors.length?pill('检查失败','danger'):pill(items.length+' 个源文件 · 引用完整','ok');
  const side=`<div class="filelist"><input type="search" data-field="lookup" placeholder="搜索路径、名称或 ID" aria-label="搜索蓝图">${[...items].sort((a,b)=>a.path.localeCompare(b.path)).map(n=>
    `<button class="path ${file.id===n.id?'selected':''}" data-act="file:${n.id}"><b>${esc(n.path.slice(10))}</b><small>${esc(n.title)}</small></button>`).join('')}</div>`;
  const incoming=items.filter(n=>n.refs.includes(file.id)).map(n=>n.id);
  const linked=(x?.tasks||[]).filter(t=>t.refs.includes(file.id));
  const tree=K.closure(items,file.id,true);
  const contracts=x?.review.design?.contracts.filter(c=>tree.includes(c.sap))||[];
  const openFile=`<div class="filedetail"><div class="caption">${file.path}　${short(b.manifest.files[file.path])}</div><h2>${file.id}　${esc(file.title)}</h2>
    ${Object.entries(file.data).map(([k,val])=>line(esc(k),esc(Array.isArray(val)?val.join(' · '):val))).join('')}
    ${line('引用',file.refs.map(fileBtn).join('　')||'无')+line('被引用',incoming.map(fileBtn).join('　')||'无')}
    ${linked.length?line('直接关联任务',linked.map(t=>taskBtn(t.id)).join('　')):''}
    ${contracts.length?line('关联检查',contracts.flatMap(c=>c.tests).join(' · ')):''}
    <details><summary>源文件 · YAML 1.2</summary>${codebox(b.files[file.path])}</details>
    ${x&&x.stage==='plan'?reviewInput(x,file):''}</div>`;
  const views={
    files:()=>`<div class="explorer">${side}${openFile}</div>`,
    links:()=>list(['文件','含义','直接引用','上游引用者'],items.map(t=>[fileBtn(t.id),esc(t.title),t.refs.map(fileBtn).join('　')||'—',items.filter(q=>q.refs.includes(t.id)).map(q=>fileBtn(q.id)).join('　')||'—'])),
    diff:()=>`<p>${compareTo?version(compareTo)+' → '+version({n}):'首版选区'}　·　影响沿引用反向传播。点击 ID 查看定义。</p>`+
      diff.filter(c=>c.kind!=='保持').map(c=>`<details><summary>${c.id}　${c.kind}　·　${esc((c.after||c.before).title)}　·　影响 ${c.impact.length} 项</summary>${c.after?fileBtn(c.id):''}${line('影响范围',c.impact.map(fileBtn).join('　')||'无')+codebox({原定义:c.before||null,本次:c.after||null})}</details>`).join('')+
      '<p>未变更 '+diff.filter(c=>c.kind==='保持').length+' 项</p>',
    exchange:()=>line('源树',b.manifest.sourceTree)+line('生成图',b.manifest.graphBlob)+line('排除',b.manifest.excluded.join(' · '))+
      '<details open><summary>manifest.json</summary>'+codebox(b.manifest)+'</details><details><summary>blueprint.jsonld</summary>'+codebox(b.graph)+'</details>'
  };
  return `<div id="blueprint">${panel('领域蓝图 · '+version({n}),glossary()+
    `<p>${esc(b.manifest.domain)} / blueprint/　${short(b.manifest.sourceTree)}　·　${b.manifest.scope.join('、')}　·　${b.manifest.excluded.join('、')}</p>`+
    (b.errors.length?note(esc(b.errors.join('；')),'warning'):'')+
    tabs([['files','文件'],['links','关系与引用'],['diff','版本差异'],['exchange','快照清单']],mode,'view')+views[mode](),
    actions(flag,btn('zip-bp','蓝图 ZIP','Download')))} </div>`;
}
function reviewInput(x,file){
  return '<hr>'+field('针对 '+file.id+' 的意见或补充','commentText',x.comments[x.file]||'',false,280)+
    actions(btn('block-file','要求答复','CircleAlert'),btn('add-note','记录说明','Plus'))+
    '<small>阻断意见须答复并复核。业务定义有误时退回原后台修改。补充说明随批次归档。</small>';
}
function threads(x){
  return x.review.issues.map(q=>`<div class="threaditem"><b>${fileBtn(q.file)}　#${q.id}　${q.blocking?({open:'待答复',answered:'待复核',closed:'已关闭'})[q.status]:'说明'}</b>
    <p>${esc(q.text)}</p>${q.answer?note('领域维护人答复　'+esc(q.answer)):''}
    ${x.stage==='plan'&&q.status!=='closed'?q.status==='open'?field('补充依据或澄清 · 领域维护人','reply'+q.id,x['reply'+q.id]||'',false,240)+btn('answer:'+q.id,'提交答复'):btn('resolve:'+q.id,'复核并关闭意见','Check'):''}</div>`).join('');
}
function sourceReview(x){
  const a=x.review,open=G.openNotes(x),editing=x.stage==='plan'&&a.phase==='source';
  const after=editing?panel('业务复核 · 确认本次范围',
    note('阅读 S3，再核对 R17、P1、W4、C8 和 SAP1。若口径不同，先答复文件意见或退回后台。这里采用本地角色演练。')+
    actions(...['S3','R17','P1','W4','C8','SAP1','G1',...(demo.pricing(x.r)?['S5','Q2']:[])].map(fileBtn))+
    line('来源',esc(x.r.policy))+line('首版范围',x.manifest.scope.join('、'))+line('暂缓',x.manifest.excluded.join('、'))+
    select('按来源独立判断 · 金额恰好 '+x.r.limit+' 时','judgement',[['','请选择处理方式'],['gt','免主管审批'],['gte','交主管审批']],x.judgement||'')+
    field('复核依据或退回原因','verdict',x.verdict||'',false,240)+
    actions(mainBtn('accept-source','确认范围，进入工程设计',!!open.length),btn('send-back','退回后台修订')),
    pill(open.length?open.length+' 项待处理':'待人工判断',open.length?'danger':'warn')):
    panel('领域复核记录',line('已确认的判断',rule(x.r))+line('复核依据',esc(a.semantic?.reason||'尚未确认'))+
      actions(btn('buildtab:design','查看工程设计','ArrowRight','primary')));
  return (x.resubmission?note('重新提交自 '+x.resubmission.batch+' · '+esc(x.resubmission.reason)):'')+
    (open.length?note('还有 '+open.length+' 条意见需要处理。'+btn('jump-issues','查看意见与答复','','link'),'warning'):'')+
    explorer(x)+(a.issues.length?'<div id="issues">'+panel('文件意见与答复',threads(x))+'</div>':'')+after;
}
function designScreen(x){
  const a=x.review,design=G.design(x),editable=x.stage==='plan'&&a.phase==='design';
  if(!a.semantic)return panel('等待领域复核',note('来源和业务边界尚未确认。')+mainBtn('buildtab:analysis','查看蓝图'));
  return analyse(x)+panel('从 SAP 到执行检查 · DIS / ECP',
    list(['语义依据','接口或端','输入与结果','副作用和约束','验收','任务'],design.contracts.map(c=>[fileBtn(c.sap),c.entry,c.io,c.effect,c.tests.join(' · '),x.tasks.length?taskBtn(c.task):c.task]))+
    note('TV1 从公开包和样例独立检查。T06 只组装已经验包的产物。真实 SDK 与独立宿主验证尚未执行。'))+
    panel('补充验收与工程约束',
      (a.extra.length?list(['编号','补充原因','输入','预期'],a.extra.map(q=>[q.id,esc(q.why),q.amount,q.expected])):'<p>可用真实业务中容易出错的金额增加回放样例。补充将增加 T08、验包输入和交付必检。</p>')+
      (editable?`<div class="twins">${field('补充金额','extraAmount',x.extraAmount||'',true)}${field('业务场景或原因','extraWhy',x.extraWhy||'',false,180)}</div>${actions(btn('extra','加入回归要求','Plus'),btn('buildtab:analysis','回到文件补充意见'))}`:''))+
    (editable||a.manual.length?panel('指定额外人工复核',
      (a.manual.length?list(['任务','复核角色','必须回答的问题','操作'],a.manual.map(q=>[q.id,esc(q.role),esc(q.question),editable?btn('drop-review:'+q.id,'移除','','link'):'已绑定'])):'<p>可以指定由谁检查哪项产物。已指定的任务始终等待人工复核。</p>')+
      (editable?'<div class="twins">'+select('需要检查的交付点','checkId',[['T03','T03 · 审批端绑定'],['T02','T02 · 审批包'],['T01','T01 · 行为契约'],['T04','T04 · 边界场景'],['TV1','TV1 · 消费验证'],['T06','T06 · 应用组装'],['T07','T07 · 候选清单']],x.checkId||'T03')+
      field('负责复核的角色','checkRole',x.checkRole||'',false,30)+'</div>'+
      field('需要该角色核对什么','checkQuestion',x.checkQuestion||'',false,180)+actions(btn('add-review','加入人工复核','Plus')):'')):'')+
    (editable?panel('拆分决策 · 工程负责人',
      (a.history?.length?note('上轮退回　'+esc(last(a.history).reason),'warning'):'')+
      select('执行拓扑','topology',[['parallel','共享契约后并行 · 各工厂独立写入'],['serial','单资源串行 · 保留真实前置关系']],x.topology||a.mode)+
      select('提交复核方式','policyMode',[['key','关键任务 · T01 和 TV1 人审，其余样例自动检查'],['all','逐项人工复核'],['auto','演练自动验收 · 仍需批准计划和发布']],x.policyMode||a.policy)+
      field('确认边界、复用及验收的理由','designWhy',x.designWhy||'',false,240)+
      actions(mainBtn('plan','确认设计并生成 Task DAG 草案'),btn('send-back','退回后台修订'))):
      panel('已采用的拆分依据','<p>'+esc(a.note)+'</p>'+mainBtn('open-dag','查看任务图')));
}
function taskGraph(x){
  const levels=G.levels(x.tasks);
  const item=t=>`<button class="node ${t.status} ${x.selected===t.id?'current':''}" data-act="task:${t.id}"><span>${t.id} ${x.stage==='planning'?pill('草案'):displayTask(t)}</span><b>${t.title}</b><small>${t.agent}${t.human?' · 人审':''}</small><small>${t.deps.length?'← '+t.deps.join(' · '):'蓝图与计划'}</small></button>`;
  return '<div class="levels">'+levels.map((layer,i)=>`<div class="level"><label>第 ${i+1} 层</label><div>${layer.map(item).join('')}</div></div>`).join('')+'</div>';
}
function planScreen(x){
  const errors=G.problems(x),levels=G.levels(x.tasks);
  return panel('计划复核 · 第 '+x.review.round+' 轮',
    `<p>${x.tasks.length} 项任务，${levels.length} 层，最多 ${Math.max(0,...levels.map(l=>l.length))} 个并行位置。点击任务检查输入、允许写入、验证人和验收要求。</p>`+
    note(errors.length?esc(errors.join(' · ')):'静态检查通过 · 无环，前置完整，责任人和写集已分离，语义版本与设计相符。暂未派发。',errors.length?'warning':'success')+
    taskGraph(x)+list(['任务','直接前置与原因','写入范围','执行与验收'],x.tasks.map(t=>[taskBtn(t.id),t.reason.map(([i,r])=>i+' · '+r).join('，')||'蓝图与设计',t.file,t.agent+' → '+(t.human?esc(t.reviewRequest?.role||'人工复核'):t.validator)]))+
    note('并行方案先固定共享契约，包、端和样本分开写入。串行方案适用于单资源，会增加等待和修复时需重新核对的任务。选用 '+(x.review.mode==='serial'?'串行':'并行')+'方案。')+
    field('计划复核结论或退回理由','dagWhy',x.dagWhy||'',false,240)+
    actions(mainBtn('freeze','批准计划并开放调度',!!errors.length),btn('replan','退回补充设计'),btn('zip-job','导出草案','Download')))+
    taskReport(x,demo.find(x,x.selected));
}
function agentTable(x){
  const running=x.tasks.filter(t=>t.status==='running'),review=x.tasks.filter(t=>t.status==='review');
  return panel('Agent 执行台　'+running.length+' 执行中　·　'+review.length+' 待复核',
    executionSummary(x)+(running.length?note(running.map(t=>t.agent+' 正在执行 '+t.id+' '+t.title).join('　·　')):'')+
    (review.length?note('复核后才交给下游　'+review.map(t=>taskBtn(t.id)).join('　'),'warning'):'')+
    list(['Agent / 任务','状态','当前动作或受阻原因','尝试','提交'],x.tasks.map(t=>{
      const a=last(t.runs);
      const why=t.deps.filter(id=>demo.find(x,id).status!=='done');
      return [t.agent+'　'+taskBtn(t.id),displayTask(t),why.length?'等待 '+why.join('、'):
        t.status==='ready'?'等待领取':esc((a&&last(a.log))?.slice(25)||'等待批准计划'),a?.n||'—',shaBtn(a?.sha)];
    }))+actions(x.stage==='tasks'?btn('launch','并行启动就绪层','Play','primary',!state.online||!x.tasks.some(t=>t.status==='ready')):'',
      x.stage==='tasks'?btn('collect','收取运行中任务','Inbox','',!state.online||!running.length):'',
      btn('buildtab:dag','返回 Task DAG'),btn('zip-job','导出 Git 与证据','Download')),
    pill('本地模拟','blue'));
}
function attempts(x,t){
  return t.runs.slice().reverse().map(a=>{
    const verdict=a.cancelled?'已取消':a.decision?(a.ok?'已接收':'已驳回'):a.ok===false?'执行失败':taskStates[t.status];
    return `<details ${a===last(t.runs)?'open':''}><summary>第 ${a.n} 次 · ${a.agent} · ${verdict}</summary>
      ${line('领取记录',a.claim)+line('开始',dt(a.started))+line('执行结束',dt(a.ended))+line('分支',a.branch)+line('隔离目录',a.worktree)+line('执行器',esc(a.runner+' / '+a.host))+line('模型策略',esc(a.model))+line('配置版本',short(a.toolchain))+line('目标',esc(a.target))}
      ${line('提交',shaBtn(a.sha))}${a.decision?note(esc(a.decision.who+' · '+a.decision.reason),a.ok?'success':'warning'):''}
      ${codebox(a.log.join('\n'))}${a.output?'<details><summary>产物详情</summary>'+codebox(a.output)+'</details>':''}
    </details>`;
  }).join('');
}
function approvalControls(x,t){
  if(t.status!=='review'||x.stage!=='tasks')return '';
  const a=last(t.runs);
  return panel(esc(t.reviewRequest?.role||'人工复核')+' · '+t.id+'　'+shaBtn(a.sha),
    (t.reviewRequest?note('指定问题　'+esc(t.reviewRequest.question),'warning'):'')+
    '<p>'+esc(t.accept)+'</p>'+line('本次变更',t.file)+codebox(a.output)+
    field('通过依据或驳回原因','reviewWhy',x.reviewWhy||'',false,240)+
    actions(mainBtn('accept-task','通过本次提交'),btn('reject-task','驳回并保留记录')));
}
function journal(x){
  const rows=x.tasks.flatMap(t=>t.runs.map(a=>({t,a}))).sort((a,b)=>b.a.started.localeCompare(a.a.started));
  return agentTable(x)+panel('所有尝试 · 执行日志',rows.map(({t,a})=>`<details><summary>${dt(a.started)}　${t.id}　${a.agent}　A${a.n}　${a.cancelled?'取消':a.ok===false?'失败或驳回':a.ok?'接收':taskStates[t.status]}</summary>${actions(taskBtn(t.id),shaBtn(a.sha))}${codebox(a.log.join('\n'))}</details>`).join('')||'尚未执行')+
    panel('Git 提交记录 · 本地样例',list(['提交','作者','摘要','父提交'],x.repo.slice().reverse().map(c=>[shaBtn(c.sha),esc(c.identity.split(' ')[0]),esc(c.message),c.parents.map(shaBtn).join('　')||'根']))+
      note('这些提交可通过导出的 history.fi 在空 Git 仓库重建。未推送业务仓库，分支、Agent 和审核身份均为演示数据。'));
}
function commitView(x,hash){
  const c=x.repo.find(c=>c.sha===hash);
  if(!c)return;
  const base=x.repo.find(p=>p.sha===c.parents[0]);
  const delta=Object.keys(c.files).filter(p=>c.files[p]!==base?.files[p]);
  const content=(p,h)=>x.repo.find(z=>z.files[p]===h&&Object.prototype.hasOwnProperty.call(z.changes,p))?.changes[p];
  const a=x.tasks.flatMap(t=>t.runs).find(a=>a.sha===hash);
  modal('Git 提交 · '+short(c.sha),'<h2>'+esc(c.message)+'</h2>'+
    line('提交',c.sha)+line('源树',c.root)+line('作者',esc(c.identity))+line('分支',c.branch)+line('父提交',c.parents.map(shaBtn).join('　')||'根')+
    (a?line('复核',a.decision?esc((a.ok?'通过 · ':'驳回 · ')+a.decision.reason):'等待复核'):'')+
    '<p>以下为相对第一父提交的文件差异。</p>'+delta.map(p=>`<details ${c.changes[p]&&delta.length<8?'open':''}><summary>${base?.files[p]?'M':'A'}　${esc(p)}</summary>${base?.files[p]?'<b>原内容</b>'+codebox(content(p,base.files[p])):''}<b>本次</b>${codebox(content(p,c.files[p]))}</details>`).join('')+btn('close','返回'));
}
function historyView(x){
  return panel('审核与交接记录',note('角色仅用于流程推演。每次决定绑定当前文件树、计划、提交或候选。正式独立审查尚未执行。')+
    list(['时间','责任方','动作','理由或结果','绑定对象'],x.audit.slice().reverse().map(e=>[dt(e.time),esc(e.role),esc(e.action),esc(e.detail),
      x.repo.some(c=>c.sha===e.subject)?shaBtn(e.subject):e.subject.length===40?short(e.subject):esc(e.subject)]))+
    (x.review.history||[]).map(r=>'<details><summary>退回的计划 R'+r.draft.revision+' · '+esc(r.reason)+'</summary>'+codebox(r.draft)+'</details>').join('')+
    actions(btn('zip-job','导出批次与 Git','Download'),btn('export-job','导出完整记录','FileText')));
}
function reviewAction(act,arg){
  const x=candidateJob(),holder=state.page==='versions'?d:x;
  const msg=(ok,yes,no='请先填写结论并核对当前条件')=>ok?finish('build',yes):refresh(no);
  const toFile=()=>{$('#blueprint')?.scrollIntoView({block:'start'});$('.path.selected')?.scrollIntoView({block:'nearest'});};
  switch(act){
    case 'resume':{
      switchTo(+arg);
      if(d.incident)return go('ops');
      if(d.feedback)return go('rules');
      if(!j)return;
      const [tab,,,id]=nextStep(j);
      if(id)return projectAction('task',id);
      if(['ops','release'].includes(tab))return go(tab);
      j.tab=tab;go('build');
      if(tab==='analysis'&&G.openNotes(j).length)$('#issues')?.scrollIntoView({block:'center'});
      return;
    }
    case 'jump-issues':return $('#issues').scrollIntoView({block:'center'});
    case 'view':holder.view=arg;render();return toFile();
    case 'file':
      holder.view='files';holder.file=arg;
      if(state.page!=='versions'){x.tab='analysis';go('build');}else render();
      return toFile();
    case 'answer':case 'resolve':{
      const k='reply'+arg;
      if(!G.resolve(x,arg,x[k]))return notify('请填写答复');
      delete x[k];return refresh(act==='answer'?'请业务复核人确认答复':'已关闭本条意见');
    }
    case 'block-file':case 'add-note':
      if(!G.comment(x,x.file||'S3',x.comments[x.file]||'',act==='block-file'))return notify('请填写文件意见');
      delete x.comments[x.file];refresh('意见已记录');$('.threaditem:last-child')?.scrollIntoView({block:'center'});return;
    case 'accept-source':
      if(!G.approveSource(x,x.judgement,x.verdict||''))return refresh(G.openNotes(x).length?'存在未关闭意见，请核对蓝图':'请按制度选择等额处理并说明依据');
      return finish('build','已确认选区，请核对执行契约');
    case 'add-review':
      if(!G.requireReview(x,x.checkId||'T03',x.checkRole||'',x.checkQuestion||''))return notify('请指定复核人、检查问题，每项任务可增加一名复核人');
      x.checkRole='';x.checkQuestion='';return refresh('已加入计划要求');
    case 'drop-review':
      if(x.stage!=='plan'||x.review.phase!=='design')return;
      x.review.manual=x.review.manual.filter(q=>q.id!==arg);G.event(x,'工程负责人','移除指定复核',arg);
      return refresh();
    case 'extra':
      if(!G.supplement(x,x.extraAmount,x.extraWhy||''))return notify('请填写未重复的正整数金额和业务场景');
      x.extraAmount='';x.extraWhy='';return refresh('已补充独立回归用例');
    case 'send-back':{
      const reason=(x.review.phase==='source'?x.verdict:x.designWhy)||'';
      if(!G.returnSource(d,x,reason))return notify('请先填写退回理由');
      selected=0;state.tab='rule';return finish('rules','已退回原后台。请修订并保存新版本。');
    }
    case 'plan':
      if(!G.confirmDesign(x,x.policyMode||x.review.policy,x.topology||x.review.mode,x.designWhy||''))return notify('请说明拆分依据，确认无未处理意见');
      return msg(demo.plan(x),'已生成草案，查看任务后批准或退回');
    case 'replan':{
      const ok=G.revisePlan(x,x.dagWhy||'');
      if(ok){x.dagWhy='';x.designWhy='';}return msg(ok,'已退回工程设计，保留上轮计划');
    }
    case 'freeze':return msg(demo.freezePlan(x,x.dagWhy||''),'计划已锁定，可以开始执行');
    case 'accept-task':case 'reject-task':{
      const pass=act==='accept-task';
      if(!demo.decide(x,x.selected,pass,x.reviewWhy||''))return notify('请填写复核结论并核对提交');
      x.reviewWhy='';if(['mismatch','verified'].includes(x.stage))return finish('release','已按批次配置运行 CI 样例');
      return finish('build',pass?'已接收该提交，更新下游依赖':'已驳回，重试会产生新的尝试');
    }
    case 'launch':case 'collect':
      if(!state.online||x.stage!=='tasks')return;
      for(const t of x.tasks.filter(q=>q.status===(act==='launch'?'ready':'running'))){
        if(act==='launch')demo.start(x,t.id);else demo.complete(x,t.id,state.broken);
      }
      if(['mismatch','verified'].includes(x.stage))return finish('release','已按批次配置运行 CI 样例');
      x.tab=x.stage==='built'?'dag':'runs';return finish('build','执行状态已更新');
    case 'commit':return commitView(x,arg);
    case 'zip-bp':return saveBundle(state.page==='versions'?K.bundle(d,v):G.bundleOf(x));
    case 'zip-job':case 'archive':{
      const work=act==='archive'?d.jobs.find(job=>job.id===+arg):x;
      return saveBundle(G.bundleOf(work),work);
    }
    case 'audit':{
      const old=d.jobs.find(job=>job.id===+arg);
      return modal('批次归档 · '+old.key,old.audit.slice().reverse().map(e=>line(esc(e.role+' · '+e.action),esc(e.detail))).join('')+
        old.tasks.map(t=>'<details><summary>'+t.id+' · '+t.title+'</summary>'+t.runs.map(a=>codebox(a.log.join('\n'))).join('')+'</details>').join('')+
        actions(btn('archive:'+old.id,'下载 Git 与批次'),btn('close','关闭')));
    }
  }
}
function saveBundle(b,x){
  const files=A.evidence(b,x,blueprintSpec);
  const el=document.createElement('a');
  el.href=URL.createObjectURL(new Blob([A.zip(files)],{type:'application/zip'}));
  el.download=(x?x.key+'-evidence':b.manifest.revision+'-blueprint')+'.zip';el.click();setTimeout(()=>URL.revokeObjectURL(el.href),2500);
}
