import {normalizeInboxScan} from './exchange-inbox.ts'
import type {InboxUiScan} from './exchange-inbox.ts'

// R8.2 T06 shared Gemini exchange workspace model, session-persisted memory and ONE HTTP service
// client reused by Workbench, Task/DAG and Chat. Pure / browser-safe (no React or Node imports).

export const EXCHANGE_ENTRY_POINTS = ['workbench', 'task', 'dag', 'chat'] as const
export type ExchangeEntryPoint = typeof EXCHANGE_ENTRY_POINTS[number]
export const EXCHANGE_DIALOG_MODES = ['overview', 'inbox', 'outbox', 'reply'] as const
export type ExchangeDialogMode = typeof EXCHANGE_DIALOG_MODES[number]
export type WorkspaceLang = 'zh-CN' | 'en' | 'zh'

export type WorkspaceScope = {subject?: string, projectId?: string, versionId?: string, repoId?: string, ref?: string}

export type WorkspaceListItem = {id: string, label: string, detail: string}
export type KnownOperationRef = {operationId: string, packageId: string}
export type StagedMaterialRef = {stagingId: string, name: string, source: string, size: number}
export type MaterialConfirmationRef = {stagingId: string, previewId: string, snapshotRevision: number}

export type ExchangeWorkspaceMemory = {
  contextPreviewId: string
  exportId: string
  approvedDigest: string
  previewFingerprint: string
  operationId: string
  packageId: string
  handoffId: string
  commitSha: string
  treeSha: string
  packageRef: string
  launchText: string
  contextMarkdown: string
  notes: string
  mappingInboxId: string
  mappingOutboxId: string
  stagedIds: string[]
  attachmentIds: string[]
  stagedMaterials: StagedMaterialRef[]
  materialConfirmations: MaterialConfirmationRef[]
  lastRef: string
  outboxState: string
  inboxSummary: WorkspaceListItem[]
  inboxIssues: WorkspaceListItem[]
  knownOperations: KnownOperationRef[]
}

export type StorageLike = {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
}

const STORAGE_PREFIX = 't06-exchange-memory:'
const STRING_FIELDS: ReadonlyArray<string> = [
  'contextPreviewId', 'exportId', 'approvedDigest', 'previewFingerprint', 'operationId', 'packageId', 'handoffId', 'commitSha', 'treeSha', 'packageRef',
  'launchText', 'contextMarkdown', 'notes', 'mappingInboxId', 'mappingOutboxId', 'lastRef', 'outboxState',
]

function sanitizeListItems(v: unknown): WorkspaceListItem[] {
  if (!Array.isArray(v)) return []
  const out: WorkspaceListItem[] = []
  for (const x of v.slice(0, 60)) {
    if (!x || typeof x !== 'object') continue
    const o = x as Record<string, unknown>
    if (typeof o.id !== 'string') continue
    out.push({id: o.id.slice(0, 160), label: String(o.label ?? '').slice(0, 200), detail: String(o.detail ?? '').slice(0, 240)})
  }
  return out
}

