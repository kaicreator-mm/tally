import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {world,dataRows} from './helpers.mjs'

const RUN_LOCK='ab'.repeat(32)
const ok=(reply,status=200)=>{assert.equal(reply.status,status,JSON.stringify(reply.body));return reply.body}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function until(fn,timeout=20000){
 const end=Date.now()+timeout
 let last
 while(Date.now()<end){
  try{const value=await fn();if(value)return value}catch(error){last=error}
  await sleep(60)
 }
 throw last??Error('TIMEOUT')
}

test('G01-01 real temp Host preflight/submit/lost-observe/restart/recover/checkpoint-resume/deliver',async t=>{
 const w=await world(t,{r11:{devices:['cpu-0']}})
 const read=ok(await w.r11.get(w.scope))
 assert.equal(read.revision,0)
 assert.equal(read.worker.installed,true)
 const plan=ok(await w.r11.post(w.scope,{action:'plan',revision:0,kind:'cpu-fixture',runLock:RUN_LOCK,
  steps:2,checkpointAt:1,holdAfterCheckpoint:true,taskId:'cpu-fixture',device:'cpu-0'}))
 assert.equal(plan.revision,1)
 assert.equal(plan.state,'planned')
 const pre=ok(await w.r11.post(w.scope,{action:'preflight',revision:plan.revision,planId:plan.planId}))
 assert.equal(pre.ready,true)
 assert.equal(dataRows(w.store,'SELECT effect FROM domain_attempts').length,0)
 assert.equal(dataRows(w.store,'SELECT effect FROM r11_workers').length,0)
 assert.equal(existsSync(join(w.directory,'r11','workers')),false,'preflight must have no external effect')
 ok(await w.r11.post(w.scope,{action:'submit',revision:plan.revision,planId:plan.planId}),422)
 const submitted=ok(await w.r11.post(w.scope,{action:'submit',revision:plan.revision,planId:plan.planId,confirm:true}))
 assert.ok(['running','waiting'].includes(submitted.state),JSON.stringify(submitted))
 assert.equal(submitted.attempt,1)
 const effect1=submitted.effect
 assert.match(effect1,/^[a-f0-9]{64}$/)
 assert.equal(dataRows(w.store,'SELECT effect FROM domain_attempts').length,1)
 assert.equal(dataRows(w.store,'SELECT effect FROM r11_workers').length,1)
 // Observing the running worker registers the checkpoint and returns running with the same epoch.
 const observed=await until(async()=>{
  const body=ok(await w.r11.post(w.scope,{action:'observe',revision:submitted.revision,planId:plan.planId}))
  if(body.state!=='running')return null
  const view=ok(await w.r11.get(w.scope))
  return view.attempts[0]?.checkpoints?.length?{body,view}:null
 })
 assert.equal(observed.body.effect,effect1)
 assert.equal(observed.body.attempt,1)
 assert.equal(observed.view.attempts.length,1)
 assert.equal(observed.view.attempts[0].workerState,'running')
 assert.equal(observed.view.attempts[0].checkpoints.length>=1,true)
 // A stale revision is a conflict for state-changing and observation actions.
 ok(await w.r11.post(w.scope,{action:'observe',revision:submitted.revision-1,planId:plan.planId}),409)
 ok(await w.r11.post(w.scope,{action:'deliver',revision:submitted.revision-1,effect:effect1,confirm:true}),409)
 // Simulate Host loss: close the Host/SQLite handle and reopen from the same database and session.
 const beforeTimeline=dataRows(w.store,'SELECT seq,type FROM r11_worker_timeline WHERE effect=? ORDER BY seq',[effect1])
 await w.restart()
 const afterRestart=ok(await w.r11.get(w.scope))
 assert.equal(afterRestart.attempts.length,1)
 assert.equal(afterRestart.attempts[0].state,'running')
 const lost=ok(await w.r11.post(w.scope,{action:'observe',revision:afterRestart.revision,planId:plan.planId}))
 assert.equal(lost.state,'running')
 assert.equal(lost.attempt,1)
 assert.equal(dataRows(w.store,'SELECT effect FROM domain_attempts').length,1,'restart must not create a new attempt')
 assert.equal(dataRows(w.store,'SELECT effect FROM r11_workers').length,1)
 const afterTimeline=dataRows(w.store,'SELECT seq,type FROM r11_worker_timeline WHERE effect=? ORDER BY seq',[effect1])
 assert.equal(afterTimeline.filter(x=>x.type==='SUBMIT').length,1)
 assert.deepEqual(afterTimeline.slice(0,beforeTimeline.length),beforeTimeline)
 const pid=JSON.parse(readFileSync(join(w.directory,'r11','workers',effect1,'identity.json'),'utf8')).pid
 assert.ok(Number.isSafeInteger(pid)&&pid>0)
 t.after(()=>{try{process.kill(pid,'SIGKILL')}catch{}})
 // Cancel only kills the controlled tree; recovery confirms the exit and never auto-starts a new attempt.
 const cancelled=ok(await w.r11.post(w.scope,{action:'cancel',revision:afterRestart.revision,planId:plan.planId}))
 assert.equal(cancelled.cancelled,true)
 const recovered=ok(await w.r11.post(w.scope,{action:'recover',revision:cancelled.revision,planId:plan.planId}))
 assert.equal(recovered.state,'failed')
 assert.equal(recovered.reconciled,true)
 assert.equal(recovered.nextAttempt,2)
 assert.equal(dataRows(w.store,'SELECT effect FROM domain_attempts').length,1,'recovery must not start a new attempt')
 assert.equal(dataRows(w.store,"SELECT state FROM domain_attempts WHERE effect=?",[effect1])[0].state,'failed')
 // Explicit second submit resumes from the single committed checkpoint and consumes it once.
 const resumed=ok(await w.r11.post(w.scope,{action:'submit',revision:recovered.revision,planId:plan.planId,confirm:true,resume:true}))
 assert.equal(resumed.attempt,2)
 assert.notEqual(resumed.effect,effect1)
 assert.equal(resumed.checkpointId,observed.view.attempts[0].checkpoints[0])
 const done=await until(async()=>{
  const body=ok(await w.r11.post(w.scope,{action:'observe',revision:resumed.revision,planId:plan.planId}))
  return body.state==='complete'?body:null
 })
 assert.equal(done.attempt,2)
 assert.equal(done.receipt.value.startStep,1)
 assert.equal(done.receipt.value.steps,2)
 assert.equal(done.receipt.value.actualSteps,2)
 assert.equal(dataRows(w.store,'SELECT id FROM r11_checkpoint_consumption').length,1)
 assert.equal(dataRows(w.store,'SELECT effect FROM domain_attempts').length,2)
 // Delivery is explicit, verifies the receipt, persists across restart and is idempotent.
 ok(await w.r11.post(w.scope,{action:'deliver',revision:resumed.revision,effect:resumed.effect}),422)
 const delivered=ok(await w.r11.post(w.scope,{action:'deliver',revision:resumed.revision,effect:resumed.effect,confirm:true}))
 assert.equal(delivered.resultDigest,done.receipt.sha256)
 assert.equal(delivered.value.actualSteps,2)
 const again=ok(await w.r11.post(w.scope,{action:'deliver',revision:delivered.revision,effect:resumed.effect,confirm:true}))
 assert.equal(again.deliveryId,delivered.deliveryId)
 assert.equal(again.idempotent,true)
 await w.restart()
 const replayed=ok(await w.r11.get(w.scope))
 assert.equal(replayed.deliveries.length,1)
 assert.equal(replayed.deliveries[0].deliveryId,delivered.deliveryId)
 assert.equal(replayed.deliveries[0].value.actualSteps,2)
 assert.equal(replayed.attempts.find(x=>x.effect===resumed.effect).state,'complete')
})

