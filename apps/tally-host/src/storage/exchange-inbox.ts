import type {Store} from './store.ts'

// T02 inbox committed scan baseline/watermark and selected private-staging download receipts on the
// formal fenced Store. DDL runs idempotently inside write transactions only; reads probe sqlite_master.
// Partial/cancelled scans never call commit methods, so watermark and baseline stay untouched.

const STATE_TABLE = 'exchange_inbox_state'
const DOWNLOAD_TABLE = 'exchange_downloads'
const BATCH_TABLE = 'exchange_download_batches'

type StoreTx = Parameters<Parameters<Store['transact']>[1]>[0]
type StateRow = {scope_key: string, committed_revision: number, watermark: string, committed_digest: string, body: string, updated_at: string}

export type CommittedInboxState<TItem = unknown> = {
  scopeKey: string
  committedRevision: number
  watermark: string
  committedDigest: string
  items: TItem[]
  updatedAt: string
}

function ensureTables(tx: StoreTx): void {
  tx.run('CREATE TABLE IF NOT EXISTS ' + STATE_TABLE + '('
    + 'scope_key TEXT PRIMARY KEY, mapping_id TEXT NOT NULL, project_id TEXT NOT NULL, version_id TEXT NOT NULL,'
    + ' committed_revision INTEGER NOT NULL, watermark TEXT NOT NULL, committed_digest TEXT NOT NULL,'
    + ' body TEXT NOT NULL, updated_at TEXT NOT NULL)', [])
  tx.run('CREATE INDEX IF NOT EXISTS exchange_inbox_state_mapping ON ' + STATE_TABLE + '(mapping_id)', [])
  tx.run('CREATE TABLE IF NOT EXISTS ' + DOWNLOAD_TABLE + '('
    + 'staging_id TEXT PRIMARY KEY, owner TEXT NOT NULL, scope_key TEXT NOT NULL, item_key TEXT NOT NULL,'
    + ' status TEXT NOT NULL, content_sha256 TEXT NOT NULL, created_at TEXT NOT NULL, body TEXT NOT NULL)', [])
  tx.run('CREATE INDEX IF NOT EXISTS exchange_downloads_owner_scope ON ' + DOWNLOAD_TABLE + '(owner, scope_key)', [])
  tx.run('CREATE TABLE IF NOT EXISTS ' + BATCH_TABLE + '('
    + 'request_key TEXT PRIMARY KEY, request_digest TEXT NOT NULL, request_id TEXT NOT NULL,'
    + ' owner TEXT NOT NULL, scope_key TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL)', [])
}

function tablesExist(store: Store): boolean {
  return store.select<{name: string}>(
    "SELECT name FROM sqlite_master WHERE type='table' AND name IN (?, ?, ?)",
    [STATE_TABLE, DOWNLOAD_TABLE, BATCH_TABLE], 3,
  ).length === 3
}

function runTx<T>(store: Store, work: (tx: StoreTx) => T): T {
  for (let attempt = 0; attempt < 32; attempt++) {
    const out = store.transact<T>(store.snapshot().revision, work)
    if (out.kind === 'applied') return out.value
    if (out.kind === 'conflict') continue
    throw Object.assign(new Error('Exchange inbox Store transaction refused'), {code: 'STORE_REFUSED', storeReason: out.reason})
  }
  throw Object.assign(new Error('Exchange inbox Store revision conflict'), {code: 'REVISION_CONFLICT'})
}

