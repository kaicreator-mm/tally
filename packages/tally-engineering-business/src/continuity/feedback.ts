// R8.1 C11 experience and Element reflow pure domain core (browser-safe, model-free, no node: imports).
// - Archives five outcome kinds: success, failure, unconfirmed, retry, correction (negative experience is
//   never deleted by a later correction; correction links build an explicit traceable chain).
// - Same evidence + same outcome + same scope/task dedupes by evidenceKey so repeated returns never
//   double count. requestId binds a canonical requestDigest (same key + same content replays, different
//   content is a conflict). Clock and actor never enter dedupeKey/requestDigest unless explicitly scoped.
// - Reuses R8 locked 14-element retrieval vocabulary (IDs pinned here, live catalog/search injected by
//   callers via elementPool / retrieval results). Proposes only reuse / improve / new CANDIDATES:
//   never auto-publishes to Domain Elements, never upgrades task/status, never training material, never
//   dispatches tasks. Unverified/false-match/forged-element matches cannot become verified reuse.
// - Redacts private fields, secrets, tokens, cookies, <private> blocks and user home paths BEFORE records
//   are built and AGAIN at summary/export boundaries (defense in depth).

import type {TaskKey} from '../../../tally-contracts/src/index.ts'
import {parseTaskKey} from '../../../tally-contracts/src/index.ts'
import {handoffPlanDigest, redactHandoffText, containsHandoffSecret} from './handoff.ts'

export const FEEDBACK_SCHEMA_VERSION = 1
export const FEEDBACK_POLICY_VERSION = 'r8.1-c11-feedback-v1'
export const FEEDBACK_RETRIEVAL_POOL_SIZE = 14

export const FEEDBACK_OUTCOMES = ['success', 'failure', 'unconfirmed', 'retry', 'correction'] as const
export type FeedbackOutcome = typeof FEEDBACK_OUTCOMES[number]

export const FEEDBACK_CANDIDATE_KINDS = ['reuse', 'improve', 'new'] as const
export type FeedbackCandidateKind = typeof FEEDBACK_CANDIDATE_KINDS[number]

export const FEEDBACK_MATCH_VERDICTS = ['hit', 'no-hit', 'false-match', 'unverified'] as const
export type FeedbackMatchVerdict = typeof FEEDBACK_MATCH_VERDICTS[number]

export const FEEDBACK_VERIFICATION_STATUSES = ['PASS', 'FAIL', 'NOT_RUN', 'ENV_BLOCKED', 'UNKNOWN'] as const
export type FeedbackVerificationStatus = typeof FEEDBACK_VERIFICATION_STATUSES[number]

export const R8_LOCKED_ELEMENT_IDS: readonly string[] = Object.freeze([
  'agent.context.window',
  'agent.llm.fields',
  'agent.llm.route',
  'core.draft.sync',
  'core.json.canonical',
  'data.pairs.dedup',
  'data.text.dedup',
  'data.text.nonempty',
  'data.text.normalize',
  'engineering.testing.boundaries',
  'engineering.testing.counterexamples',
  'ui.chat.page',
  'ui.dag.page',
  'ui.list.page',
])

export const R8_ELEMENT_PIN = Object.freeze({
  repository: 'kaicreator-mm/domain-elements',
  commit: 'b0a047437a0cc9efb9d621861cffa2593d8a2e81',
  poolSize: 14,
})

export const FEEDBACK_MUST_NOT: readonly string[] = Object.freeze([
  'DO_NOT_AUTO_PUBLISH_DOMAIN_ELEMENTS',
  'DO_NOT_AUTO_UPGRADE_TASK_STATUS',
  'DO_NOT_USE_FOR_TRAINING',
  'DO_NOT_DISPATCH_REAL_TASKS',
])

export class FeedbackError extends Error {
  readonly code: string
  readonly status: number
  readonly path: string | undefined
  constructor(code: string, status = 422, path?: string) {
    super(code)
    this.name = 'FeedbackError'
    this.code = code
    this.status = status
    this.path = path
  }
}

function invalid(path: string, code = 'INVALID_INPUT'): never { throw new FeedbackError(code, 422, path) }

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const clone = <T>(v: T): T => structuredClone(v)

export type FeedbackScope = {
  projectId: string
  versionId: string
  repoId: string
  ref: string
}

export type FeedbackVerification = {
  status: FeedbackVerificationStatus
  commandId: string | null
  summary: string
  evidenceIds: string[]
}

export type FeedbackRecord = {
  schemaVersion: 1
  feedbackId: string
  dedupeKey: string
  requestId: string
  requestDigest: string
  evidenceKey: string
  scope: FeedbackScope
  taskKey?: TaskKey
  outcome: FeedbackOutcome
  evidenceId: string | null
  evidenceIds: string[]
  evidenceDigest: string | null
  sourceSha: string | null
  treeSha: string | null
  sourceRefs: string[]
  attemptId: string | null
  previousEventId: string | null
  correctsEventId: string | null
  commandIds: string[]
  reason: string
  summaryText: string
  applicability: string
  rollback: string
  verification: FeedbackVerification
  elementQuery: string
  elementIds: string[]
  matchVerdict: FeedbackMatchVerdict
  candidateHint: FeedbackCandidateKind | 'none' | null
  gaps: string[]
  privateFieldsRedacted: number
  actor: string
  recordedAt: string
  adopted: false
  published: false
  autoPublish: false
  trainingAllowed: false
  useForTraining: false
  statusUpgraded: false
  taskStatusChanged: false
  dispatched: false
  executed: false
  requiresHumanReview: true
}

export type FeedbackElementInfo = {
  id: string
  package?: string
  version?: string
  symbol?: string
  summary?: string
  terms?: readonly string[]
  capabilities?: readonly string[]
  inputContract?: string
  outputContract?: string
  avoid?: string
  maturity?: string
  skill?: string
  score?: number
}

export type FeedbackRetrievedElement = FeedbackElementInfo & {score?: number}

export type FeedbackRetrievalResult = {
  ok?: boolean
  query: string
  repository?: string
  commit?: string
  poolSize?: number
  adopted?: false
  candidates: readonly FeedbackRetrievedElement[]
  hitIds?: readonly string[]
  noHit?: boolean
  error?: string
}

export type FeedbackCandidateSummary = {
  source: FeedbackCandidateSource
  applicability: string
  reason: string
  verification: FeedbackCandidateVerification
  rollback: string
}

export type FeedbackCandidateSource = {
  repository: string
  commit: string
  elementRepository: string
  elementCommit: string
  projectId: string
  versionId: string
  repoId: string
  ref: string
  sourceSha: string | null
  treeSha: string | null
  sourceRefs: string[]
  evidenceIds: string[]
  feedbackIds: string[]
  taskKeys: TaskKey[]
  firstRecordedAt: string
  lastRecordedAt: string
}

export type FeedbackCandidateVerification = {
  status: FeedbackVerificationStatus
  verified: boolean
  commandId: string | null
  commandIds: string[]
  summary: string
  evidenceIds: string[]
  checks: Array<{feedbackId: string, outcome: FeedbackOutcome, status: FeedbackVerificationStatus, commandId: string | null, evidenceIds: string[], summary: string}>
}

