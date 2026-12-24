import test from 'node:test'
import assert from 'node:assert/strict'
import {
  computeContinuityImpact,writeSetMatchesPath,isDocumentationPath,
} from '../../../../../packages/tally-engineering-business/src/continuity/impact.ts'
import {
  reconcileContinuity,
} from '../../../../../packages/tally-engineering-business/src/continuity/reconcile.ts'
import {parseProposal,parseSnapshot} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  SCOPE,H0,H1,T0,T1,PLAN_D,PLAN_D2,
  taskKey,keyStr,makeAnchor,spec,makeObs,makeEvidence,makeSnapshot,
} from './fixtures.mjs'

const keysOf=(list)=>list.map(keyStr).sort()
const kList=(...ids)=>ids.map(id=>taskKey(id))

test('writeSetMatchesPath uses segment boundaries and normalizes prefixes; isDocumentationPath classifies docs',()=>{
  assert.equal(writeSetMatchesPath(['src/a/'],'src/a/x.ts'),true)
  assert.equal(writeSetMatchesPath(['src/a'],'src/a/x.ts'),true)
  assert.equal(writeSetMatchesPath(['src/a'],'src/a'),true)
  assert.equal(writeSetMatchesPath(['src/a'],'src/ab/x.ts'),false)
  assert.equal(writeSetMatchesPath(['src/a'],'src/a.ts'),false)
  assert.equal(writeSetMatchesPath(['./src/a/'],'src/a/b/c.ts'),true)
  assert.equal(writeSetMatchesPath(['src/*'],'src/anything'),false,'no glob guessing; write sets are path prefixes')
  assert.equal(isDocumentationPath('README.md'),true)
  assert.equal(isDocumentationPath('docs/guide/intro.md'),true)
  assert.equal(isDocumentationPath('src/README.md'),false,'source-local markdown can be task-scoped; check via writeSet')
  assert.equal(isDocumentationPath('packages/a/src/a.ts'),false)
  assert.equal(isDocumentationPath('docs/versions/v2/tasks.json'),false,'tasks.json is plan data, not inert prose')
})

test('computeContinuityImpact propagates path seeds through dependents and retains unrelated tasks',()=>{
  const t1=taskKey('t1'),t3=taskKey('t3'),t4=taskKey('t4'),t2=taskKey('t2')
  const tasks=[
    {taskKey:t1,writeSet:['src/a/'],dependsOn:[]},
    {taskKey:t2,writeSet:['src/b/'],dependsOn:[]},
    {taskKey:t3,writeSet:['src/c/'],dependsOn:[t1]},
    {taskKey:t4,writeSet:['src/d/'],dependsOn:[t3]},
  ]
  const r=computeContinuityImpact({
    scope:SCOPE,previousHeadSha:H0,currentHeadSha:H1,changedPaths:['src/a/main.ts'],tasks,
  })
  assert.deepEqual(keysOf(r.affectedTaskKeys),keysOf([t1,t3,t4]))
  assert.deepEqual(keysOf(r.retainedTaskKeys),[keyStr(t2)])
  assert.deepEqual(keysOf(r.seeds),[keyStr(t1)])
  assert.equal(r.headMoved,true)
  assert.equal(r.documentationOnlyDelta,false)
  const d3=r.details.find(d=>keyStr(d.taskKey)===keyStr(t3))
  assert.ok(d3&&d3.codes.includes('DEPENDENT_OF_AFFECTED')&&d3.fromTaskKeys.some(k=>keyStr(k)===keyStr(t1)))
})

