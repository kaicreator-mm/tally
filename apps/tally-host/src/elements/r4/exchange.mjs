// artifact.exchange: pure, replayable exchange state reducer. Consumes prior state,
// event, identity and attempt and emits nextState plus at most one next effect.
// No filesystem, process spawn, network, clock or randomness is touched here:
// the Host executes returned effects and feeds outcomes back as events.
import {createHash} from 'node:crypto'

const OUTBOX_HAPPY = ['DRAFT', 'APPROVED', 'UPLOADING', 'VERIFYING', 'READY', 'WAITING_REPLY']
const INBOX_HAPPY = ['DISCOVERED', 'STAGED', 'CHECKED', 'PREVIEWED', 'APPLIED']
const EXCEPTION_STATUSES = ['PARTIAL', 'RETRYABLE', 'CONFLICT', 'REJECTED', 'UNKNOWN_REMOTE', 'CANCELLED']

export const EXCHANGE_STATES = Object.freeze([...OUTBOX_HAPPY, ...INBOX_HAPPY, ...EXCEPTION_STATUSES])

const HAPPY_EFFECTS = [
  'upload', 'readback-verify', 'write-ready', 'readback-ready', 'inspect-remote',
  'download', 'verify-staged', 'preview', 'apply-staged'
]

export const EXCHANGE_EVENT_TYPES = Object.freeze([
  'approve', 'start-upload', 'uploaded', 'readback-verified', 'ready-written', 'ready-verified',
  'stage', 'downloaded', 'verified', 'previewed', 'apply', 'applied',
  'discover', 'loose-item', 'retry', 'dispatch-pending',
  'timeout', 'response-lost', 'failed', 'cancel', 'invalidate', 'remote-inspected'
])

const frozenEntry = (message, retryable, next) => Object.freeze({message, retryable, next})
export const EXCHANGE_ERRORS = Object.freeze({
  INVALID_REQUEST: frozenEntry('Invalid exchange reducer input shape or field value', false,
    'Pass plain JSON state, event, identity and positive integer attempt as documented'),
  OUT_OF_SCOPE: frozenEntry('Exchange input contains disallowed keys, paths or status values', false,
    'Use allowlisted fields, safe relative paths and known state names only'),
  LIMIT: frozenEntry('Exchange input exceeds bounded collection or size limits', false,
    'Reduce history, ledger or descriptor counts to fit documented bounds'),
  CONFLICT: frozenEntry('Exchange input contains duplicate or colliding descriptors', false,
    'Resolve duplicate paths before submitting descriptors')
})

const fail = code => {
  const key = Object.hasOwn(EXCHANGE_ERRORS, code) ? code : 'INVALID_REQUEST'
  const spec = EXCHANGE_ERRORS[key]
  throw Object.assign(new Error(spec.message), {code: key, retryable: spec.retryable, next: spec.next})
}

const hasOwn = (obj, key) => Object.hasOwn(obj, key)
const PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const CONTROL_RE = /[\x00-\x1f\x7f-\x9f\u2028\u2029]/
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const SHA256_RE = /^[0-9a-fA-F]{64}$/
const STAGING_RE = /^[A-Za-z0-9_-]{1,64}$/
const WINDOWS_RESERVED = new Set([
  'CON', 'PRN', 'AUX', 'NUL', 'CLOCK$', 'CONIN$', 'CONOUT$',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9'
])

const MAX_HISTORY = 64
const MAX_LEDGER = 512
const MAX_RECEIPTS = 512
const MAX_FILES = 1000
const MAX_ITEMS = 2000
const MAX_ATTEMPT = 1000000

const plainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v) &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)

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

const utf8Compare = (a, b) => Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'))
const sha256Hex = data => createHash('sha256').update(data).digest('hex')
const wellFormed = s => Buffer.from(s, 'utf8').toString('utf8') === s

const normalizeSha256 = value => {
  if (typeof value !== 'string' || !SHA256_RE.test(value)) fail('INVALID_REQUEST')
  return value.toLowerCase()
}

const validSegment = seg =>
  seg.length > 0 && seg.length <= 255 && seg !== '.' && seg !== '..' &&
  !seg.includes('/') && !seg.includes('\\') && !seg.includes(':') &&
  !CONTROL_RE.test(seg) && seg.trim() === seg && !seg.endsWith('.') &&
  !WINDOWS_RESERVED.has(seg.split('.')[0].toUpperCase())

const validateRelPath = value => {
  if (typeof value !== 'string') fail('INVALID_REQUEST')
  if (!value || value.length > 1024 || value.includes('\\') || value.includes(':') ||
      CONTROL_RE.test(value) || !wellFormed(value)) fail('OUT_OF_SCOPE')
  if (value.startsWith('/') || value.endsWith('/') || value.includes('//')) fail('OUT_OF_SCOPE')
  const segs = value.split('/')
  if (segs.length > 32) fail('OUT_OF_SCOPE')
  for (const seg of segs) if (!validSegment(seg)) fail('OUT_OF_SCOPE')
  return value
}

const assertJsonSafe = (value, depth = 0) => {
  if (depth > 32) fail('LIMIT')
  if (value === null || typeof value === 'boolean') return
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail('INVALID_REQUEST')
    return
  }
  if (typeof value === 'string') {
    if (value.length > 262144 || !wellFormed(value)) fail('INVALID_REQUEST')
    return
  }
  if (Array.isArray(value)) {
    if (value.length > 5000) fail('LIMIT')
    for (const item of value) assertJsonSafe(item, depth + 1)
    return
  }
  if (!plainObject(value)) fail('INVALID_REQUEST')
  if (Object.keys(value).length > 512) fail('LIMIT')
  for (const key of Object.keys(value)) {
    if (PROTO_KEYS.has(key)) fail('OUT_OF_SCOPE')
    assertJsonSafe(value[key], depth + 1)
  }
}

const stableStringify = value => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']'
  const keys = Object.keys(value).sort()
  return '{' + keys.map(k => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}'
}

const normalizeFiles = raw => {
  if (!Array.isArray(raw)) fail('INVALID_REQUEST')
  if (raw.length > MAX_FILES) fail('LIMIT')
  const out = []
  for (const item of raw) {
    checkKeys(item, ['path', 'bytes', 'sha256'], ['path', 'bytes', 'sha256'])
    const path = validateRelPath(item.path)
    if (!Number.isSafeInteger(item.bytes) || item.bytes < 0) fail('INVALID_REQUEST')
    out.push({path, bytes: item.bytes, sha256: normalizeSha256(item.sha256)})
  }
  out.sort((a, b) => utf8Compare(a.path, b.path))
  const exact = new Set(), fold = new Set()
  for (const f of out) {
    if (exact.has(f.path)) fail('CONFLICT')
    exact.add(f.path)
    const k = f.path.normalize('NFC').toLowerCase()
    if (fold.has(k)) fail('CONFLICT')
    fold.add(k)
  }
  return out
}

const normalizePathList = (raw, max, dedupe = true) => {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) fail('INVALID_REQUEST')
  if (raw.length > max) fail('LIMIT')
  const list = raw.map(validateRelPath)
  const unique = dedupe ? [...new Set(list)] : list
  return unique.sort(utf8Compare)
}

const normalizeAttempt = value => {
  if (value === undefined) return undefined
  if (!Number.isSafeInteger(value) || value < 1) fail('INVALID_REQUEST')
  if (value > MAX_ATTEMPT) fail('LIMIT')
  return value
}

const SCOPE_KEYS = ['projectId', 'versionId', 'repoId', 'ref']
const IDENTITY_KEYS = ['tenant', 'principal', 'scope', 'mappingVersion', 'direction', 'peer', 'packageId']

const scopeText = (v, max = 256) => {
  if (typeof v !== 'string' || !v || v.length > max || CONTROL_RE.test(v) || !wellFormed(v)) fail('INVALID_REQUEST')
  return v
}

