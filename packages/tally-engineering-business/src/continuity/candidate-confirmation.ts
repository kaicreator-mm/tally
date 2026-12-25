// R8.1 delta D02B pure, browser-safe manual candidate confirmation projection & diff helpers.
// Zero Node imports; reuses C01 Proposal/Observation contracts, C03 UnmatchedCandidate briefs and
// material-brief formatting, C05 PreviewDecision/ReceiptPreviewItem shapes, and C04 pure digest/redaction.
// Never fabricates TaskKeys, never creates formal tasks, never proves completion/authorization/dispatch:
// - EXCLUDE ignores a source (keeps observation + decision rows auditable).
// - CLASSIFY/INCLUDE/REMAP with taskKeys links to explicit existing task keys (validated by caller).
// - CLASSIFY with taskKeys=[] records manual confirmation of the material itself (unlinked to a task);
//   its next step carries sourceId context into the existing #/requirements flow to generate formal tasks.

import type {Id, TaskKey} from '../../../tally-contracts/src/index.ts'
import {parseTaskKey} from '../../../tally-contracts/src/index.ts'
import type {Observation, Proposal, Scope, NextSuggestion} from '../../../tally-contracts/src/continuity/index.ts'
import {parseObservation, parseProposal} from '../../../tally-contracts/src/continuity/index.ts'
import {containsHandoffSecret, handoffPlanDigest, redactHandoffText} from './handoff.ts'
import {
  ALL_CHECKED_LABEL_TEXT, UNMATCHED_GAP_CODE, UNMATCHED_MATERIAL_ACTION, UNMATCHED_NEXT_LIMIT,
  candidateTitleFor, contentSummaryFor, externalGithubUrlOf, isSafeHashHref,
  materialEvidenceFor, materialEvidenceSuggestionLabel, sortNextSuggestionsByEvidence,
  sanitizeExcerptField, sourceHrefForScope,
} from './material-brief.ts'
import type {PreviewDecision, PreviewItemCategory, ReceiptPreviewItem} from './report.ts'

// Structural mirror of C03 UnmatchedCandidate (declared locally so browser tsc programs importing this
// module do not pull reconcile.ts -> experience/quality/teams transitive graph into noUnusedLocals checks).
export type UnmatchedCandidateBrief = {
  candidateId: string
  sourceId: string
  sourceKind: string
  locator: string
  title: string
  summary: string
  sourceHref: string
  externalUrl: string | null
  possibleTaskIds: string[]
  possibleTaskKeys: TaskKey[]
  reasonCode: string
  reason: string
  nextStep: string
  action: string
  taskKey: null
  executable: false
}

export const CANDIDATE_REQUIREMENTS_ACTION = 'candidate-requirements'
export const CANDIDATE_REASON_MARK = '候选确认：'
export const LOCAL_CANDIDATE_SOURCE_PREFIX = 'local-candidate:'

const DECISION_ACTIONS_LOCAL = ['INCLUDE', 'EXCLUDE', 'REMAP', 'CLASSIFY'] as const
const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const taskKeyStr = (k: TaskKey): string => `${k.projectId}/${k.versionId}/${k.phase}/${k.taskId}`

function sortedUnique(xs: readonly string[]): string[] {
  return [...new Set(xs)].sort(cmpStr)
}

function uniqueTaskKeys(keys: readonly TaskKey[]): TaskKey[] {
  const map = new Map<string, TaskKey>()
  for (const k of keys ?? []) {
    if (!k || typeof k.taskId !== 'string') continue
    const key = taskKeyStr(k)
    if (!map.has(key)) map.set(key, {projectId: k.projectId, versionId: k.versionId, phase: k.phase, taskId: k.taskId})
  }
  return [...map.values()].sort((a, b) => cmpStr(taskKeyStr(a), taskKeyStr(b)))
}

function observationFactsOfPure(o: Observation): Record<string, unknown> | null {
  const s = o.changeSummary
  if (typeof s !== 'string' || !s.startsWith('{')) return null
  try {
    const v: unknown = JSON.parse(s)
    return isObj(v) ? v : null
  } catch { return null }
}

function cleanPart(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value) return ''
  const r = redactHandoffText(value, 560).replace(/\s+/g, ' ').replace(/｜/g, '/').trim()
  return r.slice(0, max).trim()
}

export type CandidateDecisionEdit = {title?: string | null, notes?: string | null}