export type FeedbackCandidate = {
  schemaVersion: 1
  candidateId: string
  kind: FeedbackCandidateKind
  proposalType: FeedbackCandidateKind
  action: FeedbackCandidateKind
  targetElementId: string | null
  elementIds: string[]
  title: string
  elementQuery: string
  source: FeedbackCandidateSource
  applicability: string
  applicableScope: {projectId: string, versionId: string, repoId: string, ref: string, taskIds: string[], phases: string[], conditions: string}
  reason: string
  verification: FeedbackCandidateVerification
  rollback: string
  rollbackSummary: string
  summary: FeedbackCandidateSummary
  basisCodes: string[]
  outcomes: Record<FeedbackOutcome, number>
  doNotAdoptMatchedElement: boolean
  adopted: false
  published: false
  publishStatus: 'NOT_PUBLISHED'
  status: 'candidate'
  reviewState: 'PENDING_HUMAN_REVIEW'
  autoPublish: false
  statusUpgraded: false
  taskStatusChanged: false
  trainingAllowed: false
  useForTraining: false
  dispatched: false
  executed: false
  requiresHumanReview: true
  mustNot: string[]
}

export type FeedbackCorrectionChain = {
  chainId: string
  rootFeedbackId: string
  feedbackIds: string[]
  outcomes: FeedbackOutcome[]
  status: 'corrected' | 'retrying' | 'recovered' | 'open' | 'unconfirmed'
  corrected: boolean
}

export type FeedbackSummary = {
  schemaVersion: 1
  kind: 'FEEDBACK_SUMMARY'
  policyVersion: string
  scope: FeedbackScope
  generatedAt: string | null
  retrieval: {repository: string, commit: string, poolSize: number, capabilityIds: string[], adopted: false}
  total: number
  totalRecorded: number
  uniqueEvidenceCount: number
  duplicateCount: number
  duplicatesSuppressed: number
  outcomes: Record<FeedbackOutcome, number>
  positiveCount: number
  negativeCount: number
  corrections: {
    correctedFailureIds: string[]
    unresolvedFailureIds: string[]
    correctedFailureCount: number
    unresolvedFailureCount: number
    correctionCount: number
  }
  chains: FeedbackCorrectionChain[]
  records: FeedbackRecord[]
  candidates: FeedbackCandidate[]
  candidateCounts: {reuse: number, improve: number, new: number, total: number}
  byKind: {reuse: FeedbackCandidate[], improve: FeedbackCandidate[], new: FeedbackCandidate[]}
  gaps: string[]
  adopted: false
  published: false
  autoPublish: false
  autoUpgradeStatus: false
  statusUpgraded: false
  taskStatusChanged: false
  progressChanged: false
  trainingAllowed: false
  useForTraining: false
  dispatched: false
  executed: false
  advisoryOnly: true
  requiresHumanReview: true
  mustNot: string[]
}

export type FeedbackExportDocument = {
  schemaVersion: 1
  kind: 'FEEDBACK_EXPORT'
  policyVersion: string
  format: 'json' | 'markdown'
  exportedAt: string | null
  scope: FeedbackScope
  retrieval: FeedbackSummary['retrieval']
  candidateCount: number
  counts: {reuse: number, improve: number, new: number, total: number, outcomes: Record<FeedbackOutcome, number>}
  corrections: FeedbackSummary['corrections']
  chains: FeedbackCorrectionChain[]
  candidates: FeedbackCandidate[]
  records: FeedbackRecord[]
  adopted: false
  published: false
  autoPublish: false
  statusUpgraded: false
  taskStatusChanged: false
  trainingAllowed: false
  useForTraining: false
  dispatched: false
  executed: false
  requiresHumanReview: true
  advisoryOnly: true
  mustNot: string[]
}

export type FeedbackExportResult = {
  schemaVersion: 1
  kind: 'FEEDBACK_EXPORT'
  format: 'json' | 'markdown'
  filename: string
  mimeType: string
  content: string
  document: FeedbackExportDocument
  candidateCount: number
  counts: FeedbackExportDocument['counts']
  adopted: false
  published: false
  autoPublish: false
  trainingAllowed: false
  statusUpgraded: false
  dispatched: false
  executed: false
  requiresHumanReview: true
  mustNot: string[]
}

// ---- Scope / string helpers ----

export function feedbackScopeKey(scope: Pick<FeedbackScope, 'projectId' | 'versionId' | 'repoId' | 'ref'>): string {
  return JSON.stringify([String(scope.projectId), String(scope.versionId), String(scope.repoId || 'unbound'), String(scope.ref || 'main')])
}

export function feedbackTaskKeyString(k?: TaskKey | null): string {
  return k ? `${k.projectId}/${k.versionId}/${k.phase}/${k.taskId}` : ''
}

function normalizeScopeInput(scope: Pick<FeedbackScope, 'projectId' | 'versionId' | 'repoId' | 'ref'>): FeedbackScope {
  if (!isObj(scope)) invalid('scope')
  const projectId = typeof scope.projectId === 'string' ? scope.projectId.trim() : ''
  const versionId = typeof scope.versionId === 'string' ? scope.versionId.trim() : ''
  if (!projectId || projectId.length > 200 || /[\x00-\x1f\x7f]/.test(projectId)) invalid('projectId')
  if (!versionId || versionId.length > 200 || /[\x00-\x1f\x7f]/.test(versionId)) invalid('versionId')
  const repoId = typeof scope.repoId === 'string' && scope.repoId.trim() ? scope.repoId.trim() : 'unbound'
  const ref = typeof scope.ref === 'string' && scope.ref.trim() ? scope.ref.trim() : 'main'
  if (repoId.length > 200 || ref.length > 255 || /[\x00-\x1f\x7f]/.test(repoId + ref)) invalid('ref')
  return {projectId, versionId, repoId, ref}
}

// ---- Redaction ----

const JSON_KV_RE = /(["']?)(?:password|passwd|token|secret|api[_-]?key|apikey|private[_-]?key|access[_-]?token|refresh[_-]?token|cookie|set-cookie|authorization|client[_-]?secret)\1\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;，；]+)/gi
const PRIVATE_KEY_RE = /private|password|passwd|token|secret|credential|cookie|chatHistory|rawLog|rawPrompt|apiKey|api_key|authorization/i

function countSecretHits(raw: string): number {
  let n = 0
  n += (raw.match(JSON_KV_RE) ?? []).length
  n += (raw.match(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/gi) ?? []).length
  n += (raw.match(/<private>[\s\S]*?<\/private>/gi) ?? []).length
  n += (raw.match(/\bbearer\s+[A-Za-z0-9._~+/=-]+/gi) ?? []).length
  n += (raw.match(/\b(?:gh[pousr]_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|sk-[A-Za-z0-9_-]{8,})\b/gi) ?? []).length
  n += (raw.match(/\b[A-Za-z]:\\(?:Users|Documents and Settings)\\[^\r\n\s]+|(?:\/Users\/|\/home\/)[^/\s]+\/[^\r\n\s]*/gi) ?? []).length
  return n
}

export function redactFeedbackText(value: unknown, maxLength = 1200): string {
  if (typeof value !== 'string' || !value) return ''
  const pre = value.replace(JSON_KV_RE, '[redacted]')
  const out = redactHandoffText(pre, maxLength)
  if (containsHandoffSecret(out)) return '[redacted]'
  return out
}

function isPrivateKey(key: string): boolean {
  return PRIVATE_KEY_RE.test(key)
}

function optionalText(v: unknown, path: string, maxLength = 200): string | null {
  if (v === undefined || v === null) return null
  if (typeof v !== 'string') invalid(path)
  const s = v.trim()
  if (!s) return null
  if (s.length > maxLength || /[\x00-\x1f\x7f]/.test(s)) invalid(path)
  return s
}

function stringList(v: unknown, path: string, maxItems = 50, maxLen = 200): string[] {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v) || v.length > maxItems) invalid(path)
  const out: string[] = []
  for (const item of v) {
    const t = optionalText(item, path, maxLen)
    if (t && !out.includes(t)) out.push(t)
  }
  return out
}

