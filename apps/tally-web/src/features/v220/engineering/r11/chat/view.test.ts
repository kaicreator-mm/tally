import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createChatState,submitChatInput,fillProposalFields,inspectR14Capability,confirmProposal,listProjectProposals,
} from '../../../../../../../../packages/tally-engineering-business/src/r11/index.ts'
import {
  capabilityBanner,authBanner,proposalCardViews,manualEntryFields,dailySummaryViews,mergeProposalOutcome,
} from './view.ts'

const T0 = Date.parse('2026-03-01T02:00:00.000Z')
const auth = {userId:'u1',grantId:'g1',epoch:1,projectIds:['p1'],versionId:'v1',revoked:false,revokedRefs:[]}

test('capabilityBanner explicitly labels PARTIAL_NO_R14 in zh and en', () => {
  const cap = inspectR14Capability(null)
  const zh = capabilityBanner(cap,'zh')
  const en = capabilityBanner(cap,'en')
  assert.equal(zh.tone,'warn')
  assert.ok(zh.badge.includes('PARTIAL_NO_R14'))
  assert.ok(zh.text.includes('部分完成'))
  assert.ok(en.text.toLowerCase().includes('partial'))
  assert.equal(capabilityBanner(inspectR14Capability(null)).tone,'warn')
})

test('proposalCardViews shows two independent cards, missing fields and disables confirm until ready/expired', () => {
  let s = createChatState({projectId:'p1',versionId:'v1',timeZone:'UTC',proposalTtlMs:1000})
  const ing = submitChatInput(s,{
    messageId:'m-web',text:'帮我微调模型；导入语料',now:T0,auth,
  })
  s = ing.state
  assert.equal(ing.cards.length,2)
  let views = proposalCardViews(s,{auth,now:T0+10})
  assert.equal(views.length,2)
  assert.notEqual(views[0].proposalId,views[1].proposalId)
  assert.ok(views.every(v=>v.effectiveStatus==='pending'))
  assert.ok(views.every(v=>v.confirmDisabled && v.missingFields.length>0))

  // Fill card 0's fields only -> only card 0 becomes confirmable.
  const first = views[0]
  const sampleByName: Record<string,unknown> = {source:'MM-Dict',purpose:'FIT',direction:'zh-my',maxSteps:8,goal:'g'}
  const patch = Object.fromEntries(first.missingFields.map(n=>[n,sampleByName[n]]))
  const fill = fillProposalFields(s,{proposalId:first.proposalId,patch,now:T0+20,auth})
  assert.equal(fill.ok,true)
  s = fill.state
  views = proposalCardViews(s,{auth,now:T0+30})
  assert.equal(views[0].confirmDisabled,false)
  assert.equal(views[1].confirmDisabled,true,'second card still missing its own fields')

  // At expiry both views flip to expired and disable confirmation.
  const afterExpiry = proposalCardViews(s,{auth,now:T0+1000})
  assert.ok(afterExpiry.every(v=>v.effectiveStatus==='expired' && v.confirmDisabled))
})

test('proposalCardViews never leaks another user or project cards', () => {
  const s0 = createChatState({projectId:'p1',versionId:'v1'})
  const s1 = submitChatInput(s0,{messageId:'m-u1',text:'用中缅语料训练 8 步',now:T0,auth}).state
  const otherViews = proposalCardViews(s1,{auth:{...auth,userId:'u2'},now:T0})
  assert.equal(otherViews.length,0)
  const otherProj = proposalCardViews(s1,{auth:{...auth,projectIds:['p2']},now:T0,projectId:'p2'})
  assert.equal(otherProj.length,0)
})

test('manualEntryFields exposes deterministic schema fields with enum options and labels', () => {
  const dirField = manualEntryFields('train').find(f=>f.name==='direction')
  assert.ok(dirField && dirField.required && dirField.options?.includes('zh-my'))
  const purpose = manualEntryFields('intake').find(f=>f.name==='purpose')
  assert.ok(purpose && purpose.options?.includes('FIT') && purpose.options?.includes('DEV'))
  assert.ok(manualEntryFields('general','en').length>=1)
})

test('dailySummaryViews renders source provenance, clue-only notice and withdraw affordance', () => {
  const rows = dailySummaryViews({
    summaries:[{
      summaryId:'sum1',version:1,status:'active',clueOnly:true,authoritative:false,kind:'daily-clue',
      partition:{userId:'u1',projectId:'p1',versionId:'v1',localDate:'2026-02-28',timeZone:'UTC',key:'u1|p1|v1|2026-02-28|UTC',grantId:'g1',grantEpoch:1},
      localDate:'2026-02-28',timeZone:'UTC',text:'clue',sourceRefs:['m1','m2'],taskRefs:[],proposalIds:[],
      sourceDigests:{},sourceVersions:{},grantId:'g1',grantEpoch:1,observedAt:T0,createdAt:T0,r14Connected:false,
    } as never],
  },'zh')
  assert.equal(rows.length,1)
  assert.equal(rows[0].sourceText,'m1, m2')
  assert.ok(rows[0].clueNotice.includes('线索'))
  assert.equal(rows[0].canWithdraw,true)
})

