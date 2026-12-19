const copy=o=>JSON.parse(JSON.stringify(o));
const meta=w=>catalog[w.kind];
const proj=(name,key,ver,kind)=>({name,key,ver,kind,config:{...pref,repo:'team/'+key.toLowerCase()},locks:['1.1','1.1','1.1','1.1'],items:[]});
function item(p,k,goal,title){
 const n=p.items.length+1,c=catalog[k],w={id:p.key+'-'+(100+n),version:p.ver,kind:k,title:title||c[1],goal:goal||c[2],choice:0,solution:0,
 phase:'req',revision:1,extra:[],tasks:[],history:[],prior:[],plans:[],tests:[],round:0,repair:0,comment:'',runlog:[],owner:p.key};
 p.items.unshift(w);record(w,'用户','提出目标',w.goal);record(w,'Tally','分析范围',c[5]);return w
}
function record(w,actor,action,info=''){
 w.history.unshift({actor,action,info,at:new Date().toLocaleTimeString('zh-CN',{hour12:false}),rev:w.revision})
}
function step(w,phase,actor,action,info){record(w,actor,action,info);w.phase=phase}
const getTask=(w,id)=>w.tasks.find(t=>t.id===id);
const sourceTask=w=>['T3','B2','U3','D2'][w.kind];
const decision=w=>meta(w)[4][w.choice*2];
const scope=w=>w.kind===0?(w.choice?'重建 1,284 笔':'恢复 1,248 笔'):w.kind===2?(w.choice?'1,000 元免审':'1,000 元待主管审批'):decision(w);
const policy=(w,t)=>t.mode.includes('Harness')?'受限写入、产物校验、失败回传':t.mode.includes('MCP')?'白名单查询与工具调用，不扩大文件权限':t.mode==='人工'?'人工提交结果并确认依据':t.mode==='确定性工具'?'按固定输入运行，检查退出结果':'独立工作区，禁止修改验收期望';
function analyze(w){
 step(w,'design','产品负责人','确认需求版本 '+w.revision,scope(w)+' · '+w.extra.join(' / '));
 record(w,'Tally','选择工程方法',w.kind===1?'W08 复现与分类 → W09 根因定位 → W14 反例':'W03 行为判据 → W04 架构边界 → W06 状态与权限');
}
function generate(w,p,quick=false){
 const rows=copy([exportTasks,bugTasks,procurement,customTasks][w.kind]);
 if(w.solution===1||([1,3].includes(w.kind)&&w.choice===1)){
 const pos=rows.length-1;
 rows.splice(pos,0,['X1',rows[0][0],'测试 Agent','补充兼容性回归','tests/compat.spec','旧版本和异常输入符合约定']);rows.at(-1)[1]+=' X1'
 }
 if(w.qualityRule){
 const [risk,input,expected]=risks[w.kind];rows.splice(rows.length-1,0,['X2',rows[0][0],'测试 Agent',risk,'tests/risk.spec',input+' → '+expected]);rows.at(-1)[1]+=' X2'
 }
 w.base=environment(p).active;
 w.tasks=rows.map(([id,deps,tool,name,file,check])=>{
 const mode=tool==='独立验证者'||tool==='封装 Agent'?strategies[3]:['Forge','UX','Simulator'].includes(tool)?strategies[/^(F1|U1|EV2)$/.test(id)?1:2]:strategies[0];
 return {id,deps:deps?deps.split(' '):[],tool,name,file,check,mode,review:!quick&&id===sourceTask(w),state:'wait',attempts:[]}
 });
 if(w.kind===0&&w.solution)Object.assign(getTask(w,'T2'),{name:'接入批处理队列恢复机制',file:'jobs/adapter.ts'});
 if(w.kind===1&&w.solution)getTask(w,'B2').name='配置专用解码器';
 if(w.kind===2&&w.solution)getTask(w,'F2').name='绑定与校验现有策略适配器';
 if(w.kind===3)getTask(w,'D2').name=w.solution?'接入隔离适配层':'实现已确认的变更';
 for(let t of w.tasks)t.required=[...t.deps];w.executionPolicy=null;w.quick=quick;w.pin=p.locks[w.kind];w.config=copy(p.config);
 step(w,'plan',quick?'Tally':'工程负责人',quick?'按授权采用局部修复路径':'接受 L2，生成规划 DAG',meta(w)[6][w.solution*2]+' · '+w.tasks.length+' 项');
}
function issues(w,c=w.config){
 if(!c)return ['缺少工程快照'];let a=[];
 if(w.tasks.some(t=>t.required.some(x=>!t.deps.includes(x))))a.push('缺少必要前置');
 if(!w.tasks.length)a.push('无任务');
 if(w.tasks.some(t=>t.mode.includes('MCP'))&&!c.mcp)a.push('MCP 未启用');
 if(w.tasks.some(t=>t.mode.includes('Harness'))&&!c.harness)a.push('专业 Harness 未启用');
 if(c.llm==='关闭生成'&&w.tasks.some(t=>t.mode.includes('Agent')))a.push('Agent 无可用模型');
 if(w.kind===2&&c.sdk==='未安装')a.push('SDK 未安装');
 let seen=new Set();
 for(let t of w.tasks){if(seen.has(t.file))a.push('写入范围重叠');seen.add(t.file)}
 if(layers(w).flat().length!==w.tasks.length)a.push('依赖循环或前置缺失');
 return a
}
function layers(w){
 const done=new Set(),out=[];
 while(done.size<w.tasks.length){let l=w.tasks.filter(t=>!done.has(t.id)&&t.deps.every(d=>done.has(d)));if(!l.length)break;out.push(l);l.forEach(t=>done.add(t.id))}
 return out
}
const ready=(w,t)=>t.state==='wait'&&t.deps.every(id=>getTask(w,id)?.state==='done');
function approvePlan(w){
 if(w.phase!=='plan'||issues(w).length)return false;
 w.plan=w.id+'-P'+(w.plans.length+1);w.plans.push(copy({id:w.plan,tasks:w.tasks,cfg:w.config,pin:w.pin,scope:scope(w),rev:w.revision,base:w.base,solution:w.solution,tests:extraChecks(w),manual:manualCases(w),policy:w.executionPolicy}));
 step(w,'run',w.quick?'项目策略':'工程负责人','锁定执行计划 '+w.plan,w.config.git+' · '+w.config.branch);return true
}
function hash(s){let a=2166136261;for(let x of s)a=Math.imul(a^x.charCodeAt(0),16777619);return (a>>>0).toString(16).padStart(8,'0')}
const running=w=>w.tasks.filter(t=>t.state==='doing');
const pendingReview=w=>w.tasks.find(t=>t.state==='review');
function start(w,only){
 if(w.phase!=='run')return;
 let count=Number(w.config.limit)-running(w).length;
 for(let t of w.tasks.filter(t=>ready(w,t)&&(!only||t.id===only)).slice(0,Math.max(count,0))){
 const n=t.attempts.length+1;
 const agent=t.mode==='人工'?'项目成员':t.mode==='确定性工具'?'Check Runner':w.config.agent+' / '+t.tool;
 t.attempts.push({n,agent,branch:w.id.toLowerCase()+'/'+t.id+'-'+n,log:['项目基线 '+w.base,'需求 r'+w.revision+' · '+scope(w),'领取 '+w.plan+' · '+t.id,'读取 '+(t.deps.map(d=>d+'@'+getTask(w,d).sha).join(', ')||w.config.branch+'@'+hash(w.id+w.revision)),t.mode+' · '+t.tool,'限制写入 '+t.file,policy(w,t),'执行 '+t.name]});
 t.state=t.mode==='人工'?'review':'doing';record(w,agent,'领取 '+t.id,t.name)
 }}
