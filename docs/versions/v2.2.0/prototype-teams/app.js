const key='tally.teams.220.2';let s;
try{s=JSON.parse(localStorage.getItem(key))}catch(e){}
if(!s)s=demo();
let p,w,tid='',i=2,page='login',tab=0,cid=0,index=0,feedback=false,timer,back='';
function persist(){try{localStorage.setItem(key,JSON.stringify(s))}catch(e){msg('存储不可用，仅在此页保留进度')}}
function use(id){
 p=s.projects.find(o=>o.items.some(x=>x.id===id));w=p.items.find(x=>x.id===id);s.selected=id;i=current(w);tid='';cid=0
}
use(s.selected);
function msg(x){const el=$('#toast');el.textContent=x;el.style.display='block';clearTimeout(timer);timer=setTimeout(()=>el.style.display='none',3600)}
const titles={home:'我的工作台',projects:'项目',project:'工作项',new:'新建工作项',create:'新建项目',info:'工作项记录',history:'会话记录',editor:'代码编辑',result:'交付成果',archive:'历史快照',artifact:'任务产物',runtime:'生产环境',chat:'Chat',snapshot:'会话输出',skip:'跳过环节',return:'退回实现',trial:'试运行',settings:'设置',config:'连接设置',lib:'组件库',component:'组件详情',me:'我的',password:'修改密码',auth:'GitHub 认证',cli:'本地客户端',reset:'重置演示'};
function shell(){
 const eng=['stage','detail','editor','chat','result','artifact','skip','runtime','return','trial','snapshot'].includes(page);
 const side=(a,t,n,on)=>btn(a,t,n,'nav'+(on?' on':''));
 const menu=side('home',tr('我的工作台','My work'),'Inbox',page==='home')+side('projects',tr('项目','Projects'),'FolderKanban',['project','projects','new','create','info'].includes(page))+'<h6>'+tr('项目工程','ENGINEERING')+'</h6>'+
 teams.map(([name,,,icon],k)=>side('team:'+k,tr(name,['Product','Architecture','Development','Testing','Operations'][k]),icon,eng&&i===k)).join('')+'<h6>'+tr('资源与配置','RESOURCES')+'</h6>'+side('lib',tr('组件库','Components'),'Boxes',['lib','component'].includes(page))+side('settings',tr('设置','Settings'),'Settings',['settings','auth','cli','password','config'].includes(page));
 const crumbs=[];
 if(['settings','auth','cli','password','config','lib','component','me','reset','home','projects','create'].includes(page)){
 crumbs.push(['home','工作空间']);if(['auth','cli','password','config'].includes(page))crumbs.push(['settings','设置']);if(page==='component')crumbs.push(['lib','组件库'])
 }else{
 crumbs.push(['projects','项目'],['project:'+p.key,p.name]);
 if(!['new','project'].includes(page))crumbs.push(['info:'+w.id,w.id]);
 if(eng)crumbs.push(['team:'+i,teams[i][0]]);
 if(tid&&['detail','artifact','editor','chat','return'].includes(page))crumbs.push(['task:'+tid,tid])
 }
 if(!['stage','detail'].includes(page))crumbs.push(['',titles[page]]);
 const nav=crumbs.map(([a,b],j)=>j===crumbs.length-1?strong(b):link(a,b)+ic('ChevronRight',13)).join('');
 return `<aside><div class="brand"><i></i>Tally</div>${menu}<div class="foot">${sm('Tally v2.2.0')}${sm('本地模拟 · 无外部写入')}</div></aside><div id="veil" data-a="menu"></div><main><header>${row(btn('menu','','Menu','hamb'),select('project',s.projects.map(o=>[o.key,o.name]),p.key),ic('ChevronRight',14),select('work',p.items.map(x=>[x.id,x.version+' · '+x.title]),w.id))}${row(btn('history',tr('会话','Chats'),'MessagesSquare','quiet'),btn('me',tr('我的','Me'),'UserRound','quiet'))}</header><article><nav>${nav}</nav>`
}
function simple(){
 if(page==='skip')return head('跳过'+teams[i][0])+box(note('请说明本次可以沿用哪些成果。下游将保留这条依据。')+field('why','已有文档、方案或无需部署的原因','','area')+main('doSkip','确认跳过'),'form');
 if(page==='return')return head('退回实现')+box(select('cause',w.graphs[2].nodes.map(t=>[t.id,t.id+' · '+t.name]),undefined,'责任 Task')+field('why','复现条件、实际结果与预期','','area')+note('原测试报告保留在历史中。责任任务、下游和集成测试需要重跑。')+main('doReturn','建立修复'),'form');
 if(page==='trial')return head('制品试运行',tag('模拟'))+box(kv('当前候选',w.graphs[2].output)+field('sample','样例输入',w.domain?'1000':w.case==='RLY'?'\uFEFForder_id':'600')+main('try','运行样例','Play')+'<pre id="out">等待输入</pre><p>'+link('result:2','查看集成测试')+'</p>');
 if(page==='snapshot'){
 const c=activeDialog(),g=c.result;
 return head(c.title,btn('resume:'+cid,'查看对话'),c.saved)+box(kv('交付目标',g.goal)+kv(...g.rule)+kv('通过条件',g.check)+kv('确认说明',c.d.reason||c.d.notes||'按已确认表单')+
 (c.focus?'<pre>'+esc(get(g,c.focus).source||get(g,c.focus).check)+'</pre>':'')+table(['任务','前置','完成标准','执行者'],layers(g).flat().map(t=>[esc(t.name),esc(t.deps.join()),esc(t.check),esc(t.agent)])))
 }
 return head('重置全部演示项目')+box(note('清除本版原型的本地工作项、会话与设置。')+row(btn('me','取消'),main('resetYes','重置演示','RotateCcw')))
}
function render(){
 if(!s.projects.flatMap(o=>o.items).some(x=>x.special==='T-314'))seedSpecial();
 document.body.dataset.bg=s.config.system[2];
 const views={test:testDashboard,home,projects,project:projectPage,new:newPage,create:newPage,info,stage,detail,history:historyPage,editor,chat:discussion,result:outputs,archive:outputs,artifact:outputs,runtime:page==='runtime'&&w.special==='OPS-087'?operationsDashboard:runtime,settings,config:configPage,auth:authorization,cli:clients,me:account,password:passwordPage,lib:library,component};
 $('#app').innerHTML=page==='login'?login():shell()+(views[page]||simple)()+'</article></main>';
 const canvas=$('.graph');if(canvas)canvas.scrollLeft=(canvas.scrollWidth-canvas.clientWidth)/2;
 persist()
}
function go(q){page=q;document.body.classList.remove('drawer');render();window.scrollTo(0,0);if(page==='chat')scrollChat()}
function handle(a,v,z){
 if(page==='login'){
 if(a==='demo'||a==='login'&&read('login')===s.config.system[1]&&read('pass')===password){use(s.selected);return go('stage')}
 return msg('请检查演练用户名与密码')
 }
 if(a==='logout')return go('login');
 if(a==='resetYes'){s=demo();password='demo';use(s.selected);tab=0;return go('stage')}
 if(a==='menu'){document.body.classList.toggle('drawer');return}
 if(a==='team'){i=+v;tid='';return go(v==='3'&&w.special==='T-314'?'test':v==='4'&&w.special==='OPS-087'?'runtime':'stage')}
 if(a==='case'){const id=v==='T-314'?'T-314':'OPS-087';w=s.projects.flatMap(o=>o.items).find(x=>x.special===id);p=s.projects.find(o=>o.items.includes(w));i=id==='T-314'?3:4;return go(id==='T-314'?'test':'runtime')}
 if(a==='testRun'){if(w.special==='T-314')return msg('TS-04 仍发现权限撤回后临时写入。SEC-204 阻断测试验收。');return msg('观察 10 分钟完成。错误率 0.2%，队列归零。回退尚需人工演练与批准。')}
 if(a==='testExport'){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(testFixtures[0],null,2)],{type:'application/json'}));a.download='T-314-report.json';a.click();return}
 if(a==='rollback'&&w.special==='OPS-087'){if(!read('reason'))throw Error('填写回退演练的审批依据');p.events.unshift([now(),'预发布回退演练',p.active,read('reason')+' · 生产入口未切换']);return msg('回退演练通过。生产仍保持稳定版。')}
 if(a==='case'){w=s.projects.flatMap(o=>o.items).find(x=>x.special===v);p=s.projects.find(o=>o.items.includes(w));i=v==='T-314'?3:4;return go(v==='T-314'?'test':'runtime')}
 if(a==='testRun'){return msg(w.special==='T-314'?'按原测试快照重放 TS-01..03。TS-04 仍失败，阻止验收与发布。':'继续观察 4 分钟后错误率 0.2%，队列 4 → 0。仍需人工确认回退演练。')}
 if(a==='testExport'){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(testFixtures[0],null,2)],{type:'application/json'}));a.download='T-314-report.json';a.click();return}

 if(a==='pick'||a==='info'||a==='project'){
 use(a==='project'?s.projects.find(o=>o.key===v).items[0].id:v);
 return go(a==='pick'?'stage':a)
 }
 if(a==='new'||a==='create'||a==='feedback'){feedback=a==='feedback';return go(a==='create'?'create':'new')}
 if(a==='make'){
 const title=read('title'),goal=read('goal'),version=read('version'),name=read('projectName');
 if(!goal||!title||!version||page==='create'&&!name)throw Error('请补齐项目和目标');
 let o=p;
 if(name){o=project(name,'PR'+(s.projects.length+1),version);s.projects.push(o)}
 const x=work(o,title,goal,'',feedback?w.case:/BOM|乱码/i.test(goal)?'RLY':/导出.*订单|订单.*导出/.test(goal)?'ATL':/采购.*审批/.test(goal)?'PO':'');x.version=version;x.initial=goal;if(feedback)x.from=w.id;use(x.id);return begin('plan')
 }
 if(a==='task'){tid=v;return go('detail')}
 if(a==='result'){i=+v;tid='';return go('result')}
 if(a==='archive'){index=+v;return go('archive')}
 if(a==='doSkip'){
 if(![0,1,4].includes(i)||!read('why')||w.graphs[i])throw Error('请补充沿用依据');
 replace(w,i,{i,nodes:[],skip:read('why')},'跳过 · '+read('why'));return go('stage')
 }
 if(a==='chat'){if(['dag','plan'].includes(v))tid='';return begin(v)}
 if(a==='openchat'){use(v);v=z;a='resume'}
 if(a==='snap'||a==='resume'){
 cid=+v;const c=activeDialog();i=c.i;tid=get(w.graphs[i]||{nodes:[]},c.focus)?c.focus:'';
 return go(a==='snap'?'snapshot':'chat')
 }
 if(page==='chat'&&['send','hint','edit','drop','preview','commit'].includes(a)){
 const c=activeDialog();if(c.closed)return;
 readChat();
 if(a==='send'||a==='hint'){
 const hints=c.kind==='plan'?options[i]:c.kind==='dag'?['拆分子任务','调整前置','删除任务']:c.kind==='task'?methods:['增加输入检查','优化'];
 return sendChat(a==='hint'?hints[+v]:c.d.text)
 }
 if(a==='drop'){c.closed=true;say(c,'bot','会话已结束，没有写入成果。');return go('history')}
 if(a==='commit')return commitChat(c);
 if(a==='preview'){
 if(c.d.text.trim())throw Error('请先发送或清空消息。');
 const x=proposal(c),e=checkGraph(x);if(e)throw Error(e);
 c.preview=true;say(c,'user','核对 '+(c.kind==='plan'?options[i][+c.d.mode]:c.kind==='code'?'文件变更':c.d.action));say(c,'bot','请检查下面的结果与影响。')
 }else c.preview=false;
 render();return scrollChat()
 }
 const g=w.graphs[i],t=g&&get(g,tid);
 if(a==='saveCode'){
 const x=taskEdit(g,{target:tid,action:'手工修改',code:$('#source').value,reason:read('why'),author:s.config.system[0]});
 replace(w,i,x,'手工修改 '+tid+' · '+read('why'));delete w.edits[tid];return go('detail')
 }
 if(a==='fail'||a==='step'||a==='auto'){
 advance(w,p,g,s.config,a==='auto',a==='fail'?tid:false);render();return
 }
 if(a==='retry'){resetTask(t);w.rev++;return go('stage')}
 if(a==='approve'){approve(w,p,g,t,read('why'));return go('stage')}
 if(a==='reject'){
 if(!read('why'))throw Error('请填写拒绝原因');
 t.runs.at(-1).log.push('人工拒绝 · '+read('why'));t.status='失败';w.rev++;return render()
 }
 if(a==='doReturn'||a==='rebase'){
 const y=clone(w.graphs[2]),id=a==='doReturn'?read('cause'):'IT',why=a==='doReturn'?read('why'):'按 '+p.active+' 重新集成';
 if(!why)throw Error('请填写复现条件');
 get(y,id).notes.push(why);y.base=p.active;rework(y,impacted(y,id));replace(w,2,y,why);i=2;tid=id;return go('detail')
 }
 if(a==='launch'){if(!w.graphs[2]?.output)throw Error('请先生成当前制品');i=2;return go('trial')}
 if(a==='try'){
 let input=read('sample');if(!input)throw Error('请输入样例');
 $('#out').textContent=w.domain?(+input>=1000?'生成主管待办，禁止自批':'免主管审批'):w.case==='RLY'?input.replace(/^\uFEFF/,''):w.case==='ATL'?'从第 '+input+' 行恢复 · '+w.check:'演练输入 '+input+' · 请核对 '+w.check;return
 }
 if(['outage','probe','recover','rollback'].includes(a)){
 if(w.shipped!==p.active)throw Error('请查看当前运行项');
 let text={outage:'连接池耗尽，暂停写入',probe:'最后一次写入已成功，避免重复',recover:'恢复连接，回读与重试通过',rollback:'新请求回到原运行制品'}[a];
 if(a==='outage'){text=g.rule[1]+'，暂停写入';p.fault=true;p.diagnosed=false}
 if(a==='probe')p.diagnosed=true;
 if(a==='recover')p.fault=false;
 if(a==='rollback'){if(!read('reason'))throw Error('请先填写回退原因');text+=' · '+read('reason');p.active=w.previous;p.fault=false}
 p.events.unshift([now(),{outage:'故障',probe:'诊断',recover:'恢复',rollback:'回退'}[a],p.active,text]);return render()
 }
 if(a==='export'){
 const el=document.createElement('a');el.href=URL.createObjectURL(new Blob([JSON.stringify({simulation:true,project:p.name,runtime:p.events,work:w},null,2)],{type:'application/json'}));el.download=w.id+'.json';el.click();setTimeout(()=>URL.revokeObjectURL(el.href),1000);return
 }
 if(['home','projects','history','me','settings','password','lib','editor','artifact','runtime','skip','return','snapshot','reset','cli'].includes(a))return go(a);
 admin(a,v)
}
function act(...args){try{handle(...args)}catch(e){msg(e.message)}}
document.addEventListener('click',e=>{const el=e.target.closest('[data-a]');if(el&&!el.disabled)act(...el.dataset.a.split(':'))});
document.addEventListener('input',e=>{
 if(page==='chat'&&e.target.id.startsWith('f-'))readChat();
 if(e.target.id==='source'){w.edits[tid]=e.target.value;persist()}
});
document.addEventListener('change',e=>{
 const el=e.target;
 if(el.id==='project'||el.id==='work'){use(el.id==='project'?s.projects.find(o=>o.key===el.value).items[0].id:el.value);return go(['settings','lib','project'].includes(page)?page:'stage')}
 if(page==='chat'&&el.tagName==='SELECT')changeChat(el.id.slice(2))
});
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&['pass','f-text'].includes(e.target.id)){e.preventDefault();act(page==='login'?'login':'send')}});
render();
