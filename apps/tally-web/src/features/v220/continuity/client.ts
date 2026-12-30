// R8.1 C08 continuity web client and pure view-model (plain .ts, browser-safe, no JSX/Node imports).
// Reuses C07 next transport (createHttpProjectActionPorts), C05 receipt transport and C04 handoff
// transport so Workbench and Chat consume the exact same Host endpoints and envelopes.
import {parseRead, parseTaskKey} from '../../../../../../packages/tally-contracts/src/index.ts'
import type {TaskKey} from '../../../../../../packages/tally-contracts/src/index.ts'
import {parseProposal, parseSnapshot} from '../../../../../../packages/tally-contracts/src/continuity/index.ts'
import type {ImportSource, NextSuggestion, Proposal, Snapshot, SnapshotTask, Coverage, PendingDecision} from '../../../../../../packages/tally-contracts/src/continuity/index.ts'
import {parseProjectNextResult, isSafeTargetHref} from '../../../../../../packages/tally-engineering-business/src/continuity/intent.ts'
import type {ProjectIntentKind, ProjectNextCard, ProjectNextRequest, ProjectNextResult} from '../../../../../../packages/tally-engineering-business/src/continuity/intent.ts'
import {createHttpReceiptPorts, unwrapReceiptPreview} from '../../../../../../packages/tally-engineering-business/src/continuity/report.ts'
import type {ReceiptClientPorts, PreviewDecision, ReceiptPreviewItem} from '../../../../../../packages/tally-engineering-business/src/continuity/report.ts'
import {createHttpProjectActionPorts} from '../conversations/continuity.ts'
import {createHttpHandoffPorts} from '../task-detail/handoff.ts'
import {
  UNMATCHED_MATERIAL_ACTION, materialBriefFromCard, materialBriefsFromProposal,
} from '../../../../../../packages/tally-engineering-business/src/continuity/material-brief.ts'
import type {MaterialBriefView} from '../../../../../../packages/tally-engineering-business/src/continuity/material-brief.ts'
import type {FetchLike, HandoffClientPorts, HttpLike} from '../task-detail/handoff.ts'
import type {NodeSpec, Status} from '../tasks/index.ts'

export type {Proposal, Snapshot, SnapshotTask, TaskKey, ProjectNextRequest, ProjectNextResult, ProjectNextCard}
export type {MaterialBriefView}
export {UNMATCHED_MATERIAL_ACTION}

export type ContinuityScopeInput = {
  projectId?: string
  versionId?: string
  repoId?: string
  ref?: string
}

export type ContinuityUninitialized = {
  schemaVersion?: 1
  kind: 'UNINITIALIZED'
  initialized?: false
  projectId: string
  versionId: string
  repoId: string
  ref: string
  bindingRevision: number
  revision: number
  offline?: boolean
  incomplete?: boolean
  reason?: string
  coverage?: Snapshot['coverage']
  gaps: string[]
  capabilityGaps?: string[]
}

export type ContinuityState = Snapshot | ContinuityUninitialized

export function isInitializedSnapshot(v: unknown): v is Snapshot {
  return !!v && typeof v === 'object' && (v as {kind?: unknown}).kind !== 'UNINITIALIZED' && Array.isArray((v as Snapshot).tasks) && typeof (v as Snapshot).revision === 'number'
}

export type ScopeTaskRow = {
  key: TaskKey
  status: 'CANCELLED' | 'REQUESTED' | 'RUNNING' | 'FAILED' | 'SUCCEEDED'
  startedAt: string | null
  completedAt: string | null
  attempts: number
}

export type ApplyPreviewLike = {
  previewId: string
  sourceDigest: string
  expectedRevision: number
  scope: ContinuityScopeInput
  decisions?: readonly Record<string, unknown>[]
  excludedSourceIds?: readonly string[]
}

export type PreviewClientInput = {
  scope: ContinuityScopeInput
  revision?: number
  expectedRevision?: number
  sources?: ImportSource[]
  local?: Record<string, unknown>
  github?: Record<string, unknown> | false
  rootRef?: string
  decisions?: readonly Record<string, unknown>[]
  repository?: string
  includeCandidates?: boolean
}

export type CandidatePreviewDetail = {
  proposal: Proposal
  items: ReceiptPreviewItem[]
  decisions: PreviewDecision[]
  decisionHistory: PreviewDecision[]
  candidates: readonly Record<string, unknown>[]
  tasks: {taskKey: TaskKey, title?: string}[]
  pendingDecisions: readonly PendingDecision[]
  readyForConfirmation: boolean
  coverage: Coverage | null
}

export type ApplyClientInput = {
  scope: ContinuityScopeInput
  previewId: string
  sourceDigest: string
  expectedRevision: number
  requestId?: string
  decisions?: readonly Record<string, unknown>[]
}

export type RestoreClientInput = {
  scope: ContinuityScopeInput
  targetRevision: number
  expectedRevision: number
  requestId?: string
}

export type StageGraphView = {
  nodes: NodeSpec[]
  status: Record<string, Status>
  revision?: number
}

export type ContinuityHttpOptions = {
  http?: HttpLike
  fetchLike?: FetchLike
  baseUrl?: string
  csrfToken?: string
}

