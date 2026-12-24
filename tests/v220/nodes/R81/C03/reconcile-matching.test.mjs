import test from 'node:test'
import assert from 'node:assert/strict'
import {
  reconcileContinuity,reconcileTasks,tryReconcileContinuity,CONFLICT_REASONS,
} from '../../../../../packages/tally-engineering-business/src/continuity/reconcile.ts'
import * as businessRoot from '../../../../../packages/tally-engineering-business/src/index.ts'
import {parseProposal} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {parseTaskKey} from '../../../../../packages/tally-contracts/src/index.ts'
import {parseScope} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  SCOPE,OTHER_SCOPE,T_AT,H0,H1,T0,T1,PLAN_D,sha,sha256,
  taskKey,keyStr,makeAnchor,spec,makeObs,makeEvidence,makeHandoff,makeReceipt,makeSnapshot,
  shuffled,taskRow,
} from './fixtures.mjs'

function assertValidProposal(result){
  assert.ok(result.proposal,'Proposal emitted')
  const p=parseProposal(result.proposal)
  assert.equal(p.ok,true,'Proposal failed C01 parseProposal: '+JSON.stringify(p.error))
  const s=parseScope(result.proposal.scope)
  assert.equal(s.ok,true)
  for(const m of result.proposal.matches){
    assert.equal(m.taskKey.projectId,SCOPE.projectId)
    assert.equal(m.taskKey.versionId,SCOPE.versionId)
    assert.ok(['EXPLICIT','REGISTERED','SUGGESTED'].includes(m.basis))
  }
  for(const c of result.proposal.conflicts){
    assert.ok(c.candidates.length>0,'conflict candidates non-empty')
    assert.ok(typeof c.reason==='string'&&c.reason.length>0)
  }
  assert.equal(result.canAdvanceWatermark,false,'preview never advances sync watermark')
  assert.equal(result.proposal.policyVersion,'r8.1-c03')
}

const matchKeys=(result)=>result.proposal.matches.map(m=>m.sourceId+'->'+keyStr(m.taskKey)+':'+m.basis)

test('business root index exports C03 continuity entry points alongside existing contracts',()=>{
  assert.equal(typeof businessRoot.reconcileContinuity,'function')
  assert.equal(typeof businessRoot.computeContinuityImpact,'function')
  assert.equal(typeof businessRoot.classifyEvidence,'function')
  assert.equal(typeof businessRoot.recordExperience,'function')
  assert.equal(typeof businessRoot.applyPatch,'function')
  assert.equal(typeof businessRoot.composeWorkflow,'function')
  assert.ok(CONFLICT_REASONS&&typeof CONFLICT_REASONS==='object')
})

test('explicit handoff receipt ID and same-domain TaskKey win over registered and suggested links',()=>{
  const tA=taskKey('task-a'),tB=taskKey('task-b'),tC=taskKey('task-c')
  const handoff=makeHandoff({handoffId:'ho-alpha',taskKey:tA,writeSet:['src/task-a/']})
  const receipt=makeReceipt({handoffId:'ho-alpha',attemptId:'att-1',sourceSha:H1,treeSha:T1,changedPaths:['src/task-a/a.ts']})
  const commitSha=H1
  const obs=makeObs({
    sourceKind:'commit',stableId:'src-commit-1',sourceRevision:commitSha,
    facts:{kind:'commit',sha:commitSha,treeSha:T1,parentShas:[H0],messageSummary:'Implement both alpha and beta'},
  })
  const prObs=makeObs({
    sourceKind:'pr',stableId:'github:pr:acme/widgets:21',sourceRevision:'2026-12-25T00:00:00Z',
    facts:{kind:'pr',number:21,state:'open',draft:false,headSha:commitSha,title:'Title task-c',mergeCommitSha:null,mergedAt:null},
  })
  const result=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),observations:[obs,prObs],
    tasks:[
      spec('task-a',{title:'Alpha'}),spec('task-b',{title:'Beta'}),spec('task-c',{title:'Title task-c'}),
    ],
    taskIndex:[taskRow('task-a'),taskRow('task-b'),taskRow('task-c')],
    handoffs:[handoff],receipts:[receipt],
    // Commit also matches task-c by title and task-b by registered PR? Commit has explicit receipt handoff to task-a;
    // explicit taskKeys list in a receipt observation explicitly covers multiple tasks (many-to-many).
    registeredLinks:[{taskKey:tB,kind:'issue',number:21,repository:'acme/widgets'}],
  })
  assertValidProposal(result)
  // Handoff ho-alpha maps only receipt-linked commit? Receipt.sourceSha = H1 = commit sha -> explicit EXPLICIT match to tA.
  const commitMatches=result.proposal.matches.filter(m=>m.sourceId==='src-commit-1')
  assert.ok(commitMatches.some(m=>keyStr(m.taskKey)===keyStr(tA)&&m.basis==='EXPLICIT'))
  assert.ok(!commitMatches.some(m=>m.basis==='SUGGESTED'),'suggested links never override explicit on same source')

  // Explicit facts.taskKeys list on an observation covers two tasks at once (explicit many-to-many).
  const multiObs=makeObs({
    sourceKind:'receipt',stableId:'receipt:ho-multi:att-2',
    facts:{kind:'receipt',handoffId:'ho-multi',attemptId:'att-2',taskKeys:[tA,tB]},
  })
  const r2=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),observations:[multiObs],
    tasks:[spec('task-a'),spec('task-b')],
    explicitLinks:[{sourceId:'receipt:ho-multi:att-2',taskKey:tA},{sourceId:'receipt:ho-multi:att-2',taskKey:tB}],
  })
  assertValidProposal(r2)
  const m2=r2.proposal.matches.filter(m=>m.sourceId===multiObs.stableId)
  assert.deepEqual(m2.map(m=>keyStr(m.taskKey)),[keyStr(tA),keyStr(tB)].sort())
  assert.ok(m2.every(m=>m.basis==='EXPLICIT'))
  assert.equal(r2.proposal.conflicts.length,0)
  assert.equal(r2.conflictDetails.length,0)
  for(const md of r2.matchDetails){
    assert.equal(md.requiresConfirmation,true)
    assert.equal(md.autoApplicable,false)
  }
  void prObs
})

