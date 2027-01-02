// Round-1 independent review FAIL counterexamples (business/session/memory/port/time/collision aspects).
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createChatState,submitChatInput,fillProposalFields,confirmProposal,createManualProposal,
  listProjectProposals,localDateOf,archiveDailySummary,withdrawSummary,revokeSourceRef,
  listDailySummaries,continueCrossDay,inspectR14Capability,
} from '../../../../../packages/tally-engineering-business/src/r11/index.ts'
import {makeAuth,makeTaskPort,T0,realR14,hasRealR14} from './helpers.mjs'

function modes() {
  const list = [{name:'manual',r14:null}]
  if (hasRealR14) list.push({name:'real R14.1',r14:realR14})
  return list
}

const DAY = 24*60*60*1000

// ---------------------------------------------------------------------------
// Item 1: Chinese comma / English and split two intents into two cards
// ---------------------------------------------------------------------------
for (const {name,r14} of modes()) {
  test(`[review1][${name}] Chinese comma separates two intents into two independent cards`, async () => {
    const s = createChatState({projectId:'p1',versionId:'v1'})
    const res = submitChatInput(s,{
      messageId:'cn-comma',text:'用中缅语料训练 8 步，导入 MM-Dict 作为 FIT',now:T0,auth:makeAuth(),r14,
    })
    assert.equal(res.ok,true,res.code)
    assert.equal(res.cards.length,2,`expected 2 cards from Chinese comma input, got ${res.cards.length}`)
    assert.equal(res.cards[0].templateId,'train')
    assert.equal(res.cards[1].templateId,'intake')
    assert.deepEqual(res.cards[0].missingFields,[])
    assert.deepEqual(res.cards[1].missingFields,[])
  })

  test(`[review1][${name}] English 'and' separates two intents into two independent cards`, async () => {
    const s = createChatState({projectId:'p1',versionId:'v1'})
    const res = submitChatInput(s,{
      messageId:'en-and',text:'Train 8 steps on zh-my data and import MM-Dict as FIT',now:T0,auth:makeAuth(),r14,
    })
    assert.equal(res.ok,true,res.code)
    assert.equal(res.cards.length,2,`expected 2 cards from English 'and' input, got ${res.cards.length}`)
    assert.equal(res.cards[0].templateId,'train')
    assert.equal(res.cards[1].templateId,'intake')
    assert.equal(res.cards[0].values.maxSteps,8)
    assert.equal(res.cards[0].values.direction,'zh-my')
    assert.equal(res.cards[1].values.purpose,'FIT')
    // Ensure 'and' inside a word (brand) is never split.
    const single = submitChatInput(s,{
      messageId:'en-brand',text:'整理 brand 名称规范',now:T0+10,auth:makeAuth(),r14,
    })
    assert.equal(single.cards.length,1)
  })
}

