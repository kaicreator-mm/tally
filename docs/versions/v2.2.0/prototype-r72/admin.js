function recordType() {
  if(!d.brief)return '订单';
  return /报销|费用/.test(d.goal)?'报销单':/合同/.test(d.goal)?'合同':/采购/.test(d.goal)?'采购单':'申请单';
}
function overview() {
  return head(esc(d.name)+'管理后台','领域建设和业务管理共享同一个后台。')+
    split(panel('后台信息',line('应用 ID',d.id+'-ADMIN')+line('管理入口','apps/admin/')+
      line('当前业务',live?demo.pricing(live.r)?'订单审批 · 普通报价':'金额审批':'后台骨架')+line('蓝图草稿',demo.same(d.draft,d.revisions[d.revisions.length-1]?.r)?'与最新版本一致':'有未提交内容')+
      actions(btn('go:rules','继续领域建设','Network'),live?btn('go:orders','查看'+recordType(),'ClipboardList'):'')),
    panel('运行组合',ident(live)+note('业务记录保留在原后台，规则草稿不会改变已提交的订单。')));
}
function sources(r) {
  return field('S3 · 审批制度来源', 'policy',r.policy)+(demo.pricing(r)?field('S5 · 商品价表来源','catalog',r.catalog):'');
}
function rules() {
  const r=d.draft;
  const controls=tabs([['rule','规则与来源'],['flow','领域流程'],['map','知识关系']],state.tab,'tab');
  const title=(d.feedback?panel('工程退回 · '+d.feedback.batch,note(esc(d.feedback.reason),'warning')+
    d.feedback.issues.map(q=>line(q.file,esc(q.text))).join('')+'<p>保留原草稿。修订来源或规则，试算并保存新版本后再交接。</p>'):'')+head('领域建设','在后台维护同一份业务定义。只有保存的版本才能交接。',btn('go:versions','蓝图与版本','GitBranch'))+controls;
  if (state.tab==='flow') return title+panel('申请根流程 · W1',
    `<div class="chain"><b>提交申请</b>${ic('ArrowRight')}<b>检查资料</b>${ic('ArrowRight')}<b>审批判断</b>${ic('ArrowRight')}<b>回读结果</b></div>`+
    note('缺证退回申请端补充，取消申请可退出。超时检查由后端执行。')+
    select('业务根','root',[['true','审批流程 · W1'],['false','暂不指定，保留草稿']],String(r.root))+
    select('W4 · 审批处理方','manager',[['true','主管端'],['false','移除唯一审批端']],String(r.manager))+
    (!r.root||!r.manager?note('当前草稿无法交接，需补齐业务根和审批处理方。','warning'):'')+
    list(['参与方','申请与补证','审批与确认','超时检查'],[['申请端','提交、补充','查询结果','—'],...(r.manager?[['主管端','查验证据','审批、查询','—']]:[]),['领域后端','检查材料','写入、回读','通知']])+
    actions(btn('tab:rule','返回规则试算','ArrowLeft')));
  if (state.tab==='map') return title+panel(recordType()+'审批 · 关系图',trace(r)+actions(btn('tab:rule','编辑来源与规则','FileText')));
  return title+split(panel('金额审批',
    field('审批阈值 · 最小货币单位','limit',r.limit,true)+
    select('比较方式','op',[['gt','超过阈值（>）'],['gte','达到或超过阈值（≥）']],r.op)+
    `<div class="rule" id="sentence">${rule(r)}</div>`+
    (demo.pricing(r)?field('Q2 · 普通商品单价','price',r.price,true):'')+
    '<hr>'+sources(r)+`<small>仅录入演示资料名称。原文及附件不会上传。</small>`,pill('R17','blue')),
    panel('场景试算',`<div id="checks">${checks()}</div>`+
      actions(btn('test','试算规则','Play','primary'),btn('save','保存版本','Save','',!canSave()),d.orders.length?btn('go:lab','用旧单回放','History','link'):'')+
      (d.revisions.length?actions(btn('go:versions','查看蓝图与版本'+ic('ArrowRight',15),'','link')):''),
      ic('FlaskConical',20))+
    panel('业务目标',`<p>${esc(d.goal)}</p>`+
      (d.brief?`<details><summary>查看立项对话与补充说明</summary>${d.brief.conversation.map(m=>'<p>'+(m.person?'你':'Tally')+' · '+esc(m.text)+'</p>').join('')}</details>`:'')+(demo.pricing(r)?'<p>批量优惠缺少费率，单独保留。</p>':'')+
      field('保留在后台的备注','note',d.note)));
}
function trace(r) {
  return `<div class="chain"><b>S3 制度</b>${ic('ArrowRight')}<b>R17 规则</b>${ic('ArrowRight')}<b>W4 审批</b></div>`+
    line('S3 · 来源',esc(r.policy)||'缺失')+line('R17 · 约束',rule(r))+
    line('W4 · 执行',r.manager?'主管端，禁止自批':'缺少审批端')+
    line('C8 · 等额验证',demo.outcome(r,r.limit))+(demo.pricing(r)?line('S5 → Q2',esc(r.catalog)+' · '+esc(r.price)):'');
}
function canSave() {
  return !demo.gaps(d.draft).length && demo.same(d.draft,d.tested) && !demo.same(d.draft,d.revisions[d.revisions.length-1]?.r);
}
function checks() {
  const r=d.draft, gaps=demo.gaps(r);
  if (gaps.length) return note(gaps.join('<br>'),'warning')+btn('tab:flow','检查流程','','link');
  if (!demo.same(d.tested,r)) return note('草稿已经更改。请重新试算，检查等额和缺证结果。');
  return line('正常 · 1500',demo.outcome(r,1500))+line('等额 · '+esc(r.limit),demo.outcome(r,r.limit))+
    line('缺少证据',demo.outcome(r,1500,false))+(demo.pricing(r)?line('负数量',demo.quote(r,-1))+
    line('普通报价 × 3',demo.quote(r,3))+line('批量优惠',demo.quote(r,3,'bulk')):'')+
    note(canSave()?'试算已更新。保存为新版本后可查看差异。':'已试算当前版本。可以进入蓝图交接。','success');
}
function versions() {
  const title=head('蓝图与版本','保存后的快照只读。未交接的草稿与运行数据相互独立。',btn('go:rules','编辑规则','FileText'));
  if (!v) return title+panel('等待首个版本','<p>请先补齐来源、流程和规则，试算后保存版本。</p>'+mainBtn('go:rules','前往领域建设'));
  const type=demo.kind(d,v), pending=j||d.queue;
  const previous=live?.r||d.revisions[v.n-2]?.r;
  const other=d.revisions.map(x=>[x.n+'',version(x)+(x.n===live?.n?' · 运行中':'')]).reverse();
  let send;
  if (d.feedback&&d.feedback.n>=v.n)send=note('这份蓝图已退回。请修订，重新试算并保存新版本。','warning')+mainBtn('go:rules','处理退回');
  else if (d.queue) send=note(version({n:d.queue})+' 已排队，恢复连接后按入队时的工程配置与组件清单发送。')+actions(btn('toggle-online','恢复连接并同步','RefreshCw'),btn('dequeue','取消排队'));
  else if (j) send=note('Tally 已接收 '+version(j)+'。请先处理该批次，重复提交不会增加任务。')+mainBtn('go:build','查看已有批次');
  else if(type==='same'&&d.feedback)send=note('修订后已与运行版本一致。确认后关闭原反馈，保留退回记录。')+mainBtn('resolve-feedback','确认无需构建');
  else if (type==='same') send=note('该快照与运行内容一致，无需重建。','success')+actions(mainBtn('go:orders','查看业务管理'));
  else if (type==='policy') send=note('比较方式未变，所有包和应用均复用。新增工程任务 0。','success')+
    (d.incident?note('服务故障，请先恢复。','warning'):actions(mainBtn('assets','核对并启用资产',!state.online||!v.synced)));
  else send=actions(mainBtn('send',state.online?'交给 Tally':'加入待发送队列'));
  return title+explorer()+split(panel('本次交付范围',
    select('蓝图版本','revision',other,String(v.n))+
    row('Workflow',recordType()+'审批','W1 · W4 · R17 · S3 · C8',pill('就绪','ok'),'green')+
    (demo.pricing(v.r)?row('ShoppingCart','普通报价','Q2 · S5 · 商品价目表',pill('就绪','ok'),'green')+
    row('Clock3','批量优惠','缺少费率，保留在草稿',pill('已排除'),'neutral'):'')+
    (type==='components'?note('组件发生变化。即使蓝图版本相同，也需要重新构建、复验和部署。')+line('线上组件',compList(live.components))+line('本次选择',compList(R.pins(d,v.r))):'')+
    (!demo.same(d.draft,v.r)?note('当前草稿与所选版本不同。只交接此处选定的快照。','warning'):'')+send,
    pill(v.synced?'模拟已同步':'仅本机',v.synced?'ok':'warn'))+
    panel('快照与历史',line('本地修订',d.id+'-R'+v.n)+line('源目录示意','blueprint/')+
      line('快照','JSON-LD · '+demo.graph(d,v)['@graph'].length+' 个节点')+actions(btn('export','导出 JSON-LD','Download'),
      !v.synced&&state.online&&!pending?btn('sync','同步版本','RefreshCw'):'',
      !demo.same(d.draft,v.r)?btn('restore','恢复到草稿','RotateCcw'):'')+
      '<small>本机演示修订号，不会写入 Git。</small>'),
    panel(live?'与运行版本对照':previous?'与上次保存对照':'首版规则',compare(v.r,previous),
      pill(kinds[type],'blue'))+
    panel('交接依据',trace(v.r)));
}
function tools() {
  return head('能力与模型','查看已安装的演示能力，业务侧与工程模型分别配置。')+
    installedComponents()+panel('本领域能力',row('Workflow','申请根流程','提交、补证、审批与结果回读',btn('tab:flow','参与矩阵'))+
      row('FlaskConical','确定性规则试算','本地使用，无需模型',btn('go:lab','试用'))+
      row('Cpu','领域模型','当前审批场景仅使用确定性规则',pill('关闭'))+
      row('FileText','电子签章','记录输入、输出与缺口，等待 Tally 处理',btn('gap','准备说明')));
}
function impact() {
  const r=d.draft;
  if(!live||!d.orders.length||demo.gaps(r).length)return '';
  const rows=d.orders.map(o=>{
    const baseline=demo.outcome(o.at.r,o.amount),next=demo.outcome(r,o.amount);
    return ['#'+o.id+' · '+version(o.at),o.amount,baseline,next,
      baseline===next?pill('不变'):pill('将改变','warn')];
  });
  const changed=rows.filter(row=>row[2]!==row[3]).length;
  const route=demo.kind(d,{r});
  return panel('用历史'+recordType()+'回放草稿',
    '<p>按提交时的规则重新判断。若改用草稿，'+rows.length+' 笔中有 '+changed+' 笔的审批路径会变化。保留原审批记录。</p>'+
    list(['记录与原版本','金额','提交时判断','当前草稿','影响'],rows.slice().reverse())+
    note(({components:'组件清单有变动。请核对差异并重新交接，原订单和已部署版本不变。',same:'当前规则与运行版本一致。',policy:'仅策略资产变化。交接后可直接更新，不产生构建任务。',logic:'判断条件变化。保存后需重制审批包，复验申请端和审批端。'})[route]));
}
function lab() {
  const r=d.draft;
  return head('模拟与进化','比较不同版本对同一笔业务的判断。',btn('go:rules','调整草稿','SlidersHorizontal'))+
    impact()+panel('规则回放',demo.gaps(r).length?note('请先补齐规则及来源。','warning'):compare(r,live?.r||d.revisions[d.revisions.length-1]?.r)+
      note('原值取运行组合，首次启用前取最近保存版本。试算不会写入业务数据。')+
      actions(mainBtn('test','回到规则并试算')));
}
function orders() {
  const r=live.r;
  return head('业务管理',recordType()+'锁定提交时的规则和版本。切换业务角色可以试验自批拦截。',
    btn('go:rules','修改下一版规则','SlidersHorizontal'))+
    (d.incident?note('服务故障，已暂停业务写入。'+btn('go:ops','查看应用运维','','link'),'warning'):'')+
    `<div class="twins">${panel('申请端 · 提交'+recordType(),field(recordType()+'金额','amount',d.amount??'1500',true)+
      `<small>${rule(r)} · ${version(live)}</small>`+actions(mainBtn('order','提交演示'+recordType(),d.incident)),pill('申请人 A','blue'))}
    ${demo.pricing(r)?panel('普通报价',`<div class="twins">${field('商品数量','qty',d.qty??'3',true)}${select('价表状态','priceState',[['normal','有效'],['missing','缺价'],['expired','过期'],['conflict','冲突'],['bulk','批量优惠']],d.priceState||'normal')}</div>`+
      actions(btn('quote','试算并记录','ShoppingCart','',d.incident),`<b>${d.quotes.length?'上次结果 · '+esc(d.quotes[d.quotes.length-1].result):'单价 '+esc(r.price)}</b>`)):panel('运行组合',ident(live))}</div>`+
    panel(recordType()+'记录',d.orders.slice().reverse().map(o=>`<div class="order"><div class="grow"><b>#${o.id}　${o.amount}</b><small>${version(o.at)} · 审批包 v${o.at.pkg} · ${rule(o.at.r)}</small></div>
      ${pill(o.unknown?'结果未知':o.state,o.unknown?'warn':o.state==='待主管审批'?'blue':'ok')}
      ${o.unknown?btn('read:'+o.id,'查询结果','RefreshCw','',d.incident):
      o.state==='待主管审批'?btn('process:'+o.id,'处理审批','UserRound','',d.incident):btn('detail:'+o.id,'查看记录')}</div>`).join('')||'<p>提交一笔 1500 的业务申请，再调整审批阈值并比较两次结果。</p>')+
    (d.quotes.length?panel('报价记录',d.quotes.slice().reverse().map(q=>line(esc(q.qty)+' 件 · '+version(q.at),esc(q.result))).join('')):'');
}
function reports() {
  return head('运营分析','按本机演示记录统计。结果未知的记录单独列出。')+
    panel(recordType()+'概览',line(recordType()+'总数',d.orders.length)+['待主管审批','已批准','免主管审批'].map(k=>line(k,d.orders.filter(o=>!o.unknown&&o.state===k).length)).join('')+
      line('待回读',d.orders.filter(o=>o.unknown).length)+line('累计报价次数',d.quotes.length)+actions(mainBtn('go:orders','查看业务管理')));
}
