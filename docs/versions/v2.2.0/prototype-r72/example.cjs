'use strict';
// A self-contained review trace through a failed candidate and its successor.
const m=require('./model.js'),G=m.gov,A=m.archive;
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const d=m.seed('采购协同','PO');
const base=m.submit(d,d.revisions[0],true);
assert.ok(m.fixturePlan(base));
m.runReady(base,false,true);
assert.ok(m.verify(base)&&m.qualification.fixtureQualify(d)&&m.release(d)&&m.deploy(d)&&m.activate(d));
m.order(d,1000);
d.draft.op='gte';d.tested=m.copy(d.draft);
const j=m.submit(d,m.save(d,true),true);
assert.ok(G.comment(j,'R17','新条款对正好 1000 的采购如何处理？'));
assert.ok(G.resolve(j,1,'S3 规定达到阈值即交主管，C8 必须覆盖主管端待办。'));
assert.ok(G.resolve(j,1));
assert.ok(G.approveSource(j,'gte','核对 S3 第 3 条及 C8。新单等额需要审批。'));
assert.ok(G.supplement(j,'1420','常见采购单金额'));
assert.ok(G.requireReview(j,'T03','业务端复核人','端绑定是否与公开契约一致？'));
assert.ok(G.confirmDesign(j,'key','parallel','复用普通报价。以共享决策契约并行生成审批包、端和测试。'));
assert.ok(m.plan(j)&&m.freezePlan(j,'确认独立写集及 TV1 验包前置，按计划调度。'));
function execute(){
  for(let i=0;i<20&&j.stage==='tasks';i++){
    m.runReady(j,false,true);
    for(const t of j.tasks.filter(t=>t.status==='review')){
      assert.ok(m.decide(j,t.id,true,t.id==='T03'&&!j.repair?'样例故意漏检比较方式，仅核对公开入口与身份。':'已验证 '+t.accept));
    }
  }
  assert.equal(j.stage,'built');
}
j.stale=true;execute();assert.equal(m.verify(j),false);
assert.deepEqual(m.lastRun(j).rows.filter(r=>r.status==='FAIL').map(r=>r.id),['I02']);
assert.ok(m.repair(j));execute();assert.ok(m.verify(j));
assert.ok(m.qualification.fixtureQualify(d));assert.ok(m.release(d));assert.equal(m.deploy(d,true),false);assert.ok(m.deploy(d));assert.ok(m.activate(d));
assert.equal(m.order(d,1000).state,'待主管审批');
assert.ok(m.incident(d)&&m.diagnose(d,'probe')&&m.diagnose(d,'fix')&&m.diagnose(d,'probe'));
const files=A.evidence(G.bundleOf(j),j,fs.readFileSync(path.join(__dirname,'BLUEPRINT.md'),'utf8'));
files['evidence/operations.json']=A.json({attempts:d.faults,events:d.tech,orders:d.orders});
const output=process.argv[2]||'Tally-v2.2.0-Blueprint-Example.zip';
fs.writeFileSync(output,A.zip(files));
console.log(output,Object.keys(files).length+' files',j.repo.length+' commits',j.manifest.sourceTree);
