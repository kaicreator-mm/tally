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
  assert.ok(m.fixturePlan(j));m.runReady(j,false,true);assert.ok(m.verify(j));
  assert.ok(m.qualification.fixtureQualify(d));assert.ok(m.release(d));assert.ok(m.deploy(d));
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
  assert.ok(m.fixturePlan(j));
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
    assert.equal(j.blueprint['@graph'].length,18);
    assert.equal(j.tasks.length,7);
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
  assert.ok(m.qualification.fixtureQualify(d));assert.ok(m.release(d));assert.deepEqual(d.live,before);
  assert.equal(m.activate(d),false);
  assert.equal(m.deploy(d,true),false);assert.equal(m.activate(d),false);
  assert.deepEqual(d.live,before);
  assert.ok(m.deploy(d));assert.ok(m.activate(d));
  assert.deepEqual(j.deployment.checks.map(a=>m.healthy(a.rows)),[false,true]);
});
test('Full tests are bound to the candidate, target, selected blueprint, test rows and smoke evidence',()=>{
  const {d,j}=batch();m.runReady(j,false,true);assert.ok(m.verify(j));
  assert.ok(m.qualification.fixtureQualify(d));
  for (const mutate of [
    job=>{m.latest(job).assembly.ux.reviewerOp='gte';}, job=>{m.lastRun(job).target='other';},
    job=>{job.r.policy='unrelated';}, job=>m.lastRun(job).rows.pop(),
    job=>{m.lastRun(job).rows[0].actual='different';}
  ]) {
    const copy=m.copy(d); mutate(copy.jobs[0]);assert.equal(m.release(copy),false);
  }
  assert.ok(m.qualification.fixtureQualify(d));assert.ok(m.release(d));assert.ok(m.deploy(d));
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
      for(const ref of [...node.refs].filter(Boolean))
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

const G=m.gov,K=m.kb,A=m.archive;
function acceptedSource(){
  const d=m.seed(),j=m.submit(d,d.revisions[0],true);
  assert.ok(G.approveSource(j,'gt','依据合成条款 S3，等额免审'));
  return {d,j};
}
test('BP/0.2 • dependency closure, claims, Element SAP and precise file impact',()=>{
  const d=m.seed(),b=K.bundle(d,d.revisions[0]),after=K.bundle(d,revise(d,{limit:'1400'}));
  assert.equal(b.items.length,23);assert.deepEqual(b.errors,[]);
  assert.equal(b.manifest.selected.length,b.items.length);
  const diff=K.changes(after,b).filter(x=>x.kind!=='保持');
  assert.deepEqual(diff.map(x=>x.id),['P1']);
  for(const id of ['R17','C8','W4','E1','SAP1','D0'])assert.ok(diff[0].impact.includes(id));
  assert.ok(!diff[0].impact.includes('S5'));
  assert.ok(K.validate(b.items.filter(x=>x.id!=='SAP1')).some(e=>e.includes('缺少 SAP')));
  assert.ok(K.validate(b.items.concat(b.items[0])).some(e=>e.includes('重复')));
  assert.ok(K.validate(b.items.filter(x=>x.id!=='S3')).some(e=>e.includes('悬空')));
  for(const [file,body] of Object.entries(b.files)){
    assert.ok(JSON.parse(body).id);
    const expected=createHash('sha1').update('blob '+Buffer.byteLength(body)+'\0').update(body).digest('hex');
    assert.equal(expected,b.manifest.files[file]);
  }
});
test('File findings need an answer and an independent decision before a new plan',()=>{
  const d=m.seed(),j=m.submit(d,d.revisions[0],true);
  assert.equal(m.plan(j),false);
  assert.equal(G.approveSource(j,'gte','我认为等额也审批'),false);
  assert.equal(G.openNotes(j)[0].file,'R17');
  assert.ok(G.resolve(j,1,'对照 S3 原文和 C8'));
  assert.equal(G.approveSource(j,'gt','需要单独关闭'),false);
  assert.ok(G.resolve(j,1));assert.ok(G.approveSource(j,'gt','同意原文'));
  assert.ok(G.supplement(j,'1850','补充样例'));assert.equal(m.plan(j),false);
  assert.ok(G.confirmDesign(j,'key','parallel','先冻结共享接口'));assert.ok(m.plan(j));
  assert.equal(m.start(j,'T01'),false);
  const broken=m.copy(j);broken.tasks[0].deps=['T07'];
  assert.equal(m.freezePlan(broken,'不应放行'),false);
  const conflict=m.copy(j);conflict.tasks[2].file=conflict.tasks[1].file;
  assert.ok(G.problems(conflict).includes('写集重叠'));
  assert.ok(G.revisePlan(j,'增加低额'));assert.ok(G.supplement(j,'9','补充样例'));
  assert.ok(G.confirmDesign(j,'key','parallel','确定用例'));assert.ok(m.plan(j));
  assert.ok(m.freezePlan(j,'检查通过'));assert.equal(j.review.history.length,1);
  const stale=m.copy(j);stale.liveEdges.pop();assert.equal(m.start(stale,'T01'),false);
  const drift=m.copy(j);drift.r.limit='1800';assert.equal(m.start(drift,'T01'),false);
  m.runReady(j,false,true);assert.equal(m.find(j,'T01').status,'review');assert.equal(m.start(j,'T03'),false);
  assert.ok(m.decide(j,'T01',false,'请明确单位'));assert.equal(m.start(j,'T01'),false);
  assert.ok(m.start(j,'T01','金额按本项目最小单位取整数'));assert.ok(m.complete(j,'T01'));
  const runs=m.find(j,'T01').runs;
  assert.notEqual(runs[0].sha,runs[1].sha);assert.equal(runs[1].response.previous,runs[0].sha);
  assert.ok(m.decide(j,'T01',true,'单位已核对'));m.runReady(j,false,true);
  assert.equal(m.find(j,'TV1').status,'review');assert.equal(m.start(j,'T06'),false);
  assert.ok(m.decide(j,'TV1',true,'独立数据复验'));m.runReady(j,false,true);assert.ok(m.verify(j));
  assert.deepEqual(m.lastRun(j).rows.slice(-2).map(x=>x.input),[1850,9]);
  m.find(j,'TV1').runs[0].decision.sha=runs[0].sha;assert.equal(m.release(d),false);
});
test('Returning to domain requires a new revision and preserves former feedback',()=>{
  const {d,j}=acceptedSource();assert.ok(G.returnSource(d,j,'补充条款'));
  assert.equal(m.submit(d,d.revisions[0],false),false);assert.equal(m.pending(d),undefined);
  const next=m.submit(d,revise(d,{policy:'补充后制度'}),true);
  assert.equal(next.resubmission.batch,j.key);assert.notEqual(next.source,j.source);
  assert.equal(next.review.phase,'source');assert.equal(j.stage,'cancelled');
});
function gitEvidence(t,j) {
  const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'tally-evidence-'));
  t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('git',args,{cwd,encoding:'utf8'}).trim();
  git('init','--quiet','--object-format=sha1');
  execFileSync('git',['fast-import','--quiet'],{cwd,input:A.stream(j.repo)});
  assert.equal(+git('rev-list','--count','--all'),j.repo.length);
  for(const c of j.repo) {
    assert.equal(git('rev-parse','refs/heads/'+c.branch),c.sha);
    assert.equal(git('show','-s','--format=%T',c.sha),c.root);
    assert.equal(git('show','-s','--format=%P',c.sha),c.parents.join(' '));
    for(const [p,data] of Object.entries(c.changes))assert.equal(git('show',c.sha+':'+p),data.trim());
  }
}
for (const mode of ['parallel','serial'])test('Real Git round-trip of '+mode+' topology, I02 repair and unchanged evidence',t=>{
  const {j}=acceptedSource();
  assert.ok(G.supplement(j,'1290','补充回放'));
  assert.ok(G.confirmDesign(j,'auto',mode,'工程复核'));assert.ok(m.plan(j));assert.ok(m.freezePlan(j,'计划复核'));
  j.stale=true;m.runReady(j,false,true);assert.equal(m.verify(j),false);assert.ok(m.repair(j));
  assert.equal(j.invalidated.includes('T04'),mode==='serial');
  m.runReady(j,false,true);assert.ok(m.verify(j));assert.equal(j.candidates.length,2);
  assert.equal(j.repo[0].root,j.source);gitEvidence(t,j);
});