const normalizeIdentity = raw => {
  checkKeys(raw, IDENTITY_KEYS, IDENTITY_KEYS)
  for (const key of ['tenant', 'principal', 'peer', 'packageId'])
    if (typeof raw[key] !== 'string' || !ID_RE.test(raw[key])) fail('INVALID_REQUEST')
  checkKeys(raw.scope, SCOPE_KEYS, SCOPE_KEYS)
  const scope = {
    projectId: scopeText(raw.scope.projectId),
    versionId: scopeText(raw.scope.versionId),
    repoId: scopeText(raw.scope.repoId),
    ref: scopeText(raw.scope.ref)
  }
  let mappingVersion
  if (Number.isSafeInteger(raw.mappingVersion) && raw.mappingVersion >= 1) mappingVersion = String(raw.mappingVersion)
  else mappingVersion = scopeText(raw.mappingVersion, 64)
  if (raw.direction !== 'outbox' && raw.direction !== 'inbox') fail('INVALID_REQUEST')
  return {
    tenant: raw.tenant, principal: raw.principal, scope, mappingVersion,
    direction: raw.direction, peer: raw.peer, packageId: raw.packageId
  }
}

const keyOfIdentity = id => JSON.stringify(id)
const statusMatchesDirection = (status, direction) => {
  if (OUTBOX_HAPPY.includes(status)) return direction === 'outbox'
  if (INBOX_HAPPY.includes(status)) return direction === 'inbox'
  return true
}

const normalizePending = value => {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string' || !HAPPY_EFFECTS.includes(value)) fail('INVALID_REQUEST')
  return value
}

const normalizeRemoteSource = value => {
  if (value === undefined || value === null) return null
  checkKeys(value, ['remoteId', 'name'], ['remoteId', 'name'])
  return {remoteId: scopeText(value.remoteId, 256), name: scopeText(value.name, 512)}
}

const STATE_KEYS = [
  'status', 'direction', 'pending', 'pendingEffect', 'attempt', 'idempotencyKey', 'identity',
  'manifestSha256', 'files', 'confirmed', 'missing', 'partial', 'readyWritten', 'stagingId',
  'previewValid', 'remoteSource', 'resumeStatus', 'resumePending', 'receipt', 'committedReceipt',
  'receipts', 'ledger', 'history', 'retryable', 'reason'
]

const normalizeRawState = raw => {
  const obj = typeof raw === 'string' ? {status: raw} : raw
  assertObject(obj)
  if (typeof obj.status !== 'string') fail('INVALID_REQUEST')
  if (!EXCHANGE_STATES.includes(obj.status)) fail('OUT_OF_SCOPE')
  const status = obj.status

  const attempt = obj.attempt === undefined ? 1 : normalizeAttempt(obj.attempt)
  const manifestSha256 = obj.manifestSha256 === undefined || obj.manifestSha256 === null
    ? null : normalizeSha256(obj.manifestSha256)
  const files = obj.files === undefined ? [] : normalizeFiles(obj.files)
  const confirmed = normalizePathList(obj.confirmed, MAX_ITEMS)
  const missing = normalizePathList(obj.missing, MAX_ITEMS)
  const pending = normalizePending(obj.pending)
  let pendingEffect = null
  if (obj.pendingEffect !== undefined && obj.pendingEffect !== null) {
    assertJsonSafe(obj.pendingEffect)
    if (!plainObject(obj.pendingEffect)) fail('INVALID_REQUEST')
    pendingEffect = structuredClone(obj.pendingEffect)
  }
  let stagingId = null
  if (obj.stagingId !== undefined && obj.stagingId !== null) {
    if (typeof obj.stagingId !== 'string' || !STAGING_RE.test(obj.stagingId)) fail('INVALID_REQUEST')
    stagingId = obj.stagingId
  }
  const boolField = (key, def) => {
    if (obj[key] === undefined) return def
    if (typeof obj[key] !== 'boolean') fail('INVALID_REQUEST')
    return obj[key]
  }
  const resumeStatus = obj.resumeStatus === undefined || obj.resumeStatus === null
    ? null : (EXCHANGE_STATES.includes(obj.resumeStatus) ? obj.resumeStatus : fail('OUT_OF_SCOPE'))
  const resumePending = normalizePending(obj.resumePending)

  const receipts = obj.receipts === undefined ? {} : obj.receipts
  checkKeys(receipts, Object.keys(receipts))
  if (Object.keys(receipts).length > MAX_RECEIPTS) fail('LIMIT')
  assertJsonSafe(receipts)
  const receiptsCopy = {}
  for (const key of Object.keys(receipts).sort()) receiptsCopy[key] = structuredClone(receipts[key])

  const ledger = obj.ledger === undefined ? [] : obj.ledger
  if (!Array.isArray(ledger)) fail('INVALID_REQUEST')
  if (ledger.length > MAX_LEDGER) fail('LIMIT')
  assertJsonSafe(ledger)
  const ledgerCopy = structuredClone(ledger)

  const history = obj.history === undefined ? [] : obj.history
  if (!Array.isArray(history)) fail('INVALID_REQUEST')
  if (history.length > MAX_HISTORY * 4) fail('LIMIT')
  assertJsonSafe(history)
  const historyCopy = structuredClone(history.slice(-MAX_HISTORY))

  if (obj.receipt !== undefined && obj.receipt !== null) assertJsonSafe(obj.receipt)
  if (obj.committedReceipt !== undefined && obj.committedReceipt !== null) assertJsonSafe(obj.committedReceipt)
  const identity = obj.identity !== undefined && obj.identity !== null ? normalizeIdentity(obj.identity) : null
  if (obj.retryable !== undefined && typeof obj.retryable !== 'boolean') fail('INVALID_REQUEST')
  if (obj.reason !== undefined && obj.reason !== null && typeof obj.reason !== 'string') fail('INVALID_REQUEST')
  if (obj.idempotencyKey !== undefined && obj.idempotencyKey !== null && typeof obj.idempotencyKey !== 'string') fail('INVALID_REQUEST')

  return {
    status,
    direction: obj.direction === undefined ? null : obj.direction,
    pending,
    pendingEffect,
    attempt,
    identity,
    idempotencyKey: identity ? keyOfIdentity(identity) : (obj.idempotencyKey ?? ''),
    manifestSha256,
    files,
    confirmed,
    missing,
    partial: boolField('partial', false),
    readyWritten: boolField('readyWritten', false),
    stagingId,
    previewValid: boolField('previewValid', true),
    remoteSource: normalizeRemoteSource(obj.remoteSource),
    resumeStatus,
    resumePending,
    receipt: obj.receipt === undefined ? null : structuredClone(obj.receipt),
    committedReceipt: obj.committedReceipt === undefined ? null : structuredClone(obj.committedReceipt),
    receipts: receiptsCopy,
    ledger: ledgerCopy,
    history: historyCopy,
    retryable: obj.retryable === undefined ? false : obj.retryable,
    reason: obj.reason === undefined ? null : obj.reason
  }
}

const canonicalShape = w => {
  const receiptsCopy = {}
  for (const key of Object.keys(w.receipts).sort()) receiptsCopy[key] = structuredClone(w.receipts[key])
  return {
    status: w.status,
    direction: w.direction,
    pending: w.pending,
    pendingEffect: w.pendingEffect === null ? null : structuredClone(w.pendingEffect),
    attempt: w.attempt,
    idempotencyKey: w.idempotencyKey,
    identity: structuredClone(w.identity),
    manifestSha256: w.manifestSha256,
    files: w.files.map(f => ({path: f.path, bytes: f.bytes, sha256: f.sha256})),
    confirmed: [...new Set(w.confirmed)].sort(utf8Compare),
    missing: [...new Set(w.missing)].sort(utf8Compare),
    partial: w.partial,
    readyWritten: w.readyWritten,
    stagingId: w.stagingId,
    previewValid: w.previewValid,
    remoteSource: w.remoteSource === null ? null : {remoteId: w.remoteSource.remoteId, name: w.remoteSource.name},
    resumeStatus: w.resumeStatus,
    resumePending: w.resumePending,
    receipt: w.receipt === null ? null : structuredClone(w.receipt),
    committedReceipt: w.committedReceipt === null ? null : structuredClone(w.committedReceipt),
    receipts: receiptsCopy,
    ledger: structuredClone(w.ledger),
    history: w.history.slice(-MAX_HISTORY).map(h => ({from: h.from, to: h.to, event: h.event, attempt: h.attempt})),
    retryable: w.retryable,
    reason: w.reason
  }
}

