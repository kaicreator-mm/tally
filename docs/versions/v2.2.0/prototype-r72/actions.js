function download(name,object) {
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([JSON.stringify(object,null,2)+'\n'],{type:'application/json'}));
  link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1500);
}
function guide() {
  modal('工程演示指南',
    row('Settings','调整工程配置','在工程设置中检查并应用更改，核对待审批次差异后同步。')+
    row('Blocks','升级组件','搜索有效期检查，比较版本，试用反向日期后锁定。版本变更记录支持撤销。')+
    row('MessageSquareText','新建一个领域','从业务描述开始，补金额边界、制度和首版范围。')+
    row('Workflow','从蓝图生成任务','采购试点已提交。答复 S3 意见，复核后确认口径。补充回归输入，生成并审核任务图。')+row('UserRound','查看 Agent 工作','采购执行演练包含并行任务和一次暂停。选择具体尝试，查看日志、分支和提交。')+
    row('FlaskConical','修复一个真实可复现的样例错误','采购协同的 I02 等额判断不一致。创建修复，执行受影响任务，完整复验后锁定。')+
    row('Activity','部署与恢复','先演练绑定缺失，再部署并切换。模拟写入超时后诊断、修复和回归。')+
    note('浏览器本机推演。请只使用合成数据。不会调用真实模型、执行器、工厂、Git 或业务服务。')+
    actions(btn('new','新建领域','Plus','primary'),btn('trial','采购试点'),btn('switch:0','采购协同'),btn('reset','重置演示','RotateCcw','ghost')));
}
function projectAction(act,arg) {
  const x=candidateJob(),id=x?.selected;
  const selectedTask=()=>demo.find(x,id);
  switch(act) {
    case 'trial': switchTo(1); return go(j?'build':'versions');
    case 'new': case 'review-brief': case 'speak': case 'say': case 'chat-edit': case 'edit-save': case 'create': case 'brief-download':
      return onChat(act,arg);
    case 'inspect-plan': x.tab='analysis'; return go('build');
    case 'open-dag': x.tab=x.tasks.length?'dag':'analysis';return go('build');
    case 'buildtab': x.tab=arg;return go('build');
    case 'list':x.list=!x.list;return render();
    case 'task':
      if(x.selected!==arg)x.reviewWhy='';
      x.selected=arg; x.tab='dag';
      if(state.page!=='build')go('build');else render();
      $('#taskreport').scrollIntoView({block:'start'});return;
    case 'task-export':return download(x.key+'-'+id+'.json',{batch:x.key,blueprint:x.input,task:selectedTask(),
      inputs:selectedTask().deps.map(k=>demo.find(x,k).out),model:x.model,contract:x.r,stop:'越出任务写集或契约变化时停止'});
    case 'export-history':return download('batch-'+arg+'.json',d.jobs.find(y=>y.id===+arg));
    case 'export-job':return download(x.key+'.json',x);
    case 'start':
      if(state.online&&demo.start(j,id,selectedTask().response||'')){
        delete selectedTask().response;return refresh(id+' 已启动。可暂停，或执行并收取本地产物。');
      }
      if(last(selectedTask().runs)?.decision?.pass===false)return notify('请先说明如何处理驳回意见');
      return notify('检查并发上限、直接前置和写入范围');
    case 'pause':demo.pause(j,id);return refresh('仅暂停 '+id);
    case 'complete':
      if(!state.online)return;
      demo.complete(j,id,state.broken);
      if(['mismatch','verified'].includes(j.stage))return finish('release','已按批次配置运行 CI 样例');
      return refresh(selectedTask().status==='failed'?'执行失败，已保留尝试':selectedTask().status==='review'?'请复核提交':'已登记产物 · '+id);
    case 'wave':case 'auto':
      if(!state.online)return;
      demo.runReady(j,state.broken,act==='auto');
      if(['mismatch','verified'].includes(j.stage))return finish('release','已按批次配置运行 CI 样例');
      return finish('build',j.stage==='built'?'已生成候选，等待交付测试':jobStats(j)+' 已完成');
    case 'stale':j.stale=!j.stale;return refresh(j.stale?'审批端将使用相反的比较方式':'已恢复契约绑定');
    case 'filter':x.filter=arg;return render();
    case 'suite':case 'subset':case 'ci-fail':
      if(!state.online)return;
      demo.verify(j,act==='subset'?j.filter:'全部',act==='ci-fail');
      if(act==='suite')j.filter='全部';
      return finish('release',demo.gate(j)?'可见必检已通过，仍需独立验收':'仍有失败或未执行项，不能交付');
    case 'manifest':return download(demo.latest(x).key+'.json',{batch:x.key,blueprint:x.input,manifest:demo.latest(x),
      verification:demo.lastRun(x)||null,qualification:x.qualification||null,release:x.lock||null,rollback:x.previous,simulation:true});
    case 'repair':
      if(demo.repair(j))return finish('build','保留失败记录，重做 '+j.invalidated.join('、'));break;
    case 'release':
      if(state.online&&j?.stage==='verified'&&demo.qualification.qualified(j))
        return modal('确认交付锁定',line('候选',esc(demo.latest(j).key))+line('验证回执',esc(demo.lastRun(j).ci.run))+
          line('恢复点',esc(demo.qualification.packageIndex(j).rollback))+note('此操作只锁定本地样例交接。实际启用仍需运维部署、冒烟及回读。')+field('锁定结论与依据','delivery-reason','',false,240)+
          actions(btn('confirm-release','确认锁定','LockKeyhole','primary'),btn('close','取消')));
      break;
    case 'confirm-release':if(state.online&&demo.release(d,value('delivery-reason')||''))return finish('ops','已锁定本次交付，尚未启用');break;
    case 'deploy':case 'deploy-fail':
      if(state.online)return refresh(demo.deploy(d,act==='deploy-fail')?'预发布冒烟通过，等待切换':'冒烟失败，保留原运行版本');
      break;
    case 'activate':
      if(state.online&&demo.activate(d)) {selected=0;return finish('orders','已启用 '+d.live.rc+'，原订单版本保持不变。');}break;
    case 'incident':
      if(state.online&&demo.incident(d))return finish('ops','写入超时，请先运行诊断测试。');break;
    case 'probe':case 'fix':
      if(state.online&&demo.diagnose(d,act))return refresh(d.incident?'仍未恢复写入，请查看下一步。':'恢复回归通过');break;
    case 'inspect':
      d.inspection={n:live.n,rc:live.rc,incident:d.incident,when:new Date().toISOString(),
        rows:demo.checks(live,false,d.incident)};
      return refresh('已更新健康检查');
    case 'rollback': return confirmStep('回退前复验','将对上一组合执行端绑定、业务判断和读写检查。通过后仅切换新业务，保留原订单。','rollback-now','执行复验并回退');
    case 'rollback-now': if(state.online&&demo.rollback(d))return refresh('已回退并核对原组合');break;
    default:return reviewAction(act,arg);
  }
  notify('请检查本次候选、执行条件和连接状态。');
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
  modal('演示'+recordType()+' #'+o.id,line('金额',o.amount)+line('提交时规则',rule(o.at.r))+line('蓝图版本',version(o.at))+
    line('业务状态',o.state)+line('审批事件',o.events)+
    (view?btn('close','返回'):select('当前角色','role',[['manager','主管 B'],['self','申请人 A · 兼任主管'],['missing','未核实角色']],'manager')+
      '<div id="roleError" role="status"></div>'+
      actions(btn('approve:'+o.id,'批准'+recordType(),'Check','primary'),btn('lost:'+o.id,'模拟写后断连'))));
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

    case 'switch':
      if (arg!==undefined) return switchTo(+arg);
      return modal('切换领域',state.domains.map((x,i)=>row('Layers',esc(x.name),x.id,btn('switch:'+i,i===state.index?'当前':'打开'))).join('')+actions(btn('new','新建领域','Plus')));
    case 'revision':
      return modal('选择蓝图版本','<p>影响工作台与蓝图预览。已接收批次、运行组合和草稿保持不变。</p>'+
        d.revisions.slice().reverse().map(x=>row('GitBranch',version(x),rule(x.r),btn('choose:'+x.n,'查看'))).join('')+
        actions(btn('go:rules','编辑草稿','Network')));
    case 'choose': selected=+arg; return go('versions');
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
    case 'resolve-feedback':
      if(d.feedback&&v.n>d.feedback.n&&demo.kind(d,v)==='same'){
        d.tech.push(d.feedback.batch+' · 修订内容与运行版本相同，已确认关闭');delete d.feedback;
        return refresh('已关闭反馈，未改变运行组合');
      }return;
    case 'restore': return confirmStep('恢复所选知识到草稿','将用 '+version(v)+' 替换当前规则与来源。保留备注、历史版本和订单。请重新试算并另存版本。','restore-now','替换草稿');
    case 'restore-now':
      d.draft=demo.copy(v.r); d.tested=null; state.tab='rule'; selected=0; return go('rules');
    case 'assets':
      return modal('仅更新资产',compare(v.r,live.r)+
        note('只改变新订单。保留全部原有订单，审批包 v'+live.pkg+(live.quote?'、报价包 v'+live.quote:'')+' 和应用 v'+live.app+' 不变。')+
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
    case 'dequeue': d.queue=null;delete d.sendSnapshot; return refresh('已取消排队。版本仍保留。');
    case 'sync':
    case 'toggle-online':
      if (act==='toggle-online') state.online=!state.online;
      if (state.online) {
        const sent=state.domains.map(x=>demo.sync(x));
        if (sent[state.index]) return finish('build','已恢复模拟连接，待发送蓝图已接收。');
      }
      return refresh(state.online?'已模拟同步全部本地版本':'已进入模拟离线状态');

    case 'cancel-job': return confirmStep('取消本批','取消后仍保留历史尝试与当前运行版本。','confirm-cancel','取消本批');
    case 'confirm-cancel':
      demo.gov.event(j,'工程负责人','取消批次','保留历史与尝试');
      for(const t of j.tasks) if(['running','paused','review'].includes(t.status)) {
        const a=last(t.runs);
        a.ended=new Date().toISOString();a.cancelled=true;a.log.push('批次取消，停止执行');t.status='cancelled';
      }
      j.stage='cancelled'; return finish('versions','已保留本批记录');
    case 'fault': state.broken=!state.broken; return refresh(state.broken?'已模拟 Forge 失联':'Forge 模拟连接已恢复');
    case 'order': return demo.order(d,value('amount'))?refresh('已提交，版本已锁定'):notify('请输入 1 至 9 位正整数');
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

    case 'gap': return modal('签章能力缺口',line('目标','对审批结果签章')+line('输入','已批准的订单引用')+line('输出','签章结果引用')+line('原节点','W4')+note('此处仅预览提交内容，未发起真实任务。')+actions(btn('close','返回')));

    case 'reset': return confirmStep('重置本地演示','将清除此原型中的所有演示领域、草稿和订单，恢复采购样例。','reset-now','确认重置');
    default: if(deliveryAction(act,arg)||workspaceAction(act,arg))return;return projectAction(act,arg);
    case 'reset-now': state=blank();selected=0;return go('home');
  }
}
document.addEventListener('click',e=>{
  const el=e.target.closest('[data-act]');
  if (el && !el.disabled) handle(...el.dataset.act.split(':'));
});
document.addEventListener('input',e=>{
  const k=e.target.dataset.field, val=e.target.value;
  if(workspaceInput(k,val,e.target))return;
  if(dialog.open)return;
  if(k==='message') {state.chat.text=val; saveState();return;}
  if (!k) return;
  if(k==='lookup'){
    for(const b of document.querySelectorAll('.path'))b.hidden=!b.textContent.toLowerCase().includes(val.trim().toLowerCase());
    return;
  }
  if(j&&k==='commentText'){j.comments[j.file]=val;saveState();return;}
  if(j&&k==='response'){demo.find(j,j.selected).response=val;saveState();return;}
  if(j&&(['checkRole','checkQuestion','checkId','judgement','verdict','extraAmount','extraWhy','designWhy','policyMode','topology','dagWhy','reviewWhy'].includes(k)||/^reply\d+$/.test(k))){
    j[k]=val;saveState();return;
  }
  if (Object.prototype.hasOwnProperty.call(d.draft,k)) {
    d.draft[k]=['root','manager'].includes(k)?val==='true':val;
    if ($('#checks')) {
      $('#checks').innerHTML=checks();
      $('#sentence').innerHTML=rule(d.draft);
      $('[data-act="save"]').disabled=!canSave();
    }
  } else if (k==='revision') selected=+val;

  else if (['note','amount','qty','priceState'].includes(k)) d[k]=val;
  saveState();
  if (['root','manager','revision','device'].includes(k)) render();
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&menu)handle('menu');
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.target.dataset.field==='message'){
    e.preventDefault();handle('speak');
  }
});
render();
