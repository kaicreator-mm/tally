// R8.1 C04 Host handoff export and retrieval service (L2 POST continuity/handoff and refresh lookup).
// Boundaries:
// - Client supplies references only (scope/taskKey/revision/requestId/mode/lang). goal, baseSha, writeSet,
//   actor and handoffId are always resolved server-side or derived deterministically — never from body.
// - Origin, session (sessions.writer on POST for CSRF/identity), project membership/access and repository
//   scope are checked before disclosure and re-checked on every read. Ref ACL (canReadRef, or adapter over
//   attempts.openRef) filters unauthorized refs at write time AND re-filters per reader at read time.
// - Persistence goes through an injectable HandoffStoragePort (in-memory default per ports object for C04;
//   C06 wires the formal Store). requestId is idempotency-scoped with requestDigest (same key+body returns
//   original record; same key+different body -> 409). putIfAbsent resolves concurrent races atomically.
// - Export NEVER claims/releases a lease, starts an attempt, dispatches an external agent or marks work done.

import type {Id, Context, Projects, Repositories} from '../ports/index.ts'
import {Refusal, asId} from '../ports/index.ts'
import type {SessionService} from '../session/index.ts'
import type {TaskIndex} from '../task-index/index.ts'
import type {TaskKey} from '../../../../packages/tally-contracts/src/index.ts'
import {parseTaskKey} from '../../../../packages/tally-contracts/src/index.ts'
import type {Scope, Ref, Handoff} from '../../../../packages/tally-contracts/src/continuity/index.ts'
import {parseScope, parseHandoff} from '../../../../packages/tally-contracts/src/continuity/index.ts'
import {parseRef} from '../../../../packages/tally-contracts/src/teams/evidence.ts'
import {
  buildHandoffPackage, renderHandoffPackageFromContext, normalizeHandoffLang, redactHandoffText,
  containsHandoffSecret, sameHandoffTaskKey,
} from '../../../../packages/tally-engineering-business/src/continuity/handoff.ts'
import type {
  HandoffPackage, HandoffRenderContext, HandoffCriterionInput, HandoffAttemptInput,
  HandoffSourceRefInput, HandoffFailureInput, HandoffEvidenceInput, HandoffMode, HandoffLang,
} from '../../../../packages/tally-engineering-business/src/continuity/handoff.ts'
import {digestOf} from './delta.ts'

export const HANDOFF_API_PATH = 'continuity/handoff'
export const HANDOFF_API_FULL_PATH = '/api/v1/continuity/handoff'

export type MaybePromise<T> = T | Promise<T>

export type HandoffHostOptions = {
  origin?: string
  trustedOrigins?: readonly string[]
}

// ---- Storage port (C06 implements on formal Store) ----
export type StoredHandoffRecord = {
  handoff: Handoff
  requestKey: string
  requestDigest: string
  owner: Id
  revision: number
  mode: HandoffMode
  lang: HandoffLang
  createdAt: string
  context: HandoffRenderContext
}

export type HandoffStoragePort = {
  getById(handoffId: string): MaybePromise<StoredHandoffRecord | null>
  getByRequest(requestKey: string): MaybePromise<StoredHandoffRecord | null>
  // Atomic insert-if-absent by handoff.handoffId or requestKey; returns the stored winner record.
  putIfAbsent(record: StoredHandoffRecord): MaybePromise<StoredHandoffRecord>
  findLatest(scope: Scope, taskKey: TaskKey): MaybePromise<StoredHandoffRecord | null>
  listByScope?(scope: Scope): MaybePromise<readonly StoredHandoffRecord[]>
}

export type MemoryHandoffStore = HandoffStoragePort & {
  size(): number
  all(): StoredHandoffRecord[]
}

const clone = <T>(value: T): T => structuredClone(value)