function shaOrNull(v: unknown, path: string): string | null {
  const s = optionalText(v, path, 80)
  if (s === null) return null
  if (!/^[0-9a-f]{40}$/i.test(s) && !/^[0-9a-f]{64}$/i.test(s)) invalid(path)
  return s.toLowerCase()
}

export function normalizeFeedbackOutcome(v: unknown): FeedbackOutcome | null {
  if (typeof v !== 'string') return null
  const s = v.trim()
  if ((FEEDBACK_OUTCOMES as readonly string[]).includes(s)) return s as FeedbackOutcome
  if (s === 'manual_correction' || s === 'manual-correction' || s === 'manualCorrection') return 'correction'
  return null
}

const ALLOWED_EVENT_KEYS = new Set([
  'outcome', 'requestId', 'taskKey', 'phase', 'taskId', 'evidenceId', 'evidenceIds', 'evidenceDigest',
  'sourceSha', 'treeSha', 'sourceRef', 'sourceRefs', 'commandId', 'commandIds', 'reason', 'summaryText',
  'summary', 'note', 'applicability', 'applicableScope', 'rollback', 'rollbackSummary', 'verification',
  'attemptId', 'previousEventId', 'correctsEventId', 'elementQuery', 'matchedElementIds', 'elementIds',
  'selectedElementId', 'matchVerdict', 'candidateHint', 'actor',
])

const DEFAULT_ROLLBACK = '撤回本地候选引用或草稿即可；未发布到 Domain Elements、未改线上状态、未派发任务（本地可逆） / Revert local candidate reference only; nothing published or dispatched.'

export type FeedbackNormalizeContext = {
  scope: Pick<FeedbackScope, 'projectId' | 'versionId' | 'repoId' | 'ref'>
  actor: string
  now: string
  allowedElementIds?: readonly string[]
}