export type ContinuityClient = {
  state(input: {projectId: string, versionId: string, repoId?: string, ref?: string}): Promise<ContinuityState>
  next(input: ProjectNextRequest): Promise<ProjectNextResult>
  preview(input: PreviewClientInput): Promise<Proposal>
  getPreview?(input: {previewId: string, scope: ContinuityScopeInput}): Promise<CandidatePreviewDetail>
  previewDetail?(input: PreviewClientInput): Promise<CandidatePreviewDetail>
  apply(input: ApplyClientInput): Promise<Snapshot>
  applyPreview(payload: ApplyPreviewLike, options?: {requestId?: string}): Promise<Snapshot>
  restore(input: RestoreClientInput): Promise<Snapshot>
  nextAfterSnapshot(scope: ContinuityScopeInput, snapshot: Snapshot, options?: {lang?: string, intent?: ProjectIntentKind, candidateVersions?: string[], requestId?: string}): Promise<ProjectNextResult>
  readTasks(input: {projectId: string, versionId: string}): Promise<ScopeTaskRow[]>
  stage(input: {projectId: string, versionId: string, phase: string, repoId?: string, ref?: string}): Promise<StageGraphView | null>
  handoff: HandoffClientPorts
  receipt: ReceiptClientPorts
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const DECISION_ACTIONS = ['INCLUDE', 'EXCLUDE', 'REMAP', 'CLASSIFY'] as const
const TASK_STATUSES = ['CANCELLED', 'REQUESTED', 'RUNNING', 'FAILED', 'SUCCEEDED'] as const
const PHASES = ['requirements', 'architecture', 'implementation', 'testing', 'operations'] as const
const HASH64 = /^[a-f0-9]{64}$/

function cleanIdText(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

// Only exact Host scope fields; actor and any caller extras are never forwarded from browser.
function scopeBodyForState(scope: ContinuityScopeInput): {projectId: string, versionId: string, repoId?: string, ref: string} {
  const projectId = cleanIdText(scope.projectId), versionId = cleanIdText(scope.versionId)
  if (!projectId || !versionId) throw new Error('INVALID_SCOPE')
  const repoId = cleanIdText(scope.repoId)
  const ref = cleanIdText(scope.ref) || 'main'
  return {projectId, versionId, ...(repoId && repoId !== 'unbound' ? {repoId} : {}), ref}
}

// Default {projectId, versionId} matches direct C07 next and Workbench/Chat cardId parity; non-main branch
// scopes forward ref/repoId so next reads the exact same Snapshot scope as state/preview.
function scopeBodyForNext(scope: ContinuityScopeInput): ProjectNextRequest['scope'] {
  const projectId = cleanIdText(scope.projectId), versionId = cleanIdText(scope.versionId)
  const repoId = cleanIdText(scope.repoId), ref = cleanIdText(scope.ref)
  return {
    ...(projectId ? {projectId} : {}),
    ...(versionId ? {versionId} : {}),
    ...(ref && ref !== 'main' ? {...(repoId && repoId !== 'unbound' ? {repoId} : {}), ref} : {}),
  }
}

// Parse explicit repoId/ref scope parameters carried on a shell hash URL.
// Only plain opaque repo ids and safe git ref names pass; URLs, whitespace and control chars are dropped.
export function parseContinuityHashScope(hash: string): {repoId?: string, ref?: string} {
  const q = String(hash ?? '').split('?')[1] ?? ''
  const out: {repoId?: string, ref?: string} = {}
  let params: URLSearchParams
  try { params = new URLSearchParams(q) } catch { return out }
  const repoId = params.get('repoId') ?? ''
  const ref = params.get('ref') ?? ''
  if (repoId && repoId.length <= 128 && !/[\s\x00-\x1f\x7f/\\]/.test(repoId)) out.repoId = repoId
  if (ref && ref.length <= 255 && !/[\s\x00-\x1f\x7f]/.test(ref) && !ref.includes('://')) out.ref = ref
  return out
}

// Append validated repoId/ref to a hash route, reusing parseContinuityHashScope validation and
// replacing same-named parameters instead of duplicating them (ref may contain "/", never a URL).
// Existing non-scope query pairs are preserved verbatim (no URLSearchParams space-to-plus re-encoding).
export function appendScopeParams(baseHash: string, params: {repoId?: string, ref?: string}): string {
  const raw = String(baseHash ?? '')
  const at = raw.indexOf('?')
  const head = at < 0 ? raw : raw.slice(0, at)
  const query = at < 0 ? '' : raw.slice(at + 1)
  const candidate = new URLSearchParams()
  if (typeof params?.repoId === 'string' && params.repoId) candidate.set('repoId', params.repoId)
  if (typeof params?.ref === 'string' && params.ref) candidate.set('ref', params.ref)
  const clean = parseContinuityHashScope('#/s' + (candidate.size ? '?' + candidate.toString() : ''))
  const kept: string[] = []
  for (const pair of query.split('&')) {
    if (!pair) continue
    const eq = pair.indexOf('=')
    let key = eq < 0 ? pair : pair.slice(0, eq)
    try { key = decodeURIComponent(key) } catch { /* keep raw key */ }
    if (key === 'repoId' || key === 'ref') continue
    kept.push(pair)
  }
  if (clean.repoId) kept.push('repoId=' + encodeURIComponent(clean.repoId))
  if (clean.ref) kept.push('ref=' + encodeURIComponent(clean.ref))
  return head + (kept.length ? '?' + kept.join('&') : '')
}

function unwrapTransport(res: unknown): unknown {
  if (isObj(res)) {
    if (res.ok === false) {
      const f = isObj(res.failure) ? res.failure : {}
      throw new Error(typeof f.code === 'string' && f.code ? f.code : 'CONTINUITY_HTTP_FAILED')
    }
    if (res.ok === true && 'value' in res) return res.value
  }
  return res
}

function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']'
  if (isObj(v)) return '{' + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + canonicalJson(v[k])).join(',') + '}'
  return JSON.stringify(v)
}