const R=m.resources;
function configure(d,k,props,scope='domain',all=[d]){
  Object.assign(R.draft(d,scope,k).value,props);
  assert.equal(R.probe(d,scope,k),true);
  assert.equal(R.apply(all,d,scope,k),true);
}
test('Configuration • each form rejects invalid input, changed fields invalidate the proof',()=>{
  const d=m.seed(),before=R.effective(d);
  for(const [key,fields] of Object.entries({
    llm:{port:'2',timeout:'9000',model:'未安装的档位'},
    github:{rights:'只读',repo:'../sample',branch:'..'},
    agent:{parallel:'0',runner:'远程执行器（失联）',validator:'由构建者自验'},
    ci:{provider:'GitHub Actions',runner:'节点离线',minutes:'0'},
    sdk:{version:'0.12.0-preview',sim:'服务不可用'}
  })){
    const f=R.draft(d,'domain',key);Object.assign(f.value,fields);
    assert.equal(R.probe(d,'domain',key),false);
    assert.equal(R.apply([d],d,'domain',key),false);
    assert.ok(f.proof.rows.some(row=>!row.ok&&row.detail));
  }
  assert.deepEqual(before,R.effective(d));
  const f=R.draft(d,'base','agent');assert.ok(R.probe(d,'base','agent'));
  f.value.parallel='3';assert.equal(R.apply([d],d,'base','agent'),false);assert.equal(d.env.log.length,0);
});
test('Configuration • workspace defaults respect domain overrides, return to inheritance and audit',()=>{
  const d=m.seed(),other=m.seed('另一领域','ALT'),all=[d,other];
  configure(d,'llm',{provider:'关闭'});
  configure(other,'llm',{provider:'本地 Codex CLI',model:'codex-local',auth:'ref.codex.local'},'base',all);
  assert.equal(d.model,'关闭');assert.match(other.model,/codex-local/);
  R.draft(d,'domain','llm').inherit=true;
  configure(d,'llm',{});
  assert.equal(d.model,other.model);assert.equal(d.env.overrides.llm,undefined);
  assert.equal(d.env.log[0].before.provider,'关闭');assert.equal(d.env.log[0].inherit,true);
  assert.equal(other.env.log.length,1);
});
test('A batch can adopt before planning, then binds agent capacity, role, host, target, branch and model',()=>{
  const d=m.seed(),j=m.submit(d,d.revisions[0],true);
  const snapshot=m.copy(j.resources);
  configure(d,'agent',{parallel:'1',host:'Windows',tester:'仅确定性工具'});
  configure(d,'github',{repo:'test-{id}',owner:'sample',mode:'按运行分支',branch:'next'});
  configure(d,'llm',{model:'tally-code-7b'});
  assert.deepEqual(j.resources,snapshot);assert.equal(R.match(d,j),false);
  assert.ok(R.adopt(d,j));assert.ok(R.match(d,j));assert.ok(m.fixturePlan(j));
  const approved=m.copy(j.resources);
  configure(d,'agent',{parallel:'4'});assert.equal(R.adopt(d,j),false);
  m.runReady(j);assert.ok(m.start(j,'T02'));assert.equal(m.start(j,'T03'),false);
  const r=m.find(j,'T02').runs[0];
  assert.match(r.branch,/run-/);assert.match(r.model,/7b/);assert.equal(r.host,'Windows');
  assert.equal(r.target,'sample/test-po@next');assert.ok(r.components.includes('approval@1.0.0'));
  assert.ok(m.pause(j,'T02'));assert.ok(m.start(j,'T03'));assert.equal(m.start(j,'T02'),false);
  m.complete(j,'T03');assert.ok(m.start(j,'T02'));m.complete(j,'T02');
  m.runReady(j,false,true);assert.equal(j.stage,'built');assert.deepEqual(j.resources,approved);
  assert.equal(m.find(j,'T04').runs[0].model,'仅确定性工具');
  assert.ok(m.verify(j));
});
test('CI receipts bind candidate, check suite, job commit and snapshot, including a lost node and retry',()=>{
  const d=m.seed();
  configure(d,'ci',{provider:'GitHub Actions',pipeline:'.github/workflows/verify.yml',trigger:'候选生成时自动运行'});
  const j=m.submit(d,d.revisions[0],true);
  assert.ok(m.fixturePlan(j));m.runReady(j,false,true);
  assert.equal(j.stage,'verified');assert.equal(j.runs.length,1);
  const ci=m.lastRun(j).ci;assert.equal(ci.provider,'GitHub Actions');assert.equal(ci.state,'PASSED');
  assert.equal(ci.commit,m.accepted(m.find(j,'T07')).sha);assert.equal(ci.profile,j.resources.key);
  ci.commit='wrong';assert.equal(m.gate(j),false);assert.equal(m.release(d),false);
  assert.equal(m.verify(j,'全部',true),false);assert.equal(m.lastRun(j).ci.state,'NO_RUNNER');
  assert.ok(m.lastRun(j).rows.every(row=>row.status==='NOT_RUN'));
  assert.equal(m.verify(j,'集成'),false);assert.equal(m.lastRun(j).ci.state,'PARTIAL');
  assert.ok(m.verify(j));assert.equal(j.runs.length,4);assert.ok(m.qualification.fixtureQualify(d));assert.ok(m.release(d));
});
test('Version choices • SDK, source, trial identity, inputs and private copy isolation',()=>{
  const d=m.seed(),other=m.seed('第二领域','ALT'),c=R.find(d,'validity');
  assert.equal(R.list(d).length,10);
  for(const [id,v] of [['validity','1.2.0-rc.1'],['validity','0.9.0'],['stamp','1.1.0']]){
    const p=R.trial(d,id,v,0);assert.ok(p.block);assert.equal(R.pin(d,id,v,p),false);
  }
  const p=R.trial(d,c.id,'1.1.0',4);assert.match(p.result,/待补证/);
  assert.equal(R.trial(d,c.id,'1.0.0',4).result,'已过期');
  assert.equal(R.pin(d,'approval','1.1.0',p),false);
  d.draft.limit='1500';assert.equal(R.pin(d,c.id,'1.1.0',p),false);
  d.draft.limit='1000';assert.ok(R.pin(d,c.id,'1.1.0',p));
  assert.ok(R.undo(d));assert.equal(R.pins(d).validity,'1.0.0');
  const fork=R.derive(d,c,'1.1.0','私有检查');assert.equal(fork.from,c.id);
  assert.equal(fork.versions.length,1);assert.equal(R.find(other,fork.id),undefined);
  assert.equal(R.derive(d,c,'1.1.0','私有检查'),false);assert.equal(R.trial(d,c.id,'1.1.0',333),null);
});
test('Version-only rebuild • test the actual reference, preserve old orders through activation and rollback',()=>{
  const d=m.seed();install(d);m.order(d,2000);
  const old=m.copy(d.live),v=d.revisions[0];
  assert.equal(m.kind(d,v),'same');
  const p=R.trial(d,'approval','1.1.0',0);assert.ok(R.pin(d,p.id,p.v,p));
  assert.equal(m.kind(d,v),'components');assert.equal(m.applyAssets(d,v),false);
  const j=m.submit(d,v,true);assert.ok(m.fixturePlan(j));m.runReady(j,false,true);
  assert.ok(m.find(j,'T02').out.dependencies.includes('approval@1.1.0'));
  assert.ok(m.verify(j));assert.ok(m.lastRun(j).rows.some(row=>row.input==='approval@1.1.0'&&row.status==='PASS'));
  assert.deepEqual(d.live,old);assert.ok(m.qualification.fixtureQualify(d));assert.ok(m.release(d)&&m.deploy(d)&&m.activate(d));
  assert.equal(d.live.components.approval,'1.1.0');assert.deepEqual(d.orders[0].at,old);
  assert.ok(m.rollback(d));assert.deepEqual(d.live,old);
});
test('Queued handoff retains the reviewed defaults until an explicit pre-plan adoption',()=>{
  const d=m.seed(),v=d.revisions[0];
  assert.equal(m.submit(d,v,false),'queued');
  configure(d,'agent',{parallel:'2'});
  assert.ok(R.pin(d,'validity','1.1.0',R.trial(d,'validity','1.1.0',4)));
  const j=m.sync(d);
  assert.equal(j.resources.config.agent.parallel,'4');
  assert.equal(j.resources.components.validity,'1.0.0');
  assert.ok(R.adopt(d,j));
  assert.equal(j.resources.config.agent.parallel,'2');
  assert.equal(j.resources.components.validity,'1.1.0');
});

