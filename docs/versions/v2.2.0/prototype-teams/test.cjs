const fs=require('node:fs'),test=require('node:test'),assert=require('node:assert/strict');
const api=new Function(['catalog.js','model.js'].map(x=>fs.readFileSync(__dirname+'/'+x,'utf8')).join('\n')+`
return {demo,graph,checkGraph,advance,approve,replace,planEdit,taskEdit,rework,impacted,done,held,get,display,live,clone,available,executionContext}`)();
const {demo,graph,checkGraph,advance,approve,replace,planEdit,taskEdit,rework,impacted,done,held,get,display,live,clone,available}=api;
function setup(n=0){
 const s=demo(),p=s.projects[n],w=p.items[0],c=s.config,g=w.graphs[2];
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
 replace(w,2,x,'edit');assert(!w.graphs[3]);assert(w.archives.some(a=>a.graph.i===3&&a.graph.output));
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
