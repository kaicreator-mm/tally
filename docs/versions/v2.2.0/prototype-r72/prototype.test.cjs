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
  m.build(j,false);m.verify(j,false);
  assert.ok(m.release(d));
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
test('J05 • blocked, wrong binding and activation are distinct',()=>{
  const d=m.seed(),j=m.submit(d,d.revisions[0],true);
  m.verify(j,false);assert.equal(j.stage,'plan');
  m.build(j,true);m.verify(j,false);assert.equal(m.release(d),false);
  m.build(j,false);m.verify(j,true);assert.equal(m.release(d),false);
  m.verify(j,false);assert.equal(m.activate(d),false);
  assert.ok(m.release(d));assert.equal(d.live,null);
  d.incident=true;assert.equal(m.activate(d),false);
  d.incident=false;assert.ok(m.activate(d));
  assert.deepEqual(j.attempts.map(a=>a.ok),[false,true,false,true]);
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