export function encodeCandidateDecisionReason(edit: CandidateDecisionEdit, fallback?: string): string {
  const t = cleanPart(edit?.title, 110)
  const n = cleanPart(edit?.notes, 320)
  if (!t && !n) return redactHandoffText(typeof fallback === 'string' ? fallback : '', 480)
  const body = n ? `${t} ｜ ${n}` : t
  return (CANDIDATE_REASON_MARK + body).slice(0, 480)
}

export function decodeCandidateDecisionReason(reason: unknown): {title: string | null, notes: string} {
  if (typeof reason !== 'string') return {title: null, notes: ''}
  if (!reason.startsWith(CANDIDATE_REASON_MARK)) return {title: null, notes: reason}
  const rest = reason.slice(CANDIDATE_REASON_MARK.length)
  const idx = rest.indexOf(' ｜ ')
  if (idx < 0) {
    const t = rest.trim()
    return {title: t || null, notes: ''}
  }
  const t = rest.slice(0, idx).trim()
  const n = rest.slice(idx + 3).trim()
  return {title: t || null, notes: n}
}

export function localCandidateSourceId(repoId: string, candidateId: string): string {
  return LOCAL_CANDIDATE_SOURCE_PREFIX + encodeURIComponent(String(repoId).trim()) + ':' + String(candidateId).trim()
}

export type LocalCandidateLike = {
  candidateId: string
  title: string
  sourcePath: string
  kind?: string
  excerpt?: string
  line?: number | null
}

export function localCandidateObservation(
  scope: Scope,
  cand: LocalCandidateLike,
  opts: {observedAt: string},
): Observation {
  const cleanScope: Scope = {projectId: scope.projectId, versionId: scope.versionId, repoId: scope.repoId, ref: scope.ref}
  const title = cleanPart(cand.title, 120) || ('候选 ' + String(cand.candidateId).slice(0, 24))
  const excerpt = cleanPart(cand.excerpt || cand.title, 300) || title
  const rawPath = String(cand.sourcePath ?? '').replace(/\\/g, '/')
  const pathOk = rawPath.length > 0 && rawPath.length <= 512 && !rawPath.includes('://') && !rawPath.startsWith('/')
    && !/^[A-Za-z]:/.test(rawPath) && rawPath.split('/').every(p => p !== '' && p !== '.' && p !== '..')
  const locator = pathOk ? rawPath : ('workspace/' + String(cand.candidateId).slice(0, 64))
  const line = typeof cand.line === 'number' && Number.isSafeInteger(cand.line) && cand.line > 0 ? cand.line : null
  let changeSummary = JSON.stringify({
    kind: 'report', title, excerpt, sourcePath: locator,
    candidateKind: String(cand.kind ?? 'readme-item').slice(0, 40), line, origin: 'workspace-inventory',
  })
  if (changeSummary.length > 4000 || containsHandoffSecret(changeSummary)) {
    changeSummary = JSON.stringify({kind: 'report', title: '[redacted]', excerpt: '[redacted]', sourcePath: locator, origin: 'workspace-inventory'})
  }
  const stableId = localCandidateSourceId(scope.repoId, cand.candidateId) as Id
  const candidate: Observation = {
    sourceKind: 'report',
    stableId,
    sourceRevision: handoffPlanDigest({sourcePath: locator, title, excerpt}),
    digest: handoffPlanDigest({stableId, title, excerpt, sourcePath: locator}),
    observedAt: opts.observedAt,
    scope: cleanScope,
    locator,
    coverage: {status: 'complete', truncated: false, invisible: [], deleted: [], drafts: [], gaps: []},
    changeSummary,
    schemaVersion: 1,
  }
  const p = parseObservation(candidate)
  if (!p.ok) throw new Error('LOCAL_CANDIDATE_OBSERVATION_INVALID:' + p.error.path)
  return p.value
}

export function requirementHrefForSource(scope: {projectId: string, versionId: string, repoId?: string, ref?: string}, sourceId: string): string {
  const parts = [
    'projectId=' + encodeURIComponent(String(scope.projectId)),
    'versionId=' + encodeURIComponent(String(scope.versionId)),
  ]
  if (scope.repoId && String(scope.repoId) !== 'unbound') parts.push('repoId=' + encodeURIComponent(String(scope.repoId)))
  if (scope.ref) parts.push('ref=' + encodeURIComponent(String(scope.ref)))
  parts.push('sourceId=' + encodeURIComponent(String(sourceId)))
  const full = '#/requirements?' + parts.join('&')
  if (isSafeHashHref(full)) return full
  const minimal = '#/requirements?projectId=' + encodeURIComponent(String(scope.projectId))
    + '&versionId=' + encodeURIComponent(String(scope.versionId))
    + '&sourceId=' + encodeURIComponent(String(sourceId))
  return isSafeHashHref(minimal) ? minimal : '#/requirements'
}