export function createMemoryHandoffStore(): MemoryHandoffStore {
  const byId = new Map<string, StoredHandoffRecord>()
  const byRequest = new Map<string, StoredHandoffRecord>()
  const matchesScopeTask = (rec: StoredHandoffRecord, scope: Scope, taskKey: TaskKey): boolean =>
    rec.handoff.scope.projectId === scope.projectId && rec.handoff.scope.versionId === scope.versionId
    && sameHandoffTaskKey(rec.handoff.taskKey, taskKey)

  return {
    getById(handoffId) {
      const r = byId.get(handoffId)
      return r ? clone(r) : null
    },
    getByRequest(requestKey) {
      const r = byRequest.get(requestKey)
      return r ? clone(r) : null
    },
    putIfAbsent(record) {
      const existingId = byId.get(record.handoff.handoffId)
      if (existingId) return clone(existingId)
      const existingReq = byRequest.get(record.requestKey)
      if (existingReq) return clone(existingReq)
      const stored = clone(record)
      byId.set(stored.handoff.handoffId, stored)
      byRequest.set(stored.requestKey, stored)
      return clone(stored)
    },
    findLatest(scope, taskKey) {
      let found: StoredHandoffRecord | null = null
      for (const r of byId.values()) if (matchesScopeTask(r, scope, taskKey)) found = r
      return found ? clone(found) : null
    },
    listByScope(scope) {
      const out = [...byId.values()]
        .filter(r => r.handoff.scope.projectId === scope.projectId && r.handoff.scope.versionId === scope.versionId)
        .sort((a, b) => (a.handoff.handoffId < b.handoff.handoffId ? -1 : a.handoff.handoffId > b.handoff.handoffId ? 1 : 0))
      return out.map(clone)
    },
    size: () => byId.size,
    all: () => [...byId.values()].map(clone),
  }
}

const defaultStores = new WeakMap<object, MemoryHandoffStore>()
function storageOf(ports: ContinuityHandoffPorts): HandoffStoragePort {
  if (ports.storage) return ports.storage
  let s = defaultStores.get(ports)
  if (!s) {
    s = createMemoryHandoffStore()
    defaultStores.set(ports, s)
  }
  return s
}

// ---- Host ports and task resolution shape ----
export type HandoffTaskResolution = {
  title?: string
  goal?: string
  writeSet?: readonly string[]
  dependsOn?: readonly TaskKey[]
  criteria?: readonly HandoffCriterionInput[]
  acceptance?: readonly string[]
  commandIds?: readonly string[]
  baseSha?: string | null
  headSha?: string | null
  planDigest?: string
  currentPlanDigest?: string | null
  revision?: number
  ref?: string
  evidence?: readonly HandoffEvidenceInput[]
  attempts?: readonly HandoffAttemptInput[]
  sourceRefs?: readonly HandoffSourceRefInput[]
  failureExperience?: readonly HandoffFailureInput[]
  gaps?: readonly string[]
  prerequisiteStatus?: Readonly<Record<string, string>>
  allowedFields?: readonly string[]
}

export type ContinuityHandoffPorts = {
  storage?: HandoffStoragePort
  projects: Pick<Projects, 'find' | 'versions' | 'access'>
  repositories?: Pick<Repositories, 'find'>
  sessions?: Pick<SessionService, 'writer' | 'live'>
  taskIndex?: Pick<TaskIndex, 'readTask'>
  resolveTask?: (subject: Id, scope: Scope, taskKey: TaskKey) => MaybePromise<HandoffTaskResolution | null>
  readHead?: (scope: Scope, taskKey: TaskKey) => MaybePromise<
    string | {headSha?: string | null, baseSha?: string | null, planDigest?: string | null} | null
  >
  canReadRef?: (subject: Id, ref: Ref) => MaybePromise<boolean>
  listEvidence?: (subject: Id, taskKey: TaskKey) => MaybePromise<readonly HandoffEvidenceInput[]>
  listAttempts?: (subject: Id, taskKey: TaskKey) => MaybePromise<readonly HandoffAttemptInput[]>
  allowedFields?: (subject: Id, taskKey: TaskKey) => MaybePromise<readonly string[]>
  clock?: () => string
}

// Reuse existing attempts.openRef visibility: a ref is readable iff openRef succeeds (and not explicitly disallowed).
export type AttemptRefOpener = {
  openRef(subject: Id, refId: unknown): Promise<unknown>
}

export function createAttemptRefGuard(attempts: AttemptRefOpener): (subject: Id, ref: Ref) => Promise<boolean> {
  return async (subject, ref) => {
    try {
      const opened = await attempts.openRef(subject, ref.refId)
      if (opened && typeof opened === 'object' && 'allowed' in opened && (opened as {allowed?: unknown}).allowed === false) return false
      return true
    } catch {
      return false
    }
  }
}

// ---- Strict client request parser (references only) ----
export type ParsedHandoffCreateRequest = {
  scope: Scope // repoId/ref may be '' when omitted -> resolved from project binding / defaults by Host
  taskKey: TaskKey
  revision: number
  requestId: string
  mode: HandoffMode
  lang: 'zh-CN' | 'zh' | 'en'
}

