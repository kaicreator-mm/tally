import test from 'node:test'
import assert from 'node:assert/strict'
import {
  reconcileContinuity,classifyCriterionEvidence,isIndependentPassEvidence,
} from '../../../../../packages/tally-engineering-business/src/continuity/reconcile.ts'
import {
  parseProposal,parseSnapshot,parseScope,parseAnchor,parseEvidence,
} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  SCOPE,T_AT,H0,H1,H2,T0,T1,T2,sha256,
  taskKey,keyStr,makeAnchor,spec,makeObs,makeEvidence,makeHandoff,makeReceipt,makeSnapshot,taskRow,
} from './fixtures.mjs'

const assessmentFor=(r,k)=>r.tasks.find(t=>keyStr(t.taskKey)===keyStr(k))

function assertValidAll(r){
  assert.equal(parseProposal(r.proposal).ok,true,JSON.stringify(parseProposal(r.proposal).error))
  assert.equal(parseScope(r.proposal.scope).ok,true)
  assert.equal(parseAnchor(r.proposal.anchor).ok,true)
  for(const st of r.snapshotTasks){
    const s=parseSnapshot({
      revision:r.anchor.revision,anchor:r.anchor,
      coverage:r.coverage,confirmedAt:r.anchor.observedAt,
      tasks:[st],activeHandoffs:[],leaseRefs:[],pendingDecisions:[],
      suggestions:r.proposal.next,previousRevision:null,
    })
    assert.equal(s.ok,true,'SnapshotTask failed parseSnapshot: '+JSON.stringify(s.error))
  }
  assert.equal(r.canAdvanceWatermark,false)
}

const passRec=(evidenceId,k,criterionId,sourceSha=H1,treeSha=T1)=>makeEvidence({
  evidenceId,taskKey:k,criterionId,sourceSha,treeSha,result:'PASS',kind:'RECEIPT',
})
const makeEvidenceCommandRefused=(good)=>!parseEvidence({...good,command:''}).ok

test('all current criteria with independent verifier receipts -> VERIFIED + CURRENT + independentVerification.passed',()=>{
  const k=taskKey('task-a')
  const ev1=passRec('ev-a1',k,'crit-a'),ev2=passRec('ev-a2',k,'crit-b')
  const r=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),observations:[],evidence:[ev2,ev1],
    tasks:[spec('task-a',{criteria:['crit-a','crit-b'],writeSet:['src/task-a/']})],
  })
  assertValidAll(r)
  const t=assessmentFor(r,k)
  assert.equal(t.progress,'VERIFIED')
  assert.equal(t.reconciliation,'CURRENT')
  assert.equal(t.independentVerification.passed,true)
  assert.equal(t.independentVerification.commit,H1)
  assert.equal(t.independentVerification.tree,T1)
  assert.ok(t.codes.includes('ALL_CRITERIA_VERIFIED_CURRENT'))
  assert.deepEqual(t.evidenceIds,[ev1.evidenceId,ev2.evidenceId].sort())
  assert.equal(t.autoApplicable,false)
  assert.equal(t.independentVerification.authorized,false)
  assert.equal(t.independentVerification.runnable,false)
  assert.ok(r.proposal.next.every(n=>!['claim','dispatch','run','execute'].includes(n.action)))
})

