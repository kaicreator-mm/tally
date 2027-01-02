import test from 'node:test'
import assert from 'node:assert/strict'
import {world,dataRows} from './helpers.mjs'

const ok=(reply,status=200)=>{assert.equal(reply.status,status,JSON.stringify(reply.body));return reply.body}
const RUN_LOCK='ab'.repeat(32)

test('G01-10 every mutating R11 action rejects a stale revision without side effects',async t=>{
 const w=await world(t,{r11:{devices:['cpu-0']}})
 const read=ok(await w.r11.get(w.scope))
 assert.equal(read.revision,0)
 const plan1=ok(await w.r11.post(w.scope,{action:'plan',revision:0,kind:'cpu-fixture',runLock:RUN_LOCK,
  steps:1,taskId:'cpu-fixture',device:'cpu-0'}))
 assert.equal(plan1.revision,1)
 ok(await w.r11.post(w.scope,{action:'preflight',revision:0,planId:plan1.planId}),409)
 ok(await w.r11.post(w.scope,{action:'submit',revision:0,planId:plan1.planId,confirm:true}),409)
 ok(await w.r11.post(w.scope,{action:'plan',revision:0,kind:'cpu-fixture',runLock:'cd'.repeat(32),steps:1,taskId:'other',device:'cpu-0'}),409)
 ok(await w.r11.post(w.scope,{action:'intake',revision:0,manifest:{}}),409)
 ok(await w.r11.post(w.scope,{action:'evalSeal',revision:0,input:{}}),409)
 ok(await w.r11.post(w.scope,{action:'chatSend',revision:0,messageId:'m1',text:'训练 8 步'}),409)
 const plan2=ok(await w.r11.post(w.scope,{action:'plan',revision:1,kind:'cpu-fixture',runLock:'cd'.repeat(32),
  steps:1,taskId:'other',device:'cpu-0'}))
 assert.equal(plan2.revision,2)
 ok(await w.r11.post(w.scope,{action:'submit',revision:1,planId:plan1.planId,confirm:true}),409)
 ok(await w.r11.post(w.scope,{action:'cancel',revision:1,planId:plan1.planId}),409)
 ok(await w.r11.post(w.scope,{action:'recover',revision:1,planId:plan1.planId}),409)
 ok(await w.r11.post(w.scope,{action:'deliver',revision:1,planId:plan1.planId,confirm:true}),409)
 ok(await w.r11.post(w.scope,{action:'chatConfirm',revision:1,proposalId:'missing'}),409)
 assert.equal(dataRows(w.store,'SELECT effect FROM domain_attempts').length,0)
 assert.equal(dataRows(w.store,'SELECT effect FROM r11_workers').length,0)
 assert.equal(dataRows(w.store,'SELECT user_id FROM r11_chat_states').length,0)
 assert.equal(dataRows(w.store,'SELECT record_digest FROM r11_eval_records').length,0)
 assert.equal(dataRows(w.store,'SELECT id FROM r11_plans').length,2)
})
