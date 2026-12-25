// R8.1 D00 pre-fix RED reproduction for acceptance delta D02 (issue comment 8062871937).
// Business-function counterexample only: no Host DB, no network, no model, no dispatch.
// Reuses C03 makeObs/makeAnchor/spec/shuffled + real #779 body, comment 8043808827, R8 source & evidence commits.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'

import {makeObs, makeAnchor, spec, taskRow, shuffled} from '../C03/fixtures.mjs'
import {reconcileContinuity, observationFactsOf} from '../../../../../packages/tally-engineering-business/src/continuity/reconcile.ts'
import {createContinuityNextService} from '../../../../../apps/tally-host/src/continuity/next.ts'
import {R8_MATERIALS as M} from './d02-r8-materials.mjs'

const sha256 = s => createHash('sha256').update(String(s), 'utf8').digest('hex')
const REPO_SLUG = M.provenance.repository // kaicreator-mm/tally
const encRepo = 'kaicreator-mm%2Ftally'

const SCOPE = {
  projectId: 'proj-779',
  versionId: 'ver-r8',
  repoId: 'repo-tally',
  ref: M.provenance.branch,
}
const ANCHOR = makeAnchor({
  baseSha: M.r8SourceCommit.parentShas[0] ?? M.r8SourceCommit.sha,
  headSha: M.r8SourceCommit.sha,
  treeSha: M.r8SourceCommit.treeSha,
  planDigest: sha256('r8-d02-plan'),
  revision: 1,
})

const inScopeTask = (taskId, scope = SCOPE) => spec(taskId, {
  taskKey: {projectId: scope.projectId, versionId: scope.versionId, phase: 'implementation', taskId},
})

// Four real-material observations. Issue/comment carry their real text under the real GitHub `body` field;
// commits carry the two real commit metadata records (messageSummary = first line, like C02 read port).
// Note: reconcile.ts suggestionsForTaskObs reads title/messageSummary/text (not facts.body), and makeObservation
// cleanFactValue truncates each string fact at 600 chars (comment W02 SDK mention starts at char 666).
function realObservations(scope = SCOPE) {
  return [
    makeObs({
      sourceKind: 'issue',
      stableId: `github:issue:${REPO_SLUG}:779`,
      scope,
      sourceRevision: M.issue.updatedAt ?? M.issue.createdAt,
      locator: `repos/${encRepo}/issues/779`,
      facts: {
        kind: 'issue', number: 779, state: M.issue.state, title: M.issue.title,
        labels: M.issue.labels, body: M.issue.body,
        updatedAt: M.issue.updatedAt, repository: REPO_SLUG,
      },
    }),
    makeObs({
      sourceKind: 'comment',
      stableId: `github:comment:${REPO_SLUG}:8043808827`,
      scope,
      sourceRevision: M.comment.updatedAt ?? M.comment.createdAt,
      locator: `repos/${encRepo}/issues/comments/8043808827`,
      facts: {
        kind: 'comment', id: 8043808827, issueNumber: 779,
        body: M.comment.body,
        updatedAt: M.comment.updatedAt, repository: REPO_SLUG,
      },
    }),
    makeObs({
      sourceKind: 'commit',
      stableId: `github:commit:${REPO_SLUG}:${M.r8SourceCommit.sha}`,
      scope,
      sourceRevision: M.r8SourceCommit.sha,
      locator: `repos/${encRepo}/commits/${M.r8SourceCommit.sha}`,
      facts: {
        kind: 'commit', sha: M.r8SourceCommit.sha, treeSha: M.r8SourceCommit.treeSha,
        parentShas: M.r8SourceCommit.parentShas, committedAt: M.r8SourceCommit.committedAt,
        messageSummary: M.r8SourceCommit.messageSummary, message: M.r8SourceCommit.message,
        changedFiles: M.r8SourceCommit.files, repository: REPO_SLUG,
      },
    }),
    makeObs({
      sourceKind: 'commit',
      stableId: `github:commit:${REPO_SLUG}:${M.evidenceCommit.sha}`,
      scope,
      sourceRevision: M.evidenceCommit.sha,
      locator: `repos/${encRepo}/commits/${M.evidenceCommit.sha}`,
      facts: {
        kind: 'commit', sha: M.evidenceCommit.sha, treeSha: M.evidenceCommit.treeSha,
        parentShas: M.evidenceCommit.parentShas, committedAt: M.evidenceCommit.committedAt,
        messageSummary: M.evidenceCommit.messageSummary, message: M.evidenceCommit.message,
        changedFiles: M.evidenceCommit.files, repository: REPO_SLUG,
      },
    }),
  ]
}

