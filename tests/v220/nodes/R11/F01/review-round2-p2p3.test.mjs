// Round-3 counterexamples for Round-2 independent review FAIL (P2 and P3 items).
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createChatState,submitChatInput,fillProposalFields,confirmProposal,createManualProposal,
  listProjectProposals,archiveDailySummary,withdrawSummary,revokeSourceRef,
  listDailySummaries,continueCrossDay,
} from '../../../../../packages/tally-engineering-business/src/r11/index.ts'
import {makeAuth,makeTaskPort,T0,realR14,hasRealR14} from './helpers.mjs'
import {proposalCardViews} from '../../../../../apps/tally-web/src/features/v220/engineering/r11/chat/view.ts'

const DAY = 24*60*60*1000
function modes() {
  const list = [{name:'manual',r14:null}]
  if (hasRealR14) list.push({name:'real R14.1',r14:realR14})
  return list
}

// P2-a: OPEN_EXISTING without any visibility info defaults to REJECT
for (const {name,r14} of modes()) {
  test(`[r3-openvis][${name}] OPEN_EXISTING with no visibility info anywhere defaults to deny`, async () => {
    const port = makeTaskPort()
    let s = createChatState({projectId:'p1',versionId:'v1'})
    assert.deepEqual(s.visibleTasks,{},'initial state has no tracked visible tasks')
    const m = createManualProposal(s,{
      entryId:'manual-open-no-vis',templateId:'general',fields:{goal:'打开未声明可见性的任务'},
      targetTaskId:'task-no-vis-1',now:T0,auth:makeAuth(),r14,
    })
    assert.equal(m.ok,true)
    s = m.state
    assert.equal(m.card.action,'OPEN_EXISTING')
    assert.equal(m.card.targetTaskId,'task-no-vis-1')

    const cf = await confirmProposal(s,{
      proposalId:m.card.proposalId,now:T0+10,auth:makeAuth(),r14,taskPort:port, // visibleTasks omitted, state.visibleTasks empty
    })
    assert.equal(cf.ok,false,'OPEN_EXISTING without visibility info must be denied by default')
    assert.equal(cf.code,'TARGET_NOT_VISIBLE')
    assert.equal(cf.state.proposals[0].status,'pending','card must not be consumed')
    assert.equal(port.calls.filter(c=>c.op==='open').length,0,'openExisting port never called without visibility')

    // When visibility IS supplied and includes target -> allowed.
    const vis = [{id:'task-no-vis-1',revision:3,phase:'active',status:'running',allowedOps:['continue','read']}]
    const ok = await confirmProposal(cf.state,{
      proposalId:m.card.proposalId,now:T0+20,auth:makeAuth(),r14,visibleTasks:vis,taskPort:port,
    })
    assert.equal(ok.ok,true,ok.code)
    assert.equal(ok.taskId,'task-no-vis-1')
  })
}

// P2-b: listProjectProposals & UI projection unified via checkScopeAuth (revoked/expired/version/project/grant)
test('[r3-scope] listProjectProposals and proposalCardViews use unified checkScopeAuth + grant/expiry projection', () => {
  let s = createChatState({projectId:'p1',versionId:'v1'})
  const authG1 = makeAuth({grantId:'g1',epoch:1})
  s = submitChatInput(s,{messageId:'g1-m',text:'用中缅语料训练 8 步',now:T0,auth:authG1,ttlMs:1000}).state
  const idG1 = s.proposals[0].proposalId

  // Valid current grant at T0+10: both show card; consistent IDs.
  const lp1 = listProjectProposals(s,{auth:authG1,now:T0+10})
  const vp1 = proposalCardViews(s,{auth:authG1,now:T0+10})
  assert.equal(lp1.length,1)
  assert.equal(vp1.length,1)
  assert.deepEqual(lp1.map(c=>c.proposalId),vp1.map(v=>v.proposalId))

  // Revoked auth -> BOTH empty (unified checkScopeAuth), NOT divergent custom lists.
  const rev = {...authG1,revoked:true}
  assert.equal(listProjectProposals(s,{auth:rev,now:T0+10}).length,0,'listProjectProposals must deny revoked auth via checkScopeAuth')
  assert.equal(proposalCardViews(s,{auth:rev,now:T0+10}).length,0,'proposalCardViews must deny revoked auth via checkScopeAuth')

  // Version mismatch (auth.versionId v2 while state versionId v1) -> BOTH empty.
  const ver2 = {...authG1,versionId:'v2'}
  assert.equal(listProjectProposals(s,{auth:ver2,now:T0+10}).length,0)
  assert.equal(proposalCardViews(s,{auth:ver2,now:T0+10}).length,0)

  // Expired authorization (auth.expiresAt <= now) -> BOTH empty.
  const expAuth = {...authG1,expiresAt:T0+5}
  assert.equal(listProjectProposals(s,{auth:expAuth,now:T0+10}).length,0)
  assert.equal(proposalCardViews(s,{auth:expAuth,now:T0+10}).length,0)

  // Missing/invalid grant triple -> BOTH empty.
  const noGrant = {...authG1,epoch:NaN}
  assert.equal(listProjectProposals(s,{auth:noGrant,now:T0+10}).length,0)
  assert.equal(proposalCardViews(s,{auth:noGrant,now:T0+10}).length,0)

  // Grant mismatch on cards: cards created under g1 are NOT projected as current proposals under g2/epoch2.
  const authG2 = makeAuth({grantId:'g2',epoch:2})
  assert.equal(listProjectProposals(s,{auth:authG2,now:T0+10}).length,0,'listProjectProposals excludes other-grant cards')
  assert.equal(proposalCardViews(s,{auth:authG2,now:T0+10}).length,0,'proposalCardViews excludes other-grant cards')

  // Add a card under g2 -> both project ONLY the g2 card, identical proposalId lists.
  s = submitChatInput(s,{messageId:'g2-m',text:'导入 MM-Dict 作为 FIT',now:T0+15,auth:authG2,ttlMs:2000}).state
  const g2List = listProjectProposals(s,{auth:authG2,now:T0+20}).map(c=>c.proposalId)
  const g2View = proposalCardViews(s,{auth:authG2,now:T0+20}).map(v=>v.proposalId)
  assert.deepEqual(g2List,g2View)
  assert.ok(!g2List.includes(idG1))

  // Expiry projection consistency: at T0+1000 (g1 expiresAt) g1 would be expired; check g2 at its expiry boundary T0+2015.
  const expLp = listProjectProposals(s,{auth:authG2,now:T0+2015})
  const expVp = proposalCardViews(s,{auth:authG2,now:T0+2015})
  assert.equal(expLp[0].status,'expired','listProjectProposals marks expired at now === expiresAt')
  assert.equal(expVp[0].effectiveStatus,'expired')
  assert.equal(expVp[0].confirmDisabled,true)
})

