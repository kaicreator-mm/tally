import {parse, requireValue, object, id, choose} from '../values.ts'
import type {Result, Id} from '../values.ts'
import type {TaskKey} from '../index.ts'

// R8.2 T04 GitHub commit-bound handoff/context preview DTO contracts. Pure validators only.
// Client sends logical scope, optional TaskKey, optional pushed commit sha and optional push
// receipt; Host always resolves actor, repository slug and performs read-only GitHub GET readback.

export const EXCHANGE_CONTEXT_SOURCES = ['push-receipt', 'manual'] as const
export type ExchangeContextSource = typeof EXCHANGE_CONTEXT_SOURCES[number]
export const EXCHANGE_CONTEXT_LANGUAGES = ['zh-CN', 'zh', 'en'] as const
export type ExchangeContextLang = typeof EXCHANGE_CONTEXT_LANGUAGES[number]

export type PushReceiptInput = {
  commitSha: string
  treeSha?: string
  ref?: string
  repository?: string
  status?: string
  ok?: boolean
  success?: boolean
  receiptId?: string
  pushedAt?: string
  handoffId?: string
}

export type ExchangeContextPreviewRequest = {
  projectId: Id
  versionId: Id
  repoId?: Id
  ref: string
  repository?: string
  taskKey?: TaskKey
  commit?: string
  pushReceipt?: PushReceiptInput
  source: ExchangeContextSource
  historyMode: boolean
  revision: number
  requestId: string
  lang: ExchangeContextLang
  handoffMode: 'execute' | 'review'
}

export type ExchangeContextQueryRequest = {
  projectId: Id
  versionId: Id
  repoId?: Id
  ref?: string
  previewId?: string
  exportId?: string
  handoffId?: string
}

export type ExchangeContextVerifyRequest = ExchangeContextQueryRequest & {requestId?: string}

const PHASES = ['requirements', 'architecture', 'implementation', 'testing', 'operations'] as const
const OBJECT_ID_I = /^[a-f0-9]{40}$|^[a-f0-9]{64}$/i
const OWNER_REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9_.-]+$/
const HANDLE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const SECRET = /(?:bearer\s|gh[pousr]_[A-Za-z0-9]{10,}|github_pat_|\bsk-[A-Za-z0-9]{12,}|token=|password=|-----BEGIN [A-Z ]*PRIVATE KEY)/i

function shape(x: unknown, required: readonly string[], optional: readonly string[], path = '$'): Record<string, unknown> {
  const o = object(x, path)
  for (const k of required) requireValue(Object.hasOwn(o, k), path === '$' ? k : path + '.' + k)
  for (const k of Object.keys(o)) requireValue(required.includes(k) || optional.includes(k), path === '$' ? k : path + '.' + k)
  return o
}

function hexSha(x: unknown, path: string): string {
  requireValue(typeof x === 'string' && OBJECT_ID_I.test(x), path)
  return (x as string).toLowerCase()
}

export function normalizeContextRefName(x: unknown, path: string): string {
  requireValue(typeof x === 'string', path)
  let s = (x as string).trim()
  requireValue(s === (x as string), path)
  if (s.startsWith('refs/heads/')) s = s.slice('refs/heads/'.length)
  else if (s.startsWith('heads/')) s = s.slice('heads/'.length)
  requireValue(s.length > 0 && s.length <= 255, path)
  requireValue(!s.includes('://') && !/[\x00-\x1f\x7f\s]/.test(s) && !s.startsWith('/') && !s.endsWith('/') && !s.includes('..'), path)
  requireValue(!/^[.-]/.test(s) && !s.endsWith('.lock'), path)
  return s
}

function ownerRepo(x: unknown, path: string): string {
  requireValue(typeof x === 'string' && OWNER_REPO.test(x), path)
  const parts = (x as string).split('/')
  const owner = parts[0] ?? '', name = parts[1] ?? ''
  requireValue(name !== '.' && name !== '..' && !name.includes('..'), path)
  return owner.toLowerCase() + '/' + name
}