function finishTask(w,t){
 let r=t.attempts.at(-1);r.sha=hash([w.plan,t.id,r.n,r.branch].join('/'));
 r.log.push('写入 '+t.file,'局部检查通过 · '+t.check,'提交 '+r.sha);
 if(t.id===sourceTask(w)){
 r.change=[
 ['+ reserve(request.id)','- reserve(request.id)↵+ reuseOrReserve(tenant, request.id)'],
 ['+ parse(header)','- parse(header)↵+ parse(stripLeadingBOM(header))'],
 ['+ todo = cachedMapping(state)','- todo = cachedMapping(state)↵+ todo = host.readTodo(orderId)'],
 ['+ feature.validate(input)']
 ][w.kind][w.repair?1:0]?.replace('↵',String.fromCharCode(10));
 }
 const defect=manualBugs(w).slice().reverse().find(a=>a.id===t.id&&a.result!=='已关闭');
 r.summary=defect?'修复 '+defect.observed:t.id===sourceTask(w)&&w.repair&&w.tests.at(-1).defect?'修复 '+w.tests.at(-1).defect:t.name;
 if(defect)r.log.push('复现 '+defect.input+' · 预期 '+defect.expected);
 t.state=t.review||t.mode==='人工'?'review':'done';if(t.state==='done')t.sha=r.sha;
 record(w,r.agent,t.id+' · '+(t.state==='review'?'待人工复核':'已核验'),r.sha+' · '+t.file)
}
function advance(w){
 if(w.phase==='run'&&w.tasks.every(t=>t.state==='done')){
 w.round++;w.rc=w.id+'-RC'+w.round;step(w,'qa','Tally','组装候选 '+w.rc,'已接受 '+w.tasks.length+' 项，等待完整验证')
 }}