const clearEffect = w => {
  w.pending = null
  w.pendingEffect = null
}

const stagingIdFor = (w, attempt) => 'stg-' + sha256Hex(`staging:${w.idempotencyKey}:${attempt}`).slice(0, 24)
const ensureStagingId = w => {
  if (!w.stagingId) w.stagingId = stagingIdFor(w, w.attempt)
  return w.stagingId
}

const sortFiles = files => [...files].sort((a, b) => utf8Compare(a.path, b.path))
const descriptorOf = f => ({path: f.path, bytes: f.bytes, sha256: f.sha256})

const uploadEffect = (w, items, includeManifest) => ({
  type: 'upload',
  mode: 'no-overwrite',
  idempotencyKey: w.idempotencyKey,
  attempt: w.attempt,
  items: sortFiles(items).map(descriptorOf),
  includeManifest: includeManifest === undefined ? true : includeManifest,
  writeReady: false,
  exclude: ['READY.json']
})

const readbackVerifyEffect = (w, items = w.files) => ({
  type: 'readback-verify',
  idempotencyKey: w.idempotencyKey,
  items: sortFiles(items).map(descriptorOf),
  includeManifest: true,
  manifestSha256: w.manifestSha256
})

const writeReadyEffect = w => ({
  type: 'write-ready',
  control: 'READY.json',
  idempotencyKey: w.idempotencyKey,
  packageId: w.identity.packageId,
  manifestSha256: w.manifestSha256
})

const readbackReadyEffect = w => ({
  type: 'readback-ready',
  control: 'READY.json',
  idempotencyKey: w.idempotencyKey,
  packageId: w.identity.packageId,
  manifestSha256: w.manifestSha256
})

const inspectRemoteEffect = w => ({
  type: 'inspect-remote',
  via: ['probe', 'list'],
  idempotencyKey: w.idempotencyKey,
  items: w.files.map(descriptorOf),
  includeManifest: true,
  includeReady: true
})

const downloadEffect = (w, attempt, sid) => ({
  type: 'download',
  target: 'private-staging',
  privateStaging: true,
  stagingId: sid,
  idempotencyKey: w.idempotencyKey,
  attempt,
  items: [...w.files.map(f => f.path), 'manifest.json', 'READY.json']
})

const previewEffect = w => ({
  type: 'preview',
  idempotencyKey: w.idempotencyKey,
  stagingId: ensureStagingId(w),
  manifestSha256: w.manifestSha256,
  maxTextBytes: 65536
})

const applyEffect = w => ({
  type: 'apply-staged',
  idempotencyKey: w.idempotencyKey,
  dedupeKey: w.idempotencyKey,
  stagingId: ensureStagingId(w),
  manifestSha256: w.manifestSha256
})

const makeCommittedReceipt = (w, status) => ({
  kind: 'package',
  packageId: w.identity.packageId,
  idempotencyKey: w.idempotencyKey,
  manifestSha256: w.manifestSha256,
  status,
  attempt: w.attempt
})

const makeStepReceipt = (w, reason) => ({
  kind: 'step',
  packageId: w.identity.packageId,
  idempotencyKey: w.idempotencyKey,
  manifestSha256: w.manifestSha256,
  status: w.status,
  reason,
  attempt: w.attempt
})

const upsertPackageLedger = (w, receipt) => {
  const record = {
    kind: 'package',
    idempotencyKey: w.idempotencyKey,
    manifestSha256: w.manifestSha256,
    status: w.status,
    receipt
  }
  const idx = w.ledger.findIndex(e => e && e.kind !== 'loose' && e.idempotencyKey === w.idempotencyKey)
  if (idx >= 0) {
    const next = [...w.ledger]
    next[idx] = record
    w.ledger = next
  } else {
    if (w.ledger.length >= MAX_LEDGER) fail('LIMIT')
    w.ledger = [...w.ledger, record]
  }
}

const setCommitted = (w, reason, status) => {
  const receipt = makeCommittedReceipt(w, status)
  w.committedReceipt = receipt
  w.receipt = receipt
  w.reason = reason
  w.retryable = false
  upsertPackageLedger(w, receipt)
  return {receipt, retryable: false, reason}
}

const transitionToException = (w, status, reason, retryable, resumeStatus, extra = {}) => {
  w.status = status
  w.reason = reason
  w.retryable = retryable
  if (resumeStatus !== undefined) w.resumeStatus = resumeStatus
  Object.assign(w, extra)
  const receipt = w.committedReceipt ?? makeStepReceipt(w, reason)
  if (w.receipt !== w.committedReceipt || !w.committedReceipt) w.receipt = receipt
  return {receipt, retryable, reason}
}

const noOp = (w, reason, retryable = false, receipt) => ({
  noOp: true, effect: null, reason, retryable, receipt: receipt === undefined ? (w.receipt ?? null) : receipt
})

const stepResult = (effect, reason, retryable, receipt) => ({noOp: false, effect, reason, retryable, receipt})

// Build effect + mutate working draft (never input).
const setEffectStep = (w, status, pendingEffect, reason, retryable, receipt) => {
  w.status = status
  w.pending = pendingEffect ? pendingEffect.type : null
  w.pendingEffect = pendingEffect
  w.reason = reason
  w.retryable = retryable
  return stepResult(pendingEffect, reason, retryable, receipt)
}

const REMOTE_EFFECT_TYPES = new Set(['upload', 'readback-verify', 'write-ready', 'readback-ready', 'inspect-remote', 'download'])

const happyResumeStatus = w => {
  if (w.direction === 'outbox') return OUTBOX_HAPPY.includes(w.status) ? w.status : (w.resumeStatus ?? 'UPLOADING')
  return INBOX_HAPPY.includes(w.status) ? w.status : (w.resumeStatus ?? 'DISCOVERED')
}

const handleFailure = (w, code, eventType) => {
  if (w.status === 'CANCELLED') return noOp(w, 'CANCELLED', false)
  const priorStatus = w.status
  const priorPending = w.pending
  if (code === 'TIMEOUT' || code === 'UNKNOWN_REMOTE' || code === 'PARTIAL') {
    const reason = code === 'TIMEOUT' ? 'TIMEOUT_UNKNOWN_REMOTE'
      : eventType === 'response-lost' ? 'RESPONSE_LOST_UNKNOWN_REMOTE' : 'PARTIAL_CHECK_REMOTE'
    if (REMOTE_EFFECT_TYPES.has(priorPending) || OUTBOX_HAPPY.slice(2, 5).includes(priorStatus) ||
        (w.direction === 'inbox' && (priorStatus === 'DISCOVERED' || priorStatus === 'STAGED'))) {
      const resumeStatus = OUTBOX_HAPPY.includes(priorStatus) || INBOX_HAPPY.includes(priorStatus)
        ? priorStatus : (w.resumeStatus ?? (w.direction === 'outbox' ? 'UPLOADING' : 'DISCOVERED'))
      w.resumeStatus = resumeStatus
      w.resumePending = priorPending
      const r = transitionToException(w, 'UNKNOWN_REMOTE', reason, true)
      const eff = inspectRemoteEffect(w)
      w.pending = eff.type
      w.pendingEffect = eff
      return stepResult(eff, reason, true, r.receipt)
    }
    if (priorPending === 'apply-staged') {
      // Local apply interrupted: mark PARTIAL with resumeStatus PREVIEWED and retry via idempotent dedupe key.
      const r = transitionToException(w, 'PARTIAL', 'LOCAL_APPLY_PARTIAL_RETRY', true, 'PREVIEWED', {resumePending: 'apply-staged'})
      clearEffect(w)
      return stepResult(null, 'LOCAL_APPLY_PARTIAL_RETRY', true, r.receipt)
    }
    const r = transitionToException(w, 'RETRYABLE', 'LOCAL_STEP_RETRYABLE', true, happyResumeStatus(w))
    clearEffect(w)
    return stepResult(null, 'LOCAL_STEP_RETRYABLE', true, r.receipt)
  }
  if (code === 'CONFLICT') {
    const r = transitionToException(w, 'CONFLICT', 'REMOTE_CONFLICT', false)
    clearEffect(w)
    return stepResult(null, 'REMOTE_CONFLICT', false, r.receipt)
  }
  if (code === 'INTEGRITY') {
    const r = transitionToException(w, 'RETRYABLE', 'INTEGRITY_RETRYABLE', true, happyResumeStatus(w))
    clearEffect(w)
    return stepResult(null, 'INTEGRITY_RETRYABLE', true, r.receipt)
  }
  const reasonMap = {
    LIMIT: 'LIMIT_REJECTED', DENIED: 'DENIED_REJECTED', OUT_OF_SCOPE: 'SCOPE_REJECTED',
    UNCONFIGURED: 'UNCONFIGURED_REJECTED', INVALID_REQUEST: 'INVALID_REJECTED'
  }
  const reason = reasonMap[code] ?? 'REMOTE_REJECTED'
  const r = transitionToException(w, 'REJECTED', reason, false)
  clearEffect(w)
  return stepResult(null, reason, false, r.receipt)
}

