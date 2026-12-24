// R8.1 C05 Host external receipt / unified return preview service (L2 POST continuity/receipt + clue read).
// Boundaries:
// - Output Proposal is the exact C01 Proposal contract (parseProposal) and decisions are traceable HUMAN
//   records with server-injected decidedBy (authenticated subject), origin='HUMAN' and idempotent decisionId.
// - Preview NEVER writes tasks/evidence/attempts, NEVER dispatches, NEVER claims leases, NEVER applies snapshots
//   and NEVER advances sync watermarks (canAdvanceWatermark: false). Confirmation still requires apply (C06).
// - Only server-side ports supply independent verifier evidence / TaskIndex / known handoffs; client bodies
//   cannot inject evidence, handoffs, actor, or completion verdicts. Cross-project receipts are refused
//   (422 CROSS_PROJECT_RECEIPT) BEFORE any store write and never mix into matches.
// - RequestId binds canonical request digest: same key+body returns stored original result, same key+different
//   body -> 409 RECEIPT_REQUEST_CONFLICT. Clues and decisions dedupe by stable content-bound IDs on repeat import.
// - Origin, session/CSRF (sessions.writer on POST), project access and version/repo bounds are checked before
//   disclosure and before reading cached results. Ref ACL via canReadRef filters receipt links before output.

import type {Id, TaskKey} from '../../../../packages/tally-contracts/src/index.ts'
import {parseTaskKey} from '../../../../packages/tally-contracts/src/index.ts'
import type {
  Scope, Anchor, ImportSource, Coverage, Observation, Proposal, Evidence, Handoff,
  PendingDecision, Ref,
} from '../../../../packages/tally-contracts/src/continuity/index.ts'
import {parseScope, parseAnchor, parseEvidence} from '../../../../packages/tally-contracts/src/continuity/index.ts'
import type {Context, Projects, Repositories} from '../ports/index.ts'
import {Refusal, asId} from '../ports/index.ts'
import type {SessionService} from '../session/index.ts'
import type {TaskIndex} from '../task-index/index.ts'
import type {HandoffStoragePort} from './handoff.ts'
import {digestOf, combineCoverage} from './delta.ts'
import type {SourceReadResult, SourceDiagnostic, GithubSourceInput, LocalGitInput} from './sources/index.ts'
import {reconcileContinuity} from '../../../../packages/tally-engineering-business/src/continuity/reconcile.ts'
import type {
  ReconcileInput, TaskIndexTaskEntry, ContinuityTaskSpec, RegisteredTaskLink, ExplicitTaskLink,
  NativeIssueBinding, ContinuityCriterionInput,
} from '../../../../packages/tally-engineering-business/src/continuity/reconcile.ts'
import {
  REPORT_POLICY_VERSION, ExternalInputError,
  normalizeDecisionInputs, normalizeExternalMaterials, buildExternalPreviewView,
} from '../../../../packages/tally-engineering-business/src/continuity/report.ts'
import type {
  PreviewDecision, ReceiptPreviewItem, PendingClue, ClaimConflict, MaterialBundle, UnverifiedLink,
  ReportCheckClaim,
} from '../../../../packages/tally-engineering-business/src/continuity/report.ts'

export const RECEIPT_API_PATH = 'continuity/receipt'
export const RECEIPT_API_FULL_PATH = '/api/v1/continuity/receipt'

export type MaybePromise<T> = T | Promise<T>

export type ReceiptHostOptions = {
  origin?: string
  trustedOrigins?: readonly string[]
}

export type SourceReaderPort<I> = {read(input: I): Promise<SourceReadResult>} | ((input: I) => Promise<SourceReadResult>)

// ---- Storage port for C05 preview staging (C06 wires formal Store tables) ----
export type StoredReceiptRequestRecord = {
  requestKey: string
  requestDigest: string
  result: HostReceiptPreview
  createdAt: string
}

export type ReceiptDecisionStoreRecord = {
  decision: PreviewDecision
  projectId: string
  versionId: string
  seq: number
}

export type ReceiptPreviewStore = {
  getRequest(requestKey: string): MaybePromise<StoredReceiptRequestRecord | null>
  putRequestIfAbsent(record: StoredReceiptRequestRecord): MaybePromise<StoredReceiptRequestRecord>
  putClueIfAbsent(clue: PendingClue): MaybePromise<PendingClue>
  listClues(scope: Scope): MaybePromise<PendingClue[]>
  putDecisionIfAbsent(decision: PreviewDecision, scope: Scope): MaybePromise<PreviewDecision>
  listDecisions(scope: Scope): MaybePromise<{decision: PreviewDecision, seq: number}[]>
}

export type MemoryReceiptPreviewStore = ReceiptPreviewStore & {
  requestCount(): number
  clueCount(): number
  decisionCount(): number
  allClues(): PendingClue[]
}

const clone = <T>(value: T): T => structuredClone(value)

