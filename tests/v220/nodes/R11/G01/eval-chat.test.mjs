import test from 'node:test'
import assert from 'node:assert/strict'
import {make} from '../E01/fixtures.mjs'
import {world,dataRows,createProject,browser} from './helpers.mjs'

const ok=(reply,status=200)=>{assert.equal(reply.status,status,JSON.stringify(reply.body));return reply.body}
const DAY=24*60*60*1000

test('G01-06 E01 evaluation vault persists across restart and stays scoped per project/version/grant',async t=>{
 const w=await world(t,{r11:{devices:['cpu-0']}})
 const read=ok(await w.r11.get(w.scope))
 const sealed=ok(await w.r11.post(w.scope,{action:'evalSeal',revision:read.revision,input:make()}))
 assert.match(sealed.recordDigest,/^[a-f0-9]{64}$/)
 assert.equal(sealed.winner,'CANDIDATE')
 assert.equal(dataRows(w.store,'SELECT record_digest FROM r11_eval_records').length,1)
 const repeat=ok(await w.r11.post(w.scope,{action:'evalSeal',revision:sealed.revision,input:make()}))
 assert.equal(repeat.idempotent,true)
 assert.equal(repeat.recordDigest,sealed.recordDigest)
 await w.restart()
 const view=ok(await w.r11.get(w.scope))
 assert.equal(view.evaluations.length,1)
 assert.equal(view.evaluations[0].recordDigest,sealed.recordDigest)
 assert.equal(view.evaluations[0].winner,'CANDIDATE')
 assert.equal(view.evaluations[0].review.ok,true)
 assert.equal(view.evaluations[0].review.recompute,'READ_ONLY')
 assert.equal(view.evaluations[0].review.compare.winner,'CANDIDATE')
 assert.equal(view.evaluations[0].table.dev.length,2)
 for(const direction of view.evaluations[0].table.dev){
  assert.equal(typeof direction.baseline.meanQuality,'number')
  assert.equal(typeof direction.candidate.meanQuality,'number')
  assert.equal(typeof direction.baseline.failureRate,'number')
  assert.equal(typeof direction.candidate.failureRate,'number')
  assert.equal(typeof direction.baseline.cost.ms,'number')
  assert.equal(typeof direction.baseline.cost.mib,'number')
  assert.equal(typeof direction.candidate.cost.ms,'number')
  assert.equal(typeof direction.candidate.cost.mib,'number')
  assert.equal(direction.budget.baselineTokens,32768)
 }
 assert.equal(view.evaluations[0].table.retention.length,2)
 const reviewed=ok(await w.r11.post(w.scope,{action:'evalReview',revision:view.revision,recordDigest:sealed.recordDigest}))
 assert.equal(reviewed.ok,true)
 assert.equal(reviewed.recompute,'READ_ONLY')
 assert.equal(reviewed.completeRecompute,false)
 assert.equal(reviewed.inputDigest,null)
 assert.equal(reviewed.compare.winner,'CANDIDATE')
 const recomputed=ok(await w.r11.post(w.scope,{action:'evalRecompute',revision:view.revision,recordDigest:sealed.recordDigest,input:make()}))
 assert.equal(recomputed.ok,true)
 assert.equal(recomputed.recompute,'FULL_CPU_REPLAY')
 assert.equal(recomputed.completeRecompute,true)
 const tampered=make(value=>{value.runs[0].output='changed'})
 const failed=ok(await w.r11.post(w.scope,{action:'evalRecompute',revision:view.revision,recordDigest:sealed.recordDigest,input:tampered}))
 assert.equal(failed.ok,false)
 assert.equal(failed.compare,null)
 const reevaluated=ok(await w.r11.post(w.scope,{action:'evalReevaluate',revision:view.revision,recordDigest:sealed.recordDigest,input:make()}))
 assert.equal(reevaluated.ok,true)
 assert.equal(reevaluated.recompute,'FULL_CPU_REPLAY')
 assert.equal(reevaluated.record.candidate.artifact.sha,'a'.repeat(64))
 const wrongCandidate=make(value=>{value.candidate.artifact.sha='e'.repeat(64)})
 ok(await w.r11.post(w.scope,{action:'evalReevaluate',revision:view.revision,recordDigest:sealed.recordDigest,input:wrongCandidate}),409)
 const other=await createProject(w.client,'Other')
 ok(await w.r11.post(other,{action:'evalReview',revision:0,recordDigest:sealed.recordDigest}),404)
 // A read-only grant can view per-direction quality/failure-rate/cost compare via GET and read-only POST actions.
 w.store.transact(w.store.snapshot().revision,tx=>{
  tx.run('INSERT INTO accounts(account_id,name,password_hash,roles,session_epoch,created_at) VALUES(?,?,?,?,?,?)',
   ['acc_reader','reader','h:reader-pass-12345','["member"]',0,new Date().toISOString()])
  tx.run('INSERT INTO grants(project_id,account_id,access) VALUES(?,?,?)',[w.scope.projectId,'acc_reader','read'])
 })
 const reader=browser(w.host)
 assert.equal((await reader.send('POST','/api/v1/session',{name:'reader',password:'reader-pass-12345'})).status,200)
 const readerView=ok(await reader.send('GET','/api/v1/engineering/r11',undefined,
  {query:{projectId:w.scope.projectId,versionId:w.scope.versionId}}))
 assert.equal(readerView.evaluations.length,1)
 assert.equal(readerView.evaluations[0].review.compare.winner,'CANDIDATE')
 assert.equal(readerView.evaluations[0].table.dev.length,2)
 for(const direction of readerView.evaluations[0].table.dev){
  assert.equal(typeof direction.baseline.meanQuality,'number')
  assert.equal(typeof direction.candidate.meanQuality,'number')
  assert.equal(typeof direction.baseline.failureRate,'number')
  assert.equal(typeof direction.baseline.cost.ms,'number')
  assert.equal(typeof direction.candidate.cost.mib,'number')
 }
 const readerReview=ok(await reader.send('POST','/api/v1/engineering/r11',{
  projectId:w.scope.projectId,versionId:w.scope.versionId,action:'evalReview',revision:readerView.revision,
  recordDigest:sealed.recordDigest}))
 assert.equal(readerReview.ok,true)
 assert.equal(readerReview.compare.winner,'CANDIDATE')
 assert.equal(readerReview.table.dev.length,2)
 const readerRecompute=ok(await reader.send('POST','/api/v1/engineering/r11',{
  projectId:w.scope.projectId,versionId:w.scope.versionId,action:'evalRecompute',revision:readerView.revision,
  recordDigest:sealed.recordDigest,input:make()}))
 assert.equal(readerRecompute.ok,true)
 ok(await reader.send('POST','/api/v1/engineering/r11',{
  projectId:w.scope.projectId,versionId:w.scope.versionId,action:'evalSeal',revision:readerView.revision,input:make()}),403)
 ok(await reader.send('POST','/api/v1/engineering/r11',{
  projectId:w.scope.projectId,versionId:w.scope.versionId,action:'chatSend',revision:readerView.revision,
  messageId:'r1',text:'训练 8 步'}),403)
 w.store.transact(w.store.snapshot().revision,tx=>{tx.run('DELETE FROM grants WHERE project_id=? AND account_id=?',[w.scope.projectId,w.client.accountId])})
 ok(await w.r11.post(w.scope,{action:'evalReview',revision:view.revision,recordDigest:sealed.recordDigest}),403)
 ok(await w.r11.get(w.scope),403)
})

