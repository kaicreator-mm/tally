// R8.1 D02C zero-failure / negation delta counterexample tests (independent reacceptance comment 8072227086).
// Deterministic, content-local failure semantics: zero-count and negated failure mentions never outrank real
// failures or missing evidence; zero-failure self-reports remain unverified completion claims only.
// Never runs models, paid APIs, network GitHub, browser journeys, task dispatch or real task execution.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'

import {makeObs, makeAnchor, spec, taskRow, makeEvidence, shuffled} from '../C03/fixtures.mjs'
import {
  ORIGIN, NOW, makeLocalGitRepo, seedRegistry, seedProject,
  makeRealSessions, openTempStore, git,
} from '../C06/fixtures.mjs'
import {R8_MATERIALS as M} from '../D00/d02-r8-materials.mjs'
import {registerMigrations} from '../../../../../apps/tally-host/src/routes/index.ts'
import {openKnown} from '../../../../../apps/tally-host/src/storage/index.ts'
import {createContinuityService} from '../../../../../apps/tally-host/src/continuity/service.ts'
import {createContinuityStore, scopeKeyOf} from '../../../../../apps/tally-host/src/continuity/store.ts'
import {createContinuityNextService} from '../../../../../apps/tally-host/src/continuity/next.ts'
import {createLocalGitSource} from '../../../../../apps/tally-host/src/continuity/sources/local-git.ts'
import {
  reconcileContinuity, observationFactsOf,
} from '../../../../../packages/tally-engineering-business/src/continuity/reconcile.ts'
import {parseProposal, parseSnapshot} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  UNMATCHED_MATERIAL_ACTION, EVIDENCE_PRIORITY_TIER, ALL_CHECKED_LABEL_TEXT,
  classifyMaterialTextEvidence, materialEvidenceFor, materialEvidenceSuggestionLabel,
  nextEvidenceOrder, sortNextSuggestionsByEvidence,
} from '../../../../../packages/tally-engineering-business/src/continuity/material-brief.ts'

const NON_EXEC_ACTIONS = ['claim', 'dispatch', 'run', 'runTask', 'execute', 'run-task']
const sha256 = s => createHash('sha256').update(String(s), 'utf8').digest('hex')

// D00 SCOPE / ANCHOR / inScopeTask (same construction as D00/d02-material-gap-priority.test.mjs).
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

// Sample comments as specified in the counterexample: unmapped comments with stableIds :1 and :2,
// facts {kind: 'comment', id, issueNumber: 1, body}.
const sampleComment = (id, body, scope = SCOPE, stableId) => makeObs({
  sourceKind: 'comment',
  stableId: stableId ?? `github:comment:sample/app:${id}`,
  scope,
  sourceRevision: '2026-12-25T03:00:00Z',
  facts: {kind: 'comment', id, issueNumber: 1, body},
})

const sourceIdOfHref = href => {
  try { return new URLSearchParams(String(href ?? '').split('?')[1] ?? '').get('sourceId') ?? '' } catch { return '' }
}
const pointsToTask = (item, taskId) =>
  item?.taskKey?.taskId === taskId || String(item?.href ?? '').includes('taskId=' + encodeURIComponent(taskId))
const taskInfoFrom = r => {
  const m = new Map(r.tasks.map(t => [JSON.stringify([t.taskKey.projectId, t.taskKey.versionId, t.taskKey.phase, t.taskKey.taskId]), {progress: t.progress, reconciliation: t.reconciliation}]))
  return n => n.taskKey ? m.get(JSON.stringify([n.taskKey.projectId, n.taskKey.versionId, n.taskKey.phase, n.taskKey.taskId])) : undefined
}

function assertReadOnlySafe(r, nx) {
  assert.equal(parseProposal(r.proposal).ok, true)
  assert.equal(r.canAdvanceWatermark, false)
  assert.ok(r.snapshotTasks.every(s => s.progress !== 'VERIFIED'), 'no auto VERIFIED from materials')
  assert.ok(r.candidates.every(c => c.taskKey === null && c.executable === false), 'candidates non-executable and unbound')
  assert.ok(r.proposal.next.every(n => !NON_EXEC_ACTIONS.includes(String(n.action))), 'no dispatch/claim/run actions')
  assert.ok(r.proposal.next.every(n => typeof n.href === 'string' && n.href.startsWith('#/') && n.href.includes('=')))
  assert.ok(parseSnapshot({
    revision: r.anchor.revision, anchor: r.anchor, coverage: r.coverage,
    confirmedAt: '2026-12-25T00:05:00.000Z', tasks: r.snapshotTasks, activeHandoffs: [], leaseRefs: [],
    pendingDecisions: r.pendingDecisions, suggestions: r.proposal.next, previousRevision: null,
  }).ok)
  if (nx) {
    assert.equal(nx.readOnly, true)
    assert.equal(nx.dispatched, false)
    assert.equal(nx.executed, false)
    for (const c of nx.cards) {
      assert.equal(c.executable, false)
      assert.equal(c.autoApplicable, false)
      if (c.action !== 'open-workbench') assert.equal(c.ready, false)
    }
  }
}

