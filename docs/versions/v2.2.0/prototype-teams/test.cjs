const fs=require('node:fs'),test=require('node:test'),assert=require('node:assert/strict');
const api=new Function(['catalog.js','model.js','chat.js','special.js'].map(x=>fs.readFileSync(__dirname+'/'+x,'utf8')).join('\n')+`
return {demo,graph,checkGraph,advance,approve,replace,planEdit,taskEdit,rework,impacted,done,held,get,display,live,clone,available,executionContext,rebind,stageReady,runOne,ensureSession,createVersion}`)();
const {demo,graph,checkGraph,advance,approve,replace,planEdit,taskEdit,rework,impacted,done,held,get,display,live,clone,available,rebind,stageReady,runOne,ensureSession,createVersion}=api;
function setup(n=0){
 const s=demo(),p=s.projects[n],w=p.versions[0],c=s.config,g=w.graphs[2];
 function plan(i,mode=0){
 const x=graph(w,p,i,{goal:w.goal,check:w.check,mode,agent:'codex',notes:'external suite'});
 assert.equal(checkGraph(x),'');replace(w,i,x,'plan');return x
 }
 const run=x=>advance(w,p,x,c,true);
 function accept(x){run(x);approve(w,p,x,held(x),'reviewed');run(x);assert(done(x))}
 return {p,w,c,g,plan,run,accept}
}
for(let n=0;n<4;n++)for(let mode=0;mode<3;mode++)test('five teams · example '+n+' path '+mode,()=>{
 const {p,w,plan,run,accept}=setup(n);
 for(let i=0;i<5;i++){
 const g=plan(i,mode);assert(available(w,i));
 if(i===3||i===4&&mode!==1)accept(g);else run(g);
 assert(done(g));assert(g.output);
 if(i===2){
 assert(get(g,'IT').evidence.includes('集成'));
 assert(g.nodes.filter(t=>t.id!=='IT').every(t=>t.evidence.includes('单元测试')))
 }
 }
 if(mode!==1)assert.equal(p.active,w.graphs[2].output);else assert(!w.shipped)
});
test('render by topology, never a duplicate list',()=>{
 const {g}=setup();assert.equal(display(g),'DAG');assert.equal(display(setup(1).g),'列表');assert.equal(setup(2).g.nodes.length,19);
 const serial=planEdit({case:'ATL'},g,{action:'调整顺序',target:'D4',other:'D2'});assert.equal(display(serial),'列表');
 const joined=planEdit({},serial,{action:'调整前置',target:'D5',deps:['D2','D3']});
 const parallel=planEdit({},joined,{action:'调整前置',target:'D3',deps:['D4']});
 assert.equal(display(parallel),'DAG')
});
test('reject cycles, removing delivery, disconnected or unsafe deployment nodes',()=>{
 const {w,g,plan,run,accept}=setup();
 assert.throws(()=>planEdit(w,g,{action:'调整前置',target:'D1',deps:['D5']}),/成环/);
 assert.throws(()=>planEdit(w,g,{action:'删除任务',target:'IT'}));
 assert.throws(()=>planEdit(w,g,{action:'调整前置',target:'D5',deps:[]}));
 run(g);accept(plan(3));const op=plan(4);
 assert.throws(()=>planEdit(w,op,{action:'调整顺序',target:'OP',other:'O3'}))
});
test('split, add, remove and preserve source graph',()=>{
 const {w,g,run}=setup();run(g);
 for(const action of ['拆分子任务','添加后继','添加前置']){
 const x=planEdit(w,g,{action,target:'D2',check:'contract',agent:'zcode',name:'sample'});
 assert.equal(x.nodes.length,7);assert(!x.output);assert(g.output);
 const y=planEdit(w,x,{action:'删除任务',target:'N1'});assert.deepEqual(get(y,'D2').deps,['D1']);assert.equal(checkGraph(y),'')
 }
});
test('edit one source invalidates downstream and archives test evidence',()=>{
 const {w,g,run,accept,plan}=setup();run(g);const old=g.output;accept(plan(3));
 const x=taskEdit(g,{target:'D3',reason:'fix',code:'new logic',action:'manual'});
 replace(w,2,x,'edit');assert(w.graphs[3].needsReview);assert(w.graphs[3].nodes.some(t=>t.runs.length));assert(w.archives.some(a=>a.graph.i===3&&a.graph.output));
 assert.deepEqual(impacted(x,'D3'),['D3','D5','IT']);assert.equal(get(x,'D2').sha,get(g,'D2').sha);
 run(x);assert.notEqual(x.output,old);assert.equal(get(x,'D3').runs.length,2)
});
test('disabled model or CI cannot dispatch',()=>{
 const {c,g,run}=setup(1);c.ci[3]='停用';assert.throws(()=>run(g));c.ci[3]='启用';c.models[0][3]='停用';assert.throws(()=>run(g));assert(!live(g).length)
});
test('approval binds to the candidate and actual runtime',()=>{
 const {p,w,g,plan,run,accept}=setup();run(g);const q=plan(3);run(q);assert.throws(()=>approve(w,p,q,held(q),''));accept(q);
 const ops=plan(4);run(ops);p.active='other';assert.throws(()=>approve(w,p,ops,held(ops),'ok'));assert(!w.shipped)
});
test('skipped stages transfer their basis',()=>{
 const {w,plan,run}=setup();replace(w,0,{i:0,nodes:[],skip:'approved product'},'skip');replace(w,1,{i:1,nodes:[],skip:'existing L2'},'skip');
 const x=plan(2);run(x);assert(x.inputs.join().includes('existing L2'));assert(done(x))
});
test('no completion on failed unit check',()=>{
 const {w,g,run}=setup(1);const x=taskEdit(g,{target:'D2',code:'FAIL',reason:'exercise',action:'manual'});replace(w,2,x,'edit');run(x);
 assert(!x.output);assert.equal(held(x).id,'D2');assert(!get(x,'IT').runs.length)
});
test('default walkthrough has five actual graphs and bound review evidence',()=>{
 const {p,w}=setup();
 assert(w.graphs.slice(0,4).every(done));assert.equal(held(w.graphs[4]).id,'OP');assert.equal(p.active,w.graphs[4].base);
 for(const k of [3,4])assert.equal(display(w.graphs[k]),'DAG');
 const q=w.graphs[3],ops=w.graphs[4];
 assert.equal(q.candidate,w.graphs[2].output);assert.equal(ops.acceptance,q.output);
 assert.equal(get(q,'Q3').runs.at(-1).verification.length,6);
 assert.equal(get(ops,'O3').runs.at(-1).verification.length,6);
 assert(get(q,'QA').approval);assert(get(ops,'O1').sha);assert.equal(get(ops,'O5').runs.length,0)
});
test('review and failure walkthroughs preserve real graphs and block deployment',()=>{
 const s=demo(),p=s.projects[0],failed=p.versions.find(w=>w.id==='ATL-103'),review=p.versions.find(w=>w.id==='ATL-104');
 for(const w of [failed,review]){
 assert(!available(w,4));assert.equal(w.graphs[4].nodes.length,5);advance(w,p,w.graphs[4],s.config,true);assert(w.graphs[4].nodes.every(t=>t.runs.length===0))
 }
 const q=failed.graphs[3],r=get(q,'Q3').runs.at(-1);
 assert.equal(r.defect.id,'SEC-204');assert.equal(r.defect.task,'D2');assert.equal(r.verification[3].status,'失败');assert.equal(r.verification[4].status,'待执行');
 const y=taskEdit(failed.graphs[2],{target:'D2',action:'repair',code:'// repaired authorization',reason:r.defect.id});
 replace(failed,2,y,'repair');advance(failed,p,y,s.config,true);assert.notEqual(y.output,q.candidate);
 const q2=graph(failed,p,3,{goal:failed.goal,check:failed.check,mode:0,agent:'codex'});replace(failed,3,q2,'retest');advance(failed,p,q2,s.config,true);assert.equal(held(q2).id,'QA');
 approve(review,p,review.graphs[3],held(review.graphs[3]),'reviewed');assert.equal(review.graphs[4].acceptance,review.graphs[3].output);advance(review,p,review.graphs[4],s.config,true);assert.equal(held(review.graphs[4]).id,'OP')
});
test('post-release failed health check isolates writes and stops the run',()=>{
 const {w,p,c}=setup(),g=w.graphs[4];approve(w,p,g,held(g),'reviewed');advance(w,p,g,c);advance(w,p,g,c,false,'O5');
 assert(p.fault);assert.equal(held(g).id,'O5');assert(!g.output);assert(p.events[0][1].includes('隔离'));assert.equal(p.active,w.shipped)
});

