// R8.1 C11 experience and Element feedback host service + Store short-transaction persistence.
// - Records success/failure/unconfirmed/retry/correction feedback after real session, CSRF, origin and
//   project/version/repository authorization (reuses C06 service gates when only {service} is passed,
//   or direct sessions/projects ports when supplied). Body `actor` is never trusted: actor is host-injected.
// - Storage:
//   - With Store port: short synchronous Store.transact transactions (optimistic-revision retry) in a
//     dedicated `continuity_feedback_records` table created idempotently inside the transaction. Zero
//     schema_migrations changes, zero writes to C06 snapshot/observation/evidence/handoff tables.
//     Atomic uniqueness on dedupe_key (evidence+outcome dedupe under concurrency) and request_key
//     (requestId idempotency: same key + same digest replays, different digest -> 409 REQUEST_CONFLICT).
//     All port calls run outside Store transactions.
//   - Without Store port (production continuityRoutes({service}) shape): shared per-service memory
//     storage (same WeakMap default-store pattern as handoff.ts / receipt.ts).
// - Boundaries: never publishes Domain Elements, never adopts elements, never upgrades task/Snapshot
//   status, never writes Attempts/claims, never calls models/training or dispatches real tasks.

import {randomUUID} from 'node:crypto'
import {Refusal, asId} from '../ports/index.ts'
import type {Context, Id, Projects} from '../ports/index.ts'
import type {SessionService} from '../session/index.ts'
import type {Store} from '../storage/store.ts'
import {
  normalizeFeedbackEvent, summarizeFeedback, buildFeedbackExport, FeedbackError,
  FEEDBACK_MUST_NOT, FEEDBACK_CANDIDATE_KINDS, R8_LOCKED_ELEMENT_IDS, R8_ELEMENT_PIN, feedbackScopeKey,
} from '../../../../packages/tally-engineering-business/src/continuity/feedback.ts'
import type {
  FeedbackRecord, FeedbackSummary, FeedbackElementInfo, FeedbackRetrievalResult, FeedbackCandidateKind,
} from '../../../../packages/tally-engineering-business/src/continuity/feedback.ts'
import type {ContinuityService} from './service.ts'

export type MaybePromise<T> = T | Promise<T>

export const CONTINUITY_FEEDBACK_ROUTE_PATHS = [
  '/api/v1/continuity/feedback',
  '/api/v1/continuity/feedback/summary',
  '/api/v1/continuity/feedback/export',
] as const

export const CONTINUITY_FEEDBACK_PATHS = CONTINUITY_FEEDBACK_ROUTE_PATHS

export type StoredFeedbackRecord = {
  record: FeedbackRecord
  requestKey: string
  requestDigest: string
  scopeKey: string
  owner: string
  dedupeKey: string
  createdAt: string
}

export type FeedbackDeduplicatedBy = 'none' | 'request' | 'evidence'

export type FeedbackPutResult = {
  record: FeedbackRecord
  inserted: boolean
  deduplicatedBy: FeedbackDeduplicatedBy
}

export interface FeedbackStoragePort {
  putIfAbsent(entry: StoredFeedbackRecord): MaybePromise<FeedbackPutResult>
  listByScope(scopeKey: string): MaybePromise<FeedbackRecord[]>
}

class FeedbackStoreError extends Error {
  readonly status: number
  readonly code: string
  readonly path: string | undefined
  constructor(code: string, status = 409, path?: string) {
    super(code)
    this.name = 'FeedbackStoreError'
    this.code = code
    this.status = status
    this.path = path
  }
}

type StoreTx = Parameters<Parameters<Store['transact']>[1]>[0]
type BodyRow = {body: string}
type ReqRow = {request_digest: string, body: string}

function runTx<T>(store: Store, work: (tx: StoreTx) => T): T {
  for (let attempt = 0; attempt < 32; attempt++) {
    const out = store.transact<T>(store.snapshot().revision, work)
    if (out.kind === 'applied') return out.value
    if (out.kind === 'conflict') continue
    throw new FeedbackStoreError('STORE_' + out.reason, 503)
  }
  throw new FeedbackStoreError('REVISION_CONFLICT', 409)
}

