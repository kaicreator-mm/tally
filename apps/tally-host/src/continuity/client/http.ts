// R8.1 C09 authenticated local Host HTTP client shared by the external JSON CLI and stdio MCP.
// Security boundaries:
// - Only loopback http(s) origins are accepted; userinfo, paths, query strings and fragments are refused.
// - Credentials (session cookie, CSRF token, password) come only from options/env, never from URL or body.
// - Upstream error messages/bodies are NEVER copied into errors or logs (they could echo caller input).
// - Every request carries the Host session cookie and, for POST, Host-issued CSRF + exact Origin header,
//   so the local Host enforces the exact same session, project ACL and scope rules as Web.
import {createHash} from 'node:crypto'

export type FetchResponseLike = {
  status: number
  text(): Promise<string>
  headers: {
    get(name: string): string | null
    getSetCookie?(): string[]
  }
}

export type FetchLike = (
  url: string,
  init: {method: string, headers: Record<string, string>, body?: string, signal?: AbortSignal},
) => Promise<FetchResponseLike>

const defaultFetch: FetchLike = async (url, init) => {
  const r = await globalThis.fetch(url, init)
  return {
    status: r.status,
    headers: {
      get: (name: string) => r.headers.get(name),
      getSetCookie: () => r.headers.getSetCookie(),
    },
    text: () => r.text(),
  }
}

export class ContinuityClientError extends Error {
  readonly code: string
  readonly status: number | null
  readonly retryable: boolean
  readonly path: string | undefined

  constructor(code: string, options: {status?: number | null | undefined, retryable?: boolean | undefined, path?: string | undefined} = {}) {
    const safeCode = sanitizeCode(code)
    super(safeMessageFor(safeCode))
    this.name = 'ContinuityClientError'
    this.code = safeCode
    this.status = options.status ?? null
    this.retryable = options.retryable ?? false
    const p = sanitizePath(options.path)
    this.path = p
  }
}

const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/
const SAFE_PATH = /^[A-Za-z0-9_.[\]-]{1,100}$/

function sanitizeCode(code: unknown): string {
  return typeof code === 'string' && SAFE_CODE.test(code) ? code : 'CONTINUITY_REQUEST_FAILED'
}

function sanitizePath(path: unknown): string | undefined {
  return typeof path === 'string' && SAFE_PATH.test(path) ? path : undefined
}

function safeMessageFor(code: string): string {
  switch (code) {
    case 'INVALID_HOST_URL': return 'Host origin must be a loopback http(s) origin without credentials, path, query or hash'
    case 'HOST_URL_REQUIRED': return 'Local Host origin is not configured (set TALLY_HOST_URL or --url)'
    case 'INVALID_SESSION_COOKIE': return 'Session cookie value is invalid'
    case 'INVALID_TIMEOUT': return 'Timeout must be an integer between 50 and 120000 milliseconds'
    case 'INVALID_INPUT': return 'Invalid continuity request input'
    case 'TIMEOUT': return 'Local Host request timed out'
    case 'HOST_UNREACHABLE': return 'Local Host is unreachable'
    case 'BAD_REPLY': return 'Local Host returned an unreadable response'
    case 'SESSION_REQUIRED': return 'A valid Host session is required (not logged in or session expired)'
    default: return 'Local Host continuity request failed: ' + code
  }
}

export function serializeClientError(err: unknown): Record<string, unknown> {
  const isObj = err !== null && typeof err === 'object'
  const rawCode = isObj ? (err as {code?: unknown}).code : undefined
  const rawStatus = isObj ? (err as {status?: unknown}).status : undefined
  const rawRetry = isObj ? (err as {retryable?: unknown}).retryable : undefined
  const rawPath = isObj ? (err as {path?: unknown}).path : undefined
  const status = typeof rawStatus === 'number' && Number.isSafeInteger(rawStatus) ? rawStatus : null
  const fallback = status === 401 ? 'SESSION_REQUIRED' : (status !== null && status >= 500 ? 'HOST_UNAVAILABLE' : 'CONTINUITY_REQUEST_FAILED')
  const code = typeof rawCode === 'string' && SAFE_CODE.test(rawCode) ? rawCode : fallback
  const path = sanitizePath(rawPath)
  return {
    code,
    message: safeMessageFor(code),
    status,
    retryable: typeof rawRetry === 'boolean' ? rawRetry : false,
    ...(path !== undefined ? {path} : {}),
  }
}

