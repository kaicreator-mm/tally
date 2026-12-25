import {spawn} from 'node:child_process'
import {lstatSync, statSync, existsSync, realpathSync, mkdirSync, createReadStream, mkdtempSync, rmSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {dirname, isAbsolute, join, relative, resolve, sep, delimiter} from 'node:path'
import {tmpdir} from 'node:os'
import {callElement} from '../../continuity/exchange/elements.ts'
import type {ElementObserver} from '../../continuity/exchange/elements.ts'

// Tally Host rclone adapter on top of locked Domain Elements `storage.rclone`.
// Pure element plans/parses come from the R4 snapshot; this adapter owns executable resolution,
// runner injection, isolated child environment, approved remote roots, read/write modes,
// bounded time/output/size, preflight checks and real SHA-256 byte readback. No shell, ever.

export type RcloneOutcome = {
  exitCode?: number | null | undefined
  stdout?: string | undefined
  stderr?: string | undefined
  spawnCode?: string | undefined
  timedOut?: boolean | undefined
  aborted?: boolean | undefined
  bytes?: number | undefined
  sha256?: string | undefined
  outputLimit?: boolean | undefined
}

export type RcloneRunnerOptions = {
  shell: false
  windowsHide: boolean
  timeoutMs: number
  signal: AbortSignal
  maxStdoutBytes: number
  maxStderrBytes: number
  env?: Record<string, string> | undefined
  cwd?: string | undefined
}

export type RcloneRunnerContext = {
  operation: string
  relativePath: string
  local: string | null
  stagingRoot: string | null
  maxBytes: number
  readOnly?: boolean | undefined
}

export type RcloneRunner = (
  executable: string,
  argv: string[],
  options: RcloneRunnerOptions,
  context: RcloneRunnerContext,
) => Promise<RcloneOutcome> | RcloneOutcome

export type ExchangeAccessMode = 'readwrite' | 'readonly'

export type ApprovedRcloneRoot = {
  remoteKey: string
  rootKey: string
  label?: string | undefined
  target: string
  mode?: ExchangeAccessMode | undefined
  readOnly?: boolean | undefined
  external?: boolean | undefined
  allowedProjectIds?: readonly string[] | undefined
  allowedVersionIds?: readonly string[] | undefined
  projectKeys?: Readonly<Record<string, string>> | undefined
}

export type NormalizedApprovedRoot = ApprovedRcloneRoot & {
  label: string
  readOnly: boolean
  external: boolean
  mode: ExchangeAccessMode
}

export type RcloneLimits = {maxBytes: number, maxEntries: number, maxStdoutBytes: number, timeoutMs: number}

type ErrorSpec = {message: string, next: string, retryable: boolean, actions: string[]}

export const ADAPTER_ERROR_CATALOG: Readonly<Record<string, ErrorSpec>> = Object.freeze({
  INVALID_REQUEST: {message: 'Invalid rclone request fields.', next: 'Use only operation, logical remoteKey, safe relativePath, stagingKey and bounded limits.', retryable: false, actions: ['fix-request']},
  INVALID_INPUT: {message: 'Invalid request input.', next: 'Correct the request fields and retry.', retryable: false, actions: ['fix-request']},
  UNCONFIGURED: {message: 'rclone executable or approved remote binding is not configured or unavailable.', next: 'Ask the Host operator to install rclone or configure the approved executable and remote root mapping, then run probe again.', retryable: false, actions: ['configure-rclone', 'retry-probe']},
  DENIED: {message: 'Operation is denied by remote permission or read-only staging policy.', next: 'Check remote permissions or use a writable approved root and writable staging, or choose read-only direction.', retryable: false, actions: ['check-permissions', 'choose-writable-root']},
  OUT_OF_SCOPE: {message: 'Requested path, key or operation is outside approved exchange bounds.', next: 'Use logical remoteKey/rootKey, safe relative paths and bounded probe/list/pull/put operations only.', retryable: false, actions: ['choose-approved-scope']},
  LIMIT: {message: 'Operation exceeded the configured size, entry, output or time limit.', next: 'Reduce file size or entry count, or ask the Host operator to review the configured exchange limits.', retryable: false, actions: ['narrow-scope', 'review-limits']},
  PARTIAL: {message: 'Remote output or transfer was incomplete or malformed.', next: 'Run read-only probe or list to verify remote state before retrying.', retryable: true, actions: ['probe-remote', 'retry']},
  STALE: {message: 'Remote metadata no longer matches the expected identity or version.', next: 'Refresh the remote listing and retry with fresh expectations.', retryable: true, actions: ['refresh-list', 'retry']},
  CONFLICT: {message: 'Destination or remote object conflict; existing files are never overwritten.', next: 'Choose a fresh packageId or target path, or download to a fresh staging directory; existing remote content was left unchanged.', retryable: false, actions: ['choose-new-target', 'refresh-remote']},
  INTEGRITY: {message: 'SHA-256 integrity verification failed on readback.', next: 'Re-read remote bytes and verify against the expected manifest SHA-256; do not use MD5, mtime or size as proof.', retryable: true, actions: ['retransfer-verify', 'inspect-source']},
  TIMEOUT: {message: 'Operation exceeded its time limit.', next: 'Check connectivity and run read-only probe/list to establish remote state before retrying.', retryable: true, actions: ['probe-remote', 'retry']},
  UNKNOWN_REMOTE: {message: 'Remote state or connectivity could not be determined.', next: 'Run read-only probe or list to check remote state before issuing another write.', retryable: true, actions: ['probe-remote', 'retry']},
  CANCELLED: {message: 'Operation was cancelled; remote cleanup is not performed.', next: 'Check remote state with probe or list before issuing a new explicit operation.', retryable: false, actions: ['probe-remote', 'start-new-operation']},
  NOT_FOUND: {message: 'Remote file or directory or local source file was not found.', next: 'List the approved root to confirm the relative path and refresh expectations.', retryable: false, actions: ['list-remote', 'refresh-path']},
})

function statusForAdapterCode(code: string, readOnly?: boolean): number {
  switch (code) {
    case 'INVALID_REQUEST': case 'INVALID_INPUT': case 'OUT_OF_SCOPE': return 400
    case 'DENIED': return readOnly ? 422 : 403
    case 'CONFLICT': case 'STALE': case 'CANCELLED': return 409
    case 'NOT_FOUND': return 404
    case 'TIMEOUT': case 'UNKNOWN_REMOTE': case 'PARTIAL': return 503
    default: return 422
  }
}

export class RcloneAdapterError extends Error {
  readonly code: string
  readonly status: number
  readonly retryable: boolean
  readonly next: string
  readonly actions: string[]
  readonly reason?: string | undefined
  readonly readOnly?: boolean | undefined

  constructor(code: string, options: {retryable?: boolean, next?: string, reason?: string, readOnly?: boolean, message?: string} = {}) {
    const key = Object.hasOwn(ADAPTER_ERROR_CATALOG, code) ? code : 'UNKNOWN_REMOTE'
    const spec = ADAPTER_ERROR_CATALOG[key]!
    super(options.message ?? spec.message)
    this.name = 'RcloneAdapterError'
    this.code = key
    const ro = options.readOnly ?? (options.reason === 'READ_ONLY' ? true : undefined)
    this.status = statusForAdapterCode(key, ro)
    this.retryable = options.retryable ?? spec.retryable
    this.next = options.next ?? (options.reason === 'READ_ONLY' ? 'This root or staging directory is read-only; choose read-only direction or a writable approved root.' : spec.next)
    this.actions = options.reason === 'READ_ONLY' ? ['choose-readonly-direction', 'choose-writable-root'] : [...spec.actions]
    if (options.reason !== undefined) this.reason = options.reason
    if (ro !== undefined) this.readOnly = ro
  }
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)

const LOGICAL_KEY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/
const SHA256_RE = /^[0-9a-fA-F]{64}$/
const SCRIPT_EXE_RE = /\.(cmd|bat|ps1|psm1|psd1|vbs|vbe|js|jse|wsf|wsc|hta|msc|lnk|com|scr|cpl|dll)$/i
const OUTCOME_KEYS = ['exitCode', 'stdout', 'stderr', 'timedOut', 'aborted', 'spawnCode', 'bytes', 'sha256', 'outputLimit'] as const

export function isValidRemoteTargetString(target: unknown): boolean {
  if (typeof target !== 'string' || target.length < 3 || target.length > 512 || /[\x00-\x1f\x7f-\x9f]/.test(target) || target.includes('\\') || target.trim() !== target) return false
  const idx = target.indexOf(':')
  if (idx <= 0) return false
  const alias = target.slice(0, idx)
  const base = target.slice(idx + 1)
  if (!LOGICAL_KEY.test(alias) || ['__proto__', 'constructor', 'prototype'].includes(alias)) return false
  if (base === '') return true
  if (base.includes(':') || base.startsWith('/') || base.endsWith('/') || base.includes('//')) return false
  return base.split('/').every(seg => seg.length > 0 && seg.length <= 255 && seg !== '.' && seg !== '..' && seg.trim() === seg)
}

export function rootIsReadOnly(root: Pick<ApprovedRcloneRoot, 'readOnly' | 'external' | 'mode'>): boolean {
  return root.readOnly === true || root.external === true || root.mode === 'readonly'
}

function rootPairKey(remoteKey: string, rootKey: string): string {
  return JSON.stringify([remoteKey, rootKey])
}

export function normalizeApprovedRoots(options: {
  roots?: readonly ApprovedRcloneRoot[] | Record<string, unknown> | undefined
  remotes?: Record<string, unknown> | undefined
}): NormalizedApprovedRoot[] {
  const map = new Map<string, NormalizedApprovedRoot>()
  const add = (raw: Partial<ApprovedRcloneRoot> & {target?: unknown}) => {
    if (typeof raw.remoteKey !== 'string' || typeof raw.rootKey !== 'string') return
    const target = typeof raw.target === 'string' ? raw.target : ''
    const ro = rootIsReadOnly(raw)
    const item: NormalizedApprovedRoot = {
      remoteKey: raw.remoteKey,
      rootKey: raw.rootKey,
      target,
      label: typeof raw.label === 'string' && raw.label.trim() ? raw.label : raw.rootKey,
      readOnly: ro,
      external: raw.external === true,
      mode: ro ? 'readonly' : 'readwrite',
      ...(raw.allowedProjectIds !== undefined ? {allowedProjectIds: [...raw.allowedProjectIds]} : {}),
      ...(raw.allowedVersionIds !== undefined ? {allowedVersionIds: [...raw.allowedVersionIds]} : {}),
      ...(raw.projectKeys !== undefined ? {projectKeys: {...raw.projectKeys}} : {}),
    }
    map.set(rootPairKey(item.remoteKey, item.rootKey), item)
  }
  const consumeRootValue = (remoteHint: string | undefined, key: string, value: unknown) => {
    if (typeof value === 'string') {
      add({remoteKey: remoteHint ?? key, rootKey: remoteHint ? 'default' : key, target: value})
      return
    }
    if (!isPlainObject(value)) return
    if (typeof value.target === 'string') {
      const rk = typeof value.rootKey === 'string' ? value.rootKey : (remoteHint ? 'default' : key)
      const mk = typeof value.remoteKey === 'string' ? value.remoteKey : (remoteHint ?? key)
      add({...value, remoteKey: mk, rootKey: rk} as Partial<ApprovedRcloneRoot>)
      return
    }
    // Nested map: { [rootKey]: target | descriptor }
    for (const [rk, nested] of Object.entries(value)) {
      if (typeof nested === 'string') add({remoteKey: remoteHint ?? key, rootKey: rk, target: nested})
      else if (isPlainObject(nested) && typeof nested.target === 'string') add({...nested, remoteKey: remoteHint ?? key, rootKey: rk} as Partial<ApprovedRcloneRoot>)
    }
  }

  if (Array.isArray(options.roots)) {
    for (const item of options.roots) if (isPlainObject(item)) add(item as Partial<ApprovedRcloneRoot>)
  } else if (isPlainObject(options.roots)) {
    for (const [k, v] of Object.entries(options.roots)) consumeRootValue(undefined, k, v)
  }
  if (isPlainObject(options.remotes)) {
    for (const [rk, v] of Object.entries(options.remotes)) consumeRootValue(rk, rk, v)
  }
  // Re-apply explicit roots after remotes so explicit roots win on collision.
  if (Array.isArray(options.roots)) {
    for (const item of options.roots) if (isPlainObject(item)) add(item as Partial<ApprovedRcloneRoot>)
  }
  return [...map.values()]
}

export function buildIsolatedRcloneEnv(options: {
  configPath?: string | undefined
  homeDir?: string | undefined
  tempDir?: string | undefined
  cacheDir?: string | undefined
  env?: Record<string, string | undefined> | undefined
  baseEnv?: Record<string, string | undefined> | undefined
}): Record<string, string> {
  const base = options.baseEnv ?? process.env
  const out: Record<string, string> = {}
  for (const key of ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'PATHEXT', 'COMSPEC']) {
    // COMSPEC is deliberately excluded from execution policy below; only copy non-shell OS vars.
    if (key === 'COMSPEC') continue
    const v = base[key]
    if (typeof v === 'string' && v.length > 0) out[key] = v
  }
  if (options.env) {
    for (const [k, v] of Object.entries(options.env)) {
      if (typeof v === 'string' && !/^(GH|GITHUB)_/.test(k) && !/^(TOKEN|PASSWORD|SECRET)/i.test(k)) out[k] = v
    }
  }
  const home = options.homeDir ?? (options.configPath ? dirname(options.configPath) : tmpdir())
  out.HOME = home
  out.USERPROFILE = home
  if (options.tempDir) {
    out.TEMP = options.tempDir
    out.TMP = options.tempDir
    out.TMPDIR = options.tempDir
  }
  if (options.configPath) out.RCLONE_CONFIG = options.configPath
  if (options.cacheDir) out.RCLONE_CACHE_DIR = options.cacheDir
  return out
}

