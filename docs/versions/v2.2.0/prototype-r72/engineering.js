function next() {
  if (d.incident) return ['故障待恢复','业务写入已暂停','演示环境响应异常。核对运行版本，恢复服务后再处理订单。','查看故障','ops',4];
  if (d.queue) return ['等待同步','蓝图已在本机保存','恢复连接后将发送已选版本，后续草稿不会覆盖待发送内容。','查看待发送版本','versions',1];
  if (j) {
    if (j.stage==='delivered') return ['待启用','交付组合已锁定','检查候选与当前版本，模拟启用后，原后台将读取新组合。','查看运行环境','ops',4];
    if (j.stage==='verified') return ['待交付','候选已完成模拟复验','核对包、应用和策略版本。交付后仍需在应用运维中启用。','核对交付组合','release',3];
    return [stages[j.stage],kinds[j.type]+' · '+version(j),'已锁定本次蓝图。查看受影响的组件、两端绑定和复验结果。','继续应用构建','build',2];
  }
  if (!v || (!selected && !demo.same(d.draft,v.r))) return ['草稿','完善第一条业务规则','在原后台补充来源与规则，试算结果后再保存蓝图。','继续领域建设','rules',0];
  if (demo.kind(d,v)==='policy') return ['待启用','只更新业务资产','比较规则没有变化。可以直接在原后台启用新策略，保留应用和包版本。','核对资产版本','versions',1];
  if (demo.kind(d,v)==='same') return ['运行中','采购应用已启用','回到原管理后台，提交一笔 1500 的订单。修改规则后可对比新旧订单。','查看业务管理','orders',5];
  return ['待交接',live?'采购规则变更':'采购审批与报价',live?'对照运行版本，查看变更范围和需要复验的场景。':'订单审批和普通报价已完成试算。批量优惠仍缺费率，可单独留在草稿中。','查看并交接蓝图','versions',1];
}
function ident(x) {
  return line('蓝图与资产',version(x))+line('审批包',x?'v'+x.pkg:'尚未构建')+
    line('报价包',x?'v'+x.quote:'尚未构建')+line('采购端 / 主管端',x?'v'+x.app:'尚未交付');
}
function home() {
  const [status,title,text,label,to,step]=next();
  const policyOnly=!!(v && !j && !d.incident && demo.kind(d,v)==='policy');
  const steps=[
    ['领域建设','维护资料、流程和规则','rules'],
    [policyOnly?'启用业务资产':'蓝图交接',v?version(j||v)+' · 订单审批、普通报价':'保存可用范围','versions'],
    ['应用构建',j?kinds[j.type]:'分析影响，生成候选并复验','build'],
    ['应用交付','核对制品和版本组合','release'],
    ['应用运维','启用、监控与回退','ops']];
  if (policyOnly) steps.splice(2);
  const trail=steps.map(([t,sub,k],i)=>`<button class="step ${i===step?'now':i<step?'done':''}" data-act="go:${k}">
    <span class="num">${i<step?ic('Check',15):i+1}</span><span class="grow"><b>${t}</b><small>${sub}</small></span>
    ${i===step?pill(status,'blue'):i<step?'<span class="ok-text">已完成</span>':'<span class="dim">未开始</span>'}${ic('ChevronRight',16)}</button>`).join('');
  return head('工作台','',btn('go:rules','打开管理后台'+ic('ArrowUpRight',16),'Building2'))+
    `<section class="hero"><div><div class="eyebrow"><span class="dot"></span>${status}<span class="sep"></span>${esc(d.name)} · ${version(j||v)}</div>
    <h2>${title}</h2><p>${text}</p>${mainBtn('go:'+to,label)}</div>${diagram}</section>`+
    split(panel('交付路径',`<div class="trail">${trail}</div>`,`<span class="muted">${step} / ${steps.length} 已完成</span>`),
      panel('运行版本',
        row('GitBranch','蓝图与资产',live?version(live):'暂无生效版本',btn('go:versions','查看','','link'))+
        row('Box','领域包',live?'审批 v'+live.pkg+' · 报价 v'+live.quote:'尚未启用','','purple')+
        row('Monitor','应用',live?'采购端 / 主管端 v'+live.app:'仅管理后台骨架','','green'),
        pill(live?d.incident?'故障':'已启用':'建设中',d.incident?'warn':live?'ok':''))+
      panel('管理后台',`<p>${esc(d.name)} · ${esc(d.id)}-ADMIN</p>${btn('go:overview','查看后台概览'+ic('ArrowUpRight',15),'','link')}`,ic('Building2',19)));
}
function domains() {
  return head('领域管理','每个领域对应一个长期工程。',btn('new','新建领域','Plus','primary'))+
    split(panel('我的领域',state.domains.map((x,i)=>row('Layers',esc(x.name),esc(x.id)+' · '+version(x.revisions[x.revisions.length-1]),i===state.index?pill('当前','blue'):btn('switch:'+i,'切换'))).join('')),
      panel('当前领域',`<p>${esc(d.goal)}</p>`+line('管理后台',d.id+'-ADMIN')+line('工程目录','apps/admin/')+line('下个里程碑',next()[0])+actions(mainBtn('go:rules','打开管理后台'))));
}
function factories(job) {
  const first=job.type==='initial';
  return row('Box','Domain Forge',first?'构建审批与报价两个候选包':'仅重制审批包，复用报价包',pill('构建','blue'))+
    row('Monitor','Domain UX',first?'交付两端绑定与原后台订单模块':'复核采购端和主管端的既有绑定',pill(first?'绑定':'复用'),'purple')+
    row('FlaskConical','Domain Simulator','比较等额、超额和缺证结果',pill('模拟'),'green');
}
function compare(r,base) {
  return list(['对象','原值','本次'],[
    ['R17 判断',base?op(base):'—',op(r)],['审批阈值',base?esc(base.limit):'—',esc(r.limit)],
    ['Q2 单价',base?esc(base.price):'—',esc(r.price)],
    ['等额 '+esc(r.limit),base?demo.outcome(base,r.limit):'—',demo.outcome(r,r.limit)],
    ['订单 1500',base?demo.outcome(base,1500):'—',demo.outcome(r,1500)],
    ['普通报价 × 3',base?demo.quote(base,3):'—',demo.quote(r,3)]
  ]);
}
function attempts(job) {
  return job.attempts.map((a,i)=>line((i+1)+' · '+(a.step==='build'?'工厂候选':'独立消费与两端复验'),a.ok?pill('模拟通过','ok'):pill(a.step==='build'?'Forge 失联':'绑定错版','warn'))).join('');
}
function build() {
  const title=head('应用构建','从已交接的蓝图追溯工程任务。工厂调用和验证结果均为模拟。');
  if (!j) return title+panel('等待蓝图',`<p>${d.queue?'待发送版本尚未同步。':'请先从管理后台选择本次构建范围。'}</p>`+mainBtn('go:versions','查看蓝图与版本'))+historyPanel();
  const fail=j.stage==='failed',bad=j.stage==='mismatch';
  let ctrl='';
  if (j.stage==='verified') ctrl=mainBtn('go:release','核对交付组合');
  else if (j.stage==='delivered') ctrl=mainBtn('go:ops','查看启用计划');
  else if (j.stage==='plan'||fail)
    ctrl=(fail?note('Forge 未返回候选。请恢复连接并重试，原运行版本保持不变。','warning'):'')+
      actions(mainBtn('build',fail?'重试构建':'模拟构建',!state.online),btn('fault',state.broken?'恢复 Forge':'模拟 Forge 失联','','ghost'));
  else ctrl=(bad?note('主管端绑定了旧版本。纠正后重新核对所有必检项。','warning'):'')+
    actions(mainBtn('verify',bad?'重新复验':'模拟复验',!state.online),btn('wrong',state.mismatch?'纠正绑定':'模拟绑定错版','','ghost'));
  return title+split(panel(kinds[j.type],factories(j)+ctrl,pill(stages[j.stage],fail||bad?'warn':'blue'))+
      panel('行为对照',compare(j.r,j.previous?.r))+panel('复验记录',attempts(j)||'<p>尚未运行。工厂返回候选后，仍需独立复验。</p>'),
    panel('本次输入',line('蓝图',version(j))+line('批次','DEMO-'+j.id)+line('工程模型快照',esc(j.model))+
      line('执行范围','审批 · 普通报价')+line('排除','批量优惠')+
      actions(btn('trace','追溯需求','Network'),btn('cancel-job','取消本批','','ghost')))+
      panel('复验清单',`<p>独立消费审批包，检查等额、缺证、自批与报价边界，再复验采购端和主管端的版本绑定。</p>`+note('未接入真实工厂、SDK 和宿主。此处仅演示失败处置与结果回读。')))+historyPanel();
}
function historyPanel() {
  return d.jobs.length?panel('批次记录',d.jobs.slice().reverse().map(x=>
    `<details><summary>DEMO-${x.id} · ${version(x)} · ${kinds[x.type]} · ${stages[x.stage]}</summary>${attempts(x)}${line('启动时工程模型',esc(x.model))}</details>`).join('')):'';
}
function release() {
  const ready=j?.stage==='verified',done=j?.stage==='delivered';
  const info=head('应用交付','锁定本次选定的组合。启用前，当前运行版本保持不变。');
  const body=!j?'<p>没有待交付候选。</p>'+mainBtn('go:versions','查看蓝图'):
    !ready&&!done?note('复验尚未通过，不能交付。','warning')+mainBtn('go:build','返回应用构建'):
    ident(demo.candidate(j))+note('模拟复验通过 · 仅作用于本地演示环境。','success')+
    (done?mainBtn('go:ops','前往启用'):mainBtn('release','锁定模拟交付',d.incident||!state.online));
  return info+split(panel('交付候选',body,j?pill(stages[j.stage],'blue'):''),panel('正在运行',ident(live)+actions(btn('go:ops','查看环境','Activity'))))+historyPanel();
}
function ops() {
  const ready=j?.stage==='delivered';
  return head('应用运维','本地演示环境 · 故障、启用和回退都不会调用真实服务。')+
    split(panel('运行环境',ident(live)+
      (d.incident?note('写入已暂停。恢复后重新查询订单，避免重复提交。','warning'):'')+
      actions(live?btn('incident',d.incident?'模拟恢复并回读':'模拟服务故障','Activity'):'',live?btn('go:orders','查看业务管理','ArrowUpRight'):''),
      pill(d.incident?'写入暂停':'服务正常',d.incident?'warn':'ok'))+
      panel('运维记录',d.tech.slice().reverse().map((x,i)=>line('#'+(d.tech.length-i),esc(x))).join('')||'<p>等待首次启用。</p>'),
    panel('待启用组合',ready?ident(demo.candidate(j))+actions(mainBtn('activate','模拟启用',d.incident||!state.online)):
      '<p>目前没有等待启用的组合。</p>'+btn('go:release','查看应用交付','','link'))+
    panel('回退',d.history.length>1?`<p>回到 ${version(d.history[d.history.length-2])}，历史订单仍按提交时版本展示。</p>`+
       (j||d.queue?note('请先完成或取消正在处理的批次。'):btn('rollback','回退上一组合','RotateCcw')):'<p>首次更新后将保留上一组合。</p>'));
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