test('gold 文档增量: unrelated documentation commit keeps VERIFIED tasks CURRENT and evidence retained',()=>{
  const k1=taskKey('task-a'),k2=taskKey('task-b'),kDoc=taskKey('task-docs')
  const priorAnchor=makeAnchor({headSha:H0,treeSha:T0})
  const ev1=makeEvidence({evidenceId:'ev-t1-a',taskKey:k1,criterionId:'crit-a',sourceSha:H0,treeSha:T0,result:'PASS',kind:'RECEIPT'})
  const ev2=makeEvidence({evidenceId:'ev-t2-a',taskKey:k2,criterionId:'crit-a',sourceSha:H0,treeSha:T0,result:'PASS',kind:'RECEIPT'})
  const prev=makeSnapshot({
    anchor:priorAnchor,
    tasks:[
      {taskKey:k1,evidenceIds:[ev1.evidenceId],progress:'VERIFIED',reconciliation:'CURRENT'},
      {taskKey:k2,evidenceIds:[ev2.evidenceId],progress:'VERIFIED',reconciliation:'CURRENT'},
    ],
  })
  const deltaRef=makeObs({
    sourceKind:'githubRef',stableId:'github:ref:acme/widgets@main',
    facts:{kind:'githubRef',ref:'main',headSha:H1,treeSha:T1,relation:'fast_forward',previousHeadSha:H0,changedFiles:['README.md','docs/guide.md']},
  })
  const commitObs=makeObs({
    sourceKind:'commit',stableId:'github:commit:acme/widgets:'+H1,
    facts:{kind:'commit',sha:H1,treeSha:T1,parentShas:[H0],messageSummary:'docs: update readme'},
  })
  const tasks=[
    spec('task-a',{criteria:['crit-a'],writeSet:['packages/a/src/']}),
    spec('task-b',{criteria:['crit-a'],writeSet:['packages/b/src/']}),
    spec('task-docs',{criteria:['crit-a'],writeSet:['docs/']}),
  ]
  const r=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor({baseSha:H0,headSha:H1,treeSha:T1}),
    previousSnapshot:prev,previousAnchor:priorAnchor,
    observations:[commitObs,deltaRef],evidence:[ev1,ev2],tasks,
  })
  assert.equal(parseProposal(r.proposal).ok,true)
  const t1=r.tasks.find(t=>keyStr(t.taskKey)===keyStr(k1))
  const t2=r.tasks.find(t=>keyStr(t.taskKey)===keyStr(k2))
  assert.equal(t1.progress,'VERIFIED')
  assert.equal(t1.reconciliation,'CURRENT')
  assert.deepEqual(t1.evidenceIds,[ev1.evidenceId])
  assert.ok(t1.codes.includes('CARRIED_VERIFIED_UNRELATED_DELTA'))
  assert.equal(t2.progress,'VERIFIED')
  assert.equal(t2.reconciliation,'CURRENT')
  assert.equal(r.impact.documentationOnlyDelta,true)
  assert.ok(r.impact.retainedTaskKeys.some(k=>keyStr(k)===keyStr(k1)))
  assert.ok(!r.impact.affectedTaskKeys.some(k=>keyStr(k)===keyStr(k1)))
  // Docs task whose writeSet covers docs/ IS related to docs/guide.md and becomes STALE (not unrelated).
  const td=r.tasks.find(t=>keyStr(t.taskKey)===keyStr(kDoc))
  assert.equal(r.impact.affectedTaskKeys.some(k=>keyStr(k)===keyStr(kDoc)),true)
  assert.equal(td.reconciliation,'STALE')

  // Recompute -> identical; previousSnapshot untouched.
  const rAgain=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor({baseSha:H0,headSha:H1,treeSha:T1}),
    previousSnapshot:prev,previousAnchor:priorAnchor,
    observations:[deltaRef,commitObs],evidence:[ev2,ev1],tasks:[...tasks].reverse(),
  })
  assert.deepEqual(rAgain,r)
  assert.deepEqual(parseSnapshot({
    revision:3,anchor:r.anchor,coverage:r.coverage,confirmedAt:r.anchor.observedAt,
    tasks:r.snapshotTasks,activeHandoffs:[],leaseRefs:[],pendingDecisions:r.pendingDecisions,
    suggestions:r.proposal.next,previousRevision:1,
  }).ok,true)
})