const CREATE_KEYS = ['projectId', 'versionId', 'repoId', 'ref', 'phase', 'taskId', 'taskKey', 'scope', 'revision', 'requestId', 'mode', 'lang']
const SCOPE_KEYS = ['projectId', 'versionId', 'repoId', 'ref', 'taskKey']

function isPlainObj(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

function invalid(path: string): Refusal {
  return new Refusal(422, 'INVALID_INPUT', {path})
}

function pickScopeString(scopeObj: Record<string, unknown>, input: Record<string, unknown>, key: string, path: string): string | undefined {
  const a = Object.hasOwn(scopeObj, key) ? scopeObj[key] : undefined
  const b = Object.hasOwn(input, key) ? input[key] : undefined
  if (a !== undefined && b !== undefined && a !== b) throw invalid(path)
  const val = a !== undefined ? a : b
  if (val === undefined) return undefined
  if (typeof val !== 'string' || val.trim() === '' || /[\x00-\x1f\x7f]/.test(val)) throw invalid(path)
  return val
}

export function parseHandoffCreateRequest(input: unknown): ParsedHandoffCreateRequest {
  if (!isPlainObj(input)) throw invalid('$')
  for (const k of Object.keys(input)) if (!CREATE_KEYS.includes(k)) throw invalid(k)

  const scopeObj: Record<string, unknown> = input.scope === undefined ? {} : (isPlainObj(input.scope) ? input.scope : (() => { throw invalid('scope') })())
  for (const k of Object.keys(scopeObj)) if (!SCOPE_KEYS.includes(k)) throw invalid('scope.' + k)

  const projectId = pickScopeString(scopeObj, input, 'projectId', 'projectId')
  const versionId = pickScopeString(scopeObj, input, 'versionId', 'versionId')
  if (!projectId) throw invalid('projectId')
  if (!versionId) throw invalid('versionId')

  let repoId = pickScopeString(scopeObj, input, 'repoId', 'repoId')
  const ref = pickScopeString(scopeObj, input, 'ref', 'ref')
  if (ref !== undefined) {
    const refCheck = parseScope({projectId, versionId, repoId: repoId ?? 'pending', ref})
    if (!refCheck.ok) throw invalid('ref')
  }

  const scopeTaskKey = scopeObj.taskKey !== undefined ? scopeObj.taskKey : undefined
  const rawTaskKey = input.taskKey ?? scopeTaskKey ?? (
    input.phase !== undefined || input.taskId !== undefined
      ? {projectId, versionId, phase: input.phase, taskId: input.taskId}
      : undefined
  )
  const tkParsed = parseTaskKey(rawTaskKey)
  if (!tkParsed.ok) throw invalid('taskKey')
  if (scopeTaskKey !== undefined) {
    const st = parseTaskKey(scopeTaskKey)
    if (!st.ok || st.value.taskId !== tkParsed.value.taskId || st.value.phase !== tkParsed.value.phase
      || st.value.projectId !== tkParsed.value.projectId || st.value.versionId !== tkParsed.value.versionId) {
      throw invalid('taskKey')
    }
  }

  let requestId: string
  if (typeof input.requestId !== 'string' || input.requestId.trim() === '' || input.requestId.length > 200 || /[\x00-\x1f\x7f]/.test(input.requestId) || containsHandoffSecret(input.requestId)) {
    throw invalid('requestId')
  } else requestId = input.requestId

  let revision = 0
  if (input.revision !== undefined) {
    if (typeof input.revision !== 'number' || !Number.isSafeInteger(input.revision) || input.revision < 0) throw invalid('revision')
    revision = input.revision
  }

  const mode: HandoffMode = input.mode === undefined ? 'execute' : (input.mode === 'execute' || input.mode === 'review' ? input.mode : (() => { throw invalid('mode') })())
  const lang: 'zh-CN' | 'zh' | 'en' = input.lang === undefined ? 'zh-CN'
    : (input.lang === 'zh-CN' || input.lang === 'zh' || input.lang === 'en' ? input.lang : (() => { throw invalid('lang') })())

  repoId = repoId ?? ''
  // Validate scope via C01 parseScope with temporary non-empty placeholders for omitted repoId/ref.
  const scopeParsed = parseScope({projectId, versionId, repoId: repoId || 'pending', ref: ref || 'main'})
  if (!scopeParsed.ok) throw invalid('scope')
  const scope: Scope = {projectId: scopeParsed.value.projectId, versionId: scopeParsed.value.versionId, repoId: repoId as Scope['repoId'], ref: ref ?? ''}
  return {scope, taskKey: tkParsed.value, revision, requestId, mode, lang}
}

// ---- Authorization helpers ----
function originTrusted(ctx: Context, options: HandoffHostOptions | undefined, mode: 'create' | 'read'): boolean {
  const sent = ctx.request?.origin
  const configured = options?.origin
  if (!configured) return mode === 'read' || typeof sent !== 'string' || sent === ''
  if (mode === 'read' && sent === undefined) return true
  if (typeof sent !== 'string') return false
  return sent === configured || options?.trustedOrigins?.includes(sent) === true
}

async function subjectOf(ports: ContinuityHandoffPorts, ctx: Context, mode: 'create' | 'read'): Promise<Id> {
  if (ports.sessions) {
    const s = mode === 'create' ? await ports.sessions.writer(ctx) : await ports.sessions.live(ctx)
    const id = asId(s?.account?.accountId)
    if (!id) throw new Refusal(401, 'SESSION_REQUIRED')
    return id
  }
  const id = asId(ctx.actor)
  if (!id) throw new Refusal(401, 'SESSION_REQUIRED')
  return id
}

async function authorizeScope(
  ports: ContinuityHandoffPorts,
  subject: Id,
  projectId: string,
  versionId: string,
): Promise<{project: Awaited<ReturnType<Projects['find']>>}> {
  const pid = asId(projectId)
  if (!pid) throw invalid('projectId')
  const project = await ports.projects.find(pid)
  if (project === null || project === undefined) throw new Refusal(404, 'NOT_FOUND')
  const access = await ports.projects.access(pid, subject)
  if (access === null || access === undefined) throw new Refusal(404, 'NOT_FOUND')
  const versions = await ports.projects.versions(pid)
  if (!versions.some(v => v.versionId === versionId)) throw new Refusal(422, 'VERSION_UNKNOWN', {path: 'versionId'})
  return {project}
}

async function canReadRefSafe(ports: ContinuityHandoffPorts, subject: Id, ref: Ref): Promise<boolean> {
  if (!ports.canReadRef) return true
  try {
    return (await ports.canReadRef(subject, ref)) === true
  } catch {
    return false
  }
}

function requestKeyOf(subject: Id, projectId: string, versionId: string, requestId: string): string {
  return JSON.stringify([String(subject), projectId, versionId, requestId])
}

// ---- Two-pass async ACL precomputation feeding pure business handoff builder ----
async function buildFilteredPackage(
  ports: ContinuityHandoffPorts,
  subject: Id,
  scope: Scope,
  taskKey: TaskKey,
  resolution: HandoffTaskResolution,
  extra: {
    evidence: readonly HandoffEvidenceInput[]
    attempts: readonly HandoffAttemptInput[]
    allowedFields?: readonly string[]
    baseSha: string
    currentHeadSha: string | null
    planDigest?: string
    handoffId: string
    requestId: string
    mode: HandoffMode
    lang: HandoffLang
  },
): Promise<HandoffPackage> {
  const commonInput = {
    scope,
    task: {
      taskKey,
      ...(resolution.title !== undefined ? {title: resolution.title} : {}),
      ...(resolution.goal !== undefined ? {goal: resolution.goal} : {}),
      ...(resolution.writeSet !== undefined ? {writeSet: resolution.writeSet} : {}),
      ...(resolution.dependsOn !== undefined ? {dependsOn: resolution.dependsOn} : {}),
      ...(resolution.criteria !== undefined ? {criteria: resolution.criteria} : {}),
      ...(resolution.acceptance !== undefined ? {acceptance: resolution.acceptance} : {}),
      ...(resolution.commandIds !== undefined ? {commandIds: resolution.commandIds} : {}),
    },
    baseSha: extra.baseSha,
    ...(extra.planDigest !== undefined ? {planDigest: extra.planDigest} : {}),
    currentHeadSha: extra.currentHeadSha,
    ...(resolution.currentPlanDigest !== undefined && resolution.currentPlanDigest !== null ? {currentPlanDigest: resolution.currentPlanDigest} : {}),
    sourceRefs: resolution.sourceRefs ?? [],
    evidence: extra.evidence,
    attempts: extra.attempts,
    failureExperience: resolution.failureExperience ?? [],
    gaps: resolution.gaps ?? [],
    ...(resolution.prerequisiteStatus !== undefined ? {prerequisiteStatus: resolution.prerequisiteStatus} : {}),
    ...(extra.allowedFields !== undefined ? {allowedFields: extra.allowedFields} : {}),
    handoffId: extra.handoffId,
    requestId: extra.requestId,
    mode: extra.mode,
    lang: extra.lang,
  }

  // Pass 1 (pure business structural/scope/private filtering, allow-all ACL) -> candidate refs.
  const firstPass = buildHandoffPackage(commonInput)
  const acl = new Map<string, boolean>()
  if (ports.canReadRef) {
    const candidates = new Map<string, Ref>()
    for (const r of firstPass.handoff.sourceRefs) candidates.set(r.refId, r)
    for (const ev of extra.evidence) {
      if (ev?.ref && ev.taskKey && sameHandoffTaskKey(ev.taskKey, taskKey)) candidates.set(ev.ref.refId, ev.ref)
    }
    for (const [refId, ref] of candidates) {
      acl.set(refId, await canReadRefSafe(ports, subject, ref))
    }
  }

  // Pass 2: exact ACL applied uniformly to sourceRefs and evidence refs by business builder.
  const secondPass = buildHandoffPackage({
    ...commonInput,
    ...(ports.canReadRef ? {canUseRef: (ref: Ref) => acl.get(ref.refId) === true} : {}),
  })
  return secondPass
}

// ---- Create / export ----
async function createStoredRecord(
  ports: ContinuityHandoffPorts,
  options: HandoffHostOptions | undefined,
  ctx: Context,
  input: unknown,
): Promise<{rec: StoredHandoffRecord, subject: Id}> {
  if (!originTrusted(ctx, options, 'create')) throw new Refusal(403, 'ORIGIN_REFUSED')
  const req = parseHandoffCreateRequest(input)
  const subject = await subjectOf(ports, ctx, 'create')
  const {project} = await authorizeScope(ports, subject, req.scope.projectId, req.scope.versionId)

  // Scope/taskKey domain alignment checked after version membership so VERSION_UNKNOWN stays locatable.
  if (req.taskKey.projectId !== req.scope.projectId || req.taskKey.versionId !== req.scope.versionId) {
    throw new Refusal(422, 'TASK_OUT_OF_SCOPE', {path: 'taskKey'})
  }

  const binding = project?.binding ?? null
  const repoId = req.scope.repoId || (binding && typeof binding.repoId === 'string' ? binding.repoId : '')
  if (!repoId) throw new Refusal(422, 'REPOSITORY_REQUIRED', {path: 'repoId'})
  if (binding && typeof binding.repoId === 'string' && binding.repoId !== repoId) {
    throw new Refusal(422, 'REPOSITORY_OUT_OF_SCOPE', {path: 'repoId'})
  }
  if (ports.repositories) {
    const repo = await ports.repositories.find(repoId as Id)
    if (repo === null || repo === undefined) throw new Refusal(422, 'REPOSITORY_UNKNOWN', {path: 'repoId'})
  }
  const scopeForHead: Scope = {projectId: req.scope.projectId, versionId: req.scope.versionId, repoId, ref: req.scope.ref || 'main'}
  const scopeParsed = parseScope(scopeForHead)
  if (!scopeParsed.ok) throw invalid('scope.ref')

  // Idempotency key binds (subject, project, version, requestId) to canonical semantic request digest.
  const requestKey = requestKeyOf(subject, req.scope.projectId, req.scope.versionId, req.requestId)
  const lang = normalizeHandoffLang(req.lang)
  const requestDigest = digestOf({
    v: 1,
    subject: String(subject),
    projectId: req.scope.projectId,
    versionId: req.scope.versionId,
    repoId,
    ref: req.scope.ref || 'main',
    taskKey: req.taskKey,
    revision: req.revision,
    mode: req.mode,
    lang,
    requestId: req.requestId,
  })

  const storage = storageOf(ports)
  const existingByReq = await storage.getByRequest(requestKey)
  if (existingByReq) {
    if (existingByReq.requestDigest !== requestDigest) throw new Refusal(409, 'HANDOFF_REQUEST_CONFLICT')
    return {rec: existingByReq, subject}
  }

  // Resolve authoritative task data (never from client body).
  let resolution: HandoffTaskResolution | null = null
  if (ports.resolveTask) {
    resolution = await ports.resolveTask(subject, scopeParsed.value, req.taskKey)
  } else if (ports.taskIndex) {
    try {
      const detail = await ports.taskIndex.readTask(subject, req.taskKey) as unknown as Record<string, unknown>
      if (detail && typeof detail === 'object') {
        const row = isPlainObj(detail.row) ? detail.row : detail
        resolution = {
          ...(typeof row.name === 'string' ? {title: row.name} : {}),
          ...(typeof row.status === 'string' ? {status: row.status} : {}),
        }
      }
    } catch (e) {
      if (e instanceof Refusal && e.status === 404) throw e
      throw new Refusal(503, 'SOURCE_UNAVAILABLE')
    }
  }
  if (!resolution) {
    if (!ports.resolveTask && !ports.taskIndex) throw new Refusal(503, 'SOURCE_UNAVAILABLE')
    throw new Refusal(404, 'NOT_FOUND')
  }

  // Resolve base SHA (task baseline) and live current HEAD (for stale baseline warning).
  let headInfo: {headSha?: string | null, baseSha?: string | null, planDigest?: string | null} = {}
  if (ports.readHead) {
    const raw = await ports.readHead(scopeParsed.value, req.taskKey)
    if (typeof raw === 'string') headInfo = {headSha: raw}
    else if (raw && typeof raw === 'object') headInfo = raw
  }
  const baseCandidate = resolution.baseSha ?? headInfo.baseSha ?? resolution.headSha ?? headInfo.headSha ?? null
  if (typeof baseCandidate !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(baseCandidate.trim())) {
    throw new Refusal(422, 'BASE_SHA_UNKNOWN', {path: 'baseSha'})
  }
  const currentHeadRaw = ports.readHead ? (headInfo.headSha ?? null) : (resolution.headSha ?? baseCandidate)
  const currentHeadSha = currentHeadRaw && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(currentHeadRaw) ? currentHeadRaw.toLowerCase() : null

  const refResolved = scopeParsed.value.ref || resolution.ref || 'main'
  const finalScopeParsed = parseScope({...scopeParsed.value, ref: refResolved, actor: subject})
  if (!finalScopeParsed.ok) throw invalid('scope')
  const scope: Scope = {...finalScopeParsed.value, taskKey: req.taskKey}

  const evidence = [
    ...(resolution.evidence ?? []),
    ...(ports.listEvidence ? await ports.listEvidence(subject, req.taskKey) : []),
  ]
  const attempts = [
    ...(resolution.attempts ?? []),
    ...(ports.listAttempts ? await ports.listAttempts(subject, req.taskKey) : []),
  ]
  const allowedFields = ports.allowedFields
    ? await ports.allowedFields(subject, req.taskKey)
    : resolution.allowedFields

  const handoffId = 'ho-' + digestOf({requestKey, requestDigest}).slice(0, 32)
  const revision = resolution.revision !== undefined ? resolution.revision : req.revision

  const pkg = await buildFilteredPackage(ports, subject, scope, req.taskKey, resolution, {
    evidence, attempts,
    ...(allowedFields !== undefined ? {allowedFields} : {}),
    baseSha: baseCandidate.trim().toLowerCase(),
    currentHeadSha,
    ...(resolution.planDigest !== undefined ? {planDigest: resolution.planDigest} : {}),
    handoffId,
    requestId: req.requestId,
    mode: req.mode,
    lang,
  })

  const createdAtRaw = ports.clock ? ports.clock() : new Date().toISOString()
  const createdAt = new Date(createdAtRaw).toISOString()

  const record: StoredHandoffRecord = {
    handoff: pkg.handoff,
    requestKey,
    requestDigest,
    owner: subject,
    revision,
    mode: req.mode,
    lang,
    createdAt,
    context: pkg.renderContext,
  }
  const saved = await storage.putIfAbsent(record)
  if (saved.requestDigest !== requestDigest) throw new Refusal(409, 'HANDOFF_REQUEST_CONFLICT')
  return {rec: saved, subject}
}

export async function createContinuityHandoff(
  ports: ContinuityHandoffPorts,
  ctx: Context,
  input: unknown,
  options?: HandoffHostOptions,
): Promise<Handoff> {
  const {rec, subject} = await createStoredRecord(ports, options, ctx, input)
  // Re-render owner view through read-view filter so ACL revocation between concurrent calls never leaks.
  const visible = await filterRecordForSubject(ports, subject, rec)
  return visible.handoff
}

export async function createContinuityHandoffPackage(
  ports: ContinuityHandoffPorts,
  ctx: Context,
  input: unknown,
  options?: HandoffHostOptions,
): Promise<HandoffPackage> {
  const {rec, subject} = await createStoredRecord(ports, options, ctx, input)
  const view = await filterRecordForSubject(ports, subject, rec)
  return renderHandoffPackageFromContext(view.handoff, view.context, rec.mode)
}

// ---- Read / refresh lookup ----
type ParsedReadQuery = {
  handoffId?: string
  projectId?: string
  versionId?: string
  repoId?: string
  ref?: string
  taskKey?: TaskKey
}

function parseReadQuery(input: unknown): ParsedReadQuery {
  if (!isPlainObj(input)) throw invalid('$')
  const scopeObj = input.scope === undefined ? {} : (isPlainObj(input.scope) ? input.scope : (() => { throw invalid('scope') })())
  const out: ParsedReadQuery = {}
  const handoffId = input.handoffId ?? scopeObj.handoffId
  if (handoffId !== undefined) {
    if (typeof handoffId !== 'string' || handoffId.trim() === '') throw invalid('handoffId')
    out.handoffId = handoffId
  }
  const p = input.projectId ?? scopeObj.projectId
  const v = input.versionId ?? scopeObj.versionId
  const r = input.repoId ?? scopeObj.repoId
  const f = input.ref ?? scopeObj.ref
  if (p !== undefined) {
    if (typeof p !== 'string' || !p) throw invalid('projectId')
    out.projectId = p
  }
  if (v !== undefined) {
    if (typeof v !== 'string' || !v) throw invalid('versionId')
    out.versionId = v
  }
  if (typeof r === 'string' && r) out.repoId = r
  if (typeof f === 'string' && f) out.ref = f

  const rawTk = input.taskKey ?? scopeObj.taskKey ?? (
    (input.phase !== undefined || input.taskId !== undefined || scopeObj.phase !== undefined || scopeObj.taskId !== undefined)
      ? {
        projectId: out.projectId ?? '',
        versionId: out.versionId ?? '',
        phase: input.phase ?? scopeObj.phase,
        taskId: input.taskId ?? scopeObj.taskId,
      }
      : undefined
  )
  if (rawTk !== undefined) {
    const t = parseTaskKey(rawTk)
    if (!t.ok) throw invalid('taskKey')
    out.taskKey = t.value
    out.projectId = out.projectId ?? t.value.projectId
    out.versionId = out.versionId ?? t.value.versionId
  }
  return out
}

// Filters stored record per current reader's project access + ref ACL without mutating stored state.
async function filterRecordForSubject(
  ports: ContinuityHandoffPorts,
  subject: Id,
  rec: StoredHandoffRecord,
): Promise<{handoff: Handoff, context: HandoffRenderContext}> {
  const h = rec.handoff
  const keptRefs: Ref[] = []
  const removed = new Set<string>()
  for (const r of h.sourceRefs) {
    if (await canReadRefSafe(ports, subject, r)) keptRefs.push(r)
    else removed.add(r.refId)
  }
  let filteredHandoff = h
  if (removed.size > 0) {
    const gaps = new Set<string>(h.gaps as readonly string[])
    gaps.add('REFS_FILTERED')
    const candidate = {...h, sourceRefs: keptRefs, gaps: [...gaps]} as Handoff
    const parsed = parseHandoff(candidate)
    if (parsed.ok) filteredHandoff = parsed.value
  }
  const context: HandoffRenderContext = removed.size === 0
    ? rec.context
    : {
      ...rec.context,
      evidenceSummary: (rec.context.evidenceSummary ?? []).filter(item => !item.refId || !removed.has(item.refId)),
      refsFiltered: (rec.context.refsFiltered ?? 0) + removed.size,
    }
  return {handoff: filteredHandoff, context}
}

async function loadRecordForQuery(
  ports: ContinuityHandoffPorts,
  ctx: Context,
  queryInput: unknown,
  options: HandoffHostOptions | undefined,
): Promise<{rec: StoredHandoffRecord, subject: Id} | null> {
  if (!originTrusted(ctx, options, 'read')) throw new Refusal(403, 'ORIGIN_REFUSED')
  const subject = await subjectOf(ports, ctx, 'read')
  const q = parseReadQuery(queryInput)
  const storage = storageOf(ports)

  let rec: StoredHandoffRecord | null = null
  if (q.handoffId) {
    rec = await storage.getById(q.handoffId)
    if (!rec) return null
  } else {
    if (!q.taskKey && !q.projectId) throw invalid('taskKey')
    const scope: Scope = {
      projectId: (q.projectId ?? q.taskKey?.projectId ?? '') as Id,
      versionId: (q.versionId ?? q.taskKey?.versionId ?? '') as Id,
      repoId: (q.repoId ?? 'pending') as Id,
      ref: q.ref ?? 'main',
    }
    if (q.taskKey) {
      rec = await storage.findLatest(scope, q.taskKey)
    } else if (storage.listByScope) {
      const list = await storage.listByScope(scope)
      rec = list.length ? list[list.length - 1] ?? null : null
    }
    if (!rec) return null
  }

  // Query scope constraints (prevent cross-project probing even with a valid handoffId).
  if (q.projectId && q.projectId !== rec.handoff.scope.projectId) return null
  if (q.versionId && q.versionId !== rec.handoff.scope.versionId) return null
  if (q.repoId && q.repoId !== rec.handoff.scope.repoId) return null
  if (q.ref && q.ref !== rec.handoff.scope.ref) return null
  if (q.taskKey && !sameHandoffTaskKey(q.taskKey, rec.handoff.taskKey)) return null

  // Re-evaluate live project access and version membership at read time (404 = indistinguishable from missing).
  try {
    await authorizeScope(ports, subject, rec.handoff.scope.projectId, rec.handoff.scope.versionId)
  } catch (e) {
    if (e instanceof Refusal && e.status === 404) return null
    throw e
  }
  return {rec, subject}
}

export async function getContinuityHandoff(
  ports: ContinuityHandoffPorts,
  ctx: Context,
  query: unknown,
  options?: HandoffHostOptions,
): Promise<Handoff | null> {
  const found = await loadRecordForQuery(ports, ctx, query, options)
  if (!found) return null
  return (await filterRecordForSubject(ports, found.subject, found.rec)).handoff
}

export async function readContinuityHandoff(
  ports: ContinuityHandoffPorts,
  ctx: Context,
  query: unknown,
  options?: HandoffHostOptions,
): Promise<Handoff> {
  const found = await loadRecordForQuery(ports, ctx, query, options)
  if (!found) throw new Refusal(404, 'NOT_FOUND')
  return (await filterRecordForSubject(ports, found.subject, found.rec)).handoff
}

export async function getContinuityHandoffPackage(
  ports: ContinuityHandoffPorts,
  ctx: Context,
  query: unknown,
  options?: HandoffHostOptions,
): Promise<HandoffPackage | null> {
  const found = await loadRecordForQuery(ports, ctx, query, options)
  if (!found) return null
  const view = await filterRecordForSubject(ports, found.subject, found.rec)
  return renderHandoffPackageFromContext(view.handoff, view.context, found.rec.mode)
}

export async function readContinuityHandoffPackage(
  ports: ContinuityHandoffPorts,
  ctx: Context,
  query: unknown,
  options?: HandoffHostOptions,
): Promise<HandoffPackage> {
  const found = await loadRecordForQuery(ports, ctx, query, options)
  if (!found) throw new Refusal(404, 'NOT_FOUND')
  const view = await filterRecordForSubject(ports, found.subject, found.rec)
  return renderHandoffPackageFromContext(view.handoff, view.context, found.rec.mode)
}

export async function listContinuityHandoffs(
  ports: ContinuityHandoffPorts,
  ctx: Context,
  query: unknown,
  options?: HandoffHostOptions,
): Promise<Handoff[]> {
  if (!originTrusted(ctx, options, 'read')) throw new Refusal(403, 'ORIGIN_REFUSED')
  const subject = await subjectOf(ports, ctx, 'read')
  if (!isPlainObj(query)) throw invalid('$')
  const scopeObj = isPlainObj(query.scope) ? query.scope : query
  const projectId = typeof scopeObj.projectId === 'string' ? scopeObj.projectId : ''
  const versionId = typeof scopeObj.versionId === 'string' ? scopeObj.versionId : ''
  if (!projectId || !versionId) throw invalid('projectId')
  await authorizeScope(ports, subject, projectId, versionId)
  const storage = storageOf(ports)
  if (!storage.listByScope) return []
  const scope: Scope = {projectId: projectId as Id, versionId: versionId as Id, repoId: 'pending' as Id, ref: 'main'}
  const rows = await storage.listByScope(scope)
  const out: Handoff[] = []
  for (const rec of rows) {
    if (typeof scopeObj.repoId === 'string' && scopeObj.repoId && rec.handoff.scope.repoId !== scopeObj.repoId) continue
    out.push((await filterRecordForSubject(ports, subject, rec)).handoff)
  }
  return out
}
