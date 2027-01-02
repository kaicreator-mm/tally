import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {world,dataRows,createProject} from './helpers.mjs'

const ok=(reply,status=200)=>{assert.equal(reply.status,status,JSON.stringify(reply.body));return reply.body}
const RUN_LOCK='ab'.repeat(32)
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function until(fn,timeout=25000){
 const end=Date.now()+timeout
 let last
 while(Date.now()<end){
  try{const value=await fn();if(value)return value}catch(error){last=error}
  await sleep(70)
 }
 throw last??Error('TIMEOUT')
}

test('G01-13 old effect/attempt cannot observe, cancel, recover or deliver the newer attempt',async t=>{
 const w=await world(t,{r11:{devices:['cpu-0']}})
 const read=ok(await w.r11.get(w.scope))
 const plan=ok(await w.r11.post(w.scope,{action:'plan',revision:read.revision,kind:'cpu-fixture',runLock:RUN_LOCK,
  steps:2,checkpointAt:1,holdAfterCheckpoint:true,taskId:'cpu-fixture',device:'cpu-0'}))
 const first=ok(await w.r11.post(w.scope,{action:'submit',revision:plan.revision,planId:plan.planId,confirm:true}))
 const oldEffect=first.effect
 const checkpoint=await until(async()=>{
  ok(await w.r11.post(w.scope,{action:'observe',revision:first.revision,effect:oldEffect,attempt:1}))
  const view=ok(await w.r11.get(w.scope))
  return view.attempts.find(row=>row.effect===oldEffect)?.checkpoints?.[0]??null
 })
 const identity=JSON.parse(readFileSync(join(w.directory,'r11','workers',oldEffect,'identity.json'),'utf8'))
 t.after(()=>{try{process.kill(identity.pid,'SIGKILL')}catch{}})
 const cancelled=ok(await w.r11.post(w.scope,{action:'cancel',revision:first.revision,effect:oldEffect,attempt:1}))
 const recovered=ok(await w.r11.post(w.scope,{action:'recover',revision:cancelled.revision,effect:oldEffect,attempt:1}))
 assert.equal(recovered.state,'failed')
 assert.equal(recovered.effect,oldEffect)
 assert.equal(recovered.attempt,1)
 const second=ok(await w.r11.post(w.scope,{action:'submit',revision:recovered.revision,planId:plan.planId,confirm:true,resume:true}))
 assert.equal(second.attempt,2)
 assert.notEqual(second.effect,oldEffect)
 assert.equal(second.checkpointId,checkpoint)
 const complete=await until(async()=>{
  const body=ok(await w.r11.post(w.scope,{action:'observe',revision:second.revision,effect:second.effect,attempt:2}))
  return body.state==='complete'?body:null
 })
 assert.equal(complete.attempt,2)
 // Exact effect+attempt resolution: old effect stays bound to attempt 1 and never targets attempt 2.
 ok(await w.r11.post(w.scope,{action:'observe',revision:second.revision,effect:oldEffect,attempt:2}),409)
 const oldObserved=ok(await w.r11.post(w.scope,{action:'observe',revision:second.revision,effect:oldEffect,attempt:1}))
 assert.equal(oldObserved.state,'failed')
 assert.equal(oldObserved.effect,oldEffect)
 assert.equal(oldObserved.attempt,1)
 const newObserved=ok(await w.r11.post(w.scope,{action:'observe',revision:second.revision,effect:second.effect,attempt:2}))
 assert.equal(newObserved.state,'complete')
 assert.equal(newObserved.attempt,2)
 ok(await w.r11.post(w.scope,{action:'deliver',revision:second.revision,effect:oldEffect,attempt:1,confirm:true}),409)
 ok(await w.r11.post(w.scope,{action:'deliver',revision:second.revision,effect:second.effect,attempt:1,confirm:true}),409)
 ok(await w.r11.post(w.scope,{action:'cancel',revision:second.revision,effect:oldEffect,attempt:1}),409)
 const oldRecovered=ok(await w.r11.post(w.scope,{action:'recover',revision:second.revision,effect:oldEffect,attempt:1}))
 assert.equal(oldRecovered.state,'failed')
 assert.equal(oldRecovered.effect,oldEffect)
 assert.equal(oldRecovered.attempt,1)
 assert.equal(dataRows(w.store,'SELECT state FROM domain_attempts WHERE effect=?',[second.effect])[0].state,'complete')
 assert.equal(dataRows(w.store,'SELECT effect FROM r11_deliveries').length,0)
 const delivered=ok(await w.r11.post(w.scope,{action:'deliver',revision:oldRecovered.revision,effect:second.effect,attempt:2,confirm:true}))
 assert.equal(delivered.effect,second.effect)
 assert.equal(delivered.attempt,2)
 assert.equal(delivered.value.actualSteps,2)
 assert.equal(dataRows(w.store,'SELECT effect FROM r11_deliveries').length,1)
 assert.equal(dataRows(w.store,'SELECT effect FROM domain_attempts').length,2)
 assert.equal(dataRows(w.store,'SELECT effect FROM r11_attempts').length,2)
})