function collect(w){if(w.phase!=='run')return;running(w).forEach(t=>finishTask(w,t));advance(w)}
function autoRun(w){
 for(let k=0;k<60&&w.phase==='run'&&!pendingReview(w);k++){
 if(w.tasks.some(t=>t.state==='paused'))break;
 start(w);if(!running(w).length)break;collect(w)
 }}
function inspect(w,t,accept,reason){
 if(t?.state!=='review'||!reason.trim())return;
 const r=t.attempts.at(-1);
 if(accept&&!r.sha)finishTask(w,t);
 r.log.push((accept?'复核通过 · ':'驳回 · ')+reason);r.verdict=reason;r.accept=accept;
 t.state=accept?'done':'wait';t.sha=accept?r.sha:null;record(w,'复核人',t.id+(accept?' 已接受':' 已驳回'),reason);advance(w)
}
function verify(w,mode='normal'){
 if(w.phase!=='qa')return;
 const c=meta(w),fail=!w.repair&&w.kind!==3,none=mode==='lost';
 const err=['重试绕过去重，生成两份文件','首列表头仍含 BOM','主管端把等额待办映射成相反状态','未满足指定行为'][w.kind];
 const rows=c[7].map((expected,i)=>({id:'AC'+(i+1),expected,input:c[8][i],status:none?'未执行':fail&&i===1?'失败':'通过',actual:none?'无回执':fail&&i===1?err:i===1&&w.kind===2||i===2&&w.kind===0?scope(w):expected}));
 if(getTask(w,'X1'))rows.push({id:'AC5',expected:'旧版兼容',input:'历史样本',status:none?'未执行':'通过',actual:none?'无回执':'与原版一致'});
 for(const [id,input,expected] of extraChecks(w))rows.push({id,input,expected,status:none?'未执行':'通过',actual:none?'无回执':expected});
 const run={subject:binding(w),revision:w.revision,plan:w.plan,base:w.base,rc:w.rc,rows,defect:fail&&!none?err:'',source:sourceTask(w),ci:w.config.ci,commits:w.tasks.map(t=>t.id+'@'+t.sha),num:w.tests.length+1};
 w.tests.push(run);if(!none&&!fail)for(const a of manualBugs(w))a.result='待人工复验';step(w,none?'qa':fail?'fail':'accept','独立验证者','完整测试 #'+run.num,none?'缺少回执，禁止放行':fail?err:'全量通过，等待验收')
}
function affected(w,id){
 let set=new Set([id]);for(const t of layers(w).flat())if(t.deps.some(d=>set.has(d)))set.add(t.id);return [...set]
}
function repair(w){
 if(w.phase!=='fail')return;
 let ids=affected(w,sourceTask(w));w.repair++;w.tryout=null;w.manual=null;w.release={};w.receipt=null;w.lastError='';
 for(let id of ids){let t=getTask(w,id);t.state='wait';t.sha=null}
 step(w,'run','Tally','缺陷修复 · 保留 '+w.rc+' 的失败证据',ids.join(' → '));w.rc=null;
}
function revise(w,why){
 if(!['design','plan','accept','fail'].includes(w.phase))return;
 w.prior.push(copy({decision:scope(w),plan:w.plan,rc:w.rc,reason:why,tasks:w.tasks,extra:w.extra}));
 saveRevision(w,why);w.revision++;w.pin=null;w.lastError='';w.tryout=null;w.repair=0;w.rc=null;w.plan=null;w.tasks=[];w.quick=false;w.extra.push('退回意见 · '+why);w.release={};step(w,'req','负责人','退回需求',why)
}
function handoff(...args){return deliveryAdvance(...args)}
function fresh(){
 let a=proj('Atlas 订单中心','ATL','v2.4.0',0),b=proj('Relay 数据导入','RLY','v1.8.2',1),p=proj('采购协同','PO','v1.1.0',2),d=proj('文档工作区','DOC','v3.0.0',3);
 let x=item(a,0),y=item(b,1),z=item(p,2),l=item(d,3,'访客只能阅读已发布文档，未发布版本仅作者可见。','访客阅读权限');
 analyze(y);generate(y,b,true);approvePlan(y);autoRun(y);verify(y);
 analyze(z);generate(z,p);
 analyze(l);generate(l,d);approvePlan(l);start(l);
 return {projects:[a,b,p,d],selected:x.id}
}