export function normalizeFeedbackEvent(input: unknown, context: FeedbackNormalizeContext): FeedbackRecord {
  if (!isObj(input)) invalid('$')
  if (!context || typeof context !== 'object') invalid('context')
  const scope = normalizeScopeInput(context.scope)
  const actor = optionalText(context.actor, 'actor', 200) ?? invalid('actor')
  const nowMs = typeof context.now === 'string' ? Date.parse(context.now) : NaN
  if (!Number.isFinite(nowMs)) invalid('now')
  const recordedAt = new Date(nowMs).toISOString()

  let privateKeysDropped = 0
  let secretHits = 0
  for (const k of Object.keys(input)) {
    if (ALLOWED_EVENT_KEYS.has(k)) continue
    if (isPrivateKey(k)) { privateKeysDropped++; continue }
    invalid(k)
  }

  const outcome = normalizeFeedbackOutcome(input.outcome)
  if (!outcome) invalid('outcome', 'INVALID_OUTCOME')

  // Task key (if any) must belong to this exact scope.
  let taskKey: TaskKey | null = null
  if (input.taskKey !== undefined && input.taskKey !== null) {
    const p = parseTaskKey(input.taskKey)
    if (!p.ok) throw new FeedbackError('INVALID_INPUT', 422, 'taskKey')
    taskKey = p.value
  } else {
    const tid = optionalText(input.taskId, 'taskId', 200)
    const phase = optionalText(input.phase, 'phase', 100)
    if (tid || phase) {
      const p = parseTaskKey({projectId: scope.projectId, versionId: scope.versionId, phase: phase ?? 'implementation', taskId: tid ?? ''})
      if (!p.ok) throw new FeedbackError('INVALID_INPUT', 422, 'taskKey')
      taskKey = p.value
    }
  }
  if (taskKey && (String(taskKey.projectId) !== scope.projectId || String(taskKey.versionId) !== scope.versionId)) {
    throw new FeedbackError('TASK_OUT_OF_SCOPE', 422, 'taskKey')
  }

  const sourceSha = shaOrNull(input.sourceSha, 'sourceSha')
  const treeSha = shaOrNull(input.treeSha, 'treeSha')
  const evidenceDigestRaw = optionalText(input.evidenceDigest, 'evidenceDigest', 80)
  let evidenceDigest: string | null = null
  if (evidenceDigestRaw !== null) {
    if (!/^[0-9a-f]{64}$/i.test(evidenceDigestRaw)) invalid('evidenceDigest')
    evidenceDigest = evidenceDigestRaw.toLowerCase()
  }

  const evidenceId = optionalText(input.evidenceId, 'evidenceId', 200)
  const evidenceIds = stringList(input.evidenceIds, 'evidenceIds')
  if (evidenceId && !evidenceIds.includes(evidenceId)) evidenceIds.unshift(evidenceId)

  const commandIds = stringList(input.commandIds, 'commandIds', 30, 200)
  const singleCmd = optionalText(input.commandId, 'commandId', 200)
  if (singleCmd && !commandIds.includes(singleCmd)) commandIds.unshift(singleCmd)

  const sourceRefs = stringList(input.sourceRefs, 'sourceRefs', 30, 1000)
  const singleRef = optionalText(input.sourceRef, 'sourceRef', 1000)
  if (singleRef && !sourceRefs.includes(singleRef)) sourceRefs.unshift(singleRef)
  const cleanSourceRefs = sourceRefs.map(s => redactFeedbackText(s, 1000)).filter(Boolean)

  // Verification object / summary string.
  let vStatusRaw: unknown
  let vCommandRaw: unknown
  let vSummaryRaw: unknown
  let vEvidenceRaw: unknown
  if (input.verification !== undefined && input.verification !== null) {
    if (typeof input.verification === 'string') {
      vSummaryRaw = input.verification
    } else if (isObj(input.verification)) {
      vStatusRaw = input.verification.status
      vCommandRaw = input.verification.commandId
      vSummaryRaw = input.verification.summary
      vEvidenceRaw = input.verification.evidenceIds
    } else invalid('verification')
  }
  let verificationStatus: FeedbackVerificationStatus = 'NOT_RUN'
  if (vStatusRaw !== undefined && vStatusRaw !== null && vStatusRaw !== '') {
    if (typeof vStatusRaw !== 'string' || !(FEEDBACK_VERIFICATION_STATUSES as readonly string[]).includes(vStatusRaw)) invalid('verification.status')
    verificationStatus = vStatusRaw as FeedbackVerificationStatus
  }
  const vCommandId = optionalText(vCommandRaw, 'verification.commandId', 200) ?? commandIds[0] ?? null
  const vEvidenceIds = stringList(vEvidenceRaw, 'verification.evidenceIds', 50, 200)
  const vSummary = redactFeedbackText(typeof vSummaryRaw === 'string' ? vSummaryRaw : '', 1200)

  if (outcome === 'success' && verificationStatus === 'FAIL') {
    throw new FeedbackError('OUTCOME_VERIFICATION_CONFLICT', 422, 'verification.status')
  }

  const rawReason = typeof input.reason === 'string' ? input.reason : (typeof input.note === 'string' ? input.note : '')
  const rawSummary = typeof input.summaryText === 'string' ? input.summaryText : (typeof input.summary === 'string' ? input.summary : '')
  secretHits += countSecretHits(rawReason) + countSecretHits(rawSummary)
  const reason = redactFeedbackText(rawReason, 2000)
  const summaryText = redactFeedbackText(rawSummary, 2000)

  let applicabilityRaw = ''
  const appIn = input.applicability !== undefined ? input.applicability : input.applicableScope
  if (typeof appIn === 'string') applicabilityRaw = appIn
  else if (Array.isArray(appIn)) applicabilityRaw = appIn.filter(x => typeof x === 'string').join('; ')
  else if (isObj(appIn) && typeof appIn.conditions === 'string') applicabilityRaw = appIn.conditions
  else if (appIn !== undefined && appIn !== null) invalid('applicability')
  secretHits += countSecretHits(applicabilityRaw)
  let applicability = redactFeedbackText(applicabilityRaw, 1000)
  if (!applicability) {
    applicability = `${scope.projectId}/${scope.versionId}${taskKey ? ' · ' + String(taskKey.phase) + '/' + String(taskKey.taskId) : ''}`
  }

  const rbRaw = input.rollback !== undefined ? input.rollback : input.rollbackSummary
  if (rbRaw !== undefined && rbRaw !== null && typeof rbRaw !== 'string') invalid('rollback')
  const rbStr = typeof rbRaw === 'string' ? rbRaw : ''
  secretHits += countSecretHits(rbStr)
  const rollback = redactFeedbackText(rbStr, 1000) || DEFAULT_ROLLBACK

  // Locked 14 pool allowlist.
  const allowed = new Set<string>(context.allowedElementIds ?? R8_LOCKED_ELEMENT_IDS)
  const rawElList: unknown[] = []
  for (const field of ['elementIds', 'matchedElementIds'] as const) {
    const v = input[field]
    if (v === undefined || v === null) continue
    if (!Array.isArray(v)) invalid(field)
    rawElList.push(...v)
  }
  let droppedElement = false
  const elementIds: string[] = []
  for (const item of rawElList) {
    if (typeof item !== 'string') invalid('elementIds')
    const id = item.trim()
    if (!id) continue
    if (!allowed.has(id)) { droppedElement = true; continue }
    if (!elementIds.includes(id)) elementIds.push(id)
  }
  const selectedEl = optionalText(input.selectedElementId, 'selectedElementId', 120)
  if (selectedEl) {
    if (allowed.has(selectedEl)) {
      const rest = elementIds.filter(x => x !== selectedEl)
      elementIds.splice(0, elementIds.length, selectedEl, ...rest)
    } else droppedElement = true
  }

  const elementQuery = redactFeedbackText(typeof input.elementQuery === 'string' ? input.elementQuery : '', 300)
  let matchVerdict: FeedbackMatchVerdict
  if (input.matchVerdict !== undefined && input.matchVerdict !== null && input.matchVerdict !== '') {
    if (typeof input.matchVerdict !== 'string' || !(FEEDBACK_MATCH_VERDICTS as readonly string[]).includes(input.matchVerdict)) invalid('matchVerdict')
    matchVerdict = input.matchVerdict as FeedbackMatchVerdict
  } else {
    matchVerdict = elementIds.length > 0 ? 'hit' : (elementQuery ? 'no-hit' : 'unverified')
  }
  let hitWithoutElement = false
  if (matchVerdict === 'hit' && elementIds.length === 0) {
    hitWithoutElement = true
    matchVerdict = elementQuery ? 'no-hit' : 'unverified'
  }

  let candidateHint: FeedbackCandidateKind | 'none' | null = null
  if (input.candidateHint !== undefined && input.candidateHint !== null && input.candidateHint !== '') {
    if (input.candidateHint !== 'reuse' && input.candidateHint !== 'improve' && input.candidateHint !== 'new' && input.candidateHint !== 'none') invalid('candidateHint')
    candidateHint = input.candidateHint
  }

  const attemptId = optionalText(input.attemptId, 'attemptId', 200)
  const previousEventId = optionalText(input.previousEventId, 'previousEventId', 200)
  const correctsEventId = optionalText(input.correctsEventId, 'correctsEventId', 200)
  const requestIdInput = optionalText(input.requestId, 'requestId', 200)

  const evidenceKey = evidenceDigest
    ? 'dg:' + evidenceDigest
    : evidenceId
      ? 'ev:' + evidenceId
      : sourceSha
        ? 'sha:' + sourceSha + (commandIds[0] ? '@' + commandIds[0] : '')
        : 'ct:' + handoffPlanDigest({outcome, taskKey: taskKey ?? null, sourceRefs: cleanSourceRefs, commandIds, reason, summaryText})

  const dedupePayload = {scope, taskKey: taskKey ?? null, evidenceKey, outcome}
  const dedupeHash = handoffPlanDigest(dedupePayload)
  const dedupeKey = 'fbk-' + dedupeHash
  const feedbackId = 'fb-' + dedupeHash.slice(0, 32)
  const requestId = requestIdInput ?? ('fbreq-' + dedupeHash.slice(0, 32))

  const verification: FeedbackVerification = {
    status: verificationStatus, commandId: vCommandId, summary: vSummary, evidenceIds: vEvidenceIds,
  }
  const requestDigest = handoffPlanDigest({
    outcome, scope, taskKey: taskKey ?? null, evidenceKey, evidenceId, evidenceDigest, sourceSha, treeSha,
    sourceRefs: cleanSourceRefs, commandIds, reason, summaryText, applicability, rollback, verification,
    elementQuery, elementIds, matchVerdict, candidateHint, attemptId, previousEventId, correctsEventId, actor,
  })

  const privateFieldsRedacted = privateKeysDropped + secretHits
  const gaps: string[] = []
  if (privateFieldsRedacted > 0) gaps.push('PRIVATE_REDACTED')
  if (droppedElement) gaps.push('ELEMENT_ID_FILTERED')
  if (!evidenceDigest && !evidenceId && !sourceSha) gaps.push('EVIDENCE_UNSPECIFIED')
  if (hitWithoutElement) gaps.push('MATCH_HIT_WITHOUT_ELEMENT')
  if (verificationStatus !== 'PASS') gaps.push('VERIFICATION_NOT_PASS')
  if (matchVerdict === 'false-match') gaps.push('FALSE_MATCH_REPORTED')
  if (outcome === 'unconfirmed') gaps.push('OUTCOME_UNCONFIRMED')

  return {
    schemaVersion: 1,
    feedbackId,
    dedupeKey,
    requestId,
    requestDigest,
    evidenceKey,
    scope,
    ...(taskKey ? {taskKey: clone(taskKey)} : {}),
    outcome,
    evidenceId,
    evidenceIds,
    evidenceDigest,
    sourceSha,
    treeSha,
    sourceRefs: cleanSourceRefs,
    attemptId,
    previousEventId,
    correctsEventId,
    commandIds,
    reason,
    summaryText,
    applicability,
    rollback,
    verification,
    elementQuery,
    elementIds,
    matchVerdict,
    candidateHint,
    gaps,
    privateFieldsRedacted,
    actor,
    recordedAt,
    adopted: false,
    published: false,
    autoPublish: false,
    trainingAllowed: false,
    useForTraining: false,
    statusUpgraded: false,
    taskStatusChanged: false,
    dispatched: false,
    executed: false,
    requiresHumanReview: true,
  }
}

// ---- Dedupe / ordering ----

export function dedupeFeedbackRecords(records: readonly FeedbackRecord[]): {records: FeedbackRecord[], duplicateCount: number} {
  if (!Array.isArray(records)) invalid('records')
  const seen = new Set<string>()
  const out: FeedbackRecord[] = []
  let duplicateCount = 0
  for (const r of records) {
    if (!r || typeof r.dedupeKey !== 'string') invalid('records')
    if (seen.has(r.dedupeKey)) { duplicateCount++; continue }
    seen.add(r.dedupeKey)
    out.push(clone(r))
  }
  return {records: out, duplicateCount}
}

