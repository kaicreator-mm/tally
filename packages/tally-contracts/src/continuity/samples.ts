import type {Ref,TaskKey} from './types.ts'
import {id} from '../values.ts'
import type {
  Scope,Anchor,ImportSource,Observation,Proposal,Evidence,Handoff,Receipt,Snapshot,
} from './types.ts'
import {
  parseScope,parseAnchor,parseImportSource,parseObservation,parseProposal,parseEvidence,parseHandoff,parseReceipt,parseSnapshot,
} from './parse.ts'

const idv=(s:string)=>id(s,'sample')
const SHA_A='a'.repeat(40),SHA_B='b'.repeat(40),TREE_C='c'.repeat(40)

export const TASK_KEY_SAMPLE:TaskKey={projectId:idv('proj-1'),versionId:idv('ver-1'),phase:'implementation',taskId:idv('task-1')}

export const REF_SAMPLE:Ref={
  kind:'report',refId:idv('report-ref-1'),label:idv('Verification report'),digest:'a'.repeat(64),mediaType:idv('application/json'),origin:idv('local-verifier'),
}

export const SCOPE_SAMPLE:Scope={projectId:idv('proj-1'),versionId:idv('ver-1'),repoId:idv('repo-1'),ref:'main'}

export const ANCHOR_SAMPLE:Anchor={
  baseSha:SHA_A,headSha:SHA_B,treeSha:TREE_C,
  observedAt:'2026-12-25T00:00:00.000Z',bindingRevision:2,planDigest:'d'.repeat(64),revision:5,
}

export const IMPORT_SOURCE_SAMPLES:{
  githubRef:Extract<ImportSource,{kind:'githubRef'}>
  commit:Extract<ImportSource,{kind:'commit'}>
  pr:Extract<ImportSource,{kind:'pr'}>
  issue:Extract<ImportSource,{kind:'issue'}>
  comment:Extract<ImportSource,{kind:'comment'}>
  report:Extract<ImportSource,{kind:'report'}>
  worktree:Extract<ImportSource,{kind:'worktree'}>
  receipt:Extract<ImportSource,{kind:'receipt'}>
}={
  githubRef:{kind:'githubRef',repository:'kaicreator-mm/tally',ref:'main'},
  commit:{kind:'commit',sha:SHA_A,repository:'kaicreator-mm/tally'},
  pr:{kind:'pr',number:12,repository:'kaicreator-mm/tally',draft:false,headSha:SHA_B},
  issue:{kind:'issue',number:7,repository:'kaicreator-mm/tally'},
  comment:{kind:'comment',commentId:99,number:7,repository:'kaicreator-mm/tally'},
  report:{kind:'report',reportId:idv('report-1'),ref:REF_SAMPLE},
  worktree:{kind:'worktree',alias:'ws-main',commit:SHA_A,dirty:false},
  receipt:{kind:'receipt',handoffId:idv('handoff-1'),attemptId:idv('attempt-1')},
}

export const IMPORT_SOURCE_SAMPLE_LIST:ImportSource[]=Object.values(IMPORT_SOURCE_SAMPLES)

export const OBSERVATION_SAMPLE:Observation={
  sourceKind:'githubRef',stableId:idv('obs-src-1'),sourceRevision:'rev-1',digest:'e'.repeat(64),
  observedAt:'2026-12-25T00:00:00.000Z',scope:SCOPE_SAMPLE,locator:'README.md',
  coverage:{status:'complete',truncated:false,invisible:[],deleted:[],drafts:[],gaps:[]},
  changeSummary:'Initial read-only observation of README',
}

export const PROPOSAL_SAMPLE:Proposal={
  previewId:idv('preview-1'),scope:SCOPE_SAMPLE,anchor:ANCHOR_SAMPLE,expectedRevision:5,
  sourceDigest:'f'.repeat(64),policyVersion:idv('r8.1-c01'),matches:[],unmatched:[idv('obs-src-1')],conflicts:[],gaps:[],
  next:[{action:idv('review-candidates'),label:'Review candidate list',href:'#/project-import'}],
  expiresAt:'2026-12-25T01:00:00.000Z',
}