test('revoked auth UI projection: unified checkScopeAuth yields empty card projection and withdraw disabled', async () => {
  let s = createChatState({projectId:'p1',versionId:'v1'})
  s = submitChatInput(s,{messageId:'m-rev-ui',text:'用中缅语料训练 8 步',now:T0,auth}).state
  const revokedAuth = {...auth,revoked:true}
  const views = proposalCardViews(s,{auth:revokedAuth,now:T0+10})
  assert.equal(views.length,0,'proposalCardViews shares checkScopeAuth with listProjectProposals and returns empty on revoked')
  assert.equal(listProjectProposals(s,{auth:revokedAuth,now:T0+10}).length,0)
  assert.equal(proposalCardViews(s,{auth:{...auth,expiresAt:T0+5},now:T0+10}).length,0)
  assert.equal(listProjectProposals(s,{auth:{...auth,expiresAt:T0+5},now:T0+10}).length,0)

  const sum = {
    summaryId:'sum-r',version:1,status:'active',clueOnly:true,authoritative:false,kind:'daily-clue',
    partition:{userId:'u1',projectId:'p1',versionId:'v1',localDate:'2026-02-28',timeZone:'UTC',key:'k',grantId:'g1',grantEpoch:1},
    localDate:'2026-02-28',timeZone:'UTC',text:'clue',sourceRefs:['m1'],taskRefs:[],proposalIds:[],
    sourceDigests:{},sourceVersions:{},grantId:'g1',grantEpoch:1,observedAt:T0,createdAt:T0,r14Connected:false,
  } as never
  assert.equal(dailySummaryViews({summaries:[sum],auth:revokedAuth},'zh')[0].canWithdraw,false)
  assert.equal(dailySummaryViews({summaries:[sum],auth:{...auth,userId:'u2'}},'zh')[0].canWithdraw,false)
  assert.equal(dailySummaryViews({summaries:[sum],auth:{...auth,grantId:'other-grant'}},'zh')[0].canWithdraw,false)
})

test('mergeProposalOutcome rebases out-of-order sibling confirmations idempotently (never reverts sibling or drops receipts)', async () => {
  let s0 = createChatState({projectId:'p1',versionId:'v1'})
  s0 = submitChatInput(s0,{messageId:'m-merge',text:'用中缅语料训练 8 步，导入 MM-Dict 作为 FIT',now:T0,auth}).state
  const [idA,idB] = s0.proposals.map(p=>p.proposalId)
  const portA = {calls: [] as any[], async createOrGet(req: any){ this.calls.push(req); await new Promise(r=>setTimeout(r,5)); return {taskId:req.taskId} }}
  const portB = {calls: [] as any[], async createOrGet(req: any){ this.calls.push(req); await new Promise(r=>setTimeout(r,1)); return {taskId:req.taskId} }}

  // Both computed from same pre-confirm state s0, B resolves first then A.
  const resB = await confirmProposal(s0,{proposalId:idB,now:T0+10,auth,taskPort:portB})
  const resA = await confirmProposal(s0,{proposalId:idA,now:T0+20,auth,taskPort:portA})
  assert.equal(resB.ok,true)
  assert.equal(resA.ok,true)

  const afterB = mergeProposalOutcome(s0,resB.state,idB,0)
  const afterAB = mergeProposalOutcome(afterB,resA.state,idA,0)
  assert.equal(afterAB.proposals.find(p=>p.proposalId===idA)?.status,'consumed')
  assert.equal(afterAB.proposals.find(p=>p.proposalId===idB)?.status,'consumed')
  assert.equal(afterAB.tasks.length,2,'both task receipts preserved after out-of-order merge')
  // Idempotent re-application (e.g. React StrictMode double updater) does not duplicate tasks or audit.
  const again = mergeProposalOutcome(afterAB,resA.state,idA,0)
  assert.equal(again.tasks.length,2)
  assert.equal(again.audit.length,afterAB.audit.length,'audit merge idempotent')
  assert.equal(portA.calls.length,1)
  assert.equal(portB.calls.length,1)
})

test('authBanner with expiresAt-only expired auth (revoked false/undefined) goes through checkScopeAuth and reports blocked', () => {
  // Explicit now provided as 3rd arg or object/number forms must be supported or standard (lang, now).
  const expiredAuth = {...auth,revoked:false,expiresAt:T0+5}
  const b1 = authBanner(expiredAuth,'zh',T0+10)
  assert.equal(b1.revoked,true,'authBanner with expiresAt <= now must report revoked/blocked true via checkScopeAuth')
  assert.ok(b1.text.includes('过期'),'banner text mentions expiry for expiresAt-only')
  // Two-arg call uses current wall time when expiresAt is compared to Date.now().
  const b2 = authBanner({...auth,revoked:undefined,expiresAt:Date.now()-1000},'zh')
  assert.equal(b2.revoked,true,'2-arg authBanner also checks expiresAt against current time')
  const okB = authBanner(auth,'zh',T0+10)
  assert.equal(okB.revoked,false,'valid auth within expiresAt is not blocked')
})
