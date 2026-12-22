// All walkthroughs are seeded through the real prototype task state machine.
// This file adds data and evidence; the five stage views are shared.
function seedGraph(w,p,c,i,mode=0,patch={}){
 const g=graph(w,p,i,{goal:w.goal,check:w.check,agent:'codex',mode,...patch});
 w.graphs[i]=g;
 return g
}
function seedEarlier(w,p,c,last){
 for(let j=0;j<=last;j++){
 const g=w.graphs[j]||seedGraph(w,p,c,j);
 advance(w,p,g,c,true);
 if(!done(g))throw Error('Incomplete walkthrough prerequisite '+w.id+' / '+j)
 }
}
function seedPlanDialogue(w,g,purpose){
 const id=w.dialogs.length+1;
 w.dialogs.unshift({
 id,kind:'plan',focus:'',i:g.i,at:now(),saved:now(),closed:true,preview:false,
 title:teams[g.i][0]+'分析',
 d:{goal:g.goal,check:g.check,agent:'codex',mode:String(g.mode),rule:g.rule[1],notes:g.notes||''},
 messages:[{role:'user',text:purpose},{role:'bot',text:strategy(g.i,g.mode)+' '+g.rule.join(' · ')+'。将绑定当前集成候选与上下游回执。'},{role:'user',text:'确认执行范围、通过条件和任务拆分。'},{role:'bot',text:'已保存计划，作为本轮执行输入。'}],
 result:clone(g)
 })
}
function seedTestAndOps(w,p,c,scenario){
 const test=seedGraph(w,p,c,3,0,{rule:'权限收回与越权访问',notes:'使用隔离环境、固定候选、脱敏数据和独立预期。'});
 seedPlanDialogue(w,test,'请根据本版本的需求文档、架构契约和已通过集成测试的候选制定系统测试和验收方案。');
 if(scenario==='发布待确认'){
 // Initial isolated test attempt fails on a transient runner check, then passes on retry.
 for(let n=0;n<3;n++)advance(w,p,test,c);
 advance(w,p,test,c,false,'Q3');resetTask(get(test,'Q3'));
 }
 advance(w,p,test,c,true);
 if(scenario==='发布待确认')approve(w,p,test,get(test,'QA'),'逐项核对系统测试回执与验收目标，六条用例通过，批准交给运维。');
 const ops=seedGraph(w,p,c,4,0,{notes:'staging · Woodpecker 模拟流水线；观察 10 分钟，错误率低于 0.5%，演练回退并核对在途请求。'});
 seedPlanDialogue(w,ops,'生成部署和回退方案，预发布完成后由人工确认生产切换。');
 if(done(test))advance(w,p,ops,c,true)
}
const originalDemo=demo;
demo=function(){
 const s=originalDemo(),p=s.projects[0],primary=p.versions.find(x=>x.id==='ATL-101'),c=s.config;
 // Preserve a separate copy of the implementation-in-progress scenario.
 const dev=createVersion(p,'订单导出断点续传 · 实现中',primary.goal,primary.check,'ATL','v2.4.2');
 seedEarlier(dev,p,c,1);
 const implementation=seedGraph(dev,p,c,2);
 for(let k=0;k<3;k++)advance(dev,p,implementation,c);
 dev.scenario='从实现开始';
 // Default work item has accepted testing evidence, with a prepared deployment.
 primary.scenario='发布待确认';seedEarlier(primary,p,c,2);
 const impl=primary.graphs[2];get(impl,'D2').notes.push('第二轮补充断点恢复的边界校验');rework(impl,impacted(impl,'D2'));advance(primary,p,impl,c,true);
 seedTestAndOps(primary,p,c,primary.scenario);
 // Independent candidate with a real failing system-test attempt.
 const failed=createVersion(p,'权限撤回后续写入 · 缺陷修复',primary.goal+' 权限收回后必须停止写入。',primary.check+' 撤权后不生成新分片。','ATL','v2.4.3');
 failed.scenario='测试失败';seedEarlier(failed,p,c,2);
 failed.demoDefect={task:'D2',id:'SEC-204',source:get(failed.graphs[2],'D2').sha};
 seedTestAndOps(failed,p,c,failed.scenario);
 // Another candidate is at the business acceptance gate.
 const review=createVersion(p,'订单导出兼容性 · 待业务验收',primary.goal,primary.check,'ATL','v2.4.4');
 review.scenario='待人工验收';seedEarlier(review,p,c,2);
 seedTestAndOps(review,p,c,review.scenario);
 p.versions=[primary,dev,failed,review];
 // Normalize all seeded sessions into one persistent conversation per identity.
 for(const project of s.projects)for(const version of project.versions){
 for(const c of version.dialogs){c.key='dag:'+c.i;c.owner='local';c.updatedAt=iso();c.rounds=[{at:c.saved,from:0,to:c.messages.length,summary:'已确认任务图与执行范围',outcome:'DAG 已生成'}];c.checkpoint=c.messages.length;delete c.closed;delete c.result;c.kind='dag';c.d=null}
 for(const g of version.graphs)if(g&&!g.skip){
 for(const [n,t] of g.nodes.entries())for(const [j,r] of t.runs.entries()){
 const start=Date.now()-((5-g.i)*36+project.versions.indexOf(version)*4)*3600000+n*180000+j*90000;
 r.startedAt=new Date(start).toISOString();r.at=new Date(start).toLocaleString('zh-CN',{hour12:false});
 if(r.endedAt){r.endedAt=new Date(start+72000).toISOString();for(const c of r.commits||[])c.at=r.endedAt}
 }
 ensureSession(version,g.i,'','dag');for(const t of g.nodes){const c=ensureSession(version,g.i,t.id,'task');if(t.runs.length){c.messages.push({role:'bot',text:'已记录 '+t.runs.length+' 次执行。可继续补充要求并完成。'});c.checkpoint=c.messages.length;c.rounds=[{at:t.runs[0].at,from:0,to:c.messages.length,summary:'初始任务执行上下文与检查标准',outcome:t.status}];c.createdAt=t.runs[0].startedAt;c.updatedAt=t.runs.at(-1).endedAt||t.runs.at(-1).startedAt;c.at=t.runs[0].at}}}
 }
 return s
}
