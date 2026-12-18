const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const m = require('./model.js');
function revise(d,attrs,online=true) {
  Object.assign(d.draft,attrs);
  d.tested=m.copy(d.draft);
  const v=m.save(d,online);
  assert.ok(v);
  return v;
}
function install(d,v=d.revisions[0]) {
  const j=m.submit(d,v,true);
  assert.ok(m.plan(j));m.runReady(j,false,true);assert.ok(m.verify(j));
  assert.ok(m.release(d));assert.ok(m.deploy(d));
  assert.ok(m.activate(d));
  return d.live;
}
test('S • incomplete draft is editable, neither saved as ready nor shipped',()=>{
  const d=m.seed('试验','PO2',true);
  assert.equal(m.gaps(d.draft).length,6);
  assert.equal(m.save(d,true),false);
  d.draft=m.seed().draft;
  assert.equal(m.save(d,true),false);
  for (const missing of ['root','manager']) {
    d.draft[missing]=false; d.tested=m.copy(d.draft);
    assert.equal(m.save(d,true),false);
    d.draft[missing]=true;
  }
  assert.equal(revise(d,{}).n,1);
  assert.equal(m.save(d,true),false);
});
test('J04 • queue pins the selected version and resists duplicate delivery',()=>{
  const d=m.seed(),v=revise(d,{price:'1190'},false);
  assert.equal(m.submit(d,v,false),'queued');
  revise(d,{price:'1400'},false);
  assert.equal(m.submit(d,v,false),false);
  assert.equal(m.sync(d).r.price,'1190');
  assert.equal(m.submit(d,v,true),false);
  m.sync(d);
  assert.equal(d.jobs.length,1);
});
function batch(d=m.seed(),v=d.revisions[0]) {
  const j=m.submit(d,v,true);
  assert.ok(m.plan(j));
  return {d,j};
}
test('Blueprint scope and missing references control work and tests',()=>{
  const d=m.seed();
  const bad=m.submit(d,d.revisions[0],true);
  bad.blueprint['@graph'].shift();
  assert.equal(m.plan(bad),false);
  for(const limit of ['1','500','99999999']) {
    const draft=m.seed('费用报销','D3',true);
    const v=revise(draft,{...m.seed().draft,limit,pricing:false,price:'',catalog:''});
    const {j}=batch(draft,v);
    assert.equal(j.blueprint['@graph'].length,5);
    assert.equal(j.tasks.length,6);
    assert.ok(!m.find(j,'T05'));
    assert.equal(m.verify(j),false);
    m.runReady(j,false,true);assert.ok(m.verify(j));
    assert.equal(m.lastRun(j).rows.length,10);
    assert.equal(m.candidate(j).quote,null);
    assert.equal(m.latest(j).version,'v1.0.0');
  }
});
test('DAG waits for dependencies, preserves concurrent work and retries Forge',()=>{
  const {j}=batch();
  assert.equal(m.start(j,'T03'),false);
  m.runReady(j);
  assert.deepEqual(j.tasks.filter(t=>t.status==='ready').map(t=>t.id),['T02','T03','T04','T05']);
  assert.ok(m.start(j,'T03'));assert.ok(m.pause(j,'T03'));
  assert.equal(m.complete(j,'T03'),false);
  m.runReady(j,true,true);
  assert.equal(m.find(j,'T02').status,'failed');
  assert.equal(m.find(j,'T04').status,'done');
  assert.equal(m.start(j,'T06'),false);
  for(const id of ['T02','T03','T05']){ assert.ok(m.start(j,id));assert.ok(m.complete(j,id)); }
  assert.deepEqual(m.find(j,'T02').runs.map(a=>a.ok),[false,true]);
  assert.equal(m.find(j,'T03').runs.length,1);
  m.runReady(j,false,true);
  assert.equal(m.latest(j).assembly.admin,'PO-ADMIN');
});
test('I02 captures a real comparison difference, repair invalidates only its descendants',()=>{
  const d=m.seed(),before=install(d);
  const {j}=batch(d,revise(d,{op:'gte'}));
  j.stale=true;m.runReady(j,false,true);
  assert.equal(m.verify(j),false);assert.equal(m.release(d),false);
  const failure=m.copy(m.lastRun(j));
  assert.deepEqual(failure.rows.filter(r=>r.status==='FAIL').map(r=>[r.id,r.expected,r.actual]),
    [['I02','待主管审批','免主管审批']]);
  assert.ok(m.repair(j));assert.equal(m.verify(j),false);assert.ok(!m.gate(j));
  m.runReady(j,false,true);
  assert.deepEqual(j.tasks.filter(t=>t.runs.length===2).map(t=>t.id),['T03','T06','T07']);
  assert.equal(m.latest(j).key,'PO-B02-RC2');
  assert.equal(m.latest(j).version,'v1.1.0');
  assert.equal(m.verify(j,'单元'),false);
  assert.equal(m.lastRun(j).rows.filter(r=>r.status==='NOT_RUN').length,9);
  assert.equal(m.release(d),false);
  assert.ok(m.verify(j));assert.deepEqual(j.runs[0],failure);
  assert.ok(m.release(d));assert.deepEqual(d.live,before);
  assert.equal(m.activate(d),false);
  assert.equal(m.deploy(d,true),false);assert.equal(m.activate(d),false);
  assert.deepEqual(d.live,before);
  assert.ok(m.deploy(d));assert.ok(m.activate(d));
  assert.deepEqual(j.deployment.checks.map(a=>m.healthy(a.rows)),[false,true]);
});
test('Full tests are bound to the candidate, target, selected blueprint, test rows and smoke evidence',()=>{
  const {d,j}=batch();m.runReady(j,false,true);assert.ok(m.verify(j));
  for (const mutate of [
    job=>{m.latest(job).assembly.ux.reviewerOp='gte';}, job=>{m.lastRun(job).target='other';},
    job=>{job.r.policy='unrelated';}, job=>m.lastRun(job).rows.pop(),
    job=>{m.lastRun(job).rows[0].actual='different';}
  ]) {
    const copy=m.copy(d); mutate(copy.jobs[0]);assert.equal(m.release(copy),false);
  }
  assert.ok(m.release(d));assert.ok(m.deploy(d));
  j.deployment.checks.length=0;assert.equal(m.activate(d),false);
});
test('Incident blocks writes, asset changes and rollback through recovery tests',()=>{
  const d=m.seed();install(d);
  const old=m.order(d,1500),v=revise(d,{limit:'1800'});
  assert.ok(m.applyAssets(d,v));
  assert.ok(m.incident(d));assert.equal(m.order(d,2000),false);assert.equal(m.approve(d,old,'manager'),false);
  assert.equal(m.applyAssets(d,d.revisions[0]),false);assert.equal(m.rollback(d),false);
  assert.equal(m.diagnose(d,'fix'),false);
  assert.ok(m.diagnose(d,'probe'));assert.ok(m.diagnose(d,'fix'));assert.ok(d.incident);
  assert.ok(m.diagnose(d,'probe'));assert.ok(!d.incident);assert.ok(m.approve(d,old,'manager'));
  assert.deepEqual(d.faults[0].runs.map(a=>m.healthy(a.rows)),[false,true]);
  assert.ok(m.rollback(d));assert.ok(m.healthy(d.rollbackCheck.rows));
  assert.doesNotMatch(d.tech.join(' '),/NaN/);
});
test('A + Q • only changed assets advance, past decisions keep their bindings',()=>{
  const d=m.seed(),first=install(d),o1=m.order(d,1500);
  const v=revise(d,{limit:'2000',price:'1190'});
  assert.equal(m.submit(d,v,true),false);
  assert.ok(m.applyAssets(d,v));
  const o2=m.order(d,1500);
  assert.deepEqual([o1.state,o2.state],['待主管审批','免主管审批']);
  assert.deepEqual([o1.at,o2.at].map(at=>m.quote(at.r,3)),[3750,3570]);
  for(const id of ['pkg','app','quote','job']) assert.equal(first[id],d.live[id]);
  assert.equal(d.jobs.length,1);
  assert.equal(m.applyAssets(d,v),false);
  const strict=d.live,logic=revise(d,{op:'gte'});
  assert.equal(m.applyAssets(d,logic),false);
  const inclusive=install(d,logic);
  assert.deepEqual([strict,inclusive].map(x=>m.outcome(x.r,2000)),['免主管审批','待主管审批']);
  assert.notEqual(strict.pkg,inclusive.pkg);
  assert.equal(strict.quote,inclusive.quote);
  assert.equal(strict.app,inclusive.app);
  assert.ok(m.rollback(d));assert.deepEqual(d.live,strict);
  assert.equal(o1.at.n,1);assert.equal(o2.at.n,2);
});
test('A • no self-approval, missing role, duplicate effect or lost receipt replay',()=>{
  const d=m.seed();install(d);
  const a=m.order(d,1500),b=m.order(d,1600);
  for (const role of ['missing','self']) assert.equal(m.approve(d,a,role),false);
  assert.ok(m.approve(d,a,'manager',true));
  assert.equal(a.unknown,true); assert.equal(m.approve(d,a,'manager'),false);
  const restarted=m.copy(d);
  restarted.orders[0].unknown=false;
  assert.equal(m.approve(restarted,restarted.orders[0],'manager'),false);
  assert.equal(restarted.orders[0].events,1);
  assert.equal(b.events,0);assert.equal(b.state,'待主管审批');
});
test('Q • no ordinary-price fallback on incomplete or invalid inputs',()=>{
  const {draft:r}=m.seed();
  assert.equal(m.quote(r,3,'bulk'),'优惠未就绪');
  for(const k of ['missing','expired','conflict']) assert.equal(m.quote(r,3,k),'待补证');
  for(const n of [-1,0,'','1.5','1e5',10000]) assert.equal(m.quote(r,n),'拒绝');
  assert.equal(m.outcome(r,1500,false),'待补证');
});

