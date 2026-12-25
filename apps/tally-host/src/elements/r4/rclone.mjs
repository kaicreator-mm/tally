// storage.rclone: bounded rclone argv planning and stdout/exit Result parsing.
// The package never reads manifests to execute programs, never downloads rclone,
// never invokes a shell and never treats MD5 or mtime as SHA-256. Host supplies the
// absolute executable, remote bindings and local staging roots.
import {spawn} from 'node:child_process'
import {lstatSync} from 'node:fs'
import nodePath from 'node:path'

export const DEFAULT_LIMITS = Object.freeze({maxBytes: 104857600, maxEntries: 100, maxStdoutBytes: 4194304})
const HARD_MAX_BYTES = 17179869184 // 16 GiB
const HARD_MAX_ENTRIES = 10000
const HARD_MAX_STDOUT_BYTES = 16777216 // 16 MiB
const MIN_STDOUT_BYTES = 1024
const DEFAULT_TIMEOUT_MS = 30000
const MAX_TIMEOUT_MS = 600000 // 10 minutes
const MAX_STDERR_BYTES = 65536 // 64 KiB, kept internal for classification only

const catalogEntry = (message, retryable, next) => Object.freeze({message, retryable, next})
export const ERROR_CATALOG = Object.freeze({
  INVALID_REQUEST: catalogEntry('Invalid request shape or field value', false,
    'Fix request fields and allowed keys as documented for storage.rclone'),
  UNCONFIGURED: catalogEntry('rclone executable, remote or staging binding is not configured', false,
    'Configure an absolute rclone executable and Host remote and staging bindings'),
  DENIED: catalogEntry('Operation was denied by staging policy or remote permissions', false,
    'Use a writable staging for pull or verify least-privilege remote access'),
  OUT_OF_SCOPE: catalogEntry('Requested operation, path or key is outside allowed bounds', false,
    'Use probe, list, pull or put with logical keys and safe relative paths only'),
  LIMIT: catalogEntry('Operation exceeded a configured time, size, count or output limit', false,
    'Narrow the scope or adjust limits within Host hard caps'),
  PARTIAL: catalogEntry('rclone output or transfer was incomplete or malformed', true,
    'Re-run read-only probe or list and verify remote entries'),
  STALE: catalogEntry('Remote metadata no longer matches expected identity, size or modification time', true,
    'Re-list the remote directory and refresh expectations before retrying'),
  CONFLICT: catalogEntry('Duplicate, case-folded or immutable destination conflict detected', false,
    'Resolve name collisions or choose a fresh packageId and staging destination'),
  INTEGRITY: catalogEntry('Content digest or hash field failed integrity checks', true,
    'Re-transfer and verify SHA-256 from Host byte readback; never substitute MD5'),
  TIMEOUT: catalogEntry('Operation exceeded its time limit', true,
    'Probe or list the remote before retrying write operations'),
  UNKNOWN_REMOTE: catalogEntry('Remote state or connectivity could not be determined', true,
    'Run probe or list to establish remote state before further action'),
  CANCELLED: catalogEntry('Operation was cancelled by the caller; remote cleanup is not performed', false,
    'Check remote state with probe or list before issuing a new explicit request'),
  NOT_FOUND: catalogEntry('Remote file or directory or local source file was not found', false,
    'Verify remoteKey, relativePath and stagingKey against list output and Host bindings')
})

const fail = code => {
  const key = typeof code === 'string' && Object.hasOwn(ERROR_CATALOG, code) ? code : 'UNKNOWN_REMOTE'
  const spec = ERROR_CATALOG[key]
  throw Object.assign(new Error(spec.message), {code: key, retryable: spec.retryable, next: spec.next})
}

const plainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
const hasOwn = (obj, key) => Object.hasOwn(obj, key)
const CONTROL_RE = /[\x00-\x1f\x7f-\x9f\u2028\u2029]/
const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/
const LOGICAL_RESERVED = new Set(['__proto__', 'constructor', 'prototype'])
const WINDOWS_RESERVED = new Set([
  'CON', 'PRN', 'AUX', 'NUL', 'CLOCK$', 'CONIN$', 'CONOUT$',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9'
])
const SCRIPT_EXECUTABLE_RE = /\.(cmd|bat|ps1|psm1|psd1|vbs|vbe|js|jse|wsf|wsc|hta|msc|lnk|com|scr|cpl|dll)$/i

