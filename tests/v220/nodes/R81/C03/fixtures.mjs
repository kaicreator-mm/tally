import {createHash} from 'node:crypto'
import {makeObservation} from '../../../../../apps/tally-host/src/continuity/delta.ts'
import {
  parseEvidence,parseHandoff,parseReceipt,parseSnapshot,parseObservation,
} from '../../../../../packages/tally-contracts/src/continuity/index.ts'

export const sha256=(label)=>createHash('sha256').update(String(label),'utf8').digest('hex')
export const sha=(label)=>sha256(label).slice(0,40)

export const SCOPE={projectId:'proj-1',versionId:'ver-1',repoId:'repo-1',ref:'main'}
export const OTHER_SCOPE={projectId:'proj-1',versionId:'ver-2',repoId:'repo-1',ref:'main'}
export const REPO_SLUG='acme/widgets'

export const H0=sha('commit-h0')
export const H1=sha('commit-h1')
export const H2=sha('commit-h2')
export const T0=sha('tree-t0')
export const T1=sha('tree-t1')
export const T2=sha('tree-t2')
export const PLAN_D='d'.repeat(64)
export const PLAN_D2='e'.repeat(64)

export const T_AT='2026-12-25T00:00:00.000Z'
export const T_LATER='2026-12-25T00:20:00.000Z'

export const taskKey=(taskId,overrides={})=>({
  projectId:'proj-1',versionId:'ver-1',phase:'implementation',taskId,...overrides,
})

export const keyStr=(k)=>JSON.stringify([k.projectId,k.versionId,k.phase,k.taskId])

export function makeAnchor(overrides={}){
  return {
    baseSha:H0,headSha:H1,treeSha:T1,observedAt:T_AT,
    bindingRevision:1,planDigest:PLAN_D,revision:2,
    ...overrides,
  }
}

export function spec(taskId,overrides={}){
  return {
    taskKey:taskKey(taskId),
    title:'Title '+taskId,
    goal:'Goal for '+taskId,
    criteria:['crit-a','crit-b'],
    writeSet:['src/'+taskId+'/'],
    dependsOn:[],
    rev:1,
    ...overrides,
  }
}

export function makeObs(input){
  const scope=input.scope??SCOPE
  const stableId=input.stableId
  const sourceKind=input.sourceKind
  const sourceRevision=input.sourceRevision??(input.facts?.sha??input.facts?.updatedAt??'rev-1')
  const locator=input.locator??(
    sourceKind==='issue'?`repos/acme%2Fwidgets/issues/${input.facts?.number??1}`:
    sourceKind==='pr'?`repos/acme%2Fwidgets/pulls/${input.facts?.number??1}`:
    sourceKind==='comment'?`repos/acme%2Fwidgets/issues/comments/${input.facts?.id??1}`:
    sourceKind==='commit'?`repos/acme%2Fwidgets/commits/${input.facts?.sha??H1}`:
    sourceKind==='githubRef'?'repos/acme%2Fwidgets/git/ref/heads/main':
    sourceKind==='worktree'?'worktrees/ws-main/status':'sources/'+encodeURIComponent(stableId)
  )
  const coverage=input.coverage??{status:'complete',truncated:false,invisible:[],deleted:[],drafts:[],gaps:[]}
  const o=makeObservation({
    sourceKind,stableId,sourceRevision,observedAt:input.observedAt??T_AT,scope,locator,coverage,
    ...(input.facts!==undefined?{facts:input.facts}:{}),
    ...(input.changeSummary!==undefined?{changeSummary:input.changeSummary}:{}),
    ...(input.digest!==undefined?{digest:input.digest}:{}),
  })
  const p=parseObservation(o)
  if(!p.ok)throw new Error('fixture observation invalid: '+JSON.stringify(p.error))
  return o
}

const REF=(origin='local-verifier')=>({
  kind:'report',refId:'ref-'+origin,label:'Verification report',digest:sha256('ref-'+origin),
  mediaType:'application/json',origin,
})