function assertNonDecreasingEvidenceOrder(r, next = r.proposal.next) {
  const info = taskInfoFrom(r)
  for (let i = 1; i < next.length; i++) {
    const prev = nextEvidenceOrder(next[i - 1], info(next[i - 1]))
    const cur = nextEvidenceOrder(next[i], info(next[i]))
    assert.ok(prev.tier < cur.tier || (prev.tier === cur.tier && prev.subRank <= cur.subRank), 'non-decreasing evidence tier/subRank at ' + i)
  }
}

async function nextOverSnapshot(r, {tasks = [], suggestions = r.proposal.next, observations = null} = {}) {
  const snapshot = {
    revision: r.anchor.revision, anchor: r.anchor, coverage: r.coverage,
    confirmedAt: '2026-12-25T00:05:00.000Z', tasks: r.snapshotTasks, activeHandoffs: [], leaseRefs: [],
    pendingDecisions: r.pendingDecisions, suggestions, previousRevision: null,
  }
  const ports = {
    service: {async state() { return snapshot }},
    resolveTasks: async () => tasks,
  }
  if (observations) ports.listObservations = async () => observations
  const svc = createContinuityNextService(ports, {origin: 'http://127.0.0.1:4317'})
  return svc.next(
    {actor: 'user-d02c-zf', traceId: 'trace-d02c-zf', request: {method: 'POST', path: '/api/v1/continuity/next', origin: 'http://127.0.0.1:4317', body: {}}},
    {projectId: r.proposal.scope.projectId, versionId: r.proposal.scope.versionId, scope: r.proposal.scope, intent: {kind: 'continue_next', origin: 'button'}, lang: 'zh'},
  )
}

// --- T01: zero-count and zero-negation forms in zh/en are completion claims, never explicit-failure ------

test('D02C-ZF-T01 zh/en zero-count and absence failure phrases classify as unverified completion claims', () => {
  const zeroPhrases = [
    'A01 Web 171/171 通过，0 失败',
    'Web 171/171 通过，0 失败',
    '测试通过，失败0项',
    '测试通过，失败 0 项',
    '全部通过，无失败',
    'Tests passed, 0 failed',
    'A01 Web 171/171 passed, 0 failed',
    '0 失败',
    '0失败',
    '零失败',
    '零 失败',
    '无失败',
    '失败数为0',
    '失败数为 零',
    '失败 0 次',
    '失败项: 0',
    '失败项数: 0',
    '0项失败',
    '零个失败',
    '没有失败',
    '0 failed',
    '0 failures',
    '0 failure',
    '0 tests failed',
    'no tests failed',
    'no failures',
    'no failure',
    'no failed',
    'zero failures',
    'zero failed',
    'failed: 0',
    'failures: 0',
    'failure count is 0',
    'fail 0',
  ]
  for (const text of zeroPhrases) {
    const cls = classifyMaterialTextEvidence(text)
    assert.equal(cls, 'completion-claim', `expected completion-claim for ${JSON.stringify(text)}, got ${cls}`)
  }
  for (const text of ['A01 Web 171/171 通过，0 失败', '测试通过，失败0项', '全部通过，无失败', 'Tests passed, 0 failed']) {
    const o = sampleComment(1, text)
    assert.equal(materialEvidenceFor(o, observationFactsOf(o), 110).evidenceClass, 'completion-claim')
  }
})

// --- T02: non-zero counts, 未通过/不通过 and mixed zero+real failures stay explicit-failure ---------------

