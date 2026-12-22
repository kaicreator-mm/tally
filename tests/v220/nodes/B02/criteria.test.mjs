// The criteria are B01's, read as B01 concluded them. Until they are concluded, nothing is weighed.
import test from 'node:test'
import assert from 'node:assert/strict'
import {KEEP,LOCAL,asking,blocked,compare,load,ready,refused} from './fixtures.mjs'

test('criteria with an open question: the options are not judged and the question comes first',async()=>{
  const decision=await compare(await asking(),{options:[KEEP,LOCAL]})
  assert.deepEqual([decision.status,decision.chosen,decision.tradeoff],['NEEDS_CRITERIA',null,null])
  assert.deepEqual(decision.options.map(item=>[item.standing,item.excluded]),[['UNJUDGED',undefined],['UNJUDGED',undefined]])
  assert.deepEqual(decision.undecided,['export.file@1'])
})

test('criteria stopped on a gap: the gap is what comes first',async()=>{
  const decision=await compare(await blocked(),{options:[KEEP,LOCAL]})
  assert.deepEqual([decision.status,decision.undecided],['NEEDS_CRITERIA',['APPROVAL_MISSING:export.file']])
})

test('concluded criteria are named as what the options were weighed against',async()=>{
  const criteria=await ready()
  const decision=await compare(criteria,{options:[KEEP,LOCAL]})
  assert.deepEqual(decision.criteria,{revision:criteria.revision,baseline:criteria.baseline.digest,status:'ready'})
})

test('a check may not name a criterion the criteria do not hold',async()=>{
  const criteria=await ready()
  const {compareOptions}=await load()
  const probe={criterion:'nobody.holds',test:{repoId:'kaicreator-mm/tally',path:'a.ts'},holds:false}
  const local={...LOCAL,probes:[probe]}
  refused(compareOptions(criteria,{held:{options:[KEEP,local]}}),'facts.held.options[1].probes[0].criterion')
})

test('the criteria are read as B01 returns them, and nothing else passes as criteria',async()=>{
  const criteria=await ready()
  const {compareOptions}=await load()
  assert.equal(compareOptions(criteria,{held:{options:[KEEP]}}).ok,true)
  refused(compareOptions({status:'ready'},{held:{options:[KEEP]}}),'criteria')
  refused(compareOptions({...criteria,status:'DONE'},{held:{options:[KEEP]}}),'criteria.status')
  refused(compareOptions({...criteria,criteria:'none'},{held:{options:[KEEP]}}),'criteria.criteria')
  refused(compareOptions(criteria,{options:[KEEP]}),'facts.held')
})
