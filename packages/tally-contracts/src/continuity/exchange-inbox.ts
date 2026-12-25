import {parse, requireValue, object, id, choose} from '../values.ts'
import type {Id, Result} from '../values.ts'
import type {Scope, Coverage} from './types.ts'

// R8.2 T02 inbox scan, selected private-staging download and explicit polling DTO contracts.
// Pure validators only; logical keys and references never carry paths, commands or completion claims.

export const EXCHANGE_INBOX_STATUSES = ['NEW', 'UPDATED', 'IMPORTED', 'CONFLICT', 'PARTIAL'] as const
export type ExchangeInboxStatus = typeof EXCHANGE_INBOX_STATUSES[number]
export type ExchangeInboxEntryKind = 'loose' | 'package' | 'docs'
export type ExchangeInboxRunState = 'COMPLETED' | 'PARTIAL' | 'CANCELLED'
export type ExchangeInboxPageInfo = {offset: number, limit: number, total: number, hasMore: boolean}

export type ExchangeInboxCounts = {
  new: number
  updated: number
  imported: number
  conflict: number
  partial: number
  unchanged: number
  limitExceeded: number
  totalSeen: number
}

export type ExchangeInboxItemView = {
  itemKey: string
  sourceId: string | null
  weakIdentity: boolean
  name: string
  relativePath: string
  entryKind: ExchangeInboxEntryKind
  size: number
  modTime: string | null
  sha256: string | null
  revision: string
  status: ExchangeInboxStatus
  readyPresent?: boolean | undefined
  manifestPresent?: boolean | undefined
  memberCount?: number | undefined
  limitExceeded: boolean
  downloadable: boolean
  conflictReason?: string | null | undefined
  reason?: string | null | undefined
  limitations: string[]
  exportFormat?: 'txt' | 'md' | 'pdf' | undefined
}

export type ExchangeScopeShape = Pick<Scope, 'projectId' | 'versionId' | 'repoId' | 'ref'>

export type ExchangeScanRequest = {
  projectId?: Id
  versionId?: Id
  repoId?: Id
  ref?: string
  mappingId?: string
  remoteKey?: string
  rootKey?: string
  cursor?: string
  limit: number
}

export type ExchangeScanView = {
  schemaVersion: 1
  scanId: string
  mappingId: string
  scope: ExchangeScopeShape
  trigger: 'manual' | 'poll'
  state: ExchangeInboxRunState
  complete: boolean
  partial: boolean
  cancelled: boolean
  cursorAdvanced: boolean
  watermark: string | null
  previousWatermark: string | null
  committedRevision: number
  coverage: Coverage
  items: ExchangeInboxItemView[]
  total: number
  nextCursor: string | null
  page: ExchangeInboxPageInfo
  counts: ExchangeInboxCounts
  offline: boolean
  reason: string
  next: string
  actions: string[]
  mappingRevision: number
  coalesced?: boolean | undefined
}

export type ExchangeDownloadRequest = {
  projectId: Id
  versionId: Id
  repoId?: Id
  ref?: string
  mappingId?: string
  remoteKey?: string
  rootKey?: string
  itemIds: string[]
  requestId: string
  exportFormat?: 'txt' | 'md' | 'pdf'
}

export type ExchangeDownloadItemView = {
  stagingId: string
  itemId: string
  entryKind: 'loose' | 'package' | 'docs-export'
  status: 'STAGED' | 'PARTIAL'
  complete: boolean
  verified: boolean
  readyPresent?: boolean | undefined
  contentSha256: string
  sha256: string
  bytes: number
  trust: 'unverified'
  weakIdentity: boolean
  sourceId: string | null
  deduplicated: boolean
  disposition?: 'reused' | 'new-revision' | 'created' | undefined
  reason?: string | undefined
  export?: {
    exportFormat: 'txt' | 'md' | 'pdf'
    driveId: string | null
    modifiedVersion: string | null
    sourceRevision: string | null
    contentSha256: string
    bytes: number
  } | undefined
  stagedAt: string
}

export type ExchangeDownloadBatchView = {
  schemaVersion: 1
  state: 'STAGED' | 'CANCELLED'
  cancelled: boolean
  replayed: boolean
  requestId: string
  items: ExchangeDownloadItemView[]
  count: number
  next?: string | undefined
  actions?: string[] | undefined
}

export type ExchangePollRequest = {
  projectId: Id
  versionId: Id
  repoId?: Id
  ref?: string
  mappingId?: string
  remoteKey?: string
  rootKey?: string
  action: 'start' | 'stop' | 'status'
}

const SCOPE_KEYS = ['projectId', 'versionId', 'repoId', 'ref', 'scope']
const LOGICAL_KEY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/
const HANDLE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const CONTROL = /[\x00-\x1f\x7f]/

function shape(x: unknown, required: readonly string[], allowed: readonly string[]): Record<string, unknown> {
  const o = object(x, '$')
  for (const k of required) requireValue(Object.hasOwn(o, k), k)
  for (const k of Object.keys(o)) requireValue(allowed.includes(k), k)
  return o
}

