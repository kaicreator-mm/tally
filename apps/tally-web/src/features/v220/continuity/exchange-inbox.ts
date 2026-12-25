// R8.2 T02 Web inbox pure view-model and browser HTTP client.
// Browser-safe, no JSX/Node imports. Logical scope, mappingId and itemIds only; never renders paths.

export const INBOX_UI_STATUSES = ['NEW', 'UPDATED', 'IMPORTED', 'CONFLICT', 'PARTIAL'] as const
export type InboxUiStatus = typeof INBOX_UI_STATUSES[number]

export type InboxUiItem = {
  itemKey: string
  sourceId: string | null
  weakIdentity: boolean
  name: string
  relativePath: string
  entryKind: 'loose' | 'package' | 'docs'
  size: number
  modTime: string | null
  sha256: string | null
  revision: string
  status: InboxUiStatus
  readyPresent?: boolean | undefined
  memberCount?: number | undefined
  limitExceeded: boolean
  downloadable: boolean
  conflictReason?: string | null | undefined
  reason?: string | null | undefined
  limitations: string[]
  exportFormat?: 'txt' | 'md' | 'pdf' | undefined
}

export type InboxUiCoverage = {
  status: 'complete' | 'partial'
  truncated: boolean
  gaps: string[]
}

export type InboxUiScan = {
  schemaVersion: 1
  scanId: string
  mappingId: string
  scope: {projectId: string, versionId: string, repoId?: string, ref?: string}
  state: 'COMPLETED' | 'PARTIAL' | 'CANCELLED'
  complete: boolean
  partial: boolean
  cancelled: boolean
  cursorAdvanced: boolean
  watermark: string | null
  coverage: InboxUiCoverage
  items: InboxUiItem[]
  total: number
  nextCursor: string | null
  counts: Record<'new' | 'updated' | 'imported' | 'conflict' | 'partial' | 'unchanged' | 'limitExceeded' | 'totalSeen', number>
  offline: boolean
  reason: string
  next: string
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const strOrNull = (v: unknown): string | null => typeof v === 'string' ? v : null
const safeText = (v: unknown, fallback = ''): string => typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f]/g, '').slice(0, 512) : fallback
const nonNeg = (v: unknown): number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0

function normalizeStatus(v: unknown): InboxUiStatus {
  return (INBOX_UI_STATUSES as readonly string[]).includes(String(v)) ? (v as InboxUiStatus) : 'NEW'
}

export function normalizeInboxItem(raw: unknown): InboxUiItem {
  const o = isObj(raw) ? raw : {}
  const itemKey = safeText(o.itemKey)
  const entryKind = o.entryKind === 'package' || o.entryKind === 'docs' ? o.entryKind : 'loose'
  const status = normalizeStatus(o.status)
  const limitExceeded = o.limitExceeded === true
  const out: InboxUiItem = {
    itemKey, sourceId: strOrNull(o.sourceId), weakIdentity: o.weakIdentity === true,
    name: safeText(o.name), relativePath: safeText(o.relativePath), entryKind,
    size: nonNeg(o.size), modTime: strOrNull(o.modTime),
    sha256: typeof o.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(o.sha256) ? o.sha256.toLowerCase() : null,
    revision: safeText(o.revision), status, limitExceeded,
    downloadable: o.downloadable !== false && !limitExceeded && status !== 'CONFLICT',
    conflictReason: o.conflictReason === null || typeof o.conflictReason === 'string' ? (o.conflictReason as string | null) : null,
    reason: o.reason === null || typeof o.reason === 'string' ? (o.reason as string | null) : null,
    limitations: Array.isArray(o.limitations) ? o.limitations.filter((x): x is string => typeof x === 'string').slice(0, 20) : [],
  }
  if (typeof o.readyPresent === 'boolean') out.readyPresent = o.readyPresent
  if (typeof o.memberCount === 'number') out.memberCount = nonNeg(o.memberCount)
  if (o.exportFormat === 'txt' || o.exportFormat === 'md' || o.exportFormat === 'pdf') out.exportFormat = o.exportFormat
  return out
}