export function createExchangeInboxStore(store: Store) {
  return {
    getState<TItem = unknown>(scopeKey: string): CommittedInboxState<TItem> | null {
      if (!tablesExist(store)) return null
      const rows = store.select<StateRow>(
        'SELECT scope_key, committed_revision, watermark, committed_digest, body, updated_at FROM ' + STATE_TABLE + ' WHERE scope_key=?',
        [scopeKey], 1,
      )
      if (!rows.length) return null
      const r = rows[0]!
      const parsed = JSON.parse(r.body) as {items?: TItem[]}
      return {
        scopeKey: r.scope_key, committedRevision: Number(r.committed_revision), watermark: r.watermark,
        committedDigest: r.committed_digest, items: Array.isArray(parsed.items) ? parsed.items : [],
        updatedAt: r.updated_at,
      }
    },

    commitCompleteScan<TItem>(args: {
      scopeKey: string, mappingId: string, projectId: string, versionId: string,
      expectedCommittedRevision: number, watermark: string, committedDigest: string,
      items: TItem[], nowIso: string,
    }): {committed: boolean, committedRevision: number, watermark: string} {
      return runTx(store, tx => {
        ensureTables(tx)
        const cur = tx.get<{committed_revision: number, watermark: string}>(
          'SELECT committed_revision, watermark FROM ' + STATE_TABLE + ' WHERE scope_key=?', [args.scopeKey],
        )
        const currentRev = cur ? Number(cur.committed_revision) : 0
        if (currentRev !== args.expectedCommittedRevision) {
          return {committed: false, committedRevision: currentRev, watermark: cur ? cur.watermark : ''}
        }
        const nextRev = currentRev + 1
        const body = JSON.stringify({items: args.items})
        if (cur) {
          const updated = tx.run('UPDATE ' + STATE_TABLE
            + ' SET committed_revision=?, watermark=?, committed_digest=?, body=?, updated_at=? WHERE scope_key=? AND committed_revision=?',
          [nextRev, args.watermark, args.committedDigest, body, args.nowIso, args.scopeKey, currentRev])
          if (updated.changes !== 1) return {committed: false, committedRevision: currentRev, watermark: cur.watermark}
        } else {
          tx.run('INSERT INTO ' + STATE_TABLE
            + '(scope_key,mapping_id,project_id,version_id,committed_revision,watermark,committed_digest,body,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
          [args.scopeKey, args.mappingId, args.projectId, args.versionId, nextRev, args.watermark, args.committedDigest, body, args.nowIso])
        }
        return {committed: true, committedRevision: nextRev, watermark: args.watermark}
      })
    },

    commitDownloadBatch<TRecord extends {stagingId: string, owner: string, scopeKey: string, itemId: string, status: string, contentSha256: string}>(args: {
      requestKey: string, requestDigest: string, requestId: string, owner: string, scopeKey: string,
      nowIso: string, records: TRecord[],
    }): {replayed: boolean, records: TRecord[]} {
      return runTx(store, tx => {
        ensureTables(tx)
        const prior = tx.get<{request_digest: string, body: string}>(
          'SELECT request_digest, body FROM ' + BATCH_TABLE + ' WHERE request_key=?', [args.requestKey],
        )
        if (prior) {
          if (prior.request_digest !== args.requestDigest) {
            throw Object.assign(new Error('Request ID reused with different body'), {code: 'REQUEST_CONFLICT'})
          }
          return {replayed: true, records: (JSON.parse(prior.body) as {records: TRecord[]}).records}
        }
        for (const r of args.records) {
          tx.run('INSERT INTO ' + DOWNLOAD_TABLE
            + '(staging_id,owner,scope_key,item_key,status,content_sha256,created_at,body) VALUES(?,?,?,?,?,?,?,?)',
          [r.stagingId, r.owner, r.scopeKey, r.itemId, r.status, r.contentSha256, nowIsoOf(r, args.nowIso), JSON.stringify(r)])
        }
        tx.run('INSERT INTO ' + BATCH_TABLE + '(request_key,request_digest,request_id,owner,scope_key,body,created_at) VALUES(?,?,?,?,?,?,?)',
          [args.requestKey, args.requestDigest, args.requestId, args.owner, args.scopeKey, JSON.stringify({records: args.records}), args.nowIso])
        return {replayed: false, records: args.records}
      })
    },

    getDownload<TRecord = Record<string, unknown>>(stagingId: string): (TRecord & {stagingId: string, owner: string, scopeKey: string, localPath?: string}) | null {
      if (!tablesExist(store)) return null
      const row = store.select<{body: string}>('SELECT body FROM ' + DOWNLOAD_TABLE + ' WHERE staging_id=?', [stagingId], 1)[0]
      return row ? JSON.parse(row.body) as TRecord & {stagingId: string, owner: string, scopeKey: string} : null
    },

    getDownloadBatch<TRecord = Record<string, unknown>>(requestKey: string): {requestDigest: string, records: TRecord[]} | null {
      if (!tablesExist(store)) return null
      const row = store.select<{request_digest: string, body: string}>(
        'SELECT request_digest, body FROM ' + BATCH_TABLE + ' WHERE request_key=?', [requestKey], 1,
      )[0]
      if (!row) return null
      return {requestDigest: row.request_digest, records: (JSON.parse(row.body) as {records: TRecord[]}).records}
    },

    listDownloads<TRecord = Record<string, unknown>>(owner: string, scopeKey?: string): TRecord[] {
      if (!tablesExist(store)) return []
      const sql = 'SELECT body FROM ' + DOWNLOAD_TABLE + ' WHERE owner=?' + (scopeKey !== undefined ? ' AND scope_key=?' : '')
        + ' ORDER BY created_at ASC, staging_id ASC LIMIT 1000'
      const params = scopeKey !== undefined ? [owner, scopeKey] : [owner]
      return store.select<{body: string}>(sql, params, 1000).map(r => JSON.parse(r.body) as TRecord)
    },
  }
}

function nowIsoOf(record: unknown, fallback: string): string {
  const staged = record !== null && typeof record === 'object' ? (record as {stagedAt?: unknown}).stagedAt : undefined
  return typeof staged === 'string' && staged ? staged : fallback
}

export type ExchangeInboxStore = ReturnType<typeof createExchangeInboxStore>