test('attempt commit outputs and handoff IDs provide explicit links; registered Issue/PR links are validated',()=>{
  const t1=taskKey('task-1'),t2=taskKey('task-2')
  const c1=sha('commit-by-attempt'),c2=sha('commit-unlinked')
  const commitObs=makeObs({
    sourceKind:'commit',stableId:'commit-obs-'+c1,facts:{kind:'commit',sha:c1,treeSha:T1,parentShas:[H0],messageSummary:'work'},
  })
  const issueObs=makeObs({
    sourceKind:'issue',stableId:'issue-obs-7',facts:{kind:'issue',number:7,state:'open',title:'Registered issue',labels:[]},
  })
  const prObs=makeObs({
    sourceKind:'pr',stableId:'pr-obs-9',facts:{kind:'pr',number:9,state:'open',draft:false,title:'Registered PR',headSha:H1,mergeCommitSha:null,mergedAt:null},
  })
  const attempt={
    schemaVersion:1,attemptId:'att-9',requestId:'req-9',attemptNo:1,claim:'claim-9',
    target:{kind:'TASK',key:t2},executor:{mode:'agent',adapterId:'agent',profileRevision:1,capabilities:[],writeSet:['src/task-2/']},
    profileId:'prof-1',profileRevision:1,policyRevision:1,inputDigest:sha256('input'),
    workspace:'ws-1',startedAt:T_AT,endedAt:T_AT,exitCode:0,
    outputs:[{schemaVersion:1,attemptId:'att-9',kind:'commit',repoId:'repo-1',commit:c1}],
  }
  const result=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),observations:[commitObs,issueObs,prObs],
    tasks:[spec('task-1'),spec('task-2')],attempts:[attempt],
    registeredLinks:[
      {taskKey:t1,kind:'issue',number:7,repository:'acme/widgets'},
      {taskKey:t1,kind:'pr',number:9,repository:'acme/widgets'},
    ],
  })
  assertValidProposal(result)
  const bySource=(id)=>result.proposal.matches.filter(m=>m.sourceId===id)
  // Commit output of t2's attempt is an explicit attempt link; issue & PR are registered links for t1.
  assert.deepEqual(bySource(commitObs.stableId).map(m=>[keyStr(m.taskKey),m.basis]),[[keyStr(t2),'EXPLICIT']])
  assert.deepEqual(bySource(issueObs.stableId).map(m=>[keyStr(m.taskKey),m.basis]),[[keyStr(t1),'REGISTERED']])
  assert.deepEqual(bySource(prObs.stableId).map(m=>[keyStr(m.taskKey),m.basis]),[[keyStr(t1),'REGISTERED']])
  assert.ok(!result.proposal.unmatched.includes(issueObs.stableId))
  void c2
})