export function candidateTitleForItem(
  item: {candidateTitle?: string, decision?: {reason?: string} | null, locator?: string},
  decision?: {reason?: string} | null,
): string {
  const dec = decision !== undefined ? decision : item.decision
  if (dec && typeof dec.reason === 'string' && dec.reason.startsWith(CANDIDATE_REASON_MARK)) {
    const t = decodeCandidateDecisionReason(dec.reason).title
    if (t) return t
  }
  if (typeof item.candidateTitle === 'string' && item.candidateTitle.trim()) return item.candidateTitle
  return ''
}

export type CandidateTaskOption = {taskKey: TaskKey, title?: string}

export type ProjectCandidateConfirmationInput = {
  proposal: Proposal
  observations: readonly Observation[]
  briefs: readonly UnmatchedCandidateBrief[]
  decisions: readonly PreviewDecision[]
  priorDecisions?: readonly PreviewDecision[]
  scope: Scope
  tasks?: readonly CandidateTaskOption[]
}

export type ProjectCandidateConfirmationResult = {
  proposal: Proposal
  items: ReceiptPreviewItem[]
  decisions: PreviewDecision[]
  candidates: UnmatchedCandidateBrief[]
}

function validDecisionForScope(d: PreviewDecision | undefined, scope: Scope): d is PreviewDecision {
  if (!d || typeof d.sourceId !== 'string' || !(DECISION_ACTIONS_LOCAL as readonly string[]).includes(d.action)) return false
  if (d.action === 'EXCLUDE') return !Array.isArray(d.taskKeys) || d.taskKeys.length === 0
  const keys = Array.isArray(d.taskKeys) ? d.taskKeys : []
  if (keys.length === 0 && d.action !== 'CLASSIFY') return false
  for (const k of keys) {
    const p = parseTaskKey(k)
    if (!p.ok || p.value.projectId !== scope.projectId || p.value.versionId !== scope.versionId) return false
  }
  return true
}