export function createMemoryReceiptPreviewStore(): MemoryReceiptPreviewStore {
  const requests = new Map<string, StoredReceiptRequestRecord>()
  const clues = new Map<string, PendingClue>()
  const decisions = new Map<string, ReceiptDecisionStoreRecord>()
  let seqCounter = 0

  const clueInScope = (c: PendingClue, s: Scope): boolean =>
    c.scope.projectId === s.projectId && c.scope.versionId === s.versionId
    && (!s.repoId || c.scope.repoId === s.repoId)

  return {
    getRequest(requestKey) {
      const r = requests.get(requestKey)
      return r ? clone(r) : null
    },
    putRequestIfAbsent(record) {
      const existing = requests.get(record.requestKey)
      if (existing) return clone(existing)
      const copy = clone(record)
      requests.set(copy.requestKey, copy)
      return clone(copy)
    },
    putClueIfAbsent(clue) {
      const existing = clues.get(clue.clueId)
      if (existing) return clone(existing)
      const copy = clone(clue)
      clues.set(copy.clueId, copy)
      return clone(copy)
    },
    listClues(scope) {
      return [...clues.values()]
        .filter(c => clueInScope(c, scope))
        .sort((a, b) => (a.clueId < b.clueId ? -1 : a.clueId > b.clueId ? 1 : 0))
        .map(clone)
    },
    putDecisionIfAbsent(decision, scope) {
      const existing = decisions.get(decision.decisionId)
      if (existing) return clone(existing.decision)
      seqCounter += 1
      const rec: ReceiptDecisionStoreRecord = {
        decision: clone(decision),
        projectId: scope.projectId,
        versionId: scope.versionId,
        seq: seqCounter,
      }
      decisions.set(decision.decisionId, rec)
      return clone(rec.decision)
    },
    listDecisions(scope) {
      return [...decisions.values()]
        .filter(r => r.projectId === scope.projectId && r.versionId === scope.versionId)
        .sort((a, b) => a.seq - b.seq)
        .map(r => ({decision: clone(r.decision), seq: r.seq}))
    },
    requestCount: () => requests.size,
    clueCount: () => clues.size,
    decisionCount: () => decisions.size,
    allClues: () => [...clues.values()].sort((a, b) => (a.clueId < b.clueId ? -1 : 1)).map(clone),
  }
}

const defaultStores = new WeakMap<object, MemoryReceiptPreviewStore>()
function storeOf(ports: ContinuityReceiptPorts): ReceiptPreviewStore {
  if (ports.storage) return ports.storage
  let s = defaultStores.get(ports)
  if (!s) {
    s = createMemoryReceiptPreviewStore()
    defaultStores.set(ports, s)
  }
  return s
}

// ---- Host ports ----
export type TaskAssessmentView = {
  taskKey: TaskKey
  progress: import('../../../../packages/tally-contracts/src/continuity/index.ts').WorkProgress
  reconciliation: import('../../../../packages/tally-contracts/src/continuity/index.ts').ReconciliationStatus
  codes: string[]
  reasons: string[]
  evidenceIds: string[]
}

export type HostReceiptPreview = {
  schemaVersion: 1
  previewId: string
  sourceDigest: string
  proposal: Proposal
  decisions: PreviewDecision[]
  items: ReceiptPreviewItem[]
  claimConflicts: ClaimConflict[]
  allClaimConflicts?: ClaimConflict[]
  pendingClues: PendingClue[]
  pendingDecisions: PendingDecision[]
  readyForConfirmation: boolean
  coverage: Coverage
  mappingFrozen: boolean
  canAdvanceWatermark: false
  verifierProof: false
  tasks: TaskAssessmentView[]
  snapshotTasks: import('../../../../packages/tally-contracts/src/continuity/index.ts').SnapshotTask[]
  candidates: {candidateId: string, sourceId: string, title: string, taskKey: null, executable: false}[]
  unverifiedLinks: UnverifiedLink[]
  diagnostics: SourceDiagnostic[]
  deduplicatedCount: number
  refsFiltered: number
}

export type ContinuityReceiptPorts = {
  storage?: ReceiptPreviewStore
  handoffs?: Pick<HandoffStoragePort, 'getById'> & Partial<Pick<HandoffStoragePort, 'listByScope'>>
  projects: Pick<Projects, 'find' | 'versions' | 'access'>
  repositories?: Pick<Repositories, 'find'>
  sessions?: Pick<SessionService, 'writer' | 'live'>
  taskIndex?: Pick<TaskIndex, 'scanTasks'>
  github?: SourceReaderPort<GithubSourceInput>
  local?: SourceReaderPort<LocalGitInput>
  resolveTasks?: (subject: Id, scope: Scope) => MaybePromise<readonly ContinuityTaskSpec[]>
  listHandoffs?: (subject: Id, scope: Scope) => MaybePromise<readonly Handoff[]>
  listEvidence?: (subject: Id, scope: Scope) => MaybePromise<readonly Evidence[]>
  anchor?: (subject: Id, scope: Scope) => MaybePromise<Anchor | null>
  repositorySlug?: (scope: Scope) => MaybePromise<string | null>
  canReadRef?: (subject: Id, ref: Ref) => MaybePromise<boolean>
  clock?: () => string
}

// ---- Strict request parser ----
export type ParsedReceiptPreviewRequest = {
  scope: {projectId: string, versionId: string, repoId?: string, ref?: string, taskKey?: TaskKey}
  handoffId?: string
  source?: unknown
  sources?: unknown[]
  url?: string
  urls?: string[]
  branch?: string
  commit?: unknown
  pr?: unknown
  issue?: unknown
  comment?: unknown
  text?: string
  report?: string
  reportId?: string
  receipt?: unknown
  local?: Record<string, unknown>
  revision?: number
  expectedRevision?: number
  anchor?: Anchor
  decisions?: unknown[]
  requestId: string
  repository?: string
}

const TOP_KEYS = [
  'projectId', 'versionId', 'repoId', 'ref', 'taskKey', 'scope', 'handoffId', 'source', 'sources',
  'url', 'urls', 'branch', 'commit', 'pr', 'issue', 'comment', 'text', 'report', 'reportId', 'receipt',
  'local', 'revision', 'expectedRevision', 'anchor', 'decisions', 'requestId', 'repository',
]
const SCOPE_KEYS = ['projectId', 'versionId', 'repoId', 'ref', 'taskKey']
const LOCAL_KEYS = ['alias', 'commit', 'dirty', 'changedPaths', 'committedPaths', 'paths', 'staged', 'unstaged', 'untracked', 'read']
const HANDLE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const OWNER_REPO_RE = /^[a-z\d_-][a-z\d._-]*\/[a-z\d_-][a-z\d._-]*$/i
const OBJECT_ID_RE = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i

function invalid(path: string): Refusal {
  return new Refusal(422, 'INVALID_INPUT', {path})
}