export function normalizeLoopbackOrigin(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || /[\x00-\x1f\x7f]/.test(value)) {
    throw new ContinuityClientError('INVALID_HOST_URL')
  }
  let url: URL
  try { url = new URL(value.trim()) } catch { throw new ContinuityClientError('INVALID_HOST_URL') }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new ContinuityClientError('INVALID_HOST_URL')
  if (url.username !== '' || url.password !== '') throw new ContinuityClientError('INVALID_HOST_URL')
  const host = url.hostname.toLowerCase()
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]' && host !== '::1') {
    throw new ContinuityClientError('INVALID_HOST_URL')
  }
  if ((url.pathname !== '' && url.pathname !== '/') || url.search !== '' || url.hash !== '') {
    throw new ContinuityClientError('INVALID_HOST_URL')
  }
  return url.origin
}

export function normalizeSessionCookie(value: unknown): string {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) throw new ContinuityClientError('INVALID_SESSION_COOKIE')
  const first = value.trim().split(';')[0]?.trim() ?? ''
  if (!first) throw new ContinuityClientError('INVALID_SESSION_COOKIE')
  const token = first.startsWith('tally_session=') ? first.slice('tally_session='.length) : (first.includes('=') ? '' : first)
  if (!token || !/^[A-Za-z0-9_-]+={0,2}$/.test(token)) throw new ContinuityClientError('INVALID_SESSION_COOKIE')
  return 'tally_session=' + token
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

function pickDefined(obj: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k]
  return out
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']'
  if (isObj(value)) {
    return '{' + Object.keys(value).filter(k => value[k] !== undefined).sort()
      .map(k => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}'
  }
  return JSON.stringify(value) ?? 'null'
}

function deterministicRequestId(prefix: string, payload: unknown): string {
  return 'c09-' + prefix + '-' + createHash('sha256').update(canonicalJson(payload)).digest('hex').slice(0, 32)
}

function requireId(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 200 || /[\x00-\x1f\x7f]/.test(value)) {
    throw new ContinuityClientError('INVALID_INPUT', {path: field})
  }
  return value
}

function nonNegInt(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new ContinuityClientError('INVALID_INPUT', {path: field})
  }
  return value
}

function scopeBody(input: Record<string, unknown>, defaultRef: boolean): Record<string, unknown> {
  const src = isObj(input.scope) ? {...input.scope, ...pickDefined(input, ['projectId', 'versionId', 'repoId', 'ref'])} : input
  const projectId = src.projectId !== undefined ? requireId(src.projectId, 'projectId') : undefined
  const versionId = src.versionId !== undefined ? requireId(src.versionId, 'versionId') : undefined
  const repoId = src.repoId !== undefined ? requireId(src.repoId, 'repoId') : undefined
  const ref = src.ref !== undefined ? requireId(src.ref, 'ref') : (defaultRef ? 'main' : undefined)
  return {
    ...(projectId !== undefined ? {projectId} : {}),
    ...(versionId !== undefined ? {versionId} : {}),
    ...(repoId !== undefined ? {repoId} : {}),
    ...(ref !== undefined ? {ref} : {}),
  }
}

export type RequestOptions = {timeoutMs?: number}
export type ContinuityHostClientOptions = {
  origin: string
  cookie?: string | undefined
  csrfToken?: string | undefined
  username?: string | undefined
  password?: string | undefined
  timeoutMs?: number | undefined
  fetchLike?: FetchLike | undefined
}

