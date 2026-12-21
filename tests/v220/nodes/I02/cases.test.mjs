import test from 'node:test'
import assert from 'node:assert/strict'
import {runJourney,assess,journeys} from '../../cross-stage/run.mjs'
test('all L3 paths are mandatory and the last observation is authoritative',()=>{
 assert.deepEqual(Object.keys(journeys),['J01','J02','J03','J04','J05','J06','J07','J08'])
 const target={key:{projectId:'orders',versionId:'v1',phase:'implementation',taskId:'D2'},candidate:'a'.repeat(40),deployment:'test'}
 const rows=Object.keys(journeys).map(journey=>({...target,journey,status:'PASS',seq:1}))
 assert.equal(assess(target,rows),'COVERED')
 for(const mutation of [{status:'FAIL'},{status:'UNKNOWN'},{candidate:'b'.repeat(40)},{deployment:'other'},{key:{...target.key,projectId:'other'}}]){
  assert.equal(assess(target,[...rows,{...rows[5],seq:2,...mutation}]),'HOLD')
 }
 assert.equal(assess(target,rows.slice(1)),'HOLD')
 assert.equal(assess(target,[...rows,rows[0]]),'HOLD')
})
for(const id of ['J01','J02','J03','J04','J05','J06','J07','J08']){
 test(id+' isolated repository, host round trip and regression suite',{timeout:49000},async()=>{
  const traces=await runJourney(id)
  assert.equal(traces.length,journeys[id].length+1)
  assert.ok(traces.every(x=>x.status==='PASS'&&x.journey===id))
  const {before,after,checkpoint,replayed,history,key}=traces[0]
  assert.equal(checkpoint,replayed)
  assert.equal(key.taskId,'D2')
  assert.equal(history,1)
  assert.equal(before,after)
  assert.ok(traces.slice(1).every(r=>r.passed>0&&r.passed===r.tests))
 })
}