function isPlainObj(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

function strOrUndef(v: unknown, path: string, max = 255): string | undefined {
  if (v === undefined) return undefined
  if (typeof v !== 'string' || v.trim().length === 0 || v.length > max || /[\x00-\x1f\x7f]/.test(v)) throw invalid(path)
  return v
}

function nonNegIntOrUndef(v: unknown, path: string): number | undefined {
  if (v === undefined) return undefined
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw invalid(path)
  return v
}

export function parseReceiptPreviewRequest(input: unknown): ParsedReceiptPreviewRequest {
  if (!isPlainObj(input)) throw invalid('$')
  for (const k of Object.keys(input)) if (!TOP_KEYS.includes(k)) throw invalid(k)

  if (input.scope !== undefined && !isPlainObj(input.scope)) throw invalid('scope')
  const scopeObj = isPlainObj(input.scope) ? input.scope : {}
  for (const k of Object.keys(scopeObj)) if (!SCOPE_KEYS.includes(k)) throw invalid('scope.' + k)

  const pick = (key: string): unknown => {
    const a = scopeObj[key], b = input[key]
    if (a !== undefined && b !== undefined && JSON.stringify(a) !== JSON.stringify(b)) throw invalid(key)
    return a !== undefined ? a : b
  }

  const projectId = strOrUndef(pick('projectId'), 'projectId')
  const versionId = strOrUndef(pick('versionId'), 'versionId')
  if (!projectId) throw invalid('projectId')
  if (!versionId) throw invalid('versionId')
  const repoId = strOrUndef(pick('repoId'), 'repoId', 128)
  const ref = strOrUndef(pick('ref'), 'ref', 255)
  if (ref !== undefined) {
    const chk = parseScope({projectId, versionId, repoId: repoId ?? 'pending', ref})
    if (!chk.ok) throw invalid('scope.ref')
  }

  const outScope: ParsedReceiptPreviewRequest['scope'] = {projectId, versionId}
  if (repoId !== undefined) outScope.repoId = repoId
  if (ref !== undefined) outScope.ref = ref

  const rawTk = pick('taskKey')
  if (rawTk !== undefined) {
    const tk = parseTaskKey(rawTk)
    if (!tk.ok || tk.value.projectId !== projectId || tk.value.versionId !== versionId) throw invalid('taskKey')
    outScope.taskKey = tk.value
  }

  const requestId = strOrUndef(input.requestId, 'requestId', 200)
  if (!requestId || /[A-Za-z0-9]/.test(requestId) === false) throw invalid('requestId')

  if (input.handoffId !== undefined) strOrUndef(input.handoffId, 'handoffId', 200)
  if (input.sources !== undefined && !Array.isArray(input.sources)) throw invalid('sources')
  if (input.decisions !== undefined && !Array.isArray(input.decisions)) throw invalid('decisions')
  if (input.urls !== undefined) {
    if (!Array.isArray(input.urls) || !input.urls.every(u => typeof u === 'string')) throw invalid('urls')
  }
  if (input.url !== undefined) {
    if (typeof input.url !== 'string' || !/^https?:\/\/\S+$/i.test(input.url.trim())) throw invalid('url')
  }
  if (input.branch !== undefined && (typeof input.branch !== 'string' || !input.branch.trim())) throw invalid('branch')
  if (input.text !== undefined && typeof input.text !== 'string') throw invalid('text')
  if (input.report !== undefined && typeof input.report !== 'string') throw invalid('report')
  if (typeof input.text === 'string' && typeof input.report === 'string' && input.text !== input.report) throw invalid('text')

  if (input.repository !== undefined) {
    if (typeof input.repository !== 'string' || !OWNER_REPO_RE.test(input.repository) || input.repository.includes('..')) throw invalid('repository')
  }

  const revision = nonNegIntOrUndef(input.revision, 'revision')
  const expectedRevision = nonNegIntOrUndef(input.expectedRevision, 'expectedRevision')
  if (revision !== undefined && expectedRevision !== undefined && revision !== expectedRevision) throw invalid('expectedRevision')

  let anchor: Anchor | undefined
  if (input.anchor !== undefined) {
    const ap = parseAnchor(input.anchor)
    if (!ap.ok) throw invalid('anchor')
    anchor = ap.value
  }

  let local: Record<string, unknown> | undefined
  if (input.local !== undefined) {
    if (!isPlainObj(input.local)) throw invalid('local')
    for (const k of Object.keys(input.local)) if (!LOCAL_KEYS.includes(k)) throw invalid('local.' + k)
    const alias = input.local.alias
    if (typeof alias !== 'string' || !HANDLE_RE.test(alias)) throw new Refusal(422, 'INVALID_LOCAL_ALIAS', {path: 'local.alias'})
    for (const b of ['dirty', 'read'] as const) {
      if (input.local[b] !== undefined && typeof input.local[b] !== 'boolean') throw invalid('local.' + b)
    }
    if (input.local.commit !== undefined && input.local.commit !== null && (typeof input.local.commit !== 'string' || !OBJECT_ID_RE.test(input.local.commit))) {
      throw invalid('local.commit')
    }
    for (const a of ['changedPaths', 'committedPaths', 'paths', 'staged', 'unstaged', 'untracked'] as const) {
      if (input.local[a] !== undefined && !Array.isArray(input.local[a])) throw invalid('local.' + a)
    }
    local = {...input.local, alias}
  }

  const result: ParsedReceiptPreviewRequest = {
    scope: outScope,
    requestId,
  }
  for (const k of ['handoffId', 'source', 'sources', 'url', 'urls', 'branch', 'commit', 'pr', 'issue', 'comment', 'text', 'report', 'reportId', 'receipt', 'revision', 'expectedRevision', 'decisions', 'repository'] as const) {
    const v = input[k]
    if (v !== undefined) (result as Record<string, unknown>)[k] = v
  }
  if (anchor !== undefined) result.anchor = anchor
  if (local !== undefined) result.local = local
  return result
}

// ---- Authorization helpers (same conventions as C03/C04) ----
function originTrusted(ctx: Context, options: ReceiptHostOptions | undefined, mode: 'write' | 'read'): boolean {
  const sent = ctx.request?.origin
  const configured = options?.origin
  const extra = options?.trustedOrigins ?? []
  if (configured || extra.length > 0) {
    if (typeof sent !== 'string' || sent === '') return mode === 'read'
    return sent === configured || extra.includes(sent)
  }
  return true
}

async function subjectOf(ports: ContinuityReceiptPorts, ctx: Context, mode: 'write' | 'read'): Promise<Id> {
  if (ports.sessions) {
    const rawS = mode === 'write' ? await ports.sessions.writer(ctx) : await ports.sessions.live(ctx)
    const s = rawS as unknown as {account?: {accountId?: unknown}, accountId?: unknown} | null
    const id = asId(s?.account?.accountId ?? s?.accountId)
    if (!id) throw new Refusal(401, 'SESSION_REQUIRED')
    return id
  }
  const id = asId(ctx.actor)
  if (!id) throw new Refusal(401, 'SESSION_REQUIRED')
  return id
}

async function authorizeScope(
  ports: ContinuityReceiptPorts,
  subject: Id,
  inputScope: ParsedReceiptPreviewRequest['scope'],
): Promise<{scope: Scope, project: Awaited<ReturnType<Projects['find']>>}> {
  const pid = asId(inputScope.projectId)
  if (!pid) throw invalid('projectId')
  const project = await ports.projects.find(pid)
  if (project === null || project === undefined) throw new Refusal(404, 'NOT_FOUND')
  const access = await ports.projects.access(pid, subject)
  if (access === null || access === undefined) throw new Refusal(404, 'NOT_FOUND')
  const versions = await ports.projects.versions(pid)
  if (!versions.some(v => v.versionId === inputScope.versionId)) throw new Refusal(422, 'VERSION_UNKNOWN', {path: 'versionId'})

  const bindingRepoId = project?.binding && typeof project.binding.repoId === 'string' ? project.binding.repoId : ''
  const reqRepoId = inputScope.repoId ?? ''
  if (bindingRepoId && reqRepoId && bindingRepoId !== reqRepoId) {
    throw new Refusal(422, 'REPOSITORY_OUT_OF_SCOPE', {path: 'repoId'})
  }
  const repoId = reqRepoId || bindingRepoId
  if (!repoId) throw new Refusal(422, 'REPOSITORY_REQUIRED', {path: 'repoId'})
  if (ports.repositories) {
    const repo = await ports.repositories.find(repoId as Id)
    if (repo === null || repo === undefined) throw new Refusal(422, 'REPOSITORY_UNKNOWN', {path: 'repoId'})
  }

  const scopeCandidate: Record<string, unknown> = {
    projectId: inputScope.projectId,
    versionId: inputScope.versionId,
    repoId,
    ref: inputScope.ref || 'main',
    actor: subject,
  }
  if (inputScope.taskKey) scopeCandidate.taskKey = inputScope.taskKey
  const sp = parseScope(scopeCandidate)
  if (!sp.ok) throw invalid('scope')
  return {scope: sp.value, project}
}

function toRefusal(e: unknown): never {
  if (e instanceof Refusal) throw e
  if (e instanceof ExternalInputError) throw new Refusal(422, e.code, {path: e.path})
  const msg = e instanceof Error ? e.message : String(e)
  const idx = msg.indexOf(':')
  if (idx > 0 && /^[A-Z][A-Z0-9_]{2,}$/.test(msg.slice(0, idx))) {
    throw new Refusal(422, msg.slice(0, idx), {path: msg.slice(idx + 1, idx + 100) || '$'})
  }
  throw new Refusal(422, 'INVALID_INPUT', {path: '$'})
}

async function canReadRefSafe(ports: ContinuityReceiptPorts, subject: Id, ref: Ref): Promise<boolean> {
  if (!ports.canReadRef) return true
  try {
    return (await ports.canReadRef(subject, ref)) === true
  } catch {
    return false
  }
}

async function callSourceReader<I>(port: SourceReaderPort<I>, input: I): Promise<SourceReadResult> {
  if (typeof port === 'function') return port(input)
  return port.read(input)
}

// ---- Candidate handoffIds & receipt ACL pre-pass ----
const HID_JSON_RE = /"handoffId"\s*:\s*"([^"\\\x00-\x1f]{1,200})"/g
const HID_TEXT_RE = /(?:handoffId|handoff_id|交接\s*ID)\s*[:：=#]\s*[`"']?([A-Za-z0-9][A-Za-z0-9._-]{1,127})/g

function collectHandoffIdsFromUnknown(v: unknown, out: Set<string>, depth = 0): void {
  if (depth > 5 || v === null || v === undefined) return
  if (typeof v === 'string') {
    for (const m of v.matchAll(HID_JSON_RE)) if (m[1]) out.add(m[1])
    for (const m of v.matchAll(HID_TEXT_RE)) if (m[1]) out.add(m[1])
    const t = v.trim()
    if (t.startsWith('{') && t.length < 200000) {
      try {
        collectHandoffIdsFromUnknown(JSON.parse(t), out, depth + 1)
      } catch { /* plain text stays text */ }
    }
    return
  }
  if (Array.isArray(v)) {
    for (const item of v.slice(0, 500)) collectHandoffIdsFromUnknown(item, out, depth + 1)
    return
  }
  if (isPlainObj(v)) {
    if (typeof v.handoffId === 'string' && v.handoffId.trim()) out.add(v.handoffId.trim())
    for (const k of ['receipt', 'handoff', 'source', 'receiptTemplate']) {
      if (v[k] !== undefined) collectHandoffIdsFromUnknown(v[k], out, depth + 1)
    }
  }
}

function requestMaterialInput(req: ParsedReceiptPreviewRequest): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of ['handoffId', 'source', 'sources', 'url', 'urls', 'branch', 'commit', 'pr', 'issue', 'comment', 'text', 'report', 'reportId', 'receipt', 'local'] as const) {
    const v = req[k]
    if (v !== undefined) out[k] = v
  }
  return out
}