function fnv1a32(s: string, seed: number): string {
  let h = seed >>> 0
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

export function deterministicRequestId(prefix: string, payload: unknown): string {
  const canon = canonicalJson(payload)
  return 'rq-c08-' + prefix + '-' + fnv1a32(canon, 0x811c9dc5) + fnv1a32(canon, 0x9e3779b9)
}

function canonicalTaskKeys(keys: TaskKey[]): TaskKey[] {
  const seen = new Map<string, TaskKey>()
  for (const k of keys) {
    const id = `${k.projectId}/${k.versionId}/${k.phase}/${k.taskId}`
    if (!seen.has(id)) seen.set(id, {projectId: k.projectId, versionId: k.versionId, phase: k.phase, taskId: k.taskId})
  }
  return [...seen.values()].sort((a, b) => {
    const x = `${a.phase}/${a.taskId}`, y = `${b.phase}/${b.taskId}`
    return x < y ? -1 : x > y ? 1 : 0
  })
}

export function cleanApplyDecisions(
  raw: readonly Record<string, unknown>[] | undefined,
  excludedSourceIds: readonly string[] | undefined,
  scope: {projectId: string, versionId: string},
): Record<string, unknown>[] {
  if (!scope.projectId || !scope.versionId) throw new Error('INVALID_SCOPE')
  const bySource = new Map<string, Record<string, unknown>>()
  const addItem = (item: Record<string, unknown>) => {
    const sourceId = cleanIdText(item.sourceId)
    if (!sourceId || sourceId.length > 256 || /[\x00-\x1f\x7f]/.test(sourceId)) throw new Error('INVALID_DECISION')
    const action = cleanIdText(item.action).toUpperCase()
    if (!(DECISION_ACTIONS as readonly string[]).includes(action)) throw new Error('INVALID_DECISION')
    const act = action as (typeof DECISION_ACTIONS)[number]
    if (act === 'EXCLUDE') {
      bySource.set(sourceId, {sourceId, action: act, ...(typeof item.reason === 'string' && item.reason.trim() ? {reason: item.reason.trim().slice(0, 500)} : {})})
      return
    }
    const rawKeys: unknown[] = []
    if (item.taskKeys !== undefined) {
      if (!Array.isArray(item.taskKeys)) throw new Error('INVALID_DECISION')
      rawKeys.push(...item.taskKeys)
    }
    if (item.taskKey !== undefined) rawKeys.push(item.taskKey)
    if (!rawKeys.length && act !== 'CLASSIFY') throw new Error('DECISION_TASK_REQUIRED')
    if (rawKeys.length > 50) throw new Error('DECISION_TASK_REQUIRED')
    const parsed: TaskKey[] = []
    for (const rk of rawKeys) {
      const pk = parseTaskKey(rk)
      if (!pk.ok) throw new Error('DECISION_TASK_KEY')
      if (pk.value.projectId !== scope.projectId || pk.value.versionId !== scope.versionId) throw new Error('DECISION_TARGET_OUT_OF_SCOPE')
      parsed.push(pk.value)
    }
    bySource.set(sourceId, {
      sourceId, action: act, taskKeys: canonicalTaskKeys(parsed),
      ...(typeof item.reason === 'string' && item.reason.trim() ? {reason: item.reason.trim().slice(0, 500)} : {}),
    })
  }
  for (const item of raw ?? []) {
    if (!isObj(item)) throw new Error('INVALID_DECISION')
    addItem(item)
  }
  for (const rawId of excludedSourceIds ?? []) {
    const sourceId = cleanIdText(rawId)
    if (sourceId && !bySource.has(sourceId)) bySource.set(sourceId, {sourceId, action: 'EXCLUDE'})
  }
  return [...bySource.values()].sort((a, b) => (String(a.sourceId) < String(b.sourceId) ? -1 : String(a.sourceId) > String(b.sourceId) ? 1 : 0))
}

function verifySnapshotScope(snap: Snapshot, scope: {projectId: string, versionId: string}): void {
  for (const t of snap.tasks) {
    if (t.taskKey.projectId !== scope.projectId || t.taskKey.versionId !== scope.versionId) throw new Error('SCOPE_MISMATCH')
  }
  for (const h of snap.activeHandoffs) {
    if (h.scope.projectId !== scope.projectId || h.scope.versionId !== scope.versionId) throw new Error('SCOPE_MISMATCH')
  }
  for (const d of snap.pendingDecisions) {
    for (const k of d.candidates) if (k.projectId !== scope.projectId || k.versionId !== scope.versionId) throw new Error('SCOPE_MISMATCH')
  }
}

function validRequestId(v: string): string {
  if (typeof v !== 'string' || !v.trim() || v.length > 200 || /[\x00-\x1f\x7f]/.test(v)) throw new Error('INVALID_REQUEST_ID')
  return v
}

export function createContinuityClient(options: ContinuityHttpOptions = {}): ContinuityClient {
  const baseUrl = (options.baseUrl ?? '/api/v1').replace(/\/+$/, '')
  const fetchFn: FetchLike = options.fetchLike ?? (async (url, init) => {
    if (typeof globalThis.fetch !== 'function') throw new Error('FETCH_UNAVAILABLE')
    const r = await globalThis.fetch(url, init)
    return {status: r.status, text: () => r.text()}
  })

  async function send(method: 'GET' | 'POST', apiPath: string, body?: unknown): Promise<unknown> {
    if (options.http) {
      const raw = method === 'GET'
        ? await options.http.read(apiPath)
        : await options.http.write(apiPath, body, options.csrfToken, 'POST')
      return unwrapTransport(raw)
    }
    const headers: Record<string, string> = {}
    if (method === 'POST') {
      headers['content-type'] = 'application/json'
      if (options.csrfToken !== undefined) headers['x-csrf-token'] = options.csrfToken
    }
    const res = await fetchFn(baseUrl + apiPath, {
      method, headers, credentials: 'same-origin',
      ...(body !== undefined ? {body: JSON.stringify(body)} : {}),
    })
    const text = await res.text()
    let parsed: unknown = undefined
    try { parsed = text ? JSON.parse(text) : undefined } catch { parsed = undefined }
    if (res.status < 200 || res.status >= 300) {
      const code = isObj(parsed) && isObj(parsed.error) && typeof parsed.error.code === 'string'
        ? parsed.error.code
        : (res.status === 401 ? 'SESSION_REQUIRED' : 'CONTINUITY_HTTP_' + res.status)
      throw new Error(code)
    }
    if (parsed === undefined) throw new Error('BAD_REPLY')
    return parsed
  }

  const httpPorts = createHttpProjectActionPorts({
    ...(options.http ? {http: options.http} : {}),
    ...(options.fetchLike ? {fetchLike: options.fetchLike} : {}),
    ...(options.baseUrl ? {baseUrl: options.baseUrl} : {}),
    ...(options.csrfToken !== undefined ? {csrfToken: options.csrfToken} : {}),
  })

  async function doApply(input: ApplyClientInput, cleanedDecisions: Record<string, unknown>[], requestId: string): Promise<Snapshot> {
    const scopeBody = scopeBodyForState(input.scope)
    if (cleanIdText(input.previewId) === '') throw new Error('INVALID_PREVIEW_ID')
    if (!HASH64.test(input.sourceDigest)) throw new Error('INVALID_SOURCE_DIGEST')
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) throw new Error('REVISION_INVALID')
    const body = {
      scope: scopeBody, previewId: input.previewId, sourceDigest: input.sourceDigest,
      expectedRevision: input.expectedRevision, requestId: validRequestId(requestId), decisions: cleanedDecisions,
    }
    const raw = await send('POST', '/continuity/apply', body)
    const parsed = parseSnapshot(raw)
    if (!parsed.ok) throw new Error('INVALID_SNAPSHOT')
    verifySnapshotScope(parsed.value, scopeBody)
    if (parsed.value.revision !== input.expectedRevision + 1) throw new Error('REVISION_MISMATCH')
    return parsed.value
  }

  async function getPreviewImpl(input: {previewId: string, scope: ContinuityScopeInput}): Promise<CandidatePreviewDetail> {
    const scopeBody = scopeBodyForState(input.scope)
    const previewId = cleanIdText(input.previewId)
    if (!previewId || previewId.length > 200) throw new Error('INVALID_PREVIEW_ID')
    const params = new URLSearchParams({projectId: scopeBody.projectId, versionId: scopeBody.versionId, ref: scopeBody.ref, previewId})
    if (scopeBody.repoId) params.set('repoId', scopeBody.repoId)
    const raw = await send('GET', '/continuity/preview?' + params.toString())
    if (!isObj(raw)) throw new Error('INVALID_PREVIEW_DETAIL')
    const u = unwrapReceiptPreview(raw)
    if (!u.proposal) throw new Error('INVALID_PROPOSAL')
    const p = u.proposal
    if (p.scope.projectId !== scopeBody.projectId || p.scope.versionId !== scopeBody.versionId) throw new Error('SCOPE_MISMATCH')
    if (scopeBody.repoId && p.scope.repoId !== scopeBody.repoId) throw new Error('SCOPE_MISMATCH')
    if (p.scope.ref !== scopeBody.ref) throw new Error('SCOPE_MISMATCH')
    const tasks: {taskKey: TaskKey, title?: string}[] = []
    if (Array.isArray(raw.tasks)) {
      for (const t of raw.tasks) {
        if (!isObj(t)) continue
        const pk = parseTaskKey(t.taskKey)
        if (!pk.ok || pk.value.projectId !== scopeBody.projectId || pk.value.versionId !== scopeBody.versionId) continue
        tasks.push({taskKey: pk.value, ...(typeof t.title === 'string' ? {title: t.title} : {})})
      }
    }
    const decisions: PreviewDecision[] = u.decisions
    const decisionHistory = Array.isArray(raw.decisionHistory)
      ? raw.decisionHistory.flatMap(d => (isObj(d) && typeof d.sourceId === 'string' ? [{
        decisionId: String(d.decisionId ?? '') as PreviewDecision['decisionId'],
        sourceId: String(d.sourceId) as PreviewDecision['sourceId'],
        action: (DECISION_ACTIONS as readonly string[]).includes(String(d.action)) ? d.action as PreviewDecision['action'] : 'CLASSIFY',
        taskKeys: Array.isArray(d.taskKeys) ? d.taskKeys.flatMap(k => { const r = parseTaskKey(k); return r.ok ? [r.value] : [] }) : [],
        decidedBy: String(d.decidedBy ?? '') as PreviewDecision['decidedBy'],
        origin: 'HUMAN' as const,
        reason: typeof d.reason === 'string' ? d.reason : '',
        decidedAt: typeof d.decidedAt === 'string' ? d.decidedAt : p.anchor.observedAt,
      }] : []))
      : []
    return {
      proposal: p, items: u.items, decisions, decisionHistory,
      candidates: Array.isArray(raw.candidates) ? raw.candidates.filter(isObj) : [],
      tasks,
      pendingDecisions: Array.isArray(raw.pendingDecisions) ? raw.pendingDecisions as PendingDecision[] : [],
      readyForConfirmation: u.readyForConfirmation,
      coverage: isObj(raw.coverage) ? raw.coverage as unknown as Coverage : null,
    }
  }

  const client: ContinuityClient = {
    async state(input) {
      const scopeBody = scopeBodyForState(input)
      const params = new URLSearchParams()
      params.set('projectId', scopeBody.projectId)
      params.set('versionId', scopeBody.versionId)
      if (scopeBody.repoId) params.set('repoId', scopeBody.repoId)
      params.set('ref', scopeBody.ref)
      const raw = await send('GET', '/continuity/state?' + params.toString())
      if (!isObj(raw)) throw new Error('INVALID_STATE')
      if (raw.kind === 'UNINITIALIZED') {
        if (raw.projectId !== scopeBody.projectId || raw.versionId !== scopeBody.versionId) throw new Error('SCOPE_MISMATCH')
        if (!Array.isArray(raw.gaps)) throw new Error('INVALID_STATE')
        return raw as unknown as ContinuityUninitialized
      }
      const parsed = parseSnapshot(raw)
      if (!parsed.ok) throw new Error('INVALID_SNAPSHOT')
      verifySnapshotScope(parsed.value, scopeBody)
      return parsed.value
    },

    async next(input) {
      const req: ProjectNextRequest = {
        ...input,
        scope: scopeBodyForNext(input.scope ?? {}),
        intent: input.intent,
      }
      if (req.taskKey) {
        const tk = parseTaskKey(req.taskKey)
        if (!tk.ok) throw new Error('TASK_OUT_OF_SCOPE')
        if (req.scope.projectId && tk.value.projectId !== req.scope.projectId) throw new Error('TASK_OUT_OF_SCOPE')
        if (req.scope.versionId && tk.value.versionId !== req.scope.versionId) throw new Error('TASK_OUT_OF_SCOPE')
      }
      const out = parseProjectNextResult(await httpPorts.next(req))
      if (req.scope.projectId && out.status === 'ok') {
        if (out.scope.projectId !== req.scope.projectId) throw new Error('SCOPE_MISMATCH')
        if (req.scope.versionId && out.scope.versionId !== req.scope.versionId) throw new Error('SCOPE_MISMATCH')
      }
      return out
    },

    async preview(input) {
      const scopeBody = scopeBodyForState(input.scope)
      const body: Record<string, unknown> = {scope: scopeBody}
      if (input.rootRef) body.rootRef = input.rootRef
      if (input.sources) body.sources = input.sources
      if (input.local !== undefined) body.local = input.local
      if (input.github !== undefined) body.github = input.github
      if (input.expectedRevision !== undefined) body.expectedRevision = input.expectedRevision
      else if (input.revision !== undefined) body.revision = input.revision
      if (input.decisions !== undefined) body.decisions = cleanApplyDecisions(input.decisions, undefined, scopeBody)
      if (input.repository) body.repository = input.repository
      if (input.includeCandidates !== undefined) body.includeCandidates = input.includeCandidates === true
      const raw = await send('POST', '/continuity/preview', body)
      const parsed = parseProposal(raw)
      if (!parsed.ok) throw new Error('INVALID_PROPOSAL')
      const p = parsed.value
      if (p.scope.projectId !== scopeBody.projectId || p.scope.versionId !== scopeBody.versionId) throw new Error('SCOPE_MISMATCH')
      if (scopeBody.repoId && p.scope.repoId !== scopeBody.repoId) throw new Error('SCOPE_MISMATCH')
      if (p.scope.ref !== scopeBody.ref) throw new Error('SCOPE_MISMATCH')
      if (input.expectedRevision !== undefined && p.expectedRevision !== input.expectedRevision) throw new Error('REVISION_CONFLICT')
      if (input.revision !== undefined && p.expectedRevision !== input.revision) throw new Error('REVISION_CONFLICT')
      return p
    },

    getPreview: getPreviewImpl,

    async previewDetail(input) {
      const p = await client.preview({...input, includeCandidates: true})
      return getPreviewImpl({previewId: String(p.previewId), scope: input.scope})
    },

    async apply(input) {
      const scopeBody = scopeBodyForState(input.scope)
      const decisions = cleanApplyDecisions(input.decisions, undefined, scopeBody)
      const requestId = input.requestId !== undefined
        ? input.requestId
        : deterministicRequestId('apply', {scope: scopeBody, previewId: input.previewId, sourceDigest: input.sourceDigest, expectedRevision: input.expectedRevision, decisions})
      return doApply(input, decisions, requestId)
    },

    async applyPreview(payload, options) {
      const scopeBody = scopeBodyForState(payload.scope)
      const decisions = cleanApplyDecisions(payload.decisions, payload.excludedSourceIds, scopeBody)
      const requestId = options?.requestId !== undefined
        ? options.requestId
        : deterministicRequestId('apply', {scope: scopeBody, previewId: payload.previewId, sourceDigest: payload.sourceDigest, expectedRevision: payload.expectedRevision, decisions})
      return doApply({scope: scopeBody, previewId: payload.previewId, sourceDigest: payload.sourceDigest, expectedRevision: payload.expectedRevision}, decisions, requestId)
    },

    async restore(input) {
      const scopeBody = scopeBodyForState(input.scope)
      if (!Number.isSafeInteger(input.targetRevision) || input.targetRevision < 1 ||
        !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) throw new Error('REVISION_INVALID')
      const requestId = input.requestId !== undefined
        ? input.requestId
        : deterministicRequestId('restore', {scope: scopeBody, targetRevision: input.targetRevision, expectedRevision: input.expectedRevision})
      const body = {scope: scopeBody, targetRevision: input.targetRevision, expectedRevision: input.expectedRevision, requestId: validRequestId(requestId)}
      const raw = await send('POST', '/continuity/restore', body)
      const parsed = parseSnapshot(raw)
      if (!parsed.ok) throw new Error('INVALID_SNAPSHOT')
      verifySnapshotScope(parsed.value, scopeBody)
      return parsed.value
    },

    async nextAfterSnapshot(scope, snapshot, opts) {
      return client.next({
        scope: scopeBodyForNext(scope),
        revision: snapshot.revision,
        intent: {kind: opts?.intent ?? 'continue_next', origin: 'button'},
        lang: opts?.lang ?? 'zh',
        ...(opts?.candidateVersions?.length ? {candidateVersions: [...opts.candidateVersions]} : {}),
        ...(opts?.requestId ? {requestId: opts.requestId} : {}),
      })
    },

    async readTasks(input) {
      if (!input.projectId || !input.versionId) throw new Error('INVALID_SCOPE')
      const params = new URLSearchParams({projectId: input.projectId, versionId: input.versionId})
      const raw = await send('GET', '/tasks?' + params.toString())
      const page = parseRead<Record<string, unknown>>(raw, v => v as Record<string, unknown>)
      if (!page.ok) throw new Error('BAD_TASK_PAGE')
      const scope = page.value.scope
      if (scope.kind !== 'PROJECT' || scope.projectId !== input.projectId || (scope.versionId ?? null) !== input.versionId) throw new Error('SCOPE_MISMATCH')
      const out: ScopeTaskRow[] = []
      for (const row of page.value.data) {
        if (!isObj(row) || !isObj(row.key)) throw new Error('BAD_TASK_ROW')
        const pk = parseTaskKey(row.key)
        if (!pk.ok || pk.value.projectId !== input.projectId || pk.value.versionId !== input.versionId) throw new Error('SCOPE_MISMATCH')
        const status = row.status
        if (typeof status !== 'string' || !(TASK_STATUSES as readonly string[]).includes(status)) throw new Error('BAD_TASK_ROW')
        if (row.startedAt !== null && typeof row.startedAt !== 'string') throw new Error('BAD_TASK_ROW')
        if (row.completedAt !== null && typeof row.completedAt !== 'string') throw new Error('BAD_TASK_ROW')
        if (!Number.isSafeInteger(row.attempts) || (row.attempts as number) < 0) throw new Error('BAD_TASK_ROW')
        out.push({key: pk.value, status: status as ScopeTaskRow['status'], startedAt: row.startedAt as string | null, completedAt: row.completedAt as string | null, attempts: row.attempts as number})
      }
      return out
    },

    async stage(input) {
      if (!(PHASES as readonly string[]).includes(input.phase)) throw new Error('INVALID_PHASE')
      const params = new URLSearchParams({projectId: input.projectId, versionId: input.versionId, phase: input.phase})
      const repoId = cleanIdText(input.repoId), ref = cleanIdText(input.ref)
      if (repoId && repoId !== 'unbound') params.set('repoId', repoId)
      if (ref) params.set('ref', ref)
      const raw = await send('GET', '/stage?' + params.toString())
      if (!isObj(raw)) throw new Error('INVALID_STAGE')
      if (raw.kind === 'local-only' || raw.kind === 'stale' || raw.kind === 'skip' || !isObj(raw.graph)) return null
      const g = raw.graph
      if (g.projectId !== input.projectId || g.versionId !== input.versionId || g.phase !== input.phase) throw new Error('SCOPE_MISMATCH')
      if (!Array.isArray(g.nodes)) throw new Error('INVALID_STAGE')
      return {
        nodes: g.nodes as NodeSpec[],
        status: isObj(raw.status) ? raw.status as Record<string, Status> : {},
        ...(typeof g.revision === 'number' ? {revision: g.revision} : {}),
      }
    },

    handoff: createHttpHandoffPorts({
      ...(options.http ? {http: options.http} : {}),
      ...(options.fetchLike ? {fetchLike: options.fetchLike} : {}),
      ...(options.baseUrl ? {baseUrl: options.baseUrl} : {}),
      ...(options.csrfToken !== undefined ? {csrfToken: options.csrfToken} : {}),
    }),
    receipt: createHttpReceiptPorts({
      ...(options.http ? {http: options.http} : {}),
      ...(options.fetchLike ? {fetchLike: options.fetchLike} : {}),
      ...(options.baseUrl ? {baseUrl: options.baseUrl} : {}),
      ...(options.csrfToken !== undefined ? {csrfToken: options.csrfToken} : {}),
    }),
  }
  return client
}