function reconcileWithTasks(tasks, observations = realObservations()) {
  return reconcileContinuity({
    scope: SCOPE, anchor: ANCHOR, observations,
    tasks, taskIndex: [], ads: {present: false},
  })
}

async function nextServiceOver(r, scope = SCOPE, tasks = []) {
  const snapshot = {
    revision: r.anchor.revision, anchor: r.anchor, coverage: r.coverage,
    confirmedAt: '2026-12-25T00:05:00.000Z',
    tasks: r.snapshotTasks, activeHandoffs: [], leaseRefs: [],
    pendingDecisions: r.pendingDecisions, suggestions: r.proposal.next, previousRevision: null,
  }
  const svc = createContinuityNextService({
    service: {async state() { return snapshot }},
    resolveTasks: async () => tasks,
  }, {origin: 'http://127.0.0.1:4317'})
  return svc.next(
    {actor: 'user-d02', traceId: 'trace-d02', request: {method: 'POST', path: '/api/v1/continuity/next', origin: 'http://127.0.0.1:4317', body: {}}},
    {
      projectId: scope.projectId, versionId: scope.versionId,
      scope: {projectId: scope.projectId, versionId: scope.versionId, repoId: scope.repoId, ref: scope.ref},
      intent: {kind: 'continue_next', origin: 'button'}, lang: 'zh',
    },
  )
}

// Does one suggestion/card name the explicit W02 SDK archive gap (not generic "review evidence")?
const SDK_GAP_RE = /0\.11\.11|kaicreator-domain-harness-0\.11\.11\.tgz|W02\/settings\.test\.mjs|5ea2a438|SDK 原包|SDK.*摘要|缺少原始.*tgz/i
function locatesW02SdkGap(item) {
  if (!item) return false
  const text = JSON.stringify(item)
  const mentionsW02 = item.taskKey?.taskId === 'W02' || text.includes('W02')
  const namesSdkGap = SDK_GAP_RE.test(text)
  const href = String(item.href ?? '')
  const specificTarget = href !== '#/workbench' && href.includes('=')
  return mentionsW02 && namesSdkGap && specificTarget
}

const pointsToTask = (item, taskId) =>
  item?.taskKey?.taskId === taskId || String(item?.href ?? '').includes('taskId=' + encodeURIComponent(taskId))

// --- A: empty tasks + 4 unmatched -------------------------------------------------------------

test('D02-A reconcileContinuity: tasks=[] taskIndex=[] with 4 unmatched must not claim evidence all checked', t => {
  const obs = realObservations()
  const r = reconcileWithTasks([])
  t.diagnostic('D02-A observed ' + JSON.stringify({
    unmatchedCount: r.proposal.unmatched.length,
    skippedSources: r.skippedSources,
    proposalNext: r.proposal.next,
    candidates: r.candidates,
    gaps: r.gaps,
  }))
  // Preconditions of the counterexample (pass on baseline):
  assert.equal(r.proposal.unmatched.length, 4, 'all four real materials are unmatched')
  assert.equal(r.skippedSources.length, 0, 'all four materials are in scope, not quarantined')
  assert.equal(r.tasks.length, 0)
  assert.equal(r.proposal.matches.length, 0)

  const labels = r.proposal.next.map(n => n.label).join(' | ')
  assert.doesNotMatch(labels, /任务证据当前已核对/, '4 unmatched materials exist; must not say task evidence is currently checked')
  const first = r.proposal.next[0]
  assert.ok(first, 'expected next suggestion')
  assert.notEqual(first.action, 'open-workbench', 'first action must address pending sources/candidates, not generic open-workbench')
  assert.ok((first.href ?? '') !== '#/workbench' && (first.href ?? '').includes('='),
    'first suggestion must route to a locatable pending-material/candidate target, got ' + String(first.href))
})