test('one project version and one enduring session per task',()=>{
 const s=demo(),p=s.projects[0],w=p.versions[0];assert.equal(new Set(p.versions.map(v=>v.version)).size,p.versions.length);
 assert.throws(()=>createVersion(p,'duplicate','goal','check','ATL',w.version),/已存在/);
 const c=ensureSession(w,2,'D2','task');assert.equal(ensureSession(w,2,'D2','code').id,c.id);
 assert.equal(w.dialogs.filter(d=>d.key==='task:2:D2').length,1);assert.equal(ensureSession(w,2,'','plan').id,ensureSession(w,2,'','dag').id)
});
test('upstream edit retains graphs; explicit review and new candidate are required',()=>{
 const {p,w,c,g}=setup(),q=w.graphs[3],ops=w.graphs[4],qids=q.nodes.map(t=>t.id),opids=ops.nodes.map(t=>t.id),old=q.candidate;
 const x=taskEdit(g,{target:'D2',action:'优化',reason:'权限复核',agent:'codex',name:get(g,'D2').name,check:get(g,'D2').check});replace(w,2,x,'change',p);
 const q2=w.graphs[3],o2=w.graphs[4];assert.deepEqual(q2.nodes.map(t=>t.id),qids);assert.deepEqual(o2.nodes.map(t=>t.id),opids);assert(q2.needsReview&&o2.needsReview);assert(!stageReady(w,3));assert.throws(()=>rebind(w,p,q2));
 assert.equal(runOne(w,p,x,c,'D2'),'完成');assert.equal(get(x,'D5').status,'待执行');advance(w,p,x,c,true);
 advance(w,p,q2,c,true);assert.equal(get(q2,'Q3').status,'待执行');rebind(w,p,q2);assert.notEqual(q2.candidate,old);advance(w,p,q2,c,true);approve(w,p,q2,held(q2),'new candidate');assert(o2.needsReview);assert(!stageReady(w,4));rebind(w,p,o2);assert.equal(o2.acceptance,q2.output);advance(w,p,o2,c,true);assert.equal(held(o2).id,'OP')
});
test('published revision remains immutable while task can execute again',()=>{
 const {p,w,c}=setup(),ops=w.graphs[4];approve(w,p,ops,held(ops),'release');advance(w,p,ops,c,true);
 const active=p.active,release=JSON.stringify(w.releases),q=w.graphs[3],old=get(q,'Q3').runs.length;
 const x=taskEdit(q,{target:'Q3',name:get(q,'Q3').name,check:get(q,'Q3').check,agent:'Woodpecker',action:'优化',reason:'repeat'});replace(w,3,x,'new revision',p);
 assert.equal(runOne(w,p,x,c,'Q3'),'完成');assert.equal(get(x,'Q3').runs.length,old+1);assert.equal(JSON.stringify(w.releases),release);assert.equal(p.active,active);assert(w.graphs[4].needsReview)
});
test('each executed attempt has multiple separately typed records',()=>{
 const {w}=setup(),r=get(w.graphs[2],'D2').runs.at(-1);assert(r.startedAt&&r.endedAt);assert.equal(r.commits.length,2);assert.equal(r.artifacts.length,2);assert(r.context.some(a=>a.kind==='文件')&&r.context.some(a=>a.kind==='链接'))
});
