// R8.1 C10 passive multi-executor facts reader (Host side).
// Reads existing local authorities without network and without writes:
// - Store claims / claim_leases tables (lease rows written by claims/service.ts) for active/expired leases.
// - Store preferences.agent_concurrency for the authenticated account (default 3, bounded 1..6).
// - Store attempts unfinished/unknown rows for running or unknown execution and GPU-capable occupancy.
// - Store continuity_handoffs rows (live handoff records even if Snapshot.activeHandoffs predates export).
// - Store plan_events latest per-phase Graph nodes for writeSet/dependsOn/capabilities fallback specs.
// - Optional injected read-only ports (listLeases / listRuns / listResources / agentConcurrency / liveness).
// Never calls assessReadiness/readNativeEdges (which fetch GitHub), never scans network, never releases
// a lease, never transacts a Store write and never starts execution. Failed reads become explicit gaps
// and leaseStateKnown=false (unknown is never silently treated as free).

import type {Id, Phase, TaskKey} from '../../../../packages/tally-contracts/src/index.ts'
import type {Scope, Snapshot, Handoff} from '../../../../packages/tally-contracts/src/continuity/index.ts'
import type {Store} from '../storage/store.ts'
import type {Liveness, ClaimRecord} from '../claims/service.ts'
import type {ContinuityTaskSpec} from '../../../../packages/tally-engineering-business/src/continuity/reconcile.ts'
import {
  DEFAULT_AGENT_CONCURRENCY, isValidAgentConcurrency,
} from '../../../../packages/tally-engineering-business/src/continuity/schedule.ts'
import type {
  ScheduleLeaseFact, ScheduleRunFact, ScheduleResourceState, ScheduleHandoffFact,
} from '../../../../packages/tally-engineering-business/src/continuity/schedule.ts'

export type MaybePromise<T> = T | Promise<T>

export type PassiveTaskSpec = ContinuityTaskSpec & {
  capabilities?: readonly string[] | undefined
  resources?: readonly string[] | undefined
  requiresGpu?: boolean | undefined
}

export type ContinuityResourceReaderDeps = {
  store?: Pick<Store, 'select'> | undefined
  liveness?: Pick<Liveness, 'probe'> | undefined
  listResources?: ((subject: Id, scope: Scope) => MaybePromise<readonly unknown[]>) | undefined
  listLeases?: ((subject: Id, scope: Scope) => MaybePromise<readonly unknown[]>) | undefined
  listRuns?: ((subject: Id, scope: Scope) => MaybePromise<readonly unknown[]>) | undefined
  agentConcurrency?: number | ((subject: Id, scope: Scope) => MaybePromise<number | null | undefined>) | undefined
  clock?: (() => string) | undefined
}

export type ContinuityResourceReadInput = {
  subject: Id
  scope: Scope
  now?: string | undefined
  snapshot?: Snapshot | null | undefined
}

export type ContinuityPassiveFacts = {
  leases: ScheduleLeaseFact[]
  runs: ScheduleRunFact[]
  resourceStates: ScheduleResourceState[]
  handoffs: ScheduleHandoffFact[]
  leaseRefs: string[]
  agentConcurrency: number
  agentConcurrencySource: 'preferences' | 'port' | 'default'
  leaseStateKnown: boolean
  gaps: string[]
  sources: string[]
  storeSpecs: PassiveTaskSpec[]
}

type Row = Record<string, unknown>
const isObj = (v: unknown): v is Row => v !== null && typeof v === 'object' && !Array.isArray(v)
const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

function parseJsonRecord(raw: unknown): Row | null {
  if (isObj(raw)) return raw
  if (typeof raw !== 'string' || !raw) return null
  try {
    const v: unknown = JSON.parse(raw)
    return isObj(v) ? v : null
  } catch { return null }
}

function strOrNull(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null
}

function stringArray(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined
  return v.filter(x => typeof x === 'string').map(x => String(x))
}

function taskKeyOf(v: unknown): TaskKey | null {
  if (!isObj(v)) return null
  if (typeof v.taskId !== 'string' || typeof v.projectId !== 'string' || typeof v.versionId !== 'string' || typeof v.phase !== 'string') return null
  return {projectId: v.projectId as Id, versionId: v.versionId as Id, phase: v.phase as Phase, taskId: v.taskId as Id}
}

