import test from 'node:test'
import assert from 'node:assert/strict'
import {ready,LOCAL,KEEP} from '../B02/fixtures.mjs'
import {proposePhase} from '../../../../packages/tally-engineering-business/src/phase-plans/index.ts'
import {applyPatch,graphDigest} from '../../../../packages/tally-engineering-business/src/impact/index.ts'

const criteria=await ready(),ref=criteria.criteria[0].proofs[0].ref
const profile=(mode,capabilities,writeSet=[])=>({mode,adapterId:mode,...(mode==='agent'?{profileRevision:1}:{}),capabilities,writeSet})
const policy={defaultModule:'src/module',revision:4,baseline:'b'.repeat(40),builder:'a',reviewer:'b',required:['noDuplicate'],
  factRefs:[ref],facts:{options:[KEEP,{...LOCAL,readOnlyTriggersWrite:true}]},
  readiness:{ready:true,verdict:{kind:'ready',readOnly:false}},
  profiles:[profile('agent',['code','unit','test-plan','scripts'],['src/module','scripts/deploy','scripts/rollback']),
    profile('ci',['integration','startup','system','acceptance','staging','cutover','health']),
    profile('human',['review','approve'])]}
for(const [phase,drop,input] of [['operations','OP','accepted'],['testing','Q3','runnable'],['implementation','D1','architecture']]){
  test('a patch cannot remove the only producer of a mandatory phase artifact in '+phase,()=>{
    const {graph,exit}=proposePhase({phase,kind:'fix',goal:'恢复订单导出',criteria},policy,[{kind:input,ref,verified:true}])
    const guard={expectedRevision:graph.revision,baseDigest:graphDigest(graph),exit,unresolvedEffects:[],later:[],
      ...(phase==='operations'?{cutover:'SWITCH',health:['HEALTH']}:{})}
    const key=graph.nodes.find(n=>n.key.taskId===drop).key
    assert.throws(()=>applyPatch(graph,{op:'remove',key},guard),e=>e?.name==='WorkflowStop')
  })
}
test('a changed exit cannot permit removing the runnable build',()=>{
 const {graph}=proposePhase({phase:'implementation',kind:'fix',goal:'恢复订单导出',criteria},policy,[{kind:'architecture',ref,verified:true}])
 const guard={expectedRevision:graph.revision,baseDigest:graphDigest(graph),exit:'D1',unresolvedEffects:[],later:[]}
 const key=graph.nodes.find(n=>n.key.taskId==='IT').key
 assert.throws(()=>applyPatch(graph,{op:'remove',key},guard),/MISSING_PRODUCER/)
})