const normalizeInspectedItem = item => {
  checkKeys(item, ['path', 'bytes', 'size', 'sha256', 'hashes'], ['path'])
  const path = validateRelPath(item.path)
  const sizeVal = item.bytes !== undefined ? item.bytes : item.size
  if (sizeVal !== undefined && (!Number.isSafeInteger(sizeVal) || sizeVal < 0)) fail('INVALID_REQUEST')
  let sha256
  if (item.sha256 !== undefined && item.sha256 !== null) sha256 = normalizeSha256(item.sha256)
  if (item.hashes !== undefined && item.hashes !== null) {
    if (!plainObject(item.hashes)) fail('INVALID_REQUEST')
    if (item.hashes.sha256 !== undefined) {
      const fromHashes = normalizeSha256(item.hashes.sha256)
      if (sha256 !== undefined && sha256 !== fromHashes) fail('INVALID_REQUEST')
      sha256 = fromHashes
    }
  }
  return {path, ...(sizeVal !== undefined ? {bytes: sizeVal} : {}), ...(sha256 !== undefined ? {sha256} : {})}
}

const handleRemoteInspected = (w, event) => {
  const items = (event.items ?? []).map(normalizeInspectedItem)
  const byPath = new Map()
  for (const item of items) if (!byPath.has(item.path)) byPath.set(item.path, item)
  const readyObj = event.ready !== undefined ? event.ready : null
  if (readyObj !== null) {
    assertObject(readyObj)
    if (readyObj.present !== undefined && typeof readyObj.present !== 'boolean') fail('INVALID_REQUEST')
    if (readyObj.manifestSha256 !== undefined) normalizeSha256(readyObj.manifestSha256)
  }
  const readyPresent = readyObj?.present === true
  const readySha = readyObj?.manifestSha256 !== undefined ? readyObj.manifestSha256.toLowerCase() : undefined

  if (readyPresent && readySha !== undefined && w.manifestSha256 !== null && readySha !== w.manifestSha256) {
    const r = transitionToException(w, 'CONFLICT', 'READY_MANIFEST_HASH_CONFLICT', false)
    clearEffect(w)
    return stepResult(null, 'READY_MANIFEST_HASH_CONFLICT', false, r.receipt)
  }

  const matched = [], unknownHash = [], conflicts = []
  for (const f of w.files) {
    const r = byPath.get(f.path)
    if (!r) continue
    if (r.sha256 === undefined) unknownHash.push(f.path)
    else if (r.sha256 !== f.sha256) conflicts.push(f.path)
    else matched.push(f.path)
  }
  if (conflicts.length > 0) {
    const r = transitionToException(w, 'CONFLICT', 'REMOTE_ITEM_CONFLICT', false)
    clearEffect(w)
    return stepResult(null, 'REMOTE_ITEM_CONFLICT', false, r.receipt)
  }

  // Inbox remote-inspected with incomplete READY (missing manifestSha256) also stops at PARTIAL.
  if (w.direction === 'inbox') {
    if (!readyPresent || readySha === undefined) {
      const reason = readyPresent ? 'READY_SHA_MISSING_PARTIAL' : 'MISSING_READY_PARTIAL'
      const r = transitionToException(w, 'PARTIAL', reason, true, 'DISCOVERED')
      clearEffect(w)
      return stepResult(null, reason, true, r.receipt)
    }
    const nextAttempt = w.attempt + 1
    w.attempt = nextAttempt
    const sid = stagingIdFor(w, nextAttempt)
    w.stagingId = sid
    return setEffectStep(w, 'DISCOVERED', downloadEffect(w, nextAttempt, sid),
      'INBOX_RESUME_DOWNLOAD_PRIVATE_STAGING', true)
  }

  w.confirmed = matched
  if (unknownHash.length > 0) {
    const set = new Set([...unknownHash, ...w.files.map(f => f.path).filter(p => !matched.includes(p))])
    const verifyItems = w.files.filter(f => set.has(f.path))
    return setEffectStep(w, 'VERIFYING', readbackVerifyEffect(w, verifyItems), 'VERIFY_UNCONFIRMED_HASHES', true)
  }

  const matchedSet = new Set(matched)
  const missingPaths = w.files.map(f => f.path).filter(p => !matchedSet.has(p))
  const manifestMatch = event.manifestSha256 !== undefined
    ? event.manifestSha256 === w.manifestSha256 : (event.manifestPresent === true || w.manifestSha256 === null)

  if (w.resumeStatus === 'READY' && missingPaths.length === 0 && manifestMatch) {
    if (readyPresent && readySha === undefined) {
      // Incomplete READY metadata is not proof of a valid READY control file: read it back first.
      return setEffectStep(w, 'UNKNOWN_REMOTE', readbackReadyEffect(w), 'READY_MISSING_SHA_READBACK_REQUIRED', true)
    }
    if (readyPresent) {
      clearEffect(w)
      w.readyWritten = true
      w.status = 'WAITING_REPLY'
      return setEffectStep(w, 'WAITING_REPLY', null, 'REMOTE_ALREADY_READY_SKIP_WRITE', false,
        makeCommittedAndUpsert(w))
    }
    w.readyWritten = true
    return setEffectStep(w, 'READY', writeReadyEffect(w), 'RESUME_WRITE_MISSING_READY', true)
  }

  if (missingPaths.length === 0 && manifestMatch) {
    return setEffectStep(w, 'VERIFYING', readbackVerifyEffect(w), 'PAYLOAD_CONFIRMED_RUN_READBACK', true)
  }

  const missingSet = new Set(missingPaths)
  const uploadItems = w.files.filter(f => missingSet.has(f.path))
  w.partial = matched.length > 0 && missingPaths.length > 0
  w.missing = missingPaths
  return setEffectStep(w, 'UPLOADING', uploadEffect(w, uploadItems, !manifestMatch),
    w.partial ? 'PARTIAL_REMOTE_FILL_MISSING' : 'RESUME_UPLOAD_AFTER_INSPECT', true)
}

const makeCommittedAndUpsert = w => {
  const receipt = makeCommittedReceipt(w, w.status)
  w.committedReceipt = receipt
  w.receipt = receipt
  upsertPackageLedger(w, receipt)
  return receipt
}

const OUTBOX_LOOSE_EVENT_TYPES = new Set([
  'approve', 'start-upload', 'uploaded', 'readback-verified', 'ready-written', 'ready-verified'
])
const INBOX_PACKAGE_EVENT_TYPES = new Set([
  'stage', 'downloaded', 'verified', 'previewed', 'apply', 'applied', 'discover'
])