export type ResumeModel = {
  initialized: boolean
  baseline: {
    revision: number
    baseSha: string | null
    headSha: string
    treeSha: string
    confirmedAt: string
    bindingRevision: number
    previousRevision: number | null
    coverageStatus: 'complete' | 'partial'
    coverageGaps: string[]
  } | null
  uninitializedGaps: string[]
  external: {
    previewLoaded: boolean
    baseSha: string | null
    headSha: string | null
    matched: number
    unmatched: number
    conflicts: number
    gaps: string[]
    pendingDecisions: number
    activeHandoffs: number
    coverageGaps: string[]
  }
  completed: SnapshotTask[]
  pendingVerification: SnapshotTask[]
  running: ScopeTaskRow[]
  queuedCount: number
  activeHandoffs: Snapshot['activeHandoffs']
  leaseRefs: string[]
  blockedCards: ProjectNextCard[]
  blockedTasks: SnapshotTask[]
  nextResult: ProjectNextResult | null
  nextCards: ProjectNextCard[]
  primaryNext: ProjectNextCard | null
  suggestions: NextSuggestion[]
  unmatchedMaterials: MaterialBriefView[]
  previewUnmatchedMaterials: MaterialBriefView[]
}

export function buildResumeModel(input: {
  state: ContinuityState
  nextResult?: ProjectNextResult | null
  previewProposal?: Proposal | null
  tasks?: readonly ScopeTaskRow[]
  lang?: string
}): ResumeModel {
  const snap: Snapshot | null = isInitializedSnapshot(input.state) ? input.state : null
  const uninit: ContinuityUninitialized | null = snap ? null : (input.state as ContinuityUninitialized)
  const tasks = snap ? snap.tasks : []
  const isDone = (t: SnapshotTask) => t.progress === 'VERIFIED' && t.reconciliation === 'CURRENT'
  const nextResult = input.nextResult ?? null
  const nextCards = nextResult && nextResult.status === 'ok' ? nextResult.cards : []
  const taskRows = input.tasks ?? []
  const blockedCards = nextCards.filter(c => !c.ready || c.action === 'review-conflict')
  const unmatchedMaterials: MaterialBriefView[] = []
  const seenUnmatched = new Set<string>()
  for (const c of nextCards) {
    const b = materialBriefFromCard(c, input.lang)
    if (!b || seenUnmatched.has(b.sourceId)) continue
    seenUnmatched.add(b.sourceId)
    unmatchedMaterials.push(b)
  }
  if (!nextResult && snap) {
    const matSugg = snap.suggestions.filter(s => s.action === UNMATCHED_MATERIAL_ACTION)
    const ids: string[] = []
    for (const s of matSugg) {
      let sid = ''
      try { sid = new URLSearchParams((s.href ?? '').split('?')[1] ?? '').get('sourceId') ?? '' } catch { sid = '' }
      if (sid && !ids.includes(sid)) ids.push(sid)
    }
    const firstKey = snap.tasks[0]?.taskKey
    const snapScope = {
      projectId: String(firstKey?.projectId ?? ''), versionId: String(firstKey?.versionId ?? ''),
      ...(snap.activeHandoffs[0]?.scope.repoId ? {repoId: String(snap.activeHandoffs[0].scope.repoId)} : {}),
      ...(snap.activeHandoffs[0]?.scope.ref ? {ref: String(snap.activeHandoffs[0].scope.ref)} : {}),
    }
    for (const b of materialBriefsFromProposal({scope: snapScope, unmatched: ids, next: matSugg}, input.lang)) {
      if (!seenUnmatched.has(b.sourceId)) { seenUnmatched.add(b.sourceId); unmatchedMaterials.push(b) }
    }
  }
  const previewUnmatchedMaterials: MaterialBriefView[] = input.previewProposal
    ? materialBriefsFromProposal(input.previewProposal, input.lang) : []
  return {
    initialized: snap !== null,
    baseline: snap ? {
      revision: snap.revision, baseSha: snap.anchor.baseSha, headSha: snap.anchor.headSha, treeSha: snap.anchor.treeSha,
      confirmedAt: snap.confirmedAt, bindingRevision: snap.anchor.bindingRevision, previousRevision: snap.previousRevision,
      coverageStatus: snap.coverage.status, coverageGaps: snap.coverage.gaps.map(String),
    } : null,
    uninitializedGaps: uninit ? uninit.gaps.map(String) : [],
    external: {
      previewLoaded: Boolean(input.previewProposal),
      baseSha: input.previewProposal ? input.previewProposal.anchor.baseSha : (snap ? snap.anchor.baseSha : null),
      headSha: input.previewProposal ? input.previewProposal.anchor.headSha : null,
      matched: input.previewProposal ? input.previewProposal.matches.length : 0,
      unmatched: input.previewProposal ? input.previewProposal.unmatched.length : 0,
      conflicts: input.previewProposal ? input.previewProposal.conflicts.length : 0,
      gaps: input.previewProposal ? input.previewProposal.gaps.map(String) : [],
      pendingDecisions: snap ? snap.pendingDecisions.length : 0,
      activeHandoffs: snap ? snap.activeHandoffs.length : 0,
      coverageGaps: snap ? snap.coverage.gaps.map(String) : (uninit ? uninit.gaps.map(String) : []),
    },
    completed: tasks.filter(isDone),
    pendingVerification: tasks.filter(t => !isDone(t)),
    running: taskRows.filter(r => r.status === 'RUNNING'),
    queuedCount: taskRows.filter(r => r.status === 'REQUESTED').length,
    activeHandoffs: snap ? snap.activeHandoffs : [],
    leaseRefs: snap ? snap.leaseRefs.map(String) : [],
    blockedCards,
    blockedTasks: tasks.filter(t => t.reconciliation === 'CONFLICT'),
    nextResult,
    nextCards,
    primaryNext: nextCards[0] ?? null,
    suggestions: nextResult && nextResult.status === 'ok' ? nextResult.suggestions : [],
    unmatchedMaterials,
    previewUnmatchedMaterials,
  }
}