// ---------------------------------------------------------------------------
// Item 2: userId + grantId + epoch isolation on continueCrossDay / revokeSourceRef / archiveDailySummary
// ---------------------------------------------------------------------------
for (const {name,r14} of modes()) {
  test(`[review2][${name}] revokeSourceRef rejects cross-user, cross-grant and nonexistent source revocation`, async () => {
    let s = createChatState({projectId:'p1',versionId:'v1',timeZone:'UTC'})
    s = submitChatInput(s,{
      messageId:'u1-msg',text:'用中缅语料训练 8 步',now:T0,auth:makeAuth(),r14,ttlMs:3*DAY,
    }).state
    const port = makeTaskPort()
    const u1Proposal = s.proposals[0].proposalId
    const arch = archiveDailySummary(s,{now:T0+10,auth:makeAuth(),r14})
    s = arch.state
    const sumId = arch.summary.summaryId

    // Attacker u2 (authorized on same project p1!) tries to revoke u1's message.
    const evilUser = makeAuth({userId:'u2',grantId:'grant-1',epoch:1})
    const r1 = revokeSourceRef(s,{messageId:'u1-msg',now:T0+20,auth:evilUser})
    assert.equal(r1.ok,false,'cross-user revocation must be denied')
    s = r1.state
    assert.equal(s.proposals.find(c=>c.proposalId===u1Proposal).status,'pending')

    // u1 under a DIFFERENT grant (g2, epoch 2) tries to revoke old-grant message without matching triple.
    const otherGrant = makeAuth({grantId:'grant-2',epoch:2})
    const r2 = revokeSourceRef(s,{messageId:'u1-msg',now:T0+21,auth:otherGrant})
    assert.equal(r2.ok,false,'cross-grant revocation must be denied by triple isolation')
    s = r2.state

    // Pre-poisoning: nonexistent messageId must not be added to revocation set.
    const r3 = revokeSourceRef(s,{messageId:'future-not-yet-ingested',now:T0+22,auth:makeAuth()})
    assert.equal(r3.ok,false,'revoking a nonexistent source must fail closed')
    s = r3.state
    assert.ok(!s.revokedSourceIds.includes('future-not-yet-ingested'))

    // Later ingesting that messageId must NOT be poisoned by the earlier failed call.
    s = submitChatInput(s,{messageId:'future-not-yet-ingested',text:'导入 MM-Dict 作为 FIT',now:T0+23,auth:makeAuth(),r14}).state
    assert.ok(s.proposals.some(c=>c.messageId==='future-not-yet-ingested'&&c.status==='pending'))

    // u1's original proposal and summary are still intact and confirmable.
    const cf = await confirmProposal(s,{proposalId:u1Proposal,now:T0+30,auth:makeAuth(),r14,taskPort:port})
    assert.equal(cf.ok,true,cf.code)
    const cont = continueCrossDay(s,{now:T0+DAY,auth:makeAuth(),r14})
    assert.ok(cont.summaries.some(x=>x.summaryId===sumId),'u1 summary not removed by unauthorized revoke')

    // Legitimate owner under exact same userId+grantId+epoch CAN revoke.
    const good = revokeSourceRef(cf.state,{messageId:'u1-msg',now:T0+DAY+10,auth:makeAuth()})
    assert.equal(good.ok,true,'owner under matching grant can revoke own source')
  })

  test(`[review2][${name}] archiveDailySummary never mixes or supersedes across grants; cross-grant re-archive forbidden`, async () => {
    let s = createChatState({projectId:'p1',versionId:'v1',timeZone:'UTC'})
    const auth1 = makeAuth({grantId:'g-A',epoch:1})
    s = submitChatInput(s,{messageId:'m-grantA',text:'用中缅语料训练 8 步',now:T0,auth:auth1,r14}).state
    const a1 = archiveDailySummary(s,{now:T0+10,auth:auth1,r14})
    assert.equal(a1.ok,true)
    s = a1.state
    const sum1 = a1.summary.summaryId

    // Re-auth to g-B epoch 2 on the SAME local day. Try to re-archive the same day's summary.
    const auth2 = makeAuth({grantId:'g-B',epoch:2})
    s = submitChatInput(s,{messageId:'m-grantB',text:'导入 MM-Dict 作为 FIT',now:T0+20,auth:auth2,r14}).state

    const cross = archiveDailySummary(s,{now:T0+30,auth:auth2,r14})
    assert.equal(cross.ok,false,'cross-grant re-archival of an already archived day must be forbidden')
    s = cross.state
    const oldAfter = s.summaries.find(x=>x.summaryId===sum1)
    assert.equal(oldAfter.status,'active','old grant summary was not superseded by cross-grant re-archive')
    assert.deepEqual(oldAfter.sourceRefs,['m-grantA'],'old grant sourceRefs untouched')

    // Next day archive under g-B is allowed but must ONLY cite g-B (epoch 2) sources, never g-A messages.
    const nextDay = T0+DAY
    s = submitChatInput(s,{messageId:'m-day2-A',text:'导入 MM-Dict 作为 DEV',now:nextDay+10,auth:auth1,r14}).state // g-A activity on day2
    const b2 = archiveDailySummary(s,{now:nextDay+20,auth:auth2,r14}) // g-B archives day2 (no g-B message on day2 yet -> or add one)
    void b2
    s = submitChatInput(s,{messageId:'m-day2-B',text:'导入三语语料作为 FIT',now:nextDay+25,auth:auth2,r14}).state
    const b2ok = archiveDailySummary(s,{now:nextDay+30,auth:auth2,r14})
    assert.equal(b2ok.ok,true,b2ok.code)
    assert.ok(b2ok.summary.sourceRefs.includes('m-day2-B'))
    assert.ok(!b2ok.summary.sourceRefs.includes('m-day2-A'),'summary must never cite another grant source message')
    assert.deepEqual(b2ok.summary.taskRefs,[], 'or only own grant tasks')
    assert.ok(b2ok.summary.proposalIds.every(pid=>{
      // Resolve in state: every proposal referenced by this summary belongs to g-B/epoch 2.
      const card = b2ok.state.proposals.find(c=>c.proposalId===pid)
      return card && card.grantId==='g-B' && card.grantEpoch===2
    }),'summary proposalIds only reference own grant cards')

    // continueCrossDay tasks must be isolated by userId+grantId+epoch.
    const contOtherGrant = continueCrossDay(b2ok.state,{now:T0+2*DAY,auth:auth1,r14})
    // auth1 epoch 1 sees its own tasks/summaries, never auth2 epoch 2 tasks or pending cards
    assert.ok(contOtherGrant.tasks.every(t=>t.grantId==='g-A' && t.grantEpoch===1 && t.userId==='u1'))
    assert.ok(contOtherGrant.pendingCards.every(c=>c.grantId==='g-A' && c.grantEpoch===1))
    assert.ok(contOtherGrant.summaries.every(sum=>sum.grantId==='g-A' && sum.grantEpoch===1 && sum.partition.userId==='u1'))
  })

  test(`[review2][${name}] continueCrossDay returns empty/partial-safe data only for exact caller user+grant triple`, async () => {
    const port = makeTaskPort()
    let s = createChatState({projectId:'p1',versionId:'v1',timeZone:'UTC'})
    const auth1 = makeAuth({grantId:'g1',epoch:1})
    const ing = submitChatInput(s,{messageId:'iso-m',text:'用中缅语料训练 8 步',now:T0,auth:auth1,r14,ttlMs:3*DAY})
    s = ing.state
    const cf = await confirmProposal(s,{proposalId:ing.proposalIds[0],now:T0+10,auth:auth1,r14,taskPort:port})
    assert.equal(cf.ok,true)
    s = cf.state
    s = archiveDailySummary(s,{now:T0+20,auth:auth1,r14}).state

    // Another user u2 with access to p1 must not see u1's tasks/summaries/pendingCards.
    const u2 = makeAuth({userId:'u2',grantId:'g9',epoch:7})
    const contU2 = continueCrossDay(s,{now:T0+DAY,auth:u2,r14})
    assert.equal(contU2.ok,true)
    assert.equal(contU2.summaries.length,0)
    assert.equal(contU2.tasks.length,0,'other user must not receive u1 tasks in cross-day continuation')
    assert.equal(contU2.pendingCards.length,0)
  })
}