function sameTaskScope(a: FeedbackRecord, b: FeedbackRecord): boolean {
  if (a.taskKey && b.taskKey) return feedbackTaskKeyString(a.taskKey) === feedbackTaskKeyString(b.taskKey)
  return !a.taskKey && !b.taskKey
}

function emptyOutcomes(): Record<FeedbackOutcome, number> {
  return {success: 0, failure: 0, unconfirmed: 0, retry: 0, correction: 0}
}

function computeCorrectionLinks(seq: readonly FeedbackRecord[]): {correctedFailureIds: string[], correctedBy: Map<string, string>} {
  const correctedBy = new Map<string, string>()
  for (const r of seq) {
    if (r.outcome !== 'correction') continue
    const open = seq.filter(x => x.outcome === 'failure' && !correctedBy.has(x.feedbackId) && x.feedbackId !== r.feedbackId)
    const explicitId = r.correctsEventId ?? r.previousEventId
    let target: FeedbackRecord | undefined
    if (explicitId) {
      target = open.find(x => x.feedbackId === explicitId)
    } else {
      target = open.filter(x => sameTaskScope(x, r) && (x.evidenceKey === r.evidenceKey || (r.attemptId !== null && x.attemptId === r.attemptId))).at(-1)
      if (!target) target = open.filter(x => sameTaskScope(x, r)).at(-1)
    }
    if (target) correctedBy.set(target.feedbackId, r.feedbackId)
  }
  return {correctedFailureIds: [...correctedBy.keys()].sort(cmpStr), correctedBy}
}

function computeChains(seq: readonly FeedbackRecord[]): FeedbackCorrectionChain[] {
  const n = seq.length
  const parent = seq.map((_, i) => i)
  const find = (start: number): number => {
    let i = start
    for (;;) {
      const next = parent[i]
      if (next === undefined || next === i) return i
      i = next
    }
  }
  const union = (a: number, b: number) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb) }
  const byId = new Map<string, number>()
  seq.forEach((r, i) => { if (!byId.has(r.feedbackId)) byId.set(r.feedbackId, i) })
  for (let i = 0; i < n; i++) {
    const r = seq[i]
    if (!r) continue
    for (const link of [r.correctsEventId, r.previousEventId]) {
      if (!link) continue
      const j = byId.get(link)
      if (j !== undefined && j !== i) union(i, j)
    }
  }
  const groups = new Map<number, number[]>()
  for (let i = 0; i < n; i++) {
    const root = find(i)
    const arr = groups.get(root) ?? []
    arr.push(i)
    groups.set(root, arr)
  }
  const chains: FeedbackCorrectionChain[] = []
  for (const idxs of groups.values()) {
    if (idxs.length < 2) continue
    const members = idxs.map(i => seq[i]).filter((r): r is FeedbackRecord => Boolean(r))
    const first = members[0]
    if (!first) continue
    const outcomes = members.map(m => m.outcome)
    let corrected = false
    for (let k = 0; k < members.length; k++) {
      const m = members[k]
      if (m && m.outcome === 'correction' && members.slice(0, k).some(x => x.outcome === 'failure' || x.outcome === 'unconfirmed')) corrected = true
    }
    const last = members[members.length - 1]
    const status: FeedbackCorrectionChain['status'] = last?.outcome === 'correction' ? 'corrected'
      : last?.outcome === 'retry' ? 'retrying'
        : last?.outcome === 'success' ? 'recovered'
          : last?.outcome === 'unconfirmed' ? 'unconfirmed' : 'open'
    chains.push({
      chainId: 'ch-' + handoffPlanDigest({root: first.feedbackId}).slice(0, 24),
      rootFeedbackId: first.feedbackId,
      feedbackIds: members.map(m => m.feedbackId),
      outcomes,
      status,
      corrected,
    })
  }
  chains.sort((a, b) => cmpStr(a.chainId, b.chainId))
  return chains
}

// ---- Candidate proposals ----

export type FeedbackProposeOptions = {
  scope?: Pick<FeedbackScope, 'projectId' | 'versionId' | 'repoId' | 'ref'>
  elementPool?: readonly FeedbackElementInfo[]
  retrievalSource?: {repository?: string, commit?: string}
  lang?: string
}

type ModelOptions = FeedbackProposeOptions & {taskId?: string}

