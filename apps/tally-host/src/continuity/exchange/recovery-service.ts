import {createHash, randomUUID} from 'node:crypto'

import {Refusal, asId} from '../../ports/index.ts'
import type {Id, Context, Projects, Repositories} from '../../ports/index.ts'
import type {SessionService} from '../../session/index.ts'
import type {Store} from '../../storage/store.ts'
import {createExchangeMappingStore} from '../../storage/exchange.ts'
import {createExchangeOperationStore} from '../../storage/exchange-operation.ts'
import type {ApprovedRcloneRoot} from '../../adapters/rclone/index.ts'
import {parseAnchor, parseScope} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import type {Anchor, Coverage, Scope} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  buildDedupeKey, buildEffectDedupeKey, decideRevokeUnsent,
} from '../../../../../packages/tally-engineering-business/src/continuity/recovery.ts'
import {ExchangeError} from './service.ts'
import {createContinuityStore, ContinuityStoreError, scopeKeyOf} from '../store.ts'
import type {ApplyCommitArgs} from '../store.ts'
import {createExchangeOutboxStore} from './outbox-store.ts'
import type {OutboxOperationRecord} from './outbox-store.ts'
import type {OutboxRclonePort, ExchangeOutboxService} from './outbox-service.ts'
import type {ExchangeInboxService} from './inbox-service.ts'
import type {ExchangeContextService} from './context-service.ts'

// R8.2 T07 cross-instance idempotency, snapshot commit/rollback receipt replay, owner-scoped operation
// recovery/revoke, poll-stop and guarded reply association. All Store writes are short synchronous tx;
// network I/O never runs inside a Store transaction. Remote files are never deleted.

export type ExchangeRecoveryPorts = {
  store: Store
  projects: Pick<Projects, 'find' | 'versions' | 'access'>
  repositories?: Pick<Repositories, 'find'> | undefined
  sessions?: Pick<SessionService, 'live' | 'writer'> | undefined | null
  adapter: OutboxRclonePort
  roots?: readonly ApprovedRcloneRoot[] | undefined
  outboxService: ExchangeOutboxService
  inboxService?: ExchangeInboxService | undefined
  contextService?: ExchangeContextService | undefined
  nowMs?: (() => number) | undefined
  clock?: (() => string) | undefined
  faults?: {beforeCommit?: (kind: string) => void, afterCommit?: (kind: string) => void} | undefined
}

export type ExchangeRecoveryOptions = {
  origin?: string | undefined
  trustedOrigins?: readonly string[] | undefined
  enabled?: boolean | undefined
}

type ExtraOpts = {signal?: AbortSignal | undefined}

const sha256Hex = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex')
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const SECRET_SUBSTR = /(?:bearer\s|gh[pousr]_[A-Za-z0-9]{10,}|github_pat_|\bsk-[A-Za-z0-9]{12,}|token=|password=|-----BEGIN [A-Z ]*PRIVATE KEY)/i

function canonicalize(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonicalize)
  if (v !== null && typeof v === 'object') {
    const rec = v as Record<string, unknown>, out: Record<string, unknown> = {}
    for (const k of Object.keys(rec).sort()) if (rec[k] !== undefined) out[k] = canonicalize(rec[k])
    return out
  }
  return v === undefined ? null : v
}
const canonicalJson = (v: unknown) => JSON.stringify(canonicalize(v))

function invalidInput(path?: string): ExchangeError {
  return new ExchangeError(400, 'INVALID_INPUT', {
    ...(path && path !== '$' ? {path} : {}),
    next: '仅传白名单字段（projectId/versionId/repoId/ref、operationId、action、requestId、expectedRevision、targetRevision、marker、stagingId 等），不要传本地路径或命令。',
    actions: ['fix-request-fields'],
  })
}

function checkBody(input: unknown, allowed: readonly string[], required: readonly string[] = []): Record<string, unknown> {
  if (!isObj(input)) throw invalidInput('$')
  for (const k of Object.keys(input)) if (!allowed.includes(k)) throw invalidInput(k)
  for (const k of required) if (!Object.hasOwn(input, k)) throw invalidInput(k)
  return input
}

function strField(v: unknown, path: string, max = 4096): string {
  if (typeof v !== 'string' || v.trim() === '' || v.length > max || /[\x00-\x1f\x7f]/.test(v) || SECRET_SUBSTR.test(v)) throw invalidInput(path)
  return v
}