const assertKeys = (obj, allowed, code) => {
  for (const key of Object.keys(obj)) if (!allowed.includes(key)) fail(code)
}

const validSegment = seg => {
  if (!seg || seg === '.' || seg === '..' || seg.length > 255) return false
  if (seg.includes('/') || seg.includes('\\') || seg.includes(':') || CONTROL_RE.test(seg)) return false
  if (seg.trim() !== seg || seg.endsWith('.')) return false
  if (WINDOWS_RESERVED.has(seg.split('.')[0].toUpperCase())) return false
  return true
}

const validLogicalKey = key => {
  if (typeof key !== 'string') fail('INVALID_REQUEST')
  if (!KEY_RE.test(key) || LOGICAL_RESERVED.has(key)) fail('OUT_OF_SCOPE')
  return key
}

const validateRelativeSegments = (rel, allowEmpty) => {
  if (typeof rel !== 'string') fail('INVALID_REQUEST')
  if (rel === '') {
    if (!allowEmpty) fail('INVALID_REQUEST')
    return []
  }
  if (rel.length > 1024 || rel.includes('\\') || rel.includes(':') || CONTROL_RE.test(rel)) fail('OUT_OF_SCOPE')
  const segments = rel.split('/')
  for (const seg of segments) if (!validSegment(seg)) fail('OUT_OF_SCOPE')
  return segments
}

// Pure lexical absolute path validation; never resolves against process cwd.
const parseAbsolutePath = value => {
  if (value.length < 2 || value.length > 1024 || CONTROL_RE.test(value)) fail('OUT_OF_SCOPE')
  if (/^\\\\[?.]/.test(value) || /^\/\/[?.]/.test(value)) fail('OUT_OF_SCOPE') // no Win32 device namespace
  if (/^[A-Za-z]:/.test(value)) {
    if (!/^[A-Za-z]:[\\/]/.test(value)) fail('OUT_OF_SCOPE') // C:foo is drive-relative
    const rest = value.slice(2)
    const trimmed = rest.replace(/[\\/]+$/, '')
    if (trimmed.length < 2) fail('OUT_OF_SCOPE')
    const segments = trimmed.slice(1).split(/[\\/]/)
    for (const seg of segments) {
      if (!seg || seg === '.' || seg === '..' || seg.endsWith('.') || seg.trim() !== seg) fail('OUT_OF_SCOPE')
    }
    return {style: 'windows', rootPrefix: value.slice(0, 3).replace('/', '\\'), segments}
  }
  if (value.startsWith('\\\\')) {
    if (value.includes('/')) fail('OUT_OF_SCOPE')
    const trimmed = value.replace(/\\+$/, '')
    const parts = trimmed.slice(2).split('\\')
    if (parts.length < 3 || parts.some(seg => !seg || seg === '.' || seg === '..' || seg.endsWith('.') || seg.trim() !== seg))
      fail('OUT_OF_SCOPE')
    const [, server, share, ...segments] = parts
    return {style: 'windows', rootPrefix: `\\\\${server}\\${share}\\`, segments}
  }
  if (value.startsWith('/')) {
    if (value.startsWith('//') || value.includes('\\')) fail('OUT_OF_SCOPE')
    const trimmed = value.replace(/\/+$/, '')
    if (!trimmed) fail('OUT_OF_SCOPE')
    const segments = trimmed.slice(1).split('/')
    for (const seg of segments) {
      if (!seg || seg === '.' || seg === '..' || seg.endsWith('.') || seg.trim() !== seg) fail('OUT_OF_SCOPE')
    }
    return {style: 'posix', rootPrefix: '/', segments}
  }
  fail('OUT_OF_SCOPE')
}

const validateExecutable = value => {
  if (value === undefined || value === '') fail('UNCONFIGURED')
  if (typeof value !== 'string') fail('INVALID_REQUEST')
  const {segments} = parseAbsolutePath(value)
  const file = segments[segments.length - 1]
  if (SCRIPT_EXECUTABLE_RE.test(file)) fail('OUT_OF_SCOPE')
  return value
}