function shortHandle(x: unknown, max: number, path: string): string {
  requireValue(typeof x === 'string' && x.length > 0 && x.length <= max && HANDLE.test(x), path)
  return x as string
}

function textSmall(x: unknown, max: number, path: string): string {
  requireValue(typeof x === 'string' && x.length > 0 && x.length <= max && !/[\x00-\x1f\x7f]/.test(x), path)
  requireValue(!SECRET.test(x as string), path)
  return x as string
}

function taskKeyOf(x: unknown, projectId: string, versionId: string, path: string): TaskKey {
  const o = shape(x, ['projectId', 'versionId', 'phase', 'taskId'], [], path)
  const pid = id(o.projectId, path + '.projectId'), vid = id(o.versionId, path + '.versionId')
  requireValue(String(pid) === projectId && String(vid) === versionId, path + '.projectId')
  const phase = choose(o.phase, PHASES, path + '.phase'), taskId = id(o.taskId, path + '.taskId')
  return {projectId: pid, versionId: vid, phase, taskId}
}

function pushReceiptOf(x: unknown, path: string): PushReceiptInput {
  const allowed = ['commitSha', 'commit', 'sha', 'sourceSha', 'treeSha', 'ref', 'repository', 'status', 'ok', 'success', 'receiptId', 'pushedAt', 'handoffId']
  const o = object(x, path)
  for (const k of Object.keys(o)) requireValue(allowed.includes(k), path + '.' + k)

  const shaCandidates = ['commitSha', 'commit', 'sha', 'sourceSha'].filter(k => o[k] !== undefined).map(k => hexSha(o[k], path + '.' + k))
  requireValue(shaCandidates.length > 0, path + '.commitSha')
  requireValue(shaCandidates.every(s => s === shaCandidates[0]), path + '.commitSha')
  const out: PushReceiptInput = {commitSha: shaCandidates[0]!}

  if (o.treeSha !== undefined) out.treeSha = hexSha(o.treeSha, path + '.treeSha')
  if (o.ref !== undefined) out.ref = normalizeContextRefName(o.ref, path + '.ref')
  if (o.repository !== undefined) out.repository = ownerRepo(o.repository, path + '.repository')
  if (o.status !== undefined) {
    requireValue(typeof o.status === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(o.status), path + '.status')
    out.status = o.status
  }
  if (o.ok !== undefined) {
    requireValue(typeof o.ok === 'boolean', path + '.ok')
    out.ok = o.ok
  }
  if (o.success !== undefined) {
    requireValue(typeof o.success === 'boolean', path + '.success')
    out.success = o.success
  }
  if (o.receiptId !== undefined) out.receiptId = textSmall(o.receiptId, 200, path + '.receiptId')
  if (o.handoffId !== undefined) out.handoffId = textSmall(o.handoffId, 200, path + '.handoffId')
  if (o.pushedAt !== undefined) {
    requireValue(typeof o.pushedAt === 'string' && o.pushedAt.length <= 64 && !Number.isNaN(Date.parse(o.pushedAt)), path + '.pushedAt')
    out.pushedAt = o.pushedAt
  }
  return out
}