async function loadTaskIndexRows(
  ports: ContinuityReceiptPorts,
  subject: Id,
  scope: Scope,
  extraGaps: string[],
): Promise<TaskIndexTaskEntry[]> {
  if (!ports.taskIndex) return []
  const map = new Map<string, TaskIndexTaskEntry>()
  let cursor: string | null = null
  const seen = new Set<string>()
  for (let page = 1; page <= 50; page++) {
    try {
      const query: Record<string, unknown> = {projectId: scope.projectId, versionId: scope.versionId, limit: 200, cursor}
      const res = await ports.taskIndex.scanTasks(subject, query as never) as unknown as {
        data?: TaskIndexTaskEntry[], nextCursor?: string | null, completeness?: {status?: string, gaps?: unknown[]},
      }
      for (const row of res.data ?? []) {
        if (!row || !row.key) continue
        const k = JSON.stringify([row.key.projectId, row.key.versionId, row.key.phase, row.key.taskId])
        if (!map.has(k)) map.set(k, row)
      }
      if (res.completeness?.status === 'partial') extraGaps.push('TASK_INDEX_PARTIAL')
      const next = res.nextCursor === undefined || res.nextCursor === null ? null : String(res.nextCursor)
      if (!next) break
      if (seen.has(next) || next === cursor) { extraGaps.push('TASK_INDEX_CURSOR_LOOP'); break }
      seen.add(next)
      cursor = next
    } catch {
      extraGaps.push('TASK_INDEX_UNAVAILABLE')
      break
    }
  }
  return [...map.values()]
}