// ---------------------------------------------------------------------------
// Item 4: R14 <-> manual switching keeps values / r14Doc synchronized and connection status truthful
// ---------------------------------------------------------------------------
if (hasRealR14) {
  test('[review4] switching R14 -> manual -> R14 keeps values/r14Doc deep-equal and connection flags truthful', async () => {
    const port = makeTaskPort()
    let s = createChatState({projectId:'p1',versionId:'v1'})
    const ing = submitChatInput(s,{
      messageId:'sw-1',text:'用中缅语料训练 8 步',now:T0,auth:makeAuth(),r14:realR14,
    })
    assert.equal(ing.r14Connected,true)
    s = ing.state
    const id = ing.proposalIds[0]

    // Switch to manual (r14: null) for an edit.
    const f1 = fillProposalFields(s,{
      proposalId:id,patch:{maxSteps:24,notes:'manual edit'},now:T0+10,auth:makeAuth(),r14:null,
    })
    assert.equal(f1.ok,true)
    assert.equal(f1.r14Connected,false,'manual fill must report r14Connected=false')
    assert.equal(f1.completion,'PARTIAL_NO_R14')
    assert.equal(f1.card.r14Connected,false,'card connection flag must reflect latest transition mode')
    assert.deepEqual(f1.card.values,f1.card.r14Doc.values,'values and r14Doc.values stay in sync after manual edit')
    assert.equal(f1.card.values.maxSteps,24)
    s = f1.state

    // Switch back to R14 for another edit then confirm.
    const f2 = fillProposalFields(s,{
      proposalId:id,patch:{maxSteps:48},now:T0+20,auth:makeAuth(),r14:realR14,
    })
    assert.equal(f2.ok,true,f2.code)
    assert.equal(f2.r14Connected,true)
    assert.deepEqual(f2.card.values,f2.card.r14Doc.values)
    assert.equal(f2.card.values.maxSteps,48)
    s = f2.state

    const cf = await confirmProposal(s,{
      proposalId:id,now:T0+30,auth:makeAuth(),r14:realR14,taskPort:port,
    })
    assert.equal(cf.ok,true,cf.code)
    assert.equal(cf.r14Connected,true)
    assert.equal(cf.card.values.maxSteps,48,'R14 confirm must not resurrect stale r14Doc values (24)')
    const portCall = port.calls.find(c=>c.op==='create')
    assert.equal(portCall.values.maxSteps,48,'taskPort receives latest values')
    assert.deepEqual(cf.card.values,cf.card.r14Doc.values)
    s = cf.state

    // Duplicate confirm replay after R14 disconnects must not misreport a fresh R14 operation.
    const dup = await confirmProposal(s,{
      proposalId:id,now:T0+40,auth:makeAuth(),r14:null,taskPort:port,
    })
    assert.equal(dup.ok,true)
    assert.equal(dup.duplicate,true)
    assert.equal(port.calls.filter(c=>c.op==='create').length,1)
  })

  test('[review4] card created manually then confirmed under R14 opens with values sync; confirm in manual reports manual', async () => {
    const port = makeTaskPort()
    let s = createChatState({projectId:'p1',versionId:'v1'})
    const m = createManualProposal(s,{
      entryId:'man-sw',templateId:'train',fields:{goal:'切换测试',direction:'zh-my'},now:T0,auth:makeAuth(),r14:null,
    })
    s = m.state
    assert.equal(m.card.r14Doc,undefined)
    // Fill remaining field via R14 -> attaches synced r14Doc.
    const f = fillProposalFields(s,{proposalId:m.card.proposalId,patch:{maxSteps:12},now:T0+10,auth:makeAuth(),r14:realR14})
    assert.equal(f.ok,true)
    assert.deepEqual(f.card.values,f.card.r14Doc.values)
    // Now confirm with r14 disconnected -> manual mode used and reported truthfully, values intact.
    const cf = await confirmProposal(f.state,{
      proposalId:m.card.proposalId,now:T0+20,auth:makeAuth(),r14:null,taskPort:port,
    })
    assert.equal(cf.ok,true,cf.code)
    assert.equal(cf.r14Connected,false,'manual confirm must report r14Connected false')
    assert.equal(cf.completion,'PARTIAL_NO_R14')
    assert.equal(cf.card.values.maxSteps,12)
    if (cf.card.r14Doc) assert.deepEqual(cf.card.values,cf.card.r14Doc.values)
  })
}

