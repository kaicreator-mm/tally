const last=xs=>xs?.[xs.length-1];
const timeLabel=iso=>new Date(iso).toLocaleTimeString('zh-CN',{hour12:false});
const codebox=obj=>`<pre>${esc(typeof obj==='string'?obj:JSON.stringify(obj,null,2))}</pre>`;
const candidateJob=()=>j||d.jobs.find(x=>x.id===live?.job);
const flag=(status)=>pill(stages[status]||status,status==='mismatch'?'danger':status==='active'||status==='verified'?'ok':'blue');
const count=(a,key)=>a.filter(x=>x.status===key).length;
const taskStates={review:'待复核',cancelled:'已取消',waiting:'待依赖',ready:'可执行',running:'运行中',paused:'已暂停',failed:'失败',done:'已完成'};
const displayTask=t=>pill(taskStates[t.status],({done:'ok',failed:'danger',running:'blue',ready:'blue',paused:'warn',review:'warn'})[t.status]);
const jobStats=x=>x.tasks.length?count(x.tasks,'done')+' / '+x.tasks.length:'待拆分';
function cue() {
  if(d.incident)return ['运行故障','订单写入超时，业务已保护','先检查存储读写和版本绑定，再恢复配置并复验。','go:ops','诊断故障'];
  if(j) {
    if(j.stage==='mismatch')return ['交付受阻','审批端与规则的等额判断不一致',
      '输入 '+j.r.limit+' 时，审批包返回「'+demo.outcome(j.r,j.r.limit)+'」，审批端显示「'+demo.lastRun(j).rows.find(x=>x.id==='I02').actual+'」。','go:release','查看失败用例'];
    if(j.stage==='verified')return ['待交付','所有必检项已通过','核对候选清单、测试环境与回退点后锁定本次交付。','go:release','查看交付清单'];
    if(j.stage==='delivered')return ['待部署','交付已锁定，运行环境尚未切换','部署到预发布环境，检查业务回放后再启用。','go:ops','部署与验证'];
    if(j.stage==='built')return ['待测试','候选已组装，等待独立检查','运行完整测试集。局部通过不能替代完整复验。','go:release','运行交付测试'];
    if(['plan','planning'].includes(j.stage)){
      const n=nextStep(j);return [n[1],n[2],j.manifest.selected.length+' 个蓝图文件 · '+G.openNotes(j).length+' 项意见待处理 · '+j.review.extra.length+' 项补充验收','resume:'+state.index,'继续'+stageOf(j)];
    }
    const review=j.tasks.find(t=>t.status==='review');
    if(review)return ['待人工复核',review.id+' · '+review.title,'查看提交差异、执行日志和验收结论，决定接收或驳回。','task:'+review.id,'复核本次提交'];
    const f=j.tasks.find(t=>t.status==='failed');
    return f?['构建受阻',f.id+' 未通过','查看尝试记录后重试。已完成的并行任务仍然有效。','task:'+f.id,'定位失败任务']:
      ['构建中',j.repair?'重新绑定审批端并组装候选':'交付任务已生成',jobStats(j)+' 已完成。按依赖顺序执行，或打开单个任务查看输入与产物。','open-dag','继续执行'];
  }
  if(d.feedback)return ['退回修订','请处理 '+d.feedback.file+' 的意见',esc(d.feedback.reason),'go:rules','处理退回'];
  if(d.queue)return ['待发送','蓝图已在本机保存','恢复连接后发送已锁定的版本。','go:versions','查看队列'];
  if(!v||(!selected&&!demo.same(d.draft,v.r)))return ['草稿','核对首版规则与边界','完成试算后保存版本，再交接给 Tally。','go:rules','继续领域建设'];
  const kind=demo.kind(d,v);
  if(kind==='same')return ['运行中','应用运行正常','查看运行记录或在管理后台继续调整下一版。','go:orders','打开业务管理'];
  if(kind==='policy')return ['仅更新资产','参数变更，无需重制包','保留当前代码、历史订单和端版本。','go:versions','核对资产'];
  return ['待交接','将已试算的蓝图交给 Tally','先选定版本，从业务判据生成工程计划。','go:versions','查看并交接蓝图'];
}
function home() {
  const [label,title,sub,act,cta]=cue(),x=candidateJob(),test=demo.lastRun(x),fail=j?.stage==='mismatch';
  const action=btn('new',state.chat.goal?'继续新建':'新建领域','Plus','primary');
  const current=test&&demo.latest(x)?.key===test.manifest.key&&x.stage!=='tasks';
  const cards=[
    ['go:build','Workflow','构建任务',x?jobStats(x):'待生成',x?x.key:'从蓝图拆分'],
    ['go:release','FlaskConical','交付测试',current?count(test.rows,'PASS')+' / '+test.rows.length:'未执行',current?test.manifest.key:'等待候选'],
    ['go:ops','Activity','运行版本',live?version(live):'未上线',live?live.rc:'仅管理后台'],
  ];
  const trouble=d.incident||fail||j?.tasks.some(t=>t.status==='failed');
  return head('工程工作台','从业务规则生成蓝图，组织三个工厂构建应用，通过测试后交付到原管理后台。',action)+
    `<section class="card focusbox ${trouble?'attention':''}"><div class="focusbody"><div class="eyebrow">${ic(trouble?'CircleAlert':'Layers',17)} ${label}<span class="sep"></span>${esc(d.name)} · ${version(j||v)}</div>
      <h2>${title}</h2><p>${sub}</p>${actions(mainBtn(act,cta),fail?btn('task:T03','定位 T03','GitBranch'):btn('go:rules','管理后台','ArrowUpRight'))}</div>
      ${fail?`<div class="comparison"><div class="caps">I02　/　等额边界　·　${j.r.limit}</div>
        <div class="diff minus"><span>审批端</span><b>金额 ${j.r.op==='gte'?'&gt;':'≥'} ${j.r.limit}</b>${demo.lastRun(j).rows.find(x=>x.id==='I02').actual}</div>
        <div class="diff plus"><span>R17 要求</span><b>金额 ${j.r.op==='gte'?'≥':'&gt;'} ${j.r.limit}</b>${demo.outcome(j.r,j.r.limit)}</div></div>`:''}</section>
    <div class="metrics">${cards.map(([a,i,t,n,k],idx)=>`<button data-act="${a}">${tile(i,['','purple','green'][idx])}<span><small>${t}</small><strong>${n}</strong><small>${k}</small></span>${ic('ChevronRight',16)}</button>`).join('')}</div>`+
    workQueue()+split(panel(j?'本次变更':'最近构建',x?`<p>${x.previous?op(x.previous.r)+' → '+op(x.r)+' · ':''}${rule(x.r)}</p>`+
      row('BookOpen','S3 · '+esc(x.r.policy),'R17 约束审批节点 W4',btn('inspect-plan','查看蓝图','','link'))+
      row('GitFork',x.tasks.length?'任务依赖':'工程设计',x.tasks.length?'审批判断、两端绑定与反例构造':'先审核领域语义，再确认接口与验收要求',btn('open-dag',x.tasks.length?'Task DAG':'查看交接','','link'))+
      row('PackageCheck','候选与验证',current?'第 '+test.id+' 次测试 · '+count(test.rows,'FAIL')+' 项失败':'等待本次测试',btn('go:release','交付记录','','link')):esc(d.goal),x?flag(x.stage):''),
    panel('从头体验',row('MessageSquareText','用对话新建领域','选定业务边界，生成初始后台。',btn('new','开始','','link'))+
      row('Network','采购试点','从蓝图文件审核开始。',btn('trial','打开','','link'))+
      row('Building2','原管理后台','维护知识和规则，查阅业务记录。',btn('go:overview','进入','','link'))));
}
function domains() {
  return head('领域管理','每个领域保留自己的蓝图、任务、制品与运行历史。',btn('new',state.chat.goal?'继续新建':'新建领域','Plus','primary'))+
    split(panel('持续维护的领域',state.domains.map((x,i)=>row('Layers',esc(x.name),x.id+' · '+version(last(x.revisions))+' · '+(demo.pending(x)?stages[demo.pending(x).stage]:x.live?'运行中':'建设中'),
      i===state.index?pill('当前','blue'):btn('switch:'+i,'打开'))).join('')),
    panel('当前目标',`<p>${esc(d.goal)}</p>`+line('后台',d.id+'-ADMIN')+line('首版范围',demo.pricing(d.draft)?'审批与报价':'金额审批')+
      line('下一步',cue()[0])+actions(mainBtn(cue()[3],cue()[4]),btn('go:rules','原管理后台'))+
      (d.brief?`<details><summary>立项对话与补充</summary>${d.brief.conversation.map(m=>`<p>${m.person?'你':'Tally'} · ${esc(m.text)}</p>`).join('')}</details>`:'')));
}
function ident(x) {
  return line('蓝图与资产',version(x))+line('审批包',x?'v'+x.pkg:'尚未构建')+
    (x?.quote?line('报价包','v'+x.quote):'')+line('申请端 / 审批端',x?'v'+x.app:'尚未交付')+
    line('制品指纹',x?.artifact||'—');
}
function analyse(x) {
  const price=demo.pricing(x.r),v=x.r;
  const mapping=[
    ['S3 → R17','金额 '+(v.op==='gt'?'＞':'≥')+' '+v.limit,'approval.decide','T02','U02'],
    ['W1 → W4','待办与回读','review/inbox','T03','I02'],
    ['C8','等额边界','场景样本','T04','U02'],
    ...(price?[['S5 → Q2','单价 '+v.price,x.previous?.quote?'复用报价包':'quote.calculate',x.previous?.quote?'T06':'T05','R02']]:[])
  ];
  return panel('从蓝图到工程任务',
    `<p>${x.blueprint['@graph'].length} 个节点 · ${esc(x.r.policy)} · 输入指纹 ${x.input}</p>`+
    list(['来源','业务判断','实现位置','任务','验收'],mapping.map(([id,meaning,dst,key,check])=>[id,meaning,dst,
      x.tasks.length?btn('task:'+key,key,'','link'):key,check]))+
    actions(x.tasks.length?mainBtn('open-dag','打开 Task DAG'):btn('buildtab:analysis','返回蓝图审核'),btn('export-job','导出工程计划','Download'),btn('go:versions','回到来源','ArrowUpRight')))+
    split(panel('工程取舍',row('Box','审批包 · '+(x.previous?'重制':'新建'),'比较符固化在包中。阈值由版本化资产提供。')+
      row('Monitor','申请与审批端','统一消费决策和状态，复验相同订单的等额行为。','','purple')+
      (price?row('ShoppingCart',x.previous?.quote?'沿用原报价包':'新建报价包','不把缺费率的批量优惠纳入普通报价。','','green'):'')+
      `<details><summary>查看选定子图 · JSON-LD</summary>${codebox(x.blueprint)}</details>`),
    panel('契约与反例',line('输入','正整数金额、有效策略')+line('禁止','申请人自批、重复写入')+line('缺少依据','等待补证')+
      compare(x.r,x.previous?.r)+note('工程判断参考 W03 行为判据、W05 复用分析、W10 依赖规划。')));
}
function taskReport(x,t) {
  const deps=t.deps.map(k=>btn('task:'+k,k,'','link')).join('　');
  const next=x.tasks.filter(q=>q.deps.includes(t.id)).map(q=>btn('task:'+q.id,q.id,'','link')).join('　');
  const mutable=x.stage==='tasks',run=last(t.runs);
  const controls=!mutable||t.status==='review'?'':t.status==='running'?actions(mainBtn('complete','执行并收取产物',!state.online),btn('pause','暂停','CirclePause')):
    t.status==='done'?'':actions(btn('start',t.status==='paused'?'继续任务':t.status==='failed'?'重试任务':'启动任务','Play','primary',!state.online||t.status==='waiting'),
      t.owner==='Domain Forge'?btn('fault',state.broken?'恢复 Forge':'演练失联'):'');
  const logs=attempts(x,t);
  const respond=t.status==='failed'&&run?.decision?.pass===false?
    note('驳回原因 · '+esc(run.decision.reason),'warning')+field('本次处理说明 · 随提交保存','response',t.response||'',false,240):'';
  return `<div id="taskreport">${approvalControls(x,t)}${split(panel(t.id+' · '+t.title,
    `<p>${t.tip}</p>`+(t.id==='T03'&&x.repair?note('修复 I02。改为消费本次契约 '+(x.r.op==='gte'?'≥':'＞')+'，按依赖重做 '+x.invalidated.join('、')+'，再复跑全部测试。'):'')+
    line('责任方',t.owner+' · '+t.agent)+line('直接前置',deps||'蓝图 '+version(x))+line('下游',next||'交付测试')+line('蓝图文件',t.refs.map(fileBtn).join('　'))+
    line('写入范围',t.file)+line('验收依据',t.accept)+line('复核方式',t.human?esc(t.reviewRequest?.role||'人工核对提交'):t.validator+' 自动检查')+(t.reviewRequest?line('指定问题',esc(t.reviewRequest.question)):'')+line('越界处理',t.stop)+line('工程方法',t.method)+respond+controls,x.stage==='planning'?pill('计划草案'):displayTask(t)),
    panel('尝试与产物',line('执行配置',esc(x.model)+' · 本地推演')+(logs||'<p>还没有执行记录。点击启动任务，然后执行并收取产物。</p>')+
      actions(btn('task-export','导出任务说明','Download')),pill(t.runs.length+' 次')))}</div>`;
}
function dag(x) {
  const mutable=x.stage==='tasks',canRun=mutable&&state.online&&x.tasks.some(t=>t.status==='ready');
  const buttons=mutable?actions(btn('wave','执行就绪层','Play','',!canRun),mainBtn('auto','执行全部就绪任务',!canRun)):
    x.stage==='mismatch'?actions(mainBtn('go:release','查看失败与修复')):actions(mainBtn('go:release','进入交付测试'));
  const attention=x.tasks.filter(t=>['review','paused','running','failed'].includes(t.status));
  return panel('Task DAG　'+jobStats(x),
    line('批准计划',shaBtn(x.planCommit)+'　'+x.liveEdges.length+' 条执行依赖 · 本地模拟')+
    (attention.length?note(attention.map(t=>taskBtn(t.id)+' '+t.agent+' · '+taskStates[t.status]).join('　'),'warning'):'')+
    (mutable?actions(btn('launch','并行启动就绪层','Play','',!canRun),btn('buildtab:runs','打开 Agent 执行台','UserRound')):'')+
    (mutable?`<p>点击节点查看任务说明和执行记录。下游只读取已完成的产物。${x.tasks.some(t=>['paused','running'].includes(t.status))?'手动启动的任务需在下方单独收取。':''}</p>`+
      (x.tasks.find(t=>t.id==='T03'&&['waiting','ready'].includes(t.status))&&!x.repair?btn('stale',x.stale?'已模拟错绑 · 点击恢复':'演练审批端错绑','GitCompareArrows','link'):'')+
      (x.tasks.some(t=>t.status==='failed')?note((state.broken?'Forge 无回执。恢复连接后，':'检查驳回意见和日志后，')+'点击失败任务逐项重试。'+btn('fault',state.broken?'恢复 Forge':'模拟失联','','link'),'warning'):''):'')+
      (x.list?list(['任务','职责','直接前置','状态'],x.tasks.map(t=>[btn('task:'+t.id,t.id,'','link'),t.title,t.deps.join(' · ')||'—',displayTask(t)])):taskGraph(x))+
      `<div class="graph-foot">${btn('list',x.list?'依赖图':'任务列表',x.list?'GitFork':'ListChecks','link')}<small>${x.tasks.length} 个任务 · ${x.tasks.reduce((n,t)=>n+t.deps.length,0)} 条依赖</small></div>`,buttons,'dagcard')+
    taskReport(x,demo.find(x,x.selected));
}
function build() {
  const x=candidateJob();
  if(!x)return head('应用构建')+panel('等待蓝图',`<p>${esc(d.goal)}</p>`+
    (v?trace(v.r):note('请先在原后台维护规则、试算并保存。'))+actions(mainBtn(v?'go:versions':'go:rules',v?'检查并交接蓝图':'继续建设')));
  const tab=x.tab||'analysis';
  const next=nextStep(x);
  return head('应用构建',x.key+'　/　蓝图 '+version(x)+'　/　'+kinds[x.type],pill(stageOf(x),'blue'))+
    '<div class="process">'+['蓝图审核','工程设计','计划复核','任务执行','交付测试','部署运维'].map((label,i)=>{
      const n=['analysis','design','dag','runs','release','ops'].indexOf(x.stage==='tasks'?'runs':next[0]);
      return '<span class="'+(i===n?'here':i<n?'past':'')+'">'+(i<n?'✓ ':i+1+' ')+label+'</span>';
    }).join('')+'</div>'+
    note(next[1]+'　·　'+next[2]+(j?btn('resume:'+state.index,'定位下一步','','link'):btn('go:ops','查看运维','','link')))+
    tabs([['analysis','蓝图与审核'],['design','工程设计'],...(x.tasks.length?[['dag','Task DAG']]:[]),...(x.lockedPlan?[['runs','Agent 执行']]:[]),['audit','审核轨迹']],tab,'buildtab')+
    (tab==='analysis'?sourceReview(x):tab==='design'?designScreen(x):tab==='runs'?journal(x):tab==='audit'?historyView(x):x.stage==='planning'?planScreen(x):dag(x))+
    (j?actions(btn('cancel-job','取消本批','X','ghost'),btn('go:release','查看交付','ArrowRight','link')):'')+historyPanel();
}
function compare(r,base) {
  return list(['对象','原值','本次'],[
    ['R17 判断',base?op(base):'—',op(r)],['审批阈值',base?esc(base.limit):'—',esc(r.limit)],
    ...(demo.pricing(r)?[['Q2 单价',base?esc(base.price):'—',esc(r.price)]]:[]),
    ['等额 '+esc(r.limit),base?demo.outcome(base,r.limit):'—',demo.outcome(r,r.limit)],
    ['订单 1500',base?demo.outcome(base,1500):'—',demo.outcome(r,1500)],
    ...(demo.pricing(r)?[['普通报价 × 3',base?demo.quote(base,3):'—',demo.quote(r,3)]]:[])
  ]);
}
function library() {
  const r=state.device;
  return head('组件库','用第二个领域的输入验证共享组件的适用范围。')+
    split(panel('有效期检查',row('Blocks','validity.check · v1.0.0','采购制度 → 诊断手册',pill('复用练习','blue'))+
      line('输入','生效日、截止日、检查日')+line('输出','有效 / 已过期 / 待补证')+line('副作用','无')+line('不携带','订单、审批规则、训练资料')+
      note('该组件只判断有效期。设备型号是否匹配，仍由设备诊断领域决定。')),
    panel('设备诊断 · 试用',select('手册样例','device',[['valid','有效 · 适配 M2'],['expired','手册已过期'],['wrong','有效 · 仅适配 M1'],['missing','缺截止日']],r)+
      actions(mainBtn('evaluate','在 M2 样例上试用'))+
      (state.attempt?line('有效期检查',r==='expired'?'已过期':r==='missing'?'待补证':'有效')+line('诊断领域结论',r==='valid'?'可作参考':r==='wrong'?'拒绝 · 机型不符':'要求补证'):'')+
      '<small>合成样例，未连接设备或训练模型。</small>'));
}
function settings() {
  return head('设置','工程模型按领域独立设置，切换不会重新启动旧任务。')+
    split(panel('工程模型',select('当前领域配置','model',[['关闭','关闭 · 仅确定性判断'],['本地 Codex','本地 Codex CLI'],['本机服务','本机兼容服务']],state.modelDraft??d.model)+
    field('服务端口 · 仅本机服务使用','port',state.port,true)+line('当前生效',d.model)+
      actions(mainBtn('apply-model','模拟检查并保存'))+note('使用预设响应。仅端口 11434 模拟可达。不会发起网络请求或保存凭据。')),
    panel('连接与演示',line('DomainHarness','0.11.11 · 目标基线')+line('Tally 连接',state.online?'模拟在线':'模拟离线')+line('Forge',state.broken?'模拟失联':'模拟可用')+
      line('UX / Simulator','模拟可用')+actions(btn('toggle-online',state.online?'模拟离线':'恢复连接'),btn('fault',state.broken?'恢复 Forge':'模拟 Forge 失联'))+
      actions(btn('reset','重置演示','RotateCcw','ghost'))));
}
