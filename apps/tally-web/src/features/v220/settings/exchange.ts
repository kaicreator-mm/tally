// Web Drive exchange settings helpers and browser HTTP ports.
// Pure logical-key payloads only: this module never constructs raw paths, rclone targets,
// executables, argv or connection strings and never displays server error text verbatim.

export type ExchangeDirection = 'outbox' | 'inbox'
export type ExchangeDraftInput = {
  projectId: string
  versionId: string
  repoId: string
  ref: string
  remoteKey: string
  rootKey: string
  direction?: ExchangeDirection
  pollEnabled?: boolean
  revision?: number
  mappingId?: string
  requestId?: string
}

export type ExchangeMappingRow = {
  mappingId: string
  scope: {projectId: string, versionId: string, repoId: string, ref: string}
  remoteKey: string
  rootKey: string
  direction: ExchangeDirection
  pollEnabled: boolean
  accessMode: 'readwrite' | 'readonly'
  readOnly: boolean
  external: boolean
  label: string
  revision: number
}

export type ExchangeOptionRow = {
  remoteKey: string
  rootKey: string
  label: string
  readOnly: boolean
  accessMode: 'readwrite' | 'readonly'
  external: boolean
}

const LOGICAL_KEY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/
const HANDLE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const DRAFT_KEYS = ['projectId', 'versionId', 'repoId', 'ref', 'remoteKey', 'rootKey', 'direction', 'pollEnabled', 'revision', 'mappingId', 'requestId']

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0 && !/[\x00-\x1f\x7f]/.test(v)
const logicalKey = (v: unknown): v is string => typeof v === 'string' && LOGICAL_KEY.test(v)