test('CLAIM evidence and submitter receipt checks never substitute for verifier receipts (CLAIMED_ONLY)',()=>{
  const k=taskKey('task-a')
  const claims=[
    makeEvidence({evidenceId:'claim-1',taskKey:k,criterionId:'crit-a',sourceSha:H1,treeSha:T1,result:'PASS',kind:'CLAIM'}),
    makeEvidence({evidenceId:'claim-2',taskKey:k,criterionId:'crit-b',sourceSha:H1,treeSha:T1,result:'PASS',kind:'CLAIM'}),
  ]
  const r=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),observations:[],evidence:claims,
    tasks:[spec('task-a')],
  })
  assertValidAll(r)
  const t=assessmentFor(r,k)
  assert.equal(t.progress,'CLAIMED_ONLY')
  assert.notEqual(t.progress,'VERIFIED')
  assert.equal(t.independentVerification.passed,false)
  assert.ok(t.codes.includes('CLAIM_ONLY_NO_VERIFIER_RECEIPT'))

  // A handoff Receipt is the submitter's return report, even with complete checks; incomplete -> pending verification.
  const h=makeHandoff({handoffId:'ho-1',taskKey:k,acceptance:['crit-a','crit-b']})
  const rec=makeReceipt({handoffId:'ho-1',sourceSha:H1,treeSha:T1,checks:[{id:'crit-a',result:'PASS'},{id:'crit-b',result:'PASS'}]})
  const hr=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),observations:[],handoffs:[h],receipts:[rec],tasks:[spec('task-a')],
  })
  assertValidAll(hr)
  const ht=assessmentFor(hr,k)
  assert.notEqual(ht.progress,'VERIFIED')
  assert.equal(ht.independentVerification.passed,false)
  assert.ok(ht.codes.includes('HANDOFF_RECEIPT_NOT_VERIFIER_PROOF')||ht.codes.includes('CLAIM_ONLY_NO_VERIFIER_RECEIPT'))

  const incompleteRec=makeReceipt({handoffId:'ho-1',sourceSha:null,treeSha:T1,checks:[]})
  const ir=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),observations:[],handoffs:[h],receipts:[incompleteRec],tasks:[spec('task-a')],
  })
  assertValidAll(ir)
  const it=assessmentFor(ir,k)
  assert.notEqual(it.progress,'VERIFIED')
  assert.ok(it.codes.includes('INCOMPLETE_RECEIPT_PENDING_VERIFICATION'))
})

test('gold 关闭未验证: closed Issue, comments, merged PR, and prose test summaries never prove completion alone',()=>{
  const k=taskKey('task-a')
  const closedIssue=makeObs({
    sourceKind:'issue',stableId:'issue-closed-1',
    facts:{kind:'issue',number:101,state:'closed',stateReason:'completed',title:'Task A',labels:[]},
  })
  const comment=makeObs({
    sourceKind:'comment',stableId:'comment-1',
    facts:{kind:'comment',id:500,issueNumber:101,author:'reviewer',bodyDigest:sha256('ok lgtm tests pass'),bodyLength:20},
  })
  const mergedPr=makeObs({
    sourceKind:'pr',stableId:'pr-merged-1',
    facts:{kind:'pr',number:55,state:'closed',draft:false,title:'Task A PR',headSha:H1,mergeCommitSha:H1,mergedAt:T_AT},
  })
  const prose=makeObs({
    sourceKind:'report',stableId:'prose-summary',locator:'reports/summary-1',
    changeSummary:'Summary: all unit tests passed 42/42 and model judged task complete',
  })
  const r=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),observations:[closedIssue,comment,mergedPr,prose],
    tasks:[spec('task-a')],
    registeredLinks:[
      {taskKey:k,kind:'issue',number:101},
      {taskKey:k,kind:'pr',number:55},
    ],
  })
  assertValidAll(r)
  const t=assessmentFor(r,k)
  assert.notEqual(t.progress,'VERIFIED')
  assert.equal(t.independentVerification.passed,false)
  assert.ok(t.codes.includes('ISSUE_CLOSED_NOT_PROOF'))
  assert.ok(t.codes.includes('COMMENT_NOT_PROOF'))
  assert.ok(t.codes.includes('PR_MERGED_NOT_PROOF'))
  // Without code commits or trusted verifier receipts, closed issue/comment/PR merges give at most implementation/claim signals.
  assert.ok(['CLAIMED_ONLY','IMPLEMENTED'].includes(t.progress))

  const issueOnly=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),observations:[closedIssue,comment],
    tasks:[spec('task-a')],registeredLinks:[{taskKey:k,kind:'issue',number:101}],
  })
  const it=assessmentFor(issueOnly,k)
  assert.equal(it.progress,'CLAIMED_ONLY')
  assert.equal(it.reconciliation,'CURRENT')
  assert.equal(it.independentVerification.passed,false)

  // Prose summary only -> UNKNOWN (no claim evidence object, no code, no verifier receipt), never IMPLEMENTED/VERIFIED.
  const proseOnly=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),observations:[prose],
    tasks:[spec('task-a')],
  })
  const pt=assessmentFor(proseOnly,k)
  assert.equal(pt.progress,'UNKNOWN')
  assert.equal(pt.independentVerification.passed,false)

  // Draft PR is separated and cannot even count as merged integration evidence.
  const draftPr=makeObs({
    sourceKind:'pr',stableId:'pr-draft-1',
    facts:{kind:'pr',number:56,state:'open',draft:true,title:'Draft',headSha:H1,mergeCommitSha:null,mergedAt:null},
  })
  const dr=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),observations:[draftPr],tasks:[spec('task-a')],
    registeredLinks:[{taskKey:k,kind:'pr',number:56}],
  })
  assert.notEqual(assessmentFor(dr,k).progress,'VERIFIED')
  assert.ok(assessmentFor(dr,k).codes.includes('DRAFT_PR_NOT_MERGED_PROOF'))
})

