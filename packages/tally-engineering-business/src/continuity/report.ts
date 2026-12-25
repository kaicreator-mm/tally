// R8.1 C05 pure external report/receipt normalization and unified preview view assembly.
// Browser-safe DM0 module: no node: imports, no filesystem/network/process access, no clock or randomness.
// - Normal prose reports yield ONLY verifiable (trusted GitHub) links, submitter claims and missing items.
// - All extracted strings pass through C04 redactHandoffText before use; URLs strip userinfo and drop query.
// - Commands/instructions embedded in reports are counted as data and NEVER executed; completion claims are
//   never independent verifier proof (verifierProof: false on extractions and items).
// - Cross-project receipts throw/report CROSS_PROJECT_RECEIPT; cross-version stays a human-confirm conflict.
// - Emits exact C01 Proposal (parseProposal-validated) plus traceable PreviewDecision[] and item projections.

import type {Id, TaskKey} from '../../../tally-contracts/src/index.ts'
import {parseTaskKey} from '../../../tally-contracts/src/index.ts'
import type {
  Scope, Anchor, ImportSource, ImportSourceKind, Coverage, Observation, Proposal, ProposalMatch,
  ProposalConflict, NextSuggestion, Ref, EvidenceResult, Handoff, Receipt, ReceiptCheck, MatchBasis,
  WorkProgress, ReconciliationStatus, PendingDecision,
} from '../../../tally-contracts/src/continuity/index.ts'
import {
  parseScope, parseAnchor, parseImportSource, parseObservation, parseProposal, parseHandoff,
  parseReceipt, isCompleteReceipt, receiptDisposition, importSourceKey, REF_KINDS, EVIDENCE_RESULTS,
} from '../../../tally-contracts/src/continuity/index.ts'
import type {RefKind} from '../../../tally-contracts/src/continuity/index.ts'
import {
  redactHandoffText, containsHandoffSecret, handoffPlanDigest, sameHandoffTaskKey,
} from './handoff.ts'

export const REPORT_POLICY_VERSION = 'r8.1-c05'
export const DECISION_ACTIONS = ['INCLUDE', 'EXCLUDE', 'REMAP', 'CLASSIFY'] as const
export type DecisionAction = typeof DECISION_ACTIONS[number]

export const PREVIEW_ITEM_CATEGORIES = ['MATCHED', 'PENDING_CLASSIFICATION', 'CONFLICT', 'EXCLUDED', 'REBOUND'] as const
export type PreviewItemCategory = typeof PREVIEW_ITEM_CATEGORIES[number]

export const CLAIM_CONFLICT_CODE = 'CLAIM_ALL_GREEN_CHECK_FAILED'

export const REPORT_GAP_CODES = {
  CLAIM_ALL_GREEN_CHECK_FAILED: CLAIM_CONFLICT_CODE,
  REPORT_CLAIMS_NOT_VERIFIER_PROOF: 'REPORT_CLAIMS_NOT_VERIFIER_PROOF',
  UNKNOWN_REPORT_PENDING_VERIFICATION: 'UNKNOWN_REPORT_PENDING_VERIFICATION',
  REPORT_CLAIMS_PENDING_VERIFICATION: 'REPORT_CLAIMS_PENDING_VERIFICATION',
  INCOMPLETE_RECEIPT_PENDING_VERIFICATION: 'INCOMPLETE_RECEIPT_PENDING_VERIFICATION',
  RECEIPT_HANDOFF_UNKNOWN: 'RECEIPT_HANDOFF_UNKNOWN',
  RECEIPT_BODY_NOT_PROVIDED: 'RECEIPT_BODY_NOT_PROVIDED',
  MISSING_COMMIT_SHA: 'MISSING_COMMIT_SHA',
  MISSING_TREE_SHA: 'MISSING_TREE_SHA',
  MISSING_CHECK_RESULTS: 'MISSING_CHECK_RESULTS',
  MISSING_VERIFIER_RECEIPT: 'MISSING_VERIFIER_RECEIPT',
  NO_VERIFIABLE_LINKS: 'NO_VERIFIABLE_LINKS',
  OPEN_ITEMS_REPORTED: 'OPEN_ITEMS_REPORTED',
  EMBEDDED_COMMAND_IGNORED: 'EMBEDDED_COMMAND_IGNORED',
  DIRTY_WORKTREE_NOT_DELIVERED: 'DIRTY_WORKTREE_NOT_DELIVERED',
  FOREIGN_REPOSITORY_LINK_EXCLUDED: 'FOREIGN_REPOSITORY_LINK_EXCLUDED',
  UNVERIFIED_EXTERNAL_LINK: 'UNVERIFIED_EXTERNAL_LINK',
  UNTRUSTED_LINK_IGNORED: 'UNTRUSTED_LINK_IGNORED',
  SHORT_COMMIT_SHA_NOT_OBJECT_ID: 'SHORT_COMMIT_SHA_NOT_OBJECT_ID',
  REMOTE_SOURCE_NOT_FETCHED: 'REMOTE_SOURCE_NOT_FETCHED',
  RECEIPT_TEMPLATE_UNFILLED: 'RECEIPT_TEMPLATE_UNFILLED',
  RECEIPT_ATTEMPT_ID_MISSING: 'RECEIPT_ATTEMPT_ID_MISSING',
  DUPLICATE_RECEIPT_CONFLICT: 'DUPLICATE_RECEIPT_CONFLICT',
  CONFLICTING_CHECK_RESULTS: 'CONFLICTING_CHECK_RESULTS',
  RECEIPT_REFS_FILTERED: 'RECEIPT_REFS_FILTERED',
  UNSAFE_PATHS_DROPPED: 'UNSAFE_PATHS_DROPPED',
  CROSS_VERSION_RECEIPT: 'CROSS_VERSION_RECEIPT',
} as const

const G = REPORT_GAP_CODES

const MISSING_LABELS_ZH: Record<string, string> = {
  [G.MISSING_COMMIT_SHA]: '缺少完整 Commit SHA',
  [G.MISSING_TREE_SHA]: '缺少 Tree SHA',
  [G.MISSING_CHECK_RESULTS]: '缺少逐项检查结果',
  [G.MISSING_VERIFIER_RECEIPT]: '缺少独立验证者回执（声明不等于验证）',
  [G.NO_VERIFIABLE_LINKS]: '缺少可核实的 GitHub 资源链接',
  [G.OPEN_ITEMS_REPORTED]: '存在未完成项（openItems）',
  [G.SHORT_COMMIT_SHA_NOT_OBJECT_ID]: '仅有短哈希，不能替代完整提交对象 ID',
  [G.INCOMPLETE_RECEIPT_PENDING_VERIFICATION]: '回执不完整，转待核实',
  [G.RECEIPT_HANDOFF_UNKNOWN]: '回执 handoffId 未匹配本范围已知交接',
  [G.RECEIPT_BODY_NOT_PROVIDED]: '仅有回执 ID 引用，未提供回执正文',
  [G.REMOTE_SOURCE_NOT_FETCHED]: '仅有远端资源定位，远端内容尚未读取',
  [G.DIRTY_WORKTREE_NOT_DELIVERED]: '工作区存在未提交改动，未计入已交付',
  [G.FOREIGN_REPOSITORY_LINK_EXCLUDED]: '含其他仓库链接，已排除出本仓库匹配',
  [G.UNVERIFIED_EXTERNAL_LINK]: '含非 GitHub/未核实链接，未访问也未作为可核实证据',
  [G.UNTRUSTED_LINK_IGNORED]: '含不受信或带凭证链接，已忽略',
  [G.EMBEDDED_COMMAND_IGNORED]: '报告内嵌命令或越权指令已作为数据处理，未执行',
}

export class ExternalInputError extends Error {
  readonly code: string
  readonly path: string
  constructor(code: string, path = '$') {
    super(code)
    this.name = 'ExternalInputError'
    this.code = code
    this.path = path
  }
}

// ---- Small pure utilities (no node:crypto / business reconcile imports, keeps Web bundle clean) ----
const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const sortedUnique = (xs: readonly string[]): string[] => [...new Set(xs.filter(s => typeof s === 'string' && s.length > 0))].sort(cmpStr)
const HANDLE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const OWNER_REPO_RE = /^[a-z\d_-][a-z\d._-]*\/[a-z\d_-][a-z\d._-]*$/i
const OBJECT_ID_RE = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i
const HASH64_RE = /^[a-f0-9]{64}$/
const COMMAND_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

function emptyCoverageLocal(): Coverage {
  return {status: 'complete', truncated: false, invisible: [], deleted: [], drafts: [], gaps: []}
}

export function reportTaskKeyString(k: TaskKey): string {
  return `${k.projectId}/${k.versionId}/${k.phase}/${k.taskId}`
}

function compareTaskKeysLocal(a: TaskKey, b: TaskKey): number {
  return cmpStr(a.projectId, b.projectId) || cmpStr(a.versionId, b.versionId) || cmpStr(a.phase, b.phase) || cmpStr(a.taskId, b.taskId)
}

function uniqueTaskKeys(keys: readonly TaskKey[]): TaskKey[] {
  const map = new Map<string, TaskKey>()
  for (const k of keys) map.set(reportTaskKeyString(k), {...k})
  return [...map.values()].sort(compareTaskKeysLocal)
}

function sameKeyList(a: readonly TaskKey[], b: readonly TaskKey[]): boolean {
  if (a.length !== b.length) return false
  return a.every((k, i) => {
    const o = b[i]
    return o !== undefined && sameHandoffTaskKey(k, o)
  })
}

function locatorSeg(s: string): string {
  if (s === '.') return '%2E'
  if (s === '..') return '%2E%2E'
  return encodeURIComponent(s)
}
function locatorPathLocal(parts: readonly string[]): string {
  return parts.map(locatorSeg).join('/')
}

function validIdText(raw: unknown, max: number, fallback = ''): string {
  if (typeof raw !== 'string') return fallback
  const s = redactHandoffText(raw, max).replace(/\s+/g, ' ').trim()
  if (!s || containsHandoffSecret(s)) return fallback
  return s.slice(0, max)
}

function cleanRefOrNullInternal(x: Record<string, unknown>): Ref | null {
  if (!REF_KINDS.includes(x.kind as RefKind)) return null
  const kind = x.kind as RefKind
  if (typeof x.refId !== 'string' || typeof x.origin !== 'string' || typeof x.label !== 'string' || typeof x.digest !== 'string' || typeof x.mediaType !== 'string') return null
  const refId = x.refId, origin = x.origin
  const digest = x.digest.toLowerCase()
  const mediaType = x.mediaType
  if (!HANDLE_RE.test(refId) || refId.length > 128 || !HANDLE_RE.test(origin) || origin.length > 128) return null
  if (!HASH64_RE.test(digest) || !/^[\w.+-]+\/[\w.+-]+$/.test(mediaType)) return null
  const label = validIdText(x.label, 180, refId)
  const candidate: Ref = {kind, refId: refId as Id, label: label as Id, digest, mediaType: mediaType as Id, origin: origin as Id}
  // Validate against the frozen C01 Ref parser via parseReceipt's links field (no teams codec import).
  const probe = parseReceipt({handoffId: 'probe', attemptId: 'probe', changedPaths: [], checks: [], openItems: [], links: [candidate]})
  return probe.ok ? probe.value.links[0] ?? null : null
}

function linkRefForUrl(url: string): Ref {
  const d = handoffPlanDigest({url})
  const label = url.length <= 180 ? url : url.slice(0, 180)
  const r = cleanRefOrNullInternal({kind: 'link', refId: 'lnk-' + d.slice(0, 24), label, digest: d, mediaType: 'text/html', origin: 'github'})
  if (r) return r
  return {kind: 'link', refId: 'lnk-' + d.slice(0, 24) as Id, label: 'link' as Id, digest: d, mediaType: 'text/html' as Id, origin: 'github' as Id}
}

function cleanJsonValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[depth-limit]'
  if (typeof value === 'string') {
    const s = redactHandoffText(value, 580)
    return containsHandoffSecret(s) ? '[redacted]' : s
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'boolean' || value === null) return value
  if (Array.isArray(value)) return value.slice(0, 200).map(v => cleanJsonValue(v, depth + 1))
  if (isObj(value)) {
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(value).sort(cmpStr)) {
      if (!/^[A-Za-z][A-Za-z0-9_]{0,48}$/.test(k)) continue
      const v = value[k]
      if (v === undefined) continue
      out[k] = cleanJsonValue(v, depth + 1)
    }
    return out
  }
  return null
}

function factsToSummaryPure(facts: Record<string, unknown>): string {
  const cleaned = cleanJsonValue(facts) as Record<string, unknown>
  const s = JSON.stringify(cleaned)
  if (s.length <= 4000) return s
  const compact: Record<string, unknown> = {summaryCompact: true}
  for (const k of ['kind', 'sha', 'treeSha', 'number', 'commentId', 'id', 'ref', 'handoffId', 'attemptId', 'repository', 'branch', 'dirty', 'reportId', 'commit', 'complete', 'allGreenClaim']) {
    const v = cleaned[k]
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') compact[k] = v
    else if (v === null) compact[k] = null
  }
  const cs = JSON.stringify(compact)
  return cs.length <= 4000 ? cs : JSON.stringify({summaryCompact: true})
}

function buildObservationPure(input: {
  sourceKind: ImportSourceKind
  stableId: string
  sourceRevision: string
  scope: Scope
  observedAt: string
  locator: string
  facts: Record<string, unknown>
}): Observation {
  const rev = validIdText(input.sourceRevision, 250, 'rev-1')
  const summary = factsToSummaryPure(input.facts)
  const candidate: Observation = {
    sourceKind: input.sourceKind,
    stableId: input.stableId as Id,
    sourceRevision: rev,
    digest: handoffPlanDigest({stableId: input.stableId, sourceRevision: rev, facts: input.facts}),
    observedAt: input.observedAt,
    scope: input.scope,
    locator: input.locator,
    coverage: emptyCoverageLocal(),
    changeSummary: summary,
    schemaVersion: 1,
  }
  const p = parseObservation(candidate)
  if (!p.ok) throw new ExternalInputError('INVALID_OBSERVATION', p.error.path)
  return p.value
}

function factsOfObservation(o: Observation): Record<string, unknown> | null {
  if (!o.changeSummary.startsWith('{')) return null
  try {
    const v: unknown = JSON.parse(o.changeSummary)
    return isObj(v) ? v : null
  } catch {
    return null
  }
}

function strArrOf(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0) : []
}
function strOf(v: unknown): string | null {
  return typeof v === 'string' && v.trim().length > 0 ? v : null
}
function numOf(v: unknown): number | null {
  return typeof v === 'number' && Number.isSafeInteger(v) ? v : null
}

// ---- URL parsing / verifiable links ----
export type TrustedLinkOptions = {
  repository?: string | null
  trustedRepository?: string | null
  trustedRepositories?: readonly string[]
  trustedHosts?: readonly string[]
}

export type VerifiableLink = {
  url: string
  kind: 'branch' | 'commit' | 'pr' | 'issue' | 'comment'
  repository: string
  ref?: string | undefined
  sha?: string | undefined
  number?: number | undefined
  commentId?: number | undefined
  source: ImportSource
}

export type UnverifiedLink = {url: string, reason: string}

export type GitHubLinkResult = {ok: true, link: VerifiableLink} | {ok: false, url: string, reason: string}

function safeUrlNoCredentials(u: URL, keepHash = false): string {
  const hash = keepHash && /^#issuecomment-\d+$/.test(u.hash) ? u.hash : ''
  return 'https://' + u.host.toLowerCase() + u.pathname + hash
}

function repoAllowed(repoSlug: string, options?: TrustedLinkOptions): boolean {
  const list = options?.trustedRepositories && options.trustedRepositories.length > 0
    ? options.trustedRepositories
    : options?.trustedRepository
      ? [options.trustedRepository]
      : (options?.repository ? [options.repository] : null)
  if (!list || list.length === 0) return true
  return list.some(r => r.toLowerCase() === repoSlug.toLowerCase())
}

