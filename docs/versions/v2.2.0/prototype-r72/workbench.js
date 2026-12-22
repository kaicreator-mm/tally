const symbol=(icon,tone='indigo')=>`<span class="symbol ${tone}">${ic(icon,20)}</span>`;
const empty=(icon,title,desc)=>`<div class="empty-state">${symbol(icon)}<h3>${title}</h3><small>${desc}</small></div>`;
const segments=(opts,current,act)=>'<div class="segments">'+opts.map(([k,n])=>`<button data-act="${act}:${k}" aria-pressed="${k===current}">${n}</button>`).join('')+'</div>';
function returnToSource(){
  const target=state.resourceOrigin;
  if(!target||target.domain!==d.id)return '';
  return '<div class="return-source">'+btn('go:'+target.page,'返回'+(sections[target.page]||spaces[target.page])[0]+(target.page==='build'&&target.task?' · '+target.task:''),'ArrowLeft','link')+'</div>';
}
const upgradeable=x=>R.list(x).filter(c=>R.pins(x)[c.id]&&R.pins(x)[c.id]!==R.recommended(c)&&!R.reason(x,c,R.recommended(c)));
const componentBtn=ref=>{
  const [id,v]=ref.split('@'),c=R.find(d,id);
  return btn('component:'+ref,esc(c.name)+' <code>'+esc(v)+'</code>','','link');
};
const compList=refs=>Object.entries(refs).map(([id,v])=>componentBtn(id+'@'+v)).join('　');
const tones={llm:'indigo',agent:'teal',ci:'amber',github:'slate',sdk:'purple'};
function home(){
  const [badge,title,desc,action,cta]=cue(),queue=[];
  const pos=d.incident?4:j?({plan:1,planning:2,tasks:2,built:3,mismatch:3,verified:3,delivered:4})[j.stage]:live&&demo.kind(d,v)==='same'?4:0;
  const flow=[['rules','领域定义','BookOpen'],['versions','蓝图复核','FileBox'],['build','任务构建','Workflow'],['release','测试交付','PackageCheck'],['ops','应用运维','Activity']];
  state.domains.forEach((x,i)=>{
    const job=demo.pending(x);
    if(!job&&!x.feedback&&!x.incident)return;
    const [,who,what]=x.incident?['ops','运维负责人','写入超时，等待恢复']:x.feedback?['rules','领域维护人','退回补充 · '+x.feedback.file]:nextStep(job);
    const blocked=x.incident||job?.stage==='mismatch',running=count(job?.tasks||[],'running'),issue=job&&G.openNotes(job).length;
    const reason=blocked?x.incident?'诊断故障':'I02 失败':running?running+' 项执行中':issue?issue+' 项待答复':job?stageOf(job):'待补充';
    const icon=blocked?symbol('CircleAlert','rose'):running?symbol('Bot','teal'):symbol('ClipboardCheck','amber');
    queue.push([i===state.index?-1:blocked?0:1,`<button class="queue-line" data-act="resume:${i}">${icon}<span class="grow"><b>${esc(x.name)}</b><small>${who} · ${esc(what)}</small></span>${pill(reason,blocked?'danger':running?'ok':'warn')}${ic('ChevronRight',16)}</button>`]);
  });
  const items=Object.entries(R.groups).map(([k,[name,icon]])=>`<button class="quick" data-act="quick:${k}">${symbol(icon,tones[k])}<span><b>${name}</b><small>${esc(summaryText(k,R.current(d,k)))}</small></span>${ic('ChevronRight',16)}</button>`).join('');
  return head('工程工作台','跟进领域应用从业务定义到交付运行的全过程。',btn('new','新建领域','Plus','primary'))+
   `<div class="surface progress-box">
    <div class="flow-head"><b>${ic('Layers',17)} ${esc(d.name)}</b>${pill(badge,j?.stage==='mismatch'||d.incident?'danger':'blue')}<span class="spacer"></span>${btn('switch','切换领域','ChevronDown','link')}</div>
    <div class="route">${flow.map(([page,name,icon],i)=>`<button class="${i===pos?'here':i<pos?'past':''}" data-act="${i===1&&j?'inspect-plan':i===2&&j?.tasks.length?'open-dag':'go:'+page}"><span>${ic(i<pos?'Check':icon,18)}</span>${name}</button>`).join('')}</div>
    <div class="next-up"><div class="grow"><h2>${title}</h2><small>${desc}</small></div>${mainBtn(action,cta)}</div>
   </div>
   <div class="desk-grid"><div>
    <section class="surface inbox-list"><header><h2>跨领域待办 <span class="counttag">${queue.length}</span></h2>${btn('go:domains','领域管理','ArrowUpRight','link')}</header>
      ${queue.sort((a,b)=>a[0]-b[0]).map(row=>row[1]).join('')||empty('CheckCheck','暂无待办','下一次交接会显示在这里。')}</section>
    <section class="surface comp-line">${symbol('Blocks','purple')}<div class="grow"><h2>组件库</h2><small>${R.list(d).length} 个可浏览　·　领域已选 ${Object.keys(R.pins(d)).length}　·　${upgradeable(d).length} 个可升级</small></div>${btn('go:library','浏览组件','ArrowRight')}</section>
   </div>
   <section class="surface links"><header><h2>工程设置</h2>${btn('config:history','变更记录','History','link')}</header>${items}</section></div>`;
}
function adoptBanner(){
  if(d.queue&&d.sendSnapshot)return note('已排队的蓝图使用入队时的工程配置和组件版本。恢复连接后可比较并同步。'+btn('go:versions','查看队列','','link'));
  if(!j||R.match(d,j))return '';
  return `<div class="delta-note">${ic('GitCompareArrows')}<div class="grow"><b>${esc(j.key)} 保留了交接时的配置和组件</b><small>${j.stage==='plan'?'仍在复核，可先比较再同步。蓝图文件和已提交的意见不变。':'已有工程计划，当前更改仅供下一批次使用。'}</small></div>${j.stage==='plan'?btn('adopt','比较并同步'):state.page==='build'?btn('show-snapshot','展开快照'):btn('go:build','查看快照')}</div>`;
}
function batchResources(x){
  const r=x.resources,k=r.config;
  return `<details class="bundle"><summary>${ic('LockKeyhole',16)} 批次快照　${esc(k.agent.runner)} · 并发 ${k.agent.parallel}　 /　${esc(k.ci.provider)}　 /　${Object.keys(r.components).length} 个组件</summary>
    ${line('工程模型',esc(r.label))+line('构建与验证',esc(k.agent.builder+' · '+k.agent.validator))+line('仓库与目标',esc(r.repository+' → '+k.github.branch))+line('执行环境',esc(k.agent.host+' · SDK '+k.sdk.version))+line('包 / 交互 / 模拟',esc([k.sdk.forge,k.sdk.ux,k.sdk.sim].join(' / ')))+line('组件锁定',compList(r.components))+line('快照标识',short(r.key))}
    ${actions(btn('quick:llm','工程设置','Settings'),btn('go:library','组件库','Blocks'))}</details>`+adoptBanner();
}
function executionSummary(x){
  const k=x.resources.config.agent;
  return line('并发占用',count(x.tasks,'running')+' / '+k.parallel+'　·　'+esc(k.runner+' / '+k.host))+line('工作区',esc(k.isolation)+'　·　'+k.limit+' 分钟上限');
}
function ciPanel(x){
  const k=x.resources.config.ci,run=demo.lastRun(x),ci=run&&demo.same(run.manifest,demo.latest(x))?run.ci:null;
  const status={NO_RUNNER:'节点失联',PARTIAL:'部分运行',PASSED:'通过',FAILED:'失败'};
  return panel('CI · '+esc(k.provider),line('流水线',esc(k.pipeline))+line('节点与触发',esc(k.runner+' · '+k.trigger+' · '+k.minutes+' 分钟'))+
   (ci?line('回执与提交',esc(ci.run)+'　'+shaBtn(ci.commit))+line('候选 / 配置',short(ci.subject)+' / '+short(ci.profile)):'')+
   (ci?.state==='NO_RUNNER'?note('没有取得执行回执，旧结果不能放行。恢复节点并完整重跑。','warning'):'')+
   (['built','verified','mismatch'].includes(x.stage)?actions(btn('suite',ci?.state==='NO_RUNNER'?'恢复节点并重跑':'运行全部必检','Play','primary',!state.online),btn('ci-fail','演练节点失联','CloudOff','',!state.online||ci?.state==='NO_RUNNER'),btn('quick:ci','查看 CI 配置','','link')):''),
   pill(ci?status[ci.state]:'等待运行',ci?.state==='PASSED'?'ok':ci?.state==='FAILED'||ci?.state==='NO_RUNNER'?'danger':'warn'));
}
function installedComponents(){
  return panel('组件版本',line('运行中',live?compList(live.components):'尚未上线')+line('下次构建',compList(R.pins(d)))+
    '<small>升级先进入领域选择，交接并完成部署后才会改变运行版本。</small>',btn('go:library','浏览组件','Blocks'));
}
function adoptionPreview(){
  const a=j.resources,b=R.snapshot(d,j.r);
  if(j.previous&&demo.same(b.components,j.previous.components)&&demo.same(j.r,j.previous.r)){
    modal('同步后无需重建',note('当前选择与线上版本相同。可回到构建页取消这次交接，或保留原批次继续审核。')+actions(btn('go:build','查看构建'),btn('close','保留原批次')));return;
  }
  const rows=Object.keys(R.groups).filter(k=>!demo.same(a.config[k],b.config[k])).map(k=>'<h3>'+R.groups[k][0]+'</h3>'+changeTable(k,a.config[k],b.config[k])).join('');
  const changed=Array.from(new Set([...Object.keys(a.components),...Object.keys(b.components)])).filter(id=>a.components[id]!==b.components[id]);
  modal('更新待审批次 · '+esc(j.key),rows+(changed.length?list(['组件','原版本','拟用版本'],changed.map(id=>[esc(R.find(d,id).name),a.components[id]||'未引用',b.components[id]||'移除'])):'')+
    note('仅更新这一批次的工程配置与组件选择。仍需完成蓝图和计划审核。')+actions(btn('sync-batch','同步到待审批次','Check','primary'),btn('close','取消')));
}
function workspaceAction(act,arg){
  if(act==='quick'){state.scope='domain';configAction('config',arg);}
  else if(['config','scope','discard-cfg','inherit-cfg','probe-cfg','apply-cfg','confirm-cfg','restorecfg'].includes(act))configAction(act,arg);
  else if(act==='show-snapshot'){$('.bundle').open=true;$('.bundle').scrollIntoView({block:'start'});}
  else if(act==='adopt'&&j?.stage==='plan')adoptionPreview();
  else if(act==='sync-batch')finish('build',R.adopt(d,j)?'已同步，变更记入审核历史':'批次状态已变化');
  else return libraryAction(act,arg);
  return true;
}
function workspaceInput(k,val,el){
  if(!k)return false;
  if(k.startsWith('cfg-'))cfgInput(k.slice(4),val,el);
  else if(k.startsWith('lib-'))libraryInput(k.slice(4),val,el);
  else return false;
  return true;
}