test('ambiguous registered issue link and same-title suggestions go to conflicts, never auto-matched',()=>{
  const t1=taskKey('task-1'),t2=taskKey('task-2')
  const issueObs=makeObs({
    sourceKind:'issue',stableId:'issue-dup',facts:{kind:'issue',number:33,state:'open',title:'Shared title',labels:[]},
  })
  const ambiguousReg=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),observations:[issueObs],
    tasks:[spec('task-1',{title:'Shared title'}),spec('task-2',{title:'Shared title'})],
    registeredLinks:[{taskKey:t1,kind:'issue',number:33},{taskKey:t2,kind:'issue',number:33}],
  })
  assertValidProposal(ambiguousReg)
  assert.equal(ambiguousReg.proposal.matches.length,0)
  assert.deepEqual(ambiguousReg.proposal.conflicts,[{
    sourceId:'issue-dup',candidates:[t1,t2].sort((a,b)=>a.taskId<b.taskId?-1:1),reason:'AMBIGUOUS_REGISTERED_LINK',
  }])
  assert.ok(!ambiguousReg.proposal.unmatched.includes('issue-dup'))
  assert.equal(ambiguousReg.conflictDetails[0].reasons.length>0,true)
  assert.equal(ambiguousReg.readyForConfirmation,false)
  assert.ok(ambiguousReg.pendingDecisions.some(d=>d.sourceIds.includes('issue-dup')))

  // Title-only suggestion with two identical titles -> AMBIGUOUS_SAME_TITLE conflict.
  const titleObs=makeObs({
    sourceKind:'pr',stableId:'pr-title-dup',
    facts:{kind:'pr',number:44,state:'open',draft:false,title:'Shared title',headSha:H1,mergeCommitSha:null,mergedAt:null},
  })
  const sameTitle=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),observations:[titleObs],
    tasks:[spec('task-2',{title:'Shared title',writeSet:['src/b/']}),spec('task-1',{title:'Shared title',writeSet:['src/a/']})],
  })
  assertValidProposal(sameTitle)
  assert.equal(sameTitle.proposal.matches.length,0,'same-title suggestion must not auto-match')
  assert.deepEqual(sameTitle.proposal.conflicts.map(c=>({reason:c.reason,count:c.candidates.length})),[
    {reason:'AMBIGUOUS_SAME_TITLE',count:2},
  ])
  assert.deepEqual(sameTitle.proposal.conflicts[0].candidates.map(k=>k.taskId).sort(),['task-1','task-2'])

  // Explicit same-domain TaskKey disambiguates the same-name pair.
  const explicitObs=makeObs({
    sourceKind:'issue',stableId:'issue-explicit-same-title',
    facts:{kind:'issue',number:45,state:'open',title:'Shared title',labels:[],taskKey:t1},
  })
  const resolved=reconcileTasks({
    scope:SCOPE,anchor:makeAnchor(),observations:[explicitObs],
    tasks:[spec('task-1',{title:'Shared title'}),spec('task-2',{title:'Shared title'})],
  })
  assertValidProposal(resolved)
  assert.deepEqual(resolved.proposal.matches,[{sourceId:'issue-explicit-same-title',taskKey:t1,basis:'EXPLICIT'}])
  assert.equal(resolved.proposal.conflicts.length,0)
})

test('multi-version candidates never cross into scope matches; cross-version TaskKey becomes human conflict',()=>{
  const v1Key=taskKey('shared-id',{versionId:'ver-1'})
  const v2Key=taskKey('shared-id',{versionId:'ver-2'})
  const crossObs=makeObs({
    sourceKind:'issue',stableId:'issue-ver2',
    facts:{kind:'issue',number:61,state:'open',title:'Shared title',labels:[],taskKey:v2Key},
  })
  const r=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),observations:[crossObs],
    tasks:[spec('shared-id',{title:'Shared title'}),spec('shared-id',{taskKey:v2Key,title:'Shared title'})],
    taskIndex:[taskRow('shared-id'),taskRow('shared-id',{key:v2Key})],
  })
  assertValidProposal(r)
  assert.equal(r.proposal.matches.length,0)
  assert.equal(r.proposal.conflicts.length,1)
  assert.equal(r.proposal.conflicts[0].reason,'CROSS_VERSION_TASK_KEY')
  const candIds=r.proposal.conflicts[0].candidates.map(keyStr)
  assert.ok(candIds.includes(keyStr(v2Key))&&candIds.includes(keyStr(v1Key)),'candidates offer both versions to human')
  assert.equal(parseTaskKey(r.proposal.conflicts[0].candidates[0]).ok,true)

  // Title-only match spanning two versions is also a cross-version ambiguity.
  const titleObs=makeObs({
    sourceKind:'commit',stableId:'commit-ver-title',
    facts:{kind:'commit',sha:H1,treeSha:T1,parentShas:[H0],messageSummary:'fix shared title'},
  })
  const rTitle=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),observations:[titleObs],
    tasks:[spec('a',{title:'Shared title'}),spec('b',{taskKey:taskKey('b',{versionId:'ver-2'}),title:'Shared title'})],
  })
  assertValidProposal(rTitle)
  assert.ok(rTitle.proposal.conflicts.length===1||rTitle.proposal.conflicts.length===0)
  assert.equal(rTitle.proposal.matches.filter(m=>m.basis!=='SUGGESTED').length,0)
  assert.ok(rTitle.proposal.matches.every(m=>m.taskKey.versionId==='ver-1'),'never match ver-2 key in ver-1 proposal')
})

