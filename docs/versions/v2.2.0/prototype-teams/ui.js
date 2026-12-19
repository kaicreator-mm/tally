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
function home(){
 const items=s.projects.flatMap(o=>o.items.map(x=>{
 const j=current(x),y=x.graphs[j],t=y&&!y.skip&&held(y);
 return [link('pick:'+x.id,x.title)+sm(o.name+' · '+x.id+' / '+x.version),teams[j][0],tag(!y?'待分析':done(y)?'已完成':t?t.status:live(y).length?'执行中':'待执行'),esc(t?t.name:y?done(y)?y.output||y.skip:live(y).map(t=>t.id).join('、')||'可启动下一轮':teams[j][3]==='FileText'?'澄清目标':teams[j][4]),link('pick:'+x.id,t?'处理 '+t.id:y?'打开'+teams[j][0]:'分析'+teams[j][0],'ArrowRight')]
 }));
 return head(tr('我的工作台','My work'),main('new','新建工作项','Plus'),'按工作项定位下一步。需要确认时，Agent 会在对应任务停下。')+box(table(['工作项 / 项目','当前环节','状态','下一步','操作'],items),'flat')
}
function projects(){
 return head(tr('项目','Projects'),main('create','新建项目','Plus'))+box(table(['项目','工作项','生产环境','GitHub 仓库','操作'],s.projects.map(o=>[link('project:'+o.key,o.name)+sm(o.key==='SDK'?'SDK 维护项目':o.key),o.items.length,esc(o.active),esc(o.git[0]),link('project:'+o.key,'进入项目','ArrowRight')])),'flat')
}
function projectPage(){
 return head(p.name,main('new','新建工作项','Plus'),p.git[0]+' · 当前运行 '+p.active)+box(table(['工作项','目标版本','验收条件','当前环节','操作'],p.items.map(x=>[link('pick:'+x.id,x.title)+sm(x.id),esc(x.version),esc(x.check),teams[current(x)][0],link('info:'+x.id,'查看记录')])),'flat')
}
function newPage(){
 const creating=page==='create';
 return head(creating?'新建项目':'新建工作项')+box((creating?field('projectName','项目名称'):kv('归属项目',p.name))+field('version','目标版本',creating?'v1.0.0':p.ver)+field('title','工作项标题')+field('goal','初始目标或问题线索',feedback?'跟进 '+w.id+' / '+w.shipped+' · '+p.events[0]?.[3]:'','area')+main('make','保存并开始需求分析','Bot'),'form')
}
function info(){
 return head(w.title,row(btn('history','相关对话','MessagesSquare'),btn('export','导出证据','Download')),w.id+' · '+w.version)+box(kv('初始目标',w.initial||w.goal)+kv('确认目标',w.goal)+kv('验收条件',w.check)+(w.from?link('info:'+w.from,'来自 '+w.from):'')+
 table(['团队','阶段成果','记录'],teams.map(([label,who],k)=>[link('team:'+k,label+' · '+who),esc(w.graphs[k]?.output||w.graphs[k]?.skip||'尚未交付'),w.graphs[k]?link('result:'+k,'查看内容'):'—']))+
 '<h3>变更记录</h3>'+w.changes.map(a=>kv(a[0],a.slice(1).join(' · '))).join('')+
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
 cards+=`<button class="node ${t.status==='执行中'?'busy':t.status==='完成'?'passed':''}" style="left:${(x-103)/width*100}%;top:${y}px" data-a="task:${t.id}">${bar(strong(t.id),tag(t.status))}<b>${esc(t.name)}</b>${sm(t.agent+' · '+(t.deps.length?'前置 '+t.deps.join(', '):'起点'))}</button>`
 }
 return `<div class="scroll graph"><div style="position:relative;width:${width}px;height:${height}px;margin:auto"><svg width="${width}" height="${height}" stroke="#8fa4c2" fill="none" stroke-width="1.6"><defs><marker id="arrow" markerWidth="5" markerHeight="6" refX="4" refY="3" orient="auto"><path d="M0 0L4 3L0 6" fill="#8fa4c2"/></marker></defs>${lines}</svg>${cards}</div></div>`
}
function stage(){
 const [name,who,output]=teams[i],g=w.graphs[i],ready=available(w,i);
 const headline=title=>head(title,link('info:'+w.id,'工作项记录','History'),who+' · '+w.title);
 if(!ready&&!g)return headline(name)+box(note('上游还没有可用成果。确认上游输出或记录可跳过的原因后再继续。')+row(main('team:'+current(w),'前往'+teams[current(w)][0]),p.key==='ATL'&&i>=3?btn('walk:'+i,'打开 ATL-101 完整演示'):''));
 if(!g)return headline(name+'分析')+box(kv('目标',w.goal)+kv('上游成果',baseline(w,i).join(' / ')||'工作项 '+w.id)+kv('预计输出',output)+kv('讨论重点',teams[i][4])+row(main('chat:plan','开始'+name+'分析','Bot'),[0,1,4].includes(i)?btn('skip','跳过此环节'):''));
 if(g.skip)return headline(name+' · 已跳过')+box(kv('沿用依据',g.skip)+row(!sealed(w)?btn('chat:plan','重新分析','Bot'):'',i<4?main('team:'+(i+1),'进入'+teams[i+1][0]):''));
 const complete=done(g),gate=held(g),list=display(g)==='列表',n=g.nodes.filter(t=>t.status==='完成').length;
 let buttons=[];
 const editable=ready&&!sealed(w);
 if(editable)buttons.push(btn('chat:dag','维护任务图','Bot'));
 if(i>=3&&g.nodes.some(t=>t.runs.length))buttons.push(btn('result:'+i,complete?'查看成果':'查看当前记录','FileText'));
 if(complete){
 if(i===3&&editable)buttons.push(btn('retest','重新验证','RefreshCw'));
 if(i<3)buttons.push(btn('result:'+i,'查看成果','FileText'));
 buttons.push(i===4?main('runtime','运行环境','Activity'):main('team:'+(i+1),'进入'+teams[i+1][0]));
 }else if(i===4&&w.shipped&&w.shipped!==p.active)buttons.push(main('runtime','查看回退记录','Activity'));
 else if(i===4&&p.fault)buttons.push(main('runtime','处理运行故障','Activity'));
 else if(!ready)buttons.push(main('team:'+current(w),'查看前置'+teams[current(w)][0]));
 else if(gate)buttons.push(main('task:'+gate.id,'处理 '+gate.id));
 else buttons.push(btn('step',live(g).length?'收取本轮结果':'执行一轮','Play'),main('auto','自动执行','Play'));
 const stale=i>=2&&w.graphs[2]&&w.graphs[2].base!==p.active&&!sealed(w);
 const description=stale?row(note('当前生产基线已变化，须重新执行集成与下游验证。'),main('rebase','重新集成')):row(...buttons);
 const binding=i>=3?kv('集成候选',g.candidate||'待集成')+(i===4?kv('验收交付',g.acceptance||'等待测试验收')+kv('生产基线 / 恢复点',g.base):kv('测试出口',g.output||'等待验收')):'';
 return head(name+' · '+(list?'任务列表':'Task DAG'),description,who+' · '+w.title)+box(
 binding+(!ready?note('已预排任务；上游未通过，仅可查看。验收完成后绑定报告并解锁执行。'):'')+
 bar(row(`<progress value="${n}" max="${g.nodes.length}"></progress>`,strong(n+' / '+g.nodes.length+' 完成'),sm(live(g).length?'执行中 '+live(g).map(t=>t.id).join('、'):gate?gate.id+' · '+gate.status:complete?'已交付':!ready?'等待上游':layers(g).length+' 层依赖')),row(editable?link('chat:plan','重新分析','RefreshCw'):'',link('info:'+w.id,'工作项记录','History')))+
 (list?table(['任务','执行方','完成标准','状态','提交'],layers(g).flat().map(t=>[link('task:'+t.id,t.id+' · '+t.name)+sm(t.parent?'子任务 · '+t.parent:t.file),esc(t.agent),esc(t.check),tag(t.status),esc(t.sha||'—')])):diagram(g))+
 bar(sm((g.output?'成果 · '+g.output:'目标 · '+g.goal)),row(i===4?link('runtime','生产环境'):'',link('history','相关对话','MessagesSquare'))),'stage')
}
function proofTable(rows,actual=false){
 return table(actual?['用例 / 检查','输入与步骤','预期','实际回执','状态']:['用例 / 检查','输入与步骤','预期'],rows.map(v=>[strong(v.id)+sm(v.name),esc(v.input),esc(v.expected),...(actual?[esc(v.observed),tag(v.status)]:[])]))
}
function currentRun(t){return !t||t.status==='待执行'?null:t.runs.at(-1)}
function taskEvidence(g,t){
 const r=currentRun(t),cases=r?.verification;
 const base=g.i>=3?kv('候选',g.candidate||'待绑定')+(g.i===4?kv('验收报告',g.acceptance||'待验收')+kv('恢复点',g.base):''):'';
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
 content='<h3>发布门禁</h3>'+kv('生产当前制品',p.active)+kv('目标制品',g.candidate)+kv('业务验收',g.acceptance||'待验收')+kv('预发布及回退回执',smoke?.sha?smoke.sha+' · '+smoke.evidence:'待完成')+row(w.graphs[3]?link('result:3','查看验收交付'):'',link('task:O3','检视预发布记录'))+kv('人工决定',t.approval|| (t.status==='失败'?t.evidence:'尚未确认切换'));
 }
 if(t.approval&&t.id==='QA')content+=kv('人工验收意见',t.approval);
 return base+content
}
function detail(){
 const g=w.graphs[i],t=get(g,tid),gate=t.status==='待确认',ready=available(w,i),editable=ready&&!sealed(w);
 const review=gate&&ready?'<h3>人工确认</h3>'+note(t.id==='OP'?'生产将从 '+p.active+' 切换至 '+g.candidate+'。仅确认后才执行切换。':'请核对候选 '+g.candidate+' 与实际测试记录。')+
 row(...t.deps.map(id=>link('task:'+id,'核查 '+id)),i>0?link('result:'+(i-1),'上游交付物'):'')+field('why','确认依据或拒绝原因','','area')+row(main('approve',t.id==='OP'?'确认切换':'验收通过','Check'),btn('reject','拒绝并阻断'),i===3?btn('return','退回实现任务'):''):'';
 const actions=row(i===3&&t.status==='失败'&&!currentRun(t)?.defect?btn('return','退回实现任务'):'',editable?btn('chat:task','维护 Task','Bot'):'',isCode(t)?btn('editor',editable?'编辑代码':'查看代码','CodeXml'):'',t.body?main('artifact','查看产物','FileText'):'');
 return head(t.id+' · '+t.name,actions,w.title+' / '+teams[i][0])+box(bar(row(tag(t.status),strong(t.agent),sm(t.file)),row(ready&&t.status==='执行中'?btn('fail','演练检查失败'):'',ready&&t.status==='失败'&&!(p.fault&&i===4)?btn('retry','重新执行','RefreshCw'):'',link('team:'+i,'回到'+teams[i][0],'ArrowLeft')))+
 (!ready?note('上游尚未完成验收，仅可查看计划。'):'')+kv('完成标准',t.check)+kv('父任务',t.parent||'—')+kv('检查回执',t.evidence||'待执行')+row(sm('直接前置'),...(t.deps.length?t.deps.map(id=>link('task:'+id,id)):[sm('无')]),sm('后继'),...g.nodes.filter(d=>d.deps.includes(t.id)).map(a=>link('task:'+a.id,a.id)))+
 taskEvidence(g,t)+review+(i===4&&p.fault&&w.shipped===p.active?row(main('runtime','处理运行故障','Activity')):'')+
 '<h3>执行上下文</h3>'+(t.context||executionContext(w,p,g,t)).map(a=>'<p>'+esc(a)+'</p>').join('')+
 '<h3>执行日志与 Git 提交</h3>'+(t.runs.length?t.runs.slice().reverse().map((r,j)=>`<details ${j?'':'open'}><summary>第 ${t.runs.length-j} 次 · ${j||t.status==='待执行'?'历史尝试 · ':''}${esc(r.at)} · ${esc(r.agent)} · ${esc(r.sha||'尚未提交')}</summary>${kv('分支',r.branch)}<pre>${esc(r.log.join('\n'))}</pre>${r.body?`<pre>${esc(r.body)}</pre>`:''}</details>`).join(''):sm('Agent 领取后记录命令、依赖、检查和提交。'))+link('history','查看相关对话'))
}
function outputs(){
 const g=page==='archive'?w.archives[index].graph:w.graphs[i],single=page==='artifact',tasks=single?[get(g,tid)]:g.nodes;
 const arch=()=>row(...(g.mode===2?['交互入口','隔离适配层','应用服务','持久存储']:['交互入口','应用服务','持久存储']).map((a,k)=>row(k?ic('ArrowRight'):'',tag(a))));
 return head(single?tasks[0].file:teams[g.i][0]+'成果',page==='archive'?tag('历史只读'):btn('team:'+g.i,'返回任务','ArrowLeft'),g.output||g.skip||'当前产物（未完成）')+box((g.rule?kv(...g.rule):'')+kv('输入',g.inputs?.join(' / ')||w.id)+kv('验收',g.check||g.skip)+(g.i===3&&g.output?kv('验收意见',get(g,'QA')?.approval||'—'):'')+
 (page!=='archive'&&g.i===2&&g.output?row(main('launch','试运行制品','Play'),sm('本地样例，不执行外部代码')):'')+
 tasks.map(t=>`<h3>${esc(t.id+' · '+t.name)} ${sm(t.sha||t.status)}</h3>`+(t.body&&['AR','A2'].includes(t.id)?arch():'')+`<pre>${esc(t.body||'尚未生成')}</pre>`+(!t.body&&currentRun(t)?.log?'<pre>'+esc(currentRun(t).log.join('\n'))+'</pre>':'')).join(''))
}
function editor(){
 const t=get(w.graphs[i],tid);
 return head(t.file,row(btn('task:'+tid,'返回 Task'),available(w,i)&&!sealed(w)?btn('chat:code','Chat 修改','Bot'):'',available(w,i)&&!sealed(w)?main('saveCode','保存并重验','Check'):''),tid+' · '+t.name)+box(note('保存后重新执行当前任务和下游。离线检查仅模拟结果，输入 FAIL 可演练失败。')+`<textarea class="code" id="source" spellcheck="false" ${sealed(w)||!available(w,i)?'readonly':''}>${esc(w.edits[tid]??t.source)}</textarea>`+(available(w,i)&&!sealed(w)?field('why','变更说明'):''))
}
function runtime(){
 const on=p.active===w.shipped,g=w.graphs[4],healthy=on&&done(g)&&!p.fault;
 return head('生产环境',row(btn('team:4','返回运维'),btn('project:'+p.key,'返回项目'),...p.items.filter(x=>x!==w&&x.shipped===p.active).map(x=>link('info:'+x.id,'当前运行项 '+x.id))),p.name)+box(kv('当前制品',p.active)+kv('运行状态',p.fault?'写入隔离':on&&!healthy?'已切换，待健康检查':'入口正常')+kv('工作项候选',w.graphs[2]?.output||'待集成')+kv('验收报告',w.graphs[3]?.output||'待验收')+kv('恢复点',w.previous||g?.base||p.active)+kv('发布记录',w.shipped||'未切换')+(g?.rule?kv(...g.rule):'')+
 (g&&get(g,'O3')?row(link('task:O3','预发布回执'),get(g,'O5')?link('task:O5','健康检查 Task'):''):'')+
 (on?kv('运行指标',p.fault?'错误率 25%（5/20） · 队列 18':healthy?'错误率 0.1% · P95 168ms · 队列 0':'等待健康探针'):'')+
 (on?(p.fault?field('reason','回退原因（选择回退时填写）')+row(btn('probe','查询写入回执'),p.diagnosed?main('recover','恢复并回归'):'',btn('rollback','回退至 '+w.previous)):healthy?btn('outage','演练写入超时'):''):'')+
 (w.shipped?row(link('feedback','从运行记录创建跟进需求','Plus')):'')+table(['时间','动作','制品','说明'],p.events.map(a=>a.map(esc))))
}