export type ContinuityHostClient = {
  readonly origin: string
  state(input: Record<string, unknown>, opts?: RequestOptions): Promise<unknown>
  preview(input: Record<string, unknown>, opts?: RequestOptions): Promise<unknown>
  createHandoff(input: Record<string, unknown>, opts?: RequestOptions): Promise<unknown>
  readHandoff(input: Record<string, unknown>, opts?: RequestOptions): Promise<unknown>
  receipt(input: Record<string, unknown>, opts?: RequestOptions): Promise<unknown>
  receiptClues(input: Record<string, unknown>, opts?: RequestOptions): Promise<unknown>
  getApplyReceipt(input: Record<string, unknown>, opts?: RequestOptions): Promise<unknown>
  next(input: Record<string, unknown>, opts?: RequestOptions): Promise<unknown>
}

const PREVIEW_KEYS = ['rootRef', 'sources', 'github', 'local', 'revision', 'expectedRevision', 'decisions', 'repository', 'taskKey'] as const
const RECEIPT_KEYS = ['projectId', 'versionId', 'repoId', 'ref', 'taskKey', 'handoffId', 'source', 'sources', 'url', 'urls', 'branch', 'commit', 'pr', 'issue', 'comment', 'text', 'report', 'reportId', 'receipt', 'local', 'revision', 'expectedRevision', 'anchor', 'decisions', 'requestId', 'repository'] as const
const NEXT_KEYS = ['taskKey', 'bindingRevision', 'revision', 'expectedRevision', 'intent', 'lang', 'locale', 'candidateVersions', 'requestId', 'entry'] as const