const validateStagingRoot = root => {
  if (typeof root !== 'string') fail('INVALID_REQUEST')
  const {style, rootPrefix, segments} = parseAbsolutePath(root)
  return joinLocal(style, rootPrefix, segments)
}

const joinLocal = (style, rootPrefix, segments) => {
  if (style === 'windows') {
    const base = rootPrefix.endsWith('\\') ? rootPrefix.slice(0, -1) : rootPrefix
    return base + '\\' + segments.join('\\')
  }
  const base = rootPrefix === '/' ? '' : rootPrefix
  return base + '/' + segments.join('/')
}

const validateRemoteTarget = entry => {
  const target = plainObject(entry) ? entry.target : entry
  if (typeof target !== 'string' || target.length < 3 || target.length > 512 ||
      CONTROL_RE.test(target) || target.includes('\\') || target.trim() !== target) fail('OUT_OF_SCOPE')
  const idx = target.indexOf(':')
  if (idx <= 0) fail('OUT_OF_SCOPE')
  const alias = target.slice(0, idx)
  const base = target.slice(idx + 1)
  if (!KEY_RE.test(alias) || LOGICAL_RESERVED.has(alias)) fail('OUT_OF_SCOPE')
  if (base === '') return `${alias}:`
  if (base.includes(':') || base.startsWith('/') || base.endsWith('/') || base.includes('//')) fail('OUT_OF_SCOPE')
  for (const seg of base.split('/')) {
    if (!seg || seg === '.' || seg === '..' || seg.length > 255 || CONTROL_RE.test(seg) || seg.trim() !== seg)
      fail('OUT_OF_SCOPE')
  }
  return `${alias}:${base}`
}

const resolveStaging = (request, host, operation, stagingKey) => {
  const rawMap = host && hasOwn(host, 'staging') ? host.staging : request.staging
  if (!plainObject(rawMap) || !hasOwn(rawMap, stagingKey)) fail('UNCONFIGURED')
  const raw = rawMap[stagingKey]
  let root, readOnly = false
  if (typeof raw === 'string') root = raw
  else if (plainObject(raw)) {
    assertKeys(raw, ['root', 'readOnly'], 'OUT_OF_SCOPE')
    root = raw.root
    if (raw.readOnly !== undefined) {
      if (typeof raw.readOnly !== 'boolean') fail('INVALID_REQUEST')
      readOnly = raw.readOnly
    }
  } else fail('INVALID_REQUEST')
  const absRoot = validateStagingRoot(root)
  if (operation === 'pull' && readOnly) fail('DENIED')
  return {root: absRoot, readOnly}
}

const resolveLimits = request => {
  const timeoutMs = request.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : request.timeoutMs
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) fail('LIMIT')
  const limits = {...DEFAULT_LIMITS}
  if (request.limits !== undefined) {
    if (!plainObject(request.limits)) fail('INVALID_REQUEST')
    assertKeys(request.limits, ['maxBytes', 'maxEntries', 'maxStdoutBytes'], 'INVALID_REQUEST')
    for (const key of ['maxBytes', 'maxEntries', 'maxStdoutBytes'])
      if (request.limits[key] !== undefined) limits[key] = request.limits[key]
  }
  if (!Number.isSafeInteger(limits.maxBytes) || limits.maxBytes < 1 || limits.maxBytes > HARD_MAX_BYTES) fail('LIMIT')
  if (!Number.isSafeInteger(limits.maxEntries) || limits.maxEntries < 1 || limits.maxEntries > HARD_MAX_ENTRIES) fail('LIMIT')
  if (!Number.isSafeInteger(limits.maxStdoutBytes) || limits.maxStdoutBytes < MIN_STDOUT_BYTES ||
      limits.maxStdoutBytes > HARD_MAX_STDOUT_BYTES) fail('LIMIT')
  return {timeoutMs, limits}
}

