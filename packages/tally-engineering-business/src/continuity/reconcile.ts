// R8.1 C03 deterministic task reconstruction and evidence judgement (L2 rules 2, 3, 5, 6).
// Pure, side-effect-free DM0 logic over C02 Observation, existing TaskIndex rows, Anchor, plan Graphs
// and acceptance conditions. No clock, randomness, filesystem, network or model is touched; identical
// semantic input always yields an identical Proposal and task assessments.
//
// Hard boundaries:
// - EXPLICIT handoff receipt ID / same-domain TaskKey first, then validated REGISTERED Issue/PR links;
//   path/title/text are SUGGESTED only and never prove implementation or completion.
// - WorkProgress (UNKNOWN/CLAIMED_ONLY/IMPLEMENTED/PARTIAL/VERIFIED) is separate from
//   ReconciliationStatus (CURRENT/STALE/CONFLICT/INCOMPLETE) and from execution status (real attempts /
//   TaskIndex). None of these map to authorization, runnability or independent acceptance.
// - Only current independent verifier receipts (Evidence kind RECEIPT bound to candidate commit+tree,
//   environment and command, or existing classifyEvidence PASS verdicts) prove criteria. Handoff
//   Receipts are submitter claims; Issue close, comments, PR merge, prose test summaries and model
//   judgement never prove completion alone. Current failure overrides success; verified parts are
//   retained across runs; unrelated document deltas carry forward unaffected VERIFIED tasks.
import type {Id,TaskKey} from '../../../tally-contracts/src/index.ts'
import {parseTaskKey} from '../../../tally-contracts/src/index.ts'
import type {
  Scope,Anchor,Coverage,Observation,Proposal,ProposalMatch,ProposalConflict,NextSuggestion,
  Evidence,Receipt,Handoff,WorkProgress,ReconciliationStatus,SnapshotTask,PendingDecision,MatchBasis,
} from '../../../tally-contracts/src/continuity/index.ts'
import {
  parseScope,parseAnchor,parseObservation,parseProposal,parseEvidence,parseHandoff,parseReceipt,
  receiptDisposition,
} from '../../../tally-contracts/src/continuity/index.ts'
import type {Graph,Attempt} from '../../../tally-contracts/src/teams/index.ts'
import type {Experience} from '../experience/index.ts'
import {recordExperience} from '../experience/index.ts'
import {classifyEvidence} from '../quality/index.ts'
import {digest} from '../tasks/index.ts'
import type {ContinuityImpactResult,ImpactTaskNode} from './impact.ts'
import {
  computeContinuityImpact,compareTaskKeys,taskKeyString,sameTaskKey,writeSetMatchesPath,normalizeRepoPath,
} from './impact.ts'
import {
  UNMATCHED_MATERIAL_ACTION,UNMATCHED_GAP_CODE,UNMATCHED_NEXT_LIMIT,
  candidateTitleFor,contentSummaryFor,externalGithubUrlOf,sourceHrefForScope,
  possibleTaskIdsFromText,materialReasonCodeFor,materialReasonCopy,materialNextStepCopy,
  isSafeHashHref,sanitizeExcerptField,materialEvidenceFor,materialEvidenceSuggestionLabel,fitMaterialWindow,
  sortNextSuggestionsByEvidence,compareNextSuggestions,nextEvidenceOrder,UNKNOWN_EXEC_TEXT_MARK,
} from './material-brief.ts'
import type {MaterialEvidenceBrief,MaterialEvidenceClass} from './material-brief.ts'

export const CONFLICT_REASONS={
  SAME_TITLE:'AMBIGUOUS_SAME_TITLE',
  SUGGESTED:'AMBIGUOUS_SUGGESTED_MATCH',
  REGISTERED:'AMBIGUOUS_REGISTERED_LINK',
  CROSS_VERSION:'CROSS_VERSION_TASK_KEY',
  CROSS_SCOPE:'CROSS_SCOPE_TASK_KEY',
  EXPLICIT_CONFLICT:'CONFLICTING_EXPLICIT_TARGETS',
  UNKNOWN_TARGET:'UNKNOWN_TARGET_TASK',
} as const

export type TaskIndexTaskEntry={
  key:TaskKey
  name?:string
  status?:string
  attempts?:number
  updatedAt?:string|null
  startedAt?:string|null
  completedAt?:string|null
}

export type ContinuityCriterionInput=string|{id:string,text?:string}

export type ContinuityTaskSpec={
  taskKey:TaskKey
  title?:string
  goal?:string
  criteria?:readonly ContinuityCriterionInput[]
  acceptance?:readonly (string|{id:string,text?:string})[]
  expected?:readonly string[]
  writeSet?:readonly string[]
  dependsOn?:readonly TaskKey[]
  issue?:number|null
  issueNumber?:number|null
  prNumbers?:readonly number[]
  rev?:number
}

export type RegisteredTaskLink={
  taskKey:TaskKey
  kind:'issue'|'pr'
  number:number
  repository?:string
  // Explicit declaration that this link intentionally maps one resource to several tasks.
  multi?:boolean
}

export type ExplicitTaskLink={sourceId:string,taskKey:TaskKey,handoffId?:string,attemptId?:string}
export type NativeIssueBinding={taskKey:TaskKey,issue:number,repository?:string}
export type QualityEvidenceInput={taskKey:TaskKey,required:unknown,observations:unknown}

export type SourceReadSummary={
  coverage?:Coverage
  mappingFrozen?:boolean
  sourceDigest?:string
  headSha?:string|null
  treeSha?:string|null
  baseSha?:string|null
  canAdvanceWatermark?:boolean
}

export type ReconcileInput={
  scope:Scope
  anchor:Anchor
  observations?:readonly Observation[]
  sourceRead?:SourceReadSummary|null
  sourceDigest?:string
  coverage?:Coverage
  mappingFrozen?:boolean
  taskIndex?:readonly TaskIndexTaskEntry[]
  tasks?:readonly ContinuityTaskSpec[]
  graphs?:readonly Graph[]
  previousGraphs?:readonly Graph[]
  handoffs?:readonly Handoff[]
  receipts?:readonly Receipt[]
  evidence?:readonly Evidence[]
  registeredLinks?:readonly RegisteredTaskLink[]
  explicitLinks?:readonly ExplicitTaskLink[]
  nativeIssues?:readonly NativeIssueBinding[]
  attempts?:readonly Attempt[]
  experiences?:readonly Experience[]
  qualityChecks?:readonly QualityEvidenceInput[]
  previousSnapshot?:import('../../../tally-contracts/src/continuity/index.ts').Snapshot|null
  previousAnchor?:Anchor|null
  previousPlanDigest?:string|null
  previousTasks?:readonly ContinuityTaskSpec[]
  previousObservations?:readonly Observation[]
  changedSourceIds?:readonly string[]
  changedPaths?:readonly string[]
  pathsComplete?:boolean
  candidate?:{commit:string,tree:string}
  planDigest?:string
  knownVersions?:readonly string[]
  ads?:{present:boolean}|null
  policyVersion?:string
  expiresAt?:string
  ttlMs?:number
}

export type CriterionState='VERIFIED_CURRENT'|'FAILED_CURRENT'|'CLAIMED_CURRENT'|'VERIFIED_RETAINED'|'NOT_RUN'

export type CriterionAssessment={
  criterionId:string
  state:CriterionState
  currentPass:boolean
  claimedPass:boolean
  currentFail:boolean
  staleVerified:boolean
  evidenceIds:string[]
  reasons:string[]
}

export type TaskExecutionSummary={
  status:'NO_RUN'|'REQUESTED'|'RUNNING'|'SUCCEEDED'|'FAILED'|'UNKNOWN'
  attemptCount:number
  currentAttemptId:string|null
  exitCode:number|null
  verifiedByRun:false
}

export type IndependentVerification={
  passed:boolean
  commit:string
  tree:string
  source:'VERIFIER_RECEIPTS'|'QUALITY_VERDICT'|'NONE'
  authorized:false
  runnable:false
}

export type TaskAssessment={
  taskKey:TaskKey
  progress:WorkProgress
  reconciliation:ReconciliationStatus
  evidenceIds:string[]
  criteria:CriterionAssessment[]
  reasons:string[]
  codes:string[]
  execution:TaskExecutionSummary
  independentVerification:IndependentVerification
  candidateSourceIds:string[]
  confirmedSourceIds:string[]
  suggestedSourceIds:string[]
  affected:boolean
  autoApplicable:false
}

export type MatchDetail={
  sourceId:string
  taskKey:TaskKey
  basis:MatchBasis
  requiresConfirmation:true
  autoApplicable:false
  reasons:string[]
}

export type ConflictDetail={
  sourceId:string
  candidates:TaskKey[]
  reason:string
  reasons:string[]
  blocksAutoMapping:true
}

export type UnmatchedCandidate={
  candidateId:string
  sourceId:string
  sourceKind:string
  locator:string
  title:string
  summary:string
  sourceHref:string
  externalUrl:string|null
  possibleTaskIds:string[]
  possibleTaskKeys:TaskKey[]
  reasonCode:string
  reason:string
  nextStep:string
  action:string
  taskKey:null
  executable:false
}

export type SkippedSource={sourceId:string,reason:string}

export type ReconcileResult={
  schemaVersion:1
  proposal:Proposal
  scope:Scope
  anchor:Anchor
  sourceDigest:string
  policyVersion:string
  mappingFrozen:boolean
  coverage:Coverage
  canAdvanceWatermark:false
  readyForConfirmation:boolean
  tasks:TaskAssessment[]
  snapshotTasks:SnapshotTask[]
  matchDetails:MatchDetail[]
  conflictDetails:ConflictDetail[]
  unmatched:string[]
  candidates:UnmatchedCandidate[]
  pendingDecisions:PendingDecision[]
  impact:ContinuityImpactResult
  gaps:string[]
  skippedSources:SkippedSource[]
}

const cmpStr=(a:string,b:string)=>a<b?-1:a>b?1:0
const OBJECT_ID=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const HASH64=/^[a-f0-9]{64}$/

const isObj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const strOf=(v:unknown):string|null=>typeof v==='string'&&v.trim().length>0?v:null
const numOf=(v:unknown):number|null=>typeof v==='number'&&Number.isSafeInteger(v)?v:null
const strArr=(v:unknown):string[]=>Array.isArray(v)?v.filter((x):x is string=>typeof x==='string'&&x.length>0):[]
const numArr=(v:unknown):number[]=>Array.isArray(v)?v.filter((x):x is number=>typeof x==='number'&&Number.isSafeInteger(x)):[]
const sortedUnique=(xs:readonly string[])=>[...new Set(xs)].sort(cmpStr)
const cleanIdText=(s:string,max=120):string=>{
  const cleaned=s.replace(/[\x00-\x1f\x7f]+/g,' ').replace(/\s+/g,' ').trim().slice(0,max).trim()
  return cleaned||'item'
}

// Structured facts written by C02 makeObservation/factsToSummary; plain prose summaries return null.
export function observationFactsOf(o:Observation):Record<string,unknown>|null{
  const s=o.changeSummary
  if(typeof s!=='string'||!s.startsWith('{'))return null
  try{
    const v:unknown=JSON.parse(s)
    return isObj(v)?v:null
  }catch{return null}
}

export function isIndependentPassEvidence(e:Evidence,candidate:{commit:string,tree:string}):boolean{
  return e.kind==='RECEIPT'&&e.result==='PASS'
    &&e.sourceSha===candidate.commit&&e.treeSha===candidate.tree
    &&e.command.trim().length>0&&e.environment.trim().length>0
}