test('D02C-ZF-T02 non-zero failures, 未通过 and same-text real failures stay explicit-failure; pure negation is not failure', () => {
  const realFailures = [
    'B02 导出模块测试失败',
    'Web 1 失败',
    'Web 10 失败',
    'Web 20 失败',
    '失败 2 项',
    '失败数为 3',
    '非零失败',
    '非零失败 2 项',
    '2 failed',
    '10 failed',
    '3 failures',
    'non-zero failures',
    'nonzero failures',
    'failures: 2',
    'fail: 1',
    '未通过',
    '验收未通过',
    '测试不通过',
    'Web 0失败，导出测试失败',
    'Web 0 失败，导出模块测试失败',
    'Web 0 failed, export tests failed',
    'Web 0 failures, 3 failures in export',
    '全部通过，无失败，但导出模块失败',
    '不是失败，但导出测试未通过',
    'Web 0 失败。导出测试失败',
    'Web 0 失败；导出测试失败',
  ]
  for (const text of realFailures) {
    assert.equal(classifyMaterialTextEvidence(text), 'explicit-failure', `expected explicit-failure for ${JSON.stringify(text)}`)
  }

  // Pure negations are not explicit failures.
  for (const text of ['这不是失败', '该现象并非失败', 'not a failure', 'not failed']) {
    assert.notEqual(classifyMaterialTextEvidence(text), 'explicit-failure', `negated failure must not be explicit-failure: ${text}`)
  }

  // Missing evidence in the same report is still preserved alongside zero-failure clauses.
  assert.equal(classifyMaterialTextEvidence('Web 0失败，导出模块缺少验收证据'), 'missing-evidence')

  // Long single clause: zero failure early, real failure marker late -> classification, window and
  // proposal label round-trip must all anchor on the real failure rather than the leading 0 失败.
  const filler = '前置背景说明文字记录'.repeat(18)
  const longMixed = 'Web 0失败，' + filler + '导出模块测试失败（EXPORT_ASSERT_77）需先核对'
  const oLong = sampleComment(9, longMixed)
  const brief = materialEvidenceFor(oLong, observationFactsOf(oLong), 110)
  assert.equal(brief.evidenceClass, 'explicit-failure')
  assert.ok(brief.window.includes('导出模块测试失败'), 'window anchors on real failure: ' + brief.window)
  const label = materialEvidenceSuggestionLabel('长文报告', brief, [])
  assert.equal(nextEvidenceOrder({action: UNMATCHED_MATERIAL_ACTION, label}).tier, EVIDENCE_PRIORITY_TIER.FAILURE_OR_MISSING, 'long label stays tier-1 failure after window fitting: ' + label)
})

// --- T03: exact independent-acceptance reproduction (zh 0 失败 and en 0 failed) --------------------------

test('D02C-ZF-T03 D00 SCOPE/ANCHOR/inScopeTask + sample comments: B02 failure outranks A01 zero-failure in proposal and Host first card', async t => {
  const tasks = [inScopeTask('A01'), inScopeTask('B02')]
  const pairs = [
    ['A01 Web 171/171 通过，0 失败', 'B02 导出模块测试失败'],
    ['A01 Web 171/171 通过，0 failed', 'B02 导出模块测试失败'],
    ['A01 Tests passed, 0 failed', 'B02 导出模块测试失败'],
    ['A01 测试通过，失败0项', 'B02 导出模块测试失败'],
    ['A01 全部通过，无失败', 'B02 导出模块测试失败'],
  ]
  for (const [zBody, fBody] of pairs) {
    const c1 = sampleComment(1, zBody)
    const c2 = sampleComment(2, fBody)
    const r = reconcileContinuity({
      scope: SCOPE, anchor: ANCHOR, observations: [c1, c2],
      tasks, taskIndex: [], ads: {present: false},
    })
    assert.deepEqual(r.proposal.unmatched.map(String).sort(), ['github:comment:sample/app:1', 'github:comment:sample/app:2'], 'both sample comments are unmatched')
    assert.equal(r.proposal.matches.length, 0)
    const next = r.proposal.next
    assertReadOnlySafe(r)
    assertNonDecreasingEvidenceOrder(r)

    const first = next[0]
    t.diagnostic('pair ' + JSON.stringify(zBody) + ' next[0] ' + JSON.stringify(first))
    assert.ok(first, 'expected next suggestions')
    assert.ok(!pointsToTask(first, 'A01'), 'next[0] must not point to A01: ' + JSON.stringify(first))
    assert.ok(!String(first.label).includes('A01'), 'next[0] must not be the A01 zero-failure material: ' + first.label)
    assert.ok(String(first.label).includes('B02') && String(first.label).includes('导出模块测试失败'), 'next[0] locates B02 failure: ' + first.label)

    const a01Review = next.find(n => n.taskKey?.taskId === 'A01')
    assert.ok(a01Review, 'A01 task review suggestion exists')
    assert.doesNotMatch(a01Review.label, /明确失败检查/, 'A01 zero-failure report must not create 明确失败检查 task review')
    const b02Review = next.find(n => n.taskKey?.taskId === 'B02')
    assert.ok(b02Review && /明确失败检查/.test(b02Review.label), 'B02 real failure keeps explicit failure task review')

    const c1Idx = next.findIndex(n => sourceIdOfHref(n.href) === 'github:comment:sample/app:1')
    const c2Idx = next.findIndex(n => sourceIdOfHref(n.href) === 'github:comment:sample/app:2')
    const a01Idx = next.findIndex(n => n.taskKey?.taskId === 'A01')
    const b02Idx = next.findIndex(n => n.taskKey?.taskId === 'B02')
    assert.ok(c2Idx >= 0 && c1Idx >= 0 && c2Idx < c1Idx, `failure material precedes zero-failure material: ${c2Idx} < ${c1Idx}`)
    assert.ok(b02Idx >= 0 && b02Idx < a01Idx, `B02 task review precedes A01 task review: ${b02Idx} < ${a01Idx}`)
    assert.equal(next.filter(n => n.taskKey?.taskId === 'A01').some(n => n.label.includes('明确失败')), false)

    // Host continue_next first card and legacy reversed Snapshot suggestions agree.
    const nx = await nextOverSnapshot(r, {tasks, observations: [c1, c2]})
    assertReadOnlySafe(r, nx)
    const hc0 = nx.cards[0]
    assert.ok(hc0, 'Host first card present')
    assert.ok(hc0.title.includes('B02') || String(hc0.href).includes('sourceId=') && sourceIdOfHref(hc0.href) === 'github:comment:sample/app:2', 'Host first card targets B02 failure: ' + JSON.stringify({title: hc0.title, href: hc0.href}))
    assert.ok(!String(hc0.title).includes('A01 Web 171/171'), 'Host first card is not A01 zero-failure material')
    assert.equal(hc0.href, first.href, 'Host first card and proposal.next[0] share target href')
    assert.doesNotMatch(hc0.reasons.join(' | '), /记录明确失败检查.*A01|A01.*记录明确失败检查/)
    for (const c of nx.cards.filter(c => sourceIdOfHref(c.href) === 'github:comment:sample/app:1')) {
      assert.doesNotMatch(c.reasons.join(' | '), /来源材料记录明确失败检查/, 'zero-failure card reason must not cite explicit failed check')
    }
    const nxReversed = await nextOverSnapshot(r, {tasks, suggestions: [...next].reverse(), observations: [c1, c2]})
    assert.deepEqual(nxReversed.cards.map(c => c.cardId), nx.cards.map(c => c.cardId), 'reversed Snapshot suggestions restore identical Host card order')
  }
})