function validRef(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= 255 && v === v.trim()
    && !v.includes('://') && !/[\s~^:?*[\\]/.test(v) && !v.startsWith('/') && !v.endsWith('/') && !v.includes('..')
}

export function validateExchangeDraft(value: unknown): ExchangeDraftInput {
  if (!isObj(value)) throw Error('EXCHANGE_DRAFT')
  for (const k of Object.keys(value)) if (!DRAFT_KEYS.includes(k)) throw Error('EXCHANGE_DRAFT')
  if (!nonEmpty(value.projectId) || !nonEmpty(value.versionId) || !nonEmpty(value.repoId) || !validRef(value.ref)
    || !logicalKey(value.remoteKey) || !logicalKey(value.rootKey)) throw Error('EXCHANGE_DRAFT')
  if (value.direction !== undefined && value.direction !== 'outbox' && value.direction !== 'inbox') throw Error('EXCHANGE_DRAFT')
  if (value.pollEnabled !== undefined && typeof value.pollEnabled !== 'boolean') throw Error('EXCHANGE_DRAFT')
  if (value.revision !== undefined && (typeof value.revision !== 'number' || !Number.isSafeInteger(value.revision) || value.revision < 0)) throw Error('EXCHANGE_DRAFT')
  if (value.mappingId !== undefined && (typeof value.mappingId !== 'string' || !HANDLE.test(value.mappingId))) throw Error('EXCHANGE_DRAFT')
  if (value.requestId !== undefined && (typeof value.requestId !== 'string' || !nonEmpty(value.requestId) || value.requestId.length > 200)) throw Error('EXCHANGE_DRAFT')
  const out: ExchangeDraftInput = {
    projectId: value.projectId, versionId: value.versionId, repoId: value.repoId, ref: value.ref as string,
    remoteKey: value.remoteKey, rootKey: value.rootKey,
  }
  if (value.direction !== undefined) out.direction = value.direction as ExchangeDirection
  if (value.pollEnabled !== undefined) out.pollEnabled = value.pollEnabled
  if (value.revision !== undefined) out.revision = value.revision
  if (value.mappingId !== undefined) out.mappingId = value.mappingId
  if (value.requestId !== undefined) out.requestId = value.requestId
  return out
}

export function buildExchangeProbeBody(value: unknown) {
  const d = validateExchangeDraft(value)
  return {
    projectId: d.projectId, versionId: d.versionId, repoId: d.repoId, ref: d.ref,
    remoteKey: d.remoteKey, rootKey: d.rootKey,
    ...(d.mappingId !== undefined ? {mappingId: d.mappingId} : {}),
  }
}

export function buildExchangeBindBody(value: unknown) {
  if (!isObj(value) || typeof value.requestId !== 'string' || !nonEmpty(value.requestId)) throw Error('EXCHANGE_DRAFT')
  const d = validateExchangeDraft(value)
  if (!d.direction) throw Error('EXCHANGE_DRAFT')
  return {
    projectId: d.projectId, versionId: d.versionId, repoId: d.repoId, ref: d.ref,
    remoteKey: d.remoteKey, rootKey: d.rootKey, direction: d.direction,
    pollEnabled: d.pollEnabled ?? false, requestId: value.requestId, revision: d.revision ?? 0,
    ...(d.mappingId !== undefined ? {mappingId: d.mappingId} : {}),
  }
}

// Browser HTTP port payload projection: strips undeclared fields before sending, then validates values.
function probePayload(input: unknown) {
  const o = isObj(input) ? input : {}
  return buildExchangeProbeBody({
    projectId: o.projectId, versionId: o.versionId, repoId: o.repoId, ref: o.ref ?? 'main',
    remoteKey: o.remoteKey, rootKey: o.rootKey,
    ...(typeof o.mappingId === 'string' ? {mappingId: o.mappingId} : {}),
  })
}
function bindPayload(input: unknown) {
  const o = isObj(input) ? input : {}
  return buildExchangeBindBody({
    projectId: o.projectId, versionId: o.versionId, repoId: o.repoId, ref: o.ref ?? 'main',
    remoteKey: o.remoteKey, rootKey: o.rootKey, direction: o.direction,
    pollEnabled: o.pollEnabled ?? false, revision: o.revision ?? 0,
    requestId: o.requestId,
    ...(typeof o.mappingId === 'string' ? {mappingId: o.mappingId} : {}),
  })
}

const cleanLabel = (v: unknown, fallback: string): string =>
  typeof v === 'string' && v.trim() ? v.replace(/[\x00-\x1f\x7f]/g, '').slice(0, 200) || fallback : fallback

export function normalizeExchangeMappings(value: unknown): ExchangeMappingRow[] {
  const raw = Array.isArray(value) ? value : (isObj(value) && Array.isArray(value.items) ? value.items : [])
  const out: ExchangeMappingRow[] = []
  for (const item of raw) {
    if (!isObj(item) || typeof item.mappingId !== 'string' || !HANDLE.test(item.mappingId)) continue
    if (!logicalKey(item.remoteKey) || !logicalKey(item.rootKey)) continue
    const s = isObj(item.scope) ? item.scope : item
    if (!nonEmpty(s.projectId) || !nonEmpty(s.versionId) || !nonEmpty(s.repoId) || !validRef(s.ref ?? 'main')) continue
    const readOnly = item.readOnly === true || item.accessMode === 'readonly'
    const direction: ExchangeDirection = item.direction === 'outbox' ? 'outbox' : 'inbox'
    out.push({
      mappingId: item.mappingId,
      scope: {projectId: String(s.projectId), versionId: String(s.versionId), repoId: String(s.repoId), ref: String(s.ref ?? 'main')},
      remoteKey: item.remoteKey, rootKey: item.rootKey, direction,
      pollEnabled: item.pollEnabled === true, accessMode: readOnly ? 'readonly' : 'readwrite',
      readOnly, external: item.external === true,
      label: cleanLabel(item.label, item.rootKey),
      revision: typeof item.revision === 'number' && Number.isSafeInteger(item.revision) && item.revision >= 0 ? item.revision : 0,
    })
  }
  return out
}

export function normalizeExchangeOptions(value: unknown): ExchangeOptionRow[] {
  const raw = Array.isArray(value) ? value : (isObj(value) && Array.isArray(value.items) ? value.items : [])
  const out: ExchangeOptionRow[] = []
  for (const item of raw) {
    if (!isObj(item) || !logicalKey(item.remoteKey) || !logicalKey(item.rootKey)) continue
    const readOnly = item.readOnly === true || item.accessMode === 'readonly'
    out.push({
      remoteKey: item.remoteKey, rootKey: item.rootKey,
      label: cleanLabel(item.label, item.rootKey), readOnly,
      accessMode: readOnly ? 'readonly' : 'readwrite', external: item.external === true,
    })
  }
  return out
}

// Static localized repair messages keyed by stable code/reason. Server message/next are NEVER rendered
// verbatim, so a malicious or verbose backend response cannot inject paths, tokens or markup.
const PROBLEM_TEXT: Record<string, readonly [string, string]> = {
  'DENIED:READ_ONLY': ['该根目录为只读外部目录，不能用于写入。请改用收件方向或选择可读写根目录。', 'This root is a read-only external directory. Use the inbox direction or choose a writable root.'],
  'OUT_OF_SCOPE:MAPPING_SCOPE_MISMATCH': ['该映射属于其他项目或版本。请为当前项目和版本选择或新建映射。', 'This mapping belongs to another project or version. Select or create a mapping for the current project and version.'],
  'OUT_OF_SCOPE:ROOT_NOT_APPROVED': ['该远端或根目录未获准用于当前项目。请从已批准的根目录列表中选择。', 'This remote or root is not approved for this project. Choose from the approved root list.'],
  'CONFLICT:REVISION_CONFLICT': ['配置已被他人修改或版本过期。请刷新映射列表后基于最新版本重试。', 'The mapping changed or your revision is stale. Refresh the mapping list and retry with the latest revision.'],
  'CONFLICT:REQUEST_CONFLICT': ['同一请求编号对应了不同内容。请使用新的请求编号重试。', 'The same request ID was reused with different content. Retry with a fresh request ID.'],
  UNCONFIGURED: ['未安装或未配置 rclone，或远端映射未配置。请检查 Host 本机 rclone 配置后重新测试连接。', 'rclone or the remote mapping is not configured. Check the Host rclone configuration and run Test connection again.'],
  DENIED: ['权限不足或被策略拒绝。请核对远端授权或改用只读/有权限的根目录。', 'Permission denied by remote policy. Check remote access or choose a permitted read-only or writable root.'],
  FORBIDDEN: ['当前账号没有该项目写权限，无法保存映射。可申请写权限，或仅使用只读测试连接。', 'Your account lacks project write permission. Request write access, or use Test connection only.'],
  OUT_OF_SCOPE: ['输入超出允许范围。请仅使用逻辑键和安全相对范围，不要填写路径或命令。', 'Input is outside allowed bounds. Use logical keys only, never paths or commands.'],
  LIMIT: ['超过大小、数量或时间上限。请缩小范围或请管理员调整上限。', 'A size, count or time limit was exceeded. Narrow the scope or ask an operator to adjust limits.'],
  TIMEOUT: ['连接超时，操作结果未知。请先测试连接或只读检查远端状态，再决定是否重试。', 'The operation timed out and remote state may be unknown. Run Test connection or a read-only check before retrying.'],
  CANCELLED: ['操作已取消。远端不会被自动清理，请先核对远端状态再发起新操作。', 'Operation cancelled. Remote data is not automatically cleaned; check remote state before starting again.'],
  CONFLICT: ['存在名称或内容冲突，已有远端文件未被覆盖。请使用新路径或核对现有映射。', 'A name or content conflict occurred and existing remote files were not overwritten. Choose a new path or review the mapping.'],
  INTEGRITY: ['内容摘要（SHA-256）不一致。请重新传输并核对原始材料，不要信任本次结果。', 'SHA-256 digest mismatch. Re-transfer and verify against the source; do not trust this result.'],
  UNKNOWN_REMOTE: ['暂时无法确认远端状态。请稍后运行测试连接查明状态后重试。', 'Remote state is currently unknown. Run Test connection to check remote state, then retry.'],
  PARTIAL: ['远端返回不完整或传输中断。请执行只读检查后重试未完成项。', 'Remote output or transfer was incomplete. Run a read-only check and retry missing items.'],
  EXCHANGE_DISABLED: ['当前 Host 已停用新交换功能。既有导入、回交预览和复制粘贴仍可使用。', 'Exchange is disabled on this Host. Existing import, receipt preview and copy/paste remain available.'],
  INVALID_INPUT: ['输入字段无效。请检查逻辑键、版本、方向和分支格式。', 'Invalid input fields. Check logical keys, version, direction and branch ref format.'],
  INVALID_REQUEST: ['请求字段无效。请检查逻辑键和输入格式后重试。', 'Invalid request fields. Check logical keys and input format, then retry.'],
  VERSION_UNKNOWN: ['所选版本不属于该项目。请重新选择该项目下的版本。', 'The selected version does not belong to this project. Choose a version under this project.'],
  NOT_FOUND: ['未找到该项目或映射，或当前账号无权查看。请刷新列表后重试。', 'Project or mapping not found, or access is not granted. Refresh the list and retry.'],
  SESSION_REQUIRED: ['登录已过期。请重新登录后再操作。', 'Your session expired. Sign in again before retrying.'],
  OFFLINE: ['无法连接本机 Host。请确认 Host 正在运行后重试。', 'Cannot reach the local Host. Check that the Host is running, then retry.'],
}

function pickProblemCode(input: unknown): {code: string, reason?: string, readOnly?: boolean} {
  const obj = isObj(input) ? input : {}
  const err = isObj(obj.error) ? obj.error : obj
  const code = typeof err.code === 'string' ? err.code : 'UNKNOWN_REMOTE'
  const reason = typeof err.reason === 'string' ? err.reason : undefined
  const readOnly = err.readOnly === true ? true : undefined
  return {code, ...(reason !== undefined ? {reason} : {}), ...(readOnly !== undefined ? {readOnly} : {})}
}

export function formatExchangeProblem(input: unknown, lang: 'zh-CN' | 'en'): string {
  const {code, reason, readOnly} = pickProblemCode(input)
  const zh = lang !== 'en'
  const byPair = reason ? PROBLEM_TEXT[`${code}:${reason}`] : undefined
  const pair = (byPair ?? (readOnly && code === 'DENIED' ? PROBLEM_TEXT['DENIED:READ_ONLY'] : undefined) ?? PROBLEM_TEXT[code] ?? PROBLEM_TEXT.UNKNOWN_REMOTE)!
  return zh ? pair[0] : pair[1]
}

export class ExchangeClientError extends Error {
  readonly status: number
  readonly code: string
  readonly reason?: string | undefined
  readonly retryable: boolean
  readonly readOnly?: boolean | undefined
  readonly actions: string[]

  constructor(status: number, code: string, extra: {reason?: string, retryable?: boolean, readOnly?: boolean, actions?: string[]} = {}) {
    super(code)
    this.name = 'ExchangeClientError'
    this.status = status
    this.code = code
    if (extra.reason !== undefined) this.reason = extra.reason
    this.retryable = extra.retryable === true
    if (extra.readOnly !== undefined) this.readOnly = extra.readOnly
    this.actions = extra.actions ?? []
  }
}

export type ExchangeBrowserPorts = {
  options: (projectId?: string) => Promise<unknown>
  mappings: (query?: {projectId?: string, versionId?: string}) => Promise<unknown>
  probe: (body: unknown) => Promise<unknown>
  bind: (body: unknown) => Promise<unknown>
}

export function createBrowserExchangePorts(options: {
  fetchLike?: (url: string, init?: RequestInit) => Promise<Response>
  baseUrl?: string
} = {}): ExchangeBrowserPorts {
  const baseUrl = options.baseUrl ?? '/api/v1'
  const fetchLike = options.fetchLike ?? ((url: string, init?: RequestInit) => fetch(url, init))
  let cachedCsrf: string | null = null

  async function csrfToken(): Promise<string> {
    if (cachedCsrf) return cachedCsrf
    let res: Response
    try {
      res = await fetchLike(baseUrl + '/session', {method: 'GET', credentials: 'same-origin'})
    } catch {
      throw new ExchangeClientError(0, 'OFFLINE', {retryable: true})
    }
    let body: unknown
    try { body = await res.json() } catch { body = null }
    if (!res.ok || !isObj(body) || !isObj(body.session) || !nonEmpty(body.session.csrfToken)) {
      const code = isObj(body) && isObj(body.error) && typeof body.error.code === 'string' ? body.error.code : 'SESSION_REQUIRED'
      throw new ExchangeClientError(res.status || 401, code)
    }
    cachedCsrf = body.session.csrfToken as string
    return cachedCsrf
  }

  async function send(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
    const headers: Record<string, string> = {}
    if (body !== undefined) headers['content-type'] = 'application/json'
    if (method !== 'GET') headers['x-csrf-token'] = await csrfToken()
    let res: Response
    try {
      res = await fetchLike(baseUrl + path, {
        method, headers, credentials: 'same-origin',
        ...(body !== undefined ? {body: JSON.stringify(body)} : {}),
      })
    } catch {
      throw new ExchangeClientError(0, 'OFFLINE', {retryable: true})
    }
    let parsed: unknown
    try { parsed = await res.json() } catch { parsed = null }
    if (res.status >= 200 && res.status < 300 && isObj(parsed)) return parsed
    if (res.status === 401) cachedCsrf = null
    const info = pickProblemCode(parsed)
    throw new ExchangeClientError(res.status, info.code, {
      ...(info.reason !== undefined ? {reason: info.reason} : {}),
      ...(isObj(parsed) && isObj(parsed.error) && parsed.error.retryable === true ? {retryable: true} : {}),
      ...(info.readOnly !== undefined ? {readOnly: info.readOnly} : {}),
    })
  }

  const qs = (entries: [string, string | undefined][]) => {
    const params = new URLSearchParams()
    for (const [k, v] of entries) if (v !== undefined && v !== '') params.set(k, v)
    const s = params.toString()
    return s ? '?' + s : ''
  }

  return {
    options: (projectId?: string) => send('GET', '/continuity/exchange/options' + qs([['projectId', projectId]])),
    mappings: (query = {}) => send('GET', '/continuity/exchange/mappings' + qs([['projectId', query.projectId], ['versionId', query.versionId]])),
    probe: (body: unknown) => send('POST', '/continuity/exchange/probe', probePayload(body)),
    bind: (body: unknown) => send('POST', '/continuity/exchange/bind', bindPayload(body)),
  }
}
