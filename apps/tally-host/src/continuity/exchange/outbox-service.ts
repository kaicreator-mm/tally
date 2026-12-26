import {createHash, randomUUID} from 'node:crypto'
import {readFileSync, writeFileSync, mkdirSync, readdirSync, lstatSync, statSync} from 'node:fs'
import {dirname, join, relative, sep, basename} from 'node:path'

import {Refusal, asId} from '../../ports/index.ts'
import type {Id, Context, Projects, Repositories} from '../../ports/index.ts'
import type {SessionService} from '../../session/index.ts'
import type {Store} from '../../storage/store.ts'
import {createExchangeMappingStore} from '../../storage/exchange.ts'
import {createExchangeInboxStore} from '../../storage/exchange-inbox.ts'
import {createExchangeOperationStore, ExchangeOperationStoreError} from '../../storage/exchange-operation.ts'
import type {ExchangeMappingDto} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {parseScope} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import type {Scope, TaskKey} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {redactHandoffText} from '../../../../../packages/tally-engineering-business/src/continuity/handoff.ts'
import type {HandoffPackage} from '../../../../../packages/tally-engineering-business/src/continuity/handoff.ts'
import {
  buildGeminiLaunchText, redactOutboundText, buildAttachmentPlan,
  buildReplyLinkDecision, buildStoredZip, OUTBOX_PEER,
} from '../../../../../packages/tally-engineering-business/src/continuity/outbox-context.ts'
import type {AttachmentPlanCandidate} from '../../../../../packages/tally-engineering-business/src/continuity/outbox-context.ts'
import {rootIsReadOnly} from '../../adapters/rclone/index.ts'
import type {ApprovedRcloneRoot} from '../../adapters/rclone/index.ts'
import {callElement} from './elements.ts'
import type {ElementObserver} from './elements.ts'
import {inspectExchangePackage} from './package-check.ts'
import {createExchangeContextStore} from './context-store.ts'
import type {ExchangeContextService} from './context-service.ts'
import {createContinuityStore} from '../store.ts'
import {ExchangeError} from './service.ts'
import {createExchangeOutboxStore} from './outbox-store.ts'
import type {OutboxOperationRecord, PackageFileStored} from './outbox-store.ts'

// R8.2 T05 Gemini Web one-way outbox sender & reply-link association service.
// Uses locked R4 elements via callElement: agent.handoff.package (render/inspect),
// artifact.manifest (build/verify) and artifact.exchange reducer for DRAFT->APPROVED->UPLOADING->
// VERIFYING->READY->WAITING_REPLY and UNKNOWN_REMOTE inspect-first / CANCELLED_NO_REMOTE_CLEANUP.
// Never deletes remote files, never auto-pushes or dispatches, never assumes Gemini read a READY pack.

type MaybePromise<T> = T | Promise<T>

export type OutboxRclonePort = {
  roots?: readonly ApprovedRcloneRoot[] | undefined
  plan: (input: Record<string, unknown>) => unknown
  put: (input: Record<string, unknown>, opts?: {signal?: AbortSignal, timeoutMs?: number}) => Promise<unknown>
  pull: (input: Record<string, unknown>, opts?: {signal?: AbortSignal, timeoutMs?: number}) => Promise<unknown>
  list: (input: Record<string, unknown>, opts?: {signal?: AbortSignal, timeoutMs?: number}) => Promise<unknown>
}

export type OutboxContextServicePort = Pick<ExchangeContextService, 'preview' | 'verifyBeforeSend'>

export type ExchangeOutboxPorts = {
  store: Store
  projects: Pick<Projects, 'find' | 'versions' | 'access'>
  repositories?: Pick<Repositories, 'find'> | undefined
  sessions?: Pick<SessionService, 'live' | 'writer'> | undefined | null
  adapter: OutboxRclonePort
  roots?: readonly ApprovedRcloneRoot[] | undefined
  contextService?: OutboxContextServicePort | undefined
  onElementCall?: ElementObserver | undefined
  clock?: (() => string) | undefined
  nowMs?: (() => number) | undefined
}

export type ExchangeOutboxOptions = {
  origin?: string | undefined
  trustedOrigins?: readonly string[] | undefined
  enabled?: boolean | undefined
  driveEnabled?: boolean | undefined
  stagingKey?: string | undefined
  maxAttachmentFiles?: number | undefined
  maxArtifactBytes?: number | undefined
  maxTotalBytes?: number | undefined
}

type ExtraOpts = {signal?: AbortSignal | undefined}
type StagedDownloadRecord = {
  owner: string
  scopeKey: string
  localPath?: string
  contentSha256: string
  view?: {entryKind?: string, name?: string, bytes?: number, status?: string} | undefined
}
type StagedInfo = {rec: StagedDownloadRecord, projectId: string, versionId: string, repoId: string, ref: string}

type OutboxRclonePlanLike = {stagingRoot?: string | null, local?: string | null, relativePath?: string}

const sha256Hex = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex')
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const HEX_40_OR_64 = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i
const HEX_64 = /^[a-f0-9]{64}$/
const LOGICAL_KEY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/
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

function optStrField(v: unknown, path: string, max = 4096): string | undefined {
  if (v === undefined) return undefined
  return strField(v, path, max)
}