const dispatchEvent = (w, event, requestDigest) => {
  const type = event.type

  if (type === 'cancel') {
    if (w.status === 'CANCELLED') return noOp(w, 'CANCELLED', false)
    clearEffect(w)
    w.status = 'CANCELLED'
    return setEffectStep(w, 'CANCELLED', null, 'CANCELLED_NO_REMOTE_CLEANUP', false)
  }

  if (type === 'timeout' || type === 'response-lost') return handleFailure(w, 'TIMEOUT', type)
  if (type === 'failed') {
    const outcomeErr = event.outcome && plainObject(event.outcome) && event.outcome.ok === false ? event.outcome.error : null
    const errObj = event.error !== undefined ? event.error : outcomeErr
    if (!plainObject(errObj) || typeof errObj.code !== 'string') fail('INVALID_REQUEST')
    return handleFailure(w, errObj.code, type)
  }

  if (type === 'dispatch-pending') {
    if (w.pendingEffect) return stepResult(structuredClone(w.pendingEffect), 'REPLAY_PERSISTED_EFFECT', w.retryable)
    return noOp(w, 'NO_PENDING_EFFECT', w.retryable)
  }

  if (type === 'remote-inspected') {
    if (w.pending !== 'inspect-remote' && w.status !== 'UNKNOWN_REMOTE' && w.status !== 'PARTIAL')
      return noOp(w, 'EVENT_NOT_ALLOWED_IN_STATE', false)
    return handleRemoteInspected(w, event)
  }

  if (type === 'invalidate') {
    const cause = event.cause === undefined ? 'control' : event.cause
    if (!['control', 'source', 'scope', 'manifest'].includes(cause)) fail('INVALID_REQUEST')
    if (w.status === 'CHECKED' || w.status === 'PREVIEWED') {
      clearEffect(w)
      w.status = 'DISCOVERED'
      w.previewValid = false
      w.manifestSha256 = null
      w.resumeStatus = null
      return setEffectStep(w, 'DISCOVERED', null, 'PREVIEW_INVALIDATED_REDETECT', true)
    }
    if (w.status === 'APPLIED') {
      w.previewValid = false
      return setEffectStep(w, 'APPLIED', null, 'APPLIED_SOURCE_CHANGED_STALE', false)
    }
    return noOp(w, 'EVENT_NOT_ALLOWED_IN_STATE', false)
  }

  if (type === 'retry') {
    if (w.status === 'UNKNOWN_REMOTE') {
      return setEffectStep(w, 'UNKNOWN_REMOTE', inspectRemoteEffect(w), 'UNKNOWN_REMOTE_INSPECT_BEFORE_RETRY', true)
    }
    if (w.status === 'PARTIAL') {
      if (w.direction === 'inbox' && w.resumeStatus === 'PREVIEWED') {
        w.attempt = w.attempt + 1
        return setEffectStep(w, 'PREVIEWED', applyEffect(w), 'RESUME_IDEMPOTENT_LOCAL_APPLY', true)
      }
      return setEffectStep(w, w.status, inspectRemoteEffect(w), 'PARTIAL_CHECK_REMOTE_FIRST', true)
    }
    if (w.status === 'RETRYABLE') {
      w.attempt = w.attempt + 1
      w.missing = []
      w.partial = false
      if (w.direction === 'inbox') {
        const nextAttempt = w.attempt
        const sid = stagingIdFor(w, nextAttempt)
        w.stagingId = sid
        return setEffectStep(w, 'DISCOVERED', downloadEffect(w, nextAttempt, sid), 'RETRY_FRESH_STAGING', true)
      }
      if (w.resumeStatus === 'VERIFYING') {
        return setEffectStep(w, 'VERIFYING', readbackVerifyEffect(w), 'RETRY_READBACK_VERIFY', true)
      }
      const unconfirmed = w.files.filter(f => !w.confirmed.includes(f.path))
      return setEffectStep(w, 'UPLOADING', uploadEffect(w, unconfirmed, true), 'RETRY_UPLOAD_UNCONFIRMED', true)
    }
    return noOp(w, 'EVENT_NOT_ALLOWED_IN_STATE', false)
  }

  if (type === 'loose-item') {
    return handleLooseItem(w, event)
  }

  if (w.direction === 'outbox' && INBOX_PACKAGE_EVENT_TYPES.has(type)) return noOp(w, 'EVENT_NOT_ALLOWED_IN_STATE', false)
  if (w.direction === 'inbox' && OUTBOX_LOOSE_EVENT_TYPES.has(type)) return noOp(w, 'EVENT_NOT_ALLOWED_IN_STATE', false)

  switch (type) {
    case 'approve': {
      if (w.status !== 'DRAFT' || w.pending !== null) return noOp(w, 'EVENT_NOT_ALLOWED_IN_STATE', false)
      clearEffect(w)
      return setEffectStep(w, 'APPROVED', null, 'APPROVED', false)
    }
    case 'start-upload': {
      if (w.status === 'UNKNOWN_REMOTE') {
        return setEffectStep(w, 'UNKNOWN_REMOTE', inspectRemoteEffect(w), 'UNKNOWN_REMOTE_INSPECT_FIRST', true)
      }
      if (w.status === 'UPLOADING' && w.pending === 'upload') return noOp(w, 'EFFECT_IN_FLIGHT', true)
      if (w.status !== 'APPROVED' || w.pending !== null) return noOp(w, 'EVENT_NOT_ALLOWED_IN_STATE', false)
      if (!w.manifestSha256) fail('INVALID_REQUEST')
      const unconfirmed = w.files.filter(f => !w.confirmed.includes(f.path))
      w.missing = unconfirmed.map(f => f.path)
      w.partial = false
      return setEffectStep(w, 'UPLOADING', uploadEffect(w, unconfirmed, true), 'UPLOAD_STARTED', false)
    }
    case 'uploaded': {
      if (w.status !== 'UPLOADING' || (w.pending !== 'upload' && w.pending !== null)) return noOp(w, 'EVENT_NOT_ALLOWED_IN_STATE', false)
      return setEffectStep(w, 'VERIFYING', readbackVerifyEffect(w), 'UPLOAD_FINISHED_VERIFY_READBACK', false)
    }
    case 'readback-verified': {
      if (w.status === 'READY' || w.status === 'WAITING_REPLY') return noOp(w, 'ALREADY_READY_OR_LATER', false)
      if (w.status !== 'VERIFYING' || (w.pending !== 'readback-verify' && w.pending !== null))
        return noOp(w, 'EVENT_NOT_ALLOWED_IN_STATE', false)
      const report = event.report
      const hash = event.manifestSha256 ?? w.manifestSha256
      if (!hash) fail('INVALID_REQUEST')
      w.manifestSha256 = hash
      if (report.verified === true) {
        w.confirmed = w.files.map(f => f.path)
        w.missing = []
        w.partial = false
        return setEffectStep(w, 'READY', writeReadyEffect(w), 'READBACK_VERIFIED_WRITE_READY_LAST', false)
      }
      const mismatchLen = Array.isArray(report.mismatch) ? report.mismatch.length : 0
      const missingList = Array.isArray(report.missing) ? report.missing.map(validateRelPath) : []
      if (mismatchLen > 0) {
        clearEffect(w)
        return setEffectStep(w, 'CONFLICT', null, 'READBACK_DIGEST_CONFLICT', false)
      }
      if (missingList.length > 0) {
        const missSet = new Set(missingList)
        const targets = w.files.filter(f => missSet.has(f.path))
        w.confirmed = w.files.map(f => f.path).filter(p => !missSet.has(p))
        w.missing = [...missSet]
        w.partial = targets.length < w.files.length
        return setEffectStep(w, 'UPLOADING', uploadEffect(w, targets, false), 'READBACK_PARTIAL_FILL_MISSING', true)
      }
      w.resumeStatus = 'VERIFYING'
      w.resumePending = 'readback-verify'
      return setEffectStep(w, 'UNKNOWN_REMOTE', inspectRemoteEffect(w), 'READBACK_UNCERTAIN_INSPECT', true)
    }
    case 'ready-written': {
      if (w.status === 'READY' && w.pending === 'readback-ready') return noOp(w, 'ALREADY_READING_READY', false)
      if (w.status !== 'READY' || w.pending !== 'write-ready') return noOp(w, 'EVENT_NOT_ALLOWED_IN_STATE', false)
      w.readyWritten = true
      return setEffectStep(w, 'READY', readbackReadyEffect(w), 'READY_WRITTEN_NOW_READBACK', false)
    }
    case 'ready-verified': {
      const fromRecoveryRead = w.status === 'UNKNOWN_REMOTE' && w.pending === 'readback-ready'
      if (!fromRecoveryRead && (w.status !== 'READY' || !['write-ready', 'readback-ready', null].includes(w.pending)))
        return noOp(w, 'EVENT_NOT_ALLOWED_IN_STATE', false)
      if (typeof event.manifestSha256 !== 'string') fail('INVALID_REQUEST')
      if (event.packageId !== undefined && event.packageId !== w.identity.packageId) {
        clearEffect(w)
        return setEffectStep(w, 'CONFLICT', null, 'READY_PACKAGE_CONFLICT', false)
      }
      if (event.manifestSha256 !== w.manifestSha256) {
        clearEffect(w)
        return setEffectStep(w, 'CONFLICT', null, 'READY_READBACK_CONFLICT', false)
      }
      w.readyWritten = true
      if (fromRecoveryRead && !w.files.every(f => w.confirmed.includes(f.path))) {
        return setEffectStep(w, 'VERIFYING', readbackVerifyEffect(w), 'RECOVERY_VERIFY_UNCONFIRMED_PAYLOADS', true)
      }
      w.status = 'WAITING_REPLY'
      clearEffect(w)
      return setEffectStep(w, 'WAITING_REPLY', null, 'READY_CONFIRMED_WAITING_REPLY', false,
        makeCommittedAndUpsert(w))
    }

    case 'discover': {
      if (w.status !== 'DISCOVERED' && w.status !== 'PARTIAL') return noOp(w, 'EVENT_NOT_ALLOWED_IN_STATE', false)
      if (event.name !== undefined) scopeText(event.name, 512)
      const remoteId = event.remoteId === undefined ? null : scopeText(event.remoteId, 256)
      const name = event.name !== undefined ? event.name : w.identity.packageId
      if (w.remoteSource) {
        if (remoteId !== null && remoteId !== w.remoteSource.remoteId && name === w.remoteSource.name) {
          clearEffect(w)
          return setEffectStep(w, 'CONFLICT', null, 'SAME_NAME_DIFFERENT_ID', false)
        }
        if (remoteId === w.remoteSource.remoteId) return noOp(w, 'DUPLICATE_DISCOVERY', false)
        return noOp(w, 'EVENT_NOT_ALLOWED_IN_STATE', false)
      }
      w.remoteSource = remoteId !== null ? {remoteId, name} : null
      return setEffectStep(w, w.status, null, remoteId === null ? 'DISCOVERED_WEAK_IDENTITY' : 'DISCOVERED', false)
    }

    case 'stage': {
      if (w.status === 'DISCOVERED' && w.pending === 'download') return noOp(w, 'EFFECT_IN_FLIGHT', true)
      if (w.status !== 'DISCOVERED' || w.pending !== null) return noOp(w, 'EVENT_NOT_ALLOWED_IN_STATE', false)
      const sid = stagingIdFor(w, w.attempt)
      w.stagingId = sid
      return setEffectStep(w, 'DISCOVERED', downloadEffect(w, w.attempt, sid), 'STAGE_TO_PRIVATE_DOWNLOAD', false)
    }
    case 'downloaded': {
      if (w.status !== 'DISCOVERED' || (w.pending !== 'download' && w.pending !== null))
        return noOp(w, 'EVENT_NOT_ALLOWED_IN_STATE', false)
      return setEffectStep(w, 'STAGED', {type: 'verify-staged', idempotencyKey: w.idempotencyKey, stagingId: ensureStagingId(w), expectManifestSha256: w.manifestSha256},
        'DOWNLOAD_STAGED_VERIFY', false)
    }
    case 'verified': {
      if (w.status !== 'STAGED' || (w.pending !== 'verify-staged' && w.pending !== null))
        return noOp(w, 'EVENT_NOT_ALLOWED_IN_STATE', false)
      const report = event.report
      const readyObj = event.ready ?? null
      if (readyObj !== null) {
        assertObject(readyObj)
        if (readyObj.present !== undefined && typeof readyObj.present !== 'boolean') fail('INVALID_REQUEST')
        if (readyObj.manifestSha256 !== undefined) normalizeSha256(readyObj.manifestSha256)
      }
      const readyPresent = readyObj ? readyObj.present === true : true
      if (!readyPresent) {
        clearEffect(w)
        return setEffectStep(w, 'PARTIAL', null, 'MISSING_READY_PARTIAL', true)
      }
      if (readyObj && readyObj.manifestSha256 === undefined) {
        clearEffect(w)
        return setEffectStep(w, 'PARTIAL', null, 'READY_SHA_MISSING_PARTIAL', true)
      }
      const effectiveHash = event.manifestSha256 ?? w.manifestSha256
      if (!effectiveHash) fail('INVALID_REQUEST')
      if (readyObj?.manifestSha256 !== undefined && readyObj.manifestSha256.toLowerCase() !== effectiveHash) {
        clearEffect(w)
        return setEffectStep(w, 'CONFLICT', null, 'READY_MANIFEST_HASH_CONFLICT', false)
      }
      if (report.verified !== true) {
        clearEffect(w)
        return setEffectStep(w, 'RETRYABLE', null, 'STAGED_CORRUPT_RETRY', true)
      }
      w.manifestSha256 = effectiveHash
      w.resumeStatus = null
      return setEffectStep(w, 'CHECKED', previewEffect(w), 'CHECKED_PREVIEW', false)
    }
    case 'previewed': {
      if (w.status !== 'CHECKED' || (w.pending !== 'preview' && w.pending !== null))
        return noOp(w, 'EVENT_NOT_ALLOWED_IN_STATE', false)
      if (event.manifestSha256 !== undefined && event.manifestSha256 !== w.manifestSha256) {
        return setEffectStep(w, 'CHECKED', previewEffect(w), 'PREVIEW_STALE_REGENERATE', false)
      }
      w.previewValid = true
      return setEffectStep(w, 'PREVIEWED', null, 'PREVIEWED_AWAITING_APPROVAL', false)
    }
    case 'apply': {
      if (w.status !== 'PREVIEWED') return noOp(w, 'EVENT_NOT_ALLOWED_IN_STATE', false)
      if (w.pending === 'apply-staged') return noOp(w, 'EFFECT_IN_FLIGHT', false)
      if (w.pending !== null) return noOp(w, 'EVENT_NOT_ALLOWED_IN_STATE', false)
      if (event.approved !== true) return noOp(w, 'APPLY_REQUIRES_APPROVAL', false)
      if (w.previewValid === false) return noOp(w, 'PREVIEW_INVALIDATED', false)
      return setEffectStep(w, 'PREVIEWED', applyEffect(w), 'APPLY_STAGED_START', false)
    }
    case 'applied': {
      if (w.status === 'APPLIED') return noOp(w, 'ALREADY_APPLIED', false)
      if (w.status !== 'PREVIEWED' || w.pending !== 'apply-staged') return noOp(w, 'EVENT_NOT_ALLOWED_IN_STATE', false)
      w.status = 'APPLIED'
      clearEffect(w)
      return setEffectStep(w, 'APPLIED', null, 'APPLIED_ONCE', false, makeCommittedAndUpsert(w))
    }
    default:
      return noOp(w, 'UNKNOWN_EVENT', false)
  }
}

