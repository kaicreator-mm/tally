import type {Store} from './store.ts'

// R8.2 T07 short-transaction operation intent, fencing lease and effect-run audit persistence on the
// formal fenced Store. Lazy DDL only inside write transactions; non-mutating replays/lock-misses use
// rollback sentinels so they never bump Store global revision. Network I/O is never called here.

type StoreTx = Parameters<Parameters<Store['transact']>[1]>[0]

export class ExchangeOperationStoreError extends Error {
  readonly status: number
  readonly code: string
  readonly reason?: string | undefined
  readonly path?: string | undefined
  constructor(status: number, code: string, opts: {reason?: string, path?: string, next?: string} = {}) {
    super(opts.next ?? code)
    this.name = 'ExchangeOperationStoreError'
    this.status = status
    this.code = code
    this.reason = opts.reason
    this.path = opts.path
  }
}

class RollbackWithValue extends Error {
  readonly value: unknown
  constructor(value: unknown) { super('ROLLBACK_WITH_VALUE'); this.value = value }
}

function ensureIntentTables(tx: StoreTx): void {
  tx.run('CREATE TABLE IF NOT EXISTS exchange_op_intents('
    + 'intent_id TEXT PRIMARY KEY, dedupe_key TEXT NOT NULL UNIQUE, request_digest TEXT NOT NULL,'
    + ' operation_id TEXT NOT NULL, owner TEXT NOT NULL, scope_key TEXT NOT NULL, project_id TEXT NOT NULL,'
    + ' version_id TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, attempt INTEGER NOT NULL,'
    + ' fencing_epoch INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, body TEXT NOT NULL)', [])
  tx.run('CREATE TABLE IF NOT EXISTS exchange_effect_runs('
    + 'effect_run_id TEXT PRIMARY KEY, operation_id TEXT NOT NULL, effect_id TEXT NOT NULL,'
    + ' effect_type TEXT NOT NULL, outcome TEXT NOT NULL, created_at TEXT NOT NULL, body TEXT NOT NULL)', [])
}

export function ensureLeaseTableInTx(tx: StoreTx): void {
  tx.run('CREATE TABLE IF NOT EXISTS exchange_op_leases('
    + 'operation_id TEXT PRIMARY KEY, holder TEXT NOT NULL, fencing_epoch INTEGER NOT NULL,'
    + ' expires_at_ms INTEGER NOT NULL, updated_at TEXT NOT NULL)', [])
}

export function assertLeaseOwnerInTx(tx: StoreTx, operationId: string, holder: string, fencingEpoch: number, extend?: {leaseMs: number, nowMs: number}): void {
  ensureLeaseTableInTx(tx)
  const row = tx.get<{holder: string, fencing_epoch: number}>('SELECT holder,fencing_epoch FROM exchange_op_leases WHERE operation_id=?', [operationId])
  if (!row || String(row.holder) !== holder || Number(row.fencing_epoch) !== fencingEpoch) {
    throw new ExchangeOperationStoreError(409, 'CONFLICT', {
      reason: 'STALE_FENCING_EPOCH', path: 'fencingEpoch',
      next: '写租约已被新持有者接管（fencing epoch 已推进），本次旧持有者写入已整体回滚拒绝。',
    })
  }
  if (extend) {
    tx.run('UPDATE exchange_op_leases SET expires_at_ms=?,updated_at=? WHERE operation_id=?', [extend.nowMs + Math.max(1000, extend.leaseMs), new Date(extend.nowMs).toISOString(), operationId])
  }
}

function hasTable(store: Store, name: string): boolean {
  return store.select<{name: string}>("SELECT name FROM sqlite_master WHERE type='table' AND name=?", [name], 1).length > 0
}

const INTENT_COLS = 'intent_id,dedupe_key,request_digest,operation_id,owner,scope_key,project_id,version_id,kind,status,attempt,fencing_epoch,created_at,updated_at,body'