export type ResumeFilter = {query: string, group: 'all' | 'completed' | 'pending', phase: string}

export function initialResumeFilter(): ResumeFilter {
  return {query: '', group: 'all', phase: ''}
}

export function parseResumeFilter(raw: unknown): ResumeFilter {
  let v: unknown = raw
  if (typeof v === 'string') {
    try { v = JSON.parse(v) } catch { return initialResumeFilter() }
  }
  if (!isObj(v)) return initialResumeFilter()
  if (v.query !== undefined && typeof v.query !== 'string') return initialResumeFilter()
  if (v.group !== undefined && v.group !== 'all' && v.group !== 'completed' && v.group !== 'pending') return initialResumeFilter()
  if (v.phase !== undefined && typeof v.phase !== 'string') return initialResumeFilter()
  return {
    query: typeof v.query === 'string' ? v.query.slice(0, 200) : '',
    group: (v.group === 'completed' || v.group === 'pending') ? v.group : 'all',
    phase: typeof v.phase === 'string' ? v.phase.slice(0, 40) : '',
  }
}

export function filterResumeTasks(tasks: readonly SnapshotTask[], filter: ResumeFilter): SnapshotTask[] {
  const q = filter.query.trim().toLowerCase()
  const isDone = (t: SnapshotTask) => t.progress === 'VERIFIED' && t.reconciliation === 'CURRENT'
  return tasks.filter(t => {
    if (filter.phase && t.taskKey.phase !== filter.phase) return false
    if (filter.group === 'completed' && !isDone(t)) return false
    if (filter.group === 'pending' && isDone(t)) return false
    if (q) {
      const hay = `${t.taskKey.taskId} ${t.taskKey.phase} ${t.progress} ${t.reconciliation}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })
}

export function createScopeRequestGuard() {
  let seq = 0
  let scopeKey = ''
  return {
    begin(nextScopeKey: string) {
      scopeKey = nextScopeKey
      return {seq: ++seq, scopeKey}
    },
    isCurrent(token: {seq: number, scopeKey: string}) {
      return token.seq === seq && token.scopeKey === scopeKey
    },
    invalidate() {
      seq++
      scopeKey = ''
    },
  }
}

export {isSafeTargetHref, parseProjectNextResult}
