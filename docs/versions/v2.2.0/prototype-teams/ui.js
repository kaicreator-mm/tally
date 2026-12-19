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
 if(!ready)return headline(name)+box(note('上游还没有可用成果。确认上游输出或记录可跳过的原因后再继续。')+main('team:'+current(w),'前往'+teams[current(w)][0]));
 if(!g)return headline(name+'分析')+box(kv('目标',w.goal)+kv('上游成果',baseline(w,i).join(' / ')||'工作项 '+w.id)+kv('预计输出',output)+kv('讨论重点',teams[i][4])+row(main('chat:plan','开始'+name+'分析','Bot'),[0,1,4].includes(i)?btn('skip','跳过此环节'):''));
 if(g.skip)return headline(name+' · 已跳过')+box(kv('沿用依据',g.skip)+row(!sealed(w)?btn('chat:plan','重新分析','Bot'):'',i<4?main('team:'+(i+1),'进入'+teams[i+1][0]):''));
 const complete=done(g),gate=held(g),list=display(g)==='列表',n=g.nodes.filter(t=>t.status==='完成').length;
 let buttons=[];
 if(!sealed(w))buttons.push(btn('chat:dag','维护任务图','Bot'));
 if(complete)buttons.push(btn('result:'+i,'查看成果','FileText'),i===4?main('runtime','运行环境','Activity'):main('team:'+(i+1),'进入'+teams[i+1][0]));
 else if(gate)buttons.push(main('task:'+gate.id,'处理 '+gate.id));
 else buttons.push(btn('step',live(g).length?'收取本轮结果':'执行一轮','Play'),main('auto','自动执行','Play'));
 const stale=i>=2&&w.graphs[2]&&w.graphs[2].base!==p.active&&!sealed(w);
 const description=stale?row(note('当前生产基线已变化，须重新执行集成与下游验证。'),main('rebase','重新集成')):row(...buttons);
 return head(name+' · '+(list?'任务列表':'Task DAG'),description,who+' · '+w.title)+box(
 bar(row(`<progress value="${n}" max="${g.nodes.length}"></progress>`,strong(n+' / '+g.nodes.length+' 完成'),sm(live(g).length?'执行中 '+live(g).map(t=>t.id).join('、'):gate?gate.id+' · '+gate.status:complete?'已交付':layers(g).length+' 层依赖')),row(!sealed(w)?link('chat:plan','重新分析','RefreshCw'):'',link('info:'+w.id,'工作项记录','History')))+
 (list?table(['任务','执行方','完成标准','状态','提交'],layers(g).flat().map(t=>[link('task:'+t.id,t.id+' · '+t.name)+sm(t.parent?'子任务 · '+t.parent:t.file),esc(t.agent),esc(t.check),tag(t.status),esc(t.sha||'—')])):diagram(g))+
 bar(sm((g.output?'成果 · '+g.output:'目标 · '+g.goal)),row(i===4?link('runtime','生产环境'):'',link('history','相关对话','MessagesSquare'))),'stage')
}
function detail(){
 const g=w.graphs[i],t=get(g,tid),gate=t.status==='待确认',editable=!sealed(w);
 const review=gate?note(t.id==='OP'?'生产将从 '+p.active+' 切换至 '+w.graphs[2].output+'。前置回执为 '+w.graphs[3].output:'请核对候选 '+w.graphs[2].output+' 与实际测试记录。')+
 row(...t.deps.map(id=>link('task:'+id,'核查 '+id)),i>0?link('result:'+(i-1),'上游交付物'):'')+field('why','确认依据或拒绝原因','','area')+row(main('approve',t.id==='OP'?'确认切换':'验收通过','Check'),btn('reject','拒绝并阻断'),i===3?btn('return','退回实现任务'):''):'';
 const actions=row(i===3&&t.status==='失败'?btn('return','退回实现任务'):'',editable?btn('chat:task','维护 Task','Bot'):'',isCode(t)?btn('editor',editable?'编辑代码':'查看代码','CodeXml'):'',t.body?main('artifact','查看产物','FileText'):'');
 return head(t.id+' · '+t.name,actions,w.title+' / '+teams[i][0])+box(bar(row(tag(t.status),strong(t.agent),sm(t.file)),row(t.status==='执行中'?btn('fail','演练检查失败'):'',t.status==='失败'?btn('retry','重新执行','RefreshCw'):'',link('team:'+i,'回到'+teams[i][0],'ArrowLeft')))+review+
 kv('完成标准',t.check)+kv('父任务',t.parent||'—')+kv('检查回执',t.evidence||'待执行')+(t.id==='QA'?table(['范围','输入','预期'],testsFor(w,g).map(a=>a.map(esc))):'')+row(sm('直接前置'),...(t.deps.length?t.deps.map(id=>link('task:'+id,id)):[sm('无')]),sm('后继'),...g.nodes.filter(d=>d.deps.includes(t.id)).map(a=>link('task:'+a.id,a.id)))+
 '<h3>执行上下文</h3>'+(t.context||executionContext(w,p,g,t)).map(a=>'<p>'+esc(a)+'</p>').join('')+
 '<h3>执行日志与 Git 提交</h3>'+(t.runs.length?t.runs.slice().reverse().map((r,j)=>`<details ${j?'':'open'}><summary>第 ${t.runs.length-j} 次 · ${esc(r.at)} · ${esc(r.agent)} · ${esc(r.sha||'尚未提交')}</summary>${kv('分支',r.branch)}<pre>${esc(r.log.join('\n'))}</pre>${r.body?`<pre>${esc(r.body)}</pre>`:''}</details>`).join(''):sm('Agent 领取后记录命令、依赖、检查和提交。'))+link('history','查看相关对话'))
}
function outputs(){
 const g=page==='archive'?w.archives[index].graph:w.graphs[i],single=page==='artifact',tasks=single?[get(g,tid)]:g.nodes;
 const arch=()=>row(...(g.mode===2?['交互入口','隔离适配层','应用服务','持久存储']:['交互入口','应用服务','持久存储']).map((a,k)=>row(k?ic('ArrowRight'):'',tag(a))));
 return head(single?tasks[0].file:teams[g.i][0]+'成果',page==='archive'?tag('历史只读'):btn('team:'+g.i,'返回任务','ArrowLeft'),g.output||g.skip||'当前产物')+box((g.rule?kv(...g.rule):'')+kv('输入',g.inputs?.join(' / ')||w.id)+kv('验收',g.check||g.skip)+(g.i===3&&g.output?kv('验收意见',get(g,'QA').approval):'')+
 (page!=='archive'&&g.i===2&&g.output?row(main('launch','试运行制品','Play'),sm('本地样例，不执行外部代码')):'')+
 tasks.map(t=>`<h3>${esc(t.id+' · '+t.name)} ${sm(t.sha||t.status)}</h3>`+(t.body&&['AR','A2'].includes(t.id)?arch():'')+`<pre>${esc(t.body||'尚未生成')}</pre>`).join(''))
}
function editor(){
 const t=get(w.graphs[i],tid);
 return head(t.file,row(btn('task:'+tid,'返回 Task'),!sealed(w)?btn('chat:code','Chat 修改','Bot'):'',!sealed(w)?main('saveCode','保存并重验','Check'):''),tid+' · '+t.name)+box(note('保存后重新执行当前任务和下游。离线检查仅模拟结果，输入 FAIL 可演练失败。')+`<textarea class="code" id="source" spellcheck="false" ${sealed(w)?'readonly':''}>${esc(w.edits[tid]??t.source)}</textarea>`+(!sealed(w)?field('why','变更说明'):''))
}
function runtime(){
 if(w.special==='OPS-087')return operationsDashboard();
 const on=p.active===w.shipped;
 return head('生产环境',row(btn('project:'+p.key,'返回项目'),...p.items.filter(x=>x!==w&&x.shipped===p.active).map(x=>link('info:'+x.id,'当前运行项 '+x.id))),p.name)+box(kv('当前制品',p.active)+kv('运行状态',p.fault?'写入隔离':'入口正常')+kv('当前工作项',w.shipped||'未切换')+(w.graphs[4]?.rule?kv(...w.graphs[4].rule):'')+
 (on&&done(w.graphs[4])?(p.fault?field('reason','回退原因（选择回退时填写）')+row(btn('probe','查询写入回执'),p.diagnosed?main('recover','恢复并回归'):'',btn('rollback','回退至 '+w.previous)):btn('outage','演练写入超时')):'')+
 (w.shipped?row(link('feedback','从运行记录创建跟进需求','Plus')):'')+table(['时间','动作','制品','说明'],p.events.map(a=>a.map(esc))))
}
function testDashboard(){
 const z=testFixtures[0],w=s.projects.flatMap(p=>p.items).find(x=>x.special==='T-314'),g=w.graphs[3];
 return head('系统测试',row(link('team:3','测试方案','ArrowLeft'),btn('case:T-314','T-314 · 恢复与重放'),'加测样例'),'验证 Agent · '+z.candidate)+box(
 kv('项目 / 版本',z.suite+' · '+z.version)+kv('待测候选',z.candidate)+kv('基线快照',z.baseline)+kv('测试目标',z.goal)+
 bar(strong('测试用例'),row(btn('testRun','运行选中用例','Play'),btn('testExport','导出测试报告','Download')))+
 table(['ID','场景 / 输入','预期结果','实测','状态'],z.cases.map((r,j)=>[
 esc(r[0]),esc(r[1]),esc(r[2]),esc(j===3?z.reported:j<3?'符合独立验证结果':'待执行'),tag(r[3])
 ]))+
 box('<h3>失败分析 · '+z.defect+'</h3>'+kv('复现',z.cases[3][1])+kv('预期',z.cases[3][2])+kv('实际',z.reported)+
 row(link('info:ATL-101','来源工作项 '+w.id),link('team:2','分派给实现团队')),'flat')+
 box('<h3>执行日志</h3>'+z.log.map(x=>'<p>'+esc(x)+'</p>').join('')+kv('测试 Agent',z.owner),'flat')
 )}