const LOOSE_ITEM_ID_PREFIX = 'loose-'
const looseItemId = parts => LOOSE_ITEM_ID_PREFIX + sha256Hex(stableStringify(parts)).slice(0, 24)

const handleLooseItem = (w, event) => {
  if (w.direction !== 'inbox') return noOp(w, 'EVENT_NOT_ALLOWED_IN_STATE', false)
  if (event.contentSha256 !== undefined) normalizeSha256(event.contentSha256)
  if (typeof event.contentSha256 !== 'string') fail('INVALID_REQUEST')
  const contentSha256 = event.contentSha256.toLowerCase()
  const relativePath = event.relativePath !== undefined
    ? validateRelPath(event.relativePath) : (event.name !== undefined ? validateRelPath(event.name) : null)
  if (!relativePath) fail('INVALID_REQUEST')
  if (event.name !== undefined) scopeText(event.name, 512)
  const sourceId = event.sourceId !== undefined && event.sourceId !== null ? scopeText(event.sourceId, 256) : null
  if (event.revision !== undefined && !(typeof event.revision === 'string' || Number.isSafeInteger(event.revision)))
    fail('INVALID_REQUEST')
  const revision = event.revision === undefined ? '1' : String(event.revision)
  if (event.explicitSelection !== true) return noOp(w, 'LOOSE_NOT_EXPLICITLY_SELECTED', false)

  const looseEntries = w.ledger.filter(e => e && e.kind === 'loose')
  let match = null
  let sameGroupExists = false
  for (const entry of looseEntries) {
    if (sourceId !== null) {
      if (entry.sourceId === sourceId) {
        sameGroupExists = true
        if (entry.contentSha256 === contentSha256) { match = entry; break }
      }
    } else if (entry.sourceId === null && entry.relativePath === relativePath) {
      sameGroupExists = true
      if (entry.contentSha256 === contentSha256) { match = entry; break }
    }
  }

  const limitations = sourceId === null ? ['NO_SOURCE_ID_PATH_HASH_FALLBACK'] : []
  let receipt
  if (match) {
    receipt = {
      kind: 'loose', itemId: match.itemId, disposition: 'reused', trust: 'unverified',
      weakIdentity: match.weakIdentity, limitations: [...match.limitations],
      sourceId, contentSha256, revision: match.revision
    }
    w.receipt = receipt
    w.reason = 'LOOSE_REUSED_EXISTING'
    w.retryable = false
    return stepResult(null, 'LOOSE_REUSED_EXISTING', false, receipt)
  }

  if (w.ledger.length >= MAX_LEDGER) fail('LIMIT')
  const itemId = looseItemId(sourceId !== null
    ? ['source', sourceId, revision, contentSha256]
    : ['weak', relativePath, contentSha256])
  const disposition = sameGroupExists ? 'new-revision' : 'created'
  receipt = {
    kind: 'loose', itemId, disposition, trust: 'unverified',
    weakIdentity: sourceId === null, limitations,
    sourceId, contentSha256, revision
  }
  const record = {
    kind: 'loose', itemId, sourceId, name: event.name ?? null, relativePath,
    revision, contentSha256, trust: 'unverified', weakIdentity: sourceId === null,
    limitations, receipt
  }
  w.ledger = [...w.ledger, record]
  w.receipt = receipt
  w.reason = disposition === 'new-revision' ? 'LOOSE_NEW_REVISION' : 'LOOSE_CREATED'
  w.retryable = false
  return stepResult(null, w.reason, false, receipt)
}