const resolveExpect = (raw, operation, limits) => {
  if (raw === undefined) return null
  if (operation !== 'probe' && operation !== 'pull') fail('INVALID_REQUEST')
  if (!plainObject(raw)) fail('INVALID_REQUEST')
  assertKeys(raw, ['id', 'size', 'modTime', 'sha256'], 'INVALID_REQUEST')
  const out = {}
  if (raw.id !== undefined) {
    if (typeof raw.id !== 'string' || !raw.id || raw.id.length > 512 || CONTROL_RE.test(raw.id)) fail('INVALID_REQUEST')
    out.id = raw.id
  }
  if (raw.size !== undefined) {
    if (!Number.isSafeInteger(raw.size) || raw.size < 0) fail('INVALID_REQUEST')
    if (operation === 'pull' && raw.size > limits.maxBytes) fail('LIMIT')
    out.size = raw.size
  }
  if (raw.modTime !== undefined) {
    if (typeof raw.modTime !== 'string' || Number.isNaN(Date.parse(raw.modTime))) fail('INVALID_REQUEST')
    out.modTime = raw.modTime
  }
  if (raw.sha256 !== undefined) {
    if (typeof raw.sha256 !== 'string' || !/^[0-9a-fA-F]{64}$/.test(raw.sha256)) fail('INVALID_REQUEST')
    out.sha256 = raw.sha256.toLowerCase()
  }
  return out
}

const REQUEST_KEYS = ['operation', 'remoteKey', 'relativePath', 'stagingKey', 'timeoutMs', 'limits', 'expect',
  'executable', 'remotes', 'staging']

const buildContext = (request, host) => {
  if (!plainObject(request)) fail('INVALID_REQUEST')
  assertKeys(request, REQUEST_KEYS, 'OUT_OF_SCOPE')
  if (typeof request.operation !== 'string') fail('INVALID_REQUEST')
  const operation = request.operation
  if (!['probe', 'list', 'pull', 'put'].includes(operation)) fail('OUT_OF_SCOPE')
  const remoteKey = validLogicalKey(request.remoteKey)

  let segments
  let relativePath
  if (request.relativePath === undefined) {
    if (operation === 'pull' || operation === 'put') fail('INVALID_REQUEST')
    segments = []
    relativePath = ''
  } else {
    segments = validateRelativeSegments(request.relativePath, operation === 'probe' || operation === 'list')
    relativePath = segments.join('/')
  }

  let stagingKey = null
  if (operation === 'pull' || operation === 'put') {
    if (request.stagingKey === undefined) fail('INVALID_REQUEST')
    stagingKey = validLogicalKey(request.stagingKey)
  } else if (request.stagingKey !== undefined) fail('INVALID_REQUEST')

  const rawExecutable = host && hasOwn(host, 'executable') ? host.executable : request.executable
  const executable = validateExecutable(rawExecutable)

  const remotes = host && hasOwn(host, 'remotes') ? host.remotes : request.remotes
  if (!plainObject(remotes) || !hasOwn(remotes, remoteKey)) fail('UNCONFIGURED')
  const baseTarget = validateRemoteTarget(remotes[remoteKey])
  const remote = relativePath === '' ? baseTarget : baseTarget.endsWith(':') ? baseTarget + relativePath : `${baseTarget}/${relativePath}`

  let stagingRoot = null
  let local = null
  if (stagingKey !== null) {
    const staging = resolveStaging(request, host, operation, stagingKey)
    stagingRoot = staging.root
    const style = staging.root.includes('\\') && !staging.root.startsWith('/') ? 'windows' : 'posix'
    local = staging.root + (staging.root.endsWith('\\') || staging.root.endsWith('/') ? '' : style === 'windows' ? '\\' : '/') +
      segments.join(style === 'windows' ? '\\' : '/')
  }

  const {timeoutMs, limits} = resolveLimits(request)
  const expect = resolveExpect(request.expect, operation, limits)

  let argv
  if (operation === 'probe') argv = ['lsjson', '--stat', '--hash', '--', remote]
  else if (operation === 'list') argv = ['lsjson', '--hash', '--', remote]
  else if (operation === 'pull') argv = ['copyto', '--ignore-existing', '--max-transfer', String(limits.maxBytes), '--', remote, local]
  else argv = ['copyto', '--ignore-existing', '--max-transfer', String(limits.maxBytes), '--', local, remote]

  return {operation, executable, argv, shell: false, timeoutMs, maxStdoutBytes: limits.maxStdoutBytes,
    maxStderrBytes: MAX_STDERR_BYTES, limits, remote, local, stagingRoot, relativePath, expect}
}