test('D02-A next service: snapshot from 4-unmatched reconcile does not put ready all-checked card first', async t => {
  const r = reconcileWithTasks([])
  const nx = await nextServiceOver(r, SCOPE, [])
  t.diagnostic('D02-A next cards[0..2] ' + JSON.stringify(nx.cards.slice(0, 3).map(c => ({title: c.title, action: c.action, ready: c.ready, href: c.href}))))
  assert.ok(nx.cards.length > 0)
  const c0 = nx.cards[0]
  assert.doesNotMatch(c0.title, /任务证据当前已核对/)
  assert.equal(c0.ready, false, 'unresolved 4 unmatched materials must not be presented as a ready navigation first step')
  assert.notEqual(c0.action, 'open-workbench')
})

// --- B: W02/W04/W06/W10 present -> locate explicit W02 SDK gap --------------------------------

test('D02-B reconcileContinuity: W02/W04/W06/W10 present locates explicit W02 SDK archive gap first', t => {
  const tasks = ['W02', 'W04', 'W06', 'W10'].map(id => inScopeTask(id))
  const r = reconcileWithTasks(tasks)
  t.diagnostic('D02-B observed ' + JSON.stringify({
    unmatchedCount: r.proposal.unmatched.length,
    matches: r.proposal.matches,
    next: r.proposal.next,
    firstTaskProgress: r.snapshotTasks[0],
  }))
  assert.equal(r.tasks.length, 4)
  assert.equal(r.proposal.unmatched.length, 4, 'precondition: 4 unmatched materials as in acceptance counterexample')
  assert.equal(r.proposal.conflicts.length, 0, 'precondition: no mapping conflicts in this counterexample')
  assert.ok(r.snapshotTasks.every(s => s.progress !== 'VERIFIED'), 'materials alone never mark tasks VERIFIED')

  const first = r.proposal.next[0]
  assert.ok(locatesW02SdkGap(first),
    'expected first next item to name the explicit W02 SDK archive gap (0.11.11 tgz / settings.test.mjs / SDK 原包) with specific target, got ' +
    JSON.stringify(first))
})

// --- C: unrelated A01 with equal unverified standing must not jump ahead ----------------------

test('D02-C adding equally-unverified unrelated A01 must not displace explicit W02 SDK gap', t => {
  const baseTasks = ['W02', 'W04', 'W06', 'W10'].map(id => inScopeTask(id))
  const base = reconcileWithTasks(baseTasks)
  const withA01Tasks = [inScopeTask('A01'), ...baseTasks]
  const r = reconcileWithTasks(withA01Tasks)

  const w02Base = base.snapshotTasks.find(s => s.taskKey.taskId === 'W02')
  const a01Row = r.snapshotTasks.find(s => s.taskKey.taskId === 'A01')
  t.diagnostic('D02-C observed first items ' + JSON.stringify(r.proposal.next.slice(0, 3)) +
    ' w02=' + w02Base?.progress + '/' + w02Base?.reconciliation + ' a01=' + a01Row?.progress + '/' + a01Row?.reconciliation)

  // A01 is genuinely equally unverified (same progress and reconciliation as W02 before gap priority).
  assert.equal(a01Row.progress, w02Base.progress)
  assert.equal(a01Row.reconciliation, w02Base.reconciliation)
  assert.deepEqual(a01Row.evidenceIds, w02Base.evidenceIds)

  const next = r.proposal.next
  const a01Idx = next.findIndex(n => pointsToTask(n, 'A01'))
  const gapIdx = next.findIndex(n => locatesW02SdkGap(n))
  assert.ok(gapIdx >= 0, 'explicit W02 SDK gap is still present in next suggestions: ' + JSON.stringify(next))
  assert.ok(a01Idx === -1 || gapIdx < a01Idx, 'unrelated A01 must not rank before explicit W02 SDK gap: gapIdx=' + gapIdx + ' a01Idx=' + a01Idx)
  assert.ok(!pointsToTask(next[0], 'A01'), 'first next item must not be unrelated A01')
})

