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
    if(j.stage==='verified')return ['待交付','可见测试已通过','完成隔离验收、技术审查、业务确认、候选冻结及独立验证。','go:release','查看交付清单'];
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
  if(kind==='components')return ['组件有变更','核对版本后重新交接','审批规则、历史订单与当前线上组件仍保留。新选择需要经过独立复验和部署。','go:versions','核对组件清单'];
  if(kind==='policy')return ['仅更新资产','参数变更，无需重制包','保留当前代码、历史订单和端版本。','go:versions','核对资产'];
  return ['待交接','将已试算的蓝图交给 Tally','先选定版本，从业务判据生成工程计划。','go:versions','查看并交接蓝图'];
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
    line('引用组件',t.components.map(componentBtn).join('　')||'无直接引用')+line('写入范围',t.file)+line('验收依据',t.accept)+line('复核方式',t.human?esc(t.reviewRequest?.role||'人工核对提交'):t.validator+' 自动检查')+(t.reviewRequest?line('指定问题',esc(t.reviewRequest.question)):'')+line('越界处理',t.stop)+line('工程方法',t.method)+respond+controls,x.stage==='planning'?pill('计划草案'):displayTask(t)),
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
    batchResources(x)+(tab==='analysis'?sourceReview(x):tab==='design'?designScreen(x):tab==='runs'?journal(x):tab==='audit'?historyView(x):x.stage==='planning'?planScreen(x):dag(x))+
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