export function planRclone(request, host) {
  if (plainObject(request) && hasOwn(request, 'outcome')) fail('INVALID_REQUEST')
  const ctx = buildContext(request, host)
  return {
    operation: ctx.operation,
    executable: ctx.executable,
    argv: ctx.argv,
    shell: false,
    timeoutMs: ctx.timeoutMs,
    maxStdoutBytes: ctx.maxStdoutBytes,
    maxStderrBytes: ctx.maxStderrBytes,
    limits: {...ctx.limits},
    remote: ctx.remote,
    local: ctx.local,
    stagingRoot: ctx.stagingRoot
  }
}

const parseHashes = raw => {
  if (raw === undefined || raw === null) return {}
  if (!plainObject(raw)) fail('PARTIAL')
  const found = {}
  for (const key of Object.keys(raw)) {
    const compact = key.toLowerCase().replace(/-/g, '')
    const spec = compact === 'md5' ? ['md5', 32] : compact === 'sha1' ? ['sha1', 40] : compact === 'sha256' ? ['sha256', 64] : null
    if (!spec) continue
    const [canon, length] = spec
    const value = raw[key]
    if (typeof value !== 'string' || value.length !== length || !/^[0-9a-f]+$/i.test(value)) fail('INTEGRITY')
    const lower = value.toLowerCase()
    if (found[canon] !== undefined && found[canon] !== lower) fail('INTEGRITY')
    found[canon] = lower
  }
  const hashes = {}
  for (const key of ['md5', 'sha1', 'sha256']) if (found[key] !== undefined) hashes[key] = found[key]
  return hashes
}

const parseEntry = (raw, {isProbe}) => {
  if (!plainObject(raw)) fail('PARTIAL')
  if (typeof raw.IsDir !== 'boolean') fail('PARTIAL')
  let name
  if (isProbe && raw.IsDir && (raw.Name === '' || raw.Name === undefined) && (raw.Path === '' || raw.Path === undefined)) {
    name = ''
  } else {
    if (typeof raw.Name !== 'string') fail('PARTIAL')
    if (!validSegment(raw.Name)) fail('OUT_OF_SCOPE')
    name = raw.Name
  }
  if (raw.Path !== undefined && typeof raw.Path !== 'string') fail('PARTIAL')
  let id = null
  if (raw.ID !== undefined && raw.ID !== null && raw.ID !== '') {
    if (typeof raw.ID !== 'string' || raw.ID.length > 512 || CONTROL_RE.test(raw.ID)) fail('PARTIAL')
    id = raw.ID
  }
  if (!Number.isSafeInteger(raw.Size) || (!raw.IsDir && raw.Size < 0) || raw.Size < -1) fail('PARTIAL')
  let modTime = null
  if (raw.ModTime !== undefined && raw.ModTime !== null && raw.ModTime !== '') {
    if (typeof raw.ModTime !== 'string' || Number.isNaN(Date.parse(raw.ModTime))) fail('PARTIAL')
    modTime = raw.ModTime
  }
  const hashes = parseHashes(raw.Hashes)
  return {id, name, type: raw.IsDir ? 'dir' : 'file', size: raw.Size, modTime, hashes, weakIdentity: id === null}
}

const applyExpectToEntry = (entry, expect) => {
  if (!expect) return
  if (expect.id !== undefined && entry.id !== expect.id) fail('STALE')
  if (expect.size !== undefined && entry.size !== expect.size) fail('STALE')
  if (expect.modTime !== undefined && entry.modTime !== expect.modTime) fail('STALE')
  if (expect.sha256 !== undefined && entry.hashes.sha256 !== expect.sha256) fail('INTEGRITY')
}

const DENIED_RE = /permission denied|access is denied|forbidden|\b401\b|\b403\b|unauthorized|invalid credentials/i
const INTEGRITY_RE = /checksum|corrupted on transfer|hash(?:es)? (?:differ|mismatch)/i
const IMMUTABLE_RE = /immutable/i
const CONFIG_RE = /didn't find section|did not find section|config file|unknown remote|failed to find remote|no such remote/i
const NETWORK_RE = /connection refused|connection reset|network is unreachable|no such host|i\/o timeout|tls handshake timeout|dial tcp/i