function computeModel(records: readonly FeedbackRecord[], options: ModelOptions) {
  const pool = options.elementPool
  const poolIds = pool ? new Set(pool.map(e => e.id)) : null
  const poolById = new Map<string, FeedbackElementInfo>()
  for (const e of pool ?? []) poolById.set(e.id, e)

  // Stable sequence by recordedAt then original order.
  const decorated = (Array.isArray(records) ? records : []).map((r, index) => ({r, index}))
  if (decorated.some(d => !d.r || typeof d.r.dedupeKey !== 'string')) invalid('records')
  decorated.sort((a, b) => (Date.parse(a.r.recordedAt) - Date.parse(b.r.recordedAt)) || (a.index - b.index))
  const ordered = decorated.map(d => d.r)
  const {records: dedupAll, duplicateCount} = dedupeFeedbackRecords(ordered)
  const taskFilter = options.taskId && options.taskId.trim() ? options.taskId.trim() : null
  const seq = taskFilter ? dedupAll.filter(r => r.taskKey && String(r.taskKey.taskId) === taskFilter) : dedupAll

  const outcomes = emptyOutcomes()
  for (const r of seq) outcomes[r.outcome] += 1

  const {correctedFailureIds, correctedBy} = computeCorrectionLinks(seq)
  const failureIds = seq.filter(r => r.outcome === 'failure').map(r => r.feedbackId)
  const unresolvedFailureIds = failureIds.filter(id => !correctedBy.has(id))
  const chains = computeChains(seq)

  // Candidate groups.
  const groups = new Map<string, FeedbackRecord[]>()
  for (const r of seq) {
    const keptPool = poolIds ? r.elementIds.filter(id => poolIds.has(id)) : r.elementIds
    const primaryEl = keptPool[0] ?? null
    const taskPart = r.taskKey ? 'task:' + feedbackTaskKeyString(r.taskKey) : 'scope:general'
    let key: string
    if (r.matchVerdict === 'false-match') key = 'fm:' + (primaryEl ?? (r.elementQuery.toLowerCase() || taskPart))
    else if (primaryEl) key = 'el:' + primaryEl
    else key = 'new:' + (r.elementQuery.trim().toLowerCase() || taskPart)
    const arr = groups.get(key) ?? []
    arr.push(r)
    groups.set(key, arr)
  }

  const en = options.lang === 'en' || options.lang === 'en-US'
  const candidates: FeedbackCandidate[] = []
  const correctedSet = new Set(correctedFailureIds)

  for (const [groupKey, groupRecords] of groups) {
    const first = groupRecords[0]
    if (!first) continue
    const gOutcomes = emptyOutcomes()
    for (const r of groupRecords) gOutcomes[r.outcome] += 1
    const hasFalseMatch = groupRecords.some(r => r.matchVerdict === 'false-match')
    const firstKept = first.elementIds.filter(id => (poolIds ? poolIds.has(id) : true))
    // Group may mix slightly different kept sets when grouping by primary; gather union of valid related IDs.
    const relatedIds: string[] = []
    for (const r of groupRecords) {
      for (const id of r.elementIds) if ((!poolIds || poolIds.has(id)) && !relatedIds.includes(id)) relatedIds.push(id)
    }
    const targetEl = hasFalseMatch
      ? (relatedIds[0] ?? firstKept[0] ?? null)
      : (relatedIds[0] ?? null)

    let kind: FeedbackCandidateKind
    if (hasFalseMatch) kind = targetEl ? 'improve' : 'new'
    else if (targetEl) {
      const improveSignals = gOutcomes.failure > 0 || gOutcomes.retry > 0 || gOutcomes.correction > 0 || gOutcomes.unconfirmed > 0
        || groupRecords.some(r => r.candidateHint === 'improve')
      kind = improveSignals ? 'improve' : 'reuse'
    } else kind = 'new'

    const basisCodes: string[] = []
    const pushBasis = (c: string) => { if (!basisCodes.includes(c)) basisCodes.push(c) }
    if (hasFalseMatch) pushBasis('FALSE_MATCH')
    if (kind === 'new' && groupRecords.some(r => r.matchVerdict === 'no-hit' || r.elementQuery)) pushBasis('NO_HIT')
    if (kind === 'reuse') pushBasis('POSITIVE_REUSE')
    if (gOutcomes.failure > 0) pushBasis('FAILURE_LESSON')
    if (gOutcomes.retry > 0) pushBasis('RETRY_LESSON')
    if (gOutcomes.correction > 0) pushBasis('CORRECTION_LESSON')
    if (gOutcomes.unconfirmed > 0) pushBasis('UNCONFIRMED_FEEDBACK')
    if (!basisCodes.length) pushBasis('FEEDBACK_LESSON')

    const candidateId = 'ec-' + handoffPlanDigest({groupKey}).slice(0, 32)

    // Source facet.
    const sourceRefs: string[] = []
    const evidenceIds: string[] = []
    const feedbackIds: string[] = []
    const taskKeys: TaskKey[] = []
    const taskKeySeen = new Set<string>()
    let sourceSha: string | null = null
    let treeSha: string | null = null
    const commandIds: string[] = []
    for (const r of groupRecords) {
      for (const s of r.sourceRefs) if (!sourceRefs.includes(s)) sourceRefs.push(s)
      for (const e of [...r.evidenceIds, ...r.verification.evidenceIds]) if (!evidenceIds.includes(e)) evidenceIds.push(e)
      feedbackIds.push(r.feedbackId)
      if (r.taskKey) {
        const tkId = feedbackTaskKeyString(r.taskKey)
        if (!taskKeySeen.has(tkId)) { taskKeySeen.add(tkId); taskKeys.push(clone(r.taskKey)) }
      }
      if (!sourceSha && r.sourceSha) sourceSha = r.sourceSha
      if (!treeSha && r.treeSha) treeSha = r.treeSha
      for (const c of [...r.commandIds, ...(r.verification.commandId ? [r.verification.commandId] : [])]) if (!commandIds.includes(c)) commandIds.push(c)
    }
    const scope: FeedbackScope = options.scope
      ? normalizeScopeInput(options.scope)
      : first.scope

    const repository = options.retrievalSource?.repository || R8_ELEMENT_PIN.repository
    const commit = options.retrievalSource?.commit || R8_ELEMENT_PIN.commit
    const source: FeedbackCandidateSource = {
      repository, commit, elementRepository: repository, elementCommit: commit,
      projectId: scope.projectId, versionId: scope.versionId, repoId: scope.repoId, ref: scope.ref,
      sourceSha, treeSha, sourceRefs, evidenceIds, feedbackIds, taskKeys,
      firstRecordedAt: groupRecords[0]?.recordedAt ?? first.recordedAt,
      lastRecordedAt: groupRecords[groupRecords.length - 1]?.recordedAt ?? first.recordedAt,
    }

    // Applicability facet.
    const distinctApp: string[] = []
    for (const r of groupRecords) if (r.applicability && !distinctApp.includes(r.applicability)) distinctApp.push(r.applicability)
    const applicability = redactFeedbackText(distinctApp.slice(0, 2).join('；'), 1000)
      || `${scope.projectId}/${scope.versionId}`
    const taskIds = taskKeys.map(k => String(k.taskId))
    const phases: string[] = []
    for (const k of taskKeys) if (!phases.includes(String(k.phase))) phases.push(String(k.phase))
    const applicableScope = {
      projectId: scope.projectId, versionId: scope.versionId, repoId: scope.repoId, ref: scope.ref,
      taskIds, phases, conditions: applicability,
    }

    // Reason facet (redacted synthesis, bounded excerpts of redacted reasons).
    const elInfo = targetEl ? poolById.get(targetEl) : undefined
    const reasonParts: string[] = []
    if (hasFalseMatch) {
      reasonParts.push(en
        ? 'False match: retrieval/match selected an unsuitable element; improve match boundary/terms/avoid instead of reusing it.'
        : '误匹配反馈：匹配到的元件与实际意图不符，改进匹配边界/terms/avoid 约束，不直接复用该匹配。')
    } else if (kind === 'new') {
      reasonParts.push(groupRecords.some(r => r.matchVerdict === 'no-hit')
        ? (en ? 'No hit in the locked 14 R8 retrieval pool; propose a new candidate practice/element.' : 'R8 锁定 14 项检索无命中，提出新增候选经验/元件。')
        : (en ? 'Archived execution lesson without verified existing element match; propose a new candidate.' : '归档经验暂无已核实现有元件匹配，提出新增候选。'))
    } else if (kind === 'reuse') {
      reasonParts.push(en
        ? `Positive reuse experience for existing element ${targetEl}; proposed as candidate only (adopted=false).`
        : `现有元件 ${targetEl} 的正向复用经验，提出复用候选（adopted=false，不自动采用/发布）。`)
    } else {
      reasonParts.push(en
        ? `Improvement/reflow experience for element ${targetEl} from failure/retry/correction/unconfirmed evidence.`
        : `基于失败/重试/人工纠正/未确认证据，提出对现有元件 ${targetEl} 的改进候选。`)
    }
    reasonParts.push(en
      ? `Deduped outcomes: success=${gOutcomes.success}, failure=${gOutcomes.failure}, unconfirmed=${gOutcomes.unconfirmed}, retry=${gOutcomes.retry}, correction=${gOutcomes.correction}.`
      : `去重后统计：成功${gOutcomes.success}、失败${gOutcomes.failure}、未确认${gOutcomes.unconfirmed}、重试${gOutcomes.retry}、人工纠正${gOutcomes.correction}。`)
    const excerpts: string[] = []
    for (const r of groupRecords) {
      const snippet = redactFeedbackText(r.reason || r.summaryText, 240)
      if (snippet && !excerpts.includes(snippet)) excerpts.push(snippet)
      if (excerpts.length >= 3) break
    }
    if (excerpts.length) reasonParts.push(excerpts.join('；'))
    if (elInfo?.avoid) reasonParts.push(en ? `Element avoid boundary: ${redactFeedbackText(elInfo.avoid, 200)}` : `元件不适用边界 avoid：${redactFeedbackText(elInfo.avoid, 200)}`)
    const reason = redactFeedbackText(reasonParts.join(' '), 2000)

    // Verification facet.
    const checks = groupRecords.map(r => ({
      feedbackId: r.feedbackId,
      outcome: r.outcome,
      status: r.verification.status,
      commandId: r.verification.commandId ?? r.commandIds[0] ?? null,
      evidenceIds: r.verification.evidenceIds.length ? [...r.verification.evidenceIds] : [...r.evidenceIds],
      summary: r.verification.summary || r.summaryText || '',
    }))
    const groupUnresolved = groupRecords.filter(r => r.outcome === 'failure' && !correctedSet.has(r.feedbackId)).length
    let vStatus: FeedbackVerificationStatus = 'UNKNOWN'
    if (kind === 'reuse') {
      if (checks.some(c => c.status === 'PASS')) vStatus = 'PASS'
      else vStatus = checks.find(c => c.status !== 'PASS')?.status ?? 'NOT_RUN'
    } else if (groupUnresolved > 0 && checks.some(c => c.status === 'FAIL')) vStatus = 'FAIL'
    else if (checks.some(c => c.status === 'PASS')) vStatus = 'PASS'
    else {
      for (const st of ['ENV_BLOCKED', 'NOT_RUN', 'UNKNOWN'] as const) {
        if (checks.some(c => c.status === st)) { vStatus = st; break }
      }
    }
    const verified = vStatus === 'PASS' && groupUnresolved === 0
    const vSummaryParts: string[] = [verified
      ? (en ? 'Supporting checks PASS and linked failures corrected.' : '支撑验证 PASS，关联失败已纠正闭环。')
      : (en ? 'Verification not fully PASS or open failures remain; candidate is a draft for human review only, never auto-adopted or status-upgrading.'
        : '验证未全部 PASS 或仍有未闭环失败；候选仅为人工评审草稿，不代表已验证、未自动升级状态。')]
    if (commandIds.length) vSummaryParts.push((en ? 'Commands: ' : '验证命令标识：') + commandIds.join(', '))
    const verification: FeedbackCandidateVerification = {
      status: vStatus, verified, commandId: commandIds[0] ?? null, commandIds, summary: redactFeedbackText(vSummaryParts.join(' '), 1200), evidenceIds, checks,
    }

    const rollback = redactFeedbackText(groupRecords.map(r => r.rollback).find(Boolean) || DEFAULT_ROLLBACK, 1000) || DEFAULT_ROLLBACK
    const labelPrefix = kind === 'reuse' ? (en ? 'Reuse candidate' : '复用候选')
      : kind === 'improve' ? (en ? 'Improve candidate' : '改进候选') : (en ? 'New candidate' : '新增候选')
    const titleText = targetEl ?? first.elementQuery ?? ''
    const title = redactFeedbackText(`${labelPrefix}${titleText ? ' · ' + titleText : ''}`, 120)

    const summaryFacet: FeedbackCandidateSummary = {source, applicability, reason, verification, rollback}

    candidates.push({
      schemaVersion: 1,
      candidateId,
      kind,
      proposalType: kind,
      action: kind,
      targetElementId: kind === 'new' ? null : targetEl,
      elementIds: relatedIds,
      title,
      elementQuery: first.elementQuery || groupRecords.find(r => r.elementQuery)?.elementQuery || '',
      source,
      applicability,
      applicableScope,
      reason,
      verification,
      rollback,
      rollbackSummary: rollback,
      summary: summaryFacet,
      basisCodes,
      outcomes: gOutcomes,
      doNotAdoptMatchedElement: hasFalseMatch,
      adopted: false,
      published: false,
      publishStatus: 'NOT_PUBLISHED',
      status: 'candidate',
      reviewState: 'PENDING_HUMAN_REVIEW',
      autoPublish: false,
      statusUpgraded: false,
      taskStatusChanged: false,
      trainingAllowed: false,
      useForTraining: false,
      dispatched: false,
      executed: false,
      requiresHumanReview: true,
      mustNot: [...FEEDBACK_MUST_NOT],
    })
  }

  const byKind = {reuse: [] as FeedbackCandidate[], improve: [] as FeedbackCandidate[], new: [] as FeedbackCandidate[]}
  for (const c of candidates) byKind[c.kind].push(c)
  const candidateCounts = {reuse: byKind.reuse.length, improve: byKind.improve.length, new: byKind.new.length, total: candidates.length}

  const gaps: string[] = []
  const gapSet = new Set<string>()
  for (const r of seq) for (const g of r.gaps) gapSet.add(g)
  if (unresolvedFailureIds.length > 0) gapSet.add('OPEN_FAILURES_PRESENT')
  if (seq.some(r => r.verification.status !== 'PASS')) gapSet.add('UNVERIFIED_FEEDBACK_PRESENT')
  for (const g of gapSet) gaps.push(g)
  gaps.sort(cmpStr)

  const generatedAt = seq.length ? seq[seq.length - 1]?.recordedAt ?? null : null

  return {
    seq, duplicateCount, outcomes, correctedFailureIds, unresolvedFailureIds, chains, candidates, byKind, candidateCounts, gaps, generatedAt,
  }
}