function operationsDashboard(){
 const z=testFixtures[1],w=s.projects.flatMap(p=>p.items).find(x=>x.special==='OPS-087'),p0=s.projects.find(x=>x.key==='ATL');
 return head('运行环境',row(btn('case:OPS-087','OPS-087 · 预发布观察'),btn('testRun','重跑预发布检查','RefreshCw')),'运维 Agent · '+p0.name)+box(
 kv('稳定版本',z.baseline)+kv('待发布候选',z.candidate)+kv('当前环境','隔离预发布 · us-west-2-staging')+kv('生产入口',p0.active)+
 '<h3>发布门禁</h3>'+table(['检查','输入与操作','观测结果','状态'],z.cases.map(r=>[esc(r[0]),esc(r[1]),esc(r[0]==='OP-04'?'错误率 0.2% · 队列 18 → 7':r[0]==='OP-05'?'切换尚未授权，稳定版仍在线':r[2]),tag(r[3])]))+
 box('<h3>当前观测</h3>'+kv('运行时间','6 / 10 分钟')+kv('写入错误率','0.2% · 门限 < 0.5%')+kv('队列深度','18 → 7 · 持续下降')+kv('密钥检查','挂载成功 · 未读取或展示秘密')+
 (z.log.map(x=>'<p>'+esc(x)+'</p>').join(''))+row(btn('testRun','继续观察 4 分钟','Play'),field('reason','回退演练依据'),btn('rollback','演练回退','RotateCcw')),'flat')+
 box('<h3>运维记录</h3>'+kv('候选来源',w.id+' · 实现与测试结果已绑定')+kv('回退目标',z.baseline)+kv('回退验证',z.cases[4][1]+' · '+z.cases[5][2]),'flat')
 )}