export function normalizeInboxScan(raw: unknown): InboxUiScan {
  const o = isObj(raw) ? raw : {}
  const items = Array.isArray(o.items) ? o.items.map(normalizeInboxItem).filter(i => i.itemKey) : []
  const scopeRaw = isObj(o.scope) ? o.scope : {}
  const covRaw = isObj(o.coverage) ? o.coverage : {}
  const countsRaw = isObj(o.counts) ? o.counts : {}
  const state = o.state === 'CANCELLED' ? 'CANCELLED' : (o.state === 'PARTIAL' || o.partial === true || covRaw.status === 'partial') ? 'PARTIAL' : 'COMPLETED'
  const gaps = Array.isArray(covRaw.gaps) ? covRaw.gaps.filter((g): g is string => typeof g === 'string').slice(0, 50) : []
  const coverage: InboxUiCoverage = {
    status: state === 'COMPLETED' && covRaw.status !== 'partial' ? 'complete' : 'partial',
    truncated: covRaw.truncated === true,
    gaps: state === 'COMPLETED' ? [] : (gaps.length ? gaps : ['INCOMPLETE_SCAN']),
  }
  const scope: InboxUiScan['scope'] = {projectId: safeText(scopeRaw.projectId), versionId: safeText(scopeRaw.versionId)}
  if (typeof scopeRaw.repoId === 'string') scope.repoId = scopeRaw.repoId
  if (typeof scopeRaw.ref === 'string') scope.ref = scopeRaw.ref
  return {
    schemaVersion: 1,
    scanId: safeText(o.scanId), mappingId: safeText(o.mappingId), scope, state,
    complete: state === 'COMPLETED', partial: state !== 'COMPLETED', cancelled: state === 'CANCELLED' || o.cancelled === true,
    cursorAdvanced: o.cursorAdvanced === true, watermark: strOrNull(o.watermark), coverage,
    items, total: typeof o.total === 'number' ? nonNeg(o.total) : items.length,
    nextCursor: typeof o.nextCursor === 'string' && o.nextCursor ? o.nextCursor : null,
    counts: {
      new: nonNeg(countsRaw.new), updated: nonNeg(countsRaw.updated), imported: nonNeg(countsRaw.imported),
      conflict: nonNeg(countsRaw.conflict), partial: nonNeg(countsRaw.partial), unchanged: nonNeg(countsRaw.unchanged),
      limitExceeded: nonNeg(countsRaw.limitExceeded), totalSeen: countsRaw.totalSeen !== undefined ? nonNeg(countsRaw.totalSeen) : items.length,
    },
    offline: o.offline === true, reason: safeText(o.reason), next: safeText(o.next),
  }
}

export function mergeScanPages(pages: readonly (InboxUiScan | {items: InboxUiItem[]})[]): InboxUiItem[] {
  const seen = new Set<string>()
  const out: InboxUiItem[] = []
  for (const p of pages) {
    for (const item of p.items) {
      if (seen.has(item.itemKey)) continue
      seen.add(item.itemKey)
      out.push(item)
    }
  }
  return out
}

export function toggleInboxSelection(selected: readonly string[], itemKey: string, checked?: boolean): string[] {
  const want = checked === undefined ? !selected.includes(itemKey) : checked
  if (!want) return selected.filter(k => k !== itemKey)
  return selected.includes(itemKey) ? [...selected] : [...selected, itemKey]
}

export function formatInboxStatus(status: InboxUiStatus, lang: 'zh-CN' | 'en'): string {
  const zh = lang !== 'en'
  switch (status) {
    case 'NEW': return zh ? '新增' : 'New'
    case 'UPDATED': return zh ? '更新' : 'Updated'
    case 'IMPORTED': return zh ? '已导入' : 'Imported'
    case 'CONFLICT': return zh ? '冲突' : 'Conflict'
    case 'PARTIAL': return zh ? '未完成' : 'Incomplete'
    default: return zh ? '未知' : 'Unknown'
  }
}

export function summarizeScanState(scan: Pick<InboxUiScan, 'state' | 'cancelled' | 'partial' | 'cursorAdvanced' | 'coverage'>, lang: 'zh-CN' | 'en'): string {
  const zh = lang !== 'en'
  if (scan.cancelled || scan.state === 'CANCELLED') {
    return zh ? '扫描已取消：未写入任何业务状态、基线或扫描水位。' : 'Scan cancelled: no business state, baseline or watermark was written.'
  }
  if (scan.partial || scan.state === 'PARTIAL' || scan.coverage.status === 'partial') {
    return zh
      ? `部分结果可见（缺口：${scan.coverage.gaps.slice(0, 5).join(', ')}），扫描水位未推进。可缩小范围或重试。`
      : `Partial results visible (gaps: ${scan.coverage.gaps.slice(0, 5).join(', ')}); scan watermark was not advanced. Narrow or retry.`
  }
  if (!scan.cursorAdvanced) {
    return zh ? '扫描完整且与上次已提交结果一致，扫描位置保持不变。' : 'Scan complete and unchanged from the committed baseline; scan position unchanged.'
  }
  return zh ? '扫描完成，扫描位置已完整推进。' : 'Scan complete; scan position advanced.'
}