function sanitizeMemory(raw: unknown): ExchangeWorkspaceMemory {
  const out: ExchangeWorkspaceMemory = {
    contextPreviewId: '', exportId: '', approvedDigest: '', previewFingerprint: '', operationId: '', packageId: '', handoffId: '', commitSha: '',
    treeSha: '', packageRef: '', launchText: '', contextMarkdown: '', notes: '', mappingInboxId: '', mappingOutboxId: '',
    stagedIds: [], attachmentIds: [], stagedMaterials: [], materialConfirmations: [], lastRef: '', outboxState: '', inboxSummary: [], inboxIssues: [], knownOperations: [],
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const rec = raw as Record<string, unknown>
    for (const k of STRING_FIELDS) {
      const v = rec[k]
      if (typeof v === 'string') {
        const clean = v.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').slice(0, k === 'notes' ? 32000 : k === 'contextMarkdown' ? 48000 : 20000)
        Object.assign(out, {[k]: clean})
      }
    }
    if (Array.isArray(rec.stagedIds)) out.stagedIds = rec.stagedIds.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 128).slice(0, 64)
    if (Array.isArray(rec.attachmentIds)) out.attachmentIds = [...new Set(rec.attachmentIds.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 128))].slice(0, 64)
    if (Array.isArray(rec.stagedMaterials)) {
      out.stagedMaterials = rec.stagedMaterials.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object' && typeof (x as {stagingId?: unknown}).stagingId === 'string'))
        .slice(0, 64).map(x => ({stagingId: String(x.stagingId).slice(0, 128), name: String(x.name ?? x.stagingId).slice(0, 240),
          source: String(x.source ?? 'inbox').slice(0, 240), size: Math.max(0, Number(x.size) || 0)}))
    }
    if (Array.isArray(rec.materialConfirmations)) {
      out.materialConfirmations = rec.materialConfirmations.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object' && typeof (x as {stagingId?: unknown}).stagingId === 'string'))
        .slice(0, 64).map(x => ({stagingId: String(x.stagingId).slice(0, 128), previewId: String(x.previewId ?? '').slice(0, 160),
          snapshotRevision: Math.max(0, Number(x.snapshotRevision) || 0)}))
    }
    out.inboxSummary = sanitizeListItems(rec.inboxSummary)
    out.inboxIssues = sanitizeListItems(rec.inboxIssues)
    if (Array.isArray(rec.knownOperations)) {
      out.knownOperations = rec.knownOperations.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object' && typeof (x as {operationId?: unknown}).operationId === 'string'))
        .slice(0, 40).map(x => ({operationId: String(x.operationId).slice(0, 128), packageId: String(x.packageId ?? '').slice(0, 80)}))
    }
  }
  return out
}

export function defaultStorage(): StorageLike | null {
  try {
    if (typeof sessionStorage !== 'undefined') return sessionStorage
  } catch { /* storage unavailable (SSR/privacy mode) */ }
  return null
}

export function normalizeWorkspaceRef(ref: unknown): string {
  const raw = typeof ref === 'string' && ref.trim() ? ref.trim() : 'main'
  return raw.replace(/^refs\/heads\//, '').replace(/^heads\//, '')
}

// Memory belongs to the exact actor and repository/ref scope. Older project/version-only keys are
// deliberately not migrated: their branch is unknowable and restoring them could authorize a cross-branch send.
export function scopeKeyOfWorkspace(scope: WorkspaceScope): string {
  return JSON.stringify([String(scope.subject ?? ''), String(scope.projectId ?? ''), String(scope.versionId ?? ''), String(scope.repoId ?? ''), normalizeWorkspaceRef(scope.ref)])
}

export function outboxPreviewFingerprint(input: {
  scope: WorkspaceScope
  contextPreviewId: string
  attachmentIds: readonly string[]
  notes: string
  mappingId: string
}): string {
  return JSON.stringify([
    String(input.scope.subject ?? ''), String(input.scope.projectId ?? ''), String(input.scope.versionId ?? ''), String(input.scope.repoId ?? ''), normalizeWorkspaceRef(input.scope.ref),
    input.contextPreviewId, [...input.attachmentIds].sort(), input.notes, input.mappingId,
  ])
}

export function loadWorkspaceMemory(storage: StorageLike | null | undefined, scopeKey: string): ExchangeWorkspaceMemory {
  const st = storage ?? defaultStorage()
  if (!st) return sanitizeMemory(null)
  try {
    const raw = st.getItem(STORAGE_PREFIX + scopeKey)
    if (!raw) return sanitizeMemory(null)
    return sanitizeMemory(JSON.parse(raw) as unknown)
  } catch {
    return sanitizeMemory(null)
  }
}

export function saveWorkspaceMemory(storage: StorageLike | null | undefined, scopeKey: string, patch: Partial<ExchangeWorkspaceMemory>): ExchangeWorkspaceMemory {
  const next = sanitizeMemory({...loadWorkspaceMemory(storage, scopeKey), ...patch})
  const st = storage ?? defaultStorage()
  if (st) {
    try { st.setItem(STORAGE_PREFIX + scopeKey, JSON.stringify(next)) } catch { /* quota/refusal never breaks UI */ }
  }
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('tally:exchange-memory', {detail: {scopeKey}}))
    }
  } catch { /* non-DOM environment */ }
  return next
}