function refName(x: unknown): string {
  requireValue(typeof x === 'string' && x.length > 0 && x.length <= 255 && x === x.trim(), 'ref')
  requireValue(!x.includes('://') && !/[\s\x00-\x1f\x7f~^:?*[\\]/.test(x), 'ref')
  requireValue(!x.startsWith('/') && !x.endsWith('/') && !x.includes('..'), 'ref')
  return x
}

function scopeFields(o: Record<string, unknown>, requireIds = true) {
  const nested = o.scope === undefined ? {} : shape(o.scope, [], ['projectId', 'versionId', 'repoId', 'ref'])
  const pick = (k: string): unknown => {
    const a = nested[k], b = o[k]
    requireValue(a === undefined || b === undefined || a === b, k)
    return a !== undefined ? a : b
  }
  const pRaw = pick('projectId'), vRaw = pick('versionId')
  requireValue(!requireIds || (pRaw !== undefined && vRaw !== undefined), 'projectId')
  const out: {projectId?: Id, versionId?: Id, repoId?: Id, ref?: string} = {}
  if (pRaw !== undefined) out.projectId = id(pRaw, 'projectId')
  if (vRaw !== undefined) out.versionId = id(vRaw, 'versionId')
  const repoRaw = pick('repoId'), refRaw = pick('ref')
  if (repoRaw !== undefined) out.repoId = id(repoRaw, 'repoId')
  if (refRaw !== undefined) out.ref = refName(refRaw)
  return out
}

function logicalKey(x: unknown, path: string): string {
  requireValue(typeof x === 'string' && LOGICAL_KEY.test(x), path)
  return x
}

function refSelector(o: Record<string, unknown>): {mappingId?: string, remoteKey?: string, rootKey?: string} {
  const out: {mappingId?: string, remoteKey?: string, rootKey?: string} = {}
  if (o.mappingId !== undefined) {
    requireValue(typeof o.mappingId === 'string' && HANDLE.test(o.mappingId), 'mappingId')
    out.mappingId = o.mappingId
  }
  const hasR = o.remoteKey !== undefined, hasK = o.rootKey !== undefined
  requireValue(hasR === hasK, 'rootKey')
  if (hasR) {
    out.remoteKey = logicalKey(o.remoteKey, 'remoteKey')
    out.rootKey = logicalKey(o.rootKey, 'rootKey')
  }
  requireValue(out.mappingId !== undefined || out.remoteKey !== undefined, 'mappingId')
  return out
}

export const parseExchangeScanRequest = (x: unknown): Result<ExchangeScanRequest> => parse(() => {
  const allowed = [...SCOPE_KEYS, 'mappingId', 'remoteKey', 'rootKey', 'cursor', 'limit', 'trigger']
  const o = shape(x, [], allowed)
  const hasCursor = o.cursor !== undefined
  if (hasCursor) {
    requireValue(typeof o.cursor === 'string' && o.cursor.length > 0 && o.cursor.length <= 2048 && !CONTROL.test(o.cursor), 'cursor')
  }
  const s = scopeFields(o, !hasCursor)
  const hasAnyRef = o.mappingId !== undefined || o.remoteKey !== undefined
  const ref = hasAnyRef ? refSelector(o) : {}
  requireValue(hasCursor || (s.projectId !== undefined && s.versionId !== undefined && (ref.mappingId !== undefined || ref.remoteKey !== undefined)), 'mappingId')
  if (o.trigger !== undefined) choose(o.trigger, ['manual'] as const, 'trigger')
  const limit = o.limit === undefined ? 50 : o.limit
  requireValue(typeof limit === 'number' && Number.isSafeInteger(limit) && limit >= 1 && limit <= 200, 'limit')
  const out: ExchangeScanRequest = {limit}
  if (s.projectId !== undefined) out.projectId = s.projectId
  if (s.versionId !== undefined) out.versionId = s.versionId
  if (s.repoId !== undefined) out.repoId = s.repoId
  if (s.ref !== undefined) out.ref = s.ref
  Object.assign(out, ref)
  if (hasCursor) out.cursor = o.cursor as string
  return out
})

export const parseExchangeDownloadRequest = (x: unknown): Result<ExchangeDownloadRequest> => parse(() => {
  const allowed = [...SCOPE_KEYS, 'mappingId', 'remoteKey', 'rootKey', 'itemIds', 'requestId', 'exportFormat']
  const o = shape(x, ['itemIds', 'requestId'], allowed)
  const s = scopeFields(o)
  const ref = refSelector(o)
  requireValue(s.projectId !== undefined && s.versionId !== undefined, 'projectId')
  requireValue(Array.isArray(o.itemIds) && o.itemIds.length >= 1 && o.itemIds.length <= 20, 'itemIds')
  const ids = o.itemIds.map(v => {
    requireValue(typeof v === 'string' && HANDLE.test(v) && !/^all$/i.test(v), 'itemIds')
    return v as string
  })
  requireValue(new Set(ids).size === ids.length, 'itemIds')
  const requestId = o.requestId
  requireValue(typeof requestId === 'string' && requestId.trim().length > 0 && requestId.length <= 200 && !CONTROL.test(requestId), 'requestId')
  const out: ExchangeDownloadRequest = {
    projectId: s.projectId as Id, versionId: s.versionId as Id, itemIds: ids, requestId: requestId as string,
  }
  if (s.repoId !== undefined) out.repoId = s.repoId
  if (s.ref !== undefined) out.ref = s.ref
  Object.assign(out, ref)
  if (o.exportFormat !== undefined) out.exportFormat = choose(o.exportFormat, ['txt', 'md', 'pdf'] as const, 'exportFormat')
  return out
})

export const parseExchangePollRequest = (x: unknown): Result<ExchangePollRequest> => parse(() => {
  const allowed = [...SCOPE_KEYS, 'mappingId', 'remoteKey', 'rootKey', 'action']
  const o = shape(x, ['action'], allowed)
  const s = scopeFields(o)
  const ref = refSelector(o)
  requireValue(s.projectId !== undefined && s.versionId !== undefined, 'projectId')
  const action = choose(o.action, ['start', 'stop', 'status'] as const, 'action')
  const out: ExchangePollRequest = {projectId: s.projectId as Id, versionId: s.versionId as Id, action}
  if (s.repoId !== undefined) out.repoId = s.repoId
  if (s.ref !== undefined) out.ref = s.ref
  Object.assign(out, ref)
  return out
})