function rowToIntent(r: Record<string, unknown>): Record<string, unknown> & {intentId: string, status: string, attempt: number, fencingEpoch: number, requestDigest: string, dedupeKey: string, operationId: string, owner: string, body: unknown} {
  let parsedBody: unknown = {}
  try { parsedBody = JSON.parse(String(r.body ?? '{}')) } catch { parsedBody = {} }
  return {
    intentId: String(r.intent_id), dedupeKey: String(r.dedupe_key), requestDigest: String(r.request_digest),
    operationId: String(r.operation_id), owner: String(r.owner), scopeKey: String(r.scope_key),
    projectId: String(r.project_id), versionId: String(r.version_id), kind: String(r.kind),
    status: String(r.status), attempt: Number(r.attempt), fencingEpoch: Number(r.fencing_epoch),
    createdAt: String(r.created_at), updatedAt: String(r.updated_at), body: parsedBody,
  }
}

function runTx<T>(store: Store, work: (tx: StoreTx) => T): T {
  for (let attempt = 0; attempt < 32; attempt++) {
    try {
      const out = store.transact<T>(store.snapshot().revision, work)
      if (out.kind === 'applied') return out.value
      if (out.kind === 'conflict') continue
      throw new ExchangeOperationStoreError(503, 'STORE_UNAVAILABLE', {reason: 'STORE_' + out.reason, next: 'Store 暂不可写，请稍后重试。'})
    } catch (e) {
      if (e instanceof RollbackWithValue) return e.value as T
      throw e
    }
  }
  throw new ExchangeOperationStoreError(409, 'CONFLICT', {reason: 'REVISION_CONFLICT', next: '并发冲突，刷新后重试。'})
}

export type RecordIntentInput = {
  intentId: string
  dedupeKey: string
  requestDigest: string
  operationId: string
  owner: string
  scopeKey: string
  projectId: string
  versionId: string
  kind: string
  nowIso: string
  body?: unknown
}