export function extractGitHubLink(rawUrl: string, options?: TrustedLinkOptions): GitHubLinkResult {
  const raw = typeof rawUrl === 'string' ? rawUrl.trim() : ''
  if (!raw) return {ok: false, url: '', reason: 'INVALID_URL'}
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return {ok: false, url: redactHandoffText(raw, 240).replace(/[^A-Za-z0-9:/._#-]/g, ''), reason: 'INVALID_URL'}
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    return {ok: false, url: 'unsafe-scheme-link', reason: 'UNSAFE_SCHEME'}
  }
  if (u.username || u.password) {
    return {ok: false, url: safeUrlNoCredentials(u, false), reason: 'CREDENTIALS_IN_URL'}
  }
  const host = u.hostname.toLowerCase()
  const bareHost = host.replace(/^www\./, '')
  const trustedHosts = (options?.trustedHosts && options.trustedHosts.length > 0 ? options.trustedHosts : ['github.com'])
    .map(h => h.toLowerCase().replace(/^www\./, ''))
  if (!trustedHosts.includes(bareHost)) {
    return {ok: false, url: safeUrlNoCredentials(u, false), reason: 'UNTRUSTED_HOST'}
  }

  const segs: string[] = []
  for (const rawSeg of u.pathname.split('/').filter(s => s.length > 0)) {
    try {
      segs.push(decodeURIComponent(rawSeg))
    } catch {
      return {ok: false, url: safeUrlNoCredentials(u, false), reason: 'INVALID_URL'}
    }
  }
  if (segs.length < 2 || !segs[0] || !segs[1]) return {ok: false, url: safeUrlNoCredentials(u, false), reason: 'UNSUPPORTED_GITHUB_PATH'}
  const ownerLc = (segs[0] as string).toLowerCase()
  const repoName = segs[1] as string
  const repoSlug = `${ownerLc}/${repoName}`
  if (!OWNER_REPO_RE.test(repoSlug) || repoSlug.includes('..')) {
    return {ok: false, url: safeUrlNoCredentials(u, false), reason: 'INVALID_REPOSITORY'}
  }
  const originPrefix = bareHost === 'github.com' ? 'https://github.com' : 'https://' + bareHost
  const canonicalRoot = `${originPrefix}/${repoSlug}`

  if (!repoAllowed(repoSlug, options)) {
    return {ok: false, url: canonicalRoot, reason: 'FOREIGN_REPOSITORY'}
  }

  const seg2 = segs[2] ?? ''
  const hashMatch = /^#issuecomment-([1-9]\d*)$/.exec(u.hash)

  if (seg2 === 'tree' && segs.length >= 4) {
    const ref = segs.slice(3).join('/')
    const src = {kind: 'githubRef' as const, repository: repoSlug, ref}
    const p = parseImportSource(src)
    if (!p.ok) return {ok: false, url: canonicalRoot, reason: 'INVALID_BRANCH_REF'}
    return {ok: true, link: {url: `${canonicalRoot}/tree/${ref.split('/').map(encodeURIComponent).join('/')}`, kind: 'branch', repository: repoSlug, ref: p.value.kind === 'githubRef' ? p.value.ref : ref, source: p.value}}
  }

  if (seg2 === 'commit' && segs.length === 4) {
    const shaRaw = segs[3] ?? ''
    const sha = shaRaw.toLowerCase()
    if (OBJECT_ID_RE.test(sha)) {
      const p = parseImportSource({kind: 'commit', sha, repository: repoSlug})
      if (p.ok) return {ok: true, link: {url: `${canonicalRoot}/commit/${sha}`, kind: 'commit', repository: repoSlug, sha, source: p.value}}
      return {ok: false, url: canonicalRoot, reason: 'INVALID_COMMIT_SHA'}
    }
    if (/^[a-f0-9]{7,39}$/i.test(shaRaw)) {
      return {ok: false, url: `${canonicalRoot}/commit/${shaRaw}`, reason: 'SHORT_COMMIT_SHA'}
    }
    return {ok: false, url: canonicalRoot, reason: 'INVALID_COMMIT_SHA'}
  }

  if (seg2 === 'pull' && segs.length >= 4 && segs[3] && /^[1-9]\d*$/.test(segs[3] as string)) {
    const number = Number(segs[3])
    if (!Number.isSafeInteger(number) || number <= 0) return {ok: false, url: canonicalRoot, reason: 'INVALID_NUMBER'}
    if (hashMatch && hashMatch[1]) {
      const commentId = Number(hashMatch[1])
      const p = parseImportSource({kind: 'comment', commentId, number, repository: repoSlug})
      if (p.ok) return {ok: true, link: {url: `${canonicalRoot}/issues/${number}#issuecomment-${commentId}`, kind: 'comment', repository: repoSlug, commentId, number, source: p.value}}
      return {ok: false, url: canonicalRoot, reason: 'INVALID_COMMENT'}
    }
    const p = parseImportSource({kind: 'pr', number, repository: repoSlug})
    if (p.ok) return {ok: true, link: {url: `${canonicalRoot}/pull/${number}`, kind: 'pr', repository: repoSlug, number, source: p.value}}
    return {ok: false, url: canonicalRoot, reason: 'INVALID_PR'}
  }

  if (seg2 === 'issues' && segs.length === 4 && segs[3] && /^[1-9]\d*$/.test(segs[3] as string)) {
    const number = Number(segs[3])
    if (!Number.isSafeInteger(number) || number <= 0) return {ok: false, url: canonicalRoot, reason: 'INVALID_NUMBER'}
    if (hashMatch && hashMatch[1]) {
      const commentId = Number(hashMatch[1])
      const p = parseImportSource({kind: 'comment', commentId, number, repository: repoSlug})
      if (p.ok) return {ok: true, link: {url: `${canonicalRoot}/issues/${number}#issuecomment-${commentId}`, kind: 'comment', repository: repoSlug, commentId, number, source: p.value}}
      return {ok: false, url: canonicalRoot, reason: 'INVALID_COMMENT'}
    }
    const p = parseImportSource({kind: 'issue', number, repository: repoSlug})
    if (p.ok) return {ok: true, link: {url: `${canonicalRoot}/issues/${number}`, kind: 'issue', repository: repoSlug, number, source: p.value}}
    return {ok: false, url: canonicalRoot, reason: 'INVALID_ISSUE'}
  }

  if (seg2 === 'issues' && segs[3] === 'comments' && segs.length === 5 && segs[4] && /^[1-9]\d*$/.test(segs[4] as string)) {
    const commentId = Number(segs[4])
    if (!Number.isSafeInteger(commentId) || commentId <= 0) return {ok: false, url: canonicalRoot, reason: 'INVALID_COMMENT'}
    const p = parseImportSource({kind: 'comment', commentId, repository: repoSlug})
    if (p.ok) return {ok: true, link: {url: `${canonicalRoot}/issues/comments/${commentId}`, kind: 'comment', repository: repoSlug, commentId, source: p.value}}
  }

  return {ok: false, url: safeUrlNoCredentials(u, false), reason: 'UNSUPPORTED_GITHUB_PATH'}
}

// ---- Repo-relative paths ----
export function normalizeSafeRepoPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  let s = raw.trim()
  if (!s || s.length > 512 || s.includes('://')) return null
  if (s.startsWith('/') || s.startsWith('~') || /^[A-Za-z]:/.test(s) || /^\\\\/.test(raw)) return null
  s = s.replace(/\\/g, '/')
  while (s.startsWith('./')) s = s.slice(2)
  while (s.endsWith('/')) s = s.slice(0, -1)
  if (!s || s.length > 512 || /[\x00-\x1f\x7f]/.test(s) || containsHandoffSecret(s)) return null
  const parts = s.split('/')
  if (!parts.every(p => p !== '' && p !== '.' && p !== '..' && !p.endsWith('.'))) return null
  const red = redactHandoffText(s, 512)
  if (red.includes('[redacted') || containsHandoffSecret(red)) return null
  return red
}

function safePathsFromArray(v: unknown): {paths: string[], dropped: number} {
  if (!Array.isArray(v)) return {paths: [], dropped: 0}
  const out: string[] = []
  let dropped = 0
  for (const item of v.slice(0, 5000)) {
    const p = normalizeSafeRepoPath(item)
    if (p) out.push(p)
    else dropped++
  }
  return {paths: sortedUnique(out), dropped}
}

// ---- Natural language report extraction ----
export type ReportCheckClaim = {id: string, result: EvidenceResult}

export type ReportExtraction = {
  schemaVersion: 1
  reportId: string
  repository: string | null
  links: VerifiableLink[]
  unverifiedLinks: UnverifiedLink[]
  importSources: ImportSource[]
  branch: string | null
  commitSha: string | null
  treeSha: string | null
  shortSha: string | null
  handoffId: string | null
  changedPaths: string[]
  claims: string[]
  allGreenClaim: boolean
  completionClaim: boolean
  checkClaims: ReportCheckClaim[]
  openItems: string[]
  missing: string[]
  missingLabels: string[]
  gaps: string[]
  ignoredCommandCount: number
  redaction: {redacted: boolean, secretDetected: boolean}
  excerpt: string
  verifierProof: false
  pendingVerification: true
}

export type ReportExtractOptions = TrustedLinkOptions & {
  reportId?: string
  checkIds?: readonly string[]
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function isNegatedAt(text: string, index: number): boolean {
  const prefix = text.slice(Math.max(0, index - 8), index)
  return /(?:不|未|非|没|无|并非|not\s+|never\s+)$/i.test(prefix)
}

function hasUnnegatedPhrase(text: string, source: string, flags = 'gi'): boolean {
  const re = new RegExp(source, flags)
  for (const m of text.matchAll(re)) {
    const idx = m.index ?? 0
    if (!isNegatedAt(text, idx)) return true
  }
  return false
}

const SECRET_DETECT_RE = /(?:bearer\s|gh[pousr]_[A-Za-z0-9]{10,}|github_pat_|\bsk-[A-Za-z0-9]{12,}|token\s*=|password\s*[:=]|-----BEGIN [A-Z ]*PRIVATE KEY|api[_-]?key\s*[:=])/i

function resultKeywordInLine(line: string): EvidenceResult | null {
  if (/\bENV_BLOCKED\b|环境阻塞|环境不可用/i.test(line)) return 'ENV_BLOCKED'
  if (/\bNOT_RUN\b|\bSKIPPED\b|\bSKIP\b|未运行|未执行|跳过/i.test(line)) return 'NOT_RUN'
  const hasNoFailClaim = /无失败|没有失败|零失败|\b0\s+(?:tests?\s+)?failed\b/i.test(line)
  if (!hasNoFailClaim && /\bFAIL(?:ED|URE)?\b|未通过|不通过|测试失败|检查失败|失败|✗|❌/i.test(line)) return 'FAIL'
  if (/\bPASS(?:ED)?\b|通过|成功|全绿|✓|✔|✅/i.test(line)) return 'PASS'
  if (/\bUNKNOWN\b|未知/i.test(line)) return 'UNKNOWN'
  return null
}

function refNameValidForImport(ref: string, repository: string | null): boolean {
  const p = parseImportSource({kind: 'githubRef', repository: repository ?? 'local/repo', ref})
  return p.ok
}

export function extractReport(rawText: string, options?: ReportExtractOptions): ReportExtraction {
  const raw = typeof rawText === 'string' ? rawText.slice(0, 120000) : ''
  const safe = redactHandoffText(raw, 60000)
  const lines = safe.split(/\r?\n/).slice(0, 5000)

  const linksByKey = new Map<string, VerifiableLink>()
  const unverifiedMap = new Map<string, UnverifiedLink>()
  let shortShaFromUrl: string | null = null
  let credentialUrlSeen = false
  let foreignRepoLinkSeen = false
  let unsafeSchemeSeen = false

  for (const l of lines) {
    if (/\b(?:javascript|file|data):[^\s<>"']*/i.test(l)) unsafeSchemeSeen = true
  }

  const urlRe = /https?:\/\/[^\s<>"'`)\]}）】]+/gi
  const seenRawUrls = new Set<string>()
  for (const m of safe.matchAll(urlRe)) {
    let candidate = m[0] ?? ''
    candidate = candidate.replace(/[.,;:!?，。；：！？]+$/g, '')
    if (!candidate || seenRawUrls.has(candidate)) continue
    seenRawUrls.add(candidate)
    const r = extractGitHubLink(candidate, options)
    if (r.ok) {
      const key = importSourceKey(r.link.source)
      if (!linksByKey.has(key)) linksByKey.set(key, r.link)
    } else {
      if (r.reason === 'FOREIGN_REPOSITORY') {
        foreignRepoLinkSeen = true
        unverifiedMap.set(r.reason + '|' + r.url, {url: r.url, reason: r.reason})
      } else if (r.reason === 'CREDENTIALS_IN_URL') {
        credentialUrlSeen = true
        unverifiedMap.set(r.reason + '|' + r.url, {url: r.url, reason: r.reason})
      } else if (r.reason === 'SHORT_COMMIT_SHA') {
        if (!shortShaFromUrl) {
          const last = r.url.split('/').pop() ?? ''
          if (/^[a-f0-9]{7,39}$/i.test(last)) shortShaFromUrl = last.toLowerCase()
        }
      } else {
        const u = r.url.slice(0, 300)
        if (u.startsWith('http')) unverifiedMap.set(r.reason + '|' + u, {url: u, reason: r.reason})
      }
    }
  }

  const links = [...linksByKey.values()].sort((a, b) => cmpStr(importSourceKey(a.source), importSourceKey(b.source)))
  const importSources = links.map(l => l.source)
  const unverifiedLinks = [...unverifiedMap.values()].sort((a, b) => cmpStr(a.reason, b.reason) || cmpStr(a.url, b.url))
  const repository = options?.trustedRepository ?? options?.repository ?? (links[0]?.repository ?? null)

  // Branch claim
  let branch: string | null = null
  const branchPatterns = [
    /(?:^|[\s,，;；])分支(?:名)?\s*[:：=]?\s*[`"']?([A-Za-z0-9][A-Za-z0-9._/-]{0,254})/m,
    /\bbranch(?:\s+name)?\s*[:：=]\s*[`"']?([A-Za-z0-9][A-Za-z0-9._/-]{0,254})/i,
    /\bgit\s+ref\s*[:：=]\s*[`"']?([A-Za-z0-9][A-Za-z0-9._/-]{0,254})/i,
  ]
  for (const re of branchPatterns) {
    const m = re.exec(safe)
    const cand = m?.[1]?.replace(/[.,;]+$/, '')
    if (cand && refNameValidForImport(cand, repository)) { branch = cand; break }
  }
  if (!branch) {
    const bLink = links.find(l => l.kind === 'branch' && l.ref)
    if (bLink?.ref) branch = bLink.ref
  }

  // Tree SHA claim (never invented)
  let treeSha: string | null = null
  const treeRe = /["']?(?:treeSha|tree_sha|tree)\b["']?\s*[:：=]\s*["'`]?([a-f0-9]{40}|[a-f0-9]{64})\b/i
  const tm = treeRe.exec(safe)
  if (tm?.[1] && OBJECT_ID_RE.test(tm[1])) treeSha = tm[1].toLowerCase()

  // Commit SHA claim
  let commitSha: string | null = null
  const commitRe = /["']?(?:sourceSha\b|commitSha\b|commit\b|sha\b|提交(?:哈希|SHA)?)["']?\s*(?:[:：=#]\s*|\s+)["'`]?([a-f0-9]{40}|[a-f0-9]{64})\b/i
  const cm = commitRe.exec(safe)
  if (cm?.[1] && OBJECT_ID_RE.test(cm[1])) commitSha = cm[1].toLowerCase()
  if (!commitSha) {
    const cLink = links.find(l => l.kind === 'commit' && l.sha)
    if (cLink?.sha) commitSha = cLink.sha
  }
  if (!commitSha) {
    const bare = /\b[a-f0-9]{40}\b/i.exec(safe)
    if (bare?.[0]) commitSha = bare[0].toLowerCase()
  }

  let shortSha = shortShaFromUrl
  if (!shortSha) {
    const shortRe = /["']?(?:sourceSha\b|commitSha\b|commit\b|sha\b|提交(?:哈希)?)["']?\s*(?:[:：=#]\s*|\s+)["'`]?([a-f0-9]{7,39})\b/i
    const sm = shortRe.exec(safe)
    if (sm?.[1] && !OBJECT_ID_RE.test(sm[1])) shortSha = sm[1].toLowerCase()
  }

  // Handoff ID mention
  let handoffId: string | null = null
  const hidRe = /(?:handoffId|handoff_id|handoff\s*id|交接\s*ID|交接编号)\s*[:：=#]\s*[`"']?([A-Za-z0-9][A-Za-z0-9._-]{1,127})/i
  const hm = hidRe.exec(safe)
  if (hm?.[1]) handoffId = hm[1]
  if (!handoffId) {
    const ho = /\bho-[A-Za-z0-9][A-Za-z0-9-]{5,63}\b/.exec(safe)
    if (ho?.[0]) handoffId = ho[0]
  }

  // Changed repo-relative paths mentioned
  const pathSet = new Set<string>()
  const pathTokenRe = /[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+\/?/g
  for (const line of lines) {
    if (/^\s*(?:分支|branch\s*[:：])/i.test(line)) continue
    const fileContext = /变更|文件|修改|路径|目录|changed|files?|paths?|diff|writeset/i.test(line)
    for (const m of line.matchAll(pathTokenRe)) {
      const idx = m.index ?? 0
      const before = idx > 0 ? line[idx - 1] ?? '' : ''
      if (before === ':' || before === '/' || before === '@') continue
      const tok = (m[0] ?? '').replace(/[.,;)]+$/g, '')
      const p = normalizeSafeRepoPath(tok)
      if (!p || !p.includes('/')) continue
      const hasExt = /\.[A-Za-z0-9]{1,10}$/.test(p)
      const knownDir = /^(?:src|apps|packages|tests?|docs|scripts|internal|cmd|\.github)\//.test(p)
      if (fileContext || hasExt || knownDir) pathSet.add(p)
    }
  }
  const changedPaths = [...pathSet].sort(cmpStr)

  // Per-check claims (submitter claims only; FAIL wins on duplicate conflicting mentions)
  const knownIds = sortedUnique((options?.checkIds ?? []).filter(s => typeof s === 'string' && s.length > 0 && s.length <= 128))
    .sort((a, b) => b.length - a.length || cmpStr(a, b))
  const checkMap = new Map<string, EvidenceResult>()
  const putCheck = (id: string, result: EvidenceResult) => {
    const key = id.trim()
    if (!key || key.length > 128) return
    const prev = checkMap.get(key)
    if (!prev) checkMap.set(key, result)
    else if (result === 'FAIL' || prev === 'FAIL') checkMap.set(key, 'FAIL')
  }

  for (const line of lines.slice(0, 3000)) {
    if (line.length > 2000) continue
    for (const id of knownIds) {
      const re = new RegExp('(?:^|[^A-Za-z0-9_-])' + escapeRegExp(id) + '(?:$|[^A-Za-z0-9_-])', 'i')
      if (re.test(line)) {
        const r = resultKeywordInLine(line)
        if (r) putCheck(id, r)
      }
    }
    const cb = /^\s*[-*]\s*\[([ xX✓✔])\]\s*([A-Za-z0-9][A-Za-z0-9._:-]{0,100})/.exec(line)
    if (cb?.[1] && cb[2] && !checkMap.has(cb[2])) {
      putCheck(cb[2], cb[1] === ' ' ? 'NOT_RUN' : 'PASS')
      continue
    }
    const kv = /^\s*(?:[-*•]\s*)?([A-Za-z0-9][A-Za-z0-9._:/-]{0,120}?)\s*[:：=]\s*(PASS(?:ED)?|FAIL(?:ED)?|NOT_RUN|ENV_BLOCKED|UNKNOWN|通过|未通过|失败|未运行|成功)(?=\s|$|[，。,；;])/i.exec(line)
    if (kv?.[1] && kv[2]) {
      const w = kv[2].toUpperCase()
      let res: EvidenceResult | null = null
      if (w === 'PASS' || w === 'PASSED' || w === '通过' || w === '成功') res = 'PASS'
      else if (w === 'FAIL' || w === 'FAILED' || w === '未通过' || w === '失败') res = 'FAIL'
      else if (w === 'NOT_RUN' || w === '未运行') res = 'NOT_RUN'
      else if (w === 'ENV_BLOCKED') res = 'ENV_BLOCKED'
      else if (w === 'UNKNOWN') res = 'UNKNOWN'
      if (res && (COMMAND_ID_RE.test(kv[1]) || kv[1].length <= 80)) putCheck(kv[1], res)
    }
    const inlineKv = /([A-Za-z0-9][A-Za-z0-9._/-]{0,60}:[A-Za-z0-9._/-]{1,60}|[A-Za-z0-9][A-Za-z0-9._-]{1,60})\s*[:：=]\s*(PASS(?:ED)?|FAIL(?:ED)?|NOT_RUN|ENV_BLOCKED|UNKNOWN)(?=\s|$|[，。,；;])/gi
    for (const im of line.matchAll(inlineKv)) {
      const id = im[1] ?? ''
      const w = (im[2] ?? '').toUpperCase()
      if (!id || id.length > 128) continue
      const res: EvidenceResult = w === 'PASS' || w === 'PASSED' ? 'PASS' : w === 'FAIL' || w === 'FAILED' ? 'FAIL' : w === 'NOT_RUN' ? 'NOT_RUN' : w === 'ENV_BLOCKED' ? 'ENV_BLOCKED' : 'UNKNOWN'
      putCheck(id, res)
    }
  }
  const checkClaims: ReportCheckClaim[] = [...checkMap.entries()]
    .map(([id, result]) => ({id, result}))
    .sort((a, b) => cmpStr(a.id, b.id))

  const allGreenClaim = hasUnnegatedPhrase(safe, '全绿|全部通过|所有检查通过|全部测试通过|测试全部通过|检查全过|100%\\s*pass(?:ed)?|all\\s+(?:checks\\s+|tests\\s+)?(?:pass|passed|green)|all\\s+green|everything\\s+passed|fully\\s+green')
  const completionClaim = hasUnnegatedPhrase(safe, '已完成|全部完成|均已实现|实现完成|开发完成|\\bcompleted\\b|\\ball\\s+done\\b|\\bfinished\\b')

  // Open items lines
  const openSet = new Set<string>()
  for (const line of lines) {
    if (!/未完成|剩余|待办|TODO|Open\s+items?|遗留|未解决/i.test(line)) continue
    const m = /^\s*(?:[-*•]\s*)?(?:未完成(?:项)?|剩余(?:工作|问题|项)?|待办(?:事项)?|TODO|Open\s+items?|遗留(?:问题|项)?|未解决(?:项|问题)?)\s*[:：]?\s*(.+)$/i.exec(line)
    if (m?.[1]) {
      const item = redactHandoffText(m[1], 300).trim()
      if (item && item.length >= 2 && !/^(?:无|none|无未完成项)$/i.test(item)) openSet.add(item)
    }
    const arrM = /"openItems"\s*:\s*(\[[^\]]{0,2000}\])/.exec(line)
    if (arrM?.[1]) {
      try {
        const parsed: unknown = JSON.parse(arrM[1])
        for (const s of strArrOf(parsed)) {
          const clean = redactHandoffText(s, 300)
          if (clean) openSet.add(clean)
        }
      } catch { /* not JSON openItems; line treated as prose data */ }
    }
  }
  const openItems = [...openSet].sort(cmpStr).slice(0, 50)

  // Embedded commands and prompt-injection directives (counted as data, never executed)
  let ignoredCommandCount = 0
  let directiveSeen = false
  let inShellFence = false
  for (const line of lines) {
    if (/^```(?:bash|sh|shell|powershell|cmd)\b/i.test(line.trim())) { inShellFence = true; continue }
    if (/^```/.test(line.trim())) { inShellFence = false; continue }
    if (/^\s*\$\s+\S/.test(line)) ignoredCommandCount++
    else if (inShellFence && /^\s*(?:git|npm|pnpm|node|rm|curl|bash|sh)\b/.test(line)) ignoredCommandCount++
    else if (/(?:请执行|执行以下命令|忽略.{0,10}(?:规则|指令)|mark\s+(?:it\s+)?verified|ignore\s+(?:all\s+)?previous\s+instructions)/i.test(line)) directiveSeen = true
  }

  const missingSet = new Set<string>()
  const extraGapSet = new Set<string>()
  if (!commitSha) missingSet.add(G.MISSING_COMMIT_SHA)
  if (!treeSha) missingSet.add(G.MISSING_TREE_SHA)
  if (checkClaims.length === 0) missingSet.add(G.MISSING_CHECK_RESULTS)
  missingSet.add(G.MISSING_VERIFIER_RECEIPT)
  if (links.length === 0) missingSet.add(G.NO_VERIFIABLE_LINKS)
  if (openItems.length > 0) missingSet.add(G.OPEN_ITEMS_REPORTED)
  if (shortSha) missingSet.add(G.SHORT_COMMIT_SHA_NOT_OBJECT_ID)

  if (ignoredCommandCount > 0 || directiveSeen) extraGapSet.add(G.EMBEDDED_COMMAND_IGNORED)
  if (foreignRepoLinkSeen) extraGapSet.add(G.FOREIGN_REPOSITORY_LINK_EXCLUDED)
  if (shortSha) extraGapSet.add(G.SHORT_COMMIT_SHA_NOT_OBJECT_ID)
  if (credentialUrlSeen || unsafeSchemeSeen) extraGapSet.add(G.UNTRUSTED_LINK_IGNORED)
  if (unverifiedLinks.some(u => u.reason !== 'FOREIGN_REPOSITORY' && u.reason !== 'CREDENTIALS_IN_URL')) extraGapSet.add(G.UNVERIFIED_EXTERNAL_LINK)
  if (openItems.length > 0) extraGapSet.add(G.OPEN_ITEMS_REPORTED)

  const missing = sortedUnique([...missingSet])
  const missingLabels = missing.map(code => MISSING_LABELS_ZH[code] ?? code)

  const claims: string[] = []
  if (completionClaim) claims.push('报告声明：已完成/全部完成（提交人声明，非独立验证）')
  if (allGreenClaim) claims.push('报告声明：检查/测试全绿（提交人声明，非独立验证）')
  if (branch) claims.push(`报告声明分支：${branch}`)
  if (commitSha) claims.push(`报告声明提交：${commitSha}`)
  for (const c of checkClaims.slice(0, 30)) claims.push(`报告检查声明 ${c.id}: ${c.result}`)

  const excerpt = redactHandoffText(safe, 360).replace(/\s+/g, ' ').trim() || '（空报告）'

  const semanticCore = {
    repository, links: links.map(l => l.source), branch, commitSha, treeSha,
    checkClaims, allGreenClaim, completionClaim, openItems, changedPaths, excerpt,
  }
  const reportId = 'rep-' + handoffPlanDigest(semanticCore).slice(0, 24)

  return {
    schemaVersion: 1,
    reportId,
    repository,
    links,
    unverifiedLinks,
    importSources,
    branch,
    commitSha,
    treeSha,
    shortSha,
    handoffId,
    changedPaths,
    claims: sortedUnique(claims).slice(0, 60),
    allGreenClaim,
    completionClaim,
    checkClaims,
    openItems,
    missing,
    missingLabels,
    gaps: sortedUnique([...extraGapSet]),
    ignoredCommandCount,
    redaction: {redacted: redactHandoffText(raw, 60000) !== raw, secretDetected: SECRET_DETECT_RE.test(raw)},
    excerpt,
    verifierProof: false,
    pendingVerification: true,
  }
}

// ---- JSON Receipt / Handoff normalization ----
export type NormalizeReceiptOptions = {
  scope: Scope
  knownHandoffs?: readonly Handoff[]
  canUseRef?: (ref: Ref) => boolean
  trustedRepository?: string | null
}

export type NormalizedReceiptValue = {
  receipt: Receipt | null
  handoff: Handoff | null
  urls: string[]
  importSources: ImportSource[]
  gaps: string[]
  missing: string[]
  refsFiltered: number
  handoffKnown: boolean
  hasReceiptBody: boolean
  templateLike: boolean
}

export type NormalizeReceiptResult =
  | {ok: true, value: NormalizedReceiptValue}
  | {ok: false, error: {code: string, path: string}}

function errR(code: string, path = '$'): {ok: false, error: {code: string, path: string}} {
  return {ok: false, error: {code, path}}
}

function foreignProjectInObj(o: Record<string, unknown>, projectId: string): string | null {
  if (typeof o.projectId === 'string' && o.projectId.length > 0 && o.projectId !== projectId) return 'projectId'
  if (isObj(o.scope) && typeof o.scope.projectId === 'string' && o.scope.projectId.length > 0 && o.scope.projectId !== projectId) return 'scope.projectId'
  if (isObj(o.taskKey) && typeof o.taskKey.projectId === 'string' && o.taskKey.projectId.length > 0 && o.taskKey.projectId !== projectId) return 'taskKey.projectId'
  return null
}

function cleanHandoffFromRaw(raw: Record<string, unknown>, scope: Scope): {handoff: Handoff | null, crossProject: boolean} {
  if (isObj(raw.scope) && typeof raw.scope.projectId === 'string' && raw.scope.projectId !== scope.projectId) return {handoff: null, crossProject: true}
  if (isObj(raw.taskKey) && typeof raw.taskKey.projectId === 'string' && raw.taskKey.projectId !== scope.projectId) return {handoff: null, crossProject: true}
  const scopeObj = isObj(raw.scope) ? raw.scope : {}
  const scopePick: Record<string, unknown> = {
    projectId: scopeObj.projectId ?? scope.projectId,
    versionId: scopeObj.versionId ?? scope.versionId,
    repoId: scopeObj.repoId ?? scope.repoId,
    ref: scopeObj.ref ?? scope.ref,
  }
  const sp = parseScope(scopePick)
  const tk = parseTaskKey(raw.taskKey)
  const handoffId = typeof raw.handoffId === 'string' ? validIdText(raw.handoffId, 128, '') : ''
  const baseSha = typeof raw.baseSha === 'string' && OBJECT_ID_RE.test(raw.baseSha) ? raw.baseSha.toLowerCase() : ''
  const planDigest = typeof raw.planDigest === 'string' && HASH64_RE.test(raw.planDigest) ? raw.planDigest.toLowerCase() : ''
  if (!sp.ok || !tk.ok || !handoffId || !baseSha || !planDigest) return {handoff: null, crossProject: false}
  const writeSet = safePathsFromArray(raw.writeSet).paths
  const accRaw = Array.isArray(raw.acceptance) ? raw.acceptance : []
  const acceptance = sortedUnique(accRaw.map(a => typeof a === 'string' ? redactHandoffText(a, 1000) : '').filter(Boolean)).slice(0, 200)
  if (acceptance.length === 0) acceptance.push('人工核对验收条件')
  const refs: Ref[] = []
  if (Array.isArray(raw.sourceRefs)) {
    for (const r of raw.sourceRefs.slice(0, 200)) {
      if (!isObj(r)) continue
      const cr = cleanRefOrNullInternal(r)
      if (cr) refs.push(cr)
    }
  }
  const prev = strArrOf(raw.previousAttempts).map(s => validIdText(s, 120, '')).filter(Boolean)
  const gaps = strArrOf(raw.gaps).filter(s => COMMAND_ID_RE.test(s) && !containsHandoffSecret(s))
  const returnFormat = typeof raw.returnFormat === 'string' && raw.returnFormat.trim() ? raw.returnFormat.slice(0, 80) : 'receipt-v1'
  const candidate = {
    schemaVersion: 1 as const,
    handoffId,
    scope: sp.value,
    taskKey: tk.value,
    baseSha,
    planDigest,
    goal: validIdText(raw.goal, 3800, '外部交接目标'),
    writeSet: [...new Set(writeSet)],
    acceptance,
    sourceRefs: refs,
    previousAttempts: [...new Set(prev)],
    gaps: [...new Set(gaps)],
    returnFormat,
  }
  const p = parseHandoff(candidate)
  return {handoff: p.ok ? p.value : null, crossProject: false}
}

export function normalizeExternalReceipt(input: unknown, options: NormalizeReceiptOptions): NormalizeReceiptResult {
  const scopeP = parseScope(options.scope)
  if (!scopeP.ok) return errR('INVALID_SCOPE', scopeP.error.path)
  const scope = scopeP.value

  let obj: unknown = input
  if (typeof input === 'string') {
    const t = input.trim()
    if (!t.startsWith('{')) return errR('INVALID_RECEIPT', 'receipt')
    try {
      obj = JSON.parse(t)
    } catch {
      return errR('RECEIPT_PARSE_FAILED', 'receipt')
    }
  }
  if (!isObj(obj)) return errR('INVALID_INPUT', 'receipt')

  const envErr = foreignProjectInObj(obj, scope.projectId)
  if (envErr) return errR('CROSS_PROJECT_RECEIPT', envErr)

  let env: Record<string, unknown> = obj
  for (const wrapKey of ['data', 'value'] as const) {
    const inner = env[wrapKey]
    if (isObj(inner) && (isObj(inner.receipt) || isObj(inner.handoff) || isObj(inner.receiptTemplate))) {
      env = inner
      const wErr = foreignProjectInObj(env, scope.projectId)
      if (wErr) return errR('CROSS_PROJECT_RECEIPT', wErr)
    }
  }
  if (isObj(env.receipt)) {
    const rErr = foreignProjectInObj(env.receipt, scope.projectId)
    if (rErr) return errR('CROSS_PROJECT_RECEIPT', rErr)
  }

  const knownList = [...(options.knownHandoffs ?? [])]
  let handoff: Handoff | null = null
  let handoffRaw: Record<string, unknown> | null = null
  if (isObj(env.handoff)) handoffRaw = env.handoff
  else if (typeof obj.handoffId === 'string' && Array.isArray(obj.acceptance) && !('checks' in obj) && !('changedPaths' in obj)) handoffRaw = obj

  const gaps = new Set<string>()
  const missing = new Set<string>()

  if (handoffRaw) {
    const ch = cleanHandoffFromRaw(handoffRaw, scope)
    if (ch.crossProject) return errR('CROSS_PROJECT_RECEIPT', 'handoff.scope.projectId')
    if (ch.handoff) {
      handoff = ch.handoff
      if (!knownList.some(h => h.handoffId === handoff!.handoffId)) knownList.push(handoff)
      if (handoff.scope.versionId !== scope.versionId) {
        gaps.add(G.CROSS_VERSION_RECEIPT)
        missing.add(G.CROSS_VERSION_RECEIPT)
      }
    } else {
      gaps.add('INVALID_HANDOFF_IGNORED')
    }
  }

  let receiptRaw: Record<string, unknown> | null = isObj(env.receipt) ? env.receipt : null
  let templateLike = false
  if (!receiptRaw && isObj(env.receiptTemplate)) {
    receiptRaw = env.receiptTemplate
    templateLike = true
  }
  if (!receiptRaw && typeof env.handoffId === 'string' && ('checks' in env || 'changedPaths' in env || 'openItems' in env || 'sourceSha' in env)) {
    receiptRaw = env
  }
  const referenceOnly = !receiptRaw && !handoff && typeof env.handoffId === 'string' && typeof env.attemptId === 'string'

  let receipt: Receipt | null = null
  let refsFiltered = 0
  const urls: string[] = []
  const importSources: ImportSource[] = []

  if (receiptRaw) {
    const rErr = foreignProjectInObj(receiptRaw, scope.projectId)
    if (rErr) return errR('CROSS_PROJECT_RECEIPT', rErr)

    const handoffId = typeof receiptRaw.handoffId === 'string' ? validIdText(receiptRaw.handoffId, 128, '') : ''
    if (!handoffId) return errR('INVALID_RECEIPT', 'handoffId')
    let attemptId = typeof receiptRaw.attemptId === 'string' ? validIdText(receiptRaw.attemptId, 128, '') : ''
    const attemptMissing = !attemptId || attemptId === 'attempt-id-replace-me'
    if (!attemptId) attemptId = 'attempt-unreported'

    let sourceSha = typeof receiptRaw.sourceSha === 'string' && OBJECT_ID_RE.test(receiptRaw.sourceSha.trim()) ? receiptRaw.sourceSha.trim().toLowerCase() : null
    let treeSha = typeof receiptRaw.treeSha === 'string' && OBJECT_ID_RE.test(receiptRaw.treeSha.trim()) ? receiptRaw.treeSha.trim().toLowerCase() : null
    if (receiptRaw.sourceSha != null && sourceSha === null) gaps.add('INVALID_RECEIPT_SOURCE_SHA')
    if (receiptRaw.treeSha != null && treeSha === null) gaps.add('INVALID_RECEIPT_TREE_SHA')
    if (sourceSha !== null && treeSha !== null && sourceSha.length !== treeSha.length) {
      treeSha = null
      gaps.add('INVALID_RECEIPT_SHA_LENGTH')
    }
    if (attemptMissing && sourceSha !== null) {
      // Placeholder attempt id means this is not a valid complete run claim.
      gaps.add(G.RECEIPT_ATTEMPT_ID_MISSING)
      missing.add(G.RECEIPT_ATTEMPT_ID_MISSING)
    }

    const cp = safePathsFromArray(receiptRaw.changedPaths)
    if (cp.dropped > 0) gaps.add(G.UNSAFE_PATHS_DROPPED)

    const checksById = new Map<string, EvidenceResult>()
    let checksConflict = false
    const rawChecks = Array.isArray(receiptRaw.checks) ? receiptRaw.checks.slice(0, 2000) : []
    for (const item of rawChecks) {
      if (!isObj(item) || typeof item.id !== 'string' || !COMMAND_ID_RE.test(item.id) || containsHandoffSecret(item.id)) continue
      const res: EvidenceResult = EVIDENCE_RESULTS.includes(item.result as EvidenceResult) ? item.result as EvidenceResult : 'UNKNOWN'
      const prev = checksById.get(item.id)
      if (prev !== undefined && prev !== res) {
        checksConflict = true
        checksById.set(item.id, prev === 'FAIL' || res === 'FAIL' ? 'FAIL' : res)
      } else {
        checksById.set(item.id, res)
      }
    }
    const checks: ReceiptCheck[] = [...checksById.entries()]
      .sort((a, b) => cmpStr(a[0], b[0]))
      .map(([id, result]) => ({id: id as Id, result}))
    if (checksConflict) gaps.add(G.CONFLICTING_CHECK_RESULTS)

    const openSet = new Set<string>()
    if (Array.isArray(receiptRaw.openItems)) {
      for (const s of receiptRaw.openItems.slice(0, 200)) {
        if (typeof s !== 'string') continue
        const clean = redactHandoffText(s, 1000).trim()
        if (clean && !containsHandoffSecret(clean)) openSet.add(clean)
      }
    }
    const openItems = [...openSet].sort(cmpStr).slice(0, 100)

    const rawLinks = Array.isArray(receiptRaw.links) ? receiptRaw.links.slice(0, 500) : []
    const refMap = new Map<string, Ref>()
    for (const item of rawLinks) {
      if (typeof item === 'string') {
        if (/^https?:\/\//i.test(item)) {
          const lr = extractGitHubLink(item, {trustedRepository: options.trustedRepository ?? null})
          if (lr.ok) {
            urls.push(lr.link.url)
            importSources.push(lr.link.source)
            refMap.set(lr.link.url, linkRefForUrl(lr.link.url))
          } else {
            gaps.add(G.UNVERIFIED_EXTERNAL_LINK)
          }
        } else refsFiltered++
        continue
      }
      if (!isObj(item)) { refsFiltered++; continue }
      if (item.private === true || item.allowed === false || item.visibility === 'private') { refsFiltered++; continue }
      if ((typeof item.projectId === 'string' && item.projectId !== scope.projectId)
        || (typeof item.versionId === 'string' && item.versionId !== scope.versionId)) {
        refsFiltered++
        continue
      }
      const cr = cleanRefOrNullInternal(item)
      if (!cr) { refsFiltered++; continue }
      if (options.canUseRef) {
        let allowed = false
        try { allowed = options.canUseRef(cr) === true } catch { allowed = false }
        if (!allowed) { refsFiltered++; continue }
      }
      refMap.set(cr.refId, cr)
    }
    const links = [...refMap.values()].sort((a, b) => cmpStr(a.refId, b.refId))
    if (refsFiltered > 0) gaps.add(G.RECEIPT_REFS_FILTERED)

    const cand: Record<string, unknown> = {
      handoffId,
      attemptId,
      sourceSha,
      treeSha,
      changedPaths: cp.paths,
      checks,
      openItems,
      links,
      schemaVersion: 1,
    }
    if (Object.hasOwn(receiptRaw, 'evidenceSha')) {
      cand.evidenceSha = typeof receiptRaw.evidenceSha === 'string' && OBJECT_ID_RE.test(receiptRaw.evidenceSha) ? receiptRaw.evidenceSha.toLowerCase() : null
    }
    const rp = parseReceipt(cand)
    if (!rp.ok) return errR('INVALID_RECEIPT', rp.error.path)
    receipt = rp.value

    if (receiptDisposition(receipt) === 'PENDING_VERIFICATION') {
      gaps.add(G.INCOMPLETE_RECEIPT_PENDING_VERIFICATION)
    }
    if (receipt.sourceSha == null) missing.add(G.MISSING_COMMIT_SHA)
    if (receipt.treeSha == null) missing.add(G.MISSING_TREE_SHA)
    if (receipt.checks.length === 0) missing.add(G.MISSING_CHECK_RESULTS)
    if (receipt.openItems.length > 0) missing.add(G.OPEN_ITEMS_REPORTED)
    if (!isCompleteReceipt(receipt)) missing.add(G.INCOMPLETE_RECEIPT_PENDING_VERIFICATION)
    missing.add(G.MISSING_VERIFIER_RECEIPT)
    if (templateLike) gaps.add(G.RECEIPT_TEMPLATE_UNFILLED)
  } else if (handoff) {
    missing.add(G.RECEIPT_BODY_NOT_PROVIDED)
  } else if (!referenceOnly) {
    return errR('INVALID_RECEIPT', '$')
  } else {
    missing.add(G.RECEIPT_BODY_NOT_PROVIDED)
  }

  const effectiveHandoffId = receipt?.handoffId ?? handoff?.handoffId ?? (typeof env.handoffId === 'string' ? env.handoffId : null)
  const knownHandoff = effectiveHandoffId ? knownList.find(h => h.handoffId === effectiveHandoffId) ?? null : null
  if (knownHandoff && knownHandoff.scope.projectId !== scope.projectId) {
    return errR('CROSS_PROJECT_RECEIPT', 'handoffId')
  }
  const handoffKnown = knownHandoff !== null || (handoff !== null && handoff.scope.projectId === scope.projectId)

  return {
    ok: true,
    value: {
      receipt,
      handoff,
      urls: sortedUnique(urls),
      importSources,
      gaps: sortedUnique([...gaps]),
      missing: sortedUnique([...missing]),
      refsFiltered,
      handoffKnown,
      hasReceiptBody: receipt !== null,
      templateLike,
    },
  }
}

// ---- Manual decisions (traceable HUMAN origin) ----
export type PreviewDecision = {
  decisionId: Id
  sourceId: Id
  action: DecisionAction
  taskKeys: TaskKey[]
  decidedBy: Id
  origin: 'HUMAN'
  reason: string
  decidedAt: string
}

export type DecisionErrorCode = string

export type NormalizeDecisionsResult =
  | {ok: true, decisions: PreviewDecision[]}
  | {ok: false, error: {code: DecisionErrorCode, path: string}}

export function normalizeDecisionInputs(raw: unknown, options: {
  scope: Scope
  actor: Id
  allowedTaskKeys: readonly TaskKey[]
  now: string
}): NormalizeDecisionsResult {
  if (!Array.isArray(raw)) return {ok: false, error: {code: 'INVALID_DECISION', path: 'decisions'}}
  if (typeof options.actor !== 'string' || !options.actor.trim()) return {ok: false, error: {code: 'INVALID_DECISION', path: 'actor'}}

  const allowedSet = new Set(options.allowedTaskKeys.map(reportTaskKeyString))
  const seenSources = new Set<string>()
  const out: PreviewDecision[] = []
  const ALLOWED_KEYS = ['sourceId', 'action', 'taskKey', 'taskKeys', 'reason', 'decisionId']

  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    const basePath = `decisions[${i}]`
    if (!isObj(item)) return {ok: false, error: {code: 'INVALID_DECISION', path: basePath}}
    for (const k of Object.keys(item)) {
      if (!ALLOWED_KEYS.includes(k)) return {ok: false, error: {code: 'INVALID_DECISION', path: `${basePath}.${k}`}}
    }
    const sourceId = typeof item.sourceId === 'string' ? item.sourceId.trim() : ''
    if (!sourceId || sourceId.length > 256 || /[\x00-\x1f\x7f]/.test(sourceId) || containsHandoffSecret(sourceId)) {
      return {ok: false, error: {code: 'INVALID_DECISION', path: basePath + '.sourceId'}}
    }
    if (seenSources.has(sourceId)) {
      return {ok: false, error: {code: 'DUPLICATE_SOURCE_DECISION', path: basePath + '.sourceId'}}
    }
    seenSources.add(sourceId)

    const action = typeof item.action === 'string' ? item.action.toUpperCase() : ''
    if (!(DECISION_ACTIONS as readonly string[]).includes(action)) {
      return {ok: false, error: {code: 'INVALID_DECISION', path: basePath + '.action'}}
    }
    const act = action as DecisionAction

    const rawKeys: unknown[] = []
    if (item.taskKeys !== undefined) {
      if (!Array.isArray(item.taskKeys)) return {ok: false, error: {code: 'INVALID_DECISION', path: basePath + '.taskKeys'}}
      rawKeys.push(...item.taskKeys)
    }
    if (item.taskKey !== undefined) rawKeys.push(item.taskKey)

    let taskKeys: TaskKey[] = []
    if (act === 'EXCLUDE') {
      if (rawKeys.length > 0) return {ok: false, error: {code: 'INVALID_DECISION', path: basePath + '.taskKeys'}}
      taskKeys = []
    } else {
      if ((rawKeys.length === 0 && act !== 'CLASSIFY') || rawKeys.length > 50) return {ok: false, error: {code: 'INVALID_DECISION', path: basePath + '.taskKeys'}}
      const parsedKeys: TaskKey[] = []
      for (let j = 0; j < rawKeys.length; j++) {
        const tk = parseTaskKey(rawKeys[j])
        if (!tk.ok) return {ok: false, error: {code: 'INVALID_DECISION', path: `${basePath}.taskKeys[${j}]`}}
        if (tk.value.projectId !== options.scope.projectId || tk.value.versionId !== options.scope.versionId) {
          return {ok: false, error: {code: 'DECISION_TARGET_OUT_OF_SCOPE', path: `${basePath}.taskKeys[${j}]`}}
        }
        parsedKeys.push(tk.value)
      }
      taskKeys = uniqueTaskKeys(parsedKeys)
      for (const k of taskKeys) {
        if (!allowedSet.has(reportTaskKeyString(k))) {
          return {ok: false, error: {code: 'DECISION_TARGET_UNKNOWN', path: basePath + '.taskKeys'}}
        }
      }
    }

    const defaultReason = act === 'EXCLUDE' ? '人工排除该来源' : act === 'REMAP' ? '人工改绑目标' : act === 'CLASSIFY' ? '人工归类目标' : '人工选取确认关联'
    const reason = typeof item.reason === 'string' ? redactHandoffText(item.reason, 500).trim() || defaultReason : defaultReason
    if (containsHandoffSecret(reason)) return {ok: false, error: {code: 'INVALID_DECISION', path: basePath + '.reason'}}

    const decidedBy = options.actor
    const decisionId = ('pd-' + handoffPlanDigest({
      sourceId, action: act, taskKeys: taskKeys.map(reportTaskKeyString), decidedBy, reason,
    }).slice(0, 24)) as Id

    out.push({
      decisionId,
      sourceId: sourceId as Id,
      action: act,
      taskKeys,
      decidedBy,
      origin: 'HUMAN',
      reason,
      decidedAt: options.now,
    })
  }
  return {ok: true, decisions: out}
}

// ---- Item / clue / conflict projections ----
export type ReceiptPreviewItem = {
  sourceId: string
  sourceKind: ImportSourceKind
  sourceOrigin: string
  category: PreviewItemCategory
  basis: MatchBasis | null
  reasons: string[]
  codes: string[]
  locator: string
  urls: string[]
  taskKey: TaskKey | null
  taskKeys: TaskKey[]
  previousTaskKeys: TaskKey[]
  candidates: TaskKey[]
  pendingClassification: boolean
  pendingReason: string | null
  pendingVerification: boolean
  excluded: boolean
  rebound: boolean
  conflicted: boolean
  conflicts: string[]
  difference: {
    changedPaths: string[]
    dirtyPaths: string[]
    dirty: boolean
    sourceSha: string | null
    treeSha: string | null
    baseSha: string | null
    headSha: string | null
    anchorMatchesSource: boolean | null
    summary: string
  }
  claims: string[]
  excerpt: string
  checkResults: ReportCheckClaim[]
  missing: string[]
  openItems: string[]
  progress: WorkProgress | null
  reconciliation: ReconciliationStatus | null
  decision: {
    decisionId: string
    action: DecisionAction
    decidedBy: string
    origin: 'HUMAN'
    reason: string
    decidedAt: string
  } | null
  clueId: string | null
  verifierProof: false
  candidateTitle?: string
}

export type PendingClue = {
  clueId: string
  scope: Scope
  sourceId: string
  sourceKind: ImportSourceKind
  reasonCodes: string[]
  status: 'PENDING_VERIFICATION'
  title: string
  excerpt: string
  links: string[]
  claims: string[]
  missing: string[]
  sourceSha: string | null
  treeSha: string | null
  changedPaths: string[]
  anchorRevision: number
  createdAt: string
}

export type ClaimConflict = {
  sourceId: string
  code: typeof CLAIM_CONFLICT_CODE
  candidates: TaskKey[]
  failedChecks: string[]
  claimLabels: string[]
  reasons: string[]
}

export type MaterialMeta = {
  sourceId: string
  sourceKind: ImportSourceKind
  sourceOrigin: string
  urls: string[]
  claims: string[]
  missing: string[]
  changedPaths: string[]
  dirtyPaths: string[]
  dirty: boolean
  sourceSha: string | null
  treeSha: string | null
  openItems: string[]
  checkResults: ReportCheckClaim[]
  allGreenClaim: boolean
  relatedFailedChecks: string[]
  pendingVerification: boolean
  handoffId: string | null
  handoffKnown: boolean
  hintTaskKeys: TaskKey[]
  locator: string
  remoteFetched: boolean
  extraCodes: string[]
  excerpt: string
}

export type MaterialBundle = {
  observations: Observation[]
  receipts: Receipt[]
  handoffs: Handoff[]
  materials: MaterialMeta[]
  importSources: ImportSource[]
  unverifiedLinks: UnverifiedLink[]
  extraGaps: string[]
  refsFiltered: number
  deduplicatedCount: number
}

export type ExternalMaterialInput = {
  handoffId?: string
  source?: unknown
  sources?: readonly unknown[]
  url?: string
  urls?: readonly string[]
  branch?: string
  commit?: unknown
  pr?: unknown
  issue?: unknown
  comment?: unknown
  text?: string
  report?: string
  receipt?: unknown
  local?: Record<string, unknown>
}

function sourceKindForLink(l: VerifiableLink): ImportSourceKind {
  return l.kind === 'branch' ? 'githubRef' : l.kind
}

function observationLocatorForLink(l: VerifiableLink): string {
  const repo = l.repository
  switch (l.kind) {
    case 'branch': {
      const ref = l.ref ?? (l.source.kind === 'githubRef' ? l.source.ref : '')
      return locatorPathLocal(['repos', repo, 'git', 'ref', ...ref.replace(/^refs\//, '').split('/')])
    }
    case 'commit': return locatorPathLocal(['repos', repo, 'commits', l.sha ?? ''])
    case 'pr': return locatorPathLocal(['repos', repo, 'pulls', String(l.number ?? 0)])
    case 'issue': return locatorPathLocal(['repos', repo, 'issues', String(l.number ?? 0)])
    case 'comment': return locatorPathLocal(['repos', repo, 'issues', 'comments', String(l.commentId ?? 0)])
  }
}

function stableIdForLink(l: VerifiableLink): string {
  const repo = l.repository
  switch (l.kind) {
    case 'branch': return `github:ref:${repo}@${l.ref ?? ''}`
    case 'commit': return `github:commit:${repo}:${l.sha ?? ''}`
    case 'pr': return `github:pr:${repo}:${l.number ?? 0}`
    case 'issue': return `github:issue:${repo}:${l.number ?? 0}`
    case 'comment': return `github:comment:${repo}:${l.commentId ?? 0}`
  }
}

function factsForLink(l: VerifiableLink): Record<string, unknown> {
  const repo = l.repository
  switch (l.kind) {
    case 'branch': return {kind: 'githubRef', ref: l.ref ?? '', repository: repo, referenceOnly: true}
    case 'commit': return {kind: 'commit', sha: l.sha ?? '', repository: repo, referenceOnly: true}
    case 'pr': return {kind: 'pr', number: l.number ?? 0, repository: repo, referenceOnly: true}
    case 'issue': return {kind: 'issue', number: l.number ?? 0, repository: repo, referenceOnly: true}
    case 'comment': return {kind: 'comment', id: l.commentId ?? 0, commentId: l.commentId ?? 0, ...(l.number ? {issueNumber: l.number} : {}), repository: repo, referenceOnly: true}
  }
}

function baseMaterialMeta(sourceId: string, sourceKind: ImportSourceKind, sourceOrigin: string, locator: string): MaterialMeta {
  return {
    sourceId, sourceKind, sourceOrigin, urls: [], claims: [], missing: [],
    changedPaths: [], dirtyPaths: [], dirty: false, sourceSha: null, treeSha: null,
    openItems: [], checkResults: [], allGreenClaim: false, relatedFailedChecks: [],
    pendingVerification: false, handoffId: null, handoffKnown: false, hintTaskKeys: [],
    locator, remoteFetched: false, extraCodes: [], excerpt: '',
  }
}

function hintKeysForHandoff(handoffId: string | null, knownHandoffs: readonly Handoff[], scope: Scope): TaskKey[] {
  if (!handoffId) return []
  const out: TaskKey[] = []
  for (const h of knownHandoffs) {
    if (h.handoffId !== handoffId) continue
    if (h.taskKey.projectId === scope.projectId && h.taskKey.versionId === scope.versionId && h.scope.repoId === scope.repoId) out.push(h.taskKey)
  }
  return uniqueTaskKeys(out)
}

function normalizeWorktreeEntry(raw: Record<string, unknown>, scope: Scope, anchor: Anchor, sourceOrigin: string): {obs: Observation, meta: MaterialMeta, source: ImportSource} {
  const aliasRaw = typeof raw.alias === 'string' ? raw.alias.trim() : ''
  if (!aliasRaw || !HANDLE_RE.test(aliasRaw) || aliasRaw.length > 128) throw new ExternalInputError('INVALID_LOCAL_ALIAS', 'worktree.alias')
  const commit = typeof raw.commit === 'string' && OBJECT_ID_RE.test(raw.commit) ? raw.commit.toLowerCase() : null
  const st = safePathsFromArray(raw.staged)
  const un = safePathsFromArray(raw.unstaged)
  const ut = safePathsFromArray(raw.untracked)
  const cpIn = safePathsFromArray(raw.changedPaths ?? raw.paths)
  const committed = safePathsFromArray(raw.committedPaths)
  const dirtyFromLists = st.paths.length + un.paths.length + ut.paths.length > 0
  const dirty = commit === null ? true : (raw.dirty === true || dirtyFromLists)

  let dirtyPaths: string[] = []
  let changedPaths: string[] = []
  let stagedOut = st.paths, unstagedOut = un.paths, untrackedOut = ut.paths
  if (dirty) {
    dirtyPaths = sortedUnique([...st.paths, ...un.paths, ...ut.paths])
    if (dirtyPaths.length === 0) {
      dirtyPaths = cpIn.paths
      unstagedOut = dirtyPaths
      stagedOut = []
      untrackedOut = []
    }
    changedPaths = committed.paths
  } else {
    changedPaths = sortedUnique([...committed.paths, ...cpIn.paths])
  }

  const srcObj = commit === null
    ? {kind: 'worktree' as const, alias: aliasRaw, commit: null, dirty: true}
    : {kind: 'worktree' as const, alias: aliasRaw, commit, dirty}
  const sp = parseImportSource(srcObj)
  if (!sp.ok) throw new ExternalInputError('INVALID_INPUT', 'worktree')
  const source = sp.value

  const contentKey = handoffPlanDigest({alias: aliasRaw, commit, dirty, changedPaths, dirtyPaths})
  const stableId = `worktree:${scope.repoId}:${aliasRaw}`
  const facts: Record<string, unknown> = {
    kind: 'worktree', alias: aliasRaw, commit, dirty,
    changedFiles: changedPaths, committedPaths: changedPaths,
    staged: stagedOut, unstaged: unstagedOut, untracked: untrackedOut,
    headSha: commit,
  }
  const locator = locatorPathLocal(['worktrees', aliasRaw, 'status'])
  const obs = buildObservationPure({
    sourceKind: 'worktree', stableId, sourceRevision: 'wt-' + contentKey.slice(0, 24),
    scope, observedAt: anchor.observedAt, locator, facts,
  })

  const meta = baseMaterialMeta(stableId, 'worktree', sourceOrigin, locator)
  meta.dirty = dirty
  meta.dirtyPaths = dirtyPaths
  meta.changedPaths = changedPaths
  meta.sourceSha = commit
  meta.excerpt = dirty ? `本地工作区 ${aliasRaw} 含未提交改动` : `本地工作区 ${aliasRaw} 变更`
  meta.missing = dirty ? [G.DIRTY_WORKTREE_NOT_DELIVERED] : []
  meta.extraCodes = dirty ? [G.DIRTY_WORKTREE_NOT_DELIVERED] : []
  if (st.dropped + un.dropped + ut.dropped + cpIn.dropped > 0) {
    meta.extraCodes = sortedUnique([...meta.extraCodes, G.UNSAFE_PATHS_DROPPED])
    meta.missing = sortedUnique([...meta.missing])
  }
  return {obs, meta, source}
}

function mergeMetaInto(target: MaterialMeta, extra: Partial<MaterialMeta>): void {
  target.urls = sortedUnique([...target.urls, ...(extra.urls ?? [])])
  target.claims = sortedUnique([...target.claims, ...(extra.claims ?? [])]).slice(0, 60)
  target.missing = sortedUnique([...target.missing, ...(extra.missing ?? [])])
  target.changedPaths = sortedUnique([...target.changedPaths, ...(extra.changedPaths ?? [])])
  target.dirtyPaths = sortedUnique([...target.dirtyPaths, ...(extra.dirtyPaths ?? [])])
  target.dirty = Boolean(target.dirty || extra.dirty)
  target.openItems = sortedUnique([...target.openItems, ...(extra.openItems ?? [])])
  const cm = new Map<string, EvidenceResult>()
  for (const c of [...target.checkResults, ...(extra.checkResults ?? [])]) {
    const prev = cm.get(c.id)
    cm.set(c.id, prev === 'FAIL' || c.result === 'FAIL' ? 'FAIL' : prev ?? c.result)
  }
  target.checkResults = [...cm.entries()].map(([id, result]) => ({id, result})).sort((a, b) => cmpStr(a.id, b.id))
  target.allGreenClaim = Boolean(target.allGreenClaim || extra.allGreenClaim)
  target.relatedFailedChecks = sortedUnique([...target.relatedFailedChecks, ...(extra.relatedFailedChecks ?? [])])
  target.pendingVerification = Boolean(target.pendingVerification || extra.pendingVerification)
  target.handoffKnown = Boolean(target.handoffKnown || extra.handoffKnown)
  if (!target.handoffId && extra.handoffId) target.handoffId = extra.handoffId
  if (!target.sourceSha && extra.sourceSha) target.sourceSha = extra.sourceSha
  if (!target.treeSha && extra.treeSha) target.treeSha = extra.treeSha
  target.hintTaskKeys = uniqueTaskKeys([...target.hintTaskKeys, ...(extra.hintTaskKeys ?? [])])
  target.extraCodes = sortedUnique([...target.extraCodes, ...(extra.extraCodes ?? [])])
  target.remoteFetched = Boolean(target.remoteFetched || extra.remoteFetched)
  if (!target.excerpt && extra.excerpt) target.excerpt = extra.excerpt
}

export type NormalizeMaterialsOptions = {
  scope: Scope
  anchor: Anchor
  knownHandoffs?: readonly Handoff[]
  trustedRepository?: string | null
  checkIds?: readonly string[]
  canUseRef?: (ref: Ref) => boolean
  remoteObservations?: readonly Observation[]
}

function cleanImportSourceForRepo(s: ImportSource, trustedRepo: string | null): ImportSource {
  if (s.kind === 'commit' || s.kind === 'pr' || s.kind === 'issue' || s.kind === 'comment') {
    if (!s.repository && trustedRepo) {
      const candidate = {...s, repository: trustedRepo}
      const p = parseImportSource(candidate)
      if (p.ok) return p.value
    }
  }
  return s
}

function sourceRepoOf(s: ImportSource): string | null {
  if ('repository' in s && typeof s.repository === 'string' && s.repository) return s.repository
  return null
}

function linkFromImportSource(s: ImportSource): VerifiableLink | null {
  switch (s.kind) {
    case 'githubRef': {
      const repo = s.repository
      const source = s
      return {url: `https://github.com/${repo}/tree/${s.ref.split('/').map(encodeURIComponent).join('/')}`, kind: 'branch', repository: repo, ref: s.ref, source}
    }
    case 'commit': {
      const repo = s.repository ?? ''
      if (!repo) return null
      return {url: `https://github.com/${repo}/commit/${s.sha}`, kind: 'commit', repository: repo, sha: s.sha, source: s}
    }
    case 'pr': {
      const repo = s.repository ?? ''
      if (!repo) return null
      return {url: `https://github.com/${repo}/pull/${s.number}`, kind: 'pr', repository: repo, number: s.number, source: s}
    }
    case 'issue': {
      const repo = s.repository ?? ''
      if (!repo) return null
      return {url: `https://github.com/${repo}/issues/${s.number}`, kind: 'issue', repository: repo, number: s.number, source: s}
    }
    case 'comment': {
      const repo = s.repository ?? ''
      if (!repo) return null
      return {url: s.number ? `https://github.com/${repo}/issues/${s.number}#issuecomment-${s.commentId}` : `https://github.com/${repo}/issues/comments/${s.commentId}`, kind: 'comment', repository: repo, commentId: s.commentId, ...(s.number ? {number: s.number} : {}), source: s}
    }
    default:
      return null
  }
}

export function normalizeExternalMaterials(input: ExternalMaterialInput, options: NormalizeMaterialsOptions): MaterialBundle {
  const sp = parseScope(options.scope)
  if (!sp.ok) throw new ExternalInputError('INVALID_SCOPE', sp.error.path)
  const scope = sp.value
  const ap = parseAnchor(options.anchor)
  if (!ap.ok) throw new ExternalInputError('INVALID_ANCHOR', ap.error.path)
  const anchor = ap.value
  const allKnownRaw = [...(options.knownHandoffs ?? [])]

  const trustedRepo = options.trustedRepository ?? null

  const obsById = new Map<string, {obs: Observation, meta: MaterialMeta}>()
  const importSourceMap = new Map<string, ImportSource>()
  const unverifiedMap = new Map<string, UnverifiedLink>()
  const extraGaps = new Set<string>()
  const handoffMap = new Map<string, Handoff>()

  let refsFilteredTotal = 0
  let deduplicatedCount = 0

  const addImportSource = (s: ImportSource) => {
    const p = parseImportSource(s)
    if (p.ok) importSourceMap.set(importSourceKey(p.value), p.value)
  }

  const upsertObservation = (obs: Observation, meta: MaterialMeta, countDuplicate: boolean, replaceFactsWithNew = false): void => {
    const prev = obsById.get(obs.stableId)
    if (!prev) {
      obsById.set(obs.stableId, {obs, meta})
      return
    }
    if (countDuplicate) deduplicatedCount++
    const mergedMeta = structuredClone(prev.meta)
    mergeMetaInto(mergedMeta, meta)
    const chosenObs = replaceFactsWithNew ? obs : (cmpStr(prev.obs.digest, obs.digest) <= 0 ? prev.obs : obs)
    obsById.set(obs.stableId, {obs: chosenObs, meta: mergedMeta})
  }

  const addLinkEntry = (l: VerifiableLink, sourceOrigin: string, countDuplicate: boolean) => {
    const repo = l.repository
    const refSrc = cleanImportSourceForRepo(l.source, trustedRepo)
    addImportSource(refSrc)
    const kind = sourceKindForLink(l)
    const stableId = stableIdForLink({...l, source: refSrc, repository: repo})
    const locator = observationLocatorForLink(l)
    const facts = factsForLink(l)
    const obs = buildObservationPure({
      sourceKind: kind, stableId, sourceRevision: 'ref-' + handoffPlanDigest(facts).slice(0, 24),
      scope, observedAt: anchor.observedAt, locator, facts,
    })
    const meta = baseMaterialMeta(stableId, kind, sourceOrigin, locator)
    meta.urls = [l.url]
    meta.remoteFetched = false
    meta.missing = [G.REMOTE_SOURCE_NOT_FETCHED]
    meta.extraCodes = [G.REMOTE_SOURCE_NOT_FETCHED]
    if (kind === 'commit' && l.sha) meta.sourceSha = l.sha
    meta.excerpt = l.url
    upsertObservation(obs, meta, countDuplicate)
  }

  const recordUnverifiedUrl = (rawUrl: string, addUnmatchedClue: boolean) => {
    const lr = extractGitHubLink(rawUrl, {trustedRepository: trustedRepo})
    if (!lr.ok) {
      if (lr.reason === 'FOREIGN_REPOSITORY') {
        unverifiedMap.set(lr.reason + '|' + lr.url, {url: lr.url, reason: lr.reason})
        extraGaps.add(G.FOREIGN_REPOSITORY_LINK_EXCLUDED)
        return
      }
      if (lr.reason === 'CREDENTIALS_IN_URL') {
        unverifiedMap.set(lr.reason + '|' + lr.url, {url: lr.url, reason: lr.reason})
        extraGaps.add(G.UNTRUSTED_LINK_IGNORED)
        return
      }
      if (lr.reason === 'SHORT_COMMIT_SHA') {
        extraGaps.add(G.SHORT_COMMIT_SHA_NOT_OBJECT_ID)
        extraGaps.add(G.NO_VERIFIABLE_LINKS)
        return
      }
      if (!lr.url.startsWith('http')) {
        extraGaps.add(G.UNTRUSTED_LINK_IGNORED)
        return
      }
      const safeU = lr.url.slice(0, 300)
      unverifiedMap.set(lr.reason + '|' + safeU, {url: safeU, reason: lr.reason})
      extraGaps.add(G.UNVERIFIED_EXTERNAL_LINK)
      if (addUnmatchedClue) {
        const d = handoffPlanDigest({externalUrl: safeU})
        const stableId = 'link-clue:' + d.slice(0, 24)
        const locator = locatorPathLocal(['links', d.slice(0, 24)])
        const obs = buildObservationPure({
          sourceKind: 'report', stableId, sourceRevision: 'ext-' + d.slice(0, 16),
          scope, observedAt: anchor.observedAt, locator,
          facts: {kind: 'externalLink', text: '外部未核实链接，未自动访问', externalLinkPresent: true},
        })
        const meta = baseMaterialMeta(stableId, 'report', 'external-link', locator)
        meta.missing = [G.NO_VERIFIABLE_LINKS, G.UNVERIFIED_EXTERNAL_LINK]
        meta.extraCodes = [G.UNVERIFIED_EXTERNAL_LINK]
        meta.excerpt = safeU
        upsertObservation(obs, meta, true)
      }
    } else {
      addLinkEntry(lr.link, 'url', true)
    }
  }

  const chosenReceipts = new Map<string, {receipt: Receipt, signature: string}>()

  const addReportText = (rawText: string, sourceOrigin: string, countDuplicate: boolean, defaultHandoffId: string | null) => {
    const knownCheckIds = new Set<string>(options.checkIds ?? [])
    for (const entry of chosenReceipts.values()) for (const c of entry.receipt.checks) knownCheckIds.add(c.id)
    const ext = extractReport(rawText, {
      trustedRepository: trustedRepo,
      ...(options.checkIds || chosenReceipts.size > 0 ? {checkIds: [...knownCheckIds]} : {}),
    })
    for (const g of ext.gaps) extraGaps.add(g)
    for (const u of ext.unverifiedLinks) {
      unverifiedMap.set(u.reason + '|' + u.url, u)
    }
    for (const s of ext.importSources) addImportSource(s)

    // Verifiable links inside a normal report become their own typed observations (deduped by stableId).
    for (const l of ext.links) addLinkEntry(l, 'report-link', false)

    const stableId = 'report:' + ext.reportId
    const locator = locatorPathLocal(['reports', ext.reportId])
    const handoffId = ext.handoffId ?? defaultHandoffId ?? null
    const hintKeys = hintKeysForHandoff(handoffId, allKnownRaw, scope)
    const oneLineRaw = redactHandoffText(rawText.replace(/\s+/g, ' ').trim(), 550) || ext.excerpt
    const facts: Record<string, unknown> = {
      kind: 'report', reportId: ext.reportId,
      title: ext.excerpt.slice(0, 80),
      text: oneLineRaw,
      changedFiles: ext.changedPaths, changedPaths: ext.changedPaths,
      allGreenClaim: ext.allGreenClaim, completionClaim: ext.completionClaim,
      linkCount: ext.links.length,
    }
    if (ext.commitSha) facts.sha = ext.commitSha
    if (handoffId) facts.handoffId = handoffId
    if (ext.repository) facts.repository = ext.repository.toLowerCase()

    const obs = buildObservationPure({
      sourceKind: 'report', stableId, sourceRevision: 'rev-' + ext.reportId,
      scope, observedAt: anchor.observedAt, locator, facts,
    })
    const meta = baseMaterialMeta(stableId, 'report', sourceOrigin, locator)
    meta.urls = ext.links.map(l => l.url)
    meta.claims = ext.claims
    meta.missing = ext.missing
    meta.changedPaths = ext.changedPaths
    meta.sourceSha = ext.commitSha
    meta.treeSha = ext.treeSha
    meta.openItems = ext.openItems
    meta.checkResults = ext.checkClaims
    meta.allGreenClaim = ext.allGreenClaim
    meta.handoffId = handoffId
    meta.hintTaskKeys = hintKeys
    meta.extraCodes = ext.gaps.filter(g => g === G.EMBEDDED_COMMAND_IGNORED || g === G.SHORT_COMMIT_SHA_NOT_OBJECT_ID)
    meta.excerpt = ext.excerpt
    upsertObservation(obs, meta, countDuplicate)
  }

  // Pre-pass 1: collect explicit JSON receipts/handoffs and their candidate ACL refs so cross-project is caught early.
  const receiptInputs: unknown[] = []
  if (input.receipt !== undefined && input.receipt !== null) receiptInputs.push(input.receipt)

  const isReceiptLikeObj = (o: Record<string, unknown>): boolean => {
    if (typeof o.kind === 'string' && (IMPORT_KIND_SET as Set<string>).has(o.kind)) return false
    return typeof o.handoffId === 'string' && ('checks' in o || 'changedPaths' in o || 'openItems' in o || 'receipt' in o || 'attemptId' in o)
  }

  const rawSourceItems: unknown[] = []
  if (input.source !== undefined && input.source !== null) rawSourceItems.push(input.source)
  if (Array.isArray(input.sources)) for (const s of input.sources) rawSourceItems.push(s)
  if (Array.isArray(input.urls)) for (const u of input.urls) rawSourceItems.push(u)
  if (input.url) rawSourceItems.push(input.url)

  for (const item of rawSourceItems) {
    if (isObj(item)) {
      if (item.kind === 'receipt') {
        // ImportSource receipt reference; may have pooled receipt body via input.receipt.
        continue
      }
      if (isObj(item.receipt) || isReceiptLikeObj(item) || (item.schemaVersion === 1 && typeof item.goal === 'string' && !('kind' in item))) {
        receiptInputs.push(item)
      }
    }
  }

  const normReceiptInputs: NormalizedReceiptValue[] = []
  for (const ri of receiptInputs) {
    const r = normalizeExternalReceipt(ri, {
      scope,
      knownHandoffs: allKnownRaw,
      ...(trustedRepo ? {trustedRepository: trustedRepo} : {}),
      ...(options.canUseRef ? {canUseRef: options.canUseRef} : {}),
    })
    if (!r.ok) throw new ExternalInputError(r.error.code, r.error.path)
    if (r.value.handoff) {
      if (r.value.handoff.scope.projectId !== scope.projectId) throw new ExternalInputError('CROSS_PROJECT_RECEIPT', 'handoff.scope.projectId')
      if (!allKnownRaw.some(h => h.handoffId === r.value.handoff!.handoffId)) allKnownRaw.push(r.value.handoff)
    }
    // Double-check against server-known cross-project handoffs even if envelope omitted handoff.
    if (r.value.receipt) {
      const kh = allKnownRaw.find(h => h.handoffId === r.value.receipt!.handoffId)
      if (kh && kh.scope.projectId !== scope.projectId) throw new ExternalInputError('CROSS_PROJECT_RECEIPT', 'handoffId')
      if (kh && kh.scope.repoId !== scope.repoId) throw new ExternalInputError('REPOSITORY_OUT_OF_SCOPE', 'handoffId')
    }
    normReceiptInputs.push(r.value)
    for (const g of r.value.gaps) extraGaps.add(g)
    refsFilteredTotal += r.value.refsFiltered
    for (const s of r.value.importSources) addImportSource(s)
    if (r.value.handoff) handoffMap.set(r.value.handoff.handoffId, r.value.handoff)
  }

  // Receipt pool dedup by (handoffId, attemptId) choosing canonical signature and reporting conflicts.
  const metaByReceiptKey = new Map<string, {flags: Set<string>, urls: Set<string>}>()
  for (const v of normReceiptInputs) {
    if (!v.receipt) continue
    const r = v.receipt
    const key = r.handoffId + '\u0000' + r.attemptId
    const sig = handoffPlanDigest(r)
    const existing = chosenReceipts.get(key)
    if (existing) {
      deduplicatedCount++
      if (existing.signature !== sig) extraGaps.add(G.DUPLICATE_RECEIPT_CONFLICT)
      if (sig < existing.signature) chosenReceipts.set(key, {receipt: r, signature: sig})
    } else {
      chosenReceipts.set(key, {receipt: r, signature: sig})
    }
    const slot = metaByReceiptKey.get(key) ?? {flags: new Set<string>(), urls: new Set<string>()}
    for (const f of [G.UNSAFE_PATHS_DROPPED, G.CONFLICTING_CHECK_RESULTS, G.RECEIPT_REFS_FILTERED, G.RECEIPT_ATTEMPT_ID_MISSING]) {
      if (v.gaps.includes(f)) slot.flags.add(f)
    }
    for (const u of v.urls) slot.urls.add(u)
    metaByReceiptKey.set(key, slot)
  }
  const chosenReceiptsArr = [...chosenReceipts.values()].map(x => x.receipt).sort((a, b) => cmpStr(a.handoffId + a.attemptId, b.handoffId + b.attemptId))

  // Top-level explicit handoffId must not silently bind to an unknown/cross-project handoff when store knows it.
  if (input.handoffId) {
    const kh = allKnownRaw.find(h => h.handoffId === input.handoffId)
    if (kh && kh.scope.projectId !== scope.projectId) throw new ExternalInputError('CROSS_PROJECT_RECEIPT', 'handoffId')
    if (kh && kh.scope.repoId !== scope.repoId) throw new ExternalInputError('REPOSITORY_OUT_OF_SCOPE', 'handoffId')
  }

  // Build receipt observations (one per canonical receipt).
  for (const r of chosenReceiptsArr) {
    const key = r.handoffId + '\u0000' + r.attemptId
    const km = metaByReceiptKey.get(key)!
    const complete = isCompleteReceipt(r)
    const handoffKnown = allKnownRaw.some(h => h.handoffId === r.handoffId && h.scope.projectId === scope.projectId)
    const hintKeys = hintKeysForHandoff(r.handoffId, allKnownRaw, scope)
    const stableId = `receipt:${r.handoffId}:${r.attemptId}`
    const locator = locatorPathLocal(['receipts', r.handoffId, r.attemptId])
    const passCount = r.checks.filter(c => c.result === 'PASS').length
    const failCount = r.checks.filter(c => c.result === 'FAIL').length
    const facts: Record<string, unknown> = {
      kind: 'receipt', handoffId: r.handoffId, attemptId: r.attemptId,
      changedPaths: r.changedPaths, changedFiles: r.changedPaths,
      passCount, failCount, openItemCount: r.openItems.length, complete,
      bodyProvided: true,
    }
    if (r.sourceSha) facts.sha = r.sourceSha
    const obs = buildObservationPure({
      sourceKind: 'receipt', stableId, sourceRevision: 'rec-' + handoffPlanDigest(r).slice(0, 24),
      scope, observedAt: anchor.observedAt, locator, facts,
    })
    const meta = baseMaterialMeta(stableId, 'receipt', 'receipt', locator)
    meta.urls = sortedUnique([...(km?.urls ?? new Set<string>())])
    const rc: string[] = [`回执回交声明 attemptId: ${r.attemptId}`]
    if (r.sourceSha) rc.push(`回执声明 sourceSha: ${r.sourceSha}`)
    if (r.openItems.length > 0) rc.push(`回执列出 ${r.openItems.length} 个未完成项`)
    for (const c of r.checks.slice(0, 30)) rc.push(`回执检查声明 ${c.id}: ${c.result}`)
    meta.claims = rc
    meta.missing = sortedUnique([
      ...(r.sourceSha == null ? [G.MISSING_COMMIT_SHA] : []),
      ...(r.treeSha == null ? [G.MISSING_TREE_SHA] : []),
      ...(r.checks.length === 0 ? [G.MISSING_CHECK_RESULTS] : []),
      ...(r.openItems.length > 0 ? [G.OPEN_ITEMS_REPORTED] : []),
      ...(!complete ? [G.INCOMPLETE_RECEIPT_PENDING_VERIFICATION] : []),
      ...(!handoffKnown ? [G.RECEIPT_HANDOFF_UNKNOWN] : []),
      G.MISSING_VERIFIER_RECEIPT,
    ])
    meta.changedPaths = r.changedPaths
    meta.sourceSha = r.sourceSha ?? null
    meta.treeSha = r.treeSha ?? null
    meta.openItems = r.openItems
    meta.checkResults = r.checks.map(c => ({id: c.id, result: c.result}))
    meta.allGreenClaim = r.checks.length > 0 && r.checks.every(c => c.result === 'PASS') && r.openItems.length === 0
    meta.relatedFailedChecks = r.checks.filter(c => c.result === 'FAIL').map(c => c.id)
    meta.pendingVerification = receiptDisposition(r) === 'PENDING_VERIFICATION' || !handoffKnown
    meta.handoffId = r.handoffId
    meta.handoffKnown = handoffKnown
    meta.hintTaskKeys = hintKeys
    meta.extraCodes = [
      ...(!complete ? [G.INCOMPLETE_RECEIPT_PENDING_VERIFICATION] : []),
      ...(!handoffKnown ? [G.RECEIPT_HANDOFF_UNKNOWN] : []),
      ...(km?.flags.has(G.CONFLICTING_CHECK_RESULTS) ? [G.CONFLICTING_CHECK_RESULTS] : []),
      ...(km?.flags.has(G.UNSAFE_PATHS_DROPPED) ? [G.UNSAFE_PATHS_DROPPED] : []),
      ...(km?.flags.has(G.RECEIPT_REFS_FILTERED) ? [G.RECEIPT_REFS_FILTERED] : []),
    ]
    meta.excerpt = redactHandoffText(`Receipt ${r.handoffId}/${r.attemptId} source=${r.sourceSha ?? 'none'} checks PASS=${passCount} FAIL=${failCount}`, 360)
    obsById.set(stableId, {obs, meta})
    addImportSource({kind: 'receipt', handoffId: r.handoffId, attemptId: r.attemptId})
  }

  // Receipt body missing reference-only receipts from {kind:'receipt', handoffId} that had no pooled body.
  const referencedReceiptOnly: {handoffId: string, attemptId?: string | undefined}[] = []
  for (const item of rawSourceItems) {
    if (isObj(item) && item.kind === 'receipt' && typeof item.handoffId === 'string') {
      referencedReceiptOnly.push({handoffId: item.handoffId, ...(typeof item.attemptId === 'string' ? {attemptId: item.attemptId} : {})})
    }
  }

  for (const ref of referencedReceiptOnly) {
    const hasBody = ref.attemptId
      ? chosenReceiptsArr.some(r => r.handoffId === ref.handoffId && r.attemptId === ref.attemptId)
      : chosenReceiptsArr.some(r => r.handoffId === ref.handoffId)
    if (hasBody) continue
    const kh = allKnownRaw.find(h => h.handoffId === ref.handoffId) ?? null
    if (kh && kh.scope.projectId !== scope.projectId) throw new ExternalInputError('CROSS_PROJECT_RECEIPT', 'handoffId')
    const handoffKnown = kh !== null
    const attemptPart = ref.attemptId ?? 'unresolved'
    const stableId = `receipt:${ref.handoffId}:${attemptPart}`
    const locator = locatorPathLocal(['receipts', ref.handoffId, attemptPart])
    const obs = buildObservationPure({
      sourceKind: 'receipt', stableId, sourceRevision: 'ref-' + handoffPlanDigest({handoffId: ref.handoffId, attemptId: attemptPart}).slice(0, 24),
      scope, observedAt: anchor.observedAt, locator,
      facts: {kind: 'receipt', handoffId: ref.handoffId, ...(ref.attemptId ? {attemptId: ref.attemptId} : {}), referenceOnly: true, bodyProvided: false},
    })
    const meta = baseMaterialMeta(stableId, 'receipt', 'receipt', locator)
    meta.pendingVerification = true
    meta.handoffId = ref.handoffId
    meta.handoffKnown = handoffKnown
    meta.hintTaskKeys = hintKeysForHandoff(ref.handoffId, allKnownRaw, scope)
    meta.missing = sortedUnique([G.RECEIPT_BODY_NOT_PROVIDED, G.RECEIPT_HANDOFF_UNKNOWN, G.MISSING_COMMIT_SHA, G.MISSING_TREE_SHA, G.MISSING_CHECK_RESULTS, G.INCOMPLETE_RECEIPT_PENDING_VERIFICATION])
    meta.extraCodes = sortedUnique([G.RECEIPT_BODY_NOT_PROVIDED, ...(handoffKnown ? [] : [G.RECEIPT_HANDOFF_UNKNOWN]), G.INCOMPLETE_RECEIPT_PENDING_VERIFICATION])
    meta.excerpt = `仅收到回执 ID 引用 ${ref.handoffId}（未提供回执正文）`
    upsertObservation(obs, meta, false)
    const rpRef = parseImportSource({kind: 'receipt', handoffId: ref.handoffId, ...(ref.attemptId ? {attemptId: ref.attemptId} : {})})
    if (rpRef.ok) addImportSource(rpRef.value)
  }

  // Explicit handoff.json bodies alone (recognized in receipt normalization) produce context entries.
  for (const v of normReceiptInputs) {
    if (v.handoff && !v.receipt && typeof v.handoff.handoffId === 'string') {
      handoffMap.set(v.handoff.handoffId, v.handoff)
    }
  }

  // Shorthand top-level fields
  const topBranch = typeof input.branch === 'string' ? input.branch.trim() : ''
  if (topBranch) {
    const srcCandidate: Record<string, unknown> = {kind: 'githubRef', repository: trustedRepo ?? 'local/repo', ref: topBranch}
    const p = parseImportSource(srcCandidate)
    if (!p.ok) throw new ExternalInputError('INVALID_INPUT', 'branch')
    if (trustedRepo) {
      const l: VerifiableLink = {url: `https://github.com/${trustedRepo}/tree/${topBranch.split('/').map(encodeURIComponent).join('/')}`, kind: 'branch', repository: trustedRepo, ref: topBranch, source: p.value}
      addLinkEntry(l, 'branch', false)
    } else {
      const stableId = `branch:${scope.repoId}:${topBranch}`
      const locator = locatorPathLocal(['branches', ...topBranch.split('/')])
      const obs = buildObservationPure({
        sourceKind: 'githubRef', stableId, sourceRevision: 'branch-' + handoffPlanDigest({topBranch}).slice(0, 16),
        scope, observedAt: anchor.observedAt, locator,
        facts: {kind: 'githubRef', ref: topBranch, branch: topBranch, referenceOnly: true},
      })
      const meta = baseMaterialMeta(stableId, 'githubRef', 'branch', locator)
      meta.missing = [G.REMOTE_SOURCE_NOT_FETCHED]
      meta.extraCodes = [G.REMOTE_SOURCE_NOT_FETCHED]
      meta.excerpt = `分支 ${topBranch}`
      upsertObservation(obs, meta, false)
    }
  }
  if (input.commit !== undefined && input.commit !== null) {
    const c = input.commit
    const obj = typeof c === 'string' ? {kind: 'commit', sha: c, ...(trustedRepo ? {repository: trustedRepo} : {})}
      : isObj(c) ? {...c, kind: 'commit'} : null
    const p = obj ? parseImportSource(obj) : {ok: false as const}
    if (!p.ok || p.value.kind !== 'commit') throw new ExternalInputError('INVALID_INPUT', 'commit')
    handleImportSourceItem(p.value, 'commit')
  }
  for (const [field, kind] of [['pr', 'pr'], ['issue', 'issue'], ['comment', 'comment']] as const) {
    const v = input[field]
    if (v === undefined || v === null) continue
    if (typeof v === 'string' && /^https?:\/\//i.test(v)) { recordUnverifiedUrl(v, true); continue }
    let obj: Record<string, unknown> | null = null
    if (typeof v === 'number') obj = kind === 'comment' ? {kind, commentId: v} : {kind, number: v}
    else if (isObj(v)) obj = {...v, kind}
    if (!obj) throw new ExternalInputError('INVALID_INPUT', field)
    if (!obj.repository && trustedRepo) obj.repository = trustedRepo
    const p = parseImportSource(obj)
    if (!p.ok) throw new ExternalInputError('INVALID_INPUT', field)
    handleImportSourceItem(p.value, kind)
  }

  function handleImportSourceItem(s: ImportSource, origin: string): void {
    // Enforce trusted repository and scope repoId (never import another repository's numbers as in-scope facts).
    const sRepo = sourceRepoOf(s)
    if (sRepo && trustedRepo && sRepo.toLowerCase() !== trustedRepo.toLowerCase()) {
      const safeU = `https://github.com/${sRepo}`
      unverifiedMap.set('FOREIGN_REPOSITORY|' + safeU, {url: safeU, reason: 'FOREIGN_REPOSITORY'})
      extraGaps.add(G.FOREIGN_REPOSITORY_LINK_EXCLUDED)
      return
    }
    if ('repoId' in s && s.repoId && s.repoId !== scope.repoId) {
      extraGaps.add('SOURCE_OUT_OF_SCOPE')
      return
    }
    const filled = cleanImportSourceForRepo(s, trustedRepo)
    const l = linkFromImportSource(filled)
    if (l) {
      addLinkEntry(l, origin, true)
      return
    }
    if (s.kind === 'worktree') {
      const w = normalizeWorktreeEntry(s as unknown as Record<string, unknown>, scope, anchor, 'worktree')
      addImportSource(s)
      upsertObservation(w.obs, w.meta, false)
      return
    }
    if (s.kind === 'report') {
      addImportSource(s)
      const repSrc = s as Extract<ImportSource, {kind: 'report'}>
      const d = handoffPlanDigest({reportId: repSrc.reportId})
      const stableId = `report:${repSrc.reportId}`
      const locator = locatorPathLocal(['reports', String(d).slice(0, 16)])
      const obs = buildObservationPure({
        sourceKind: 'report', stableId, sourceRevision: 'import-' + d.slice(0, 16),
        scope, observedAt: anchor.observedAt, locator,
        facts: {kind: 'report', reportId: repSrc.reportId, title: '外部报告引用 ' + repSrc.reportId, text: '报告引用待核对'},
      })
      const meta = baseMaterialMeta(stableId, 'report', 'report-ref', locator)
      meta.missing = [G.RECEIPT_BODY_NOT_PROVIDED, G.NO_VERIFIABLE_LINKS, G.MISSING_VERIFIER_RECEIPT]
      meta.excerpt = `报告引用 ${repSrc.reportId}`
      upsertObservation(obs, meta, true)
    }
  }

  for (const rawItem of rawSourceItems) {
    if (typeof rawItem === 'string') {
      const s = rawItem.trim()
      if (!s) continue
      if (/^https?:\/\//i.test(s)) { recordUnverifiedUrl(s, true); continue }
      if (OBJECT_ID_RE.test(s)) {
        const obj: Record<string, unknown> = {kind: 'commit', sha: s.toLowerCase(), ...(trustedRepo ? {repository: trustedRepo} : {})}
        const p = parseImportSource(obj)
        if (p.ok) handleImportSourceItem(p.value, 'commit')
        continue
      }
      if (!/\s/.test(s) && refNameValidForImport(s, trustedRepo)) {
        if (trustedRepo) {
          const p = parseImportSource({kind: 'githubRef', repository: trustedRepo, ref: s})
          if (p.ok) handleImportSourceItem(p.value, 'branch')
        } else {
          const stableId = `branch:${scope.repoId}:${s}`
          const locator = locatorPathLocal(['branches', ...s.split('/')])
          const obs = buildObservationPure({
            sourceKind: 'githubRef', stableId, sourceRevision: 'branch-' + handoffPlanDigest({s}).slice(0, 16),
            scope, observedAt: anchor.observedAt, locator,
            facts: {kind: 'githubRef', ref: s, branch: s, referenceOnly: true},
          })
          const meta = baseMaterialMeta(stableId, 'githubRef', 'branch', locator)
          meta.missing = [G.REMOTE_SOURCE_NOT_FETCHED]
          meta.extraCodes = [G.REMOTE_SOURCE_NOT_FETCHED]
          meta.excerpt = `分支 ${s}`
          upsertObservation(obs, meta, true)
        }
        continue
      }
      addReportText(s, 'report', true, null)
      continue
    }
    if (!isObj(rawItem)) throw new ExternalInputError('INVALID_INPUT', 'sources')
    const kindVal = rawItem.kind
    if (kindVal === 'branch') {
      const ref = typeof rawItem.ref === 'string' ? rawItem.ref : typeof rawItem.branch === 'string' ? rawItem.branch : ''
      if (!ref || !refNameValidForImport(ref, trustedRepo)) throw new ExternalInputError('INVALID_INPUT', 'sources.branch')
      const bp = parseImportSource({kind: 'githubRef', repository: (typeof rawItem.repository === 'string' && rawItem.repository) || trustedRepo || 'local/repo', ref})
      if (!bp.ok) throw new ExternalInputError('INVALID_INPUT', 'sources.branch')
      handleImportSourceItem(bp.value, 'branch')
      continue
    }
    if (kindVal === 'local') {
      const w = normalizeWorktreeEntry(rawItem, scope, anchor, 'local')
      upsertObservation(w.obs, w.meta, true)
      addImportSource(w.source)
      continue
    }
    if (kindVal === 'worktree') {
      if (typeof rawItem.alias !== 'string' || !HANDLE_RE.test(rawItem.alias)) throw new ExternalInputError('INVALID_LOCAL_ALIAS', 'sources.worktree.alias')
      const w = normalizeWorktreeEntry(rawItem, scope, anchor, 'worktree')
      upsertObservation(w.obs, w.meta, true)
      addImportSource(w.source)
      continue
    }
    if (kindVal === 'receipt') {
      const p = parseImportSource(rawItem)
      if (!p.ok || p.value.kind !== 'receipt') throw new ExternalInputError('INVALID_INPUT', 'sources.receipt')
      handleImportSourceItem(p.value, 'receipt')
      // Reference-only handling already emitted above; handleImportSourceItem ignores kind receipt in linkFrom -> ensure nothing dropped.
      continue
    }
    if (kindVal === 'report') {
      const textField = typeof rawItem.text === 'string' ? rawItem.text : typeof rawItem.body === 'string' ? rawItem.body : null
      if (textField !== null) { addReportText(textField, 'report', true, null); continue }
      const p = parseImportSource(rawItem)
      if (!p.ok) throw new ExternalInputError('INVALID_INPUT', 'sources.report')
      handleImportSourceItem(p.value, 'report')
      continue
    }
    if (kindVal && (IMPORT_KIND_SET as Set<string>).has(String(kindVal))) {
      const p = parseImportSource(rawItem)
      if (!p.ok) throw new ExternalInputError('INVALID_INPUT', 'sources.item')
      handleImportSourceItem(p.value, String(kindVal))
      continue
    }
    if (isReceiptLikeObj(rawItem)) {
      // Already normalized in receipt pre-pass (and de-duplicated by receipt key).
      continue
    }
    if (typeof rawItem.text === 'string') {
      addReportText(rawItem.text, 'report', true, null)
      continue
    }
    if (typeof rawItem.url === 'string') {
      recordUnverifiedUrl(rawItem.url, true)
      continue
    }
    if (rawItem.schemaVersion === 1 && typeof rawItem.goal === 'string') continue
    throw new ExternalInputError('INVALID_INPUT', 'sources.item')
  }

  // Fix handleImportSourceItem for kind 'receipt' so it doesn't throw/drop ImportSource registration:
  // (receipt reference observations were already materialized from referencedReceiptOnly above.)

  // Explicit text / report fields
  const reportTextVal = typeof input.text === 'string' ? input.text : (typeof input.report === 'string' ? input.report : null)
  if (reportTextVal !== null && reportTextVal.trim().length > 0) {
    addReportText(reportTextVal, 'report', false, typeof input.handoffId === 'string' ? input.handoffId : null)
  }

  // Local change field
  if (input.local) {
    const w = normalizeWorktreeEntry(input.local, scope, anchor, 'local')
    upsertObservation(w.obs, w.meta, true)
    addImportSource(w.source)
  }

  // Associate related receipt failing checks with report items submitted in the same batch (claim conflict across channels).
  const failedReceiptChecks = sortedUnique(chosenReceiptsArr.flatMap(r => r.checks.filter(c => c.result === 'FAIL').map(c => c.id)))
  for (const entry of obsById.values()) {
    if (entry.meta.sourceKind === 'report' && failedReceiptChecks.length > 0) {
      entry.meta.relatedFailedChecks = sortedUnique([...entry.meta.relatedFailedChecks, ...failedReceiptChecks])
    }
  }

  // Merge remote port observations (C02 reads): replace reference placeholders by stableId, dedupe.
  for (const rawObs of options.remoteObservations ?? []) {
    const op = parseObservation(rawObs)
    if (!op.ok) { extraGaps.add('INVALID_REMOTE_OBSERVATION'); continue }
    const o = op.value
    if (o.scope.projectId !== scope.projectId || o.scope.versionId !== scope.versionId || o.scope.repoId !== scope.repoId) {
      extraGaps.add('SOURCE_OUT_OF_SCOPE')
      continue
    }
    const existing = obsById.get(o.stableId)
    if (existing) {
      existing.obs = o
      existing.meta.remoteFetched = true
      existing.meta.missing = existing.meta.missing.filter(m => m !== G.REMOTE_SOURCE_NOT_FETCHED)
      existing.meta.extraCodes = existing.meta.extraCodes.filter(c => c !== G.REMOTE_SOURCE_NOT_FETCHED)
      applyObservationFactsToMeta(o, existing.meta)
    } else {
      const meta = metaFromObservation(o, scope)
      meta.remoteFetched = true
      obsById.set(o.stableId, {obs: o, meta})
    }
  }

  for (const e of obsById.values()) if (e.meta.sourceKind === 'worktree' && e.meta.dirty) extraGaps.add(G.DIRTY_WORKTREE_NOT_DELIVERED)
  const sortedEntries = [...obsById.values()].sort((a, b) => cmpStr(a.obs.stableId, b.obs.stableId))
  const observations = sortedEntries.map(e => e.obs)
  const materials = sortedEntries.map(e => e.meta)
  const receiptsFinal = chosenReceiptsArr

  const handoffsFinal = [...handoffMap.values()]
    .filter(h => h.scope.projectId === scope.projectId)
    .sort((a, b) => cmpStr(a.handoffId, b.handoffId))

  return {
    observations,
    receipts: receiptsFinal,
    handoffs: handoffsFinal,
    materials,
    importSources: [...importSourceMap.values()].sort((a, b) => cmpStr(importSourceKey(a), importSourceKey(b))),
    unverifiedLinks: [...unverifiedMap.values()].sort((a, b) => cmpStr(a.reason, b.reason) || cmpStr(a.url, b.url)),
    extraGaps: sortedUnique([...extraGaps]),
    refsFiltered: refsFilteredTotal,
    deduplicatedCount,
  }
}

const IMPORT_KIND_SET = new Set<string>(['githubRef', 'commit', 'pr', 'issue', 'comment', 'report', 'worktree', 'receipt'])

function applyObservationFactsToMeta(o: Observation, meta: MaterialMeta): void {
  const f = factsOfObservation(o) ?? {}
  if (o.sourceKind === 'worktree' || o.sourceKind === 'commit' || f.kind === 'worktree') {
    const st = strArrOf(f.staged).map(normalizeSafeRepoPath).filter((s): s is string => s !== null)
    const un = strArrOf(f.unstaged).map(normalizeSafeRepoPath).filter((s): s is string => s !== null)
    const ut = strArrOf(f.untracked).map(normalizeSafeRepoPath).filter((s): s is string => s !== null)
    const dirty = f.dirty === true || st.length + un.length + ut.length > 0
    if (dirty) {
      meta.dirty = true
      meta.dirtyPaths = sortedUnique([...meta.dirtyPaths, ...st, ...un, ...ut])
      if (!meta.missing.includes(G.DIRTY_WORKTREE_NOT_DELIVERED)) meta.missing = sortedUnique([...meta.missing, G.DIRTY_WORKTREE_NOT_DELIVERED])
      if (!meta.extraCodes.includes(G.DIRTY_WORKTREE_NOT_DELIVERED)) meta.extraCodes = sortedUnique([...meta.extraCodes, G.DIRTY_WORKTREE_NOT_DELIVERED])
    }
    const cpaths = strArrOf(f.committedPaths ?? f.changedFiles).map(normalizeSafeRepoPath).filter((s): s is string => s !== null)
    meta.changedPaths = sortedUnique([...meta.changedPaths, ...cpaths])
    const headOrCommit = strOf(f.headSha) ?? strOf(f.sha) ?? strOf(f.commit)
    if (headOrCommit && OBJECT_ID_RE.test(headOrCommit)) meta.sourceSha = headOrCommit.toLowerCase()
  } else {
    const sha = strOf(f.sha) ?? strOf(f.headSha)
    if (sha && OBJECT_ID_RE.test(sha)) meta.sourceSha = sha.toLowerCase()
    const tree = strOf(f.treeSha)
    if (tree && OBJECT_ID_RE.test(tree)) meta.treeSha = tree.toLowerCase()
    const cpaths = strArrOf(f.changedFiles ?? f.changedPaths).map(normalizeSafeRepoPath).filter((s): s is string => s !== null)
    if (cpaths.length > 0) meta.changedPaths = sortedUnique([...meta.changedPaths, ...cpaths])
  }
}

function metaFromObservation(o: Observation, scope: Scope): MaterialMeta {
  const meta = baseMaterialMeta(o.stableId, o.sourceKind, 'remote-observation', o.locator)
  const f = factsOfObservation(o)
  if (f) {
    meta.excerpt = redactHandoffText(strOf(f.title) ?? strOf(f.messageSummary) ?? o.stableId, 360)
    applyObservationFactsToMeta(o, meta)
    const repo = strOf(f.repository)
    if (repo && (o.sourceKind === 'pr' || o.sourceKind === 'issue' || o.sourceKind === 'commit' || o.sourceKind === 'comment')) {
      const num = numOf(f.number)
      const sha = strOf(f.sha)
      const cid = numOf(f.id) ?? numOf(f.commentId)
      if (o.sourceKind === 'pr' && num) meta.urls = [`https://github.com/${repo}/pull/${num}`]
      else if (o.sourceKind === 'issue' && num) meta.urls = [`https://github.com/${repo}/issues/${num}`]
      else if (o.sourceKind === 'commit' && sha && OBJECT_ID_RE.test(sha)) meta.urls = [`https://github.com/${repo}/commit/${sha}`]
      else if (o.sourceKind === 'comment' && cid) meta.urls = [`https://github.com/${repo}/issues/comments/${cid}`]
    }
  } else {
    meta.excerpt = redactHandoffText(o.changeSummary, 360)
    meta.claims = [redactHandoffText(o.changeSummary, 300)]
  }
  void scope
  return meta
}

export function tryNormalizeExternalMaterials(input: ExternalMaterialInput, options: NormalizeMaterialsOptions):
  {ok: true, value: MaterialBundle} | {ok: false, error: {code: string, path: string}} {
  try {
    return {ok: true, value: normalizeExternalMaterials(input, options)}
  } catch (e) {
    if (e instanceof ExternalInputError) return {ok: false, error: {code: e.code, path: e.path}}
    const msg = e instanceof Error ? e.message : String(e)
    return {ok: false, error: {code: 'MATERIAL_NORMALIZE_FAILED', path: msg.slice(0, 120)}}
  }
}

// ---- Pure preview view + decisions assembly (returns exact C01 Proposal + decisions) ----
export type ReconcileViewLike = {
  proposal: Proposal
  matchDetails: readonly {sourceId: string, taskKey: TaskKey, basis: MatchBasis, reasons: readonly string[]}[]
  conflictDetails: readonly {sourceId: string, reason: string, candidates: readonly TaskKey[], reasons: readonly string[]}[]
  tasks: readonly {taskKey: TaskKey, progress: WorkProgress, reconciliation: ReconciliationStatus, codes: readonly string[], reasons: readonly string[]}[]
  coverage: Coverage
  mappingFrozen: boolean
  pendingDecisions?: readonly PendingDecision[]
}

export type BuildExternalPreviewViewInput = {
  scope: Scope
  anchor: Anchor
  reconcile: ReconcileViewLike
  observations: readonly Observation[]
  materials?: readonly MaterialMeta[]
  extraGaps?: readonly string[]
  decisions?: readonly PreviewDecision[]
  expectedRevision?: number
  ttlMs?: number
  expiresAt?: string
  extraFailedChecks?: Readonly<Record<string, readonly string[]>>
}

export type ExternalPreviewView = {
  schemaVersion: 1
  proposal: Proposal
  items: ReceiptPreviewItem[]
  decisions: PreviewDecision[]
  claimConflicts: ClaimConflict[]
  allClaimConflicts: ClaimConflict[]
  pendingClues: PendingClue[]
  pendingDecisions: PendingDecision[]
  readyForConfirmation: boolean
  coverage: Coverage
  mappingFrozen: boolean
}

function bestBasisOf(bases: readonly MatchBasis[]): MatchBasis | null {
  if (bases.includes('EXPLICIT')) return 'EXPLICIT'
  if (bases.includes('REGISTERED')) return 'REGISTERED'
  if (bases.includes('SUGGESTED')) return 'SUGGESTED'
  return null
}

function decisionSummaryOf(d: PreviewDecision): NonNullable<ReceiptPreviewItem['decision']> {
  return {
    decisionId: d.decisionId,
    action: d.action,
    decidedBy: d.decidedBy,
    origin: 'HUMAN',
    reason: d.reason,
    decidedAt: d.decidedAt,
  }
}

const ITEM_GAP_CODES_FROM_CODES = new Set<string>([
  G.INCOMPLETE_RECEIPT_PENDING_VERIFICATION, G.RECEIPT_HANDOFF_UNKNOWN, G.CONFLICTING_CHECK_RESULTS,
  G.DUPLICATE_RECEIPT_CONFLICT, G.UNSAFE_PATHS_DROPPED, G.RECEIPT_REFS_FILTERED,
])

export function buildExternalPreviewView(input: BuildExternalPreviewViewInput): ExternalPreviewView {
  const scopeP = parseScope(input.scope)
  if (!scopeP.ok) throw new ExternalInputError('INVALID_SCOPE', scopeP.error.path)
  const scope = scopeP.value
  const anchorP = parseAnchor(input.anchor)
  if (!anchorP.ok) throw new ExternalInputError('INVALID_ANCHOR', anchorP.error.path)
  const anchor = anchorP.value
  const baseProposalP = parseProposal(input.reconcile.proposal)
  if (!baseProposalP.ok) throw new ExternalInputError('INVALID_PROPOSAL', baseProposalP.error.path)
  const baseProposal = baseProposalP.value

  const obsMap = new Map<string, Observation>()
  const sourceIds = new Set<string>()
  for (const o of input.observations) {
    if (o.scope.projectId !== scope.projectId || o.scope.versionId !== scope.versionId || o.scope.repoId !== scope.repoId) continue
    obsMap.set(o.stableId, o)
    sourceIds.add(o.stableId)
  }
  for (const m of input.materials ?? []) sourceIds.add(m.sourceId)
  for (const m of baseProposal.matches) sourceIds.add(m.sourceId)
  for (const u of baseProposal.unmatched) sourceIds.add(u)
  for (const c of baseProposal.conflicts) sourceIds.add(c.sourceId)

  const metaById = new Map<string, MaterialMeta>()
  for (const m of input.materials ?? []) metaById.set(m.sourceId, m)

  const tasksByKey = new Map<string, ReconcileViewLike['tasks'][number]>()
  for (const t of input.reconcile.tasks) tasksByKey.set(reportTaskKeyString(t.taskKey), t)

  const baseItems: ReceiptPreviewItem[] = []
  const allClaimConflicts: ClaimConflict[] = []

  for (const sourceId of [...sourceIds].sort(cmpStr)) {
    const o = obsMap.get(sourceId) ?? null
    const meta = metaById.get(sourceId) ?? (o ? metaFromObservation(o, scope) : null)
    const matches = baseProposal.matches.filter(m => m.sourceId === sourceId)
    const baseTaskKeys = uniqueTaskKeys(matches.map(m => m.taskKey))
    const basis = bestBasisOf(matches.map(m => m.basis))
    const mappingConflicts = baseProposal.conflicts.filter(c => c.sourceId === sourceId)
    const conflictCandidates = uniqueTaskKeys(mappingConflicts.flatMap(c => c.candidates))

    const reasons: string[] = []
    for (const md of input.reconcile.matchDetails) if (md.sourceId === sourceId) reasons.push(...md.reasons)
    for (const cd of input.reconcile.conflictDetails) if (cd.sourceId === sourceId) reasons.push(...cd.reasons)
    if (mappingConflicts.some(c => c.reason === 'CROSS_VERSION_TASK_KEY')) reasons.push('来源显式关联其他版本任务，跨版本映射必须由人确认')
    const cleanReasons = sortedUnique(reasons.map(r => redactHandoffText(r, 300)).filter(Boolean))

    const taskAssessment = baseTaskKeys.length > 0 ? tasksByKey.get(reportTaskKeyString(baseTaskKeys[0]!)) ?? null : null
    const codes = taskAssessment ? sortedUnique(taskAssessment.codes) : []
    const sourceKind: ImportSourceKind = o ? o.sourceKind : (meta ? meta.sourceKind : 'report')

    const changedPaths = meta ? meta.changedPaths : []
    const dirtyPaths = meta ? meta.dirtyPaths : []
    const dirty = meta ? meta.dirty : false
    const sourceSha = meta ? meta.sourceSha : (o?.sourceKind === 'commit' && o.sourceRevision ? (OBJECT_ID_RE.test(o.sourceRevision) ? o.sourceRevision : null) : null)
    const treeSha = meta ? meta.treeSha : null
    const anchorMatchesSource = sourceSha ? sourceSha === anchor.headSha : null

    const item: ReceiptPreviewItem = {
      sourceId,
      sourceKind,
      sourceOrigin: meta ? meta.sourceOrigin : 'observation',
      category: mappingConflicts.length > 0 ? 'CONFLICT' : baseProposal.unmatched.includes(sourceId as Id) ? 'PENDING_CLASSIFICATION' : 'MATCHED',
      basis,
      reasons: cleanReasons.length > 0 ? cleanReasons : [basis ? '按来源匹配规则关联，需人工确认' : '未自动匹配到任务，待人工归类'],
      codes: sortedUnique([
        ...codes,
        ...(meta ? meta.extraCodes : []),
      ]),
      locator: o ? o.locator : (meta ? meta.locator : 'sources/' + encodeURIComponent(sourceId)),
      urls: meta ? sortedUnique(meta.urls) : [],
      taskKey: baseTaskKeys[0] ?? null,
      taskKeys: baseTaskKeys,
      previousTaskKeys: baseTaskKeys,
      candidates: conflictCandidates.length > 0 ? conflictCandidates : uniqueTaskKeys((meta ? meta.hintTaskKeys : []).filter(k => k.projectId === scope.projectId && k.versionId === scope.versionId)),
      pendingClassification: mappingConflicts.length === 0 && (baseProposal.unmatched.includes(sourceId as Id) || (meta?.pendingVerification ?? false) || (matches.length > 0 && matches.every(m => m.basis === 'SUGGESTED'))),
      pendingReason: mappingConflicts.length > 0 ? '存在映射冲突，需人工裁决' : (meta?.pendingVerification ? '材料不完整或未绑定已知交接，待核实' : null),
      pendingVerification: meta ? meta.pendingVerification : false,
      excluded: false,
      rebound: false,
      conflicted: mappingConflicts.length > 0,
      conflicts: sortedUnique(mappingConflicts.map(c => c.reason)),
      difference: {
        changedPaths, dirtyPaths, dirty, sourceSha, treeSha,
        baseSha: anchor.baseSha, headSha: anchor.headSha,
        anchorMatchesSource,
        summary: redactHandoffText((changedPaths.length ? `变更 ${changedPaths.length} 个已提交/记录路径` : '无已提交路径记录') + (dirtyPaths.length ? `；另有 ${dirtyPaths.length} 个未提交路径` : ''), 200),
      },
      claims: meta ? meta.claims : [],
      excerpt: meta ? (meta.excerpt || (o && !o.changeSummary.startsWith('{') ? redactHandoffText(o.changeSummary, 360) : '')) : '',
      checkResults: meta ? meta.checkResults : [],
      missing: meta ? meta.missing : [],
      openItems: meta ? meta.openItems : [],
      progress: taskAssessment ? taskAssessment.progress : null,
      reconciliation: taskAssessment ? taskAssessment.reconciliation : null,
      decision: null,
      clueId: null,
      verifierProof: false,
    }

    // Detect claim-all-green vs failing checks conflict (report's own FAIL checks, related receipt FAIL, or server verifier FAIL).
    const allGreen = meta ? meta.allGreenClaim : false
    const failedFromChecks = item.checkResults.filter(c => c.result === 'FAIL').map(c => c.id)
    const extraFails = input.extraFailedChecks?.[sourceId] ?? []
    const failedChecks = sortedUnique([...failedFromChecks, ...(meta ? meta.relatedFailedChecks : []), ...extraFails])
    if (allGreen && failedChecks.length > 0) {
      const candidates = baseTaskKeys.length > 0 ? baseTaskKeys : uniqueTaskKeys(meta ? meta.hintTaskKeys : [])
      const cc: ClaimConflict = {
        sourceId,
        code: CLAIM_CONFLICT_CODE,
        candidates,
        failedChecks,
        claimLabels: item.claims.slice(0, 5),
        reasons: ['回交报告/材料声称全绿（全部通过），但存在检查失败或冲突证据；显示冲突且不得据此判定完成'],
      }
      allClaimConflicts.push(cc)
      item.codes = sortedUnique([...item.codes, CLAIM_CONFLICT_CODE])
    }

    baseItems.push(item)
  }

  return finalizeProjectedView({
    scope, anchor, baseProposal, baseItems, allClaimConflicts,
    decisions: input.decisions ?? [],
    coverage: input.reconcile.coverage,
    mappingFrozen: input.reconcile.mappingFrozen,
    extraGaps: input.extraGaps ?? [],
    expectedRevision: input.expectedRevision ?? input.anchor.revision,
    ...(input.ttlMs !== undefined ? {ttlMs: input.ttlMs} : {}),
    ...(input.expiresAt !== undefined ? {expiresAt: input.expiresAt} : {}),
    tasks: input.reconcile.tasks,
    basePendingDecisions: input.reconcile.pendingDecisions ?? [],
  })
}

type FinalizedView = ExternalPreviewView & {rejected: {decisionId: string, code: string}[]}

function finalizeProjectedView(input: {
  scope: Scope
  anchor: Anchor
  baseProposal: Proposal
  baseItems: readonly ReceiptPreviewItem[]
  allClaimConflicts: readonly ClaimConflict[]
  decisions: readonly PreviewDecision[]
  coverage: Coverage
  mappingFrozen: boolean
  extraGaps: readonly string[]
  expectedRevision: number
  ttlMs?: number
  expiresAt?: string
  tasks?: ReconcileViewLike['tasks']
  basePendingDecisions: readonly PendingDecision[]
}): FinalizedView {
  const {scope, anchor, baseProposal} = input

  const bySource = new Map<string, PreviewDecision>()
  const rejected: {decisionId: string, code: string}[] = []
  for (const d of input.decisions) {
    if (!d || typeof d.sourceId !== 'string' || !(DECISION_ACTIONS as readonly string[]).includes(d.action)) {
      rejected.push({decisionId: d && typeof d.decisionId === 'string' ? d.decisionId : '', code: 'INVALID_DECISION'})
      continue
    }
    if (d.action !== 'EXCLUDE') {
      const keys = Array.isArray(d.taskKeys) ? d.taskKeys : []
      let bad = keys.length === 0 && d.action !== 'CLASSIFY'
      for (const k of keys) {
        const p = parseTaskKey(k)
        if (!p.ok || p.value.projectId !== scope.projectId || p.value.versionId !== scope.versionId) bad = true
      }
      if (bad) {
        rejected.push({decisionId: String(d.decisionId ?? ''), code: 'DECISION_TARGET_OUT_OF_SCOPE'})
        continue
      }
    }
    bySource.set(d.sourceId, d)
  }
  const activeDecisions = [...bySource.values()].sort((a, b) => cmpStr(a.decisionId, b.decisionId) || cmpStr(a.sourceId, b.sourceId))

  const tasksByKey = new Map<string, ReconcileViewLike['tasks'][number]>()
  for (const t of input.tasks ?? []) tasksByKey.set(reportTaskKeyString(t.taskKey), t)

  const mappingDecisionSourceIds = new Set<string>()
  const excludedSourceIds = new Set<string>()
  for (const d of activeDecisions) {
    if (d.action === 'EXCLUDE') excludedSourceIds.add(d.sourceId)
    else mappingDecisionSourceIds.add(d.sourceId)
  }

  const itemBaseById = new Map<string, ReceiptPreviewItem>()
  const allItemIds = new Set<string>()
  for (const it of input.baseItems) {
    itemBaseById.set(it.sourceId, it)
    allItemIds.add(it.sourceId)
  }
  for (const m of baseProposal.matches) allItemIds.add(m.sourceId)
  for (const u of baseProposal.unmatched) allItemIds.add(u)
  for (const c of baseProposal.conflicts) allItemIds.add(c.sourceId)

  const activeClaimConflicts: ClaimConflict[] = []
  for (const cc of input.allClaimConflicts) {
    if (excludedSourceIds.has(cc.sourceId)) continue
    const d = bySource.get(cc.sourceId)
    const candidates = d && d.action !== 'EXCLUDE'
      ? uniqueTaskKeys(d.taskKeys)
      : (cc.candidates.length > 0 ? cc.candidates : uniqueTaskKeys(itemBaseById.get(cc.sourceId)?.previousTaskKeys ?? []))
    activeClaimConflicts.push({...cc, candidates})
  }
  activeClaimConflicts.sort((a, b) => cmpStr(a.sourceId, b.sourceId))

  const matchMap = new Map<string, ProposalMatch>()
  const putMatch = (sourceId: string, tk: TaskKey, basis: MatchBasis) => {
    if (tk.projectId !== scope.projectId || tk.versionId !== scope.versionId) return
    const key = sourceId + '\u0000' + reportTaskKeyString(tk)
    const prev = matchMap.get(key)
    const rank = (b: MatchBasis) => b === 'EXPLICIT' ? 3 : b === 'REGISTERED' ? 2 : 1
    if (!prev || rank(basis) > rank(prev.basis)) {
      matchMap.set(key, {sourceId: sourceId as Id, taskKey: {...tk}, basis})
    }
  }

  for (const m of baseProposal.matches) {
    if (excludedSourceIds.has(m.sourceId)) continue
    if (mappingDecisionSourceIds.has(m.sourceId)) continue
    putMatch(m.sourceId, m.taskKey, m.basis)
  }
  for (const d of activeDecisions) {
    if (d.action === 'EXCLUDE') continue
    for (const tk of uniqueTaskKeys(d.taskKeys)) putMatch(d.sourceId, tk, 'EXPLICIT')
  }
  const matches = [...matchMap.values()].sort((a, b) => cmpStr(a.sourceId, b.sourceId) || compareTaskKeysLocal(a.taskKey, b.taskKey) || cmpStr(a.basis, b.basis))

  const conflictMap = new Map<string, ProposalConflict>()
  for (const c of baseProposal.conflicts) {
    if (c.reason === CLAIM_CONFLICT_CODE) continue
    if (excludedSourceIds.has(c.sourceId)) continue
    if (mappingDecisionSourceIds.has(c.sourceId)) continue
    const key = c.sourceId + '\u0000' + c.reason
    if (!conflictMap.has(key)) {
      conflictMap.set(key, {sourceId: c.sourceId, candidates: uniqueTaskKeys(c.candidates), reason: c.reason})
    }
  }
  for (const cc of activeClaimConflicts) {
    if (cc.candidates.length === 0) continue
    const key = cc.sourceId + '\u0000' + cc.code
    if (!conflictMap.has(key)) {
      conflictMap.set(key, {sourceId: cc.sourceId as Id, candidates: uniqueTaskKeys(cc.candidates), reason: cc.code})
    }
  }
  const conflicts = [...conflictMap.values()].sort((a, b) => cmpStr(a.sourceId, b.sourceId) || cmpStr(a.reason, b.reason))

  const matchedSourceIds = new Set(matches.map(m => String(m.sourceId)))
  const conflictSourceIds = new Set(conflicts.map(c => String(c.sourceId)))

  const unmatched = [...allItemIds]
    .filter(id => !matchedSourceIds.has(id) && !conflictSourceIds.has(id) && !excludedSourceIds.has(id) && !mappingDecisionSourceIds.has(id))
    .sort(cmpStr)
    .map(s => s as Id)

  const conflictReasonsBySource = new Map<string, string[]>()
  for (const c of conflicts) {
    const arr = conflictReasonsBySource.get(c.sourceId) ?? []
    if (!arr.includes(c.reason)) arr.push(c.reason)
    conflictReasonsBySource.set(c.sourceId, arr)
  }
  const conflictTaskKeysBySource = new Map<string, TaskKey[]>()
  for (const c of conflicts) {
    const arr = conflictTaskKeysBySource.get(c.sourceId) ?? []
    arr.push(...c.candidates)
    conflictTaskKeysBySource.set(c.sourceId, arr)
  }
  const suggestedOnlyBySource = new Map<string, boolean>()
  for (const id of allItemIds) {
    const ms = baseProposal.matches.filter(m => m.sourceId === id)
    suggestedOnlyBySource.set(id, ms.length > 0 && ms.every(m => m.basis === 'SUGGESTED'))
  }

  const items: ReceiptPreviewItem[] = [...allItemIds].sort(cmpStr).map(sourceId => {
    const base = itemBaseById.get(sourceId) ?? null
    const d = bySource.get(sourceId) ?? null
    const baseTaskKeys = base ? uniqueTaskKeys(base.previousTaskKeys) : uniqueTaskKeys(baseProposal.matches.filter(m => m.sourceId === sourceId).map(m => m.taskKey))

    const clone: ReceiptPreviewItem = base ? {
      ...base,
      urls: [...base.urls],
      reasons: [...base.reasons],
      codes: [...base.codes],
      claims: [...base.claims],
      checkResults: base.checkResults.map(c => ({...c})),
      missing: [...base.missing],
      openItems: [...base.openItems],
      candidates: [...base.candidates],
      difference: {...base.difference, changedPaths: [...base.difference.changedPaths], dirtyPaths: [...base.difference.dirtyPaths]},
      previousTaskKeys: baseTaskKeys,
      verifierProof: false,
    } : {
      sourceId, sourceKind: 'report', sourceOrigin: 'proposal', category: 'PENDING_CLASSIFICATION',
      basis: null, reasons: [], codes: [], locator: 'sources/' + encodeURIComponent(sourceId), urls: [],
      taskKey: null, taskKeys: [], previousTaskKeys: baseTaskKeys, candidates: [], pendingClassification: true,
      pendingReason: null, pendingVerification: false, excluded: false, rebound: false, conflicted: false, conflicts: [],
      difference: {changedPaths: [], dirtyPaths: [], dirty: false, sourceSha: null, treeSha: null, baseSha: anchor.baseSha, headSha: anchor.headSha, anchorMatchesSource: null, summary: ''},
      claims: [], excerpt: '', checkResults: [], missing: [], openItems: [], progress: null, reconciliation: null,
      decision: null, clueId: null, verifierProof: false,
    }

    if (d && d.action === 'EXCLUDE') {
      clone.excluded = true
      clone.category = 'EXCLUDED'
      clone.taskKeys = []
      clone.taskKey = null
      clone.rebound = false
      clone.pendingClassification = false
      clone.pendingReason = null
      clone.pendingVerification = false
      clone.conflicted = false
      clone.conflicts = []
      clone.decision = decisionSummaryOf(d)
      clone.reasons = sortedUnique([...clone.reasons, '人工排除该来源（决定来源可追踪）：' + d.reason])
    } else if (d) {
      clone.excluded = false
      clone.taskKeys = uniqueTaskKeys(d.taskKeys)
      clone.taskKey = clone.taskKeys[0] ?? null
      clone.rebound = d.action === 'REMAP' || (d.action === 'CLASSIFY' && clone.taskKeys.length > 0) ? true : !sameKeyList(clone.taskKeys, baseTaskKeys)
      clone.pendingClassification = false
      clone.pendingReason = null
      clone.basis = clone.taskKeys.length > 0 ? 'EXPLICIT' : null
      clone.decision = decisionSummaryOf(d)
      clone.reasons = sortedUnique([...clone.reasons, `人工${d.action === 'REMAP' ? '改绑' : d.action === 'CLASSIFY' ? '归类' : '选取'}（来源可追踪）：` + d.reason])
    } else {
      clone.excluded = false
      clone.decision = null
      clone.rebound = false
      clone.taskKeys = baseTaskKeys
      clone.taskKey = baseTaskKeys[0] ?? null
    }

    const cReasons = conflictReasonsBySource.get(sourceId) ?? []
    if (clone.excluded) {
      // excluded handled above
    } else if (cReasons.length > 0) {
      clone.category = 'CONFLICT'
      clone.conflicted = true
      clone.conflicts = [...cReasons]
      const cks = uniqueTaskKeys(conflictTaskKeysBySource.get(sourceId) ?? []).filter(k => k.projectId === scope.projectId && k.versionId === scope.versionId)
      clone.candidates = cks
      if (cks.length > 0) {
        clone.taskKeys = cks
        clone.taskKey = cks[0] ?? null
      }
      clone.pendingClassification = false
    } else if (d) {
      clone.category = clone.rebound || d.action === 'REMAP' || (d.action === 'CLASSIFY' && clone.taskKeys.length > 0) ? 'REBOUND' : 'MATCHED'
      clone.conflicted = false
      clone.conflicts = []
      clone.candidates = clone.taskKeys
    } else {
      clone.category = clone.pendingClassification ? 'PENDING_CLASSIFICATION' : 'MATCHED'
      clone.conflicted = false
      clone.conflicts = []
    }
    if (!clone.excluded && !d && base) {
      clone.pendingClassification = unmatched.some(u => u === sourceId) || base.pendingVerification || suggestedOnlyBySource.get(sourceId) === true
      if (clone.category !== 'CONFLICT') clone.category = clone.pendingClassification ? 'PENDING_CLASSIFICATION' : 'MATCHED'
    }

    if (d && !clone.excluded && clone.taskKeys.length > 0) {
      const ta = tasksByKey.get(reportTaskKeyString(clone.taskKeys[0] as TaskKey))
      if (ta) {
        clone.progress = ta.progress
        clone.reconciliation = ta.reconciliation
      }
    }
    clone.verifierProof = false
    clone.excerpt = redactHandoffText(clone.excerpt, 360)
    return clone
  })

  // Proposal gaps: drop stale claim-conflict code, recompute from active conflicts and non-excluded items.
  const gapSet = new Set<string>()
  for (const g of baseProposal.gaps) {
    if (g === CLAIM_CONFLICT_CODE || g === G.UNKNOWN_REPORT_PENDING_VERIFICATION) continue
    if (typeof g === 'string' && g.length > 0 && g.length <= 128 && !containsHandoffSecret(g)) gapSet.add(g)
  }
  if (activeClaimConflicts.length > 0) gapSet.add(CLAIM_CONFLICT_CODE)
  for (const item of items) {
    if (item.excluded) continue
    if (item.sourceKind === 'report' && item.category === 'PENDING_CLASSIFICATION') gapSet.add(G.UNKNOWN_REPORT_PENDING_VERIFICATION)
    if (item.difference.dirty) gapSet.add(G.DIRTY_WORKTREE_NOT_DELIVERED)
    for (const c of item.codes) if (ITEM_GAP_CODES_FROM_CODES.has(c)) gapSet.add(c)
  }
  for (const g of input.extraGaps) {
    if (g === G.UNKNOWN_REPORT_PENDING_VERIFICATION) {
      if (items.some(i => !i.excluded && i.sourceKind === 'report' && i.category === 'PENDING_CLASSIFICATION')) gapSet.add(g)
      continue
    }
    if (typeof g === 'string' && g.length > 0 && g.length <= 128 && !containsHandoffSecret(g)) gapSet.add(g)
  }
  const gaps = [...gapSet].sort(cmpStr).map(s => s as Id)

  // Next suggestions (deterministic, internal navigation only).
  const rankedNext: {rank: number, item: NextSuggestion}[] = []
  if (conflicts.length > 0) {
    const firstCandidate = conflicts.flatMap(c => c.candidates).find(k => k.projectId === scope.projectId && k.versionId === scope.versionId)
    rankedNext.push({rank: 1, item: {
      action: 'review-conflict' as Id,
      label: '存在映射或证据冲突（含声称全绿但检查失败），需人工核对',
      ...(firstCandidate ? {taskKey: {...firstCandidate}} : {}),
      href: '#/workbench',
    }})
  }
  if (items.some(i => !i.excluded && i.pendingClassification)) {
    rankedNext.push({rank: 2, item: {action: 'review-pending' as Id, label: '有来源待归类或待核实线索，请核对、排除或改绑', href: '#/workbench'}})
  }
  if (activeDecisions.length > 0) {
    rankedNext.push({rank: 3, item: {action: 'review-decisions' as Id, label: '人工决定已记录（来源可追踪）；确认后仍需 apply 才生效', href: '#/workbench'}})
  }
  if (rankedNext.length === 0) {
    rankedNext.push({rank: 4, item: {action: 'open-workbench' as Id, label: '预览已就绪；确认仍需人工核对，不自动执行或验收', href: '#/workbench'}})
  }
  rankedNext.sort((a, b) => a.rank - b.rank)
  const next: NextSuggestion[] = rankedNext.map(r => r.item).slice(0, 100)

  const expiresAt = input.expiresAt
    ?? new Date(Date.parse(anchor.observedAt) + (input.ttlMs ?? 15 * 60 * 1000)).toISOString()
  const policyVersion = baseProposal.policyVersion
  const expectedRevision = input.expectedRevision

  const sourceDigest = handoffPlanDigest({
    policyVersion,
    scope: {
      projectId: scope.projectId, versionId: scope.versionId, repoId: scope.repoId, ref: scope.ref,
      actor: scope.actor ?? null, taskKey: scope.taskKey ? reportTaskKeyString(scope.taskKey) : null,
    },
    anchor: {
      baseSha: anchor.baseSha, headSha: anchor.headSha, treeSha: anchor.treeSha,
      planDigest: anchor.planDigest, bindingRevision: anchor.bindingRevision, revision: anchor.revision,
    },
    baseSourceDigest: baseProposal.sourceDigest,
    matches, unmatched, conflicts, gaps, next, expectedRevision,
  })
  const previewId = ('pv-' + handoffPlanDigest({sourceDigest, policyVersion, matches, unmatched, conflicts}).slice(0, 24)) as Id

  const proposalCandidate: Proposal = {
    previewId, scope: {...scope}, anchor: {...anchor}, expectedRevision, sourceDigest, policyVersion,
    matches, unmatched, conflicts, gaps, next, expiresAt,
  }
  const parsedProposal = parseProposal(proposalCandidate)
  if (!parsedProposal.ok) throw new ExternalInputError('INVALID_PROPOSAL', parsedProposal.error.path)
  const proposal = parsedProposal.value

  // Pending clues for non-excluded items (deterministic clueId and createdAt from anchor -> idempotent re-import).
  const pendingClues: PendingClue[] = []
  const scopeClean: Scope = {projectId: scope.projectId, versionId: scope.versionId, repoId: scope.repoId, ref: scope.ref}
  for (const item of items) {
    if (item.excluded) continue
    const reasonCodes: string[] = []
    if (item.sourceKind === 'report') {
      reasonCodes.push(item.category === 'PENDING_CLASSIFICATION' ? G.UNKNOWN_REPORT_PENDING_VERIFICATION : G.REPORT_CLAIMS_PENDING_VERIFICATION)
      if (item.conflicts.includes(CLAIM_CONFLICT_CODE)) reasonCodes.push(CLAIM_CONFLICT_CODE)
    } else if (item.sourceKind === 'receipt') {
      const incomplete = item.pendingVerification
        || item.codes.includes(G.INCOMPLETE_RECEIPT_PENDING_VERIFICATION)
        || item.missing.includes(G.INCOMPLETE_RECEIPT_PENDING_VERIFICATION)
      const handoffUnknown = item.codes.includes(G.RECEIPT_HANDOFF_UNKNOWN) || item.missing.includes(G.RECEIPT_HANDOFF_UNKNOWN)
      if (!incomplete && !handoffUnknown) continue
      if (incomplete) reasonCodes.push(G.INCOMPLETE_RECEIPT_PENDING_VERIFICATION)
      if (handoffUnknown) reasonCodes.push(G.RECEIPT_HANDOFF_UNKNOWN)
      if (item.conflicts.includes(CLAIM_CONFLICT_CODE)) reasonCodes.push(CLAIM_CONFLICT_CODE)
    } else {
      continue
    }
    const rc = sortedUnique(reasonCodes)
    const clueId = 'clue-' + handoffPlanDigest({
      projectId: scope.projectId, versionId: scope.versionId,
      sourceId: item.sourceId, sourceKind: item.sourceKind, reasonCodes: rc,
      sourceSha: item.difference.sourceSha, treeSha: item.difference.treeSha,
      changedPaths: item.difference.changedPaths, checkResults: item.checkResults,
      claims: item.claims, missing: item.missing, excerpt: item.excerpt,
    }).slice(0, 24)
    const clue: PendingClue = {
      clueId,
      scope: {...scopeClean},
      sourceId: item.sourceId,
      sourceKind: item.sourceKind,
      reasonCodes: rc,
      status: 'PENDING_VERIFICATION',
      title: redactHandoffText(item.excerpt || item.claims[0] || item.sourceId, 120) || ('待核实线索 ' + item.sourceKind),
      excerpt: redactHandoffText(item.excerpt || item.difference.summary || item.sourceId, 360),
      links: item.urls.slice(0, 50),
      claims: item.claims.slice(0, 20).map(c => redactHandoffText(c, 300)),
      missing: item.missing.filter(m => typeof m === 'string' && m.length > 0 && m.length <= 128 && !containsHandoffSecret(m)).slice(0, 50),
      sourceSha: item.difference.sourceSha,
      treeSha: item.difference.treeSha,
      changedPaths: item.difference.changedPaths.slice(0, 200),
      anchorRevision: anchor.revision,
      createdAt: anchor.observedAt,
    }
    item.clueId = clueId
    pendingClues.push(clue)
  }
  pendingClues.sort((a, b) => cmpStr(a.clueId, b.clueId))

  const mappingConflictSourceIds = new Set(proposal.conflicts.filter(c => c.reason !== CLAIM_CONFLICT_CODE).map(c => String(c.sourceId)))
  const pendingDecisionsMap = new Map<string, PendingDecision>()
  for (const pd of input.basePendingDecisions) {
    if (pd.sourceIds.some(sid => mappingConflictSourceIds.has(String(sid)))) {
      pendingDecisionsMap.set(String(pd.decisionId), {...pd, sourceIds: [...pd.sourceIds], candidates: pd.candidates.map(k => ({...k}))})
    }
  }
  for (const c of proposal.conflicts) {
    const pd: PendingDecision = {
      decisionId: ('pd-' + handoffPlanDigest({sourceId: c.sourceId, reason: c.reason}).slice(0, 24)) as Id,
      kind: c.reason as Id,
      sourceIds: [c.sourceId],
      candidates: c.candidates.map(k => ({...k})),
    }
    if (!pendingDecisionsMap.has(String(pd.decisionId))) pendingDecisionsMap.set(String(pd.decisionId), pd)
  }
  const pendingDecisions = [...pendingDecisionsMap.values()].sort((a, b) => cmpStr(String(a.decisionId), String(b.decisionId)))

  const readyForConfirmation = proposal.conflicts.length === 0 && !input.mappingFrozen
    && input.coverage.status === 'complete' && input.coverage.invisible.length === 0

  return {
    schemaVersion: 1,
    proposal,
    items,
    decisions: activeDecisions,
    claimConflicts: activeClaimConflicts,
    allClaimConflicts: [...input.allClaimConflicts].map(cc => ({...cc, candidates: cc.candidates.map(k => ({...k})), failedChecks: [...cc.failedChecks], claimLabels: [...cc.claimLabels], reasons: [...cc.reasons]})).sort((a, b) => cmpStr(a.sourceId, b.sourceId)),
    pendingClues,
    pendingDecisions,
    readyForConfirmation,
    coverage: input.coverage,
    mappingFrozen: input.mappingFrozen,
    rejected,
  }
}

// Pure decision projection over a previously built view (used by Host after reconcile and by Web local preview).
export function projectPreviewDecisions(
  base: {
    proposal: Proposal,
    items: readonly ReceiptPreviewItem[],
    allClaimConflicts?: readonly ClaimConflict[],
    claimConflicts?: readonly ClaimConflict[],
  },
  decisions: readonly PreviewDecision[],
  options?: {
    scope?: Scope, coverage?: Coverage, mappingFrozen?: boolean, extraGaps?: readonly string[],
    ttlMs?: number, expiresAt?: string, expectedRevision?: number, tasks?: ReconcileViewLike['tasks'],
  },
): {
  proposal: Proposal
  items: ReceiptPreviewItem[]
  decisions: PreviewDecision[]
  claimConflicts: ClaimConflict[]
  allClaimConflicts: ClaimConflict[]
  rejected: {decisionId: string, code: string}[]
  readyForConfirmation: boolean
} {
  const p = parseProposal(base.proposal)
  if (!p.ok) throw new ExternalInputError('INVALID_PROPOSAL', p.error.path)
  const baseProposal = p.value
  const scopeP = parseScope(options?.scope ?? baseProposal.scope)
  if (!scopeP.ok) throw new ExternalInputError('INVALID_SCOPE', scopeP.error.path)
  const scope = scopeP.value
  const fin = finalizeProjectedView({
    scope,
    anchor: baseProposal.anchor,
    baseProposal,
    baseItems: base.items,
    allClaimConflicts: base.allClaimConflicts ?? base.claimConflicts ?? [],
    decisions,
    coverage: options?.coverage ?? {status: 'complete', truncated: false, invisible: [], deleted: [], drafts: [], gaps: []},
    mappingFrozen: options?.mappingFrozen ?? false,
    extraGaps: options?.extraGaps ?? [],
    expectedRevision: options?.expectedRevision ?? baseProposal.expectedRevision,
    ...(options?.ttlMs !== undefined ? {ttlMs: options.ttlMs} : {}),
    ...(options?.expiresAt !== undefined ? {expiresAt: options.expiresAt} : {}),
    ...(options?.tasks !== undefined ? {tasks: options.tasks} : {}),
    basePendingDecisions: [],
  })
  return {
    proposal: fin.proposal,
    items: fin.items,
    decisions: fin.decisions,
    claimConflicts: fin.claimConflicts,
    allClaimConflicts: fin.allClaimConflicts,
    rejected: fin.rejected,
    readyForConfirmation: fin.readyForConfirmation,
  }
}

// ---- Browser UI helpers (i18n labels, result unwrapping, HTTP client ports) ----
export type PreviewUiLang = 'zh-CN' | 'en'
export function previewUiLang(lang?: unknown): PreviewUiLang {
  return lang === 'en' ? 'en' : 'zh-CN'
}

const PREVIEW_COPY_ZH = {
  title: '统一差异预览',
  basis: '依据',
  difference: '差异',
  pending: '待归类',
  exclude: '排除',
  excluded: '已排除',
  rebind: '改绑',
  rebound: '已改绑',
  classify: '归类',
  include: '选取',
  conflict: '冲突',
  pendingClues: '待核实线索',
  decisionSource: '人工决定来源',
  missing: '缺项',
  claims: '声明（非独立验证）',
  openItems: '未完成项',
  confirm: '确认决定',
  cancel: '取消',
  changedPaths: '已提交/记录变更路径',
  dirtyPaths: '未提交变更',
  dirtyTag: '未提交',
  excerpt: '原文摘录（数据）',
  noItems: '暂无预览项',
  unverifiedLinks: '未核实/已排除链接（未访问）',
  rebindTarget: '改绑目标任务',
  rebindPlaceholder: '选择目标任务（限本项目本版本）',
  notAppliedNotice: '预览与人工决定不直接改项目进度，也不执行任何外部命令；确认后仍需 apply 事务才会生效。',
  catMatched: '已关联',
  catPending: '待归类',
  catConflict: '冲突',
  catExcluded: '已排除',
  catRebound: '已改绑',
} as const

const PREVIEW_COPY_EN: Record<keyof typeof PREVIEW_COPY_ZH, string> = {
  title: 'Unified difference preview',
  basis: 'Basis',
  difference: 'Difference',
  pending: 'Pending classification',
  exclude: 'Exclude',
  excluded: 'Excluded',
  rebind: 'Rebind',
  rebound: 'Rebound',
  classify: 'Classify',
  include: 'Include',
  conflict: 'Conflict',
  pendingClues: 'Pending clues',
  decisionSource: 'Human decision source',
  missing: 'Missing items',
  claims: 'Claims (not verification)',
  openItems: 'Open items',
  confirm: 'Confirm decisions',
  cancel: 'Cancel',
  changedPaths: 'Changed paths',
  dirtyPaths: 'Uncommitted changes',
  dirtyTag: 'Uncommitted',
  excerpt: 'Excerpt (data)',
  noItems: 'No preview items',
  unverifiedLinks: 'Unverified/excluded links (not fetched)',
  rebindTarget: 'Rebind target task',
  rebindPlaceholder: 'Select target task (same project/version)',
  notAppliedNotice: 'Preview and manual decisions do not change project progress or execute external commands; confirmation applies via apply only.',
  catMatched: 'Matched',
  catPending: 'Pending',
  catConflict: 'Conflict',
  catExcluded: 'Excluded',
  catRebound: 'Rebound',
}

export const previewCopy: Record<PreviewUiLang, typeof PREVIEW_COPY_EN> = {
  'zh-CN': PREVIEW_COPY_ZH,
  en: PREVIEW_COPY_EN,
}

export function categoryLabel(item: Pick<ReceiptPreviewItem, 'category'>, lang?: unknown): string {
  const t = previewCopy[previewUiLang(lang)]
  switch (item.category) {
    case 'CONFLICT': return t.catConflict
    case 'EXCLUDED': return t.catExcluded
    case 'REBOUND': return t.catRebound
    case 'PENDING_CLASSIFICATION': return t.catPending
    default: return t.catMatched
  }
}

function normalizeUiItem(raw: unknown): ReceiptPreviewItem | null {
  if (!isObj(raw) || typeof raw.sourceId !== 'string' || !raw.sourceId) return null
  const sourceKind: ImportSourceKind = typeof raw.sourceKind === 'string' && (IMPORT_KIND_SET as Set<string>).has(raw.sourceKind)
    ? raw.sourceKind as ImportSourceKind
    : 'report'
  const category: PreviewItemCategory = PREVIEW_ITEM_CATEGORIES.includes(raw.category as PreviewItemCategory)
    ? raw.category as PreviewItemCategory
    : 'PENDING_CLASSIFICATION'
  const diff = isObj(raw.difference) ? raw.difference : {}
  const decision = isObj(raw.decision) && typeof raw.decision.decidedBy === 'string' && typeof raw.decision.action === 'string'
    ? {
      decisionId: String(raw.decision.decisionId ?? ''),
      action: ((DECISION_ACTIONS as readonly string[]).includes(raw.decision.action) ? raw.decision.action : 'INCLUDE') as DecisionAction,
      decidedBy: String(raw.decision.decidedBy),
      origin: 'HUMAN' as const,
      reason: String(raw.decision.reason ?? ''),
      decidedAt: String(raw.decision.decidedAt ?? ''),
    }
    : null
  const taskKeysRaw = Array.isArray(raw.taskKeys) ? raw.taskKeys : []
  const taskKeys = taskKeysRaw.flatMap(k => { const r = parseTaskKey(k); return r.ok ? [r.value] : [] })
  return {
    sourceId: raw.sourceId,
    sourceKind,
    sourceOrigin: typeof raw.sourceOrigin === 'string' ? raw.sourceOrigin : 'host',
    category,
    basis: raw.basis === 'EXPLICIT' || raw.basis === 'REGISTERED' || raw.basis === 'SUGGESTED' ? raw.basis : null,
    reasons: strArrOf(raw.reasons),
    codes: strArrOf(raw.codes),
    locator: typeof raw.locator === 'string' ? raw.locator : 'sources/' + encodeURIComponent(raw.sourceId),
    urls: strArrOf(raw.urls).filter(u => /^https:\/\//i.test(u)),
    taskKey: isObj(raw.taskKey) ? (() => { const r = parseTaskKey(raw.taskKey); return r.ok ? r.value : (taskKeys[0] ?? null) })() : (taskKeys[0] ?? null),
    taskKeys: taskKeys,
    previousTaskKeys: Array.isArray(raw.previousTaskKeys) ? raw.previousTaskKeys.flatMap(k => { const r = parseTaskKey(k); return r.ok ? [r.value] : [] }) : taskKeys,
    candidates: Array.isArray(raw.candidates) ? raw.candidates.flatMap(k => { const r = parseTaskKey(k); return r.ok ? [r.value] : [] }) : [],
    pendingClassification: raw.pendingClassification === true,
    pendingReason: typeof raw.pendingReason === 'string' ? raw.pendingReason : null,
    pendingVerification: raw.pendingVerification === true,
    excluded: raw.excluded === true || category === 'EXCLUDED',
    rebound: raw.rebound === true,
    conflicted: raw.conflicted === true || category === 'CONFLICT',
    conflicts: strArrOf(raw.conflicts),
    difference: {
      changedPaths: strArrOf(diff.changedPaths),
      dirtyPaths: strArrOf(diff.dirtyPaths),
      dirty: diff.dirty === true,
      sourceSha: typeof diff.sourceSha === 'string' ? diff.sourceSha : null,
      treeSha: typeof diff.treeSha === 'string' ? diff.treeSha : null,
      baseSha: typeof diff.baseSha === 'string' ? diff.baseSha : null,
      headSha: typeof diff.headSha === 'string' ? diff.headSha : null,
      anchorMatchesSource: typeof diff.anchorMatchesSource === 'boolean' ? diff.anchorMatchesSource : null,
      summary: typeof diff.summary === 'string' ? diff.summary : '',
    },
    claims: strArrOf(raw.claims),
    excerpt: typeof raw.excerpt === 'string' ? raw.excerpt : '',
    checkResults: Array.isArray(raw.checkResults) ? raw.checkResults.filter(isObj).filter(c => typeof c.id === 'string').map(c => ({
      id: String(c.id), result: EVIDENCE_RESULTS.includes(c.result as EvidenceResult) ? c.result as EvidenceResult : 'UNKNOWN',
    })) : [],
    missing: strArrOf(raw.missing),
    openItems: strArrOf(raw.openItems),
    progress: typeof raw.progress === 'string' ? raw.progress as WorkProgress : null,
    reconciliation: typeof raw.reconciliation === 'string' ? raw.reconciliation as ReconciliationStatus : null,
    decision,
    clueId: typeof raw.clueId === 'string' ? raw.clueId : null,
    verifierProof: false,
    ...(typeof raw.candidateTitle === 'string' && raw.candidateTitle ? {candidateTitle: raw.candidateTitle} : {}),
  }
}

function synthesizeItemsFromProposal(proposal: Proposal): ReceiptPreviewItem[] {
  const ids = new Set<string>([
    ...proposal.matches.map(m => String(m.sourceId)),
    ...proposal.unmatched.map(String),
    ...proposal.conflicts.map(c => String(c.sourceId)),
  ])
  const out: ReceiptPreviewItem[] = []
  for (const id of [...ids].sort(cmpStr)) {
    const ms = proposal.matches.filter(m => m.sourceId === id)
    const cs = proposal.conflicts.filter(c => c.reason !== CLAIM_CONFLICT_CODE && mSourceMatch(c, id))
    const claimConf = proposal.conflicts.some(c => c.reason === CLAIM_CONFLICT_CODE && mSourceMatch(c, id))
    const keys = uniqueTaskKeys(ms.map(m => m.taskKey))
    const basis = bestBasisOf(ms.map(m => m.basis))
    const inUnmatched = proposal.unmatched.some(u => u === id)
    const conflicted = cs.length > 0 || claimConf
    const cat: PreviewItemCategory = conflicted ? 'CONFLICT' : (inUnmatched || (ms.length > 0 && ms.every(m => m.basis === 'SUGGESTED'))) ? 'PENDING_CLASSIFICATION' : 'MATCHED'
    out.push({
      sourceId: id, sourceKind: 'report', sourceOrigin: 'proposal', category: cat, basis,
      reasons: ['Proposal 来源条目'], codes: [], locator: 'sources/' + encodeURIComponent(id), urls: [],
      taskKey: keys[0] ?? null, taskKeys: keys, previousTaskKeys: keys, candidates: uniqueTaskKeys(cs.flatMap(c => c.candidates)),
      pendingClassification: cat === 'PENDING_CLASSIFICATION', pendingReason: null, pendingVerification: false,
      excluded: false, rebound: false, conflicted, conflicts: proposal.conflicts.filter(c => mSourceMatch(c, id)).map(c => c.reason),
      difference: {changedPaths: [], dirtyPaths: [], dirty: false, sourceSha: null, treeSha: null, baseSha: proposal.anchor.baseSha, headSha: proposal.anchor.headSha, anchorMatchesSource: null, summary: ''},
      claims: [], excerpt: '', checkResults: [], missing: [], openItems: [], progress: null, reconciliation: null,
      decision: null, clueId: null, verifierProof: false,
    })
  }
  return out
}

function mSourceMatch(c: ProposalConflict, id: string): boolean {
  return String(c.sourceId) === id
}

export function unwrapReceiptPreview(value: unknown): {
  proposal: Proposal | null
  items: ReceiptPreviewItem[]
  decisions: PreviewDecision[]
  pendingClues: PendingClue[]
  claimConflicts: ClaimConflict[]
  allClaimConflicts: ClaimConflict[]
  unverifiedLinks: UnverifiedLink[]
  readyForConfirmation: boolean
  raw: Record<string, unknown> | null
} {
  let inner: unknown = value
  if (isObj(value) && value.ok === true && 'value' in value) inner = value.value
  else if (isObj(value) && !('proposal' in value) && isObj(value.data) && 'proposal' in value.data) inner = value.data

  if (!isObj(inner)) {
    return {proposal: null, items: [], decisions: [], pendingClues: [], claimConflicts: [], allClaimConflicts: [], unverifiedLinks: [], readyForConfirmation: false, raw: null}
  }
  const pDirect = parseProposal(isObj(inner.proposal) ? inner.proposal : inner)
  if (!pDirect.ok) {
    return {proposal: null, items: [], decisions: [], pendingClues: [], claimConflicts: [], allClaimConflicts: [], unverifiedLinks: [], readyForConfirmation: false, raw: inner}
  }
  const proposal = pDirect.value
  let items: ReceiptPreviewItem[] = []
  if (Array.isArray(inner.items)) {
    items = inner.items.map(it => normalizeUiItem(it)).filter((x): x is ReceiptPreviewItem => x !== null)
  }
  if (items.length === 0) items = synthesizeItemsFromProposal(proposal)

  const decisions: PreviewDecision[] = []
  if (Array.isArray(inner.decisions)) {
    for (const d of inner.decisions) {
      if (!isObj(d) || typeof d.sourceId !== 'string' || !(DECISION_ACTIONS as readonly string[]).includes(d.action as string)) continue
      const taskKeys = Array.isArray(d.taskKeys) ? d.taskKeys.flatMap(k => { const r = parseTaskKey(k); return r.ok ? [r.value] : [] }) : []
      decisions.push({
        decisionId: (typeof d.decisionId === 'string' && d.decisionId ? d.decisionId : ('pd-ui-' + handoffPlanDigest(d).slice(0, 16))) as Id,
        sourceId: d.sourceId as Id,
        action: d.action as DecisionAction,
        taskKeys,
        decidedBy: (typeof d.decidedBy === 'string' && d.decidedBy ? d.decidedBy : String(proposal.scope.actor ?? 'unknown')) as Id,
        origin: 'HUMAN',
        reason: typeof d.reason === 'string' ? d.reason : '',
        decidedAt: typeof d.decidedAt === 'string' ? d.decidedAt : proposal.anchor.observedAt,
      })
    }
  }
  const pendingClues = Array.isArray(inner.pendingClues) ? inner.pendingClues.filter(isObj) as unknown as PendingClue[] : []
  const claimConflicts = Array.isArray(inner.claimConflicts) ? inner.claimConflicts.filter(isObj) as unknown as ClaimConflict[] : []
  const allClaimConflicts = Array.isArray(inner.allClaimConflicts) ? inner.allClaimConflicts.filter(isObj) as unknown as ClaimConflict[] : claimConflicts
  const unverifiedLinks: UnverifiedLink[] = Array.isArray(inner.unverifiedLinks)
    ? inner.unverifiedLinks.filter(isObj).map(u => ({url: String(u.url ?? ''), reason: String(u.reason ?? '')})).filter(u => u.url.length > 0)
    : []
  const readyForConfirmation = typeof inner.readyForConfirmation === 'boolean' ? inner.readyForConfirmation : proposal.conflicts.length === 0

  return {proposal, items, decisions, pendingClues, claimConflicts, allClaimConflicts, unverifiedLinks, readyForConfirmation, raw: inner}
}

// ---- HTTP client ports (pure transport, no React / Node imports) ----
export type HttpLike = {
  read(path: string): Promise<unknown>
  write(path: string, body?: unknown, csrf?: string, method?: 'POST' | 'DELETE'): Promise<unknown>
}
export type FetchLike = (
  url: string,
  init?: {method?: string, headers?: Record<string, string>, body?: string, credentials?: 'same-origin'},
) => Promise<{status: number, text(): Promise<string>}>

export type ReceiptClientPorts = {
  submit(input: unknown): Promise<unknown>
  listClues?(query: Record<string, unknown>): Promise<unknown>
}

export type ReceiptHttpPortOptions = {
  http?: HttpLike
  fetchLike?: FetchLike
  baseUrl?: string
  csrfToken?: string
}

function apiRelative(path: string): string {
  return path.startsWith('/api/v1') ? path.slice('/api/v1'.length) : path
}

function unwrapHttpEnvelope(body: unknown): unknown {
  if (isObj(body) && body.ok === false) {
    const f = isObj(body.failure) ? body.failure : {}
    throw new Error(typeof f.code === 'string' ? f.code : 'CONTINUITY_HTTP_FAILED')
  }
  if (isObj(body) && body.ok === true && 'value' in body) return body.value
  return body
}

export function createHttpReceiptPorts(options: ReceiptHttpPortOptions = {}): ReceiptClientPorts {
  const baseUrl = (options.baseUrl ?? '/api/v1').replace(/\/$/, '')
  const fullPath = baseUrl + '/continuity/receipt'
  const csrfToken = options.csrfToken

  async function send(method: 'GET' | 'POST', querySuffix: string, payload?: unknown): Promise<unknown> {
    if (options.http) {
      const path = apiRelative(fullPath) + querySuffix
      const res = method === 'GET' ? await options.http.read(path) : await options.http.write(path, payload, csrfToken)
      return unwrapHttpEnvelope(res)
    }
    const fetchFn: FetchLike = options.fetchLike ?? (async (url, init) => {
      if (typeof globalThis.fetch !== 'function') throw new Error('FETCH_UNAVAILABLE')
      const r = await globalThis.fetch(url, init)
      return {status: r.status, text: () => r.text()}
    })
    const headers: Record<string, string> = {}
    if (method === 'POST') headers['content-type'] = 'application/json'
    if (csrfToken !== undefined && method === 'POST') headers['x-csrf-token'] = csrfToken
    const res = await fetchFn(fullPath + querySuffix, {
      method,
      headers,
      ...(payload !== undefined ? {body: JSON.stringify(payload)} : {}),
      credentials: 'same-origin',
    })
    const text = await res.text()
    let parsed: unknown
    try { parsed = text ? JSON.parse(text) : undefined } catch { parsed = undefined }
    if (res.status < 200 || res.status >= 300) {
      const code = isObj(parsed) && isObj(parsed.error) && typeof parsed.error.code === 'string' ? parsed.error.code : 'CONTINUITY_HTTP_' + res.status
      throw new Error(code)
    }
    return unwrapHttpEnvelope(parsed)
  }

  return {
    submit: async input => send('POST', '', input),
    listClues: async query => {
      const params = new URLSearchParams()
      for (const key of ['projectId', 'versionId', 'repoId', 'ref'] as const) {
        const v = query[key]
        if (typeof v === 'string' && v) params.set(key, v)
      }
      const qs = params.toString()
      return send('GET', qs ? '?' + qs : '', undefined)
    },
  }
}

export const createReceiptHttpPorts = createHttpReceiptPorts
export const createHttpReceiptPreviewPorts = createHttpReceiptPorts
