const $=s=>document.querySelector(s),esc=v=>String(v??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[x]);
const ico=(n,size=17)=>n?'<svg width="'+size+'" height="'+size+'" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+paths[n]+'</svg>':'';
const b=(act,s,c='',i='',off=false)=>'<button type="button" class="'+c+'" data-a="'+act+'" '+(off?'disabled':'')+'>'+ico(i)+esc(s)+'</button>';
const main=(a,s,i='ArrowRight',off=false)=>b(a,s,'main',i,off);
const link=(a,s,i)=>b(a,s,'link',i);
const row=(...args)=>'<div class="row">'+args.join('')+'</div>';
const spread=(l,r)=>'<div class="spread">'+l+r+'</div>';
const small=s=>'<small>'+esc(s)+'</small>';
const box=(title,body,extra='',cls='')=>'<section class="panel '+cls+'">'+(title?'<div class="bar"><h3>'+esc(title)+'</h3>'+extra+'</div>':'')+'<div class="pad">'+body+'</div></section>';
const pair=(left,right)=>'<div class="pair"><div>'+left+'</div><div>'+right+'</div></div>';
const kv=(k,v)=>'<div class="kv"><span>'+esc(k)+'</span><div>'+esc(v)+'</div></div>';
function note(s,type=''){return '<div class="note '+type+'">'+ico(type==='bad'?'CircleAlert':'ScanEye')+'<div>'+esc(s)+'</div></div>'}
function tag(s){
 const c=/失败|受阻|故障|缺陷|异常|驳回/.test(s)?'red':/通过|已核验|已上线|已完成|已接受/.test(s)?'green':/待|确认|评审|审核|验收|授权/.test(s)?'amber':/执行|正在|进行|就绪|测试|冻结/.test(s)?'blue':'gray';
 return '<span class="tag '+c+'">'+esc(s)+'</span>'
}
const table=(cols,rows)=>'<div class="scroll"><table><thead><tr>'+cols.map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
const field=(id,title,v='',area=false)=>'<label>'+esc(title)+(area?'<textarea rows="3" maxlength="1000" id="'+id+'">'+esc(v)+'</textarea>':'<input id="'+id+'" maxlength="120" value="'+esc(v)+'">')+'</label>';
function select(id,options,val,attrs=''){return '<select aria-label="'+esc(id)+'" id="'+id+'" '+attrs+'>'+options.map(o=>{let [v,t]=Array.isArray(o)?o:[o,o];return '<option value="'+esc(v)+'" '+(v==val?'selected':'')+'>'+esc(t)+'</option>'}).join('')+'</select>'}
const tabs=(a,list,active)=>'<div class="tabs">'+list.map(([v,t])=>b(a+':'+v,t,active===v?'sel':'')).join('')+'</div>';
const title=(s,tools='')=>'<div class="heading"><h1>'+esc(s)+'</h1>'+tools+'</div>';
const dot=(key)=>'<span class="projectdot c'+(state.projects.findIndex(o=>o.key===key)%4)+'">'+esc(key.slice(0,1))+'</span>';
const all=()=>state.projects.flatMap(p=>p.items);
const findProject=x=>state.projects.find(y=>y.key===x.owner);
const status=x=>x.phase==='live'&&environment(findProject(x)).holder!==x.id?'已被替代':x.phase==='run'?(pendingReview(x)?'待复核':x.tasks.some(t=>t.state==='paused')?'已暂停':running(x).length?'执行中':'已就绪'):names[x.phase];
const human=x=>['req','design','plan','accept','freeze','release','switch','incident','fail'].includes(x.phase)||!!pendingReview(x);
const nextLabel=x=>({req:'确认需求，查看设计',design:'评审方案',plan:'审阅任务图',run:pendingReview(x)?'复核提交':'查看执行',qa:'运行完整测试',fail:'定位并修复',accept:'验收候选',freeze:'审核冻结',independent:'独立核验',release:'审阅发布',stage:'预发布验证',switch:'确认切换',incident:'处置故障',live:'查看运行',rollback:'查看回退'})[x.phase];
function shell(){
 const side=nav.map(([v,t,i],idx)=>(idx===2?'<h6>项目工程</h6>':idx===11?'<h6>资源与配置</h6>':'')+'<button data-a="go:'+v+'" class="nav '+(page===v?'active':'')+'">'+ico(i,18)+t+(idx===0?'<em>'+all().filter(human).length+'</em>':'')+'</button>').join('');
 const globals=['home','projects','new'].includes(page);
 const top=['chat','discuss'].includes(page)?row(dot(p.key),esc(p.name),ico('ChevronRight',14),page==='chat'?'需求对话':'工程对话'):globals?row('<b>工作空间</b>',ico('ChevronRight',14),page==='home'?'全部项目':page==='new'?'新建工作项':'项目列表'):
 row(dot(p.key),select('project',state.projects.map(o=>[o.key,o.name]),p.key),ico('ChevronRight',14),select('work',p.items.map(x=>[x.id,x.version+' · '+x.title]),w.id));
 return '<aside><div class="brand"><span class="logo"><i></i><i></i><i></i><i></i></span>Tally</div>'+side+'<div class="foot">'+b('guide','原型导览','nav','CircleHelp')+b('reset','重置演示','nav','RotateCcw')+small('Tally v2.2.0 · 项目版')+'</div></aside><div id="veil" data-a="menu"></div><main><header>'+row(b('menu','菜单','hamb','Menu'),top)+row('<span class="demo">离线演练</span>',page==='chat'?link('guide','走查场景','CircleHelp'):b('audit','记录','quiet','History'),'<span class="avatar">我</span>')+'</header><article>'
}
function ribbon(){
 let n=routes.indexOf(stagePage[w.phase]);
 return '<div class="ribbon">'+spread(row('<b>'+esc(w.id)+'</b>',esc(w.title),tag(status(w))),page!==stagePage[w.phase]?link('next',nextLabel(w),'ArrowRight'):link('audit','活动记录','History'))+
 '<div class="track">'+routes.map((v,k)=>'<button data-a="go:'+v+'" class="'+(page===v?'current ':'')+(k<n?'past':'')+'">'+ico(k<n?'CircleCheck':k===n?'Play':'Clock',14)+steps[k]+'</button>').join('')+'</div></div>'
}
function choices(id,arr,value){
 return [0,1].map(k=>'<button class="option '+(value===k?'selected':'')+'" data-a="'+id+':'+k+'" aria-pressed="'+(value===k)+'"><span class="radio"></span><span><b>'+esc(arr[k*2])+'</b>'+small(arr[k*2+1])+'</span></button>').join('')
}
function decisionBox(home=false){
 let c=meta(w);
 return '<div class="cap">'+ico('UserRound',15)+' 需要你决定</div><h2>'+esc(c[3])+'</h2><p>'+esc(c[5])+'</p>'+choices('choice',c[4],w.choice)+
 (w.kind===2?link('blueprint','查看蓝图及受影响节点','Network'):'')+
 row(main('chatItem','继续对话','Bot'),link('confirm','直接确认并查看设计'),home?link('go:req','查看需求'):link('extra','补充说明'))}