test('Release qualification keeps CI, independent review, business acceptance, freeze and independent cases distinct',()=>{
  const {d,j}=batch(),q=m.qualification; m.runReady(j,false,true);assert.ok(m.verify(j));
  assert.equal(m.release(d),false);
  assert.equal(q.freeze(d,'too early'),false);assert.equal(q.independent(d),false);
  assert.equal(q.prepare(d,true),false);assert.equal(q.review(d,'technical',true,'failed preview'),false);
  assert.ok(q.prepare(d));assert.ok(q.review(d,'technical',true,'checked package'));
  assert.ok(q.review(d,'business',false,'needs clarification'));assert.equal(q.freeze(d,'denied'),false);
  assert.ok(q.review(d,'business',true,'checked journey and prior records'));
  assert.equal(q.freeze(d,''),false);assert.ok(q.freeze(d,'bound current candidate'));
  assert.equal(q.independent(d,'missing'),false);assert.equal(m.release(d),false);
  assert.ok(q.independent(d));assert.ok(q.qualified(j));
  const records=m.copy(j.qualification);
  assert.ok(m.verify(j));assert.equal(q.qualified(j),false);assert.equal(m.release(d),false);
  assert.deepEqual(j.qualification,records);
  assert.ok(q.fixtureQualify(d));assert.ok(m.release(d));
  const packet=m.copy(j.lock.packet);j.lock.packet.identity.commit='stale';
  assert.equal(m.deploy(d),false);j.lock.packet=packet;
  assert.ok(m.deploy(d));assert.ok(m.activate(d));
});
test('Release package index refers to the actual exported bytes and is frozen through deployment',()=>{
  const {d,j}=batch(),q=m.qualification;m.runReady(j,false,true);assert.ok(m.verify(j)&&q.fixtureQualify(d)&&m.release(d));
  const packet=m.copy(j.lock.packet);assert.ok(m.deploy(d)&&m.activate(d));
  assert.deepEqual(j.lock.packet,packet);
  const files=m.archive.evidence(m.gov.bundleOf(j),j,fs.readFileSync(path.join(__dirname,'BLUEPRINT.md'),'utf8'));
  for(const item of packet.files){assert.ok(files[item.path],item.path);assert.equal(m.archive.blob(files[item.path]),item.digest,item.path);}
});
test('Rejected business acceptance can return to the same domain, preserving old app and failed candidate',()=>{
  const d=m.seed();install(d);const old=m.copy(d.live);
  const {j}=batch(d,revise(d,{op:'gte'}));m.runReady(j,false,true);assert.ok(m.verify(j));
  const q=m.qualification;assert.ok(q.prepare(d)&&q.review(d,'business',false,'等额业务口径需要补充'));
  assert.ok(q.returnBusiness(d,'等额业务口径需要补充'));assert.equal(j.stage,'cancelled');
  assert.equal(d.feedback.file,'C8');assert.deepEqual(d.live,old);assert.equal(m.pending(d),undefined);
  assert.equal(m.submit(d,d.revisions[1],true),false);assert.ok(m.submit(d,revise(d,{policy:'补充依据'}),true));
});
