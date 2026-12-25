import {parseProposal, parseScope, parseSnapshot} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {parseProjectNextResult} from '../../../../../packages/tally-engineering-business/src/continuity/intent.ts'

export const sha40 = ch => String(ch).repeat(40)
export const hex64 = ch => String(ch).repeat(64)

export function scopeOf(projectId = 'P1', versionId = 'V1', repoId = 'r1', ref = 'main') {
  return {projectId, versionId, repoId, ref}
}

export function taskKeyOf(taskId = 'T1', phase = 'implementation', projectId = 'P1', versionId = 'V1') {
  return {projectId, versionId, phase, taskId}
}

export function snapTask(taskId, progress, reconciliation = 'CURRENT', evidenceIds = [], extra = {}) {
  return {
    taskKey: taskKeyOf(taskId, extra.phase ?? 'implementation', extra.projectId ?? 'P1', extra.versionId ?? 'V1'),
    progress, reconciliation, evidenceIds,
  }
}

export function snapshotOf({
  projectId = 'P1', versionId = 'V1', revision = 2, previousRevision = 1,
  headSha = sha40('b'), treeSha = sha40('c'), baseSha = sha40('a'),
  tasks, gaps = [], conflicts, pendingDecisions = [], activeHandoffs = [], leaseRefs = [], suggestions,
} = {}) {
  const tkList = tasks ?? [
    snapTask('T_OK', 'VERIFIED', 'CURRENT', ['ev-1'], {projectId, versionId}),
    snapTask('T_PART', 'PARTIAL', 'CURRENT', ['ev-2'], {projectId, versionId}),
  ]
  const sugg = suggestions ?? [{action: 'open-task', label: 'Inspect next task T_PART', href: `#/implementation?projectId=${encodeURIComponent(projectId)}&versionId=${encodeURIComponent(versionId)}&taskId=T_PART`}]
  const value = {
    revision,
    anchor: {
      baseSha, headSha, treeSha,
      observedAt: '2026-12-25T08:00:00.000Z', bindingRevision: 1,
      planDigest: hex64('d'), revision,
    },
    coverage: {status: gaps.length ? 'partial' : 'complete', truncated: false, invisible: [], deleted: [], drafts: [], gaps},
    confirmedAt: '2026-12-25T08:01:00.000Z',
    tasks: tkList,
    activeHandoffs,
    leaseRefs,
    pendingDecisions: pendingDecisions.length ? pendingDecisions : (conflicts ?? []),
    suggestions: sugg,
    previousRevision,
  }
  const parsed = parseSnapshot(value)
  if (!parsed.ok) throw new Error('fixture Snapshot invalid: ' + JSON.stringify(parsed.error))
  return parsed.value
}

export function uninitOf(projectId = 'P1', versionId = 'V1', repoId = 'r1', ref = 'main') {
  return {
    schemaVersion: 1, kind: 'UNINITIALIZED', initialized: false,
    projectId, versionId, repoId, ref, bindingRevision: 1, revision: 0,
    offline: false, incomplete: true, reason: 'CONTINUITY_UNINITIALIZED',
    coverage: {status: 'partial', truncated: false, invisible: [], deleted: [], drafts: [], gaps: ['CONTINUITY_UNINITIALIZED']},
    gaps: ['CONTINUITY_UNINITIALIZED'], capabilityGaps: [],
  }
}

export function nextCardOf({
  cardId = 'c07-card-1', action = 'open-task', kind = 'next-candidate', intent = 'continue_next',
  title = 'Inspect next task T_PART', summary = 'Open existing task entry.', scope = scopeOf(),
  taskKey, priority = 3, ready = true, gaps = [], reasons = ['Task progress PARTIAL, reconciliation CURRENT.'],
  href, targetKind = 'task',
} = {}) {
  const safeHref = href ?? `#/implementation?projectId=${encodeURIComponent(scope.projectId)}&versionId=${encodeURIComponent(scope.versionId)}${taskKey ? '&taskId=' + encodeURIComponent(taskKey.taskId) : ''}`
  return {
    cardId, kind, intent, action, title, summary, scope,
    ...(taskKey ? {taskKey} : {}),
    priority, ready, basis: ['snapshot.revision=' + (scope.revision ?? 2), 'progress=PARTIAL'],
    reasons, evidenceRefs: [], gaps, href: safeHref,
    target: {kind: taskKey && targetKind === 'task' ? 'task' : 'workbench', href: safeHref, projectId: scope.projectId, versionId: scope.versionId, ...(taskKey ? {taskKey} : {})},
    links: [],
    c06: {method: 'GET', path: '/api/v1/continuity/state', scope: {projectId: scope.projectId, versionId: scope.versionId, repoId: scope.repoId, ref: scope.ref}, revision: 2, intent, ...(taskKey ? {taskKey} : {})},
    nextSuggestion: {action, label: title, href: safeHref, ...(taskKey ? {taskKey} : {})},
    executable: false, autoApplicable: false, executionRoute: 'existing-claim-dispatch',
  }
}

