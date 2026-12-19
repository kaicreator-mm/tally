const fs=require('node:fs'),assert=require('node:assert/strict'),test=require('node:test');
const run=new Function(['data.js','flow.js','lifecycle.js'].map(x=>fs.readFileSync(__dirname+'/'+x,'utf8')).join('\n')+'\nreturn {fresh,proj,item,analyze,generate,approvePlan,start,collect,autoRun,inspect,pendingReview,verify,repair,revise,handoff,layers,issues,affected,scope,sourceTask,getTask,environment,testOK,retarget,openFollowup,manualCases,extraChecks,reportDefect};');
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
function validated(p){
 const w=m.item(p,3,'read','public');m.analyze(w);m.generate(w,p);m.approvePlan(w);complete(w);m.verify(w);assert(m.testOK(w));return w
}
function deploy(w,p){
 for(const a of ['accept','freeze','independent','release','stage','switch'])assert(m.handoff(w,a,'fixture',p,m.manualCases(w).map(()=>true)),a)
}
test('a different commit or config invalidates a passing CI receipt',()=>{
 const p=m.proj('docs','FOO','v1',3),w=validated(p),sha=w.tasks[0].sha;
 w.tasks[0].sha='other';assert(!m.handoff(w,'accept','check',p));w.tasks[0].sha=sha;
 assert(m.handoff(w,'accept','ok',p));w.config.branch='other';assert(!m.handoff(w,'freeze','ok',p))
});
test('a withdrawn revision retains history but loses all active criteria',()=>{
 let {w,p}=fixture(0);w.extra.push('condition');w.agreement={rev:1,criteria:[['x','y']]};w.qualityRule=true;m.generate(w,p);
 m.approvePlan(w);complete(w);m.verify(w);assert.equal(w.phase,'fail');assert.equal(w.tests[0].rows.at(-1).id,'XR');
 m.revise(w,'policy changed');assert.equal(w.archives[0].requirements.rev,1);assert(!w.agreement);assert(!w.qualityRule);assert.equal(m.manualCases(w).length,0);
 m.analyze(w);m.generate(w,p);assert(!m.getTask(w,'X2'))
});
test('competing release must reintegrate, retest and restore the actual prior candidate',()=>{
 const p=m.proj('docs','FOO','v1',3),a=validated(p),b=validated(p);
 assert(m.handoff(b,'accept','ok',p));deploy(a,p);assert(!m.handoff(b,'freeze','ok',p));
 assert(m.retarget(b,p,'upstream'));assert(!b.receipt&&!b.rc);assert.equal(b.base,a.rc);
 complete(b);assert(!m.testOK(b));m.verify(b);deploy(b,p);assert.equal(p.runtime.active,b.rc);
 assert(!m.handoff(a,'incident','stale',p));assert(m.handoff(b,'incident','down',p));assert(!m.handoff(b,'recover','no diagnosis',p));
 assert(m.handoff(b,'rollback','restore',p));assert.equal(p.runtime.active,a.rc);assert.equal(p.runtime.holder,a.id);assert(m.handoff(a,'incident','down',p))
});
test('project outage blocks unrelated promotion until diagnosed and recovered',()=>{
 const p=m.proj('docs','FOO','v1',3),w=validated(p);deploy(w,p);const y=validated(p);
 assert(m.handoff(w,'incident','writing',p));assert(!m.handoff(y,'accept','ok',p));w.probed=true;
 assert(m.handoff(w,'recover','ok',p));deploy(y,p);assert.equal(p.runtime.active,y.rc)
});
test('manual defects reopen only impacted tasks and remain in human acceptance',()=>{
 const p=m.proj('docs','FOO','v1',3),w=validated(p),first=w.tasks[0].sha,rc=w.rc;
 for(let a of ['accept','freeze','independent','release'])assert(m.handoff(w,a,'approved',p));
 assert(m.reportDefect(w,'D2','private draft','visible','hidden'));assert(!w.rc&&!w.receipt);assert.equal(w.tasks[0].sha,first);
 assert.equal(w.exceptions[0].receipt.rc,rc);assert.equal(w.exceptions[0].receipt.records.length,4);
 complete(w);m.verify(w);assert(!m.handoff(w,'accept','ok',p,[]));assert(!m.handoff(w,'accept','ok',p,[false]));
 deploy(w,p);assert.equal(w.exceptions[0].closedOn,w.rc);assert.notEqual(w.rc,rc)
});
test('follow-up links deployed evidence to a new version without mutating it',()=>{
 const p=m.proj('docs','FOO','v1',3),w=validated(p);
 assert(!m.openFollowup(w,p,'outage','slow','v2','fast'));deploy(w,p);
 assert(!m.openFollowup(w,p,'outage','slow','v1','fast'));const child=m.openFollowup(w,p,'outage','slow','v2','fast');
 assert.equal(child.parent.rc,w.rc);assert.equal(child.id,w.links[0]);assert.equal(child.phase,'req');assert(m.testOK(w))
});