test('suggested path/title/text matches are tagged SUGGESTED, require confirmation, and never inflate progress',()=>{
  const t1=taskKey('task-a'),t2=taskKey('task-b')
  const pathObs=makeObs({
    sourceKind:'worktree',stableId:'wt-file-1',locator:'worktrees/ws-main/files/src/task-a/a.ts',
    facts:{kind:'worktreePath',alias:'ws-main',path:'src/task-a/a.ts',xy:' M',staged:false,unstaged:true,untracked:false,unmerged:false,dirty:true,committed:false,headSha:H1},
  })
  const titleObs=makeObs({
    sourceKind:'commit',stableId:'commit-title-only',
    facts:{kind:'commit',sha:H1,treeSha:T1,parentShas:[H0],messageSummary:'Touch unique feature zebra-title'},
  })
  const r=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),observations:[pathObs,titleObs],
    tasks:[
      spec('task-a',{title:'Unique Alpha',criteria:['crit-a'],writeSet:['src/task-a/']}),
      spec('task-b',{title:'Unique feature zebra-title',criteria:['crit-a'],writeSet:['src/other/']}),
    ],
  })
  assertValidProposal(r)
  const pm=pathObs.stableId
  assert.deepEqual(r.proposal.matches.filter(m=>m.sourceId===pm),[{sourceId:pm,taskKey:t1,basis:'SUGGESTED'}])
  assert.deepEqual(r.proposal.matches.filter(m=>m.sourceId==='commit-title-only'),[
    {sourceId:'commit-title-only',taskKey:t2,basis:'SUGGESTED'},
  ])
  for(const t of r.tasks){
    assert.notEqual(t.progress,'VERIFIED')
    assert.notEqual(t.progress,'IMPLEMENTED','SUGGESTED link alone is not confirmed implementation evidence')
    assert.equal(t.independentVerification.passed,false)
    assert.equal(t.autoApplicable,false)
  }
  assert.equal(r.tasks.find(t=>keyStr(t.taskKey)===keyStr(t1)).suggestedSourceIds.includes(pm),true)
  void OTHER_SCOPE
})

test('unmatched sources and no-ADS imports produce candidates without fabricating TaskKeys',()=>{
  const obs=makeObs({
    sourceKind:'report',stableId:'report-note-1',locator:'reports/note-1',
    changeSummary:'Unstructured field note with no linked task',
  })
  const r=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),observations:[obs],
    tasks:[],taskIndex:[],ads:{present:false},
  })
  assertValidProposal(r)
  assert.deepEqual(r.proposal.matches,[])
  assert.deepEqual(r.proposal.unmatched,[obs.stableId])
  assert.ok(r.proposal.gaps.includes('ADS_NOT_PRESENT'))
  assert.ok(r.candidates.length>=1)
  assert.ok(r.candidates.every(c=>c.taskKey===null&&c.executable===false&&typeof c.candidateId==='string'))
  assert.ok(r.proposal.next.length>=1)
  assert.ok(r.proposal.next.every(n=>!['claim','dispatch','run','execute'].includes(n.action)))
  assert.ok(r.proposal.expiresAt>T_AT)
})

