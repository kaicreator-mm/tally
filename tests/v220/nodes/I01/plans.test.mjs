import test from 'node:test'
import assert from 'node:assert/strict'
import {ready,LOCAL,KEEP} from '../B02/fixtures.mjs'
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
import {bindWorkflow} from '../../../../apps/tally-host/src/routes/index.ts'
const generate=(kind,phase,projectId='orders')=>bindWorkflow(null,null,{actor:'a',projectId,versionId:'V2',phase},
 {phase:()=>[{kind,phase,goal:'恢复订单导出',criteria},policy,artifacts]}).propose()
for(const kind of ['feature','fix','refactor','maintenance'])test('workflow '+kind+' across all five stages with isolated input',()=>{
 for(const phase of ['requirements','architecture','implementation','testing','operations']){
  const plan=generate(kind,phase)
  assert.ok(plan.graph.nodes.length)
  assert.equal(plan.graph.phase,phase)
  for(const a of plan.actions){
   assert.equal(checkInput(a,renderInput(a)),true)
   assert.equal(checkInput(a,renderInput(a)+'extra'),false)
  }
  assert.throws(()=>generate(kind,phase,'elsewhere'),/FORBIDDEN/)
 }
})
