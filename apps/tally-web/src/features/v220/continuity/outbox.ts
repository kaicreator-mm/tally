import type {Lang} from '../../../i18n/v220/W02/index.ts'

// R8.2 T05 browser-safe Web outbox model, formatters and CSRF HTTP client.
// Never renders local paths or raw server error text; never uploads or executes material in browser.

const UNSAFE_KEYS = new Set([
  'localPath', 'rootPath', 'stagingRoot', 'privateStagingRoot', 'stagingBaseDir',
  'executable', 'argv', 'command', 'configPath', 'homeDir', 'tempDir',
])

function stripUnsafe(value: unknown, depth = 0): unknown {
  if (depth > 12) return null
  if (Array.isArray(value)) return value.map(v => stripUnsafe(v, depth + 1))
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (UNSAFE_KEYS.has(k) || v === undefined) continue
      out[k] = stripUnsafe(v, depth + 1)
    }
    return out
  }
  if (typeof value === 'string') return value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').slice(0, 20000)
  return value ?? null
}

export function normalizeOutboxView(raw: unknown): Record<string, unknown> {
  const o = stripUnsafe(raw)
  return o && typeof o === 'object' && !Array.isArray(o) ? o as Record<string, unknown> : {}
}

export function formatSizeBytes(bytes: unknown): string {
  const n = typeof bytes === 'number' && Number.isFinite(bytes) && bytes >= 0 ? bytes : 0
  if (n < 1024) return `${Math.round(n)} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`
  return `${(n / (1024 * 1024)).toFixed(2)} MiB`
}

export const OUTBOX_STATE_LABELS: Record<string, readonly [string, string]> = {
  DRAFT: ['草稿预览（未上传）', 'Draft preview (not uploaded)'],
  APPROVED: ['已确认待上传', 'Approved, waiting upload'],
  UPLOADING: ['正在上传载荷与清单', 'Uploading payload and manifest'],
  VERIFYING: ['正在回读核对摘要', 'Verifying remote readback digests'],
  READY: ['已写 READY 并回读匹配', 'READY written and read back'],
  WAITING_REPLY: ['包已 READY，等待回交', 'Package READY, waiting for reply'],
  UNKNOWN_REMOTE: ['远端结果未知（需先查证）', 'Remote state unknown (inspect first)'],
  PARTIAL: ['部分完成', 'Partial'],
  RETRYABLE: ['可重试', 'Retryable'],
  CONFLICT: ['远端冲突（未覆盖）', 'Remote conflict (not overwritten)'],
  REJECTED: ['已拒绝', 'Rejected'],
  CANCELLED: ['已取消后续动作', 'Cancelled subsequent steps'],
}

export function formatOutboxState(state: unknown, lang: Lang | string): string {
  const pair = OUTBOX_STATE_LABELS[String(state)] ?? [String(state || '未知'), String(state || 'Unknown')]
  return lang === 'en' ? pair[1] : pair[0]
}

export function formatOutboxSummary(view: unknown, lang: Lang | string): {
  goal: string, size: string, sensitive: string, replyPath: string, status: string, notice: string,
} {
  const zh = lang !== 'en'
  const v = view && typeof view === 'object' ? view as Record<string, unknown> : {}
  const sum = v.summary && typeof v.summary === 'object' ? v.summary as Record<string, unknown> : {}
  const goal = String(v.goal ?? sum.goal ?? (zh ? '（未提供目标摘要）' : '(no goal summary)'))
  const size = formatSizeBytes(v.sizeBytes ?? v.size ?? 0)
  const sc = v.sensitiveCheck && typeof v.sensitiveCheck === 'object' ? v.sensitiveCheck as Record<string, unknown> : null
  let sensitive = zh ? '敏感字段检查：尚未检查' : 'Sensitive field check: not run'
  if (sc) {
    if (sc.blocked === true) sensitive = zh ? `敏感字段检查：发现 ${Number(sc.secretFindingCount ?? 0)} 处阻断凭据（禁止上传）` : `Sensitive check: ${Number(sc.secretFindingCount ?? 0)} blocking credential(s) (upload blocked)`
    else sensitive = zh ? `敏感字段检查通过（阻断凭据 0 处）${Number(sc.pathFindingCount ?? 0) > 0 ? '，路径信息已脱敏' : ''}` : `Sensitive field check passed (0 blocking secrets)${Number(sc.pathFindingCount ?? 0) > 0 ? ', local paths redacted' : ''}`
  }
  const replyPath = String(v.replyPath ?? (zh ? '未配置' : 'Unconfigured'))
  const status = formatOutboxState(v.state ?? v.status ?? 'DRAFT', lang)
  const notice = zh
    ? '发件不会自动推送给 Gemini；READY 只表示包已完整写入并回读一致，不代表 Gemini 已读、接单或执行。'
    : 'Sending never auto-notifies Gemini; READY only means the package is complete and verified on readback, not that Gemini has read or accepted it.'
  return {goal, size, sensitive, replyPath, status, notice}
}

export type CopyFallbackResult =
  | {ok: true, copied: true, text: string}
  | {ok: false, copied: false, code: 'CLIPBOARD_FAILED', fallback: string, manualText: string, message: string}

export async function copyLaunchTextWithFallback(
  text: string,
  clipboardWrite?: ((text: string) => Promise<unknown>) | undefined,
): Promise<CopyFallbackResult> {
  try {
    if (typeof clipboardWrite !== 'function') throw new Error('CLIPBOARD_UNAVAILABLE')
    await clipboardWrite(text)
    return {ok: true, copied: true, text}
  } catch {
    return {
      ok: false, copied: false, code: 'CLIPBOARD_FAILED',
      fallback: 'manual-copy-and-download', manualText: text,
      message: '剪贴板写入未成功：请在文本框中手动复制，或点击“下载交接包”保存后附加给 Gemini。',
    }
  }
}

