import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createChatState,submitChatInput,fillProposalFields,confirmProposal,createManualProposal,
  localDateOf,archiveDailySummary,withdrawSummary,revokeSourceRef,
  listDailySummaries,continueCrossDay,
} from '../../../../../packages/tally-engineering-business/src/r11/index.ts'
import {makeAuth,makeTaskPort,T0,realR14,hasRealR14} from './helpers.mjs'

const DAY = 24*60*60*1000

function modes() {
  const list = [{name:'manual-fallback',r14:null}]
  if (hasRealR14) list.push({name:'real R14.1',r14:realR14})
  return list
}

test('localDateOf partitions by explicit IANA timeZone, not server-local clock', async () => {
  const instant = Date.parse('2026-03-01T16:30:00.000Z')
  assert.equal(localDateOf(instant,'UTC'),'2026-03-01')
  assert.equal(localDateOf(instant,'Asia/Shanghai'),'2026-03-02')
})

for (const {name,r14} of modes()) {
  test(`[${name}] cross-day continuation finds yesterday's clues and unfinished pending work with provenance`, async () => {
    const port = makeTaskPort()
    let s = createChatState({projectId:'p1',versionId:'v1',timeZone:'UTC'})
    const day1 = T0
    const ing = submitChatInput(s,{
      messageId:'msg-day1',text:'用中缅语料训练 8 步；导入 MM-Dict 作为 FIT',
      now:day1,auth:makeAuth(),r14,ttlMs:2*DAY,
    })
    s = ing.state
    const [idA,idB] = ing.proposalIds
    const cf = await confirmProposal(s,{proposalId:idA,now:day1+100,auth:makeAuth(),r14,taskPort:port})
    assert.equal(cf.ok,true)
    s = cf.state

    const arch = archiveDailySummary(s,{now:day1+200,auth:makeAuth(),r14})
    assert.equal(arch.ok,true,arch.code)
    s = arch.state
    const summary = arch.summary
    assert.equal(summary.clueOnly,true)
    assert.equal(summary.authoritative,false)
    assert.equal(summary.kind,'daily-clue')
    assert.deepEqual(summary.sourceRefs,['msg-day1'])
    assert.ok(summary.text.includes('msg-day1'),'summary text cites its source message')
    assert.match(summary.sourceDigests['msg-day1'],/^[0-9a-f]{64}$/)
    assert.equal(summary.sourceVersions['msg-day1'],'v1')
    assert.equal(summary.partition.localDate,localDateOf(day1,'UTC'))
    assert.equal(summary.partition.timeZone,'UTC')
    assert.equal(summary.partition.userId,'u1')
    assert.equal(summary.partition.projectId,'p1')
    assert.equal(summary.partition.versionId,'v1')

    // Next day: continue with valid authorization.
    const nextDay = day1+DAY
    const cont = continueCrossDay(s,{now:nextDay,auth:makeAuth(),r14})
    assert.equal(cont.ok,true,cont.code)
    assert.equal(cont.cluesOnly,true)
    assert.equal(cont.summaries.length,1)
    assert.equal(cont.summaries[0].summaryId,summary.summaryId)
    assert.deepEqual(cont.summaries[0].sourceRefs,['msg-day1'])
    // Unfinished pending card B from yesterday is continuable; confirmed card A is not pending.
    const pendingIds = cont.pendingCards.map(c=>c.proposalId)
    assert.ok(pendingIds.includes(idB))
    assert.ok(!pendingIds.includes(idA))
    // Yesterday's opened task is discoverable as reference.
    assert.ok(cont.tasks.some(t=>t.taskId===cf.taskId))

    // Continued card B can still be confirmed on day 2 with the same valid grant.
    const cfB = await confirmProposal(cont.state ?? s,{proposalId:idB,now:nextDay+50,auth:makeAuth(),r14,taskPort:port})
    assert.equal(cfB.ok,true,cfB.code)
    assert.notEqual(cfB.taskId,cf.taskId)

    // Summaries never act as task state, approval or training instructions:
    // retrieving cross-day clues created no new task and dispatched nothing.
    assert.equal(port.calls.filter(c=>c.op==='create').length,2)
  })

  test(`[${name}] revoked authorization immediately invalidates pending cards and blocks memory retrieval`, async () => {
    const port = makeTaskPort()
    let s = createChatState({projectId:'p1',versionId:'v1',timeZone:'UTC'})
    const ing = submitChatInput(s,{
      messageId:'msg-revoke',text:'用中缅语料训练 8 步',now:T0,auth:makeAuth(),r14,ttlMs:2*DAY,
    })
    s = ing.state
    const id = ing.proposalIds[0]
    const arch = archiveDailySummary(s,{now:T0+10,auth:makeAuth(),r14})
    s = arch.state

    const revokedAuth = makeAuth({revoked:true})
    const cf = await confirmProposal(s,{proposalId:id,now:T0+20,auth:revokedAuth,r14,taskPort:port})
    assert.equal(cf.ok,false)
    assert.equal(cf.code,'AUTH_REVOKED')
    assert.equal(port.calls.length,0)
    assert.equal(cf.state.tasks.length,0)
    assert.equal(cf.state.proposals.find(c=>c.proposalId===id).status,'invalidated')
    s = cf.state

    // Cross-day / summary retrieval re-checks authorization first: revoked user gets nothing.
    const cont = continueCrossDay(s,{now:T0+DAY,auth:revokedAuth,r14})
    assert.equal(cont.ok,false)
    assert.equal(cont.summaries.length,0)
    assert.equal(cont.pendingCards.length,0)
    const list = listDailySummaries(s,{now:T0+DAY,auth:revokedAuth,r14})
    assert.equal(list.ok,false)
    assert.equal(list.summaries.length,0)
    const arch2 = archiveDailySummary(s,{now:T0+DAY,auth:revokedAuth,r14})
    assert.equal(arch2.ok,false)

    // Even after re-granting a fresh authorization, the invalidated card never dispatches.
    const regranted = makeAuth({grantId:'grant-2',epoch:2})
    const cfAgain = await confirmProposal(s,{proposalId:id,now:T0+DAY+10,auth:regranted,r14,taskPort:port})
    assert.equal(cfAgain.ok,false)
    assert.equal(port.calls.length,0)
  })

  test(`[${name}] switching grant epoch (after revoke/re-auth) never reuses old authorization or old-epoch summaries`, async () => {
    let s = createChatState({projectId:'p1',versionId:'v1',timeZone:'UTC'})
    const ing = submitChatInput(s,{
      messageId:'msg-epoch1',text:'用中缅语料训练 8 步',now:T0,auth:makeAuth(),r14,ttlMs:3*DAY,
    })
    s = ing.state
    const id1 = ing.proposalIds[0]
    const arch1 = archiveDailySummary(s,{now:T0+10,auth:makeAuth(),r14})
    s = arch1.state
    const oldSummaryId = arch1.summary.summaryId

    // User re-authenticates with a new grant epoch (e.g. token rotation / permission reset).
    const auth2 = makeAuth({grantId:'grant-2',epoch:2})
    const port = makeTaskPort()
    const cfOld = await confirmProposal(s,{proposalId:id1,now:T0+DAY,auth:auth2,r14,taskPort:port})
    assert.equal(cfOld.ok,false)
    assert.equal(cfOld.code,'AUTH_GRANT_CHANGED')
    assert.equal(port.calls.length,0)
    s = cfOld.state
    assert.equal(s.proposals.find(c=>c.proposalId===id1).status,'invalidated')

    // Old-epoch summary is not reused as current-authorized memory under the new grant.
    const cont = continueCrossDay(s,{now:T0+DAY+1,auth:auth2,r14})
    assert.equal(cont.ok,true)
    assert.ok(!cont.summaries.some(sum=>sum.summaryId===oldSummaryId),'old grant epoch summary not reused')

    // Fresh activity under epoch 2 produces a summary that IS retrievable next day.
    submitChatInput(s,{messageId:'msg-epoch2',text:'用中缅语料训练 16 步',now:T0+DAY+2,auth:auth2,r14})
    s = submitChatInput(s,{messageId:'msg-epoch2b',text:'导入 MM-Dict 作为 FIT',now:T0+DAY+3,auth:auth2,r14}).state
    const arch2 = archiveDailySummary(s,{now:T0+DAY+4,auth:auth2,r14})
    assert.equal(arch2.ok,true)
    const cont2 = continueCrossDay(arch2.state,{now:T0+2*DAY,auth:auth2,r14})
    assert.ok(cont2.summaries.some(sum=>sum.summaryId===arch2.summary.summaryId))
    assert.ok(cont2.summaries.every(sum=>sum.grantEpoch===2))
  })

  test(`[${name}] project isolation and version switch never mix cards or memory`, async () => {
    let s1 = createChatState({projectId:'p1',versionId:'v1',timeZone:'UTC'})
    const ing = submitChatInput(s1,{
      messageId:'msg-p1',text:'用中缅语料训练 8 步',now:T0,auth:makeAuth(),r14,ttlMs:3*DAY,
    })
    s1 = ing.state
    const idP1 = ing.proposalIds[0]
    const arch = archiveDailySummary(s1,{now:T0+10,auth:makeAuth(),r14})
    s1 = arch.state

    // User authorized for p2 (or for both projects, actively viewing p2) must not see p1 memory/cards.
    const authP2 = makeAuth({projectIds:['p1','p2']})
    const listP2 = listDailySummaries(s1,{now:T0+20,auth:authP2,projectId:'p2',r14})
    assert.ok(listP2.summaries.every(sum=>sum.partition.projectId==='p2'))
    assert.equal(listP2.summaries.length,0,'p1 summaries never returned for p2 query')
    const contP2 = continueCrossDay(s1,{now:T0+DAY,auth:authP2,projectId:'p2',r14})
    assert.equal(contP2.summaries.length,0)
    assert.equal(contP2.pendingCards.length,0)

    // User not authorized for p1 at all gets hard denial with empty data on p1 store.
    const outsider = makeAuth({projectIds:['p2']})
    const denyList = listDailySummaries(s1,{now:T0+20,auth:outsider,r14})
    assert.equal(denyList.ok,false)
    assert.equal(denyList.summaries.length,0)
    const denyCf = await confirmProposal(s1,{proposalId:idP1,now:T0+20,auth:outsider,r14,taskPort:makeTaskPort()})
    assert.equal(denyCf.ok,false)
    assert.equal(denyCf.code,'PROJECT_FORBIDDEN')

    // Version switch: old grant/version v1 cannot confirm cards when current auth is on v2.
    const authV2 = makeAuth({versionId:'v2'})
    const cfV2 = await confirmProposal(s1,{proposalId:idP1,now:T0+30,auth:authV2,r14,taskPort:makeTaskPort()})
    assert.equal(cfV2.ok,false)
    assert.equal(cfV2.code,'VERSION_MISMATCH')
    const contV2 = continueCrossDay(s1,{now:T0+DAY,auth:authV2,r14})
    assert.equal(contV2.ok,false)
    assert.equal(contV2.summaries.length,0)

    // Separate project store for p2 has its own independent cards and summaries.
    let s2 = createChatState({projectId:'p2',versionId:'v1',timeZone:'UTC'})
    const authBoth = makeAuth({projectIds:['p1','p2']})
    const ing2 = submitChatInput(s2,{messageId:'msg-p2',text:'导入 MM-Dict 作为 FIT',now:T0+40,auth:authBoth,r14})
    s2 = archiveDailySummary(ing2.state,{now:T0+50,auth:authBoth,r14}).state
    const contP1Clean = continueCrossDay(s1,{now:T0+DAY,auth:authBoth,r14})
    assert.ok(contP1Clean.summaries.every(sum=>sum.partition.projectId==='p1'))
    assert.ok(contP1Clean.summaries.every(sum=>!sum.sourceRefs.includes('msg-p2')))
    const contP2Clean = continueCrossDay(s2,{now:T0+DAY,auth:authBoth,r14})
    assert.ok(contP2Clean.summaries.every(sum=>sum.partition.projectId==='p2' && !sum.sourceRefs.includes('msg-p1')))
  })

  test(`[${name}] source revocation and summary withdrawal remove clues and block source proposals`, async () => {
    const port = makeTaskPort()
    let s = createChatState({projectId:'p1',versionId:'v1',timeZone:'UTC'})
    const ing = submitChatInput(s,{
      messageId:'msg-src-revoke',text:'用中缅语料训练 8 步；导入 MM-Dict 作为 FIT',now:T0,auth:makeAuth(),r14,ttlMs:3*DAY,
    })
    s = ing.state
    const [idA] = ing.proposalIds
    const arch = archiveDailySummary(s,{now:T0+10,auth:makeAuth(),r14})
    s = arch.state
    const sum1 = arch.summary.summaryId

    // Withdrawal by another user is denied.
    const otherUser = makeAuth({userId:'u2'})
    const badW = withdrawSummary(s,{summaryId:sum1,now:T0+15,auth:otherUser})
    assert.equal(badW.ok,false)

    // Revoke one source message: cards citing it are invalidated; summaries citing it are excluded.
    const rev = revokeSourceRef(s,{messageId:'msg-src-revoke',now:T0+20,auth:makeAuth()})
    assert.equal(rev.ok,true)
    s = rev.state
    assert.equal(s.proposals.find(c=>c.proposalId===idA).status,'invalidated')
    const cfRev = await confirmProposal(s,{proposalId:idA,now:T0+21,auth:makeAuth(),r14,taskPort:port})
    assert.equal(cfRev.ok,false)
    assert.equal(port.calls.length,0)
    const contAfterRev = continueCrossDay(s,{now:T0+DAY,auth:makeAuth(),r14})
    assert.ok(!contAfterRev.summaries.some(sum=>sum.summaryId===sum1),'summary citing revoked source is excluded')
  })

  test(`[${name}] withdrawSummary is idempotent for owner and removes summary from retrieval`, async () => {
    let s = createChatState({projectId:'p1',versionId:'v1',timeZone:'UTC'})
    s = submitChatInput(s,{messageId:'msg-w',text:'用中缅语料训练 8 步',now:T0,auth:makeAuth(),r14}).state
    const arch = archiveDailySummary(s,{now:T0+10,auth:makeAuth(),r14})
    s = arch.state
    const sumId = arch.summary.summaryId

    const w1 = withdrawSummary(s,{summaryId:sumId,now:T0+20,auth:makeAuth()})
    assert.equal(w1.ok,true)
    s = w1.state
    assert.equal(s.summaries.find(sum=>sum.summaryId===sumId).status,'withdrawn')
    const w2 = withdrawSummary(s,{summaryId:sumId,now:T0+30,auth:makeAuth()})
    assert.equal(w2.ok,true)
    s = w2.state
    const cont = continueCrossDay(s,{now:T0+DAY,auth:makeAuth(),r14})
    assert.ok(!cont.summaries.some(sum=>sum.summaryId===sumId))
  })

  test(`[${name}] re-archiving a day supersedes its previous summary version (no duplicate clues)`, async () => {
    let s = createChatState({projectId:'p1',versionId:'v1',timeZone:'UTC'})
    s = submitChatInput(s,{messageId:'msg-d1',text:'用中缅语料训练 8 步',now:T0,auth:makeAuth(),r14}).state
    const a1 = archiveDailySummary(s,{now:T0+10,auth:makeAuth(),r14})
    assert.equal(a1.summary.version,1)
    s = a1.state
    s = submitChatInput(s,{messageId:'msg-d2',text:'导入 MM-Dict 作为 FIT',now:T0+20,auth:makeAuth(),r14}).state
    const a2 = archiveDailySummary(s,{now:T0+30,auth:makeAuth(),r14})
    assert.equal(a2.ok,true)
    assert.equal(a2.summary.version,2)
    assert.equal(a2.summary.supersedes,a1.summary.summaryId)
    assert.ok(a2.summary.sourceRefs.includes('msg-d1') && a2.summary.sourceRefs.includes('msg-d2'))
    s = a2.state
    assert.equal(s.summaries.find(sum=>sum.summaryId===a1.summary.summaryId).status,'superseded')

    const cont = continueCrossDay(s,{now:T0+DAY,auth:makeAuth(),r14})
    const ids = cont.summaries.map(sum=>sum.summaryId)
    assert.ok(ids.includes(a2.summary.summaryId))
    assert.ok(!ids.includes(a1.summary.summaryId))
  })
}

test('timeZone partition is part of summary identity (same instant, different timeZone -> distinct partitions)', async () => {
  const instant = Date.parse('2026-03-01T16:30:00.000Z')
  const sUtc = createChatState({projectId:'p1',versionId:'v1',timeZone:'UTC'})
  const mUtc = submitChatInput(sUtc,{messageId:'m-tz-1',text:'用中缅语料训练 8 步',now:instant,auth:makeAuth()}).state
  const aUtc = archiveDailySummary(mUtc,{now:instant+1,auth:makeAuth(),timeZone:'UTC'})
  const aSh = archiveDailySummary(aUtc.state,{now:instant+2,auth:makeAuth(),timeZone:'Asia/Shanghai'})
  assert.equal(aUtc.summary.partition.localDate,'2026-03-01')
  assert.equal(aSh.summary.partition.localDate,'2026-03-02')
  assert.notEqual(aUtc.summary.partition.key,aSh.summary.partition.key)
  assert.notEqual(aUtc.summary.summaryId,aSh.summary.summaryId)
})