test('gold 部分通过: some criteria verified by current receipts -> PARTIAL; retained verified parts survive across runs',()=>{
  const k=taskKey('task-a')
  const c1=passRec('ev-c1',k,'crit-a')
  const notRun=makeEvidence({evidenceId:'ev-nr',taskKey:k,criterionId:'crit-b',sourceSha:H1,treeSha:T1,result:'NOT_RUN',kind:'RECEIPT'})
  const r=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),evidence:[c1,notRun],
    tasks:[spec('task-a',{criteria:['crit-a','crit-b']})],
  })
  assertValidAll(r)
  const t=assessmentFor(r,k)
  assert.equal(t.progress,'PARTIAL')
  assert.equal(t.reconciliation,'CURRENT')
  assert.ok(t.codes.includes('PARTIAL_CURRENT_VERIFIER_PASS'))
  assert.equal(t.independentVerification.passed,false)
  assert.deepEqual(t.criteria.find(c=>c.criterionId==='crit-a').state,'VERIFIED_CURRENT')
  assert.equal(t.criteria.find(c=>c.criterionId==='crit-a').currentPass,true)
  assert.equal(t.criteria.find(c=>c.criterionId==='crit-b').currentPass,false)

  // Add second criterion current receipt pass -> VERIFIED positive transition.
  const r2=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),evidence:[c1,passRec('ev-c2',k,'crit-b')],
    tasks:[spec('task-a',{criteria:['crit-a','crit-b']})],
  })
  assert.equal(assessmentFor(r2,k).progress,'VERIFIED')

  // Cross-run retention: prior partial verified on H0/T0, new relevant commit moves head to H1/T1 -> PARTIAL retained, STALE.
  const priorAnchor=makeAnchor({headSha:H0,treeSha:T0})
  const priorEvidence=passRec('ev-old-c1',k,'crit-a',H0,T0)
  const prev=makeSnapshot({
    anchor:priorAnchor,
    tasks:[{taskKey:k,evidenceIds:['ev-old-c1'],progress:'PARTIAL',reconciliation:'CURRENT'}],
  })
  const across=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor({baseSha:H0,headSha:H1,treeSha:T1}),
    previousSnapshot:prev,previousAnchor:priorAnchor,evidence:[priorEvidence],
    observations:[makeObs({
      sourceKind:'githubRef',stableId:'ref-main',
      facts:{kind:'githubRef',ref:'main',headSha:H1,treeSha:T1,relation:'fast_forward',previousHeadSha:H0,changedFiles:['src/task-a/a.ts']},
    })],
    tasks:[spec('task-a',{criteria:['crit-a','crit-b'],writeSet:['src/task-a/']})],
  })
  assertValidAll(across)
  const at=assessmentFor(across,k)
  assert.equal(at.progress,'PARTIAL','previously verified criterion retained across runs')
  assert.equal(at.reconciliation,'STALE','affected task marked pending re-verification')
  assert.ok(at.evidenceIds.includes('ev-old-c1'))
  assert.ok(at.codes.includes('RETAINED_PREVIOUS_VERIFIED_PARTIAL'))
  assert.equal(at.independentVerification.passed,false)
})

