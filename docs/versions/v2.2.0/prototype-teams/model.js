const clone=x=>JSON.parse(JSON.stringify(x)),now=()=>new Date().toLocaleString('zh-CN',{hour12:false});
const iso=()=>new Date().toISOString();
const get=(g,id)=>g?.nodes.find(t=>t.id===id);
const agentList=s=>s.agents.filter(r=>r[3]==='启用'&&s.models.some(m=>m[0]===r[2]&&m[3]==='启用')).map(r=>r[0]);
function project(name,key,ver){
 return {name,key,ver,versions:[],git:['team/'+key.toLowerCase(),'main','git','gh','未认证'],active:key+'-stable',running:null,events:[],locks:libs.map(x=>x[1])}
}
function createVersion(p,title,goal,check,kind='',version=p.ver){
 if(p.versions.some(x=>x.version===version))throw Error('该项目已存在版本 '+version);
 const x={id:p.key+'-'+(101+p.versions.length),title,initial:goal,goal,check,case:kind,domain:kind==='PO',key:p.key,version,graphs:[null,null,null,null,null],archives:[],changes:[],releases:[],dialogs:[],edits:{},rev:0};
 p.versions.unshift(x);return x
}
function node(id,deps,name,file,check,agent){
 return {id,deps:deps?deps.split(' '):[],name,file,check,agent,status:'待执行',runs:[],source:'',body:'',notes:[]}
}
function layers(g){
 const seen=new Set(),arr=[];
 while(seen.size<g.nodes.length){
 const ready=g.nodes.filter(t=>!seen.has(t.id)&&t.deps.every(k=>seen.has(k)));
 if(!ready.length)break;
 arr.push(ready);ready.forEach(t=>seen.add(t.id))
 }
 return arr
}
function display(g){return layers(g).some(l=>l.length>1)?'DAG':'列表'}
function impacted(g,id){
 const set=new Set([id]);
 for(const t of layers(g).flat())if(t.deps.some(a=>set.has(a)))set.add(t.id);
 return [...set]
}
const done=g=>!!g&&!g.needsReview&&(!!g.skip||g.nodes.length>0&&g.nodes.every(t=>t.status==='完成'));
const available=(w,i)=>w.graphs.slice(0,i).every(done);
const current=w=>{const n=w.graphs.findIndex(g=>!done(g));return n<0?4:n};
const sealed=w=>!!w.shipped;
const stageReady=(w,i)=>available(w,i)&&!w.graphs[i]?.needsReview;
const taskState=(w,g,t)=>g.needsReview?'待复核':!available(w,g.i)?'待上游':t.status;
const held=g=>g.nodes.find(t=>['待确认','失败'].includes(t.status));
function checkGraph(g){
 if(g.nodes.some(t=>t.parent&&!get(g,t.parent)))return '子任务没有有效的父任务。';
 if(!g.nodes.length)return '至少保留一项任务。';
 const all=g.nodes.map(t=>t.id);
 if(new Set(all).size!==all.length||layers(g).flat().length!==all.length)return '依赖成环或引用不存在的任务。';
 if(new Set(g.nodes.map(t=>t.file)).size!==all.length)return '产物路径冲突。';
 const end=['PR','AR','IT','QA',g.mode===1?null:'O5'][g.i];
 if(end&&(!all.includes(end)||all.some(id=>!impacted(g,id).includes(end))))return '所有工作都必须汇入 '+end+'，请检查前置和后继。';
 if(g.i===3&&g.mode!==2&&['Q1','Q2','Q3'].some(id=>!all.includes(id)))return '测试方案、验收方案和系统测试必须保留。';
 if(g.nodes.some(t=>t.parent&&!impacted(g,t.id).includes(t.parent)))return '子任务应在父任务交付前完成。';
 if(g.i===2&&all.length<2)return '集成测试前至少保留一个实现任务。';
 if(g.i===4&&end&&(!all.includes('OP')||!all.includes('O3')||!impacted(g,'O3').includes('OP')||g.nodes.some(t=>!['O5','OP'].includes(t.id)&&!impacted(g,t.id).includes('OP'))||get(g,'O5').deps.join()!=='OP'))return '生产切换前必须完成全部准备和冒烟，切换后只允许健康检查。';
 return ''
}
function baseline(w,i){return w.graphs.slice(0,i).map((g,j)=>teams[j][0]+' · '+(g?.skip?'沿用 '+g.skip:g?.output||'未交付'))}
function graph(w,p,i,d){
 const g={i,goal:d.goal,check:d.check,mode:+d.mode,notes:d.notes||'',nodes:[],base:p.active,inputs:baseline(w,i),seq:0,edition:1,events:[]};
 g.rule=decisionOf(w,i,d);g.nodes=rowsFor(w,i,{...d,mode:g.mode});
 if(i>=3)g.candidate=w.graphs[2]?.output||'';
 if(i===4){g.acceptance=w.graphs[3]?.output||'';g.restore=p.active}
 for(const t of g.nodes)if(isCode(t))t.initialSource=t.source=scaffold(w,t);
 return g
}
const isCode=t=>/\.(ts|sh|js|tsx)$/.test(t.file);
// A revision never removes the later graph. Preserve old attempts and input refs;
 // downstream dispatch waits for explicit rebinding, not a destructive regeneration.
