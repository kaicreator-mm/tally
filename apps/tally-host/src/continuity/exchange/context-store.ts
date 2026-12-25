import type {Scope, TaskKey, Handoff} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import type {HandoffMode, HandoffLang, HandoffRenderContext} from '../../../../../packages/tally-engineering-business/src/continuity/handoff.ts'
import type {Store} from '../../storage/store.ts'
import {ExchangeError} from './service.ts'

// R8.2 T04 GitHub commit-bound context preview registry on the formal fenced Store.
// Lazy DDL inside write transactions only (never migration history changes); reads check sqlite_master.
// Inserts the T04 preview row and its R8.1 continuity_handoffs row atomically in ONE transaction after
// all GitHub GET reads have completed (remote I/O never spans a SQLite transaction).

type StoreTx = Parameters<Parameters<Store['transact']>[1]>[0]
type BodyRow = {body: string}

export type StoredExchangeContextPreview = {
  previewId: string
  exportId: string
  handoffId: string
  owner: string
  scope: Scope
  taskKey: TaskKey
  repository: string
  commitSha: string
  treeSha: string
  remoteHeadSha: string
  historyMode: boolean
  source: 'push-receipt' | 'manual'
  lang: 'zh-CN' | 'en'
  handoffMode: HandoffMode
  revision: number
  requestKey: string
  requestId: string
  requestDigest: string
  createdAt: string
  result: Record<string, unknown>
}

export type StoredHandoffRowInput = {
  handoff: Handoff
  requestKey: string
  requestDigest: string
  owner: string
  revision: number
  mode: HandoffMode
  lang: HandoffLang
  createdAt: string
  context: HandoffRenderContext
}

function ensureTables(tx: StoreTx): void {
  tx.run('CREATE TABLE IF NOT EXISTS exchange_context_previews('
    + 'preview_id TEXT PRIMARY KEY, handoff_id TEXT NOT NULL, request_key TEXT NOT NULL UNIQUE,'
    + ' request_digest TEXT NOT NULL, owner TEXT NOT NULL, project_id TEXT NOT NULL, version_id TEXT NOT NULL,'
    + ' repo_id TEXT NOT NULL, ref TEXT NOT NULL, commit_sha TEXT NOT NULL, tree_sha TEXT NOT NULL,'
    + ' history_mode INTEGER NOT NULL, created_at TEXT NOT NULL, body TEXT NOT NULL)', [])
}

function tableExists(store: Store, name: string): boolean {
  return store.select<{name: string}>("SELECT name FROM sqlite_master WHERE type='table' AND name=?", [name], 1).length > 0
}

function runTx<T>(store: Store, work: (tx: StoreTx) => T): T {
  for (let attempt = 0; attempt < 32; attempt++) {
    const out = store.transact<T>(store.snapshot().revision, work)
    if (out.kind === 'applied') return out.value
    if (out.kind === 'conflict') continue
    throw new ExchangeError(503, 'STORE_UNAVAILABLE', {retryable: true, next: 'Store write was refused; retry after Store becomes available.', actions: ['retry']})
  }
  throw new ExchangeError(409, 'CONFLICT', {reason: 'REVISION_CONFLICT', next: 'Concurrent context preview update; refresh and retry.', actions: ['retry']})
}

export function createExchangeContextStore(store: Store) {
  const parseRow = (row: BodyRow | undefined): StoredExchangeContextPreview | null => {
    if (!row) return null
    try { return JSON.parse(row.body) as StoredExchangeContextPreview } catch { return null }
  }

  return {
    getById(previewId: string): StoredExchangeContextPreview | null {
      if (!tableExists(store, 'exchange_context_previews')) return null
      return parseRow(store.select<BodyRow>('SELECT body FROM exchange_context_previews WHERE preview_id=?', [String(previewId)], 1)[0])
    },

    getByHandoffId(handoffId: string): StoredExchangeContextPreview | null {
      if (!tableExists(store, 'exchange_context_previews')) return null
      return parseRow(store.select<BodyRow>('SELECT body FROM exchange_context_previews WHERE handoff_id=? ORDER BY created_at DESC LIMIT 1', [String(handoffId)], 1)[0])
    },

    getByRequest(requestKey: string): StoredExchangeContextPreview | null {
      if (!tableExists(store, 'exchange_context_previews')) return null
      return parseRow(store.select<BodyRow>('SELECT body FROM exchange_context_previews WHERE request_key=?', [String(requestKey)], 1)[0])
    },

    // Atomically inserts preview + R8.1 handoff (or replays prior matching requestKey).
    commitNew(record: StoredExchangeContextPreview, handoff: StoredHandoffRowInput): {record: StoredExchangeContextPreview, inserted: boolean} {
      return runTx(store, tx => {
        ensureTables(tx)
        const ex = tx.get<BodyRow>('SELECT body FROM exchange_context_previews WHERE request_key=?', [record.requestKey])
        if (ex) {
          const prior = JSON.parse(ex.body) as StoredExchangeContextPreview
          if (prior.requestDigest !== record.requestDigest) {
            throw new ExchangeError(409, 'CONFLICT', {
              reason: 'REQUEST_CONFLICT', path: 'requestId', retryable: false,
              next: 'This requestId was already used for a different context request. Use a fresh requestId for a new request.',
              actions: ['new-request-id'],
            })
          }
          return {record: prior, inserted: false}
        }

        const taskKeyJson = JSON.stringify({
          projectId: record.taskKey.projectId, versionId: record.taskKey.versionId,
          phase: record.taskKey.phase, taskId: record.taskKey.taskId,
        })
        const s = record.scope
        const byHandoff = tx.get<BodyRow>('SELECT body FROM continuity_handoffs WHERE handoff_id=?', [record.handoffId])
        if (!byHandoff) {
          tx.run('INSERT INTO continuity_handoffs(handoff_id,request_key,request_digest,owner,project_id,version_id,repo_id,ref,task_key,revision,created_at,body)'
            + ' VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', [
              handoff.handoff.handoffId, handoff.requestKey, handoff.requestDigest, String(handoff.owner),
              String(s.projectId), String(s.versionId), String(s.repoId), s.ref,
              taskKeyJson, handoff.revision, handoff.createdAt, JSON.stringify(handoff),
            ])
        }
        tx.run('INSERT INTO exchange_context_previews(preview_id,handoff_id,request_key,request_digest,owner,project_id,version_id,repo_id,ref,commit_sha,tree_sha,history_mode,created_at,body)'
          + ' VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [
            record.previewId, record.handoffId, record.requestKey, record.requestDigest, record.owner,
            String(s.projectId), String(s.versionId), String(s.repoId), s.ref,
            record.commitSha, record.treeSha, record.historyMode ? 1 : 0, record.createdAt, JSON.stringify(record),
          ])
        return {record, inserted: true}
      })
    },
  }
}

export type ExchangeContextStore = ReturnType<typeof createExchangeContextStore>