export const EVIDENCE_SAMPLES:{claim:Evidence,receipt:Evidence}={
  claim:{
    evidenceId:idv('ev-claim-1'),taskKey:TASK_KEY_SAMPLE,criterionId:idv('crit-1'),sourceSha:SHA_B,treeSha:TREE_C,
    environment:'local-node24-win32',command:'unit-tests',result:'PASS',ref:REF_SAMPLE,
    summary:'Submitter reported unit tests pass',kind:'CLAIM',
  },
  receipt:{
    evidenceId:idv('ev-rec-1'),taskKey:TASK_KEY_SAMPLE,criterionId:idv('crit-1'),sourceSha:SHA_B,treeSha:TREE_C,
    environment:'local-node24-win32',command:'verify:unit',result:'PASS',ref:REF_SAMPLE,
    summary:'Verifier executed unit tests and observed pass',kind:'RECEIPT',
  },
}
export const EVIDENCE_SAMPLE:Evidence=EVIDENCE_SAMPLES.receipt

export const HANDOFF_SAMPLE:Handoff={
  schemaVersion:1,handoffId:idv('handoff-1'),scope:SCOPE_SAMPLE,taskKey:TASK_KEY_SAMPLE,baseSha:SHA_A,
  planDigest:'d'.repeat(64),goal:'Implement candidate matching',writeSet:['packages/tally-contracts/src/continuity/'],
  acceptance:['Unit tests pass'],sourceRefs:[REF_SAMPLE],previousAttempts:[idv('attempt-0')],gaps:[],returnFormat:idv('receipt-v1'),
}

export const RECEIPT_SAMPLES:{complete:Receipt,incomplete:Receipt}={
  complete:{
    handoffId:idv('handoff-1'),attemptId:idv('attempt-1'),sourceSha:SHA_B,treeSha:TREE_C,evidenceSha:SHA_A,
    changedPaths:['packages/tally-contracts/src/continuity/types.ts'],checks:[{id:idv('unit'),result:'PASS'}],
    openItems:[],links:[REF_SAMPLE],
  },
  incomplete:{
    handoffId:idv('handoff-1'),attemptId:idv('attempt-2'),sourceSha:null,
    changedPaths:['README.md'],checks:[],openItems:['Tests not run yet'],links:[],
  },
}
export const RECEIPT_SAMPLE:Receipt=RECEIPT_SAMPLES.complete

export const SNAPSHOT_SAMPLE:Snapshot={
  revision:2,anchor:ANCHOR_SAMPLE,
  coverage:{status:'complete',truncated:false,invisible:[],deleted:[],drafts:[],gaps:[]},
  confirmedAt:'2026-12-25T00:30:00.000Z',
  tasks:[{taskKey:TASK_KEY_SAMPLE,evidenceIds:[idv('ev-rec-1')],progress:'VERIFIED',reconciliation:'CURRENT'}],
  activeHandoffs:[HANDOFF_SAMPLE],leaseRefs:[idv('lease-1')],pendingDecisions:[],
  suggestions:[{action:idv('open-workbench'),label:'Open workbench',href:'#/workbench'}],previousRevision:1,
}

export const V1_CONTRACT_SAMPLES:Record<'Scope'|'Anchor'|'ImportSource'|'Observation'|'Proposal'|'Evidence'|'Handoff'|'Receipt'|'Snapshot',unknown>={
  Scope:SCOPE_SAMPLE,Anchor:ANCHOR_SAMPLE,ImportSource:IMPORT_SOURCE_SAMPLES.githubRef,Observation:OBSERVATION_SAMPLE,
  Proposal:PROPOSAL_SAMPLE,Evidence:EVIDENCE_SAMPLES.receipt,Handoff:HANDOFF_SAMPLE,Receipt:RECEIPT_SAMPLES.complete,Snapshot:SNAPSHOT_SAMPLE,
}

export const V1_CONTRACT_PARSERS={
  Scope:parseScope,Anchor:parseAnchor,ImportSource:parseImportSource,Observation:parseObservation,Proposal:parseProposal,
  Evidence:parseEvidence,Handoff:parseHandoff,Receipt:parseReceipt,Snapshot:parseSnapshot,
} as const

export function createContinuitySamples(){
  return structuredClone({
    scope:SCOPE_SAMPLE,anchor:ANCHOR_SAMPLE,importSources:IMPORT_SOURCE_SAMPLES,observation:OBSERVATION_SAMPLE,
    proposal:PROPOSAL_SAMPLE,evidence:EVIDENCE_SAMPLES,handoff:HANDOFF_SAMPLE,receipt:RECEIPT_SAMPLES,snapshot:SNAPSHOT_SAMPLE,
  })
}
