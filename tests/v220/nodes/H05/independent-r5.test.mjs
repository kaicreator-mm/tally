import test from 'node:test'
import assert from 'node:assert/strict'
import {createOperations} from '../../../../apps/tally-host/src/operations/index.ts'
test('the result snapshot itself cannot predate the trusted minimum revision',()=>{
 const a={owner:true,authorized:true,qualified:true,continuous:true,minimumRevision:8,remaining:2,runId:'r',
    operationId:'o',expectedKey:'k',slot:'push',subject:'builder',delivered:{runId:'r',revision:4}}
 let acks=0
 const root={
  inspect:id=>({id,revision:8,phase:'SUCCEEDED'}),
  readResult:id=>({run:{id,revision:4,phase:'SUCCEEDED'},outcome:{status:'COMPLETE',value:9},resultRevision:4}),
  acknowledgeResult:id=>{acks++;return {id,revision:9,phase:'SUCCEEDED'}}
 }
 const op=createOperations(root,()=>a)
 assert.throws(()=>op.acknowledgeResult('r',4))
 assert.equal(acks,0)
})
