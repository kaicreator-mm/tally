import type {Scope, TaskKey} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import type {Store} from '../../storage/store.ts'
import {ExchangeError} from './service.ts'
import {assertLeaseOwnerInTx} from '../../storage/exchange-operation.ts'

// R8.2 T05 outbox operation and reply-link persistence on the formal fenced Store.
// Lazy DDL inside write transactions only (never modifies R8.1 migrations or storage/ files);
// reads check sqlite_master and never run DDL. Remote I/O is always outside these transactions.

type StoreTx = Parameters<Parameters<Store['transact']>[1]>[0]
type BodyRow = {body: string}

export type PackageFileStored = {
  path: string
  kind: 'text'
  bytes: number
  sha256: string
  content: string
}

export type OutboxOperationRecord = {
  operationId: string
  exportId: string
  owner: string
  scope: Scope
  scopeKey: string
  packageId: string
  handoffId: string
  contextPreviewId: string | null
  commitSha: string
  treeSha: string
  repository: string
  taskKey: TaskKey | null
  state: string
  status: string
  reason?: string
  stagingKey?: string | null
  casRevision: number
  lastErrorCode: string | null
  lastErrorAt: string | null
  requestKey: string
  mappingId: string | null
  remoteKey: string | null
  rootKey: string | null
  peer: string
  lang: 'zh-CN' | 'en'
  goal: string
  title: string
  replyPath: string
  remotePackagePath: string
  sizeBytes: number
  launchText: string
  manifestJson: string
  manifestSha256: string
  approvedDigest: string
  readyJson: string
  readySha256: string
  readyWritten: boolean
  readyVerified: boolean
  packageFiles: PackageFileStored[]
  attachmentManifest: Record<string, unknown>
  sensitiveCheck: Record<string, unknown>
  summary: Record<string, unknown>
  warnings: string[]
  gaps: string[]
  reducerState: Record<string, unknown>
  readback: Record<string, unknown> | null
  receipt: Record<string, unknown> | null
  history: Array<{from: string, to: string, event: string, attempt: number}>
  createdAt: string
  updatedAt: string
}

type ReplyLinkBody = {requestDigest: string, dto: Record<string, unknown> & {round: number}}

function ensureTables(tx: StoreTx): void {
  tx.run('CREATE TABLE IF NOT EXISTS exchange_outbox_ops('
    + 'operation_id TEXT PRIMARY KEY, export_id TEXT NOT NULL UNIQUE, owner TEXT NOT NULL, scope_key TEXT NOT NULL,'
    + ' project_id TEXT NOT NULL, version_id TEXT NOT NULL, repo_id TEXT NOT NULL, ref TEXT NOT NULL,'
    + ' package_id TEXT NOT NULL, handoff_id TEXT NOT NULL, manifest_sha256 TEXT NOT NULL, state TEXT NOT NULL,'
    + ' cas_revision INTEGER NOT NULL, last_error_code TEXT, last_error_at TEXT, request_key TEXT UNIQUE,'
    + ' created_at TEXT NOT NULL, updated_at TEXT NOT NULL, body TEXT NOT NULL)', [])
  tx.run('CREATE INDEX IF NOT EXISTS exchange_outbox_ops_scope ON exchange_outbox_ops(project_id, version_id)', [])

  tx.run('CREATE TABLE IF NOT EXISTS exchange_reply_links('
    + 'link_id TEXT PRIMARY KEY, request_key TEXT NOT NULL UNIQUE, request_digest TEXT NOT NULL, owner TEXT NOT NULL,'
    + ' scope_key TEXT NOT NULL, project_id TEXT NOT NULL, version_id TEXT NOT NULL, repo_id TEXT NOT NULL, ref TEXT NOT NULL,'
    + ' operation_id TEXT NOT NULL, handoff_id TEXT NOT NULL, round INTEGER NOT NULL,'
    + ' reply_package_id TEXT, reply_sha256 TEXT NOT NULL, quality TEXT NOT NULL, created_at TEXT NOT NULL, body TEXT NOT NULL)', [])
  tx.run('CREATE INDEX IF NOT EXISTS exchange_reply_links_target ON exchange_reply_links(operation_id, handoff_id)', [])
}

function hasTable(store: Store, name: string): boolean {
  return store.select<{name: string}>("SELECT name FROM sqlite_master WHERE type='table' AND name=?", [name], 1).length > 0
}

function runTx<T>(store: Store, work: (tx: StoreTx) => T): T {
  for (let attempt = 0; attempt < 32; attempt++) {
    const out = store.transact<T>(store.snapshot().revision, work)
    if (out.kind === 'applied') return out.value
    if (out.kind === 'conflict') continue
    throw new ExchangeError(503, 'STORE_UNAVAILABLE', {retryable: true, next: 'Store 写入暂被拒绝；请在 Store 可写后重试。', actions: ['retry']})
  }
  throw new ExchangeError(409, 'CONFLICT', {reason: 'CAS_CONFLICT', next: '并发操作修改冲突，请刷新状态后重试。', actions: ['refresh-status']})
}