export function projectCandidateConfirmation(input: ProjectCandidateConfirmationInput): ProjectCandidateConfirmationResult {
  const {scope, proposal: baseProposal} = input
  const scopeClean: Scope = {projectId: scope.projectId, versionId: scope.versionId, repoId: scope.repoId, ref: scope.ref}

  const obsById = new Map<string, Observation>()
  for (const o of input.observations ?? []) {
    if (!o || typeof o.stableId !== 'string') continue
    obsById.set(String(o.stableId), o)
  }
  const briefBySource = new Map<string, UnmatchedCandidateBrief>()
  for (const b of input.briefs ?? []) if (b && !briefBySource.has(b.sourceId)) briefBySource.set(b.sourceId, b)

  const knownIds = new Set<string>([
    ...obsById.keys(),
    ...baseProposal.matches.map(m => String(m.sourceId)),
    ...baseProposal.unmatched.map(String),
    ...baseProposal.conflicts.map(c => String(c.sourceId)),
    ...briefBySource.keys(),
  ])

  const bySource = new Map<string, PreviewDecision>()
  for (const raw of input.decisions ?? []) {
    if (!validDecisionForScope(raw, scope)) continue
    const sid = String(raw.sourceId)
    if (!knownIds.has(sid)) continue
    bySource.set(sid, {
      ...raw,
      taskKeys: raw.action === 'EXCLUDE' ? [] : uniqueTaskKeys(raw.taskKeys),
      decidedAt: typeof raw.decidedAt === 'string' && raw.decidedAt ? raw.decidedAt : baseProposal.anchor.observedAt,
    })
  }
  const priorHistoryBySource = new Map<string, PreviewDecision[]>()
  for (const raw of input.priorDecisions ?? []) {
    if (!validDecisionForScope(raw, scope)) continue
    const sid = String(raw.sourceId)
    const list = priorHistoryBySource.get(sid) ?? []
    list.push(raw)
    priorHistoryBySource.set(sid, list)
  }
  const effectiveDecisions = [...bySource.values()].sort((a, b) => cmpStr(String(a.sourceId), String(b.sourceId)))

  const matchMap = new Map<string, Proposal['matches'][number]>()
  const putMatch = (sourceId: string, tk: TaskKey, basis: Proposal['matches'][number]['basis']) => {
    if (tk.projectId !== scope.projectId || tk.versionId !== scope.versionId) return
    const key = sourceId + '\u0000' + taskKeyStr(tk)
    const prev = matchMap.get(key)
    const rank = (b: string) => b === 'EXPLICIT' ? 3 : b === 'REGISTERED' ? 2 : 1
    if (!prev || rank(basis) > rank(prev.basis)) matchMap.set(key, {sourceId: sourceId as Id, taskKey: {...tk}, basis})
  }
  for (const m of baseProposal.matches) {
    const sid = String(m.sourceId)
    if (bySource.has(sid)) continue
    putMatch(sid, m.taskKey, m.basis)
  }
  for (const [sid, d] of bySource) {
    if (d.action === 'EXCLUDE') continue
    for (const tk of uniqueTaskKeys(d.taskKeys)) putMatch(sid, tk, 'EXPLICIT')
  }
  const matches = [...matchMap.values()].sort((a, b) => cmpStr(String(a.sourceId), String(b.sourceId)) || cmpStr(taskKeyStr(a.taskKey), taskKeyStr(b.taskKey)))
  const matchedSourceIds = new Set(matches.map(m => String(m.sourceId)))

  const conflicts = baseProposal.conflicts.filter(c => !bySource.has(String(c.sourceId))).map(c => ({...c, candidates: c.candidates.map(k => ({...k}))}))
  const conflictSourceIds = new Set(conflicts.map(c => String(c.sourceId)))
  const unmatched = sortedUnique(baseProposal.unmatched.map(String).filter(sid => !bySource.has(sid) && !matchedSourceIds.has(sid) && !conflictSourceIds.has(sid))) as Id[]
  const unmatchedSet = new Set(unmatched.map(String))

  const gapSet = new Set<string>(baseProposal.gaps.map(String))
  if (unmatched.length === 0) gapSet.delete(UNMATCHED_GAP_CODE)
  else gapSet.add(UNMATCHED_GAP_CODE)
  const gaps = sortedUnique([...gapSet].filter(g => g.length > 0 && g.length <= 128 && !containsHandoffSecret(g))) as Id[]

  const titleForSource = (sid: string): string => {
    const d = bySource.get(sid)
    const decTitle = d ? decodeCandidateDecisionReason(d.reason).title : null
    const brief = briefBySource.get(sid)
    const o = obsById.get(sid)
    const baseTitle = brief?.title || (o ? candidateTitleFor(o, observationFactsOfPure(o)) : '')
    return sanitizeExcerptField(decTitle || baseTitle || sid, 120) || sid.slice(0, 120)
  }
  const summaryForSource = (sid: string): string => {
    const brief = briefBySource.get(sid)
    if (brief?.summary) return sanitizeExcerptField(brief.summary, 220) || brief.summary.slice(0, 220)
    const o = obsById.get(sid)
    if (o) return contentSummaryFor(o, observationFactsOfPure(o), 220).slice(0, 220)
    return titleForSource(sid)
  }

  // Next suggestions: preserve surviving evidence-priority order, labels and specific hrefs from base.
  // Never resurrect decided/confirmed/excluded candidates: review-candidates survives only for sources
  // still in unmatched; non-candidate-requirements items referencing a decided sourceId are dropped.
  const sourceIdOfHref = (href?: string): string => {
    if (!href) return ''
    const at = href.indexOf('?')
    if (at < 0) return ''
    try { return new URLSearchParams(href.slice(at + 1)).get('sourceId') ?? '' } catch { return '' }
  }
  const decidedSourceIds = new Set<string>(bySource.keys())
  const kept: NextSuggestion[] = []
  const coveredUnmatched = new Set<string>()
  for (const s of baseProposal.next) {
    const a = String(s.action)
    if (a === CANDIDATE_REQUIREMENTS_ACTION) continue
    const sid = sourceIdOfHref(s.href)
    if (a === UNMATCHED_MATERIAL_ACTION) {
      if (!sid || !unmatchedSet.has(sid)) continue
      if (coveredUnmatched.size >= UNMATCHED_NEXT_LIMIT || coveredUnmatched.has(sid)) continue
      coveredUnmatched.add(sid)
      kept.push(s)
      continue
    }
    if (a === 'review-conflict' && conflicts.length === 0) continue
    if (a === 'review-pending' && unmatched.length === 0) continue
    if (a === 'open-workbench' && s.label.includes(ALL_CHECKED_LABEL_TEXT)) continue
    if (sid && decidedSourceIds.has(sid)) continue
    kept.push(s)
  }

  const missingUnmatched = unmatched.map(String).filter(sid => !coveredUnmatched.has(sid))
  const missingMaterialItems = missingUnmatched.map(sid => {
    const brief = briefBySource.get(sid)
    const o = obsById.get(sid)
    const title = titleForSource(sid)
    const ev = o
      ? materialEvidenceFor(o, observationFactsOfPure(o), 110)
      : materialEvidenceFor({changeSummary: brief?.summary || title}, null, 110)
    const item: NextSuggestion = {
      action: UNMATCHED_MATERIAL_ACTION as Id,
      label: materialEvidenceSuggestionLabel(title, ev, brief?.possibleTaskIds ?? []),
      href: brief?.sourceHref ?? sourceHrefForScope(scopeClean, sid),
    }
    return item
  })
  const orderedMissing = sortNextSuggestionsByEvidence(missingMaterialItems)
  const chosenMissing = orderedMissing.slice(0, Math.max(0, UNMATCHED_NEXT_LIMIT - coveredUnmatched.size))
  const emittedSourceCount = coveredUnmatched.size + chosenMissing.length

  const unlinkedConfirmedIds = [...bySource.entries()]
    .filter(([, d]) => d.action !== 'EXCLUDE' && d.taskKeys.length === 0)
    .map(([sid]) => sid)
    .sort(cmpStr)
    .slice(0, 20)
  const candidateReqItems: NextSuggestion[] = unlinkedConfirmedIds.map(sid => ({
    action: CANDIDATE_REQUIREMENTS_ACTION as Id,
    label: sanitizeExcerptField('候选已确认（未建正式任务） · ' + titleForSource(sid) + ' · 进入需求流程生成任务', 196),
    href: requirementHrefForSource(scopeClean, sid),
  }))

  const next: NextSuggestion[] = []
  const seenNext = new Set<string>()
  const pushNext = (item: NextSuggestion) => {
    if (next.length >= 100) return
    const key = JSON.stringify([String(item.action), item.taskKey ? taskKeyStr(item.taskKey) : null, item.href ?? null, item.label])
    if (seenNext.has(key)) return
    seenNext.add(key)
    next.push(item)
  }
  for (const s of kept) pushNext(s)
  for (const s of chosenMissing) pushNext(s)
  if (unmatched.length > emittedSourceCount) {
    pushNext({
      action: UNMATCHED_MATERIAL_ACTION as Id,
      label: sanitizeExcerptField('另有 ' + (unmatched.length - emittedSourceCount) + ' 项未匹配材料待人工核对与归类', 196),
      href: '#/workbench?projectId=' + encodeURIComponent(String(scope.projectId)) + '&versionId=' + encodeURIComponent(String(scope.versionId)) + '&unmatchedMaterials=1',
    })
  }
  for (const s of candidateReqItems) pushNext(s)

  const sourceDigest = handoffPlanDigest({
    v: 1, kind: 'd02b-candidate-confirmation',
    baseSourceDigest: baseProposal.sourceDigest,
    expectedRevision: baseProposal.expectedRevision,
    anchor: {
      baseSha: baseProposal.anchor.baseSha, headSha: baseProposal.anchor.headSha, treeSha: baseProposal.anchor.treeSha,
      planDigest: baseProposal.anchor.planDigest, bindingRevision: baseProposal.anchor.bindingRevision, revision: baseProposal.anchor.revision,
    },
    matches, unmatched, conflicts, gaps, next,
    decisions: effectiveDecisions.map(d => ({
      sourceId: String(d.sourceId), action: d.action,
      taskKeys: uniqueTaskKeys(d.taskKeys).map(taskKeyStr), reason: String(d.reason),
    })),
  })
  const previewId = ('pv-' + handoffPlanDigest({sourceDigest, policyVersion: baseProposal.policyVersion, matches, unmatched, conflicts}).slice(0, 24)) as Id
  const proposalChecked = parseProposal({...baseProposal, previewId, sourceDigest, matches, unmatched, conflicts, gaps, next})
  if (!proposalChecked.ok) throw new Error('D02B_INVALID_PROPOSAL:' + proposalChecked.error.path)
  const proposal = proposalChecked.value

  const allItemIds = sortedUnique([...new Set([
    ...obsById.keys(),
    ...matches.map(m => String(m.sourceId)),
    ...unmatched.map(String),
    ...conflicts.map(c => String(c.sourceId)),
    ...bySource.keys(),
  ])])

  const items: ReceiptPreviewItem[] = allItemIds.map(sourceId => {
    const o = obsById.get(sourceId)
    const f = o ? observationFactsOfPure(o) : null
    const brief = briefBySource.get(sourceId)
    const d = bySource.get(sourceId) ?? null
    const baseMatchKeys = uniqueTaskKeys(baseProposal.matches.filter(m => String(m.sourceId) === sourceId).map(m => m.taskKey))
    const hist = priorHistoryBySource.get(sourceId) ?? []
    const prevHistDecision = hist.length >= 2 ? hist[hist.length - 2]! : null
    const baseTaskKeys = prevHistDecision ? (prevHistDecision.action !== 'EXCLUDE' ? uniqueTaskKeys(prevHistDecision.taskKeys) : []) : baseMatchKeys
    const taskKeys = d ? (d.action === 'EXCLUDE' ? [] : uniqueTaskKeys(d.taskKeys)) : baseMatchKeys
    const excluded = Boolean(d && d.action === 'EXCLUDE')
    const cList = d ? [] : conflicts.filter(c => String(c.sourceId) === sourceId).map(c => String(c.reason))
    const conflicted = cList.length > 0
    const rebound = Boolean(d && !excluded && (d.action === 'REMAP' || (d.action === 'CLASSIFY' && taskKeys.length > 0)))
    let category: PreviewItemCategory
    if (excluded) category = 'EXCLUDED'
    else if (conflicted) category = 'CONFLICT'
    else if (d) category = rebound ? 'REBOUND' : 'MATCHED'
    else category = unmatchedSet.has(sourceId) || baseMatchKeys.length === 0 ? 'PENDING_CLASSIFICATION' : 'MATCHED'

    const pendingClassification = !excluded && !d && !conflicted && category === 'PENDING_CLASSIFICATION'
    const decision = d ? {
      decisionId: String(d.decisionId),
      action: d.action,
      decidedBy: String(d.decidedBy),
      origin: 'HUMAN' as const,
      reason: String(d.reason),
      decidedAt: String(d.decidedAt),
    } : null
    const summary = summaryForSource(sourceId)
    const decoded = d ? decodeCandidateDecisionReason(d.reason) : null
    const unlinkedConfirmed = Boolean(d && !excluded && taskKeys.length === 0 && d.action !== 'EXCLUDE')

    const reasons: string[] = []
    if (d && excluded) reasons.push('已人工忽略/排除该候选来源（来源可追踪）：' + (decoded?.notes || d.reason))
    else if (d && unlinkedConfirmed) reasons.push('已人工确认候选材料内容与说明（未关联任务、未创建正式任务）：' + (decoded?.notes || '已核对'))
    else if (d) reasons.push('已人工关联/确认到任务（来源可追踪）：' + (decoded?.notes || d.reason))
    if (unlinkedConfirmed) {
      reasons.push('下一步：进入既有需求/计划生成流程形成并审核正式任务；后续交接与派发仍需正式任务键与既有授权，不自动冻结或执行。')
    } else if (pendingClassification) {
      reasons.push('待人工核对候选来源：可编辑标题与说明后选择关联已有任务、人工确认、忽略，或暂不确认保留。')
    }

    const externalUrl = brief?.externalUrl ?? (o ? externalGithubUrlOf({sourceKind: o.sourceKind, locator: o.locator, stableId: String(o.stableId), facts: f}) : null)
    const changedPaths: string[] = []
    if (f && Array.isArray(f.changedFiles)) for (const p of f.changedFiles.slice(0, 50)) if (typeof p === 'string') changedPaths.push(p)
    if (f && Array.isArray(f.changedPaths)) for (const p of f.changedPaths.slice(0, 50)) if (typeof p === 'string' && !changedPaths.includes(p)) changedPaths.push(p)

    const sourceSha = o && /^[a-f0-9]{40}$|^[a-f0-9]{64}$/.test(o.sourceRevision) ? o.sourceRevision : null
    return {
      sourceId,
      sourceKind: o ? o.sourceKind : 'report',
      sourceOrigin: o ? 'continuity-candidate' : 'proposal',
      category,
      basis: taskKeys.length > 0 && (d || baseMatchKeys.length > 0) ? (d ? 'EXPLICIT' : (baseProposal.matches.find(m => String(m.sourceId) === sourceId)?.basis ?? 'EXPLICIT')) : null,
      reasons,
      codes: [],
      locator: o?.locator ?? brief?.locator ?? 'sources/' + encodeURIComponent(sourceId),
      urls: externalUrl ? [externalUrl] : [],
      taskKey: taskKeys[0] ?? null,
      taskKeys,
      previousTaskKeys: baseTaskKeys,
      candidates: uniqueTaskKeys((brief?.possibleTaskKeys ?? []).filter(k => k.projectId === scope.projectId && k.versionId === scope.versionId)),
      pendingClassification,
      pendingReason: pendingClassification ? '需人工确认归属或是否有效' : null,
      pendingVerification: false,
      excluded,
      rebound,
      conflicted,
      conflicts: cList,
      difference: {
        changedPaths, dirtyPaths: [], dirty: false,
        sourceSha, treeSha: null, baseSha: baseProposal.anchor.baseSha, headSha: baseProposal.anchor.headSha,
        anchorMatchesSource: null, summary: summary.slice(0, 200),
      },
      claims: [],
      excerpt: redactHandoffText(summary, 360) || titleForSource(sourceId),
      checkResults: [],
      missing: [],
      openItems: unlinkedConfirmed ? ['进入既有需求流程生成正式任务（未自动创建任务或派发）'] : [],
      progress: null,
      reconciliation: null,
      decision,
      clueId: null,
      verifierProof: false,
      candidateTitle: titleForSource(sourceId),
    }
  })

  const candidates: UnmatchedCandidateBrief[] = unmatched
    .map(u => briefBySource.get(String(u)))
    .filter((b): b is UnmatchedCandidateBrief => Boolean(b))

  return {proposal, items, decisions: effectiveDecisions, candidates}
}