export function proposeFeedbackCandidates(records: readonly FeedbackRecord[], options: FeedbackProposeOptions = {}): FeedbackCandidate[] {
  return computeModel(records, options).candidates
}

export function summarizeFeedback(input: {
  scope: Pick<FeedbackScope, 'projectId' | 'versionId' | 'repoId' | 'ref'>
  records: readonly FeedbackRecord[]
  elementPool?: readonly FeedbackElementInfo[]
  retrievalSource?: {repository?: string, commit?: string}
  lang?: string
  now?: string
  taskId?: string
}): FeedbackSummary {
  const scope = normalizeScopeInput(input.scope)
  const model = computeModel(input.records ?? [], {
    scope, ...(input.elementPool ? {elementPool: input.elementPool} : {}),
    ...(input.retrievalSource ? {retrievalSource: input.retrievalSource} : {}),
    ...(input.lang ? {lang: input.lang} : {}),
    ...(input.taskId ? {taskId: input.taskId} : {}),
  })
  const retrievalSource = input.retrievalSource ?? {}
  return {
    schemaVersion: 1,
    kind: 'FEEDBACK_SUMMARY',
    policyVersion: FEEDBACK_POLICY_VERSION,
    scope,
    // Deterministic timestamp: latest contributing record (or explicit injected now), never wall clock.
    generatedAt: input.now !== undefined ? input.now : model.generatedAt,
    retrieval: {
      repository: retrievalSource.repository || R8_ELEMENT_PIN.repository,
      commit: retrievalSource.commit || R8_ELEMENT_PIN.commit,
      poolSize: 14,
      capabilityIds: [...R8_LOCKED_ELEMENT_IDS],
      adopted: false,
    },
    total: model.seq.length,
    totalRecorded: model.seq.length,
    uniqueEvidenceCount: new Set(model.seq.map(r => r.evidenceKey)).size,
    duplicateCount: model.duplicateCount,
    duplicatesSuppressed: model.duplicateCount,
    outcomes: model.outcomes,
    positiveCount: model.outcomes.success,
    negativeCount: model.outcomes.failure,
    corrections: {
      correctedFailureIds: model.correctedFailureIds,
      unresolvedFailureIds: model.unresolvedFailureIds,
      correctedFailureCount: model.correctedFailureIds.length,
      unresolvedFailureCount: model.unresolvedFailureIds.length,
      correctionCount: model.outcomes.correction,
    },
    chains: model.chains,
    records: clone(model.seq),
    candidates: model.candidates,
    candidateCounts: model.candidateCounts,
    byKind: model.byKind,
    gaps: model.gaps,
    adopted: false,
    published: false,
    autoPublish: false,
    autoUpgradeStatus: false,
    statusUpgraded: false,
    taskStatusChanged: false,
    progressChanged: false,
    trainingAllowed: false,
    useForTraining: false,
    dispatched: false,
    executed: false,
    advisoryOnly: true,
    requiresHumanReview: true,
    mustNot: [...FEEDBACK_MUST_NOT],
  }
}

// ---- Export ----

function redactTree(value: unknown): unknown {
  if (typeof value === 'string') return redactFeedbackText(value, 8000)
  if (Array.isArray(value)) return value.map(redactTree)
  if (isObj(value)) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) out[k] = redactTree(v)
    }
    return out
  }
  return value
}

