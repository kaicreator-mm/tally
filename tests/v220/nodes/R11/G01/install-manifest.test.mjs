import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {world,dataRows,tempDir} from './helpers.mjs'

const RUN_LOCK='ab'.repeat(32)

test('G01-RED missing worker-entry is refused in preflight before any domain_attempts row',async t=>{
 const dir=tempDir()
 const missing=join(dir,'missing-worker-entry.ts')
 assert.equal(existsSync(missing),false)
 const w=await world(t,{r11:{dataRoot:join(dir,'r11'),devices:['cpu-0'],workerEntry:missing}})
 const read=await w.r11.get(w.scope)
 assert.equal(read.status,200,JSON.stringify(read.body))
 const revision=read.body.revision
 const plan=await w.r11.post(w.scope,{action:'plan',revision,kind:'cpu-fixture',runLock:RUN_LOCK,
  steps:1,taskId:'cpu-fixture',device:'cpu-0'})
 assert.equal(plan.status,200,JSON.stringify(plan.body))
 const nextRevision=plan.body.revision
 const preflight=await w.r11.post(w.scope,{action:'preflight',revision:nextRevision,planId:plan.body.planId})
 assert.equal(preflight.status,503,JSON.stringify(preflight.body))
 assert.equal(dataRows(w.store,'SELECT effect FROM domain_attempts').length,0)
 assert.equal(dataRows(w.store,'SELECT effect FROM r11_workers').length,0)
 assert.equal(dataRows(w.store,'SELECT device FROM r11_worker_leases').length,0)
 const submit=await w.r11.post(w.scope,{action:'submit',revision:plan.body.revision,planId:plan.body.planId,confirm:true})
 assert.equal(submit.status,503,JSON.stringify(submit.body))
 assert.equal(dataRows(w.store,'SELECT effect FROM domain_attempts').length,0)
 assert.equal(dataRows(w.store,'SELECT effect FROM r11_workers').length,0)
 assert.equal(dataRows(w.store,'SELECT device FROM r11_worker_leases').length,0)
})