// --- T04: empty tasks: real missing evidence and failures outrank zero-failure self-reports ---------------

test('D02C-ZF-T04 tasks=[] zero-failure materials never outrank real missing evidence or explicit failure', async () => {
  const zObs = [
    sampleComment(1, 'Web 171/171 通过，0 失败'),
    sampleComment(2, '测试通过，失败0项'),
    sampleComment(3, '全部通过，无失败'),
    sampleComment(4, 'Tests passed, 0 failed'),
  ]
  const missObs = sampleComment(11, '导出模块缺少验收证据')
  const failObs = sampleComment(12, '导出模块测试失败（EMPTY_REAL_FAIL_12）')

  // Minimal pair from acceptance comment: zero-failure material vs "导出模块缺少验收证据".
  const pairR = reconcileContinuity({
    scope: SCOPE, anchor: ANCHOR, observations: [zObs[0], missObs], tasks: [], taskIndex: [], ads: {present: false},
  })
  assert.equal(pairR.proposal.unmatched.length, 2)
  assert.ok(String(pairR.proposal.next[0].label).includes('缺少验收证据'), 'missing evidence must beat zero-failure claim on tasks=[]: ' + pairR.proposal.next[0].label)
  assert.doesNotMatch(String(pairR.proposal.next[0].label), /外部声明未核实/)
  const pairNx = await nextOverSnapshot(pairR)
  assertReadOnlySafe(pairR, pairNx)
  assert.ok(!pairNx.cards[0].title.includes('0 失败'), 'Host first card is not zero-failure material when missing evidence exists: ' + pairNx.cards[0].title)

  // Combined zero-failure batch with one missing-evidence and one explicit-failure material.
  const obs = [...zObs, missObs, failObs]
  const r = reconcileContinuity({scope: SCOPE, anchor: ANCHOR, observations: obs, tasks: [], taskIndex: [], ads: {present: false}})
  assert.equal(r.proposal.unmatched.length, 6)
  assertReadOnlySafe(r)
  assertNonDecreasingEvidenceOrder(r)
  const next = r.proposal.next
  const zeroIds = new Set(zObs.map(o => String(o.stableId)))
  const missFailIdx = next.map((n, i) => ({n, i})).filter(x => {
    const sid = sourceIdOfHref(x.n.href)
    return sid === String(missObs.stableId) || sid === String(failObs.stableId)
  }).map(x => x.i)
  const zeroIdx = next.map((n, i) => ({n, i})).filter(x => zeroIds.has(sourceIdOfHref(x.n.href))).map(x => x.i)
  assert.equal(missFailIdx.length, 2)
  assert.equal(zeroIdx.length, 4)
  assert.ok(Math.max(...missFailIdx) < Math.min(...zeroIdx), `all failure/missing items precede all zero-failure items: ${missFailIdx} < ${zeroIdx}`)
  assert.equal(next[0] && (classifyMaterialTextEvidence(next[0].label) === 'explicit-failure'), true, 'next[0] is explicit failure')
  const nx = await nextOverSnapshot(r, {observations: obs})
  assertReadOnlySafe(r, nx)
  assert.equal(nx.cards[0].href, next[0].href)
})

