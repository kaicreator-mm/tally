// Run in a fresh, isolated offline profile only.
(() => {
  if(state.domains.length!==2||d.id!=='PO'||d.jobs.length!==2||j?.stage!=='mismatch'||state.chat.goal)
    throw new Error('Use a fresh browser profile for the synthetic run.');
  let count=0;
  const assert=(value,msg)=>{if (!value) throw new Error(msg+' at '+state.page); count++;};
  const find=id=>(dialog.open?dialog:document).querySelector('[data-act="'+id+'"]');
  const click=id=>{
    if(find(id)?.closest('aside')&&!find(id).getClientRects().length)find('menu').click();
    const el=find(id);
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
  const saved=localStorage.getItem(key);
  try {
    contains('审批端与规则');
    click('go:release'); contains('I02');assert(find('release').disabled,'Unlocked failure');
    click('repair');assert(j.tasks.filter(t=>!t.out).length===3,'Repair scope');
    click('auto');click('go:release');assert(find('release').disabled,'Stale proof');
    click('filter:单元');click('subset');contains('9 未执行');
    assert(find('release').disabled,'Partial release');
    click('suite');contains('13 / 13');click('release');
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
    click('test');click('save');click('send');contains('5 个节点');
    click('plan');click('wave');click('task:T02');click('start');click('pause');click('auto');
    assert(demo.find(j,'T06').status==='waiting','Ignored pauses');
    click('start');click('complete');click('auto');click('buildtab:runs');contains('Domain UX');
    click('go:release');click('suite');contains('10 / 10');click('release');click('deploy');click('activate');
    contains('提交报销单');input('amount','500');click('order');assert(d.orders[0].state==='待主管审批','Lost inclusive threshold');
    click('return');click('go:home');click('trial');click('connection');click('toggle-online');click('send');contains('已排队');
    click('go:rules');input('limit','2500');click('go:versions');click('toggle-online');
    assert(j.r.limit==='1000'&&d.draft.limit==='2500','Queued version drifted');
    click('plan');click('wave');click('task:T02');click('fault');click('auto');contains('Forge 无回执');
    click('fault');click('task:T02');click('start');click('complete');click('task:T05');click('start');click('complete');click('auto');
    click('go:release');click('suite');click('release');click('deploy');click('activate');click('order');
    click('go:rules');input('price','1190');input('limit','2000');input('note','保留此草稿');click('go:lab');contains('有 1 笔的审批路径会变化');contains('仅策略资产变化');click('test');click('save');
    click('assets');click('apply-assets');click('order');click('quote');contains('3570');
    assert(d.jobs.length===1&&d.orders[0].state==='待主管审批'&&d.orders[1].state==='免主管审批','Asset drift');
    click('go:rules');input('op','gte');click('go:lab');contains('需重制审批包');
    click('return');click('go:settings');input('model','本机服务');input('port','9');click('apply-model');
    assert(d.model==='关闭','Failed check applied');input('port','11434');click('apply-model');
    assert(d.model==='本机服务'&&d.jobs[0].model==='关闭','Attempt snapshot lost');
    click('go:library');input('device','wrong');click('evaluate');contains('机型不符');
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
