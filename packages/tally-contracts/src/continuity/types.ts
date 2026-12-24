import type {Id,TaskKey} from '../index.ts'

export type {Id,TaskKey}

// Structural shape of the shared teams Ref (`teams/evidence.ts` Ref). Defined structurally here so
// browser bundles/typechecks importing the contracts root do not pull in teams codec modules.
export const REF_KINDS=['text','file','link','report','source','diagram','package'] as const
export type RefKind=typeof REF_KINDS[number]
export type Ref={kind:RefKind,refId:Id,label:Id,digest:string,mediaType:Id,origin:Id}

// L2 v1 continuity contracts. Concrete field shapes are fixed by C01 and reused downstream.
// schemaVersion is 1 when stated (required on Handoff per L2); actor on Scope is injected by the Host only.

export type Scope = {
  projectId: Id
  versionId: Id
  repoId: Id
  ref: string
  taskKey?: TaskKey
  actor?: Id
  schemaVersion?: 1
}
export type ContinuityScope = Scope

export type Anchor = {
  baseSha: string | null
  headSha: string
  treeSha: string
  observedAt: string
  bindingRevision: number
  planDigest: string
  revision: number
  evidenceSha?: string | null
}

export const IMPORT_SOURCE_KINDS=['githubRef','commit','pr','issue','comment','report','worktree','receipt'] as const
export type ImportSourceKind=typeof IMPORT_SOURCE_KINDS[number]

export type ImportSource=
  |{kind:'githubRef',repository:string,ref:string,repoId?:Id,schemaVersion?:1}
  |{kind:'commit',sha:string,repository?:string,repoId?:Id,schemaVersion?:1}
  |{kind:'pr',number:number,repository?:string,repoId?:Id,draft?:boolean,headSha?:string,schemaVersion?:1}
  |{kind:'issue',number:number,repository?:string,repoId?:Id,schemaVersion?:1}
  |{kind:'comment',commentId:number,number?:number,repository?:string,repoId?:Id,schemaVersion?:1}
  |{kind:'report',reportId:Id,ref?:Ref,schemaVersion?:1}
  |{kind:'worktree',alias:string,commit?:string|null,dirty:boolean,schemaVersion?:1}
  |{kind:'receipt',handoffId:Id,attemptId?:Id,schemaVersion?:1}

export type Coverage = {
  status:'complete'|'partial'
  truncated:boolean
  invisible:Id[]
  deleted:Id[]
  drafts:Id[]
  gaps:Id[]
}

export type Observation = {
  sourceKind:ImportSourceKind
  stableId:Id
  sourceRevision:string
  digest:string
  observedAt:string
  scope:Scope
  locator:string
  coverage:Coverage
  changeSummary:string
  schemaVersion?:1
}

export const MATCH_BASES=['EXPLICIT','REGISTERED','SUGGESTED'] as const
export type MatchBasis=typeof MATCH_BASES[number]

export type ProposalMatch={sourceId:Id,taskKey:TaskKey,basis:MatchBasis}
export type ProposalConflict={sourceId:Id,candidates:TaskKey[],reason:string}
export type NextSuggestion={action:Id,label:string,taskKey?:TaskKey,href?:string}

export type Proposal = {
  previewId:Id
  scope:Scope
  anchor:Anchor
  expectedRevision:number
  sourceDigest:string
  policyVersion:Id
  matches:ProposalMatch[]
  unmatched:Id[]
  conflicts:ProposalConflict[]
  gaps:Id[]
  next:NextSuggestion[]
  expiresAt:string
  schemaVersion?:1
}

export const EVIDENCE_KINDS=['CLAIM','RECEIPT'] as const
export type EvidenceKind=typeof EVIDENCE_KINDS[number]
export const EVIDENCE_RESULTS=['PASS','FAIL','NOT_RUN','ENV_BLOCKED','UNKNOWN'] as const
export type EvidenceResult=typeof EVIDENCE_RESULTS[number]

export type Evidence = {
  evidenceId:Id
  taskKey:TaskKey
  criterionId:Id
  sourceSha:string
  treeSha:string
  environment:string
  command:string
  result:EvidenceResult
  ref:Ref
  summary:string
  kind:EvidenceKind
  schemaVersion?:1
}

export type Handoff = {
  schemaVersion:1
  handoffId:Id
  scope:Scope
  taskKey:TaskKey
  baseSha:string
  planDigest:string
  goal:string
  writeSet:string[]
  acceptance:string[]
  sourceRefs:Ref[]
  previousAttempts:Id[]
  gaps:Id[]
  returnFormat:Id
}

export type ReceiptCheck={id:Id,result:EvidenceResult}
export type Receipt = {
  handoffId:Id
  attemptId:Id
  sourceSha?:string|null
  treeSha?:string|null
  evidenceSha?:string|null
  changedPaths:string[]
  checks:ReceiptCheck[]
  openItems:string[]
  links:Ref[]
  schemaVersion?:1
}
export type ContinuityReceipt = Receipt

export const WORK_PROGRESS=['UNKNOWN','CLAIMED_ONLY','IMPLEMENTED','PARTIAL','VERIFIED'] as const
export type WorkProgress=typeof WORK_PROGRESS[number]
export const RECONCILIATION_STATUS=['CURRENT','STALE','CONFLICT','INCOMPLETE'] as const
export type ReconciliationStatus=typeof RECONCILIATION_STATUS[number]

export type SnapshotTask={taskKey:TaskKey,evidenceIds:Id[],progress:WorkProgress,reconciliation:ReconciliationStatus}
export type PendingDecision={decisionId:Id,kind:Id,sourceIds:Id[],candidates:TaskKey[]}

export type Snapshot = {
  revision:number
  anchor:Anchor
  coverage:Coverage
  confirmedAt:string
  tasks:SnapshotTask[]
  activeHandoffs:Handoff[]
  leaseRefs:Id[]
  pendingDecisions:PendingDecision[]
  suggestions:NextSuggestion[]
  previousRevision:number|null
  schemaVersion?:1
}