// ---------------------------------------------------------------------------
// Item 5: TaskPort async, UI/confirm must have real port, async failure never consumes
// ---------------------------------------------------------------------------
for (const {name,r14} of modes()) {
  test(`[review5][${name}] confirmProposal returns a Promise and without real taskPort never fabricates TASK_CREATED or consumes`, async () => {
    let s = createChatState({projectId:'p1',versionId:'v1'})
    s = submitChatInput(s,{messageId:'np-1',text:'用中缅语料训练 8 步',now:T0,auth:makeAuth(),r14}).state
    const id = s.proposals[0].proposalId
    const p = confirmProposal(s,{proposalId:id,now:T0+10,auth:makeAuth(),r14})
    assert.ok(p && typeof p.then === 'function','confirmProposal must return a Promise')
    const res = await p
    assert.equal(res.ok,false)
    assert.equal(res.code,'TASK_PORT_REQUIRED')
    assert.notEqual(res.code,'TASK_CREATED')
    assert.equal(res.created,false)
    assert.equal(res.state.proposals.find(c=>c.proposalId===id).status,'pending','card must remain pending without port')
    assert.equal(res.state.tasks.length,0)
  })

  test(`[review5][${name}] async port resolution is awaited before consuming; async rejection never consumes and retry works`, async () => {
    const port = makeTaskPort({asyncMode:true,delayMs:15})
    let s = createChatState({projectId:'p1',versionId:'v1'})
    s = submitChatInput(s,{messageId:'async-1',text:'用中缅语料训练 8 步',now:T0,auth:makeAuth(),r14}).state
    const id = s.proposals[0].proposalId

    // Inject async failure on first attempt.
    port.state.failNext = 'BACKEND_TIMEOUT'
    const bad = await confirmProposal(s,{proposalId:id,now:T0+10,auth:makeAuth(),r14,taskPort:port})
    assert.equal(bad.ok,false)
    assert.equal(bad.code,'TASK_PORT_FAILED')
    assert.equal(bad.created,false)
    assert.equal(bad.state.proposals.find(c=>c.proposalId===id).status,'pending','async port rejection must NOT consume card')
    assert.equal(bad.state.tasks.length,0)
    assert.equal(bad.state.proposals[0].openedTaskId,undefined)

    // Invalid empty return from createOrGet is also not a successful creation.
    port.state.returnInvalidNext = true
    const inv = await confirmProposal(bad.state,{proposalId:id,now:T0+15,auth:makeAuth(),r14,taskPort:port})
    assert.equal(inv.ok,false,'port returning nothing cannot fabricate task creation')
    assert.equal(inv.state.proposals.find(c=>c.proposalId===id).status,'pending')

    // Retry with working async port -> resolves once and consumes only on success.
    s = inv.state
    const good = await confirmProposal(s,{proposalId:id,now:T0+30,auth:makeAuth(),r14,taskPort:port,confirmationId:'retry-after-timeout'})
    assert.equal(good.ok,true,good.code)
    assert.equal(good.card.status,'consumed')
    assert.ok(good.taskId)
    assert.equal(good.state.tasks.length,1)
  })

  test(`[review5][${name}] sync TaskPort functions still work via await and OPEN_EXISTING requires openExisting port`, async () => {
    const syncPort = makeTaskPort({asyncMode:false})
    let s = createChatState({projectId:'p1',versionId:'v1'})
    s = submitChatInput(s,{messageId:'sy-1',text:'用中缅语料训练 8 步',now:T0,auth:makeAuth(),r14}).state
    const cf = await confirmProposal(s,{proposalId:s.proposals[0].proposalId,now:T0+10,auth:makeAuth(),r14,taskPort:syncPort})
    assert.equal(cf.ok,true)
    assert.equal(syncPort.settled.length,1)

    const visible = [{id:'task-p-1',revision:2,phase:'active',status:'running',allowedOps:['continue','read'],projectPhase:'implementation'}]
    s = submitChatInput(cf.state,{messageId:'sy-2',text:'继续 task-p-1',now:T0+20,auth:makeAuth(),r14,visibleTasks:visible,currentTaskId:'task-p-1'}).state
    const contCard = s.proposals.find(c=>c.action==='OPEN_EXISTING')
    // Port that only has createOrGet cannot satisfy OPEN_EXISTING.
    const wrongPort = {createOrGet:async req=>({taskId:req.taskId})}
    const bad = await confirmProposal(s,{proposalId:contCard.proposalId,now:T0+30,auth:makeAuth(),r14,visibleTasks:visible,taskPort:wrongPort})
    assert.equal(bad.ok,false)
    assert.equal(bad.state.proposals.find(c=>c.proposalId===contCard.proposalId).status,'pending')
    assert.ok(wrongPort && portOpenCount(syncPort)===0,'never call createOrGet to open an existing task')

    const cfOpen = await confirmProposal(bad.state,{proposalId:contCard.proposalId,now:T0+40,auth:makeAuth(),r14,visibleTasks:visible,taskPort:syncPort})
    assert.equal(cfOpen.ok,true,cfOpen.code)
    assert.equal(cfOpen.taskId,'task-p-1')
  })
}