function requestCacheDigest(subject: Id, req: ParsedReceiptPreviewRequest): string {
  const cleanScope: Record<string, unknown> = {projectId: req.scope.projectId, versionId: req.scope.versionId}
  if (req.scope.repoId) cleanScope.repoId = req.scope.repoId
  if (req.scope.ref) cleanScope.ref = req.scope.ref
  if (req.scope.taskKey) cleanScope.taskKey = req.scope.taskKey
  const rawObj: Record<string, unknown> = {v: 1, subject: String(subject), scope: cleanScope, requestId: req.requestId}
  for (const k of Object.keys(req) as (keyof ParsedReceiptPreviewRequest)[]) {
    if (k === 'scope' || k === 'requestId') continue
    const v = req[k]
    if (v !== undefined) rawObj[k] = v
  }
  return digestOf(JSON.parse(JSON.stringify(rawObj)))
}

// ---- Main unified receipt/external preview ----
export async function previewContinuityReceipt(
  ports: ContinuityReceiptPorts,
  ctx: Context,
  input: unknown,
  options?: ReceiptHostOptions,
): Promise<HostReceiptPreview> {
  try {
    if (!originTrusted(ctx, options, 'write')) throw new Refusal(403, 'ORIGIN_REFUSED')
    const req = parseReceiptPreviewRequest(input)
    const subject = await subjectOf(ports, ctx, 'write')
    const {scope} = await authorizeScope(ports, subject, req.scope)

    // 1. Resolve candidate handoffs from server-side store BEFORE any write (cross-project hard refusal).
    const candidateHids = new Set<string>()
    if (req.handoffId) candidateHids.add(req.handoffId)
    collectHandoffIdsFromUnknown(req.source, candidateHids)
    collectHandoffIdsFromUnknown(req.sources, candidateHids)
    collectHandoffIdsFromUnknown(req.receipt, candidateHids)
    collectHandoffIdsFromUnknown(req.text, candidateHids)

    const serverHandoffMap = new Map<string, Handoff>()
    if (ports.handoffs) {
      for (const hid of [...candidateHids].sort()) {
        const rec = await ports.handoffs.getById(hid)
        if (rec && rec.handoff) {
          const h = rec.handoff
          if (h.scope.projectId !== scope.projectId) throw new Refusal(422, 'CROSS_PROJECT_RECEIPT', {path: 'handoffId'})
          if (h.scope.repoId !== scope.repoId) throw new Refusal(422, 'REPOSITORY_OUT_OF_SCOPE', {path: 'handoffId'})
          serverHandoffMap.set(h.handoffId, h)
        }
      }
      if (ports.handoffs.listByScope) {
        const list = await ports.handoffs.listByScope(scope)
        for (const rec of list) {
          if (rec?.handoff && rec.handoff.scope.projectId === scope.projectId && rec.handoff.scope.repoId === scope.repoId) {
            if (!serverHandoffMap.has(rec.handoff.handoffId)) serverHandoffMap.set(rec.handoff.handoffId, rec.handoff)
          }
        }
      }
    }
    if (ports.listHandoffs) {
      const extraH = await ports.listHandoffs(subject, scope)
      for (const h of extraH ?? []) {
        if (h && h.scope?.projectId === scope.projectId && h.scope?.repoId === scope.repoId) {
          if (!serverHandoffMap.has(h.handoffId)) serverHandoffMap.set(h.handoffId, h)
        }
      }
    }
    // Quick check for cross-project known handoffs referenced by envelope handoff raw object (checked deeper in business too).

    // 2. Idempotency: after full auth + scope authorization, before remote reads / writes.
    const store = storeOf(ports)
    const requestKey = JSON.stringify([String(subject), scope.projectId, scope.versionId, req.requestId])
    const requestDigest = requestCacheDigest(subject, req)
    const existingReq = await store.getRequest(requestKey)
    if (existingReq) {
      if (existingReq.requestDigest !== requestDigest) throw new Refusal(409, 'RECEIPT_REQUEST_CONFLICT')
      return clone(existingReq.result)
    }

    // 3. Anchor & trusted repository resolution.
    let anchorRaw: Anchor | null = req.anchor ?? null
    if (!anchorRaw && ports.anchor) anchorRaw = await ports.anchor(subject, scope)
    if (!anchorRaw) {
      // Derive anchor from matching receipt sha+tree only when they are real full object IDs of equal length.
      if (isPlainObj(req.receipt) && typeof req.receipt.sourceSha === 'string' && typeof req.receipt.treeSha === 'string'
        && OBJECT_ID_RE.test(req.receipt.sourceSha) && req.receipt.sourceSha.length === req.receipt.treeSha.length) {
        anchorRaw = {
          baseSha: null, headSha: req.receipt.sourceSha.toLowerCase(), treeSha: req.receipt.treeSha.toLowerCase(),
          observedAt: anchorFallbackInstant(ports), bindingRevision: 1,
          planDigest: '0'.repeat(64), revision: req.revision ?? 0,
        }
      }
    }
    if (!anchorRaw) throw new Refusal(422, 'ANCHOR_REQUIRED', {path: 'anchor'})
    const anchorP = parseAnchor(anchorRaw)
    if (!anchorP.ok) throw new Refusal(422, 'INVALID_ANCHOR', {path: 'anchor'})
    const anchor = anchorP.value

    const expectedRevision = req.expectedRevision ?? req.revision ?? anchor.revision
    const extraGapsPre: string[] = []
    if (expectedRevision !== anchor.revision) extraGapsPre.push('EXPECTED_REVISION_DIFFERS_FROM_ANCHOR')

    let trustedRepo: string | null = req.repository ?? null
    if (!trustedRepo && ports.repositorySlug) trustedRepo = await ports.repositorySlug(scope)
    if (!trustedRepo && ports.repositories) {
      const r = await ports.repositories.find(scope.repoId)
      if (r && typeof r.name === 'string' && OWNER_REPO_RE.test(r.name)) trustedRepo = r.name
    }

    const taskIndexExtraGaps: string[] = []
    const taskSpecsRaw = ports.resolveTasks ? await ports.resolveTasks(subject, scope) : []
    const taskSpecs = (taskSpecsRaw ?? []).filter(t => t && t.taskKey
      && t.taskKey.projectId === scope.projectId && t.taskKey.versionId === scope.versionId) as ContinuityTaskSpec[]
    const taskIndexRows = await loadTaskIndexRows(ports, subject, scope, taskIndexExtraGaps)

    const baseKnownHandoffs = [...serverHandoffMap.values()]

    // 4. Local material normalization pass 1 (before remote reads) -> gets ImportSources and candidate refs.
    const materialInput = requestMaterialInput(req) as Parameters<typeof normalizeExternalMaterials>[0]
    const hostCheckIds = new Set<string>()
    const CMD_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/
    for (const t of taskSpecs) {
      for (const c of [...(t.criteria ?? []), ...(t.acceptance ?? [])] as ContinuityCriterionInput[]) {
        const cid = typeof c === 'string' ? c : (c && typeof c.id === 'string' ? c.id : '')
        if (cid && CMD_ID_RE.test(cid)) hostCheckIds.add(cid)
      }
    }
    for (const kh of serverHandoffMap.values()) {
      for (const a of kh.acceptance) if (CMD_ID_RE.test(a)) hostCheckIds.add(a)
    }
    const baseMatOpts = {
      scope, anchor,
      knownHandoffs: baseKnownHandoffs,
      checkIds: [...hostCheckIds],
      ...(trustedRepo ? {trustedRepository: trustedRepo} : {}),
    }
    const pass1Try = tryMat(materialInput, baseMatOpts)
    const extraGapsBeforeDecisions: string[] = [...extraGapsPre, ...taskIndexExtraGaps]

    // 5. Optional injected C02 read-only ports (outside any Store transaction, alias-only for local git).
    const sourceReads: SourceReadResult[] = []
    const diagnostics: SourceDiagnostic[] = []
    const remoteObservations: Observation[] = []

    const ghSources = pass1Try.ok
      ? pass1Try.value.importSources.filter(s => s.kind === 'githubRef' || s.kind === 'commit' || s.kind === 'pr' || s.kind === 'issue' || s.kind === 'comment')
      : []
    if (ports.github && trustedRepo && ghSources.length > 0) {
      try {
        const sr = await callSourceReader(ports.github, {
          scope, repository: trustedRepo, sources: ghSources as ImportSource[], includeLists: false, includeDependencies: false,
        })
        sourceReads.push(sr)
        diagnostics.push(...sr.diagnostics)
        remoteObservations.push(...sr.observations)
      } catch {
        extraGapsBeforeDecisions.push('GITHUB_SOURCE_READ_FAILED')
      }
    }
    if (ports.local && req.local && req.local.read === true && typeof req.local.alias === 'string') {
      try {
        const sr = await callSourceReader(ports.local, {scope, alias: req.local.alias} as LocalGitInput)
        sourceReads.push(sr)
        diagnostics.push(...sr.diagnostics)
        remoteObservations.push(...sr.observations)
      } catch {
        extraGapsBeforeDecisions.push('LOCAL_SOURCE_READ_FAILED')
      }
    }

    // 6. Two-pass ACL precomputation for receipt links (C04 pattern), then final material normalization.
    const aclMap = new Map<string, boolean>()
    if (ports.canReadRef && pass1Try.ok) {
      const candidateRefs = new Map<string, Ref>()
      for (const r of pass1Try.value.receipts) for (const ref of r.links) candidateRefs.set(ref.refId, ref)
      for (const [refId, ref] of candidateRefs) {
        aclMap.set(refId, await canReadRefSafe(ports, subject, ref))
      }
    }
    const canUseRef = ports.canReadRef ? (ref: Ref) => aclMap.get(ref.refId) === true : undefined

    const matOpts = {
      ...baseMatOpts,
      ...(canUseRef ? {canUseRef} : {}),
      ...(remoteObservations.length > 0 ? {remoteObservations} : {}),
    }
    const matTry = tryMat(materialInput, matOpts)
    if (!matTry.ok) throw new Refusal(422, matTry.error.code, {path: matTry.error.path})
    const bundle: MaterialBundle = matTry.value

    // Server-side handoffs for reconcile: merge store-authoritative + normalized envelope handoffs (same project only).
    const reconcileHandoffMap = new Map<string, Handoff>()
    for (const h of bundle.handoffs) if (h.scope.projectId === scope.projectId) reconcileHandoffMap.set(h.handoffId, h)
    for (const [id, h] of serverHandoffMap) reconcileHandoffMap.set(id, h)
    const reconcileHandoffs = [...reconcileHandoffMap.values()].sort((a, b) => (a.handoffId < b.handoffId ? -1 : a.handoffId > b.handoffId ? 1 : 0))

    // Server-only independent evidence (NEVER from client request body).
    const evidenceList: Evidence[] = []
    if (ports.listEvidence) {
      try {
        const rawEv = await ports.listEvidence(subject, scope)
        for (const e of rawEv ?? []) {
          const ep = parseEvidence(e)
          if (ep.ok && ep.value.taskKey.projectId === scope.projectId && ep.value.taskKey.versionId === scope.versionId) {
            evidenceList.push(ep.value)
          }
        }
      } catch {
        extraGapsBeforeDecisions.push('VERIFIER_EVIDENCE_READ_FAILED')
      }
    }
    evidenceList.sort((a, b) => (a.evidenceId < b.evidenceId ? -1 : a.evidenceId > b.evidenceId ? 1 : 0))

    const coverageReads: Coverage[] = sourceReads.map(r => r.coverage)
    const mergedReadCoverage = coverageReads.length > 0 ? combineCoverage(coverageReads) : undefined
    const sourceDigestFromReads = sourceReads.length > 0 ? digestOf({reads: sourceReads.map(r => r.sourceDigest).sort()}) : undefined

    const recInput: ReconcileInput = {
      scope,
      anchor,
      observations: bundle.observations,
      handoffs: reconcileHandoffs,
      receipts: bundle.receipts,
      tasks: taskSpecs,
      taskIndex: taskIndexRows,
      evidence: evidenceList,
      ...(mergedReadCoverage ? {coverage: mergedReadCoverage} : {}),
      ...(sourceDigestFromReads ? {sourceDigest: sourceDigestFromReads} : {}),
      ...(sourceReads.length > 0 ? {sourceRead: {
        headSha: sourceReads.find(r => r.headSha)?.headSha ?? null,
        treeSha: sourceReads.find(r => r.treeSha)?.treeSha ?? null,
        baseSha: sourceReads.find(r => r.baseSha)?.baseSha ?? null,
        mappingFrozen: sourceReads.some(r => r.mappingFrozen),
        ...(mergedReadCoverage ? {coverage: mergedReadCoverage} : {}),
      }} : {}),
      mappingFrozen: sourceReads.some(r => r.mappingFrozen),
      policyVersion: REPORT_POLICY_VERSION,
      ttlMs: 15 * 60 * 1000,
    }
    const rec = reconcileContinuity(recInput)

    // Compute verifier-fail criterion ids per matched source (current candidate = anchor head/tree) for claim conflicts.
    const extraFailedChecks: Record<string, string[]> = {}
    const failCriteriaForTask = (tk: TaskKey): string[] => evidenceList
      .filter(e => e.kind === 'RECEIPT' && e.result === 'FAIL'
        && e.taskKey.projectId === tk.projectId && e.taskKey.versionId === tk.versionId
        && e.taskKey.phase === tk.phase && e.taskKey.taskId === tk.taskId
        && e.sourceSha === anchor.headSha && e.treeSha === anchor.treeSha)
      .map(e => e.criterionId)
    if (evidenceList.length > 0) {
      const matchedKeysBySource = new Map<string, TaskKey[]>()
      for (const m of rec.proposal.matches) {
        const arr = matchedKeysBySource.get(String(m.sourceId)) ?? []
        arr.push(m.taskKey)
        matchedKeysBySource.set(String(m.sourceId), arr)
      }
      for (const [sid, tks] of matchedKeysBySource) {
        const ids = tks.flatMap(tk => failCriteriaForTask(tk))
        if (ids.length > 0) extraFailedChecks[sid] = [...new Set(ids)].sort()
      }
    }

    // 7. Traceable HUMAN decisions (server-injected actor, origin, stable id; store dedup by decisionId).
    const allowedTargetMap = new Map<string, TaskKey>()
    const addAllowed = (k: TaskKey | undefined) => {
      if (!k || k.projectId !== scope.projectId || k.versionId !== scope.versionId) return
      const ks = `${k.projectId}/${k.versionId}/${k.phase}/${k.taskId}`
      if (!allowedTargetMap.has(ks)) allowedTargetMap.set(ks, {...k})
    }
    for (const t of taskSpecs) addAllowed(t.taskKey)
    for (const r of taskIndexRows) addAllowed(r.key)
    for (const h of reconcileHandoffs) addAllowed(h.taskKey)
    if (scope.taskKey) addAllowed(scope.taskKey)

    const nowIso = clockInstant(ports, anchor)
    const normD = normalizeDecisionInputs(req.decisions ?? [], {
      scope, actor: subject, allowedTaskKeys: [...allowedTargetMap.values()], now: nowIso,
    })
    if (!normD.ok) throw new Refusal(422, normD.error.code, {path: normD.error.path})

    const submittedBySource = new Map<string, PreviewDecision>()
    for (const d of normD.decisions) {
      const storedD = await store.putDecisionIfAbsent(d, scope)
      submittedBySource.set(storedD.sourceId, storedD)
    }

    const currentSourceIds = new Set<string>(bundle.observations.map(o => String(o.stableId)))
    const activeBySource = new Map<string, PreviewDecision>()
    const allStored = await store.listDecisions(scope)
    for (const recD of allStored) {
      const sid = String(recD.decision.sourceId)
      if (currentSourceIds.has(sid)) activeBySource.set(sid, recD.decision)
    }
    for (const [sid, d] of submittedBySource) {
      if (currentSourceIds.has(sid)) activeBySource.set(sid, d)
    }
    const decisionsToApply = [...activeBySource.values()]

    const view = buildExternalPreviewView({
      scope,
      anchor,
      reconcile: rec,
      observations: bundle.observations,
      materials: bundle.materials,
      extraGaps: [...bundle.extraGaps, ...extraGapsBeforeDecisions],
      decisions: decisionsToApply,
      expectedRevision,
      extraFailedChecks,
    })

    // Persist non-excluded pending clues idempotently (no partial writes before this point).
    const persistedClues: PendingClue[] = []
    for (const clue of view.pendingClues) {
      const stored = await store.putClueIfAbsent(clue)
      persistedClues.push(stored)
    }
    persistedClues.sort((a, b) => (a.clueId < b.clueId ? -1 : a.clueId > b.clueId ? 1 : 0))

    const activeTaskKeys = new Set<string>()
    for (const m of view.proposal.matches) activeTaskKeys.add(keyStr(m.taskKey))
    const candidates = rec.candidates
      .filter(c => !view.items.some(i => i.sourceId === c.sourceId && i.excluded))
      .map(c => ({...c}))

    const tasksView: TaskAssessmentView[] = rec.tasks.map(t => ({
      taskKey: {...t.taskKey}, progress: t.progress, reconciliation: t.reconciliation,
      codes: [...t.codes], reasons: [...t.reasons], evidenceIds: [...t.evidenceIds],
    }))

    const result: HostReceiptPreview = {
      schemaVersion: 1,
      previewId: view.proposal.previewId,
      sourceDigest: view.proposal.sourceDigest,
      proposal: view.proposal,
      decisions: view.decisions,
      items: view.items,
      claimConflicts: view.claimConflicts,
      allClaimConflicts: view.allClaimConflicts,
      pendingClues: persistedClues,
      pendingDecisions: view.pendingDecisions,
      readyForConfirmation: view.readyForConfirmation,
      coverage: rec.coverage,
      mappingFrozen: view.mappingFrozen,
      canAdvanceWatermark: false,
      verifierProof: false,
      tasks: tasksView,
      snapshotTasks: rec.snapshotTasks.map(st => ({...st, evidenceIds: [...st.evidenceIds], taskKey: {...st.taskKey}})),
      candidates,
      unverifiedLinks: bundle.unverifiedLinks,
      diagnostics: mergeDiagnostics(diagnostics),
      deduplicatedCount: bundle.deduplicatedCount,
      refsFiltered: bundle.refsFiltered,
    }

    const saved = await store.putRequestIfAbsent({
      requestKey,
      requestDigest,
      result: clone(result),
      createdAt: nowIso,
    })
    if (saved.requestDigest !== requestDigest) throw new Refusal(409, 'RECEIPT_REQUEST_CONFLICT')
    return clone(saved.result)
  } catch (e) {
    toRefusal(e)
  }
}