test('D02-C next service: first next card still locates W02 SDK gap after unrelated A01 is added', async t => {
  const tasks = ['A01', 'W02', 'W04', 'W06', 'W10'].map(id => inScopeTask(id))
  const r = reconcileWithTasks(tasks)
  const nx = await nextServiceOver(r, SCOPE, tasks)
  t.diagnostic('D02-C next cards[0..3] ' + JSON.stringify(nx.cards.slice(0, 4).map(c => ({title: c.title, action: c.action, href: c.href, taskId: c.taskKey?.taskId}))))
  assert.ok(nx.cards.length > 0)
  const a01CardIdx = nx.cards.findIndex(c => c.taskKey?.taskId === 'A01' || String(c.href).includes('taskId=A01'))
  const gapCardIdx = nx.cards.findIndex(c => locatesW02SdkGap({...c, label: c.title}))
  assert.ok(gapCardIdx >= 0, 'next service cards must carry explicit SDK gap card, got ' + JSON.stringify(nx.cards.slice(0, 4).map(c => c.title)))
  assert.ok(a01CardIdx === -1 || gapCardIdx < a01CardIdx, 'next service A01 card must not precede W02 SDK gap card')
})

// --- D: shuffled inputs -> byte-identical output ----------------------------------------------

test('D02-D shuffled observations/tasks/taskIndex yield byte-identical deterministic results', t => {
  const tasks = ['W02', 'A01', 'W10', 'W04', 'W06'].map(id => inScopeTask(id))
  const taskIndex = tasks.map((s, i) => taskRow(s.taskKey.taskId, {
    key: {...s.taskKey}, status: i % 2 === 0 ? 'REQUESTED' : 'SUCCEEDED',
    startedAt: i % 2 === 0 ? null : '2026-12-25T00:01:00.000Z',
  }))
  const observations = realObservations()
  const run = (o, ts, ti) => reconcileContinuity({
    scope: SCOPE, anchor: ANCHOR, observations: o, tasks: ts, taskIndex: ti, ads: {present: false},
  })
  const base = run(observations, tasks, taskIndex)
  for (const seed of [7, 19, 101, 2026]) {
    const again = run(shuffled(observations, seed), shuffled(tasks, seed + 1), shuffled(taskIndex, seed + 2))
    assert.deepEqual(again, base, 'shuffled input seed ' + seed + ' must give byte-identical result')
  }
  const first = base.proposal.next[0]
  t.diagnostic('D02-D stable (stability PASS) but stable first item is ' + JSON.stringify(first))
})

// --- E: failure materials in another project scope likewise take priority ---------------------