test('gold 失败覆盖成功: verifier FAIL overrides CLAIM PASS and stale PASS; contradictory receipts conflict',()=>{
  const k=taskKey('task-a')
  // 1) Submitter CLAIM PASS vs current verifier RECEIPT FAIL on same candidate: RECEIPT FAIL wins cleanly.
  const claimPass=makeEvidence({evidenceId:'claim-p',taskKey:k,criterionId:'crit-a',sourceSha:H1,treeSha:T1,result:'PASS',kind:'CLAIM'})
  const receiptFail=makeEvidence({evidenceId:'rec-f',taskKey:k,criterionId:'crit-a',sourceSha:H1,treeSha:T1,result:'FAIL',kind:'RECEIPT'})
  const r1=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),evidence:[claimPass,receiptFail],tasks:[spec('task-a',{criteria:['crit-a']})],
  })
  assertValidAll(r1)
  const t1=assessmentFor(r1,k)
  assert.notEqual(t1.progress,'VERIFIED')
  assert.equal(t1.progress,'IMPLEMENTED')
  assert.equal(t1.reconciliation,'CURRENT')
  assert.equal(t1.criteria[0].state,'FAILED_CURRENT')
  assert.equal(t1.criteria[0].currentPass,false)
  assert.ok(t1.codes.includes('RECEIPT_FAILURE_OVERRIDES'))
  assert.equal(t1.independentVerification.passed,false)

  // 2) Older RECEIPT PASS on H0/T0 vs current RECEIPT FAIL on H1/T1 -> FAIL overrides stale success.
  const oldPass=passRec('ev-old-pass',k,'crit-a',H0,T0)
  const r2=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),evidence:[oldPass,receiptFail],tasks:[spec('task-a',{criteria:['crit-a']})],
  })
  assertValidAll(r2)
  const t2=assessmentFor(r2,k)
  assert.notEqual(t2.progress,'VERIFIED')
  assert.equal(t2.progress,'IMPLEMENTED')
  assert.ok(t2.codes.includes('RECEIPT_FAILURE_OVERRIDES'))

  // 3) Multi-criterion: crit-a passes, crit-b fails -> PARTIAL (never VERIFIED), failure visible on criterion.
  const c1=passRec('ev-c1',k,'crit-a')
  const c2Fail=makeEvidence({evidenceId:'ev-c2f',taskKey:k,criterionId:'crit-b',sourceSha:H1,treeSha:T1,result:'FAIL',kind:'RECEIPT'})
  const r3=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),evidence:[c1,c2Fail],tasks:[spec('task-a')],
  })
  assertValidAll(r3)
  assert.equal(assessmentFor(r3,k).progress,'PARTIAL')
  assert.equal(assessmentFor(r3,k).criteria.find(c=>c.criterionId==='crit-b').state,'FAILED_CURRENT')

  // 4) Contradictory verifier receipts on identical commit+tree+criterion: failure blocks pass AND reconciliation is CONFLICT.
  const receiptPassSame=passRec('rec-pass-same',k,'crit-a',H1,T1)
  const r4=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),evidence:[receiptPassSame,receiptFail],tasks:[spec('task-a',{criteria:['crit-a']})],
  })
  assertValidAll(r4)
  const t4=assessmentFor(r4,k)
  assert.notEqual(t4.progress,'VERIFIED')
  assert.equal(t4.reconciliation,'CONFLICT')
  assert.ok(t4.codes.includes('VERIFIER_RECEIPT_CONFLICT'))
})

