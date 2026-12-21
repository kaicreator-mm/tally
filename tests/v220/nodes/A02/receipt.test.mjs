import test from 'node:test'
import assert from 'node:assert/strict'
import * as c from '../../../../packages/tally-contracts/src/index.ts'
const task={kind:'OBJECT',projectId:'P',versionId:'v1',objectKind:'TASK',id:'T1'}
const receipt={schemaVersion:1,operationId:'op',action:'start',scope:task,state:'ACCEPTED',revision:4,evidenceRefs:[],nextAllowedActions:[]}
const refused=r=>{const x=c.parseReceipt(r);assert.equal(x.ok,false);return x.error.path}

test('a 202 acknowledgement is pending and is never a success',()=>{
  const r=c.parseReceipt(receipt)
  assert.deepEqual([r.ok,r.value.state,c.receiptOutcome(r.value.state)],[true,'ACCEPTED','pending'])
  assert.deepEqual([...c.RECEIPT_STATES].map(c.receiptOutcome),['pending','pending','pending','succeeded','failed','unknown','quarantined'])
  assert.notEqual(c.receiptOutcome('ACCEPTED'),'succeeded')
})
test('only a trusted result completes an operation',()=>{
  assert.equal(refused({...receipt,state:'SUCCEEDED'}),'evidenceRefs')
  assert.equal(c.parseReceipt({...receipt,state:'SUCCEEDED',evidenceRefs:['ev:1']}).ok,true)
  assert.equal(c.parseReceipt({...receipt,state:'FAILED'}).ok,true)
  assert.equal(c.parseReceipt({...receipt,state:'QUARANTINED'}).ok,true)
})
test('a receipt never targets a set, a wrong action or a client verdict',()=>{
  assert.equal(refused({...receipt,scope:{kind:'VISIBLE_SET'}}),'scope')
  assert.equal(refused({...receipt,action:'nope'}),'action')
  assert.equal(refused({...receipt,action:'freezeGraph'}),'action')
  assert.equal(refused({...receipt,state:'DONE'}),'state')
  assert.equal(refused({...receipt,passed:true}),'$')
  assert.equal(refused({...receipt,nextAllowedActions:['createVersion']}),'nextAllowedActions')
  assert.equal(refused({...receipt,operationId:' '}),'operationId')
  assert.equal(c.parseReceipt({...receipt,nextAllowedActions:['pause','resume']}).ok,true)
})