test('G01-02 expired lease is observed without preemption and a second submit on the busy device conflicts',async t=>{
 const w=await world(t,{r11:{devices:['cpu-0']}})
 const read=ok(await w.r11.get(w.scope))
 const plan=ok(await w.r11.post(w.scope,{action:'plan',revision:read.revision,kind:'cpu-fixture',runLock:RUN_LOCK,
  steps:2,checkpointAt:1,holdAfterCheckpoint:true,taskId:'cpu-fixture',device:'cpu-0'}))
 const first=ok(await w.r11.post(w.scope,{action:'submit',revision:plan.revision,planId:plan.planId,confirm:true}))
 const identity=await until(()=>{
  const file=join(w.directory,'r11','workers',first.effect,'identity.json')
  return existsSync(file)?JSON.parse(readFileSync(file,'utf8')):null
 })
 t.after(()=>{try{process.kill(identity.pid,'SIGKILL')}catch{}})
 w.store.transact(w.store.snapshot().revision,tx=>{tx.run('UPDATE r11_worker_leases SET expires=? WHERE device=?',[Date.now()-1000,'cpu-0'])})
 const current=ok(await w.r11.get(w.scope)).revision
 const lost=ok(await w.r11.post(w.scope,{action:'observe',revision:current,planId:plan.planId}))
 assert.equal(lost.state,'running','expired lease only triggers reconciliation; it does not prove exit')
 assert.ok(dataRows(w.store,"SELECT event FROM r11_lease_log WHERE event='EXPIRE'").length>=1)
 const cancelled=ok(await w.r11.post(w.scope,{action:'cancel',revision:current,planId:plan.planId}))
 // A second plan in another project on the same physical device cannot preempt the unknown worker.
 const {createProject}=await import('./helpers.mjs')
 const other=await createProject(w.client,'Other')
 const otherRead=ok(await w.r11.get(other))
 const otherPlan=ok(await w.r11.post(other,{action:'plan',revision:otherRead.revision,kind:'cpu-fixture',
  runLock:'cd'.repeat(32),steps:1,taskId:'other-fixture',device:'cpu-0'}))
 ok(await w.r11.post(other,{action:'submit',revision:otherPlan.revision,planId:otherPlan.planId,confirm:true}),409)
 assert.equal(dataRows(w.store,'SELECT effect FROM domain_attempts').length,1)
 const recovered=ok(await w.r11.post(w.scope,{action:'recover',revision:cancelled.revision,planId:plan.planId}))
 assert.equal(recovered.state,'failed')
 assert.equal(dataRows(w.store,'SELECT effect FROM domain_attempts').length,1)
})