// Narrow Git experiment. Fixture files use the JSON subset of YAML 1.2.
// Do not treat this helper as an importer for arbitrary YAML or JSON-LD.
test('J04 • real temporary Git history, selected graph digest and reference checks',t=>{
  const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'tally-r72-'));
  t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('git',['-c','user.name=Review Fixture',
    '-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false',...args],
    {cwd,encoding:'utf8'}).trim();
  const write=(file,x)=>fs.writeFileSync(path.join(cwd,file),JSON.stringify(x,null,2)+'\n');
  const commit=label=>{
    git('add','--all');git('commit','-qm',label);return git('rev-parse','HEAD');
  };
  const sha=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
  const d=m.seed(),first=m.graph(d,d.revisions[0]);
  const prefix='urn:tally:PO:';
  const name=id=>'blueprint/'+id.slice(prefix.length)+'.yaml';
  function read(commit) {
    const paths=git('ls-tree','-r','--name-only',commit,'--','blueprint/').split('\n');
    const nodes=paths.map(p=>JSON.parse(git('show',commit+':'+p)));
    const ids=new Set(nodes.map(x=>x['@id']));
    assert.equal(ids.size,nodes.length,'duplicate ID');
    for (const node of nodes) {
      assert.ok(node['@id'].startsWith(prefix),'wrong domain');
      for(const ref of [node.checks,node.source,node.rule,...(node.includes||[])].filter(Boolean))
        assert.ok(ids.has(ref['@id']),'dangling relation');
    }
    return {'@context':first['@context'],'@graph':nodes};
  }
  git('init','-q');fs.mkdirSync(path.join(cwd,'blueprint'));
  for(const node of first['@graph']) write(name(node['@id']),node);
  const a=commit('original');
  const second=m.graph(d,revise(d,{limit:'2000'}));
  for(const node of second['@graph']) write(name(node['@id']),node);
  const b=commit('new threshold');
  write('engineering.json',{build:'unrelated'});
  const c=commit('engineering only');
  assert.notEqual(b,c);
  assert.equal(git('rev-parse',b+':blueprint'),git('rev-parse',c+':blueprint'));
  assert.equal(sha(read(a)),sha(first));
  assert.notEqual(sha(read(a)),sha(read(b)));
  assert.equal(sha(read(b)),sha(second));
  assert.equal(sha(read(b)),sha(read(c)));
  fs.unlinkSync(path.join(cwd,'blueprint/S3.yaml'));
  assert.throws(()=>read(commit('missing source')),/dangling relation/);
  git('restore','--source='+a,'--','blueprint');
  const restored=commit('restore knowledge only');
  assert.notEqual(restored,a);
  assert.equal(sha(read(restored)),sha(first));
  assert.equal(git('show',restored+':engineering.json'),git('show',c+':engineering.json'));
  t.diagnostic('SHA-256 compact JSON '+sha(first)+' -> '+sha(second)+' -> '+sha(read(restored)));
});