const classifyNonZeroExit = (exitCode, stderr) => {
  if (exitCode === 8 || exitCode === 11) fail('LIMIT')
  if (exitCode === 10) fail('TIMEOUT')
  if (exitCode === 3 || exitCode === 4) fail('NOT_FOUND')
  if (exitCode === 9) fail('PARTIAL')
  const s = stderr.slice(0, MAX_STDERR_BYTES)
  if (DENIED_RE.test(s)) fail('DENIED')
  if (INTEGRITY_RE.test(s)) fail('INTEGRITY')
  if (IMMUTABLE_RE.test(s)) fail('CONFLICT')
  if (CONFIG_RE.test(s)) fail('UNCONFIGURED')
  if (exitCode === 1) fail('UNCONFIGURED')
  if (NETWORK_RE.test(s) || exitCode === 5) fail('UNKNOWN_REMOTE')
  fail('UNKNOWN_REMOTE')
}

const OUTCOME_KEYS = ['exitCode', 'stdout', 'stderr', 'timedOut', 'aborted', 'spawnCode', 'bytes', 'sha256', 'outputLimit']

export function parseRcloneResult(request, outcome, host) {
  if (plainObject(request) && hasOwn(request, 'outcome')) fail('INVALID_REQUEST')
  const ctx = buildContext(request, host)
  if (!plainObject(outcome)) fail('INVALID_REQUEST')
  assertKeys(outcome, OUTCOME_KEYS, 'INVALID_REQUEST')

  const stdout = outcome.stdout === undefined ? '' : outcome.stdout
  const stderr = outcome.stderr === undefined ? '' : outcome.stderr
  if (typeof stdout !== 'string' || typeof stderr !== 'string') fail('INVALID_REQUEST')
  for (const flag of ['timedOut', 'aborted', 'outputLimit'])
    if (outcome[flag] !== undefined && typeof outcome[flag] !== 'boolean') fail('INVALID_REQUEST')
  if (outcome.spawnCode !== undefined && typeof outcome.spawnCode !== 'string') fail('INVALID_REQUEST')
  if (outcome.bytes !== undefined && (!Number.isSafeInteger(outcome.bytes) || outcome.bytes < 0)) fail('INVALID_REQUEST')
  if (outcome.sha256 !== undefined && typeof outcome.sha256 !== 'string') fail('INVALID_REQUEST')

  if (outcome.aborted === true) fail('CANCELLED')
  if (outcome.timedOut === true) fail('TIMEOUT')
  if (outcome.spawnCode !== undefined) {
    if (outcome.spawnCode === 'EACCES' || outcome.spawnCode === 'EPERM') fail('DENIED')
    fail('UNCONFIGURED')
  }
  if (outcome.exitCode === undefined || outcome.exitCode === null) fail('INVALID_REQUEST')
  if (!Number.isSafeInteger(outcome.exitCode)) fail('INVALID_REQUEST')
  if (outcome.outputLimit === true || Buffer.byteLength(stdout, 'utf8') > ctx.limits.maxStdoutBytes) fail('LIMIT')
  if (outcome.exitCode !== 0) classifyNonZeroExit(outcome.exitCode, stderr)

  if (ctx.operation === 'probe') {
    let parsed
    try { parsed = JSON.parse(stdout) } catch { fail('PARTIAL') }
    if (!plainObject(parsed)) fail('PARTIAL')
    const entry = parseEntry(parsed, {isProbe: true})
    applyExpectToEntry(entry, ctx.expect)
    return {operation: 'probe', entry}
  }
  if (ctx.operation === 'list') {
    let parsed
    try { parsed = JSON.parse(stdout) } catch { fail('PARTIAL') }
    if (!Array.isArray(parsed)) fail('PARTIAL')
    if (parsed.length > HARD_MAX_ENTRIES) fail('LIMIT')
    const entries = []
    const names = new Set()
    const ids = new Set()
    for (const item of parsed) {
      const entry = parseEntry(item, {isProbe: false})
      const fold = entry.name.normalize('NFC').toLowerCase()
      if (names.has(fold)) fail('CONFLICT')
      names.add(fold)
      if (entry.id !== null) {
        if (ids.has(entry.id)) fail('CONFLICT')
        ids.add(entry.id)
      }
      entries.push(entry)
    }
    return {
      operation: 'list',
      entries: entries.slice(0, ctx.limits.maxEntries),
      total: entries.length,
      truncated: entries.length > ctx.limits.maxEntries
    }
  }

  const transfer = {relativePath: ctx.relativePath, completed: true, hashChecked: false}
  if (outcome.bytes !== undefined) {
    if (outcome.bytes > ctx.limits.maxBytes) fail('LIMIT')
    if (ctx.expect?.size !== undefined && outcome.bytes !== ctx.expect.size) fail('STALE')
  }
  if (ctx.expect?.sha256 !== undefined) {
    if (typeof outcome.sha256 !== 'string' || !/^[0-9a-fA-F]{64}$/.test(outcome.sha256) ||
        outcome.sha256.toLowerCase() !== ctx.expect.sha256) fail('INTEGRITY')
    transfer.hashChecked = true
    if (outcome.bytes !== undefined) transfer.bytes = outcome.bytes
    transfer.sha256 = outcome.sha256.toLowerCase()
    return {operation: ctx.operation, transfer}
  }
  if (outcome.bytes !== undefined) transfer.bytes = outcome.bytes
  return {operation: ctx.operation, transfer}
}