const PROBLEM_TEXT: Record<string, readonly [string, string]> = {
  UNCONFIGURED: ['交换映射、远端根或 rclone 未配置。请先在设置中完成映射或联系 Host 管理员。', 'Mapping, approved root or rclone is unconfigured. Check Settings or contact the Host operator.'],
  LIMIT: ['所选项目超过大小或数量上限，未下载任何部分文件。请缩小选择范围。', 'Selected item exceeds size or count limits; nothing was partially committed. Narrow selection.'],
  DENIED: ['权限不足或目录只读，操作已拒绝。请核对权限或选择只读方向。', 'Permission denied or read-only policy. Check permissions or use a read-only direction.'],
  STALE: ['远端内容或扫描游标已变化/过期。请重新扫描后再选择项目。', 'Remote content changed or scan cursor expired. Run a fresh scan before selecting items.'],
  CONFLICT: ['存在重名不同 ID、摘要冲突或请求冲突。请核对来源后重试。', 'Name/ID, digest or request conflict. Check the source and retry.'],
  TIMEOUT: ['扫描超时，结果不完整且未推进水位。请测试连接后重试。', 'Scan timed out; partial results did not advance watermark. Test connection and retry.'],
  CANCELLED: ['操作已取消，未产生业务写入。', 'Operation cancelled; no business writes were made.'],
  UNKNOWN_REMOTE: ['暂时无法连接远端。请检查网络后重试扫描。', 'Remote is temporarily unreachable. Check connectivity and retry scan.'],
  INVALID_INPUT: ['输入无效。请仅选择当前扫描结果中的逻辑键与项目。', 'Invalid input. Choose logical keys and items from the current scan only.'],
  DEFAULT: ['操作未确认。请刷新后重试；已有业务状态未被修改。', 'Action was not confirmed. Refresh and retry; existing business state is unchanged.'],
}

export function formatInboxProblem(input: unknown, lang: 'zh-CN' | 'en'): string {
  const obj = isObj(input) ? input : {}
  const err = isObj(obj.error) ? obj.error : obj
  const code = typeof err.code === 'string' ? err.code : 'DEFAULT'
  const pair = PROBLEM_TEXT[code] ?? PROBLEM_TEXT.DEFAULT!
  return lang !== 'en' ? pair[0] : pair[1]
}

export class ExchangeInboxClientError extends Error {
  readonly status: number
  readonly code: string
  readonly retryable: boolean
  constructor(status: number, code: string, retryable = false) {
    super(code)
    this.name = 'ExchangeInboxClientError'
    this.status = status
    this.code = code
    this.retryable = retryable
  }
}

export type ExchangeInboxBrowserClient = {
  scan: (body: unknown) => Promise<InboxUiScan>
  download: (body: unknown) => Promise<Record<string, unknown>>
  poll: (body: unknown) => Promise<{enabled: boolean, running?: boolean}>
}

function pickDefined(src: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of keys) if (src[k] !== undefined) out[k] = src[k]
  return out
}

export function createExchangeInboxClient(options: {
  fetchLike?: (url: string, init?: RequestInit) => Promise<Response>
  baseUrl?: string
} = {}): ExchangeInboxBrowserClient {
  const baseUrl = options.baseUrl ?? '/api/v1'
  const fetchLike = options.fetchLike ?? ((url: string, init?: RequestInit) => fetch(url, init))
  let csrfCache: string | null = null

  async function csrf(): Promise<string> {
    if (csrfCache) return csrfCache
    const res = await fetchLike(baseUrl + '/session', {method: 'GET', credentials: 'same-origin'})
    const body = await res.json().catch(() => null) as unknown
    if (!res.ok || !isObj(body) || !isObj(body.session) || typeof body.session.csrfToken !== 'string') {
      throw new ExchangeInboxClientError(res.status || 401, 'SESSION_REQUIRED')
    }
    csrfCache = body.session.csrfToken
    return csrfCache
  }

  async function post(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const token = await csrf()
    const res = await fetchLike(baseUrl + path, {
      method: 'POST', credentials: 'same-origin',
      headers: {'content-type': 'application/json', 'x-csrf-token': token},
      body: JSON.stringify(body),
    })
    const parsed = await res.json().catch(() => null) as unknown
    if (!res.ok || !isObj(parsed)) {
      const code = isObj(parsed) && isObj(parsed.error) && typeof parsed.error.code === 'string' ? parsed.error.code : 'UNKNOWN_REMOTE'
      const retryable = isObj(parsed) && isObj(parsed.error) && parsed.error.retryable === true
      throw new ExchangeInboxClientError(res.status, code, retryable)
    }
    return parsed
  }

  return {
    async scan(body: unknown) {
      const payload = pickDefined(isObj(body) ? body : {}, ['projectId', 'versionId', 'repoId', 'ref', 'scope', 'mappingId', 'remoteKey', 'rootKey', 'cursor', 'limit'])
      const res = await post('/continuity/exchange/scan', payload)
      return normalizeInboxScan(res)
    },
    download(body: unknown) {
      const payload = pickDefined(isObj(body) ? body : {}, ['projectId', 'versionId', 'repoId', 'ref', 'scope', 'mappingId', 'itemIds', 'requestId', 'exportFormat'])
      return post('/continuity/exchange/download', payload)
    },
    async poll(body: unknown) {
      const payload = pickDefined(isObj(body) ? body : {}, ['projectId', 'versionId', 'repoId', 'ref', 'scope', 'mappingId', 'action'])
      const res = await post('/continuity/exchange/poll', payload)
      return {enabled: res.enabled === true, ...(typeof res.running === 'boolean' ? {running: res.running} : {})}
    },
  }
}
