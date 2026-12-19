const fs=require('node:fs'),assert=require('node:assert/strict'),test=require('node:test');
const run=new Function(['data.js','flow.js'].map(x=>fs.readFileSync(__dirname+'/'+x,'utf8')).join('\n')+'\nreturn {fresh,proj,item,analyze,generate,approvePlan,start,collect,autoRun,inspect,pendingReview,verify,repair,revise,handoff,layers,issues,affected,scope,sourceTask,getTask};');
const m=run();
function fixture(k,choice=0,design=0){
 const p=m.proj('Example','X','v1',k),w=m.item(p,k,'test','test');w.choice=choice;m.analyze(w);w.solution=design;m.generate(w,p);return {w,p}
}
function complete(w){
 m.autoRun(w);let r=m.pendingReview(w);if(r)m.inspect(w,r,true,'review fixture');m.autoRun(w);assert.equal(w.phase,'qa')
}
for(let k=0;k<4;k++)for(let c of [0,1])test('policy '+k+' option '+c,()=>{
 const {p,w}=fixture(k,c,c);
 assert.deepEqual(m.issues(w),[]);assert.equal(m.layers(w).flat().length,w.tasks.length);
 assert.equal(m.approvePlan(w),true);assert.equal(m.approvePlan(w),false);
 p.config.branch='new';assert.notEqual(w.config.branch,p.config.branch);complete(w);
 m.verify(w,'lost');assert.equal(w.phase,'qa');m.handoff(w,'release','x');assert.equal(w.phase,'qa');
 m.verify(w);if(k!==3){
 assert.equal(w.phase,'fail');const id=m.sourceTask(w),impact=m.affected(w,id),prev=w.tasks.map(t=>[t.id,t.sha]),old=w.rc;
 m.repair(w);for(const [key,sha] of prev)assert.equal(m.getTask(w,key).sha,impact.includes(key)?null:sha);
 complete(w);assert.notEqual(old,w.rc);m.verify(w)}
 assert.equal(w.phase,'accept');m.handoff(w,'switch','early');assert.equal(w.phase,'accept');
 m.handoff(w,'accept',' ');assert.equal(w.phase,'accept');
 for(let a of ['accept','freeze','independent','release','stage','switch'])m.handoff(w,a,'accepted sample');
 assert.equal(w.phase,'live');m.handoff(w,'incident','x');m.handoff(w,'rollback','x');assert.equal(w.phase,'rollback')
});
test('procurement component dependencies and repair',()=>{
 const {w}=fixture(2);assert.equal(w.tasks.length,19);assert.equal(w.tasks.reduce((s,t)=>s+t.deps.length,0),25);assert.deepEqual(m.affected(w,'U3'),['U3','U4','A1','V2','R1']);
 w.tasks[0].deps=['R1'];assert(!m.approvePlan(w));w.tasks[0].deps=[];w.tasks[1].deps=[];assert(!m.approvePlan(w))
});
test('independent control over MCP and harness',()=>{
 let {w}=fixture(2);w.config.mcp=false;assert(!m.approvePlan(w));w.config.mcp=true;w.config.harness=false;assert(!m.approvePlan(w))
});
test('rejection preserves previous attempt and blocks successors',()=>{
 let {w}=fixture(0);m.approvePlan(w);m.autoRun(w);let r=m.pendingReview(w);m.inspect(w,r,false,'needs evidence');assert(!r.sha);assert(!m.getTask(w,'T6').sha);m.autoRun(w);assert.equal(r.attempts.length,2);assert.equal(r.attempts[0].accept,false)
});
test('manual work requires a decision',()=>{
 const {w}=fixture(3);w.tasks[0].mode='人工';m.approvePlan(w);m.autoRun(w);let a=m.pendingReview(w);assert(!a.sha);m.inspect(w,a,true,'reviewed');assert(a.sha)
});
test('revision invalidates delivery',()=>{
 const {w}=fixture(3);m.approvePlan(w);complete(w);m.verify(w);m.revise(w,'incompatible');assert.equal(w.phase,'req');assert(!w.rc);assert(w.prior[0].rc);assert(!w.tasks.length)
});