export function makeEvidence(input){
  const e={
    evidenceId:input.evidenceId,
    taskKey:input.taskKey,
    criterionId:input.criterionId,
    sourceSha:input.sourceSha??H1,
    treeSha:input.treeSha??T1,
    environment:input.environment??'node24-linux',
    command:input.command??'node --test tests/unit',
    result:input.result,
    ref:input.ref??REF(input.kind==='CLAIM'?'submitter':'independent-verifier'),
    summary:input.summary??(input.kind==='CLAIM'?'Submitter states check result':'Independent verifier ran command'),
    kind:input.kind,
  }
  if(input.schemaVersion!==undefined)e.schemaVersion=input.schemaVersion
  const p=parseEvidence(e)
  if(!p.ok)throw new Error('fixture evidence invalid: '+JSON.stringify(p.error))
  return p.value
}

export function makeHandoff(overrides={}){
  const task=overrides.taskKey??taskKey('task-1')
  const h={
    schemaVersion:1,
    handoffId:overrides.handoffId??'handoff-1',
    scope:overrides.scope??SCOPE,
    taskKey:task,
    baseSha:overrides.baseSha??H0,
    planDigest:overrides.planDigest??PLAN_D,
    goal:overrides.goal??'Implement task slice',
    writeSet:overrides.writeSet??['src/'+task.taskId+'/'],
    acceptance:overrides.acceptance??['crit-a','crit-b'],
    sourceRefs:overrides.sourceRefs??[REF('planner')],
    previousAttempts:overrides.previousAttempts??[],
    gaps:overrides.gaps??[],
    returnFormat:overrides.returnFormat??'receipt-v1',
  }
  const p=parseHandoff(h)
  if(!p.ok)throw new Error('fixture handoff invalid: '+JSON.stringify(p.error))
  return p.value
}

export function makeReceipt(overrides={}){
  const r={
    handoffId:overrides.handoffId??'handoff-1',
    attemptId:overrides.attemptId??'attempt-1',
    changedPaths:overrides.changedPaths??['src/task-1/index.ts'],
    checks:overrides.checks??[{id:'crit-a',result:'PASS'},{id:'crit-b',result:'PASS'}],
    openItems:overrides.openItems??[],
    links:overrides.links??[REF('submitter')],
  }
  for(const k of ['sourceSha','treeSha','evidenceSha'])if(Object.hasOwn(overrides,k))r[k]=overrides[k]
  const p=parseReceipt(r)
  if(!p.ok)throw new Error('fixture receipt invalid: '+JSON.stringify(p.error))
  return p.value
}

export function makeSnapshot(overrides={}){
  const s={
    revision:overrides.revision??1,
    anchor:overrides.anchor??makeAnchor({headSha:H0,treeSha:T0}),
    coverage:overrides.coverage??{status:'complete',truncated:false,invisible:[],deleted:[],drafts:[],gaps:[]},
    confirmedAt:overrides.confirmedAt??T_AT,
    tasks:overrides.tasks??[],
    activeHandoffs:overrides.activeHandoffs??[],
    leaseRefs:overrides.leaseRefs??[],
    pendingDecisions:overrides.pendingDecisions??[],
    suggestions:overrides.suggestions??[],
    previousRevision:overrides.previousRevision===undefined?null:overrides.previousRevision,
  }
  const p=parseSnapshot(s)
  if(!p.ok)throw new Error('fixture snapshot invalid: '+JSON.stringify(p.error))
  return p.value
}

// Deterministic PRNG shuffle so permutation tests are reproducible.
export function shuffled(items,seed=42){
  const out=[...items]
  let s=seed>>>0
  const rand=()=>{
    s=(s+0x6D2B79F5)>>>0
    let t=s
    t=Math.imul(t^(t>>>15),t|1)
    t^=t+Math.imul(t^(t>>>7),t|61)
    return ((t^(t>>>14))>>>0)/4294967296
  }
  for(let i=out.length-1;i>0;i--){
    const j=Math.floor(rand()*(i+1))
    const tmp=out[i];out[i]=out[j];out[j]=tmp
  }
  return out
}

export const taskRow=(taskId,overrides={})=>({
  key:taskKey(taskId),
  projectName:'Demo project',
  canonicalVersion:'2.2.0',
  status:'REQUESTED',
  startedAt:null,completedAt:null,updatedAt:T_AT,attempts:0,
  ...overrides,
})