export function classifyCriterionEvidence(
  criterion:{criterionId:string,text?:string},
  evidence:readonly Evidence[],
  candidate:{commit:string,tree:string},
):CriterionAssessment{
  const text=criterion.text
  const mine=evidence.filter(e=>e.criterionId===criterion.criterionId||(text!==undefined&&e.criterionId===text))
  const passItems=mine.filter(e=>isIndependentPassEvidence(e,candidate))
  const failItems=mine.filter(e=>e.kind==='RECEIPT'&&e.result==='FAIL'&&e.sourceSha===candidate.commit&&e.treeSha===candidate.tree)
  const currentFail=failItems.length>0
  const currentPass=passItems.length>0&&!currentFail
  const claimedPass=!currentPass&&!currentFail&&mine.some(e=>
    e.kind==='CLAIM'&&e.result==='PASS'&&e.sourceSha===candidate.commit&&e.treeSha===candidate.tree)
  const staleVerified=!currentPass&&!currentFail&&mine.some(e=>
    e.kind==='RECEIPT'&&e.result==='PASS'&&e.command.trim().length>0&&e.environment.trim().length>0
    &&(e.sourceSha!==candidate.commit||e.treeSha!==candidate.tree))
  const state:CriterionState=currentFail?'FAILED_CURRENT':currentPass?'VERIFIED_CURRENT'
    :claimedPass?'CLAIMED_CURRENT':staleVerified?'VERIFIED_RETAINED':'NOT_RUN'
  const reasons:string[]=[]
  if(currentFail)reasons.push(passItems.length>0
    ?'当前验证者失败证据覆盖同候选通过证据，条件未通过'
    :'当前候选存在验证者失败回执，条件未通过')
  if(currentPass)reasons.push('当前候选（commit+tree）具备独立验证者通过回执（含环境与命令标识）')
  if(claimedPass)reasons.push('仅有提交人声明或回交声明通过，不能作为独立验证通过')
  if(staleVerified)reasons.push('先前候选存在验证者通过证据，已跨次保留，但对当前候选已过期')
  return {
    criterionId:criterion.criterionId,state,currentPass,claimedPass,currentFail,staleVerified,
    evidenceIds:sortedUnique(mine.map(e=>e.evidenceId)),reasons:reasons.sort(cmpStr),
  }
}

function normalizeCoverageItem(c:Coverage):Coverage{
  const invisible=sortedUnique(c.invisible.map(s=>cleanIdText(s,200)))
  const hidden=new Set(invisible)
  const deleted=sortedUnique(c.deleted.map(s=>cleanIdText(s,200))).filter(d=>!hidden.has(d))
  const drafts=sortedUnique(c.drafts.map(s=>cleanIdText(s,200)))
  let gaps=sortedUnique(c.gaps.map(s=>cleanIdText(s,120)))
  const partial=c.status==='partial'||c.truncated||gaps.length>0
  if(partial&&gaps.length===0)gaps=c.truncated?['TRUNCATED']:['INCOMPLETE_COVERAGE']
  return {
    status:partial?'partial':'complete',truncated:partial?c.truncated:false,
    invisible:invisible.map(s=>s as Id),deleted:deleted.map(s=>s as Id),
    drafts:drafts.map(s=>s as Id),gaps:gaps.map(s=>s as Id),
  }
}

function mergeCoverages(items:readonly Coverage[]):Coverage{
  if(items.length===0)return {status:'complete',truncated:false,invisible:[],deleted:[],drafts:[],gaps:[]}
  const norm=items.map(normalizeCoverageItem)
  return normalizeCoverageItem({
    status:norm.some(c=>c.status==='partial')?'partial':'complete',
    truncated:norm.some(c=>c.truncated),
    invisible:sortedUnique(norm.flatMap(c=>c.invisible)) as Id[],
    deleted:sortedUnique(norm.flatMap(c=>c.deleted)) as Id[],
    drafts:sortedUnique(norm.flatMap(c=>c.drafts)) as Id[],
    gaps:sortedUnique(norm.flatMap(c=>c.gaps)) as Id[],
  })
}

type NormCriterion={criterionId:string,text:string}
type NormTask={
  taskKey:TaskKey
  titles:string[]
  c1:string[] // explicit criteria tier
  c2:string[] // acceptance tier
  c3:string[] // expected tier
  writeSet:string[]
  dependsOn:TaskKey[]
  issueNumbers:number[]
  rev:number|null
}

function criterionIds(items:readonly ContinuityCriterionInput[]|readonly (string|{id:string,text?:string})[]|undefined):string[]{
  if(!items)return []
  const out:string[]=[]
  for(const item of items){
    if(typeof item==='string'){if(strOf(item))out.push(item)}
    else if(item&&typeof item.id==='string'&&strOf(item.id))out.push(item.id)
  }
  return sortedUnique(out)
}

function parseKeySafe(v:unknown):TaskKey|null{
  const r=parseTaskKey(v)
  return r.ok?r.value:null
}

function taskTitles(t:NormTask):string[]{
  return sortedUnique(t.titles.map(s=>s.trim().toLowerCase().replace(/\s+/g,' ')).filter(s=>s.length>=2))
}

function observationPaths(f:Record<string,unknown>|null,o:Observation):string[]{
  const paths:string[]=[]
  if(f){
    for(const key of ['changedFiles','files','changedPaths','staged','unstaged','untracked','paths']){
      if(Array.isArray(f[key])){
        for(const item of f[key] as unknown[]){
          if(typeof item==='string'&&item)paths.push(item)
          else if(isObj(item)&&typeof item.path==='string'&&item.path)paths.push(item.path)
        }
      }
    }
    if(typeof f.path==='string'&&f.path)paths.push(f.path)
    if(isObj(f.committedDelta)){
      for(const p of strArr(f.committedDelta.paths))paths.push(p)
    }
  }
  void o
  return sortedUnique(paths.map(p=>normalizeRepoPath(p)).filter(Boolean))
}

function observationRepository(o:Observation,f:Record<string,unknown>|null):string|null{
  if(f&&typeof f.repository==='string'&&f.repository.includes('/'))return f.repository.toLowerCase()
  if(o.locator.startsWith('repos/')){
    const seg=o.locator.split('/')[1]
    if(seg){
      try{
        const dec=decodeURIComponent(seg)
        if(dec.includes('/'))return dec.toLowerCase()
      }catch{/* encoded segment stays opaque */}
    }
  }
  return null
}

function safeTaskKeyList(keys:readonly TaskKey[]):TaskKey[]{
  const map=new Map<string,TaskKey>()
  for(const k of keys)map.set(taskKeyString(k),{...k})
  return [...map.values()].sort(compareTaskKeys)
}