// --- T05: swap sourceIds and input order -> content-driven, byte-identical determinism --------------------

test('D02C-ZF-T05 swapping sourceIds, observation/task order and shuffle seeds preserves failure-first priority', () => {
  const tasks = [inScopeTask('A01'), inScopeTask('B02')]
  const run = (obs, ts) => reconcileContinuity({scope: SCOPE, anchor: ANCHOR, observations: obs, tasks: ts, taskIndex: [], ads: {present: false}})

  // Zero-failure on lower sourceId :1, failure on higher sourceId :2.
  const base = run([sampleComment(1, 'A01 Web 171/171 通过，0 失败'), sampleComment(2, 'B02 导出模块测试失败')], tasks)
  for (const seed of [1, 7, 42, 2026]) {
    const again = run(
      shuffled([sampleComment(1, 'A01 Web 171/171 通过，0 失败'), sampleComment(2, 'B02 导出模块测试失败')], seed),
      shuffled(tasks, seed + 5),
    )
    assert.deepEqual(again, base, 'input order shuffle must give byte-identical result, seed ' + seed)
  }

  // Swap which sourceId carries zero-failure vs failure: :1 now failure, :2 now zero-failure.
  const swapped = run([sampleComment(1, 'B02 导出模块测试失败'), sampleComment(2, 'A01 Web 171/171 通过，0 失败')], [...tasks].reverse())
  assert.ok(String(swapped.proposal.next[0].label).includes('B02 导出模块测试失败'), 'swapped sourceIds still put B02 failure first: ' + swapped.proposal.next[0].label)
  assert.equal(sourceIdOfHref(swapped.proposal.next[0].href), 'github:comment:sample/app:1', 'failure material on :1 leads')
  // hrefs bind to different sourceIds in swapped assignment, so compare (action, taskKey, label) sequence.
  assert.deepEqual(
    swapped.proposal.next.map(n => [n.action, n.taskKey?.taskId ?? null, n.label]),
    base.proposal.next.map(n => [n.action, n.taskKey?.taskId ?? null, n.label]),
    'ordered action/taskKey/label sequence is invariant to sourceId assignment and task input order',
  )
})

// --- T06: real Host preview/apply + SQLite restart keeps first card and Snapshot order consistent --------