function keyStr(k: TaskKey): string {
  return `${k.projectId}/${k.versionId}/${k.phase}/${k.taskId}`
}

function clockInstant(ports: ContinuityReceiptPorts, anchor: Anchor): string {
  const raw = ports.clock ? ports.clock() : anchor.observedAt
  const t = Date.parse(raw)
  return Number.isNaN(t) ? anchor.observedAt : new Date(t).toISOString()
}

function anchorFallbackInstant(ports: ContinuityReceiptPorts): string {
  return ports.clock ? new Date(Date.parse(ports.clock())).toISOString() : '2026-01-01T00:00:00.000Z'
}

function mergeDiagnostics(list: readonly SourceDiagnostic[]): SourceDiagnostic[] {
  const map = new Map<string, SourceDiagnostic>()
  for (const d of list) {
    const k = `${d.code}|${d.resource}|${String(d.status)}`
    if (!map.has(k)) map.set(k, {...d})
  }
  return [...map.values()].sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
}

function tryMat(input: Parameters<typeof normalizeExternalMaterials>[0], options: Parameters<typeof normalizeExternalMaterials>[1]):
  {ok: true, value: MaterialBundle} | {ok: false, error: {code: string, path: string}} {
  try {
    return {ok: true, value: normalizeExternalMaterials(input, options)}
  } catch (e) {
    if (e instanceof ExternalInputError) return {ok: false, error: {code: e.code, path: e.path}}
    return {ok: false, error: {code: 'MATERIAL_NORMALIZE_FAILED', path: '$'}}
  }
}