const EVENT_KEYS = [
  'type', 'requestId', 'at', 'timestamp', 'attempt', 'identity', 'manifestSha256', 'packageId',
  'report', 'error', 'outcome', 'items', 'files', 'bytes', 'sha256', 'ready', 'found', 'present',
  'approved', 'preview', 'cause', 'remoteId', 'name', 'sourceId', 'revision', 'contentSha256',
  'relativePath', 'explicitSelection', 'loose', 'complete', 'manifestPresent', 'control'
]
const VOLATILE_EVENT_KEYS = new Set(['requestId', 'at', 'timestamp', 'attempt', 'identity'])

const eventBodyDigest = event => {
  const body = {}
  for (const key of Object.keys(event)) if (!VOLATILE_EVENT_KEYS.has(key)) body[key] = event[key]
  return sha256Hex(stableStringify(body))
}

const noOpResult = (stateObj, reason, retryable, receipt) => {
  const effect = null
  return {
    newState: stateObj,
    nextState: stateObj,
    status: stateObj.status,
    effects: [],
    effect,
    retryable,
    reason,
    receipt: receipt === undefined ? (stateObj.receipt ?? null) : receipt
  }
}

export function exchange(input) {
  checkKeys(input, ['state', 'event', 'identity', 'attempt'], ['state', 'event'])
  const rawEvent = input.event
  checkKeys(rawEvent, EVENT_KEYS, ['type'])
  if (typeof rawEvent.type !== 'string' || !rawEvent.type) fail('INVALID_REQUEST')
  assertJsonSafe(rawEvent)

  // Validate generic event field formats eagerly regardless of transition path.
  const eventManifestSha256 = rawEvent.manifestSha256 !== undefined ? normalizeSha256(rawEvent.manifestSha256) : undefined
  if (rawEvent.files !== undefined) normalizeFiles(rawEvent.files)
  if (rawEvent.items !== undefined) {
    if (!Array.isArray(rawEvent.items) || rawEvent.items.length > MAX_ITEMS) fail('LIMIT')
    rawEvent.items.forEach(normalizeInspectedItem)
  }
  if (rawEvent.type === 'readback-verified' || rawEvent.type === 'verified') {
    if (!plainObject(rawEvent.report) || typeof rawEvent.report.verified !== 'boolean') fail('INVALID_REQUEST')
  } else if (rawEvent.report !== undefined) {
    if (!plainObject(rawEvent.report) || typeof rawEvent.report.verified !== 'boolean') fail('INVALID_REQUEST')
  }
  if (rawEvent.packageId !== undefined && (typeof rawEvent.packageId !== 'string' || !ID_RE.test(rawEvent.packageId)))
    fail('INVALID_REQUEST')
  if (rawEvent.requestId !== undefined &&
      (typeof rawEvent.requestId !== 'string' || !ID_RE.test(rawEvent.requestId))) fail('INVALID_REQUEST')
  if (rawEvent.ready !== undefined && rawEvent.ready !== null) {
    assertObject(rawEvent.ready)
    if (rawEvent.ready.present !== undefined && typeof rawEvent.ready.present !== 'boolean') fail('INVALID_REQUEST')
    if (rawEvent.ready.manifestSha256 !== undefined) normalizeSha256(rawEvent.ready.manifestSha256)
    if (rawEvent.ready.packageId !== undefined &&
        (typeof rawEvent.ready.packageId !== 'string' || !ID_RE.test(rawEvent.ready.packageId))) fail('INVALID_REQUEST')
  }

  // Read-only normalized event view (never mutates caller input): SHA-256 values lowercase.
  let eventView = eventManifestSha256 !== undefined ? {...rawEvent, manifestSha256: eventManifestSha256} : rawEvent
  if (rawEvent.files !== undefined) eventView = {...eventView, files: normalizeFiles(rawEvent.files)}
  if (rawEvent.ready && plainObject(rawEvent.ready) && rawEvent.ready.manifestSha256 !== undefined)
    eventView = {...eventView, ready: {...rawEvent.ready, manifestSha256: normalizeSha256(rawEvent.ready.manifestSha256)}}

  const inputAttempt = normalizeAttempt(input.attempt)
  const eventAttempt = normalizeAttempt(rawEvent.attempt)
  const rawState = normalizeRawState(input.state)

  const identitySource = input.identity ?? rawEvent.identity ?? rawState.identity
  if (identitySource === undefined || identitySource === null) fail('INVALID_REQUEST')
  const resolvedIdentity = normalizeIdentity(identitySource)
  const resolvedKey = keyOfIdentity(resolvedIdentity)

  if (rawState.identity) {
    const baseKey = keyOfIdentity(rawState.identity)
    if ((input.identity !== undefined || rawEvent.identity !== undefined) && baseKey !== resolvedKey) {
      rawState.idempotencyKey = baseKey
      rawState.direction = rawState.identity.direction
      if (!statusMatchesDirection(rawState.status, rawState.direction)) fail('INVALID_REQUEST')
      const baseState = canonicalShape({...rawState, resumeStatus: rawState.resumeStatus})
      return noOpResult(baseState, 'CROSS_IDENTITY_IGNORED', false, baseState.receipt)
    }
  }

  const direction = resolvedIdentity.direction
  if (rawState.direction !== null && rawState.direction !== direction) fail('INVALID_REQUEST')
  if (!statusMatchesDirection(rawState.status, direction)) fail('INVALID_REQUEST')
  if (rawState.resumeStatus !== null && !statusMatchesDirection(rawState.resumeStatus, direction)) fail('INVALID_REQUEST')

  let defaultResume = rawState.resumeStatus
  if (defaultResume === null && EXCEPTION_STATUSES.includes(rawState.status)) {
    defaultResume = direction === 'outbox' ? 'UPLOADING' : 'DISCOVERED'
  }

  const base = {
    ...rawState,
    direction,
    identity: resolvedIdentity,
    idempotencyKey: resolvedKey,
    resumeStatus: defaultResume
  }
  const resolvedAttempt = inputAttempt ?? eventAttempt ?? base.attempt

  if (resolvedAttempt < base.attempt) {
    return noOpResult(canonicalShape(base), 'STALE_ATTEMPT_IGNORED', false, base.receipt)
  }
  base.attempt = resolvedAttempt

  if (!EXCHANGE_EVENT_TYPES.includes(rawEvent.type)) {
    return noOpResult(canonicalShape(base), 'UNKNOWN_EVENT', false, base.receipt)
  }

  let requestDigest = null
  if (rawEvent.requestId !== undefined) {
    requestDigest = eventBodyDigest(eventView)
    const prior = rawEvent.requestId && hasOwn(base.receipts, rawEvent.requestId) ? base.receipts[rawEvent.requestId] : undefined
    if (prior !== undefined) {
      if (prior.digest !== requestDigest) return noOpResult(canonicalShape(base), 'REQUEST_ID_BODY_CONFLICT', false, prior.receipt)
      return noOpResult(canonicalShape(base), 'DUPLICATE_REQUEST_REPLAY', prior.retryable, prior.receipt)
    }
  }

  // Cross-instance committed ledger replay/conflict on package initiation.
  if (['approve', 'start-upload', 'stage', 'discover'].includes(rawEvent.type) &&
      (base.status === 'DRAFT' || base.status === 'DISCOVERED') &&
      base.committedReceipt === null) {
    const entry = base.ledger.find(e => e && e.kind !== 'loose' && e.idempotencyKey === base.idempotencyKey &&
      (e.status === 'WAITING_REPLY' || e.status === 'APPLIED' || e.committed === true))
    if (entry) {
      const incomingHash = eventManifestSha256 ?? base.manifestSha256
      if (incomingHash !== null && incomingHash !== undefined && incomingHash !== entry.manifestSha256) {
        const w = structuredClone(base)
        clearEffect(w)
        w.status = 'CONFLICT'
        w.reason = 'IDEMPOTENT_DIGEST_CONFLICT'
        w.retryable = false
        w.history = [...w.history, {from: base.status, to: w.status, event: rawEvent.type, attempt: w.attempt}]
        const receipt = w.committedReceipt ?? entry.receipt
        return {
          newState: canonicalShape(w), nextState: canonicalShape(w), status: w.status,
          effects: [], effect: null, retryable: false, reason: 'IDEMPOTENT_DIGEST_CONFLICT', receipt
        }
      }
      if (incomingHash !== null && incomingHash !== undefined && incomingHash === entry.manifestSha256) {
        return noOpResult(canonicalShape(base), 'IDEMPOTENT_LEDGER_REPLAY', false, entry.receipt)
      }
    }
  }

  // Same idempotency key with a different manifest digest never overwrites an existing binding.
  const bindHashAllowed = rawEvent.type !== 'loose-item' && rawEvent.type !== 'invalidate'
  if (bindHashAllowed && eventManifestSha256 !== undefined) {
    if (base.manifestSha256 !== null && base.manifestSha256 !== eventManifestSha256) {
      const w = structuredClone(base)
      clearEffect(w)
      w.status = 'CONFLICT'
      w.reason = 'IDEMPOTENT_DIGEST_CONFLICT'
      w.retryable = false
      w.history = [...w.history, {from: base.status, to: w.status, event: rawEvent.type, attempt: w.attempt}]
      const receipt = w.committedReceipt ?? makeStepReceipt(w, 'IDEMPOTENT_DIGEST_CONFLICT')
      w.receipt = receipt
      return {
        newState: canonicalShape(w), nextState: canonicalShape(w), status: w.status,
        effects: [], effect: null, retryable: false, reason: 'IDEMPOTENT_DIGEST_CONFLICT', receipt
      }
    }
    if (base.manifestSha256 === null) base.manifestSha256 = eventManifestSha256
  }

  // Bind expected file descriptors once; conflicting mid-flight file sets are refused.
  const fileBindAllowed = rawEvent.type !== 'loose-item' && rawEvent.type !== 'remote-inspected' && rawEvent.type !== 'invalidate'
  if (fileBindAllowed && rawEvent.files !== undefined) {
    const incoming = normalizeFiles(rawEvent.files)
    if (incoming.length > 0) {
      if (base.files.length === 0) base.files = incoming
      else if (stableStringify(base.files) !== stableStringify(incoming)) {
        const w = structuredClone(base)
        clearEffect(w)
        w.status = 'CONFLICT'
        w.reason = 'FILESET_CONFLICT'
        w.retryable = false
        w.history = [...w.history, {from: base.status, to: w.status, event: rawEvent.type, attempt: w.attempt}]
        const receipt = w.committedReceipt ?? makeStepReceipt(w, 'FILESET_CONFLICT')
        w.receipt = receipt
        return {
          newState: canonicalShape(w), nextState: canonicalShape(w), status: w.status,
          effects: [], effect: null, retryable: false, reason: 'FILESET_CONFLICT', receipt
        }
      }
    }
  }

  const pkgCheckedTypes = new Set(['readback-verified', 'verified', 'remote-inspected', 'ready-verified'])
  if (pkgCheckedTypes.has(rawEvent.type)) {
    const topMismatch = rawEvent.packageId !== undefined && rawEvent.packageId !== base.identity.packageId
    const nestedMismatch = rawEvent.ready && plainObject(rawEvent.ready) &&
      rawEvent.ready.packageId !== undefined && rawEvent.ready.packageId !== base.identity.packageId
    if (topMismatch || nestedMismatch) {
      const w = structuredClone(base)
      clearEffect(w)
      w.status = 'CONFLICT'
      w.reason = 'PACKAGE_ID_CONFLICT'
      w.retryable = false
      w.history = [...w.history, {from: base.status, to: w.status, event: rawEvent.type, attempt: w.attempt}]
      const receipt = w.committedReceipt ?? makeStepReceipt(w, 'PACKAGE_ID_CONFLICT')
      w.receipt = receipt
      const nextState = canonicalShape(w)
      return {
        newState: nextState, nextState, status: nextState.status,
        effects: [], effect: null, retryable: false, reason: 'PACKAGE_ID_CONFLICT', receipt: nextState.receipt
      }
    }
  }

  const w = structuredClone(base)
  const outcomeFailure = rawEvent.outcome !== undefined && plainObject(rawEvent.outcome) &&
    rawEvent.outcome.ok === false && rawEvent.outcome.error
  const outcome = outcomeFailure ? handleFailure(w, rawEvent.outcome.error.code, rawEvent.type)
    : dispatchEvent(w, eventView, requestDigest)

  if (outcome.noOp) {
    return noOpResult(canonicalShape(base), outcome.reason, outcome.retryable, outcome.receipt)
  }

  w.reason = outcome.reason
  w.retryable = outcome.retryable
  if (outcome.receipt !== undefined) w.receipt = outcome.receipt
  w.history = [...w.history, {from: base.status, to: w.status, event: rawEvent.type, attempt: w.attempt}].slice(-MAX_HISTORY)
  if (rawEvent.requestId !== undefined) {
    if (Object.keys(w.receipts).length >= MAX_RECEIPTS) fail('LIMIT')
    w.receipts[rawEvent.requestId] = {
      digest: requestDigest,
      retryable: outcome.retryable,
      reason: outcome.reason,
      receipt: structuredClone(w.receipt ?? makeStepReceipt(w, outcome.reason))
    }
    if (w.receipt === null || w.receipt === undefined) w.receipt = makeStepReceipt(w, outcome.reason)
  }
  if (w.receipt === null || w.receipt === undefined) w.receipt = makeStepReceipt(w, outcome.reason)

  const nextState = canonicalShape(w)
  const effect = outcome.effect ? structuredClone(outcome.effect) : null
  return {
    newState: nextState,
    nextState,
    status: nextState.status,
    effects: effect ? [effect] : [],
    effect: effect ? structuredClone(effect) : null,
    retryable: outcome.retryable,
    reason: outcome.reason,
    receipt: nextState.receipt
  }
}

export function reduceExchange(input) {
  return exchange(input)
}