test('G01-07 F01 chat and TaskPort persist in Host SQLite: two cards, idempotent confirm, autoStart=false, no dispatch',async t=>{
 let now=Date.UTC(2027,0,2,2,0,0)
 const r11={devices:['cpu-0'],now:()=>now}
 const w=await world(t,{r11})
 const read=ok(await w.r11.get(w.scope))
 const sent=ok(await w.r11.post(w.scope,{action:'chatSend',revision:read.revision,messageId:'m1',
  text:'用中缅语料训练 8 步，另外导入 MM-Dict FIT',timeZone:'Asia/Shanghai',ttlMs:3*DAY}))
 assert.equal(sent.ok,true)
 assert.equal(sent.cards.length,2)
 assert.equal(sent.dispatched,false)
 assert.equal(sent.trainingTriggered,false)
 assert.equal(sent.cards.every(c=>c.status==='pending'),true)
 assert.equal(sent.cards.every(c=>c.timeZone==='Asia/Shanghai'),true)
 const trainCard=sent.cards.find(c=>c.templateId==='train')
 const intakeCard=sent.cards.find(c=>c.templateId==='intake')
 assert.ok(trainCard&&intakeCard)
 assert.deepEqual(trainCard.missingFields,[])
 assert.deepEqual(intakeCard.missingFields,[])
 ok(await w.r11.post(w.scope,{action:'chatConfirm',revision:sent.revision-1,proposalId:trainCard.proposalId}),409)
 const confirmed=ok(await w.r11.post(w.scope,{action:'chatConfirm',revision:sent.revision,proposalId:trainCard.proposalId}))
 assert.equal(confirmed.ok,true)
 assert.equal(confirmed.code,'TASK_CREATED')
 assert.equal(confirmed.created,true)
 assert.equal(confirmed.autoStart,false)
 assert.equal(confirmed.dispatched,false)
 assert.equal(confirmed.trainingTriggered,false)
 assert.match(confirmed.taskId,/^task_/)
 assert.equal(dataRows(w.store,'SELECT task_id FROM r11_task_receipts').length,1)
 assert.equal(dataRows(w.store,'SELECT effect FROM domain_attempts').length,0)
 const dispatchTable=dataRows(w.store,"SELECT name FROM sqlite_master WHERE type='table' AND name='dispatch_requests'")
 if(dispatchTable.length)assert.equal(dataRows(w.store,'SELECT * FROM dispatch_requests').length,0)
 const repeated=ok(await w.r11.post(w.scope,{action:'chatConfirm',revision:confirmed.revision,proposalId:trainCard.proposalId}))
 assert.equal(repeated.code,'ALREADY_OPENED')
 assert.equal(repeated.duplicate,true)
 assert.equal(repeated.taskId,confirmed.taskId)
 assert.equal(dataRows(w.store,'SELECT task_id FROM r11_task_receipts').length,1)
 assert.equal(dataRows(w.store,'SELECT effect FROM domain_attempts').length,0)
 // Restart Host: pending second card, consumed card and Task receipt survive.
 await w.restart()
 const afterRestart=ok(await w.r11.get(w.scope))
 assert.equal(afterRestart.chat.tasks.length,1)
 assert.equal(afterRestart.chat.tasks[0].taskId,confirmed.taskId)
 assert.equal(afterRestart.chat.tasks[0].autoStart,false)
 assert.equal(afterRestart.chat.proposals.length,2)
 assert.equal(afterRestart.chat.proposals.find(p=>p.proposalId===trainCard.proposalId).status,'consumed')
 assert.equal(afterRestart.chat.proposals.find(p=>p.proposalId===intakeCard.proposalId).status,'pending')
 // Opening an existing visible Task receipt is idempotent and never creates another receipt.
 const beforeOpen=dataRows(w.store,'SELECT task_id FROM r11_task_receipts').length
 const openReply=ok(await w.r11.post(w.scope,{action:'chatSend',revision:afterRestart.revision,messageId:'m2',
  text:'继续 '+confirmed.taskId,timeZone:'Asia/Shanghai',ttlMs:3*DAY}))
 assert.equal(openReply.cards.length,1)
 assert.equal(openReply.cards[0].action,'OPEN_EXISTING')
 const opened=ok(await w.r11.post(w.scope,{action:'chatConfirm',revision:openReply.revision,proposalId:openReply.cards[0].proposalId}))
 assert.equal(opened.ok,true)
 assert.equal(opened.code,'TASK_OPENED')
 assert.equal(opened.openedExisting,true)
 assert.equal(opened.taskId,confirmed.taskId)
 assert.equal(opened.autoStart,false)
 assert.equal(dataRows(w.store,'SELECT task_id FROM r11_task_receipts').length,beforeOpen)
 // Cross-day archive is a source-attributed clue; continuation returns only this user/project/version/grant partition.
 const archived=ok(await w.r11.post(w.scope,{action:'chatArchive',revision:opened.revision,timeZone:'Asia/Shanghai'}))
 assert.equal(archived.ok,true)
 assert.equal(archived.summary.clueOnly,true)
 assert.equal(archived.summary.authoritative,false)
 assert.match(archived.summary.text,/\[src:m1\]/)
 assert.equal(JSON.stringify(archived.summary).includes('今天'),false)
 now+=DAY+60*60*1000
 const continued=ok(await w.r11.post(w.scope,{action:'chatContinue',revision:archived.revision}))
 assert.equal(continued.ok,true)
 assert.equal(continued.summaries.length,1)
 assert.equal(continued.summaries[0].summaryId,archived.summary.summaryId)
 assert.equal(continued.pendingCards.some(c=>c.proposalId===intakeCard.proposalId),true)
 assert.equal(continued.tasks.length,2)
 assert.equal(continued.tasks.every(t=>t.taskId===confirmed.taskId),true)
 // Another project and another version do not see this memory or task receipt.
 const other=await createProject(w.client,'Other')
 const otherView=ok(await w.r11.get(other))
 assert.equal(otherView.chat.proposals.length,0)
 assert.equal(otherView.chat.summaries.length,0)
 assert.equal(otherView.chat.tasks.length,0)
 const otherContinue=ok(await w.r11.post(other,{action:'chatContinue',revision:0}))
 assert.equal(otherContinue.summaries.length,0)
 assert.equal(otherContinue.pendingCards.length,0)
 assert.equal(otherContinue.tasks.length,0)
 const v2reply=await w.client.command('/api/v1/projects/'+w.scope.projectId+'/versions',{
  commandId:'version-v2',action:'createVersion',scope:{kind:'PROJECT',projectId:w.scope.projectId,versionId:null},payload:{canonicalVersion:'v2'},expectedRevision:1})
 assert.equal(v2reply.status,202,JSON.stringify(v2reply.body))
 const v2={projectId:w.scope.projectId,versionId:v2reply.body.evidenceRefs[0]}
 const v2view=ok(await w.r11.get(v2))
 assert.equal(v2view.chat.proposals.length,0)
 assert.equal(v2view.chat.summaries.length,0)
 assert.equal(v2view.chat.tasks.length,0)
 // Another user with write grant has an independent chat state and summaries.
 w.store.transact(w.store.snapshot().revision,tx=>{
  tx.run('INSERT INTO accounts(account_id,name,password_hash,roles,session_epoch,created_at) VALUES(?,?,?,?,?,?)',
   ['acc_other','other','h:other-pass-12345','["member"]',0,new Date(now).toISOString()])
  tx.run('INSERT INTO grants(project_id,account_id,access) VALUES(?,?,?)',[w.scope.projectId,'acc_other','write'])
 })
 const otherClient=browser(w.host)
 const loginReply=await otherClient.send('POST','/api/v1/session',{name:'other',password:'other-pass-12345'})
 assert.equal(loginReply.status,200,JSON.stringify(loginReply.body))
 const otherUserView=ok(await otherClient.send('GET','/api/v1/engineering/r11',undefined,
  {query:{projectId:w.scope.projectId,versionId:w.scope.versionId}}))
 assert.equal(otherUserView.chat.proposals.length,0)
 assert.equal(otherUserView.chat.summaries.length,0)
 assert.equal(otherUserView.chat.tasks.length,0)
 const otherUserContinue=ok(await otherClient.send('POST','/api/v1/engineering/r11',{
  projectId:w.scope.projectId,versionId:w.scope.versionId,action:'chatContinue',revision:otherUserView.revision}))
 assert.equal(otherUserContinue.summaries.length,0)
 // Revoking a source invalidates pending cards and removes the summary from clues.
 const current=ok(await w.r11.get(w.scope))
 const revoked=ok(await w.r11.post(w.scope,{action:'chatRevoke',revision:current.revision,messageId:'m1'}))
 assert.equal(revoked.ok,true)
 const afterRevoke=ok(await w.r11.get(w.scope))
 assert.equal(afterRevoke.chat.summaries.length,0)
 assert.equal(afterRevoke.chat.proposals.find(p=>p.proposalId===intakeCard.proposalId).status,'invalidated')
 ok(await w.r11.post(w.scope,{action:'chatConfirm',revision:revoked.revision,proposalId:intakeCard.proposalId}),422)
 // Grant change (write -> read) creates a different grant partition; projection is empty and writes denied.
 ok(await w.r11.post(w.scope,{action:'chatSend',revision:revoked.revision,messageId:'m3',text:'导入三语 DEV',ttlMs:3*DAY}))
 w.store.transact(w.store.snapshot().revision,tx=>{tx.run('UPDATE grants SET access=? WHERE project_id=? AND account_id=?',
  ['read',w.scope.projectId,w.client.accountId])})
 const readOnlyView=ok(await w.r11.get(w.scope))
 assert.equal(readOnlyView.chat.proposals.length,0)
 assert.equal(readOnlyView.chat.summaries.length,0)
 assert.equal(readOnlyView.chat.tasks.length,0)
 const readContinue=ok(await w.r11.post(w.scope,{action:'chatContinue',revision:readOnlyView.revision}))
 assert.equal(readContinue.summaries.length,0)
 ok(await w.r11.post(w.scope,{action:'chatSend',revision:readOnlyView.revision,messageId:'read-write-denied',text:'训练 8 步'}),403)
 // Revocation/access change bumps the Host grant epoch: re-granting does not resurrect old chat state.
 w.store.transact(w.store.snapshot().revision,tx=>{tx.run('UPDATE grants SET access=? WHERE project_id=? AND account_id=?',
  ['write',w.scope.projectId,w.client.accountId])})
 const regranted=ok(await w.r11.get(w.scope))
 assert.equal(regranted.chat.proposals.length,0)
 assert.equal(regranted.chat.summaries.length,0)
 assert.equal(regranted.chat.tasks.length,0)
})
