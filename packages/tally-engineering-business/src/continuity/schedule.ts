// R8.1 C10 multi-executor and passive resource coordination (pure, browser-safe, model-free).
// Consumes already-read facts only: claims/leases, dependencies, write sets, agentConcurrency,
// passive CPU/GPU resource observations, open handoffs and Snapshot progress/reconciliation.
// Boundaries:
// - Pure judgement, NOT a scheduler: no clock, timers, randomness, filesystem, network or model.
// - Never releases/claims a lease, never dispatches, never starts execution. Every item is a read-only
//   recommendation whose actual execution still re-checks through the existing claim/dispatch path.
// - Handoff records change handoff state only: open handoffs mark execution UNKNOWN until re-checked.
// - Unknown, occupied or stale resource/lease state keeps dependent tasks restricted with explicit
//   blockers, basis and reasons, and recommends work that does not depend on them.
import type {TaskKey} from '../../../tally-contracts/src/index.ts'

export const SCHEDULE_POLICY_VERSION = 'r8.1-c10-schedule-v1'
export const SCHEDULE_SCHEMA_VERSION = 1
export const DEFAULT_AGENT_CONCURRENCY = 3
export const MIN_AGENT_CONCURRENCY = 1
export const MAX_AGENT_CONCURRENCY = 6
export const DEFAULT_RESOURCE_TTL_MS = 60_000
export const DEFAULT_STATE_TTL_MS = 120_000
export const SCHEDULE_BASIS_PREFIX = 'c10.schedule='

export type ScheduleScopeInput = {
  projectId: string
  versionId: string
  repoId?: string | undefined
  ref?: string | undefined
}

export type ScheduleTaskInput = {
  taskKey: TaskKey
  title?: string | undefined
  goal?: string | undefined
  criteria?: readonly unknown[] | undefined
  acceptance?: readonly unknown[] | undefined
  expected?: readonly string[] | undefined
  writeSet?: readonly string[] | undefined
  dependsOn?: readonly TaskKey[] | undefined
  rev?: number | undefined
  progress?: string | undefined
  reconciliation?: string | undefined
  resources?: readonly string[] | undefined
  requiresGpu?: boolean | undefined
  capabilities?: readonly string[] | undefined
  prerequisiteChanged?: boolean | undefined
  verifiedAgainstHeadSha?: string | null | undefined
  specRevAtVerification?: number | null | undefined
}

export type ScheduleLeaseFact = {
  claimId: string
  taskKey?: TaskKey | null | undefined
  taskId?: string | null | undefined
  subject?: string | null | undefined
  state: string
  ownerState?: string | null | undefined
  expiresAt?: string | null | undefined
  acquiredAt?: string | null | undefined
  paths?: readonly string[] | undefined
  writeSet?: readonly string[] | undefined
  resources?: readonly string[] | undefined
  repoId?: string | null | undefined
  ref?: string | null | undefined
}

export type ScheduleRunFact = {
  attemptId?: string | null | undefined
  taskKey?: TaskKey | null | undefined
  taskId?: string | null | undefined
  status: string
  finished?: boolean | undefined
  endedAt?: string | null | undefined
  writeSet?: readonly string[] | undefined
  startedAt?: string | null | undefined
  capabilities?: readonly string[] | undefined
}

export type ScheduleHandoffFact = {
  handoffId: string
  taskKey: TaskKey
  state?: string | undefined
  executionState?: string | undefined
  writeSet?: readonly string[] | undefined
  planDigest?: string | undefined
  baseSha?: string | undefined
}

export type ScheduleResourceState = {
  resource: string
  status?: string | undefined
  busy?: boolean | undefined
  observedAt?: string | null | undefined
  expiresAt?: string | null | undefined
  holder?: string | null | undefined
  taskId?: string | null | undefined
  source?: string | null | undefined
}

export type PassiveResourceState = ScheduleResourceState

export type SchedulePrerequisiteChange = {
  taskKey?: TaskKey | undefined
  taskId?: string | undefined
  reason?: string | undefined
  changedPaths?: readonly string[] | undefined
}

export type ScheduleInput = {
  scope: ScheduleScopeInput
  now: string
  lang?: string | undefined
  tasks?: readonly ScheduleTaskInput[] | undefined
  specs?: readonly ScheduleTaskInput[] | undefined
  snapshotTasks?: readonly {taskKey: TaskKey, progress?: string | undefined, reconciliation?: string | undefined}[] | undefined
  leases?: readonly ScheduleLeaseFact[] | undefined
  leaseStateKnown?: boolean | undefined
  leaseRefs?: readonly string[] | undefined
  runs?: readonly ScheduleRunFact[] | undefined
  handoffs?: readonly ScheduleHandoffFact[] | undefined
  resourceStates?: readonly ScheduleResourceState[] | undefined
  resourceTtlMs?: number | undefined
  agentConcurrency?: number | undefined
  stateObservedAt?: string | null | undefined
  stateTtlMs?: number | undefined
  stale?: boolean | undefined
  revision?: number | null | undefined
  expectedRevision?: number | null | undefined
  planDigest?: string | null | undefined
  expectedPlanDigest?: string | null | undefined
  headSha?: string | null | undefined
  expectedHeadSha?: string | null | undefined
  prerequisiteChanges?: readonly SchedulePrerequisiteChange[] | undefined
  affectedTaskIds?: readonly string[] | undefined
  unknownExecutionTaskIds?: readonly string[] | undefined
}

export type ScheduleResourceSummary = {
  resource: string
  status: 'idle' | 'busy' | 'unknown' | 'stale'
  observedAt: string | null
  holder: string | null
}

export type ScheduleTaskDecision = {
  taskKey: TaskKey
  taskId: string
  label: string
  status: 'parallel' | 'restricted'
  ready: boolean
  blockers: string[]
  basis: string[]
  reasons: string[]
  writeSet: string[]
  dependsOn: TaskKey[]
  resources: string[]
  conflictsWith: string[]
  occupiedBy: string | null
  handoffId: string | null
  handoffState: string | null
  executionStatus: 'idle' | 'leased' | 'running' | 'unknown'
  reCheckRequired: boolean
  executable: false
  autoApplicable: false
}

export type ScheduleSummaryItem = {
  taskKey: TaskKey
  taskId: string
  label: string
  status: 'parallel' | 'restricted'
  ready: boolean
  blockers: string[]
  basis: string[]
  reasons: string[]
  writeSet: string[]
  resources: string[]
  conflictsWith: string[]
  occupiedBy: string | null
  handoffId: string | null
  handoffState: string | null
  executionStatus: 'idle' | 'leased' | 'running' | 'unknown'
  reCheckRequired: boolean
  executable: false
  autoApplicable: false
}

export type ScheduleSummary = {
  schemaVersion: 1
  policyVersion: string
  agentConcurrency: number
  activeExecutorCount: number
  availableSlots: number
  staleState: boolean
  parallel: ScheduleSummaryItem[]
  restricted: ScheduleSummaryItem[]
  parallelTaskIds: string[]
  restrictedTaskIds: string[]
  recommendedTaskIds: string[]
  completedTaskIds: string[]
  resources: ScheduleResourceSummary[]
  leases: {active: number, expired: number, expiredUnknownOwner: number, refsUnresolved: number}
  handoffs: {open: number, ids: string[], executionAssumed: false, recheckRequired: boolean}
  handoffOnlyChangesState: true
  gaps: string[]
  basis: string[]
}