export type CandidateDiffRow = {
  sourceId: string
  beforeTitle: string
  afterTitle: string
  beforeStatus: string
  afterStatus: string
  beforeTaskIds: string[]
  afterTaskIds: string[]
  beforeNotes: string
  afterNotes: string
  changed: boolean
}

function itemTaskIds(item: Record<string, unknown>, usePrevious: boolean): string[] {
  const raw = usePrevious && Array.isArray(item.previousTaskKeys) && item.previousTaskKeys.length > 0
    ? item.previousTaskKeys : item.taskKeys
  if (!Array.isArray(raw)) return []
  return raw.map(k => isObj(k) && typeof k.taskId === 'string' ? k.taskId : '').filter(Boolean)
}

function statusLabelOf(item: Record<string, unknown> | null, kept: boolean, en: boolean): string {
  if (kept) return en ? 'Kept pending (not confirmed now)' : '暂不确认保留（待归类）'
  if (!item) return en ? 'Unmatched' : '待归类确认'
  if (item.excluded === true || item.category === 'EXCLUDED') return en ? 'Ignored (excluded)' : '已忽略（排除）'
  const taskKeys = Array.isArray(item.taskKeys) ? item.taskKeys : []
  const ids = itemTaskIds(item, false)
  const pending = item.pendingClassification === true
  if (!pending && taskKeys.length > 0) return (en ? 'Linked task ' : '已关联任务 ') + ids.join(', ')
  if (!pending && item.decision && taskKeys.length === 0) return en ? 'Manually confirmed (no task linked)' : '已人工确认（未关联任务）'
  return en ? 'Pending classification' : '待归类确认'
}

