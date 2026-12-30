// artifact.manifest: canonical manifest build, strict parse, external byte digest
// and payload verification over injected bytes or Host descriptors. Pure Node
// builtins only (crypto + buffer): no filesystem, process spawn or network access.
// Strong digest computation is SHA-256 only; weak hashes are never computed or used.
import {createHash, timingSafeEqual} from 'node:crypto'
import {Buffer} from 'node:buffer'

export const DEFAULT_MANIFEST_LIMITS = Object.freeze({
  maxFiles: 100,
  maxFileBytes: 104857600,
  maxTotalBytes: 104857600,
  maxManifestBytes: 1048576
})

const HARD_BOUNDS = Object.freeze({
  maxFiles: [1, 10000],
  maxFileBytes: [1, 68719476736],
  maxTotalBytes: [1, 68719476736],
  maxManifestBytes: [64, 16777216]
})
const MAX_JSON_DEPTH = 64
const MAX_PATH_SEGMENTS = 32
const MAX_PATH_CHARS = 1024
const SCHEMA_ID = 'agent-exchange/v1'
const ASSET_SCHEMA = 'domain-artifact/v2'
const CONTROL_NAMES = new Set(['manifest.json', 'ready.json'])

const frozenEntry = (message, retryable, next) => Object.freeze({message, retryable, next})
export const MANIFEST_ERRORS = Object.freeze({
  INVALID_REQUEST: frozenEntry('Invalid manifest request, header or descriptor shape', false,
    'Check operation, header fields and file descriptor types'),
  OUT_OF_SCOPE: frozenEntry('Manifest path, key or entry type is outside allowed bounds', false,
    'Use safe relative paths, regular files and allowlisted schema fields only'),
  LIMIT: frozenEntry('Manifest exceeded a configured file, byte, depth or size limit', false,
    'Narrow file set or adjust limits within documented hard caps'),
  PARTIAL: frozenEntry('Manifest JSON or UTF-8 input is malformed, incomplete or ambiguous', true,
    'Provide complete UTF-8 JSON without duplicate keys and re-read the manifest file'),
  CONFLICT: frozenEntry('Manifest has duplicate or colliding file paths', false,
    'Resolve exact, case-fold or Unicode NFC path collisions'),
  INTEGRITY: frozenEntry('Manifest digest, file size or SHA-256 integrity check failed', true,
    'Re-read actual bytes and compare SHA-256 digests from a trusted manifest source'),
  STALE: frozenEntry('Manifest header metadata differs from expected header', true,
    'Reload manifest and header for the current package and scope')
})

const fail = code => {
  const key = typeof code === 'string' && Object.hasOwn(MANIFEST_ERRORS, code) ? code : 'INVALID_REQUEST'
  const spec = MANIFEST_ERRORS[key]
  throw Object.assign(new Error(spec.message), {code: key, retryable: spec.retryable, next: spec.next})
}

const hasOwn = (obj, key) => Object.hasOwn(obj, key)
const PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const CONTROL_RE = /[\x00-\x1f\x7f-\x9f\u2028\u2029]/
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const KIND_RE = /^[a-z][a-z0-9-]{0,31}$/
const SHA256_RE = /^[0-9a-fA-F]{64}$/
const GIT_OID_RE = /^(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/
const WINDOWS_RESERVED = new Set([
  'CON', 'PRN', 'AUX', 'NUL', 'CLOCK$', 'CONIN$', 'CONOUT$',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9'
])

const plainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)

const assertObject = value => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail('INVALID_REQUEST')
  for (const key of Object.keys(value)) if (PROTO_KEYS.has(key)) fail('OUT_OF_SCOPE')
  if (!plainObject(value)) fail('INVALID_REQUEST')
  return value
}

const checkKeys = (obj, allowed, required = []) => {
  assertObject(obj)
  for (const key of Object.keys(obj)) if (!allowed.includes(key)) fail('OUT_OF_SCOPE')
  for (const key of required) if (!hasOwn(obj, key)) fail('INVALID_REQUEST')
  return obj
}

const isWellFormedString = value => Buffer.from(value, 'utf8').toString('utf8') === value
const sha256Hex = bytes => createHash('sha256').update(bytes).digest('hex')
const utf8Compare = (a, b) => Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'))

