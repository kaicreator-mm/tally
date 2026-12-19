function environment(project){
 return project.runtime||(project.runtime={active:project.key+'-stable',holder:null,version:'稳定版',blocked:false,timeline:[]})
}
function agreementFor(x){return x.agreement?.rev===x.revision&&x.phase!=='req'?x.agreement:null}
function manualCases(x){
 const extra=x.extra.filter(s=>!s.startsWith('对话约定 · ')&&!s.startsWith('退回意见 · '));
 const a=agreementFor(x);
 return [...(a?.criteria||[]),...(a?.remarks||[]).map(s=>['对话补充',s]),...extra.map(s=>['补充验收',s]),...manualBugs(x).map(a=>['缺陷复验 · '+a.input,a.expected])]
}
function binding(x){
 return JSON.stringify([x.id,x.revision,x.goal,x.title,x.version,x.extra,x.choice,x.solution,x.plan,x.config,x.pin,x.base,x.rc,
   x.tasks.map(t=>[t.id,t.deps,t.file,t.mode,t.review,t.state,t.sha]),x.qualityRule,x.extraTest,manualCases(x)])
}
function buildId(x){return hash(binding(x))}
function testOK(x){
 const r=x.tests.at(-1);
 return !!(x.rc&&r&&r.rc===x.rc&&r.subject===binding(x)&&r.rows.length>=4&&r.rows.every(a=>a.status==='通过')&&r.rows.length===meta(x)[7].length+Number(!!getTask(x,'X1'))+Number(!!getTask(x,'X2'))+Number(!!x.extraTest))
}
const risks=[
 ['恢复时权限已收回','从第 600 行恢复前撤销导出权限','拒绝读取且不生成新文件'],
 ['分片边界','在首字符 BOM 内断开输入流','只去除首个 BOM，正文不变'],
 ['旧单回放','调高额度后打开旧订单','沿用原判断与原审批记录'],
 ['旧入口回归','以未升级客户端发起请求','保留旧协议与可访问范围']
];
function extraChecks(x){
 const r=risks[x.kind],out=[];
 if(getTask(x,'X2'))out.push(['XR',r[1],r[2]]);
 if(x.extraTest)out.push(['XI',x.extraTest.input,x.extraTest.result]);
 return out
}
function repeatCheck(x){
 return [
 {input:'同一请求键并发提交 10 次',result:'最多生成一份文件'},
 {input:'同一输入重复解析 10 次',result:'首列与正文均保持一致'},
 {input:'相同批准请求重放 10 次',result:'只有一次审批事件'},
 {input:'相同输入重试 10 次',result:'无重复副作用'}
 ][x.kind]
}
function saveRevision(x,reason){
 x.archives=x.archives||[];
 x.archives.push(copy({rev:x.revision,reason,goal:x.goal,choice:x.choice,solution:x.solution,title:x.title,version:x.version,plan:x.plan,requirements:x.agreement,rc:x.rc,decision:x.release,receipt:x.receipt,tests:x.tests.filter(t=>t.revision===x.revision),tasks:x.tasks,extra:x.extra}));
 x.agreement=null;x.config=null;x.extra=[];x.qualityRule=false;x.extraTest=null;x.receipt=null;x.solution=0;x.base=null;x.manual=null;x.intake=null;x.pendingDiscussion=null;x.executionPolicy=null;
}
function deploymentCheck(x,project){
 let e=environment(project);
 if(e.blocked&&e.holder!==x.id)return '项目正处于故障隔离，先恢复当前运行版本。';
 if(x.base&&x.base!==e.active)return '原基线 '+x.base+' 已变化。请按当前运行版本 '+e.active+' 重新集成和验证。';
 return ''
}
function retarget(x,project,reason){
 const e=environment(project);
 if(!reason||!x.base||e.blocked||x.base===e.active||!['qa','fail','accept','freeze','independent','release','stage','switch'].includes(x.phase))return false;
 const old=x.rc;
 const first=['T6','B3','A1','D4'][x.kind],ids=affected(x,first);
 x.displaced=x.displaced||[];x.displaced.push(copy({rc:old,base:x.base,receipt:x.receipt,release:x.release,reason}));
 for(let id of ids){const t=getTask(x,id);t.state='wait';t.sha=null}
 for(const a of manualBugs(x))a.result='待复验';
 x.base=e.active;x.rc=null;x.release={};x.receipt=null;x.manual=null;x.tryout=null;x.lastError='';x.pendingDiscussion=null;
 step(x,'run','工程负责人','基线变化 · 重新集成',old+' → '+e.active+' · '+ids.join(' / ')+' · '+reason);
 return true
}
function deliveryAdvance(x,act,reason,project,checked){
 const rules={
 accept:['accept','freeze','业务验收人','验收通过'],freeze:['freeze','independent','发布负责人','冻结版本组合'],independent:['independent','release','独立验证者','核对候选身份与独立边界样例通过'],
 release:['release','stage','发布负责人','授权预发布'],stage:['stage','switch','运维 Agent','预发布冒烟通过'],switch:['switch','live','运维负责人','切换并回读成功'],
 incident:['live','incident','监控','写入响应超时，暂停写入'],recover:['incident','live','运维 Agent','恢复并回归通过'],rollback:['incident','rollback','运维负责人','回退到上一版本']};
 const r=rules[act],actions=Object.keys(rules),op=actions.indexOf(act)>=6;
 if(!r||x.phase!==r[0]||!reason?.trim()||!testOK(x))return false;
 const e=project&&environment(project);
 if(e&&!op&&deploymentCheck(x,project))return false;
 if(e&&op&&(e.active!==x.rc||e.holder!==x.id))return false;
 if(act==='recover'&&!x.probed)return false;
 const subject=JSON.stringify([binding(x),x.tests.at(-1).num,x.tests.at(-1).rows]);
 if(act==='accept'){
 const list=manualCases(x);
 if(list.length&&(!checked||checked.length!==list.length||!checked.every(Boolean)))return false;
 x.manual=list.map(([input,expected])=>({input,expected,status:'已人工确认',reason}));
 for(const a of manualBugs(x)){a.result='已关闭';a.closedOn=x.rc}
 x.receipt={rc:x.rc,revision:x.revision,plan:x.plan,run:x.tests.at(-1).num,subject,records:[]}
 }else if(!x.receipt||x.receipt.subject!==subject||!actions.slice(0,Math.min(6,actions.indexOf(act))).every(k=>x.release?.[k]))return false;
 if(e){
 if(act==='switch'){
 x.previous={active:e.active,holder:e.holder,version:e.version};
 Object.assign(e,{active:x.rc,holder:x.id,version:x.version,blocked:false})
 }
 if(act==='incident'){e.blocked=true;x.probed=false}
 if(act==='recover')e.blocked=false;
 if(act==='rollback')Object.assign(e,x.previous,{blocked:false});
 if(op||act==='switch')e.timeline.unshift({id:x.id,action:r[3],rc:x.rc,active:e.active,reason,when:new Date().toISOString()})
 }
 x.lastError='';x.release=x.release||{};x.release[act]=reason;
 x.receipt.records.push({role:r[2],action:r[3],reason,when:new Date().toISOString()});
 step(x,r[1],r[2],r[3],x.rc+' · '+reason);
 return true
}
function openFollowup(x,project,title,body,version,criterion){
 if(!['live','rollback','incident'].includes(x.phase)||!title||!body||!criterion||!version||version===x.version)return null;
 const child=item(project,3,body,title);
 child.version=version;child.extra.push(criterion);
 child.parent={id:x.id,rc:x.rc,plan:x.plan,ver:x.version,source:environment(project).active};
 x.links=x.links||[];x.links.push(child.id);record(child,'项目负责人','来自运行反馈',x.id+' · '+x.rc);
 record(x,'项目负责人','建立跟进工作项',child.id+' · '+title);return child
}
function historyCounts(x){
 const tests=x.tests.filter(t=>t.revision===x.revision);
 return [x.tasks.reduce((n,t)=>n+t.attempts.length,0),x.tasks.reduce((n,t)=>n+Math.max(0,t.attempts.length-1),0),
 tests.filter(r=>r.rows.every(t=>t.status==='通过')).length,tests.length,tests.filter(t=>t.defect).length]
}
function reportDefect(x,id,input,observed,expected){
 const t=getTask(x,id);
 if(!t||!input||!observed||!expected||!testOK(x)||!['accept','freeze','independent','release','stage','switch'].includes(x.phase))return false;
 const ids=affected(x,id);
 const defect={rev:x.revision,rc:x.rc,stage:x.phase,id,input,observed,expected,ids,run:x.tests.at(-1).num,receipt:copy(x.receipt||null),result:'待修复'};
 x.exceptions=x.exceptions||[];x.exceptions.push(defect);
 for(const a of manualBugs(x))a.result='待复验';
 x.repair++;x.receipt=null;x.manual=null;x.release={};x.tryout=null;x.pendingDiscussion=null;x.lastError='';
 for(const key of ids){let task=getTask(x,key);task.state='wait';task.sha=null}
 step(x,'run','质量负责人','交付发现缺陷 · '+x.rc,id+' · '+input+' → '+observed+'，应为 '+expected+' · 重做 '+ids.join(' / '));
 x.rc=null;return true
}
function manualBugs(x){
 return (x.exceptions||[]).filter(a=>a.rev===x.revision)
}
function defectPanel(){
 if(!w.exceptions?.length)return '';
 return box('交付缺陷',table(['来源','复现条件','实际 / 预期','责任任务','结果'],w.exceptions.map(a=>[esc(a.rc+' · '+names[a.stage]),esc(a.input),esc(a.observed+' → '+a.expected),a.rev===w.revision?link('task:'+a.id,a.id):esc(a.id),tag(a.rev!==w.revision?'历史修订':a.result)])),'','flush')
}
function defectForm(id){
 modal('登记交付缺陷 · '+w.rc,note('保留需求和未受影响的提交。重新装配后须完整测试，并人工复验本条缺陷。')+
 '<label>责任任务'+select('causeTask',w.tasks.map(t=>[t.id,t.id+' · '+t.name]),id)+'</label><div id="impact">'+kv('需重做',affected(w,id).join(' / '))+'</div>'+
 field('repro','复现输入或步骤',w.tryout?.input||'')+field('observed','实际结果',w.lastError||w.tryout?.result||'')+field('expected','应有结果')+
 row(b('close','取消'),main('engDefect','确认退回任务','RefreshCw')))
}