export function reconcileContinuity(input:ReconcileInput):ReconcileResult{
  const scopeParsed=parseScope(input.scope)
  if(!scopeParsed.ok)throw new Error('INVALID_SCOPE:'+scopeParsed.error.path)
  const scope=scopeParsed.value
  const anchorParsed=parseAnchor(input.anchor)
  if(!anchorParsed.ok)throw new Error('INVALID_ANCHOR:'+anchorParsed.error.path)
  const anchor=anchorParsed.value

  const candidate=input.candidate??{commit:anchor.headSha,tree:anchor.treeSha}
  if(!OBJECT_ID.test(candidate.commit)||!OBJECT_ID.test(candidate.tree)||candidate.commit.length!==candidate.tree.length)
    throw new Error('INVALID_CANDIDATE:commit/tree')

  const policyVersion=cleanIdText(input.policyVersion??'r8.1-c03',120)
  const planDigest=input.planDigest??anchor.planDigest
  if(!HASH64.test(planDigest))throw new Error('INVALID_PLAN_DIGEST:planDigest')

  // Validate C01 boundary objects supplied by the Host; never trust unvalidated shapes.
  const evidenceList=[...(input.evidence??[])].sort((a,b)=>cmpStr(a.evidenceId,b.evidenceId)).map(e=>{
    const r=parseEvidence(e)
    if(!r.ok)throw new Error('INVALID_EVIDENCE:'+r.error.path)
    return r.value
  })
  const handoffs=[...(input.handoffs??[])].sort((a,b)=>cmpStr(a.handoffId,b.handoffId)).map(h=>{
    const r=parseHandoff(h)
    if(!r.ok)throw new Error('INVALID_HANDOFF:'+r.error.path)
    return r.value
  })
  const receipts=[...(input.receipts??[])].sort((a,b)=>cmpStr(a.handoffId+'\0'+a.attemptId,b.handoffId+'\0'+b.attemptId)).map(r=>{
    const p=parseReceipt(r)
    if(!p.ok)throw new Error('INVALID_RECEIPT:'+p.error.path)
    return p.value
  })

  const extraGaps=new Set<string>()
  const skippedSources:SkippedSource[]=[]

  // Experiences are validated and deduplicated through the existing recordExperience contract; order-independent.
  const validExperiences:Experience[]=[]
  const sortedExp=[...(input.experiences??[])].sort((a,b)=>cmpStr(a.attemptId,b.attemptId)||cmpStr(taskKeyString(a.task),taskKeyString(b.task)))
  const seenExpConflict=new Set<string>()
  for(const item of sortedExp){
    try{
      const next=recordExperience(validExperiences,item)
      if(next.length===validExperiences.length){
        const existing=validExperiences.find(e=>e.attemptId===item.attemptId)
        if(existing&&JSON.stringify(existing)!==JSON.stringify(item)){
          const ck=existing.attemptId
          if(!seenExpConflict.has(ck)){seenExpConflict.add(ck);extraGaps.add('EXPERIENCE_ATTEMPT_CONFLICT')}
        }
        continue
      }
      validExperiences.length=0
      validExperiences.push(...next)
    }catch{
      extraGaps.add('INVALID_EXPERIENCE_RECORD')
    }
  }

  // Dedupe and validate observations by stableId, order-independent.
  const obsByIdRaw=new Map<string,Observation[]>()
  for(const raw of input.observations??[]){
    const p=parseObservation(raw)
    if(!p.ok)throw new Error('INVALID_OBSERVATION:'+p.error.path)
    const arr=obsByIdRaw.get(p.value.stableId)??[]
    arr.push(p.value)
    obsByIdRaw.set(p.value.stableId,arr)
  }
  const allObs:Observation[]=[]
  for(const [stableId,group] of [...obsByIdRaw.entries()].sort((a,b)=>cmpStr(a[0],b[0]))){
    const ordered=group.sort((a,b)=>cmpStr(a.digest,b.digest)||cmpStr(a.sourceRevision,b.sourceRevision))
    if(ordered.some(o=>o.digest!==ordered[0]!.digest))extraGaps.add('DUPLICATE_SOURCE_OBSERVATIONS')
    allObs.push(ordered[0]!)
  }
  const inScopeObs:Observation[]=[]
  for(const o of allObs){
    if(o.scope.projectId!==scope.projectId||o.scope.versionId!==scope.versionId||o.scope.repoId!==scope.repoId){
      skippedSources.push({sourceId:o.stableId,reason:'SOURCE_OUT_OF_SCOPE'})
      extraGaps.add('SOURCE_OUT_OF_SCOPE')
    }else inScopeObs.push(o)
  }
  inScopeObs.sort((a,b)=>cmpStr(a.stableId,b.stableId))
  skippedSources.sort((a,b)=>cmpStr(a.sourceId,b.sourceId))

  // Current coverage describes THIS run's source reads. When read coverage is explicitly supplied
  // (input.coverage and/or input.sourceRead.coverage — always populated by Host buildContinuityPreview
  // from current sourceReads and current extraGaps), do not merge cached per-observation coverage stamps
  // from historical carried observations: continuity_observations persists observation bodies via
  // INSERT OR IGNORE, so an observation first read during a 429/partial read retains that stale coverage
  // stamp forever and would otherwise degrade unrelated local-only (or later healthy) previews.
  // Bare domain callers passing only observations still get observation-level coverage merged.
  const hasExplicitCoverage=input.coverage!==undefined||input.sourceRead?.coverage!==undefined
  const coverageItems:Coverage[]=hasExplicitCoverage?[]:[...inScopeObs.map(o=>o.coverage)]
  if(input.coverage)coverageItems.push(input.coverage)
  if(input.sourceRead?.coverage)coverageItems.push(input.sourceRead.coverage)
  const coverage=mergeCoverages(coverageItems)
  const mappingFrozen=input.mappingFrozen===true||input.sourceRead?.mappingFrozen===true

  // Build task universe across versions for target legality & cross-version disambiguation.
  const normMap=new Map<string,NormTask>()
  const ensureTask=(k:TaskKey):NormTask=>{
    const id=taskKeyString(k)
    let t=normMap.get(id)
    if(!t){
      t={taskKey:{...k},titles:[],c1:[],c2:[],c3:[],writeSet:[],dependsOn:[],issueNumbers:[],rev:null}
      normMap.set(id,t)
    }
    return t
  }
  const mergeStringField=(target:string[],vals:readonly string[])=>{for(const v of vals)if(strOf(v)&&!target.includes(v))target.push(v)}

  for(const g of input.graphs??[]){
    for(const n of g.nodes){
      const t=ensureTask(n.key)
      mergeStringField(t.titles,[n.goal])
      mergeStringField(t.c1,n.criteria)
      mergeStringField(t.c3,n.expected)
      mergeStringField(t.writeSet,n.executor.writeSet.map(normalizeRepoPath))
      for(const d of n.dependsOn)if(!t.dependsOn.some(x=>sameTaskKey(x,d)))t.dependsOn.push(d)
      t.rev=t.rev===null?n.rev:Math.max(t.rev,n.rev)
    }
  }
  for(const s of input.tasks??[]){
    const t=ensureTask(s.taskKey)
    if(s.title)mergeStringField(t.titles,[s.title])
    if(s.goal)mergeStringField(t.titles,[s.goal])
    mergeStringField(t.c1,criterionIds(s.criteria))
    mergeStringField(t.c2,criterionIds(s.acceptance))
    mergeStringField(t.c3,[...(s.expected??[])])
    mergeStringField(t.writeSet,(s.writeSet??[]).map(normalizeRepoPath))
    for(const d of s.dependsOn??[])if(!t.dependsOn.some(x=>sameTaskKey(x,d)))t.dependsOn.push(d)
    for(const n of [s.issue,s.issueNumber])if(typeof n==='number'&&Number.isSafeInteger(n)&&n>0&&!t.issueNumbers.includes(n))t.issueNumbers.push(n)
    t.rev=t.rev===null?(s.rev??null):s.rev!==undefined?Math.max(t.rev,s.rev):t.rev
  }
  for(const row of input.taskIndex??[]){
    const t=ensureTask(row.key)
    if(row.name)mergeStringField(t.titles,[row.name])
  }
  for(const h of handoffs){
    const t=ensureTask(h.taskKey)
    mergeStringField(t.c2,h.acceptance.filter(a=>typeof a==='string'&&a.trim().length>0))
    mergeStringField(t.writeSet,h.writeSet.map(normalizeRepoPath))
  }
  for(const ni of input.nativeIssues??[]){
    const t=ensureTask(ni.taskKey)
    if(Number.isSafeInteger(ni.issue)&&ni.issue>0&&!t.issueNumbers.includes(ni.issue))t.issueNumbers.push(ni.issue)
  }
  for(const l of input.registeredLinks??[]){
    if(l.kind==='issue'&&Number.isSafeInteger(l.number)&&l.number>0){
      const t=normMap.get(taskKeyString(l.taskKey))
      if(t&&!t.issueNumbers.includes(l.number))t.issueNumbers.push(l.number)
    }
  }
  // Canonicalize merged NormTask fields so input order never leaks.
  for(const t of normMap.values()){
    t.titles.sort(cmpStr)
    t.c1.sort(cmpStr);t.c2.sort(cmpStr);t.c3.sort(cmpStr)
    t.writeSet=sortedUnique(t.writeSet)
    t.dependsOn=safeTaskKeyList(t.dependsOn)
    t.issueNumbers=[...new Set(t.issueNumbers)].sort((a,b)=>a-b)
  }

  const inScopeTaskMap=new Map<string,NormTask>()
  for(const [id,t] of normMap){
    if(t.taskKey.projectId!==scope.projectId||t.taskKey.versionId!==scope.versionId)continue
    if(scope.taskKey&&!sameTaskKey(t.taskKey,scope.taskKey))continue
    inScopeTaskMap.set(id,t)
  }
  const inScopeTasks=[...inScopeTaskMap.values()].sort((a,b)=>compareTaskKeys(a.taskKey,b.taskKey))
  const knownTarget=(k:TaskKey):boolean=>inScopeTaskMap.has(taskKeyString(k))

  // Registered links: explicit input + native issue bindings + task spec issue/pr numbers.
  type RegLink={taskKey:TaskKey,kind:'issue'|'pr',number:number,repository:string|null,multi:boolean}
  const regLinks:RegLink[]=[]
  for(const l of input.registeredLinks??[]){
    if(Number.isSafeInteger(l.number)&&l.number>0)regLinks.push({
      taskKey:l.taskKey,kind:l.kind,number:l.number,repository:l.repository?l.repository.toLowerCase():null,multi:l.multi===true,
    })
  }
  for(const ni of input.nativeIssues??[]){
    if(Number.isSafeInteger(ni.issue)&&ni.issue>0)regLinks.push({
      taskKey:ni.taskKey,kind:'issue',number:ni.issue,repository:ni.repository?ni.repository.toLowerCase():null,multi:false,
    })
  }
  for(const t of normMap.values()){
    for(const n of t.issueNumbers)regLinks.push({taskKey:t.taskKey,kind:'issue',number:n,repository:null,multi:false})
  }
  for(const s of input.tasks??[])for(const p of s.prNumbers??[]){
    if(Number.isSafeInteger(p)&&p>0)regLinks.push({taskKey:s.taskKey,kind:'pr',number:p,repository:null,multi:false})
  }

  const handoffById=new Map<string,Handoff>()
  for(const h of handoffs)if(!handoffById.has(h.handoffId))handoffById.set(h.handoffId,h)

  // ---- source matching -------------------------------------------------------------------------
  const matches:ProposalMatch[]=[]
  const matchDetails:MatchDetail[]=[]
  const conflicts:ProposalConflict[]=[]
  const conflictDetails:ConflictDetail[]=[]
  const unmatched:string[]=[]
  const candidateRecords:{sourceId:string,taskKey:TaskKey|null,title:string}[]=[]
  const linksIndex=new Map<string,Map<string,{taskKey:TaskKey,basis:MatchBasis,reasons:Set<string>}>>()

  const addMatchEntry=(sourceId:string,k:TaskKey,basis:MatchBasis,reasons:readonly string[])=>{
    const smap=linksIndex.get(sourceId)??new Map<string,{taskKey:TaskKey,basis:MatchBasis,reasons:Set<string>}>()
    const ks=taskKeyString(k)
    const cur=smap.get(ks)??{taskKey:{...k},basis,reasons:new Set<string>()}
    for(const r of reasons)cur.reasons.add(r)
    smap.set(ks,cur)
    linksIndex.set(sourceId,smap)
  }

  const suggestionsForTaskObs=(o:Observation,f:Record<string,unknown>|null):Map<string,{taskKey:TaskKey,codes:Set<string>}>=>{
    const out=new Map<string,{taskKey:TaskKey,codes:Set<string>}>()
    const paths=observationPaths(f,o)
    const titleRaw=f?(strOf(f.title)??strOf(f.messageSummary)):null
    const titleNorm=titleRaw?titleRaw.trim().toLowerCase().replace(/\s+/g,' '):''
    const proseText=[
      titleRaw??'',
      !f?o.changeSummary:'',
      f&&typeof f.text==='string'?f.text:'',
    ].join('\n').toLowerCase()
    for(const t of inScopeTasks){
      const codes=new Set<string>()
      if(t.writeSet.length>0&&paths.some(p=>writeSetMatchesPath(t.writeSet,p)))codes.add('PATH_OVERLAP')
      const titles=taskTitles(t)
      if(titleNorm.length>0&&titles.some(tt=>tt===titleNorm||(tt.length>=4&&titleNorm.includes(tt))))codes.add('TITLE_MATCH')
      for(const tId of [t.taskKey.taskId]){
        const esc=tId.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
        const re=new RegExp('(?:^|[^A-Za-z0-9_-])'+esc+'(?:$|[^A-Za-z0-9_-])','i')
        if(tId.length>=2&&re.test(proseText))codes.add('TEXT_TASK_ID_MENTION')
      }
      if(codes.size>0)out.set(taskKeyString(t.taskKey),{taskKey:{...t.taskKey},codes})
    }
    return out
  }

  for(const o of inScopeObs){
    const f=observationFactsOf(o)
    const obsRepo=observationRepository(o,f)
    const sLinks=new Set<string>(),sHandoff=new Set<string>(),sTaskKey=new Set<string>()
    const explicitKeyObjects=new Map<string,TaskKey>()
    const crossVersionKeys=new Map<string,TaskKey>(),crossScopeKeys=new Map<string,TaskKey>()
    const explicitReasons=new Map<string,Set<string>>()

    const noteExplicitKey=(k:TaskKey,bucket:Set<string>,reason:string)=>{
      if(k.projectId!==scope.projectId||k.versionId!==scope.versionId){
        if(k.projectId===scope.projectId)crossVersionKeys.set(taskKeyString(k),k)
        else crossScopeKeys.set(taskKeyString(k),k)
        return
      }
      const id=taskKeyString(k)
      bucket.add(id)
      if(!explicitKeyObjects.has(id))explicitKeyObjects.set(id,{...k})
      const rm=explicitReasons.get(id)??new Set<string>()
      rm.add(reason)
      explicitReasons.set(id,rm)
    }

    // Mechanism 1: explicitLinks from Host.
    for(const l of input.explicitLinks??[]){
      if(l.sourceId!==o.stableId&&!(o.sourceKind==='commit'&&typeof f?.sha==='string'&&l.sourceId===f.sha))continue
      noteExplicitKey(l.taskKey,sLinks,'Host 显式指定来源与任务键关联')
    }

    // Mechanism 2: handoff IDs from receipt facts / stableId / commit sourceSha bound by receipts.
    const handoffIds=new Set<string>()
    if(f&&typeof f.handoffId==='string'&&f.handoffId.trim())handoffIds.add(f.handoffId)
    if(o.sourceKind==='receipt'){
      for(const h of handoffs){
        if(o.stableId==='receipt:'+h.handoffId||o.stableId.startsWith('receipt:'+h.handoffId+':'))handoffIds.add(h.handoffId)
      }
    }
    for(const r of receipts){
      const hitHandoffId=(f&&typeof f.handoffId==='string'&&f.handoffId===r.handoffId)
        ||(o.sourceKind==='receipt'&&(o.stableId.includes('receipt:'+r.handoffId+':')||o.stableId===('receipt:'+r.handoffId)))
        ||(o.sourceKind==='commit'&&r.sourceSha!=null&&f?.sha===r.sourceSha)
      if(hitHandoffId)handoffIds.add(r.handoffId)
    }
    for(const hid of [...handoffIds].sort(cmpStr)){
      const h=handoffById.get(hid)
      if(!h)continue
      noteExplicitKey(h.taskKey,sHandoff,'显式回交 ID（handoffId）对应已知 Handoff 的任务键')
    }

    // Mechanism 3: explicit TaskKey(s) carried in source facts.
    if(f){
      const single=f.taskKey?parseKeySafe(f.taskKey):null
      if(single)noteExplicitKey(single,sTaskKey,'来源显式携带同域 TaskKey')
      for(const item of Array.isArray(f.taskKeys)?f.taskKeys:[]){
        const k=parseKeySafe(item)
        if(k)noteExplicitKey(k,sTaskKey,'来源显式携带同域 TaskKey 列表（一笔覆盖多项）')
      }
    }

    // Cross-version / cross-scope explicit TaskKeys always require human confirmation and never auto-match.
    if(crossVersionKeys.size>0){
      const candidates=safeTaskKeyList([...crossVersionKeys.values()])
      const extraInScope:TaskKey[]=[]
      for(const cvk of crossVersionKeys.values()){
        for(const it of inScopeTasks)if(it.taskKey.taskId===cvk.taskId)extraInScope.push(it.taskKey)
      }
      for(const s of [sLinks,sHandoff,sTaskKey])for(const id of s){
        const t=inScopeTaskMap.get(id);if(t)extraInScope.push(t.taskKey)
      }
      const all=safeTaskKeyList([...candidates,...extraInScope])
      const reason=CONFLICT_REASONS.CROSS_VERSION
      conflicts.push({sourceId:o.stableId,candidates:all,reason})
      conflictDetails.push({
        sourceId:o.stableId,candidates:all,reason,blocksAutoMapping:true,
        reasons:['来源显式引用了其他版本（跨版本）的任务键，跨版本映射必须由人确认，不写入本版本 matches'],
      })
      continue
    }
    if(crossScopeKeys.size>0){
      const all=safeTaskKeyList([...crossScopeKeys.values()])
      conflicts.push({sourceId:o.stableId,candidates:all,reason:CONFLICT_REASONS.CROSS_SCOPE})
      conflictDetails.push({
        sourceId:o.stableId,candidates:all,reason:CONFLICT_REASONS.CROSS_SCOPE,blocksAutoMapping:true,
        reasons:['来源显式任务键不属于当前 project/version 范围，跨域来源不自动并入'],
      })
      continue
    }

    const nonEmptyExplicit=[sLinks,sHandoff,sTaskKey].filter(s=>s.size>0)
    if(nonEmptyExplicit.length>0){
      // Consensus across explicit mechanisms: every explicit mechanism must agree (non-empty intersection).
      let common=[...nonEmptyExplicit[0]!]
      for(const s of nonEmptyExplicit.slice(1))common=common.filter(id=>s.has(id))
      const legalCommonKeys=common
        .map(id=>explicitKeyObjects.get(id))
        .filter((k):k is TaskKey=>k!==undefined&&knownTarget(k))
        .sort(compareTaskKeys)

      if(legalCommonKeys.length>0){
        if(legalCommonKeys.length<common.length)extraGaps.add('EXPLICIT_UNKNOWN_TARGET_SKIPPED')
        for(const k of legalCommonKeys){
          const id=taskKeyString(k)
          const rs=explicitReasons.get(id)??new Set<string>()
          addMatchEntry(o.stableId,k,'EXPLICIT',rs.size>0?[...rs]:['显式回交 ID / 同域 TaskKey 优先匹配'])
        }
        continue
      }

      // Empty consensus (disjoint explicit claims) or consensus only on unknown targets -> human conflict.
      const uniq=safeTaskKeyList([...explicitKeyObjects.values()])
      if(uniq.length===0){
        extraGaps.add('EXPLICIT_TARGET_UNRESOLVED')
        unmatched.push(o.stableId)
        continue
      }
      const allKnown=uniq.every(k=>normMap.has(taskKeyString(k)))
      const reason=common.length===0?CONFLICT_REASONS.EXPLICIT_CONFLICT
        :allKnown?CONFLICT_REASONS.EXPLICIT_CONFLICT:CONFLICT_REASONS.UNKNOWN_TARGET
      conflicts.push({sourceId:o.stableId,candidates:uniq,reason})
      conflictDetails.push({
        sourceId:o.stableId,candidates:uniq,reason,blocksAutoMapping:true,
        reasons:[reason===CONFLICT_REASONS.EXPLICIT_CONFLICT
          ?'多个显式机制给出了互不相交的任务键目标，无法自动裁决，需人工确认'
          :'显式目标不是当前计划中已知任务，不能自动创建冻结节点，需人工映射到合法目标'],
      })
      continue
    }

    // Attempt commit outputs (host-recorded attempt provenance): EXPLICIT provenance link.
    const attemptTargets=new Map<string,TaskKey>()
    if(o.sourceKind==='commit'&&f&&typeof f.sha==='string'){
      for(const a of input.attempts??[]){
        if(a.target.kind!=='TASK')continue
        const k=a.target.key
        const hasCommit=a.outputs.some(out=>out.kind==='commit'&&out.commit===f.sha)
        if(hasCommit&&k.projectId===scope.projectId&&k.versionId===scope.versionId)attemptTargets.set(taskKeyString(k),k)
      }
    }
    if(attemptTargets.size>0){
      for(const k of safeTaskKeyList([...attemptTargets.values()])){
        if(knownTarget(k))addMatchEntry(o.stableId,k,'EXPLICIT',['任务真实 Attempt 的 commit 输出记录绑定该提交'])
      }
      continue
    }

    // Registered Issue/PR links (validated against known in-scope tasks).
    if(o.sourceKind==='issue'||o.sourceKind==='pr'){
      const kind=o.sourceKind
      const number=f?numOf(f.number):null
      const crossReg=new Map<string,TaskKey>()
      const byTask=new Map<string,{taskKey:TaskKey,multi:boolean}>()
      if(number!==null){
        for(const l of regLinks){
          if(l.kind!==kind||l.number!==number)continue
          if(l.repository!==null&&obsRepo!==null&&l.repository!==obsRepo)continue
          if(l.taskKey.projectId!==scope.projectId||l.taskKey.versionId!==scope.versionId){
            crossReg.set(taskKeyString(l.taskKey),l.taskKey)
            continue
          }
          if(!knownTarget(l.taskKey))continue
          const id=taskKeyString(l.taskKey)
          const cur=byTask.get(id)
          byTask.set(id,{taskKey:l.taskKey,multi:(cur?cur.multi:true)&&l.multi})
        }
      }
      if(crossReg.size>0&&byTask.size===0){
        const all=safeTaskKeyList([...crossReg.values()])
        conflicts.push({sourceId:o.stableId,candidates:all,reason:CONFLICT_REASONS.CROSS_VERSION})
        conflictDetails.push({
          sourceId:o.stableId,candidates:all,reason:CONFLICT_REASONS.CROSS_VERSION,blocksAutoMapping:true,
          reasons:['已登记关联指向其他版本任务，需人工确认版本归属'],
        })
        continue
      }
      if(byTask.size===1){
        const only=[...byTask.values()][0]!.taskKey
        addMatchEntry(o.stableId,only,'REGISTERED',['已登记 Issue/PR 关联经仓库、版本与目标校验唯一匹配'])
        continue
      }
      if(byTask.size>1){
        const entries=[...byTask.values()].sort((a,b)=>compareTaskKeys(a.taskKey,b.taskKey))
        if(entries.every(e=>e.multi)){
          for(const e of entries)addMatchEntry(o.stableId,e.taskKey,'REGISTERED',['已登记多对多关联显式声明共享该资源'])
          continue
        }
        const all=entries.map(e=>e.taskKey)
        conflicts.push({sourceId:o.stableId,candidates:all,reason:CONFLICT_REASONS.REGISTERED})
        conflictDetails.push({
          sourceId:o.stableId,candidates:all,reason:CONFLICT_REASONS.REGISTERED,blocksAutoMapping:true,
          reasons:['同一 Issue/PR 被登记到多个候选任务且未声明共享，属于多解冲突，必须由人确认'],
        })
        continue
      }
    }

    // Suggestions: path/title/text only -> SUGGESTED; multi-identity suggestions require human confirmation.
    const sug=suggestionsForTaskObs(o,f)
    if(sug.size===0){
      unmatched.push(o.stableId)
      candidateRecords.push({sourceId:o.stableId,taskKey:null,title:safeCandidateTitle(o,f)})
      continue
    }
    const entries=[...sug.values()].sort((a,b)=>compareTaskKeys(a.taskKey,b.taskKey))
    const nonPathEntries=entries.filter(e=>e.codes.has('TITLE_MATCH')||e.codes.has('TEXT_TASK_ID_MENTION'))
    if(entries.length===1||(nonPathEntries.length===0)){
      for(const e of entries)addMatchEntry(o.stableId,e.taskKey,'SUGGESTED',[
        [...e.codes].includes('PATH_OVERLAP')&&e.codes.size===1?'写集路径与变更路径重叠，仅为建议关联，需人工确认'
          :'标题/文本相似仅为建议关联，需人工确认后才可作为任务关联',
      ])
      continue
    }
    const normTitles=entries.map(e=>{
      const nt=inScopeTaskMap.get(taskKeyString(e.taskKey))
      return nt?taskTitles(nt):[]
    })
    const firstTitles=normTitles[0]??[]
    const allSameTitle=firstTitles.length>0&&normTitles.every(ts=>ts.some(t=>firstTitles.includes(t)))
    const reason=allSameTitle?CONFLICT_REASONS.SAME_TITLE:CONFLICT_REASONS.SUGGESTED
    const all=entries.map(e=>e.taskKey)
    conflicts.push({sourceId:o.stableId,candidates:all,reason})
    conflictDetails.push({
      sourceId:o.stableId,candidates:all,reason,blocksAutoMapping:true,
      reasons:[allSameTitle
        ?'多个任务同名，路径/标题/文本提示指向多个同名候选，不能自动选择，需人工确认'
        :'标题/文本/路径提示同时命中多个候选任务（多解），需人工确认唯一或多对多目标'],
    })
  }

  function safeCandidateTitle(o:Observation,f:Record<string,unknown>|null):string{
    return candidateTitleFor(o,f)
  }

  // Materialize Proposal matches deterministically from linksIndex.
  for(const [sourceId,smap] of [...linksIndex.entries()].sort((a,b)=>cmpStr(a[0],b[0]))){
    const entries=[...smap.values()].sort((a,b)=>compareTaskKeys(a.taskKey,b.taskKey)||cmpStr(a.basis,b.basis))
    for(const e of entries){
      matches.push({sourceId:sourceId as Id,taskKey:{...e.taskKey},basis:e.basis})
      matchDetails.push({
        sourceId,taskKey:{...e.taskKey},basis:e.basis,requiresConfirmation:true,autoApplicable:false,
        reasons:[...e.reasons].sort(cmpStr),
      })
    }
  }
  matches.sort((a,b)=>cmpStr(a.sourceId,b.sourceId)||compareTaskKeys(a.taskKey,b.taskKey)||cmpStr(a.basis,b.basis))
  matchDetails.sort((a,b)=>cmpStr(a.sourceId,b.sourceId)||compareTaskKeys(a.taskKey,b.taskKey)||cmpStr(a.basis,b.basis))

  // Partition guarantee: each in-scope observation is matched, conflicted, or unmatched exactly once.
  const conflictIds=new Set(conflicts.map(c=>c.sourceId))
  const matchedIds=new Set(matches.map(m=>m.sourceId))
  unmatched.splice(0,unmatched.length,...sortedUnique(inScopeObs.map(o=>o.stableId).filter(id=>!conflictIds.has(id)&&!matchedIds.has(id))))
  for(const u of unmatched)if(!candidateRecords.some(c=>c.sourceId===u)){
    const o=inScopeObs.find(x=>x.stableId===u)!
    candidateRecords.push({sourceId:u,taskKey:null,title:safeCandidateTitle(o,observationFactsOf(o))})
  }
  conflicts.sort((a,b)=>cmpStr(a.sourceId,b.sourceId)||cmpStr(a.reason,b.reason))
  conflictDetails.sort((a,b)=>cmpStr(a.sourceId,b.sourceId)||cmpStr(a.reason,b.reason))

  // ---- impact & affected scope -----------------------------------------------------------------
  const prevObsMap=new Map<string,Observation>()
  for(const o of [...(input.previousObservations??[])].sort((a,b)=>cmpStr(a.stableId,b.stableId)||cmpStr(a.digest,b.digest)))
    prevObsMap.set(o.stableId,o)
  const changedSourceIdSet=new Set<string>(input.changedSourceIds??[])
  if(input.previousObservations){
    for(const o of inScopeObs){
      const prev=prevObsMap.get(o.stableId)
      if(!prev||prev.digest!==o.digest)changedSourceIdSet.add(o.stableId)
    }
  }
  const externalUpdatedTaskIds=new Map<string,TaskKey>()
  for(const o of inScopeObs){
    if(!changedSourceIdSet.has(o.stableId))continue
    if(o.sourceKind!=='issue'&&o.sourceKind!=='pr'&&o.sourceKind!=='comment'&&o.sourceKind!=='receipt')continue
    for(const k of relatedTaskKeysForObservation(o))externalUpdatedTaskIds.set(taskKeyString(k),k)
  }

  const impactTasks:ImpactTaskNode[]=inScopeTasks.map(t=>({
    taskKey:t.taskKey,writeSet:t.writeSet,dependsOn:t.dependsOn,
    criteria:criteriaForTask(t).map(c=>c.criterionId),
    ...(t.rev!==null?{rev:t.rev}:{}),
  }))
  const prevSpecs:readonly ContinuityTaskSpec[]|undefined=input.previousTasks
    ??(input.previousGraphs?input.previousGraphs.flatMap(g=>g.nodes.map(n=>({
      taskKey:n.key,criteria:n.criteria,expected:n.expected,writeSet:n.executor.writeSet,dependsOn:n.dependsOn,rev:n.rev,
    }))):undefined)
  const previousImpactTasks:ImpactTaskNode[]|undefined=prevSpecs?prevSpecs
    .filter(s=>s.taskKey.projectId===scope.projectId&&s.taskKey.versionId===scope.versionId)
    .map(s=>({
      taskKey:s.taskKey,writeSet:s.writeSet??[],dependsOn:s.dependsOn??[],
      criteria:criterionIds(s.criteria).length>0?criterionIds(s.criteria):criterionIds(s.acceptance),
      ...(s.rev!==undefined?{rev:s.rev}:{}),
    })):undefined

  const prevAnchor=input.previousAnchor??input.previousSnapshot?.anchor??null
  const headShaForImpact=input.sourceRead?.headSha??anchor.headSha
  const treeShaForImpact=input.sourceRead?.treeSha??anchor.treeSha
  const changedPathsSet=new Set<string>((input.changedPaths??[]).map(p=>normalizeRepoPath(p)))
  const dirtyPathsSet=new Set<string>()
  // Delta paths from C02 githubRef and worktree committedDelta, plus dirty worktree paths, kept distinct.
  for(const o of inScopeObs){
    if(o.sourceKind!=='githubRef'&&o.sourceKind!=='worktree')continue
    const f=observationFactsOf(o)
    if(!f)continue
    if(o.sourceKind==='githubRef')for(const p of strArr(f.changedFiles))changedPathsSet.add(normalizeRepoPath(p))
    if(isObj(f.committedDelta))for(const p of strArr(f.committedDelta.paths))changedPathsSet.add(normalizeRepoPath(p))
    if(f.dirty===true){
      if(typeof f.path==='string'&&f.path)dirtyPathsSet.add(normalizeRepoPath(f.path))
      for(const key of ['staged','unstaged','untracked'])for(const p of strArr(f[key]))dirtyPathsSet.add(normalizeRepoPath(p))
    }
  }

  const impact=computeContinuityImpact({
    scope,
    previousHeadSha:prevAnchor?.headSha??input.sourceRead?.baseSha??null,
    currentHeadSha:headShaForImpact,
    previousTreeSha:prevAnchor?.treeSha??null,
    currentTreeSha:treeShaForImpact,
    changedPaths:sortedUnique([...changedPathsSet]),
    dirtyPaths:sortedUnique([...dirtyPathsSet]),
    pathsComplete:input.pathsComplete??!coverage.truncated,
    planChanged:planDigest!==anchor.planDigest||(input.previousPlanDigest!=null&&input.previousPlanDigest!==planDigest),
    tasks:impactTasks,
    ...(previousImpactTasks?{previousTasks:previousImpactTasks}:{}),
    beforeGraphs:input.previousGraphs??[],
    afterGraphs:input.graphs??[],
    sourceAffectedTaskKeys:[...externalUpdatedTaskIds.values()],
    mappingFrozen,
  })
  const affectedIds=new Set(impact.affectedTaskKeys.map(taskKeyString))

  function relatedTaskKeysForObservation(o:Observation):TaskKey[]{
    const out:TaskKey[]=[]
    for(const m of matches)if(m.sourceId===o.stableId)out.push(m.taskKey)
    const f=observationFactsOf(o)
    if(o.sourceKind==='comment'&&f){
      const issueN=numOf(f.issueNumber)
      if(issueN!==null){
        for(const t of inScopeTasks)if(t.issueNumbers.includes(issueN))out.push(t.taskKey)
      }
    }
    return safeTaskKeyList(out)
  }

  // ---- per-task criteria, evidence, execution --------------------------------------------------
  const prevTaskById=new Map<string,SnapshotTask>()
  if(input.previousSnapshot){
    for(const st of input.previousSnapshot.tasks){
      if(st.taskKey.projectId===scope.projectId&&st.taskKey.versionId===scope.versionId)prevTaskById.set(taskKeyString(st.taskKey),st)
    }
  }

  // Valid experiences per task (context only, never evidence).
  const experiencesByTask=new Map<string,Experience[]>()
  for(const e of validExperiences){
    const id=taskKeyString(e.task)
    const arr=experiencesByTask.get(id)??[]
    arr.push(e)
    experiencesByTask.set(id,arr)
  }

  const attemptsByTask=new Map<string,Attempt[]>()
  for(const a of input.attempts??[]){
    if(a.target.kind!=='TASK')continue
    const id=taskKeyString(a.target.key)
    const arr=attemptsByTask.get(id)??[]
    arr.push(a)
    attemptsByTask.set(id,arr)
  }

  const taskRowById=new Map<string,TaskIndexTaskEntry>()
  for(const r of input.taskIndex??[]){
    const id=taskKeyString(r.key)
    if(!taskRowById.has(id))taskRowById.set(id,r)
  }

  const qualityByTask=new Map<string,QualityEvidenceInput[]>()
  for(const q of input.qualityChecks??[]){
    const id=taskKeyString(q.taskKey)
    const arr=qualityByTask.get(id)??[]
    arr.push(q)
    qualityByTask.set(id,arr)
  }

  function criteriaForTask(t:NormTask):NormCriterion[]{
    const ids=t.c1.length>0?t.c1:t.c2.length>0?t.c2:t.c3
    return sortedUnique(ids).map(criterionId=>({criterionId,text:criterionId}))
  }

  const tasks:TaskAssessment[]=[]
  const planMismatch=planDigest!==anchor.planDigest

  for(const t of inScopeTasks){
    const id=taskKeyString(t.taskKey)
    const criteriaDefs=criteriaForTask(t)
    const prevTask=prevTaskById.get(id)??null
    const affected=affectedIds.has(id)
    const detail=impact.details.find(d=>sameTaskKey(d.taskKey,t.taskKey))
    const dirtyImpacted=detail?.codes.includes('DIRTY_PATH_OVERLAP')===true
      ||t.writeSet.length>0&&impact.dirtyPaths.some(p=>writeSetMatchesPath(t.writeSet,p))

    const codes=new Set<string>()
    const reasons:string[]=[]
    if(detail&&detail.codes.length>0){
      if(affected)reasons.push('相关输入（路径、计划或外部来源）发生变化，任务及其依赖链待复核')
    }

    // Matched sources per task.
    const candidateSources:string[]=[],confirmedSources:string[]=[],suggestedSources:string[]=[]
    const basisRank=(b:MatchBasis)=>b==='EXPLICIT'?3:b==='REGISTERED'?2:1
    const bestBasisBySource=new Map<string,MatchBasis>()
    for(const m of matches){
      if(!sameTaskKey(m.taskKey,t.taskKey))continue
      candidateSources.push(m.sourceId)
      const prevB=bestBasisBySource.get(m.sourceId)
      if(!prevB||basisRank(m.basis)>basisRank(prevB))bestBasisBySource.set(m.sourceId,m.basis)
    }
    for(const [sid,b] of bestBasisBySource){
      if(b==='SUGGESTED')suggestedSources.push(sid)
      else confirmedSources.push(sid)
    }
    if(suggestedSources.length>0){
      codes.add('SUGGESTED_MATCH_NOT_COMPLETION_PROOF')
      reasons.push('仅路径/标题/文本建议关联的来源未经人工确认，不作为实现或完成证明')
    }

    // Confirmed observation signals (never from SUGGESTED-only matches or conflicted sources).
    const confirmedObs=inScopeObs.filter(o=>confirmedSources.includes(o.stableId))
    let hasCodeObsSignal=false,closedIssueSignal=false,commentSignal=false,mergedPrSignal=false,draftPrSignal=false,openPrSignal=false
    for(const o of confirmedObs){
      const f=observationFactsOf(o)
      if(o.sourceKind==='commit')hasCodeObsSignal=true
      if(o.sourceKind==='issue'&&f?.state==='closed'){closedIssueSignal=true;codes.add('ISSUE_CLOSED_NOT_PROOF')}
      if(o.sourceKind==='comment'){commentSignal=true;codes.add('COMMENT_NOT_PROOF')}
      if(o.sourceKind==='pr'&&f){
        if(f.draft===true){draftPrSignal=true;codes.add('DRAFT_PR_NOT_MERGED_PROOF')}
        else if(f.mergedAt!=null||(typeof f.mergeCommitSha==='string'&&f.mergeCommitSha))mergedPrSignal=true
        else openPrSignal=true
      }
      if(mergedPrSignal)codes.add('PR_MERGED_NOT_PROOF')
    }
    // Comments on task's registered/native issues are contextual claims, never independent proof.
    for(const o of inScopeObs){
      if(o.sourceKind!=='comment'||confirmedSources.includes(o.stableId))continue
      const f=observationFactsOf(o)
      const issueN=f?numOf(f.issueNumber):null
      if(issueN!==null&&t.issueNumbers.includes(issueN)){commentSignal=true;codes.add('COMMENT_NOT_PROOF')}
    }
    if(mergedPrSignal)reasons.push('PR 合并不代表验收完成，仍需当前候选的独立验证证据')
    if(closedIssueSignal)reasons.push('Issue 关闭只是外部状态/声明信号，不能独立证明任务完成')
    if(commentSignal)reasons.push('评论内容作为数据处理，不能独立证明完成')
    if(draftPrSignal)reasons.push('草稿 PR 未合并，不计入已集成实现证据')

    // Evidence bound to this task.
    const taskEvidence=evidenceList.filter(e=>sameTaskKey(e.taskKey,t.taskKey))
    const allCriterionIds=new Set(criteriaDefs.map(c=>c.criterionId))
    const unlisted=taskEvidence.filter(e=>!allCriterionIds.has(e.criterionId)&&!criteriaDefs.some(c=>c.text===e.criterionId))
    if(unlisted.length>0){codes.add('EVIDENCE_FOR_UNLISTED_CRITERION');reasons.push('部分证据的 criterionId 不在当前验收条件清单内，不用于满足条件')}

    // Handoff Receipts are submitter reports; incomplete -> pending verification.
    const handoffIdsForTask=new Set(handoffs.filter(h=>sameTaskKey(h.taskKey,t.taskKey)).map(h=>h.handoffId))
    const taskReceipts=receipts.filter(r=>handoffIdsForTask.has(r.handoffId))
    const receiptClaimPassIds=new Set<string>()
    const receiptClaimFailIds=new Set<string>()
    let receiptOpenItems=false
    for(const r of taskReceipts){
      if(receiptDisposition(r)==='PENDING_VERIFICATION'){
        codes.add('INCOMPLETE_RECEIPT_PENDING_VERIFICATION')
        reasons.push(`回交回执 ${r.handoffId}/${r.attemptId} 不完整（缺提交/树或检查项），转待核实`)
      }else{
        codes.add('HANDOFF_RECEIPT_NOT_VERIFIER_PROOF')
        const boundCurrent=r.sourceSha===candidate.commit&&r.treeSha===candidate.tree
        if(boundCurrent){
          for(const chk of r.checks){
            if(chk.result==='PASS')receiptClaimPassIds.add(chk.id)
            if(chk.result==='FAIL')receiptClaimFailIds.add(chk.id)
          }
          if(r.openItems.length>0)receiptOpenItems=true
        }
      }
    }
    if(receiptOpenItems){codes.add('OPEN_ITEMS_BLOCK_VERIFIED');reasons.push('回交回执仍有未决 openItems，不能判定全部完成')}

    // Execution summary from real attempts or TaskIndex rows (separate dimension).
    const tAttemptsRaw=(attemptsByTask.get(id)??[]).slice().sort((a,b)=>a.attemptNo-b.attemptNo||cmpStr(a.startedAt,b.startedAt)||cmpStr(a.attemptId,b.attemptId))
    const tAttempts:Attempt[]=[]
    const seenAttemptIds=new Set<string>()
    for(const a of tAttemptsRaw){if(!seenAttemptIds.has(a.attemptId)){seenAttemptIds.add(a.attemptId);tAttempts.push(a)}}
    const row=taskRowById.get(id)
    let execStatus:TaskExecutionSummary['status']='NO_RUN'
    let currentAttemptId:string|null=null
    let exitCode:number|null=null
    let attemptCount=0
    if(tAttempts.length>0){
      const cur=tAttempts.reduce((best,a)=>
        Date.parse(a.startedAt)>=Date.parse(best.startedAt)&&a.attemptNo>=best.attemptNo?a:best,tAttempts[0]!)
      attemptCount=tAttempts.length
      currentAttemptId=cur.attemptId
      exitCode=cur.exitCode
      execStatus=cur.endedAt===undefined||cur.exitCode===null?'RUNNING':cur.exitCode===0?'SUCCEEDED':'FAILED'
    }else if(row){
      attemptCount=row.attempts??0
      const st=row.status
      execStatus=st==='REQUESTED'||st==='RUNNING'||st==='SUCCEEDED'||st==='FAILED'?st:'UNKNOWN'
      exitCode=execStatus==='SUCCEEDED'?0:null
    }
    const execution:TaskExecutionSummary={status:execStatus,attemptCount,currentAttemptId,exitCode,verifiedByRun:false}
    const attemptImplSignal=tAttempts.some(a=>a.endedAt!==undefined&&(a.exitCode===0||a.outputs.some(o=>o.kind==='commit'&&o.commit===candidate.commit)))
      ||(!tAttempts.length&&execStatus==='SUCCEEDED')

    // Quality classifyEvidence verdicts for this task (existing public quality contract).
    const qualityPassCriteria=new Set<string>()
    const qualityFailCriteria=new Set<string>()
    const qualityBackingIds:string[]=[]
    let qualityConflict=false
    const qChecks=(qualityByTask.get(id)??[]).slice().sort((a,b)=>cmpStr(digest(a.required),digest(b.required)))
    for(const q of qChecks){
      const res=classifyEvidence(q.required,q.observations)
      if(!res.ok){codes.add('QUALITY_INPUT_INVALID');continue}
      const v=res.value
      if(v.candidate.commit!==candidate.commit||v.candidate.tree!==candidate.tree){
        codes.add('QUALITY_VERDICT_STALE_CANDIDATE')
        continue
      }
      const passAll=v.outcome==='PASS'&&v.blocking.gaps.length===0&&v.blocking.states.length===0&&v.matrix.length>0&&v.matrix.every(r=>r.state==='PASS')
      const failObligations=new Set([...v.failures.map(f=>f.obligation),...v.matrix.filter(r=>r.state==='FAIL').map(r=>r.obligation)])
      for(const ob of failObligations)qualityFailCriteria.add(ob)
      if(v.conflicts.length>0)qualityConflict=true
      if(passAll){
        const qObs=q.observations as {held?:unknown}
        const held=Array.isArray(qObs?.held)?qObs.held:[]
        for(const row of v.matrix)qualityPassCriteria.add(row.obligation)
        for(const item of held){
          if(isObj(item)&&item.outcome==='PASS'&&item.selfReported===false&&typeof item.id==='string'&&strOf(item.id))
            qualityBackingIds.push(item.id)
        }
        codes.add('QUALITY_VERDICT_PASS_APPLIED')
      }
    }

    // Criterion-level judgement with failure override.
    const criteria:CriterionAssessment[]=[]
    for(const cd of criteriaDefs){
      const base=classifyCriterionEvidence(cd,taskEvidence,candidate)
      const qFail=qualityFailCriteria.has(cd.criterionId)
      const qPass=qualityPassCriteria.has(cd.criterionId)
      const claimPassExtra=receiptClaimPassIds.has(cd.criterionId)||receiptClaimPassIds.has(cd.text)
      const claimFailExtra=receiptClaimFailIds.has(cd.criterionId)||receiptClaimFailIds.has(cd.text)
      const currentFail=base.currentFail||qFail||claimFailExtra
      const currentPass=(base.currentPass||qPass)&&!currentFail
      const claimedPass=!currentPass&&!currentFail&&(base.claimedPass||claimPassExtra)
      const staleVerified=!currentPass&&!currentFail&&base.staleVerified
      const state:CriterionState=currentFail?'FAILED_CURRENT':currentPass?'VERIFIED_CURRENT'
        :claimedPass?'CLAIMED_CURRENT':staleVerified?'VERIFIED_RETAINED':'NOT_RUN'
      const evidenceIds=sortedUnique([
        ...base.evidenceIds,
        ...(qPass||qFail?qualityBackingIds:[]),
      ])
      const reasonsC=[...base.reasons]
      if(qPass&&!currentFail)reasonsC.push('既有 classifyEvidence 独立验收合同给出当前候选 PASS 判定')
      if(qFail)reasonsC.push('既有 classifyEvidence 判定存在失败项，失败覆盖通过')
      if(claimPassExtra&&!currentFail)reasonsC.push('回交回执检查声明通过，仍需独立验证者回执')
      criteria.push({criterionId:cd.criterionId,state,currentPass,claimedPass,currentFail,staleVerified,evidenceIds,reasons:sortedUnique(reasonsC)})
    }

    const curPassCount=criteria.filter(c=>c.currentPass).length
    const curFailCount=criteria.filter(c=>c.currentFail).length
    const retainedCount=criteria.filter(c=>c.staleVerified).length
    const claimCount=criteria.filter(c=>c.claimedPass).length
    const hasReceiptConflict=criteria.some(c=>{
      const mine=taskEvidence.filter(e=>e.criterionId===c.criterionId)
      return mine.some(e=>e.kind==='RECEIPT'&&e.result==='PASS'&&isIndependentPassEvidence(e,candidate))
        &&mine.some(e=>e.kind==='RECEIPT'&&e.result==='FAIL'&&e.sourceSha===candidate.commit&&e.treeSha===candidate.tree)
    })||qualityConflict

    if(criteriaDefs.length===0)extraGaps.add('NO_ACCEPTANCE_CRITERIA')

    const taskConflict=conflicts.some(c=>c.candidates.some(k=>sameTaskKey(k,t.taskKey)))
    const coverageComplete=coverage.status==='complete'&&coverage.invisible.length===0
    const currentVerifiedStrict=criteriaDefs.length>0
      &&criteria.every(c=>c.currentPass)
      &&curFailCount===0
      &&!hasReceiptConflict
      &&coverageComplete
      &&!mappingFrozen
      &&!planMismatch
      &&!dirtyImpacted
      &&!receiptOpenItems
      &&!taskConflict

    const carriedVerified=prevTask!==null&&prevTask.progress==='VERIFIED'
      &&!affected&&!dirtyImpacted&&coverageComplete&&!mappingFrozen&&!planMismatch&&!hasReceiptConflict&&!receiptOpenItems&&!taskConflict

    let progress:WorkProgress
    let reconciliation:ReconciliationStatus
    let independentSource:IndependentVerification['source']='NONE'

    if(currentVerifiedStrict){
      progress='VERIFIED'
      reconciliation='CURRENT'
      independentSource=criteriaDefs.some(cd=>qualityPassCriteria.has(cd.criterionId))?'QUALITY_VERDICT':'VERIFIER_RECEIPTS'
      codes.add('ALL_CRITERIA_VERIFIED_CURRENT')
      reasons.push('全部要求条件均有当前候选的独立通过证据且核对完整，工作进度为 VERIFIED（仍非执行授权）')
    }else if(carriedVerified){
      progress='VERIFIED'
      reconciliation='CURRENT'
      codes.add('CARRIED_VERIFIED_UNRELATED_DELTA')
      reasons.push('变更未触及本任务写集、计划及外部关联来源（如无影响文档提交），按 L2 保留已核实结果并重算输入一致性')
    }else{
      if(curPassCount>0){
        progress='PARTIAL'
        if(curPassCount<criteriaDefs.length)codes.add('PARTIAL_CURRENT_VERIFIER_PASS')
        else codes.add('ALL_PASS_BLOCKED_BY_RECONCILIATION')
      }else if(curFailCount>0){
        progress='IMPLEMENTED'
        if(taskEvidence.some(e=>e.kind==='RECEIPT'&&e.result==='FAIL')){
          codes.add('RECEIPT_FAILURE_OVERRIDES')
          reasons.push('当前验证者失败回执覆盖既有通过/声明结果，任务保持未验收通过')
        }
      }else if(retainedCount>0){
        progress='PARTIAL'
        codes.add('RETAINED_PREVIOUS_VERIFIED_PARTIAL')
        reasons.push('已核实条件跨次保留，但对当前候选仍需复核')
      }else if(hasCodeObsSignal||mergedPrSignal||attemptImplSignal||taskReceipts.some(r=>receiptDisposition(r)==='READY'&&r.sourceSha===candidate.commit)){
        progress='IMPLEMENTED'
        reasons.push('存在已关联候选实现/提交信号，但尚无全部条件的独立通过证据')
      }else if(claimCount>0||closedIssueSignal||commentSignal||openPrSignal){
        progress='CLAIMED_ONLY'
        if(claimCount>0)codes.add('CLAIM_ONLY_NO_VERIFIER_RECEIPT')
        reasons.push('当前仅有提交人/外部声明信号，无独立验证通过证据')
      }else{
        progress='UNKNOWN'
      }

      if(hasReceiptConflict){
        reconciliation='CONFLICT'
        codes.add('VERIFIER_RECEIPT_CONFLICT')
        reasons.push('同一当前候选上同时存在验证者 PASS 与 FAIL 回执（或验收判定冲突），证据冲突需人工核对')
      }else if(taskConflict){
        reconciliation='CONFLICT'
        reasons.push('任务出现在未解决的来源映射冲突候选中，映射核对未完成')
      }else if(!coverageComplete){
        reconciliation='INCOMPLETE'
        codes.add('COVERAGE_INCOMPLETE_BLOCKS_VERIFIED')
        reasons.push('来源覆盖不完整或存在不可见资源，不能把缺项当作不存在，核对状态为 INCOMPLETE')
      }else if(mappingFrozen){
        reconciliation='STALE'
        codes.add('MAPPING_FROZEN_BASELINE_RETAINED')
        reasons.push('分叉/强推/引用消失冻结自动映射并保留旧基线，需重新选择基线')
      }else if(planMismatch){
        reconciliation='STALE'
        codes.add('PLAN_DIGEST_CHANGED_REVIEW')
        reasons.push('计划摘要与锚点计划不一致，需按计划漂移复核')
      }else if(affected||dirtyImpacted){
        reconciliation='STALE'
        codes.add('STALE_RELEVANT_INPUT_CHANGE')
        reasons.push('相关代码/计划/外部输入变化影响本任务，核对状态转为 STALE 待复核（已核实证据仍保留）')
      }else{
        reconciliation='CURRENT'
      }
    }

    // Coverage incomplete always blocks VERIFIED even if carried flag missed it.
    if(!coverageComplete&&progress==='VERIFIED'){
      progress=prevTask&&prevTask.progress==='PARTIAL'?'PARTIAL':'IMPLEMENTED'
      reconciliation='INCOMPLETE'
      codes.add('COVERAGE_INCOMPLETE_BLOCKS_VERIFIED')
    }
    if(dirtyImpacted&&reconciliation==='CURRENT'&&!carriedVerified){
      reasons.push('工作区存在本任务写集内的未提交改动，候选提交尚未封存这些改动')
    }
    if(execStatus==='SUCCEEDED'&&progress!=='VERIFIED'){
      codes.add('EXECUTION_RUN_SUCCESS_NOT_VERIFICATION')
      reasons.push('执行尝试成功结束仅说明运行完成，不构成独立验收或执行授权')
    }
    if((experiencesByTask.get(id)??[]).some(e=>e.outcome==='failed')){
      codes.add('PRIOR_ATTEMPT_EXPERIENCE_FAILED')
      reasons.push('经验日志中存在失败尝试记录，仅作上下文提示，不作为当前证据')
    }

    const evidenceIds=sortedUnique([
      ...taskEvidence.map(e=>e.evidenceId),
      ...qualityBackingIds,
      ...(carriedVerified&&prevTask?prevTask.evidenceIds:[]),
    ])
    // VERIFIED via carry-forward may combine prior ids and current criterion ids; if still empty (should not for VERIFIED strict) guard below.
    const sortedCodes=[...codes].sort(cmpStr)
    const sortedReasons=sortedUnique(reasons)
    tasks.push({
      taskKey:{...t.taskKey},progress,reconciliation,evidenceIds,
      criteria,
      reasons:sortedReasons,
      codes:sortedCodes,
      execution,
      independentVerification:{
        passed:currentVerifiedStrict,commit:candidate.commit,tree:candidate.tree,source:independentSource,
        authorized:false,runnable:false,
      },
      candidateSourceIds:sortedUnique(candidateSources),
      confirmedSourceIds:sortedUnique(confirmedSources),
      suggestedSourceIds:sortedUnique(suggestedSources),
      affected,
      autoApplicable:false,
    })
  }

  // Guarantee SnapshotTask contract: VERIFIED must carry non-empty evidenceIds; progress enums valid.
  for(const t of tasks){
    if(t.progress==='VERIFIED'&&t.evidenceIds.length===0){
      // Strictly verified tasks always have criterion/quality evidence; fail-safe demote if caller violated invariant.
      t.progress='PARTIAL'
      t.reconciliation='INCOMPLETE'
      t.codes=sortedUnique([...t.codes,'VERIFIED_EVIDENCE_ID_INVARIANT_GUARD'])
      t.independentVerification={...t.independentVerification,passed:false,source:'NONE'}
    }
  }

  const sourceReadGapCodes=[...extraGaps].filter(g=>
    g==='DUPLICATE_SOURCE_OBSERVATIONS'||g==='SOURCE_HEAD_UNAVAILABLE'||g.includes('SOURCE_READ_FAILED'))
  const hasSourceReadGap=!coverageCompleteForReady(coverage)||sourceReadGapCodes.length>0
  if(unmatched.length>0)extraGaps.add(UNMATCHED_GAP_CODE)

  if(!coverageCompleteForReady(coverage)||mappingFrozen)extraGaps.add(coverage.status==='partial'?'COVERAGE_PARTIAL':'COVERAGE_INCOMPLETE_FLAGS')
  if(input.ads&&input.ads.present===false)extraGaps.add('ADS_NOT_PRESENT')
  if(coverage.invisible.length>0)extraGaps.add('SOURCE_INVISIBLE_RESOURCES')

  const gaps=sortedUnique([...coverage.gaps,...extraGaps])

  // Bounded, read-only material brief channel for unmatched sources (reused by candidates, next and D02B/C).
  // Never changes proposal.matches/conflicts/unmatched partition and never proves completion or authorization.
  const buildUnmatchedCandidate=(sourceId:string):UnmatchedCandidate=>{
    const o=inScopeObs.find(x=>x.stableId===sourceId)!
    const f=observationFactsOf(o)
    const title=candidateTitleFor(o,f)
    const summary=contentSummaryFor(o,f,220)
    const sourceHref=sourceHrefForScope(scope,sourceId)
    const externalUrl=externalGithubUrlOf({sourceKind:o.sourceKind,locator:o.locator,stableId:String(o.stableId),facts:f})
    const prose=[f?.title,f?.messageSummary,f?.excerpt,f?.text,f?.body,!f?o.changeSummary:'']
      .filter((s):s is string=>typeof s==='string').join('\n').slice(0,8000)
    const issueN=f?numOf(f.issueNumber):null
    const paths=observationPaths(f,o)
    const hits:TaskKey[]=[]
    for(const t of inScopeTasks){
      const byText=possibleTaskIdsFromText(prose,[t.taskKey.taskId]).length>0
      const byIssue=issueN!==null&&t.issueNumbers.includes(issueN)
      const byPath=t.writeSet.length>0&&paths.some(p=>writeSetMatchesPath(t.writeSet,p))
      if(byText||byIssue||byPath)hits.push({...t.taskKey})
    }
    const possibleTaskKeys=safeTaskKeyList(hits).slice(0,20)
    const possibleTaskIds=sortedUnique(possibleTaskKeys.map(k=>String(k.taskId))).slice(0,20)
    const reasonCode=materialReasonCodeFor(possibleTaskIds.length,inScopeTasks.length)
    return {
      candidateId:'cand-'+digest({repoId:scope.repoId,sourceId}).slice(0,24),
      sourceId,sourceKind:o.sourceKind,locator:o.locator,
      title,summary,sourceHref,externalUrl,
      possibleTaskIds,possibleTaskKeys,
      reasonCode,reason:materialReasonCopy(reasonCode,false,possibleTaskIds),
      nextStep:materialNextStepCopy(false),
      action:UNMATCHED_MATERIAL_ACTION,
      taskKey:null,executable:false,
    }
  }
  const unmatchedBriefList:UnmatchedCandidate[]=unmatched.map(u=>buildUnmatchedCandidate(String(u)))
  const unmatchedBriefBySource=new Map<string,UnmatchedCandidate>(unmatchedBriefList.map(b=>[b.sourceId,b]))

  // Pending decisions for human confirmation of conflicts (deterministic IDs).
  const pendingDecisions:PendingDecision[]=conflicts.map(c=>({
    decisionId:('pd-'+digest({sourceId:c.sourceId,reason:c.reason,candidates:c.candidates}).slice(0,24)) as Id,
    kind:c.reason as Id,
    sourceIds:[c.sourceId as Id],
    candidates:c.candidates.map(k=>({...k})),
  })).sort((a,b)=>cmpStr(a.decisionId,b.decisionId))

  // Next suggestions: evidence-priority order (source anomaly / unknown execution / conflict -> explicit
  // failure checks & missing acceptance evidence -> unverified external claim -> partial/unfinished ->
  // other pending candidates -> ordinary unreviewed), task number only inside final string tie-break.
  // All suggestions are read-only review/confirmation entries; never claim/dispatch/run and never mark VERIFIED.
  const taskInfoByKey=new Map<string,{progress:string,reconciliation:string}>()
  for(const t of tasks)taskInfoByKey.set(taskKeyString(t.taskKey),{progress:t.progress,reconciliation:t.reconciliation})
  const taskInfoForNext=(n:NextSuggestion)=>n.taskKey?taskInfoByKey.get(taskKeyString(n.taskKey)):undefined

  const obsEvidenceById=new Map<string,MaterialEvidenceBrief>()
  for(const o of inScopeObs)obsEvidenceById.set(String(o.stableId),materialEvidenceFor(o,observationFactsOf(o),110))

  const evidenceClassRank=(c:MaterialEvidenceClass):number=>
    c==='explicit-failure'?0:c==='missing-evidence'?1:c==='completion-claim'?2:c==='partial-work'?3:4

  const unmatchedHintSourcesByTask=new Map<string,string[]>()
  for(const b of unmatchedBriefList){
    for(const tk of b.possibleTaskKeys){
      const id=taskKeyString(tk)
      const arr=unmatchedHintSourcesByTask.get(id)??[]
      if(!arr.includes(b.sourceId))arr.push(b.sourceId)
      unmatchedHintSourcesByTask.set(id,arr)
    }
  }
  for(const arr of unmatchedHintSourcesByTask.values())arr.sort(cmpStr)

  type TaskMatLink={sourceId:string,linkRank:number,evidence:MaterialEvidenceBrief}
  const bestMaterialForTask=(t:TaskAssessment):TaskMatLink|null=>{
    const id=taskKeyString(t.taskKey)
    const rankBySource=new Map<string,number>()
    for(const sid of t.confirmedSourceIds)rankBySource.set(sid,0)
    for(const sid of t.suggestedSourceIds){const cur=rankBySource.get(sid);if(cur===undefined||1<cur)rankBySource.set(sid,1)}
    for(const sid of unmatchedHintSourcesByTask.get(id)??[]){const cur=rankBySource.get(sid);if(cur===undefined||2<cur)rankBySource.set(sid,2)}
    const out:TaskMatLink[]=[]
    for(const [sourceId,linkRank] of rankBySource){
      const ev=obsEvidenceById.get(sourceId)
      if(ev&&ev.evidenceClass!=='unclassified')out.push({sourceId,linkRank,evidence:ev})
    }
    out.sort((a,b)=>evidenceClassRank(a.evidence.evidenceClass)-evidenceClassRank(b.evidence.evidenceClass)
      ||a.linkRank-b.linkRank||cmpStr(a.sourceId,b.sourceId))
    return out[0]??null
  }

  const linkNoteOf=(linkRank:number):string=>linkRank===0?'已关联来源':linkRank===1?'建议关联线索未确认':'来源线索未确认关联'
  const nextLabelOf=(s:string):string=>sanitizeExcerptField(s,196)||'核对任务证据'

  const taskSuggestionHref=(tk:TaskKey,sourceId?:string):string=>{
    const phasePage=['requirements','architecture','implementation','testing','operations'].includes(String(tk.phase))
      ?String(tk.phase):'implementation'
    const q:string[]=[]
    const add=(k:string,v:string)=>q.push(encodeURIComponent(k)+'='+encodeURIComponent(v))
    add('projectId',String(tk.projectId));add('versionId',String(tk.versionId))
    if(scope.repoId&&String(scope.repoId)!=='unbound')add('repoId',String(scope.repoId))
    if(scope.ref)add('ref',String(scope.ref))
    add('taskId',String(tk.taskId))
    if(sourceId)add('sourceId',sourceId)
    const full='#/'+phasePage+'?'+q.join('&')
    if(isSafeHashHref(full))return full
    const min='#/implementation?projectId='+encodeURIComponent(String(tk.projectId))+'&versionId='+encodeURIComponent(String(tk.versionId))+'&taskId='+encodeURIComponent(String(tk.taskId))
    return isSafeHashHref(min)?min:sourceHrefForScope(scope,sourceId??String(tk.taskId))
  }

  const taskReviewLabel=(t:TaskAssessment,mat:TaskMatLink|null):string=>{
    const taskId=String(t.taskKey.taskId)
    const failCriteria=sortedUnique(t.criteria.filter(c=>c.currentFail||c.state==='FAILED_CURRENT').map(c=>c.criterionId))
    const hasTaskFail=failCriteria.length>0||t.codes.includes('RECEIPT_FAILURE_OVERRIDES')||t.execution.status==='FAILED'
    const hasTaskMissing=t.codes.includes('INCOMPLETE_RECEIPT_PENDING_VERIFICATION')||t.codes.includes('OPEN_ITEMS_BLOCK_VERIFIED')
    const linkNote=mat?linkNoteOf(mat.linkRank)+' · ':''
    if(t.reconciliation==='CONFLICT'){
      return nextLabelOf('映射/证据冲突待人工核对 · '+taskId+' · 冲突目标与证据结论需人工裁决 · 缺一致结论 · 只读核对不派发')
    }
    if(t.execution.status==='UNKNOWN'){
      return nextLabelOf(UNKNOWN_EXEC_TEXT_MARK+' · '+taskId+' · 执行终态不明，先查外部执行/租约与回执 · 禁止盲目重发，只读核对不派发')
    }
    if(hasTaskFail||mat?.evidence.evidenceClass==='explicit-failure'){
      const win=mat?fitMaterialWindow(mat.evidence.window,112):''
      const failPart=failCriteria.length?'失败条件 '+failCriteria.slice(0,4).join(',')
        :t.codes.includes('RECEIPT_FAILURE_OVERRIDES')?'验证者失败回执覆盖声明'
          :t.execution.status==='FAILED'?'执行失败未验收':'材料明确失败检查'
      const bodyPart=win?' · 源材料 '+win:' · '+failPart
      return nextLabelOf('明确失败检查/缺证核对 · '+taskId+bodyPart+' · 缺当前通过回执 · '+linkNote+'只读不派发')
    }
    if(hasTaskMissing||mat?.evidence.evidenceClass==='missing-evidence'){
      const win=mat&&mat.evidence.evidenceClass==='missing-evidence'?fitMaterialWindow(mat.evidence.window,96):''
      const reasonPart=win?'源材料 '+win
        :t.codes.includes('INCOMPLETE_RECEIPT_PENDING_VERIFICATION')?'回执不完整缺检查/提交信息':'回执存在未决事项'
      return nextLabelOf('缺失验收证据待核对 · '+taskId+' · '+reasonPart+' · 缺证待补验 · '+linkNote+'只读不派发')
    }
    if(t.progress==='CLAIMED_ONLY'||mat?.evidence.evidenceClass==='completion-claim'){
      const win=mat&&mat.evidence.evidenceClass==='completion-claim'?fitMaterialWindow(mat.evidence.window,88):''
      return nextLabelOf('外部完成声明未核实 · '+taskId+' · '+(win?'源材料 '+win+' · ':'')+'缺独立验证者回执，声明不等于验收 · 只读核对不派发')
    }
    if(t.progress==='PARTIAL'||t.progress==='IMPLEMENTED'||mat?.evidence.evidenceClass==='partial-work'){
      const win=mat&&mat.evidence.evidenceClass==='partial-work'?fitMaterialWindow(mat.evidence.window,90):''
      return nextLabelOf('部分实现/未完成待核对 · '+taskId+' · '+(win?'源材料 '+win+' · ':'')+'已有部分进度信号，待补齐剩余实现与验收证据 · 只读不派发')
    }
    if(t.reconciliation==='STALE'||t.reconciliation==='INCOMPLETE'){
      return nextLabelOf('核对状态待复核 · '+taskId+' · '+t.reconciliation+' · 基线/来源覆盖待一致核对 · 只读核对不派发')
    }
    return nextLabelOf('核对任务证据与验收条件 · '+taskId+' · 普通未核对（进度不等于授权或可运行，不派发）')
  }

  const allNextItems:NextSuggestion[]=[]
  const sourcesPageHref=()=>{
    const full='#/projects?projectId='+encodeURIComponent(String(scope.projectId))+'&versionId='+encodeURIComponent(String(scope.versionId))
    return isSafeHashHref(full)?full:'#/projects'
  }
  if(mappingFrozen)allNextItems.push({action:'reconcile-sources' as Id,label:'外部基线分叉/强推或分支消失，自动映射已冻结：请先核对基线',href:sourcesPageHref()})
  if(!coverageCompleteForReady(coverage))allNextItems.push({action:'reconcile-sources' as Id,label:'外部来源读取不完整（截断/缺页/不可见），请先补全来源',href:sourcesPageHref()})
  else if(hasSourceReadGap)allNextItems.push({action:'reconcile-sources' as Id,label:'存在重复来源版本冲突或来源读取失败缺口，请先核对来源读取',href:sourcesPageHref()})

  for(const c of conflicts){
    const tk=c.candidates.find(k=>k.projectId===scope.projectId&&k.versionId===scope.versionId)
    const candIds=sortedUnique(c.candidates.map(k=>String(k.taskId))).slice(0,5).join(',')
    allNextItems.push({
      action:'review-conflict' as Id,
      label:nextLabelOf('存在多解/同名/跨版本映射冲突，需人工选择目标 · 候选 '+candIds+' · 只读核对不派发'),
      ...(tk?{taskKey:{...tk}}:{}),
      href:sourceHrefForScope(scope,c.sourceId),
    })
  }

  // Sort unmatched material items by evidence priority BEFORE applying UNMATCHED_NEXT_LIMIT so later
  // sourceIds never hide an explicit failure gap behind an arbitrary first-N slice.
  const rankedUnmatched=unmatchedBriefList
    .map(b=>({
      item:{action:UNMATCHED_MATERIAL_ACTION as Id,label:materialEvidenceSuggestionLabel(b.title,obsEvidenceById.get(b.sourceId)??materialEvidenceFor({sourceKind:b.sourceKind,stableId:b.sourceId,locator:b.locator,changeSummary:b.summary},null,110),b.possibleTaskIds),href:b.sourceHref},
    }))
    .sort((a,b)=>compareNextSuggestions(a.item,b.item))
  const emittedUnmatched=rankedUnmatched.slice(0,UNMATCHED_NEXT_LIMIT).map(r=>r.item)
  allNextItems.push(...emittedUnmatched)
  if(unmatchedBriefList.length>UNMATCHED_NEXT_LIMIT){
    const emittedCount=emittedUnmatched.length
    const href='#/workbench?projectId='+encodeURIComponent(String(scope.projectId))+'&versionId='+encodeURIComponent(String(scope.versionId))+'&unmatchedMaterials=1'
    allNextItems.push({
      action:UNMATCHED_MATERIAL_ACTION as Id,
      label:cleanIdText('另有 '+(unmatchedBriefList.length-emittedCount)+' 项未匹配材料待人工核对与归类',196),
      href,
    })
  }

  for(const t of [...tasks].sort((a,b)=>compareTaskKeys(a.taskKey,b.taskKey))){
    if(t.progress!=='VERIFIED'||t.reconciliation!=='CURRENT'){
      const mat=bestMaterialForTask(t)
      allNextItems.push({
        action:'review-evidence' as Id,
        label:taskReviewLabel(t,mat),
        taskKey:{...t.taskKey},
        href:taskSuggestionHref(t.taskKey,mat?.sourceId),
      })
    }
  }
  if(allNextItems.length===0&&unmatchedBriefList.length===0&&!hasSourceReadGap){
    allNextItems.push({action:'open-workbench' as Id,label:'任务证据当前已核对；执行仍请走既有 claim/dispatch 入口',href:'#/workbench'})
  }

  const focusedScopeTaskKey=scope.taskKey
  const orderedNext=focusedScopeTaskKey
    ?[...allNextItems].sort((a,b)=>{
      // Single-task focused scope (Scope.taskKey): D02C evidence tier/subRank stay authoritative;
      // on equal evidence tier/subRank the focused task's own review item leads ahead of general
      // unmatched-material cards so proposal.next[0] directly targets the focused task.
      const ka=nextEvidenceOrder(a,taskInfoForNext(a)),kb=nextEvidenceOrder(b,taskInfoForNext(b))
      if(ka.tier!==kb.tier)return ka.tier-kb.tier
      if(ka.subRank!==kb.subRank)return ka.subRank-kb.subRank
      const fa=a.taskKey&&sameTaskKey(a.taskKey,focusedScopeTaskKey)?0:1
      const fb=b.taskKey&&sameTaskKey(b.taskKey,focusedScopeTaskKey)?0:1
      if(fa!==fb)return fa-fb
      return ka.entryRank-kb.entryRank||cmpStr(ka.tie,kb.tie)
    })
    :sortNextSuggestionsByEvidence(allNextItems,taskInfoForNext)
  const next:NextSuggestion[]=[]
  const seenNext=new Set<string>()
  for(const item of orderedNext){
    const key=JSON.stringify([item.action,item.taskKey?taskKeyString(item.taskKey):null,item.href??null,item.label])
    if(seenNext.has(key))continue
    seenNext.add(key)
    next.push(item)
    if(next.length>=100)break
  }

  const snapshotTasks:SnapshotTask[]=tasks.map(t=>({
    taskKey:{...t.taskKey},evidenceIds:t.evidenceIds.map(s=>s as Id),progress:t.progress,reconciliation:t.reconciliation,
  }))

  // Deterministic Proposal assembly and C01 validation.
  const expiresAt=input.expiresAt??new Date(Date.parse(anchor.observedAt)+(input.ttlMs??15*60*1000)).toISOString()
  const semanticSourceDigest=digest({
    policyVersion,
    scope:{projectId:scope.projectId,versionId:scope.versionId,repoId:scope.repoId,ref:scope.ref,actor:scope.actor??null,taskKey:scope.taskKey??null},
    anchor:{baseSha:anchor.baseSha,headSha:anchor.headSha,treeSha:anchor.treeSha,planDigest:anchor.planDigest,bindingRevision:anchor.bindingRevision,revision:anchor.revision},
    inputSourceDigest:input.sourceDigest??input.sourceRead?.sourceDigest??null,
    observations:inScopeObs.map(o=>({stableId:o.stableId,sourceRevision:o.sourceRevision,digest:o.digest,sourceKind:o.sourceKind,coverage:o.coverage})),
    evidence:evidenceList.map(e=>({id:e.evidenceId,taskKey:e.taskKey,criterionId:e.criterionId,sourceSha:e.sourceSha,treeSha:e.treeSha,result:e.result,kind:e.kind,command:e.command,environment:e.environment})),
    coverage,mappingFrozen,
    matches,unmatched,conflicts,gaps,
    tasks:snapshotTasks,
  })
  const sourceDigest=input.sourceDigest&&HASH64.test(input.sourceDigest)?input.sourceDigest:semanticSourceDigest
  const previewId=('pv-'+digest({sourceDigest,semanticSourceDigest,matches,unmatched,conflicts,policyVersion}).slice(0,24)) as Id

  const proposalCandidate:Proposal={
    previewId,scope,anchor,expectedRevision:anchor.revision,sourceDigest,policyVersion:policyVersion as Id,
    matches,unmatched:unmatched as Id[],conflicts,gaps:gaps as Id[],next,expiresAt,
  }
  const proposalParsed=parseProposal(proposalCandidate)
  if(!proposalParsed.ok)throw new Error('INVALID_PROPOSAL:'+proposalParsed.error.path)

  // SnapshotTask guard mirrors C01 parseSnapshot invariant (VERIFIED requires non-empty evidenceIds).
  for(const st of snapshotTasks){
    if(st.progress==='VERIFIED'&&st.evidenceIds.length===0)throw new Error('INVALID_SNAPSHOT_TASK:VERIFIED requires evidenceIds')
  }

  const candidates:UnmatchedCandidate[]=unmatched.map(u=>unmatchedBriefBySource.get(String(u))!).filter(Boolean)

  const skippedUnique=new Map<string,SkippedSource>()
  for(const s of skippedSources)if(!skippedUnique.has(s.sourceId))skippedUnique.set(s.sourceId,s)

  return {
    schemaVersion:1,
    proposal:proposalParsed.value,
    scope,anchor,sourceDigest:proposalParsed.value.sourceDigest,policyVersion,
    mappingFrozen,coverage,
    canAdvanceWatermark:false,
    readyForConfirmation:proposalParsed.value.conflicts.length===0&&!mappingFrozen&&coverage.status==='complete'&&coverage.invisible.length===0,
    tasks,snapshotTasks,matchDetails,conflictDetails,
    unmatched:proposalParsed.value.unmatched,
    candidates,
    pendingDecisions,
    impact,
    gaps:proposalParsed.value.gaps,
    skippedSources:[...skippedUnique.values()].sort((a,b)=>cmpStr(a.sourceId,b.sourceId)),
  }
}

function coverageCompleteForReady(c:Coverage):boolean{
  return c.status==='complete'&&!c.truncated&&c.gaps.length===0&&c.invisible.length===0
}

export function reconcileTasks(input:ReconcileInput):ReconcileResult{
  return reconcileContinuity(input)
}

export function tryReconcileContinuity(input:ReconcileInput):
  {ok:true,value:ReconcileResult}|{ok:false,error:{code:string,path:string}}{
  try{
    return {ok:true,value:reconcileContinuity(input)}
  }catch(e){
    const msg=e instanceof Error?e.message:String(e)
    const idx=msg.indexOf(':')
    return {ok:false,error:{
      code:idx>0?msg.slice(0,idx):'RECONCILE_FAILED',
      path:idx>0?msg.slice(idx+1):'$',
    }}
  }
}