test('D02C-ZF-T06 real Host preview/apply + SQLite restart: failure stays first in proposal, Snapshot, Host first card and after restart', async t => {
  const migs = registerMigrations()
  const clock = {now: () => NOW}
  const {store, directory} = openTempStore(t, {migrations: migs})
  const baseSession = makeRealSessions(store, () => clock.now())
  const alice = await baseSession.login('alice', true)
  const pid = 'p-zf-host', vid = 'v-zf-1', rid = 'r-zf-1', rootRef = 'ws-main'
  seedRegistry(store, {repoId: rid, repoName: 'sample/app', rootRef})
  seedProject(store, {projectId: pid, versionId: vid, repoId: rid, rootRef, owner: alice.accountId})
  const localRepo = makeLocalGitRepo(t)
  const localSrc = createLocalGitSource({workspacePath: (r, a) => r === rid && a === rootRef ? localRepo.dir : null})
  const headSha = git(localRepo.dir, ['rev-parse', 'HEAD']).trim()
  const treeSha = git(localRepo.dir, ['rev-parse', 'HEAD^{tree}']).trim()
  const scope = {projectId: pid, versionId: vid, repoId: rid, ref: 'main'}
  const tasks = [
    spec('A01', {taskKey: {projectId: pid, versionId: vid, phase: 'implementation', taskId: 'A01'}}),
    spec('B02', {taskKey: {projectId: pid, versionId: vid, phase: 'implementation', taskId: 'B02'}}),
  ]
  const c1 = sampleComment(1, 'A01 Web 171/171 通过，0 失败', scope)
  const c2 = sampleComment(2, 'B02 导出模块测试失败', scope)
  const cov = {status: 'complete', truncated: false, invisible: [], deleted: [], drafts: [], gaps: []}
  const github = {
    async read() {
      return {
        schemaVersion: 1, observations: [c1, c2], coverage: cov,
        watermarkCandidate: null, canAdvanceWatermark: true, mappingFrozen: false,
        headSha, treeSha, baseSha: null, sourceDigest: 'f'.repeat(64), diagnostics: [],
      }
    },
  }

  const makeStack = (st, sess) => {
    const svc = createContinuityService({
      store: st, sessions: sess.sessions, projects: sess.ports.projects,
      repositories: sess.ports.repositories, approvedRoots: sess.ports.approvedRoots,
      github, local: localSrc,
      resolveTasks: async () => tasks, clock: () => clock.now(),
    }, {origin: ORIGIN})
    const nextSvc = createContinuityNextService({
      service: svc, sessions: sess.sessions, resolveTasks: async () => tasks,
      listObservations: (_subject, sc) => createContinuityStore(st).listObservations(scopeKeyOf(sc)),
    }, {origin: ORIGIN})
    return {svc, nextSvc}
  }
  const wctx = (sess, user, body, path = '/api/v1/continuity/preview') =>
    sess.ctxFor(user, {method: 'POST', path, body, origin: ORIGIN})
  const rctx = (sess, user) => sess.ctxFor(user, {method: 'GET', path: '/api/v1/continuity/state', origin: ORIGIN})

  const h1 = makeStack(store, baseSession)
  const pv = await h1.svc.preview(wctx(baseSession, alice, {}), {
    ...scope, github: {includeLists: false, includeDependencies: false}, local: false, includeCandidates: false,
  })
  assert.ok(pv.unmatched.map(String).includes('github:comment:sample/app:1') && pv.unmatched.map(String).includes('github:comment:sample/app:2'))
  assert.ok(!pointsToTask(pv.next[0], 'A01') && !String(pv.next[0].label).includes('A01'), 'Host preview next[0] is not A01 zero-failure: ' + JSON.stringify(pv.next[0]))
  assert.ok(String(pv.next[0].label).includes('B02 导出模块测试失败'))

  const snap1 = await h1.svc.apply(wctx(baseSession, alice, {}, '/api/v1/continuity/apply'), {
    ...scope, previewId: pv.previewId, sourceDigest: pv.sourceDigest, expectedRevision: pv.expectedRevision,
    requestId: 'd02c-zf-apply-1',
  })
  assert.equal(snap1.revision, 1)
  assert.equal(snap1.tasks.every(s => s.progress !== 'VERIFIED'), true)
  const sortedSnap = sortNextSuggestionsByEvidence(snap1.suggestions)
  assert.deepEqual(sortedSnap.map(s => s.label), snap1.suggestions.map(s => s.label), 'persisted Snapshot suggestions already in evidence order')

  const nxBefore = await h1.nextSvc.next(wctx(baseSession, alice, {}, '/api/v1/continuity/next'), {...scope, intent: {kind: 'continue_next'}, lang: 'zh'})
  assert.equal(nxBefore.status, 'ok')
  assert.equal(nxBefore.readOnly, true)
  assert.equal(nxBefore.dispatched, false)
  assert.equal(nxBefore.executed, false)
  assert.ok(nxBefore.cards.length > 0)
  assert.equal(nxBefore.cards[0].href, snap1.suggestions[0].href, 'Host first card matches top Snapshot suggestion href')
  assert.equal(nxBefore.cards[0].ready, false)
  assert.equal(nxBefore.cards[0].executable, false)
  assert.ok(!nxBefore.cards[0].title.includes(ALL_CHECKED_LABEL_TEXT), 'first card must not say evidence all checked')
  assert.ok(!nxBefore.cards[0].title.includes('A01 Web'), 'Host first card is not A01 zero-failure: ' + nxBefore.cards[0].title)

  // Real SQLite close + reopen with fresh sessions/service/next stack (Snapshot restart recovery).
  store.close()
  const re = openKnown({directory, namespace: 'tally', migrations: migs})
  assert.equal(re.kind, 'opened', JSON.stringify(re))
  t.after(() => { try { re.store.close() } catch {} })
  const sess2 = makeRealSessions(re.store, () => clock.now())
  const alice2 = await sess2.login('alice', false)
  const h2 = makeStack(re.store, sess2)
  const stAfter = await h2.svc.state(rctx(sess2, alice2), {...scope})
  assert.deepEqual(stAfter, snap1, 'Snapshot recovered identically after SQLite restart')
  const nxAfter = await h2.nextSvc.next(wctx(sess2, alice2, {}, '/api/v1/continuity/next'), {...scope, intent: {kind: 'continue_next'}, lang: 'zh'})
  assert.deepEqual(nxAfter.cards.map(c => c.cardId), nxBefore.cards.map(c => c.cardId), 'Host card sequence identical after restart')
  assert.equal(nxAfter.cards[0].href, nxBefore.cards[0].href)
  assert.deepEqual(nxAfter.target, nxBefore.target)
})