test('classifyCriterionEvidence and isIndependentPassEvidence enforce binding, environment, command and kind',()=>{
  const k=taskKey('task-a')
  const cand={commit:H1,tree:T1}
  const good=passRec('g',k,'crit-a')
  assert.equal(isIndependentPassEvidence(good,cand),true)
  assert.equal(isIndependentPassEvidence(passRec('wrong-tree',k,'crit-a',H1,T2),cand),false)
  assert.equal(isIndependentPassEvidence(passRec('wrong-sha',k,'crit-a',H2,T1),cand),false)
  assert.equal(isIndependentPassEvidence(makeEvidence({evidenceId:'c',taskKey:k,criterionId:'crit-a',result:'PASS',kind:'CLAIM'}),cand),false)
  assert.equal(makeEvidenceCommandRefused(good),true,'C01 parseEvidence refuses empty command identifiers')

  const c=classifyCriterionEvidence({criterionId:'crit-a'},[good],cand)
  assert.equal(c.state,'VERIFIED_CURRENT')
  assert.equal(c.currentPass,true)
  const failRec=makeEvidence({evidenceId:'f2',taskKey:k,criterionId:'crit-a',sourceSha:H1,treeSha:T1,result:'FAIL',kind:'RECEIPT'})
  const c2=classifyCriterionEvidence({criterionId:'crit-a'},[good,failRec],cand)
  assert.equal(c2.currentPass,false,'FAIL overrides PASS at criterion level')
})

test('quality classifyEvidence contract and experiences integrate without conflating execution or logs with verification',()=>{
  const k=taskKey('task-a')
  const ref={kind:'report',refId:'rec-1',label:'Receipt',digest:sha256('r'),mediaType:'application/json',origin:'verifier'}
  const required={
    candidate:{repoId:'repo-1',commit:H1,tree:T1},contract:{id:'c1',version:'1'},target:'t',environment:'node24',
    obligations:[{id:'crit-a',atoms:['a1']}],complete:true,
  }
  const observations={
    complete:true,
    held:[{
      id:'obs-1',record:ref,binding:{subject:'builder-1',repoId:'repo-1',commit:H1,tree:T1,contract:{id:'c1',version:'1'},obligation:'crit-a',target:'t',environment:'node24'},
      run:'run-1',atoms:['a1'],outcome:'PASS',tests:{found:3,ok:3,failed:0,skipped:0},by:'verifier-2',selfReported:false,standing:'current',
    }],
  }
  const r=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),tasks:[spec('task-a',{criteria:['crit-a']})],
    qualityChecks:[{taskKey:k,required,observations}],
  })
  assertValidAll(r)
  assert.equal(assessmentFor(r,k).progress,'VERIFIED')
  assert.equal(assessmentFor(r,k).independentVerification.passed,true)

  // Self-reported quality observation is rejected by classifyEvidence -> never VERIFIED.
  const selfObs=structuredClone(observations)
  selfObs.held[0].selfReported=true
  const rSelf=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),tasks:[spec('task-a',{criteria:['crit-a']})],
    qualityChecks:[{taskKey:k,required,observations:selfObs}],
  })
  assert.notEqual(assessmentFor(rSelf,k).progress,'VERIFIED')
  assert.equal(assessmentFor(rSelf,k).independentVerification.passed,false)
})

test('three dimensions stay separate: TaskRow/Attempt SUCCEEDED is execution only, never progress VERIFIED or authorization',()=>{
  const k=taskKey('task-a')
  const attempt={
    schemaVersion:1,attemptId:'att-run-1',requestId:'req-run-1',attemptNo:1,claim:'claim-1',
    target:{kind:'TASK',key:k},executor:{mode:'agent',adapterId:'agent',profileRevision:1,capabilities:[],writeSet:['src/task-a/']},
    profileId:'prof-1',profileRevision:1,policyRevision:1,inputDigest:sha256('in'),
    workspace:'ws-1',startedAt:T_AT,endedAt:T_AT,exitCode:0,
    outputs:[{schemaVersion:1,attemptId:'att-run-1',kind:'commit',repoId:'repo-1',commit:H1}],
  }
  const r=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),tasks:[spec('task-a')],
    taskIndex:[taskRow('task-a',{status:'SUCCEEDED',attempts:1,startedAt:T_AT,completedAt:T_AT})],
    attempts:[attempt],
  })
  assertValidAll(r)
  const t=assessmentFor(r,k)
  assert.equal(t.execution.status,'SUCCEEDED')
  assert.equal(t.execution.exitCode,0)
  assert.equal(t.execution.verifiedByRun,false)
  assert.equal(t.progress,'IMPLEMENTED','successful attempt produced candidate implementation, not verified completion')
  assert.equal(t.reconciliation,'CURRENT')
  assert.equal(t.independentVerification.passed,false)
  assert.ok(t.codes.includes('EXECUTION_RUN_SUCCESS_NOT_VERIFICATION'))
  for(const forbidden of ['authorized','runnable','canClaim','canDispatch'])assert.ok(!(forbidden in t),forbidden+' must not be derived')
})