function context(x){
 if(x.phase==='req')return decisionBox(true);
 let t=pendingReview(x)||running(x)[0],fail=x.phase==='fail';
 return tag(status(x))+'<h2>'+esc(x.title)+'</h2><p>'+esc(x.goal)+'</p>'+
 (fail?note(x.tests.at(-1).defect,'bad')+kv('定位',sourceTask(x)+' · '+getTask(x,sourceTask(x)).file):t?kv('当前任务',t.id+' '+t.name)+kv('执行者',t.attempts.at(-1).agent):kv('工作范围',scope(x)))+
 (x.tasks.length?kv('任务进度',x.tasks.filter(t=>t.state==='done').length+' / '+x.tasks.length+' 已核验'): '')+
 kv('最近动作',x.history[0].action)+row(main('next',nextLabel(x)),assistSpec(x)?b('engOpen','讨论下一步','','Bot'):link('audit','查看活动'))
}
function home(){
 let list=all(),filters=[['all','全部',()=>true],['my','待我处理',human],['agent','执行中',x=>x.phase==='run'&&!pendingReview(x)],['bad','异常',x=>['fail','incident','fail'].includes(x.phase)]];
 let shown=list.filter(filters.find(x=>x[0]===filter)[2]);
 if(shown.length&&!shown.includes(w)){use(shown[0])}
 return title('我的工作台',row(b('guide','走查场景','','Workflow'),b('new','快速新建','','Plus'),main('chatNew','对话新建','Bot')))+
 '<div class="workspace"><section class="panel inbox">'+tabs('filter',filters.map(([v,t,f])=>[v,t+' '+list.filter(f).length]),filter)+
 (shown.map(x=>'<button class="entry '+(w===x?'picked':'')+'" data-a="pick:'+x.id+'">'+dot(x.owner)+'<div class="grow"><div class="meta">'+esc(findProject(x).name)+' <span>·</span> '+esc(x.id)+'</div><strong>'+esc(x.title)+'</strong><small>'+esc(x.phase==='req'?meta(x)[3]:x.phase==='fail'?x.tests.at(-1).defect:x.phase==='plan'?x.tasks.length+' 项任务 · '+layers(x).length+' 层依赖':x.history[0].action)+'</small></div>'+tag(status(x))+'</button>').join('')||'<p class="pad">该队列已清空。</p>')+'</section>'+
 (shown.length?box(w.id+'   /   '+w.title,context(w),link('go:journey','全流程追踪','Workflow'),'focus'):box('队列','当前筛选下无工作项。',link('filter:all','显示全部')))+'</div>'+
 box('项目进度',table(['项目 / 版本','工作项','当前环节','已核验任务','下一步'],list.map(x=>[link('open:'+x.id,findProject(x).name)+' '+small(x.version),esc(x.title),tag(status(x)),progress(x),link('open:'+x.id,nextLabel(x),'ArrowUpRight')])),link('go:projects','查看项目','FolderOpen'),'flush')
}
function progress(x){
 let n=x.tasks.length,y=x.tasks.filter(t=>t.state==='done').length;
 return n?'<div class="progress"><progress value="'+y+'" max="'+n+'"></progress>'+y+' / '+n+'</div>':'待规划'
}
function projects(){
 return title('项目',main('create','新建项目','Plus'))+state.projects.map(o=>box(o.name,table(['工作项','目标版本','状态','工程进度','操作'],o.items.map(x=>[link('open:'+x.id,x.id+' · '+x.title),esc(x.version),tag(status(x)),progress(x),link('detail:'+x.id,'需求与追踪')])),row(small(o.config.repo),b('new:'+o.key,'新建工作项','','Plus')),'flush')).join('')
}
function intake(){
 let c=catalog[draft.kind],isNew=draft.create;
 return title(isNew?'新建项目':'新建工作项',b('go:home','返回工作台','','ArrowLeft'))+
 pair(box('与 Tally 讨论目标','<div class="chat">'+ico('Bot',23)+'<div><b>Tally</b><p>你希望用户能完成什么？也可以从失败用例或已有需求开始。</p></div></div>'+
 row(...catalog.map((c,i)=>b('sample:'+i,['新功能','已有缺陷','可选领域蓝图','自定义'][i],i===draft.kind?'tint':'')))+
 '<p></p>'+field('goal','描述目标或粘贴失败现象',draft.goal,true)+row(main('send','分析目标','Send'))+
 (draft.sent?'<hr><div class="chat">'+ico('Bot',22)+'<div><b>已整理出一个待确认问题</b><p>'+esc(c[5])+'</p></div></div><h3>'+esc(c[3])+'</h3>'+choices('draftChoice',c[4],draft.choice)+field('add','补充验收条件',draft.add,true)+main('make',isNew?'创建项目并检查需求':'加入需求池并检查','Check'):'')),
 box('归属与范围',(isNew?field('projectName','项目名称',draft.name):'<label>项目'+select('draftProject',state.projects.map(x=>[x.key,x.name]),draft.project)+'</label>')+field('ver','目标版本',draft.ver)+field('summary','工作项标题',draft.title)+kv('任务路径',['完整工程规划','局部缺陷修复','蓝图约束 + 工程规划','通用工程模板'][draft.kind])+note('使用预置案例和本地规则演练。自定义文本会进入需求与任务上下文。')))
}
function trace(){
 return box('关联记录',routes.map((r,i)=>'<div class="trace">'+link('go:'+r,steps[i],'ChevronRight')+small([w.id+' · r'+w.revision,['req','design'].includes(w.phase)?'待评审':meta(w)[6][w.solution*2],w.tasks.length?w.tasks.length+' 项 / '+(w.plan||'草案'):'待规划',w.tests.length+' 次验证',w.rc||'待装配',environment(p).holder===w.id?status(w):'查看环境'][i])+'</div>').join(''),link('audit','完整轨迹'))
}
function requirements(){
 let c=meta(w),editable=w.phase==='req';
 return (w.parent?box('来源 · '+w.category,kv('原候选',w.parent.rc+' · '+w.parent.ver)+kv('复盘依据',w.parent.reason)+link('open:'+w.parent.id,'查看 '+w.parent.id)):'')+(activeAgreement(w)?box('已确认的需求表单 · r'+w.revision,agreementForm(w.agreement)+row(...w.agreements.map((a,i)=>link('chatRecord:'+i,'r'+a.rev+' 对话记录','History')),['design','plan'].includes(w.phase)?b('chatItem','对话修订','','Pencil'):b('chatNew','创建后续需求','','Plus')),link('go:pool','返回需求池')):'')+
 pair(box('需求说明 · r'+w.revision,'<p class="statement">'+esc(w.goal)+'</p>'+w.extra.map(s=>note(s)).join('')+
 (editable?decisionBox():kv('已确认',scope(w))+row(main('go:design','查看设计'),w.kind===2?link('blueprint','蓝图文件'):''))+
 (w.kind===1&&editable?row(b('quick','按授权直接修复','','Play')):''),editable?link('extra','补充需求','Pencil'):'')+
 box('验收判据',table(['编号','输入','期望'],c[7].map((s,i)=>['AC'+(i+1),esc(c[8][i]),esc(s)])),'','flush'),
 box('工程判断',kv('触发依据',c[5])+kv('当前策略',w.kind===1?'缺陷先复现，可走局部修复':'先澄清结果，再比较方案')+kv('蓝图',w.kind===2?'采购规则 · 多文件':'未启用')+link('method','查看知识、规则与反例','BookOpen'))+trace())
}
function design(){
 if(w.phase==='req')return empty('需求范围尚未确定');
 let c=meta(w),can=w.phase==='design';
 return pair(box('L2 · 方案取舍',kv('已确认范围',scope(w))+(activeAgreement(w)?kv('对话约束',w.agreement.criteria.map(c=>c.join(' → ')).join(' / ')):'')+(can?choices('solution',c[6],w.solution):'<h2>'+esc(c[6][w.solution*2])+'</h2><p>'+esc(c[6][w.solution*2+1])+'</p>')+
 kv('输入与边界',[w.choice?'重建时清理旧分片，仍按当前权限过滤。':'恢复原快照时重验当前权限。权限收回必须拒绝。','解析器只处理输入表头。正文不变。','包返回判断，宿主执行授权与回读。UI 仅读状态。','保持公开调用与旧数据兼容。'][w.kind])+
 (w.qualityRule?kv('边界测试',risks[w.kind][1]+' → '+risks[w.kind][2]):'')+kv('复用资产',components[w.kind][0]+' · '+(w.pin||p.locks[w.kind]))+
 kv('验证策略',c[7].join(' / '))+
 (can?row(main('generate','接受设计并生成 Task DAG','Network'),link('revise','退回需求')):row(main('go:tasks','查看任务分解'))),link('method','工程依据','BookOpen'))+
 box('方案记录',table(['决策','依据'],w.history.filter(a=>/确认需求|方案|接受 L2|退回|修复路径|评审设计/.test(a.action)).map(a=>[esc(a.action),esc(a.info)])),'','flush'),
 box('依赖与风险',note(c[5])+kv('新增检查',w.solution||([1,3].includes(w.kind)&&w.choice)?'X1 兼容回归':'复用现有契约检查')+
 (w.kind===2?link('blueprint','查看 DKE → SAP → DIS/ECP'):link('go:lib','查看组件与版本')))+trace())
}
function empty(s){return box('前置条件',note(s)+main('next',nextLabel(w)))}
function tStatus(t){
 if(w.phase==='plan')return '草案';
 return {wait:ready(w,t)?'就绪':'等前置',review:'待复核',doing:'执行中',paused:'已暂停',done:'已核验'}[t.state]
}
function taskCard(t){return '<button class="task" data-a="task:'+t.id+'">'+spread('<b>'+t.id+'</b>',tag(tStatus(t)))+'<strong>'+esc(t.name)+'</strong>'+small(t.tool+' · '+t.mode)+small(t.deps.length?'← '+t.deps.join(' · '):'入口任务')+'</button>'}
function tasks(){
 if(!w.tasks.length)return empty('先确认需求和工程方案，再检查任务依赖。');
 let a=w.phase==='plan',run=w.phase==='run',blocked=issues(w),rev=pendingReview(w),live=running(w),pause=w.tasks.find(t=>t.state==='paused');
 let actions=a?row(b('sync','同步配置','','RefreshCw'),b('replan','退回设计'),main('approve','批准执行计划','Check',!!blocked.length)):run?
 row(rev?main('task:'+rev.id,'复核 '+rev.id,'ScanEye'):pause?main('resume:'+pause.id,'恢复 '+pause.id,'Play'):live.length?main('collect','收取本轮结果','Check'):main('start','执行就绪任务','Play'),!pause&&!rev?b('auto','运行至人工节点','','Workflow'):''):main('next',nextLabel(w));
 const banner=a?'计划草案 · 检查前置、执行方式、可写范围与人工复核点。':run?(rev?'等待人工复核 '+rev.id:pause?'暂停中 · '+pause.id:live.length?'正在执行 '+live.map(t=>t.id).join('、')+'。演练按操作推进。':'就绪 '+w.tasks.filter(t=>ready(w,t)).length+' 项，最多并行 '+w.config.limit+' 项。'):'本轮任务已完成 · '+w.rc;
 const controls=box('',spread('<div class="grow"><b>'+esc(banner)+'</b>'+small(w.tasks.length+' 项任务 · '+layers(w).length+' 层 · '+w.config.git+' · '+w.config.agent+' · '+w.config.ci+' · '+components[w.kind][0]+' '+w.pin)+'</div>',actions)+
 (blocked.length?note(blocked.join(' / ')+'。修复设置后同步配置。','bad'):'')+
 (a&&JSON.stringify(w.config)!==JSON.stringify(p.config)?note('项目配置已变更。同步会更新本次草案。'):''));
 let body='';
 if(taskView==='list')body=table(['任务与产物','直接前置','执行方式','执行方','状态','Git / 尝试'],w.tasks.map(t=>[link('task:'+t.id,t.id+' · '+t.name),esc(t.deps.join(' / ')||'—'),esc(t.mode),esc(t.tool),tag(tStatus(t)),link('task:'+t.id,(t.sha||t.attempts.at(-1)?.sha||'—')+' / '+t.attempts.length)]));
 if(taskView==='dag')body='<div class="dag">'+layers(w).map((l,k)=>'<div class="level"><span>第 '+(k+1)+' 层</span><div>'+l.map(taskCard).join('')+'</div></div>').join('')+'</div>';
 if(taskView==='board')body='<div class="board">'+[['待开始',['草案','等前置','就绪']],['执行中',['执行中','已暂停']],['待复核',['待复核']],['已核验',['已核验']]].map(([t,s])=>{let tasks=w.tasks.filter(o=>s.includes(tStatus(o)));return '<div><h3>'+t+' · '+tasks.length+'</h3>'+tasks.map(taskCard).join('')+'</div>'}).join('')+'</div>';
 if(taskView==='files')body=table(['工作区路径','归属','结果','当前提交'],w.tasks.map(t=>[link('task:'+t.id,t.file),t.id,tag(tStatus(t)),esc(t.sha||'尚未接受')]));
 return controls+'<section class="panel">'+spread(tabs('tv',[['dag','依赖图'],['board','看板'],['list','任务表'],['files','工程产物']],taskView),row(link('snapshot','执行快照','Braces'),link('method','规划依据','BookOpen')))+body+'</section>'
}
function taskDetail(id){
 let t=getTask(w,id),a=w.phase==='plan',r=t.attempts.at(-1);
 return spread(tag(tStatus(t)),small(w.plan||'可编辑草案'))+'<h2>'+esc(t.name)+'</h2>'+
 manualBugs(w).filter(a=>a.id===id).map(a=>kv('交付缺陷',a.input+' · '+a.observed+' → '+a.expected)).join('')+kv('工作目标',w.goal)+kv('业务约束',scope(w)+' '+w.extra.join(' / '))+kv('写入范围',t.file)+kv('完成判据',t.check)+kv('执行角色',t.tool)+
 kv('可用配置',w.config.agent+' · '+w.config.llm+' · '+w.config.branch)+kv('直接前置',t.deps.map(d=>d+'@'+(getTask(w,d).sha||'等待')).join(' / ')||'已确认设计')+
 kv('受影响项',affected(w,id).slice(1).join(' → ')||'交付候选')+
 (a?'<label>执行方式'+select('mode',strategies,t.mode)+'</label><label>追加前置 · 必要依赖保留'+select('dep',[['','无'],...w.tasks.filter(o=>o!==t&&!t.required.includes(o.id)).map(o=>[o.id,o.id+' · '+o.name])],t.deps.find(d=>!t.required.includes(d))||'')+'</label><label class="check"><input type="checkbox" id="review" '+(t.review?'checked':'')+'>接受提交前人工复核</label>'+main('saveTask:'+id,'保存任务策略','Check'):
 kv('执行方式',t.mode+' · '+policy(w,t))+kv('验收方式',t.review||t.mode==='人工'?'人工复核':'局部检查后推进'))+
 (t.attempts.slice().reverse().map(x=>'<details '+(r===x?'open':'')+'><summary>尝试 '+x.n+' · '+esc(x.agent)+' · '+esc(x.sha||'暂无提交')+'</summary>'+kv('分支',x.branch)+kv('提交内容',x.summary||'尚未提交')+(x.change?'<pre>差异示意\n'+esc(x.change)+'</pre>':'')+'<pre>'+esc(x.log.join('\n'))+'</pre></details>').join('')||note('领取后将记录执行日志、工作分支与 Git 提交。'))+
 (w.phase==='run'?(t.state==='review'?field('why','复核依据或退回原因','',true)+row(main('pass:'+id,t.mode==='人工'?'提交人工结果':'确认接受','Check'),b('reject:'+id,'驳回重试')):
 t.state==='doing'?row(b('pause:'+id,'暂停任务','','Pause'),main('collect','收取本轮结果')):t.state==='paused'?main('resume:'+id,'恢复执行'):ready(w,t)?main('start:'+id,'单独领取','Play',running(w).length>=+w.config.limit):''):'')
}
function qa(){
 const last=w.tests.at(-1),q=traceRun?w.tests.find(x=>x.num===traceRun):w.rc&&last?.rc===w.rc?last:null,active=q&&q.rc===w.rc&&q.num===last?.num,fail=w.phase==='fail',can=w.phase==='qa';
 return box('完整测试 · '+(w.rc||'等待候选'),can?row(main('test','运行完整测试','Play'),b('lost','演练 CI 无回执')):fail?note('当前候选有未解决缺陷。请修复实现或在缺陷讨论中修订需求。','bad'):row(note(w.rc?'候选已通过当前回归。':'候选装配完成后开放测试。'),main('next',nextLabel(w))))+
 (fail?box('阻断缺陷 · BUG-'+w.tests.length,note(last.defect,'bad')+kv('来源',w.id+' / AC2 / '+last.rc)+kv('定位',[ '重试未复用请求键，入口重新创建作业。','解码器未清理首字符 BOM。','包和宿主结果正确。主管端读取了旧映射。','目标行为未符合约定。'][w.kind])+
 kv('需要重做',affected(w,sourceTask(w)).join(' → '))+kv('保留',w.tasks.filter(t=>!affected(w,sourceTask(w)).includes(t.id)).map(t=>t.id).join(' / ')||'已有证据')+row(link('task:'+sourceTask(w),'查看责任任务'),main('repair','建立修复并返回任务','RefreshCw'))):'')+
 box('用例与结果',table(['用例','输入','预期','实际','状态'],(q?.rows||[...meta(w)[7].map((s,i)=>['AC'+(i+1),meta(w)[8][i],s]),...(getTask(w,'X1')?[['AC5','历史样本','旧版兼容']]:[]),...extraChecks(w)].map(([id,input,expected])=>({id,input,expected,actual:'—',status:'未执行'}))).map(x=>[x.id,esc(x.input),esc(x.expected),esc(x.actual),tag(x.status)]))+
 (q?'<div class="pad">'+kv('测试对象',q.rc+' / '+q.ci+(active?' · 当前候选':' · 历史只读'))+kv('接受的提交',q.commits.join(' · '))+'</div>':''),
 w.tests.length?select('runselect',[...(!w.rc||last?.rc!==w.rc?[[0,'当前测试计划']]:[]),...w.tests.map(t=>[t.num,'#'+t.num+' · '+t.rc])],q?.num||0):small('测试计划'),'flush')+
 (manualCases(w).length?box('当前需求 · 人工验收',table(['场景','期望'],manualCases(w).map(a=>a.map(esc))),tag(w.release?.accept?'已确认':'待验收'),'flush'):'')+defectPanel()+box('缺陷历史',w.tests.some(x=>x.defect)?w.tests.filter(x=>x.defect).map(x=>kv('BUG-'+x.num,x.defect+' · '+x.rc+(x.revision!==w.revision?' · 历史修订':w.tests.some(t=>t.revision===x.revision&&t.num>x.num&&t.rows.every(r=>r.status==='通过'))?' · 后继候选已复验':' · 待复验'))).join(''):'尚无已确认缺陷')
}
const shipSteps=[['accept','业务验收','业务负责人','核对与需求一致的实际结果','确认验收'],['freeze','候选冻结','发布负责人','锁定验收对象、提交与测试记录','冻结此候选'],['independent','独立验证','独立验证者','在隔离样例核对边界、权限与回退可用性','运行独立样例'],['release','发布授权','发布负责人','核对风险、发布范围和恢复点','授权预发布'],['stage','预发布冒烟','运维 Agent','检查安装、入口、读写与旧数据','执行冒烟'],['switch','生产切换','运维负责人','确认生效并读取实际版本','确认切换']];
function ship(){
 let r=w.release||{},k=shipSteps.find(x=>x[0]===w.phase),check=w.tests.at(-1);
 let control=!k?row(main('next',nextLabel(w))):'<div class="cap">'+esc(k[2])+'</div><h2>'+k[1]+'</h2><p>'+k[3]+'</p>'+
 (w.lastError?note(w.lastError,'bad'):'')+
 (k[0]==='accept'?note('验收口径 · '+scope(w)+'。'+check.rows.map(x=>x.actual).join(' / '))+link('go:qa','回看测试依据')+trialPanel()+manualList():'')+
 (['independent','stage'].includes(k[0])?row(main('gate:'+k[0],k[4]),b('badgate',k[0]==='stage'?'演练冒烟失败':'演练无回执')):
 field('reason','填写决定依据','',true)+row(main('gate:'+k[0],k[4],'Check'),k[0]==='accept'?b('revise','拒绝并退回需求'):'' ));
 return pair(box('交付流程',table(['检查','责任方','当前状态'],[['完整 CI','独立验证者',tag(testOK(w)?'通过':w.phase==='fail'?'失败':'待完成')],...shipSteps.map(([act,s,who])=>[s,who,tag(r[act]?'通过':w.phase===act?w.lastError?'异常':'待处理':'未执行')])]),'','flush')+
 box('发布与恢复清单',kv('候选',w.rc||'尚未生成')+kv('目标',p.name+' / '+w.version)+kv('变更',w.title+' · '+scope(w))+kv('恢复点',(w.base||environment(p).active)+' · 仅切换新请求，保留历史记录')+kv('计划',w.plan||'未锁定')+(w.receipt?kv('验收对象','r'+w.receipt.revision+' / '+w.receipt.plan+' / '+w.receipt.rc+' / 测试 #'+w.receipt.run):'')+kv('验证边界','隔离、独立复核及外部发布均为离线演练')+row(link('engNotes','查看发布说明','FileText'),link('snapshot','查看版本组合'),b('download','导出证据 JSON','','Download'))),
 box('当前操作',control+(k?row(b('engReport','发现实现缺陷，退回任务','','RefreshCw')):''))+defectPanel()+box('决定与回执',shipSteps.filter(([k])=>r[k]).map(([k,s])=>kv(s,r[k])).join('')||'暂无回执',link('audit','历史')))
}
function ops(){
 const e=environment(p),on=e.holder===w.id,bad=e.blocked;
 return pair(box('生产环境 · '+p.name,kv('运行组合',e.active+' / '+e.version)+kv('服务',bad?'写入隔离，读取可用':'入口可用')+
 (e.holder&&!on?row(link('open:'+e.holder,'查看当前上线工作项')):'')+kv('本工作项',w.id+' · '+status(w))+
 (bad&&on?note('写入响应超时。核对最后回执，避免重复提交。','bad')+row(main('probe','查询与诊断','Search'),w.probed?b('restore','修复并执行回归'):'',b('backout','申请回退')):on?b('outage','演练写入超时','','Activity'):w.phase==='rollback'?note('已回退到 '+w.previous.active+'，历史业务记录保留。'):w.phase==='live'?note('本候选已由后续发布取代。'):main('next',nextLabel(w)))+
 (bad&&on&&w.probed?note('上次请求已入库。写入连接池耗尽，恢复后需验证去重与读回。'):''),
 tag(bad?'异常':'运行中'))+box('项目运行记录',e.timeline.map(a=>kv(a.action,a.rc+' → '+a.active+' · '+a.reason)).join('')||'暂无切换记录'),
 trace()+box('持续改进',(['live','rollback'].includes(w.phase)?'<p>把原候选、运行结论和回归条件带回需求池。</p>'+main('engOpen','复盘并创建跟进需求','Bot'):small('上线或回退后可以复盘。'))+(w.links||[]).map(id=>row(link('open:'+id,id+' · '+all().find(x=>x.id===id).title))).join('')))
}
function library(){
 let n=component,c=components[n],vers=p.locks[n];
 return pair(box('项目可用组件',components.map(([t,k],i)=>'<button class="entry '+(i===n?'picked':'')+'" data-a="comp:'+i+'">'+ico('Boxes')+'<div class="grow"><strong>'+t+'</strong>'+small(k+' · '+(n===i?'当前查看':'可复用'))+'</div>'+tag('v'+p.locks[i])+'</button>').join(''),'','flush'),
 box(c[0],kv('用途',c[2])+kv('1.0',c[3])+kv('1.1',c[4])+kv('影响任务',c[5])+
 kv('使用方',p.items.filter(x=>x.kind===n).map(x=>x.id+' · '+(x.pin||'未生成计划')).join(' / ')||'尚未引用')+
 note('项目默认版本用于后续计划。已批准的计划和运行版本保持不变。')+row(b('lock:1.0','锁定 1.0','',null,vers==='1.0'),b('lock:1.1','锁定 1.1','',null,vers==='1.1'))))
}
function settings(){
 return pair(box('项目工程设置',Object.entries(profiles).map(([id,[title,items]])=>items?'<label>'+title+select(id,items,p.config[id])+'</label>':field(id,title,p.config[id])).join('')+
 ['mcp','harness'].map(k=>'<label class="check"><input type="checkbox" id="'+k+'" '+(p.config[k]?'checked':'')+'>启用 '+(k==='mcp'?'MCP 工具调用':'专业 Agent Harness')+'</label>').join('')+
 row(main('saveSettings','检查并保存','Check'),link('go:tasks','返回任务'))),
 box('生效范围',kv('项目',p.name)+kv('目标',p.config.repo+' / '+p.config.branch)+kv('生效时机','新计划或手动同步的草案。已批准批次固定原配置。')+kv('工厂能力','Forge、UX、Simulator 可选；工具访问和执行约束分别配置。')+note('仅检查样例配置。无需密钥，不会连接外部服务。'))+
 box('Tally 自身',kv('领域','软件工程')+kv('设计基线','Domain Harness SDK 0.11.11')+kv('流程参考','ADS · 按项目策略选择')+link('method','工程方法')))
}
function trialPanel(){
 return '<hr>'+field('trialInput',['隔离试用 · 重复提交的请求键','隔离试用 · 首行表头','隔离试用 · 申请金额','记录人工观察'][w.kind],w.tryout?.input||['export-101',String.fromCharCode(65279)+'order_id,amount','1000',''][w.kind])+b('trial',w.kind===3?'记录观察':'试用候选','','Play')+(w.tryout?note(w.tryout.result):'')
}