// --- T07: original W02 counterexample and cross-project isolation preserved -------------------------------

function w02RealObservations(scope = SCOPE) {
  return [
    makeObs({
      sourceKind: 'issue', stableId: `github:issue:kaicreator-mm/tally:779`, scope,
      sourceRevision: M.issue.updatedAt ?? M.issue.createdAt, locator: 'repos/kaicreator-mm%2Ftally/issues/779',
      facts: {kind: 'issue', number: 779, state: M.issue.state, title: M.issue.title, labels: M.issue.labels, body: M.issue.body, updatedAt: M.issue.updatedAt, repository: 'kaicreator-mm/tally'},
    }),
    makeObs({
      sourceKind: 'comment', stableId: `github:comment:kaicreator-mm/tally:8043808827`, scope,
      sourceRevision: M.comment.updatedAt ?? M.comment.createdAt, locator: 'repos/kaicreator-mm%2Ftally/issues/comments/8043808827',
      facts: {kind: 'comment', id: 8043808827, issueNumber: 779, body: M.comment.body, updatedAt: M.comment.updatedAt, repository: 'kaicreator-mm/tally'},
    }),
    makeObs({
      sourceKind: 'commit', stableId: `github:commit:kaicreator-mm/tally:${M.r8SourceCommit.sha}`, scope,
      sourceRevision: M.r8SourceCommit.sha, locator: `repos/kaicreator-mm%2Ftally/commits/${M.r8SourceCommit.sha}`,
      facts: {
        kind: 'commit', sha: M.r8SourceCommit.sha, treeSha: M.r8SourceCommit.treeSha,
        parentShas: M.r8SourceCommit.parentShas, committedAt: M.r8SourceCommit.committedAt,
        messageSummary: M.r8SourceCommit.messageSummary, message: M.r8SourceCommit.message,
        changedFiles: M.r8SourceCommit.files, repository: 'kaicreator-mm/tally',
      },
    }),
    makeObs({
      sourceKind: 'commit', stableId: `github:commit:kaicreator-mm/tally:${M.evidenceCommit.sha}`, scope,
      sourceRevision: M.evidenceCommit.sha, locator: `repos/kaicreator-mm%2Ftally/commits/${M.evidenceCommit.sha}`,
      facts: {
        kind: 'commit', sha: M.evidenceCommit.sha, treeSha: M.evidenceCommit.treeSha,
        parentShas: M.evidenceCommit.parentShas, committedAt: M.evidenceCommit.committedAt,
        messageSummary: M.evidenceCommit.messageSummary, message: M.evidenceCommit.message,
        changedFiles: M.evidenceCommit.files, repository: 'kaicreator-mm/tally',
      },
    }),
  ]
}

const W02_SDK_GAP_RE = /0\.11\.11|kaicreator-domain-harness-0\.11\.11\.tgz|W02\/settings\.test\.mjs|5ea2a438|SDK 原包|SDK.*摘要|缺少原始.*tgz/i
const locatesW02SdkGap = item => {
  if (!item) return false
  const text = JSON.stringify(item)
  return (item.taskKey?.taskId === 'W02' || text.includes('W02')) && W02_SDK_GAP_RE.test(text)
    && String(item.href ?? '') !== '#/workbench' && String(item.href ?? '').includes('=')
}