function portOpenCount(port) { return port.calls.filter(c=>c.op==='open').length }

// ---------------------------------------------------------------------------
// Additional: OPEN_EXISTING visibility + real phase/status
// ---------------------------------------------------------------------------
for (const {name,r14} of modes()) {
  test(`[open-existing][${name}] visibility re-checked at confirm and receipt carries real target phase/status`, async () => {
    const port = makeTaskPort()
    const visible = [{id:'task-real-1',revision:7,phase:'active',status:'running',allowedOps:['continue','read'],projectPhase:'testing'}]
    let s = createChatState({projectId:'p1',versionId:'v1'})
    s = submitChatInput(s,{messageId:'oe-1',text:'继续 task-real-1',now:T0,auth:makeAuth(),r14,visibleTasks:visible,currentTaskId:'task-real-1'}).state
    const card = s.proposals.find(c=>c.action==='OPEN_EXISTING')
    assert.ok(card,'OPEN_EXISTING card created')
    assert.equal(card.targetTaskId,'task-real-1')

    // If confirm omits visibleTasks, tracked state visibility is used and still opens with real phase/status.
    const okOpen = await confirmProposal(s,{proposalId:card.proposalId,now:T0+10,auth:makeAuth(),r14,taskPort:port})
    assert.equal(okOpen.ok,true,okOpen.code)
    assert.equal(okOpen.taskId,'task-real-1')
    const rec = okOpen.state.tasks.find(t=>t.taskId==='task-real-1')
    assert.equal(rec.phase,'active','receipt phase must be target real lifecycle phase, not hardcoded waitingUser/template phase')
    assert.equal(rec.status,'running','receipt status must reflect real target status')
    assert.notEqual(rec.status,'waitingUser')
    assert.equal(port.calls[0].req?.expectedRevision ?? port.calls[0].expectedRevision,7,'openExisting gets current target revision')

    // Now task becomes hidden (not in confirm visibleTasks) -> cannot open/consume.
    const card2In = submitChatInput(okOpen.state,{messageId:'oe-2',text:'继续 task-real-1',now:T0+20,auth:makeAuth(),r14,visibleTasks:visible,currentTaskId:'task-real-1'})
    const id2 = card2In.proposalIds[0]
    const hidden = await confirmProposal(card2In.state,{proposalId:id2,now:T0+30,auth:makeAuth(),r14,visibleTasks:[],taskPort:port})
    assert.equal(hidden.ok,false)
    assert.equal(hidden.code,'TARGET_NOT_VISIBLE')
    assert.equal(hidden.state.proposals.find(c=>c.proposalId===id2).status,'pending')
    assert.equal(port.calls.filter(c=>c.op==='open').length,1,'hidden task never passed to openExisting')

    // Completed terminal task keeps real terminal status, never reported as waitingUser.
    const doneVisible = [{id:'task-done-9',revision:3,phase:'completed',status:'completed',allowedOps:['read']}]
    const sDone = submitChatInput(hidden.state,{messageId:'oe-4',text:'继续 task-done-9',now:T0+50,auth:makeAuth(),r14,visibleTasks:doneVisible,currentTaskId:'task-done-9'}).state
    const doneCard = sDone.proposals.find(c=>c.action==='OPEN_EXISTING'&&c.targetTaskId==='task-done-9')
    assert.ok(doneCard,'explicit task token creates OPEN_EXISTING card')
    const cfDone = await confirmProposal(sDone,{proposalId:doneCard.proposalId,now:T0+60,auth:makeAuth(),r14,visibleTasks:doneVisible,taskPort:port})
    assert.equal(cfDone.ok,true,cfDone.code)
    const recDone = cfDone.state.tasks.find(t=>t.taskId==='task-done-9')
    assert.equal(recDone.status,'completed')
    assert.equal(recDone.phase,'completed')
  })
}