function refName(v: unknown, path = 'ref'): string {
  let s = strField(v, path, 255).trim()
  if (s.startsWith('refs/heads/')) s = s.slice(11)
  if (s.length === 0 || s.startsWith('/') || s.endsWith('/') || s.includes('..') || s.includes('://') || /[\s?#\[\]\\]/.test(s)) throw invalidInput(path)
  return s
}

function taskKeyOf(v: unknown, projectId: string, versionId: string): TaskKey {
  if (!isObj(v)) throw invalidInput('taskKey')
  for (const k of Object.keys(v)) if (!['projectId', 'versionId', 'phase', 'taskId'].includes(k)) throw invalidInput('taskKey.' + k)
  const phases = ['requirements', 'architecture', 'implementation', 'testing', 'operations']
  const pid = strField(v.projectId, 'taskKey.projectId', 128), vid = strField(v.versionId, 'taskKey.versionId', 128)
  const phase = strField(v.phase, 'taskKey.phase', 32), taskId = strField(v.taskId, 'taskKey.taskId', 128)
  if (pid !== projectId || vid !== versionId || !phases.includes(phase)) throw invalidInput('taskKey')
  return {projectId: pid as Id, versionId: vid as Id, phase: phase as TaskKey['phase'], taskId: taskId as Id}
}

function invalidInput(path?: string): ExchangeError {
  return new ExchangeError(400, 'INVALID_INPUT', {
    ...(path && path !== '$' ? {path} : {}),
    next: '仅传白名单字段（projectId/versionId/ref、contextPreviewId 或 commit、attachmentIds、approvedDigest、requestId 等），不要传路径、命令或 actor。',
    actions: ['fix-request-fields'],
  })
}

function scopeKeyJson(s: Scope): string {
  return JSON.stringify([String(s.projectId), String(s.versionId), String(s.repoId), s.ref])
}

function trimSlashes(s: string): string {
  return String(s ?? '').replace(/^\/+|\/+$/g, '')
}

function isUtf8TextBuffer(buf: Buffer): boolean {
  if (buf.includes(0)) return false
  try { new TextDecoder('utf-8', {fatal: true}).decode(buf); return true } catch { return false }
}

export function createExchangeOutboxService(ports: ExchangeOutboxPorts, options: ExchangeOutboxOptions = {}) {
  const store = ports.store
  const outboxStore = createExchangeOutboxStore(store)
  const ctxStore = createExchangeContextStore(store)
  const mappingStore = createExchangeMappingStore(store)
  const inboxStore = createExchangeInboxStore(store)
  const cs = createContinuityStore(store)

  const driveEnabled = options.driveEnabled !== false && options.enabled !== false
  const maxAttachmentFiles = options.maxAttachmentFiles ?? 16
  const maxArtifactBytes = options.maxArtifactBytes ?? 262144
  const maxTotalBytes = options.maxTotalBytes ?? 2097152
  const observer = ports.onElementCall
  const nowIso = () => {
    const raw = ports.clock ? ports.clock() : new Date().toISOString()
    return Number.isNaN(Date.parse(raw)) ? new Date().toISOString() : new Date(raw).toISOString()
  }

  const contextService: OutboxContextServicePort | undefined = ports.contextService

  const cancelledOps = new Set<string>()
  const inFlightSends = new Map<string, Promise<Record<string, unknown>>>()
  const opLocks = createExchangeOperationStore(store)
  const nowMs = () => (ports.nowMs ? ports.nowMs() : Date.now())
  const WRITE_LEASE_MS = 20000

  function requireEnabled(): void {
    if (options.enabled === false) throw new ExchangeError(503, 'EXCHANGE_DISABLED', {next: 'Exchange 已停用；既有 R8.1 交接仍可用。', actions: ['use-continuity-handoff']})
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

  async function authorizeProject(actor: Id, projectIdRaw: string, versionIdRaw: string, repoIdRaw?: string) {
    const project = await ports.projects.find(projectIdRaw as Id)
    if (!project) throw new ExchangeError(404, 'NOT_FOUND', {next: '项目不存在或当前主体无权限。', actions: ['choose-project']})
    const access = await ports.projects.access(projectIdRaw as Id, actor)
    if (access === null || access === undefined) throw new ExchangeError(404, 'NOT_FOUND', {next: '当前主体无该项目访问权限。', actions: ['request-project-access']})
    const versions = await ports.projects.versions(projectIdRaw as Id)
    if (!versions.some(v => String(v.versionId) === versionIdRaw)) {
      throw new ExchangeError(422, 'VERSION_UNKNOWN', {path: 'versionId', next: '选择属于该项目下的版本。', actions: ['select-project-version']})
    }
    const bindingRepo = project.binding?.repoId ? String(project.binding.repoId) : ''
    if (bindingRepo && repoIdRaw !== undefined && bindingRepo !== repoIdRaw) {
      throw new ExchangeError(409, 'OUT_OF_SCOPE', {reason: 'REPOSITORY_OUT_OF_SCOPE', path: 'repoId', next: '仅可使用项目绑定的仓库。', actions: ['use-project-repository']})
    }
    const repoId = repoIdRaw ?? bindingRepo
    if (!repoId) throw new ExchangeError(422, 'REPOSITORY_REQUIRED', {path: 'repoId', next: '先为项目绑定仓库。', actions: ['bind-project-repository']})
    return {project, repoId}
  }

  function loadOwnStaged(stagingId: string, actor: Id, projectId: string, versionId: string, repoId: string, expectedRef?: string): StagedInfo {
    if (!stagingId || stagingId.length > 128 || /[\x00-\x1f\x7f]/.test(stagingId)) throw invalidInput('stagingId')
    const rec = inboxStore.getDownload<StagedDownloadRecord>(stagingId)
    if (!rec || String(rec.owner) !== String(actor)) {
      throw new ExchangeError(404, 'NOT_FOUND', {next: '私有暂存记录不存在或不属于当前主体；请先下载到本人暂存。', actions: ['list-own-downloads']})
    }
    let parts: unknown[] = []
    try { parts = JSON.parse(rec.scopeKey) as unknown[] } catch { parts = [] }
    const pId = Array.isArray(parts) && typeof parts[1] === 'string' ? parts[1] : ''
    const vId = Array.isArray(parts) && typeof parts[2] === 'string' ? parts[2] : ''
    const rId = Array.isArray(parts) && typeof parts[3] === 'string' ? parts[3] : ''
    const ref = Array.isArray(parts) && typeof parts[4] === 'string' ? parts[4] : ''
    if (pId !== projectId || vId !== versionId || rId !== repoId || !ref || (expectedRef !== undefined && normScopeRef(ref) !== normScopeRef(expectedRef))) {
      throw new ExchangeError(409, 'OUT_OF_SCOPE', {reason: 'STAGING_SCOPE_MISMATCH', next: '暂存材料不属于当前项目、版本、仓库或分支；请在原范围使用或为当前范围重新下载。', actions: ['choose-scope-staging']})
    }
    return {rec, projectId: pId, versionId: vId, repoId: rId, ref}
  }

  function assertReadableFile(p: string): void {
    const st = lstatSync(p)
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new ExchangeError(422, 'OUT_OF_SCOPE', {reason: 'UNSAFE_STAGING_FILE', next: '暂存记录不是普通文件或存在符号链接，拒绝读取。'})
    }
  }

  async function loadAttachmentCandidates(attachmentIds: readonly string[], actor: Id, projectId: string, versionId: string, repoId: string, ref: string): Promise<AttachmentPlanCandidate[]> {
    const cands: AttachmentPlanCandidate[] = []
    for (const rawId of attachmentIds) {
      const sid = strField(rawId, 'attachmentIds', 128)
      const info = loadOwnStaged(sid, actor, projectId, versionId, repoId, ref)
      const entryKind = String(info.rec.view?.entryKind ?? 'loose')
      const lp = info.rec.localPath
      if (!lp) throw new ExchangeError(404, 'NOT_FOUND', {next: '暂存文件不存在，请重新下载。'})
      if (entryKind === 'package') {
        let sz = 0
        try { sz = statSync(lp).size } catch { sz = 0 }
        cands.push({attachmentId: sid, name: String(info.rec.view?.name ?? 'package') + '.package', isText: false, bytes: sz, sha256: String(info.rec.contentSha256 ?? '').toLowerCase() || '0'.repeat(64)})
        continue
      }
      let buf: Buffer
      try { assertReadableFile(lp); buf = readFileSync(lp) } catch {
        throw new ExchangeError(404, 'NOT_FOUND', {next: '暂存文件已不存在或不可安全读取，请重新下载后再选择。', actions: ['retry-download']})
      }
      const digest = sha256Hex(buf)
      if (digest !== String(info.rec.contentSha256).toLowerCase()) {
        throw new ExchangeError(422, 'INTEGRITY', {reason: 'STAGED_DIGEST_MISMATCH', next: '暂存文件 SHA-256 与下载登记不一致，拒绝作为附件上传。'})
      }
      const textOk = isUtf8TextBuffer(buf)
      cands.push({
        attachmentId: sid, name: String(info.rec.view?.name ?? basename(lp)), content: textOk ? buf.toString('utf8') : undefined,
        isText: textOk, bytes: buf.byteLength, sha256: digest,
      })
    }
    return cands
  }

  function listOperationsForScope(projectId: string, versionId: string): ExchangeMappingDto[] {
    return mappingStore.list({projectId, versionId})
  }

  function defaultPkVk(projectId: string, versionId: string, roots?: readonly ApprovedRcloneRoot[]): {pk: string, vk: string} {
    const root = roots?.[0] as (ApprovedRcloneRoot & {projectKeys?: Record<string, string>}) | undefined
    const configuredPk = root?.projectKeys?.[projectId]
    const pk = configuredPk && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(configuredPk) ? configuredPk : 'p-' + sha256Hex(projectId).slice(0, 16)
    return {pk, vk: 'v-' + sha256Hex(versionId).slice(0, 16)}
  }

  function normScopeRef(r: unknown): string {
    return String(r ?? '').replace(/^refs\/heads\//, '').replace(/^heads\//, '')
  }

  function findOutboxMapping(projectId: string, versionId: string, repoId: string, ref: string, requestedMappingId?: string): ExchangeMappingDto | null {
    const all = listOperationsForScope(projectId, versionId)
    if (requestedMappingId) {
      const m = mappingStore.getById(requestedMappingId)
      if (!m) throw new ExchangeError(404, 'NOT_FOUND', {path: 'mappingId', next: '指定的映射不存在，请刷新映射列表。'})
      return m
    }
    return all.find(m => m.direction === 'outbox' && String(m.scope.repoId) === repoId && normScopeRef(m.scope.ref) === normScopeRef(ref) && !m.readOnly && m.accessMode === 'readwrite') ?? null
  }

  function validateOutboxMapping(m: ExchangeMappingDto, scope: Scope): void {
    if (String(m.scope.projectId) !== String(scope.projectId) || String(m.scope.versionId) !== String(scope.versionId) || String(m.scope.repoId) !== String(scope.repoId)) {
      throw new ExchangeError(409, 'OUT_OF_SCOPE', {reason: 'MAPPING_SCOPE_MISMATCH', path: 'mappingId', next: '所选映射属于其他项目、版本或仓库，不能用于当前作用域发件。'})
    }
    if (normScopeRef(m.scope.ref) !== normScopeRef(scope.ref)) {
      throw new ExchangeError(409, 'OUT_OF_SCOPE', {reason: 'MAPPING_REF_MISMATCH', path: 'mappingId', next: '所选映射绑定的分支 ref 与当前发件作用域分支不一致；请选择同一分支的 outbox 映射。'})
    }
    if (m.direction !== 'outbox') {
      throw new ExchangeError(409, 'OUT_OF_SCOPE', {reason: 'OUTBOX_MAPPING_DIRECTION_INVALID', path: 'mappingId', next: '所选映射不是 outbox 发件映射；请选择方向为 outbox 且可写的映射。'})
    }
    const roots = ports.roots ?? ports.adapter.roots ?? []
    const root = roots.find(r => r.remoteKey === m.remoteKey && r.rootKey === m.rootKey)
    if (m.readOnly || m.accessMode !== 'readwrite' || (root && rootIsReadOnly(root))) {
      throw new ExchangeError(403, 'DENIED', {reason: 'READ_ONLY', readOnly: true, next: '目标外部根为只读，拒绝上传；请选择可写 outbox 根。', actions: ['choose-writable-root']})
    }
  }

  function resolveOutboxStaging(adapter: OutboxRclonePort, remoteKey: string, rootKey: string): {stagingKey: string, stagingRoot: string} {
    const candidates = [options.stagingKey, 'outbox', 'work', 'up', 'pkg', 'staging', 'exchange', 'default'].filter((x): x is string => typeof x === 'string' && LOGICAL_KEY.test(x))
    const seen = new Set<string>()
    for (const sk of candidates) {
      if (seen.has(sk)) continue
      seen.add(sk)
      try {
        const plan = adapter.plan({operation: 'put', remoteKey, rootKey, relativePath: 't05-probe-staging-key', stagingKey: sk}) as OutboxRclonePlanLike | null
        if (plan && typeof plan.stagingRoot === 'string' && plan.stagingRoot.length > 0) return {stagingKey: sk, stagingRoot: plan.stagingRoot}
      } catch { /* try next configured staging key */ }
    }
    throw new ExchangeError(422, 'UNCONFIGURED', {
      reason: 'STAGING_UNCONFIGURED', next: 'Host 尚未配置可写的 exchange.staging 本地暂存键；请配置后重试（未执行任何远端写入）。', actions: ['configure-staging'],
    })
  }

  function writeLocalStagingFile(stagingRoot: string, relPath: string, content: string | Uint8Array): void {
    const full = join(stagingRoot, ...relPath.split('/'))
    const relCheck = relative(stagingRoot, full)
    if (!relCheck || relCheck.startsWith('..') || relCheck.includes('..' + sep)) {
      throw new ExchangeError(422, 'OUT_OF_SCOPE', {reason: 'STAGING_PATH_OUTSIDE', next: '本地暂存路径越界，已拒绝写入。'})
    }
    mkdirSync(dirname(full), {recursive: true})
    writeFileSync(full, content)
  }

  // ---- R8.2 prepare ----
  const PREPARE_KEYS = [
    'projectId', 'versionId', 'repoId', 'ref', 'taskKey', 'phase', 'taskId', 'contextPreviewId', 'previewId',
    'handoffId', 'commit', 'attachmentIds', 'notes', 'background', 'expectedOutput', 'peer', 'lang', 'locale',
    'title', 'requestId', 'mappingId', 'historyMode',
  ] as const

  type ParsedPrepare = {
    projectId: string, versionId: string, repoId?: string, ref?: string, taskKey?: TaskKey,
    contextPreviewId?: string, handoffId?: string, commit?: string,
    attachmentIds: string[], notes?: string, background?: string, expectedOutput?: string,
    peer: string, locale: 'zh-CN' | 'en', title?: string, requestId?: string, mappingId?: string, historyMode?: boolean,
  }

  function parsePrepare(input: unknown): ParsedPrepare {
    const o = checkBody(input, PREPARE_KEYS, ['projectId', 'versionId'])
    const projectId = strField(o.projectId, 'projectId', 128), versionId = strField(o.versionId, 'versionId', 128)
    const repoId = optStrField(o.repoId, 'repoId', 128)
    const ref = o.ref !== undefined ? refName(o.ref) : undefined
    const contextPreviewId = optStrField(o.contextPreviewId ?? o.previewId, 'contextPreviewId', 128)
    if (o.contextPreviewId !== undefined && o.previewId !== undefined && o.contextPreviewId !== o.previewId) throw invalidInput('contextPreviewId')
    const handoffId = optStrField(o.handoffId, 'handoffId', 128)
    const commit = o.commit !== undefined ? (() => { const c = strField(o.commit, 'commit', 64); if (!HEX_40_OR_64.test(c)) throw invalidInput('commit'); return c.toLowerCase() })() : undefined

    let taskKey: TaskKey | undefined
    if (o.taskKey !== undefined) taskKey = taskKeyOf(o.taskKey, projectId, versionId)
    else if (o.phase !== undefined || o.taskId !== undefined) {
      if (o.phase === undefined || o.taskId === undefined) throw invalidInput('taskKey')
      taskKey = taskKeyOf({projectId, versionId, phase: o.phase, taskId: o.taskId}, projectId, versionId)
    }

    let attachmentIds: string[] = []
    if (o.attachmentIds !== undefined) {
      if (!Array.isArray(o.attachmentIds) || o.attachmentIds.length > 64) throw invalidInput('attachmentIds')
      attachmentIds = o.attachmentIds.map((x, i) => strField(x, 'attachmentIds.' + i, 128))
    }
    const peer = o.peer === undefined ? OUTBOX_PEER : strField(o.peer, 'peer', 32)
    if (!/^[a-z][a-z0-9_-]{0,31}$/.test(peer)) throw invalidInput('peer')
    const rawLang = o.locale ?? o.lang ?? 'zh-CN'
    const langStr = strField(rawLang, 'lang', 10)
    if (!['zh-CN', 'zh', 'en'].includes(langStr)) throw invalidInput('lang')
    const notes = o.notes === undefined ? undefined : redactOutboundText(String(o.notes).slice(0, 32000), 48000).text
    if (o.notes !== undefined && (typeof o.notes !== 'string' || o.notes.length > 32000)) throw invalidInput('notes')
    const background = o.background === undefined ? undefined : (() => {
      if (typeof o.background !== 'string' || o.background.length > 32000) throw invalidInput('background')
      return redactOutboundText(o.background, 48000).text
    })()
    const expectedOutput = o.expectedOutput === undefined ? undefined : (() => {
      if (typeof o.expectedOutput !== 'string' || o.expectedOutput.length > 16000) throw invalidInput('expectedOutput')
      return redactOutboundText(o.expectedOutput, 24000).text
    })()
    const title = o.title === undefined ? undefined : redactHandoffText(strField(o.title, 'title', 200), 120)
    const requestId = o.requestId === undefined ? undefined : strField(o.requestId, 'requestId', 128)
    const mappingId = optStrField(o.mappingId, 'mappingId', 128)
    const historyMode = o.historyMode === undefined ? undefined : (() => { if (typeof o.historyMode !== 'boolean') throw invalidInput('historyMode'); return o.historyMode })()

    return {
      projectId, versionId, ...(repoId !== undefined ? {repoId} : {}), ...(ref !== undefined ? {ref} : {}), ...(taskKey !== undefined ? {taskKey} : {}),
      ...(contextPreviewId !== undefined ? {contextPreviewId} : {}), ...(handoffId !== undefined ? {handoffId} : {}), ...(commit !== undefined ? {commit} : {}),
      attachmentIds, ...(notes !== undefined ? {notes} : {}), ...(background !== undefined ? {background} : {}), ...(expectedOutput !== undefined ? {expectedOutput} : {}),
      peer, locale: langStr === 'en' ? 'en' : 'zh-CN', ...(title !== undefined ? {title} : {}), ...(requestId !== undefined ? {requestId} : {}),
      ...(mappingId !== undefined ? {mappingId} : {}), ...(historyMode !== undefined ? {historyMode} : {}),
    }
  }

  async function prepare(ctx: Context, input: unknown, extra: ExtraOpts = {}): Promise<Record<string, unknown>> {
    requireEnabled()
    if (!originTrusted(ctx, true)) throw new ExchangeError(403, 'ORIGIN_REFUSED', {reason: 'ORIGIN_REFUSED', next: '请从 Host 同源页面发起请求。'})
    const actor = await subjectOf(ctx, 'write')
    const req = parsePrepare(input)
    if (extra.signal?.aborted) throw new ExchangeError(409, 'CANCELLED', {next: '操作已取消，未写入预览或上传。'})

    const initial = await authorizeProject(actor, req.projectId, req.versionId, req.repoId)

    let t04Row = null as ReturnType<ReturnType<typeof createExchangeContextStore>['getById']>
    if (req.contextPreviewId) {
      t04Row = ctxStore.getById(req.contextPreviewId)
    } else if (req.handoffId) {
      t04Row = ctxStore.getByHandoffId(req.handoffId)
    } else if (req.commit) {
      if (!contextService) throw new ExchangeError(503, 'SOURCE_UNAVAILABLE', {reason: 'T04_CONTEXT_UNAVAILABLE', next: 'Host 未配置上下文服务，请改用 contextPreviewId。'})
      const autoReq = {
        projectId: req.projectId, versionId: req.versionId, repoId: initial.repoId, ref: req.ref ?? 'main',
        commit: req.commit, requestId: 't05-ctx-' + sha256Hex(req.projectId + req.commit + (req.requestId ?? '')).slice(0, 24),
        ...(req.taskKey ? {taskKey: req.taskKey} : {}), ...(req.historyMode !== undefined ? {historyMode: req.historyMode} : {}),
      }
      const made = await contextService.preview(ctx, autoReq, extra)
      const pid = isObj(made) && typeof made.previewId === 'string' ? made.previewId : null
      if (!pid) throw new ExchangeError(503, 'SOURCE_UNAVAILABLE', {reason: 'T04_CONTEXT_UNAVAILABLE'})
      t04Row = ctxStore.getById(pid)
    }

    if (!t04Row) {
      throw new ExchangeError(422, 'UNCONFIGURED', {
        reason: 'CONTEXT_PREVIEW_REQUIRED', path: 'contextPreviewId',
        next: '请先用 T04 按已推送提交生成上下文预览（context-preview），再传 contextPreviewId/handoffId 发件。',
        actions: ['create-context-preview'],
      })
    }
    if (String(t04Row.scope.projectId) !== req.projectId || String(t04Row.scope.versionId) !== req.versionId) {
      throw new ExchangeError(404, 'NOT_FOUND', {next: '上下文预览不存在或不属于当前项目/版本。'})
    }
    if (req.repoId !== undefined && String(t04Row.scope.repoId) !== req.repoId) {
      throw new ExchangeError(409, 'OUT_OF_SCOPE', {reason: 'REPOSITORY_OUT_OF_SCOPE', next: '上下文预览仓库与请求仓库不一致。'})
    }

    const repoId = String(t04Row.scope.repoId)
    const ref = req.ref ?? t04Row.scope.ref
    await authorizeProject(actor, req.projectId, req.versionId, repoId)

    const commitSha = String(t04Row.commitSha).toLowerCase()
    const treeSha = String(t04Row.treeSha).toLowerCase()
    const repoSlug = String(t04Row.repository)
    const handoffId = String(t04Row.handoffId)
    const baseResult = t04Row.result
    const pkg = baseResult.package as HandoffPackage
    const handoff = pkg?.handoff ?? (baseResult.handoff as HandoffPackage['handoff'])
    const goal = String(handoff?.goal ?? '基于已推送提交继续推进任务')
    const writeSet = Array.isArray(handoff?.writeSet) ? handoff.writeSet.map(String) : []
    const acceptanceRaw = Array.isArray(handoff?.acceptance) ? handoff.acceptance.map(String) : []
    const acceptance = acceptanceRaw.length ? acceptanceRaw.slice(0, 32) : ['核对上述已推送 commit 与回交证据（未核实材料不作为验收通过）']
    const taskKey: TaskKey = t04Row.taskKey ?? {projectId: t04Row.scope.projectId as Id, versionId: t04Row.scope.versionId as Id, phase: 'implementation', taskId: 'github-context' as Id}
    const taskKeyStr = `${taskKey.projectId}/${taskKey.versionId}/${taskKey.phase}/${taskKey.taskId}`.slice(0, 250)

    const scopeParsed = parseScope({projectId: req.projectId, versionId: req.versionId, repoId, ref})
    if (!scopeParsed.ok) throw invalidInput('ref')
    const scope = scopeParsed.value

    const mapping = findOutboxMapping(req.projectId, req.versionId, repoId, ref, req.mappingId)
    if (mapping) validateOutboxMapping(mapping, scope)

    const attachmentIdsSorted = [...new Set(req.attachmentIds)].sort()
    if (attachmentIdsSorted.length !== req.attachmentIds.length) {
      throw new ExchangeError(409, 'CONFLICT', {reason: 'DUPLICATE_ATTACHMENT', next: 'attachmentIds 中存在重复项，请去重后重新预览。'})
    }
    const candidates = await loadAttachmentCandidates(attachmentIdsSorted, actor, req.projectId, req.versionId, repoId, String(ref))
    const plan = buildAttachmentPlan({candidates, maxFiles: maxAttachmentFiles, maxArtifactBytes, maxTotalBytes})
    if (plan.conflicts.length > 0) {
      throw new ExchangeError(409, 'CONFLICT', {reason: 'ATTACHMENT_CONFLICT', next: '附件路径或 ID 冲突：' + plan.conflicts.join('; '), actions: ['fix-attachments']})
    }

    const attachmentManifest: Record<string, unknown> = {
      schemaVersion: 1, peer: req.peer,
      included: plan.included.map(a => ({path: a.path, attachmentId: a.attachmentId, bytes: a.bytes, sha256: a.sha256, kind: 'text'})),
      excluded: plan.excluded.map(e => ({attachmentId: e.attachmentId, name: e.name, reason: e.reason, bytes: e.bytes, sha256: e.sha256})),
      summary: {
        includedCount: plan.included.length, excludedCount: plan.excluded.length,
        totalCount: plan.included.length + plan.excluded.length, selectedCount: plan.included.length,
      },
    }

    const notesRed = redactOutboundText(req.notes ?? '', 16000)
    const historyBanner = typeof baseResult.banner === 'string' && baseResult.banner ? baseResult.banner.replace(/^>\s?/gm, '') : ''
    const notesForE04 = [notesRed.text, historyBanner].filter(Boolean).join('\n\n').slice(0, 12000)

    // Content-addressed packageId (independent of replyPath so no circularity).
    const packageId = 'pkg-' + sha256Hex(canonicalJson({
      v: 1, projectId: req.projectId, versionId: req.versionId, repoId, ref, commitSha, treeSha,
      handoffId, goal, acceptance, writeSet, notes: notesForE04, background: req.background ?? '',
      attachments: plan.included.map(a => ({path: a.path, sha256: a.sha256})),
    })).slice(0, 20)

    const basePath = (() => {
      const {pk, vk} = defaultPkVk(req.projectId, req.versionId, ports.roots)
      return {
        outRelRoot: mapping ? trimSlashes(mapping.relativeRoot) : `AgentExchange/${pk}/${vk}/outbox`,
        inRelRoot: (() => {
          const inboxMap = listOperationsForScope(req.projectId, req.versionId).find(m => m.direction === 'inbox')
          if (inboxMap) return trimSlashes(inboxMap.relativeRoot)
          const outBase = mapping ? trimSlashes(mapping.relativeRoot) : `AgentExchange/${pk}/${vk}/outbox`
          return outBase.endsWith('/outbox') ? outBase.slice(0, -'/outbox'.length) + '/inbox' : `AgentExchange/${pk}/${vk}/inbox`
        })(),
      }
    })()

    const remotePackagePath = `${basePath.outRelRoot}/${req.peer}/${packageId}`
    const replyPath = `${basePath.inRelRoot}/${req.peer}/${packageId}-reply/`

    const baseTitle = req.title ?? `交接 ${goal.replace(/\s+/g, ' ').slice(0, 32)}`
    const uniqueTitle = `${baseTitle} · ${packageId}`

    const contextSummaryLines = [
      `已核验远端基线：repository=${repoSlug} commit=${commitSha} tree=${treeSha} ref=${ref}。`,
      `变更摘要：${Array.isArray((baseResult.context as Record<string, unknown> | undefined)?.changes && ((baseResult.context as Record<string, unknown>).changes as {files?: unknown[]}).files) ? (((baseResult.context as Record<string, unknown>).changes as {files: unknown[]}).files.length) : 0} 个文件（GitHub 回读，未包含本地未推送文件）。`,
      req.background ?? '',
    ].filter(Boolean).join('\n')
    const backgroundRed = redactOutboundText(contextSummaryLines, 40000).text

    const e04Context = {
      goal: redactHandoffText(goal, 3600),
      background: backgroundRed,
      acceptance,
      allowedScope: writeSet.length ? writeSet : ['仅限核对上述已推送提交范围与随附说明材料'],
      unfinished: [],
      ...(req.expectedOutput !== undefined ? {expectedOutput: req.expectedOutput} : {}),
      taskKey: taskKeyStr,
      notes: notesForE04,
    }
    const e04Artifacts = [
      {path: 'attachments.json', content: JSON.stringify(attachmentManifest, null, 2) + '\n', kind: 'text'},
      ...plan.included.map(a => ({path: a.path, content: a.content, kind: 'text'})),
    ]
    const limits = {maxArtifacts: 24, maxArtifactBytes, maxTotalBytes, maxContextBytes: 65536}

    let rendered: {
      files: Array<{path: string, kind: string, bytes: number, sha256: string, content: string}>
      launchText: string, manifestInput: {header: Record<string, unknown>, files: Array<Record<string, unknown>>}, warnings: string[]
    }
    let builtManifest: {json: string, manifestSha256: string}
    try {
      rendered = callElement('agent.handoff.package', {
        operation: 'render', packageId, handoffId, peer: req.peer, direction: 'outbox', replyTo: null,
        scope: {projectId: req.projectId, versionId: req.versionId, repoId, ref},
        source: {repository: repoSlug, commit: commitSha, tree: treeSha},
        replyPath, locale: req.locale, context: e04Context, artifacts: e04Artifacts, limits,
      }, undefined, observer) as unknown as typeof rendered

      builtManifest = callElement('artifact.manifest', {
        operation: 'build', header: rendered.manifestInput.header,
        files: rendered.files.map(f => ({path: f.path, kind: f.kind, data: f.content})),
      }, undefined, observer) as unknown as typeof builtManifest
    } catch (e) {
      const code = isObj(e) && typeof e.code === 'string' ? e.code : 'INVALID_REQUEST'
      const status = code === 'CONFLICT' ? 409 : code === 'LIMIT' ? 422 : 400
      throw new ExchangeError(status, code === 'LIMIT' ? 'LIMIT' : code === 'CONFLICT' ? 'CONFLICT' : 'INVALID_INPUT', {
        reason: code, next: '交接包材料超出大小/数量限制或路径不符合安全规则，请精简后重试。', actions: ['narrow-attachments'],
      })
    }

    const manifestJson = builtManifest.json
    const manifestSha256 = sha256Hex(Buffer.from(manifestJson, 'utf8'))
    if (manifestSha256 !== String(builtManifest.manifestSha256).toLowerCase()) {
      throw new ExchangeError(503, 'INTEGRITY', {reason: 'MANIFEST_HASH_COMPUTE_MISMATCH', next: '清单摘要内部不一致，未保存预览。'})
    }
    const readyObj = {packageId, manifestSha256}
    const readyJson = JSON.stringify(readyObj) + '\n'
    const readySha256 = sha256Hex(Buffer.from(readyJson, 'utf8'))

    const sizeBytes = rendered.files.reduce((acc, f) => acc + Buffer.byteLength(f.content, 'utf8'), 0) + Buffer.byteLength(manifestJson, 'utf8') + Buffer.byteLength(readyJson, 'utf8')

    const launchText = buildGeminiLaunchText({
      title: uniqueTitle, goal: e04Context.goal, commit: commitSha, replyPath, handoffId, locale: req.locale,
    })

    const exportId = 'exp-' + sha256Hex('export:' + packageId + ':' + String(actor) + ':' + scopeKeyJson(scope)).slice(0, 24)
    const operationId = 'op-' + sha256Hex('op:' + exportId).slice(0, 24)
    const identity = {
      tenant: 'tally', principal: 'pr-' + sha256Hex(String(actor)).slice(0, 20),
      scope: {projectId: req.projectId, versionId: req.versionId, repoId, ref},
      mappingVersion: String(mapping?.revision ?? 1), direction: 'outbox', peer: req.peer, packageId,
    }
    const payloadDescriptors = rendered.files.map(f => ({path: f.path, bytes: f.bytes, sha256: f.sha256}))
    const initReduced = callElement('artifact.exchange', {
      state: {status: 'DRAFT', manifestSha256, files: payloadDescriptors, direction: 'outbox'},
      event: {type: 'init-draft'}, identity, attempt: 1,
    }, undefined, observer) as unknown as {newState: Record<string, unknown>}
    const reducerState = initReduced.newState

    const warnings = [...new Set([...(rendered.warnings ?? []), ...(plan.excluded.length ? ['ATTACHMENTS_PARTIAL_METADATA_ONLY'] : []), ...(mapping ? [] : ['OUTBOX_MAPPING_NOT_BOUND_YET'])])]
    const gaps = [...(Array.isArray(handoff?.gaps) ? handoff.gaps.map(String) : [])]

    const packageFiles: PackageFileStored[] = rendered.files.map(f => ({path: f.path, kind: 'text', bytes: f.bytes, sha256: f.sha256, content: f.content}))
    const createdAt = nowIso()
    const summary = {
      goal: e04Context.goal, sizeBytes, replyPath, packageId, handoffId, commit: commitSha,
      fileCount: packageFiles.length, sensitiveBlocked: plan.sensitive.blocked, remotePackagePath,
    }

    const rec: OutboxOperationRecord = {
      operationId, exportId, owner: String(actor), scope, scopeKey: scopeKeyJson(scope),
      packageId, handoffId, contextPreviewId: t04Row.previewId, commitSha, treeSha, repository: repoSlug,
      taskKey, state: 'DRAFT', status: 'DRAFT', casRevision: 0, lastErrorCode: null, lastErrorAt: null,
      requestKey: JSON.stringify(['prepare', String(actor), req.projectId, req.versionId, req.requestId ?? exportId]),
      mappingId: mapping?.mappingId ?? req.mappingId ?? null,
      remoteKey: mapping?.remoteKey ?? null, rootKey: mapping?.rootKey ?? null,
      peer: req.peer, lang: req.locale, goal: e04Context.goal, title: uniqueTitle,
      replyPath, remotePackagePath, sizeBytes, launchText,
      manifestJson, manifestSha256, approvedDigest: manifestSha256, readyJson, readySha256,
      readyWritten: false, readyVerified: false,
      packageFiles, attachmentManifest, sensitiveCheck: {...plan.sensitive, ok: !plan.sensitive.blocked, redactionCount: notesRed.redactions},
      summary, warnings, gaps, reducerState, readback: null, receipt: null, history: [],
      createdAt, updatedAt: createdAt,
    }
    const saved = outboxStore.insertDraftIfAbsent(rec)
    return buildPrepareDto(saved.row, !saved.inserted)
  }

  function buildPrepareDto(row: OutboxOperationRecord, replayed: boolean): Record<string, unknown> {
    return {
      schemaVersion: 1,
      exportId: row.exportId, operationId: row.operationId, mappingId: row.mappingId, packageId: row.packageId, handoffId: row.handoffId,
      contextPreviewId: row.contextPreviewId, state: row.state, status: row.state, replayed,
      goal: row.goal, title: row.title, commit: row.commitSha, commitSha: row.commitSha, treeSha: row.treeSha,
      repository: row.repository, ref: row.scope.ref,
      scope: {projectId: row.scope.projectId, versionId: row.scope.versionId, repoId: row.scope.repoId, ref: row.scope.ref},
      taskKey: row.taskKey, sizeBytes: row.sizeBytes, size: row.sizeBytes,
      sensitiveCheck: row.sensitiveCheck, replyPath: row.replyPath, remotePackagePath: row.remotePackagePath,
      attachmentManifest: row.attachmentManifest,
      files: row.packageFiles.map(f => ({path: f.path, kind: f.kind, bytes: f.bytes, sha256: f.sha256})),
      manifestJson: row.manifestJson, manifestSha256: row.manifestSha256, approvedDigest: row.approvedDigest,
      readyJson: row.readyJson, launchText: row.launchText, summary: row.summary,
      warnings: row.warnings, gaps: row.gaps, casRevision: row.casRevision, createdAt: row.createdAt,
      delivery: {previewOnly: true, uploaded: row.readyWritten, sent: false, pushed: false, dispatched: false},
    }
  }

  // ---- Reducer execution helpers ----
  function callReducer(state: Record<string, unknown>, event: Record<string, unknown>): {
    newState: Record<string, unknown>, effect: Record<string, unknown> | null, reason: string, retryable: boolean, noOp: boolean, receipt: Record<string, unknown> | null,
  } {
    const out = callElement('artifact.exchange', {state, event}, undefined, observer) as unknown as {
      newState: Record<string, unknown>, effect?: Record<string, unknown> | null, reason?: string, retryable?: boolean, noOp?: boolean, receipt?: Record<string, unknown> | null,
    }
    return {
      newState: out.newState, effect: out.effect ?? null, reason: String(out.reason ?? ''),
      retryable: Boolean(out.retryable), noOp: out.noOp === true, receipt: out.receipt ?? null,
    }
  }

  function nextForState(state: string): string {
    switch (state) {
      case 'READY':
      case 'WAITING_REPLY':
        return '包已写入 READY 并回读匹配（READY 不代表 Gemini 已读或接单）。可复制启动词或下载交接包交给 Gemini。'
      case 'UNKNOWN_REMOTE':
        return '远端结果未知：已保留当前状态与原回执，请使用 recover(action:"retry") 先只读查证远端再补缺项，切勿盲目重发。'
      case 'CONFLICT':
        return '远端存在冲突内容，已停止上传且未覆盖远端；原回执与冲突现场已保留，请重新生成新的包或人工核对。'
      case 'CANCELLED':
        return '已取消后续动作（远端文件不做删除或清理）。如需重新交接请重新生成预览。'
      case 'REVOKED':
        return '操作已作为未发送撤销（REVOKED），不会执行上传；远端文件不做删除。'
      case 'REJECTED':
        return '上传被拒绝（权限/配置/限制），未继续执行；请检查映射读写权限或缩小包后重新预览。'
      default:
        return '当前状态未完成 READY，可用 recover 查证/重试或查询 status。'
    }
  }

  function buildSendDto(row: OutboxOperationRecord, counters: {putCount: number, uploadedCount: number, deduplicatedCount: number}, flags: {replayed?: boolean, alreadyReady?: boolean} = {}): Record<string, unknown> {
    const ok = row.readyVerified && (row.state === 'READY' || row.state === 'WAITING_REPLY')
    const state = row.state
    return {
      schemaVersion: 1,
      ok, operationId: row.operationId, exportId: row.exportId, packageId: row.packageId, handoffId: row.handoffId,
      contextPreviewId: row.contextPreviewId, state, status: state,
      ready: row.readyVerified, readyWritten: row.readyWritten, readyVerified: row.readyVerified,
      manifestSha256: row.manifestSha256, approvedDigest: row.approvedDigest,
      manifestHashMatched: row.readback && typeof row.readback.manifestHashMatched === 'boolean' ? row.readback.manifestHashMatched : null,
      readback: row.readback, launchText: row.launchText, replyPath: row.replyPath,
      remotePackagePath: row.remotePackagePath, sizeBytes: row.sizeBytes,
      casRevision: row.casRevision, revision: row.casRevision,
      retryable: Boolean(row.reducerState.retryable), reason: String(row.reducerState.reason ?? ''),
      lastErrorCode: row.lastErrorCode, receipt: row.receipt ?? null, history: row.history,
      delivery: {
        uploaded: row.readyWritten || counters.uploadedCount > 0, uploadedCount: counters.uploadedCount,
        deduplicatedCount: counters.deduplicatedCount, dispatched: false, geminiRead: false, peerAccepted: false,
      },
      replayed: flags.replayed === true, ...(flags.alreadyReady ? {alreadyReady: true} : {}),
      putCount: counters.putCount, next: nextForState(state), createdAt: row.createdAt, updatedAt: row.updatedAt,
    }
  }

  function resolveMappingForMachine(row: OutboxOperationRecord, requestedMappingId?: string): ExchangeMappingDto {
    const mapId = requestedMappingId ?? row.mappingId ?? undefined
    const mapping = findOutboxMapping(String(row.scope.projectId), String(row.scope.versionId), String(row.scope.repoId), row.scope.ref, mapId)
    if (!mapping) {
      throw new ExchangeError(422, 'UNCONFIGURED', {reason: 'OUTBOX_MAPPING_REQUIRED', next: '尚未绑定 outbox 发件映射，未执行任何上传。', actions: ['bind-outbox-mapping']})
    }
    validateOutboxMapping(mapping, row.scope)
    return mapping
  }

  async function runMachine(
    initialRow: OutboxOperationRecord,
    initialEvent: Record<string, unknown>,
    ctx: Context,
    mapping: ExchangeMappingDto,
    extra: ExtraOpts,
    opts: {stopOnUnknownRemote: boolean, fencing?: {holder: string, fencingEpoch: number}},
  ): Promise<OutboxOperationRecord & {putCount?: number}> {
    void ctx
    const counters = {putCount: 0, uploadedCount: 0, deduplicatedCount: 0}
    let row = initialRow
    let event = initialEvent
    let issuedStartUpload = false
    let inspectAttempts = 0
    let stagingCache: {stagingKey: string, stagingRoot: string} | null = null
    const getStaging = () => {
      if (!stagingCache) stagingCache = resolveOutboxStaging(ports.adapter, mapping.remoteKey, mapping.rootKey)
      return stagingCache
    }
    const touchLease = () => {
      if (opts.fencing) opLocks.renewLease(row.operationId, opts.fencing.holder, opts.fencing.fencingEpoch, WRITE_LEASE_MS, nowMs())
    }
    const casFencing = () => (opts.fencing ? {...opts.fencing, leaseMs: WRITE_LEASE_MS, nowMs: nowMs()} : undefined)

    const persist = (reduced: ReturnType<typeof callReducer>, lastCode: string | null): OutboxOperationRecord => {
      const nextState = reduced.newState
      const state = String(nextState.status ?? row.state)
      const readyWritten = nextState.readyWritten === true || (state === 'WAITING_REPLY' && nextState.readyWritten !== false)
      const readyVerified = row.readyVerified || (state === 'WAITING_REPLY' && nextState.committedReceipt != null && nextState.readyWritten === true)
      const hist = Array.isArray(nextState.history) ? (nextState.history as Array<{from?: unknown, to?: unknown, event?: unknown, attempt?: unknown}>).map(h => ({
        from: String(h.from ?? ''), to: String(h.to ?? ''), event: String(h.event ?? ''), attempt: Number(h.attempt ?? 0),
      })) : row.history
      const receipt = reduced.receipt ?? (isObj(nextState.committedReceipt) ? nextState.committedReceipt : null) ?? (isObj(nextState.receipt) ? nextState.receipt : null)
      const shouldError = state === 'UNKNOWN_REMOTE' || state === 'CONFLICT' || state === 'RETRYABLE' || state === 'REJECTED' || lastCode !== null
      return outboxStore.updateCas(row.operationId, row.casRevision, r => ({
        ...r,
        state, status: state, reducerState: nextState,
        readyWritten: Boolean(readyWritten), readyVerified: Boolean(readyVerified),
        readback: r.readback ? {...r.readback, readyMatched: Boolean(readyVerified)} : null,
        receipt: receipt ?? r.receipt, history: hist,
        lastErrorCode: shouldError ? (lastCode ?? String(reduced.reason || state)) : r.lastErrorCode,
        lastErrorAt: shouldError ? nowIso() : r.lastErrorAt,
      }), nowIso(), casFencing())
    }

    for (let step = 0; step < 48; step++) {
      const fresh = outboxStore.getByOperationId(row.operationId)
      if (fresh && fresh.state === 'REVOKED') { row = fresh; break }
      if (fresh && fresh.state === 'CANCELLED' && String(row.reducerState.status) !== 'CANCELLED') {
        row = fresh
        event = {type: 'cancel'}
      }
      if (cancelledOps.has(row.operationId) || extra.signal?.aborted) {
        if (String(row.reducerState.status) !== 'CANCELLED') event = {type: 'cancel'}
      }
      if (String(row.reducerState.status) === 'CANCELLED' && event.type !== 'cancel') {
        row = outboxStore.getByOperationId(row.operationId) ?? row
        row = { ...row, putCount: counters.putCount } as OutboxOperationRecord & {putCount?: number}
        ;(row as Record<string, unknown>).__counters = counters
        return row
      }

      const reduced = callReducer(row.reducerState, event)
      try {
        row = persist(reduced, null)
      } catch (e) {
        if (e instanceof ExchangeOperationStoreError) throw e
        if (e instanceof ExchangeError && e.code === 'CONFLICT' && e.reason === 'CAS_CONFLICT') {
          const after = outboxStore.getByOperationId(row.operationId)
          if (after) { row = after; continue }
        }
        throw e
      }

      if (opts.stopOnUnknownRemote && row.state === 'UNKNOWN_REMOTE') break
      if (row.state === 'CANCELLED') break
      if (reduced.noOp) break

      const effect = reduced.effect
      if (!effect) {
        if (row.state === 'APPROVED' && row.reducerState.pending == null && !issuedStartUpload) {
          issuedStartUpload = true
          event = {type: 'start-upload'}
          continue
        }
        break
      }

      const etype = String(effect.type ?? '')
      if (etype === 'upload') {
        try {
          const stg = getStaging()
          const items = Array.isArray(effect.items) ? effect.items as Array<{path: string}> : []
          for (const item of items) {
            touchLease()
            if (cancelledOps.has(row.operationId) || extra.signal?.aborted) throw Object.assign(new Error('local-cancel'), {__localCancel: true})
            const file = row.packageFiles.find(f => f.path === item.path)
            if (!file) throw new ExchangeError(409, 'CONFLICT', {reason: 'PACKAGE_FILE_MISSING', next: '包内文件缺失，未继续上传。'})
            writeLocalStagingFile(stg.stagingRoot, row.remotePackagePath + '/' + item.path, file.content)
            const pr = await ports.adapter.put({
              remoteKey: mapping.remoteKey, rootKey: mapping.rootKey, stagingKey: stg.stagingKey,
              relativePath: row.remotePackagePath + '/' + item.path,
            }, extra.signal ? {signal: extra.signal} : {}) as {sha256?: unknown, deduplicated?: unknown} | null
            counters.putCount++
            if (pr && pr.deduplicated === true) counters.deduplicatedCount++
            else counters.uploadedCount++
            if (pr && typeof pr.sha256 === 'string' && pr.sha256.toLowerCase() !== file.sha256.toLowerCase()) {
              throw new RcloneErrorLike('INTEGRITY')
            }
          }
          if (effect.includeManifest !== false) {
            touchLease()
            if (cancelledOps.has(row.operationId) || extra.signal?.aborted) throw Object.assign(new Error('local-cancel'), {__localCancel: true})
            writeLocalStagingFile(stg.stagingRoot, row.remotePackagePath + '/manifest.json', row.manifestJson)
            await ports.adapter.put({
              remoteKey: mapping.remoteKey, rootKey: mapping.rootKey, stagingKey: stg.stagingKey,
              relativePath: row.remotePackagePath + '/manifest.json',
            }, extra.signal ? {signal: extra.signal} : {})
            counters.putCount++
          }
          event = {type: 'uploaded'}
        } catch (e) {
          if (e instanceof ExchangeOperationStoreError) throw e
          if (isObj(e) && e.__localCancel === true) { cancelledOps.add(row.operationId); event = {type: 'cancel'}; continue }
          const code = errorCodeOf(e)
          if (code === 'CANCELLED') { event = {type: 'cancel'}; continue }
          if (code === 'TIMEOUT') event = {type: 'timeout'}
          else if (code === 'CONFLICT' || code === 'INTEGRITY' || code === 'DENIED' || code === 'UNCONFIGURED' || code === 'LIMIT' || code === 'OUT_OF_SCOPE' || code === 'PARTIAL' || code === 'UNKNOWN_REMOTE') {
            event = {type: 'failed', error: {code}}
          } else event = {type: 'failed', error: {code: 'UNKNOWN_REMOTE'}}
          // persist last error code on next persist via event failure reason
        }
        continue
      }

      if (etype === 'readback-verify') {
        try {
          const filesForVerify: Array<{path: string, kind: string, bytes: number, sha256: string}> = []
          const shaByPath = new Map<string, string>()
          for (const f of row.packageFiles) {
            touchLease()
            const pulled = await ports.adapter.pull({
              remoteKey: mapping.remoteKey, rootKey: mapping.rootKey, relativePath: row.remotePackagePath + '/' + f.path,
            }, extra.signal ? {signal: extra.signal} : {}) as {localPath?: string} | null
            if (!pulled || typeof pulled.localPath !== 'string') throw new RcloneErrorLike('UNKNOWN_REMOTE')
            const buf = readFileSync(pulled.localPath)
            const sha = sha256Hex(buf)
            shaByPath.set(f.path, sha)
            filesForVerify.push({path: f.path, kind: f.kind, bytes: buf.byteLength, sha256: sha})
          }
          const allPayloadShaMatch = row.packageFiles.every(f => shaByPath.get(f.path) === f.sha256)
          touchLease()
          const pm = await ports.adapter.pull({
            remoteKey: mapping.remoteKey, rootKey: mapping.rootKey, relativePath: row.remotePackagePath + '/manifest.json',
          }, extra.signal ? {signal: extra.signal} : {}) as {localPath?: string} | null
          if (!pm || typeof pm.localPath !== 'string') throw new RcloneErrorLike('UNKNOWN_REMOTE')
          const manifestBuf = readFileSync(pm.localPath)
          const manifestText = manifestBuf.toString('utf8')
          const actualManifestSha = sha256Hex(manifestBuf)

          const vr = callElement('artifact.manifest', {
            operation: 'verify', manifest: manifestText, files: filesForVerify, expectedManifestHash: row.manifestSha256,
          }, undefined, observer) as unknown as {
            verified: boolean, manifestHashMatched: boolean | null, headerMismatch: boolean,
            missing: string[], unexpected: string[], mismatch: Array<Record<string, unknown>>,
          }
          const verifiedOverall = vr.verified === true && vr.manifestHashMatched !== false && vr.headerMismatch !== true && actualManifestSha === row.manifestSha256 && allPayloadShaMatch
          row = outboxStore.updateCas(row.operationId, row.casRevision, r => ({
            ...r,
            readback: {
              verified: verifiedOverall, manifestSha256: row.manifestSha256, actualRemoteManifestSha256: actualManifestSha,
              manifestHashMatched: vr.manifestHashMatched, fileCount: row.packageFiles.length,
              byteLength: manifestBuf.byteLength, checkedAt: nowIso(),
            },
          }), nowIso(), casFencing())
          event = {
            type: 'readback-verified',
            report: {verified: verifiedOverall, missing: vr.missing ?? [], unexpected: vr.unexpected ?? [], mismatch: vr.mismatch ?? []},
            manifestSha256: row.manifestSha256,
          }
        } catch (e) {
          if (e instanceof ExchangeOperationStoreError) throw e
          const code = errorCodeOf(e)
          if (code === 'CANCELLED') { event = {type: 'cancel'}; continue }
          event = code === 'TIMEOUT' ? {type: 'timeout'} : code === 'NOT_FOUND' ? {type: 'readback-verified', report: {verified: false, missing: row.packageFiles.map(f => f.path), unexpected: [], mismatch: []}, manifestSha256: row.manifestSha256} : {type: 'failed', error: {code: code === 'CONFLICT' || code === 'INTEGRITY' ? code : 'UNKNOWN_REMOTE'}}
        }
        continue
      }

      if (etype === 'write-ready') {
        try {
          touchLease()
          const stg = getStaging()
          writeLocalStagingFile(stg.stagingRoot, row.remotePackagePath + '/READY.json', row.readyJson)
          await ports.adapter.put({
            remoteKey: mapping.remoteKey, rootKey: mapping.rootKey, stagingKey: stg.stagingKey,
            relativePath: row.remotePackagePath + '/READY.json',
          }, extra.signal ? {signal: extra.signal} : {})
          counters.putCount++
          event = {type: 'ready-written'}
        } catch (e) {
          if (e instanceof ExchangeOperationStoreError) throw e
          const code = errorCodeOf(e)
          if (code === 'CANCELLED') event = {type: 'cancel'}
          else if (code === 'TIMEOUT') event = {type: 'timeout'}
          else event = {type: 'failed', error: {code: ['CONFLICT', 'INTEGRITY', 'DENIED', 'UNCONFIGURED', 'LIMIT', 'OUT_OF_SCOPE'].includes(code) ? code : 'UNKNOWN_REMOTE'}}
        }
        continue
      }

      if (etype === 'readback-ready') {
        try {
          touchLease()
          const pr = await ports.adapter.pull({
            remoteKey: mapping.remoteKey, rootKey: mapping.rootKey, relativePath: row.remotePackagePath + '/READY.json',
          }, extra.signal ? {signal: extra.signal} : {}) as {localPath?: string} | null
          const text = pr && typeof pr.localPath === 'string' ? readFileSync(pr.localPath, 'utf8') : ''
          const parsed = JSON.parse(text) as unknown
          const pId = isObj(parsed) && typeof parsed.packageId === 'string' ? parsed.packageId : 'invalid-package'
          const mSha = isObj(parsed) && typeof parsed.manifestSha256 === 'string' ? parsed.manifestSha256.toLowerCase() : '0'.repeat(64)
          event = {
            type: 'ready-verified',
            packageId: ID_RE.test(pId) ? pId : 'invalid-package',
            manifestSha256: HEX_64.test(mSha) ? mSha : '0'.repeat(64),
          }
        } catch (e) {
          if (e instanceof ExchangeOperationStoreError) throw e
          const code = errorCodeOf(e)
          event = code === 'CANCELLED' ? {type: 'cancel'} : code === 'NOT_FOUND' ? {type: 'failed', error: {code: 'UNKNOWN_REMOTE'}} : (code === 'TIMEOUT' ? {type: 'timeout'} : {type: 'failed', error: {code: 'UNKNOWN_REMOTE'}})
        }
        continue
      }

      if (etype === 'inspect-remote') {
        inspectAttempts++
        try {
          const inspected = await inspectRemoteForReducer(row, mapping, extra, touchLease)
          event = inspected
        } catch {
          // Remote still unreadable: stay in persisted UNKNOWN_REMOTE without any write.
          break
        }
        if (inspectAttempts > 4) break
        continue
      }

      // Unknown effect type from reducer: stop safely without executing unlisted side effects.
      break
    }

    row = outboxStore.getByOperationId(row.operationId) ?? row
    ;(row as Record<string, unknown>).__counters = counters
    return row as OutboxOperationRecord & {putCount?: number}
  }

  class RcloneErrorLike extends Error {
    readonly code: string
    constructor(code: string) { super(code); this.code = code }
  }

  function errorCodeOf(e: unknown): string {
    if (isObj(e) && typeof e.code === 'string') return e.code
    return 'UNKNOWN_REMOTE'
  }

  function pullBytesRemote(mapping: ExchangeMappingDto, relPath: string, extra: ExtraOpts): Promise<{buf: Buffer, sha: string}> {
    return (async () => {
      const r = await ports.adapter.pull({remoteKey: mapping.remoteKey, rootKey: mapping.rootKey, relativePath: relPath}, extra.signal ? {signal: extra.signal} : {}) as {localPath?: string} | null
      if (!r || typeof r.localPath !== 'string') throw new RcloneErrorLike('UNKNOWN_REMOTE')
      const buf = readFileSync(r.localPath)
      return {buf, sha: sha256Hex(buf)}
    })()
  }

  async function inspectRemoteForReducer(row: OutboxOperationRecord, mapping: ExchangeMappingDto, extra: ExtraOpts, beforeIo?: () => void): Promise<Record<string, unknown>> {
    const pkgDir = row.remotePackagePath
    beforeIo?.()
    let rootEntries: Array<{name: string, type: string}> = []
    try {
      const l = await ports.adapter.list({remoteKey: mapping.remoteKey, rootKey: mapping.rootKey, relativePath: pkgDir}, extra.signal ? {signal: extra.signal} : {}) as {entries?: Array<{name: string, type: string}>} | null
      rootEntries = Array.isArray(l?.entries) ? l!.entries.map(e => ({name: String(e.name), type: String(e.type)})) : []
    } catch (e) {
      if (errorCodeOf(e) === 'NOT_FOUND') rootEntries = []
      else throw e
    }

    const topFiles = new Set(rootEntries.filter(e => e.type === 'file').map(e => e.name))
    const subDirs = rootEntries.filter(e => e.type === 'dir').map(e => e.name).slice(0, 16)
    const relSet = new Set<string>(topFiles)
    for (const sd of subDirs) {
      try {
        const l = await ports.adapter.list({remoteKey: mapping.remoteKey, rootKey: mapping.rootKey, relativePath: pkgDir + '/' + sd}, extra.signal ? {signal: extra.signal} : {}) as {entries?: Array<{name: string, type: string}>} | null
        for (const e of (l?.entries ?? [])) if (String(e.type) === 'file') relSet.add(sd + '/' + String(e.name))
      } catch (e) { if (errorCodeOf(e) !== 'NOT_FOUND') throw e }
    }

    const items: Array<{path: string, bytes: number, sha256: string}> = []
    for (const f of row.packageFiles) {
      if (!relSet.has(f.path)) continue
      try {
        beforeIo?.()
        const pulled = await pullBytesRemote(mapping, pkgDir + '/' + f.path, extra)
        items.push({path: f.path, bytes: pulled.buf.byteLength, sha256: pulled.sha})
      } catch (e) {
        if (errorCodeOf(e) === 'NOT_FOUND') continue
        throw e
      }
    }

    let manifestSha: string | undefined
    let manifestPresent = relSet.has('manifest.json')
    if (manifestPresent) {
      try { beforeIo?.(); manifestSha = (await pullBytesRemote(mapping, pkgDir + '/manifest.json', extra)).sha } catch (e) { if (errorCodeOf(e) !== 'NOT_FOUND') throw e; manifestPresent = false }
    }

    let readyObj: Record<string, unknown> = {present: false}
    if (relSet.has('READY.json')) {
      try {
        beforeIo?.()
        const pulled = await pullBytesRemote(mapping, pkgDir + '/READY.json', extra)
        const parsed = JSON.parse(pulled.buf.toString('utf8')) as unknown
        readyObj = {
          present: true,
          ...(isObj(parsed) && typeof parsed.manifestSha256 === 'string' && HEX_64.test(parsed.manifestSha256) ? {manifestSha256: parsed.manifestSha256.toLowerCase()} : {}),
          ...(isObj(parsed) && typeof parsed.packageId === 'string' && ID_RE.test(parsed.packageId) ? {packageId: parsed.packageId} : {}),
        }
      } catch (e) { if (errorCodeOf(e) !== 'NOT_FOUND') throw e }
    }

    return {
      type: 'remote-inspected', items, manifestPresent,
      ...(manifestSha ? {manifestSha256: manifestSha} : {}), ready: readyObj,
    }
  }

  type FencingToken = {holder: string, fencingEpoch: number}
  type LeaseAcquireOutcome =
    | {kind: 'lease', fencing: FencingToken}
    | {kind: 'ready', row: OutboxOperationRecord}
    | {kind: 'terminal', row: OutboxOperationRecord}
    | {kind: 'timeout'}

  // Cross-instance short-tx lease acquisition with coalescing wait. Network work NEVER runs inside the
  // lease table transaction; lease acquisition uses fencing epoch so stale writers cannot persist.
  async function acquireOperationLease(operationId: string): Promise<LeaseAcquireOutcome> {
    const holder = 'outbox-' + randomUUID().replace(/-/g, '')
    const sleepMs = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms) })
    for (let round = 0; round < 4; round++) {
      const got = opLocks.acquireLease(operationId, holder, WRITE_LEASE_MS, nowMs())
      if (got.acquired) return {kind: 'lease', fencing: {holder, fencingEpoch: got.fencingEpoch}}
      const start = Date.now()
      while (Date.now() - start < 25000) {
        const fresh = outboxStore.getByOperationId(operationId)
        if (fresh && fresh.readyVerified && (fresh.state === 'READY' || fresh.state === 'WAITING_REPLY')) return {kind: 'ready', row: fresh}
        if (fresh && (fresh.state === 'CANCELLED' || fresh.state === 'REVOKED' || fresh.state === 'CONFLICT')) return {kind: 'terminal', row: fresh}
        const curLease = opLocks.getLease(operationId)
        if (!curLease || curLease.expiresAtMs <= nowMs()) break
        await sleepMs(80)
      }
    }
    return {kind: 'timeout'}
  }

  // ---- send ----
  const SEND_KEYS = ['projectId', 'versionId', 'repoId', 'ref', 'exportId', 'operationId', 'previewId', 'approvedDigest', 'mappingId', 'requestId']

  function nextStepResult(row: OutboxOperationRecord, putCount: number, uploadedCount: number, deduplicatedCount: number, flags: {replayed?: boolean, alreadyReady?: boolean} = {}): Record<string, unknown> {
    void putCount
    const counters = (row as unknown as {__counters?: {putCount: number, uploadedCount: number, deduplicatedCount: number}}).__counters ?? {putCount, uploadedCount, deduplicatedCount}
    return buildSendDto(row, counters, flags)
  }

  async function sendInner(ctx: Context, input: Record<string, unknown>, extra: ExtraOpts): Promise<Record<string, unknown>> {
    const projectId = strField(input.projectId, 'projectId', 128), versionId = strField(input.versionId, 'versionId', 128)
    const approvedDigest = strField(input.approvedDigest, 'approvedDigest', 64).toLowerCase()
    if (!/^[a-f0-9]{64}$/.test(approvedDigest)) throw invalidInput('approvedDigest')
    const refId = input.exportId ?? input.operationId ?? input.previewId
    if (refId === undefined) throw invalidInput('exportId')
    const idStr = strField(refId, 'exportId', 128)
    const reqMappingId = input.mappingId !== undefined ? strField(input.mappingId, 'mappingId', 128) : undefined

    const actor = await subjectOf(ctx, 'write')
    let row = outboxStore.getByIdOrExport(idStr)
    if (!row) throw new ExchangeError(404, 'NOT_FOUND', {next: '发件预览不存在；请先 prepare 生成预览。'})
    if (String(row.scope.projectId) !== projectId || String(row.scope.versionId) !== versionId) {
      throw new ExchangeError(404, 'NOT_FOUND', {next: '发件预览不属于当前项目或版本。'})
    }
    const requestRepoId = input.repoId !== undefined ? strField(input.repoId, 'repoId', 128) : String(row.scope.repoId)
    const requestRef = input.ref !== undefined ? strField(input.ref, 'ref', 256) : String(row.scope.ref)
    if (String(row.owner) !== String(actor)) throw new ExchangeError(404, 'NOT_FOUND', {next: '发件操作不属于当前主体。'})
    if (requestRepoId !== String(row.scope.repoId) || normScopeRef(requestRef) !== normScopeRef(String(row.scope.ref))) {
      throw new ExchangeError(409, 'OUT_OF_SCOPE', {reason: 'OPERATION_SCOPE_MISMATCH', next: '发件操作属于其他仓库或分支；请回到原范围，或在当前范围重新生成预览。', actions: ['switch-scope']})
    }
    await authorizeProject(actor, projectId, versionId, String(row.scope.repoId))

    if (row.manifestSha256.toLowerCase() !== approvedDigest && row.approvedDigest.toLowerCase() !== approvedDigest) {
      throw new ExchangeError(409, 'CONFLICT', {reason: 'APPROVED_DIGEST_MISMATCH', path: 'approvedDigest', next: 'approvedDigest 与预览包摘要不一致；请重新预览后再确认发送。'})
    }
    if (row.approvedDigest.toLowerCase() !== approvedDigest) {
      throw new ExchangeError(409, 'CONFLICT', {reason: 'APPROVED_DIGEST_MISMATCH', path: 'approvedDigest'})
    }
    if (row.state === 'CANCELLED' || row.state === 'REVOKED') {
      throw new ExchangeError(409, row.state === 'CANCELLED' ? 'CANCELLED' : 'CONFLICT', {
        reason: row.state === 'CANCELLED' ? 'OPERATION_CANCELLED' : 'OPERATION_REVOKED_UNSENT',
        next: row.state === 'CANCELLED' ? '该操作已取消，不会执行上传；请重新生成预览。' : '该操作已按未发送撤销（REVOKED），不会执行上传；请重新生成预览。',
      })
    }
    if (!driveEnabled) {
      throw new ExchangeError(503, 'EXCHANGE_DISABLED', {reason: 'DRIVE_UPLOAD_DISABLED', next: 'Drive 上传开关已关闭；本地预览、下载与复制仍可用，未执行上传。', actions: ['use-download-copy']})
    }

    if (row.readyVerified && (row.state === 'READY' || row.state === 'WAITING_REPLY')) {
      return nextStepResult(row, 0, 0, 0, {replayed: true, alreadyReady: true})
    }

    const mapping = resolveMappingForMachine(row, reqMappingId)

    if (row.sensitiveCheck && row.sensitiveCheck.blocked === true) {
      throw new ExchangeError(422, 'DENIED', {reason: 'SENSITIVE_SECRET_BLOCKED', next: '敏感字段检查检出阻断凭据，已拒绝上传；请移除凭据或脱敏后重新生成预览。', actions: ['remove-secrets']})
    }

    // Pre-send live drift verification via T04 verifyBeforeSend (fresh GitHub GETs).
    if (!contextService) throw new ExchangeError(503, 'SOURCE_UNAVAILABLE', {reason: 'T04_CONTEXT_UNAVAILABLE', retryable: true})
    if (row.contextPreviewId) {
      await contextService.verifyBeforeSend(ctx, {projectId, versionId, previewId: row.contextPreviewId}, extra)
    }

    if (cancelledOps.has(row.operationId)) {
      throw new ExchangeError(409, 'CANCELLED', {next: '操作已被取消，未执行上传。'})
    }

    cancelledOps.delete(row.operationId)
    const leaseRes = await acquireOperationLease(row.operationId)
    if (leaseRes.kind === 'ready') return {...nextStepResult(leaseRes.row, 0, 0, 0, {replayed: true, alreadyReady: true}), coalesced: true}
    if (leaseRes.kind === 'terminal') return {...nextStepResult(leaseRes.row, 0, 0, 0, {replayed: true}), coalesced: true}
    if (leaseRes.kind === 'timeout') {
      throw new ExchangeError(409, 'CONFLICT', {reason: 'OPERATION_WRITE_IN_PROGRESS', retryable: true, next: '同一发件包正由另一窗口或实例执行写入；请稍后查询 status 或重试，未重复上传。', actions: ['refresh-status', 'retry-later']})
    }
    const fencing = leaseRes.fencing
    try {
      row = outboxStore.getByOperationId(row.operationId) ?? row
      if (row.state === 'CANCELLED' || row.state === 'REVOKED') {
        throw new ExchangeError(409, 'CONFLICT', {reason: 'OPERATION_NOT_SENDABLE', next: '操作已处于取消/撤销状态，未执行上传。'})
      }
      if (row.readyVerified && (row.state === 'READY' || row.state === 'WAITING_REPLY')) {
        return nextStepResult(row, 0, 0, 0, {replayed: true, alreadyReady: true})
      }
      row = outboxStore.updateCas(row.operationId, row.casRevision, r => ({...r, mappingId: mapping.mappingId, remoteKey: mapping.remoteKey, rootKey: mapping.rootKey}), nowIso(), {...fencing, leaseMs: WRITE_LEASE_MS, nowMs: nowMs()})

      const st = String(row.reducerState.status ?? row.state)
      let initialEvent: Record<string, unknown>
      let stopOnUnknown = true
      if (st === 'DRAFT') initialEvent = {type: 'approve'}
      else if (st === 'UNKNOWN_REMOTE' || st === 'PARTIAL' || st === 'RETRYABLE') { initialEvent = {type: 'start-upload'}; stopOnUnknown = false }
      else if (st === 'APPROVED') { initialEvent = {type: 'start-upload'} }
      else {
        throw new ExchangeError(409, 'CONFLICT', {reason: 'OPERATION_STATE_CONFLICT', next: `当前操作状态 ${st} 不可直接 send；请查询 status 或用 recover。`})
      }

      const outRow = await runMachine(row, initialEvent, ctx, mapping, extra, {stopOnUnknownRemote: stopOnUnknown, fencing})
      const counters = (outRow as unknown as {__counters?: {putCount: number, uploadedCount: number, deduplicatedCount: number}}).__counters
      return buildSendDto(outRow, counters ?? {putCount: 0, uploadedCount: 0, deduplicatedCount: 0}, {})
    } finally {
      opLocks.releaseLease(row.operationId, fencing.holder, fencing.fencingEpoch)
    }
  }

  async function send(ctx: Context, input: unknown, extra: ExtraOpts = {}): Promise<Record<string, unknown>> {
    requireEnabled()
    if (!originTrusted(ctx, true)) throw new ExchangeError(403, 'ORIGIN_REFUSED', {reason: 'ORIGIN_REFUSED', next: '请从 Host 同源页面发起请求。'})
    await subjectOf(ctx, 'write')
    const o = checkBody(input, SEND_KEYS, ['projectId', 'versionId', 'approvedDigest'])
    const actorId = ctx.actor ?? ''
    void actorId
    // Coalesce concurrent identical send calls on the same export/operation into one execution.
    const key = JSON.stringify([o.exportId ?? o.operationId ?? o.previewId, String(o.approvedDigest), ctx.request?.csrf ?? '', ctx.actor ?? ''])
    const existing = inFlightSends.get(key)
    if (existing) return existing
    const p = sendInner(ctx, o, extra).finally(() => { inFlightSends.delete(key) })
    inFlightSends.set(key, p)
    return p
  }

  // ---- status / download ----
  function statusDto(row: OutboxOperationRecord): Record<string, unknown> {
    const ok = row.readyVerified && (row.state === 'READY' || row.state === 'WAITING_REPLY')
    return {
      schemaVersion: 1,
      operationId: row.operationId, exportId: row.exportId, packageId: row.packageId, handoffId: row.handoffId,
      contextPreviewId: row.contextPreviewId, state: row.state, status: row.state, ok,
      ready: row.readyVerified, readyVerified: row.readyVerified, readyWritten: row.readyWritten,
      retryable: Boolean(row.reducerState.retryable), reason: String(row.reducerState.reason ?? ''),
      lastErrorCode: row.lastErrorCode, casRevision: row.casRevision,
      manifestSha256: row.manifestSha256, approvedDigest: row.approvedDigest, sizeBytes: row.sizeBytes,
      goal: row.goal, title: row.title, replyPath: row.replyPath, remotePackagePath: row.remotePackagePath,
      launchText: row.launchText, sensitiveCheck: row.sensitiveCheck, summary: row.summary,
      canDownload: true, canCopy: true, stages: row.history, warnings: row.warnings, gaps: row.gaps,
      delivery: {uploaded: row.readyWritten, dispatched: false, geminiRead: false, peerAccepted: false},
      peerRead: false, trust: 'unverified', createdAt: row.createdAt, updatedAt: row.updatedAt, next: nextForState(row.state),
    }
  }

  async function status(ctx: Context, query: unknown): Promise<Record<string, unknown>> {
    requireEnabled()
    if (!originTrusted(ctx, false)) throw new ExchangeError(403, 'ORIGIN_REFUSED', {next: '请从 Host 同源页面访问。'})
    const o = checkBody(query, ['projectId', 'versionId', 'repoId', 'ref', 'operationId', 'exportId'], ['projectId', 'versionId'])
    const actor = await subjectOf(ctx, 'read')
    const projectId = strField(o.projectId, 'projectId', 128), versionId = strField(o.versionId, 'versionId', 128)
    const id = o.operationId ?? o.exportId
    if (id === undefined) throw invalidInput('operationId')
    const row = outboxStore.getByIdOrExport(strField(id, 'operationId', 128))
    if (!row || String(row.scope.projectId) !== projectId || String(row.scope.versionId) !== versionId
      || (o.repoId !== undefined && String(row.scope.repoId) !== String(o.repoId))
      || (o.ref !== undefined && row.scope.ref !== String(o.ref))) {
      throw new ExchangeError(404, 'NOT_FOUND', {next: '发件操作不存在或不属于当前项目/版本。'})
    }
    await authorizeProject(actor, projectId, versionId, String(row.scope.repoId))
    return statusDto(row)
  }

  async function download(ctx: Context, query: unknown): Promise<Record<string, unknown>> {
    requireEnabled()
    if (!originTrusted(ctx, false)) throw new ExchangeError(403, 'ORIGIN_REFUSED', {next: '请从 Host 同源页面访问。'})
    const o = checkBody(query, ['projectId', 'versionId', 'repoId', 'ref', 'operationId', 'exportId'], ['projectId', 'versionId'])
    const actor = await subjectOf(ctx, 'read')
    const projectId = strField(o.projectId, 'projectId', 128), versionId = strField(o.versionId, 'versionId', 128)
    const id = o.operationId ?? o.exportId
    if (id === undefined) throw invalidInput('operationId')
    const row = outboxStore.getByIdOrExport(strField(id, 'operationId', 128))
    if (!row || String(row.scope.projectId) !== projectId || String(row.scope.versionId) !== versionId
      || (o.repoId !== undefined && String(row.scope.repoId) !== String(o.repoId))
      || (o.ref !== undefined && row.scope.ref !== String(o.ref))) {
      throw new ExchangeError(404, 'NOT_FOUND', {next: '发件操作不存在或不属于当前项目/版本。'})
    }
    await authorizeProject(actor, projectId, versionId, String(row.scope.repoId))

    const files: Array<{path: string, content: string, bytes: number, sha256: string, kind: 'text'}> = row.packageFiles.map(f => ({...f}))
    files.push({path: 'manifest.json', content: row.manifestJson, bytes: Buffer.byteLength(row.manifestJson, 'utf8'), sha256: sha256Hex(Buffer.from(row.manifestJson, 'utf8')), kind: 'text'})
    if (row.readyWritten) files.push({path: 'READY.json', content: row.readyJson, bytes: Buffer.byteLength(row.readyJson, 'utf8'), sha256: row.readySha256, kind: 'text'})
    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))

    const zipBytes = buildStoredZip(files.map(f => ({path: f.path, content: f.content})))
    const zipBuffer = Buffer.from(zipBytes)
    return {
      schemaVersion: 1, operationId: row.operationId, exportId: row.exportId, packageId: row.packageId, handoffId: row.handoffId,
      state: row.state, ready: row.readyVerified, readyWritten: row.readyWritten,
      launchText: row.launchText, filename: 'handoff-' + row.packageId + '.zip',
      files, manifestJson: row.manifestJson, readyJson: row.readyWritten ? row.readyJson : null,
      zipBase64: zipBuffer.toString('base64'), zipSha256: sha256Hex(zipBuffer), sizeBytes: zipBuffer.byteLength,
      delivery: {downloadOnly: true, dispatched: false},
    }
  }

  // ---- recover ----
  const RECOVER_KEYS = ['projectId', 'versionId', 'repoId', 'ref', 'operationId', 'exportId', 'action', 'retry', 'cancel', 'requestId']

  async function recover(ctx: Context, input: unknown, extra: ExtraOpts = {}): Promise<Record<string, unknown>> {
    requireEnabled()
    if (!originTrusted(ctx, true)) throw new ExchangeError(403, 'ORIGIN_REFUSED', {next: '请从 Host 同源页面发起请求。'})
    const actor = await subjectOf(ctx, 'write')
    const o = checkBody(input, RECOVER_KEYS, ['projectId', 'versionId'])
    const projectId = strField(o.projectId, 'projectId', 128), versionId = strField(o.versionId, 'versionId', 128)
    let action: 'retry' | 'cancel' | 'inspect' | 'restart-resume' | null = null
    if (o.action !== undefined) {
      const a = strField(o.action, 'action', 16)
      if (a === 'retry' || a === 'cancel') action = a
      else if (a === 'restart-resume') action = 'restart-resume'
      else if (a === 'inspect' || a === 'verify') action = 'inspect'
      else throw invalidInput('action')
    }
    if (o.retry !== undefined) {
      if (typeof o.retry !== 'boolean') throw invalidInput('retry')
      if (o.retry) { if (action && action !== 'retry') throw invalidInput('action'); action = 'retry' }
    }
    if (o.cancel !== undefined) {
      if (typeof o.cancel !== 'boolean') throw invalidInput('cancel')
      if (o.cancel) { if (action && action !== 'cancel') throw invalidInput('action'); action = 'cancel' }
    }
    if (!action) throw invalidInput('action')
    const id = o.operationId ?? o.exportId
    if (id === undefined) throw invalidInput('operationId')
    let row = outboxStore.getByIdOrExport(strField(id, 'operationId', 128))
    if (!row || String(row.scope.projectId) !== projectId || String(row.scope.versionId) !== versionId) {
      throw new ExchangeError(404, 'NOT_FOUND', {next: '操作不存在或不属于当前项目/版本。'})
    }
    await authorizeProject(actor, projectId, versionId, String(row.scope.repoId))

    if (action === 'cancel') {
      cancelledOps.add(row.operationId)
      if (row.state === 'CANCELLED') {
        return {schemaVersion: 1, action: 'cancel', ok: false, operationId: row.operationId, exportId: row.exportId, state: 'CANCELLED', status: 'CANCELLED', remoteCleaned: false, reason: 'CANCELLED_NO_REMOTE_CLEANUP', casRevision: row.casRevision, next: nextForState('CANCELLED')}
      }
      const red = callReducer(row.reducerState, {type: 'cancel'})
      row = outboxStore.updateCas(row.operationId, row.casRevision, r => ({
        ...r, reducerState: red.newState, state: 'CANCELLED', status: 'CANCELLED',
        reason: red.reason, lastErrorCode: r.lastErrorCode, lastErrorAt: r.lastErrorAt,
        history: Array.isArray(red.newState.history) ? (red.newState.history as Array<{from: unknown, to: unknown, event: unknown, attempt: unknown}>).map(h => ({from: String(h.from ?? ''), to: String(h.to ?? ''), event: String(h.event ?? ''), attempt: Number(h.attempt ?? 0)})) : r.history,
      }), nowIso())
      return {
        schemaVersion: 1, action: 'cancel', ok: false, operationId: row.operationId, exportId: row.exportId,
        state: 'CANCELLED', status: 'CANCELLED', remoteCleaned: false, reason: 'CANCELLED_NO_REMOTE_CLEANUP',
        casRevision: row.casRevision, launchText: row.launchText, next: nextForState('CANCELLED'),
      }
    }

    if (row.state === 'CANCELLED' || row.state === 'REVOKED') {
      const st0 = row.state
      return {schemaVersion: 1, action, ok: false, operationId: row.operationId, exportId: row.exportId, state: st0, status: st0, remoteCleaned: false, reason: st0 === 'CANCELLED' ? 'CANCELLED_NO_REMOTE_CLEANUP' : 'REVOKED_UNSENT_NO_UPLOAD', casRevision: row.casRevision, next: nextForState(st0)}
    }
    if ((action === 'retry' || action === 'restart-resume') && !driveEnabled) {
      throw new ExchangeError(503, 'EXCHANGE_DISABLED', {next: '上传开关已关闭，不能重试上传；可先执行 inspect 只读查证。'})
    }
    if (row.readyVerified && (row.state === 'READY' || row.state === 'WAITING_REPLY')) {
      return {schemaVersion: 1, action, ok: true, operationId: row.operationId, exportId: row.exportId, state: row.state, status: row.state, ready: true, readyVerified: true, manifestSha256: row.manifestSha256, launchText: row.launchText, alreadyReady: true, casRevision: row.casRevision, next: nextForState(row.state)}
    }

    const leaseRes = await acquireOperationLease(row.operationId)
    if (leaseRes.kind === 'ready') {
      const f = leaseRes.row
      return {schemaVersion: 1, action, ok: true, operationId: f.operationId, exportId: f.exportId, state: f.state, status: f.state, ready: true, readyVerified: true, manifestSha256: f.manifestSha256, launchText: f.launchText, alreadyReady: true, casRevision: f.casRevision, next: nextForState(f.state)}
    }
    if (leaseRes.kind === 'terminal') {
      const f = leaseRes.row
      return {schemaVersion: 1, action, ok: false, operationId: f.operationId, exportId: f.exportId, state: f.state, status: f.state, ready: f.readyVerified, casRevision: f.casRevision, next: nextForState(f.state)}
    }
    if (leaseRes.kind === 'timeout') {
      return {schemaVersion: 1, action, ok: false, operationId: row.operationId, exportId: row.exportId, state: row.state, status: row.state, ready: row.readyVerified, retryable: true, casRevision: row.casRevision, next: '并发恢复正在进行中，请查询最新状态后重试。'}
    }
    const fencing = leaseRes.fencing
    try {
      row = outboxStore.getByOperationId(row.operationId) ?? row
      const mapping = resolveMappingForMachine(row)
      const st = String(row.reducerState.status ?? row.state)
      let initialEvent: Record<string, unknown>
      if (action === 'restart-resume') {
        if (st === 'DRAFT') initialEvent = {type: 'approve'}
        else if (st === 'APPROVED') initialEvent = {type: 'start-upload'}
        else if (st === 'UNKNOWN_REMOTE' || st === 'PARTIAL') initialEvent = {type: 'retry'}
        else if (st === 'RETRYABLE') initialEvent = {type: 'retry'}
        else initialEvent = {type: 'response-lost'}
      } else if (action === 'inspect' || st === 'UNKNOWN_REMOTE' || st === 'PARTIAL' || st === 'RETRYABLE') {
        initialEvent = {type: 'retry'}
      } else if (st === 'DRAFT') initialEvent = {type: 'approve'}
      else initialEvent = {type: 'retry'}

      const outRow = await runMachine(row, initialEvent, ctx, mapping, extra, {stopOnUnknownRemote: false, fencing})
      const fresh = outboxStore.getByOperationId(row.operationId) ?? outRow
      return {
        ...buildSendDto(fresh, (outRow as unknown as {__counters?: {putCount: number, uploadedCount: number, deduplicatedCount: number}}).__counters ?? {putCount: 0, uploadedCount: 0, deduplicatedCount: 0}),
        action, remoteCleaned: false,
      }
    } catch (e) {
      if (e instanceof ExchangeError && e.code === 'CONFLICT' && (e.reason === 'CAS_CONFLICT')) {
        const fresh = outboxStore.getByOperationId(row.operationId) ?? row
        return {schemaVersion: 1, action, ok: false, operationId: fresh.operationId, exportId: fresh.exportId, state: fresh.state, status: fresh.state, ready: fresh.readyVerified, retryable: true, casRevision: fresh.casRevision, next: '并发更新导致本次恢复未生效，请查询最新状态后重试。'}
      }
      throw e
    } finally {
      opLocks.releaseLease(row.operationId, fencing.holder, fencing.fencingEpoch)
    }
  }

  // ---- associateReply / listReplies ----
  const REPLY_ASSOC_KEYS = [
    'projectId', 'versionId', 'repoId', 'ref', 'requestId', 'stagingId', 'stagingIds',
    'operationId', 'outboxOperationId', 'exportId', 'handoffId', 'replyTo', 'sourceCommit', 'partial', 'notes',
  ] as const

  function wireCodeForStatus(status: number): string {
    if (status === 404) return 'NOT_FOUND'
    if (status === 409) return 'CONFLICT'
    if (status === 403) return 'DENIED'
    return 'INVALID_INPUT'
  }

  async function associateReply(ctx: Context, input: unknown, extra: ExtraOpts = {}): Promise<Record<string, unknown>> {
    void extra
    requireEnabled()
    if (!originTrusted(ctx, true)) throw new ExchangeError(403, 'ORIGIN_REFUSED', {next: '请从 Host 同源页面发起请求。'})
    const actor = await subjectOf(ctx, 'write')
    const o = checkBody(input, REPLY_ASSOC_KEYS, ['projectId', 'versionId', 'requestId'])
    const projectId = strField(o.projectId, 'projectId', 128), versionId = strField(o.versionId, 'versionId', 128)
    const requestId = strField(o.requestId, 'requestId', 128)
    const repoIdIn = optStrField(o.repoId, 'repoId', 128), refIn = o.ref !== undefined ? refName(o.ref) : undefined

    let stagingIds: string[] = []
    if (o.stagingId !== undefined) stagingIds.push(strField(o.stagingId, 'stagingId', 128))
    if (o.stagingIds !== undefined) {
      if (!Array.isArray(o.stagingIds)) throw invalidInput('stagingIds')
      for (const x of o.stagingIds) stagingIds.push(strField(x, 'stagingIds', 128))
    }
    stagingIds = [...new Set(stagingIds)].sort()
    if (stagingIds.length === 0) throw invalidInput('stagingId')
    if (stagingIds.length > 40) throw invalidInput('stagingIds')

    const {repoId: authRepoId} = await authorizeProject(actor, projectId, versionId, repoIdIn)
    const repoId = repoIdIn ?? authRepoId

    const infos = stagingIds.map(sid => loadOwnStaged(sid, actor, projectId, versionId, repoId, refIn))
    const hasPkg = infos.some(i => String(i.rec.view?.entryKind) === 'package')
    if (hasPkg && infos.length > 1) {
      throw new ExchangeError(422, 'INVALID_INPUT', {reason: 'MIXED_PACKAGE_AND_LOOSE', next: '整包回交请单独选择一个包 stagingId，散件可多选但需同类型。'})
    }

    const requestedOperationId = o.operationId ?? o.outboxOperationId
    const operationId = requestedOperationId !== undefined ? strField(requestedOperationId, 'operationId', 128) : undefined
    const exportId = optStrField(o.exportId, 'exportId', 128)
    const handoffId = optStrField(o.handoffId, 'handoffId', 128)
    const explicitReplyTo = optStrField(o.replyTo, 'replyTo', 128)
    const sourceCommitInput = o.sourceCommit !== undefined ? (() => { const s = strField(o.sourceCommit, 'sourceCommit', 64); if (!HEX_40_OR_64.test(s)) throw invalidInput('sourceCommit'); return s.toLowerCase() })() : undefined
    const partialInput = o.partial === undefined ? undefined : (() => { if (typeof o.partial !== 'boolean') throw invalidInput('partial'); return o.partial })()

    let replyInfo: {
      kind: string, packageId: string | null, replyTo: string | null, replySourceCommit: string | null,
      complete: boolean, verified: boolean, readyPresent: boolean, readyMatched: boolean | null,
      partial: boolean, gaps: string[], replySha256: string, replyManifestSha256: string | null, summaryText: string,
    }

    if (hasPkg) {
      const info = infos[0]!
      const lp = info.rec.localPath!
      const pkgRoot = statSync(lp).isDirectory() ? lp : dirname(lp)
      const memberFiles: Array<{rel: string, full: string}> = []
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const full = join(dir, name)
          const st = lstatSync(full)
          if (st.isSymbolicLink()) throw new ExchangeError(422, 'OUT_OF_SCOPE', {reason: 'SYMLINK_IN_REPLY', next: '回交包内存在符号链接，拒绝读取。'})
          if (st.isDirectory()) walk(full)
          else if (st.isFile()) memberFiles.push({rel: relative(pkgRoot, full).split(sep).join('/'), full})
          if (memberFiles.length > 200) throw new ExchangeError(422, 'LIMIT', {reason: 'REPLY_TOO_MANY_FILES'})
        }
      }
      walk(pkgRoot)
      const manifestEntry = memberFiles.find(m => m.rel.toLowerCase() === 'manifest.json')
      if (!manifestEntry) {
        throw new ExchangeError(422, 'PARTIAL', {
          reason: 'MISSING_MANIFEST_PARTIAL', retryable: true,
          next: '回交包缺少 manifest.json，保持 PARTIAL 状态，不降级为散件；补齐 manifest/READY 后重新扫描选择。',
          actions: ['keep-partial', 'rescan-inbox'],
        })
      }
      const manifestText = readFileSync(manifestEntry.full, 'utf8')
      const manifestBuf = readFileSync(manifestEntry.full)
      const readyEntry = memberFiles.find(m => m.rel.toLowerCase() === 'ready.json')
      const readyText = readyEntry ? readFileSync(readyEntry.full, 'utf8') : null
      const payloadFiles = memberFiles.filter(m => m !== manifestEntry && m !== readyEntry).map(m => {
        const b = readFileSync(m.full)
        return {path: m.rel, data: b}
      })
      if (payloadFiles.reduce((a, f) => a + f.data.byteLength, 0) > 20 * 1024 * 1024) throw new ExchangeError(422, 'LIMIT', {next: '回交包超过 20 MiB 检查上限。'})

      let check: ReturnType<typeof inspectExchangePackage>
      try {
        let readyObjForCheck: Record<string, unknown> | null = null
        if (readyText) { try { const pr = JSON.parse(readyText); if (isObj(pr)) readyObjForCheck = pr } catch { readyObjForCheck = null } }
        check = inspectExchangePackage({manifest: manifestText, files: payloadFiles, ready: readyObjForCheck, ...(observer ? {onElementCall: observer} : {})})
      } catch (e) {
        if (e instanceof ExchangeError) throw e
        throw new ExchangeError(422, 'PARTIAL', {reason: 'REPLY_PACKAGE_CHECK_PARTIAL', next: '回交包清单或方向字段不符合包检查要求，保持 PARTIAL 且不降级散件。'})
      }
      if (check.status === 'CONFLICT') {
        throw new ExchangeError(409, 'CONFLICT', {
          reason: check.reason || 'REPLY_INTEGRITY_CONFLICT',
          next: '回交包载荷与 manifest 摘要不匹配（CONFLICT）；原关联记录保持不变，请核对来源包后重新下载。',
          actions: ['inspect-conflict'],
        })
      }

      let manifestObj: Record<string, unknown> = {}
      try { const m = JSON.parse(manifestText); if (isObj(m)) manifestObj = m } catch { throw new ExchangeError(422, 'PARTIAL', {reason: 'MANIFEST_INVALID_PARTIAL', next: 'manifest.json 不是有效 JSON，保持 PARTIAL。'}) }
      const taskEntry = memberFiles.find(m => m.rel.toLowerCase() === 'task.json')
      let taskObj: Record<string, unknown> = {}
      if (taskEntry) { try { const t = JSON.parse(readFileSync(taskEntry.full, 'utf8')); if (isObj(t)) taskObj = t } catch { /* advisory */ } }

      const mReplyTo = typeof manifestObj.replyTo === 'string' && manifestObj.replyTo ? manifestObj.replyTo : null
      const tReplyTo = typeof taskObj.replyTo === 'string' && taskObj.replyTo ? taskObj.replyTo : null
      const replyTo = mReplyTo ?? tReplyTo ?? explicitReplyTo ?? null
      const gaps = check.complete ? [] : [check.reason || 'MISSING_READY_PARTIAL']
      if (mReplyTo && tReplyTo && mReplyTo !== tReplyTo) gaps.push('REPLY_TO_MISMATCH')
      const sourceObj = isObj(manifestObj.source) ? manifestObj.source : (isObj(taskObj.source) ? taskObj.source : null)
      const sourceCommit = sourceObj && typeof sourceObj.commit === 'string' ? sourceObj.commit.toLowerCase() : (sourceCommitInput ?? null)
      const replyPackageId = typeof manifestObj.packageId === 'string' ? manifestObj.packageId : null
      const unfinished = Array.isArray(taskObj.unfinished) ? taskObj.unfinished.length > 0 : false

      replyInfo = {
        kind: 'package', packageId: replyPackageId, replyTo, replySourceCommit: sourceCommit,
        complete: check.complete === true, verified: check.verified === true,
        readyPresent: check.readyPresent === true, readyMatched: typeof check.readyMatched === 'boolean' ? check.readyMatched : null,
        partial: !check.complete || unfinished, gaps,
        replySha256: sha256Hex(manifestBuf), replyManifestSha256: sha256Hex(manifestBuf),
        summaryText: `包回交：${memberFiles.length} 个文件，READY=${check.readyPresent ? '有' : '缺'}，清单核验=${check.complete ? '一致' : '未完成'}（信任级别未核实）。`,
      }
    } else {
      const hashes: string[] = []
      let totalBytes = 0
      const names: string[] = []
      for (const info of infos) {
        const lp = info.rec.localPath!
        assertReadableFile(lp)
        const buf = readFileSync(lp)
        if (sha256Hex(buf) !== String(info.rec.contentSha256).toLowerCase()) {
          throw new ExchangeError(422, 'INTEGRITY', {reason: 'STAGED_DIGEST_MISMATCH', next: '散件暂存字节摘要已变化，拒绝关联。'})
        }
        if (!isUtf8TextBuffer(buf)) {
          throw new ExchangeError(422, 'OUT_OF_SCOPE', {reason: 'BINARY_REPLY_NOT_TEXT', next: '散件为二进制内容；请作为包或文档导出文本后再关联。'})
        }
        totalBytes += buf.byteLength
        if (totalBytes > 10 * 1024 * 1024) throw new ExchangeError(422, 'LIMIT', {next: '回交散件文本超过 10 MiB 上限。'})
        hashes.push(sha256Hex(buf))
        names.push(String(info.rec.view?.name ?? basename(lp)))
      }
      hashes.sort()
      const combinedSha = sha256Hex(hashes.join('\n'))
      const textJoin = infos.map(i => { try { return readFileSync(i.rec.localPath!, 'utf8').slice(0, 600) } catch { return '' } }).join('\n').slice(0, 800)
      replyInfo = {
        kind: infos.length === 1 && infos[0]!.rec.view?.entryKind === 'docs-export' ? 'docs' : 'loose',
        packageId: null, replyTo: explicitReplyTo ?? null,
        replySourceCommit: sourceCommitInput ?? null,
        complete: false, verified: false, readyPresent: false, readyMatched: null,
        partial: partialInput ?? true, gaps: [],
        replySha256: combinedSha, replyManifestSha256: null,
        summaryText: `散件/文档回交（${names.length} 个文件，${totalBytes} B，未核实）：${redactHandoffText(textJoin, 240)}`,
      }
    }

    // Build target candidates in this project+version scope from T05 outbox ops and R8.1 handoffs.
    const opRows = outboxStore.listOperations({projectId, versionId})
    const candidates: Array<{operationId: string | null, handoffId: string, packageId: string | null, commitSha: string | null, taskKey: TaskKey | null}> = []
    const seenHandoff = new Set<string>()
    for (const r of opRows) {
      if (r.taskKey || true) {
        candidates.push({operationId: r.operationId, handoffId: r.handoffId, packageId: r.packageId, commitSha: r.commitSha, taskKey: r.taskKey ?? null})
        seenHandoff.add(r.handoffId)
      }
    }
    try {
      const listFn = cs.handoffs.listByScope
      const hList = listFn ? await listFn.call(cs.handoffs, {projectId: projectId as Id, versionId: versionId as Id, repoId: repoId as Id, ref: refIn ?? infos[0]!.ref}) : []
      for (const h of hList) {
        const hh = h?.handoff
        if (!hh || String(hh.scope.projectId) !== projectId || String(hh.scope.versionId) !== versionId || seenHandoff.has(hh.handoffId)) continue
        candidates.push({operationId: null, handoffId: hh.handoffId, packageId: null, commitSha: hh.baseSha, taskKey: hh.taskKey ?? null})
        seenHandoff.add(hh.handoffId)
      }
    } catch { /* R8.1 handoff list optional */ }

    let resolvedOperationId = operationId
    if (!resolvedOperationId && exportId) {
      const orow = outboxStore.getByExportId(exportId)
      if (orow) resolvedOperationId = orow.operationId
    }

    const decision = buildReplyLinkDecision({
      reply: replyInfo, candidates,
      requested: {
        ...(resolvedOperationId !== undefined ? {operationId: resolvedOperationId} : {}),
        ...(handoffId !== undefined ? {handoffId} : {}),
        ...(explicitReplyTo !== undefined ? {replyTo: explicitReplyTo} : {}),
      },
    })
    if (!decision.ok) {
      throw new ExchangeError(decision.status, wireCodeForStatus(decision.status), {
        reason: decision.code,
        next: decision.status === 404 ? '未找到对应的已存在交接目标（不跨项目泄漏，也不自动猜测关联）；请核对 handoffId/operationId 后手选。' : '回交 replyTo 与手选目标冲突；请核对后重试。',
        actions: ['choose-reply-target'],
      })
    }
    if (!decision.linked) {
      return {
        schemaVersion: 1, linked: false, state: decision.state, reason: decision.reason,
        requestId, linkWritten: false, candidates: decision.candidates, next: decision.next,
      }
    }

    const target = decision.target
    const effectiveOperationId = target.operationId ?? ('r81:' + target.handoffId)
    const ref = refIn ?? (opRows.find(r => r.operationId === target.operationId)?.scope.ref ?? infos[0]!.ref)
    const taskKey = target.taskKey ?? null
    const scopeKey = JSON.stringify([projectId, versionId, repoId, ref])
    const requestKey = JSON.stringify([String(actor), projectId, versionId, requestId])
    const requestDigest = sha256Hex(canonicalJson({
      v: 1, actor: String(actor), projectId, versionId, stagingIds,
      target: {operationId: resolvedOperationId ?? null, handoffId: handoffId ?? null, replyTo: explicitReplyTo ?? null},
      partial: partialInput ?? null, sourceCommit: sourceCommitInput ?? null, replySha256: replyInfo.replySha256,
    }))

    const linkId = 'rl-' + sha256Hex('link:' + requestKey + ':' + decision.target.handoffId + ':' + replyInfo.replySha256).slice(0, 24)
    const dto: Record<string, unknown> = {
      schemaVersion: 1, linkId, requestId,
      linked: true, operationId: effectiveOperationId, handoffId: target.handoffId,
      packageId: target.packageId, taskKey,
      round: 0, replyRound: 0,
      replyPackageId: replyInfo.packageId, replySha256: replyInfo.replySha256, replyManifestSha256: replyInfo.replyManifestSha256,
      replyKind: decision.replyKind, loose: decision.loose, demotedToLoose: false,
      quality: decision.quality, state: decision.quality === 'PARTIAL' ? 'PARTIAL' : 'LINKED',
      trust: decision.trust, complete: decision.complete, verified: decision.verified,
      readyPresent: decision.readyPresent, readyMatched: decision.readyMatched,
      staleBaseline: decision.staleBaseline, baselineStatus: decision.baselineStatus,
      sourceCommit: decision.sourceCommit, outboxCommitSha: decision.outboxCommitSha,
      partial: decision.partial, gaps: decision.gaps, warnings: decision.warnings, summary: replyInfo.summaryText,
      stagingIds, snapshotApplied: false, dispatched: false, createdAt: nowIso(),
      next: '回交已关联为未核实材料（第 ' + '当前轮次' + ' 轮）；确认前需经既有回执预览与人工确认，不会自动改 Snapshot 或提升验证等级。',
    }
    const saved = outboxStore.insertReplyLink({
      linkId, requestKey, requestDigest, owner: String(actor), scopeKey,
      projectId, versionId, repoId, ref, operationId: effectiveOperationId,
      handoffId: target.handoffId, quality: decision.quality,
      replyPackageId: replyInfo.packageId, replySha256: replyInfo.replySha256,
      dto: {...dto, next: '回交已关联为未核实材料；确认前需经既有回执预览与人工确认，不会自动改 Snapshot 或提升验证等级。'},
      createdAt: String(dto.createdAt),
    })
    const outDto = {...saved.dto, replayed: saved.replayed, deduplicated: saved.deduplicated}
    return outDto
  }

  async function listReplies(ctx: Context, query: unknown): Promise<Record<string, unknown>> {
    requireEnabled()
    if (!originTrusted(ctx, false)) throw new ExchangeError(403, 'ORIGIN_REFUSED', {next: '请从 Host 同源页面访问。'})
    const o = checkBody(query, ['projectId', 'versionId', 'repoId', 'ref', 'operationId', 'handoffId'], ['projectId', 'versionId'])
    const actor = await subjectOf(ctx, 'read')
    const projectId = strField(o.projectId, 'projectId', 128), versionId = strField(o.versionId, 'versionId', 128)
    await authorizeProject(actor, projectId, versionId)
    const operationId = optStrField(o.operationId, 'operationId', 128), handoffId = optStrField(o.handoffId, 'handoffId', 128)
    if (operationId === undefined && handoffId === undefined) throw invalidInput('operationId')
    const items = outboxStore.listReplyLinks({
      projectId, versionId,
      ...(operationId !== undefined ? {operationId} : {}),
      ...(handoffId !== undefined && operationId === undefined ? {handoffId} : {}),
    })
    return {schemaVersion: 1, projectId, versionId, operationId: operationId ?? null, handoffId: handoffId ?? null, count: items.length, rounds: items, items}
  }

  return {
    prepare,
    send,
    status,
    download,
    recover,
    associateReply,
    linkReply: associateReply,
    listReplies,
  }
}

export type ExchangeOutboxService = ReturnType<typeof createExchangeOutboxService>