function refName(v: unknown, path = 'ref'): string {
  let s = strField(v, path, 255).trim()
  if (s.startsWith('refs/heads/')) s = s.slice(11)
  if (s.length === 0 || s.startsWith('/') || s.endsWith('/') || s.includes('..') || s.includes('://') || /[\s?#\[\]\\]/.test(s)) throw invalidInput(path)
  return s
}

function nonNegInt(v: unknown, path: string): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw invalidInput(path)
  return v
}

const COMMIT_KEYS = [
  'projectId', 'versionId', 'repoId', 'ref', 'requestId', 'expectedRevision', 'marker',
  'anchor', 'coverage', 'tasks', 'activeHandoffs', 'observations', 'evidence', 'decisions',
  'suggestions', 'pendingDecisions', 'watermarks',
] as const

const ROLLBACK_KEYS = ['projectId', 'versionId', 'repoId', 'ref', 'targetRevision', 'expectedRevision', 'requestId'] as const

const RECOVER_OP_KEYS = ['projectId', 'versionId', 'repoId', 'ref', 'operationId', 'exportId', 'mappingId', 'action', 'reason', 'requestId'] as const

const REPLY_KEYS = [
  'projectId', 'versionId', 'repoId', 'ref', 'requestId', 'stagingId', 'stagingIds',
  'operationId', 'outboxOperationId', 'exportId', 'handoffId', 'replyTo', 'sourceCommit',
  'partial', 'notes', 'rejectStaleBaseline',
] as const

const RECOVER_ACTIONS = ['restart-resume', 'resume', 'retry', 'inspect', 'cancel', 'revoke-unsent', 'stop-poll'] as const

export function createExchangeRecoveryService(ports: ExchangeRecoveryPorts, options: ExchangeRecoveryOptions = {}) {
  const outboxStore = createExchangeOutboxStore(ports.store)
  const opStore = createExchangeOperationStore(ports.store)
  const mappingStore = createExchangeMappingStore(ports.store)
  const cs = createContinuityStore(ports.store)
  const nowIso = () => {
    const raw = ports.clock ? ports.clock() : new Date().toISOString()
    return Number.isNaN(Date.parse(raw)) ? new Date().toISOString() : new Date(raw).toISOString()
  }

  function requireEnabled(): void {
    if (options.enabled === false) throw new ExchangeError(503, 'EXCHANGE_DISABLED', {next: 'Exchange 恢复功能已停用；既有 R8.1 交接仍可用。'})
  }

  function originTrusted(ctx: Context, write: boolean): boolean {
    const trusted = [options.origin, ...(options.trustedOrigins ?? [])].filter((x): x is string => typeof x === 'string' && x.length > 0)
    if (!trusted.length) return true
    const sent = ctx.request?.origin
    if (sent === undefined) return !write
    return trusted.includes(sent)
  }

  async function subjectOf(ctx: Context, mode: 'read' | 'write'): Promise<Id> {
    if (ports.sessions) {
      const held = mode === 'write' ? await ports.sessions.writer(ctx) : await ports.sessions.live(ctx)
      const id = asId(held?.account?.accountId)
      if (!id) throw new Refusal(401, 'SESSION_REQUIRED', {actions: ['login' as Id]})
      return id
    }
    const id = asId(ctx.actor)
    if (!id) throw new Refusal(401, 'SESSION_REQUIRED', {actions: ['login' as Id]})
    return id
  }

  async function authorizeProject(actor: Id, projectId: string, versionId: string, repoId?: string, needWrite = false) {
    const project = await ports.projects.find(projectId as Id)
    if (!project) throw new ExchangeError(404, 'NOT_FOUND', {next: '项目不存在或当前主体无权限。'})
    const access = await ports.projects.access(projectId as Id, actor)
    if (access === null || access === undefined) throw new ExchangeError(404, 'NOT_FOUND', {next: '当前主体无该项目访问权限。'})
    if (needWrite && access !== 'write') {
      throw new ExchangeError(403, 'FORBIDDEN', {reason: 'PROJECT_WRITE_GRANT_REQUIRED', next: '该操作需要项目写权限（read 授权不可写快照或执行恢复/撤销）。'})
    }
    const versions = await ports.projects.versions(projectId as Id)
    if (!versions.some(v => String(v.versionId) === versionId)) {
      throw new ExchangeError(422, 'VERSION_UNKNOWN', {path: 'versionId', next: '选择属于该项目下的版本。'})
    }
    const bindingRepo = project.binding?.repoId ? String(project.binding.repoId) : ''
    if (bindingRepo && repoId !== undefined && bindingRepo !== repoId) {
      throw new ExchangeError(409, 'OUT_OF_SCOPE', {reason: 'REPOSITORY_OUT_OF_SCOPE', path: 'repoId', next: '仅可使用项目绑定的仓库。'})
    }
    return {project, access, repoId: repoId ?? bindingRepo, bindingRevision: Number(project.binding?.revision ?? 0)}
  }

  function scopeFromParts(projectId: string, versionId: string, repoId: string, ref: string): Scope {
    const p = parseScope({projectId, versionId, repoId, ref})
    if (!p.ok) throw invalidInput('scope')
    return p.value
  }

  function mapContinuityError(e: unknown): never {
    if (e instanceof ContinuityStoreError) {
      if (e.code === 'TARGET_REVISION_NOT_FOUND') {
        throw new ExchangeError(404, 'NOT_FOUND', {reason: e.code, path: 'targetRevision', next: '目标历史 Snapshot 在当前项目/版本/仓库/ref 作用域内不存在。'})
      }
      if (e.status === 409 || e.code === 'REVISION_CONFLICT' || e.code === 'REQUEST_CONFLICT') {
        throw new ExchangeError(409, 'CONFLICT', {reason: e.code, ...(e.path ? {path: e.path} : {}), next: '快照并发 CAS 或请求摘要冲突；已保留原回执与当前指针，请刷新状态后使用新 requestId 重试。'})
      }
      if (e.code.startsWith('INVALID_SNAPSHOT')) {
        throw new ExchangeError(422, 'INVALID_INPUT', {reason: 'INVALID_SNAPSHOT', next: 'Snapshot 内容不符合契约校验，未写入任何行。'})
      }
      throw new ExchangeError(e.status, e.status >= 500 ? 'INTERNAL' : 'CONFLICT', {reason: e.code, next: '连续性存储未提交本次写入。'})
    }
    throw e
  }

  async function loadOwnedOperation(
    actor: Id,
    o: Record<string, unknown>,
    needWrite: boolean,
  ): Promise<OutboxOperationRecord> {
    const projectId = strField(o.projectId, 'projectId', 128), versionId = strField(o.versionId, 'versionId', 128)
    const repoId = o.repoId !== undefined ? strField(o.repoId, 'repoId', 128) : undefined
    const ref = o.ref !== undefined ? refName(o.ref) : undefined
    const idRaw = o.operationId ?? o.exportId
    if (idRaw === undefined) throw invalidInput('operationId')
    const row = outboxStore.getByIdOrExport(strField(idRaw, 'operationId', 128))
    if (!row || String(row.scope.projectId) !== projectId || String(row.scope.versionId) !== versionId
      || (repoId !== undefined && String(row.scope.repoId) !== repoId)
      || (ref !== undefined && row.scope.ref !== ref)
      || String(row.owner) !== String(actor)) {
      throw new ExchangeError(404, 'NOT_FOUND', {next: '操作不存在、跨作用域或不属于当前主体；未做任何修改。'})
    }
    await authorizeProject(actor, projectId, versionId, String(row.scope.repoId), needWrite)
    return row
  }

  function dedupeKeyForRow(row: OutboxOperationRecord): string {
    return buildDedupeKey({
      subject: String(row.owner), projectId: String(row.scope.projectId), versionId: String(row.scope.versionId),
      repoId: String(row.scope.repoId), ref: row.scope.ref, mappingVersion: String(row.mappingId ?? 'unmapped'),
      direction: 'outbox', peer: row.peer || 'gemini', packageId: row.packageId, manifestSha256: row.manifestSha256,
    })
  }

  function effectSummary(operationId: string) {
    const agg = opStore.effectCounts(operationId)
    return {effectRunCount: agg.total, byType: agg.byType, byOutcome: agg.byOutcome}
  }

  async function remotePackageStats(row: OutboxOperationRecord): Promise<{fileCount: number, readyPresent: boolean}> {
    let remoteKey = row.remoteKey, rootKey = row.rootKey
    if (!remoteKey || !rootKey) {
      const maps = mappingStore.list({projectId: String(row.scope.projectId)})
      const m = maps.find(x => x.direction === 'outbox' && (row.mappingId ? x.mappingId === row.mappingId : true))
      if (m) { remoteKey = m.remoteKey; rootKey = m.rootKey }
    }
    if (!remoteKey || !rootKey) {
      throw new ExchangeError(422, 'UNCONFIGURED', {reason: 'OUTBOX_MAPPING_REQUIRED', next: '缺少 outbox 映射，无法安全确认远端为空，未执行撤销。'})
    }
    const pkgDir = row.remotePackagePath
    try {
      const l = await ports.adapter.list({remoteKey, rootKey, relativePath: pkgDir}) as {entries?: Array<{name: string, type: string}>} | null
      const entries = Array.isArray(l?.entries) ? l!.entries : []
      let fileCount = entries.filter(e => String(e.type) === 'file').length
      const readyPresent = entries.some(e => String(e.type) === 'file' && String(e.name) === 'READY.json')
      const subDirs = entries.filter(e => String(e.type) === 'dir').slice(0, 16)
      for (const d of subDirs) {
        try {
          const sl = await ports.adapter.list({remoteKey, rootKey, relativePath: pkgDir + '/' + String(d.name)}) as {entries?: Array<{name: string, type: string}>} | null
          fileCount += (sl?.entries ?? []).filter(e => String(e.type) === 'file').length
        } catch (e) {
          if (e && typeof e === 'object' && (e as {code?: string}).code === 'NOT_FOUND') continue
          throw e
        }
      }
      return {fileCount, readyPresent}
    } catch (e) {
      if (e && typeof e === 'object' && (e as {code?: string}).code === 'NOT_FOUND') return {fileCount: 0, readyPresent: false}
      if (e instanceof ExchangeError) throw e
      throw new ExchangeError(503, 'UNKNOWN_REMOTE', {reason: 'REVOKE_REMOTE_INSPECT_FAILED', retryable: true, next: '撤销未发送前必须查证远端为空；当前无法确认远端为空，未撤销、未改动远端。'})
    }
  }

  async function stopPollingImpl(ctx: Context, input: unknown): Promise<Record<string, unknown>> {
    requireEnabled()
    if (!originTrusted(ctx, true)) throw new ExchangeError(403, 'ORIGIN_REFUSED', {next: '请从 Host 同源页面发起请求。'})
    const o = checkBody(input, ['projectId', 'versionId', 'repoId', 'ref', 'mappingId'], ['projectId', 'versionId'])
    const projectId = strField(o.projectId, 'projectId', 128), versionId = strField(o.versionId, 'versionId', 128)
    const actor = await subjectOf(ctx, 'write')
    await authorizeProject(actor, projectId, versionId, o.repoId !== undefined ? strField(o.repoId, 'repoId', 128) : undefined, false)
    const inbox = ports.inboxService
    let st: Record<string, unknown> | null = null
    if (inbox) {
      if (o.mappingId !== undefined) {
        const mappingId = strField(o.mappingId, 'mappingId', 128)
        st = await inbox.pollControl(ctx, {
          projectId, versionId, mappingId, action: 'stop',
          ...(o.repoId !== undefined ? {repoId: strField(o.repoId, 'repoId', 128)} : {}),
          ...(o.ref !== undefined ? {ref: refName(o.ref)} : {}),
        }) as Record<string, unknown>
      } else {
        inbox.stopPolling()
        st = {enabled: false}
      }
    }
    return {
      stopped: true, enabled: st?.enabled === true, status: st ?? {enabled: false},
      next: '已停止对应轮询计时器并中止进行中的扫描；被中止的扫描不会提交基线或水位。',
    }
  }

  async function doRevokeUnsent(rowInput: OutboxOperationRecord): Promise<Record<string, unknown>> {
    const rowNow = outboxStore.getByOperationId(rowInput.operationId) ?? rowInput
    const stats = await remotePackageStats(rowNow)
    const decision = decideRevokeUnsent({localState: rowNow.state, remoteFileCount: stats.fileCount, remoteReadyPresent: stats.readyPresent})
    if (!decision.allowed) {
      throw new ExchangeError(409, 'CONFLICT', {reason: decision.code, next: '远端已写入本包文件，不能按“未发送”撤销；远端文件保持原样（撤销从不删除远端）。', actions: ['refresh-status']})
    }
    if (decision.targetState === 'CANCELLED' || rowNow.state === 'REVOKED') {
      return {
        ok: true, revoked: rowNow.state === 'REVOKED', state: rowNow.state, status: rowNow.state,
        alreadyRevoked: rowNow.state === 'REVOKED', remoteDeleted: false, remoteFileCount: stats.fileCount, casRevision: rowNow.casRevision,
      }
    }
    const updated = outboxStore.updateCas(rowNow.operationId, rowNow.casRevision, r => ({
      ...r, state: 'REVOKED', status: 'REVOKED', readyVerified: false, lastErrorCode: 'REVOKED_UNSENT', lastErrorAt: nowIso(),
      reducerState: {...r.reducerState, status: 'REVOKED', pending: null, pendingEffect: null},
    }), nowIso())
    return {
      ok: true, revoked: true, state: 'REVOKED', status: 'REVOKED', alreadyRevoked: false,
      remoteDeleted: false, remoteFileCount: stats.fileCount, casRevision: updated.casRevision,
      next: '已确认远端无本包文件并标记 REVOKED；远端未写入也未删除任何文件，后续 send 将被拒绝。',
    }
  }

  return {
    async commitSnapshot(ctx: Context, input: unknown): Promise<Record<string, unknown>> {
      requireEnabled()
      if (!originTrusted(ctx, true)) throw new ExchangeError(403, 'ORIGIN_REFUSED', {next: '请从 Host 同源页面发起请求。'})
      const actor = await subjectOf(ctx, 'write')
      const o = checkBody(input, COMMIT_KEYS, ['projectId', 'versionId', 'repoId', 'ref', 'requestId', 'expectedRevision'])
      const projectId = strField(o.projectId, 'projectId', 128), versionId = strField(o.versionId, 'versionId', 128)
      const repoId = strField(o.repoId, 'repoId', 128), ref = refName(o.ref)
      const requestId = strField(o.requestId, 'requestId', 128)
      const expectedRevision = nonNegInt(o.expectedRevision, 'expectedRevision')
      const marker = o.marker === undefined ? '' : (typeof o.marker === 'string' && o.marker.length <= 4096 ? o.marker : (() => { throw invalidInput('marker') })())
      const scope = scopeFromParts(projectId, versionId, repoId, ref)
      const {bindingRevision} = await authorizeProject(actor, projectId, versionId, repoId, true)

      const requestKey = JSON.stringify([String(actor), projectId, versionId, requestId])
      const requestDigest = sha256Hex(canonicalJson({
        v: 1, kind: 'apply', actor: String(actor), projectId, versionId, repoId, ref, requestId,
        expectedRevision, marker, anchor: o.anchor ?? null, coverage: o.coverage ?? null,
        tasks: o.tasks ?? null, decisions: o.decisions ?? null,
      }))
      const sKey = scopeKeyOf(scope)
      const receiptReply = (snap: {revision: number, previousRevision: number | null, anchor: unknown}, replayed: boolean) => ({
        schemaVersion: 1, ok: true, replayed, businessCommitDelta: replayed ? 0 : 1,
        revision: snap.revision, snapshotRevision: snap.revision, previousRevision: snap.previousRevision,
        snapshot: snap, requestId, requestKey,
        dedupeKey: buildDedupeKey({
          subject: String(actor), projectId, versionId, repoId, ref, mappingVersion: String(bindingRevision),
          direction: 'outbox', peer: 'gemini', packageId: 'snapshot', manifestSha256: requestDigest,
        }),
        attemptsCreated: 0, dispatched: 0, scopeKey: sKey,
      })

      const prior = cs.getReceipt(requestKey)
      if (prior) {
        if (prior.requestDigest !== requestDigest) {
          throw new ExchangeError(409, 'CONFLICT', {reason: 'REQUEST_CONFLICT', path: 'requestId', next: '同一 requestId 已用于不同提交内容；原回执保留，请使用新 requestId。'})
        }
        return receiptReply(prior.snapshot, true)
      }

      let anchor: Anchor
      if (o.anchor !== undefined) {
        const pa = parseAnchor(o.anchor)
        if (!pa.ok) throw new ExchangeError(422, 'INVALID_INPUT', {path: 'anchor', next: 'anchor 字段不符合契约。'})
        anchor = pa.value
      } else {
        const pa = parseAnchor({
          baseSha: null, headSha: sha256Hex('anchor-head:' + requestDigest), treeSha: sha256Hex('anchor-tree:' + requestDigest),
          observedAt: nowIso(), bindingRevision, planDigest: sha256Hex('anchor-plan:' + requestDigest), revision: expectedRevision,
        })
        if (!pa.ok) throw new ExchangeError(422, 'INVALID_INPUT', {path: 'anchor', next: '生成的默认 anchor 未通过校验。'})
        anchor = pa.value
      }
      const defaultCoverage: Coverage = {status: 'partial', truncated: false, invisible: [], deleted: [], drafts: [], gaps: ['T07_UNVERIFIED_CANDIDATE_SNAPSHOT' as Id]}
      const arr = (k: string): readonly unknown[] => (o[k] === undefined ? [] : (Array.isArray(o[k]) ? (o[k] as unknown[]) : (() => { throw invalidInput(k) })()))
      void marker

      let committed: {snapshot: Parameters<typeof receiptReply>[0], replayed: boolean}
      try {
        ports.faults?.beforeCommit?.('apply')
        committed = cs.applyCommit({
          scopeKey: sKey, scope, bindingRevision, requestKey, requestDigest, actor: String(actor), requestId,
          expectedRevision, nowIso: nowIso(), anchor, coverage: (o.coverage ?? defaultCoverage) as Coverage,
          tasks: arr('tasks') as ApplyCommitArgs['tasks'], activeHandoffs: arr('activeHandoffs') as ApplyCommitArgs['activeHandoffs'], leaseRefs: [],
          pendingDecisions: arr('pendingDecisions') as ApplyCommitArgs['pendingDecisions'], suggestions: arr('suggestions') as ApplyCommitArgs['suggestions'],
          observations: arr('observations') as ApplyCommitArgs['observations'], evidence: arr('evidence') as ApplyCommitArgs['evidence'],
          decisions: arr('decisions') as ApplyCommitArgs['decisions'], watermarks: arr('watermarks') as ApplyCommitArgs['watermarks'],
        })
      } catch (e) { mapContinuityError(e) }
      if (!committed!.replayed) ports.faults?.afterCommit?.('apply')
      return receiptReply(committed!.snapshot, committed!.replayed)
    },

    async rollbackSnapshot(ctx: Context, input: unknown): Promise<Record<string, unknown>> {
      requireEnabled()
      if (!originTrusted(ctx, true)) throw new ExchangeError(403, 'ORIGIN_REFUSED', {next: '请从 Host 同源页面发起请求。'})
      const actor = await subjectOf(ctx, 'write')
      const o = checkBody(input, ROLLBACK_KEYS, ['projectId', 'versionId', 'targetRevision', 'expectedRevision', 'requestId'])
      const projectId = strField(o.projectId, 'projectId', 128), versionId = strField(o.versionId, 'versionId', 128)
      const requestId = strField(o.requestId, 'requestId', 128)
      const targetRevision = nonNegInt(o.targetRevision, 'targetRevision')
      if (targetRevision < 1) throw invalidInput('targetRevision')
      const expectedRevision = nonNegInt(o.expectedRevision, 'expectedRevision')
      const {project, repoId, bindingRevision} = await authorizeProject(actor, projectId, versionId, o.repoId !== undefined ? strField(o.repoId, 'repoId', 128) : undefined, true)
      const bindingRef = project.binding?.rootRef ? String(project.binding.rootRef).replace(/^refs\/heads\//, '') : 'main'
      const ref = o.ref !== undefined ? refName(o.ref) : refName(bindingRef)
      const scope = scopeFromParts(projectId, versionId, repoId, ref)
      const requestKey = JSON.stringify([String(actor), projectId, versionId, requestId])
      const requestDigest = sha256Hex(canonicalJson({v: 1, kind: 'restore', actor: String(actor), projectId, versionId, repoId, ref, requestId, expectedRevision, targetRevision}))
      const sKey = scopeKeyOf(scope)
      const reply = (snap: {revision: number, previousRevision: number | null}, replayed: boolean) => ({
        schemaVersion: 1, ok: true, replayed, revision: snap.revision, snapshotRevision: snap.revision,
        previousRevision: snap.previousRevision, targetRevision, snapshot: snap, requestId, requestKey,
        historyPreserved: true, remoteDeleted: false, remoteModified: false, attemptsCreated: 0, dispatched: 0,
      })
      const prior = cs.getReceipt(requestKey)
      if (prior) {
        if (prior.requestDigest !== requestDigest) {
          throw new ExchangeError(409, 'CONFLICT', {reason: 'REQUEST_CONFLICT', path: 'requestId', next: '同一 requestId 已用于不同回滚请求；原回执保留。'})
        }
        return reply(prior.snapshot, true)
      }
      let committed: {snapshot: Parameters<typeof reply>[0], replayed: boolean}
      try {
        ports.faults?.beforeCommit?.('restore')
        committed = cs.restoreCommit({
          scopeKey: sKey, scope, bindingRevision, requestKey, requestDigest, actor: String(actor), requestId,
          expectedRevision, targetRevision, nowIso: nowIso(), leaseRefs: [],
        })
      } catch (e) { mapContinuityError(e) }
      if (!committed!.replayed) ports.faults?.afterCommit?.('restore')
      return reply(committed!.snapshot, committed!.replayed)
    },

    async recoverOperation(ctx: Context, input: unknown, extra: ExtraOpts = {}): Promise<Record<string, unknown>> {
      requireEnabled()
      if (!originTrusted(ctx, true)) throw new ExchangeError(403, 'ORIGIN_REFUSED', {next: '请从 Host 同源页面发起请求。'})
      const o = checkBody(input, RECOVER_OP_KEYS, ['projectId', 'versionId', 'action'])
      const actionRaw = strField(o.action, 'action', 32)
      if (!(RECOVER_ACTIONS as readonly string[]).includes(actionRaw)) throw invalidInput('action')
      const action = actionRaw as (typeof RECOVER_ACTIONS)[number]
      if (action === 'stop-poll') {
        return stopPollingImpl(ctx, {
          projectId: o.projectId, versionId: o.versionId,
          ...(o.mappingId !== undefined ? {mappingId: o.mappingId} : {}),
          ...(o.repoId !== undefined ? {repoId: o.repoId} : {}),
          ...(o.ref !== undefined ? {ref: o.ref} : {}),
        })
      }
      const actor = await subjectOf(ctx, 'write')
      const row = await loadOwnedOperation(actor, o, true)
      const projectId = String(row.scope.projectId), versionId = String(row.scope.versionId)
      const dedupeKey = dedupeKeyForRow(row)
      if (action === 'revoke-unsent') {
        const res = await doRevokeUnsent(row)
        return {...res, dedupeKey, effectCounts: effectSummary(row.operationId)}
      }
      const mappedAction = action === 'restart-resume' || action === 'resume' ? 'restart-resume' : action
      const intentDedupeKey = 'recover-intent:' + dedupeKey + ':' + mappedAction
      const rec = opStore.recordIntent({
        intentId: 'in-' + sha256Hex(intentDedupeKey).slice(0, 32), dedupeKey: intentDedupeKey,
        requestDigest: sha256Hex(canonicalJson({intentDedupeKey, manifestSha256: row.manifestSha256})),
        operationId: row.operationId, owner: String(actor), scopeKey: row.scopeKey, projectId, versionId,
        kind: 'recover-' + mappedAction, nowIso: nowIso(), body: {action: mappedAction},
      })
      const intentId = String(rec.record.intentId ?? rec.record['intentId'])
      opStore.updateIntentStatus(intentId, 'RUNNING', nowIso(), undefined, true)
      try {
        const res = await ports.outboxService.recover(ctx, {
          projectId, versionId, repoId: String(row.scope.repoId), ref: row.scope.ref,
          operationId: row.operationId, action: mappedAction,
        }, extra)
        opStore.appendEffectRun({
          effectRunId: 'er-' + randomUUID(), operationId: row.operationId, effectId: intentId,
          effectType: 'recover-' + mappedAction, outcome: String(res.state ?? 'UNKNOWN'), nowIso: nowIso(),
        })
        opStore.updateIntentStatus(intentId, res.state === 'UNKNOWN_REMOTE' ? 'UNKNOWN_REMOTE' : 'SUCCEEDED', nowIso(), {lastState: res.state ?? null})
        return {...res, dedupeKey, effectCounts: effectSummary(row.operationId)}
      } catch (e) {
        opStore.updateIntentStatus(intentId, 'FAILED', nowIso(), {error: e instanceof Error ? e.name : 'Error'})
        throw e
      }
    },

    async revokeUnsent(ctx: Context, input: unknown): Promise<Record<string, unknown>> {
      requireEnabled()
      if (!originTrusted(ctx, true)) throw new ExchangeError(403, 'ORIGIN_REFUSED', {next: '请从 Host 同源页面发起请求。'})
      const o = checkBody(input, ['projectId', 'versionId', 'repoId', 'ref', 'operationId', 'exportId', 'reason'], ['projectId', 'versionId'])
      if (o.reason !== undefined) strField(o.reason, 'reason', 512)
      const actor = await subjectOf(ctx, 'write')
      const row = await loadOwnedOperation(actor, o, true)
      const res = await doRevokeUnsent(row)
      return {...res, dedupeKey: dedupeKeyForRow(row), effectCounts: effectSummary(row.operationId)}
    },

    async stopPolling(ctx: Context, input: unknown): Promise<Record<string, unknown>> {
      return stopPollingImpl(ctx, input)
    },

    async getOperationState(ctx: Context, query: unknown): Promise<Record<string, unknown>> {
      requireEnabled()
      if (!originTrusted(ctx, false)) throw new ExchangeError(403, 'ORIGIN_REFUSED', {next: '请从 Host 同源页面访问。'})
      const o = checkBody(query, ['projectId', 'versionId', 'repoId', 'ref', 'operationId', 'exportId'], ['projectId', 'versionId'])
      const actor = await subjectOf(ctx, 'read')
      const row = await loadOwnedOperation(actor, o, false)
      return {
        schemaVersion: 1, operationId: row.operationId, exportId: row.exportId, packageId: row.packageId,
        handoffId: row.handoffId, state: row.state, status: row.state, casRevision: row.casRevision,
        manifestSha256: row.manifestSha256, readyVerified: row.readyVerified, dedupeKey: dedupeKeyForRow(row),
        effectCounts: effectSummary(row.operationId), storeRevision: ports.store.snapshot().revision,
      }
    },

    async associateReplyGuarded(ctx: Context, input: unknown, extra: ExtraOpts = {}): Promise<Record<string, unknown>> {
      requireEnabled()
      if (!originTrusted(ctx, true)) throw new ExchangeError(403, 'ORIGIN_REFUSED', {next: '请从 Host 同源页面发起请求。'})
      const o = checkBody(input, REPLY_KEYS, ['projectId', 'versionId', 'requestId'])
      if (o.rejectStaleBaseline !== undefined && typeof o.rejectStaleBaseline !== 'boolean') throw invalidInput('rejectStaleBaseline')
      const actor = await subjectOf(ctx, 'write')
      const projectId = strField(o.projectId, 'projectId', 128), versionId = strField(o.versionId, 'versionId', 128)
      const all = outboxStore.listOperations({projectId, versionId})
      const opIdIn = o.operationId ?? o.outboxOperationId
      let target: OutboxOperationRecord | undefined
      if (opIdIn !== undefined) target = all.find(r => r.operationId === String(opIdIn))
      else if (o.exportId !== undefined) target = all.find(r => r.exportId === String(o.exportId))
      else if (o.handoffId !== undefined) {
        const matches = all.filter(r => r.handoffId === String(o.handoffId) && r.owner === String(actor))
        target = matches[matches.length - 1] ?? all.find(r => r.handoffId === String(o.handoffId))
      }
      if (target && (target.state === 'REVOKED' || target.state === 'CANCELLED')) {
        throw new ExchangeError(409, 'CONFLICT', {reason: 'TARGET_REVOKED_OR_CANCELLED', next: '目标交接已撤销或取消，拒绝关联回复且未写入关联记录。'})
      }
      if (o.rejectStaleBaseline === true && o.sourceCommit !== undefined) {
        const sc = strField(o.sourceCommit, 'sourceCommit', 64).toLowerCase()
        if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sc)) throw invalidInput('sourceCommit')
        if (target && target.commitSha && target.commitSha.toLowerCase() !== sc) {
          throw new ExchangeError(409, 'CONFLICT', {reason: 'REPLY_BASELINE_STALE_REJECTED', path: 'sourceCommit', next: '回复来源 commit 与目标包基线不一致（rejectStaleBaseline=true），已拒绝且未写入关联记录。'})
        }
      }
      const rest: Record<string, unknown> = {}
      for (const k of Object.keys(o)) if (k !== 'rejectStaleBaseline') rest[k] = o[k]
      const res = await ports.outboxService.associateReply(ctx, rest, extra)
      return {
        ...res,
        dedupeKey: buildEffectDedupeKey('reply-assoc:' + JSON.stringify([projectId, versionId, String(rest.handoffId ?? rest.operationId ?? '')]), 'associate', Number(res.round ?? 0)),
      }
    },
  }
}

export type ExchangeRecoveryService = ReturnType<typeof createExchangeRecoveryService>