export function rclone(input, host) {
  if (!plainObject(input)) fail('INVALID_REQUEST')
  if (hasOwn(input, 'outcome')) {
    const {outcome, ...request} = input
    return parseRcloneResult(request, outcome, host)
  }
  return planRclone(input, host)
}

const failureEnvelope = error => {
  const code = typeof error?.code === 'string' && Object.hasOwn(ERROR_CATALOG, error.code) ? error.code : 'UNKNOWN_REMOTE'
  const spec = ERROR_CATALOG[code]
  return {ok: false, error: {code, retryable: spec.retryable, next: spec.next}}
}

const lstatOrNull = p => {
  try { return lstatSync(p) } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

const preflightLocal = context => {
  if (context.operation !== 'pull' && context.operation !== 'put') return
  const rootAbs = nodePath.resolve(context.stagingRoot)
  const localAbs = nodePath.resolve(context.local)
  const rel = nodePath.relative(rootAbs, localAbs)
  if (!rel || rel === '..' || rel.startsWith('..' + nodePath.sep) || nodePath.isAbsolute(rel)) fail('OUT_OF_SCOPE')

  const rootStat = lstatOrNull(rootAbs)
  if (!rootStat) fail('UNCONFIGURED')
  if (rootStat.isSymbolicLink()) fail('OUT_OF_SCOPE')

  const parts = rel.split(nodePath.sep)
  let current = rootAbs
  for (let i = 0; i < parts.length - 1; i++) {
    current = nodePath.join(current, parts[i])
    const st = lstatOrNull(current)
    if (!st) break
    if (st.isSymbolicLink() || !st.isDirectory()) fail('OUT_OF_SCOPE')
  }
  const targetStat = lstatOrNull(localAbs)
  if (context.operation === 'put') {
    if (!targetStat) fail('NOT_FOUND')
    if (targetStat.isSymbolicLink() || !targetStat.isFile()) fail('OUT_OF_SCOPE')
  } else if (targetStat) fail('CONFLICT')
}

// Default Host runner: real child_process spawn with shell:false, bounded pipes and
// native AbortSignal cancellation. Never invoked by manifest or CLI catalog metadata.
function defaultRunner(executable, argv, runOptions, context) {
  preflightLocal(context)
  return new Promise(resolveRun => {
    let child
    try {
      child = spawn(executable, argv, {shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']})
    } catch (error) {
      resolveRun({spawnCode: typeof error?.code === 'string' ? error.code : 'SPAWN_ERROR', exitCode: null, stdout: '', stderr: ''})
      return
    }
    let settled = false
    let outputLimit = false
    let outBytes = 0
    let errBytes = 0
    const outChunks = []
    const errChunks = []
    const onAbort = () => { try { child.kill('SIGKILL') } catch { /* already exited */ } }
    const finish = value => {
      if (settled) return
      settled = true
      runOptions.signal?.removeEventListener('abort', onAbort)
      resolveRun(value)
    }
    if (runOptions.signal) {
      if (runOptions.signal.aborted) onAbort()
      else runOptions.signal.addEventListener('abort', onAbort, {once: true})
    }
    child.stdout?.on('data', chunk => {
      if (outputLimit) return
      outBytes += chunk.length
      if (outBytes > runOptions.maxStdoutBytes) {
        outputLimit = true
        onAbort()
        return
      }
      outChunks.push(chunk)
    })
    child.stderr?.on('data', chunk => {
      if (errBytes >= runOptions.maxStderrBytes) return
      const remaining = runOptions.maxStderrBytes - errBytes
      errBytes += chunk.length
      errChunks.push(chunk.subarray(0, remaining))
    })
    child.on('error', error => {
      finish({spawnCode: typeof error?.code === 'string' ? error.code : 'SPAWN_ERROR', exitCode: null, stdout: '', stderr: ''})
    })
    child.on('close', code => {
      const value = {
        exitCode: code,
        stdout: Buffer.concat(outChunks).toString('utf8'),
        stderr: Buffer.concat(errChunks).toString('utf8')
      }
      if (runOptions.signal?.aborted) value.aborted = true
      if (outputLimit) value.outputLimit = true
      finish(value)
    })
  })
}

const isAbortError = error => error?.name === 'AbortError' || error?.code === 'ABORT_ERR'

export async function executeRclone(request, host, options = {}) {
  if (!plainObject(options)) return failureEnvelope({code: 'INVALID_REQUEST'})
  if (options.runner !== undefined && typeof options.runner !== 'function')
    return failureEnvelope({code: 'INVALID_REQUEST'})
  const externalSignal = options.signal
  if (externalSignal !== undefined && (externalSignal === null || typeof externalSignal !== 'object' ||
      typeof externalSignal.aborted !== 'boolean' || typeof externalSignal.addEventListener !== 'function'))
    return failureEnvelope({code: 'INVALID_REQUEST'})

  let plan
  try { plan = planRclone(request, host) } catch (error) { return failureEnvelope(error) }

  const runner = options.runner ?? defaultRunner
  if (externalSignal?.aborted) return failureEnvelope({code: 'CANCELLED'})

  const controller = new AbortController()
  let timer = null
  let timedOut = false
  let onExternalAbort = null
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true
      controller.abort()
      reject({code: 'TIMEOUT'})
    }, plan.timeoutMs)
  })
  const cancelPromise = new Promise((_, reject) => {
    onExternalAbort = () => {
      controller.abort()
      reject({code: 'CANCELLED'})
    }
    externalSignal?.addEventListener('abort', onExternalAbort, {once: true})
  })

  const workPromise = Promise.resolve()
    .then(() => runner(plan.executable, plan.argv, {
      shell: false,
      windowsHide: true,
      timeoutMs: plan.timeoutMs,
      signal: controller.signal,
      maxStdoutBytes: plan.maxStdoutBytes,
      maxStderrBytes: plan.maxStderrBytes
    }, {
      operation: plan.operation,
      relativePath: request.relativePath ?? '',
      local: plan.local,
      stagingRoot: plan.stagingRoot,
      maxBytes: plan.limits.maxBytes
    }))
    .then(outcome => ({ran: true, outcome}), error => ({ran: false, error}))

  let winner
  try {
    winner = await Promise.race([
      workPromise,
      timeoutPromise.catch(error => ({raceError: error})),
      cancelPromise.catch(error => ({raceError: error}))
    ])
  } finally {
    clearTimeout(timer)
    if (externalSignal && onExternalAbort) externalSignal.removeEventListener('abort', onExternalAbort)
  }

  try {
    if (winner && hasOwn(winner, 'raceError')) throw winner.raceError
    if (!winner || winner.ran !== true) {
      const err = winner?.error
      if (timedOut) fail('TIMEOUT')
      if (controller.signal.aborted) fail('CANCELLED')
      if (err?.code === 'EACCES' || err?.code === 'EPERM') fail('DENIED')
      if (isAbortError(err)) fail('UNKNOWN_REMOTE')
      if (typeof err?.code === 'string' && hasOwn(ERROR_CATALOG, err.code)) fail(err.code)
      if (err && err.code === 'ENOENT') fail('UNCONFIGURED')
      fail('UNKNOWN_REMOTE')
    }
    if (!plainObject(winner.outcome)) fail('UNKNOWN_REMOTE')
    const outcome = {...winner.outcome}
    if (timedOut) outcome.timedOut = true
    const result = parseRcloneResult(request, outcome, host)
    return {ok: true, result}
  } catch (error) {
    return failureEnvelope(error)
  }
}
