import type {Store} from '../storage/store.ts'
import {ExchangeError} from './exchange/service.ts'

// T03 material preview registry and manual classification overrides on the formal fenced Store.
// Lazy DDL inside write transactions only; reads never run DDL. Separate from business Snapshots:
// manual classification and previews never write continuity_scope_state or Snapshot revisions.

type StoreTx = Parameters<Parameters<Store['transact']>[1]>[0]
type BodyRow = {body: string}
type OverrideRow = {category: string, reason: string, revision: number, updated_at: string, body: string}

export type MaterialPreviewRecordMeta = {
  previewId: string
  owner: string
  scopeKey: string
  stagingId: string
  materialSha256: string
  category: string
  createdAt: string
  previewKind: 'receipt' | 'candidate'
  sourceDigest: string
  expectedRevision: number
}

function ensureTables(tx: StoreTx): void {
  tx.run('CREATE TABLE IF NOT EXISTS material_previews('
    + 'preview_id TEXT PRIMARY KEY, owner TEXT NOT NULL, scope_key TEXT NOT NULL, staging_id TEXT NOT NULL,'
    + ' material_sha256 TEXT NOT NULL, category TEXT NOT NULL, created_at TEXT NOT NULL, body TEXT NOT NULL)', [])
  tx.run('CREATE TABLE IF NOT EXISTS material_overrides('
    + 'owner TEXT NOT NULL, staging_id TEXT NOT NULL, project_id TEXT NOT NULL, category TEXT NOT NULL,'
    + ' reason TEXT NOT NULL, revision INTEGER NOT NULL, updated_at TEXT NOT NULL, body TEXT NOT NULL,'
    + ' PRIMARY KEY(owner, staging_id))', [])
}

function tablesExist(store: Store, names: string[]): boolean {
  const found = store.select<{name: string}>("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'material_%'", [], 20).map(r => r.name)
  return names.every(n => found.includes(n))
}

function runTx<T>(store: Store, work: (tx: StoreTx) => T): T {
  for (let attempt = 0; attempt < 32; attempt++) {
    const out = store.transact<T>(store.snapshot().revision, work)
    if (out.kind === 'applied') return out.value
    if (out.kind === 'conflict') continue
    throw new ExchangeError(503, 'STORE_UNAVAILABLE', {retryable: true, next: 'Store write was refused; retry after Store is writable.', actions: ['retry']})
  }
  throw new ExchangeError(409, 'CONFLICT', {reason: 'REVISION_CONFLICT', next: 'Concurrent material state update; refresh and retry.', actions: ['retry']})
}

export function createMaterialStore(store: Store) {
  return {
    putPreviewRecord(meta: MaterialPreviewRecordMeta): void {
      runTx(store, tx => {
        ensureTables(tx)
        const ex = tx.get<BodyRow>('SELECT body FROM material_previews WHERE preview_id=?', [meta.previewId])
        const json = JSON.stringify(meta)
        if (ex) {
          tx.run('UPDATE material_previews SET owner=?, scope_key=?, staging_id=?, material_sha256=?, category=?, body=? WHERE preview_id=?',
            [meta.owner, meta.scopeKey, meta.stagingId, meta.materialSha256, meta.category, json, meta.previewId])
        } else {
          tx.run('INSERT INTO material_previews(preview_id,owner,scope_key,staging_id,material_sha256,category,created_at,body) VALUES(?,?,?,?,?,?,?,?)',
            [meta.previewId, meta.owner, meta.scopeKey, meta.stagingId, meta.materialSha256, meta.category, meta.createdAt, json])
        }
        return true
      })
    },

    getPreviewRecord(previewId: string): MaterialPreviewRecordMeta | null {
      if (!tablesExist(store, ['material_previews'])) return null
      const row = store.select<BodyRow>('SELECT body FROM material_previews WHERE preview_id=?', [previewId], 1)[0]
      return row ? JSON.parse(row.body) as MaterialPreviewRecordMeta : null
    },

    getOverride(owner: string, stagingId: string): {category: string, reason: string, revision: number, updatedAt: string} | null {
      if (!tablesExist(store, ['material_overrides'])) return null
      const row = store.select<OverrideRow>(
        'SELECT category, reason, revision, updated_at FROM material_overrides WHERE owner=? AND staging_id=?', [owner, stagingId], 1,
      )[0]
      return row ? {category: row.category, reason: row.reason, revision: Number(row.revision), updatedAt: row.updated_at} : null
    },

    upsertOverride(args: {
      owner: string, stagingId: string, projectId: string, category: string, reason: string,
      expectedRevision: number, nowIso: string,
    }): {category: string, reason: string, revision: number} {
      return runTx(store, tx => {
        ensureTables(tx)
        const cur = tx.get<{revision: number}>('SELECT revision FROM material_overrides WHERE owner=? AND staging_id=?', [args.owner, args.stagingId])
        const curRev = cur ? Number(cur.revision) : 0
        if (curRev !== args.expectedRevision) {
          throw new ExchangeError(409, 'CONFLICT', {
            reason: 'REVISION_CONFLICT', path: 'expectedRevision',
            next: 'Manual classification override revision changed; reload and retry with latest revision.', actions: ['refresh-material'],
          })
        }
        const nextRev = curRev + 1
        const body = JSON.stringify({category: args.category, reason: args.reason, revision: nextRev})
        if (cur) {
          tx.run('UPDATE material_overrides SET category=?, reason=?, revision=?, updated_at=?, body=? WHERE owner=? AND staging_id=?',
            [args.category, args.reason, nextRev, args.nowIso, body, args.owner, args.stagingId])
        } else {
          tx.run('INSERT INTO material_overrides(owner,staging_id,project_id,category,reason,revision,updated_at,body) VALUES(?,?,?,?,?,?,?,?)',
            [args.owner, args.stagingId, args.projectId, args.category, args.reason, nextRev, args.nowIso, body])
        }
        return {category: args.category, reason: args.reason, revision: nextRev}
      })
    },
  }
}

export type MaterialStore = ReturnType<typeof createMaterialStore>
