import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ready,asking,KEEP,LOCAL} from '../B02/fixtures.mjs'
import {passing,required,load,failed} from '../B03/fixtures.mjs'
import {composeWorkflow,checkInput,renderInput,WorkflowStop} from '../../../../packages/tally-engineering-business/src/workflows/index.ts'
const criteria=await ready(),awaiting=await asking()
const source=criteria.criteria[0].proofs[0].ref
const piece=(id,produces,consumes=[])=>({id,goal:'修正导出 '+id,produces,consumes,inputs:[],
  executor:{mode:'agent',adapterId:'codex',profileRevision:2,capabilities:['edit'],writeSet:['src/'+id+'.ts']}})
const plan=(change={},intent={},c=criteria)=>composeWorkflow({
  revision:2,baseline:'1'.repeat(40),builder:'alice',reviewer:'bob',required:['snapshot','no-extra-files'],
  facts:{options:[KEEP,{...LOCAL,readOnlyTriggersWrite:true}]},factRefs:[source],
  readiness:{ready:true,verdict:{kind:'ready',readOnly:false}},steps:[piece('fix',['patch'])],...change},
  {kind:'fix',phase:'implementation',...intent},c)
const stops=(code,cb)=>assert.throws(cb,e=>e instanceof WorkflowStop&&e.code===code)
test('decision from actual B01/B02 changes the executor input, not just a status',()=>{
  const [a]=plan({facts:{options:[KEEP,LOCAL]}}),[b]=plan()
  assert.deepEqual(a.packet.allowed,['keep','local'])
  assert.deepEqual(b.packet.allowed,['keep'])
  assert.equal(b.packet.excluded[0].excluded.because,'READ_TRIGGERS_WRITE')
  assert.equal(checkInput(b,renderInput(a)),false)
  assert.equal(checkInput(b,renderInput(b)),true)
  assert.match(renderInput(b),/READ_TRIGGERS_WRITE/)
  assert.equal(b.packet.criteria[0].forbidden,criteria.criteria[0].forbidden)
  assert.deepEqual(b.packet.required,['snapshot','no-extra-files'])
  assert.equal(b.digest,plan({displayName:'changed'})[0].digest)
  const altered=structuredClone(b)
  altered.packet.excluded=[]
  assert.equal(checkInput(altered,renderInput(altered)),false)
  assert.equal(checkInput(b,renderInput(altered)),false)
  assert.equal(checkInput(b,renderInput(plan({revision:3})[0])),false)
})
test('one small change stays local, only consumed outputs produce edges',()=>{
  assert.equal(plan().length,1)
  const items=plan({steps:[piece('join',['package'],['a','b']),piece('A',['a']),piece('B',['b'])]})
  assert.deepEqual(items.map(p=>p.node.key.taskId),['A','B','join'])
  assert.deepEqual(items.map(p=>p.node.dependsOn.map(d=>d.taskId)),[[],[],['A','B']])
  assert.deepEqual(items[2].packet.edges,[{task:'A',artifact:'a'},{task:'B',artifact:'b'}])
  assert.ok(items.every(p=>p.packet.factRefs[0].digest===source.digest))
  stops('MISSING_ARTIFACT',()=>plan({steps:[piece('one',['b'],[source.refId])]}))
  stops('AMBIGUOUS_OUTPUT',()=>plan({steps:[piece('A',['b']),piece('B',['b'])]}))
  stops('CYCLE',()=>plan({steps:[piece('A',['a'],['b']),piece('B',['b'],['a'])]}))
})
test('distinct goal branches and five phases are plans only',()=>{
  for(const [kind,workflow] of [['feature','W03'],['fix','W08'],['refactor','W05'],['maintenance','W20']]){
    const [p]=plan({},{kind})
    assert.ok(p.packet.methods.includes(workflow))
    assert.equal(p.node.executor.adapterId,'codex')
    assert.equal(p.packet.kind,kind)
  }
  for(const phase of ['requirements','architecture','implementation','testing','operations'])
    assert.equal(plan({},{phase})[0].node.key.phase,phase)
  assert.deepEqual(plan({skip:{reason:'合同已覆盖',evidence:source},optional:true}),[])
  stops('SKIP_DENIED',()=>plan({skip:{reason:'',evidence:source}}))
})
test('no self-review, ambiguous targets, old readiness, or execution by default',async()=>{
  stops('SELF_REVIEW',()=>plan({reviewer:'alice'}))
  stops('NO_FEASIBLE_OPTION',()=>plan({facts:{options:[{...KEEP,readOnlyTriggersWrite:true}]}}))
  stops('CRITERIA_UNRESOLVED',()=>plan({}, {},awaiting))
  stops('NOT_READY',()=>plan({readiness:{ready:false,verdict:{kind:'stopped',reason:'DEPENDENCY'}}}))
  stops('OBLIGATIONS',()=>plan({required:[]}))
  stops('MISSING_SOURCE',()=>plan({factRefs:[]}))
  stops('NO_PROGRESS',()=>plan({lastAttempt:{factsDigest:plan()[0].packet.factsDigest}}))
  stops('BAD_TASK',()=>plan({steps:[{...piece('bad',['a']),executor:{...piece('x',[]).executor,writeSet:['../elsewhere']}}]}))
})
test('B03 failure requires diagnosis, missing proof cannot silently dispatch a fix',async()=>{
  const {classifyEvidence}=await load()
  const obs=passing()
  obs.held.shift()
  const incomplete=classifyEvidence(required(),obs).value
  stops('EVIDENCE_GAP',()=>plan({prior:incomplete}))
  obs.held.push(failed('rec-1','export.snapshot',['rows','single-file']))
  const prior=classifyEvidence(required(),obs).value
  const previousCandidate=prior.candidate
  stops('DIAGNOSIS_REQUIRED',()=>plan({prior,previousCandidate}))
  const diagnostic={verdict:prior.digest,reproduction:'restore at 600',rejected:['stale snapshot'],next:'verify write order',probe:source}
  const [p]=plan({prior,diagnostic,previousCandidate})
  assert.equal(p.packet.diagnostic.next,diagnostic.next)
  stops('DIAGNOSIS_REQUIRED',()=>plan({prior,previousCandidate,diagnostic:{...diagnostic,verdict:'stale'}}))
})
test('an older independent report cannot diagnose a different candidate',async()=>{
  const {classifyEvidence}=await load()
  const obs=passing()
  obs.held[0]=failed('rec-1','export.snapshot',['rows','single-file'])
  const prior=classifyEvidence(required(),obs).value
  const diagnostic={verdict:prior.digest,reproduction:'fail',rejected:['a'],next:'b',probe:source}
  stops('STALE_CANDIDATE',()=>plan({prior,diagnostic,previousCandidate:{...prior.candidate,tree:'e'.repeat(40)}}))
})
test('renaming evidence is not progress but the full label stays sealed',()=>{
 const [old]=plan(),factRefs=[{...source,label:'renamed'}]
 stops('NO_PROGRESS',()=>plan({factRefs,lastAttempt:old.packet}))
 stops("NO_PROGRESS",()=>plan({factRefs:[source,source],lastAttempt:old.packet}))
 assert.notEqual(plan({factRefs})[0].digest,old.digest)
})
test('presentation changes inside criteria and reordering options are not new facts',()=>{
 const [old]=plan(),lastAttempt=old.packet,c=structuredClone(criteria)
 c.criteria[0].proofs[0].ref.label='renamed'
 stops('NO_PROGRESS',()=>plan({lastAttempt},{},c))
 stops('NO_PROGRESS',()=>plan({lastAttempt,facts:{options:[{...LOCAL,readOnlyTriggersWrite:true},KEEP]}}))
})
