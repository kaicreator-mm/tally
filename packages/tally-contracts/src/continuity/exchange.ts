import {parse, requireValue, object, id, revision, choose} from '../values.ts'
import type {Id, Result} from '../values.ts'
import type {Scope} from './types.ts'

// R8.2 T01 Drive/exchange configuration DTO contracts. Pure validators only: logical keys,
// project/version/repo/ref scope and CAS/request identifiers. Raw paths, rclone targets,
// executables, connection strings, free flags, actor and verifier claims are never fields.

export type ExchangeScope = Pick<Scope, 'projectId' | 'versionId' | 'repoId' | 'ref'>
export type ExchangeDirection = 'outbox' | 'inbox'
export type ExchangeAccessMode = 'readwrite' | 'readonly'

export type ExchangeProbeRequest = {
  projectId: Id
  versionId: Id
  repoId?: Id
  ref?: string
  remoteKey?: string
  rootKey?: string
  mappingId?: string
}

export type ExchangeBindRequest = {
  projectId: Id
  versionId: Id
  repoId?: Id
  ref?: string
  remoteKey: string
  rootKey: string
  direction: ExchangeDirection
  pollEnabled: boolean
  requestId: string
  revision: number
  mappingId?: string
}

export type ExchangeMappingDto = {
  schemaVersion: 1
  mappingId: string
  scope: ExchangeScope
  remoteKey: string
  rootKey: string
  direction: ExchangeDirection
  pollEnabled: boolean
  accessMode: ExchangeAccessMode
  readOnly: boolean
  external: boolean
  label: string
  relativeRoot: string
  revision: number
  createdAt: string
  updatedAt: string
}

const SCOPE_KEYS = ['projectId', 'versionId', 'repoId', 'ref', 'scope'] as const
const PROBE_KEYS = [...SCOPE_KEYS, 'remoteKey', 'rootKey', 'mappingId']
const BIND_KEYS = [...SCOPE_KEYS, 'remoteKey', 'rootKey', 'direction', 'pollEnabled', 'requestId', 'revision', 'mappingId']
const LOGICAL_KEY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/
const HANDLE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const CONTROL = /[\x00-\x1f\x7f]/
const DIRECTIONS = ['outbox', 'inbox'] as const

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

function logicalKey(x: unknown, path: string): string {
  requireValue(typeof x === 'string' && LOGICAL_KEY.test(x), path)
  return x
}

function handleId(x: unknown, path: string): string {
  requireValue(typeof x === 'string' && HANDLE_ID.test(x), path)
  return x
}

function scopeFields(o: Record<string, unknown>): { projectId: Id; versionId: Id; repoId?: Id; ref?: string } {
  const nested = o.scope === undefined ? {} : shape(o.scope, [], SCOPE_KEYS.slice(0, 4))
  const pick = (key: string): unknown => {
    const a = nested[key], b = o[key]
    requireValue(a === undefined || b === undefined || a === b, key)
    return a !== undefined ? a : b
  }
  const projectId = id(pick('projectId'), 'projectId')
  const versionId = id(pick('versionId'), 'versionId')
  const repoRaw = pick('repoId'), refRaw = pick('ref')
  const out: { projectId: Id; versionId: Id; repoId?: Id; ref?: string } = {projectId, versionId}
  if (repoRaw !== undefined) out.repoId = id(repoRaw, 'repoId')
  if (refRaw !== undefined) out.ref = refName(refRaw)
  return out
}

export const parseExchangeProbeRequest = (x: unknown): Result<ExchangeProbeRequest> => parse(() => {
  const o = shape(x, [], PROBE_KEYS)
  const s = scopeFields(o)
  const hasRemote = o.remoteKey !== undefined, hasRoot = o.rootKey !== undefined
  requireValue(hasRemote === hasRoot, 'rootKey')
  const hasMapping = o.mappingId !== undefined
  requireValue(hasRemote || hasMapping, 'remoteKey')
  const out: ExchangeProbeRequest = {projectId: s.projectId, versionId: s.versionId}
  if (s.repoId !== undefined) out.repoId = s.repoId
  if (s.ref !== undefined) out.ref = s.ref
  if (hasRemote) {
    out.remoteKey = logicalKey(o.remoteKey, 'remoteKey')
    out.rootKey = logicalKey(o.rootKey, 'rootKey')
  }
  if (hasMapping) out.mappingId = handleId(o.mappingId, 'mappingId')
  return out
})