export type ScheduleResult = Omit<ScheduleSummary, 'parallel' | 'restricted'> & {
  parallel: ScheduleTaskDecision[]
  restricted: ScheduleTaskDecision[]
  checkedAt: string
  scope: {projectId: string, versionId: string, repoId: string | null, ref: string | null}
  lang: 'zh' | 'en'
  leasesReleased: 0
  networkScanned: false
  readOnly: true
  dispatched: false
  executed: false
  executable: false
  autoApplicable: false
  executionRoute: 'existing-claim-dispatch'
}

const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

function cleanText(v: unknown, max = 200): string {
  const raw = typeof v === 'string' ? v : ''
  return raw
    .replace(/[<>]/g, ' ')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]+/g, ' ')
    .replace(/(?:bearer\s+\S+|token\s*=\s*\S+|gh[pousr]_[A-Za-z0-9]+|github_pat_[A-Za-z0-9_]+|sk-[A-Za-z0-9_-]+)/gi, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

export function taskKeyId(k: Pick<TaskKey, 'projectId' | 'versionId' | 'phase' | 'taskId'>): string {
  return JSON.stringify([String(k.projectId), String(k.versionId), String(k.phase), String(k.taskId)])
}

export function taskLabel(k: Pick<TaskKey, 'phase' | 'taskId'>): string {
  return `${k.phase}/${k.taskId}`
}

export function normalizeSchedulePath(path: unknown): string {
  if (typeof path !== 'string') return ''
  let s = path.normalize('NFC').replace(/\\/g, '/').replace(/\/{2,}/g, '/').trim()
  while (s.startsWith('./')) s = s.slice(2)
  while (s.endsWith('/**')) s = s.slice(0, -3)
  while (s.endsWith('/')) s = s.slice(0, -1)
  while (s.startsWith('./')) s = s.slice(2)
  return s.toLowerCase()
}

// Segment-aware case-insensitive overlap, consistent with claims/resources.ts overlaps semantics.
export function schedulePathsOverlap(a: unknown, b: unknown): boolean {
  const x = normalizeSchedulePath(a), y = normalizeSchedulePath(b)
  if (!x || !y || x === '.' || y === '.') return false
  return x === y || x.startsWith(y + '/') || y.startsWith(x + '/')
}

function firstOverlap(a: readonly string[], b: readonly string[]): string | null {
  for (const x of a) for (const y of b) if (schedulePathsOverlap(x, y)) return String(x)
  return null
}

// Exact port of claims/resources.ts branchKey (pure string normalisation, no imports).
function branchKey(ref: string): string {
  const full = ref.startsWith('refs/') ? ref : ref.startsWith('heads/') ? 'refs/' + ref : 'refs/heads/' + ref
  if (!full.startsWith('refs/heads/')) return full
  const name = full.slice(11)
  return name.startsWith('refs/') || name.startsWith('heads/') ? full : name
}

export function isValidAgentConcurrency(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= MIN_AGENT_CONCURRENCY && v <= MAX_AGENT_CONCURRENCY
}

export function normalizeAgentConcurrency(v: unknown): number {
  return isValidAgentConcurrency(v) ? v : DEFAULT_AGENT_CONCURRENCY
}

function pushUnique(list: string[], value: string, max = 80): void {
  if (!value || list.includes(value) || list.length >= max) return
  list.push(value)
}

type MergedTask = {
  taskKey: TaskKey
  progress: string | undefined
  reconciliation: string | undefined
  writeSet: string[]
  dependsOn: TaskKey[]
  rev: number | undefined
  resources: string[] | undefined
  requiresGpu: boolean | undefined
  capabilities: string[]
  prerequisiteChanged: boolean
  verifiedAgainstHeadSha: string | null
  specRevAtVerification: number | null
}

type EvalItem = {
  task: MergedTask
  taskKey: TaskKey
  taskId: string
  label: string
  writeSet: string[]
  dependsOn: TaskKey[]
  requiredResources: string[]
  blockers: string[]
  basis: string[]
  reasons: string[]
  conflictsWith: string[]
  occupiedBy: string | null
  handoffId: string | null
  handoffState: string | null
  executionStatus: 'idle' | 'leased' | 'running' | 'unknown'
}

type NormalizedLease = {
  raw: ScheduleLeaseFact
  claimId: string
  taskKey: TaskKey | null
  taskId: string | null
  subject: string | null
  paths: string[]
  repoId: string | null
  refKey: string | null
  isActive: boolean
  isExpired: boolean
  expiryUnknown: boolean
  ownerState: 'alive' | 'dead' | 'unknown'
  expiresAt: string | null
}

type NormalizedResourceEntry = {
  name: string
  entryStatus: 'idle' | 'busy' | 'stale' | 'unknown'
  observedAt: string | null
  expiresAt: string | null
  holder: string | null
}

const isGpuResource = (r: string): boolean => r === 'gpu' || r.startsWith('gpu:')

function requiredResourcesOf(t: {resources?: readonly string[] | undefined, requiresGpu?: boolean | undefined, capabilities?: readonly string[] | undefined}): string[] {
  const out = new Set<string>(['cpu'])
  for (const r of t.resources ?? []) {
    const n = String(r ?? '').trim().toLowerCase()
    if (!n) continue
    out.add(n === 'gpu' || n.startsWith('gpu:') ? 'gpu' : n)
  }
  if (t.requiresGpu === true) out.add('gpu')
  for (const c of t.capabilities ?? []) {
    const cs = String(c ?? '').trim().toLowerCase()
    if (cs === 'gpu' || cs.startsWith('gpu:')) out.add('gpu')
  }
  return [...out].sort(cmpStr)
}

function isValidSummary(v: unknown): v is ScheduleSummary {
  if (!isObj(v)) return false
  return Array.isArray(v.parallel) && Array.isArray(v.restricted)
    && Array.isArray(v.parallelTaskIds) && Array.isArray(v.restrictedTaskIds) && Array.isArray(v.recommendedTaskIds)
    && typeof v.agentConcurrency === 'number' && Number.isSafeInteger(v.agentConcurrency)
    && isObj(v.leases) && isObj(v.handoffs) && Array.isArray(v.resources) && Array.isArray(v.gaps)
}

function toSummaryItem(d: ScheduleTaskDecision): ScheduleSummaryItem {
  return {
    taskKey: {...d.taskKey},
    taskId: d.taskId,
    label: d.label,
    status: d.status,
    ready: d.ready,
    blockers: [...d.blockers],
    basis: d.basis.slice(0, 12),
    reasons: d.reasons.slice(0, 4),
    writeSet: [...d.writeSet],
    resources: [...d.resources],
    conflictsWith: d.conflictsWith.slice(0, 10),
    occupiedBy: d.occupiedBy,
    handoffId: d.handoffId,
    handoffState: d.handoffState,
    executionStatus: d.executionStatus,
    reCheckRequired: d.reCheckRequired,
    executable: false,
    autoApplicable: false,
  }
}

export function summarizeSchedule(r: ScheduleResult): ScheduleSummary {
  const parallel = r.parallel.slice(0, 20).map(toSummaryItem)
  const restricted = r.restricted.slice(0, 80).map(toSummaryItem)
  return {
    schemaVersion: 1,
    policyVersion: r.policyVersion,
    agentConcurrency: r.agentConcurrency,
    activeExecutorCount: r.activeExecutorCount,
    availableSlots: r.availableSlots,
    staleState: r.staleState,
    parallel,
    restricted,
    parallelTaskIds: parallel.map(x => x.taskId),
    restrictedTaskIds: restricted.map(x => x.taskId),
    recommendedTaskIds: parallel.map(x => x.taskId),
    completedTaskIds: [...r.completedTaskIds],
    resources: r.resources.map(x => ({...x})),
    leases: {...r.leases},
    handoffs: {open: r.handoffs.open, ids: [...r.handoffs.ids], executionAssumed: false, recheckRequired: r.handoffs.recheckRequired},
    handoffOnlyChangesState: true,
    gaps: [...r.gaps],
    basis: [...r.basis],
  }
}

export function encodeScheduleBasis(summary: ScheduleSummary): string {
  return SCHEDULE_BASIS_PREFIX + JSON.stringify(summary)
}

export function decodeScheduleBasis(basis: unknown): ScheduleSummary | null {
  if (!Array.isArray(basis)) return null
  for (let i = basis.length - 1; i >= 0; i--) {
    const entry = basis[i]
    if (typeof entry !== 'string' || !entry.startsWith(SCHEDULE_BASIS_PREFIX)) continue
    try {
      const parsed: unknown = JSON.parse(entry.slice(SCHEDULE_BASIS_PREFIX.length))
      if (isValidSummary(parsed)) return parsed
    } catch { return null }
  }
  return null
}

export function scheduleSummaryOf(nextResult: unknown): ScheduleSummary | null {
  if (!isObj(nextResult)) return null
  if (isValidSummary(nextResult.schedule)) return nextResult.schedule
  return decodeScheduleBasis(nextResult.basis)
}

export function scheduleCoordination(input: ScheduleInput): ScheduleResult {
  const scopeProject = String(input.scope.projectId)
  const scopeVersion = String(input.scope.versionId)
  const scopeRepo = input.scope.repoId !== undefined && input.scope.repoId !== null ? String(input.scope.repoId) : null
  const scopeRef = typeof input.scope.ref === 'string' && input.scope.ref ? branchKey(input.scope.ref) : null
  const lang: 'zh' | 'en' = typeof input.lang === 'string' && input.lang.trim().toLowerCase().startsWith('en') ? 'en' : 'zh'
  const en = lang === 'en'
  const nowMs = Date.parse(input.now)
  const effectiveNowMs = Number.isFinite(nowMs) ? nowMs : Date.parse('1970-01-01T00:00:00.000Z')
  const nowIso = Number.isFinite(nowMs) ? new Date(effectiveNowMs).toISOString() : input.now
  const agentConcurrency = normalizeAgentConcurrency(input.agentConcurrency)
  const resourceTtlMs = typeof input.resourceTtlMs === 'number' && Number.isFinite(input.resourceTtlMs) && input.resourceTtlMs > 0
    ? input.resourceTtlMs : DEFAULT_RESOURCE_TTL_MS
  const stateTtlMs = typeof input.stateTtlMs === 'number' && Number.isFinite(input.stateTtlMs) && input.stateTtlMs > 0
    ? input.stateTtlMs : DEFAULT_STATE_TTL_MS

  // ---- merge task rows (snapshotTasks -> specs -> tasks, explicit later fields win) -------------
  const mergedMap = new Map<string, MergedTask>()
  const ensureMerged = (k: TaskKey): MergedTask | null => {
    if (!k || typeof k.taskId !== 'string' || String(k.projectId) !== scopeProject || String(k.versionId) !== scopeVersion) return null
    const id = taskKeyId(k)
    let m = mergedMap.get(id)
    if (!m) {
      m = {
        taskKey: {projectId: k.projectId, versionId: k.versionId, phase: k.phase, taskId: k.taskId},
        progress: undefined, reconciliation: undefined, writeSet: [], dependsOn: [],
        rev: undefined, resources: undefined, requiresGpu: undefined, capabilities: [],
        prerequisiteChanged: false, verifiedAgainstHeadSha: null, specRevAtVerification: null,
      }
      mergedMap.set(id, m)
    }
    return m
  }
  for (const st of input.snapshotTasks ?? []) {
    if (!st || !st.taskKey) continue
    const m = ensureMerged(st.taskKey)
    if (!m) continue
    if (st.progress !== undefined) m.progress = String(st.progress)
    if (st.reconciliation !== undefined) m.reconciliation = String(st.reconciliation)
  }
  const applySpecLike = (s: ScheduleTaskInput, isTaskLayer: boolean) => {
    if (!s || !s.taskKey) return
    const m = ensureMerged(s.taskKey)
    if (!m) return
    if (s.writeSet !== undefined) m.writeSet = (s.writeSet ?? []).map(String).filter(Boolean)
    if (s.dependsOn !== undefined) m.dependsOn = (s.dependsOn ?? []).filter(d => d && typeof d.taskId === 'string').map(d => ({...d}))
    if (s.rev !== undefined) m.rev = s.rev
    if (s.resources !== undefined) m.resources = [...(s.resources ?? [])]
    if (s.requiresGpu !== undefined) m.requiresGpu = s.requiresGpu === true
    if (s.capabilities !== undefined) m.capabilities = (s.capabilities ?? []).map(String)
    if (s.prerequisiteChanged === true) m.prerequisiteChanged = true
    if (s.verifiedAgainstHeadSha !== undefined) m.verifiedAgainstHeadSha = s.verifiedAgainstHeadSha
    if (s.specRevAtVerification !== undefined) m.specRevAtVerification = s.specRevAtVerification
    if (isTaskLayer || s.progress !== undefined) {
      if (s.progress !== undefined) m.progress = String(s.progress)
      if (s.reconciliation !== undefined) m.reconciliation = String(s.reconciliation)
    }
  }
  for (const s of input.specs ?? []) applySpecLike(s, false)
  for (const t of input.tasks ?? []) applySpecLike(t, true)

  const allMerged = [...mergedMap.values()].sort((a, b) => cmpStr(taskLabel(a.taskKey), taskLabel(b.taskKey)))
  const openMerged = allMerged.filter(t => !(t.progress === 'VERIFIED' && t.reconciliation === 'CURRENT')).slice(0, 500)
  const completedTaskIds = allMerged.filter(t => t.progress === 'VERIFIED' && t.reconciliation === 'CURRENT').map(t => t.taskKey.taskId)

  // ---- dependency topology helpers (iterative, cycle-safe) --------------------------------------
  const dependentsAdj = new Map<string, Set<string>>()
  const indeg = new Map<string, number>()
  for (const m of allMerged) {
    const kId = taskKeyId(m.taskKey)
    indeg.set(kId, 0)
    if (!dependentsAdj.has(kId)) dependentsAdj.set(kId, new Set())
  }
  for (const m of allMerged) {
    const tId = taskKeyId(m.taskKey)
    for (const d of m.dependsOn) {
      if (String(d.projectId) !== scopeProject || String(d.versionId) !== scopeVersion) continue
      const dId = taskKeyId(d)
      if (!indeg.has(dId) || dId === tId) continue
      const set = dependentsAdj.get(dId)
      if (set && !set.has(tId)) {
        set.add(tId)
        indeg.set(tId, (indeg.get(tId) ?? 0) + 1)
      }
    }
  }
  const queue: string[] = []
  for (const [kId, deg] of [...indeg.entries()].sort((a, b) => cmpStr(a[0], b[0]))) if (deg === 0) queue.push(kId)
  for (let at = 0; at < queue.length; at++) {
    const cur = queue[at] as string
    const nexts = [...(dependentsAdj.get(cur) ?? [])].sort(cmpStr)
    for (const nxt of nexts) {
      const nd = (indeg.get(nxt) ?? 0) - 1
      indeg.set(nxt, nd)
      if (nd === 0) queue.push(nxt)
    }
  }
  const cycleInvolved = new Set<string>()
  for (const [kId, deg] of indeg) if (deg > 0) cycleInvolved.add(kId)

  const ancestorsOf = (selfKey: string, task: MergedTask): Set<string> => {
    const seen = new Set<string>()
    const stack: TaskKey[] = [...task.dependsOn]
    while (stack.length) {
      const d = stack.pop() as TaskKey
      if (!d || String(d.projectId) !== scopeProject || String(d.versionId) !== scopeVersion) continue
      const dId = taskKeyId(d)
      if (seen.has(dId)) continue
      seen.add(dId)
      const dep = mergedMap.get(dId)
      if (dep) for (const dd of dep.dependsOn) stack.push(dd)
    }
    seen.delete(selfKey)
    return seen
  }

  // ---- leases normalisation (read-only, never released) -----------------------------------------
  const leasesNorm: NormalizedLease[] = []
  const sortedLeases = [...(input.leases ?? [])].filter(l => l && typeof l.claimId === 'string').sort((a, b) => cmpStr(a.claimId, b.claimId))
  for (const l of sortedLeases) {
    if (String(l.state ?? '').toUpperCase() !== 'HELD') continue
    const expMs = l.expiresAt ? Date.parse(l.expiresAt) : NaN
    const hasExpiry = Number.isFinite(expMs)
    const isActive = hasExpiry && expMs > effectiveNowMs
    const isExpired = hasExpiry && expMs <= effectiveNowMs
    const expiryUnknown = !hasExpiry
    let ownerState: 'alive' | 'dead' | 'unknown' = 'unknown'
    if (isActive) ownerState = 'alive'
    else if (l.ownerState === 'alive' || l.ownerState === 'dead' || l.ownerState === 'unknown') ownerState = l.ownerState
    const pathsRaw = (l.paths && l.paths.length ? l.paths : (l.writeSet && l.writeSet.length ? l.writeSet : (l.resources ?? []).map(r => String(r).split('\n').at(-1) ?? String(r))))
    leasesNorm.push({
      raw: l, claimId: l.claimId,
      taskKey: l.taskKey && typeof l.taskKey.taskId === 'string' ? l.taskKey : null,
      taskId: l.taskId != null ? String(l.taskId) : (l.taskKey && typeof l.taskKey.taskId === 'string' ? String(l.taskKey.taskId) : null),
      subject: l.subject != null ? cleanText(String(l.subject), 120) : null,
      paths: pathsRaw.map(String).filter(Boolean),
      repoId: l.repoId != null ? String(l.repoId) : null,
      refKey: l.ref != null ? branchKey(String(l.ref)) : null,
      isActive, isExpired, expiryUnknown, ownerState,
      expiresAt: l.expiresAt != null ? String(l.expiresAt) : null,
    })
  }
  const leaseRelevantToScope = (l: NormalizedLease): boolean => {
    if (l.repoId !== null && scopeRepo !== null && l.repoId !== scopeRepo) return false
    if (l.refKey !== null && scopeRef !== null && l.refKey !== scopeRef) return false
    return true
  }
  const relevantLeases = leasesNorm.filter(leaseRelevantToScope)
  const leaseSummary = {
    active: relevantLeases.filter(l => l.isActive).length,
    expired: relevantLeases.filter(l => l.isExpired).length,
    expiredUnknownOwner: relevantLeases.filter(l => l.isExpired && l.ownerState === 'unknown').length,
    refsUnresolved: (input.leaseRefs ?? []).length,
  }

  // ---- runs normalisation ------------------------------------------------------------------------
  const runsNorm = [...(input.runs ?? [])].filter(Boolean).map(r => {
    const st = String(r.status ?? '').toUpperCase()
    const isUnknownRun = st === 'UNKNOWN' || st === 'UNRESOLVED' || st === 'TIMEOUT_PENDING'
    const isRunning = !isUnknownRun && r.finished !== true &&
      (st === 'RUNNING' || st === 'REQUESTED' || st === 'STARTED' || st === 'ACTIVE' || (r.finished === false && st === ''))
    return {
      raw: r, st, isUnknownRun, isRunning,
      attemptId: r.attemptId != null ? cleanText(String(r.attemptId), 120) : null,
      taskId: r.taskId != null ? String(r.taskId) : (r.taskKey ? String(r.taskKey.taskId) : null),
      taskKey: r.taskKey ?? null,
      writeSet: (r.writeSet ?? []).map(String).filter(Boolean),
    }
  }).sort((a, b) => cmpStr(a.attemptId ?? a.taskId ?? '', b.attemptId ?? b.taskId ?? ''))

  // ---- passive resource observations ------------------------------------------------------------
  const resEntries: NormalizedResourceEntry[] = []
  for (const e of input.resourceStates ?? []) {
    if (!e || typeof e.resource !== 'string') continue
    const name = e.resource.trim().toLowerCase()
    if (!name) continue
    const statusRaw = e.status !== undefined ? String(e.status).trim().toLowerCase() : (e.busy === true ? 'busy' : e.busy === false ? 'idle' : 'unknown')
    const hasObs = e.observedAt !== undefined && e.observedAt !== null && e.observedAt !== ''
    const hasExp = e.expiresAt !== undefined && e.expiresAt !== null && e.expiresAt !== ''
    let staleObs = false
    if (hasExp) {
      const em = Date.parse(String(e.expiresAt))
      if (!Number.isFinite(em) || em <= effectiveNowMs) staleObs = true
    }
    if (!staleObs && hasObs) {
      const om = Date.parse(String(e.observedAt))
      if (!Number.isFinite(om) || effectiveNowMs - om > resourceTtlMs || om > effectiveNowMs + 5000) staleObs = true
    }
    let entryStatus: 'idle' | 'busy' | 'stale' | 'unknown'
    if (staleObs) entryStatus = 'stale'
    else if (!hasExp && !hasObs) entryStatus = statusRaw === 'busy' ? 'busy' : 'unknown'
    else entryStatus = statusRaw === 'idle' ? 'idle' : statusRaw === 'busy' ? 'busy' : 'unknown'
    resEntries.push({
      name, entryStatus,
      observedAt: hasObs ? String(e.observedAt) : null,
      expiresAt: hasExp ? String(e.expiresAt) : null,
      holder: e.holder != null ? cleanText(String(e.holder), 120) : null,
    })
  }

  const reqResourcesByTask = new Map<string, string[]>()
  for (const t of openMerged) reqResourcesByTask.set(taskKeyId(t.taskKey), requiredResourcesOf(t))
  const allResourceNames = new Set<string>()
  for (const rs of reqResourcesByTask.values()) for (const r of rs) allResourceNames.add(r)
  for (const e of resEntries) allResourceNames.add(e.name)

  const resourcesSummary: ScheduleResourceSummary[] = []
  const resResolved = new Map<string, {status: 'idle' | 'busy' | 'unknown' | 'stale', matchesCount: number, observedAt: string | null, expiresAt: string | null, holder: string | null}>()
  for (const r of [...allResourceNames].sort(cmpStr)) {
    const matches = resEntries.filter(e => e.name === r || e.name.startsWith(r + ':'))
      .sort((a, b) => cmpStr(a.entryStatus + '|' + (a.observedAt ?? ''), b.entryStatus + '|' + (b.observedAt ?? '')))
    let status: 'idle' | 'busy' | 'unknown' | 'stale'
    if (matches.length === 0) status = 'unknown'
    else if (matches.every(m => m.entryStatus === 'idle')) status = 'idle'
    else if (matches.some(m => m.entryStatus === 'stale')) status = 'stale'
    else if (matches.some(m => m.entryStatus === 'busy')) status = 'busy'
    else status = 'unknown'
    let rep: NormalizedResourceEntry | undefined
    if (status === 'idle') rep = matches.find(m => m.entryStatus === 'idle')
    else if (status === 'busy') rep = matches.find(m => m.entryStatus === 'busy')
    else if (status === 'stale') rep = matches.find(m => m.entryStatus === 'stale')
    else rep = matches[0]
    const summaryRow: ScheduleResourceSummary = {resource: r, status, observedAt: rep?.observedAt ?? null, holder: rep?.holder ?? null}
    resourcesSummary.push(summaryRow)
    resResolved.set(r, {status, matchesCount: matches.length, observedAt: summaryRow.observedAt, expiresAt: rep?.expiresAt ?? null, holder: summaryRow.holder})
  }

  // ---- scope-level stale & prerequisite seeds ---------------------------------------------------
  let staleState = input.stale === true
  if (input.stateObservedAt !== undefined && input.stateObservedAt !== null) {
    const om = Date.parse(String(input.stateObservedAt))
    if (!Number.isFinite(om) || effectiveNowMs - om > stateTtlMs || om > effectiveNowMs + 5000) staleState = true
  }
  if (input.expectedRevision !== null && input.expectedRevision !== undefined &&
      input.revision !== null && input.revision !== undefined && input.expectedRevision !== input.revision) staleState = true

  const planDigestChanged = input.expectedPlanDigest !== null && input.expectedPlanDigest !== undefined &&
    input.planDigest !== null && input.planDigest !== undefined && input.expectedPlanDigest !== input.planDigest
  const headShaChanged = input.expectedHeadSha !== null && input.expectedHeadSha !== undefined &&
    input.headSha !== null && input.headSha !== undefined && input.expectedHeadSha !== input.headSha
  const planChanged = planDigestChanged || headShaChanged

  type SeedInfo = {key: string, label: string, taskId: string, reasons: string[], paths: string[]}
  const seedMap = new Map<string, SeedInfo>()
  const addSeed = (m: MergedTask, reason?: string, paths?: readonly string[]) => {
    const key = taskKeyId(m.taskKey)
    let info = seedMap.get(key)
    if (!info) {
      info = {key, label: taskLabel(m.taskKey), taskId: m.taskKey.taskId, reasons: [], paths: []}
      seedMap.set(key, info)
    }
    if (reason) pushUnique(info.reasons, cleanText(reason, 120), 5)
    for (const p of paths ?? []) pushUnique(info.paths, cleanText(String(p), 160), 5)
  }
  const addSeedByKey = (k: TaskKey, reason?: string, paths?: readonly string[]) => {
    if (!k || String(k.projectId) !== scopeProject || String(k.versionId) !== scopeVersion) return
    const m = mergedMap.get(taskKeyId(k))
    if (m) addSeed(m, reason, paths)
  }
  const addSeedByTaskId = (taskId: string, reason?: string, paths?: readonly string[]) => {
    for (const m of allMerged) if (m.taskKey.taskId === taskId) addSeed(m, reason, paths)
  }

  for (const pc of input.prerequisiteChanges ?? []) {
    if (!pc) continue
    if (pc.taskKey) addSeedByKey(pc.taskKey, pc.reason, pc.changedPaths)
    if (pc.taskId !== undefined) addSeedByTaskId(String(pc.taskId), pc.reason, pc.changedPaths)
  }
  for (const tid of input.affectedTaskIds ?? []) addSeedByTaskId(String(tid), 'affected-task')
  for (const m of allMerged) {
    if (m.prerequisiteChanged) addSeed(m, 'task-prerequisite-changed')
    if (m.reconciliation === 'STALE') addSeed(m, 'reconciliation-stale')
    if (m.specRevAtVerification !== null && m.rev !== undefined && m.specRevAtVerification !== m.rev) addSeed(m, 'spec-rev-changed')
    if (m.verifiedAgainstHeadSha && input.headSha && m.verifiedAgainstHeadSha !== input.headSha) addSeed(m, 'verified-head-changed')
  }

  const openHandoffs = [...(input.handoffs ?? [])]
    .filter(h => h && h.taskKey && h.handoffId && !['CLOSED', 'COMPLETED', 'CANCELLED'].includes(String(h.state ?? 'OPEN').toUpperCase()))
    .sort((a, b) => cmpStr(String(a.handoffId), String(b.handoffId)))
  const openHandoffIds = [...new Set(openHandoffs.map(h => String(h.handoffId)))].sort(cmpStr)

  const scopeGaps = new Set<string>()
  if (staleState) scopeGaps.add('STALE_STATE')
  if (planChanged) scopeGaps.add('PREREQUISITE_CHANGED')
  if (input.leaseStateKnown === false) scopeGaps.add('LEASE_FACTS_UNKNOWN')
  if (leaseSummary.active > 0 || leaseSummary.refsUnresolved > 0) scopeGaps.add('ACTIVE_LEASES_PRESENT')
  if (openHandoffs.length > 0) scopeGaps.add('HANDOFF_EXECUTION_RECHECK_REQUIRED')
  if (resourcesSummary.some(r => r.status === 'stale')) scopeGaps.add('RESOURCE_STATE_STALE')

  // ---- per-task evaluation ----------------------------------------------------------------------
  const evals: EvalItem[] = openMerged.map(t => {
    const key = taskKeyId(t.taskKey)
    const label = taskLabel(t.taskKey)
    const ev: EvalItem = {
      task: t,
      taskKey: {...t.taskKey},
      taskId: t.taskKey.taskId,
      label,
      writeSet: [...t.writeSet],
      dependsOn: t.dependsOn.map(d => ({...d})),
      requiredResources: reqResourcesByTask.get(key) ?? ['cpu'],
      blockers: [],
      basis: [],
      reasons: [],
      conflictsWith: [],
      occupiedBy: null,
      handoffId: null,
      handoffState: null,
      executionStatus: 'idle',
    }
    const block = (code: string) => pushUnique(ev.blockers, code, 60)
    const basis = (b: string) => pushUnique(ev.basis, cleanText(b, 240), 60)
    const reason = (r: string) => pushUnique(ev.reasons, cleanText(r, 300), 16)
    const conflict = (id: string | null) => { if (id) pushUnique(ev.conflictsWith, cleanText(id, 120), 20) }

    if (t.progress !== undefined || t.reconciliation !== undefined) {
      basis(`progress=${t.progress ?? 'UNKNOWN'}`)
      basis(`reconciliation=${t.reconciliation ?? 'INCOMPLETE'}`)
    }
    if (t.reconciliation === 'CONFLICT') {
      block('MAPPING_CONFLICT')
      reason(en ? 'Mapping is in CONFLICT; human decision precedes parallel execution.' : '任务映射存在 CONFLICT，需先人工核对再考虑并行。')
    }
    if (t.reconciliation === 'INCOMPLETE') {
      block('RECONCILIATION_INCOMPLETE')
      reason(en ? 'Reconciliation is INCOMPLETE; state is not confirmed current.' : '核对状态为 INCOMPLETE，尚未确认完整一致。')
    }
    if (t.reconciliation === 'STALE') {
      block('RECONCILIATION_STALE')
      reason(en ? 'Reconciliation is STALE; inputs changed since last confirmation.' : '核对状态为 STALE，自上次确认后输入已变化。')
    }
    if (t.progress === 'UNKNOWN') {
      block('PROGRESS_UNKNOWN')
      reason(en ? 'Work progress is UNKNOWN; not treated as startable without confirmation.' : '工作进度为 UNKNOWN，未核实前不作为可直接启动任务。')
    }
    if (t.progress === 'CLAIMED_ONLY') {
      block('CLAIM_ONLY_NO_INDEPENDENT_EVIDENCE')
      reason(en ? 'Progress is CLAIMED_ONLY without independent evidence.' : '进度仅有 CLAIMED_ONLY 声明，缺少独立证据。')
    }
    if (t.progress === 'PARTIAL') {
      block('PARTIAL_PROGRESS_OPEN')
      reason(en ? 'Partial progress remains open; inspect remaining criteria.' : '任务处于 PARTIAL 部分进度，仍有未完成验收项。')
    }

    // Dependencies (C07-aligned codes + cross-scope + prerequisite change propagation below).
    if (!t.dependsOn.length) basis('dependsOn=none')
    for (const d of t.dependsOn) {
      const dl = taskLabel(d)
      if (String(d.projectId) !== scopeProject || String(d.versionId) !== scopeVersion) {
        block('CROSS_SCOPE_DEPENDENCY')
        block('DEPENDENCY_UNVERIFIED')
        basis(`dependsOnUnverified=${dl}`)
        basis(`crossScopeDependency=${dl}`)
        reason(en ? `Cross-scope dependency ${dl} cannot be verified inside this scope.` : `前置 ${dl} 跨出当前项目/版本范围，不能在本范围内核实。`)
        continue
      }
      const dep = mergedMap.get(taskKeyId(d))
      if (!dep || dep.progress !== 'VERIFIED' || dep.reconciliation !== 'CURRENT') {
        block('DEPENDENCY_UNVERIFIED')
        basis(`dependsOnUnverified=${dl}`)
        if (dep?.progress !== undefined) basis(`dependencyProgress=${dep.progress}`)
        reason(en ? `Blocked by unverified dependency ${dl} (not VERIFIED+CURRENT).` : `前置依赖 ${dl} 尚未核实通过（未同时满足 VERIFIED 与 CURRENT）。`)
      }
    }
    if (t.dependsOn.length && !ev.blockers.includes('DEPENDENCY_UNVERIFIED')) basis('dependsOn=verified')
    if (cycleInvolved.has(key)) {
      block('DEPENDENCY_CYCLE')
      basis('dependencyCycle=true')
      reason(en ? 'Task participates in or sits downstream of a dependency cycle.' : '任务处于依赖环或其下游，依赖无法确定拓扑顺序。')
    }

    // Active and expired leases.
    for (const l of relevantLeases) {
      const ownMatch = l.taskKey
        ? taskKeyId(l.taskKey) === key
        : (l.taskId !== null && l.taskId === t.taskKey.taskId)
      const ov = ownMatch ? null : firstOverlap(ev.writeSet, l.paths)
      if (l.isActive) {
        if (ownMatch) {
          block('ACTIVE_LEASE')
          block('LEASE_HELD')
          ev.occupiedBy = l.claimId
          ev.executionStatus = 'leased'
          basis(`lease=${l.claimId}`)
          if (l.expiresAt) basis(`leaseExpiresAt=${l.expiresAt}`)
          if (l.subject) basis(`leaseHolder=${l.subject}`)
          reason(en
            ? `Active lease ${l.claimId}${l.subject ? ' held by ' + l.subject : ''} covers this task until ${l.expiresAt}; never steal or redispatch.`
            : `存在活跃租约 ${l.claimId}${l.subject ? '（持有者 ' + l.subject + '）' : ''}，有效期至 ${l.expiresAt}；不得抢占或重发。`)
        } else if (ov) {
          block('WRITE_SET_CONFLICT')
          block('ACTIVE_LEASE')
          block('LEASE_HELD')
          basis(`writeSetOverlap=${ov}`)
          basis(`conflictLease=${l.claimId}`)
          basis(`lease=${l.claimId}`)
          const holderLabel = l.taskId ?? l.claimId
          basis(`conflictWith=${holderLabel}`)
          conflict(l.taskId)
          reason(en
            ? `Write set overlaps active lease ${l.claimId} on ${ov} (task ${holderLabel}); cannot run concurrently with lease holder.`
            : `写集 ${ov} 与活跃租约 ${l.claimId}（任务 ${holderLabel}）重叠，不能与租约持有者并行执行。`)
        }
      } else if (l.expiryUnknown) {
        if (ownMatch || ov) {
          block('LEASE_OWNER_UNKNOWN')
          block('UNKNOWN_EXECUTION')
          if (ev.executionStatus === 'idle') ev.executionStatus = 'unknown'
          basis(`lease=${l.claimId}`)
          basis('leaseExpiry=unknown')
          if (ov) basis(`writeSetOverlap=${ov}`)
          reason(en
            ? `Lease ${l.claimId} has unknown expiry; lease holder may still be writing, so external execution is unknown.`
            : `租约 ${l.claimId} 到期时间未知，持有者可能仍在写入，外部执行状态未知。`)
        }
      } else if (l.isExpired && l.ownerState !== 'dead') {
        if (ownMatch || ov) {
          basis(`lease=${l.claimId}`)
          if (l.expiresAt) basis(`leaseExpiresAt=${l.expiresAt}`)
          if (ov) basis(`writeSetOverlap=${ov}`)
          if (l.ownerState === 'alive') {
            block('LEASE_OWNER_ALIVE')
            if (ev.executionStatus === 'idle') ev.executionStatus = 'unknown'
            basis('leaseOwner=alive')
            reason(en
              ? `Lease ${l.claimId} expired but holder process is still alive; keep restricted until holder finishes or lease state is reconciled.`
              : `租约 ${l.claimId} 已过期但持有者进程仍存活，保留受限直至持有者结束或租约状态重新核对。`)
          } else {
            block('LEASE_OWNER_UNKNOWN')
            block('UNKNOWN_EXECUTION')
            ev.executionStatus = 'unknown'
            basis('leaseOwner=unknown')
            reason(en
              ? `Lease ${l.claimId} expired and holder liveness is unknown; cannot treat as free or release it.`
              : `租约 ${l.claimId} 已过期且持有者存活状态未知，不能当作空闲或擅自释放。`)
          }
        }
      }
    }

    // Runs / unknown executions.
    for (const r of runsNorm) {
      if (!r.isRunning && !r.isUnknownRun) continue
      const ownRun = r.taskKey
        ? taskKeyId(r.taskKey) === key
        : (r.taskId !== null && r.taskId === t.taskKey.taskId)
      const ov = ownRun ? null : firstOverlap(ev.writeSet, r.writeSet)
      const runLabel = r.attemptId ?? r.taskId ?? 'run'
      if (r.isRunning) {
        if (ownRun) {
          block('RUNNING_ATTEMPT')
          ev.occupiedBy = r.attemptId ?? ('run:' + t.taskKey.taskId)
          ev.executionStatus = 'running'
          basis(`run=${runLabel}`)
          basis('runStatus=RUNNING')
          reason(en
            ? `Task already has an unfinished run ${runLabel}; it is occupied and must not be dispatched again.`
            : `任务已有未结束执行 ${runLabel}（RUNNING），正在占用中，禁止重复派发。`)
        } else if (ov) {
          block('WRITE_SET_CONFLICT')
          basis(`writeSetOverlap=${ov}`)
          basis(`conflictRun=${runLabel}`)
          if (r.taskId) basis(`conflictWith=${r.taskId}`)
          conflict(r.taskId)
          reason(en
            ? `Write set overlaps active run ${runLabel} on ${ov}; do not run concurrently with a running task.`
            : `写集 ${ov} 与正在执行的运行 ${runLabel} 重叠，不能与运行中的任务并行写入。`)
        }
      } else if (r.isUnknownRun && (ownRun || ov)) {
        block('UNKNOWN_EXECUTION')
        ev.executionStatus = 'unknown'
        basis(`runStatus=${r.st}`)
        basis(`run=${runLabel}`)
        if (ov) basis(`writeSetOverlap=${ov}`)
        reason(en
          ? `Run ${runLabel} is in ${r.st} state; reconcile actual execution before any retry.`
          : `运行 ${runLabel} 处于 ${r.st} 状态，必须先核对实际执行情况，禁止盲目重发。`)
      }
    }

    if ((input.unknownExecutionTaskIds ?? []).some(x => String(x) === t.taskKey.taskId)) {
      block('UNKNOWN_EXECUTION')
      ev.executionStatus = 'unknown'
      basis('execution=unknown')
      reason(en ? 'External execution state is recorded as unknown; reconcile before running.' : '外部执行状态标记为未知，必须先核对再执行。')
    }

    if (input.leaseStateKnown === false) {
      block('LEASE_STATE_UNKNOWN')
      block('UNKNOWN_EXECUTION')
      basis('leaseState=unknown')
      reason(en
        ? 'Lease/claim state could not be read reliably; unknown lease state is treated as potential external execution.'
        : '租约/领取状态读取失败，按潜在未知外部执行保守处理，保留受限。')
    }

    // Open handoff: handoff state changed only; execution unknown until re-checked.
    const hMatch = openHandoffs.find(h => taskKeyId(h.taskKey) === key)
    if (hMatch) {
      const hs = cleanText(hMatch.state ?? 'OPEN', 60) || 'OPEN'
      ev.handoffId = String(hMatch.handoffId)
      ev.handoffState = hs
      if (ev.executionStatus === 'idle') ev.executionStatus = 'unknown'
      block('ACTIVE_HANDOFF_CHECK_REQUIRED')
      block('UNKNOWN_EXECUTION')
      basis(`handoff=${hMatch.handoffId}`)
      basis(`handoffState=${hs}`)
      basis('executionRecheck=required')
      reason(en
        ? `Handoff ${hMatch.handoffId} (state ${hs}) is recorded: handoff only changes handoff state; actual execution must be re-checked before any run.`
        : `已记录交接 ${hMatch.handoffId}（状态 ${hs}）：转交只改变交接状态，实际执行仍需重新检查后才能运行，禁止盲目重发。`)
    }

    // Scope-level stale state.
    if (staleState) {
      block('STALE_STATE')
      basis('stateStale=true')
      if (input.stateObservedAt) basis(`stateObservedAt=${input.stateObservedAt}`)
      reason(en
        ? 'Coordination state is stale (or snapshot revision moved); refresh/reconcile before parallel execution.'
        : '协调状态已过期（或快照版本号已变化），刷新并重新核对后再并行推进。')
    }

    // Prerequisite change (self or transitive ancestor).
    const selfSeed = seedMap.get(key)
    const anc = ancestorsOf(key, t)
    const hitSeeds: SeedInfo[] = []
    for (const s of [...seedMap.values()].sort((a, b) => cmpStr(a.key, b.key))) if (anc.has(s.key)) hitSeeds.push(s)
    if (planChanged) {
      block('PREREQUISITE_CHANGED')
      basis(planDigestChanged ? 'planDigestChanged=true' : 'headShaChanged=true')
      if (input.planDigest) basis(`planDigest=${input.planDigest}`)
      reason(en
        ? 'Plan digest or base head changed; write sets and dependencies must be re-checked before starting.'
        : '计划摘要或基线头提交已变化，写集与依赖关系需重新核对后再启动。')
    }
    if (selfSeed || hitSeeds.length) {
      block('PREREQUISITE_CHANGED')
      if (selfSeed) {
        basis('prerequisiteTarget=self')
        basis(`prerequisiteSource=${selfSeed.taskId}`)
        for (const r of selfSeed.reasons.slice(0, 3)) basis(`prerequisiteReason=${r}`)
        for (const p of selfSeed.paths.slice(0, 3)) basis(`changedPath=${p}`)
      }
      for (const s of hitSeeds.slice(0, 5)) {
        basis(`prerequisiteSource=${s.taskId}`)
        basis(`dependsOn=${s.label}`)
        for (const r of s.reasons.slice(0, 2)) basis(`prerequisiteReason=${r}`)
      }
      const names = (selfSeed ? [selfSeed.taskId, ...hitSeeds.map(s => s.taskId)] : hitSeeds.map(s => s.taskId)).slice(0, 5).join(', ')
      reason(selfSeed
        ? (en
          ? `Task prerequisites/inputs changed (${names}); re-verify changed inputs before running.`
          : `任务前置/输入发生变更（${names}），需先重新核对变更输入再执行。`)
        : (en
          ? `Depends on changed prerequisite(s) ${names}; re-check changed prerequisites before running.`
          : `依赖的前置项发生变更（${names}），需先核对变更后的前置结果再执行。`))
    }

    // Passive required resources (CPU unobserved never blocks; GPU unknown/busy/stale restricts GPU tasks).
    for (const r of ev.requiredResources) {
      const info = resResolved.get(r)
      if (!info) continue
      if (r === 'cpu' && info.matchesCount === 0) continue
      if (info.status === 'stale') {
        block('RESOURCE_STATE_STALE')
        block('STALE_STATE')
        basis(`resource=${r}:stale`)
        if (info.observedAt) basis(`resourceObservedAt=${info.observedAt}`)
        if (info.expiresAt) basis(`resourceExpiresAt=${info.expiresAt}`)
        reason(en
          ? `Passive state for resource ${r} is stale; expired idle readings never prove availability. Do independent work or refresh telemetry.`
          : `资源 ${r} 的被动状态已过期，过期的空闲观测不能证明可用；先做不依赖它的工作或刷新资源观测。`)
      } else if (info.status === 'busy') {
        block('RESOURCE_BUSY')
        if (isGpuResource(r)) block('GPU_BUSY')
        else if (r === 'cpu') block('CPU_BUSY')
        basis(`resource=${r}:busy`)
        if (info.holder) basis(`resourceHolder=${info.holder}`)
        const labelRes = isGpuResource(r) ? 'GPU' : r.toUpperCase()
        reason(en
          ? `${labelRes} resource is busy${info.holder ? ' (holder ' + info.holder + ')' : ''}: keep this task restricted and recommend non-dependent work.`
          : `${labelRes} 资源正忙${info.holder ? '（占用方 ' + info.holder + '）' : ''}：该任务保留受限，推荐不依赖它的其他工作。`)
      } else if (info.status === 'unknown') {
        block('RESOURCE_UNKNOWN')
        if (isGpuResource(r)) block('GPU_STATE_UNKNOWN')
        else if (r === 'cpu') block('CPU_STATE_UNKNOWN')
        basis(`resource=${r}:unknown`)
        const labelRes = isGpuResource(r) ? 'GPU' : r.toUpperCase()
        reason(en
          ? `${labelRes} resource state is unknown${info.matchesCount === 0 ? ' (unobserved)' : ''}; keep restricted and proceed with work not requiring it.`
          : `${labelRes} 资源状态未知${info.matchesCount === 0 ? '（未观测到）' : ''}，保留受限任务，先做不需要该资源的工作。`)
      }
    }

    if (!ev.reasons.length && !ev.blockers.length) {
      basis(`agentConcurrency=${agentConcurrency}`)
      basis(`resources=${ev.requiredResources.join(',')}`)
      reason(en
        ? 'No active lease, write-set conflict, unverified dependency or unknown/busy required resource blocks this task; execution still re-checks claims at dispatch.'
        : '无活跃租约、写集冲突、未核实前置或未知/占用资源阻塞，可独立并行；实际执行仍经既有 claim/dispatch 重新检查。')
    }
    if (!ev.basis.length) basis(`snapshotTask=${label}`)
    if (ev.blockers.length && !ev.reasons.length) {
      reason(en ? 'Open coordination blockers apply; inspect basis before running.' : '存在协调阻塞项，执行前请查看阻塞依据。')
    }
    return ev
  })

  // ---- parallel wave packing (pairwise disjoint write sets, agentConcurrency budget) ------------
  const activeExecutorCount = countActiveExecutors(runsNorm, relevantLeases)
  const availableSlots = Math.max(0, agentConcurrency - activeExecutorCount)
  const zeroBlocker = evals.filter(e => e.blockers.length === 0).sort((a, b) => cmpStr(a.label, b.label))
  const selected: EvalItem[] = []
  const overlapPeer = new Map<string, {peer: EvalItem, path: string}>()
  const concurrencyHeld = new Set<string>()

  for (const cand of zeroBlocker) {
    let foundOverlap: {peer: EvalItem, path: string} | null = null
    for (const s of selected) {
      const ov = firstOverlap(cand.writeSet, s.writeSet)
      if (ov !== null) { foundOverlap = {peer: s, path: ov}; break }
    }
    if (foundOverlap) {
      overlapPeer.set(taskKeyId(cand.taskKey), foundOverlap)
      continue
    }
    if (selected.length >= agentConcurrency || selected.length >= availableSlots) {
      concurrencyHeld.add(taskKeyId(cand.taskKey))
      continue
    }
    selected.push(cand)
  }

  const selectedKeys = new Set(selected.map(s => taskKeyId(s.taskKey)))
  for (const ev of evals) {
    const id = taskKeyId(ev.taskKey)
    if (overlapPeer.has(id)) {
      const info = overlapPeer.get(id) as {peer: EvalItem, path: string}
      ev.blockers.push('WRITE_SET_CONFLICT')
      ev.basis.push(`conflictWith=${info.peer.taskId}`)
      ev.basis.push(`writeSetOverlap=${info.path}`)
      pushUnique(ev.conflictsWith, info.peer.taskId, 20)
      ev.reasons.push(en
        ? `Write set overlaps recommended parallel task ${info.peer.taskId} on ${cleanText(info.path, 120)}; held so conflicting tasks never run in parallel.`
        : `写集与推荐并行任务 ${info.peer.taskId} 在 ${cleanText(info.path, 120)} 上重叠，为避免同写集并行冲突而暂缓。`)
    } else if (concurrencyHeld.has(id)) {
      ev.blockers.push('AGENT_CONCURRENCY_LIMIT')
      ev.basis.push(`agentConcurrency=${agentConcurrency}`)
      ev.basis.push(`activeExecutors=${activeExecutorCount}`)
      ev.reasons.push(en
        ? `agentConcurrency=${agentConcurrency} slots already filled (active executors ${activeExecutorCount}); held for a later parallel wave.`
        : `并发额度 agentConcurrency=${agentConcurrency} 已满（当前活跃执行者 ${activeExecutorCount}），保留至后续批次，不强占槽位。`)
    }
  }

  const decisions: ScheduleTaskDecision[] = evals
    .map(ev => {
      const isPar = selectedKeys.has(taskKeyId(ev.taskKey))
      return {
        taskKey: {...ev.taskKey},
        taskId: ev.taskId,
        label: ev.label,
        status: (isPar ? 'parallel' : 'restricted') as 'parallel' | 'restricted',
        ready: isPar,
        blockers: [...ev.blockers],
        basis: [...ev.basis],
        reasons: [...ev.reasons],
        writeSet: [...ev.writeSet],
        dependsOn: ev.dependsOn.map(d => ({...d})),
        resources: [...ev.requiredResources],
        conflictsWith: [...ev.conflictsWith],
        occupiedBy: ev.occupiedBy,
        handoffId: ev.handoffId,
        handoffState: ev.handoffState,
        executionStatus: ev.executionStatus,
        reCheckRequired: true,
        executable: false as const,
        autoApplicable: false as const,
      }
    })
    .sort((a, b) => cmpStr(a.label, b.label))

  const parallel = decisions.filter(d => d.status === 'parallel')
  const restricted = decisions.filter(d => d.status === 'restricted')
  const fullParallelTaskIds = parallel.map(d => d.taskId)
  const fullRestrictedTaskIds = restricted.map(d => d.taskId)

  const scopeBasis = [
    `policy=${SCHEDULE_POLICY_VERSION}`,
    `agentConcurrency=${agentConcurrency}`,
    `activeExecutors=${activeExecutorCount}`,
    `availableSlots=${availableSlots}`,
    `staleState=${staleState}`,
    `activeLeases=${leaseSummary.active}`,
    `openHandoffs=${openHandoffIds.length}`,
  ]

  const result: ScheduleResult = {
    schemaVersion: 1,
    policyVersion: SCHEDULE_POLICY_VERSION,
    checkedAt: nowIso,
    scope: {projectId: scopeProject, versionId: scopeVersion, repoId: scopeRepo, ref: input.scope.ref ?? null},
    lang,
    agentConcurrency,
    activeExecutorCount,
    availableSlots,
    staleState,
    parallel: parallel.map(copyDecision),
    restricted: restricted.map(copyDecision),
    parallelTaskIds: fullParallelTaskIds,
    restrictedTaskIds: fullRestrictedTaskIds,
    recommendedTaskIds: [...fullParallelTaskIds],
    completedTaskIds: [...completedTaskIds],
    resources: resourcesSummary,
    leases: leaseSummary,
    handoffs: {open: openHandoffIds.length, ids: openHandoffIds, executionAssumed: false, recheckRequired: openHandoffIds.length > 0},
    handoffOnlyChangesState: true,
    gaps: [...scopeGaps].sort(cmpStr),
    basis: scopeBasis,
    leasesReleased: 0,
    networkScanned: false,
    readOnly: true,
    dispatched: false,
    executed: false,
    executable: false,
    autoApplicable: false,
    executionRoute: 'existing-claim-dispatch',
  }
  return result
}

function copyDecision(d: ScheduleTaskDecision): ScheduleTaskDecision {
  return {
    ...d,
    taskKey: {...d.taskKey},
    blockers: [...d.blockers],
    basis: [...d.basis],
    reasons: [...d.reasons],
    writeSet: [...d.writeSet],
    dependsOn: d.dependsOn.map(k => ({...k})),
    resources: [...d.resources],
    conflictsWith: [...d.conflictsWith],
  }
}

function countActiveExecutors(runsNorm: readonly {isRunning: boolean, taskKey: TaskKey | null, taskId: string | null, attemptId: string | null}[], leases: readonly {isActive: boolean, taskKey: TaskKey | null, taskId: string | null, claimId: string}[]): number {
  const units = new Set<string>()
  for (const l of leases) {
    if (!l.isActive) continue
    if (l.taskKey) units.add('tk:' + taskKeyId(l.taskKey))
    else if (l.taskId) units.add('id:' + l.taskId)
    else units.add('claim:' + l.claimId)
  }
  for (const r of runsNorm) {
    if (!r.isRunning) continue
    if (r.taskKey) units.add('tk:' + taskKeyId(r.taskKey))
    else if (r.taskId) units.add('id:' + r.taskId)
    else units.add('run:' + (r.attemptId ?? 'unknown'))
  }
  return units.size
}
