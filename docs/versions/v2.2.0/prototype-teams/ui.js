const $=s=>document.querySelector(s),esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ic=(n,k=17)=>n?`<svg width="${k}" height="${k}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths[n]}</svg>`:'';
const btn=(a,t,n='',cl='',off=false)=>`<button type="button" class="${cl}" data-a="${esc(a)}" ${off?'disabled':''}>${ic(n)}${esc(t)}</button>`;
const link=(a,t,n)=>btn(a,t,n,'link'),main=(a,t,n='ArrowRight')=>btn(a,t,n,'primary');
const row=(...x)=>'<div class="row">'+x.join('')+'</div>',bar=(a,b)=>'<div class="bar">'+a+b+'</div>';
const sm=t=>'<small>'+esc(t)+'</small>',note=t=>'<p class="note">'+esc(t)+'</p>',strong=t=>'<strong>'+esc(t)+'</strong>';
const box=(html,cl='')=>'<section class="panel '+cl+'">'+html+'</section>';
const kv=(k,v)=>'<div class="kv"><span>'+esc(k)+'</span><div>'+esc(v)+'</div></div>';
const head=(t,tools='',sub='')=>bar('<div><h1>'+esc(t)+'</h1>'+sm(sub)+'</div>',row(tools));
const tag=t=>`<span class="tag ${/完成|通过|启用|已认证|上线/.test(t)?'green':/失败|隔离|异常/.test(t)?'red':/执行中|进行中/.test(t)?'blue':/待确认|待处理|待分析/.test(t)?'amber':''}">${esc(t)}</span>`;
const table=(labels,arr)=>'<div class="scroll"><table><thead><tr>'+labels.map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+arr.map(r=>'<tr>'+r.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
const field=(k,l,v='',type='text')=>`<label>${esc(l)}${type==='area'?`<textarea id="${k}" rows="3" maxlength="2400">${esc(v)}</textarea>`:`<input id="${k}" maxlength="140" type="${type}" value="${esc(v)}" autocomplete="off">`}</label>`;
const select=(k,opts,v=opts[0],label='')=>`<label>${esc(label)}<select id="${k}" aria-label="${esc(label||k)}">${opts.map(o=>{const [id,n]=Array.isArray(o)?o:[o,o];return `<option value="${esc(id)}" ${v==id?'selected':''}>${esc(n)}</option>`}).join('')}</select></label>`;
const read=k=>$('#'+k)?.value.trim()||'';
const formatTime=x=>x?new Date(x).toLocaleString('zh-CN',{hour12:false}):'—';
const filters={home:{project:'',version:'',flow:'',status:'',from:'',to:''},history:{project:'',version:'',task:'',from:'',to:''}};
function matches(f,o,v){return (!f.project||f.project===o.key)&&(!f.version||f.version===v.id)}
function dateKey(value){if(!value)return '';const d=new Date(value);if(isNaN(d))return '';return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')}
function timeMatch(f,times){
 if(!f.from&&!f.to)return true;
 return times.filter(Boolean).some(x=>{const d=dateKey(x);return d&&(!f.from||d>=f.from)&&(!f.to||d<=f.to)})
}
function filterPanel(which,chat=false){
 const f=filters[which],projects=s.projects.filter(o=>!f.project||o.key===f.project);
 const versions=projects.flatMap(o=>o.versions.map(v=>[v.id,(f.project?'':o.name+' / ')+v.version]));
 return '<div class="filters">'+select('filter-project',[['','全部项目'],...s.projects.map(o=>[o.key,o.name])],f.project,'项目')+
 select('filter-version',[['','全部版本'],...versions],f.version,'版本')+
 (chat?field('filter-task','任务 / 会话',f.task):select('filter-flow',[['','全部流程'],...teams.map((a,j)=>[String(j),a[0]])],f.flow,'流程')+select('filter-status',[['','全部状态'],'待执行','待上游','待复核','执行中','待确认','完成','失败'],f.status,'状态'))+
 field('filter-from',chat?'最近活动起始':'执行日期起始（任一次）',f.from,'date')+field('filter-to','结束日期',f.to,'date')+row(btn('filterApply','筛选','Search','primary'),btn('filterClear','重置'))+'</div>'
}
function home(){
 const f=filters.home,all=s.projects.flatMap(o=>o.versions.flatMap(v=>v.graphs.filter(g=>g&&!g.skip).flatMap(g=>g.nodes.map(t=>({o,v,g,t})))));
 const data=all.filter(({o,v,g,t})=>matches(f,o,v)&&(!f.flow||String(g.i)===f.flow)&&(!f.status||taskState(v,g,t)===f.status)&&timeMatch(f,t.runs.flatMap(r=>[r.startedAt,r.endedAt])));
 return head(tr('工作台','Workbench'),'','所有项目版本的 Task')+box(filterPanel('home')+sm(data.length+' / '+all.length+' 项任务')+
 table(['项目','版本','流程','任务','进度','开始时间','完成时间'],data.map(({o,v,g,t})=>{
 const r=['待执行','待复核','待上游'].includes(taskState(v,g,t))?null:t.runs.at(-1);
 return [esc(o.name),esc(v.version),teams[g.i][0],link('openTask:'+v.id+':'+g.i+':'+t.id,t.name)+sm(t.id),tag(taskState(v,g,t)),r?esc(formatTime(r.startedAt)):'—',t.status==='完成'&&r?esc(formatTime(r.endedAt)):'—']
 }))+(!data.length?note('无符合条件的 Task。'):''))
}
function projects(){
 return head(tr('项目','Projects'),main('create','新建项目','Plus'))+box(table(['项目','版本数','生产环境','GitHub 仓库'],s.projects.map(o=>[link('project:'+o.key,o.name),o.versions.length,esc(o.active),esc(o.git[0])])),'flat')
}
function projectPage(){
 return head(p.name,main('new','新建版本','Plus'),p.git[0]+' · 当前运行 '+p.active)+box(table(['版本','版本目标','流程','任务进度'],p.versions.map(x=>{
 const nodes=x.graphs.flatMap(g=>g?.nodes||[]);return [link('pick:'+x.id,x.version),esc(x.title),teams[current(x)][0]+' · '+(x.scenario||'工程执行'),strong(nodes.filter(t=>t.status==='完成').length+' / '+nodes.length)+sm(x.shipped?'已发布':'未发布')]
 })),'flat')
}
function newPage(){
 const creating=page==='create';
 return head(creating?'新建项目':'新建版本')+box((creating?field('projectName','项目名称'):kv('归属项目',p.name))+field('version','版本号',creating?'v1.0.0':'')+field('title','版本目标')+field('goal','目标与范围',feedback?'跟进 '+w.version+' / '+p.events[0]?.[3]:'','area')+main('make','保存并开始需求','Bot'),'form')
}
function info(){
 return head(w.version+' · 版本记录',row(btn('export','导出证据','Download')),p.name)+box(kv('版本目标',w.title)+kv('初始目标',w.initial||w.goal)+kv('确认目标',w.goal)+kv('验收条件',w.check)+
 table(['流程','任务进度','状态'],teams.map(([label,who],k)=>{const g=w.graphs[k];return [link('team:'+k,label+' · '+who),g?esc(g.nodes.filter(t=>t.status==='完成').length+' / '+g.nodes.length):'—',tag(g?.needsReview?'待复核':done(g)?'完成':g?'进行中':'未开始')]}))+
 '<h3>变更记录</h3>'+w.changes.map(a=>kv(a[0],a.slice(1).join(' · '))).join('')+
 (w.releases?.length?'<h3>不可变发布记录</h3>'+w.releases.map(r=>kv(r.at,r.candidate+' · '+r.decision)).join(''):'')+
 (w.archives.length?'<h3>历史快照</h3>'+w.archives.map(({at,graph:g,why},n)=>row(link('archive:'+n,teams[g.i][0]+' · '+at),sm(why))).join(''):''))
}
function diagram(g){
 const groups=layers(g),cols=Math.max(...groups.map(a=>a.length)),width=Math.max(720,cols*222),height=groups.length*148-34;
 const pos={};for(const [j,l] of groups.entries())l.forEach((t,k)=>pos[t.id]=[(k+.5)*width/l.length,j*148+3]);
 let lines='',cards='';
 for(const t of g.nodes){
 const [x,y]=pos[t.id];
 for(const dep of t.deps){
 const [a,b]=pos[dep],mid=b+124;
 const path=y-b<150?`M${a} ${b+104} V${mid} H${x} V${y-5}`:`M${a} ${b+104} V${mid} H${a<width/2?8:width-8} V${y-18} H${x} V${y-5}`;
 lines+=`<path d="${path}" marker-end="url(#arrow)"/>`
 }
 cards+=`<button class="node ${t.status==='执行中'?'busy':t.status==='完成'?'passed':''}" style="left:${(x-103)/width*100}%;top:${y}px" data-a="task:${t.id}">${bar(strong(t.id),tag(taskState(w,g,t))) }<b>${esc(t.name)}</b>${sm(t.agent+' · '+(t.deps.length?'前置 '+t.deps.join(', '):'起点'))}</button>`
 }
 return `<div class="scroll graph"><div style="position:relative;width:${width}px;height:${height}px;margin:auto"><svg width="${width}" height="${height}" stroke="#8fa4c2" fill="none" stroke-width="1.6"><defs><marker id="arrow" markerWidth="5" markerHeight="6" refX="4" refY="3" orient="auto"><path d="M0 0L4 3L0 6" fill="#8fa4c2"/></marker></defs>${lines}</svg>${cards}</div></div>`
}
function stage(){
 const [name,who]=teams[i],g=w.graphs[i],ready=stageReady(w,i),upstream=available(w,i);
 const headline=(title,tools='')=>head(title,tools,who+' · '+p.name+' / '+w.version);
 if(!g||g.skip)return headline(name,main('chat:plan','开始','Bot'))+box(kv('版本目标',w.goal)+kv('上游输入',baseline(w,i).join(' / ')||'版本 '+w.version)+kv('讨论重点',teams[i][4])+(g?.skip?kv('沿用依据',g.skip):'')+(!upstream?note('上游还未完成，可继续讨论，首次生成 Task DAG 需等待上游。'):'')+row([0,1,4].includes(i)&&upstream?btn('skip',g?.skip?'确认沿用依据':'跳过此流程'):'',!upstream?link('team:'+current(w),'前往'+teams[current(w)][0]):''));
 const complete=done(g),gate=held(g),list=display(g)==='列表',n=g.nodes.filter(t=>t.status==='完成').length;
 let buttons=[main('chat:dag','调整','Bot')];
 if(!ready){if(!upstream)buttons.push(btn('team:'+current(w),'查看上游'))}
 else if(complete)buttons.push(i===4?btn('runtime','运行环境','Activity'):btn('team:'+(i+1),'进入'+teams[i+1][0]));
 else if(i===4&&w.shipped&&w.shipped!==p.active)buttons.push(btn('runtime','查看回退记录','Activity'));
 else if(i===4&&p.fault)buttons.push(btn('runtime','处理运行故障','Activity'));
 else if(gate)buttons.push(btn('task:'+gate.id,'处理 '+gate.id));
 else buttons.push(btn('step',live(g).length?'收取本轮结果':'执行一轮','Play'),btn('auto','自动执行','Play'));
 const stale=i>=2&&w.graphs[2]&&w.graphs[2].base!==p.active&&!w.shipped&&w.graphs[2].output!==p.active;
 if(stale&&ready&&i===2)buttons.push(btn('rebase','重新集成'));
 const binding=i>=3?kv('集成候选',g.candidate||'待集成')+(i===4?kv('验收报告引用',g.acceptance||'等待测试验收')+kv('生产基线',g.base):''):'';
 const blocked=g.needsReview?note('待复核：'+teams[g.needsReview.from][0]+'已调整 · '+g.needsReview.why+'。原图及历史执行均保留；上游完成后通过「调整」中的复核上游输入重新绑定。'):!upstream?note('已预排任务；上游未通过，执行暂时阻断。'):'';
 return headline(name+' · '+(list?'任务列表':'Task DAG'),row(...buttons))+box(binding+blocked+(stale?note('当前生产基线已变化；如需发布，先重新集成。'):'')+
 bar(row(`<progress value="${n}" max="${g.nodes.length}"></progress>`,strong(n+' / '+g.nodes.length+' 完成'),sm(g.needsReview?'待复核':!ready?'等待上游':live(g).length?'执行中 '+live(g).map(t=>t.id).join('、'):gate?gate.id+' · '+gate.status:complete?'已完成':layers(g).length+' 层依赖')),link('info:'+w.id,'版本记录','History'))+
 (list?table(['任务','执行方','完成标准','状态','提交'],layers(g).flat().map(t=>[link('task:'+t.id,t.id+' · '+t.name)+sm(t.parent?'子任务 · '+t.parent:t.file),esc(t.agent),esc(t.check),tag(taskState(w,g,t)),esc(t.sha||'—')])):diagram(g))+
 bar(sm('目标 · '+g.goal),row(i===4?link('runtime','生产环境'):'',link('chat:dag','查看 DAG 对话','MessagesSquare'))),'stage')
}
function proofTable(rows,actual=false){
 return table(actual?['用例 / 检查','输入与步骤','预期','实际回执','状态']:['用例 / 检查','输入与步骤','预期'],rows.map(v=>[strong(v.id)+sm(v.name),esc(v.input),esc(v.expected),...(actual?[esc(v.observed),tag(v.status)]:[])]))
}
function currentRun(t){return !t||t.status==='待执行'?null:t.runs.at(-1)}
function taskEvidence(g,t){
 const r=currentRun(t),cases=r?.verification;
 const base=g.i>=3?kv('候选',g.candidate||'待绑定')+(g.i===4?kv('验收报告',g.acceptance||'待验收')+kv('恢复点',g.restore||g.base):''):'';
 let content='';
 if(t.id==='Q1'||t.id==='Q2')content='<h3>'+ (t.id==='Q1'?'系统测试与数据方案':'业务验收方案')+'</h3>'+kv('环境 / 数据','隔离测试 · 脱敏固定数据 · 不写入生产')+kv('退出条件','全部用例通过；核对候选、测试回执和验收条件')+proofTable(systemCases(w,g))+ (t.id==='Q2'?kv('人工验收判据',g.check):'');
 if(['Q3','QA','O3','O5'].includes(t.id)){
 const planned=t.id==='Q3'||t.id==='QA'?systemCases(w,g):opsCases(w,p,g,t);
 content='<h3>'+({Q3:'系统测试执行记录',QA:'验收依据与测试回执',O3:'预发布与回退演练记录',O5:'切换后健康检查'}[t.id])+'</h3>'+
 kv('环境',r?.environment||(t.id==='QA'?'测试报告复核':t.id==='Q3'?'隔离测试 / Woodpecker':t.id==='O3'?'预发布 staging / Woodpecker':'生产 health / 模拟'))+
 (t.id==='QA'&&g.mode===2?kv('已有测试报告依据',g.notes):cases?.length?kv('回执统计',cases.filter(v=>v.status==='通过').length+' / '+cases.length+' 通过 · '+cases.filter(v=>v.status==='失败').length+' 失败 · '+cases.filter(v=>v.status==='待执行').length+' 未执行')+proofTable(cases,true):note('尚无当前执行回执，以下为待验证计划。')+proofTable(planned))+
 (r?.defect?'<h3>缺陷 '+esc(r.defect.id)+'</h3>'+kv('失败用例',r.defect.case)+kv('复现条件',r.defect.input)+kv('预期',r.defect.expected)+kv('实测',r.defect.actual)+row(link('implTask:'+r.defect.task,'定位实现 '+r.defect.task),btn('return','退回实现修复')):'');
 }
 if(['O1','O2'].includes(t.id))content='<h3>脚本与执行范围</h3>'+kv('目标环境',t.id==='O1'?'staging；未授权前不切生产':'staging 回退演练；生产仅在故障并确认后回退')+kv('配置输入',t.id==='O1'?'CANDIDATE · ENV · HEALTH_URL':'PREVIOUS · REQUEST_ID · HEALTH_URL')+`<pre>${esc(t.body||t.source)}</pre>`+kv('脚本检查',t.evidence||'待执行');
 if(t.id==='OP'){
 const smoke=get(g,'O3');
 content='<h3>发布门禁</h3>'+kv('生产当前制品',p.active)+kv('目标制品',g.candidate)+kv('业务验收',g.acceptance||'待验收')+kv('预发布及回退回执',smoke?.sha?smoke.sha+' · '+smoke.evidence:'待完成')+row(w.graphs[3]?link('openTask:'+w.id+':3:QA','查看验收 Task'):'',link('task:O3','检视预发布记录'))+kv('人工决定',t.approval|| (t.status==='失败'?t.evidence:'尚未确认切换'));
 }
 if(t.approval&&t.id==='QA')content+=kv('人工验收意见',t.approval);
 return base+content
}
function taskResources(g,t){
 const artifacts=t.runs.flatMap((r,n)=>(r.artifacts||[]).map((a,j)=>({...a,attempt:n+1,action:'resource:artifact:'+n+':'+j})));
 const context=currentRun(t)?.context||contextRecords(w,p,g,t);
 return {artifacts,context}
}
function attemptLabel(t,r,n){return '第 '+(n+1)+' 次 · '+formatTime(r.startedAt)+' · '+(r.outcome||'进行中')+(n===t.runs.length-1&&t.status!=='待执行'?' · 当前':' · 历史')}
function detail(){
 const g=w.graphs[i],t=get(g,tid),gate=t.status==='待确认',ready=stageReady(w,i),rs=taskResources(g,t);
 const review=gate&&ready?'<h3>人工确认</h3>'+note(t.id==='OP'?'生产将从 '+p.active+' 切换至 '+g.candidate+'。仅确认后才执行切换。':'请核对候选 '+g.candidate+' 与实际测试记录。')+
 row(...t.deps.map(id=>link('task:'+id,'核查 '+id)))+field('why','确认依据或拒绝原因','','area')+row(main('approve',t.id==='OP'?'确认切换':'验收通过','Check'),btn('reject','拒绝并阻断'),i===3?btn('return','退回实现任务'):''):'';
 const actions=row(main('chat:task','查看对话','MessagesSquare'),isCode(t)?btn('editor','编辑代码','CodeXml'):'',i===2&&t.id==='IT'&&g.output?btn('launch','试运行制品','Play'):'',i===3&&t.status==='失败'&&!currentRun(t)?.defect?btn('return','退回实现任务'):'');
 const groups=(renderRecord)=>t.runs.length?t.runs.map((r,n)=>({r,n})).reverse().map(({r,n},j)=>`<details ${j?'':'open'}><summary>${esc(attemptLabel(t,r,n))}</summary>${renderRecord(r,n)}</details>`).join(''):sm('尚无执行记录。');
 return head(t.id+' · '+t.name,actions,p.name+' / '+w.version+' / '+teams[i][0])+box(bar(row(tag(taskState(w,g,t)),strong(t.agent),sm(t.file)),row(ready&&t.status==='执行中'?btn('fail','演练检查失败'):'',ready&&t.status==='失败'&&!(p.fault&&i===4)?btn('retry','重新执行','RefreshCw'):'',ready&&t.status==='待执行'?btn('runTask','手工执行','Play'):'',link('team:'+i,'返回'+teams[i][0],'ArrowLeft')))+
 (!ready?note('等待上游或复核绑定；可以继续对话，实际执行请求将等待解锁。'):'')+kv('完成标准',t.check)+kv('开始时间',formatTime(currentRun(t)?.startedAt))+kv('完成时间',t.status==='完成'?formatTime(currentRun(t)?.endedAt):'—')+kv('检查回执',t.evidence||'待执行')+(t.manualRequest?kv('手工执行请求',formatTime(t.manualRequest.at)+' · '+t.manualRequest.status):'')+row(sm('直接前置'),...(t.deps.length?t.deps.map(id=>link('task:'+id,id)):[sm('无')]),sm('后继'),...g.nodes.filter(d=>d.deps.includes(t.id)).map(a=>link('task:'+a.id,a.id)))+
 taskEvidence(g,t)+review+(i===4&&p.fault&&w.shipped===p.active?row(main('runtime','处理运行故障','Activity')):'')+
 '<h3>任务上下文</h3>'+table(['类型','内容 / 引用','来源'],[...(t.context||executionContext(w,p,g,t)).map(a=>['文本',esc(a),'任务约束']),...rs.context.map((a,j)=>[esc(a.kind),link('resource:context:'+j,a.name),esc(a.ref)])])+
 '<h3>执行日志</h3>'+groups((r,n)=>table(['日志','内容'],runLogs(r).map((l,j)=>[link('resource:log:'+n+':'+j,l.name),esc(l.body.split('\n').slice(-2).join(' · '))])))+
 '<h3>Git 提交记录</h3>'+groups(r=>r.commits?.length?table(['提交','分支','文件','时间'],r.commits.map(c=>[strong(c.sha)+sm(c.message),esc(c.branch),esc(c.files.join('、')),esc(formatTime(c.at))])):sm('本次没有接纳提交。'))+
 '<h3>产物</h3>'+(rs.artifacts.length?table(['执行次数','类型','产物','引用'],rs.artifacts.slice().reverse().map(a=>[a.attempt,esc(a.kind),link(a.action,a.name),esc(a.sha)])):sm('尚未生成产物。')))
}
function resourcePage(){
 const g=w.graphs[i],t=get(g,tid),r=t.runs[resource.n],rs=taskResources(g,t);
 const item=resource.kind==='context'?rs.context[resource.n]:resource.kind==='log'?runLogs(r)[resource.j]:r.artifacts[resource.j];
 return head(item.name,btn('task:'+tid,'返回 Task','ArrowLeft'),resource.kind==='context'?item.kind:'第 '+(resource.n+1)+' 次执行')+box(kv('类型',item.kind||'执行日志')+(item.ref||item.sha?kv('引用',item.ref||item.sha):'')+`<pre>${esc(item.body)}</pre>`)
}
function outputs(){
 const g=w.archives[index].graph,tasks=g.nodes;
 const arch=()=>row(...(g.mode===2?['交互入口','隔离适配层','应用服务','持久存储']:['交互入口','应用服务','持久存储']).map((a,k)=>row(k?ic('ArrowRight'):'',tag(a))));
 return head(teams[g.i][0]+'历史快照',tag('历史只读'),w.version)+box((g.rule?kv(...g.rule):'')+kv('输入',g.inputs?.join(' / ')||w.id)+kv('验收',g.check||g.skip)+(g.i===3&&g.output?kv('验收意见',get(g,'QA')?.approval||'—'):'')+
 
 tasks.map(t=>`<h3>${esc(t.id+' · '+t.name)} ${sm(t.sha||t.status)}</h3>`+(t.body&&['AR','A2'].includes(t.id)?arch():'')+`<pre>${esc(t.body||'尚未生成')}</pre>`+(!t.body&&currentRun(t)?.log?'<pre>'+esc(currentRun(t).log.join('\n'))+'</pre>':'')).join(''))
}
function editor(){
 const t=get(w.graphs[i],tid);
 return head(t.file,row(btn('task:'+tid,'返回 Task'),btn('chat:code','Chat 修改','Bot'),main('saveCode','保存并重验','Check')),tid+' · '+t.name)+box(note('保存后重新执行当前任务和下游。离线检查仅模拟结果，输入 FAIL 可演练失败。')+`<textarea class="code" id="source" spellcheck="false" >${esc(w.edits[i+':'+tid]??t.source)}</textarea>`+field('why','变更说明'))
}
function runtime(){
 const on=p.running?.version===w.id&&p.running.candidate===p.active,g=w.graphs[4],healthy=on&&p.running.health==='健康'&&!p.fault;
 return head('生产环境',row(btn('team:4','返回运维'),btn('project:'+p.key,'返回项目'),...p.versions.filter(x=>x!==w&&p.running?.version===x.id&&p.running.candidate===p.active).map(x=>link('info:'+x.id,'当前运行版本 '+x.version))),p.name)+box(kv('当前制品',p.active)+kv('运行状态',p.fault?'写入隔离':on&&!healthy?'已切换，待健康检查':'入口正常')+kv('版本候选',w.graphs[2]?.output||'待集成')+kv('验收报告',w.graphs[3]?.output||'待验收')+kv('恢复点',on?p.running.previous:w.previous||g?.base||p.active)+kv('发布记录',on?p.running.candidate:w.shipped||w.releases?.at(-1)?.candidate||'未切换')+(g?.rule?kv(...g.rule):'')+
 (g&&get(g,'O3')?row(link('task:O3','预发布回执'),get(g,'O5')?link('task:O5','健康检查 Task'):''):'')+
 (on?kv('运行指标',p.fault?'错误率 25%（5/20） · 队列 18':healthy?'错误率 0.1% · P95 168ms · 队列 0':'等待健康探针'):'')+
 (on?(p.fault?field('reason','回退原因（选择回退时填写）')+row(btn('probe','查询写入回执'),p.diagnosed?main('recover','恢复并回归'):'',btn('rollback','回退至 '+p.running.previous)):healthy?btn('outage','演练写入超时'):''):'')+
 (on||w.releases?.length?row(link('feedback','从运行记录创建跟进需求','Plus')):'')+table(['时间','动作','制品','说明'],p.events.map(a=>a.map(esc))))
}
