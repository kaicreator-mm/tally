const R=demo.resources;
const sectionTitles=Object.assign({},R.groups,{history:['变更记录','History']});
const names={provider:'提供方式',endpoint:'服务地址',port:'端口',model:'模型档位',context:'上下文',timeout:'超时（秒）',auth:'凭据引用',
  runner:'执行器',parallel:'最大并发任务数',host:'宿主',isolation:'工作区策略',limit:'单次时限（分钟）',planner:'规划 Agent',tester:'场景 Agent',builder:'构建 Agent',validator:'验证 Agent',
  pipeline:'流水线文件',trigger:'触发条件',minutes:'最长运行时间（分钟）',owner:'组织 / 用户',repo:'仓库名',branch:'目标分支',mode:'分支策略',rights:'访问权限',
  version:'DomainHarness SDK',forge:'Domain Forge',ux:'Domain UX',sim:'Domain Simulator',target:'默认交付环境'};
const cfgLabels=(k,p)=>k==='ci'&&p==='runner'?'运行节点':k==='ci'&&p==='provider'?'CI 服务':names[p];
function summaryText(k,c,domain=d){
  return ({llm:()=>R.model(c),agent:()=>c.runner+' · 并发 '+c.parallel,ci:()=>c.provider+' · '+c.runner,
    github:()=>R.repo(domain,c),sdk:()=>'DomainHarness '+c.version})[k]();
}
function settingsForm(key,c,proof){
  function control(k,opts,wide=false){
    const label=cfgLabels(key,k),error=proof?.rows.find(r=>r.field===k&&!r.ok);
    const element=opts?select(label,'cfg-'+k,opts.map(x=>[x,x]),c[k]):field(label,'cfg-'+k,c[k],['limit','port','minutes','timeout','parallel'].includes(k),80);
    return `<div class="control ${wide?'wide':''} ${error?'invalid':''}">${element}${error?'<small role="alert">'+esc(error.detail)+'</small>':''}</div>`;
  }
  const form=(title,...parts)=>'<div class="fields"><h3>'+title+'</h3>'+parts.join('')+'</div>';
  if(key==='llm')return form('工程模型',control('provider',['本机兼容服务','本地 Codex CLI','关闭'],c.provider==='关闭'),
    c.provider==='关闭'?'':control('model',c.provider==='本地 Codex CLI'?['codex-local','未安装的档位']:['tally-code-14b','tally-code-7b','未安装的档位']),
    c.provider==='本机兼容服务'?control('endpoint',['http://127.0.0.1','http://localhost'])+control('port'):'')+
    (c.provider==='关闭'?note('关闭模型调用。现有合成任务仍可用确定性工具回放。'):
    form('请求与授权',control('context',['8192','16384','32768','65536']),control('timeout'),
      control('auth',c.provider==='本地 Codex CLI'?['ref.codex.local','引用已失效']:['本机无凭据','引用已失效'],true)))+
    '<small>仅选择演示凭据引用。这里的设置不会改变应用后台使用的领域模型。</small>';
  if(key==='agent')return form('执行池',control('runner',['本地执行器','隔离执行池','远程执行器（失联）']),control('host',['Linux','Windows']),control('parallel'),control('limit'))+
    form('角色与隔离',control('builder',['继承工程模型','仅确定性工具']),control('validator',['独立确定性校验','独立验证池','由构建者自验']),control('isolation',['每次尝试独立工作区','共享写目录'],true))+
    form('任务分配',control('planner',['继承工程模型','仅确定性工具']),control('tester',['继承工程模型','仅确定性工具']))+
    '<details><summary>查看角色与任务对应关系</summary>'+list(['角色','Agent','任务'],[['规划','Planner-01','T01 · 工程契约'],['构建','Forge-A / B、UX-A','T02、T03、T05 · 包和使用端'],['场景','Simulator-A / B','T04、T08 · 边界与补充回归'],['验证','Validator-01','TV1 · 独立验包'],['仅确定性工具','Integrator-01、Release-01','T06、T07 · 装配与封装']])+'</details>'+
    '<small>分配给 Agent 的输入仅包含当前任务、直接前置、允许写入的文件与验收条件。并发按批次限制。</small>';
  if(key==='ci')return form('流水线连接',control('provider',['Woodpecker','GitHub Actions','本地验证']),control('runner',['linux-x64','windows-x64','节点离线']),control('pipeline',null,true))+
    form('触发与验收',control('trigger',['候选生成后手动运行','候选生成时自动运行']),control('minutes'),control('auth',['ref.ci.runner','ref.ci.project','引用已失效'],true))+
    '<small>交付要求同一候选的单元、集成、端到端和回归检查全部通过。运行节点失联时不沿用旧回执。</small>';
  if(key==='github')return form('仓库绑定',control('owner'),control('repo'),control('branch'),control('mode',['按任务分支','按运行分支']))+
    '<small>仓库名中的 {id} 代表领域标识。当前目标为 <b id="repo-preview">'+esc(R.repo(d,c))+'</b>。</small>'+
    form('连接授权',control('auth',['ref.github.project','ref.github.lab','引用已失效']),control('rights',['读取与提交草案','只读']))+
    '<small>仅设置样例目标，未登录 GitHub。请勿粘贴令牌。提交和分支只保存在本地模拟仓库。</small>';
  const factory=['本机服务','隔离实例','服务不可用'];
  return form('运行基础',control('version',['0.11.11','0.11.10','0.12.0-preview']),control('target',['staging']))+
    form('三个工厂',control('forge',factory),control('ux',factory),control('sim',factory,true))+
    '<small>Forge 生成包，UX 绑定使用端，Simulator 生成验证样本。检查失败后原服务保持有效。</small>';
}
function auditSettings(){
  const logs=d.env.log;
  return panel('配置变更记录',logs.length?logs.map((l,i)=>`<details ${i===0?'open':''}><summary>${dt(l.when)}　${R.groups[l.key][0]}　${l.scope==='base'?'工作区默认':'领域覆盖'}${l.inherit?' · 已恢复继承':''}</summary>${changeTable(l.key,l.before,l.after)}
    ${actions(btn('restorecfg:'+i,'将旧值载入草稿','History'),pill('模拟检查通过','ok'))}</details>`).join(''):
    empty('History','暂无配置变更','检查并应用一次更改后，可在这里比较和恢复。'))+
    panel('连接与演练',line('本地存储',stored?'可用':'仅当前会话')+line('Tally 连接',state.online?'在线':'离线')+
      line('Forge 服务',state.broken?'失联':'可用')+actions(btn('toggle-online',state.online?'模拟离线':'恢复连接'),btn('fault',state.broken?'恢复 Forge':'模拟 Forge 失联'),btn('reset','重置演示','RotateCcw')));
}
function changeTable(k,a,b){
  const keys=Object.keys(b).filter(p=>a[p]!==b[p]);
  return keys.length?list(['配置项','原值','拟用值'],keys.map(p=>[cfgLabels(k,p),esc(a[p]),esc(b[p])])):'<p>字段值相同，只调整继承关系或重验当前连接。</p>';
}
function configurationStatus(k,f){
  const base=state.scope==='base',c=base?d.env.base[k]:R.current(d,k),val=f.inherit?d.env.base[k]:f.value;
  const passed=R.verified(d,state.scope,k,f);
  const targets=base?state.domains.filter(x=>!x.env.overrides[k]):[d];
  const changed=Object.keys(c).filter(n=>c[n]!==val[n]);
  const pendingCount=targets.filter(x=>demo.pending(x)||x.queue).length;
  const evidence=(!f.proof?'':f.proof.rows.map(t=>`<div class="tick ${t.ok?'':'bad'}">${ic(t.ok?'CircleCheck':'CircleX',16)}<span>${esc(t.label)}</span><small>${t.ok?'通过':'失败'}</small></div>`).join(''));
  return `<div class="setting-proof"><h3>应用前检查</h3><div class="proof-label ${passed?'good':f.proof?'bad':''}">${ic(passed?'CircleCheck':f.proof?'CircleAlert':'ScanLine',19)} ${passed?'模拟检查通过':f.proof?'检查失败，保留生效值':'等待检查'}</div>
    ${evidence||'<p>校验当前草稿的连接、范围与可用性。每次修改后需重新检查。</p>'}
    ${f.proof?'<small>'+dt(f.proof.when)+' · 离线预设结果</small>':''}
    ${actions(btn('probe-cfg',f.proof?'重新检查':'检查配置','RefreshCw',passed?'':'primary'),btn('apply-cfg','应用更改','Check',passed?'primary':'',!passed))}
    </div><div class="setting-impact"><h3>变更影响</h3>
    <p>${changed.length?'已改 '+changed.map(n=>cfgLabels(k,n)).join('、'):'当前字段与生效值一致'}。${f.inherit?'应用后恢复继承。':''}</p>
    ${line('生效范围',base?targets.length+' 个继承领域':esc(d.name))+line('保留已有快照',pendingCount+' 个在途批次')}
    <small>更改用于新批次。已交接但尚未生成计划的批次，可主动同步。</small></div>`;
}
function cfgNav(){
  return '<div class="subnav">'+Object.entries(sectionTitles).map(([k,[label,i]])=>`<button data-act="config:${k}" aria-pressed="${state.settingsKey===k}">${ic(i,17)}${label}</button>`).join('')+'</div>';
}
function settings(){
  const k=state.settingsKey,base=state.scope==='base',scope=state.scope;
  const title=head('工程设置','管理模型、执行环境和代码交付连接。所有检查均在本机演练。',k==='history'?btn('config:llm','返回配置','ArrowLeft'):
    segments([['domain','当前领域'],['base','工作区默认']],scope,'scope'))+cfgNav();
  if(k==='history')return title+auditSettings();
  const f=R.draft(d,scope,k),inherited=!base&&!d.env.overrides[k];
  const current=base?d.env.base[k]:R.current(d,k);
  const meta=base?'工作区默认值':inherited?'继承工作区':f.inherit?'待恢复继承':'领域已覆盖';
  const lastChange=d.env.log.find(x=>x.key===k&&x.scope===(base||inherited?'base':'domain'));
  return title+adoptBanner()+`<div class="config-wrap"><section class="surface cfg-panel">
    <div class="cfg-title">${symbol(sectionTitles[k][1],'indigo')}<div class="grow"><h2>${sectionTitles[k][0]}</h2><small>${esc(base?'全部继承此项的领域':d.name)}　·　${meta}</small></div>
    ${btn('discard-cfg','还原草稿','RotateCcw','link')}</div>
    <div class="active-config"><span>${ic('CircleCheck',15)} 当前生效</span><b>${esc(summaryText(k,current))}</b>${!base&&!inherited?btn('inherit-cfg','恢复继承','','link'):''}</div>
    ${f.inherit?note('正在预览工作区默认值。检查并应用后将移除该领域的覆盖。')+changeTable(k,current,d.env.base[k]):settingsForm(k,f.value,f.proof)}
    <div class="status-foot">${lastChange?'上一次生效　'+dt(lastChange.when):'样例初始配置'}${btn('config:history','变更记录','History','link')}</div></section>
    <section class="surface proof-pane" id="proof" aria-live="polite">${configurationStatus(k,f)}</section></div>`;
}
function cfgInput(key,value,el){
  const k=state.settingsKey,scope=state.scope,f=R.draft(d,scope,k),c=f.value;
  if(!Object.prototype.hasOwnProperty.call(c,key))return;
  if(/^([a-z]+_pat_|gh[pousr]_|sk-|Bearer\s)/i.test(value.trim())){value='';el.value='';notify('请勿输入真实密钥，仅使用演示引用');}
  c[key]=value;f.dirty=true;delete f.proof;
  if(key==='provider'&&k==='ci')c.pipeline=({'Woodpecker':'.woodpecker/verify.yml','GitHub Actions':'.github/workflows/checks.yml','本地验证':'local/checks.yml'})[value];
  if(key==='provider'&&k==='llm'){
    c.auth=value==='本地 Codex CLI'?'ref.codex.local':'本机无凭据';
    c.model=value==='本地 Codex CLI'?'codex-local':'tally-code-14b';
  }
  saveState();
  if(el.tagName==='SELECT')render();
  else{
    $('#proof').innerHTML=configurationStatus(k,f);
    const node=el.closest('.invalid');
    if(node){node.classList.remove('invalid');node.querySelector('[role=alert]')?.remove();}
    if($('#repo-preview'))$('#repo-preview').textContent=R.repo(d,c);
  }
}
function configAction(act,arg){
  const k=state.settingsKey,scope=state.scope;
  switch(act){
    case 'config':state.settingsKey=arg;return go('settings');
    case 'scope':state.scope=arg;return go('settings');
    case 'discard-cfg':delete d.env.drafts[scope+'-'+k];return refresh('已还原生效值');
    case 'inherit-cfg':R.draft(d,scope,k).inherit=true;delete R.draft(d,scope,k).proof;return render();
    case 'probe-cfg':{
      R.probe(d,scope,k);render();
      const err=$('.invalid input,.invalid select');
      if(err)err.focus();else $('#proof').scrollIntoView({block:'nearest'});
      break;
    }
    case 'apply-cfg':{
      const f=R.draft(d,scope,k);if(!R.verified(d,scope,k,f))return;
      const current=scope==='base'?d.env.base[k]:R.current(d,k);
      modal('确认应用 · '+sectionTitles[k][0],changeTable(k,current,f.inherit?d.env.base[k]:f.value)+
        note(scope==='base'?'将更新继承此项的领域及后续新领域。已有覆盖保持不变。':'只更新 '+esc(d.name)+'。已生成的计划与历史运行保留原快照。')+
        actions(btn('confirm-cfg','确认应用','Check','primary'),btn('close','取消')));
      break;
    }
    case 'confirm-cfg':
      if(R.apply(state.domains,d,scope,k))return finish('settings','配置已生效，历史批次保持原值');
      return refresh('检查已失效，请重新检查');
    case 'restorecfg':{
      const log=d.env.log[+arg];
      state.settingsKey=log.key;state.scope=log.scope;
      d.env.drafts[log.scope+'-'+log.key]={value:demo.copy(log.before),dirty:true,inherit:log.previouslyInherited&&log.scope==='domain'};
      return finish('settings','已载入原值，请先检查并确认应用');
    }
  }
}