export function nextStepForWorkspaceMemory(memory: {packageId?: string, exportId?: string, contextPreviewId?: string, outboxState?: string}, lang: WorkspaceLang = 'zh-CN'): string {
  const zh = lang !== 'en'
  if (memory.outboxState === 'READY' || memory.outboxState === 'WAITING_REPLY') {
    return zh
      ? '下一步：复制启动词或下载交接包交给 Gemini；收到回交后在“核对回报/回交”页关联（READY 不代表对方已读）。'
      : 'Next: copy launch text or download the package for Gemini; link replies on Check reply when they arrive (READY is not peer acceptance).'
  }
  if (memory.exportId && memory.packageId) {
    return zh
      ? '下一步：核对目标、敏感字段与启动词，人工确认后才上传（也可先复制或下载导出文件）。'
      : 'Next: review goal, sensitive-field check and launch text; upload only on explicit confirmation (or copy/download first).'
  }
  if (memory.contextPreviewId) {
    return zh
      ? '下一步：核对基线与暂存附件后生成发件预览（不上传）。'
      : 'Next: review baseline and staged attachments, then build an outbox preview (no upload).'
  }
  return zh
    ? '下一步：检查更新或从已推送提交生成上下文预览（只打开预览）。'
    : 'Next: check updates or build a context preview from the pushed commit (opens preview only).'
}

export function buildWorkspaceEntrySummary(input: {
  scope: WorkspaceScope
  memory: Partial<ExchangeWorkspaceMemory> | Record<string, unknown>
  entryPoint: ExchangeEntryPoint
  mode?: ExchangeDialogMode
  lang?: WorkspaceLang
}): {packageText: string, branchText: string, nextStepText: string} {
  void input.entryPoint
  const m = input.memory as Partial<ExchangeWorkspaceMemory>
  const packageText = typeof m.packageId === 'string' && m.packageId
    ? m.packageId
    : (typeof m.contextPreviewId === 'string' && m.contextPreviewId ? m.contextPreviewId : '')
  const branchText = String(m.packageRef || input.scope.ref || m.lastRef || 'main')
  const nextStepText = nextStepForWorkspaceMemory({
    packageId: String(m.packageId ?? ''),
    exportId: String(m.exportId ?? ''),
    contextPreviewId: String(m.contextPreviewId ?? ''),
    outboxState: String(m.outboxState ?? ''),
  }, input.lang ?? 'zh-CN')
  return {packageText, branchText, nextStepText}
}

export type WorkbenchBucketItem = {id: string, label: string, detail: string, source: 'inbox' | 'outbox', packageId?: string}

export function buildWorkbenchBuckets(input: {
  scanItems?: ReadonlyArray<Record<string, unknown>>
  opsStatuses?: ReadonlyArray<Record<string, unknown>>
}): {inbox: WorkbenchBucketItem[], waitingReply: WorkbenchBucketItem[], issues: WorkbenchBucketItem[]} {
  const inbox: WorkbenchBucketItem[] = []
  const waitingReply: WorkbenchBucketItem[] = []
  const issues: WorkbenchBucketItem[] = []
  for (const item of input.scanItems ?? []) {
    if (!item || typeof item !== 'object') continue
    const status = String(item.status ?? '')
    const id = String(item.itemKey ?? item.id ?? item.name ?? '')
    const label = String(item.name ?? id)
    const detail = String(item.reason ?? item.conflictReason ?? item.entryKind ?? status)
    const entry: WorkbenchBucketItem = {id, label, detail: status + (detail && detail !== status ? ' · ' + detail : ''), source: 'inbox'}
    if (status === 'CONFLICT' || status === 'PARTIAL' || item.limitExceeded === true) issues.push(entry)
    else inbox.push(entry)
  }
  for (const op of input.opsStatuses ?? []) {
    if (!op || typeof op !== 'object') continue
    const id = String(op.operationId ?? '')
    const st = String(op.state ?? op.status ?? '')
    const packageId = String(op.packageId ?? '')
    const entry: WorkbenchBucketItem = {id, label: packageId || id, detail: st + (op.reason ? ' · ' + String(op.reason) : ''), source: 'outbox', packageId}
    if (st === 'READY' || st === 'WAITING_REPLY') waitingReply.push(entry)
    else if (st === 'UNKNOWN_REMOTE' || st === 'CONFLICT' || st === 'PARTIAL' || st === 'RETRYABLE' || st === 'REJECTED') issues.push(entry)
  }
  return {inbox, waitingReply, issues}
}