test('D02C-ZF-T07 original W02 SDK gap counterexample and cross-project quarantine remain intact', async () => {
  for (const ids of [['W02', 'W04', 'W06', 'W10'], ['A01', 'W02', 'W04', 'W06', 'W10']]) {
    const tasks = ids.map(id => inScopeTask(id))
    const r = reconcileContinuity({scope: SCOPE, anchor: ANCHOR, observations: w02RealObservations(), tasks, taskIndex: [], ads: {present: false}})
    assert.equal(r.proposal.unmatched.length, 4)
    assert.ok(locatesW02SdkGap(r.proposal.next[0]), 'W02 SDK gap first: ' + JSON.stringify(r.proposal.next[0]))
    assert.ok(!pointsToTask(r.proposal.next[0], 'A01'))
    assertReadOnlySafe(r)
    const nx = await nextOverSnapshot(r, {tasks})
    assertReadOnlySafe(r, nx)
    assert.ok(locateCardW02(nx.cards[0]), 'Host first card locates W02 SDK gap')
  }

  // Cross-project foreign zero-failure/failure material never leaks into in-scope next or candidates.
  const foreignScope = {projectId: 'proj-foreign-zf', versionId: 'ver-foreign', repoId: 'repo-foreign', ref: 'main'}
  const foreignObs = [
    sampleComment(91, 'B02 导出模块测试失败 FOREIGN_FAIL_ZF_MARKER', foreignScope, 'github:comment:foreign/repo:91'),
    sampleComment(92, 'FOREIGN_ZF_ONLY 全部通过，0 失败', foreignScope, 'github:comment:foreign/repo:92'),
  ]
  const crossOnly = reconcileContinuity({
    scope: SCOPE, anchor: ANCHOR, observations: foreignObs, tasks: [inScopeTask('A01'), inScopeTask('B02')], taskIndex: [],
  })
  assert.equal(crossOnly.skippedSources.length, 2)
  assert.ok(crossOnly.skippedSources.every(s => s.reason === 'SOURCE_OUT_OF_SCOPE'))
  assert.equal(crossOnly.proposal.matches.length, 0)
  assert.equal(crossOnly.proposal.unmatched.length, 0)

  const inScopeZ = sampleComment(1, 'A01 Web 171/171 通过，0 失败')
  const inScopeM = sampleComment(11, '导出模块缺少验收证据')
  const mixed = reconcileContinuity({
    scope: SCOPE, anchor: ANCHOR, observations: [foreignObs[0], inScopeZ, foreignObs[1], inScopeM],
    tasks: [inScopeTask('A01'), inScopeTask('B02')], taskIndex: [], ads: {present: false},
  })
  assert.equal(mixed.skippedSources.length, 2)
  assert.ok(!JSON.stringify(mixed.proposal.next).includes('FOREIGN_FAIL_ZF_MARKER'))
  assert.ok(!JSON.stringify(mixed.candidates).includes('FOREIGN_FAIL_ZF_MARKER'))
  assert.ok(String(mixed.proposal.next[0].label).includes('缺少验收证据'), 'in-scope real missing evidence leads: ' + mixed.proposal.next[0].label)

  // Host next listObservations enrichment filters out foreign-scope observations.
  const nxForeign = await nextOverSnapshot(mixed, {tasks: [inScopeTask('A01'), inScopeTask('B02')], observations: [...foreignObs, inScopeZ, inScopeM]})
  assert.ok(!JSON.stringify(nxForeign).includes('FOREIGN_FAIL_ZF_MARKER'), 'foreign observation body never attached to in-scope Host cards')
})

function locateCardW02(c) {
  if (!c) return false
  const s = JSON.stringify({title: c.title, summary: c.summary, href: c.href, next: c.nextSuggestion})
  return (s.includes('W02')) && W02_SDK_GAP_RE.test(s) && String(c.href ?? '').includes('=')
}

// --- T08: zero-failure self-report never auto-VERIFIED nor triggers dispatch even with SUCCEEDED taskIndex -

test('D02C-ZF-T08 zero-failure self-report with SUCCEEDED taskIndex and partial receipts never auto-VERIFIED or dispatches', async () => {
  const tasks = [inScopeTask('A01'), inScopeTask('B02')]
  const taskIndex = [
    taskRow('A01', {key: {...tasks[0].taskKey}, status: 'SUCCEEDED', startedAt: '2026-12-25T01:00:00.000Z'}),
    taskRow('B02', {key: {...tasks[1].taskKey}, status: 'SUCCEEDED', startedAt: '2026-12-25T01:01:00.000Z'}),
  ]
  // A01 has one independent pass receipt on crit-a only (criteria are crit-a and crit-b).
  const passA = makeEvidence({
    evidenceId: 'ev-a01-crit-a-pass', taskKey: tasks[0].taskKey, criterionId: 'crit-a',
    result: 'PASS', kind: 'RECEIPT', sourceSha: ANCHOR.headSha, treeSha: ANCHOR.treeSha,
  })
  const obs = [
    sampleComment(1, 'A01 Web 171/171 通过，0 失败'),
    sampleComment(2, 'B02 Tests passed, 0 failed'),
  ]
  const r = reconcileContinuity({scope: SCOPE, anchor: ANCHOR, observations: obs, tasks, taskIndex, evidence: [passA], ads: {present: false}})
  assertReadOnlySafe(r)
  assertNonDecreasingEvidenceOrder(r)
  assert.ok(r.snapshotTasks.every(s => s.progress !== 'VERIFIED'), 'SUCCEEDED taskIndex + zero-failure self-report is not VERIFIED')
  const nx = await nextOverSnapshot(r, {tasks, observations: obs})
  assert.equal(nx.dispatched, false)
  assert.equal(nx.executed, false)
  assert.equal(nx.cards.every(c => c.executable === false && c.autoApplicable === false), true)
})