function taskIdOf(o: Row, tk: TaskKey | null): string | null {
  if (tk) return String(tk.taskId)
  if (typeof o.taskId === 'string') return o.taskId
  return null
}

function normalizePortLeases(rawList: readonly unknown[]): ScheduleLeaseFact[] {
  const out: ScheduleLeaseFact[] = []
  for (const item of rawList ?? []) {
    if (!isObj(item)) continue
    const rec = parseJsonRecord(item.record) ?? item
    const tk = taskKeyOf(item.taskKey) ?? taskKeyOf(item.key) ?? taskKeyOf(rec.key) ?? taskKeyOf(isObj(item.target) ? item.target.key : null)
    const claimId = strOrNull(item.claimId) ?? strOrNull(rec.claimId)
    if (!claimId) continue
    const paths = stringArray(item.paths) ?? stringArray(rec.paths)
      ?? stringArray(item.writeSet) ?? stringArray(rec.writeSet)
      ?? (stringArray(item.resources) ?? stringArray(rec.resources) ?? []).map(r => r.split('\n').at(-1) ?? r)
    const head = isObj(item.head) ? item.head : isObj(rec.head) ? rec.head : {}
    out.push({
      claimId,
      taskKey: tk,
      taskId: taskIdOf(item, tk) ?? (typeof rec.taskId === 'string' ? rec.taskId : null),
      subject: strOrNull(item.subject) ?? strOrNull(rec.subject),
      state: String(item.state ?? rec.state ?? 'HELD').toUpperCase(),
      ownerState: strOrNull(item.ownerState) ?? 'unknown',
      expiresAt: strOrNull(item.expiresAt) ?? strOrNull(rec.expiresAt),
      paths,
      writeSet: paths,
      repoId: strOrNull(item.repoId) ?? strOrNull(head.repoId),
      ref: strOrNull(item.ref) ?? strOrNull(head.ref),
    })
  }
  return out
}

function normalizePortRuns(rawList: readonly unknown[]): ScheduleRunFact[] {
  const out: ScheduleRunFact[] = []
  for (const item of rawList ?? []) {
    if (!isObj(item)) continue
    const rec = parseJsonRecord(item.record) ?? item
    const tk = taskKeyOf(item.taskKey) ?? taskKeyOf(isObj(rec.target) ? rec.target.key : null)
    const taskId = taskIdOf(item, tk) ?? (typeof rec.taskId === 'string' ? rec.taskId : null)
    const st = String(item.status ?? item.state ?? (item.finished === false || item.endedAt === null ? 'RUNNING' : rec.endedAt == null ? 'RUNNING' : 'SUCCEEDED')).toUpperCase()
    const finished = item.finished !== undefined ? Boolean(item.finished) : Boolean(rec.endedAt)
    out.push({
      attemptId: strOrNull(item.attemptId) ?? strOrNull(rec.attemptId),
      taskKey: tk,
      taskId,
      status: st,
      finished,
      endedAt: strOrNull(item.endedAt) ?? strOrNull(rec.endedAt),
      writeSet: stringArray(item.writeSet) ?? (isObj(rec.executor) ? stringArray(rec.executor.writeSet) : undefined) ?? [],
      capabilities: stringArray(item.capabilities) ?? (isObj(rec.executor) ? stringArray(rec.executor.capabilities) : undefined),
      startedAt: strOrNull(item.startedAt) ?? strOrNull(rec.startedAt),
    })
  }
  return out
}

function normalizeResourceStates(rawInput: unknown): ScheduleResourceState[] {
  let list: unknown[] = []
  if (Array.isArray(rawInput)) list = rawInput
  else if (isObj(rawInput)) {
    list = Object.entries(rawInput).map(([k, v]) => isObj(v) ? {resource: k, ...v} : {resource: k, status: String(v)})
  }
  const out: ScheduleResourceState[] = []
  for (const raw of list) {
    if (!isObj(raw)) continue
    const resource = String(raw.resource ?? raw.name ?? raw.id ?? raw.kind ?? '').trim().toLowerCase()
    if (!resource) continue
    let status = 'unknown'
    if (typeof raw.status === 'string' && raw.status.trim()) status = raw.status.trim().toLowerCase()
    else if (typeof raw.state === 'string' && raw.state.trim()) status = raw.state.trim().toLowerCase()
    else if (typeof raw.busy === 'boolean') status = raw.busy ? 'busy' : 'idle'
    out.push({
      resource,
      status,
      observedAt: strOrNull(raw.observedAt) ?? strOrNull(raw.updatedAt) ?? strOrNull(raw.timestamp),
      expiresAt: strOrNull(raw.expiresAt),
      holder: strOrNull(raw.holder) ?? strOrNull(raw.occupiedBy),
      taskId: strOrNull(raw.taskId),
      source: strOrNull(raw.source) ?? 'port:resources',
    })
  }
  return out
}