test('G01-14 true unknown lost observation preserves lease/attempt and never preempts or auto-starts',async t=>{
 const w=await world(t,{r11:{devices:['cpu-0']}})
 const read=ok(await w.r11.get(w.scope))
 const plan=ok(await w.r11.post(w.scope,{action:'plan',revision:read.revision,kind:'cpu-fixture',runLock:RUN_LOCK,
  steps:2,checkpointAt:1,holdAfterCheckpoint:true,taskId:'cpu-fixture',device:'cpu-0'}))
 const first=ok(await w.r11.post(w.scope,{action:'submit',revision:plan.revision,planId:plan.planId,confirm:true}))
 const effect=first.effect
 const identity=await until(()=>{
  const file=join(w.directory,'r11','workers',effect,'identity.json')
  return existsSync(file)?JSON.parse(readFileSync(file,'utf8')):null
 })
 t.after(()=>{try{process.kill(identity.pid,'SIGKILL')}catch{}})
 const lease=dataRows(w.store,'SELECT * FROM r11_worker_leases WHERE device=?',['cpu-0'])[0]
 assert.equal(lease.effect,effect)
 w.store.transact(w.store.snapshot().revision,tx=>{tx.run('DELETE FROM r11_worker_leases WHERE device=?',['cpu-0'])})
 const revisionBefore=ok(await w.r11.get(w.scope)).revision
 const lost=ok(await w.r11.post(w.scope,{action:'observe',revision:revisionBefore,effect,attempt:1}))
 assert.equal(lost.state,'unknown')
 assert.equal(lost.effect,effect)
 assert.equal(lost.attempt,1)
 assert.equal(lost.revision,revisionBefore,'observe must not bump R11 revision')
 const afterLost=ok(await w.r11.get(w.scope))
 assert.equal(afterLost.revision,revisionBefore)
 assert.equal(afterLost.attempts.length,1)
 assert.equal(afterLost.attempts[0].state,'unknown')
 assert.equal(afterLost.attempts[0].workerState,'running')
 assert.equal(afterLost.attempts[0].leaseExpires,null)
 assert.ok(dataRows(w.store,"SELECT event FROM r11_lease_log WHERE event='MISSING'").length>=1)
 // Submit on the unknown attempt observes only; it must not create attempt 2 or release the device.
 const resubmitted=ok(await w.r11.post(w.scope,{action:'submit',revision:revisionBefore,planId:plan.planId,confirm:true}))
 assert.equal(resubmitted.state,'unknown')
 assert.equal(resubmitted.attempt,1)
 assert.equal(resubmitted.effect,effect)
 assert.equal(dataRows(w.store,'SELECT effect FROM domain_attempts').length,1)
 // Another project cannot preempt the unknown attempt on the same device.
 const other=await createProject(w.client,'Other')
 const otherRead=ok(await w.r11.get(other))
 const otherPlan=ok(await w.r11.post(other,{action:'plan',revision:otherRead.revision,kind:'cpu-fixture',
  runLock:'cd'.repeat(32),steps:1,taskId:'other-fixture',device:'cpu-0'}))
 ok(await w.r11.post(other,{action:'submit',revision:otherPlan.revision,planId:otherPlan.planId,confirm:true}),409)
 // Recover without OS exit proof stays unknown and never advances the attempt.
 const unrecovered=ok(await w.r11.post(w.scope,{action:'recover',revision:revisionBefore,effect,attempt:1}))
 assert.equal(unrecovered.state,'unknown')
 assert.equal(unrecovered.reconciled,false)
 assert.equal(unrecovered.nextAttempt,undefined)
 assert.equal(unrecovered.revision,revisionBefore,'recover without a state transition must not bump the revision')
 const unrecoveredAgain=ok(await w.r11.post(w.scope,{action:'recover',revision:unrecovered.revision,effect,attempt:1}))
 assert.equal(unrecoveredAgain.state,'unknown')
 assert.equal(unrecoveredAgain.revision,unrecovered.revision,'repeated recover must be idempotent')
 assert.equal(dataRows(w.store,'SELECT effect FROM domain_attempts').length,1)
 // Restore the lease row only to exercise controlled cancel + confirmed recovery.
 w.store.transact(w.store.snapshot().revision,tx=>{
  tx.run('INSERT INTO r11_worker_leases(device,effect,epoch,expires,owner) VALUES(?,?,?,?,?)',
   [lease.device,lease.effect,lease.epoch,Date.now()+60000,lease.owner])
 })
 const cancelled=ok(await w.r11.post(w.scope,{action:'cancel',revision:unrecovered.revision,effect,attempt:1}))
 assert.equal(cancelled.cancelled,true)
 const recovered=ok(await w.r11.post(w.scope,{action:'recover',revision:cancelled.revision,effect,attempt:1}))
 assert.equal(recovered.state,'failed')
 assert.equal(recovered.reconciled,true)
 assert.equal(recovered.nextAttempt,2)
 assert.equal(recovered.revision,cancelled.revision+1,'a real running/unknown -> failed transition bumps once')
 const recoveredAgain=ok(await w.r11.post(w.scope,{action:'recover',revision:recovered.revision,effect,attempt:1}))
 assert.equal(recoveredAgain.state,'failed')
 assert.equal(recoveredAgain.revision,recovered.revision,'repeated recover after failure must not bump')
 assert.equal(dataRows(w.store,'SELECT effect FROM domain_attempts').length,1)
})
