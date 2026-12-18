function guide() {
  modal('原型演示指南',
    '<p>仅使用合成数据。请勿输入真实业务资料。可在同一浏览器中继续，重置仅清除本演示的数据。</p>'+
    row('GitBranch','1　交接蓝图','进入蓝图与版本，把已试算的审批与报价交给 Tally。')+
    row('Hammer','2　构建与启用','模拟构建、复验、锁定交付，再到应用运维启用。可以先模拟一次失联或错版。')+
    row('ShoppingCart','3　比较两笔 1500 的订单','在业务管理提交订单。将阈值改为 2000，试算、保存并直接启用资产，再提交一笔。')+
    row('GitCompareArrows','4　改变比较方式','选择「达到或超过」，核对等额结果、审批包和报价包。')+
    note('R7.2 评审用 · 本机演示，不连接真实 Git、工厂、SDK 或业务服务。')+
    actions(mainBtn('go:'+next()[4],'继续演示'),btn('new','从空白开始','Plus'),btn('reset','重置演示','RotateCcw','ghost')));
}
function newDomain() {
  modal('新建采购领域','<p>限定采购模板，演练资料不足和有条件可行两种情形。</p>'+
    field('领域名称','name','采购试验 '+(state.domains.length+1),false,20)+
    field('首个目标','goal','员工提交采购申请，超额交主管审批')+
    select('资料准备','prep',[['ready','可取得制度与价表'],['unknown','尚不确定资料来源']],'ready')+
    '<div id="analysis"></div>'+actions(btn('analyze','分析可行性','Search','primary'),btn('close','取消')));
}
const value=k=>document.querySelector('[data-field="'+k+'"]')?.value.trim();
function switchTo(i) {
  state.index=i; selected=0; state.modelDraft=null; state.tab='rule'; state.back='home';
  go('home');
}
const dialog=$('#dialog');
function confirmStep(title,t,action,label) {
  modal(title,'<p>'+t+'</p>'+actions(btn(action,label,'','primary'),btn('close','取消')));
}
function refresh(msg) {
  if (dialog.open) dialog.close();
  render();
  if (msg) notify(msg);
}
function finish(page,msg) {
  go(page);
  if (msg) notify(msg);
}
function exportGraph() {
  const data=JSON.stringify(demo.graph(d,v),null,2)+'\n';
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([data],{type:'application/ld+json'}));
  a.download=d.id+'-R'+v.n+'.jsonld';
  a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),1500);
}
function orderDialog(o,view) {
  modal('演示订单 #'+o.id,line('金额',o.amount)+line('提交时规则',rule(o.at.r))+line('蓝图版本',version(o.at))+
    line('业务状态',o.state)+line('审批事件',o.events)+
    (view?btn('close','返回'):select('当前角色','role',[['manager','主管 B'],['self','申请人 A · 兼任主管'],['missing','未核实角色']],'manager')+
      '<div id="roleError" role="status"></div>'+
      actions(btn('approve:'+o.id,'批准订单','Check','primary'),btn('lost:'+o.id,'模拟写后断连'))));
}
function connection() {
  modal('连接与保存','<p>本地演示通过浏览器保存草稿和业务记录。模拟断开 Tally 后，后台仍可编辑、试算和保存版本。</p>'+
    line('模拟连接',state.online?'在线':'离线')+line('本机保存',stored?'可用':'仅内存')+
    actions(btn('toggle-online',state.online?'模拟离线':'恢复连接并同步','RefreshCw','primary'),btn('close','返回')));
}
function handle(act,arg) {
  const o=d.orders.find(item=>item.id===Number(arg));
  switch (act) {
    case 'go': return go(arg);
    case 'return': return go(state.back||'home');
    case 'close': return dialog.close();
    case 'menu': menu=!menu; render(); if(menu) $('nav button').focus(); else $('.mobile').focus(); return;
    case 'guide': return guide();
    case 'connection': return connection();
    case 'new': return newDomain();
    case 'switch':
      if (arg!==undefined) return switchTo(+arg);
      return modal('切换领域',state.domains.map((x,i)=>row('Layers',esc(x.name),x.id,btn('switch:'+i,i===state.index?'当前':'打开'))).join('')+actions(btn('new','新建领域','Plus')));
    case 'revision':
      return modal('选择蓝图版本','<p>影响工作台与蓝图预览。已接收批次、运行组合和草稿保持不变。</p>'+
        d.revisions.slice().reverse().map(x=>row('GitBranch',version(x),rule(x.r),btn('choose:'+x.n,'查看'))).join('')+
        actions(btn('go:rules','编辑草稿','Network')));
    case 'choose': selected=+arg; return go('versions');
    case 'analyze': {
      const issue=!value('name')||!value('goal')?'请填写名称和目标。':
        state.domains.some(x=>x.name===value('name'))?'名称已使用，请换一个名称。':
        value('prep')==='unknown'?'资料不足。请先确认能否取得采购制度和价表。':'';
      $('#analysis').innerHTML=issue?note(issue,'warning'):note('有条件可行。可先生成后台骨架，业务端需等规则和来源就绪。','success')+actions(mainBtn('create','生成管理后台'));
      return;
    }
    case 'create': {
      const x=demo.seed(value('name'),'PO'+(state.domains.length+1),true);
      x.goal=value('goal');
      state.domains.push(x); state.index=state.domains.length-1;
      state.tab='rule'; selected=0; state.modelDraft=null;
      return finish('rules','已生成本地演示后台。先录入来源、阈值和单价，再补齐领域流程。');
    }
    case 'tab': state.tab=arg; return go('rules');
    case 'test':
      state.tab='rule'; d.tested=demo.gaps(d.draft).length?null:demo.copy(d.draft);
      if (state.page!=='rules') go('rules'); else render();
      $('#checks').scrollIntoView({block:'nearest'});
      return notify(d.tested?'已更新试算结果':'请先补齐提示中的内容');
    case 'save':
      if (demo.save(d,state.online)) { selected=0; return finish('versions','已保存本机演示版本'); }
      return notify('请检查变更并重新试算');
    case 'export': return exportGraph();
    case 'restore': return confirmStep('恢复所选知识到草稿','将用 '+version(v)+' 替换当前规则与来源。保留备注、历史版本和订单。请重新试算并另存版本。','restore-now','替换草稿');
    case 'restore-now':
      d.draft=demo.copy(v.r); d.tested=null; state.tab='rule'; selected=0; return go('rules');
    case 'assets':
      return modal('仅更新资产',compare(v.r,live.r)+
        note('只改变新订单。保留全部原有订单，审批包 v'+live.pkg+'、报价包 v'+live.quote+' 和应用 v'+live.app+' 不变。')+
        actions(btn('apply-assets','模拟启用资产','Check','primary'),btn('close','取消')));
    case 'apply-assets':
      if (state.online && demo.applyAssets(d,v)) {
        selected=0;
        return finish('orders','已启用资产 '+version(v)+'，未新增工程任务。');
      }
      return refresh('组合已变更，请重新核对。');
    case 'send': {
      const job=demo.submit(d,v,state.online);
      if (job==='queued') return refresh('已排队。恢复连接后再核对接收结果。');
      if (job) return finish('build','已接收蓝图 '+version(job));
      return refresh('没有新增批次');
    }
    case 'dequeue': d.queue=null; return refresh('已取消排队。版本仍保留。');
    case 'sync':
    case 'toggle-online':
      if (act==='toggle-online') state.online=!state.online;
      if (state.online) {
        const sent=state.domains.map(x=>demo.sync(x));
        if (sent[state.index]) return finish('build','已恢复模拟连接，待发送蓝图已接收。');
      }
      return refresh(state.online?'已模拟同步全部本地版本':'已进入模拟离线状态');
    case 'trace': return modal('从来源到工程',trace(j.r)+line('批次','DEMO-'+j.id)+line('消费端','采购端、主管端')+actions(btn('close','返回构建')));
    case 'cancel-job': return confirmStep('取消本批','取消后仍保留历史尝试与当前运行版本。','confirm-cancel','取消本批');
    case 'confirm-cancel': j.stage='cancelled'; return finish('versions','已保留本批记录');
    case 'fault': state.broken=!state.broken; return refresh(state.broken?'已模拟 Forge 失联':'Forge 模拟连接已恢复');
    case 'wrong': state.mismatch=!state.mismatch; return refresh(state.mismatch?'下次复验将读到旧绑定':'已纠正绑定，请重新复验');
    case 'build': demo.build(j,state.broken); return refresh(state.broken?'未收到候选，原组合保持不变':'已生成模拟候选，待复验');
    case 'verify': demo.verify(j,state.mismatch); return refresh(state.mismatch?'复验发现错版，已阻止交付':'本次模拟复验通过');
    case 'release': if (demo.release(d)) return finish('ops','已锁定交付，尚未启用'); break;
    case 'activate':
      if (demo.activate(d)) {
        d.tech.push(version(d.live)+' · 已模拟启用并回读');
        selected=0; return finish('orders','已在原后台启用 '+version(d.live)+'。历史订单保持不变。');
      } break;
    case 'incident':
      d.incident=!d.incident; d.tech.push(version(live)+(d.incident?' · 服务故障':' · 已模拟恢复并回读')); return refresh();
    case 'rollback': return confirmStep('模拟回退','新订单将改用上一组合，原有记录及草稿保持不变。','rollback-now','回退并回读');
    case 'rollback-now':
      if (demo.rollback(d)) { d.tech.push(version(d.live)+' · 已模拟回退并回读'); return refresh('已回退，原订单仍保留'); } break;
    case 'order': return demo.order(d,value('amount'))?refresh('已提交，版本已锁定'):notify('请输入 1 至 8 位正整数');
    case 'quote': {
      const qty=value('qty'),result=demo.quote(live.r,qty,value('priceState'));
      d.quotes.push({qty,at:demo.copy(live),result}); return refresh('报价结果 · '+result);
    }
    case 'process': case 'detail': return orderDialog(o,act==='detail');
    case 'approve': case 'lost':
      if (!demo.approve(d,o,value('role'),act==='lost')) {
        $('#roleError').innerHTML=note('拒绝操作。申请人不能自批，且须核实主管角色。未写入审批事件。','warning'); return;
      }
      return refresh(o.unknown?'响应中断，请先查询结果':'已批准，记录 1 次审批事件');
    case 'read': o.unknown=false; return refresh('回读已批准 · 1 次审批事件，未重复写入');
    case 'apply-model':
      if (value('model')==='本机服务' && value('port')!=='11434') return notify('模拟连接失败，保留原配置。请试用 11434。');
      d.model=value('model'); state.modelDraft=null; return refresh('已保存。仅后续批次生效。');
    case 'gap': return modal('签章能力缺口',line('目标','对审批结果签章')+line('输入','已批准的订单引用')+line('输出','签章结果引用')+line('原节点','W4')+note('此处仅预览提交内容，未发起真实任务。')+actions(btn('close','返回')));
    case 'evaluate': state.attempt=true; return refresh();
    case 'reset': return confirmStep('重置本地演示','将清除此原型中的所有演示领域、草稿和订单，恢复采购样例。','reset-now','确认重置');
    case 'reset-now': state=blank();selected=0;return go('home');
  }
}
document.addEventListener('click',e=>{
  const el=e.target.closest('[data-act]');
  if (el && !el.disabled) handle(...el.dataset.act.split(':'));
});
document.addEventListener('input',e=>{
  const k=e.target.dataset.field, val=e.target.value;
  if (dialog.open) { if ($('#analysis')) $('#analysis').innerHTML=''; return; }
  if (!k) return;
  if (Object.prototype.hasOwnProperty.call(d.draft,k)) {
    d.draft[k]=['root','manager'].includes(k)?val==='true':val;
    if ($('#checks')) {
      $('#checks').innerHTML=checks();
      $('#sentence').innerHTML=rule(d.draft);
      $('[data-act="save"]').disabled=!canSave();
    }
  } else if (k==='revision') selected=+val;
  else if (k==='model') state.modelDraft=val;
  else if (k==='port') state.port=val;
  else if (k==='device') {state.device=val; state.attempt=false;}
  else if (['note','amount','qty','priceState'].includes(k)) d[k]=val;
  saveState();
  if (['root','manager','revision','device'].includes(k)) render();
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&menu) handle('menu');});
render();