test('code delta affects only write-set owners and transitive dependents; unrelated verified task stays CURRENT',()=>{
  const k1=taskKey('task-a'),k2=taskKey('task-b'),k3=taskKey('task-c')
  const priorAnchor=makeAnchor({headSha:H0,treeSha:T0})
  const evA=makeEvidence({evidenceId:'ev-a',taskKey:k1,criterionId:'crit-a',sourceSha:H0,treeSha:T0,result:'PASS',kind:'RECEIPT'})
  const evB=makeEvidence({evidenceId:'ev-b',taskKey:k2,criterionId:'crit-a',sourceSha:H0,treeSha:T0,result:'PASS',kind:'RECEIPT'})
  const evC=makeEvidence({evidenceId:'ev-c',taskKey:k3,criterionId:'crit-a',sourceSha:H0,treeSha:T0,result:'PASS',kind:'RECEIPT'})
  const prev=makeSnapshot({
    anchor:priorAnchor,
    tasks:[k1,k2,k3].map(k=>({
      taskKey:k,evidenceIds:['ev-'+k.taskId.replace('task-','')],
      progress:'VERIFIED',reconciliation:'CURRENT',
    })),
  })
  const r=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor({baseSha:H0,headSha:H1,treeSha:T1}),
    previousSnapshot:prev,previousAnchor:priorAnchor,
    observations:[makeObs({
      sourceKind:'githubRef',stableId:'ref-code-delta',
      facts:{kind:'githubRef',ref:'main',headSha:H1,treeSha:T1,relation:'fast_forward',previousHeadSha:H0,changedFiles:['src/task-a/impl.ts']},
    })],
    evidence:[evA,evB,evC],
    tasks:[
      spec('task-a',{criteria:['crit-a'],writeSet:['src/task-a/']}),
      spec('task-b',{criteria:['crit-a'],writeSet:['src/task-b/']}),
      spec('task-c',{criteria:['crit-a'],writeSet:['src/task-c/'],dependsOn:[k1]}),
    ],
  })
  const t1=r.tasks.find(t=>keyStr(t.taskKey)===keyStr(k1))
  const t2=r.tasks.find(t=>keyStr(t.taskKey)===keyStr(k2))
  const t3=r.tasks.find(t=>keyStr(t.taskKey)===keyStr(k3))
  assert.equal(t1.reconciliation,'STALE')
  assert.notEqual(t1.progress,'VERIFIED')
  assert.equal(t3.reconciliation,'STALE','dependent of affected task also pending review')
  assert.notEqual(t3.progress,'VERIFIED')
  assert.equal(t2.progress,'VERIFIED')
  assert.equal(t2.reconciliation,'CURRENT')
  assert.deepEqual(t2.evidenceIds,[evB.evidenceId])
})

test('incomplete compare paths conservatively affect all in-scope tasks instead of assuming unaffected',()=>{
  const r=computeContinuityImpact({
    scope:SCOPE,previousHeadSha:H0,currentHeadSha:H1,changedPaths:['README.md'],pathsComplete:false,
    tasks:[
      {taskKey:taskKey('t1'),writeSet:['src/t1/'],dependsOn:[]},
      {taskKey:taskKey('t2'),writeSet:['src/t2/'],dependsOn:[]},
    ],
  })
  assert.equal(r.affectedTaskKeys.length,2)
  assert.ok(r.details.every(d=>d.codes.includes('PATHS_INCOMPLETE')))
})