test('G01-03 revoke hides every r11 projection and cross-project results are isolated',async t=>{
 const w=await world(t,{r11:{devices:['cpu-0']}})
 const read=ok(await w.r11.get(w.scope))
 const plan=ok(await w.r11.post(w.scope,{action:'plan',revision:read.revision,kind:'cpu-fixture',runLock:RUN_LOCK,
  steps:1,taskId:'cpu-fixture',device:'cpu-0'}))
 const submitted=ok(await w.r11.post(w.scope,{action:'submit',revision:plan.revision,planId:plan.planId,confirm:true}))
 const done=await until(async()=>{
  const body=ok(await w.r11.post(w.scope,{action:'observe',revision:submitted.revision,planId:plan.planId}))
  return body.state==='complete'?body:null
 })
 ok(await w.r11.post(w.scope,{action:'deliver',revision:submitted.revision,effect:submitted.effect,confirm:true}))
 // Forging auth fields in HTTP is refused; the session actor is the only authority.
 ok(await w.r11.post(w.scope,{action:'plan',revision:submitted.revision,kind:'cpu-fixture',runLock:RUN_LOCK,
  steps:1,taskId:'cpu-fixture',device:'cpu-0',actor:'forged',auth:{userId:'forged'}}),422)
 // Second project owned by the same account sees none of project one's results.
 const {createProject}=await import('./helpers.mjs')
 const other=await createProject(w.client,'Other')
 const otherView=ok(await w.r11.get(other))
 assert.equal(otherView.deliveries.length,0)
 assert.equal(otherView.attempts.length,0)
 assert.equal(otherView.evaluations.length,0)
 // Revoke the grant: all r11 projections and actions are denied.
 w.store.transact(w.store.snapshot().revision,tx=>{tx.run('DELETE FROM grants WHERE project_id=? AND account_id=?',[w.scope.projectId,w.client.accountId])})
 ok(await w.r11.get(w.scope),403)
 ok(await w.r11.post(w.scope,{action:'observe',revision:done.revision,planId:plan.planId}),403)
 ok(await w.r11.post(w.scope,{action:'deliver',revision:done.revision,effect:submitted.effect,confirm:true}),403)
 ok(await w.r11.get(other),200)
})
