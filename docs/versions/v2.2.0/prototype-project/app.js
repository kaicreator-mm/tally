const storage='tally.project.lifecycle.v1';
let state;try{state=JSON.parse(localStorage.getItem(storage))}catch(e){}
if(!state)state=fresh();
let page='home',filter='all',w,p,draft,component=0,taskView='dag',traceRun=0,timer;
function use(x){w=x;p=findProject(w);state.selected=w.id;component=w.kind;traceRun=0}
use(all().find(x=>x.id===state.selected)||all()[0]);
function msg(t){let el=$('#toast');el.textContent=t;el.style.display='block';clearTimeout(timer);timer=setTimeout(()=>el.style.display='none',2700)}
const read=id=>$('#'+id)?.value?.trim()||'';
const dlg=$('dialog');
function closeDialog(){dlg.removeAttribute('open');document.body.classList.remove('overlay')}
function modal(t,body){
 dlg.innerHTML='<div class="bar"><h3>'+esc(t)+'</h3>'+b('close','关闭','quiet','X')+'</div><div class="pad">'+body+'</div>';
 dlg.setAttribute('open','');document.body.classList.add('overlay');dlg.scrollTop=0;dlg.querySelector('button').focus()
}
function render(){
 const renderers={journey,discuss:discussion,chat:conversation,pool,home,projects,new:intake,req:requirements,design,tasks,qa,ship,ops,lib:library,settings};
 if(page!=='discuss'&&w.pendingDiscussion&&w.phase!==w.pendingDiscussion.k)w.pendingDiscussion=null;
 const html=renderers[page]();
 $('#app').innerHTML=shell()+(routes.includes(page)?ribbon()+decisionStrip():'')+html+'</article></main>';
 document.title='Tally · '+(nav.find(x=>x[0]===page)?.[1]||(page==='discuss'?'工程对话':'新建工作项'));
 try{localStorage.setItem(storage,JSON.stringify(state))}catch(e){$('.demo').textContent='仅本次会话'}
}
function go(v){closeDialog();document.body.classList.remove('drawer');page=v;traceRun=0;if(v==='home')filter='all';render();window.scrollTo(0,0)}
function refresh(message){closeDialog();render();if(message)msg(message)}
function audit(){
 modal(w.id+' · '+w.title,kv('项目',p.name+' / '+w.version)+row(link('detail:'+w.id,'查看需求'),link('download','导出批次','Download'))+
 w.history.map(a=>'<div class="event">'+small(a.at+' · r'+a.rev+' · '+a.actor)+'<b>'+esc(a.action)+'</b><div>'+esc(a.info)+'</div></div>').join(''))
}
function method(){
 const code=w.kind,base=[
 ['W01 · 理解调用链','沿订单接口查到内存队列和未持久化游标。','复用持久作业并将检查点与文件写入关联。','在第 600 行杀停，核对恢复后无丢失或重复。'],
 ['W08 / W09 · 复现和定位','无 BOM 通过，有 BOM 失败，内容与首列匹配逻辑可区分。','先固定原始字节，限制到解码或表头入口。','正文包含 U+FEFF 时不可误删。'],
 ['W06 · 状态与权限','角色权限由宿主掌握，界面复制规则会导致等额待办不一致。','复用公开契约，隔离反馈。保留主管端回读。','同一身份自批、断连重试、缺政策依据。'],
 ['W03 · 行为判据','需求描述了预期效果，尚需明确异常。','用验收条件定义可观察结果。','核对未授权输入及历史调用。']][code];
 modal('工程判断依据',kv('触发方法',base[0])+kv('观察',base[1])+kv('如何改变计划',base[2])+kv('反例',base[3])+kv('当前选择',scope(w))+kv('W10 任务分解','只有确实需要前置产物才增加依赖。组装集中写入，模块任务分离工作区。')+kv('W15 验证判读','候选、提交与回执需要匹配。无回执或零用例不能记为通过。')+kv('W16 整改','从失败任务计算受影响下游，再完整复验。')+note('专业工作流根据现有证据选择。ADS 提供业务流程参考，本地项目无需预建 Issue。'))
}
function blueprint(k=0){
 const files=[
 ['sources/S3.yaml','制度 · 本人不可自批。等额口径需负责人确认。','R17 · G1'],
 ['policies/P1.yaml','limit: 1000，正整数。过期、缺失时待补证。','F2 · EV2'],
 ['rules/R17.yaml','operator: '+(w.choice?'>':'>=')+' P1.limit；'+scope(w),'F3 · F4'],
 ['workflows/W4.yaml','仅主管可确认。响应未知时先查原回执。','H1 · U3 · U4'],
 ['scenarios/C8.yaml','amount: 1000，expected: '+scope(w),'V1 · V2'],
 ['assurance/SAP1.yaml','等额时两端是否一致？依据 S3 / P1 / C8。','DIS → ECP · AC2']];
 modal('领域蓝图 · r'+w.revision,small('DKE → SAP → DIS / ECP · 采购审批选区')+files.map(([s],i)=>b('bp:'+i,s,i===k?'entry picked':'entry','FileText')).join('')+'<pre>'+esc(files[k][1])+'</pre>'+kv('关联对象',files[k][2])+kv('使用规则','约束相关任务和验收，业务变更须修订需求。')+link('go:req','回到需求'))
}
function readDraft(){
 for(let [id,key] of [['projectName','name'],['ver','ver'],['summary','title'],['goal','goal'],['add','add'],['draftProject','project']])if($('#'+id))draft[key]=read(id)
}
function newDraft(create=false,feedback=false){
 draft={create,name:'',project:p.key,ver:create?'v1.0.0':p.ver,kind:feedback?3:0,goal:feedback?'来源 '+w.id+' · '+(w.rc||'稳定版')+' · '+status(w)+'。请核查并改进恢复策略。':catalog[0][2],title:feedback?'运行反馈改进':catalog[0][1],choice:0,add:''};go('new')
}
function tour(){
 const notes=['从业务口径开始。选择恢复方式，评审设计、运行至人工复核，再追踪重复文件故障。','从已失败的测试开始。检查 BOM 缺陷，保留复现任务，只重做解析与验证。','查看可选蓝图和 19 项任务。对照 Forge、UX 与 Simulator 的分步输出。','查看执行中的 Agent，暂停、恢复，检查任务提交，再走通发布与回退。'];
 modal('走查场景',state.projects.slice(0,4).map((o,i)=>'<button class="entry" data-a="open:'+o.items.at(-1).id+'">'+dot(o.key)+'<div class="grow"><strong>'+esc(o.name)+'</strong>'+small(notes[i])+'</div>'+ico('ChevronRight')+'</button>').join('')+note('每条路径保存独立进度。演练使用本地状态和样例回执，可从左下角重置。')+b('create','从新建项目开始','','Plus'))
}
function handle(a,v){
 const t=getTask(w,v),approval=read('why');
 if(a==='engNotes'){
 const q=w.tests.at(-1),change=w.tasks.filter(t=>t.sha);
 return modal('发布说明 · '+w.version,kv('项目',p.name+' / '+w.id+' · r'+w.revision)+kv('用户变化',w.title+' · '+w.goal)+kv('适用范围',scope(w))+
 kv('候选',w.rc||'尚未装配')+kv('测试结果',q&&q.rc===w.rc?'#'+q.num+' · '+q.rows.filter(r=>r.status==='通过').length+' / '+q.rows.length+' 通过':'无当前回执')+
 kv('人工验收',w.release?.accept||'尚未确认')+kv('运行中',environment(p).active)+kv('回退目标',w.base||'待确定')+
 (w.release?.switch?kv('切换依据',w.release.switch):note('尚未切换，发布说明为草稿。'))+
 (change.length?table(['任务','变更','提交'],change.map(t=>[esc(t.id),esc(t.name),esc(t.sha)])):'')+defectPanel())
 }
 if(a.startsWith('eng'))return engineControl(a,v);
 if(a.startsWith('chat'))return chatControls(a,v);
 if(a==='go'&&v==='chat'){
 if(convo()?.project===p.key&&(!convo().target||convo().target===w.id))return chatControls('chatResume',state.activeChat);
 if(['req','design','plan'].includes(w.phase))return chatStart(w);
 return chatStart()
 }
 if(a==='menu'){document.body.classList.toggle('drawer');return}
 if(a==='close')return closeDialog();
 if(a==='guide')return tour();
 if(a==='audit')return audit();
 if(a==='method')return method();
 if(a==='blueprint'||a==='bp')return blueprint(+v||0);
 if(a==='snapshot')return modal('当前批次与计划快照','<pre>'+esc(JSON.stringify({project:p.name,work:w.id,version:w.version,subject:w.rc?buildId(w):'尚未生成',baseline:w.base,scope:scope(w),plan:w.plan||'待批准',config:w.config,component:w.pin,rc:w.rc,commits:w.tasks.map(t=>[t.id,t.sha||'未接受']),release:w.release},null,2))+'</pre>');
 if(a==='download'){
 const data=JSON.stringify({simulation:true,project:p.name,runtime:environment(p),item:{...w,pendingDiscussion:undefined}},null,2);
 const el=document.createElement('a');el.href=URL.createObjectURL(new Blob([data],{type:'application/json'}));el.download=w.id+'-evidence.json';el.click();setTimeout(()=>URL.revokeObjectURL(el.href),2000);return
 }
 if(a==='reset')return modal('重置全部项目？','<p>会清除本版原型的本地操作和新建项目，恢复四条预设路径。</p>'+row(main('resetYes','确认重置','RotateCcw'),b('close','取消')));
 if(a==='resetYes'){state=fresh();use(all()[0]);taskView='dag';return go('home')}
 if(a==='go')return go(v);
 if(a==='next')return go(stagePage[w.phase]);
 if(a==='filter'){filter=v;return render()}
 if(['open','pick','detail'].includes(a)){use(all().find(x=>x.id===v));if(a==='pick')return render();taskView='dag';return go(a==='detail'?'req':stagePage[w.phase])}
 if(a==='create'||a==='new'||a==='feedback'){if(v)use(state.projects.find(x=>x.key===v).items[0]);return newDraft(a==='create',a==='feedback')}
 if(page==='new'){
 readDraft();
 if(a==='sample'){Object.assign(draft,{kind:+v,goal:catalog[v][2],title:catalog[v][1],choice:0,sent:false,add:''});return render()}
 if(a==='draftChoice'){draft.choice=+v;return render()}
 if(!draft.goal)return msg('请先描述目标');
 if(a==='send'){
 if(draft.goal!==catalog[draft.kind][2]&&draft.kind!==3){
 const prior=draft.kind;
 draft.kind=/BOM|乱码/i.test(draft.goal)?1:/采购|审批/.test(draft.goal)?2:/订单.*导出|导出.*订单/.test(draft.goal)?0:3;
 if(draft.title===catalog[prior][1])draft.title=draft.kind===3?draft.goal.slice(0,32):catalog[draft.kind][1]
 }
 draft.sent=true;draft.analyzed=draft.goal;render();$('#add').scrollIntoView({block:'center'});return}
 if(a==='make'){
 if(draft.goal!==draft.analyzed)return msg('目标已更新，请重新分析');
 if(!draft.ver||!draft.title||draft.create&&!draft.name)return msg('请补齐名称、版本和工作项标题');
 if(draft.kind===3&&!draft.add)return msg('请给自定义目标补充一条具体验收条件');
 let project=draft.create?proj(draft.name,'PR'+(state.projects.length+1),draft.ver,draft.kind):state.projects.find(x=>x.key===draft.project);
 if(draft.create)state.projects.push(project);
 let x=item(project,draft.kind,draft.goal,draft.title);x.version=draft.ver;x.choice=draft.choice;if(draft.add)x.extra.push(draft.add);use(x);return go('req')
 }}
 if(['choice','extra','confirm','quick'].includes(a)&&state.chats?.[w.id])return chatControls('chatResume',w.id);
 if(a==='choice'&&w.phase==='req'){w.choice=+v;return render()}
 if(a==='extra'||a==='revise')return modal(a==='extra'?'补充验收条件':'退回需求，重新规划',field('why',a==='extra'?'输入、期望或拒绝条件':'退回依据，保留旧计划和验证历史',read('reason'),true)+main(a==='extra'?'append':'return','保存并返回需求','Check'));
 if(a==='append'||a==='return'){
 if(!approval)return msg('请填写依据');
 if(a==='append'){w.extra.push(approval);record(w,'用户','补充判据',approval)}else revise(w,approval);return go('req')
 }
 if(a==='confirm'&&w.phase==='req'){analyze(w);return go('design')}
 if(a==='quick'&&w.phase==='req'&&w.kind===1){analyze(w);generate(w,p,true);if(approvePlan(w))start(w);return go('tasks')}
 if(a==='solution'&&w.phase==='design'){w.solution=+v;return render()}
 if(a==='generate'&&w.phase==='design'){generate(w,p);taskView='dag';return go('tasks')}
 if(a==='tv'){taskView=v;return render()}
 if(a==='task'&&t)return modal(w.id+' / '+t.id,taskDetail(v));
 if(a==='sync'&&w.phase==='plan'){w.config=copy(p.config);w.pin=p.locks[w.kind];record(w,'工程负责人','更新草案快照',w.config.repo);return refresh('已同步草案')}
 if(a==='saveTask'&&w.phase==='plan'&&t){
 const before=t.deps;t.deps=t.required.concat(read('dep')?[read('dep')]:[]);
 if(layers(w).flat().length!==w.tasks.length){t.deps=before;return msg('调整会造成循环依赖，请更换前置')}
 if(before.join()!==t.deps.join())record(w,'工程负责人','调整 '+v+' 的前置',before.join()+' → '+t.deps.join());
 t.mode=read('mode');t.review=$('#review').checked||t.mode==='人工';record(w,'工程负责人','调整 '+v,t.mode+(t.review?' · 人工复核':''));return refresh('已保存执行策略')}
 if(a==='replan'&&w.phase==='plan'){w.prior.push({draft:copy(w.tasks)});w.tasks=[];w.pin=null;step(w,'design','工程负责人','退回设计','保留旧草案');return go('design')}
 if(a==='approve'&&approvePlan(w))return refresh('计划已批准，可以领取任务');
 if(['start','pause','resume','collect','auto','pass','reject'].includes(a)&&w.phase==='run'){
 if(a==='start')start(w,v);
 if(a==='pause'||a==='resume'){t.state=a==='pause'?'paused':'doing';let label=a==='pause'?'暂停':'恢复';record(w,'工程负责人',label+' '+v);t.attempts.at(-1).log.push(label)}
 if(a==='collect')collect(w);
 if(a==='auto')autoRun(w);
 if(a==='pass'||a==='reject'){if(!approval)return msg('请填写复核依据或退回原因');inspect(w,t,a==='pass',approval)}
 if(w.phase==='qa')return go('qa');return refresh()
 }
 if(a==='lost'||a==='test'){verify(w,a==='lost'?'lost':'normal');traceRun=0;return refresh()}
 if(a==='repair'){repair(w);return go('tasks')}
 if(a==='badgate'){w.lastError=w.phase==='stage'?'端绑定失败，保留稳定版本。重试将恢复绑定并再次冒烟。':'缺少独立验证回执，仍不可发布。';record(w,'验证执行者','放行受阻',w.lastError);return refresh()}
 if(a==='trial'){
 const input=read('trialInput');if(!input)return msg('需要样例输入');
 if(w.kind===2&&!/^[1-9][0-9]{0,8}$/.test(input))return msg('请输入正整数金额');
 const result=[(w.choice?'重建 1,284 笔':'从 600 行恢复至 1,248 笔')+' · 同一键再次提交只返回 1 份结果',input.replace(/^\uFEFF/,'').startsWith('order_id')?'已识别首列，正文保持不变':'缺少 order_id，拒绝导入',(+input>1000||+input===1000&&!w.choice)?'主管待办 1 笔，自批被拒绝':'免主管审批，待办 0 笔','已记录验收观察，需人工核对'][w.kind];
 w.tryout={input,result};record(w,'业务验收人','试用候选 '+w.rc,input+' · '+result);
 const text=read('reason');refresh();$('#reason').value=text;return
 }
 if(a==='gate'){
 if(v==='accept'&&manualCases(w).length!==checkedCases().filter(Boolean).length)return msg('请逐项核对对话中确认的人工验收条件');
 
 let s=['independent','stage'].includes(v)?(v==='stage'?'预发布入口与数据回读通过':'隔离样例与版本摘要相符'):read('reason');
 if(!s)return msg('请先填写决定依据');
 if(!handoff(w,v,s,p,checkedCases()))return msg(deploymentCheck(w,p)||'当前对象与回执不一致，请重新核查');return go(stagePage[w.phase])
 }
 if(a==='outage'){w.probed=false;handoff(w,'incident','连接池已满',p);return refresh()}
 if(a==='probe'){w.probed=true;record(w,'运维 Agent','核对回执','写入成功，响应超时');return refresh()}
 if(a==='restore'&&w.probed){handoff(w,'recover','已验证回读、幂等与写入恢复',p);return refresh()}
 if(a==='backout')return modal('回退到 '+w.previous.active,field('why','说明回退原因。仅切换新请求，保留在途业务。','',true)+main('rollback','确认回退','RotateCcw'));
 if(a==='rollback'){if(!approval)return msg('需要回退原因');handoff(w,'rollback',approval,p);return refresh()}
 if(a==='comp'){component=+v;return render()}
 if(a==='lock'){p.locks[component]=v;record(w,'工程负责人','更新项目组件默认版本',components[component][0]+' '+v);return refresh('新计划将采用所选版本')}
 if(a==='saveSettings'){
 const c=Object.fromEntries(Object.keys(profiles).map(k=>[k,read(k)]));
 if(!/^[\w.-]+\/[\w.-]+$/.test(c.repo)||!c.branch)return msg('请使用 owner/repo 格式并填写集成分支');
 c.mcp=$('#mcp').checked;c.harness=$('#harness').checked;
 p.config=c;record(w,'工程负责人','保存项目配置',c.repo+' · '+c.ci);return refresh('配置已保存，草案需要手动同步')
 }
}
document.addEventListener('click',e=>{let target=e.target.closest('[data-a]');if(target&&!target.disabled)handle(...target.dataset.a.split(':'));else if(e.target.id==='veil')document.body.classList.remove('drawer')});
document.addEventListener('change',e=>{
 const {id,value}=e.target;
 if(page==='discuss'&&['risk','englimit','engmode'].includes(id)){readEngine();return chatUpdate()}
 if(id==='causeTask'){$('#impact').innerHTML=kv('需重做',affected(w,value).join(' / '));return}
 if(id==='project'){use(state.projects.find(x=>x.key===value).items[0]);return go(page)}
 if(id==='work'){use(all().find(x=>x.id===value));return go(page)}
 if(id==='runselect'){traceRun=+value;render()}
 if(id==='draftProject')$('#ver').value=state.projects.find(x=>x.key===value).ver
});
document.addEventListener('keydown',e=>{
 if(e.key==='Enter'&&!e.isComposing&&!e.shiftKey&&e.target.id==='engineMsg'){e.preventDefault();handle('engSend');return}
 if(e.key==='Enter'&&!e.isComposing&&!e.shiftKey&&e.target.id==='message'){e.preventDefault();handle('chatSend');return}
 if(e.key==='Escape'){closeDialog();document.body.classList.remove('drawer')}
 if(dlg.open&&e.key==='Tab'){let els=dlg.querySelectorAll('button:not(:disabled),input,textarea,select,summary');if(e.shiftKey&&document.activeElement===els[0]){e.preventDefault();els[els.length-1].focus()}else if(!e.shiftKey&&document.activeElement===els[els.length-1]){e.preventDefault();els[0].focus()}}
});

document.addEventListener('input',e=>{
 if(page==='discuss'&&!dlg.hasAttribute('open'))return readEngine();
 if(page!=='chat'||dlg.hasAttribute('open'))return;
 readConversation();
 if(convo().stage===3&&['draftTitle','draftVersion','draftPriority'].includes(e.target.id))$('#inThread').innerHTML=conversationForm(convo())
});
render();