const safeDigestEqual = (hexA, hexB) => {
  const a = Buffer.from(hexA, 'hex')
  const b = Buffer.from(hexB, 'hex')
  return a.length === b.length && a.length === 32 && timingSafeEqual(a, b)
}

const normalizeSha256 = value => {
  if (typeof value !== 'string' || !SHA256_RE.test(value)) fail('INVALID_REQUEST')
  return value.toLowerCase()
}

const resolveLimits = raw => {
  const limits = {...DEFAULT_MANIFEST_LIMITS}
  if (raw !== undefined) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw) || !plainObject(raw)) fail('INVALID_REQUEST')
    const allowed = Object.keys(HARD_BOUNDS)
    for (const key of Object.keys(raw)) if (!allowed.includes(key)) fail('INVALID_REQUEST')
    for (const key of allowed) if (raw[key] !== undefined) limits[key] = raw[key]
  }
  for (const [key, [min, max]] of Object.entries(HARD_BOUNDS)) {
    if (!Number.isSafeInteger(limits[key]) || limits[key] < min || limits[key] > max) fail('LIMIT')
  }
  return limits
}

const validSegment = seg =>
  seg.length > 0 && seg.length <= 255 && seg !== '.' && seg !== '..' &&
  !seg.includes('/') && !seg.includes('\\') && !seg.includes(':') &&
  !/[<>?"|*]/.test(seg) && !CONTROL_RE.test(seg) && seg.trim() === seg && !seg.endsWith('.') &&
  !WINDOWS_RESERVED.has(seg.split('.')[0].toUpperCase())

const validateFilePath = value => {
  if (typeof value !== 'string') fail('INVALID_REQUEST')
  if (!value || value.length > MAX_PATH_CHARS || value.includes('\\') || value.includes(':') ||
      CONTROL_RE.test(value) || !isWellFormedString(value)) fail('OUT_OF_SCOPE')
  if (value.startsWith('/') || value.endsWith('/') || value.includes('//')) fail('OUT_OF_SCOPE')
  const segments = value.split('/')
  if (segments.length > MAX_PATH_SEGMENTS) fail('OUT_OF_SCOPE')
  for (const seg of segments) if (!validSegment(seg)) fail('OUT_OF_SCOPE')
  const isControl = segments.length === 1 && CONTROL_NAMES.has(segments[0].toLowerCase())
  return {path: value, isControl}
}

const HEADER_KEYS = ['schema', 'packageId', 'direction', 'peer', 'handoffId', 'replyTo', 'scope', 'source']
const SCOPE_KEYS = ['projectId', 'versionId', 'repoId', 'ref']
const SOURCE_KEYS = ['repository', 'commit', 'tree']
const FILE_ENTRY_KEYS = ['path', 'kind', 'bytes', 'sha256']
const ENVELOPE_KEYS = ['operation', 'header', 'files', 'manifest', 'expectedManifestHash', 'limits', 'strict']
const FILE_INPUT_KEYS = ['path', 'kind', 'data', 'bytes', 'sha256', 'type', 'symlink', 'reparsePoint']

const checkHeaderText = (value, maxLength) => {
  if (typeof value !== 'string' || !value || value.length > maxLength || CONTROL_RE.test(value) ||
      !isWellFormedString(value)) fail('INVALID_REQUEST')
  return value
}

const normalizeHeader = (raw, {defaults, assets}) => {
  assertObject(raw)
  const required = defaults ? ['packageId', 'direction', 'peer', 'handoffId', 'scope', 'source'] : HEADER_KEYS
  checkKeys(raw, HEADER_KEYS, required)
  const schema = raw.schema === undefined && defaults ? SCHEMA_ID : raw.schema
  if (schema !== SCHEMA_ID && !(assets && schema === ASSET_SCHEMA)) fail('INVALID_REQUEST')
  if (raw.direction !== 'outbox' && raw.direction !== 'inbox') fail('INVALID_REQUEST')
  for (const key of ['packageId', 'peer', 'handoffId']) {
    if (typeof raw[key] !== 'string' || !ID_RE.test(raw[key])) fail('INVALID_REQUEST')
  }
  const replyTo = raw.replyTo === undefined && defaults ? null : raw.replyTo
  if (replyTo !== null && (typeof replyTo !== 'string' || !ID_RE.test(replyTo))) fail('INVALID_REQUEST')

  if (schema === ASSET_SCHEMA) {
    const scopeKeys = ['projectId', 'versionId']
    const sourceKeys = ['kind', 'id', 'version']
    checkKeys(raw.scope, scopeKeys, scopeKeys)
    checkKeys(raw.source, sourceKeys, sourceKeys)
    const text = value => {
      const field = checkHeaderText(value, 256)
      if (!field.trim()) fail('INVALID_REQUEST')
      return field
    }
    const scope = {projectId:text(raw.scope.projectId), versionId:text(raw.scope.versionId)}
    const source = {kind:text(raw.source.kind), id:text(raw.source.id), version:text(raw.source.version)}
    if (!['document','media','dataset','file'].includes(source.kind)) fail('INVALID_REQUEST')
    return {schema, packageId:raw.packageId, direction:raw.direction, peer:raw.peer,
      handoffId:raw.handoffId, replyTo, scope, source}
  }

  assertObject(raw.scope)
  checkKeys(raw.scope, SCOPE_KEYS, SCOPE_KEYS)
  const scope = {
    projectId: checkHeaderText(raw.scope.projectId, 256),
    versionId: checkHeaderText(raw.scope.versionId, 256),
    repoId: checkHeaderText(raw.scope.repoId, 256),
    ref: checkHeaderText(raw.scope.ref, 256)
  }

  assertObject(raw.source)
  checkKeys(raw.source, SOURCE_KEYS, SOURCE_KEYS)
  const repository = checkHeaderText(raw.source.repository, 256)
  if (typeof raw.source.commit !== 'string' || !GIT_OID_RE.test(raw.source.commit) ||
      typeof raw.source.tree !== 'string' || !GIT_OID_RE.test(raw.source.tree)) fail('INVALID_REQUEST')
  const source = {repository, commit: raw.source.commit.toLowerCase(), tree: raw.source.tree.toLowerCase()}

  return {schema, packageId: raw.packageId, direction: raw.direction, peer: raw.peer,
    handoffId: raw.handoffId, replyTo, scope, source}
}

const checkNoCollisions = paths => {
  const exact = new Set()
  const folded = new Set()
  for (const p of paths) {
    if (exact.has(p)) fail('CONFLICT')
    exact.add(p)
    const fold = p.normalize('NFC').toLowerCase()
    if (folded.has(fold)) fail('CONFLICT')
    folded.add(fold)
  }
}

const normalizeManifestObject = (raw, limits, assets) => {
  const manifestKeys = [...HEADER_KEYS, 'files']
  checkKeys(raw, manifestKeys, manifestKeys)
  const header = normalizeHeader({
    schema: raw.schema, packageId: raw.packageId, direction: raw.direction, peer: raw.peer,
    handoffId: raw.handoffId, replyTo: raw.replyTo, scope: raw.scope, source: raw.source
  }, {defaults: false, assets})
  if (!Array.isArray(raw.files)) fail('INVALID_REQUEST')
  if (raw.files.length > limits.maxFiles) fail('LIMIT')

  const entries = []
  let totalBytes = 0
  for (const item of raw.files) {
    checkKeys(item, FILE_ENTRY_KEYS, FILE_ENTRY_KEYS)
    const {path, isControl} = validateFilePath(item.path)
    if (isControl) fail('OUT_OF_SCOPE')
    if (typeof item.kind !== 'string' || !KIND_RE.test(item.kind)) fail('INVALID_REQUEST')
    if (!Number.isSafeInteger(item.bytes) || item.bytes < 0) fail('INVALID_REQUEST')
    const sha256 = normalizeSha256(item.sha256)
    if (item.bytes > limits.maxFileBytes) fail('LIMIT')
    totalBytes += item.bytes
    if (totalBytes > limits.maxTotalBytes) fail('LIMIT')
    entries.push({path, kind: item.kind, bytes: item.bytes, sha256})
  }
  checkNoCollisions(entries.map(entry => entry.path))
  entries.sort((a, b) => utf8Compare(a.path, b.path))

  const manifestObj = {
    schema: header.schema,
    packageId: header.packageId,
    direction: header.direction,
    peer: header.peer,
    handoffId: header.handoffId,
    replyTo: header.replyTo,
    scope: header.scope,
    source: header.source,
    files: entries
  }
  const json = JSON.stringify(manifestObj) + '\n'
  const byteLength = Buffer.byteLength(json, 'utf8')
  if (byteLength > limits.maxManifestBytes) fail('LIMIT')
  return {manifest: manifestObj, json, byteLength, totalBytes}
}

// Strict RFC 8259 parser with duplicate-key rejection, prototype-key rejection,
// strict Unicode scalar strings and depth cap. Objects use null prototype internally
// and are copied into fixed-key plain literals by normalizeManifestObject.
const parseStrictJson = text => {
  const ctx = {s: text, i: 0, n: text.length}
  const skipWs = () => {
    while (ctx.i < ctx.n) {
      const c = ctx.s.charCodeAt(ctx.i)
      if (c === 0x20 || c === 0x09 || c === 0x0A || c === 0x0D) ctx.i++
      else break
    }
  }
  const readHex4 = () => {
    const hex = ctx.s.slice(ctx.i, ctx.i + 4)
    if (hex.length !== 4 || !/^[0-9a-fA-F]{4}$/.test(hex)) fail('PARTIAL')
    ctx.i += 4
    return parseInt(hex, 16)
  }
  const parseString = () => {
    ctx.i++ // opening quote
    let out = ''
    let start = ctx.i
    while (ctx.i < ctx.n) {
      const c = ctx.s.charCodeAt(ctx.i)
      if (c === 0x22) {
        out += ctx.s.slice(start, ctx.i)
        ctx.i++
        return out
      }
      if (c < 0x20) fail('PARTIAL')
      if (c === 0x5C) {
        out += ctx.s.slice(start, ctx.i)
        ctx.i++
        const esc = ctx.s[ctx.i++]
        if (esc === '"' || esc === '\\' || esc === '/') out += esc
        else if (esc === 'b') out += '\b'
        else if (esc === 'f') out += '\f'
        else if (esc === 'n') out += '\n'
        else if (esc === 'r') out += '\r'
        else if (esc === 't') out += '\t'
        else if (esc === 'u') {
          const code = readHex4()
          if (code >= 0xD800 && code <= 0xDBFF) {
            if (ctx.s[ctx.i] !== '\\' || ctx.s[ctx.i + 1] !== 'u') fail('PARTIAL')
            ctx.i += 2
            const low = readHex4()
            if (low < 0xDC00 || low > 0xDFFF) fail('PARTIAL')
            out += String.fromCharCode(code, low)
          } else if (code >= 0xDC00 && code <= 0xDFFF) fail('PARTIAL')
          else out += String.fromCharCode(code)
        } else fail('PARTIAL')
        start = ctx.i
        continue
      }
      if (c >= 0xD800 && c <= 0xDBFF) {
        const next = ctx.i + 1 < ctx.n ? ctx.s.charCodeAt(ctx.i + 1) : 0
        if (next < 0xDC00 || next > 0xDFFF) fail('PARTIAL')
        ctx.i += 2
        continue
      }
      if (c >= 0xDC00 && c <= 0xDFFF) fail('PARTIAL')
      ctx.i++
    }
    fail('PARTIAL')
  }
  const NUM_RE = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y
  const parseValue = depth => {
    if (depth > MAX_JSON_DEPTH) fail('LIMIT')
    skipWs()
    if (ctx.i >= ctx.n) fail('PARTIAL')
    const c = ctx.s[ctx.i]
    if (c === '{') {
      ctx.i++
      const obj = Object.create(null)
      skipWs()
      if (ctx.s[ctx.i] === '}') { ctx.i++; return obj }
      while (true) {
        skipWs()
        if (ctx.s[ctx.i] !== '"') fail('PARTIAL')
        const key = parseString()
        if (PROTO_KEYS.has(key)) fail('OUT_OF_SCOPE')
        if (hasOwn(obj, key)) fail('PARTIAL')
        skipWs()
        if (ctx.s[ctx.i] !== ':') fail('PARTIAL')
        ctx.i++
        obj[key] = parseValue(depth + 1)
        skipWs()
        if (ctx.s[ctx.i] === ',') { ctx.i++; continue }
        if (ctx.s[ctx.i] === '}') { ctx.i++; break }
        fail('PARTIAL')
      }
      return obj
    }
    if (c === '[') {
      ctx.i++
      const arr = []
      skipWs()
      if (ctx.s[ctx.i] === ']') { ctx.i++; return arr }
      while (true) {
        arr.push(parseValue(depth + 1))
        skipWs()
        if (ctx.s[ctx.i] === ',') { ctx.i++; continue }
        if (ctx.s[ctx.i] === ']') { ctx.i++; break }
        fail('PARTIAL')
      }
      return arr
    }
    if (c === '"') return parseString()
    if (c === 't' && ctx.s.startsWith('true', ctx.i)) { ctx.i += 4; return true }
    if (c === 'f' && ctx.s.startsWith('false', ctx.i)) { ctx.i += 5; return false }
    if (c === 'n' && ctx.s.startsWith('null', ctx.i)) { ctx.i += 4; return null }
    if (c === '-' || (c >= '0' && c <= '9')) {
      NUM_RE.lastIndex = ctx.i
      const m = NUM_RE.exec(ctx.s)
      if (!m) fail('PARTIAL')
      const num = Number(m[0])
      if (!Number.isFinite(num)) fail('PARTIAL')
      ctx.i = NUM_RE.lastIndex
      return num
    }
    fail('PARTIAL')
  }

  const value = parseValue(0)
  skipWs()
  if (ctx.i !== ctx.n) fail('PARTIAL')
  return value
}

const decodeManifestText = (raw, maxManifestBytes) => {
  let rawBytes, text
  if (typeof raw === 'string') {
    if (!isWellFormedString(raw)) fail('PARTIAL')
    rawBytes = Buffer.from(raw, 'utf8')
    text = raw
  } else if (raw instanceof Uint8Array) {
    rawBytes = Buffer.from(raw)
    try { text = new TextDecoder('utf-8', {fatal: true}).decode(rawBytes) } catch { fail('PARTIAL') }
  } else return null
  if (rawBytes.byteLength > maxManifestBytes) fail('LIMIT')
  if (text.charCodeAt(0) === 0xFEFF || (rawBytes[0] === 0xEF && rawBytes[1] === 0xBB && rawBytes[2] === 0xBF)) fail('PARTIAL')
  return {rawBytes, text}
}

const loadManifest = (raw, limits, assets) => {
  const decoded = decodeManifestText(raw, limits.maxManifestBytes)
  if (decoded) {
    const parsed = parseStrictJson(decoded.text)
    const norm = normalizeManifestObject(parsed, limits, assets)
    return {manifest: norm.manifest, rawBytes: decoded.rawBytes}
  }
  const norm = normalizeManifestObject(raw, limits, assets)
  const rawBytes = Buffer.from(norm.json, 'utf8')
  return {manifest: norm.manifest, rawBytes}
}

const parseOptionsLimits = options => {
  if (options === undefined) return resolveLimits(undefined)
  checkKeys(options, ['limits'])
  return resolveLimits(options.limits)
}

export function parseManifest(raw, options) {
  const limits = parseOptionsLimits(options)
  return loadManifest(raw, limits).manifest
}

export function serializeManifest(manifestInput, options) {
  const limits = parseOptionsLimits(options)
  return JSON.stringify(loadManifest(manifestInput, limits).manifest) + '\n'
}

// Hashes exact bytes as supplied (canonical bytes when given a plain object) and
// compares SHA-256 in constant time. Never computes weak digests or substitutes them.
export function verifyManifestHash(manifestInput, expectedSha256) {
  const expected = normalizeSha256(expectedSha256)
  let bytes
  if (typeof manifestInput === 'string') {
    if (!isWellFormedString(manifestInput)) fail('PARTIAL')
    bytes = Buffer.from(manifestInput, 'utf8')
  } else if (manifestInput instanceof Uint8Array) bytes = Buffer.from(manifestInput)
  else {
    const limits = resolveLimits(undefined)
    bytes = loadManifest(manifestInput, limits).rawBytes
  }
  return safeDigestEqual(sha256Hex(bytes), expected)
}

const normalizeInputFiles = (filesRaw, limits, {mode}) => {
  if (!Array.isArray(filesRaw)) fail('INVALID_REQUEST')
  if (filesRaw.length > limits.maxFiles) fail('LIMIT')
  const items = []
  let totalBytes = 0
  for (const item of filesRaw) {
    checkKeys(item, FILE_INPUT_KEYS, ['path'])
    const {path, isControl} = validateFilePath(item.path)
    if (mode === 'build' && isControl) fail('OUT_OF_SCOPE')

    let kind
    if (item.kind !== undefined) {
      if (typeof item.kind !== 'string' || !KIND_RE.test(item.kind)) fail('INVALID_REQUEST')
      kind = item.kind
    }
    if (item.type !== undefined) {
      if (typeof item.type !== 'string') fail('INVALID_REQUEST')
      if (item.type !== 'file') fail('OUT_OF_SCOPE')
    }
    for (const flag of ['symlink', 'reparsePoint']) {
      if (item[flag] !== undefined) {
        if (typeof item[flag] !== 'boolean') fail('INVALID_REQUEST')
        if (item[flag] === true) fail('OUT_OF_SCOPE')
      }
    }

    let bytes, sha256, fromData
    if (item.data !== undefined) {
      let buf
      if (typeof item.data === 'string') {
        if (!isWellFormedString(item.data)) fail('INVALID_REQUEST')
        buf = Buffer.from(item.data, 'utf8')
      } else if (item.data instanceof Uint8Array) buf = Buffer.from(item.data)
      else fail('INVALID_REQUEST')
      bytes = buf.byteLength
      sha256 = sha256Hex(buf)
      fromData = true
      if (item.bytes !== undefined) {
        if (!Number.isSafeInteger(item.bytes) || item.bytes < 0) fail('INVALID_REQUEST')
        if (item.bytes !== bytes) fail('INTEGRITY')
      }
      if (item.sha256 !== undefined && normalizeSha256(item.sha256) !== sha256) fail('INTEGRITY')
    } else {
      if (!Number.isSafeInteger(item.bytes) || item.bytes < 0) fail('INVALID_REQUEST')
      bytes = item.bytes
      sha256 = normalizeSha256(item.sha256)
      fromData = false
    }
    if (bytes > limits.maxFileBytes) fail('LIMIT')
    totalBytes += bytes
    if (totalBytes > limits.maxTotalBytes) fail('LIMIT')

    items.push({
      path, kind: kind ?? 'binary', hasKind: item.kind !== undefined, bytes, sha256, fromData, isControl
    })
  }
  checkNoCollisions(items.map(item => item.path))
  return {items, totalBytes}
}

export function buildManifest(input) { return build(input, false) }

function build(input, assets) {
  checkKeys(input, ENVELOPE_KEYS, ['header', 'files'])
  if (input.operation !== undefined && input.operation !== 'build') fail('INVALID_REQUEST')
  if (input.strict !== undefined || input.manifest !== undefined || input.expectedManifestHash !== undefined)
    fail('INVALID_REQUEST')
  const limits = resolveLimits(input.limits)
  const header = normalizeHeader(input.header, {defaults: true, assets})
  const {items} = normalizeInputFiles(input.files, limits, {mode: 'build'})
  const candidate = {
    schema: header.schema,
    packageId: header.packageId,
    direction: header.direction,
    peer: header.peer,
    handoffId: header.handoffId,
    replyTo: header.replyTo,
    scope: header.scope,
    source: header.source,
    files: items.map(item => ({path: item.path, kind: item.kind, bytes: item.bytes, sha256: item.sha256}))
  }
  const norm = normalizeManifestObject(candidate, limits, assets)
  return {
    manifest: norm.manifest,
    json: norm.json,
    manifestSha256: sha256Hex(Buffer.from(norm.json, 'utf8')),
    byteLength: norm.byteLength,
    fileCount: norm.manifest.files.length,
    totalBytes: norm.totalBytes
  }
}

export function verifyManifest(input) { return verify(input, false) }

function verify(input, assets) {
  checkKeys(input, ENVELOPE_KEYS, ['manifest', 'files'])
  if (input.operation !== undefined && input.operation !== 'verify') fail('INVALID_REQUEST')
  if (input.strict !== undefined && typeof input.strict !== 'boolean') fail('INVALID_REQUEST')
  const strict = input.strict === true
  const limits = resolveLimits(input.limits)

  const {manifest: m, rawBytes} = loadManifest(input.manifest, limits, assets)
  const manifestSha256 = sha256Hex(rawBytes)
  let manifestHashMatched = null
  if (input.expectedManifestHash !== undefined) {
    const expected = normalizeSha256(input.expectedManifestHash)
    manifestHashMatched = safeDigestEqual(manifestSha256, expected)
  }

  let headerMismatch = false
  if (input.header !== undefined) {
    const expectedHeader = normalizeHeader(input.header, {defaults: true, assets})
    headerMismatch = JSON.stringify(expectedHeader) !== JSON.stringify({
      schema: m.schema, packageId: m.packageId, direction: m.direction, peer: m.peer,
      handoffId: m.handoffId, replyTo: m.replyTo, scope: m.scope, source: m.source
    })
  }

  const {items} = normalizeInputFiles(input.files, limits, {mode: 'verify'})
  const controlFiles = []
  const payloadItems = []
  for (const item of items) {
    if (item.isControl) controlFiles.push(item.path)
    else payloadItems.push(item)
  }
  controlFiles.sort(utf8Compare)
  payloadItems.sort((a, b) => utf8Compare(a.path, b.path))

  const manifestPaths = new Set(m.files.map(f => f.path))
  const inputByPath = new Map(payloadItems.map(f => [f.path, f]))
  const missing = m.files.map(f => f.path).filter(p => !inputByPath.has(p)).sort(utf8Compare)
  const unexpected = payloadItems.map(f => f.path).filter(p => !manifestPaths.has(p)).sort(utf8Compare)
  const mismatch = []
  for (const f of m.files) {
    const actual = inputByPath.get(f.path)
    if (!actual) continue
    if (actual.bytes !== f.bytes || actual.sha256 !== f.sha256 || (actual.hasKind && actual.kind !== f.kind)) {
      mismatch.push({
        path: f.path,
        expectedBytes: f.bytes,
        actualBytes: actual.bytes,
        expectedSha256: f.sha256,
        actualSha256: actual.sha256
      })
    }
  }
  mismatch.sort((a, b) => utf8Compare(a.path, b.path))

  let verifiedFrom = 'bytes'
  if (payloadItems.length > 0) {
    const fromDataCount = payloadItems.filter(item => item.fromData).length
    if (fromDataCount === 0) verifiedFrom = 'descriptors'
    else if (fromDataCount < payloadItems.length) verifiedFrom = 'mixed'
  }

  const verified = missing.length === 0 && unexpected.length === 0 && mismatch.length === 0 &&
    manifestHashMatched !== false && headerMismatch === false

  if (strict) {
    if (manifestHashMatched === false) fail('INTEGRITY')
    if (headerMismatch) fail('STALE')
    if (mismatch.length > 0) fail('INTEGRITY')
    if (missing.length > 0) fail('PARTIAL')
    if (unexpected.length > 0) fail('OUT_OF_SCOPE')
  }

  return {verified, verifiedFrom, manifestSha256, manifestHashMatched, headerMismatch, controlFiles, missing, unexpected, mismatch}
}

export function manifest(input) {
  assertObject(input)
  if (typeof input.operation !== 'string') fail('INVALID_REQUEST')
  if (input.operation === 'build') return buildManifest(input)
  if (input.operation === 'verify') return verifyManifest(input)
  fail('OUT_OF_SCOPE')
}

export function artifactManifest(input) {
  return manifest(input)
}

// Only the Artifact adapter opts into asset provenance. The R4 API stays v1.
export const artifactCodec = Object.freeze({
  buildManifest: input => build(input, true),
  parseManifest: (raw, options) => loadManifest(raw, parseOptionsLimits(options), true).manifest,
  verifyManifest: input => verify(input, true)
})
