// Delivery workspace. Keep candidate evidence distinct from live business state.
const Q=demo.qualification;
const releaseTabs=[['artifacts','制品与变更'],['tests','测试与缺陷'],['acceptance','验收与冻结'],['publish','发布与交接'],['history','交付历史']];
const deliveryMutable=x=>x===j&&['built','verified','mismatch'].includes(x.stage)&&state.online&&!d.incident;
const deliveryBadge=s=>pill(({PASS:'通过',FAIL:'失败',NOT_RUN:'未执行'})[s]||s,s==='PASS'?'ok':s==='FAIL'?'danger':'warn');
function release(){
  const x=candidateJob(),c=x&&demo.latest(x);
  const title=head('应用交付','候选制品、验证证据、人工验收与部署准备。',x?flag(x.stage):'');
  if(!c||['tasks','plan','planning'].includes(x.stage))return title+panel('等待本批次候选',
    '<p>构建完成后才能验收与锁定新组合。旧候选只供查阅。</p>'+mainBtn('go:build','查看 Task DAG'))+deliveryHistory();
  const q=Q.report(x),tab=x.deliveryTab||'tests',can=deliveryMutable(x),locked=['active','delivered'].includes(x.stage);
  const next=q.find(z=>z.status!=='PASS'),ready=Q.qualified(x);
  const routes={ci:'tests',preview:'acceptance',technical:'acceptance',business:'acceptance',freeze:'acceptance',independent:'acceptance'};
  return title+ `<section class="surface release-hub">
    <div class="release-hub-top"><div><small>候选制品 / STAGING · 本地演示</small><h2>${esc(c.key)} ${pill(version(x),'blue')}</h2><small>制品 ${short(A.oid(c))} · 当前运行 ${esc(live?.rc||'后台骨架')}</small></div>
      ${actions(btn('manifest','候选 JSON','Download'),locked?mainBtn('go:ops','查看运维') : btn('release','锁定交付','LockKeyhole','primary',!can||!ready))}</div>
    <div class="release-gates">${q.map(g=>`<button data-act="delivery-tab:${routes[g.id]}" class="release-gate ${g.status.toLowerCase()}">${ic(g.status==='PASS'?'CircleCheck':g.status==='FAIL'?'CircleAlert':'CircleDot',18)}<div><b>${g.title}</b><small>${deliveryBadge(g.status)}</small></div></button>`).join('')}</div>
    <div class="release-next"><div class="grow"><b>${locked?'已形成交接记录':next?'下一步 · '+next.title:'待发布负责人锁定'}</b><small>${locked?'查看发布与交接、预发布冒烟和生效记录。':next?'所有必检、审查及独立回执必须针对同一候选。':'核对版本说明、恢复点和交付包索引。'}</small></div>${!locked?btn('delivery-tab:'+(next?routes[next.id]:'publish'),'处理下一步','ArrowRight','link'):''}</div>
    </section>`+
    `<div class="subnav delivery-nav">${releaseTabs.map(([id,name])=>`<button data-act="delivery-tab:${id}" aria-pressed="${tab===id}">${name}</button>`).join('')}</div>`+
    ({artifacts:deliveryArtifacts,tests:deliveryTests,acceptance:deliveryAcceptance,publish:deliveryPublish,history:deliveryHistory})[tab](x);
}
function deliveryArtifacts(x){
  const c=demo.latest(x),s=Q.subject(x),comb=demo.candidate(x),prior=x.previous,accepted=demo.accepted(demo.find(x,'T07'));
  const parts=[['后台与申请/主管端',prior?.app,comb.app,'T03/T06'],['审批领域包',prior?.pkg,comb.pkg,'T02/TV1'],
    ...(comb.quote?[['报价领域包',prior?.quote,comb.quote,demo.same(c.assembly.pricing,prior?.quoteArtifact||null)?'复用':'T05 或 T06']]:[]),
    ['知识资产',prior?version(prior):'—',version(x),'S3/R17/P1'],['SDK','—',x.resources.config.sdk.version,'批次快照']];
  return split(panel('本次版本组合',list(['交付对象','原运行版本','候选版本','来源'],parts.map(a=>a.map(v=>esc(v||'—'))))+
    line('组件清单',compList(c.components))+note('批量优惠范围尚未就绪的情况下仅交付普通报价。未纳入部分继续保留为草稿。')),
    panel('候选身份与 Git',line('完整候选 ID',esc(c.key))+line('内容摘要',codebox(A.oid(c)))+
      line('T07 封装提交',accepted?shaBtn(accepted.sha):'暂无')+line('源树',short(x.source))+line('批准计划',short(x.planId))+
      line('工程配置',short(c.toolchain))+line('目标环境',esc(c.target))+
      actions(btn('task:T07','查看封装任务','GitBranch'),btn('buildtab:analysis','查看蓝图','FileText'))))+
    panel('制品来源及消费验证',list(['任务','预期输出文件','Git 提交','状态'],x.tasks.map(t=>[taskBtn(t.id)+' '+esc(t.title),esc(t.file),shaBtn(demo.accepted(t)?.sha),demo.intact(x,t)?pill('已核对','ok'):pill('待核对','warn')]))+
      '<details><summary>完整候选清单</summary>'+codebox(c)+'</details>');
}
function deliveryTests(x){
  const c=demo.latest(x),runs=x.runs.filter(r=>demo.same(r.manifest,c)),run=last(runs);
  const previous=x.runs.filter(r=>r.manifest.key!==c.key),failed=run?.rows.filter(r=>r.status==='FAIL')||[];
  return ciPanel(x)+panel('测试计划与缺陷',line('适用范围','当前候选的公开用例、集成、E2E、回归')+
    line('执行身份',run?esc(run.ci.run)+' · '+short(run.ci.subject):'未执行')+
    line('隔离/安全/安装验证','另在验收与冻结页执行')+
    line('缺陷',failed.length?failed.map(r=>btn('delivery-case:'+r.id,r.id+' · '+esc(r.title),'','link')).join(' '):run?'当前记录无有效失败':'未知')+
    (previous.some(r=>r.rows.some(t=>t.status==='FAIL'))?note('早期候选有失败记录。只有当前候选及当前回执可以用于验收。'+btn('delivery-tab:history','查看修复前后记录','','link')):''))+
    runSummary(x);
}
function acceptanceSandbox(x,p){
  const sandbox=x.deliverySandbox?.preview===p.id?x.deliverySandbox:null,o=sandbox?.orders.slice(-1)[0];
  const can=deliveryMutable(x);
  return panel('业务交互预览 · 独立样例',
    '<p>可用自己的样例金额执行一次申请、主管审批和回读。这里的订单不会进入运行后台。</p>'+
    (can?field('申请金额','delivery-amount',sandbox?.amount||x.r.limit,true)+actions(btn('delivery-try-order','提交样例申请','Send','primary')):'')+
    (o?line('样例订单','#'+o.id+' · '+o.amount)+line('申请端结果',esc(o.state))+line('主管待办',o.state==='待主管审批'?'可处理':'无待办')+
      line('审批事件数',o.events)+line('响应状态',o.unknown?'结果未知 · 必须查询':'已确认')+
      (sandbox.feedback?note(esc(sandbox.feedback),sandbox.feedback.includes('拒绝')?'warning':'success'):'')+
      (can?actions(btn('delivery-try-self','演练申请人自批','ShieldCheck','',o.state!=='待主管审批'),
        btn('delivery-try-manager','主管确认','Check','',o.state!=='待主管审批'||o.unknown),
        btn('delivery-try-lost','确认后断连','CloudOff','',o.state!=='待主管审批'||o.unknown),
        btn('delivery-try-read','查询回执','Search','',!o.unknown)):''):'<p>尚未提交交互样例。</p>'));
}
function deliveryAcceptance(x){
  const p=Q.currentPreview(x),can=deliveryMutable(x),visible=demo.gate(x),pok=Q.previewOK(x),t=Q.currentReview(x,'technical'),b=Q.currentReview(x,'business'),f=Q.currentFreeze(x),i=Q.currentIndependent(x);
  const gates=Q.report(x),status=id=>deliveryBadge(gates.find(r=>r.id===id).status);
  const view=p?panel('隔离预览实测 · #'+p.id,
    line('环境',esc(p.environment))+line('备份 / 恢复摘要',short(p.sample.backup)+' / '+short(p.sample.restoredDigest))+
    list(['端','动作','实际结果'],[
      ['申请端','提交等额 '+esc(p.sample.equal.amount),esc(p.sample.equal.requester)],
      ['审批端','读取同一订单待办',esc(p.sample.equal.reviewer)],
      ['原后台','核对旧订单及扩展',p.sample.oldOrders+' 笔旧订单 / '+(p.sample.retained?'扩展保留':'扩展丢失')],
      ['主管端','批准超额订单并回读',esc(p.sample.orders.find(o=>o.amount===+x.r.limit+1)?.state||'—')+' / 1 次事件']
    ])+list(['用例','验收条件','预期','实测','结果'],p.rows.map(r=>[r.id,esc(r.title),esc(r.expected),esc(r.actual),deliveryBadge(r.status)]))+
    '<details><summary>查看隔离数据、迁移差异和恢复记录</summary>'+codebox(p.sample)+'</details>',
    status('preview')):'';
  const reviewCard=(kind,title,sub,r)=>panel(title,'<p>'+sub+'</p>'+
    (r?line('审查者',esc(r.role))+line('决定与理由',esc((r.pass?'接受：':'拒绝：')+r.reason))+line('证据记录','#'+r.preview+' · '+dt(r.when)):note('尚未形成当前候选的审查决定。'))+
    (can?actions(btn('delivery-review:'+kind,r?'重新审查':'查看并决定','ClipboardCheck',pok?'primary':'',!pok),
      r&&!r.pass&&kind==='business'?btn('delivery-return','退回蓝图修订','ArrowLeft'):'',
      r&&!r.pass&&kind==='technical'?btn('delivery-withdraw','撤回候选，重新构建','RotateCcw'):''):''),
    status(kind));
  return panel('安装、端到端业务旅程与迁移恢复',
    note('使用隔离样例验证安装、原后台、历史订单、手写扩展和备份恢复。真实安装与真实迁移尚未执行。')+
    line('候选与测试回执',short(A.oid(demo.latest(x)))+' / '+(demo.lastRun(x)?.ci.run||'未执行'))+
    (can?actions(btn('delivery-preview',p?'重新执行验收预览':'运行验收预览','Play','primary',!visible),
      btn('delivery-preview-fail','演练预览环境异常','TriangleAlert','',!visible)):'')+(!visible?btn('delivery-tab:tests','先完成可见测试','','link'):''),
    status('preview'))+view+(pok?acceptanceSandbox(x,p):'')+
    `<div class="twins">${reviewCard('technical','独立技术审查','核查版本组合、独立验包、迁移恢复和公开测试。此处模拟 Reviewer 的决定。',t)}${reviewCard('business','领域业务验收','确认申请、主管待办、回读与原业务保留符合业务目标。',b)}</div>`+
    split(panel('候选冻结',line('前置条件','公开必检、隔离预览和两项人工确认')+
      (f?line('冻结记录','#'+f.id+' · '+dt(f.when))+line('冻结摘要',short(f.subject.digest))+line('冻结理由',esc(f.reason)):note('候选或可见测试回执变化时，原审批与冻结记录保留为历史。'))+
      (can?btn('delivery-freeze',f?'重新冻结':'核对并冻结','LockKeyhole','primary',!visible||!pok||!t?.pass||!b?.pass):''),status('freeze')),
      panel('冻结后独立验证',
        note('这是公开样例对独立验证环节的演练。真实 Hidden Validation 的保留用例、答案和执行宿主仍为 NOT_RUN。')+
        (i?line('记录与执行者','#'+i.id+' · '+esc(i.operator))+list(['检查','预期','实测','结果'],i.rows.map(r=>[esc(r.title),esc(r.expected),esc(r.actual),deliveryBadge(r.status)])):'')+
        (can?actions(btn('delivery-independent','运行独立核验样例','Play','primary',!f),btn('delivery-independent-missing','演练无回执','CloudOff','',!f)):''),
        status('independent')))+
    panel('发布资格',list(['必检 / 审查','当前候选结果'],gates.map(g=>[g.title,deliveryBadge(g.status)]))+
      note(Q.qualified(x)?'样例发布资格条件满足。仍需发布负责人明确锁定交付。':'任何有效失败、未执行、缺回执或旧证据都阻断发布。')+
      btn('delivery-tab:publish','核对交付包与发布说明','ArrowRight'));
}
function deliveryPublish(x){
  const index=x.lock?.packet||Q.packageIndex(x),s=index.identity,locked=!!x.lock,can=deliveryMutable(x);
  return split(panel('发布说明与范围',line('交付版本',version(x)+' / '+esc(demo.latest(x).key))+line('变更类型',kinds[x.type])+
    line('业务变化',rule(x.r))+line('目标',esc(s.target)+' · '+esc(s.sdk))+line('回退点',esc(index.rollback))+
    line('兼容性',x.previous?'同一后台增量演进；历史订单保留原版本':'首次启用，保留管理后台骨架')+
    (demo.pricing(x.r)?note('仅普通报价；批量优惠未纳入本次范围，不视为通过。'):'')+
    note('样例验证边界：真正的 SDK 运行、干净环境安装、实际平台、安全与性能、真实隐蔽用例、独立人员审查、真实 GitHub/CI 发布仍未执行。'),
    pill(locked?'交付已锁定':Q.qualified(x)?'样例条件齐备':'尚未取得资格',locked?'ok':'warn')),
    panel('运维交接',line('发布责任','发布负责人锁定；运维负责人部署及回读')+
      line('部署策略','先 staging 冒烟，失败保留原版')+line('恢复策略','恢复原活动组合及端绑定；保留旧业务记录')+
      line('交付回执',locked?dt(x.lock.when)+' · '+short(s.digest):'尚未锁定')+
      (locked?line('发布决定',esc(x.lock.reason)): '')+
      line('Git 标签 / Release','真实远端发布 NOT_RUN')+
      (locked?actions(mainBtn('go:ops','进入预发布与运维'),btn('archive:'+x.id,'导出完整证据 ZIP','Download')):actions(btn('release','锁定交付','LockKeyhole','primary',!can||!Q.qualified(x)),btn('archive:'+x.id,'导出当前证据','Download')))))+
    panel('交付证据包索引',list(['文件','用途','内容摘要'],index.files.map(f=>[esc(f.path),esc(f.description),short(f.digest)]))+
      note('当前 ZIP 是可重建的蓝图、样例 Git 与验证记录，正式产品还需要独立安装包、依赖清单、运行文档等真实制品。')+
      '<details><summary>完整证据索引</summary>'+codebox(index)+'</details>');
}
function deliveryHistory(){
  return panel('候选与交付历史',d.jobs.filter(x=>x.candidates?.length).slice().reverse().map(x=>
    '<h3>'+esc(x.key)+' · '+version(x)+'</h3>'+list(['候选','可见测试记录','交付状态','查看'],x.candidates.slice().reverse().map((c,ri)=>{
      const runs=x.runs.filter(r=>demo.same(c,r.manifest));
      return [esc(c.key)+' '+short(A.oid(c)),runs.map(r=>'#'+r.id+' '+r.ci.state).join(' / ')||'未执行',
        live?.rc===c.key?pill('当前运行','ok'):x.lock?.candidate.key===c.key?pill('已锁定历史'):pill('未采用'),
        btn('delivery-history:'+x.id+'-'+(x.candidates.length-ri),'查看证据','','link')];
    }))).join('')||'<p>尚无已生成候选。</p>');
}
function deliveryReviewDialog(x,kind){
  const p=Q.currentPreview(x);
  if(!Q.previewOK(x))return notify('请先完成当前候选的隔离预览');
  modal(kind==='technical'?'独立技术审查':'领域业务验收',
    line('对象',esc(p.subject.candidate)+' · '+short(p.subject.digest))+line('预览回执','#'+p.id)+
    list(['检查','预期','实测'],p.rows.map(r=>[esc(r.title),esc(r.expected),esc(r.actual)]))+
    field('审查结论与依据','delivery-reason','',false,240)+
    actions(btn('delivery-review-pass:'+kind,'确认通过','Check','primary'),btn('delivery-review-reject:'+kind,'拒绝','X'),btn('close','取消')));
}
function deliveryAction(act,arg){
  if(!act.startsWith('delivery-'))return false;
  const x=candidateJob();
  if(act==='delivery-tab'){if(x)x.deliveryTab=arg;return go('release'),true;}
  if(act==='delivery-history'){
    const [b,n]=arg.split('-'),job=d.jobs.find(o=>o.id===+b),c=job?.candidates[+n-1];
    if(!c)return true;
    const runs=job.runs.filter(r=>demo.same(r.manifest,c)),records=Object.entries(job.qualification||{}).map(([k,v])=>[k,v.filter(r=>r.subject.digest===A.oid(c))]);
    modal(c.key+' · 历史只读',line('摘要',A.oid(c))+
      runs.map(r=>'<details><summary>'+esc(r.ci.run)+' · '+r.ci.state+'</summary>'+list(['用例','预期','实测','结果'],r.rows.map(y=>[y.id,esc(y.expected),esc(y.actual),deliveryBadge(y.status)]))+'</details>').join('')+
      '<details><summary>验收、审查、冻结与独立验证记录</summary>'+codebox(Object.fromEntries(records))+'</details><details><summary>候选清单</summary>'+codebox(c)+'</details>'+
      actions(btn('archive:'+job.id,'导出本批完整证据','Download'),btn('close','返回')));
    return true;
  }
  if(act==='delivery-case'){
    const run=demo.lastRun(x),c=demo.latest(x),r=(run&&demo.same(run.manifest,c)?run.rows:demo.suites(x).map(t=>({...t,status:'NOT_RUN',actual:'—'}))).find(r=>r.id===arg);
    if(!r)return true;
    modal(r.id+' · '+esc(r.title),line('候选',esc(c.key))+
      line('执行环境',esc(c.target))+line('输入',esc(r.input))+line('预期',esc(r.expected))+line('实际',esc(r.actual))+line('结果',deliveryBadge(r.status))+
      line('来源 / 对应任务',esc(r.source)+' / '+taskBtn(r.task))+
      (r.status==='FAIL'?line('缺陷处置',r.id==='I02'?'阻断 · 工程实现与业务契约不一致':'阻断 · 待分诊')+line('责任方',esc(demo.find(x,r.task)?.owner||'测试负责人')):'')+
      (r.id==='I02'&&r.status==='FAIL'?note('阻断交付。修复审批端比较方式，只重做 T03、T06、T07，再完整复验。','warning')+
        actions(btn('repair','创建修复并返回任务图','Wrench','primary',!deliveryMutable(x))):'')+
      btn('close','返回'));
    return true;
  }
  if(!x||!deliveryMutable(x)){notify('当前候选只读或连接不可用');return true;}
  const done=msg=>{finish('release',msg);return true;};
  if(act==='delivery-preview'||act==='delivery-preview-fail'){
    const ok=Q.prepare(d,act==='delivery-preview-fail');return done(ok?'预览通过，等待人工验收':'保留失败记录，修正隔离环境后重新运行');
  }
  if(act.startsWith('delivery-try-')){
    const p=Q.currentPreview(x);
    if(!Q.previewOK(x,p)){notify('先完成当前候选验收预览');return true;}
    if(x.deliverySandbox?.preview!==p.id)x.deliverySandbox={preview:p.id,live:demo.candidate(x),orders:[],amount:x.r.limit,feedback:''};
    const s=x.deliverySandbox;
    if(act==='delivery-try-order'){
      const amount=value('delivery-amount'); if(!demo.order(s,amount)){notify('请输入 1 至 9 位正整数');return true;}
      s.amount=amount;s.feedback='样例已提交';
    }else{
      const o=s.orders.slice(-1)[0];if(!o)return true;
      if(act==='delivery-try-read'){o.unknown=false;s.feedback='已查询原回执，未新增审批事件';}
      else{
        const ok=demo.approve(s,o,act==='delivery-try-self'?'self':'manager',act==='delivery-try-lost');
        s.feedback=ok?o.unknown?'响应中断，请先查询结果':'主管确认成功':'拒绝操作，未新增审批事件';
      }
    }
    return done('隔离样例已更新，运行数据不变');
  }
  if(act==='delivery-review'){deliveryReviewDialog(x,arg);return true;}
  if(act==='delivery-review-pass'||act==='delivery-review-reject'){
    const reason=value('delivery-reason')||'';
    if(!Q.review(d,arg,act==='delivery-review-pass',reason)){notify('需要当前预览与审查依据');return true;}
    return done('已记录本次决定');
  }
  if(act==='delivery-freeze'){
    modal('冻结当前候选',line('候选',esc(demo.latest(x).key)+' · '+short(A.oid(demo.latest(x))))+
      line('提交',short(Q.subject(x).commit))+line('可见测试',esc(demo.lastRun(x).ci.run))+
      field('冻结确认依据','delivery-reason','',false,240)+actions(btn('delivery-freeze-confirm','确认冻结','LockKeyhole','primary'),btn('close','取消')));
    return true;
  }
  if(act==='delivery-freeze-confirm'){
    if(!Q.freeze(d,value('delivery-reason')||'')){notify('请填依据并检查全部前置');return true;}
    return done('样例候选已冻结，等待独立验证');
  }
  if(act==='delivery-independent'||act==='delivery-independent-missing'){
    const ok=Q.independent(d,act.endsWith('missing')?'missing':'run');return done(ok?'已记录独立样例结果':'缺少当前候选的独立回执');
  }
  if(act==='delivery-return'){
    if(Q.returnBusiness(d,Q.currentReview(x,'business').reason))return finish('rules','已退回原后台的 C8，保留验收失败'),true;
  }
  if(act==='delivery-withdraw'){
    return confirmStep('撤回当前候选','保留技术拒绝记录、候选及测试。重新交接蓝图后形成新的构建批次。','confirm-cancel','确认撤回'),true;
  }
  return true;
}