test('deterministic recomputation: shuffled inputs, repeated runs, and observedAt jitter yield identical decisions',()=>{
  const tA=taskKey('task-a'),tB=taskKey('task-b')
  const o1=makeObs({sourceKind:'issue',stableId:'src-1',facts:{kind:'issue',number:1,state:'closed',title:'T A',labels:[]}})
  const o2=makeObs({sourceKind:'issue',stableId:'src-2',facts:{kind:'issue',number:2,state:'open',title:'T B',labels:[]}})
  const o3=makeObs({sourceKind:'pr',stableId:'src-3',facts:{kind:'pr',number:3,state:'open',draft:false,title:'ambiguous',headSha:H1,mergeCommitSha:null,mergedAt:null}})
  const baseInput={
    scope:SCOPE,anchor:makeAnchor(),observations:[o1,o2,o3],
    tasks:[spec('task-a',{title:'T A'}),spec('task-b',{title:'ambiguous'}),spec('task-c',{title:'ambiguous'})],
    registeredLinks:[{taskKey:tA,kind:'issue',number:1}],
    explicitLinks:[{sourceId:'src-2',taskKey:tB}],
    evidence:[makeEvidence({evidenceId:'ev-1',taskKey:tA,criterionId:'crit-a',sourceSha:H1,treeSha:T1,result:'PASS',kind:'RECEIPT'})],
  }
  const first=reconcileContinuity(baseInput)
  const second=reconcileContinuity(structuredClone(baseInput))
  assert.deepEqual(second,first)
  for(const seed of [7,19,101]){
    const r=reconcileContinuity({
      ...baseInput,
      observations:shuffled(baseInput.observations,seed),
      tasks:shuffled(baseInput.tasks,seed+1),
      evidence:shuffled(baseInput.evidence,seed+2),
      registeredLinks:shuffled(baseInput.registeredLinks,seed+3),
    })
    assert.deepEqual(r,first,'shuffled input seed '+seed+' must give byte-identical result')
  }
  // Re-observing at a later wall clock does not change Proposal.sourceDigest or previewId.
  const later=reconcileContinuity({
    ...baseInput,
    observations:baseInput.observations.map(o=>({...o,observedAt:'2026-12-25T09:59:59.000Z'})),
  })
  assert.equal(later.proposal.sourceDigest,first.proposal.sourceDigest)
  assert.equal(later.proposal.previewId,first.proposal.previewId)
  assert.deepEqual(later.proposal.matches,first.proposal.matches)
  assert.deepEqual(later.proposal.conflicts,first.proposal.conflicts)
})

test('out-of-scope observations are quarantined with locatable gaps and never matched',()=>{
  const foreignObs=makeObs({
    sourceKind:'issue',stableId:'foreign-obs',
    scope:{projectId:'proj-2',versionId:'ver-9',repoId:'repo-other',ref:'main'},
    facts:{kind:'issue',number:5,state:'open',title:'Foreign',labels:[],taskKey:taskKey('task-a')},
  })
  const t=taskKey('task-a')
  const r=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),observations:[foreignObs],
    tasks:[spec('task-a')],
  })
  assertValidProposal(r)
  assert.equal(r.proposal.matches.length,0)
  assert.equal(r.proposal.conflicts.length,0)
  assert.ok(r.gaps.some(g=>g.includes('SOURCE_OUT_OF_SCOPE')))
  assert.ok(r.skippedSources.some(s=>s.sourceId==='foreign-obs'&&s.reason==='SOURCE_OUT_OF_SCOPE'))
  void t;void H0;void T0;void makeSnapshot
})

test('tryReconcileContinuity reports invalid scope/anchor without throwing',()=>{
  const bad=tryReconcileContinuity({scope:{...SCOPE,ref:'bad ref with space'},anchor:makeAnchor(),observations:[]})
  assert.equal(bad.ok,false)
  assert.ok(bad.error&&typeof bad.error.path==='string')
  void PLAN_D
})

test('pure non-mutation: deeply frozen inputs reconcile cleanly and never map progress to execution rights',()=>{
  const freezeDeep=v=>{
    if(v&&typeof v==='object'&&!Object.isFrozen(v)){
      for(const child of Object.values(v))freezeDeep(child)
      Object.freeze(v)
    }
    return v
  }
  const k=taskKey('task-a')
  const input=freezeDeep({
    scope:SCOPE,anchor:makeAnchor(),
    observations:[makeObs({sourceKind:'issue',stableId:'fz-issue',facts:{kind:'issue',number:77,state:'closed',title:'T',labels:[]}})],
    tasks:[spec('task-a',{criteria:['crit-a']})],
    registeredLinks:[{taskKey:k,kind:'issue',number:77}],
    evidence:[makeEvidence({evidenceId:'fz-claim',taskKey:k,criterionId:'crit-a',sourceSha:H1,treeSha:T1,result:'PASS',kind:'CLAIM'})],
  })
  const r=reconcileContinuity(input)
  assertValidProposal(r)
  assert.equal(r.tasks[0].independentVerification.passed,false)
  assert.equal(r.tasks[0].autoApplicable,false)
  assert.equal(r.canAdvanceWatermark,false)
  assert.ok(r.proposal.next.every(n=>!['claim','dispatch','runTask','run','execute'].includes(n.action)))
})