export function createExchangeOutboxStore(store: Store) {
  const parseOp = (r: BodyRow | undefined): OutboxOperationRecord | null => {
    if (!r) return null
    try { return JSON.parse(r.body) as OutboxOperationRecord } catch { return null }
  }

  return {
    insertDraftIfAbsent(rec: OutboxOperationRecord): {row: OutboxOperationRecord, inserted: boolean} {
      return runTx(store, tx => {
        ensureTables(tx)
        const byId = tx.get<BodyRow>('SELECT body FROM exchange_outbox_ops WHERE operation_id=? OR export_id=? OR request_key=? LIMIT 1',
          [rec.operationId, rec.exportId, rec.requestKey])
        const existing = parseOp(byId)
        if (existing) return {row: existing, inserted: false}
        tx.run('INSERT INTO exchange_outbox_ops(operation_id,export_id,owner,scope_key,project_id,version_id,repo_id,ref,package_id,handoff_id,manifest_sha256,state,cas_revision,last_error_code,last_error_at,request_key,created_at,updated_at,body)'
          + ' VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [
            rec.operationId, rec.exportId, rec.owner, rec.scopeKey, String(rec.scope.projectId), String(rec.scope.versionId),
            String(rec.scope.repoId), rec.scope.ref, rec.packageId, rec.handoffId, rec.manifestSha256, rec.state,
            rec.casRevision, rec.lastErrorCode, rec.lastErrorAt, rec.requestKey, rec.createdAt, rec.updatedAt, JSON.stringify(rec),
          ])
        return {row: rec, inserted: true}
      })
    },

    getByOperationId(operationId: string): OutboxOperationRecord | null {
      if (!hasTable(store, 'exchange_outbox_ops')) return null
      return parseOp(store.select<BodyRow>('SELECT body FROM exchange_outbox_ops WHERE operation_id=?', [operationId], 1)[0])
    },

    getByExportId(exportId: string): OutboxOperationRecord | null {
      if (!hasTable(store, 'exchange_outbox_ops')) return null
      return parseOp(store.select<BodyRow>('SELECT body FROM exchange_outbox_ops WHERE export_id=?', [exportId], 1)[0])
    },

    getByIdOrExport(id: string): OutboxOperationRecord | null {
      return this.getByOperationId(id) ?? this.getByExportId(id)
    },

    listOperations(scope: {projectId: string, versionId: string}): OutboxOperationRecord[] {
      if (!hasTable(store, 'exchange_outbox_ops')) return []
      return store.select<BodyRow>('SELECT body FROM exchange_outbox_ops WHERE project_id=? AND version_id=? ORDER BY created_at ASC LIMIT 1000',
        [scope.projectId, scope.versionId], 1000).map(r => parseOp(r)).filter((r): r is OutboxOperationRecord => r !== null)
    },

    updateCas(operationId: string, expectedCasRevision: number, mutate: (row: OutboxOperationRecord) => OutboxOperationRecord, nowIso: string, fencing?: {holder: string, fencingEpoch: number, leaseMs?: number, nowMs?: number}): OutboxOperationRecord {
      return runTx(store, tx => {
        const cur = parseOp(tx.get<BodyRow>('SELECT body FROM exchange_outbox_ops WHERE operation_id=?', [operationId]))
        if (!cur) throw new ExchangeError(404, 'NOT_FOUND', {next: '发件操作不存在或已不可用。', actions: ['refresh-status']})
        if (cur.casRevision !== expectedCasRevision) {
          throw new ExchangeError(409, 'CONFLICT', {
            reason: 'CAS_CONFLICT', path: 'revision',
            next: '操作状态已被并发更新；请查询最新 status 后重试。', actions: ['refresh-status'],
          })
        }
        if (fencing) assertLeaseOwnerInTx(tx, operationId, fencing.holder, fencing.fencingEpoch, fencing.leaseMs !== undefined ? {leaseMs: fencing.leaseMs, nowMs: fencing.nowMs ?? Date.now()} : undefined)
        const next = mutate(structuredClone(cur))
        next.casRevision = cur.casRevision + 1
        next.updatedAt = nowIso
        next.state = String(next.reducerState?.status ?? next.state)
        next.status = next.state
        tx.run('UPDATE exchange_outbox_ops SET state=?,cas_revision=?,last_error_code=?,last_error_at=?,updated_at=?,body=? WHERE operation_id=? AND cas_revision=?',
          [next.state, next.casRevision, next.lastErrorCode, next.lastErrorAt, next.updatedAt, JSON.stringify(next), operationId, expectedCasRevision])
        return next
      })
    },

    insertReplyLink(args: {
      linkId: string
      requestKey: string
      requestDigest: string
      owner: string
      scopeKey: string
      projectId: string
      versionId: string
      repoId: string
      ref: string
      operationId: string
      handoffId: string
      quality: string
      replyPackageId: string | null
      replySha256: string
      dto: Record<string, unknown>
      createdAt: string
    }): {dto: Record<string, unknown> & {round: number}, replayed: boolean, deduplicated: boolean} {
      return runTx(store, tx => {
        ensureTables(tx)
        const byReq = tx.get<BodyRow>('SELECT body FROM exchange_reply_links WHERE request_key=?', [args.requestKey])
        if (byReq) {
          const parsed = JSON.parse(byReq.body) as ReplyLinkBody
          if (parsed.requestDigest !== args.requestDigest) {
            throw new ExchangeError(409, 'CONFLICT', {
              reason: 'REQUEST_CONFLICT', path: 'requestId',
              next: '同一 requestId 已用于不同的回交关联请求；新请求请使用新的 requestId。', actions: ['new-request-id'],
            })
          }
          return {dto: parsed.dto, replayed: true, deduplicated: false}
        }

        const byContent = tx.get<BodyRow>('SELECT body FROM exchange_reply_links WHERE operation_id=? AND reply_sha256=? LIMIT 1',
          [args.operationId, args.replySha256])
        if (byContent) {
          const parsed = JSON.parse(byContent.body) as ReplyLinkBody
          return {dto: parsed.dto, replayed: false, deduplicated: true}
        }

        if (args.replyPackageId) {
          const byPkg = tx.get<BodyRow & {reply_sha256: string}>('SELECT body,reply_sha256 FROM exchange_reply_links WHERE project_id=? AND reply_package_id=? LIMIT 1',
            [args.projectId, args.replyPackageId])
          if (byPkg) {
            const parsed = JSON.parse(byPkg.body) as ReplyLinkBody
            const priorOp = String(parsed.dto.operationId ?? '')
            const priorHandoff = String(parsed.dto.handoffId ?? '')
            if (String(byPkg.reply_sha256) !== args.replySha256) {
              throw new ExchangeError(409, 'CONFLICT', {
                reason: 'REPLY_PACKAGE_DIGEST_CONFLICT',
                next: '相同 replyPackageId 已关联过不同摘要的内容；保留原回执不覆盖，请核对来源包。', actions: ['inspect-conflict'],
              })
            }
            if ((priorOp && priorOp !== args.operationId) || (priorHandoff && args.dto.handoffId !== undefined && String(args.dto.handoffId) !== priorHandoff)) {
              throw new ExchangeError(409, 'CONFLICT', {
                reason: 'REPLY_LINK_CONFLICT',
                next: '该 replyPackageId 已关联到其他交接；如需重新关联请先核对原关联记录。', actions: ['inspect-conflict'],
              })
            }
          }
        }

        const maxRow = tx.get<{m: number | null}>('SELECT max(round) AS m FROM exchange_reply_links WHERE operation_id=?', [args.operationId])
        const round = Number(maxRow?.m ?? 0) + 1
        const dto = {...args.dto, round, replyRound: round}
        const body: ReplyLinkBody = {requestDigest: args.requestDigest, dto: dto as ReplyLinkBody['dto']}
        tx.run('INSERT INTO exchange_reply_links(link_id,request_key,request_digest,owner,scope_key,project_id,version_id,repo_id,ref,operation_id,handoff_id,round,reply_package_id,reply_sha256,quality,created_at,body)'
          + ' VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [
            args.linkId, args.requestKey, args.requestDigest, args.owner, args.scopeKey,
            args.projectId, args.versionId, args.repoId, args.ref, args.operationId,
            args.handoffId, round, args.replyPackageId, args.replySha256, args.quality, args.createdAt, JSON.stringify(body),
          ])
        return {dto, replayed: false, deduplicated: false}
      })
    },

    listReplyLinks(filter: {projectId: string, versionId: string, operationId?: string, handoffId?: string}): Array<Record<string, unknown>> {
      if (!hasTable(store, 'exchange_reply_links')) return []
      const where = ['project_id=?', 'version_id=?']
      const params: Array<string | number> = [filter.projectId, filter.versionId]
      if (filter.operationId !== undefined) { where.push('operation_id=?'); params.push(filter.operationId) }
      if (filter.handoffId !== undefined) { where.push('handoff_id=?'); params.push(filter.handoffId) }
      const rows = store.select<BodyRow>('SELECT body FROM exchange_reply_links WHERE ' + where.join(' AND ') + ' ORDER BY round ASC, created_at ASC LIMIT 2000', params, 2000)
      const out: Array<Record<string, unknown>> = []
      for (const r of rows) {
        try { out.push((JSON.parse(r.body) as ReplyLinkBody).dto) } catch { /* skip corrupt */ }
      }
      out.sort((a, b) => Number(a.round ?? 0) - Number(b.round ?? 0))
      return out
    },
  }
}

export type ExchangeOutboxStore = ReturnType<typeof createExchangeOutboxStore>