export const parseExchangeContextPreviewRequest = (x: unknown): Result<ExchangeContextPreviewRequest> => parse(() => {
  const allowed = [
    'projectId', 'versionId', 'repoId', 'ref', 'repository', 'taskKey', 'phase', 'taskId',
    'commit', 'pushReceipt', 'source', 'historyMode', 'revision', 'requestId', 'lang', 'handoffMode',
  ]
  const o = object(x, '$')
  for (const k of Object.keys(o)) requireValue(allowed.includes(k), k)

  const projectId = id(o.projectId, 'projectId'), versionId = id(o.versionId, 'versionId')
  const ref = o.ref === undefined ? 'main' : normalizeContextRefName(o.ref, 'ref')
  const out: ExchangeContextPreviewRequest = {
    projectId, versionId, ref, source: 'manual', historyMode: false, revision: 0,
    requestId: '', lang: 'zh-CN', handoffMode: 'execute',
  }
  if (o.repoId !== undefined) out.repoId = id(o.repoId, 'repoId')
  if (o.repository !== undefined) out.repository = ownerRepo(o.repository, 'repository')

  if (o.taskKey !== undefined) {
    out.taskKey = taskKeyOf(o.taskKey, String(projectId), String(versionId), 'taskKey')
  } else if (o.phase !== undefined || o.taskId !== undefined) {
    requireValue(o.phase !== undefined && o.taskId !== undefined, 'taskKey')
    out.taskKey = taskKeyOf({projectId, versionId, phase: o.phase, taskId: o.taskId}, String(projectId), String(versionId), 'taskKey')
  }
  if (o.phase !== undefined && out.taskKey !== undefined) requireValue(o.phase === out.taskKey.phase, 'phase')
  if (o.taskId !== undefined && out.taskKey !== undefined) requireValue(o.taskId === out.taskKey.taskId, 'taskId')

  if (o.commit !== undefined) out.commit = hexSha(o.commit, 'commit')
  if (o.pushReceipt !== undefined) out.pushReceipt = pushReceiptOf(o.pushReceipt, 'pushReceipt')

  const derivedSource: ExchangeContextSource = out.pushReceipt !== undefined ? 'push-receipt' : 'manual'
  if (o.source !== undefined) {
    const s = choose(o.source, EXCHANGE_CONTEXT_SOURCES, 'source')
    requireValue(s === derivedSource, 'source')
    out.source = s
  } else out.source = derivedSource

  if (o.historyMode !== undefined) {
    requireValue(typeof o.historyMode === 'boolean', 'historyMode')
    out.historyMode = o.historyMode
  }
  if (o.revision !== undefined) {
    requireValue(typeof o.revision === 'number' && Number.isSafeInteger(o.revision) && o.revision >= 0, 'revision')
    out.revision = o.revision
  }
  out.requestId = textSmall(o.requestId, 200, 'requestId')
  if (o.lang !== undefined) out.lang = choose(o.lang, EXCHANGE_CONTEXT_LANGUAGES, 'lang')
  if (o.handoffMode !== undefined) out.handoffMode = choose(o.handoffMode, ['execute', 'review'] as const, 'handoffMode')
  return out
})

const QUERY_KEYS = ['projectId', 'versionId', 'repoId', 'ref', 'previewId', 'exportId', 'handoffId']

function queryCommon(x: unknown, allowRequestId: boolean): ExchangeContextVerifyRequest {
  const o = object(x, '$')
  const allowed = allowRequestId ? [...QUERY_KEYS, 'requestId'] : QUERY_KEYS
  for (const k of Object.keys(o)) requireValue(allowed.includes(k), k)
  const out: ExchangeContextVerifyRequest = {projectId: id(o.projectId, 'projectId'), versionId: id(o.versionId, 'versionId')}
  if (o.repoId !== undefined) out.repoId = id(o.repoId, 'repoId')
  if (o.ref !== undefined) out.ref = normalizeContextRefName(o.ref, 'ref')
  if (o.previewId !== undefined) out.previewId = shortHandle(o.previewId, 128, 'previewId')
  if (o.exportId !== undefined) out.exportId = shortHandle(o.exportId, 128, 'exportId')
  if (o.handoffId !== undefined) out.handoffId = shortHandle(o.handoffId, 128, 'handoffId')
  requireValue(out.previewId !== undefined || out.exportId !== undefined || out.handoffId !== undefined, 'previewId')
  if (out.previewId !== undefined && out.exportId !== undefined) requireValue(out.previewId === out.exportId, 'previewId')
  if (allowRequestId && o.requestId !== undefined) out.requestId = textSmall(o.requestId, 200, 'requestId')
  return out
}

export const parseExchangeContextQuery = (x: unknown): Result<ExchangeContextQueryRequest> => parse(() => queryCommon(x, false))
export const parseExchangeContextVerifyRequest = (x: unknown): Result<ExchangeContextVerifyRequest> => parse(() => queryCommon(x, true))
