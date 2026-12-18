// Load in an isolated browser page with empty storage, NEVER over a user session.
(() => {
  if (state.domains.length!==1 || d.jobs.length || live || d.revisions.length!==1 || d.note)
    throw new Error('Use a fresh browser profile for the synthetic run.');
  let count=0;
  const assert=(value,msg)=>{if (!value) throw new Error(msg); count++;};
  const click=id=>{
    const find=()=> (dialog.open?dialog:document).querySelector('[data-act="'+id+'"]');
    if (find()?.closest('aside') && !find().getClientRects().length) $('[data-act="menu"]').click();
    const el=find();
    assert(el && !el.disabled && el.getClientRects().length,'Missing or disabled '+id+' at '+state.page);
    el.click();
  };
  const input=(id,val)=>{
    const el=$('[data-field="'+id+'"]');
    assert(!!el,'Missing input '+id);
    el.value=val;
    el.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const contains=s=>assert(document.body.innerText.includes(s),'Missing text '+s+' at '+state.page);
  const saved=localStorage.getItem(key);
  try {
    assert($('nav').children.length===10,'Tally navigation');
    click('go:versions');
    assert(!$('[data-act="go:orders"]'),'Orders visible before delivery');
    click('go:rules'); input('note','保留此草稿');
    click('tab:flow'); input('manager','false'); click('tab:rule'); contains('W4 缺少唯一审批端');
    click('tab:flow'); input('manager','true'); click('tab:rule'); click('test');
    click('go:versions'); click('connection'); click('toggle-online'); click('send');
    contains('已排队'); click('go:rules'); input('limit','2500'); click('go:versions');
    click('toggle-online');
    assert(j.r.limit==='1000'&&d.draft.limit==='2500','Queued version drifted');
    click('fault'); click('build'); contains('Forge 未返回候选');
    assert(!$('[data-act="verify"]'),'Premature verification');
    click('fault'); click('build'); click('wrong'); click('verify'); contains('复验未通过');
    click('go:release'); assert(!$('[data-act="release"]'),'Premature release');
    click('go:build'); click('wrong'); click('verify'); click('go:release'); click('release');
    assert(!live,'Delivery activated automatically'); click('activate');
    click('order'); click('quote'); contains('3750'); contains('待主管审批');
    click('process:1'); input('role','self'); click('approve:1'); contains('申请人不能自批');
    assert(d.orders[0].events===0,'Self approval'); click('close');
    click('go:rules'); input('price','1190'); input('limit','2000'); click('test'); click('save');
    click('assets'); click('apply-assets'); click('order'); click('quote');
    contains('3750'); contains('3570'); contains('免主管审批'); contains('待主管审批');
    assert(d.jobs.length===1&&d.note==='保留此草稿'&&d.id==='PO','Lost identity or created tasks');
    click('process:1'); click('lost:1'); contains('结果未知'); click('read:1'); click('detail:1');
    contains('审批事件'); assert(d.orders[0].events===1,'Duplicate effect'); click('close');
    click('go:rules'); input('op','gte'); click('test'); click('save'); click('send');
    contains('仅重制审批包'); click('build'); click('verify'); click('go:release'); click('release'); click('activate');
    input('amount','2000'); click('order');
    assert(d.orders[2].state==='待主管审批'&&live.pkg!=='1.0.0'&&live.quote==='1.0.0','Package boundary');
    click('return'); click('go:ops'); click('incident'); click('go:orders');
    assert($('[data-act="order"]').disabled,'Fault permits writes');
    click('go:ops'); click('rollback'); click('rollback-now');
    assert(live.n===2&&d.orders[2].at.n===3,'History overwritten');
    click('go:settings'); input('model','本机服务'); input('port','9'); click('apply-model');
    assert(d.model==='关闭','Failed check applied'); input('port','11434'); click('apply-model');
    assert(d.model==='本机服务'&&d.jobs[0].model==='关闭','Attempt snapshot lost');
    click('go:library'); input('device','wrong'); click('evaluate'); contains('机型不符');
    click('go:domains'); click('new'); input('prep','unknown'); click('analyze'); contains('资料不足');
    input('prep','ready'); click('analyze'); click('create');
    assert(!live&&!d.revisions.length&&!d.draft.root,'New domain copied previous data');
    input('policy','制度'); input('catalog','价目'); input('price','1250'); input('limit','1000');
    click('tab:flow');input('root','true');input('manager','true');click('tab:rule');click('test');click('save');
    assert(d.revisions.length===1,'Blank template failed');
    click('return'); click('switch'); click('switch:0');
    assert(d.orders.length===3&&d.note==='保留此草稿','Domain switch lost state');
    const layout=[];
    for(const page of [...Object.keys(sections),...Object.keys(spaces)]) {
      go(page);
      assert(document.documentElement.scrollWidth<=window.innerWidth,'Page overflow '+page);
      if([...document.querySelectorAll('button,.card,.top')].some(el=>el.scrollWidth>el.clientWidth+1))
        layout.push(page);
    }
    return {width:window.innerWidth,assertions:count,overflow:layout};
  } finally {
    if (dialog.open) dialog.close();
    state=JSON.parse(saved); selected=0; $('#toast').textContent=''; render(true);
  }
})()
