import test from 'node:test'
import assert from 'node:assert/strict'
import {ready,LOCAL,KEEP} from '../B02/fixtures.mjs'
import {proposePhase} from '../../../../packages/tally-engineering-business/src/phase-plans/index.ts'
import {checkInput,renderInput} from '../../../../packages/tally-engineering-business/src/workflows/index.ts'
const criteria=await ready(),source=criteria.criteria[0].proofs[0].ref
const exec=(mode,capabilities,writeSet=[])=>({mode,adapterId:mode,...(mode==='agent'?{profileRevision:1}:{}),capabilities,writeSet})
const policy={defaultModule:'src/modules',revision:4,baseline:'b'.repeat(40),builder:'a',reviewer:'b',required:['noDuplicate'],
  factRefs:[source],facts:{options:[KEEP,{...LOCAL,readOnlyTriggersWrite:true}]},
  readiness:{ready:true,verdict:{kind:'ready',readOnly:false}},
  profiles:[exec('agent',['document','design','code','unit','test-plan','scripts'],['src/modules','scripts/deploy','scripts/rollback']),
    exec('ci',['integration','startup','system','acceptance','staging','cutover','health']),
    exec('human',['review','approve'])]}
const artifacts=['product','architecture','runnable','accepted'].map(kind=>({kind,ref:source,verified:true}))
const plan=(phase,change={},policyChanges={},outputs=artifacts)=>proposePhase(
  {phase,kind:'fix',goal:'恢复订单导出',criteria,...change},{...policy,...policyChanges},outputs)
test('five phase exits, never default to a blueprint, verified reports allow small test scope',()=>{
  for(const [phase,exit] of Object.entries({requirements:'PRD',architecture:'ARCH',implementation:'IT',testing:'QA',operations:'HEALTH'})){
    const r=plan(phase)
    assert.equal(r.exit,exit)
    assert.ok(r.actions.every(a=>checkInput(a,renderInput(a))))
    assert.ok(r.actions.every(a=>a.packet.excluded[0].excluded.because==='READ_TRIGGERS_WRITE'))
    assert.ok(r.actions.every(a=>a.packet.required.includes('noDuplicate')))
    assert.ok(r.graph.nodes.every(n=>!n.goal.includes('蓝图')))
  }
  assert.deepEqual(plan('implementation').graph.nodes.map(n=>n.key.taskId),['D1','IT'])
  assert.deepEqual(plan('testing',{acceptReport:true},{},[...artifacts,{kind:'system-report',verified:true,ref:source}]).graph.nodes.map(n=>n.key.taskId),['QA'])
  assert.throws(()=>plan('testing',{acceptReport:true}),/INPUT/)
})
test('parallel tasks consume the actual plan, approval follows both reports and precedes cutover',()=>{
  const deps=(p,k)=>p.graph.nodes.find(n=>n.key.taskId===k).dependsOn.map(k=>k.taskId)
  const qa=plan('testing'),ops=plan('operations')
  assert.deepEqual(deps(qa,'Q2'),['Q1'])
  assert.deepEqual(deps(qa,'Q3'),['Q1'])
  assert.deepEqual(deps(qa,'QA'),['Q2','Q3'])
  assert.deepEqual(deps(ops,'O1'),[])
  assert.deepEqual(deps(ops,'O2'),[])
  assert.deepEqual(deps(ops,'O3'),['O1','O2'])
  assert.deepEqual(deps(ops,'SWITCH'),['OP'])
  assert.deepEqual(deps(ops,'HEALTH'),['SWITCH'])
  assert.equal(plan('operations',{scriptsOnly:true}).exit,'SCRIPTS')
})
test('no unsafe capability substitutes, missing inputs or write conflicts',()=>{
  assert.throws(()=>plan('implementation',{}, {profiles:[policy.profiles[0]]}),/CAPABILITY/)
  assert.throws(()=>plan('operations',{}, {},[...artifacts.slice(0,-1),{kind:'accepted',ref:source,verified:false}]),/INPUT/)
  assert.throws(()=>plan('implementation',{modules:['src/modules','src/modules/io']}),/WRITE_CONFLICT/)
  assert.throws(()=>plan('implementation',{modules:['other']}),/CAPABILITY/)
  assert.throws(()=>plan('testing',{}, {profiles:[...policy.profiles.slice(0,1),exec('ci',['system','unit']),policy.profiles[2]]}),/CAPABILITY/)
  assert.throws(()=>plan('requirements',{}, {knowledge:{complete:false}}),/INCOMPLETE/)
})
test('skips have an explicit authority and keep the evidence',()=>{
  const skip={reason:'沿用已批准方案',evidence:source}
  assert.throws(()=>plan('architecture',{skip}),/SKIP_DENIED/)
  assert.throws(()=>plan('implementation',{skip},{optional:true}),/SKIP_DENIED/)
  assert.throws(()=>plan('architecture',{skip:{...skip,reason:''}},{optional:true}),/SKIP_DENIED/)
  const skipped=plan('architecture',{skip},{optional:true})
  assert.equal(skipped.graph,null)
  assert.deepEqual(skipped.skip,skip)
})
test('an unrelated approved document cannot justify skipping architecture',()=>{
  const skip={reason:'复用',evidence:source}
  assert.throws(()=>plan('architecture',{skip},{optional:true},[artifacts[0]]),/SKIP_DENIED/)
  assert.throws(()=>plan('implementation',{}, {defaultModule:undefined}),/TARGET_REQUIRED/)
})
test('a skip cannot borrow a verified digest from another origin',()=>{
 const skip={reason:'复用',evidence:{...source,origin:'different'}}
 assert.throws(()=>plan('architecture',{skip},{optional:true}),/SKIP_DENIED/)
})