// ---- Read persisted pending clues for scope (refresh/reload lookup) ----
export async function listContinuityReceiptClues(
  ports: ContinuityReceiptPorts,
  ctx: Context,
  query: unknown,
  options?: ReceiptHostOptions,
): Promise<{schemaVersion: 1, clues: PendingClue[], scope: Scope}> {
  if (!originTrusted(ctx, options, 'read')) throw new Refusal(403, 'ORIGIN_REFUSED')
  const subject = await subjectOf(ports, ctx, 'read')
  if (!isPlainObj(query)) throw invalid('$')
  const projectId = typeof query.projectId === 'string' ? query.projectId : (isPlainObj(query.scope) && typeof query.scope.projectId === 'string' ? query.scope.projectId : '')
  const versionId = typeof query.versionId === 'string' ? query.versionId : (isPlainObj(query.scope) && typeof query.scope.versionId === 'string' ? query.scope.versionId : '')
  const repoId = typeof query.repoId === 'string' ? query.repoId : (isPlainObj(query.scope) && typeof query.scope.repoId === 'string' ? query.scope.repoId : undefined)
  const ref = typeof query.ref === 'string' ? query.ref : (isPlainObj(query.scope) && typeof query.scope.ref === 'string' ? query.scope.ref : undefined)
  if (!projectId) throw invalid('projectId')
  if (!versionId) throw invalid('versionId')
  const inScope: ParsedReceiptPreviewRequest['scope'] = {projectId, versionId}
  if (repoId) inScope.repoId = repoId
  if (ref) inScope.ref = ref
  const {scope} = await authorizeScope(ports, subject, inScope)
  const store = storeOf(ports)
  const clues = await store.listClues(scope)
  return {schemaVersion: 1, clues, scope}
}

// L2 aliases (C06 routes / C09 CLI can bind directly to these).
export const submitContinuityReceipt = previewContinuityReceipt
export const createContinuityReceiptPreview = previewContinuityReceipt
export const previewUnifiedReceipt = previewContinuityReceipt