export function nextOkOf({scope = scopeOf(), cards, revision = 2, lang = 'zh'} = {}) {
  const list = cards ?? [
    nextCardOf({cardId: 'c07-first', action: 'reconcile-sources', kind: 'snapshot-suggestion', title: '先核对来源变化', scope, priority: 0, ready: false, gaps: ['COVERAGE_OR_SOURCE_RECONCILE'], targetKind: 'workbench'}),
    nextCardOf({cardId: 'c07-second', action: 'open-task', kind: 'next-candidate', title: '查看任务 T_PART', scope, taskKey: taskKeyOf('T_PART', 'implementation', scope.projectId, scope.versionId), priority: 4, ready: true}),
  ]
  const href = list[0]?.href ?? `#/workbench?projectId=${encodeURIComponent(scope.projectId)}&versionId=${encodeURIComponent(scope.versionId)}`
  const value = {
    schemaVersion: 1, kind: 'NEXT_RECOMMENDATION', status: 'ok',
    intent: 'continue_next', intentLabel: lang === 'en' ? 'Continue' : '继续推进',
    scope, revision, requestedRevision: revision, initialized: revision > 0, anchor: null,
    suggestions: list.map(c => ({...c.nextSuggestion})), next: list.map(c => ({...c.nextSuggestion})),
    cards: list, basis: ['scope=' + scope.projectId + '/' + scope.versionId, 'revision=' + revision], gaps: [],
    href, target: list[0]?.target ?? {kind: 'workbench', href, projectId: scope.projectId, versionId: scope.versionId},
    prs: [], handoff: null, clarification: null, traceId: 'tr-c08-next',
    readOnly: true, dispatched: false, executed: false,
  }
  return parseProjectNextResult(value)
}

export function nextClarifyOf({reason = 'MULTIPLE_VERSIONS', projectId = 'P1', options} = {}) {
  const opts = options ?? [
    {id: 'version:V1', label: 'v2.2.0 (V1)', projectId, versionId: 'V1'},
    {id: 'version:V2', label: 'v2.3.0 (V2)', projectId, versionId: 'V2'},
  ]
  const questions = [reason === 'PROJECT_REQUIRED' ? '请先选择项目' : '请选择要继续推进的版本']
  const value = {
    schemaVersion: 1, kind: 'NEXT_CLARIFICATION', status: 'clarify', reason, questions, options: opts,
    scopeInput: {projectId}, cards: [], suggestions: [], next: [], gaps: [reason],
    href: '#/projects?projectId=' + encodeURIComponent(projectId), target: {kind: 'versions', href: '#/projects?projectId=' + encodeURIComponent(projectId), projectId},
    clarification: {reason, questions, options: opts}, traceId: 'tr-c08-clarify',
    readOnly: true, dispatched: false, executed: false,
  }
  return parseProjectNextResult(value)
}

export function proposalOf({
  projectId = 'P1', versionId = 'V1', repoId = 'r1', ref = 'main',
  previewId = 'pv-c08-1', expectedRevision = 0, sourceDigest = hex64('e'),
  baseSha = sha40('a'), headSha = sha40('b'), treeSha = sha40('c'),
  matches = [], unmatched = [], conflicts = [], gaps = [], next = [],
} = {}) {
  const scope = {projectId, versionId, repoId, ref}
  const value = {
    previewId, scope,
    anchor: {baseSha, headSha, treeSha, observedAt: '2026-12-25T08:05:00.000Z', bindingRevision: 1, planDigest: hex64('d'), revision: expectedRevision},
    expectedRevision, sourceDigest, policyVersion: 'r8.1-c08',
    matches, unmatched, conflicts, gaps,
    next: next.length ? next : [{action: 'review-candidates', label: 'Review candidate list', href: '#/workbench?projectId=' + encodeURIComponent(projectId)}],
    expiresAt: '2099-12-25T09:00:00.000Z',
  }
  const parsed = parseProposal(value)
  if (!parsed.ok) throw new Error('fixture Proposal invalid: ' + JSON.stringify(parsed.error))
  return parsed.value
}

export function assertScope(value) {
  const parsed = parseScope(value)
  if (!parsed.ok) throw new Error('bad fixture scope')
  return parsed.value
}