// P2-c: revokeSourceRef find includes userId/grantId/epoch (two users sharing messageId string)
test('[r3-revfind] revokeSourceRef finds by exact triple when multiple users share the same messageId string', () => {
  let s = createChatState({projectId:'p1',versionId:'v1'})
  const authU1 = makeAuth({userId:'u1',grantId:'g-u1',epoch:1})
  const authU2 = makeAuth({userId:'u2',grantId:'g-u2',epoch:1})
  // u1 is ingested FIRST (so naive .find by messageId alone returns u1's message even when u2 calls).
  s = submitChatInput(s,{messageId:'dup-msg-id',text:'用中缅语料训练 8 步',now:T0,auth:authU1,ttlMs:DAY}).state
  s = submitChatInput(s,{messageId:'dup-msg-id',text:'导入 MM-Dict 作为 FIT',now:T0+1,auth:authU2,ttlMs:DAY}).state
  assert.equal(s.messages.filter(m=>m.messageId==='dup-msg-id').length,2,'both users have their own message record')
  assert.equal(s.proposals.length,2)
  const cardU1 = s.proposals.find(c=>c.userId==='u1').proposalId
  const cardU2 = s.proposals.find(c=>c.userId==='u2').proposalId

  // u2 revokes their OWN message 'dup-msg-id' -> must succeed and ONLY invalidate u2's card.
  const r2 = revokeSourceRef(s,{messageId:'dup-msg-id',now:T0+10,auth:authU2})
  assert.equal(r2.ok,true,`u2 legitimate self-revocation must succeed (find must include triple), got ${r2.code}`)
  s = r2.state
  assert.equal(s.proposals.find(c=>c.proposalId===cardU2).status,'invalidated')
  assert.equal(s.proposals.find(c=>c.proposalId===cardU1).status,'pending','u1 card must remain untouched')

  // u1 revokes their OWN message -> must also succeed, leaving u2 already-invalidated card unaffected.
  const r1 = revokeSourceRef(s,{messageId:'dup-msg-id',now:T0+11,auth:authU1})
  assert.equal(r1.ok,true,`u1 self-revocation after u2 used same messageId must succeed, got ${r1.code}`)
  s = r1.state
  assert.equal(s.proposals.find(c=>c.proposalId===cardU1).status,'invalidated')

  // Cross-user attempt with a messageId u2 doesn't own under their triple still fails.
  const r3 = revokeSourceRef(s,{messageId:'never-existed',now:T0+12,auth:authU1})
  assert.equal(r3.ok,false)
})