function replace(w,i,g,why,p){
 const old=w.graphs[i];
 if(w.shipped){
 if(p?.fault)throw Error('先处置生产故障，再修订当前版本。');
 w.changes.unshift([now(),'发布历史','原发布 '+w.shipped+' 保持不变；开始版本内修订']);
 w.shipped='';
 if(i===2&&p)g.base=p.active;
 if(i===4&&!g.skip){rework(g,g.nodes.map(t=>t.id));if(p){g.base=p.active;g.restore=w.previous||p.active}}
 }
 if(old)w.archives.push({at:now(),why,graph:clone(old)});
 w.graphs[i]=g;
 for(let j=i+1;j<5;j++){
 const prior=w.graphs[j];if(!prior)continue;
 w.archives.push({at:now(),why,graph:clone(prior)});
 const next=clone(prior);
 if(!next.skip)rework(next,next.nodes.map(t=>t.id));
 next.needsReview={from:i,why,at:now(),previous:prior.inputs||baseline(w,j)};
 next.output='';w.graphs[j]=next;
 }
 w.rev++;w.changes.unshift([now(),teams[i][0],why]);
 if(i===0&&!g.skip){w.goal=g.goal;w.check=g.check;w.domain=g.mode===2}
}
function rebind(w,p,g){
 if(!available(w,g.i))throw Error('先完成上游，再复核此 DAG 的输入。');
 g.inputs=baseline(w,g.i);
 if(g.i===2||g.i===4)g.base=p.active;
 if(g.i>=3)g.candidate=w.graphs[2]?.output||'';
 if(g.i===4){g.acceptance=w.graphs[3]?.output||'';g.restore=g.candidate===p.active?w.previous||p.active:p.active;}
 delete g.needsReview;return g
}
function resetTask(t){
 t.context=null;t.approval='';if(t.manualRequest&&t.manualRequest.status!=='待执行')t.manualRequest.status='历史执行已失效';const r=t.runs.at(-1);
 if(r&&['执行中','待确认'].includes(t.status)){r.log.push('变更中止，未接受');r.endedAt=iso();r.outcome='中止'}
 t.status='待执行';t.sha='';t.body='';t.evidence=''
}
function planEdit(w,g,d){
 const x=clone(g),a=d.action,t=get(x,d.target),changed=new Set();
 if(a==='复核上游输入'){x.affected=x.nodes.map(t=>t.id);return x}
 if(!t)throw Error('请选择任务');
 const mark=id=>impacted(x,id).forEach(k=>changed.add(k));
 if(a==='删除任务'){
 if(['IT','PR','AR','QA','OP','O5','O3'].includes(t.id))throw Error('不可删除必要的交付节点。');
 mark(t.id);x.nodes=x.nodes.filter(v=>v!==t);for(const v of x.nodes)if(v.parent===t.id)delete v.parent;
 for(const v of x.nodes)if(v.deps.includes(t.id))v.deps=[...new Set(v.deps.filter(k=>k!==t.id).concat(t.deps))]
 }else if(['调整前置','调整顺序'].includes(a)){
 mark(t.id);
 if(a==='调整前置')t.deps=[...new Set(d.deps)];
 else{
 const b=get(x,d.other);if(!b||b===t)throw Error('请选择不同的任务');
 mark(b.id);
 const order=layers(x).flat().filter(v=>v!==t);order.splice(order.indexOf(b),0,t);
 for(const [n,v] of order.entries()){
 const next=n?[order[n-1].id]:[];
 if(v.deps.join()!==next.join())mark(v.id);
 v.deps=next
 }
 }
 }else{
 if(!d.name||!d.check)throw Error('请填写任务名和完成标准');
 const id='N'+(++x.seq),sub=a==='拆分子任务',after=a==='添加后继';
 const file=({2:'src/',4:'ops/'})[x.i]||'docs/';
 const v=node(id,after?t.id:t.deps.join(' '),d.name,file+x.i+'-'+id+(['.md','.md','.ts','.md','.sh'][x.i]),d.check,d.agent);
 if(sub)v.parent=t.id;
 if(isCode(v))v.initialSource=v.source=scaffold(w,v);
 if(after){
 for(const n of x.nodes)if(n.deps.includes(t.id)){mark(n.id);n.deps=n.deps.map(key=>key===t.id?id:key)}
 }else{
 mark(t.id);t.deps=sub?[...t.deps,id]:[id]
 }
 x.nodes.push(v);changed.add(id)
 }
 const error=checkGraph(x);if(error)throw Error(error);
 for(let id of [...changed])if(get(x,id))impacted(x,id).forEach(k=>changed.add(k));
 return rework(x,[...changed])
}
function rework(x,ids){
 for(const t of x.nodes)if(ids.includes(t.id))resetTask(t);
 x.output='';x.edition++;x.affected=ids;return x
}
function taskEdit(g,d){
 const x=clone(g),t=get(x,d.target);
 if(!t||!d.reason)throw Error('请补充变更依据。');
 if(d.code!=null){if(!d.code.trim()||d.code===t.source)throw Error('请提交有效的内容变更。');t.source=d.code;t.author=d.author||'Chat';t.patch=d.reason}
 else{
 if(!d.check||!d.name)throw Error('请填写任务和完成标准。');
 t.name=d.name;t.check=d.check;if(t.agent!=='Woodpecker')t.agent=d.agent;
 if(isCode(t)){
 if(d.action==='重新实现')t.source=t.initialSource||t.source;
 t.source='// '+d.action+' · '+d.reason.replace(/\n/g,' ')+'\n'+t.source
 }
 }
 t.notes.push(d.action+' · '+d.reason);
 return rework(x,impacted(x,t.id))
}
function executionContext(w,p,g,t){
 const k=Math.max(0,['ATL','RLY','PO','SDK'].indexOf(w.case));
 return [g.goal,g.check,g.rule.join(' · '),g.notes,...w.graphs.slice(0,g.i).flatMap(k=>k?.rule?[k.rule.join(' · '),k.check,k.notes]:[]),...g.inputs,teams[g.i][5],w.case==='ATL'?teams[g.i][6]:w.goal,libs[k][0]+' @'+p.locks[k]+' · '+libs[k][3],p.git[0]+' / '+p.git[1],...t.notes].filter(Boolean)
}
function contextRecords(w,p,g,t){
 const files=t.deps.map(id=>get(g,id)).filter(Boolean).map(n=>({kind:'文件',name:n.file,body:n.body||n.check,ref:n.sha||'待生成'}));
 if(g.i>0){for(const prev of w.graphs.slice(0,g.i))if(prev&&!prev.skip){const n=prev.nodes.at(-1);if(n)files.push({kind:'文件',name:n.file,body:n.body||n.check,ref:n.sha||'待生成'})}}
 return [...files,{kind:'链接',name:'项目仓库',body:'https://github.com/'+p.git[0]+'/tree/'+p.git[1],ref:'模拟仓库链接'},{kind:'链接',name:'工程知识与案例',body:'knowledge://'+teams[g.i][0]+'/'+w.case,ref:'本地知识索引（模拟）'}]
}
function runLogs(r){
 return [{name:'Agent 执行日志',body:r.log.filter(x=>!x.startsWith('git commit')).join('\n')},
 {name:'检查日志 / CI',body:(r.verification?.map(v=>v.id+' · '+v.status+' · '+v.observed)||r.tests||r.log.filter(x=>/检查|校验|PASS|失败/.test(x))).join('\n')||'等待检查'}]
}
function runOne(w,p,g,c,id){
 const t=get(g,id);if(!t)return '任务不存在';
 t.manualRequest={at:iso(),status:'待执行'};
 if(!stageReady(w,g.i)||!t.deps.every(d=>get(g,d)?.status==='完成'))return '等待上游、依赖或复核';
 if(t.status!=='执行中'&&live(g).length>=+c.limit)return '等待可用执行槽位';
 advance(w,p,g,c,true,false,id);
 t.manualRequest.status=t.status;return t.status
}
function artifact(w,p,g,t){
 const intro=[t.name,'项目版本  '+w.key+' / '+w.version,'目标  '+g.goal,'判据  '+t.check,'验收  '+g.check,g.rule.join(' · '),g.notes,...t.notes,...g.inputs].filter(Boolean);
 const input=t.deps.map(id=>get(g,id)).map(k=>k.file+' @'+k.sha+' · '+k.check);
 const specific={
 PR:['核心流程  '+w.goal,'异常  身份无效时拒绝写入，重试需核对上次结果。','验收条件  '+g.check],
 PB:['sources/S3.yaml  '+g.rule[1],'rules/R17.yaml  '+g.goal,'scenarios/C8.yaml  '+g.check,'assurance/SAP.yaml  业务判断与界面回读是否一致？','DIS / ECP  契约与反例约束后续任务，宿主持有写入权。'],
 AR:['入口 → 应用服务 → 数据存储','写入在服务端统一授权。客户端只读回执，重试沿用请求标识。','验收映射  '+g.check],
 IT:['集成检查  模块契约通过 · 入口可启动 · 数据回读通过','制品  dist/'+w.id+'.tgz','启动演练  npm run start'],
 Q1:['候选  '+g.candidate,'范围  当前已集成制品、公开接口及隔离测试环境','退出条件  无失败、无未执行用例；验收人核对候选与报告。',...systemCases(w,g).map(v=>v.id+' '+v.name+' · '+v.input+' → '+v.expected)],
 Q2:['验收对象  '+g.candidate,'业务判据  '+g.check,'业务验收人核对逐项系统测试，明确确认或退回实现。'],
 Q3:receiptLines(t),
 QA:['验收候选  '+g.candidate,'测试依据  '+(get(g,'Q3')?.sha||g.notes),'验收判据  '+g.check,'验收意见  '+(t.approval||'待人工确认'),...receiptLines(t)],
 O3:['隔离预发布环境 staging','恢复点  '+(g.restore||g.base),...receiptLines(t)],
 OP:['切换依据  '+t.approval,'目标  '+g.candidate,'验收报告  '+g.acceptance,'原生产  '+g.base,'恢复点  '+(g.restore||g.base)],
 O5:['生产运行记录  '+p.active,...receiptLines(t)]
 };
 return [...intro,...(specific[t.id]||[]),...input].join('\n')
}
function receiptLines(t){
 const r=t.runs.at(-1);
 return (r?.verification||[]).map(v=>v.id+' · '+v.name+' · '+v.status+' · 预期 '+v.expected+' · 实测 '+v.observed)
}
function hash(s){let v=5381;for(const c of s)v=(Math.imul(v,33)^c.charCodeAt(0))>>>0;return v.toString(16).padStart(8,'0')}
function live(g){return g.nodes.filter(t=>t.status==='执行中')}
function advance(w,p,g,c,auto=false,fail=false,only=''){
 if(!g||done(g)||(!only&&held(g))||w.graphs[g.i]!==g||!stageReady(w,g.i))return;
 if(only&&!get(g,only))return;
 const running=()=>live(g).filter(t=>!only||t.id===only);
 if(g.i===3&&g.candidate!==w.graphs[2].output)throw Error('测试计划需绑定当前集成候选。');
 if(g.i===4){
 if(!g.acceptance&&!g.nodes.some(t=>t.runs.length)){g.acceptance=w.graphs[3].output;g.inputs=baseline(w,4)}
 if(g.candidate!==w.graphs[2].output||g.acceptance!==w.graphs[3].output)throw Error('运维计划需绑定当前候选与验收报告。');
 }
 if(g.i===4&&w.shipped&&w.shipped!==p.active)throw Error('候选已回退；通过同一版本的调整会话发起新一轮修订。');
 if(g.i>=2&&w.graphs[2].base!==p.active&&!w.shipped&&w.graphs[2].output!==p.active)throw Error('生产基线已经改变，请从实现重新集成。');
 if(p.fault&&g.i===4)throw Error('项目写入已隔离，请先处置故障。');
 for(let round=0;round<200;round++){
 if(running().length){
 for(const t of running()){
 const r=t.runs.at(-1);
 const knownDefect=g.i===3&&t.id==='Q3'&&w.demoDefect&&get(w.graphs[2],w.demoDefect.task)?.sha===w.demoDefect.source;
 const failed=!!(fail===t.id||/\bFAIL\b/.test(t.source)||knownDefect);
 if(t.id==='Q3'||['O3','O5'].includes(t.id)){
 const cases=t.id==='Q3'?systemCases(w,g):opsCases(w,p,g,t),bad=knownDefect?3:Math.min(1,cases.length-1);
 r.candidate=g.candidate;r.environment=t.id==='Q3'?'隔离测试 / Woodpecker':t.id==='O3'?'预发布 staging / Woodpecker':'生产 health / 模拟';
 r.verification=cases.map((v,n)=>({...v,status:failed?(n<bad?'通过':n===bad?'失败':'待执行'):'通过',observed:failed&&n>=bad?(n===bad?(knownDefect?'写入第 601 行后权限缓存仍有效，临时流已隔离':'故障注入后实际回执不符合判据'):'—'):v.actual}));
 r.log.push(...r.verification.map(v=>v.id+' '+v.status+' · '+v.observed));
 const badCase=r.verification.find(v=>v.status==='失败');
 if(badCase&&t.id==='Q3')r.defect={id:knownDefect?w.demoDefect.id:'BUG-'+hash(w.id+g.edition+r.at).slice(0,5),task:badCase.task,case:badCase.id,input:badCase.input,expected:badCase.expected,actual:badCase.observed,candidate:g.candidate};
 if(badCase)t.body=artifact(w,p,g,t)
 }
 if(t.id==='QA'){
 const sys=get(g,'Q3');
 r.candidate=g.candidate;
 if(sys){const proof=sys.runs.at(-1);if(proof?.candidate!==g.candidate||!proof.verification?.length||proof.verification.some(v=>v.status!=='通过'))throw Error('需要当前候选的完整通过回执');r.verification=clone(proof.verification);r.log.push('核对独立系统测试提交 '+sys.sha+' · '+r.verification.length+' 条通过')}
 else r.log.push('已有测试报告需验收人核对 · '+g.notes)
 }
 if(failed){
 if(t.id==='O5'){p.fault=true;p.diagnosed=false;if(p.running)p.running.health='写入隔离';p.events.unshift([now(),'健康检查失败 · 写入隔离',p.active,'切换后验证失败，等待诊断和恢复或回退'])}
 r.endedAt=iso();r.outcome='失败';if(t.manualRequest)t.manualRequest.status='失败';r.artifacts=[{kind:'失败检查报告 / JSON',name:'reports/'+g.i+'-'+t.id+'-failure.json',body:JSON.stringify({task:t.id,checks:r.verification||[t.check],outcome:'失败'},null,2),sha:'未接纳提交'}];t.status='失败';t.evidence=r.verification?r.verification.filter(v=>v.status==='失败').length+' 条验证失败，等待修复':(g.i===2&&t.id!=='IT'?'单元测试':'任务检查')+'失败';r.log.push('检查失败 · '+t.check+'。未接纳提交，下游暂停。');fail=false;continue
 }
 const check=r.verification?(t.id==='QA'?'系统测试证据已核对 ':t.id==='Q3'?'系统测试 ':'环境检查 ')+r.verification.length+'/'+r.verification.length:t.id==='IT'?'集成与启动测试 3/3':g.i===2?'单元测试 3/3':'产物校验 1/1';
 t.evidence=check+' 通过';
 if(g.i===2){
 r.tests=t.id==='IT'?['跨模块契约与装配','服务启动检查','数据写入和回读']:[t.check,'异常输入被拒绝','重试不产生重复副作用'];
 r.log.push(c.ci[0]+' · '+c.ci[2],...r.tests.map(x=>'PASS · '+x))
 }
 r.log.push('写入 '+t.file,t.evidence+' · '+t.check);
 if(t.id==='OP'){r.candidate=g.candidate;r.acceptance=g.acceptance;r.log.push('发布对象 '+g.candidate,'验收报告 '+g.acceptance,'预发布回执 '+get(g,'O3').sha,'恢复点 '+(g.restore||g.base))}
 if(['QA','OP'].includes(t.id)){t.status='待确认';if(t.manualRequest)t.manualRequest.status=t.status;r.log.push('等待人工确认');continue}
 finish(w,p,g,t)
 }
 }else{
 const next=g.nodes.filter(t=>(!only||t.id===only)&&t.status==='待执行'&&t.deps.every(id=>get(g,id)?.status==='完成')).slice(0,+c.limit);
 if(!next.length)break;
 for(const t of next){
 const ci=t.agent==='Woodpecker',a=c.agents.find(x=>x[0]===t.agent);
 if(ci?c.ci[3]!=='启用':!agentList(c).includes(t.agent))throw Error(t.agent+' 不可用，请检查设置。');
 if(g.i===2&&c.ci[3]!=='启用')throw Error('请先启用 Woodpecker');
 if(t.id==='OP'&&(!w.graphs[3]?.output||!w.graphs[2]?.output||w.graphs[2].base!==p.active&&w.graphs[2].output!==p.active))throw Error('切换要求当前生产基线、集成制品和验收报告一致。');
 }
 for(const t of next){
 const a=c.agents.find(x=>x[0]===t.agent),model=c.models.find(m=>m[0]===a?.[2]),command=a?a[1]+' · '+a[2]+' / '+model[1]+' / '+model[2]:c.ci.slice(0,3).join(' · ');
 t.status='执行中';if(t.manualRequest)t.manualRequest.status='已领取';t.approval='';t.context=executionContext(w,p,g,t);
 t.runs.push({at:now(),startedAt:iso(),branch:w.key+'/'+w.version+'/'+g.i+'/'+t.id+'-'+(t.runs.length+1),agent:t.agent,source:t.source,context:contextRecords(w,p,g,t),log:[command,'领取任务 '+t.name,'依赖 '+(t.deps.map(d=>d+'@'+get(g,d).sha).join(', ')||g.base),...t.context,t.patch?'应用 '+t.author+' 修改 · '+t.patch:'写入范围 '+t.file]})
 }
 }
 w.rev++;
 if(!auto||done(g)||(!only&&held(g))||(only&&['完成','待确认','失败'].includes(get(g,only).status)))break
 }
}
function finish(w,p,g,t){
 const r=t.runs.at(-1);t.status='完成';if(t.manualRequest)t.manualRequest.status='完成';t.body=isCode(t)?t.source:artifact(w,p,g,t);
 r.endedAt=iso();r.outcome='完成';r.sha=t.sha=hash([w.id,g.i,g.edition,t.id,t.runs.length,t.body].join(':'));r.log.push('git commit '+t.sha+' · '+t.name);r.body=t.body;t.patch='';
 const evidenceSha=hash(t.sha+'-verification');
 r.commits=[{sha:t.sha,message:t.name,files:[t.file],branch:r.branch,at:r.endedAt},{sha:evidenceSha,message:'保存检查回执',files:['reports/'+g.i+'-'+t.id+'-checks.json'],branch:r.branch,at:r.endedAt}];
 r.artifacts=[{kind:isCode(t)?'源代码':'文档',name:t.file,body:t.body,sha:t.sha},{kind:'检查报告 / JSON',name:'reports/'+g.i+'-'+t.id+'-checks.json',body:JSON.stringify({task:t.id,checks:r.verification||r.tests||[t.evidence],candidate:r.candidate||g.candidate||null},null,2),sha:evidenceSha}];
 if(t.id==='IT')r.artifacts.push({kind:'制品 / TGZ',name:'dist/'+w.key+'-'+w.version+'.tgz',body:'模拟制品登记 · '+t.sha,sha:t.sha});
 if(['AR','A2'].includes(t.id))r.artifacts.push({kind:'架构图 / Mermaid',name:'architecture/'+t.id+'.mmd',body:'flowchart LR\n  UI --> Service --> Storage',sha:t.sha});
 
 if(t.id==='O3')p.events.unshift([now(),'预发布及回退演练通过',g.candidate,'6/6 项 · 观察 10 分钟 · 错误率 0.2% · 队列 18 → 7 → 0 · 生产 '+p.active+' 保持不变']);
 if(t.id==='O5'){if(p.running?.candidate===p.active)p.running.health='健康';p.events.unshift([now(),'切换后健康检查通过',p.active,'3/3 项 · 错误率 0.1% · P95 168ms · 队列 0'])}
 if(done(g)){
 const ref=hash(g.nodes.map(t=>t.sha).join('/'));
 g.output=g.i===2?w.key+'-'+w.version+'-RC-'+ref:teams[g.i][2]+' @'+ref;
 if(g.i===4&&g.mode===1)g.output='运维脚本 @'+ref;
 w.changes.unshift([now(),teams[g.i][0],g.output])
 }
}
function approve(w,p,g,t,why){
 if(t.status!=='待确认'||!why.trim()||w.graphs[g.i]!==g||!stageReady(w,g.i))throw Error('需要确认依据和当前上游交付物');
 if(t.id==='QA'&&g.candidate!==w.graphs[2].output)throw Error('验收对象已经变化，请重新验证。');
 if(t.id==='OP'){
 if(g.base!==p.active||p.fault||!w.graphs[3]?.output||!w.graphs[2]?.output||g.candidate!==w.graphs[2].output||g.acceptance!==w.graphs[3].output||(w.graphs[2].base!==p.active&&g.candidate!==p.active)||!get(g,'O3')?.runs.at(-1)?.verification?.every(v=>v.status==='通过'))throw Error('请先重新集成并核对环境。');
 if(p.active!==g.candidate)w.previous=p.active;w.previous=w.previous||g.base;p.active=w.shipped=g.candidate;p.running={version:w.id,candidate:g.candidate,previous:w.previous,health:'待健康检查'};p.events.unshift([now(),'切换',p.active,why])
 }
 t.approval=why;t.runs.at(-1).log.push('人工确认 · '+why);finish(w,p,g,t);
 if(t.id==='OP')w.releases.push({at:now(),candidate:g.candidate,acceptance:g.acceptance,base:w.previous,graphs:clone(w.graphs),decision:why});
 if(t.id==='QA'&&done(g)){const ops=w.graphs[4];if(ops&&!ops.skip&&!ops.needsReview&&!ops.acceptance&&!ops.nodes.some(n=>n.runs.length)){ops.acceptance=g.output;ops.inputs=baseline(w,4)}}w.rev++
}
function demo(){
 const s={projects:[],config:clone(defaults),selected:'ATL-101'};
 for(const [name,key,v,title,goal,check] of samples){
 const p=project(name,key,v),w=createVersion(p,title,goal,check,key);s.projects.push(p);
 const count={ATL:3,RLY:3,PO:3,SDK:1}[key];
 for(let i=0;i<count;i++){
 const mode=key==='PO'&&i===0?2:key==='RLY'?[1,1,2][i]:key==='SDK'?1:0;
 const g=graph(w,p,i,{goal,check,agent:'codex',mode});w.graphs[i]=g;
 if(i<count-1)advance(w,p,g,s.config,true);
 else if(key==='ATL'){for(let k=0;k<3;k++)advance(w,p,g,s.config)}
 }
 }
 return s
}