export class ExchangeWorkspaceClientError extends Error {
  readonly status: number
  readonly code: string
  readonly next: string
  readonly reason?: string | undefined
  readonly retryable: boolean

  constructor(status: number, code: string, opts: {next?: string, reason?: string, retryable?: boolean} = {}) {
    super(code)
    this.name = 'ExchangeWorkspaceClientError'
    this.status = status
    this.code = code
    this.next = opts.next ?? '请核对当前状态后重试。'
    this.reason = opts.reason
    this.retryable = opts.retryable === true
  }
}

function pickDefined(src: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of keys) if (src[k] !== undefined) out[k] = src[k]
  return out
}

const MAPPING_QUERY_KEYS = ['projectId', 'versionId']
const SCAN_KEYS = ['projectId', 'versionId', 'repoId', 'ref', 'mappingId', 'remoteKey', 'rootKey', 'cursor', 'limit']
const DOWNLOAD_KEYS = ['projectId', 'versionId', 'repoId', 'ref', 'mappingId', 'itemIds', 'requestId', 'exportFormat']
const CTX_PREVIEW_KEYS = ['projectId', 'versionId', 'repoId', 'ref', 'taskKey', 'phase', 'taskId', 'commit', 'pushReceipt', 'historyMode', 'revision', 'requestId', 'lang', 'handoffMode']
const PREPARE_KEYS = [
  'projectId', 'versionId', 'repoId', 'ref', 'taskKey', 'phase', 'taskId', 'contextPreviewId', 'previewId',
  'handoffId', 'commit', 'attachmentIds', 'notes', 'background', 'expectedOutput', 'peer', 'lang', 'title',
  'locale', 'requestId', 'mappingId', 'historyMode',
]
const SEND_KEYS = ['projectId', 'versionId', 'repoId', 'ref', 'exportId', 'operationId', 'previewId', 'approvedDigest', 'mappingId', 'requestId']
const STATUS_KEYS = ['projectId', 'versionId', 'operationId', 'exportId']
const RECOVER_KEYS = ['projectId', 'versionId', 'repoId', 'ref', 'operationId', 'exportId', 'action', 'retry', 'cancel', 'requestId']
const ASSOC_KEYS = ['projectId', 'versionId', 'repoId', 'ref', 'requestId', 'stagingId', 'stagingIds', 'operationId', 'outboxOperationId', 'exportId', 'handoffId', 'replyTo', 'sourceCommit', 'partial']
const REPLIES_KEYS = ['projectId', 'versionId', 'operationId', 'handoffId']

export function formatWorkspaceClientProblem(e: unknown, lang: WorkspaceLang = 'zh-CN'): string {
  const zh = lang !== 'en'
  if (e instanceof ExchangeWorkspaceClientError) {
    if (e.code === 'UNCONFIGURED' || e.code === 'EXCHANGE_DISABLED') {
      return zh ? `${e.code}：未配置交换映射或功能未启用。${e.next}` : `${e.code}: Exchange is not configured. ${e.next}`
    }
    return `${e.code}：${e.next}`
  }
  return zh ? '请求未完成：请检查会话、网络或配置后重试。' : 'Request did not complete: check session, network or configuration and retry.'
}