// P3-a: Same entryId with different values/template -> conflict (not silent ALREADY_EXISTS or duplicate entryId)
test('[r3-entry] same entryId with different values or templateId returns conflict and never mutates original', () => {
  const s0 = createChatState({projectId:'p1',versionId:'v1'})
  const auth = makeAuth()
  const a = createManualProposal(s0,{entryId:'same-entry-1',templateId:'general',fields:{goal:'原始目标甲'},now:T0,auth})
  assert.equal(a.ok,true)
  assert.equal(a.state.proposals.length,1)
  const origCard = structuredClone(a.state.proposals[0])

  // Same entryId, different values -> conflict.
  const b = createManualProposal(a.state,{entryId:'same-entry-1',templateId:'general',fields:{goal:'改成目标乙'},now:T0+10,auth})
  assert.equal(b.ok,false,`same entryId different values must not return ok:true, got ${b.code}`)
  assert.ok(String(b.code).includes('CONFLICT'),`conflict code expected, got ${b.code}`)
  assert.equal(b.state.proposals.length,1,'conflicting submission adds no extra card')
  assert.deepEqual(b.state.proposals[0],origCard,'original card values untouched on conflict')

  // Same entryId, different templateId -> also conflict.
  const c = createManualProposal(a.state,{entryId:'same-entry-1',templateId:'intake',fields:{source:'MM-Dict',purpose:'FIT'},now:T0+20,auth})
  assert.equal(c.ok,false)
  assert.ok(String(c.code).includes('CONFLICT'))
  assert.equal(c.state.proposals.length,1)

  // Same entryId, same values (different key order on nested/object content -> canonical equal) -> idempotent OK.
  const d = createManualProposal(a.state,{entryId:'same-entry-1',templateId:'general',fields:{goal:'原始目标甲'},now:T0+30,auth})
  assert.equal(d.ok,true)
  assert.equal(d.card.proposalId,origCard.proposalId)
  assert.equal(d.state.proposals.length,1)
})

// P3-b: ASCII comma splits two intents into two cards
for (const {name,r14} of modes()) {
  test(`[r3-ascii-comma][${name}] ASCII comma separates two intents into two cards`, () => {
    const s = createChatState({projectId:'p1',versionId:'v1'})
    const res = submitChatInput(s,{
      messageId:'ascii-c1',text:'用中缅语料训练 8 步, 导入 MM-Dict 作为 FIT',now:T0,auth:makeAuth(),r14,
    })
    assert.equal(res.ok,true)
    assert.equal(res.cards.length,2,`ASCII comma must split into 2 cards, got ${res.cards.length}`)
    assert.equal(res.cards[0].templateId,'train')
    assert.equal(res.cards[1].templateId,'intake')
    assert.deepEqual(res.cards[0].missingFields,[])
    assert.deepEqual(res.cards[1].missingFields,[])

    const en = submitChatInput(s,{messageId:'ascii-c2',text:'Train 8 steps on zh-my, import MM-Dict as FIT',now:T0+10,auth:makeAuth(),r14})
    assert.equal(en.cards.length,2)
    assert.equal(en.cards[0].values.maxSteps,8)
    assert.equal(en.cards[1].values.purpose,'FIT')
  })
}

// P3-c: withdrawSummary honors auth.expiresAt (and revoked) via checkScopeAuth; summary expiresAt respected
test('[r3-withdraw-exp] withdrawSummary rejects expired auth (auth.expiresAt <= now) and summary expiresAt filters reads', () => {
  let s = createChatState({projectId:'p1',versionId:'v1',timeZone:'UTC'})
  const auth = makeAuth()
  s = submitChatInput(s,{messageId:'w-msg',text:'用中缅语料训练 8 步',now:T0,auth}).state
  const a = archiveDailySummary(s,{now:T0+10,auth,ttlMs:1000})
  assert.equal(a.ok,true)
  s = a.state
  const sumId = a.summary.summaryId
  assert.equal(a.summary.expiresAt,T0+1010,'archiveDailySummary sets summary expiresAt when ttlMs given')

  // auth.expiresAt already passed at withdrawal time -> must NOT withdraw.
  const expiredAuth = {...auth,expiresAt:T0+40}
  const w1 = withdrawSummary(s,{summaryId:sumId,now:T0+50,auth:expiredAuth})
  assert.equal(w1.ok,false,'withdrawSummary must reject expired authorization (auth.expiresAt <= now)')
  assert.equal(w1.state.summaries.find(x=>x.summaryId===sumId).status,'active','summary must remain active when withdrawal denied by expired auth')

  // Valid auth can withdraw before expiry.
  const w2 = withdrawSummary(s,{summaryId:sumId,now:T0+60,auth})
  assert.equal(w2.ok,true,w2.code)
  assert.equal(w2.state.summaries.find(x=>x.summaryId===sumId).status,'withdrawn')

  // Separate summary with short summary expiresAt -> excluded from listDailySummaries/continueCrossDay once now >= expiresAt.
  let s2 = createChatState({projectId:'p1',versionId:'v1',timeZone:'UTC'})
  s2 = submitChatInput(s2,{messageId:'s2-m',text:'导入 MM-Dict 作为 FIT',now:T0,auth,ttlMs:DAY}).state
  s2 = archiveDailySummary(s2,{now:T0+20,auth,ttlMs:500}).state
  const beforeExp = listDailySummaries(s2,{now:T0+519,auth})
  assert.equal(beforeExp.summaries.length,1)
  const atExp = listDailySummaries(s2,{now:T0+520,auth})
  assert.equal(atExp.summaries.length,0,'expired summary (now >= summary.expiresAt) excluded from listDailySummaries')
  const contExp = continueCrossDay(s2,{now:T0+DAY,auth})
  assert.equal(contExp.summaries.length,0,'expired summary never surfaces in cross-day continuation')
})