function ensureFeedbackTable(tx: StoreTx): void {
  tx.run('CREATE TABLE IF NOT EXISTS continuity_feedback_records('
    + 'seq INTEGER PRIMARY KEY AUTOINCREMENT,'
    + 'entry_key TEXT NOT NULL UNIQUE,'
    + 'request_key TEXT NOT NULL UNIQUE,'
    + 'request_digest TEXT NOT NULL,'
    + 'dedupe_key TEXT NOT NULL UNIQUE,'
    + 'scope_key TEXT NOT NULL,'
    + 'owner TEXT NOT NULL,'
    + 'project_id TEXT NOT NULL,'
    + 'version_id TEXT NOT NULL,'
    + 'outcome TEXT NOT NULL,'
    + 'recorded_at TEXT NOT NULL,'
    + 'body TEXT NOT NULL)', [])
  tx.run('CREATE INDEX IF NOT EXISTS continuity_feedback_records_scope ON continuity_feedback_records(scope_key, seq)', [])
}

export function createStoreFeedbackStorage(store: Store): FeedbackStoragePort {
  return {
    putIfAbsent(entry) {
      return runTx(store, tx => {
        ensureFeedbackTable(tx)
        const byReq = tx.get<ReqRow>('SELECT request_digest, body FROM continuity_feedback_records WHERE request_key=?', [entry.requestKey])
        if (byReq) {
          if (byReq.request_digest !== entry.requestDigest) throw new FeedbackStoreError('REQUEST_CONFLICT', 409, 'requestId')
          return {record: JSON.parse(byReq.body) as FeedbackRecord, inserted: false, deduplicatedBy: 'request'}
        }
        const byDedup = tx.get<BodyRow>('SELECT body FROM continuity_feedback_records WHERE dedupe_key=?', [entry.dedupeKey])
        if (byDedup) {
          return {record: JSON.parse(byDedup.body) as FeedbackRecord, inserted: false, deduplicatedBy: 'evidence'}
        }
        const r = entry.record
        tx.run('INSERT INTO continuity_feedback_records(entry_key,request_key,request_digest,dedupe_key,scope_key,owner,project_id,version_id,outcome,recorded_at,body)'
          + ' VALUES(?,?,?,?,?,?,?,?,?,?,?)', [
          entry.dedupeKey, entry.requestKey, entry.requestDigest, entry.dedupeKey, entry.scopeKey, entry.owner,
          String(entry.record.scope.projectId), String(entry.record.scope.versionId), r.outcome, r.recordedAt, JSON.stringify(r),
        ])
        return {record: r, inserted: true, deduplicatedBy: 'none'}
      })
    },
    listByScope(scopeKey) {
      // Read-only existence probe so an untouched Store with zero feedback reads as empty (never DDL on read).
      const tbl = store.select<{name: string}>("SELECT name FROM sqlite_master WHERE type='table' AND name='continuity_feedback_records'", [], 2)
      if (!tbl.length) return []
      const rows = store.select<BodyRow>(
        'SELECT body FROM continuity_feedback_records WHERE scope_key=? ORDER BY seq ASC LIMIT 5000',
        [String(scopeKey)], 5001)
      return rows.map(r => JSON.parse(r.body) as FeedbackRecord)
    },
  }
}

export function createMemoryFeedbackStorage(): FeedbackStoragePort {
  const byRequest = new Map<string, StoredFeedbackRecord>()
  const byDedupe = new Map<string, FeedbackRecord>()
  return {
    putIfAbsent(entry) {
      const ex = byRequest.get(entry.requestKey)
      if (ex) {
        if (ex.requestDigest !== entry.requestDigest) throw new FeedbackStoreError('REQUEST_CONFLICT', 409, 'requestId')
        return {record: structuredClone(ex.record), inserted: false, deduplicatedBy: 'request'}
      }
      const byD = byDedupe.get(entry.dedupeKey)
      if (byD) return {record: structuredClone(byD), inserted: false, deduplicatedBy: 'evidence'}
      const copy = structuredClone(entry)
      byRequest.set(copy.requestKey, copy)
      byDedupe.set(copy.dedupeKey, copy.record)
      return {record: structuredClone(copy.record), inserted: true, deduplicatedBy: 'none'}
    },
    listByScope(scopeKey) {
      const out: FeedbackRecord[] = []
      for (const rec of byDedupe.values()) {
        if (feedbackScopeKey(rec.scope) === scopeKey) out.push(structuredClone(rec))
      }
      return out
    },
  }
}