test('plan digest and graph impact() reuse compute affected sets',()=>{
  const mkNode=(id,goal,writeSet,dependsOn=[])=>{
    const task={projectId:'proj-1',versionId:'ver-1',phase:'implementation',taskId:id}
    return {
      key:task,rev:1,goal,dependsOn:dependsOn.map(k=>({...k})),inputs:[],
      expected:['expected-'+id],criteria:['crit-'+id],
      executor:{mode:'ci',adapterId:'host-check',capabilities:['unit'],writeSet},
    }
  }
  const n1=mkNode('g1','goal one',['src/g1'])
  const n2=mkNode('g2','goal two',['src/g2'])
  const n3=mkNode('g3','goal three',['src/g3'],[n1.key])
  const baseGraph={projectId:'proj-1',versionId:'ver-1',phase:'implementation',revision:1,upstreamDigests:[],nodes:[n1,n2,n3],policyRevision:1}
  const n1b={...n1,goal:'goal one changed'}
  const afterGraph={...baseGraph,revision:2,nodes:[n1b,n2,n3]}
  const imp=computeContinuityImpact({
    scope:SCOPE,beforeGraphs:[baseGraph],afterGraphs:[afterGraph],tasks:[],
  })
  const affected=imp.affectedTaskKeys.map(k=>k.taskId).sort()
  assert.deepEqual(affected,['g1','g3'],'existing impact() closure marks changed node and its dependent')
  assert.deepEqual(imp.retainedTaskKeys.map(k=>k.taskId),['g2'])

  // Without previousTasks, planChanged seeds all; with previousTasks only changed task spec seeds its subtree.
  const allPlan=computeContinuityImpact({
    scope:SCOPE,planChanged:true,
    tasks:[{taskKey:taskKey('p1'),writeSet:['a/'],dependsOn:[]},{taskKey:taskKey('p2'),writeSet:['b/'],dependsOn:[]}],
  })
  assert.equal(allPlan.affectedTaskKeys.length,2)
  const specOnly=computeContinuityImpact({
    scope:SCOPE,planChanged:true,
    previousTasks:[{taskKey:taskKey('p1'),writeSet:['a/'],dependsOn:[],fingerprint:'old'},{taskKey:taskKey('p2'),writeSet:['b/'],dependsOn:[],fingerprint:'same'}],
    tasks:[{taskKey:taskKey('p1'),writeSet:['a/'],dependsOn:[],fingerprint:'new'},{taskKey:taskKey('p2'),writeSet:['b/'],dependsOn:[],fingerprint:'same'}],
  })
  assert.deepEqual(specOnly.affectedTaskKeys.map(k=>k.taskId),['p1'])
})