export function buildCandidateConfirmationDiff(
  beforeItems: readonly ReceiptPreviewItem[],
  afterItems: readonly ReceiptPreviewItem[],
  options?: {decisions?: readonly PreviewDecision[], keptSourceIds?: readonly string[], notesBySource?: Record<string, string>, titleBySource?: Record<string, string>, lang?: string},
): {
  rows: CandidateDiffRow[]
  changedCount: number
  summary: {beforePending: number, afterPending: number, linked: number, manualConfirmed: number, excluded: number}
} {
  const en = options?.lang === 'en'
  const bMap = new Map<string, Record<string, unknown>>()
  for (const raw of beforeItems ?? []) bMap.set(String(raw.sourceId), raw as unknown as Record<string, unknown>)
  const aMap = new Map<string, Record<string, unknown>>()
  for (const raw of afterItems ?? []) aMap.set(String(raw.sourceId), raw as unknown as Record<string, unknown>)
  const keptSet = new Set(options?.keptSourceIds ?? [])
  const decMap = new Map<string, PreviewDecision>()
  for (const d of options?.decisions ?? []) if (d && typeof d.sourceId === 'string') decMap.set(String(d.sourceId), d)

  const ids = sortedUnique([...new Set([...bMap.keys(), ...aMap.keys()])])
  const rows: CandidateDiffRow[] = ids.map(sourceId => {
    const b = bMap.get(sourceId) ?? null
    const a = aMap.get(sourceId) ?? b
    const kept = keptSet.has(sourceId)
    const dec = decMap.get(sourceId)
    const decReason = dec ? dec.reason : (a?.decision && isObj(a.decision) ? String(a.decision.reason ?? '') : '')
    const decodedAfter = decReason ? decodeCandidateDecisionReason(decReason) : {title: null, notes: ''}
    const beforeTitle = b ? (candidateTitleForItem(b as unknown as ReceiptPreviewItem) || String(b.locator ?? '')) : ''
    const afterBaseTitle = a ? (candidateTitleForItem(a as unknown as ReceiptPreviewItem) || String(a.locator ?? '')) : ''
    const draftTitle = options?.titleBySource && Object.hasOwn(options.titleBySource, sourceId) ? options.titleBySource[sourceId]!.trim() : ''
    const afterTitle = draftTitle || (dec && decodedAfter.title ? decodedAfter.title : afterBaseTitle)
    const beforeNotes = b?.decision && isObj(b.decision) ? decodeCandidateDecisionReason(String(b.decision.reason ?? '')).notes : ''
    const afterNotes = options?.notesBySource && Object.hasOwn(options.notesBySource, sourceId)
      ? cleanPart(options.notesBySource[sourceId], 320)
      : (dec ? decodedAfter.notes : (a?.decision && isObj(a.decision) ? decodeCandidateDecisionReason(String(a.decision.reason ?? '')).notes : ''))
    const beforeTaskIds = b ? itemTaskIds(b, true) : []
    const afterTaskIds = kept ? [] : (a ? itemTaskIds(a, false) : [])
    const beforeStatus = statusLabelOf(b, false, en)
    const afterStatus = statusLabelOf(kept ? null : a, kept, en)
    const changed = beforeTitle !== afterTitle || beforeStatus !== afterStatus
      || beforeTaskIds.join(',') !== afterTaskIds.join(',') || beforeNotes !== afterNotes
    return {sourceId, beforeTitle, afterTitle, beforeStatus, afterStatus, beforeTaskIds, afterTaskIds, beforeNotes, afterNotes, changed}
  })

  let beforePending = 0, afterPending = 0, linked = 0, manualConfirmed = 0, excluded = 0
  for (const id of ids) {
    const b = bMap.get(id), a = aMap.get(id)
    if (b && b.pendingClassification === true && b.excluded !== true) beforePending++
    if (a && a.pendingClassification === true && a.excluded !== true) afterPending++
    if (a && a.excluded !== true && a.category !== 'EXCLUDED') {
      const tks = Array.isArray(a.taskKeys) ? a.taskKeys : []
      if (tks.length > 0) linked++
      else if (a.decision) manualConfirmed++
      else if (a.pendingClassification === true) { /* still pending */ }
    }
    if (a && (a.excluded === true || a.category === 'EXCLUDED')) excluded++
  }
  return {rows, changedCount: rows.filter(r => r.changed).length, summary: {beforePending, afterPending, linked, manualConfirmed, excluded}}
}

export function candidateRequirementContextFromState(
  state: unknown,
  sourceId: string,
): {found: boolean, sourceId: string, label: string, href: string | null, title: string} {
  if (!isObj(state) || !Array.isArray(state.suggestions)) return {found: false, sourceId, label: '', href: null, title: ''}
  for (const raw of state.suggestions) {
    if (!isObj(raw) || raw.action !== CANDIDATE_REQUIREMENTS_ACTION || typeof raw.href !== 'string') continue
    let sid = ''
    try { sid = new URLSearchParams(raw.href.split('?')[1] ?? '').get('sourceId') ?? '' } catch { sid = '' }
    if (sid !== sourceId) continue
    const label = typeof raw.label === 'string' ? raw.label : ''
    const m = /^候选已确认[^·]*·\s*(.*?)\s*·/.exec(label)
    const title = m && m[1] ? m[1].trim() : label
    return {found: true, sourceId, label, href: raw.href, title}
  }
  return {found: false, sourceId, label: '', href: null, title: ''}
}