export function createContinuityHostClient(options: ContinuityHostClientOptions): ContinuityHostClient {
  const origin = normalizeLoopbackOrigin(options.origin)
  const fetchLike = options.fetchLike ?? defaultFetch
  const defaultTimeoutMs = options.timeoutMs ?? 15000
  validateTimeout(defaultTimeoutMs)

  let cookieHeader: string | null = options.cookie !== undefined ? normalizeSessionCookie(options.cookie) : null
  let csrfToken: string | null = options.csrfToken !== undefined ? validateCsrf(options.csrfToken) : null
  let loginDone = false
  let csrfPromise: Promise<void> | null = null
  const canPasswordLogin = typeof options.username === 'string' && options.username.length > 0 && typeof options.password === 'string' && options.password.length > 0

  function validateTimeout(ms: unknown): number {
    if (typeof ms !== 'number' || !Number.isSafeInteger(ms) || ms < 50 || ms > 120000) {
      throw new ContinuityClientError('INVALID_TIMEOUT')
    }
    return ms
  }

  function validateCsrf(value: unknown): string {
    if (typeof value !== 'string' || !value || /[\x00-\x1f\x7f]/.test(value)) {
      throw new ContinuityClientError('INVALID_SESSION_COOKIE')
    }
    return value
  }

  async function rawHttp(method: 'GET' | 'POST', path: string, query: Record<string, string | number> | undefined, body: unknown, timeoutMs: number, withAuth: boolean): Promise<unknown> {
    const url = new URL(origin + '/api/v1' + path)
    if (query) {
      for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v))
    }
    const headers: Record<string, string> = {accept: 'application/json'}
    if (method === 'POST') {
      headers['content-type'] = 'application/json'
      headers.origin = origin
    }
    if (withAuth && cookieHeader !== null) headers.cookie = cookieHeader
    if (withAuth && method === 'POST' && csrfToken !== null) headers['x-csrf-token'] = csrfToken

    const signal = AbortSignal.timeout(timeoutMs)
    const init: {method: string, headers: Record<string, string>, body?: string, signal: AbortSignal} = {
      method, headers, signal,
      ...(body !== undefined && method === 'POST' ? {body: JSON.stringify(body)} : {}),
    }

    let res: FetchResponseLike
    try {
      res = await fetchLike(url.href, init)
    } catch (err) {
      if (signal.aborted || (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError'))) {
        throw new ContinuityClientError('TIMEOUT', {retryable: true})
      }
      throw new ContinuityClientError('HOST_UNREACHABLE', {retryable: true})
    }

    let text: string
    try {
      text = await res.text()
    } catch {
      if (signal.aborted) throw new ContinuityClientError('TIMEOUT', {retryable: true})
      throw new ContinuityClientError('BAD_REPLY', {status: res.status})
    }
    let parsed: unknown
    try { parsed = text ? JSON.parse(text) : undefined } catch {
      throw new ContinuityClientError('BAD_REPLY', {status: res.status})
    }

    if (res.status < 200 || res.status >= 300) {
      const errObj = isObj(parsed) && isObj(parsed.error) ? parsed.error : null
      const code = errObj && typeof errObj.code === 'string' && SAFE_CODE.test(errObj.code)
        ? errObj.code
        : (res.status === 401 ? 'SESSION_REQUIRED' : 'CONTINUITY_HTTP_' + res.status)
      const retryable = errObj && typeof errObj.retryable === 'boolean' ? errObj.retryable : res.status >= 500
      const p = errObj && typeof errObj.path === 'string' ? errObj.path : undefined
      throw new ContinuityClientError(code, {status: res.status, retryable, ...(p !== undefined ? {path: p} : {})})
    }
    if (parsed === undefined) throw new ContinuityClientError('BAD_REPLY', {status: res.status})
    return parsed
  }

  async function doPasswordLogin(timeoutMs: number): Promise<void> {
    if (cookieHeader !== null || loginDone) return
    if (!canPasswordLogin) return
    const url = new URL(origin + '/api/v1/session')
    const signal = AbortSignal.timeout(timeoutMs)
    let res: FetchResponseLike
    try {
      res = await fetchLike(url.href, {
        method: 'POST',
        headers: {accept: 'application/json', 'content-type': 'application/json', origin},
        body: JSON.stringify({name: options.username, password: options.password}),
        signal,
      })
    } catch (err) {
      if (signal.aborted || (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError'))) {
        throw new ContinuityClientError('TIMEOUT', {retryable: true})
      }
      throw new ContinuityClientError('HOST_UNREACHABLE', {retryable: true})
    }
    const text = await res.text()
    let parsed: unknown
    try { parsed = text ? JSON.parse(text) : undefined } catch { parsed = undefined }
    if (res.status < 200 || res.status >= 300) {
      const errObj = isObj(parsed) && isObj(parsed.error) ? parsed.error : null
      const code = errObj && typeof errObj.code === 'string' && SAFE_CODE.test(errObj.code) ? errObj.code : (res.status === 401 ? 'AUTH_FAILED' : 'SESSION_REQUIRED')
      throw new ContinuityClientError(code, {status: res.status})
    }
    const setCookies: string[] = []
    const sc = res.headers.getSetCookie?.()
    if (Array.isArray(sc) && sc.length > 0) setCookies.push(...sc)
    else {
      const single = res.headers.get('set-cookie')
      if (single) setCookies.push(single)
    }
    for (const line of setCookies) {
      const match = /(?:^|,\s*)(tally_session=[^;,\s]+)/.exec(line)
      if (match && match[1]) {
        cookieHeader = normalizeSessionCookie(match[1])
        break
      }
    }
    if (isObj(parsed) && isObj(parsed.session) && typeof parsed.session.csrfToken === 'string') {
      csrfToken = validateCsrf(parsed.session.csrfToken)
    }
    if (cookieHeader === null) throw new ContinuityClientError('SESSION_REQUIRED', {status: 401})
    loginDone = true
  }

  async function ensureCsrf(timeoutMs: number): Promise<void> {
    await doPasswordLogin(timeoutMs)
    if (csrfToken !== null) return
    if (cookieHeader === null) return // anonymous: Host itself will refuse 401 SESSION_REQUIRED
    if (!csrfPromise) {
      csrfPromise = (async () => {
        try {
          const body = await rawHttp('GET', '/session', undefined, undefined, timeoutMs, true)
          const token = isObj(body) && isObj(body.session) && typeof body.session.csrfToken === 'string' ? body.session.csrfToken : null
          if (!token) throw new ContinuityClientError('SESSION_REQUIRED', {status: 401})
          csrfToken = validateCsrf(token)
        } finally {
          csrfPromise = null
        }
      })()
    }
    await csrfPromise
  }

  async function send(method: 'GET' | 'POST', apiPath: string, query: Record<string, string | number> | undefined, body: unknown, opts?: RequestOptions): Promise<unknown> {
    const timeoutMs = opts?.timeoutMs !== undefined ? validateTimeout(opts.timeoutMs) : defaultTimeoutMs
    if (method === 'POST') await ensureCsrf(timeoutMs)
    else if (cookieHeader === null && canPasswordLogin) await doPasswordLogin(timeoutMs)
    return rawHttp(method, apiPath, query, body, timeoutMs, true)
  }

  return {
    origin,
    async state(input, opts) {
      const scope = scopeBody(input, true)
      if (scope.projectId === undefined) throw new ContinuityClientError('INVALID_INPUT', {path: 'projectId'})
      if (scope.versionId === undefined) throw new ContinuityClientError('INVALID_INPUT', {path: 'versionId'})
      const query: Record<string, string | number> = {
        projectId: String(scope.projectId), versionId: String(scope.versionId), ref: String(scope.ref ?? 'main'),
      }
      if (scope.repoId !== undefined) query.repoId = String(scope.repoId)
      const src = isObj(input.scope) ? {...input.scope, ...input} : input
      if (src.bindingRevision !== undefined) query.bindingRevision = nonNegInt(src.bindingRevision, 'bindingRevision')
      return send('GET', '/continuity/state', query, undefined, opts)
    },

    async preview(input, opts) {
      const scope = scopeBody(input, true)
      if (scope.projectId === undefined) throw new ContinuityClientError('INVALID_INPUT', {path: 'projectId'})
      if (scope.versionId === undefined) throw new ContinuityClientError('INVALID_INPUT', {path: 'versionId'})
      const extra = pickDefined(input, PREVIEW_KEYS)
      return send('POST', '/continuity/preview', undefined, {scope, ...extra}, opts)
    },

    async createHandoff(input, opts) {
      const scope = scopeBody(input, false)
      if (scope.projectId === undefined) throw new ContinuityClientError('INVALID_INPUT', {path: 'projectId'})
      if (scope.versionId === undefined) throw new ContinuityClientError('INVALID_INPUT', {path: 'versionId'})
      const rawTk = input.taskKey ?? (isObj(input.scope) ? input.scope.taskKey : undefined)
      let taskKey: unknown
      if (rawTk !== undefined) taskKey = rawTk
      else {
        const taskId = input.taskId !== undefined ? requireId(input.taskId, 'taskId') : undefined
        if (!taskId) throw new ContinuityClientError('INVALID_INPUT', {path: 'taskKey'})
        const phase = input.phase !== undefined ? requireId(input.phase, 'phase') : 'implementation'
        taskKey = {projectId: scope.projectId, versionId: scope.versionId, phase, taskId}
      }
      const revision = input.revision !== undefined ? nonNegInt(input.revision, 'revision') : 0
      const mode = input.mode ?? 'execute'
      const lang = input.lang ?? 'zh-CN'
      const basePayload = {scope, taskKey, revision, mode, lang}
      const requestId = input.requestId !== undefined ? requireId(input.requestId, 'requestId') : deterministicRequestId('ho', basePayload)
      return send('POST', '/continuity/handoff', undefined, {...basePayload, requestId}, opts)
    },

    async readHandoff(input, opts) {
      const q: Record<string, string | number> = {}
      const srcScope = isObj(input.scope) ? input.scope : {}
      const handoffId = input.handoffId ?? srcScope.handoffId
      if (handoffId !== undefined) q.handoffId = requireId(handoffId, 'handoffId')

      const rawTk = input.taskKey ?? srcScope.taskKey
      const tk = isObj(rawTk) ? rawTk : null
      const projectId = input.projectId ?? srcScope.projectId ?? tk?.projectId
      const versionId = input.versionId ?? srcScope.versionId ?? tk?.versionId
      const repoId = input.repoId ?? srcScope.repoId
      const ref = input.ref ?? srcScope.ref
      if (projectId !== undefined) q.projectId = requireId(projectId, 'projectId')
      if (versionId !== undefined) q.versionId = requireId(versionId, 'versionId')
      if (repoId !== undefined) q.repoId = requireId(repoId, 'repoId')
      if (ref !== undefined) q.ref = requireId(ref, 'ref')

      let taskId: string | undefined
      let phase: string | undefined
      if (tk !== null) {
        const p = parseTaskKeyShape(tk)
        taskId = p.taskId
        phase = p.phase
        q.projectId = p.projectId
        q.versionId = p.versionId
      } else if (input.taskId !== undefined || input.phase !== undefined || srcScope.taskId !== undefined || srcScope.phase !== undefined) {
        const tid = input.taskId ?? srcScope.taskId
        const ph = input.phase ?? srcScope.phase
        if (tid === undefined) throw new ContinuityClientError('INVALID_INPUT', {path: 'taskId'})
        if (ph === undefined) throw new ContinuityClientError('INVALID_INPUT', {path: 'phase'})
        taskId = requireId(tid, 'taskId')
        phase = requireId(ph, 'phase')
      }
      if (taskId !== undefined && phase !== undefined) {
        if (q.projectId === undefined || q.versionId === undefined) throw new ContinuityClientError('INVALID_INPUT', {path: 'versionId'})
        q.phase = phase
        q.taskId = taskId
      }

      if (q.handoffId === undefined && q.projectId === undefined) {
        throw new ContinuityClientError('INVALID_INPUT', {path: 'handoffId'})
      }
      return send('GET', '/continuity/handoff', q, undefined, opts)
    },

    async receipt(input, opts) {
      const clean = pickDefined(input, RECEIPT_KEYS)
      // Flatten scope if caller supplied scope instead of flat keys (never forward extra scope keys).
      if (isObj(input.scope)) {
        const sc = pickDefined(input.scope, ['projectId', 'versionId', 'repoId', 'ref', 'taskKey'])
        delete (clean as Record<string, unknown>).scope
        for (const [k, v] of Object.entries(sc)) if (clean[k] === undefined) clean[k] = v
      }
      requireId(clean.projectId, 'projectId')
      requireId(clean.versionId, 'versionId')
      const requestId = clean.requestId !== undefined ? requireId(clean.requestId, 'requestId') : deterministicRequestId('rc', clean)
      return send('POST', '/continuity/receipt', undefined, {...clean, requestId}, opts)
    },

    async receiptClues(input, opts) {
      const src = isObj(input.scope) ? {...input.scope, ...pickDefined(input, ['projectId', 'versionId', 'repoId', 'ref'])} : input
      const query: Record<string, string | number> = {
        projectId: requireId(src.projectId, 'projectId'),
        versionId: requireId(src.versionId, 'versionId'),
      }
      if (src.repoId !== undefined) query.repoId = requireId(src.repoId, 'repoId')
      if (src.ref !== undefined) query.ref = requireId(src.ref, 'ref')
      return send('GET', '/continuity/receipt', query, undefined, opts)
    },

    async getApplyReceipt(input, opts) {
      const query: Record<string, string | number> = {
        projectId: requireId(input.projectId, 'projectId'),
        versionId: requireId(input.versionId, 'versionId'),
        requestId: requireId(input.requestId, 'requestId'),
      }
      return send('GET', '/continuity/apply', query, undefined, opts)
    },

    async next(input, opts) {
      const body: Record<string, unknown> = pickDefined(input, NEXT_KEYS)
      if (input.scope !== undefined) {
        if (!isObj(input.scope)) throw new ContinuityClientError('INVALID_INPUT', {path: 'scope'})
        body.scope = pickDefined(input.scope, ['projectId', 'versionId', 'repoId', 'ref', 'taskKey', 'schemaVersion'])
      }
      for (const k of ['projectId', 'versionId', 'repoId', 'ref'] as const) {
        if (input[k] !== undefined) body[k] = requireId(input[k], k)
      }
      return send('POST', '/continuity/next', undefined, body, opts)
    },
  }
}

function parseTaskKeyShape(tk: Record<string, unknown>): {projectId: string, versionId: string, phase: string, taskId: string} {
  return {
    projectId: requireId(tk.projectId, 'taskKey.projectId'),
    versionId: requireId(tk.versionId, 'taskKey.versionId'),
    phase: requireId(tk.phase, 'taskKey.phase'),
    taskId: requireId(tk.taskId, 'taskKey.taskId'),
  }
}