// ---------------------------------------------------------------------------
// Additional: NaN / non-finite / non-integer time must never bypass expiry or leak
// ---------------------------------------------------------------------------
test('[NaN-time] NaN, Infinity and non-integer now rejected everywhere with state unchanged', async () => {
  for (const badNow of [NaN,Infinity,-Infinity,-1,1.5,'1000',undefined]) {
    const port = makeTaskPort()
    let s = createChatState({projectId:'p1',versionId:'v1'})
    const badSubmit = submitChatInput(s,{messageId:'bad-t',text:'用中缅语料训练 8 步',now:badNow,auth:makeAuth()})
    assert.equal(badSubmit.ok,false,`submit must reject now=${String(badNow)}`)
    s = submitChatInput(s,{messageId:'ok-t',text:'用中缅语料训练 8 步',now:T0,auth:makeAuth(),ttlMs:1000}).state
    const id = s.proposals[0].proposalId
    const before = structuredClone(s)

    const f = fillProposalFields(s,{proposalId:id,patch:{goal:'x'},now:badNow,auth:makeAuth()})
    assert.equal(f.ok,false,`fill must reject bad now`)
    assert.deepEqual(f.state,before)

    const c = await confirmProposal(s,{proposalId:id,now:badNow,auth:makeAuth(),taskPort:port})
    assert.equal(c.ok,false,`confirm must reject bad now=${String(badNow)}`)
    assert.equal(c.state.proposals[0].status,'pending')
    assert.equal(port.calls.length,0)

    const a = archiveDailySummary(s,{now:badNow,auth:makeAuth()})
    assert.equal(a.ok,false,`archive must reject bad now`)
    const cont = continueCrossDay(s,{now:badNow,auth:makeAuth()})
    assert.equal(cont.ok,false,`continueCrossDay must reject bad now`)
    const lst = listDailySummaries(s,{now:badNow,auth:makeAuth()})
    assert.equal(lst.ok,false,`listDailySummaries must reject bad now`)
    const w = withdrawSummary(s,{summaryId:'x',now:badNow,auth:makeAuth()})
    assert.equal(w.ok,false)
    const rev = revokeSourceRef(s,{messageId:'ok-t',now:badNow,auth:makeAuth()})
    assert.equal(rev.ok,false)
    const m = createManualProposal(s,{templateId:'general',fields:{goal:'x'},now:badNow,auth:makeAuth()})
    assert.equal(m.ok,false)
  }
  // Corrupted expiresAt = NaN also fails closed (never treated as non-expired).
  let s = createChatState({projectId:'p1',versionId:'v1'})
  s = submitChatInput(s,{messageId:'exp-nan',text:'用中缅语料训练 8 步',now:T0,auth:makeAuth()}).state
  s.proposals[0].expiresAt = NaN
  const cf = await confirmProposal(s,{proposalId:s.proposals[0].proposalId,now:T0+10,auth:makeAuth(),taskPort:makeTaskPort()})
  assert.equal(cf.ok,false,'NaN expiresAt must fail closed, never dispatch')
  assert.throws(()=>localDateOf(NaN,'UTC'))
})

