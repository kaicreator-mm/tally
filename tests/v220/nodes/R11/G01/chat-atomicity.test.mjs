import test from 'node:test'
import assert from 'node:assert/strict'
import {sha256} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import {world,dataRows} from './helpers.mjs'

const ok=(reply,status=200)=>{assert.equal(reply.status,status,JSON.stringify(reply.body));return reply.body}

test('G01-18 task receipt and consumed chat state commit atomically or roll back together',async t=>{
 const w=await world(t,{r11:{devices:['cpu-0']}})
 const read=ok(await w.r11.get(w.scope))
 const sent=ok(await w.r11.post(w.scope,{action:'chatSend',revision:read.revision,messageId:'m1',
  text:'导入 MM-Dict FIT',timeZone:'Asia/Shanghai',ttlMs:3*24*60*60*1000}))
 assert.equal(sent.cards.length,1)
 const card=sent.cards[0]
 assert.deepEqual(card.missingFields,[])
 const candidateTaskId='task_'+sha256({projectId:w.scope.projectId,proposalId:card.proposalId}).slice(0,24)
 // Pre-seed a conflicting task id under another idempotency key so the single write transaction collides.
 w.store.transact(w.store.snapshot().revision,tx=>{
  tx.run('INSERT INTO r11_task_receipts(task_id,idempotency_key,user_id,project,version,body,created_at) VALUES(?,?,?,?,?,?,?)',
   [candidateTaskId,'foreign-key',w.client.accountId,w.scope.projectId,w.scope.versionId,'{}',Date.now()])
 })
 ok(await w.r11.post(w.scope,{action:'chatConfirm',revision:sent.revision,proposalId:card.proposalId}),409)
 // Neither a new receipt nor a consumed chat state may leak from the failed transaction.
 assert.equal(dataRows(w.store,'SELECT task_id FROM r11_task_receipts').length,1)
 assert.equal(dataRows(w.store,'SELECT task_id FROM r11_task_receipts')[0].task_id,candidateTaskId)
 const afterCollision=ok(await w.r11.get(w.scope))
 assert.equal(afterCollision.revision,sent.revision)
 assert.equal(afterCollision.chat.proposals.find(p=>p.proposalId===card.proposalId).status,'pending')
 assert.equal(afterCollision.chat.tasks.length,0)
 // Removing the collision allows the atomic receipt + consumed state commit.
 w.store.transact(w.store.snapshot().revision,tx=>{tx.run('DELETE FROM r11_task_receipts WHERE idempotency_key=?',['foreign-key'])})
 const confirmed=ok(await w.r11.post(w.scope,{action:'chatConfirm',revision:sent.revision,proposalId:card.proposalId}))
 assert.equal(confirmed.code,'TASK_CREATED')
 assert.equal(confirmed.taskId,candidateTaskId)
 assert.equal(confirmed.autoStart,false)
 assert.equal(dataRows(w.store,'SELECT task_id FROM r11_task_receipts').length,1)
 const afterCommit=ok(await w.r11.get(w.scope))
 assert.equal(afterCommit.chat.proposals.find(p=>p.proposalId===card.proposalId).status,'consumed')
 assert.equal(afterCommit.chat.tasks.length,1)
 assert.equal(afterCommit.chat.tasks[0].taskId,candidateTaskId)
})
