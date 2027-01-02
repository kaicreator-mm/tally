import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createChatState,submitChatInput,fillProposalFields,confirmProposal,createManualProposal,
  listProjectProposals,PROPOSAL_TEMPLATES,
} from '../../../../../packages/tally-engineering-business/src/r11/index.ts'
import {makeAuth,makeTaskPort,T0,realR14,hasRealR14} from './helpers.mjs'

function modes() {
  const list = [{name:'manual-fallback (no R14)',r14:null}]
  if (hasRealR14) list.push({name:'real R14.1 @56fd42b0',r14:realR14})
  return list
}

for (const {name,r14} of modes()) {
  test(`[${name}] two intents in one input produce two independent pending cards`, async () => {
    const s0 = createChatState({projectId:'p1',versionId:'v1'})
    const res = submitChatInput(s0,{
      messageId:'msg-two-1',
      text:'用中缅语料训练 8 步；导入 MM-Dict 作为 FIT',
      now:T0,auth:makeAuth(),r14,
    })
    assert.equal(res.ok,true,res.code)
    assert.equal(res.cards.length,2)
    assert.equal(new Set(res.proposalIds).size,2,'proposal ids are independent')
    assert.equal(res.state.proposals.length,2)
    for (const card of res.state.proposals) {
      assert.equal(card.status,'pending')
      assert.equal(card.action,'CREATE')
      assert.deepEqual(card.missingFields,[])
      assert.equal(card.r14Connected,!!r14)
      if (r14) assert.equal(card.mode,'R14_1')
      else {
        assert.equal(card.mode,'MANUAL_FALLBACK')
        assert.equal(card.completion,'PARTIAL_NO_R14')
      }
    }
    const [a,b] = res.cards
    assert.notEqual(a.templateId,b.templateId)
    assert.equal(a.templateId,'train')
    assert.equal(b.templateId,'intake')
    assert.equal(a.values.direction,'zh-my')
    assert.equal(a.values.maxSteps,8)
    assert.equal(b.values.purpose,'FIT')
    // Proposing never creates a task, never dispatches and never trains.
    assert.equal(res.state.tasks.length,0)
    assert.equal(res.dispatched,false)
    assert.equal(res.trainingTriggered,false)
  })

  test(`[${name}] editing one card never mutates the sibling card; duplicate confirm opens only its own Task once`, async () => {
    const port = makeTaskPort()
    let s = createChatState({projectId:'p1',versionId:'v1'})
    const ing = submitChatInput(s,{
      messageId:'msg-two-2',
      text:'用中缅语料训练 16 步；导入 MM-Dict 作为 DEV',
      now:T0,auth:makeAuth(),r14,
    })
    s = ing.state
    const [idA,idB] = ing.proposalIds

    // Fill notes/extra field on A only; B must remain untouched.
    const beforeB = structuredClone(s.proposals.find(c=>c.proposalId===idB))
    const edit = fillProposalFields(s,{
      proposalId:idA,patch:{goal:'只做术语微调，不改默认配方'},now:T0+100,auth:makeAuth(),r14,requestId:'edit-a-1',
    })
    assert.equal(edit.ok,true,JSON.stringify(edit.issues))
    s = edit.state
    const cardBAfter = s.proposals.find(c=>c.proposalId===idB)
    assert.deepEqual(cardBAfter,beforeB,'sibling card unchanged by sibling edit')
    assert.equal(edit.card.values.goal,'只做术语微调，不改默认配方')

    // Confirm A three times (including a different confirmationId to simulate client retry/new click).
    const c1 = await confirmProposal(s,{proposalId:idA,now:T0+200,auth:makeAuth(),r14,confirmationId:'cf-1',taskPort:port})
    assert.equal(c1.ok,true,c1.code)
    assert.equal(c1.duplicate,false)
    assert.equal(c1.created,true)
    assert.equal(c1.trainingTriggered,false)
    assert.equal(c1.dispatched,false)
    s = c1.state

    const c2 = await confirmProposal(s,{proposalId:idA,now:T0+250,auth:makeAuth(),r14,confirmationId:'cf-2',taskPort:port})
    assert.equal(c2.ok,true,c2.code)
    assert.equal(c2.duplicate,true)
    assert.equal(c2.created,false)
    assert.equal(c2.taskId,c1.taskId,'duplicate confirm returns original Task id')
    s = c2.state

    const c3 = await confirmProposal(s,{proposalId:idA,now:T0+260,auth:makeAuth(),r14,confirmationId:'cf-3',taskPort:port})
    assert.equal(c3.ok,true)
    assert.equal(c3.taskId,c1.taskId)
    s = c3.state

    const createsA = port.calls.filter(x=>x.op==='create'&&x.taskId===c1.taskId)
    assert.equal(createsA.length,1,'exactly one physical task creation for card A')

    // Now confirm B: must open B's own Task with B's values, never A's Task.
    const cb = await confirmProposal(s,{proposalId:idB,now:T0+300,auth:makeAuth(),r14,confirmationId:'cf-b1',taskPort:port})
    assert.equal(cb.ok,true,cb.code)
    assert.equal(cb.created,true)
    assert.notEqual(cb.taskId,c1.taskId,'two proposals map to two distinct Tasks')
    assert.equal(cb.taskKey.projectId,'p1')
    assert.equal(cb.taskKey.versionId,'v1')
    assert.equal(cb.card.values.purpose,'DEV')
    s = cb.state

    // Duplicate confirm B also stays idempotent and returns B's Task (not A's).
    const cb2 = await confirmProposal(s,{proposalId:idB,now:T0+350,auth:makeAuth(),r14,confirmationId:'cf-b2',taskPort:port})
    assert.equal(cb2.ok,true)
    assert.equal(cb2.duplicate,true)
    assert.equal(cb2.taskId,cb.taskId)
    s = cb2.state

    assert.equal(port.calls.filter(x=>x.op==='create').length,2,'two distinct proposals -> exactly two created tasks')
    assert.equal(s.tasks.length,2)
    const taskA = s.tasks.find(t=>t.taskId===c1.taskId)
    const taskB = s.tasks.find(t=>t.taskId===cb.taskId)
    assert.equal(taskA.proposalId,idA)
    assert.equal(taskB.proposalId,idB)
    assert.equal(taskA.values.goal,'只做术语微调，不改默认配方')
    assert.equal(taskB.values.purpose,'DEV')
    assert.equal(taskA.initialStatus,'waitingUser')
    assert.equal(taskB.initialStatus,'waitingUser')
  })

  test(`[${name}] missing key fields block confirm until filled`, async () => {
    let s = createChatState({projectId:'p1',versionId:'v1'})
    const port = makeTaskPort()
    const ing = submitChatInput(s,{
      messageId:'msg-missing',text:'帮我微调模型；帮我导入词典',now:T0,auth:makeAuth(),r14,
    })
    assert.equal(ing.ok,true)
    s = ing.state
    const [idA,idB] = ing.proposalIds
    const cardA = s.proposals.find(c=>c.proposalId===idA)
    const cardB = s.proposals.find(c=>c.proposalId===idB)
    assert.ok(cardA.missingFields.length>0,'train card has missing fields')
    assert.ok(cardB.missingFields.length>0,'intake card has missing fields')

    const early = await confirmProposal(s,{proposalId:idA,now:T0+10,auth:makeAuth(),r14,taskPort:port})
    assert.equal(early.ok,false)
    assert.equal(early.code,'MISSING_FIELDS')
    assert.equal(port.calls.length,0)
    s = early.state

    const fillA = fillProposalFields(s,{
      proposalId:idA,patch:{direction:'my-zh',maxSteps:32},now:T0+20,auth:makeAuth(),r14,requestId:'fa-1',
    })
    assert.equal(fillA.ok,true,JSON.stringify(fillA.issues))
    assert.deepEqual(fillA.missingFields,[])
    s = fillA.state
    const fillB = fillProposalFields(s,{
      proposalId:idB,patch:{source:'MM-Dict',purpose:'FIT'},now:T0+21,auth:makeAuth(),r14,requestId:'fb-1',
    })
    assert.equal(fillB.ok,true)
    assert.deepEqual(fillB.missingFields,[])
    s = fillB.state

    const okA = await confirmProposal(s,{proposalId:idA,now:T0+30,auth:makeAuth(),r14,taskPort:port})
    assert.equal(okA.ok,true,okA.code)
    assert.equal(okA.card.values.direction,'my-zh')
    assert.equal(okA.card.values.maxSteps,32)
    const okB = await confirmProposal(okA.state,{proposalId:idB,now:T0+31,auth:makeAuth(),r14,taskPort:port})
    assert.equal(okB.ok,true,okB.code)
    assert.equal(okB.card.values.source,'MM-Dict')
    assert.equal(okB.card.values.purpose,'FIT')
  })

  test(`[${name}] forbidden / unknown fields (token, role, approved, execute) are rejected atomically`, async () => {
    let s = createChatState({projectId:'p1',versionId:'v1'})
    const ing = submitChatInput(s,{
      messageId:'msg-forbidden',text:'用中缅语料训练 8 步',now:T0,auth:makeAuth(),r14,
    })
    s = ing.state
    const id = ing.proposalIds[0]
    const before = structuredClone(s.proposals.find(c=>c.proposalId===id))
    for (const key of ['token','role','approved','execute','permission','shell']) {
      const res = fillProposalFields(s,{
        proposalId:id,patch:{[key]:'evil',notes:'should not be partially applied'},
        now:T0+10,auth:makeAuth(),r14,requestId:'bad-'+key,
      })
      assert.equal(res.ok,false,`patch with ${key} must fail`)
      s = res.state
      const after = s.proposals.find(c=>c.proposalId===id)
      assert.deepEqual(after.values,before.values,`values unchanged after ${key} rejection`)
      assert.ok(!(key in after.values))
    }
    // Confirming never carries forbidden authority fields.
    const cf = await confirmProposal(s,{proposalId:id,now:T0+20,auth:makeAuth(),r14,taskPort:makeTaskPort()})
    assert.equal(cf.ok,true)
    assert.ok(!('token' in cf.card.values) && !('approved' in cf.card.values))
  })

  test(`[${name}] expired proposal is never dispatched, even if clock moves back or fields are filled later`, async () => {
    const port = makeTaskPort()
    let s = createChatState({projectId:'p1',versionId:'v1'})
    const ing = submitChatInput(s,{
      messageId:'msg-exp',text:'用中缅语料训练 8 步',now:T0,auth:makeAuth(),r14,ttlMs:1000,
    })
    s = ing.state
    const id = ing.proposalIds[0]
    assert.equal(s.proposals[0].expiresAt,T0+1000)

    // Exact boundary now === expiresAt is expired.
    const late = await confirmProposal(s,{proposalId:id,now:T0+1000,auth:makeAuth(),r14,taskPort:port})
    assert.equal(late.ok,false)
    assert.equal(late.code,'PROPOSAL_EXPIRED')
    assert.equal(late.state.proposals[0].status,'expired')
    assert.equal(port.calls.length,0)
    s = late.state

    // Filling fields on an expired proposal must not revive it.
    const fill = fillProposalFields(s,{
      proposalId:id,patch:{goal:'复活尝试'},now:T0+1200,auth:makeAuth(),r14,requestId:'exp-edit',
    })
    assert.equal(fill.ok,false)
    assert.equal(fill.code,'PROPOSAL_EXPIRED')
    s = fill.state

    // Clock skew backwards after expiry still cannot dispatch.
    const skew = await confirmProposal(s,{proposalId:id,now:T0+500,auth:makeAuth(),r14,taskPort:port})
    assert.equal(skew.ok,false)
    assert.equal(skew.code,'PROPOSAL_EXPIRED')
    assert.equal(port.calls.length,0)
    assert.equal(s.tasks.length,0)
  })

  test(`[${name}] continue/open intent opens the original Task identity, never duplicates it`, async () => {
    const port = makeTaskPort()
    let s = createChatState({projectId:'p1',versionId:'v1'})
    const visible = [{id:'task-exist-1',revision:4,phase:'waitingUser',allowedOps:['continue','read']}]
    const ing = submitChatInput(s,{
      messageId:'msg-cont',text:'继续 task-exist-1',now:T0,auth:makeAuth(),r14,
      visibleTasks:visible,currentTaskId:'task-exist-1',
    })
    assert.equal(ing.ok,true,ing.code)
    s = ing.state
    assert.equal(s.proposals.length,1)
    const card = s.proposals[0]
    assert.equal(card.action,'OPEN_EXISTING')
    assert.equal(card.targetTaskId,'task-exist-1')

    const cf1 = await confirmProposal(s,{proposalId:card.proposalId,now:T0+10,auth:makeAuth(),r14,visibleTasks:visible,taskPort:port})
    assert.equal(cf1.ok,true,cf1.code)
    assert.equal(cf1.taskId,'task-exist-1')
    assert.equal(cf1.openedExisting,true)
    assert.equal(cf1.created,false)
    s = cf1.state

    const cf2 = await confirmProposal(s,{proposalId:card.proposalId,now:T0+20,auth:makeAuth(),r14,visibleTasks:visible,taskPort:port})
    assert.equal(cf2.ok,true)
    assert.equal(cf2.taskId,'task-exist-1')
    assert.equal(s.tasks.length,1)
    assert.ok(port.calls.every(c=>c.op==='open'),'never creates a new Task for an existing-target intent')
  })

  test(`[${name}] invisible (unauthorized) target is never opened or replaced by a new task`, async () => {
    const port = makeTaskPort()
    let s = createChatState({projectId:'p1',versionId:'v1'})
    const ing = submitChatInput(s,{
      messageId:'msg-hidden',text:'继续 task-hidden-9',now:T0,auth:makeAuth(),r14,
      visibleTasks:[],currentTaskId:undefined,
    })
    s = ing.state
    const id = ing.proposalIds[0]
    const cf = await confirmProposal(s,{proposalId:id,now:T0+10,auth:makeAuth(),r14,visibleTasks:[],taskPort:port})
    assert.equal(cf.ok,false)
    assert.equal(cf.code,'TARGET_NOT_VISIBLE')
    assert.equal(port.calls.length,0)
    assert.equal(cf.state.tasks.length,0)
  })

  test(`[${name}] deterministic manual entry is always available, idempotent and confirmation-gated`, async () => {
    const port = makeTaskPort()
    let s = createChatState({projectId:'p1',versionId:'v1'})
    const m1 = createManualProposal(s,{
      entryId:'manual-1',templateId:'general',fields:{goal:'整理术语表'},now:T0,auth:makeAuth(),r14,
    })
    assert.equal(m1.ok,true,m1.code)
    assert.equal(m1.manualEntryAvailable,true)
    assert.equal(m1.card.status,'pending')
    assert.equal(m1.card.origin,'manual')
    s = m1.state

    // Repeat same manual entry (even with different object key order / later click) does not duplicate.
    const m2 = createManualProposal(s,{
      entryId:'manual-1',templateId:'general',fields:{goal:'整理术语表'},now:T0+50,auth:makeAuth(),r14,
    })
    assert.equal(m2.ok,true)
    assert.equal(m2.card.proposalId,m1.card.proposalId)
    assert.equal(m2.state.proposals.length,1)
    s = m2.state

    // Content-addressed manual entry (no entryId): canonical field order produces same card.
    const c1 = createManualProposal(s,{
      templateId:'train',fields:{maxSteps:8,direction:'zh-my',goal:'术语一致性'},now:T0+60,auth:makeAuth(),r14,
    })
    const c2 = createManualProposal(c1.state,{
      templateId:'train',fields:{direction:'zh-my',goal:'术语一致性',maxSteps:8},now:T0+70,auth:makeAuth(),r14,
    })
    assert.equal(c1.card.proposalId,c2.card.proposalId)
    assert.equal(c2.state.proposals.length,2)

    // Manual entry only creates a proposal; opening the Task still needs explicit confirmation.
    assert.equal(port.calls.length,0)
    const cf = await confirmProposal(c2.state,{proposalId:m1.card.proposalId,now:T0+80,auth:makeAuth(),r14,taskPort:port})
    assert.equal(cf.ok,true)
    assert.equal(cf.card.values.goal,'整理术语表')
    assert.equal(port.calls.filter(c=>c.op==='create').length,1)
  })

  test(`[${name}] re-submitting identical messageId is idempotent and never duplicates cards`, async () => {
    let s = createChatState({projectId:'p1',versionId:'v1'})
    const first = submitChatInput(s,{messageId:'msg-idem',text:'用中缅语料训练 8 步',now:T0,auth:makeAuth(),r14})
    const second = submitChatInput(first.state,{messageId:'msg-idem',text:'用中缅语料训练 8 步',now:T0+5,auth:makeAuth(),r14})
    assert.equal(second.ok,true)
    assert.deepEqual(second.proposalIds,first.proposalIds)
    assert.equal(second.state.proposals.length,1)
    const conflict = submitChatInput(second.state,{messageId:'msg-idem',text:'改成别的意图',now:T0+6,auth:makeAuth(),r14})
    assert.equal(conflict.ok,false)
    assert.equal(conflict.code,'MESSAGE_CONFLICT')
  })
}

test('manual entry fallback works and reports PARTIAL_NO_R14 without R14 bindings', async () => {
  const s = createChatState({projectId:'p1',versionId:'v1'})
  const m = createManualProposal(s,{templateId:'general',fields:{goal:'手动建任务'},now:T0,auth:makeAuth(),r14:null})
  assert.equal(m.ok,true)
  assert.equal(m.r14Connected,false)
  assert.equal(m.completion,'PARTIAL_NO_R14')
  assert.equal(m.card.completion,'PARTIAL_NO_R14')
  const listed = listProjectProposals(m.state,{auth:makeAuth(),now:T0+1})
  assert.equal(listed.length,1)
  assert.ok(PROPOSAL_TEMPLATES.train && PROPOSAL_TEMPLATES.intake && PROPOSAL_TEMPLATES.general)
})
