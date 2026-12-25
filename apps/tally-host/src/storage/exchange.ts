import {randomUUID} from 'node:crypto'
import type {Store} from './store.ts'
import type {ExchangeMappingDto, ExchangeScope, ExchangeDirection} from '../../../../packages/tally-contracts/src/continuity/index.ts'

// Exchange configuration reference persistence on the formal fenced Store. Table creation uses
// idempotent DDL inside a fenced Store transaction (same pattern as continuity feedback storage):
// no schema changes on startup or reads, no modifications to historical migrations, and upgrades
// with older registerMigrations lists never reorder schema_migrations. Remote I/O never runs here.

const MAPPING_TABLE = 'exchange_mappings'
const RECEIPT_TABLE = 'exchange_bind_receipts'

type StoreTx = Parameters<Parameters<Store['transact']>[1]>[0]
type BodyRow = {body: string}
type RevisionRow = {revision: number, project_id: string, version_id: string, repo_id: string, body: string}
type RequestRow = {request_digest: string, body: string}

export class ExchangeStoreError extends Error {
  readonly code: string
  readonly status: number
  readonly path?: string | undefined

  constructor(code: string, status = 409, path?: string) {
    super(code)
    this.name = 'ExchangeStoreError'
    this.code = code
    this.status = status
    if (path !== undefined) this.path = path
  }
}

function ensureTables(tx: StoreTx): void {
  tx.run('CREATE TABLE IF NOT EXISTS ' + MAPPING_TABLE + '('
    + 'mapping_id TEXT PRIMARY KEY, owner TEXT NOT NULL, project_id TEXT NOT NULL, version_id TEXT NOT NULL,'
    + ' repo_id TEXT NOT NULL, direction TEXT NOT NULL, remote_key TEXT NOT NULL, root_key TEXT NOT NULL,'
    + ' revision INTEGER NOT NULL, request_key TEXT NOT NULL, request_digest TEXT NOT NULL, body TEXT NOT NULL,'
    + ' created_at TEXT NOT NULL, updated_at TEXT NOT NULL)', [])
  tx.run('CREATE INDEX IF NOT EXISTS exchange_mappings_scope ON ' + MAPPING_TABLE + '(project_id, version_id)', [])
  tx.run('CREATE INDEX IF NOT EXISTS exchange_mappings_natural ON ' + MAPPING_TABLE
    + '(project_id, version_id, direction, remote_key, root_key)', [])
  tx.run('CREATE TABLE IF NOT EXISTS ' + RECEIPT_TABLE + '('
    + 'request_key TEXT PRIMARY KEY, request_digest TEXT NOT NULL, mapping_id TEXT NOT NULL,'
    + ' body TEXT NOT NULL, created_at TEXT NOT NULL)', [])
}

function tablesPresent(store: Store): boolean {
  const rows = store.select<{name: string}>(
    "SELECT name FROM sqlite_master WHERE type='table' AND name IN (?, ?)",
    [MAPPING_TABLE, RECEIPT_TABLE], 2,
  )
  return rows.length === 2
}

function runTx<T>(store: Store, work: (tx: StoreTx) => T): T {
  for (let attempt = 0; attempt < 32; attempt++) {
    const out = store.transact<T>(store.snapshot().revision, work)
    if (out.kind === 'applied') return out.value
    if (out.kind === 'conflict') continue
    throw new ExchangeStoreError('STORE_' + String(out.reason), 503)
  }
  throw new ExchangeStoreError('REVISION_CONFLICT', 409, 'revision')
}

export type CommitBindInput = {
  owner: string
  requestKey: string
  requestDigest: string
  requestId: string
  expectedRevision: number
  mappingId?: string | undefined
  scope: ExchangeScope
  direction: ExchangeDirection
  remoteKey: string
  rootKey: string
  nowIso: string
  build: (current: ExchangeMappingDto | null, mappingId: string, nowIso: string) => ExchangeMappingDto
}