export function resolveRcloneExecutable(configured?: string | null): string | null {
  if (configured !== undefined && configured !== null) return configured.trim() ? configured : null
  if (configured === null) return null
  const name = process.platform === 'win32' ? 'rclone.exe' : 'rclone'
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!dir) continue
    const candidate = join(dir, name)
    try {
      if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
    } catch { /* keep searching */ }
  }
  return null
}

const insideRoot = (root: string, target: string): boolean => {
  const r = resolve(root), t = resolve(target)
  const rf = process.platform === 'win32' ? r.toLowerCase() : r
  const tf = process.platform === 'win32' ? t.toLowerCase() : t
  return tf === rf || tf.startsWith(rf.endsWith(sep) ? rf : rf + sep)
}

const lstatOrNull = (p: string) => {
  try { return lstatSync(p) } catch (e) {
    if (e !== null && typeof e === 'object' && (e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

// Preflight equivalent to (and stricter than) E01 defaultRunner local checks, because custom
// Host runners and --ignore-existing semantics must never rely on rclone to enforce local policy.
function preflightLocal(context: RcloneRunnerContext, readOnlyStaging: boolean): void {
  if (context.operation !== 'pull' && context.operation !== 'put') return
  if (!context.stagingRoot || !context.local || !isAbsolute(context.stagingRoot) || !isAbsolute(context.local)) {
    throw new RcloneAdapterError('UNCONFIGURED', {reason: 'STAGING_UNCONFIGURED'})
  }
  const rootAbs = resolve(context.stagingRoot), localAbs = resolve(context.local)
  if (!insideRoot(rootAbs, localAbs) || rootAbs === localAbs) throw new RcloneAdapterError('OUT_OF_SCOPE')

  let rootStat
  try { rootStat = lstatSync(rootAbs) } catch { throw new RcloneAdapterError('UNCONFIGURED', {reason: 'STAGING_UNCONFIGURED'}) }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new RcloneAdapterError('OUT_OF_SCOPE')
  let rootReal: string
  try { rootReal = realpathSync.native(rootAbs) } catch { throw new RcloneAdapterError('UNCONFIGURED', {reason: 'STAGING_UNCONFIGURED'}) }

  // Walk existing components under root to reject symlinks/reparse escapes before creating or reading anything.
  const rel = relative(rootAbs, localAbs)
  const parts = rel.split(sep).filter(Boolean)
  let cur = rootAbs
  for (let i = 0; i < parts.length - 1; i++) {
    cur = join(cur, parts[i]!)
    const st = lstatOrNull(cur)
    if (!st) break
    if (st.isSymbolicLink() || !st.isDirectory()) throw new RcloneAdapterError('OUT_OF_SCOPE')
    if (!insideRoot(rootReal, realpathSync.native(cur))) throw new RcloneAdapterError('OUT_OF_SCOPE')
  }

  if (context.operation === 'put') {
    const st = lstatOrNull(localAbs)
    if (!st) throw new RcloneAdapterError('NOT_FOUND')
    if (st.isSymbolicLink() || !st.isFile()) throw new RcloneAdapterError('OUT_OF_SCOPE')
    if (!insideRoot(rootReal, realpathSync.native(localAbs))) throw new RcloneAdapterError('OUT_OF_SCOPE')
    if (st.size > context.maxBytes) throw new RcloneAdapterError('LIMIT')
    return
  }

  // pull destination: read-only staging and any pre-existing target are refused.
  if (readOnlyStaging) throw new RcloneAdapterError('DENIED', {reason: 'READ_ONLY', readOnly: true})
  if (lstatOrNull(localAbs)) throw new RcloneAdapterError('CONFLICT')
  let ancestor = dirname(localAbs)
  while (!lstatOrNull(ancestor)) {
    const next = dirname(ancestor)
    if (next === ancestor || !insideRoot(rootAbs, next)) throw new RcloneAdapterError('OUT_OF_SCOPE')
    ancestor = next
  }
  if (!insideRoot(rootReal, realpathSync.native(ancestor))) throw new RcloneAdapterError('OUT_OF_SCOPE')
}

export function createDefaultRcloneRunner(defaults: {
  configPath?: string | undefined
  configDir?: string | undefined
  homeDir?: string | undefined
  tempDir?: string | undefined
  cacheDir?: string | undefined
  env?: Record<string, string | undefined> | undefined
} = {}): RcloneRunner {
  return (executable, argv, runOptions, context) => {
    preflightLocal(context, context.readOnly === true)
    const configPath = defaults.configPath ?? (defaults.configDir ? join(defaults.configDir, 'rclone.conf') : undefined)
    const homeDir = defaults.homeDir ?? (configPath ? dirname(configPath) : undefined)
    if (homeDir) mkdirSync(homeDir, {recursive: true})
    if (defaults.tempDir) mkdirSync(defaults.tempDir, {recursive: true})
    if (context.operation === 'pull' && context.local) {
      mkdirSync(dirname(resolve(context.local)), {recursive: true})
    }
    const env = runOptions.env ?? buildIsolatedRcloneEnv({
      configPath, homeDir, tempDir: defaults.tempDir, cacheDir: defaults.cacheDir, env: defaults.env,
    })
    const prefix: string[] = []
    if (configPath) prefix.push('--config', configPath)
    if (defaults.cacheDir) prefix.push('--cache-dir', defaults.cacheDir)
    const finalArgv = [...prefix, ...argv]

    return new Promise<RcloneOutcome>(resolveRun => {
      let child
      try {
        child = spawn(executable, finalArgv, {
          shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env,
          ...(runOptions.cwd ? {cwd: runOptions.cwd} : {}),
        })
      } catch (error) {
        const code = error !== null && typeof error === 'object' && typeof (error as NodeJS.ErrnoException).code === 'string'
          ? (error as NodeJS.ErrnoException).code! : 'SPAWN_ERROR'
        resolveRun({spawnCode: code, exitCode: null, stdout: '', stderr: ''})
        return
      }
      let settled = false, outputLimit = false
      let outBytes = 0, errBytes = 0
      const outChunks: Buffer[] = [], errChunks: Buffer[] = []
      const onAbort = () => { try { child.kill('SIGKILL') } catch { /* already exited */ } }
      const finish = (value: RcloneOutcome) => {
        if (settled) return
        settled = true
        runOptions.signal.removeEventListener('abort', onAbort)
        resolveRun(value)
      }
      if (runOptions.signal.aborted) {
        onAbort()
        finish({exitCode: null, aborted: true, stdout: '', stderr: ''})
        return
      }
      runOptions.signal.addEventListener('abort', onAbort, {once: true})
      child.stdout?.on('data', (chunk: Buffer) => {
        if (outputLimit) return
        outBytes += chunk.length
        if (outBytes > runOptions.maxStdoutBytes) {
          outputLimit = true
          onAbort()
          return
        }
        outChunks.push(chunk)
      })
      child.stderr?.on('data', (chunk: Buffer) => {
        if (errBytes >= runOptions.maxStderrBytes) return
        const remaining = runOptions.maxStderrBytes - errBytes
        errBytes += remaining
        errChunks.push(chunk.subarray(0, remaining))
      })
      child.on('error', (error: NodeJS.ErrnoException) => {
        finish({spawnCode: typeof error.code === 'string' ? error.code : 'SPAWN_ERROR', exitCode: null, stdout: '', stderr: ''})
      })
      child.on('close', (code: number | null) => {
        const value: RcloneOutcome = {exitCode: code, stdout: Buffer.concat(outChunks).toString('utf8'), stderr: Buffer.concat(errChunks).toString('utf8')}
        if (runOptions.signal.aborted) value.aborted = true
        if (outputLimit) value.outputLimit = true
        finish(value)
      })
    })
  }
}

type PlanShape = {
  operation: 'probe' | 'list' | 'pull' | 'put'
  executable: string
  argv: string[]
  shell: false
  timeoutMs: number
  maxStdoutBytes: number
  maxStderrBytes: number
  limits: {maxBytes: number, maxEntries: number, maxStdoutBytes: number}
  remote: string
  local: string | null
  stagingRoot: string | null
}

type EntryShape = {
  id: string | null
  name: string
  type: 'file' | 'dir'
  size: number
  modTime: string | null
  hashes: {md5?: string, sha1?: string, sha256?: string}
  weakIdentity: boolean
}

type ProbeResultShape = {operation: 'probe', entry: EntryShape}
type ListResultShape = {operation: 'list', entries: EntryShape[], total: number, truncated: boolean}

export type AdapterRunOptions = {signal?: AbortSignal, timeoutMs?: number}

export type RcloneAdapterOptions = {
  enabled?: boolean | undefined
  executable?: string | null | undefined
  executablePath?: string | null | undefined
  runner?: RcloneRunner | undefined
  versionRunner?: RcloneRunner | undefined
  roots?: readonly ApprovedRcloneRoot[] | Record<string, unknown> | undefined
  remotes?: Record<string, unknown> | undefined
  staging?: Record<string, string | {root: string, readOnly?: boolean}> | undefined
  stagingRoot?: string | undefined
  stagingDir?: string | undefined
  privateStagingRoot?: string | undefined
  configPath?: string | undefined
  configDir?: string | undefined
  homeDir?: string | undefined
  tempDir?: string | undefined
  cacheDir?: string | undefined
  env?: Record<string, string | undefined> | undefined
  limits?: {maxBytes?: number, maxEntries?: number, maxStdoutBytes?: number, timeoutMs?: number} | undefined
  onElementCall?: ElementObserver | undefined
}

const EXEC_KEYS = ['operation', 'remoteKey', 'relativePath', 'stagingKey', 'timeoutMs', 'limits'] as const
const TRANSFER_KEYS = ['remoteKey', 'rootKey', 'relativePath', 'stagingKey', 'timeoutMs', 'limits'] as const
const PULL_KEYS = [...TRANSFER_KEYS, 'expectedSha256'] as const
const PUT_KEYS = [...TRANSFER_KEYS] as const
const PROBE_KEYS = ['remoteKey', 'rootKey', 'relativePath', 'timeoutMs'] as const
const LIST_KEYS = ['remoteKey', 'rootKey', 'relativePath', 'timeoutMs'] as const

async function hashFileBytes(path: string): Promise<{bytes: number, sha256: string}> {
  return new Promise((resolveHash, reject) => {
    const hash = createHash('sha256')
    let bytes = 0
    const stream = createReadStream(path)
    stream.on('data', (chunk: string | Buffer) => {
      const b = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
      bytes += b.byteLength
      hash.update(b)
    })
    stream.on('error', reject)
    stream.on('end', () => resolveHash({bytes, sha256: hash.digest('hex')}))
  })
}

const staticReadback = (root: NormalizedApprovedRoot) => ({
  accessMode: root.readOnly ? 'readonly' as const : 'readwrite' as const,
  readOnly: root.readOnly,
  canRead: true,
  canWrite: !root.readOnly,
})

export function createRcloneAdapter(options: RcloneAdapterOptions) {
  const rootsList = normalizeApprovedRoots(options)
  const rootMap = new Map<string, NormalizedApprovedRoot>()
  for (const r of rootsList) rootMap.set(rootPairKey(r.remoteKey, r.rootKey), r)

  const stagingMap = new Map<string, {root: string, readOnly: boolean}>()
  for (const [k, v] of Object.entries(options.staging ?? {})) {
    if (typeof v === 'string') stagingMap.set(k, {root: v, readOnly: false})
    else if (isPlainObject(v) && typeof v.root === 'string') stagingMap.set(k, {root: v.root, readOnly: v.readOnly === true})
  }

  const baseLimits: RcloneLimits = {
    maxBytes: options.limits?.maxBytes ?? 104857600,
    maxEntries: options.limits?.maxEntries ?? 100,
    maxStdoutBytes: options.limits?.maxStdoutBytes ?? 4194304,
    timeoutMs: options.limits?.timeoutMs ?? 30000,
  }
  const privateBase = options.stagingRoot ?? options.privateStagingRoot ?? options.stagingDir ?? join(tmpdir(), 'tally-exchange-private-staging')
  const defaultRunner = createDefaultRcloneRunner({
    configPath: options.configPath, configDir: options.configDir, homeDir: options.homeDir,
    tempDir: options.tempDir, cacheDir: options.cacheDir, env: options.env,
  })
  const runner: RcloneRunner = options.runner ?? defaultRunner
  const versionRunner: RcloneRunner = options.versionRunner ?? runner
  const observer = options.onElementCall

  const executableOrThrow = (): string => {
    const configured = 'executable' in options ? options.executable : options.executablePath
    const exe = resolveRcloneExecutable(configured)
    if (!exe || !isAbsolute(exe) || SCRIPT_EXE_RE.test(exe)) {
      throw new RcloneAdapterError('UNCONFIGURED', {reason: 'EXECUTABLE_NOT_CONFIGURED'})
    }
    return exe
  }

  const rootFor = (remoteKey: unknown, rootKey: unknown): NormalizedApprovedRoot => {
    if (typeof remoteKey !== 'string' || !LOGICAL_KEY.test(remoteKey)) throw new RcloneAdapterError('OUT_OF_SCOPE')
    if (typeof rootKey !== 'string' || !LOGICAL_KEY.test(rootKey)) throw new RcloneAdapterError('OUT_OF_SCOPE')
    const root = rootMap.get(rootPairKey(remoteKey, rootKey))
    if (!root || !isValidRemoteTargetString(root.target)) {
      throw new RcloneAdapterError('UNCONFIGURED', {reason: 'ROOT_NOT_APPROVED'})
    }
    return root
  }

  const effectiveLimits = (raw: unknown, overrideTimeout?: number): RcloneLimits => {
    const out: RcloneLimits = {...baseLimits}
    if (raw !== undefined) {
      if (!isPlainObject(raw)) throw new RcloneAdapterError('INVALID_REQUEST')
      for (const k of Object.keys(raw)) if (!['maxBytes', 'maxEntries', 'maxStdoutBytes'].includes(k)) throw new RcloneAdapterError('INVALID_REQUEST')
      for (const k of ['maxBytes', 'maxEntries', 'maxStdoutBytes'] as const) {
        if (raw[k] !== undefined) {
          const v = raw[k]
          if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1) throw new RcloneAdapterError('LIMIT')
          out[k] = v
        }
      }
    }
    const t = overrideTimeout
    if (t !== undefined) {
      if (typeof t !== 'number' || !Number.isSafeInteger(t) || t < 1 || t > 600000) throw new RcloneAdapterError('LIMIT')
      out.timeoutMs = t
    }
    return out
  }

  const hostBindingFor = (executable: string, root: NormalizedApprovedRoot, extraStaging: Record<string, {root: string, readOnly: boolean}> = {}) => ({
    executable,
    remotes: {[root.remoteKey]: root.target},
    staging: {
      ...Object.fromEntries([...stagingMap.entries()].map(([k, v]) => [k, {root: v.root, readOnly: v.readOnly}])),
      ...extraStaging,
    },
  })

  const mapFailure = (error: unknown): RcloneAdapterError => {
    if (error instanceof RcloneAdapterError) return error
    if (error !== null && typeof error === 'object') {
      const err = error as {code?: unknown, reason?: unknown, readOnly?: unknown, retryable?: unknown, next?: unknown}
      const code = typeof err.code === 'string' && Object.hasOwn(ADAPTER_ERROR_CATALOG, err.code) ? err.code : 'UNKNOWN_REMOTE'
      const reason = typeof err.reason === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(err.reason) ? err.reason : undefined
      const readOnly = err.readOnly === true ? true : undefined
      return new RcloneAdapterError(code, {
        ...(typeof err.retryable === 'boolean' ? {retryable: err.retryable} : {}),
        ...(typeof err.next === 'string' && err.next.trim() ? {next: err.next} : {}),
        ...(reason !== undefined ? {reason} : {}),
        ...(readOnly !== undefined ? {readOnly} : {}),
      })
    }
    return new RcloneAdapterError('UNKNOWN_REMOTE')
  }

  const runBounded = async (
    executable: string,
    argv: string[],
    runOpts: {timeoutMs: number, maxStdoutBytes: number, maxStderrBytes: number},
    context: RcloneRunnerContext,
    chosenRunner: RcloneRunner,
    externalSignal?: AbortSignal,
  ): Promise<RcloneOutcome> => {
    if (externalSignal?.aborted) throw new RcloneAdapterError('CANCELLED')
    const controller = new AbortController()
    const cleanEnv = buildIsolatedRcloneEnv({
      configPath: options.configPath, homeDir: options.homeDir, tempDir: options.tempDir,
      cacheDir: options.cacheDir, env: options.env,
    })
    const fullRunOptions: RcloneRunnerOptions = {
      shell: false, windowsHide: true, timeoutMs: runOpts.timeoutMs, signal: controller.signal,
      maxStdoutBytes: runOpts.maxStdoutBytes, maxStderrBytes: runOpts.maxStderrBytes, env: cleanEnv,
    }
    type Win = {kind: 'outcome', outcome: RcloneOutcome} | {kind: 'error', error: unknown} | {kind: 'timeout'} | {kind: 'cancel'}
    const work: Promise<Win> = Promise.resolve()
      .then(() => chosenRunner(executable, argv, fullRunOptions, context))
      .then(outcome => ({kind: 'outcome' as const, outcome}), error => ({kind: 'error' as const, error}))

    let timer: ReturnType<typeof setTimeout> | undefined
    let onAbort: (() => void) | undefined
    let timedOut = false
    const timeoutPromise = new Promise<Win>(res => {
      timer = setTimeout(() => { timedOut = true; controller.abort(); res({kind: 'timeout'}) }, runOpts.timeoutMs)
    })
    const cancelPromise = new Promise<Win>(res => {
      if (!externalSignal) return
      onAbort = () => { controller.abort(); res({kind: 'cancel'}) }
      externalSignal.addEventListener('abort', onAbort, {once: true})
    })

    let winner: Win
    try {
      winner = await Promise.race([work, timeoutPromise, cancelPromise])
    } finally {
      if (timer !== undefined) clearTimeout(timer)
      if (externalSignal && onAbort) externalSignal.removeEventListener('abort', onAbort)
    }

    if (winner.kind === 'timeout' || timedOut) throw new RcloneAdapterError('TIMEOUT')
    if (winner.kind === 'cancel') throw new RcloneAdapterError('CANCELLED')
    if (winner.kind === 'error') {
      if (controller.signal.aborted) throw new RcloneAdapterError(externalSignal?.aborted ? 'CANCELLED' : 'TIMEOUT')
      const code = winner.error !== null && typeof winner.error === 'object' && typeof (winner.error as {code?: unknown}).code === 'string'
        ? (winner.error as {code: string}).code : ''
      const syscall = winner.error !== null && typeof winner.error === 'object' && typeof (winner.error as {syscall?: unknown}).syscall === 'string'
        ? (winner.error as {syscall: string}).syscall : ''
      if (code === 'ENOENT') {
        if (syscall.startsWith('spawn') || syscall === '') throw new RcloneAdapterError('UNCONFIGURED', {reason: 'EXECUTABLE_NOT_FOUND'})
        throw new RcloneAdapterError('NOT_FOUND', {reason: 'LOCAL_FILE_NOT_FOUND'})
      }
      if (code === 'EACCES' || code === 'EPERM') throw new RcloneAdapterError('DENIED', {reason: 'PERMISSION_DENIED'})
      throw mapFailure(winner.error)
    }
    if (!isPlainObject(winner.outcome)) throw new RcloneAdapterError('UNKNOWN_REMOTE')
    if (winner.outcome.spawnCode !== undefined) {
      if (winner.outcome.spawnCode === 'ENOENT') throw new RcloneAdapterError('UNCONFIGURED', {reason: 'EXECUTABLE_NOT_FOUND'})
      if (winner.outcome.spawnCode === 'EACCES' || winner.outcome.spawnCode === 'EPERM') throw new RcloneAdapterError('DENIED', {reason: 'PERMISSION_DENIED'})
      // Non-ENOENT spawnCode can also be classified by E01; keep in outcome for parser below unless missing.
    }
    return winner.outcome
  }

  const runE01 = async (
    req: {operation: 'probe' | 'list' | 'pull' | 'put', remoteKey: string, relativePath?: string, stagingKey?: string, timeoutMs: number, limits: {maxBytes: number, maxEntries: number, maxStdoutBytes: number}},
    root: NormalizedApprovedRoot,
    executable: string,
    extraStaging: Record<string, {root: string, readOnly: boolean}> = {},
    runOptions: {signal?: AbortSignal, readOnly?: boolean} = {},
  ): Promise<{plan: PlanShape, result: Record<string, unknown>}> => {
    const host = hostBindingFor(executable, root, extraStaging)
    const e01Req: Record<string, unknown> = {
      operation: req.operation, remoteKey: req.remoteKey,
      ...(req.relativePath !== undefined ? {relativePath: req.relativePath} : {}),
      ...(req.stagingKey !== undefined && (req.operation === 'pull' || req.operation === 'put') ? {stagingKey: req.stagingKey} : {}),
      timeoutMs: req.timeoutMs,
      limits: {maxBytes: req.limits.maxBytes, maxEntries: req.limits.maxEntries, maxStdoutBytes: req.limits.maxStdoutBytes},
    }
    try {
      const plan = callElement('storage.rclone', e01Req, host, observer) as unknown as PlanShape
      const outcome = await runBounded(plan.executable, plan.argv, plan, {
        operation: plan.operation, relativePath: req.relativePath ?? '', local: plan.local,
        stagingRoot: plan.stagingRoot, maxBytes: plan.limits.maxBytes,
        ...(runOptions.readOnly !== undefined ? {readOnly: runOptions.readOnly} : {}),
      }, runner, runOptions.signal)
      const parsedOutcome: Record<string, unknown> = {}
      for (const k of OUTCOME_KEYS) if (outcome[k] !== undefined) parsedOutcome[k] = outcome[k]
      const parsed = callElement('storage.rclone', {...e01Req, outcome: parsedOutcome}, host, observer)
      return {plan, result: parsed as Record<string, unknown>}
    } catch (error) {
      throw mapFailure(error)
    }
  }

  const rawProbeEntry = async (root: NormalizedApprovedRoot, relativePath: string, limits: RcloneLimits, executable: string, signal?: AbortSignal): Promise<EntryShape> => {
    const {result} = await runE01({
      operation: 'probe', remoteKey: root.remoteKey, relativePath, timeoutMs: limits.timeoutMs,
      limits: {maxBytes: limits.maxBytes, maxEntries: limits.maxEntries, maxStdoutBytes: limits.maxStdoutBytes},
    }, root, executable, {}, signal ? {signal} : {})
    return (result as unknown as ProbeResultShape).entry
  }

  const pullInternal = async (
    input: Record<string, unknown>,
    runOptions: AdapterRunOptions = {},
  ) => {
    for (const k of Object.keys(input)) if (!(PULL_KEYS as readonly string[]).includes(k)) throw new RcloneAdapterError('OUT_OF_SCOPE')
    const root = rootFor(input.remoteKey, input.rootKey)
    const relPath = typeof input.relativePath === 'string' ? input.relativePath : ''
    if (!relPath) throw new RcloneAdapterError('INVALID_REQUEST')
    const limits = effectiveLimits(input.limits, runOptions.timeoutMs ?? (typeof input.timeoutMs === 'number' ? input.timeoutMs : undefined))
    const executable = executableOrThrow()
    if (input.expectedSha256 !== undefined && (typeof input.expectedSha256 !== 'string' || !SHA256_RE.test(input.expectedSha256))) {
      throw new RcloneAdapterError('INVALID_REQUEST')
    }

    // 1. Resolve Host-owned staging policy FIRST (read-only refusals must precede all runner calls).
    let usedStagingKey: string
    let destRoot: string
    let extraStaging: Record<string, {root: string, readOnly: boolean}>
    if (input.stagingKey !== undefined) {
      if (typeof input.stagingKey !== 'string' || !LOGICAL_KEY.test(input.stagingKey)) throw new RcloneAdapterError('OUT_OF_SCOPE')
      const st = stagingMap.get(input.stagingKey)
      if (!st) throw new RcloneAdapterError('UNCONFIGURED', {reason: 'STAGING_UNCONFIGURED'})
      if (st.readOnly) throw new RcloneAdapterError('DENIED', {reason: 'READ_ONLY', readOnly: true})
      usedStagingKey = input.stagingKey
      destRoot = st.root
      extraStaging = {[usedStagingKey]: {root: destRoot, readOnly: false}}
    } else {
      mkdirSync(privateBase, {recursive: true})
      destRoot = realpathSync.native(mkdtempSyncPrivate(privateBase))
      usedStagingKey = 'private'
      extraStaging = {[usedStagingKey]: {root: destRoot, readOnly: false}}
    }

    // 2. Remote stat: enforces type and byte cap before any local destination is created.
    const entry = await rawProbeEntry(root, relPath, limits, executable, runOptions.signal)
    if (entry.type !== 'file') throw new RcloneAdapterError('INVALID_REQUEST', {next: 'Pull expects a single remote file path, not a directory.'})
    if (entry.size > limits.maxBytes) throw new RcloneAdapterError('LIMIT')

    const {plan} = await runE01({
      operation: 'pull', remoteKey: root.remoteKey, relativePath: relPath, stagingKey: usedStagingKey,
      timeoutMs: limits.timeoutMs, limits: {maxBytes: limits.maxBytes, maxEntries: limits.maxEntries, maxStdoutBytes: limits.maxStdoutBytes},
    }, root, executable, extraStaging, runOptions.signal ? {signal: runOptions.signal, readOnly: false} : {readOnly: false})
    if (!plan.local || !insideRoot(resolve(destRoot), resolve(plan.local))) throw new RcloneAdapterError('OUT_OF_SCOPE')

    let hashed: {bytes: number, sha256: string}
    try {
      const st = lstatSync(plan.local)
      if (!st.isFile() || st.isSymbolicLink()) throw new RcloneAdapterError('INTEGRITY')
      hashed = await hashFileBytes(plan.local)
    } catch (e) {
      throw e instanceof RcloneAdapterError ? e : new RcloneAdapterError('INTEGRITY')
    }
    const expectedSha = (input.expectedSha256 as string | undefined)?.toLowerCase() ?? entry.hashes.sha256?.toLowerCase()
    if (hashed.bytes > limits.maxBytes || (expectedSha !== undefined && hashed.sha256 !== expectedSha)) {
      try { rmSyncSafe(plan.local) } catch { /* private staging best-effort cleanup */ }
      throw new RcloneAdapterError(hashed.bytes > limits.maxBytes ? 'LIMIT' : 'INTEGRITY')
    }
    return {
      operation: 'pull' as const, remoteKey: root.remoteKey, rootKey: root.rootKey, relativePath: relPath,
      bytes: hashed.bytes, sha256: hashed.sha256, hashChecked: expectedSha !== undefined, readbackVerified: true,
      stagingKey: usedStagingKey, localPath: plan.local,
    }
  }

  const putInternal = async (
    input: Record<string, unknown>,
    runOptions: AdapterRunOptions = {},
  ) => {
    for (const k of Object.keys(input)) if (!(PUT_KEYS as readonly string[]).includes(k)) throw new RcloneAdapterError('OUT_OF_SCOPE')
    const root = rootFor(input.remoteKey, input.rootKey)
    if (root.readOnly) throw new RcloneAdapterError('DENIED', {reason: 'READ_ONLY', readOnly: true})
    const relPath = typeof input.relativePath === 'string' ? input.relativePath : ''
    if (!relPath || typeof input.stagingKey !== 'string') throw new RcloneAdapterError('INVALID_REQUEST')
    const st = stagingMap.get(input.stagingKey)
    if (!st) throw new RcloneAdapterError('UNCONFIGURED', {reason: 'STAGING_UNCONFIGURED'})
    const limits = effectiveLimits(input.limits, runOptions.timeoutMs ?? (typeof input.timeoutMs === 'number' ? input.timeoutMs : undefined))
    const executable = executableOrThrow()

    // Validate local source via E01 put plan (checks staging root, relativePath, argv) and Host preflight.
    const host = hostBindingFor(executable, root)
    let putPlan: PlanShape
    try {
      putPlan = callElement('storage.rclone', {
        operation: 'put', remoteKey: root.remoteKey, relativePath: relPath, stagingKey: input.stagingKey,
        timeoutMs: limits.timeoutMs, limits: {maxBytes: limits.maxBytes, maxEntries: limits.maxEntries, maxStdoutBytes: limits.maxStdoutBytes},
      }, host, observer) as PlanShape
    } catch (e) { throw mapFailure(e) }
    if (!putPlan.local || !insideRoot(st.root, putPlan.local)) throw new RcloneAdapterError('OUT_OF_SCOPE')
    let sourceStat
    try { sourceStat = lstatSync(putPlan.local) } catch { throw new RcloneAdapterError('NOT_FOUND') }
    if (sourceStat.isSymbolicLink() || !sourceStat.isFile()) throw new RcloneAdapterError('OUT_OF_SCOPE')
    if (sourceStat.size > limits.maxBytes) throw new RcloneAdapterError('LIMIT')
    const sourceHash = await hashFileBytes(putPlan.local)
    if (sourceHash.bytes !== sourceStat.size || sourceHash.bytes > limits.maxBytes) throw new RcloneAdapterError('LIMIT')

    // Preflight remote existence via Host readback of existing remote bytes (never overwrite).
    let remoteExists = false
    try {
      await rawProbeEntry(root, relPath, limits, executable, runOptions.signal)
      remoteExists = true
    } catch (e) {
      const ae = mapFailure(e)
      if (ae.code === 'NOT_FOUND') remoteExists = false
      else throw ae
    }
    if (remoteExists) {
      const existingLocal = await pullFreshToPrivate(root, relPath, limits, executable, runOptions)
      const existingHash = await hashFileBytes(existingLocal)
      if (existingHash.sha256 === sourceHash.sha256 && existingHash.bytes === sourceHash.bytes) {
        return {
          operation: 'put' as const, remoteKey: root.remoteKey, rootKey: root.rootKey, relativePath: relPath,
          bytes: sourceHash.bytes, sha256: sourceHash.sha256, hashChecked: true, readbackVerified: true,
          uploaded: false, deduplicated: true,
        }
      }
      throw new RcloneAdapterError('CONFLICT', {reason: 'REMOTE_EXISTS_DIFFERENT_CONTENT'})
    }

    // Upload via locked E01 put plan/parse (--ignore-existing), then Host SHA-256 byte readback from remote.
    await runE01({
      operation: 'put', remoteKey: root.remoteKey, relativePath: relPath, stagingKey: input.stagingKey,
      timeoutMs: limits.timeoutMs, limits: {maxBytes: limits.maxBytes, maxEntries: limits.maxEntries, maxStdoutBytes: limits.maxStdoutBytes},
    }, root, executable, {}, runOptions.signal ? {signal: runOptions.signal, readOnly: false} : {readOnly: false})

    const verifyLocal = await pullFreshToPrivate(root, relPath, limits, executable, runOptions)
    const verifyHash = await hashFileBytes(verifyLocal)
    if (verifyHash.sha256 !== sourceHash.sha256 || verifyHash.bytes !== sourceHash.bytes) {
      throw new RcloneAdapterError('CONFLICT', {reason: 'REMOTE_READBACK_MISMATCH'})
    }
    return {
      operation: 'put' as const, remoteKey: root.remoteKey, rootKey: root.rootKey, relativePath: relPath,
      bytes: sourceHash.bytes, sha256: sourceHash.sha256, hashChecked: true, readbackVerified: true,
      uploaded: true, deduplicated: false,
    }
  }

  const pullFreshToPrivate = async (root: NormalizedApprovedRoot, relPath: string, limits: RcloneLimits, executable: string, runOptions: AdapterRunOptions) => {
    mkdirSync(privateBase, {recursive: true})
    const freshDir = mkdtempSyncPrivate(privateBase)
    const key = 'readback'
    const {plan} = await runE01({
      operation: 'pull', remoteKey: root.remoteKey, relativePath: relPath, stagingKey: key,
      timeoutMs: limits.timeoutMs, limits: {maxBytes: limits.maxBytes, maxEntries: limits.maxEntries, maxStdoutBytes: limits.maxStdoutBytes},
    }, root, executable, {[key]: {root: freshDir, readOnly: false}}, runOptions.signal ? {signal: runOptions.signal, readOnly: false} : {readOnly: false})
    if (!plan.local || !insideRoot(freshDir, plan.local)) throw new RcloneAdapterError('OUT_OF_SCOPE')
    return plan.local
  }

  const probe = async (input: Record<string, unknown>, runOptions: AdapterRunOptions = {}) => {
    for (const k of Object.keys(input)) if (!(PROBE_KEYS as readonly string[]).includes(k)) throw new RcloneAdapterError('OUT_OF_SCOPE')
    const root = rootFor(input.remoteKey, input.rootKey)
    const relPath = input.relativePath === undefined ? '' : input.relativePath
    if (typeof relPath !== 'string') throw new RcloneAdapterError('INVALID_REQUEST')
    const timeoutMs = runOptions.timeoutMs ?? (typeof input.timeoutMs === 'number' ? input.timeoutMs : baseLimits.timeoutMs)
    const limits = effectiveLimits(undefined, timeoutMs)
    const executable = executableOrThrow()
    const {result} = await runE01({
      operation: 'probe', remoteKey: root.remoteKey, relativePath: relPath, timeoutMs, limits,
    }, root, executable, {}, runOptions.signal ? {signal: runOptions.signal} : {})

    // Fixed version command (never user-supplied argv). Non-zero version output falls back to 'unknown'
    // when root probe succeeded; spawn failures still classify as UNCONFIGURED/DENIED.
    const vOutcome = await runBounded(executable, ['version'], {
      timeoutMs, maxStdoutBytes: 65536, maxStderrBytes: 16384,
    }, {operation: 'version', relativePath: '', local: null, stagingRoot: null, maxBytes: limits.maxBytes}, versionRunner, runOptions.signal)
    if (vOutcome.aborted === true) throw new RcloneAdapterError('CANCELLED')
    if (vOutcome.timedOut === true) throw new RcloneAdapterError('TIMEOUT')
    let version = 'unknown'
    if ((vOutcome.exitCode === 0 || vOutcome.exitCode === undefined) && typeof vOutcome.stdout === 'string') {
      const m = vOutcome.stdout.match(/rclone\s+(v?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?)/i)
      if (m?.[1]) version = m[1]
    }
    void result
    const policy = staticReadback(root)
    return {
      ok: true as const,
      remoteKey: root.remoteKey,
      rootKey: root.rootKey,
      version,
      capabilities: ['probe', 'list', 'pull', 'put', 'lsjson', 'copyto', 'sha256-readback', 'no-overwrite'],
      policy,
      readOnly: root.readOnly,
      accessMode: policy.accessMode,
    }
  }

  const list = async (input: Record<string, unknown>, runOptions: AdapterRunOptions = {}) => {
    for (const k of Object.keys(input)) if (!(LIST_KEYS as readonly string[]).includes(k)) throw new RcloneAdapterError('OUT_OF_SCOPE')
    const root = rootFor(input.remoteKey, input.rootKey)
    const relPath = input.relativePath === undefined ? '' : input.relativePath
    if (typeof relPath !== 'string') throw new RcloneAdapterError('INVALID_REQUEST')
    const limits = effectiveLimits(undefined, runOptions.timeoutMs ?? (typeof input.timeoutMs === 'number' ? input.timeoutMs : baseLimits.timeoutMs))
    const executable = executableOrThrow()
    const {result} = await runE01({
      operation: 'list', remoteKey: root.remoteKey, relativePath: relPath, timeoutMs: limits.timeoutMs,
      limits: {maxBytes: limits.maxBytes, maxEntries: limits.maxEntries, maxStdoutBytes: limits.maxStdoutBytes},
    }, root, executable, {}, runOptions.signal ? {signal: runOptions.signal} : {})
    const r = result as unknown as ListResultShape
    return {
      remoteKey: root.remoteKey, rootKey: root.rootKey,
      entries: r.entries, total: r.total, truncated: r.truncated,
      readOnly: root.readOnly, accessMode: root.readOnly ? 'readonly' as const : 'readwrite' as const,
    }
  }

  const execute = async (input: Record<string, unknown>, runOptions: AdapterRunOptions = {}): Promise<unknown> => {
    if (!isPlainObject(input)) throw new RcloneAdapterError('INVALID_REQUEST')
    if (typeof input.operation !== 'string') throw new RcloneAdapterError('INVALID_REQUEST')
    const {operation, ...rest} = input
    if (operation === 'probe') return runRawProbeOnly(rest, runOptions)
    if (operation === 'list') return runRawListOnly(rest, runOptions)
    if (operation === 'pull') return pullInternal(rest, runOptions)
    if (operation === 'put') return putInternal(rest, runOptions)
    throw new RcloneAdapterError('OUT_OF_SCOPE')
  }

  const rawListOrProbeKeys = ['operation', 'remoteKey', 'relativePath', 'timeoutMs', 'limits'] as const

  const runRawProbeOnly = async (input: Record<string, unknown>, runOptions: AdapterRunOptions) => {
    for (const k of Object.keys(input)) if (!(rawListOrProbeKeys as readonly string[]).includes(k)) throw new RcloneAdapterError('OUT_OF_SCOPE')
    const root = rootFor(input.remoteKey, input.rootKey)
    const relPath = typeof input.relativePath === 'string' ? input.relativePath : ''
    const limits = effectiveLimits(input.limits, runOptions.timeoutMs ?? (typeof input.timeoutMs === 'number' ? input.timeoutMs : undefined))
    const executable = executableOrThrow()
    const {result} = await runE01({
      operation: 'probe', remoteKey: root.remoteKey, relativePath: relPath, timeoutMs: limits.timeoutMs,
      limits: {maxBytes: limits.maxBytes, maxEntries: limits.maxEntries, maxStdoutBytes: limits.maxStdoutBytes},
    }, root, executable, {}, runOptions.signal ? {signal: runOptions.signal} : {})
    return result
  }

  const runRawListOnly = async (input: Record<string, unknown>, runOptions: AdapterRunOptions) => {
    for (const k of Object.keys(input)) if (!(rawListOrProbeKeys as readonly string[]).includes(k)) throw new RcloneAdapterError('OUT_OF_SCOPE')
    const root = rootFor(input.remoteKey, input.rootKey)
    const relPath = typeof input.relativePath === 'string' ? input.relativePath : ''
    const limits = effectiveLimits(input.limits, runOptions.timeoutMs ?? (typeof input.timeoutMs === 'number' ? input.timeoutMs : undefined))
    const executable = executableOrThrow()
    const {result} = await runE01({
      operation: 'list', remoteKey: root.remoteKey, relativePath: relPath, timeoutMs: limits.timeoutMs,
      limits: {maxBytes: limits.maxBytes, maxEntries: limits.maxEntries, maxStdoutBytes: limits.maxStdoutBytes},
    }, root, executable, {}, runOptions.signal ? {signal: runOptions.signal} : {})
    return result
  }

  const plan = (input: Record<string, unknown>) => {
    if (!isPlainObject(input)) throw new RcloneAdapterError('INVALID_REQUEST')
    for (const k of Object.keys(input)) if (!([...EXEC_KEYS, 'rootKey'] as string[]).includes(k)) throw new RcloneAdapterError('OUT_OF_SCOPE')
    const root = rootFor(input.remoteKey, input.rootKey)
    const executable = executableOrThrow()
    const limits = effectiveLimits(input.limits, typeof input.timeoutMs === 'number' ? input.timeoutMs : undefined)
    try {
      return callElement('storage.rclone', {
        operation: input.operation, remoteKey: root.remoteKey,
        ...(input.relativePath !== undefined ? {relativePath: input.relativePath} : {}),
        ...(input.stagingKey !== undefined ? {stagingKey: input.stagingKey} : {}),
        timeoutMs: limits.timeoutMs,
        limits: {maxBytes: limits.maxBytes, maxEntries: limits.maxEntries, maxStdoutBytes: limits.maxStdoutBytes},
      }, hostBindingFor(executable, root), observer)
    } catch (e) { throw mapFailure(e) }
  }

  const runRclone = async (input: Record<string, unknown>, runOptions: AdapterRunOptions = {}) => {
    try {
      const result = await execute(input, runOptions)
      return {ok: true as const, result}
    } catch (e) {
      const ae = mapFailure(e)
      return {ok: false as const, error: {code: ae.code, message: ae.message, retryable: ae.retryable, next: ae.next}}
    }
  }

  return {probe, list, pull: pullInternal, put: putInternal, execute, plan, runRclone, roots: rootsList}
}

export type RcloneAdapter = ReturnType<typeof createRcloneAdapter>

function mkdtempSyncPrivate(base: string): string {
  return mkdtempSync(join(base, 'pull-'))
}
function rmSyncSafe(file: string): void {
  rmSync(file, {force: true})
}