test('D02-E failure material in another project scope likewise outranks unrelated A01', t => {
  const otherScope = {projectId: 'proj-other-checkout', versionId: 'ver-30', repoId: 'repo-other', ref: 'release/3.0'}
  const failMarker = 'CHECKOUT-TIMEOUT-77'
  const failCmd = 'node --test tests/checkout/timeout.test.mjs'
  const otherObs = [
    makeObs({
      sourceKind: 'issue', stableId: 'github:issue:other%2Fcheckout:512', scope: otherScope,
      sourceRevision: '2026-12-24T10:00:00Z', locator: 'repos/other%2Fcheckout/issues/512',
      facts: {kind: 'issue', number: 512, state: 'open', title: 'Checkout timeout tracking', text: 'Checkout failing on release branch', repository: 'other/checkout'},
    }),
    makeObs({
      sourceKind: 'comment', stableId: 'github:comment:other%2Fcheckout:900001', scope: otherScope,
      sourceRevision: '2026-12-24T11:00:00Z', locator: 'repos/other%2Fcheckout/issues/comments/900001',
      facts: {
        kind: 'comment', id: 900001, issueNumber: 512,
        text: `独立复验失败：${failMarker} 在 ${failCmd} 下 FAIL（断言超时 ASSERT_TIMEOUT），需先核对失败原因。`,
        repository: 'other/checkout',
      },
    }),
    makeObs({
      sourceKind: 'commit', stableId: 'github:commit:other%2Fcheckout:' + 'a'.repeat(40), scope: otherScope,
      sourceRevision: 'a'.repeat(40), locator: 'repos/other%2Fcheckout/commits/' + 'a'.repeat(40),
      facts: {kind: 'commit', sha: 'a'.repeat(40), messageSummary: 'fix(checkout): candidate under verification', changedFiles: ['src/checkout/pay.ts'], repository: 'other/checkout'},
    }),
  ]
  // Precondition: failure marker survives makeObservation facts serialization (not truncated by 600-char cap).
  const f = observationFactsOf(otherObs[1])
  assert.ok(f && String(f.text).includes(failMarker), 'precondition: failure marker is present in observation facts')

  const otherTasks = ['A01', 'B02', failMarker].map(id => spec(id, {
    taskKey: {projectId: otherScope.projectId, versionId: otherScope.versionId, phase: 'testing', taskId: id},
  }))
  const r = reconcileContinuity({
    scope: otherScope, anchor: makeAnchor({headSha: 'a'.repeat(40)}), observations: otherObs,
    tasks: otherTasks, taskIndex: [], ads: {present: false},
  })
  t.diagnostic('D02-E observed ' + JSON.stringify({
    unmatched: r.proposal.unmatched, matches: r.proposal.matches,
    next: r.proposal.next,
  }))
  assert.equal(r.skippedSources.length, 0, 'other project materials are in scope for otherScope')

  const next = r.proposal.next
  const isFailureItem = n => {
    const s = JSON.stringify(n)
    return s.includes(failMarker) || s.includes('ASSERT_TIMEOUT') || s.includes('timeout.test.mjs')
  }
  const gapIdx = next.findIndex(isFailureItem)
  const a01Idx = next.findIndex(n => pointsToTask(n, 'A01'))
  assert.ok(gapIdx >= 0, 'next suggestions must include the concrete failure material')
  assert.ok(gapIdx >= 0 && (a01Idx === -1 || gapIdx < a01Idx), 'failure material must outrank unrelated A01 in other project too')
  assert.ok(next[0] && isFailureItem(next[0]), 'first next item must be the concrete failure material, got ' + JSON.stringify(next[0]))
})

// --- Safety / regression guardrails (expected PASS on baseline AND after fix) -----------------

test('D02 guardrails: never auto-freeze/dispatch/VERIFIED, candidates stay non-executable, cross-project materials quarantined', () => {
  const tasks = [inScopeTask('A01'), ...['W02', 'W04', 'W06', 'W10'].map(id => inScopeTask(id))]
  const r = reconcileWithTasks(tasks)
  assert.equal(r.canAdvanceWatermark, false)
  assert.ok(r.snapshotTasks.every(s => s.progress !== 'VERIFIED' && s.evidenceIds.length === 0))
  assert.ok(r.candidates.every(c => c.taskKey === null && c.executable === false))
  assert.ok(r.proposal.next.every(n => !['claim', 'dispatch', 'run', 'runTask', 'execute'].includes(n.action)))

  // Same #779 material presented under an unrelated scope must be quarantined, never matched in.
  const foreignScope = {projectId: 'proj-foreign', versionId: 'ver-foreign', repoId: 'repo-foreign', ref: 'main'}
  const cross = reconcileContinuity({
    scope: foreignScope, anchor: makeAnchor(), observations: realObservations(),
    tasks: [inScopeTask('W02', foreignScope)], taskIndex: [],
  })
  assert.equal(cross.proposal.matches.length, 0)
  assert.equal(cross.skippedSources.length, 4)
  assert.ok(cross.skippedSources.every(s => s.reason === 'SOURCE_OUT_OF_SCOPE'))
})
