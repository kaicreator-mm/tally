// Run in a fresh, isolated offline profile only.
(() => {
  if(state.domains.length!==3||d.id!=='LAB'||d.jobs.length!==1||j?.stage!=='plan'||state.chat.goal)
    throw new Error('Use a fresh browser profile for the synthetic run.');
  let count=0;
  const assert=(value,msg)=>{if (!value) throw new Error(msg+' at '+state.page); count++;};
  const find=id=>(dialog.open?dialog:document).querySelector('[data-act="'+id+'"]');
  const click=id=>{
    if(find(id)?.closest('aside')&&!find(id).getClientRects().length&&
       ![...document.querySelectorAll('[data-act="'+id+'"]')].some(x=>x.getClientRects().length))find('menu').click();
    const el=[...(dialog.open?dialog:document).querySelectorAll('[data-act="'+id+'"]')].find(x=>x.getClientRects().length);
    assert(el&&!el.disabled&&el.getClientRects().length,'Missing or disabled '+id);
    el.click();
  };
  const input=(id,val)=>{
    const el=(dialog.open?dialog:document).querySelector('[data-field="'+id+'"]');
    assert(el&&el.getClientRects().length,'Missing input '+id);
    el.value=val;
    el.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const contains=s=>assert(document.body.innerText.includes(s),'Missing text '+s);
  function approveSource(op){
    input('judgement',op);input('verdict','来源有效，已核对等额和全局约束');click('accept-source');
    contains('从 SAP 到执行检查');
  }
  function propose(policy='auto'){
    input('policyMode',policy);input('designWhy','固定入口，独立验包');click('plan');contains('计划复核');
    assert(j.stage==='planning'&&!find('start')&&!find('auto'),'Executed unapproved draft');
  }
  function approvePlan(){
    input('dagWhy','前置和写入范围已核对');click('freeze');assert(j.stage==='tasks','No active plan');
  }
  function qualify(exercise=false){
    assert(find('release').disabled,'CI alone unlocked release');
    click('delivery-tab:acceptance');
    assert(find('delivery-freeze').disabled,'Frozen before preview');
    if(exercise){
      click('delivery-preview-fail');contains('扩展丢失');assert(find('delivery-review:technical').disabled,'Approved failed preview');
    }
    click('delivery-preview');contains('独立消费验包回执');
    if(exercise){
      const original=JSON.stringify(d.orders);
      input('delivery-amount','1500');click('delivery-try-order');click('delivery-try-self');contains('拒绝操作');
      click('delivery-try-lost');contains('结果未知');click('delivery-try-read');contains('未新增审批事件');
      assert(JSON.stringify(d.orders)===original,'Preview modified runtime data');
    }
    click('delivery-review:technical');input('delivery-reason','已复核准确候选与消费回执');click('delivery-review-pass:technical');
    if(exercise){
      click('delivery-review:business');input('delivery-reason','业务需要再核对等额');click('delivery-review-reject:business');
      assert(find('delivery-freeze').disabled,'Ignored business rejection');contains('退回蓝图修订');
    }
    click('delivery-review:business');input('delivery-reason','已核对等额业务场景与旧订单保留');click('delivery-review-pass:business');
    click('delivery-freeze');input('delivery-reason','当前可见证据全部匹配');click('delivery-freeze-confirm');
    assert(find('release').disabled,'Freeze alone unlocked release');
    if(exercise){click('delivery-independent-missing');assert(find('release').disabled,'Missing independent receipt');}
    click('delivery-independent');contains('候选边界复验');
    click('delivery-tab:publish');contains('交付证据包索引');
    click('release');input('delivery-reason','发布负责人确认变更、证据及回退点');click('confirm-release');
  }
  const saved=localStorage.getItem(key);
  try {
    const apply=()=>{click('probe-cfg');click('apply-cfg');click('confirm-cfg');};
    click('quick:agent');input('cfg-parallel','9');click('probe-cfg');assert(find('apply-cfg').disabled,'Capacity');
    input('cfg-parallel','3');apply();click('config:github');input('cfg-rights','只读');click('probe-cfg');contains('只读连接');
    input('cfg-rights','读取与提交草案');input('cfg-repo','pilot-{id}');apply();
    click('config:ci');input('cfg-provider','GitHub Actions');apply();
    assert(j.resources.config.ci.provider==='Woodpecker','Auto-applied draft');
    click('go:library');click('pick:approval');click('lib-tab:trial');click('lib-run');click('lib-pin');click('lib-confirm');
    click('adopt');contains('pilot-{id}');click('sync-batch');
    assert(j.resources.repository==='tally-lab/pilot-lab'&&j.resources.components.approval==='1.1.0','Adoption lost');
    click('go:home');click('resume:1');contains('23 个源文件');contains('等额时是否需要');
    assert(find('accept-source').disabled,'Open blocker ignored');
    click('view:links');click('file:R17');contains('rules/R17.yaml');
    input('commentText','作为等额边界回归依据');click('add-note');
    input('reply1','S3 要求超过，C8 等额免审');click('answer:1');
    assert(find('accept-source').disabled,'Answer accepted without review');click('resolve:1');
    approveSource('gt');input('checkRole','内控复核人');input('checkQuestion','本人提交时是否禁止自批');click('add-review');input('extraAmount','1480');input('extraWhy','采购样单');click('extra');
    propose('key');click('task:T08');contains('补充回归');
    input('dagWhy','请补充第二个低值案例');click('replan');input('extraAmount','400');input('extraWhy','低额采购');click('extra');
    propose('key');approvePlan();
    click('auto');assert(demo.find(j,'T01').status==='review','Manual gate skipped');
    click('commit:'+demo.find(j,'T01').runs[0].sha);contains('Git 提交');click('close');
    input('reviewWhy','补齐输入解释');click('reject-task');input('response','补充金额类型及缺证处理说明');click('start');click('complete');
    input('reviewWhy','已核对修改');click('accept-task');click('launch');contains('Agent 执行台');
    click('collect');click('task:T03');contains('本人提交时是否禁止自批');input('reviewWhy','绑定不允许自批');click('accept-task');click('auto');assert(j.selected==='TV1','Missing validator');
    input('reviewWhy','验包结果完整');click('accept-task');click('auto');click('buildtab:audit');contains('批准计划');
    click('go:release');contains('GitHub Actions');click('quick:ci');contains('返回应用交付');click('go:release');click('ci-fail');contains('节点失联');assert(find('release').disabled,'Stale CI');click('suite');contains('16 / 16');contains('组件版本与任务产物一致');qualify();click('deploy');click('activate');
    click('return');click('go:home');click('resume:2');contains('Forge-A 正在执行 T02');click('task:T04');click('component:boundary@1.0.0');contains('返回应用构建');click('go:build');
    assert(j.selected==='T04'&&j.tab==='dag','Lost source task');click('start');click('complete');
    click('buildtab:runs');click('collect');click('buildtab:dag');click('auto');click('task:TV1');
    input('reviewWhy','样例复验');click('accept-task');click('auto');
    click('go:home');click('switch');click('switch:0');contains('审批端与规则');
    click('go:release'); contains('I02');click('delivery-case:I02');contains('阻断交付');click('close');click('delivery-tab:artifacts');contains('封装提交');click('delivery-tab:tests');assert(find('release').disabled,'Unlocked failure');
    click('repair');assert(j.tasks.filter(t=>!t.out).length===3,'Repair scope');
    click('auto');click('go:release');assert(find('release').disabled,'Stale proof');
    click('filter:单元');click('subset');contains('9 未执行');
    assert(find('release').disabled,'Partial release');
    click('suite');contains('13 / 13');click('delivery-tab:history');click('delivery-history:2-1');contains('历史只读');click('close');click('delivery-tab:tests');qualify(true);
    assert(live.n===1,'Premature activation');
    click('deploy-fail');assert(!find('activate'),'Activated bad build');click('deploy');click('activate');
    input('amount','1000');click('order');click('quote');contains('3750');
    assert(d.orders[0].state==='免主管审批'&&d.orders[2].state==='待主管审批','Lost historical rule');
    click('process:3');input('role','self');click('approve:3');contains('申请人不能自批');
    input('role','manager');click('lost:3');contains('结果未知');click('read:3');
    assert(d.orders[2].events===1,'Duplicate approval');
    click('return');click('go:ops');click('incident');click('go:orders');
    assert(find('order').disabled&&find('quote').disabled,'Action on incident');
    click('return');click('probe');click('fix');assert(d.incident,'No recovery gate');click('probe');
    click('inspect');assert(!d.incident,'Recovery failed');
    click('rollback');click('rollback-now');assert(live.n===1&&d.orders[2].at.n===2,'Lost history');
    click('go:home');click('new');
    assert(!dialog.open&&state.page==='chat','Intake requires dialogue');
    input('message','员工报销达到 500 元交主管审批');click('speak');contains('只做金额审批');
    click('say:0');click('say:0');contains('金额达到或超过 500');
    click('say:0');contains('金额超过 500');
    input('message','等于也审批，依据《差旅费报销办法》');click('speak');
    input('message','附上车票原件');click('speak');click('review-brief');click('create');
    assert(d.draft.policy==='差旅费报销办法'&&d.draft.op==='gte'&&d.brief.supplements.includes('附上车票原件'),'Lost brief');
    assert(!d.draft.pricing&&!live&&!d.revisions.length,'Copied state');
    click('tab:flow');input('manager','false');click('tab:rule');contains('W4 缺少唯一审批端');
    click('tab:flow');input('manager','true');click('tab:rule');
    click('test');click('save');click('send');contains('18 个源文件');
    input('verdict','制度来源需要补齐条款');click('send-back');contains('工程退回');input('policy','差旅费报销办法第 3 条');
    click('test');click('save');click('view:diff');contains('修改');click('send');contains('重新提交自');
    approveSource('gte');propose();approvePlan();click('wave');click('task:T02');click('start');click('pause');click('auto');
    assert(demo.find(j,'T06').status==='waiting','Ignored pauses');
    click('start');click('complete');click('auto');click('buildtab:runs');contains('UX-A');
    click('go:release');click('suite');contains('10 / 10');qualify();click('deploy');click('activate');
    contains('提交报销单');input('amount','500');click('order');assert(d.orders[0].state==='待主管审批','Lost inclusive threshold');
    click('return');click('go:home');click('new');click('say:0');click('say:1');click('say:0');click('say:0');click('create');
    input('limit','1000');click('test');click('save');click('connection');click('toggle-online');click('send');contains('已排队');
    click('go:rules');input('limit','2500');click('go:versions');click('toggle-online');
    assert(j.r.limit==='1000'&&d.draft.limit==='2500','Queued version drifted');
    approveSource('gt');propose();approvePlan();click('wave');click('task:T02');click('fault');click('auto');contains('Forge 无回执');
    click('fault');click('task:T02');click('start');click('complete');click('task:T05');click('start');click('complete');click('auto');
    click('go:release');click('suite');qualify();click('deploy');click('activate');click('order');
    click('go:rules');input('price','1190');input('limit','2000');input('note','保留此草稿');click('go:lab');contains('有 1 笔的审批路径会变化');contains('仅策略资产变化');click('test');click('save');
    click('assets');click('apply-assets');click('order');click('quote');contains('3570');
    assert(d.jobs.length===1&&d.orders[0].state==='待主管审批'&&d.orders[1].state==='免主管审批','Asset drift');
    click('go:rules');input('op','gte');click('go:lab');contains('需重制审批包');
    click('return');click('go:settings');click('config:llm');
    const oldModel=d.model;
    input('cfg-port','9');click('probe-cfg');contains('检查失败');
    assert(find('apply-cfg').disabled&&d.model===oldModel,'Failed check applied');
    input('cfg-port','11434');input('cfg-model','tally-code-7b');click('probe-cfg');click('apply-cfg');click('confirm-cfg');
    assert(d.model.includes('7b')&&d.jobs[0].model===oldModel,'Attempt snapshot lost');
    click('config:history');click('restorecfg:0');click('probe-cfg');click('apply-cfg');click('confirm-cfg');
    assert(!d.env.overrides.llm&&d.model===oldModel,'Restore failed');
    click('scope:base');click('config:agent');input('cfg-tester','仅确定性工具');apply();assert(R.current(state.domains[1],'agent').parallel==='3','Domain override lost');click('scope:domain');
    click('config:sdk');input('cfg-forge','服务不可用');click('probe-cfg');assert(find('apply-cfg').disabled,'Missing service');click('discard-cfg');
    click('go:library');input('lib-query','not-a-component');contains('没有符合条件');click('lib-reset');
    input('lib-type','Element');click('lib-filter:up');click('pick:validity');click('lib-tab:versions');contains('无效日期区间');
    click('lib-view:1.2.0-rc.1');contains('要求 SDK');click('lib-tab:trial');assert(find('lib-run').disabled,'Unsupported SDK');
    input('lib-version','1.1.0');input('lib-scenario','2');click('lib-run');contains('机型不符');
    input('lib-scenario','4');assert(find('lib-pin').disabled,'Proof not invalidated');click('lib-run');click('lib-pin');click('lib-confirm');
    assert(R.pins(d).validity==='1.1.0'&&live.components.validity==='1.0.0','Pin leaked into runtime');
    click('lib-history');click('lib-undo');click('lib-restore');assert(R.pins(d).validity==='1.0.0','Undo');
    click('derive');input('fork-name','试点手册检查');click('make-copy');contains('私有副本');click('lib-filter:custom');contains('试点手册检查');
    click('lib-filter:all');
    click('go:domains');click('switch');click('switch:0');
    assert(d.id==='PO'&&d.orders.length===3,'Lost domain');
    const layout=[];
    for(const page of [...Object.keys(sections),'chat',...Object.keys(spaces)]) {
      go(page);
      assert(document.documentElement.scrollWidth<=window.innerWidth,'Page overflow '+page);
      assert(!document.body.innerText.includes('NaN'),'Version name invalid');
      if([...document.querySelectorAll('button,.card,.top')].some(el=>el.scrollWidth>el.clientWidth+1))
        layout.push(page);
    }
    return {width:window.innerWidth,assertions:count,overflow:layout};
  } finally {
    if(dialog.open)dialog.close();
    state=JSON.parse(saved);selected=0;menu=false;$('#toast').textContent='';render(true);
  }
})()