export type OutboxBrowserClient = {
  prepare: (body: Record<string, unknown>) => Promise<Record<string, unknown>>
  send: (body: Record<string, unknown>) => Promise<Record<string, unknown>>
  status: (query: Record<string, unknown>) => Promise<Record<string, unknown>>
  recover: (body: Record<string, unknown>) => Promise<Record<string, unknown>>
  download: (query: Record<string, unknown>) => Promise<Record<string, unknown>>
  associateReply: (body: Record<string, unknown>) => Promise<Record<string, unknown>>
  listReplies: (query: Record<string, unknown>) => Promise<Record<string, unknown>>
  clipboardWrite?: (text: string) => Promise<unknown>
  saveDownload?: (bundle: Record<string, unknown>) => Promise<void> | void
}

const PREPARE_KEYS = ['projectId', 'versionId', 'repoId', 'ref', 'taskKey', 'phase', 'taskId', 'contextPreviewId', 'previewId', 'handoffId', 'commit', 'attachmentIds', 'notes', 'background', 'expectedOutput', 'peer', 'lang', 'title', 'locale', 'requestId', 'mappingId', 'historyMode']
const SEND_KEYS = ['projectId', 'versionId', 'repoId', 'ref', 'exportId', 'operationId', 'previewId', 'approvedDigest', 'mappingId', 'requestId']
const RECOVER_KEYS = ['projectId', 'versionId', 'repoId', 'ref', 'operationId', 'exportId', 'action', 'retry', 'cancel', 'requestId']
const ASSOC_KEYS = ['projectId', 'versionId', 'repoId', 'ref', 'requestId', 'stagingId', 'stagingIds', 'operationId', 'outboxOperationId', 'exportId', 'handoffId', 'replyTo', 'sourceCommit', 'partial']
const STATUS_KEYS = ['projectId', 'versionId', 'operationId', 'exportId']
const REPLIES_KEYS = ['projectId', 'versionId', 'operationId', 'handoffId']

function pick(src: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of keys) if (src[k] !== undefined) out[k] = src[k]
  return out
}

function qs(query: Record<string, unknown>): string {
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) sp.set(k, String(v))
  const s = sp.toString()
  return s ? '?' + s : ''
}

export function createOutboxClient(options: {
  fetchLike?: (url: string, init?: RequestInit) => Promise<Response>
  baseUrl?: string
} = {}): OutboxBrowserClient {
  const baseUrl = options.baseUrl ?? '/api/v1'
  const fetchLike = options.fetchLike ?? ((url: string, init?: RequestInit) => fetch(url, init))
  let csrfToken: string | null = null

  async function csrf(): Promise<string> {
    if (csrfToken) return csrfToken
    const res = await fetchLike(baseUrl + '/session', {method: 'GET', credentials: 'same-origin'})
    const body = await res.json().catch(() => null) as unknown
    if (!res.ok || !body || typeof body !== 'object' || !(body as {session?: {csrfToken?: unknown}}).session
      || typeof (body as {session: {csrfToken?: unknown}}).session.csrfToken !== 'string') {
      throw Object.assign(new Error('SESSION_REQUIRED'), {code: 'SESSION_REQUIRED'})
    }
    csrfToken = (body as {session: {csrfToken: string}}).session.csrfToken
    return csrfToken
  }

  async function post(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const token = await csrf()
    const res = await fetchLike(baseUrl + path, {
      method: 'POST', credentials: 'same-origin',
      headers: {'content-type': 'application/json', 'x-csrf-token': token}, body: JSON.stringify(body),
    })
    const parsed = await res.json().catch(() => null) as unknown
    if (!res.ok || !parsed || typeof parsed !== 'object') {
      const e = parsed && typeof parsed === 'object' ? (parsed as {error?: unknown}).error : null
      const code = e && typeof e === 'object' && typeof (e as {code?: unknown}).code === 'string' ? (e as {code: string}).code : 'OUTBOX_REQUEST_FAILED'
      const next = e && typeof e === 'object' && typeof (e as {next?: unknown}).next === 'string' ? (e as {next: string}).next : undefined
      throw Object.assign(new Error(code), {code, ...(next ? {next} : {}), status: res.status})
    }
    return parsed as Record<string, unknown>
  }

  async function get(path: string): Promise<Record<string, unknown>> {
    const res = await fetchLike(baseUrl + path, {method: 'GET', credentials: 'same-origin'})
    const parsed = await res.json().catch(() => null) as unknown
    if (!res.ok || !parsed || typeof parsed !== 'object') {
      const e = parsed && typeof parsed === 'object' ? (parsed as {error?: unknown}).error : null
      const code = e && typeof e === 'object' && typeof (e as {code?: unknown}).code === 'string' ? (e as {code: string}).code : 'OUTBOX_GET_FAILED'
      throw Object.assign(new Error(code), {code, status: res.status})
    }
    return parsed as Record<string, unknown>
  }

  return {
    prepare: body => post('/continuity/exchange/prepare', pick(body, PREPARE_KEYS)),
    send: body => post('/continuity/exchange/send', pick(body, SEND_KEYS)),
    status: query => get('/continuity/exchange/status' + qs(pick(query, STATUS_KEYS))),
    recover: body => post('/continuity/exchange/recover', pick(body, RECOVER_KEYS)),
    download: query => get('/continuity/exchange/package-download' + qs(pick(query, STATUS_KEYS))),
    associateReply: body => post('/continuity/exchange/reply-associate', pick(body, ASSOC_KEYS)),
    listReplies: query => get('/continuity/exchange/replies' + qs(pick(query, REPLIES_KEYS))),
  }
}