export type ContinuityFeedbackPorts = {
  service: ContinuityService
  store?: Store
  storage?: FeedbackStoragePort
  sessions?: Pick<SessionService, 'live' | 'writer'>
  projects?: Pick<Projects, 'find' | 'versions' | 'access'>
  retrieveElements?: (query: string) => MaybePromise<FeedbackRetrievalResult | readonly string[]>
  clock?: () => string
}

export type ContinuityFeedbackOptions = {
  origin?: string
  trustedOrigins?: readonly string[]
  elementPool?: readonly FeedbackElementInfo[]
  retrievalSource?: {repository?: string, commit?: string}
}

export type ContinuityFeedbackService = {
  record: (ctx: Context, input: unknown) => Promise<unknown>
  summary: (ctx: Context, query: unknown) => Promise<FeedbackSummary>
  exportCandidates: (ctx: Context, input: unknown) => Promise<unknown>
}

const defaultMemoryStores = new WeakMap<object, FeedbackStoragePort>()

function defaultStorage(ports: ContinuityFeedbackPorts): FeedbackStoragePort {
  if (ports.storage) return ports.storage
  if (ports.store) return createStoreFeedbackStorage(ports.store)
  let s = defaultMemoryStores.get(ports.service)
  if (!s) { s = createMemoryFeedbackStorage(); defaultMemoryStores.set(ports.service, s) }
  return s
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
function invalid(path: string): never { throw new Refusal(422, 'INVALID_INPUT', {path}) }

const PRIVATE_FIELD_RE = /private|password|passwd|token|secret|credential|cookie|chatHistory|rawLog|rawPrompt|apiKey|api_key|authorization/i
const SCOPE_KEYS = new Set(['projectId', 'versionId', 'repoId', 'ref', 'actor'])
const META_KEYS = new Set(['scope', 'lang', 'format', 'candidateIds', 'kinds', 'bindingRevision', 'projectId', 'versionId', 'repoId', 'ref'])
const SUMMARY_KEYS = new Set(['scope', 'projectId', 'versionId', 'repoId', 'ref', 'lang', 'taskId', 'actor'])
const EXPORT_KEYS = new Set(['scope', 'projectId', 'versionId', 'repoId', 'ref', 'lang', 'format', 'candidateIds', 'kinds', 'actor'])

function checkKeys(obj: Record<string, unknown>, allowed: Set<string>, mode: 'strict' | 'keep-private' = 'strict'): void {
  for (const k of Object.keys(obj)) {
    if (allowed.has(k)) continue
    if (mode === 'keep-private' && PRIVATE_FIELD_RE.test(k)) continue
    invalid(k)
  }
}

function refOrDefault(v: unknown, path: string): string | undefined {
  if (v === undefined || v === null || v === '') return undefined
  if (typeof v !== 'string') invalid(path)
  const s = v.trim()
  if (!s || s.length > 255 || s.includes('://') || /\s/.test(s) || s.startsWith('/') || s.endsWith('/') || s.includes('..') || /[\x00-\x1f\x7f]/.test(s)) invalid(path)
  return s
}

function handleOrUndefined(v: unknown, path: string): string | undefined {
  if (v === undefined || v === null || v === '') return undefined
  if (typeof v !== 'string') invalid(path)
  const s = v.trim()
  if (!s || s.length > 200 || /[\x00-\x1f\x7f]/.test(s)) invalid(path)
  return s
}

function parseScopePart(input: Record<string, unknown>): {projectId?: string, versionId?: string, repoId?: string, ref?: string} {
  const scopeObj = input.scope === undefined || input.scope === null
    ? {}
    : isObj(input.scope) ? input.scope : invalid('scope')
  for (const k of Object.keys(scopeObj)) if (!SCOPE_KEYS.has(k)) invalid('scope.' + k)
  const pick = (k: string): unknown => {
    const a = (scopeObj as Record<string, unknown>)[k]
    const b = input[k]
    if (a !== undefined && b !== undefined && JSON.stringify(a) !== JSON.stringify(b)) invalid(k)
    return a !== undefined ? a : b
  }
  const projectId = handleOrUndefined(pick('projectId'), 'projectId')
  const versionId = handleOrUndefined(pick('versionId'), 'versionId')
  const repoId = handleOrUndefined(pick('repoId'), 'repoId')
  const ref = refOrDefault(pick('ref'), 'ref')
  return {
    ...(projectId ? {projectId} : {}), ...(versionId ? {versionId} : {}),
    ...(repoId ? {repoId} : {}), ...(ref ? {ref} : {}),
  }
}

function mapFeedbackError(e: unknown): never {
  if (e instanceof Refusal) throw e
  if (e instanceof FeedbackError || e instanceof FeedbackStoreError) {
    throw new Refusal(e.status, e.code, e.path !== undefined ? {path: e.path} : {})
  }
  throw e
}

const WRITE_ACL_PASSED_CODES = new Set([
  'BINDING_REQUIRED', 'BINDING_CHANGED', 'PREVIEW_NOT_FOUND', 'SCOPE_MISMATCH',
  'REVISION_CONFLICT', 'SOURCE_DIGEST_MISMATCH', 'PREVIEW_EXPIRED',
])

export function createContinuityFeedbackService(
  ports: ContinuityFeedbackPorts,
  options: ContinuityFeedbackOptions = {},
): ContinuityFeedbackService {
  if (!ports || !ports.service) throw new Error('FEEDBACK_SERVICE_REQUIRED')
  const storage = defaultStorage(ports)

  const nowIso = (): string => {
    const raw = ports.clock ? ports.clock() : new Date().toISOString()
    const t = Date.parse(raw)
    return Number.isNaN(t) ? new Date().toISOString() : new Date(t).toISOString()
  }

  function originTrusted(ctx: Context, mode: 'read' | 'write'): boolean {
    const sent = ctx.request?.origin
    const configured = options.origin
    const extra = options.trustedOrigins ?? []
    if (!configured && extra.length === 0) return true
    if (mode === 'read' && sent === undefined) return true
    return typeof sent === 'string' && ((configured !== undefined && sent === configured) || extra.includes(sent))
  }

  async function subjectViaService(ctx: Context, mode: 'read' | 'write'): Promise<Id> {
    if (mode === 'write') {
      // C06 apply(ctx, {}) runs subjectOf(ctx, 'write') = session + origin + CSRF BEFORE any validation/
      // Store/source side effect; empty {} fails extractScopeInput with 422 INVALID_INPUT.
      try {
        await ports.service.apply(ctx, {})
      } catch (e) {
        if (e instanceof Refusal && e.status === 422 && e.code === 'INVALID_INPUT') {
          const id = asId(ctx.actor)
          if (id) return id
          return 'authenticated' as Id
        }
        throw e
      }
      const id = asId(ctx.actor)
      if (id) return id
      throw new Refusal(401, 'SESSION_REQUIRED')
    }
    const id = asId(ctx.actor)
    if (!id) throw new Refusal(401, 'SESSION_REQUIRED')
    return id
  }

  async function authorize(ctx: Context, rawInput: Record<string, unknown>, mode: 'read' | 'write'): Promise<{subject: Id, scope: {projectId: string, versionId: string, repoId: string, ref: string}}> {
    if (!originTrusted(ctx, mode)) throw new Refusal(403, 'ORIGIN_REFUSED')
    const sp = parseScopePart(rawInput)
    const projectId = sp.projectId ?? invalid('projectId')
    const versionId = sp.versionId ?? invalid('versionId')
    const useDirectPorts = Boolean(ports.sessions && ports.projects && options.origin)

    if (useDirectPorts && ports.sessions && ports.projects) {
      const held = mode === 'write' ? await ports.sessions.writer(ctx) : await ports.sessions.live(ctx)
      const subject = asId(held?.account?.accountId)
      if (!subject) throw new Refusal(401, 'SESSION_REQUIRED')
      const pid = projectId as Id
      const project = await ports.projects.find(pid)
      if (!project) throw new Refusal(404, 'NOT_FOUND')
      const access = await ports.projects.access(pid, subject)
      if (access === null || access === undefined) throw new Refusal(404, 'NOT_FOUND')
      if (mode === 'write' && access !== 'write') throw new Refusal(403, 'FORBIDDEN')
      const versions = await ports.projects.versions(pid)
      if (!versions.some(v => String(v.versionId) === versionId)) throw new Refusal(422, 'VERSION_UNKNOWN', {path: 'versionId'})
      const binding = project.binding ?? null
      const bindingRepoId = binding && binding.repoId ? String(binding.repoId) : ''
      const bindingRevision = binding && typeof (binding as {revision?: unknown}).revision === 'number' ? Number((binding as {revision: number}).revision) : 0
      if (mode !== 'read' && bindingRepoId && sp.repoId && bindingRepoId !== sp.repoId)
        throw new Refusal(422, 'REPOSITORY_OUT_OF_SCOPE', {path: 'repoId'})
      if (mode !== 'read' && rawInput.bindingRevision !== undefined && rawInput.bindingRevision !== bindingRevision)
        throw new Refusal(409, 'BINDING_CHANGED', {path: 'bindingRevision'})
      const repoId = sp.repoId || bindingRepoId || 'unbound'
      const ref = sp.ref || 'main'
      return {subject, scope: {projectId, versionId, repoId, ref}}
    }

    // Default {service} composition (or partial ports): reuse C06 service's own auth/ACL gates.
    if (mode === 'read') {
      const query: Record<string, string> = {projectId, versionId, ref: sp.ref || 'main'}
      if (sp.repoId) query.repoId = sp.repoId
      const st = await ports.service.state(ctx, query)
      const subject = asId(ctx.actor) ?? (ports.sessions ? asId((await ports.sessions.live(ctx)).account?.accountId) : null)
      if (!subject) throw new Refusal(401, 'SESSION_REQUIRED')
      const uninitRepo = st && typeof st === 'object' && 'kind' in st && st.kind === 'UNINITIALIZED' && typeof st.repoId === 'string' ? st.repoId : ''
      const repoId = sp.repoId || uninitRepo || 'unbound'
      return {subject, scope: {projectId, versionId, repoId, ref: sp.ref || 'main'}}
    }

    const subject = await subjectViaService(ctx, 'write')
    const probe: Record<string, unknown> = {
      projectId, versionId, ref: sp.ref || 'main',
      previewId: 'c11-probe-' + randomUUID(), sourceDigest: '0'.repeat(64),
      expectedRevision: 0, requestId: randomUUID(),
    }
    if (sp.repoId) probe.repoId = sp.repoId
    let aclPassed = false
    try {
      await ports.service.apply(ctx, probe)
      aclPassed = true // Custom stub service resolved without side effect -> treat its authorization as passed.
    } catch (e) {
      if (e instanceof Refusal && WRITE_ACL_PASSED_CODES.has(e.code)) aclPassed = true
      else throw e
    }
    if (!aclPassed) throw new Refusal(403, 'FORBIDDEN')
    const repoId = sp.repoId || 'unbound'
    return {subject, scope: {projectId, versionId, repoId, ref: sp.ref || 'main'}}
  }

  function retrievalSourceOption(): {retrievalSource: {repository?: string, commit?: string}} {
    return options.retrievalSource
      ? {retrievalSource: options.retrievalSource}
      : {retrievalSource: {repository: R8_ELEMENT_PIN.repository, commit: R8_ELEMENT_PIN.commit}}
  }

  function summaryOf(records: readonly FeedbackRecord[], scope: {projectId: string, versionId: string, repoId: string, ref: string}, lang?: string, taskId?: string): FeedbackSummary {
    return summarizeFeedback({
      scope,
      records,
      ...(options.elementPool ? {elementPool: options.elementPool} : {}),
      ...retrievalSourceOption(),
      ...(lang ? {lang} : {}),
      ...(taskId ? {taskId} : {}),
    })
  }

  async function recordImpl(ctx: Context, input: unknown): Promise<unknown> {
    if (!isObj(input)) invalid('$')
    // Record keys are checked by Business whitelist after meta keys are stripped; allow both strict meta
    // fields and event fields here, dropping private extras and rejecting unknown non-private keys.
    const allowedRecordKeys = new Set([
      ...SUMMARY_KEYS, 'bindingRevision', 'outcome', 'requestId', 'taskKey', 'phase', 'taskId',
      'evidenceId', 'evidenceIds', 'evidenceDigest', 'sourceSha', 'treeSha', 'sourceRef', 'sourceRefs',
      'commandId', 'commandIds', 'reason', 'summaryText', 'summary', 'note', 'applicability', 'applicableScope',
      'rollback', 'rollbackSummary', 'verification', 'attemptId', 'previousEventId', 'correctsEventId',
      'elementQuery', 'matchedElementIds', 'elementIds', 'selectedElementId', 'matchVerdict', 'candidateHint',
    ])
    checkKeys(input, allowedRecordKeys, 'keep-private')

    const auth = await authorize(ctx, input, 'write')
    const scope = auth.scope

    const eventPayload: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(input)) {
      if (META_KEYS.has(k)) continue
      eventPayload[k] = v
    }

    if (ports.retrieveElements && typeof input.elementQuery === 'string' && input.elementQuery.trim()
      && input.elementIds === undefined && input.matchedElementIds === undefined
      && (input.matchVerdict === undefined || input.matchVerdict === 'hit' || input.matchVerdict === 'no-hit')) {
      const raw = await ports.retrieveElements(input.elementQuery) // outside any Store transaction
      let ids: string[] = []
      if (Array.isArray(raw)) {
        ids = raw.filter((x): x is string => typeof x === 'string')
      } else if (isObj(raw)) {
        if (Array.isArray(raw.hitIds)) ids = raw.hitIds.filter((x): x is string => typeof x === 'string')
        else if (Array.isArray(raw.candidates)) ids = raw.candidates.map(c => isObj(c) && typeof c.id === 'string' ? c.id : '').filter(Boolean)
      }
      const allowedSet = new Set<string>(R8_LOCKED_ELEMENT_IDS)
      ids = ids.filter(id => allowedSet.has(id)).filter((id, i, arr) => arr.indexOf(id) === i)
      eventPayload.elementIds = ids
      if (input.matchVerdict === undefined || input.matchVerdict === 'hit') eventPayload.matchVerdict = ids.length ? 'hit' : 'no-hit'
    }

    const lang = typeof input.lang === 'string' && input.lang.trim() ? input.lang.trim().slice(0, 20) : undefined
    const record = normalizeFeedbackEvent(eventPayload, {
      scope, actor: String(auth.subject), now: nowIso(), allowedElementIds: R8_LOCKED_ELEMENT_IDS,
    })
    const hasExplicitRequestId = typeof input.requestId === 'string' && input.requestId.trim().length > 0
    const requestKey = hasExplicitRequestId
      ? JSON.stringify([String(auth.subject), scope.projectId, scope.versionId, record.requestId])
      : 'auto:' + record.dedupeKey + ':' + randomUUID()
    const stored = await storage.putIfAbsent({
      record, requestKey, requestDigest: record.requestDigest,
      scopeKey: feedbackScopeKey(scope), owner: String(auth.subject), dedupeKey: record.dedupeKey, createdAt: record.recordedAt,
    })
    const all = await storage.listByScope(feedbackScopeKey(scope))
    const summary = summaryOf(all, scope, lang)
    return {
      schemaVersion: 1,
      kind: 'FEEDBACK_RECORDED',
      record: stored.record,
      feedback: stored.record,
      recorded: stored.inserted,
      counted: stored.inserted,
      deduplicated: !stored.inserted,
      replayed: stored.deduplicatedBy === 'request',
      deduplicatedBy: stored.deduplicatedBy,
      summary,
      adopted: false,
      published: false,
      autoPublish: false,
      statusUpgraded: false,
      taskStatusChanged: false,
      trainingAllowed: false,
      dispatched: false,
      executed: false,
      mustNot: [...FEEDBACK_MUST_NOT],
    }
  }

  async function summaryImpl(ctx: Context, query: unknown): Promise<FeedbackSummary> {
    if (!isObj(query)) invalid('$')
    checkKeys(query, SUMMARY_KEYS, 'keep-private')
    const auth = await authorize(ctx, query, 'read')
    const all = await storage.listByScope(feedbackScopeKey(auth.scope))
    const lang = typeof query.lang === 'string' && query.lang.trim() ? query.lang.trim().slice(0, 20) : undefined
    const taskId = handleOrUndefined(query.taskId, 'taskId')
    return summaryOf(all, auth.scope, lang, taskId)
  }

  async function exportImpl(ctx: Context, input: unknown): Promise<unknown> {
    if (!isObj(input)) invalid('$')
    checkKeys(input, EXPORT_KEYS, 'keep-private')
    const mode: 'read' | 'write' = ctx.request.method === 'GET' ? 'read' : 'write'
    const auth = await authorize(ctx, input, mode)
    const all = await storage.listByScope(feedbackScopeKey(auth.scope))
    const lang = typeof input.lang === 'string' && input.lang.trim() ? input.lang.trim().slice(0, 20) : undefined
    const summary = summaryOf(all, auth.scope, lang)

    const formatRaw = input.format === undefined || input.format === '' ? 'json' : input.format
    const format: 'json' | 'markdown' | 'md' = formatRaw === 'md' ? 'markdown' : (formatRaw === 'json' || formatRaw === 'markdown' ? formatRaw : invalid('format'))

    let candidateIds: string[] | undefined
    if (Array.isArray(input.candidateIds)) candidateIds = input.candidateIds.filter((x): x is string => typeof x === 'string')
    else if (typeof input.candidateIds === 'string' && input.candidateIds.trim()) candidateIds = input.candidateIds.split(',').map(s => s.trim()).filter(Boolean)

    let kinds: FeedbackCandidateKind[] | undefined
    const rawKinds = Array.isArray(input.kinds) ? input.kinds : typeof input.kinds === 'string' && input.kinds.trim() ? input.kinds.split(',').map(s => s.trim()) : undefined
    if (rawKinds) kinds = rawKinds.filter((k): k is FeedbackCandidateKind => (FEEDBACK_CANDIDATE_KINDS as readonly string[]).includes(k))

    const exportSummary = candidateIds || kinds ? {...summary, candidates: summary.candidates.filter(c =>
      (!candidateIds || candidateIds.includes(c.candidateId)) && (!kinds || kinds.includes(c.kind)),
    )} : summary
    // buildFeedbackExport applies candidateIds/kinds filters itself; pass explicit filtered summary directly
    // with candidateIds omitted to keep counts identical to the filtered set.
    const opts: {format: 'json' | 'markdown' | 'md'} = {format}
    const result = buildFeedbackExport(exportSummary, opts)
    return {...result, scope: auth.scope, scopeKey: feedbackScopeKey(auth.scope)}
  }

  return {
    record: async (ctx, input) => { try { return await recordImpl(ctx, input) } catch (e) { mapFeedbackError(e) } },
    summary: async (ctx, query) => { try { return await summaryImpl(ctx, query) } catch (e) { mapFeedbackError(e) } },
    exportCandidates: async (ctx, input) => { try { return await exportImpl(ctx, input) } catch (e) { mapFeedbackError(e) } },
  }
}