export function createExchangeOperationStore(store: Store) {
  return {
    recordIntent(args: RecordIntentInput): {record: Record<string, unknown>, replayed: boolean} {
      return runTx(store, tx => {
        ensureIntentTables(tx)
        ensureLeaseTableInTx(tx)
        const ex = tx.get<Record<string, unknown>>('SELECT ' + INTENT_COLS + ' FROM exchange_op_intents WHERE dedupe_key=?', [args.dedupeKey])
        if (ex) {
          if (String(ex.request_digest) !== args.requestDigest) {
            throw new ExchangeOperationStoreError(409, 'CONFLICT', {reason: 'REQUEST_CONFLICT', path: 'requestId', next: '相同去重键对应不同请求摘要，已拒绝且保留原记录。'})
          }
          throw new RollbackWithValue({record: rowToIntent(ex), replayed: true})
        }
        const leaseRow = tx.get<{fencing_epoch: number}>('SELECT fencing_epoch FROM exchange_op_leases WHERE operation_id=?', [args.operationId])
        const epoch = leaseRow ? Number(leaseRow.fencing_epoch) : 0
        tx.run('INSERT INTO exchange_op_intents(' + INTENT_COLS + ') VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [
          args.intentId, args.dedupeKey, args.requestDigest, args.operationId, args.owner, args.scopeKey,
          args.projectId, args.versionId, args.kind, 'RECORDED', 0, epoch, args.nowIso, args.nowIso, JSON.stringify(args.body ?? {}),
        ])
        const row = tx.get<Record<string, unknown>>('SELECT ' + INTENT_COLS + ' FROM exchange_op_intents WHERE intent_id=?', [args.intentId])
        return {record: rowToIntent(row!), replayed: false}
      })
    },

    getIntentById(intentId: string): Record<string, unknown> | null {
      if (!hasTable(store, 'exchange_op_intents')) return null
      const r = store.select<Record<string, unknown>>('SELECT ' + INTENT_COLS + ' FROM exchange_op_intents WHERE intent_id=?', [intentId], 1)[0]
      return r ? rowToIntent(r) : null
    },

    getIntentByDedupeKey(dedupeKey: string): Record<string, unknown> | null {
      if (!hasTable(store, 'exchange_op_intents')) return null
      const r = store.select<Record<string, unknown>>('SELECT ' + INTENT_COLS + ' FROM exchange_op_intents WHERE dedupe_key=?', [dedupeKey], 1)[0]
      return r ? rowToIntent(r) : null
    },

    getIntentByOperation(operationId: string, kind?: string): Record<string, unknown> | null {
      if (!hasTable(store, 'exchange_op_intents')) return null
      const r = kind !== undefined
        ? store.select<Record<string, unknown>>('SELECT ' + INTENT_COLS + ' FROM exchange_op_intents WHERE operation_id=? AND kind=? ORDER BY created_at DESC, intent_id DESC LIMIT 1', [operationId, kind], 1)[0]
        : store.select<Record<string, unknown>>('SELECT ' + INTENT_COLS + ' FROM exchange_op_intents WHERE operation_id=? ORDER BY created_at DESC, intent_id DESC LIMIT 1', [operationId], 1)[0]
      return r ? rowToIntent(r) : null
    },

    listIntents(filter: {operationId?: string, owner?: string, projectId?: string} = {}): Array<Record<string, unknown>> {
      if (!hasTable(store, 'exchange_op_intents')) return []
      const where: string[] = [], params: string[] = []
      if (filter.operationId !== undefined) { where.push('operation_id=?'); params.push(filter.operationId) }
      if (filter.owner !== undefined) { where.push('owner=?'); params.push(filter.owner) }
      if (filter.projectId !== undefined) { where.push('project_id=?'); params.push(filter.projectId) }
      const sql = 'SELECT ' + INTENT_COLS + ' FROM exchange_op_intents' + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY created_at ASC LIMIT 500'
      return store.select<Record<string, unknown>>(sql, params, 500).map(rowToIntent)
    },

    updateIntentStatus(intentId: string, status: string, nowIso: string, bodyPatch?: unknown, bumpAttempt = false): Record<string, unknown> | null {
      return runTx(store, tx => {
        const r = tx.get<Record<string, unknown>>('SELECT ' + INTENT_COLS + ' FROM exchange_op_intents WHERE intent_id=?', [intentId])
        if (!r) throw new RollbackWithValue(null)
        let mergedBody: Record<string, unknown> = {}
        try { const b = JSON.parse(String(r.body ?? '{}')); if (b && typeof b === 'object') mergedBody = b as Record<string, unknown> } catch { mergedBody = {} }
        if (bodyPatch && typeof bodyPatch === 'object') mergedBody = {...mergedBody, ...(bodyPatch as Record<string, unknown>)}
        const attempt = Number(r.attempt) + (bumpAttempt ? 1 : 0)
        tx.run('UPDATE exchange_op_intents SET status=?,attempt=?,updated_at=?,body=? WHERE intent_id=?',
          [status, attempt, nowIso, JSON.stringify(mergedBody), intentId])
        const next = tx.get<Record<string, unknown>>('SELECT ' + INTENT_COLS + ' FROM exchange_op_intents WHERE intent_id=?', [intentId])
        return next ? rowToIntent(next) : null
      })
    },

    acquireLease(operationId: string, holder: string, leaseMs: number, nowMs: number, nowIso?: string): {acquired: boolean, holder?: string, fencingEpoch: number, expiresAtMs: number} {
      const stampIso = nowIso ?? new Date(nowMs).toISOString()
      if (hasTable(store, 'exchange_op_leases')) {
        const pre = store.select<{holder: string, fencing_epoch: number, expires_at_ms: number}>('SELECT holder,fencing_epoch,expires_at_ms FROM exchange_op_leases WHERE operation_id=?', [operationId], 1)[0]
        if (pre && Number(pre.expires_at_ms) > nowMs && String(pre.holder) !== holder) {
          return {acquired: false, holder: String(pre.holder), fencingEpoch: Number(pre.fencing_epoch), expiresAtMs: Number(pre.expires_at_ms)}
        }
      }
      return runTx(store, tx => {
        ensureLeaseTableInTx(tx)
        const cur = tx.get<{holder: string, fencing_epoch: number, expires_at_ms: number}>('SELECT holder,fencing_epoch,expires_at_ms FROM exchange_op_leases WHERE operation_id=?', [operationId])
        if (cur && Number(cur.expires_at_ms) > nowMs && String(cur.holder) !== holder) {
          throw new RollbackWithValue({acquired: false, holder: String(cur.holder), fencingEpoch: Number(cur.fencing_epoch), expiresAtMs: Number(cur.expires_at_ms)})
        }
        const epoch = cur ? Number(cur.fencing_epoch) + 1 : 1
        const expiresAt = nowMs + Math.max(100, leaseMs)
        tx.run('INSERT INTO exchange_op_leases(operation_id,holder,fencing_epoch,expires_at_ms,updated_at) VALUES(?,?,?,?,?)'
          + ' ON CONFLICT(operation_id) DO UPDATE SET holder=excluded.holder,fencing_epoch=excluded.fencing_epoch,expires_at_ms=excluded.expires_at_ms,updated_at=excluded.updated_at',
          [operationId, holder, epoch, expiresAt, stampIso])
        return {acquired: true, holder, fencingEpoch: epoch, expiresAtMs: expiresAt}
      })
    },

    releaseLease(operationId: string, holder: string, fencingEpoch: number): {released: boolean} {
      if (!hasTable(store, 'exchange_op_leases')) return {released: false}
      return runTx(store, tx => {
        ensureLeaseTableInTx(tx)
        const cur = tx.get<{holder: string, fencing_epoch: number}>('SELECT holder,fencing_epoch FROM exchange_op_leases WHERE operation_id=?', [operationId])
        if (!cur || String(cur.holder) !== holder || Number(cur.fencing_epoch) !== fencingEpoch) throw new RollbackWithValue({released: false})
        tx.run('DELETE FROM exchange_op_leases WHERE operation_id=?', [operationId])
        return {released: true}
      })
    },

    getLease(operationId: string): {holder: string, fencingEpoch: number, expiresAtMs: number} | null {
      if (!hasTable(store, 'exchange_op_leases')) return null
      const r = store.select<{holder: string, fencing_epoch: number, expires_at_ms: number}>('SELECT holder,fencing_epoch,expires_at_ms FROM exchange_op_leases WHERE operation_id=?', [operationId], 1)[0]
      return r ? {holder: String(r.holder), fencingEpoch: Number(r.fencing_epoch), expiresAtMs: Number(r.expires_at_ms)} : null
    },

    renewLease(operationId: string, holder: string, fencingEpoch: number, leaseMs: number, nowMs: number): void {
      runTx(store, tx => {
        assertLeaseOwnerInTx(tx, operationId, holder, fencingEpoch, {leaseMs, nowMs})
        return true
      })
    },

    transactWithLease<T>(operationId: string, holder: string, fencingEpoch: number, work: (tx: StoreTx) => T): T {
      return runTx(store, tx => {
        assertLeaseOwnerInTx(tx, operationId, holder, fencingEpoch)
        return work(tx)
      })
    },

    appendEffectRun(args: {effectRunId: string, operationId: string, effectId: string, effectType: string, outcome: string, nowIso: string, body?: unknown}): void {
      runTx(store, tx => {
        ensureIntentTables(tx)
        const ex = tx.get<{effect_run_id: string}>('SELECT effect_run_id FROM exchange_effect_runs WHERE effect_run_id=?', [args.effectRunId])
        if (ex) throw new RollbackWithValue(true)
        tx.run('INSERT INTO exchange_effect_runs(effect_run_id,operation_id,effect_id,effect_type,outcome,created_at,body) VALUES(?,?,?,?,?,?,?)', [
          args.effectRunId, args.operationId, args.effectId, args.effectType, args.outcome, args.nowIso, JSON.stringify(args.body ?? {}),
        ])
        return true
      })
    },

    listEffectRuns(operationId: string): Array<Record<string, unknown>> {
      if (!hasTable(store, 'exchange_effect_runs')) return []
      return [...store.select<Record<string, unknown>>('SELECT effect_run_id,effect_id,effect_type,outcome,created_at,body FROM exchange_effect_runs WHERE operation_id=? ORDER BY created_at ASC, effect_run_id ASC LIMIT 2000', [operationId], 2000)]
    },

    effectCounts(operationId: string): {total: number, byOutcome: Record<string, number>, byType: Record<string, number>} {
      const runs = this.listEffectRuns(operationId)
      const byOutcome: Record<string, number> = {}, byType: Record<string, number> = {}
      for (const r of runs) {
        const o = String(r.outcome ?? ''), t = String(r.effect_type ?? '')
        byOutcome[o] = (byOutcome[o] ?? 0) + 1
        byType[t] = (byType[t] ?? 0) + 1
      }
      return {total: runs.length, byOutcome, byType}
    },
  }
}

export type ExchangeOperationStore = ReturnType<typeof createExchangeOperationStore>