test('partial coverage, invisible resources and mappingFrozen block VERIFIED and advance no watermark',()=>{
  const k=taskKey('task-a')
  const allPass=[passRec('p1',k,'crit-a'),passRec('p2',k,'crit-b')]
  const partialCoverage={status:'partial',truncated:true,invisible:[],deleted:[],drafts:[],gaps:['PAGINATION_INCOMPLETE']}
  const r=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),evidence:allPass,coverage:partialCoverage,
    tasks:[spec('task-a')],
  })
  assertValidAll(r)
  const t=assessmentFor(r,k)
  assert.notEqual(t.progress,'VERIFIED')
  assert.equal(t.reconciliation,'INCOMPLETE')
  assert.ok(t.codes.includes('COVERAGE_INCOMPLETE_BLOCKS_VERIFIED'))
  assert.ok(r.proposal.gaps.includes('PAGINATION_INCOMPLETE'))
  assert.equal(r.readyForConfirmation,false)
  assert.equal(r.canAdvanceWatermark,false)

  const inv={status:'partial',truncated:false,invisible:['github:issue:acme/widgets:9'],deleted:[],drafts:[],gaps:['FORBIDDEN']}
  const rInv=reconcileContinuity({scope:SCOPE,anchor:makeAnchor(),evidence:allPass,coverage:inv,tasks:[spec('task-a')]})
  assert.equal(assessmentFor(rInv,k).reconciliation,'INCOMPLETE')
  assert.notEqual(assessmentFor(rInv,k).progress,'VERIFIED')

  const frozen=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),evidence:allPass,mappingFrozen:true,tasks:[spec('task-a')],
  })
  assertValidAll(frozen)
  assert.equal(assessmentFor(frozen,k).progress!=='VERIFIED',true)
  assert.ok(['STALE','CONFLICT'].includes(assessmentFor(frozen,k).reconciliation))
  assert.equal(frozen.mappingFrozen,true)
  assert.equal(frozen.readyForConfirmation,false)
  assert.ok(frozen.proposal.next.some(n=>n.action==='reconcile-sources'))
})

test('empty required criteria never produce VERIFIED; experience records validated and never grant progress',()=>{
  const k=taskKey('task-a')
  const r=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),
    evidence:[passRec('p1',k,'crit-a')],
    tasks:[spec('task-a',{criteria:[],acceptance:[],expected:[]})],
  })
  assertValidAll(r)
  assert.notEqual(assessmentFor(r,k).progress,'VERIFIED')
  assert.equal(assessmentFor(r,k).independentVerification.passed,false)
  assert.ok(r.gaps.includes('NO_ACCEPTANCE_CRITERIA'))

  const expBase={task: k,source:sha256('plan'),author:'dev-1'}
  const validFailed={...expBase,attemptId:'exp-att-1',verdict:null,outcome:'failed'}
  const invalid=[{...expBase,attemptId:'exp-att-2',verdict:null,outcome:'delivered'}] // delivered without PASS verdict -> invalid
  const er=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor(),tasks:[spec('task-a')],experiences:[validFailed,...invalid],
  })
  assertValidAll(er)
  assert.equal(assessmentFor(er,k).independentVerification.passed,false)
  assert.notEqual(assessmentFor(er,k).progress,'VERIFIED')
  assert.ok(er.gaps.includes('INVALID_EXPERIENCE_RECORD'))
  void H2;void makeAnchor().planDigest
})