export function createExchangeMappingStore(store: Store) {
  return {
    getById(mappingId: string): ExchangeMappingDto | null {
      if (!tablesPresent(store)) return null
      const row = store.select<BodyRow>('SELECT body FROM ' + MAPPING_TABLE + ' WHERE mapping_id=?', [mappingId], 1)[0]
      return row ? JSON.parse(row.body) as ExchangeMappingDto : null
    },

    list(filter: {projectId?: string, versionId?: string, mappingId?: string} = {}): ExchangeMappingDto[] {
      if (!tablesPresent(store)) return []
      const where: string[] = []
      const params: string[] = []
      if (filter.projectId !== undefined) { where.push('project_id=?'); params.push(filter.projectId) }
      if (filter.versionId !== undefined) { where.push('version_id=?'); params.push(filter.versionId) }
      if (filter.mappingId !== undefined) { where.push('mapping_id=?'); params.push(filter.mappingId) }
      const sql = 'SELECT body FROM ' + MAPPING_TABLE
        + (where.length ? ' WHERE ' + where.join(' AND ') : '')
        + ' ORDER BY created_at ASC, mapping_id ASC LIMIT 501'
      return store.select<BodyRow>(sql, params, 501).slice(0, 500).map(r => JSON.parse(r.body) as ExchangeMappingDto)
    },

    commitBind(input: CommitBindInput): {mapping: ExchangeMappingDto, replayed: boolean} {
      return runTx(store, tx => {
        ensureTables(tx)
        const prior = tx.get<RequestRow>('SELECT request_digest, body FROM ' + RECEIPT_TABLE + ' WHERE request_key=?', [input.requestKey])
        if (prior) {
          if (prior.request_digest !== input.requestDigest) {
            throw new ExchangeStoreError('REQUEST_CONFLICT', 409, 'requestId')
          }
          return {mapping: JSON.parse(prior.body) as ExchangeMappingDto, replayed: true}
        }

        let next: ExchangeMappingDto
        if (input.mappingId !== undefined) {
          const row = tx.get<RevisionRow>(
            'SELECT revision, project_id, version_id, repo_id, body FROM ' + MAPPING_TABLE + ' WHERE mapping_id=?',
            [input.mappingId],
          )
          if (!row) throw new ExchangeStoreError('MAPPING_NOT_FOUND', 404, 'mappingId')
          if (row.project_id !== String(input.scope.projectId) || row.version_id !== String(input.scope.versionId)
            || row.repo_id !== String(input.scope.repoId)) {
            throw new ExchangeStoreError('MAPPING_SCOPE_MISMATCH', 409, 'mappingId')
          }
          if (Number(row.revision) !== input.expectedRevision) {
            throw new ExchangeStoreError('REVISION_CONFLICT', 409, 'revision')
          }
          const current = JSON.parse(row.body) as ExchangeMappingDto
          next = input.build(current, input.mappingId, input.nowIso)
          const updated = tx.run('UPDATE ' + MAPPING_TABLE
            + ' SET owner=?, request_key=?, request_digest=?, revision=?, body=?, updated_at=? WHERE mapping_id=? AND revision=?',
          [input.owner, input.requestKey, input.requestDigest, next.revision, JSON.stringify(next), input.nowIso, input.mappingId, input.expectedRevision])
          if (updated.changes !== 1) throw new ExchangeStoreError('REVISION_CONFLICT', 409, 'revision')
        } else {
          if (input.expectedRevision !== 0) throw new ExchangeStoreError('REVISION_CONFLICT', 409, 'revision')
          const existing = tx.get<{mapping_id: string}>(
            'SELECT mapping_id FROM ' + MAPPING_TABLE
            + ' WHERE project_id=? AND version_id=? AND direction=? AND remote_key=? AND root_key=? LIMIT 1',
            [String(input.scope.projectId), String(input.scope.versionId), input.direction, input.remoteKey, input.rootKey],
          )
          if (existing) throw new ExchangeStoreError('MAPPING_EXISTS', 409, 'mappingId')
          const mappingId = 'exm-' + randomUUID().replace(/-/g, '').slice(0, 24)
          next = input.build(null, mappingId, input.nowIso)
          tx.run('INSERT INTO ' + MAPPING_TABLE
            + '(mapping_id,owner,project_id,version_id,repo_id,direction,remote_key,root_key,revision,request_key,request_digest,body,created_at,updated_at)'
            + ' VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [
            mappingId, input.owner, String(input.scope.projectId), String(input.scope.versionId), String(input.scope.repoId),
            input.direction, input.remoteKey, input.rootKey, next.revision, input.requestKey, input.requestDigest,
            JSON.stringify(next), next.createdAt, input.nowIso,
          ])
        }

        tx.run('INSERT INTO ' + RECEIPT_TABLE + '(request_key,request_digest,mapping_id,body,created_at) VALUES(?,?,?,?,?)',
          [input.requestKey, input.requestDigest, next.mappingId, JSON.stringify(next), input.nowIso])
        return {mapping: next, replayed: false}
      })
    },
  }
}

export const createExchangeStore = createExchangeMappingStore
export type ExchangeMappingStore = ReturnType<typeof createExchangeMappingStore>