function mdText(v: unknown): string {
  const s = typeof v === 'string' ? v : String(v ?? '')
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r?\n/g, ' ')
}

function mdCode(v: unknown): string {
  return '`' + String(v ?? '').replace(/`/g, "'").replace(/\r?\n/g, ' ') + '`'
}

export function renderFeedbackExportMarkdown(doc: FeedbackExportDocument): string {
  const lines: string[] = []
  lines.push('# R8.1 经验与 Element 回流候选导出 / Experience & Element Feedback Candidates')
  lines.push('')
  lines.push('> 边界声明 / Boundary: 候选仅供人工评审。未发布到 Domain Elements、未自动采用、未升级任务状态、不用于训练、未派发真实任务。' +
    ' / Human review only: not published to Domain Elements, not adopted, no task status upgrade, not for training, no task dispatched.')
  lines.push('')
  lines.push(`- Scope: ${mdCode(doc.scope.projectId + '/' + doc.scope.versionId + '@' + doc.scope.repoId + ':' + doc.scope.ref)}`)
  lines.push(`- Retrieval source: ${mdCode(doc.retrieval.repository + '@' + doc.retrieval.commit)} (pool=${doc.retrieval.poolSize}, adopted=${String(doc.retrieval.adopted)})`)
  lines.push(`- 统计 Outcomes (deduped): success=${doc.counts.outcomes.success}, failure=${doc.counts.outcomes.failure}, unconfirmed=${doc.counts.outcomes.unconfirmed}, retry=${doc.counts.outcomes.retry}, correction=${doc.counts.outcomes.correction}`)
  lines.push(`- 纠正 Correction: correctedFailures=${doc.corrections.correctedFailureCount}, unresolvedFailures=${doc.corrections.unresolvedFailureCount}`)
  lines.push(`- 候选 Candidates: total=${doc.candidateCount} (reuse=${doc.counts.reuse}, improve=${doc.counts.improve}, new=${doc.counts.new}), adopted=${String(doc.adopted)}, published=${String(doc.published)}`)
  lines.push('')

  const groups: Array<{kind: FeedbackCandidateKind, title: string}> = [
    {kind: 'reuse', title: '复用候选 / Reuse candidates'},
    {kind: 'improve', title: '改进候选 / Improve candidates'},
    {kind: 'new', title: '新增候选 / New candidates'},
  ]
  for (const g of groups) {
    lines.push(`## ${g.title}`)
    lines.push('')
    const list = doc.candidates.filter(c => c.kind === g.kind)
    if (!list.length) { lines.push('- （无 / None）'); lines.push(''); continue }
    for (const c of list) {
      lines.push(`### ${mdText(c.title)} (${mdCode(c.candidateId)})`)
      lines.push(`- 状态 Status: ${mdCode(c.status + ' / ' + c.reviewState)}, adopted=${String(c.adopted)}, published=${String(c.published)}`)
      lines.push(`- 来源 Source: project=${mdCode(c.source.projectId + '/' + c.source.versionId)}, repo=${mdCode(c.source.repoId + ':' + c.source.ref)}, ` +
        `sourceSha=${mdCode(c.source.sourceSha ?? '—')}, evidenceIds=${mdCode(c.source.evidenceIds.join(', ') || '—')}, ` +
        `feedbackIds=${mdCode(c.source.feedbackIds.join(', '))}, refs=${mdCode(c.source.sourceRefs.join(', ') || '—')}, upstream=${mdCode(c.source.repository + '@' + c.source.commit)}`)
      lines.push(`- 适用范围 Applicable scope: ${mdText(c.applicability)}`)
      lines.push(`- 原因 Reason: ${mdText(c.reason)}`)
      lines.push(`- 验证 Verification: status=${mdCode(c.verification.status)}, verified=${String(c.verification.verified)}, commands=${mdCode(c.verification.commandIds.join(', ') || '—')} — ${mdText(c.verification.summary)}`)
      lines.push(`- 回退摘要 Rollback summary: ${mdText(c.rollback)}`)
      lines.push('')
    }
  }
  return lines.join('\n')
}

export function buildFeedbackExport(
  summary: FeedbackSummary,
  options: {format?: 'json' | 'markdown' | 'md', candidateIds?: readonly string[], kinds?: readonly FeedbackCandidateKind[]} = {},
): FeedbackExportResult {
  if (!summary || typeof summary !== 'object' || !summary.scope) invalid('summary')
  const fmtIn: unknown = options.format
  const rawFormat = fmtIn === undefined || fmtIn === '' ? 'json' : fmtIn
  const format: 'json' | 'markdown' = rawFormat === 'md' ? 'markdown' : rawFormat === 'json' || rawFormat === 'markdown' ? rawFormat : invalid('format')
  const scope = normalizeScopeInput(summary.scope)
  let list = Array.isArray(summary.candidates) ? summary.candidates : []
  if (Array.isArray(options.candidateIds)) {
    const allow = new Set(options.candidateIds)
    list = list.filter(c => allow.has(c.candidateId))
  }
  if (Array.isArray(options.kinds)) {
    const allowK = new Set(options.kinds)
    list = list.filter(c => allowK.has(c.kind))
  }
  const counts = {
    reuse: list.filter(c => c.kind === 'reuse').length,
    improve: list.filter(c => c.kind === 'improve').length,
    new: list.filter(c => c.kind === 'new').length,
    total: list.length,
    outcomes: summary.outcomes ?? {success: 0, failure: 0, unconfirmed: 0, retry: 0, correction: 0},
  }
  const includeIds = new Set(list.flatMap(c => c.source.feedbackIds))
  const records = (summary.records ?? []).filter(r => includeIds.has(r.feedbackId))
  const scopeSafe = scope.projectId.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 60) || 'scope'
  const versionSafe = scope.versionId.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 60) || 'version'

  const rawDoc: FeedbackExportDocument = {
    schemaVersion: 1,
    kind: 'FEEDBACK_EXPORT',
    policyVersion: summary.policyVersion || FEEDBACK_POLICY_VERSION,
    format,
    exportedAt: summary.generatedAt ?? null,
    scope,
    retrieval: summary.retrieval,
    candidateCount: list.length,
    counts,
    corrections: summary.corrections,
    chains: summary.chains,
    candidates: clone(list),
    records: clone(records),
    adopted: false,
    published: false,
    autoPublish: false,
    statusUpgraded: false,
    taskStatusChanged: false,
    trainingAllowed: false,
    useForTraining: false,
    dispatched: false,
    executed: false,
    requiresHumanReview: true,
    advisoryOnly: true,
    mustNot: [...FEEDBACK_MUST_NOT],
  }
  // Defense-in-depth: redact every string value inside the export document before serializing.
  const doc = redactTree(rawDoc) as FeedbackExportDocument
  const content = format === 'json' ? JSON.stringify(doc, null, 2) : renderFeedbackExportMarkdown(doc)
  const filename = `continuity-feedback-${scopeSafe}-${versionSafe}.${format === 'markdown' ? 'md' : 'json'}`
  return {
    schemaVersion: 1,
    kind: 'FEEDBACK_EXPORT',
    format,
    filename,
    mimeType: format === 'json' ? 'application/json;charset=utf-8' : 'text/markdown;charset=utf-8',
    content,
    document: doc,
    candidateCount: list.length,
    counts: doc.counts,
    adopted: false,
    published: false,
    autoPublish: false,
    trainingAllowed: false,
    statusUpgraded: false,
    dispatched: false,
    executed: false,
    requiresHumanReview: true,
    mustNot: [...FEEDBACK_MUST_NOT],
  }
}