function handoffFactFrom(h: Handoff, state?: string): ScheduleHandoffFact {
  return {
    handoffId: String(h.handoffId),
    taskKey: h.taskKey,
    state: state ?? 'OPEN',
    writeSet: h.writeSet ? [...h.writeSet] : undefined,
    planDigest: h.planDigest,
    baseSha: h.baseSha,
  }
}

export async function readContinuityResources(deps: ContinuityResourceReaderDeps, input: ContinuityResourceReadInput): Promise<ContinuityPassiveFacts> {
  const {subject, scope} = input
  const now = input.now ?? deps.clock?.() ?? new Date().toISOString()
  const nowMs = Number.isFinite(Date.parse(now)) ? Date.parse(now) : 0
  const gaps: string[] = []
  const sources: string[] = []
  const pushGap = (code: string) => { if (!gaps.includes(code)) gaps.push(code) }

  // ---- agentConcurrency (existing user preferences, bounded 1..6, default 3) --------------------
  let agentConcurrency = DEFAULT_AGENT_CONCURRENCY
  let agentConcurrencySource: 'preferences' | 'port' | 'default' = 'default'
  if (deps.agentConcurrency !== undefined) {
    let val: unknown = deps.agentConcurrency
    if (typeof deps.agentConcurrency === 'function') {
      try { val = await deps.agentConcurrency(subject, scope) }
      catch { val = undefined; pushGap('AGENT_CONCURRENCY_PORT_FAILED') }
    }
    if (isValidAgentConcurrency(val)) {
      agentConcurrency = val
      agentConcurrencySource = 'port'
    } else if (val !== undefined && val !== null) pushGap('AGENT_CONCURRENCY_INVALID')
    sources.push('port:agentConcurrency')
  } else if (deps.store) {
    try {
      const rows = deps.store.select<{agent_concurrency: unknown}>(
        'SELECT agent_concurrency FROM preferences WHERE account_id = ? LIMIT 1', [subject], 2)
      const val = rows[0]?.agent_concurrency
      const num = typeof val === 'number' ? val : typeof val === 'string' ? Number(val) : NaN
      if (isValidAgentConcurrency(num)) {
        agentConcurrency = num
        agentConcurrencySource = 'preferences'
      }
      sources.push('store:preferences')
    } catch {
      pushGap('PREFERENCES_READ_UNAVAILABLE')
    }
  }

  // ---- leases / claims --------------------------------------------------------------------------
  let leases: ScheduleLeaseFact[] = []
  let leaseStateKnown = false
  const leaseRefs = (input.snapshot?.leaseRefs ?? []).map(String)
  if (deps.listLeases) {
    try {
      const raw = await deps.listLeases(subject, scope)
      leases = normalizePortLeases(Array.isArray(raw) ? raw : [])
      leaseStateKnown = true
      sources.push('port:leases')
    } catch {
      pushGap('LEASE_PORT_READ_FAILED')
      leaseStateKnown = false
    }
  } else if (deps.store) {
    try {
      const rows = deps.store.select<Row>(
        "SELECT claim_id, subject, state, expires_at, record FROM claims WHERE state = 'HELD' LIMIT 500", [], 501)
      const out: ScheduleLeaseFact[] = []
      for (const row of rows) {
        const rec = parseJsonRecord(row.record) as unknown as ClaimRecord | null
        if (!rec || typeof rec !== 'object') continue
        const expiresAt = strOrNull(rec.expiresAt) ?? strOrNull(row.expires_at)
        const expMs = expiresAt ? Date.parse(expiresAt) : NaN
        const expired = Number.isFinite(expMs) && expMs <= nowMs
        let ownerState: 'alive' | 'dead' | 'unknown' = 'unknown'
        if (!expired) ownerState = 'alive'
        else if (deps.liveness && rec.owner) {
          try {
            const probe = await deps.liveness.probe(rec.owner)
            ownerState = probe === 'alive' || probe === 'dead' || probe === 'unknown' ? probe : 'unknown'
          } catch { ownerState = 'unknown' }
        }
        const paths = Array.isArray(rec.paths) && rec.paths.length
          ? rec.paths.map(String)
          : Array.isArray(rec.resources) ? rec.resources.map(r => String(r).split('\n').at(-1) ?? String(r)) : []
        const key = taskKeyOf(rec.key)
        out.push({
          claimId: String(rec.claimId ?? row.claim_id ?? ''),
          taskKey: key,
          taskId: key ? String(key.taskId) : null,
          subject: strOrNull(rec.subject) ?? strOrNull(row.subject),
          state: String(rec.state ?? 'HELD').toUpperCase(),
          ownerState,
          expiresAt,
          acquiredAt: strOrNull(rec.acquiredAt),
          paths,
          writeSet: paths,
          repoId: strOrNull(rec.head?.repoId),
          ref: strOrNull(rec.head?.ref),
        })
      }
      leases = out.filter(l => l.claimId)
      leaseStateKnown = true
      sources.push('store:claims')
    } catch {
      pushGap('CLAIMS_READ_UNAVAILABLE')
      leaseStateKnown = false
    }
  } else if (input.snapshot) {
    // Bare leaseRefs only give claimIds: zero refs confirms none at snapshot time; non-empty refs are unresolved.
    leaseStateKnown = leaseRefs.length === 0
    sources.push('snapshot:leaseRefs')
  }

  // ---- runs / attempts --------------------------------------------------------------------------
  let runs: ScheduleRunFact[] = []
  if (deps.listRuns) {
    try {
      const raw = await deps.listRuns(subject, scope)
      runs = normalizePortRuns(Array.isArray(raw) ? raw : [])
      sources.push('port:runs')
    } catch {
      pushGap('RUNS_PORT_READ_FAILED')
    }
  } else if (deps.store) {
    try {
      const rows = deps.store.select<Row>(
        'SELECT attempt_id, task_id, phase, finished, record, created_at FROM attempts WHERE project_id = ? AND version_id = ? ORDER BY attempt_no DESC LIMIT 500',
        [scope.projectId, scope.versionId], 501)
      const out: ScheduleRunFact[] = []
      for (const row of rows) {
        const rec = parseJsonRecord(row.record) ?? {}
        const endedAt = strOrNull(rec.endedAt)
        const finished = Number(row.finished) === 1 || endedAt !== null
        const rawState = String(rec.state ?? '').toUpperCase()
        const unknown = rawState === 'UNKNOWN' || rawState === 'UNRESOLVED' || rawState === 'TIMEOUT_PENDING'
        if (finished && !unknown) continue
        const tk = taskKeyOf(isObj(rec.target) ? rec.target.key : null) ?? {
          projectId: scope.projectId, versionId: scope.versionId,
          phase: (typeof row.phase === 'string' ? row.phase : 'implementation') as Phase,
          taskId: String(row.task_id ?? '') as Id,
        }
        const exec = isObj(rec.executor) ? rec.executor : {}
        const writeSet = stringArray(exec.writeSet) ?? []
        const capabilities = stringArray(exec.capabilities)
        out.push({
          attemptId: strOrNull(row.attempt_id) ?? strOrNull(rec.attemptId),
          taskKey: tk,
          taskId: String(tk.taskId),
          status: unknown ? rawState : 'RUNNING',
          finished,
          endedAt,
          writeSet,
          capabilities,
          startedAt: strOrNull(rec.startedAt) ?? strOrNull(row.created_at),
        })
      }
      runs = out
      sources.push('store:attempts')
    } catch {
      pushGap('ATTEMPTS_READ_UNAVAILABLE')
    }
  }

  // ---- passive resource states ------------------------------------------------------------------
  let resourceStates: ScheduleResourceState[] = []
  if (deps.listResources) {
    try {
      const raw = await deps.listResources(subject, scope)
      resourceStates = normalizeResourceStates(raw)
      sources.push('port:resources')
    } catch {
      pushGap('RESOURCE_STATE_READ_FAILED')
      // Keep resourceStates empty: unobserved non-CPU resources resolve to unknown (restricted), never idle.
    }
  } else {
    const gpuRuns = runs.filter(r => r.status === 'RUNNING' && (r.capabilities ?? []).some(c => {
      const cs = String(c).toLowerCase()
      return cs === 'gpu' || cs.startsWith('gpu:')
    }))
    if (gpuRuns.length > 0) {
      const first = gpuRuns[0]
      resourceStates.push({
        resource: 'gpu', status: 'busy', observedAt: now,
        holder: first ? (first.taskId ?? first.attemptId ?? null) : null,
        source: 'store:attempts',
      })
    }
  }

  // ---- handoffs (live Store handoff rows union Snapshot.activeHandoffs by handoffId) ------------
  const handoffMap = new Map<string, ScheduleHandoffFact>()
  for (const h of input.snapshot?.activeHandoffs ?? []) {
    if (h && h.handoffId && h.taskKey) handoffMap.set(String(h.handoffId), handoffFactFrom(h))
  }
  if (deps.store) {
    try {
      const rows = deps.store.select<Row>(
        'SELECT body FROM continuity_handoffs WHERE project_id = ? AND version_id = ? ORDER BY handoff_id ASC LIMIT 500',
        [scope.projectId, scope.versionId], 501)
      for (const row of rows) {
        const rec = parseJsonRecord(row.body)
        const h = isObj(rec?.handoff) ? rec?.handoff as unknown as Handoff : null
        if (!h || !h.handoffId || !h.taskKey || !h.scope) continue
        if (String(h.scope.projectId) !== String(scope.projectId) || String(h.scope.versionId) !== String(scope.versionId)) continue
        const st = typeof rec?.state === 'string' ? rec.state : 'OPEN'
        handoffMap.set(String(h.handoffId), handoffFactFrom(h, st))
      }
      sources.push('store:continuity_handoffs')
    } catch {
      pushGap('HANDOFFS_READ_UNAVAILABLE')
    }
  }
  const handoffs = [...handoffMap.values()].sort((a, b) => cmpStr(a.handoffId, b.handoffId))

  // ---- fallback plan specs from Store plan_events (latest Graph per phase in scope) ------------
  const storeSpecs: PassiveTaskSpec[] = []
  if (deps.store) {
    try {
      const rows = deps.store.select<Row>('SELECT seq, record FROM plan_events ORDER BY seq DESC LIMIT 500', [], 501)
      const seenPhases = new Set<string>()
      for (const row of rows) {
        const rec = parseJsonRecord(row.record)
        if (!rec) continue
        const g = isObj(rec.graph) ? rec.graph : (Array.isArray(rec.nodes) ? rec : null)
        if (!g || String(g.projectId) !== String(scope.projectId) || String(g.versionId) !== String(scope.versionId)) continue
        const phase = typeof g.phase === 'string' ? g.phase : null
        if (!phase || seenPhases.has(phase) || !Array.isArray(g.nodes)) continue
        seenPhases.add(phase)
        for (const rawNode of g.nodes) {
          if (!isObj(rawNode)) continue
          const key = taskKeyOf(rawNode.key)
          if (!key || String(key.projectId) !== String(scope.projectId) || String(key.versionId) !== String(scope.versionId)) continue
          const exec = isObj(rawNode.executor) ? rawNode.executor : {}
          const criteria = Array.isArray(rawNode.criteria) ? rawNode.criteria.map(String) : undefined
          storeSpecs.push({
            taskKey: key,
            title: String(rawNode.goal ?? key.taskId),
            goal: String(rawNode.goal ?? key.taskId),
            writeSet: stringArray(exec.writeSet) ?? [],
            dependsOn: Array.isArray(rawNode.dependsOn) ? (rawNode.dependsOn as TaskKey[]) : [],
            ...(criteria !== undefined ? {criteria} : {}),
            ...(typeof rawNode.rev === 'number' ? {rev: rawNode.rev} : {}),
            capabilities: stringArray(exec.capabilities) ?? [],
          })
        }
      }
      sources.push('store:plan_events')
    } catch {
      pushGap('PLAN_EVENTS_READ_UNAVAILABLE')
    }
  }

  return {
    leases, runs, resourceStates, handoffs, leaseRefs,
    agentConcurrency, agentConcurrencySource, leaseStateKnown,
    gaps: [...gaps].sort(cmpStr), sources: [...new Set(sources)].sort(cmpStr), storeSpecs,
  }
}