export function createExchangeWorkspaceClient(options: {
  fetchLike?: (url: string, init?: RequestInit) => Promise<Response>
  baseUrl?: string
  csrfToken?: string
} = {}) {
  const baseUrl = options.baseUrl ?? '/api/v1'
  const fetchLike = options.fetchLike ?? ((url: string, init?: RequestInit) => fetch(url, init))
  let csrfCache: string | null = options.csrfToken || null

  async function csrf(): Promise<string> {
    if (csrfCache) return csrfCache
    const res = await fetchLike(baseUrl + '/session', {method: 'GET', credentials: 'same-origin'})
    const body = await res.json().catch(() => null) as unknown
    if (!res.ok || !body || typeof body !== 'object' || !(body as {session?: {csrfToken?: unknown}}).session
      || typeof (body as {session: {csrfToken?: unknown}}).session.csrfToken !== 'string') {
      throw new ExchangeWorkspaceClientError(res.status || 401, 'SESSION_REQUIRED', {next: '会话已过期，请重新登录。', retryable: false})
    }
    csrfCache = (body as {session: {csrfToken: string}}).session.csrfToken
    return csrfCache
  }

  function problemFrom(parsed: unknown, status: number): ExchangeWorkspaceClientError {
    const e = parsed && typeof parsed === 'object' ? (parsed as {error?: unknown}).error : null
    const eo = e && typeof e === 'object' ? e as Record<string, unknown> : {}
    const code = typeof eo.code === 'string' ? eo.code : 'EXCHANGE_REQUEST_FAILED'
    const rawNext = typeof eo.next === 'string' && eo.next.length <= 500 && !/[A-Za-z]:\\/.test(eo.next) && !/\/home\//.test(eo.next) ? eo.next : undefined
    return new ExchangeWorkspaceClientError(status, code, {
      ...(rawNext !== undefined ? {next: rawNext} : {}),
      ...(typeof eo.reason === 'string' ? {reason: eo.reason} : {}),
      retryable: eo.retryable === true,
    })
  }

  async function post(path: string, body: Record<string, unknown>, keys: readonly string[]): Promise<Record<string, unknown>> {
    const token = await csrf()
    const res = await fetchLike(baseUrl + path, {
      method: 'POST', credentials: 'same-origin',
      headers: {'content-type': 'application/json', 'x-csrf-token': token},
      body: JSON.stringify(pickDefined(body, keys)),
    })
    const parsed = await res.json().catch(() => null) as unknown
    if (!res.ok || !parsed || typeof parsed !== 'object') throw problemFrom(parsed, res.status)
    return parsed as Record<string, unknown>
  }

  async function get(path: string): Promise<Record<string, unknown>> {
    const res = await fetchLike(baseUrl + path, {method: 'GET', credentials: 'same-origin'})
    const parsed = await res.json().catch(() => null) as unknown
    if (!res.ok || !parsed || typeof parsed !== 'object') throw problemFrom(parsed, res.status)
    return parsed as Record<string, unknown>
  }

  function queryString(q: Record<string, unknown>): string {
    const sp = new URLSearchParams()
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && String(v) !== '') sp.set(k, String(v))
    const s = sp.toString()
    return s ? '?' + s : ''
  }

  return {
    async listMappings(query: Record<string, unknown>): Promise<Record<string, unknown>[]> {
      const res = await get('/continuity/exchange/mappings' + queryString(pickDefined(query, MAPPING_QUERY_KEYS)))
      if (Array.isArray((res as {items?: unknown}).items)) return (res as {items: Record<string, unknown>[]}).items
      return []
    },
    async scanInbox(body: Record<string, unknown>): Promise<InboxUiScan> {
      const res = await post('/continuity/exchange/scan', body, SCAN_KEYS)
      return normalizeInboxScan(res)
    },
    downloadInbox: (body: Record<string, unknown>) => post('/continuity/exchange/download', body, DOWNLOAD_KEYS),
    contextPreview: (body: Record<string, unknown>) => post('/continuity/exchange/context-preview', body, CTX_PREVIEW_KEYS),
    getContextPreview: (query: Record<string, unknown>) => get('/continuity/exchange/context-preview' + queryString(pickDefined(query, ['projectId', 'versionId', 'previewId', 'exportId', 'handoffId']))),
    prepareOutbox: (body: Record<string, unknown>) => post('/continuity/exchange/prepare', body, PREPARE_KEYS),
    sendOutbox: (body: Record<string, unknown>) => post('/continuity/exchange/send', body, SEND_KEYS),
    outboxStatus: (query: Record<string, unknown>) => get('/continuity/exchange/status' + queryString(pickDefined(query, STATUS_KEYS))),
    recoverOutbox: (body: Record<string, unknown>) => post('/continuity/exchange/recover', body, RECOVER_KEYS),
    downloadOutbox: (query: Record<string, unknown>) => get('/continuity/exchange/package-download' + queryString(pickDefined(query, STATUS_KEYS))),
    associateReply: (body: Record<string, unknown>) => post('/continuity/exchange/reply-associate', body, ASSOC_KEYS),
    listReplies: (query: Record<string, unknown>) => get('/continuity/exchange/replies' + queryString(pickDefined(query, REPLIES_KEYS))),
  }
}

export type ExchangeWorkspaceClient = ReturnType<typeof createExchangeWorkspaceClient>
