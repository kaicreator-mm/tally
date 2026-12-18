const resultBadge=status=>pill(({PASS:'通过',FAIL:'失败',NOT_RUN:'未执行'})[status],({PASS:'ok',FAIL:'danger'})[status]);
function historyPanel() {
  if(!d.jobs.length)return '';
  return panel('构建与交付历史',d.jobs.slice().reverse().map(job=>
    `<details><summary>${job.key}　${version(job)}　${kinds[job.type]}　${job.stage==='active'?'曾启用':stages[job.stage]}</summary>
      ${line('启动时工程模型',esc(job.model))}${line('蓝图指纹',job.input)}
      ${(job.runs||[]).map(run=>line(run.manifest.key+' · #'+run.id,count(run.rows,'PASS')+'/'+run.rows.length+' 通过 · '+count(run.rows,'FAIL')+' 失败 · '+count(run.rows,'NOT_RUN')+' 未执行')).join('')}
      ${actions(btn('audit:'+job.id,'查看审核和日志'),btn('archive:'+job.id,'Git 与证据','Download'))}</details>`).join(''));
}
function summaryRows(rows) {
  return list(['检查项','预期','实测','结果'],rows.map(r=>[r.label,esc(r.expected),esc(r.actual),resultBadge(r.ok?'PASS':'FAIL')]));
}
function runSummary(x) {
  const run=demo.lastRun(x),c=demo.latest(x);
  const rows=run&&run.manifest.key===c.key?run.rows:demo.suites(x).map(row=>({...row,status:'NOT_RUN',actual:'—'}));
  const failed=rows.filter(t=>t.status==='FAIL'),passed=count(rows,'PASS');
  const which=x.filter||'全部';
  const scope=['全部',...new Set(rows.map(t=>t.group))];
  const chosen=rows.filter(t=>which==='全部'||t.group===which);
  const runnable=x.stage!=='active'&&x.stage!=='delivered';
  const banner=failed.some(t=>t.id==='I02')?`<div class="defect"><span class="caption">${ic('CircleAlert',16)} I02　集成失败</span>
    <h2>审批端使用了错误的比较方式</h2>
    <p>等额输入 ${x.r.limit}　·　契约预期 <b>${failed[0].expected}</b>　·　端侧实测 <b>${failed[0].actual}</b></p>
    <div class="patch"><code>−　reviewer.amount ${c.assembly.ux.reviewerOp==='gt'?'&gt;':'≥'} policy.limit</code>
      <code>＋　reviewer.amount ${x.r.op==='gt'?'&gt;':'≥'} policy.limit</code></div>
    <p>先核对 U02 单元判定。修复 T03 的绑定，按已批准的依赖图重做受影响任务。原测试记录和运行版本保留。</p>
    ${actions(btn('repair','创建修复并返回任务图','Wrench','primary'),btn('task:T03','检查原任务','ArrowUpRight'))}</div>`:'';
  const report=`<div class="quality"><div><b>${passed} / ${rows.length}</b> 必检通过</div>
    <div class="bar"><i style="width:${passed/rows.length*100}%"></i><i style="width:${failed.length/rows.length*100}%"></i></div>
    <div class="stats">${failed.length} 失败　${count(rows,'NOT_RUN')} 未执行</div></div>`;
  return banner+panel('测试与回归',report+
    tabs(scope.map(g=>[g,g]),which,'filter')+
    list(['用例','检查内容','输入','预期','实测','结果','追溯'],chosen.slice().sort((a,b)=>(b.status==='FAIL')-(a.status==='FAIL')).map(r=>[
      r.id,esc(r.title),esc(r.input),esc(r.expected),esc(r.actual),resultBadge(r.status),btn('task:'+r.task,r.source+' → '+r.task,'','link')]))+
    (runnable&&which!=='全部'?actions(btn('subset','仅运行所选组','FlaskConical','',!state.online)):'')+
    '<small>筛选不改变必检总数。每次运行生成独立记录，只跑单组会使其他组标为未执行。所有结果由浏览器样例计算。</small>',
    pill(demo.gate(x)?'具备交付条件':failed.length?'禁止交付':'等待完整测试',demo.gate(x)?'ok':failed.length?'danger':'warn'))+
    ((x.runs||[]).length?panel('历次测试 · 保留原始结果',x.runs.slice().reverse().map(t=>`<details><summary>${t.manifest.key}　#${t.id}　${timeLabel(t.time)}　${count(t.rows,'PASS')} / ${t.rows.length} 通过 · ${count(t.rows,'FAIL')} 失败</summary>
      ${line('CI 回执',esc(t.ci.run)+' · '+esc(t.ci.state))+line('流水线',esc(t.ci.provider+' / '+t.ci.pipeline))+line('提交与快照',shaBtn(t.ci.commit)+' / '+short(t.ci.profile))}
      ${list(['用例','预期','实测','结果'],t.rows.map(y=>[y.id,esc(y.expected),esc(y.actual),resultBadge(y.status)]))}</details>`).join('')):'');
}
function release() {
  const x=candidateJob();
  const title=head('应用交付','以同一候选、制品指纹和预发布环境核对测试与发布条件。',x?flag(x.stage):'');
  if(!x||['tasks','plan','planning'].includes(x.stage))return title+panel('本次尚无可交付候选',
    `<p>${x?'本批次 '+jobStats(x)+'。组装前不能复用旧候选的测试结论。':'先交接蓝图，执行任务并生成候选。'}</p>`+
    mainBtn('go:build','查看应用构建'))+historyPanel();
  const c=demo.latest(x),valid=demo.gate(x);
  const control=x.stage==='active'||x.stage==='delivered'?mainBtn('go:ops','前往应用运维'):
    btn('release','锁定交付','LockKeyhole','primary',!state.online||!valid||d.incident);
  return title+`<section class="card releasebar"><div><span class="caption">候选制品　/　STAGING</span><h2>${c.key}　<code>${demo.stamp(c)}</code></h2></div>
    ${actions(btn('manifest','导出清单','Download'),control)}</section>`+
    ciPanel(x)+runSummary(x)+split(panel('交付清单',ident(demo.candidate(x))+line('目标','staging · 预发布')+line('测试回执',x.lock?'#'+x.lock.test+' · 已锁定':'待锁定')+
      `<details><summary>查看完整制品清单</summary>${codebox(c)}</details>`),
      panel('变更与恢复',line('本批次',kinds[x.type])+line('审批逻辑',rule(x.r))+line('恢复点',x.previous?x.previous.rc:'首次部署 · 保留后台骨架')+
        note('锁定后需先做预发布冒烟测试。只有核对端绑定和写入回读后才切换。')))+historyPanel();
}
function deployCard() {
  if(j?.stage!=='delivered')return panel('预发布环境',`<p>${j?'当前批次尚未锁定交付。':'没有等待部署的候选。'}</p>`+btn('go:release','查看应用交付','PackageCheck'));
  const dep=j.deployment,pass=dep.phase==='canary';
  return panel('预发布验证 · '+demo.latest(j).key,
    line('制品',demo.stamp(demo.latest(j)))+line('生效版本',live?live.rc:'尚未启用')+
    (dep.phase==='failed'?note('端绑定异常。当前环境保持原组合，重新部署后再执行冒烟测试。','warning'):'')+
    (pass?note('预发布回放通过。启用只影响新提交的业务。','success'):'')+
    actions(pass?mainBtn('activate','切换并回读',!state.online||d.incident):btn('deploy','部署并运行冒烟测试','Play','primary',!state.online||d.incident),
      pass?'':btn('deploy-fail','演练绑定缺失','','',!state.online||d.incident))+
    dep.checks.slice().reverse().map((a,i)=>`<details ${!i?'open':''}><summary>冒烟 #${dep.checks.length-i} · ${demo.healthy(a.rows)?'通过':'失败'} · ${timeLabel(a.time)}</summary>${summaryRows(a.rows)}</details>`).join(''),
    pill(pass?'待切换':'未切换',pass?'ok':'blue'));
}
function outageCard() {
  const f=last(d.faults);
  if (!f) return '';
  const messages={
    alert:'订单写入超时。先区分服务不可达、审批端绑定异常和存储超时。',
    isolated:'包版本与等额判定正确，存储写入探针超时。恢复连接池配置后应重测写入与业务判断。',
    patched:'配置已恢复，尚未证明写入成功。回归通过前继续暂停写入。',
    closed:'存储读写与业务回放均已通过，业务写入已恢复。'
  };
  return panel('事件 INC-'+d.faults.length+' · 订单写入超时',`<p>${f.rc}　·　${timeLabel(f.when)}</p>`+
    note(messages[f.phase],d.incident?'warning':'success')+
    codebox('POST /orders  →  503 WRITE_TIMEOUT\nstorage.pool  →  checkout timeout\ntrace         →  '+f.rc+'/incident-'+d.faults.length)+
    (d.incident?actions(f.phase==='isolated'?btn('fix','恢复连接池配置','Wrench','primary',!state.online):
      btn('probe',f.phase==='alert'?'执行诊断测试':'执行恢复回归','FlaskConical','primary',!state.online)):'')+
    f.runs.slice().reverse().map((a,i)=>`<details ${!i?'open':''}><summary>检查 #${f.runs.length-i} · ${timeLabel(a.time)} · ${demo.healthy(a.rows)?'通过':'失败'}</summary>${summaryRows(a.rows)}</details>`).join(''),
    pill(d.incident?'待恢复':'已关闭',d.incident?'danger':'ok'));
}
function ops() {
  const previous=d.history[d.history.length-2];
  const run=d.inspection;
  const status=panel('运行环境 · 本地演示',
    ident(live)+(live&&d.assetReview?.n===live.n?'<details><summary>策略更新前复验 · '+version(live)+'</summary>'+line('蓝图源树',d.assetReview.source)+summaryRows(d.assetReview.coverage)+'</details>':'')+(live?actions(btn('inspect','运行健康检查','Activity','',!state.online),btn('incident','演练写入超时','TriangleAlert','',d.incident||!state.online),
      btn('go:orders','原后台','ArrowUpRight','link')):'')+
    (run&&live&&run.n===live.n&&run.incident===d.incident&&run.rc===live.rc?`<p>上次巡检 · ${timeLabel(run.when)}</p>${summaryRows(run.rows)}`:''),
    pill(!live?'后台骨架':d.incident?'写入已暂停':'已启用',d.incident?'danger':'ok'));
  const audit=panel('恢复点与回退',previous?line('上个组合',previous.rc+' · '+version(previous))+
    note(d.incident?'当前异常来自存储，先恢复存储。':j||d.queue?'请先处理在途交付或离线队列。':'回退前校验原制品与业务回放。历史订单保持原版本。')+
    actions(btn('rollback','复验并回退','RotateCcw','',!state.online||!!j||!!d.queue||d.incident)):
    '<p>暂无更早的活动组合。首次切换后将保留原数据。</p>');
  const previousTests=d.jobs.filter(x=>x.deployment?.checks.length).slice().reverse().map(x=>`<details><summary>${x.key} · ${x.deployment.checks.length} 次预发布检查</summary>${x.deployment.checks.map(r=>summaryRows(r.rows)).join('')}</details>`).join('');
  return head('应用运维','部署、切换和业务恢复分别验证。技术探针只使用隔离的合成输入。')+
    split((d.incident?outageCard():'')+deployCard()+status+(!d.incident?outageCard():''),
      audit+panel('运行时间线',d.tech.slice().reverse().map((x,i)=>line('#'+(d.tech.length-i),esc(x))).join('')||'<p>等待首次部署。</p>')+
      panel('历史验证',previousTests+(d.rollbackCheck?`<details><summary>回退至 ${version(d.rollbackCheck)} 前的验证</summary>${summaryRows(d.rollbackCheck.rows)}</details>`:'')||'<p>尚无预发布记录。</p>'));
}