// ---------------------------------------------------------------------------
// Additional: messageId / entryId collision resistance
// ---------------------------------------------------------------------------
test('[collision] messageId scoped by user/project/version; manual entryIds cannot collide with chat revocation or types', async () => {
  const r14 = hasRealR14 ? realR14 : null
  let s = createChatState({projectId:'p1',versionId:'v1'})
  const a1 = submitChatInput(s,{messageId:'shared-id',text:'用中缅语料训练 8 步',now:T0,auth:makeAuth({userId:'u1'}),r14})
  const a2 = submitChatInput(a1.state,{messageId:'shared-id',text:'导入 MM-Dict 作为 FIT',now:T0+1,auth:makeAuth({userId:'u2'}),r14})
  assert.equal(a1.ok,true)
  assert.equal(a2.ok,true,'different user reusing messageId string must not hit cross-user MESSAGE_CONFLICT')
  assert.equal(a2.state.proposals.length,2,'two users each keep own card')
  assert.notEqual(a1.proposalIds[0],a2.proposalIds[0])

  // Chat messageId deliberately equals manual prefix to attempt cross-kind collision.
  const chat = submitChatInput(a2.state,{messageId:'manual:entry-X',text:'用中缅语料训练 16 步',now:T0+2,auth:makeAuth({userId:'u1'}),r14,ttlMs:3*DAY})
  assert.equal(chat.ok,true)
  s = chat.state
  const man = createManualProposal(s,{entryId:'entry-X',templateId:'general',fields:{goal:'手动独立卡'},now:T0+3,auth:makeAuth({userId:'u1'}),r14,ttlMs:3*DAY})
  assert.equal(man.ok,true)
  s = man.state
  const manId = man.card.proposalId
  const chatCard = chat.proposalIds[0]

  // Revoking chat message must never touch manual proposal with matching suffix entryId.
  const rev = revokeSourceRef(s,{messageId:'manual:entry-X',now:T0+4,auth:makeAuth({userId:'u1'})})
  assert.equal(rev.ok,true,rev.code)
  s = rev.state
  assert.equal(s.proposals.find(c=>c.proposalId===chatCard).status,'invalidated')
  assert.equal(s.proposals.find(c=>c.proposalId===manId).status,'pending','manual card must survive chat message revocation')
  const cfMan = await confirmProposal(s,{proposalId:manId,now:T0+5,auth:makeAuth({userId:'u1'}),r14,taskPort:makeTaskPort()})
  assert.equal(cfMan.ok,true,cfMan.code)

  // entryId strict typing and entry/content namespaces never collide.
  const badEntry = createManualProposal(s,{entryId:123,templateId:'general',fields:{goal:'x'},now:T0+6,auth:makeAuth()})
  assert.equal(badEntry.ok,false,'non-string entryId must be rejected')
  const emptyEntry = createManualProposal(s,{entryId:'',templateId:'general',fields:{goal:'y'},now:T0+7,auth:makeAuth()})
  assert.equal(emptyEntry.ok,false,'empty entryId must be rejected (not collide with content mode)')
})