test('external Issue/PR updates with unchanged HEAD affect only linked tasks (via previousObservations or changedSourceIds)',()=>{
  const k1=taskKey('task-a'),k2=taskKey('task-b')
  const priorAnchor=makeAnchor({headSha:H1,treeSha:T1})
  const ev1=makeEvidence({evidenceId:'ev-1',taskKey:k1,criterionId:'crit-a',sourceSha:H1,treeSha:T1,result:'PASS',kind:'RECEIPT'})
  const ev2=makeEvidence({evidenceId:'ev-2',taskKey:k2,criterionId:'crit-a',sourceSha:H1,treeSha:T1,result:'PASS',kind:'RECEIPT'})
  const prev=makeSnapshot({
    anchor:priorAnchor,
    tasks:[
      {taskKey:k1,evidenceIds:[ev1.evidenceId],progress:'VERIFIED',reconciliation:'CURRENT'},
      {taskKey:k2,evidenceIds:[ev2.evidenceId],progress:'VERIFIED',reconciliation:'CURRENT'},
    ],
  })
  const issue1Old=makeObs({
    sourceKind:'issue',stableId:'issue-1',sourceRevision:'2026-12-24T00:00:00Z',
    facts:{kind:'issue',number:1,state:'open',title:'A',labels:[]},
  })
  const issue1Closed=makeObs({
    sourceKind:'issue',stableId:'issue-1',sourceRevision:'2026-12-25T01:00:00Z',
    facts:{kind:'issue',number:1,state:'closed',title:'A',labels:[]},
  })
  const issue2Open=makeObs({
    sourceKind:'issue',stableId:'issue-2',sourceRevision:'2026-12-24T00:00:00Z',
    facts:{kind:'issue',number:2,state:'open',title:'B',labels:[]},
  })
  const r=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor({baseSha:H1,headSha:H1,treeSha:T1,revision:3}),
    previousSnapshot:prev,previousAnchor:priorAnchor,
    previousObservations:[issue1Old,issue2Open],
    observations:[issue1Closed,issue2Open],
    evidence:[ev1,ev2],
    tasks:[spec('task-a',{criteria:['crit-a'],writeSet:['src/a/']}),spec('task-b',{criteria:['crit-a'],writeSet:['src/b/']})],
    registeredLinks:[{taskKey:k1,kind:'issue',number:1},{taskKey:k2,kind:'issue',number:2}],
  })
  const t1=r.tasks.find(t=>keyStr(t.taskKey)===keyStr(k1))
  const t2=r.tasks.find(t=>keyStr(t.taskKey)===keyStr(k2))
  // Issue 1 closed changes external tracker state for linked task-a only; issue closure is never proof
  // (existing current-candidate verifier receipts still stand on their own, not via the issue closure).
  assert.equal(t1.affected,true,'external change on issue 1 seeds task-a in impact')
  assert.equal(t1.codes.includes('ISSUE_CLOSED_NOT_PROOF'),true)
  assert.equal(t2.affected,false,'issue 2 did not change: task-b is not seeded')
  assert.equal(t2.progress,'VERIFIED')
  assert.equal(t2.reconciliation,'CURRENT')
  assert.equal(r.impact.headMoved,false)

  // Without current-candidate verifier pass on H1/T1, issue 1 closure drops claimed/external state to non-VERIFIED.
  const oldOnly=makeEvidence({evidenceId:'ev-old',taskKey:k1,criterionId:'crit-a',sourceSha:H0,treeSha:T0,result:'PASS',kind:'RECEIPT'})
  const rNoCurrent=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor({baseSha:H1,headSha:H1,treeSha:T1,revision:3}),
    previousSnapshot:prev,previousAnchor:priorAnchor,
    previousObservations:[issue1Old,issue2Open],
    observations:[issue1Closed,issue2Open],
    evidence:[oldOnly,ev2],
    tasks:[spec('task-a',{criteria:['crit-a'],writeSet:['src/a/']}),spec('task-b',{criteria:['crit-a'],writeSet:['src/b/']})],
    registeredLinks:[{taskKey:k1,kind:'issue',number:1},{taskKey:k2,kind:'issue',number:2}],
  })
  const t1nc=rNoCurrent.tasks.find(t=>keyStr(t.taskKey)===keyStr(k1))
  assert.notEqual(t1nc.progress,'VERIFIED')
  assert.ok(t1nc.codes.includes('ISSUE_CLOSED_NOT_PROOF'))

  // Explicit changedSourceIds override when previousObservations are not available.
  const rExplicit=reconcileContinuity({
    scope:SCOPE,anchor:makeAnchor({baseSha:H1,headSha:H1,treeSha:T1,revision:3}),
    previousSnapshot:prev,previousAnchor:priorAnchor,changedSourceIds:['issue-1'],
    observations:[issue1OpenLike(issue1Old),issue2Open],
    evidence:[ev1,ev2],
    tasks:[spec('task-a',{criteria:['crit-a'],writeSet:['src/a/']}),spec('task-b',{criteria:['crit-a'],writeSet:['src/b/']})],
    registeredLinks:[{taskKey:k1,kind:'issue',number:1},{taskKey:k2,kind:'issue',number:2}],
  })
  assert.ok(rExplicit.impact.affectedTaskKeys.some(k=>keyStr(k)===keyStr(k1)))
  assert.ok(!rExplicit.impact.affectedTaskKeys.some(k=>keyStr(k)===keyStr(k2)))
  void PLAN_D;void PLAN_D2
})

function issue1OpenLike(o){return o}