export const parseExchangeBindRequest = (x: unknown): Result<ExchangeBindRequest> => parse(() => {
  const o = shape(x, ['remoteKey', 'rootKey', 'direction', 'requestId', 'revision'], BIND_KEYS)
  const s = scopeFields(o)
  const pollEnabled = o.pollEnabled === undefined ? false : o.pollEnabled
  requireValue(typeof pollEnabled === 'boolean', 'pollEnabled')
  const requestId = o.requestId
  requireValue(typeof requestId === 'string' && requestId.trim().length > 0 && requestId.length <= 200 && !CONTROL.test(requestId), 'requestId')
  const out: ExchangeBindRequest = {
    projectId: s.projectId,
    versionId: s.versionId,
    remoteKey: logicalKey(o.remoteKey, 'remoteKey'),
    rootKey: logicalKey(o.rootKey, 'rootKey'),
    direction: choose(o.direction, DIRECTIONS, 'direction'),
    pollEnabled: pollEnabled as boolean,
    requestId: requestId as string,
    revision: revision(o.revision, 'revision'),
  }
  if (s.repoId !== undefined) out.repoId = s.repoId
  if (s.ref !== undefined) out.ref = s.ref
  if (o.mappingId !== undefined) out.mappingId = handleId(o.mappingId, 'mappingId')
  return out
})

function relativeDir(x: unknown): string {
  requireValue(typeof x === 'string' && x.length > 0 && x.length <= 1024, 'relativeRoot')
  requireValue(!x.startsWith('/') && !x.includes('\\') && !x.includes(':') && !CONTROL.test(x), 'relativeRoot')
  for (const seg of x.split('/')) requireValue(seg.length > 0 && seg !== '.' && seg !== '..' && seg.trim() === seg && !seg.endsWith('.'), 'relativeRoot')
  return x
}

export const parseExchangeMappingDto = (x: unknown): Result<ExchangeMappingDto> => parse(() => {
  const keys = [
    'schemaVersion', 'mappingId', 'scope', 'remoteKey', 'rootKey', 'direction', 'pollEnabled', 'accessMode',
    'readOnly', 'external', 'label', 'relativeRoot', 'revision', 'createdAt', 'updatedAt',
  ]
  const o = shape(x, keys, keys)
  requireValue(o.schemaVersion === 1, 'schemaVersion')
  const so = shape(o.scope, ['projectId', 'versionId', 'repoId', 'ref'], ['projectId', 'versionId', 'repoId', 'ref'])
  const scope: ExchangeScope = {
    projectId: id(so.projectId, 'scope.projectId'),
    versionId: id(so.versionId, 'scope.versionId'),
    repoId: id(so.repoId, 'scope.repoId'),
    ref: refName(so.ref),
  }
  const accessMode = choose(o.accessMode, ['readwrite', 'readonly'] as const, 'accessMode')
  requireValue(typeof o.readOnly === 'boolean' && o.readOnly === (accessMode === 'readonly'), 'readOnly')
  requireValue(typeof o.pollEnabled === 'boolean' && typeof o.external === 'boolean', 'external')
  requireValue(typeof o.label === 'string' && o.label.trim().length > 0 && o.label.length <= 200 && !CONTROL.test(o.label), 'label')
  requireValue(typeof o.createdAt === 'string' && !Number.isNaN(Date.parse(o.createdAt)), 'createdAt')
  requireValue(typeof o.updatedAt === 'string' && !Number.isNaN(Date.parse(o.updatedAt)), 'updatedAt')
  return {
    schemaVersion: 1,
    mappingId: handleId(o.mappingId, 'mappingId'),
    scope,
    remoteKey: logicalKey(o.remoteKey, 'remoteKey'),
    rootKey: logicalKey(o.rootKey, 'rootKey'),
    direction: choose(o.direction, DIRECTIONS, 'direction'),
    pollEnabled: o.pollEnabled as boolean,
    accessMode,
    readOnly: o.readOnly as boolean,
    external: o.external as boolean,
    label: o.label as string,
    relativeRoot: relativeDir(o.relativeRoot),
    revision: revision(o.revision, 'revision'),
    createdAt: o.createdAt as string,
    updatedAt: o.updatedAt as string,
  }
})
