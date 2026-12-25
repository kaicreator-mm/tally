// R8.1 D02C independent counterexample tests: deterministic, explainable evidence-first next priority.
// Pure business + Host next + D02B projection + one real SQLite Host preview/apply/restart test.
// Never runs models, paid APIs, network GitHub, task dispatch or real task execution.
import test from 'node:test'
import assert from 'node:assert/strict'

import {makeObs, makeAnchor, spec, taskRow, makeEvidence, shuffled} from '../C03/fixtures.mjs'
import {
  ORIGIN, NOW, makeLocalGitRepo, seedGitHubFake, seedRegistry, seedProject,
  makeRealSessions, openTempStore,
} from '../C06/fixtures.mjs'
import {registerMigrations} from '../../../../../apps/tally-host/src/routes/index.ts'
import {openKnown} from '../../../../../apps/tally-host/src/storage/index.ts'
import {createGithubReadPort} from '../../../../../apps/tally-host/src/adapters/github/read.ts'
import {createGithubContinuitySource} from '../../../../../apps/tally-host/src/continuity/sources/github.ts'
import {createLocalGitSource} from '../../../../../apps/tally-host/src/continuity/sources/local-git.ts'
import {createContinuityService} from '../../../../../apps/tally-host/src/continuity/service.ts'
import {createContinuityStore, scopeKeyOf} from '../../../../../apps/tally-host/src/continuity/store.ts'
import {createContinuityNextService} from '../../../../../apps/tally-host/src/continuity/next.ts'
import {
  reconcileContinuity, observationFactsOf,
} from '../../../../../packages/tally-engineering-business/src/continuity/reconcile.ts'
import {parseProposal, parseSnapshot} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  UNMATCHED_MATERIAL_ACTION, UNMATCHED_GAP_CODE, isSafeHashHref,
  nextEvidenceOrder, sortNextSuggestionsByEvidence,
} from '../../../../../packages/tally-engineering-business/src/continuity/material-brief.ts'
import {
  projectCandidateConfirmation, encodeCandidateDecisionReason, candidateRequirementContextFromState,
} from '../../../../../packages/tally-engineering-business/src/continuity/candidate-confirmation.ts'

const NON_EXEC_ACTIONS = ['claim', 'dispatch', 'run', 'runTask', 'execute', 'run-task']
const ALL_CHECKED_RE = /任务证据当前已核对/

const sourceIdOfHref = href => {
  try { return new URLSearchParams(String(href ?? '').split('?')[1] ?? '').get('sourceId') ?? '' } catch { return '' }
}
const taskInfoFrom = r => {
  const m = new Map(r.tasks.map(t => [JSON.stringify([t.taskKey.projectId, t.taskKey.versionId, t.taskKey.phase, t.taskKey.taskId]), {progress: t.progress, reconciliation: t.reconciliation}]))
  return n => n.taskKey ? m.get(JSON.stringify([n.taskKey.projectId, n.taskKey.versionId, n.taskKey.phase, n.taskKey.taskId])) : undefined
}
const indexOfTask = (next, taskId) => next.findIndex(n => n.taskKey?.taskId === taskId || String(n.href ?? '').includes('taskId=' + encodeURIComponent(taskId)))

function assertReadOnlyNext(r, next = r.proposal.next) {
  assert.equal(parseProposal(r.proposal).ok, true)
  assert.equal(r.canAdvanceWatermark, false)
  assert.ok(next.length > 0)
  assert.ok(next.every(n => !NON_EXEC_ACTIONS.includes(String(n.action))))
  assert.ok(next.every(n => typeof n.href === 'string' && n.href.startsWith('#/') && n.href.includes('=') || n.action === 'open-workbench'))
  for (const n of next) {
    if (n.action === 'open-workbench') continue
    assert.equal(isSafeHashHref(n.href), true, 'safe hash href with query: ' + n.href)
    assert.notEqual(n.href, '#/workbench')
  }
  for (const s of r.snapshotTasks) {
    if (s.progress === 'VERIFIED') assert.ok(s.evidenceIds.length > 0)
  }
  assert.ok(parseSnapshot({
    revision: r.anchor.revision, anchor: r.anchor, coverage: r.coverage,
    confirmedAt: '2026-12-25T00:05:00.000Z', tasks: r.snapshotTasks, activeHandoffs: [], leaseRefs: [],
    pendingDecisions: r.pendingDecisions, suggestions: r.proposal.next, previousRevision: null,
  }).ok)
}

async function nextCardsOver(r, {scope = r.scope, tasks = [], snapshotOverrides = {}, observations = null} = {}) {
  const snapshot = {
    revision: r.anchor.revision, anchor: r.anchor, coverage: r.coverage,
    confirmedAt: '2026-12-25T00:05:00.000Z', tasks: r.snapshotTasks, activeHandoffs: [], leaseRefs: [],
    pendingDecisions: r.pendingDecisions, suggestions: r.proposal.next, previousRevision: null,
    ...snapshotOverrides,
  }
  const ports = {
    service: {async state() { return snapshot }},
    resolveTasks: async () => tasks,
  }
  if (observations) ports.listObservations = async () => observations
  const svc = createContinuityNextService(ports, {origin: 'http://127.0.0.1:4317'})
  const call = () => svc.next(
    {actor: 'user-d02c', traceId: 'trace-d02c', request: {method: 'POST', path: '/api/v1/continuity/next', origin: 'http://127.0.0.1:4317', body: {}}},
    {projectId: scope.projectId, versionId: scope.versionId, scope, intent: {kind: 'continue_next', origin: 'button'}, lang: 'zh'},
  )
  return call()
}

// --- 1. Full six-tier priority order: task id lexical order must NOT drive ranking -----------------

test('D02C-T01 six-tier priority follows evidence tiers; lexical task id order never overrides evidence', async t => {
  const scope = {projectId: 'proj-tier-x', versionId: 'ver-tier-1', repoId: 'repo-tier', ref: 'feature/tier-x'}
  const anchor = makeAnchor()
  const k = id => ({projectId: scope.projectId, versionId: scope.versionId, phase: 'implementation', taskId: id})
  // Lexically earliest A-ORD-00 is ordinary UNKNOWN (must be last tier), A-CLAIM-01 is claim-only (after Z-FAIL-99 failure).
  const unrel = spec('A-ORD-00', {taskKey: k('A-ORD-00'), title: 'Unrelated standalone note', criteria: ['c1', 'c2'], writeSet: ['src/ord/']})
  const claim = spec('A-CLAIM-01', {taskKey: k('A-CLAIM-01'), title: 'Closed issue claim only', criteria: ['c1', 'c2'], writeSet: ['src/claim/']})
  const part = spec('B-PART-02', {taskKey: k('B-PART-02'), title: 'Partially verified slice', criteria: ['c1', 'c2'], writeSet: ['src/part/']})
  const fail = spec('Z-FAIL-99', {taskKey: k('Z-FAIL-99'), title: 'Failing verifier slice', criteria: ['c1', 'c2'], writeSet: ['src/fail/']})
  const unkExec = spec('Y-UNKEXEC-7', {taskKey: k('Y-UNKEXEC-7'), title: 'Unknown execution state slice', criteria: ['c1'], writeSet: ['src/uex/']})

  const closedIssue = makeObs({
    sourceKind: 'issue', stableId: 'github:issue:other%2Frepo:501', scope, sourceRevision: '2026-12-25T01:00:00Z',
    facts: {kind: 'issue', number: 501, state: 'closed', title: 'Closed issue claim only', repository: 'other/repo'},
  })
  // Mentions B-PART-02 only in body (not title/text) -> stays unmatched, yields candidate text hint via body.
  const hintBody = makeObs({
    sourceKind: 'comment', stableId: 'github:comment:other%2Frepo:88001', scope, sourceRevision: '2026-12-25T01:01:00Z',
    facts: {kind: 'comment', id: 88001, issueNumber: 777, body: '讨论备忘：界面说明可能涉及 B-PART-02 的背景信息，供人工核对归属', repository: 'other/repo'},
  })
  const evPassPart = makeEvidence({evidenceId: 'ev-part-c1', taskKey: part.taskKey, criterionId: 'c1', result: 'PASS', kind: 'RECEIPT', sourceSha: anchor.headSha, treeSha: anchor.treeSha})
  const evFailFail = makeEvidence({evidenceId: 'ev-fail-c1', taskKey: fail.taskKey, criterionId: 'c1', result: 'FAIL', kind: 'RECEIPT', sourceSha: anchor.headSha, treeSha: anchor.treeSha})
  const taskIndex = [taskRow('Y-UNKEXEC-7', {key: k('Y-UNKEXEC-7'), status: 'INDETERMINATE_REMOTE_STATE'})]

  const r = reconcileContinuity({
    scope, anchor, observations: [hintBody, closedIssue], tasks: [unrel, claim, part, fail, unkExec],
    taskIndex, evidence: [evPassPart, evFailFail], registeredLinks: [{taskKey: claim.taskKey, kind: 'issue', number: 501}],
    ads: {present: false},
  })
  const tOf = id => r.tasks.find(t => t.taskKey.taskId === id)
  assert.equal(tOf('A-ORD-00').progress, 'UNKNOWN')
  assert.equal(tOf('A-CLAIM-01').progress, 'CLAIMED_ONLY')
  assert.equal(tOf('B-PART-02').progress, 'PARTIAL')
  assert.ok(tOf('Z-FAIL-99').criteria.some(c => c.currentFail), 'precondition: failed criterion on Z-FAIL-99')
  assert.equal(tOf('Y-UNKEXEC-7').execution.status, 'UNKNOWN')
  assert.equal(r.proposal.conflicts.length, 0)
  assert.deepEqual(r.proposal.unmatched.map(String), [String(hintBody.stableId)])
  assert.equal(r.snapshotTasks.find(s => s.taskKey.taskId === 'A-CLAIM-01').progress, 'CLAIMED_ONLY', 'closed issue claim never marked VERIFIED')

  const next = r.proposal.next
  assertReadOnlyNext(r, next)
  const iUnkExec = indexOfTask(next, 'Y-UNKEXEC-7')
  const iFail = indexOfTask(next, 'Z-FAIL-99')
  const iClaim = indexOfTask(next, 'A-CLAIM-01')
  const iPart = indexOfTask(next, 'B-PART-02')
  const iHintCand = next.findIndex(n => n.action === UNMATCHED_MATERIAL_ACTION && sourceIdOfHref(n.href) === String(hintBody.stableId))
  const iUnrel = indexOfTask(next, 'A-ORD-00')
  t.diagnostic('D02C-T01 indices ' + JSON.stringify({iUnkExec, iFail, iClaim, iPart, iHintCand, iUnrel, next: next.map(n => n.label)}))
  assert.ok(iUnkExec === 0, 'unknown execution Tier 0 is first, got ' + iUnkExec)
  assert.ok(iUnkExec < iFail && iFail < iClaim && iClaim < iPart && iPart < iHintCand && iHintCand < iUnrel,
    `six tiers strictly ordered: ${[iUnkExec, iFail, iClaim, iPart, iHintCand, iUnrel].join('<')}`)

  // Non-decreasing evidence tier across every adjacent suggestion pair.
  const info = taskInfoFrom(r)
  for (let i = 1; i < next.length; i++) {
    const prev = nextEvidenceOrder(next[i - 1], info(next[i - 1]))
    const cur = nextEvidenceOrder(next[i], info(next[i]))
    assert.ok(prev.tier < cur.tier || (prev.tier === cur.tier && prev.subRank <= cur.subRank), 'non-decreasing tier/subRank at ' + i)
  }

  // Host next cards follow same six-tier representative order, non-ready and non-executable for reviews.
  const nx = await nextCardsOver(r, {tasks: [unrel, claim, part, fail, unkExec]})
  assert.equal(nx.readOnly, true)
  assert.equal(nx.dispatched, false)
  assert.equal(nx.executed, false)
  const cardIdx = id => nx.cards.findIndex(c => c.taskKey?.taskId === id)
  const cUnk = cardIdx('Y-UNKEXEC-7'), cFail = cardIdx('Z-FAIL-99'), cClaim = cardIdx('A-CLAIM-01'), cPart = cardIdx('B-PART-02'), cUnrel = cardIdx('A-ORD-00')
  const cCand = nx.cards.findIndex(c => sourceIdOfHref(c.href) === String(hintBody.stableId))
  assert.ok(cUnk >= 0 && cUnk < cFail && cFail < cClaim && cClaim < cPart && cPart < cCand && cCand < cUnrel,
    `cards six-tier order: ${[cUnk, cFail, cClaim, cPart, cCand, cUnrel].join('<')}`)
  for (const c of nx.cards.filter(c => c.action !== 'open-task')) {
    assert.equal(c.ready, false)
    assert.equal(c.executable, false)
    assert.equal(c.autoApplicable, false)
  }
})

// --- 2. Content evidence beats task id in both lexical directions ----------------------------------

test('D02C-T02 failure material outranks unrelated tasks whether clue taskId sorts before or after them', () => {
  const scope = {projectId: 'proj-lex-inv', versionId: 'ver-lex', repoId: 'repo-lex', ref: 'main'}
  const run = (clueTaskId, decoyId) => {
    const obs = [
      makeObs({
        sourceKind: 'comment', stableId: 'github:comment:lex%2Frepo:7001', scope, sourceRevision: 'rev-l1',
        facts: {
          kind: 'comment', id: 7001, issueNumber: 88,
          text: `独立校验失败：${clueTaskId} 在 node --test tests/lex/${decoyId.toLowerCase()}-check.test.mjs 下 FAIL（LEX_ASSERT_991），需先核对失败原因。`,
          repository: 'lex/repo',
        },
      }),
      makeObs({
        sourceKind: 'report', stableId: 'report:lex-plain-note', scope, sourceRevision: 'rev-l2', locator: 'reports/plain-note',
        changeSummary: '一般背景现场笔记，记录非验收信息。',
      }),
    ]
    const mk = id => spec(id, {taskKey: {projectId: scope.projectId, versionId: scope.versionId, phase: 'testing', taskId: id}})
    return reconcileContinuity({scope, anchor: makeAnchor(), observations: obs, tasks: [mk(clueTaskId), mk(decoyId)], taskIndex: [], ads: {present: false}})
  }
  // Clue task sorts AFTER decoy ('ZZZ' > 'AAA'): decoy must still not jump ahead of explicit failure.
  const r1 = run('ZZZ-TARGET-CHECK', 'AAA-DECOY-TASK')
  assert.equal(r1.proposal.next[0].taskKey?.taskId, 'ZZZ-TARGET-CHECK')
  assert.ok(String(r1.proposal.next[0].label).includes('LEX_ASSERT_991'), 'failure label retains concrete marker even when fitting budget: ' + r1.proposal.next[0].label)
  assert.ok(indexOfTask(r1.proposal.next, 'ZZZ-TARGET-CHECK') < indexOfTask(r1.proposal.next, 'AAA-DECOY-TASK'))

  // Clue task sorts BEFORE unrelated decoy ('AAA' < 'ZZZ'): still evidence-driven and first item is failure.
  const r2 = run('AAA-TARGET-CHECK', 'ZZZ-DECOY-TASK')
  assert.equal(r2.proposal.next[0].taskKey?.taskId, 'AAA-TARGET-CHECK')
  assert.ok(String(r2.proposal.next[0].label).includes('LEX_ASSERT_991'))
  assert.ok(indexOfTask(r2.proposal.next, 'AAA-TARGET-CHECK') < indexOfTask(r2.proposal.next, 'ZZZ-DECOY-TASK'))
  assert.ok(r2.snapshotTasks.every(s => s.progress !== 'VERIFIED'))
})

// --- 3. Byte-identical determinism across shuffles for tied evidence classes -----------------------

test('D02C-T03 multiple same-class failure materials tie-break deterministically across all shuffles', () => {
  const scope = {projectId: 'proj-shuf-d2c', versionId: 'ver-s', repoId: 'repo-s', ref: 'main'}
  const observations = [
    ['comment:acme%2Frepo:9101', '失败报告甲：模块甲回归失败（SHUF_FAIL_ALPHA），待核对。'],
    ['comment:acme%2Frepo:9102', '失败报告乙：模块乙回归失败（SHUF_FAIL_BETA），待核对。'],
    ['comment:acme%2Frepo:9103', '失败报告丙：模块丙回归失败（SHUF_FAIL_GAMMA），待核对。'],
  ].map(([stableId, text]) => makeObs({
    sourceKind: 'comment', stableId, scope, sourceRevision: 'rev-' + stableId, facts: {kind: 'comment', id: Number(stableId.split(':').pop()), text},
  }))
  const tasks = ['T-MID', 'T-ALPHA', 'T-ZETA'].map(id => spec(id, {taskKey: {projectId: scope.projectId, versionId: scope.versionId, phase: 'testing', taskId: id}}))
  const taskIndex = tasks.map((t, i) => taskRow(t.taskKey.taskId, {key: {...t.taskKey}, status: i === 1 ? 'SUCCEEDED' : 'PLANNED'}))
  const run = (o, ts, ti) => reconcileContinuity({scope, anchor: makeAnchor(), observations: o, tasks: ts, taskIndex: ti, ads: {present: false}})
  const base = run(observations, tasks, taskIndex)
  assertReadOnlyNext(base)
  assert.ok(base.proposal.next.filter(n => String(n.label).includes('SHUF_FAIL_')).length === 3, 'all three failure materials appear in next')
  for (const seed of [3, 17, 42, 99, 512]) {
    const again = run(shuffled(observations, seed), shuffled(tasks, seed + 3), shuffled(taskIndex, seed + 7))
    assert.deepEqual(again, base, 'shuffled seed ' + seed + ' gives byte-identical ReconcileResult')
  }
  assert.equal(JSON.stringify(sortNextSuggestionsByEvidence(base.proposal.next, taskInfoFrom(base))), JSON.stringify(base.proposal.next))
})

// --- 4. Long body >600 chars at makeObservation boundary keeps failure window, redacts secrets, next stable ---

test('D02C-T04 makeObservation preserves >600-char failure window without secrets; next restores order & hrefs stably', async () => {
  const scope = {projectId: 'proj-longbody', versionId: 'ver-lb', repoId: 'repo-lb', ref: 'fix/long-body'}
  const filler = '前置背景上下文记录普通说明。'.repeat(68)
  const failSentence = '独立校验失败：Q-77 在 node --test tests/q/verify.test.mjs 下 FAIL（Q_LONG_ASSERT_77），需先核对。'
  const longBody = filler + failSentence + '后续收尾备注说明。'.repeat(40)
  assert.ok(longBody.indexOf('Q_LONG_ASSERT_77') > 700, 'precondition: failure marker lies well past 600 chars')

  const obs = makeObs({
    sourceKind: 'comment', stableId: 'github:comment:lb%2Frepo:66001', scope, sourceRevision: '2026-12-25T02:00:00Z',
    facts: {kind: 'comment', id: 66001, issueNumber: 660, body: longBody + ' token=supersecretvalue123 ghp_abcdefghijklmnopqrstuv'},
  })
  const f = observationFactsOf(obs)
  assert.ok(f && typeof f.body === 'string')
  assert.ok(f.body.length <= 600, 'facts.body stays bounded <=600')
  assert.ok(f.body.includes('Q_LONG_ASSERT_77') && f.body.includes('Q-77'), 'facts.body retains gap beyond char 600')
  assert.ok(!JSON.stringify(obs).includes('supersecretvalue123') && !JSON.stringify(obs).includes('ghp_abcdefghij'))
  assert.ok(!obs.changeSummary.includes('token='), 'no raw token= secret pattern survives in changeSummary')

  // Short fact strings (<=600, even in 561..600 range) keep exact prior sanitize behaviour (not 560 cap).
  const shortBody = '无异常背景记录文本。'.repeat(60).slice(0, 590)
  assert.equal(shortBody.length, 590)
  const shortObs = makeObs({sourceKind: 'comment', stableId: 'github:comment:lb%2Frepo:66002', scope, sourceRevision: 'rev-s', facts: {kind: 'comment', id: 66002, body: shortBody}})
  assert.equal(observationFactsOf(shortObs).body.length, 590)
  assert.equal(observationFactsOf(shortObs).body, shortBody)

  const r = reconcileContinuity({scope, anchor: makeAnchor(), observations: [obs], tasks: [], taskIndex: [], ads: {present: false}})
  assert.equal(r.proposal.unmatched.length, 1)
  assert.ok(r.proposal.next[0].label.includes('Q_LONG_ASSERT_77') || r.proposal.next[0].label.includes('Q-77'))
  assert.ok(r.proposal.next[0].label.includes('verify.test.mjs'))
  assert.ok(!r.proposal.next[0].label.includes('supersecretvalue'))
  assert.equal(r.proposal.next[0].action, UNMATCHED_MATERIAL_ACTION)

  // Shuffled Snapshot.suggestions (legacy stored order) normalizes to identical next cards order & cardIds.
  const nxNormal = await nextCardsOver(r, {observations: [obs]})
  const reversedSugs = [...r.proposal.next].reverse()
  const nxReversed = await nextCardsOver(r, {snapshotOverrides: {suggestions: reversedSugs}, observations: [obs]})
  const nxBare = await nextCardsOver(r)
  const nxAgain = await nextCardsOver(r, {snapshotOverrides: {suggestions: reversedSugs}, observations: [obs]})
  assert.deepEqual(nxReversed.cards.map(c => c.cardId), nxNormal.cards.map(c => c.cardId), 'cardIds order stable across suggestions order')
  assert.deepEqual(nxAgain.cards.map(c => c.cardId), nxNormal.cards.map(c => c.cardId), 'cardIds stable across repeated fresh service calls')

  // Bare Snapshot vs enriched listObservations (with leaked foreign row) produce identical card order/href/title/nextSuggestion.
  const foreign = {...obs, scope: {projectId: 'proj-foreign', versionId: 'ver-f', repoId: 'repo-f', ref: 'other'}}
  const nxEnriched = await nextCardsOver(r, {observations: [foreign, obs]})
  const slim = nx => nx.cards.map(c => ({action: c.action, href: c.href, title: c.title, taskId: c.taskKey?.taskId ?? null, ns: c.nextSuggestion}))
  assert.deepEqual(slim(nxBare), slim(nxEnriched), 'bare Snapshot and enriched listObservations yield identical card sequence & non-generic targets')

  // Every non-generic suggestion href is preserved verbatim (never rewritten by next.ts).
  for (const s of r.proposal.next) {
    const card = nxEnriched.cards.find(c => c.nextSuggestion.label === s.label)
    assert.ok(card, 'card exists for suggestion ' + s.label)
    assert.equal(card.href, s.href)
    assert.equal(card.nextSuggestion.href, s.href)
    assert.equal(card.target.href, card.href)
  }
  assert.equal(nxEnriched.cards[0].ready, false)
  assert.notEqual(nxEnriched.cards[0].action, 'open-workbench')
  assert.doesNotMatch(nxEnriched.cards[0].title, ALL_CHECKED_RE)
  assert.ok(JSON.stringify(nxEnriched).includes('Q_LONG_ASSERT_77'))
  assert.ok(!JSON.stringify(nxEnriched).includes('supersecretvalue123'))
})

// --- 5. D02B projectCandidateConfirmation never revives decided candidates and preserves priority order ---

test('D02C-T05 D02B manual confirm / EXCLUDE never revive candidates and keep surviving priority order & edited title', async () => {
  const scope = {projectId: 'proj-cand-d2c', versionId: 'ver-c', repoId: 'repo-c', ref: 'main'}
  const oFail = makeObs({sourceKind: 'report', stableId: 'report:zz-failure-source', scope, sourceRevision: 'r1', locator: 'reports/zz', changeSummary: '复验失败：Z9-CHECK 未通过（CAND_GAP_ALPHA），缺少当前回归通过回执。'})
  const oMid = makeObs({sourceKind: 'report', stableId: 'report:mm-keep-source', scope, sourceRevision: 'r2', locator: 'reports/mm', changeSummary: '现场背景说明记录，尚待人工归类。'})
  const oExcl = makeObs({sourceKind: 'report', stableId: 'report:aa-exclude-source', scope, sourceRevision: 'r3', locator: 'reports/aa', changeSummary: '另一条背景记录，等待人工核对。'})
  const r = reconcileContinuity({scope, anchor: makeAnchor(), observations: [oFail, oMid, oExcl], tasks: [], taskIndex: [], ads: {present: false}})
  const baseMatIds = r.proposal.next.filter(n => n.action === UNMATCHED_MATERIAL_ACTION).map(n => sourceIdOfHref(n.href))
  assert.equal(baseMatIds[0], 'report:zz-failure-source')
  assert.notDeepEqual(baseMatIds, [...baseMatIds].sort(), 'base material order is evidence-priority, not ascending sourceId')

  const reason = encodeCandidateDecisionReason({title: '人工确认后的候选标题', notes: '进入需求流程'})
  const decisions = [
    {sourceId: 'report:zz-failure-source', action: 'CLASSIFY', taskKeys: [], reason, decidedBy: 'user-d02c', decidedAt: NOW},
    {sourceId: 'report:aa-exclude-source', action: 'EXCLUDE', taskKeys: [], reason: '误报排除', decidedBy: 'user-d02c', decidedAt: NOW},
  ]
  const proj = projectCandidateConfirmation({
    proposal: r.proposal, observations: [oFail, oMid, oExcl], briefs: r.candidates,
    decisions, scope, tasks: [],
  })
  assert.equal(parseProposal(proj.proposal).ok, true)
  assert.deepEqual(proj.proposal.unmatched.map(String), ['report:mm-keep-source'])
  assert.ok(proj.proposal.gaps.map(String).includes(UNMATCHED_GAP_CODE))

  const projMat = proj.proposal.next.filter(n => n.action === UNMATCHED_MATERIAL_ACTION)
  assert.deepEqual(projMat.map(n => sourceIdOfHref(n.href)), ['report:mm-keep-source'], 'only still-unmatched candidate has review-candidates')
  const baseKeepSug = r.proposal.next.find(n => n.action === UNMATCHED_MATERIAL_ACTION && sourceIdOfHref(n.href) === 'report:mm-keep-source')
  assert.deepEqual(projMat[0], baseKeepSug, 'surviving review-candidates keeps exact original label/href/action')
  assert.ok(!proj.proposal.next.some(s => String(s.href ?? '').includes(encodeURIComponent('report:aa-exclude-source'))), 'EXCLUDEd source absent from all suggestion hrefs')
  assert.ok(!proj.proposal.next.some(s => String(s.href ?? '').includes(encodeURIComponent('report:zz-failure-source')) && s.action !== 'candidate-requirements'), 'confirmed source absent from review suggestions')

  const ctx = candidateRequirementContextFromState({suggestions: proj.proposal.next}, 'report:zz-failure-source')
  assert.equal(ctx.found, true)
  assert.ok(ctx.title.includes('人工确认后的候选标题'), 'edited title round-trips into candidate-requirements label: ' + ctx.title)

  // Re-project on top of projected proposal (repeat preview after decisions applied): next/unmatched/gaps identical, zero duplicates.
  const proj2 = projectCandidateConfirmation({
    proposal: proj.proposal, observations: [oFail, oMid, oExcl], briefs: r.candidates,
    decisions, priorDecisions: decisions, scope, tasks: [],
  })
  assert.deepEqual(proj2.proposal.next, proj.proposal.next, 're-projecting identical decisions keeps exact suggestions (no dup/resurrection)')
  assert.deepEqual(proj2.proposal.unmatched, proj.proposal.unmatched)
  assert.deepEqual(proj2.proposal.gaps, proj.proposal.gaps)
  const nx = await nextCardsOver({...r, proposal: proj.proposal, pendingDecisions: []}, {snapshotOverrides: {suggestions: proj.proposal.next}})
  assert.ok(nx.cards.every(c => c.executable === false && c.autoApplicable === false))
  assert.ok(!nx.cards.some(c => c.action === UNMATCHED_MATERIAL_ACTION && (String(c.href).includes(encodeURIComponent('report:zz-failure-source')) || String(c.href).includes(encodeURIComponent('report:aa-exclude-source')))))
})

// --- 6. Real Host Store preview/apply EXCLUDE (non-candidateMode) + restart: no revival, same cardIds ---

test('D02C-T06 real Host legacy apply EXCLUDE + SQLite restart keeps Snapshot suggestions and next cardIds stable', async t => {
  const migs = registerMigrations()
  const clock = {now: () => NOW}
  const {store, directory} = openTempStore(t, {migrations: migs})
  const baseSession = makeRealSessions(store, () => clock.now())
  const alice = await baseSession.login('alice', true)
  seedRegistry(store, {repoId: 'r1', rootRef: 'ws-main'})
  seedProject(store, {owner: alice.accountId, grants: {}})
  const localRepo = makeLocalGitRepo(t)
  const localSrc = createLocalGitSource({workspacePath: (repoId, rootRef) => repoId === 'r1' && rootRef === 'ws-main' ? localRepo.dir : null}, {now: () => clock.now()})
  const fake = seedGitHubFake()
  const ghSrc = createGithubContinuitySource(createGithubReadPort(fake.transport, {perPage: 50}), {now: () => clock.now()})
  const scope = {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main'}

  const makeStack = (st, sess) => {
    const svc = createContinuityService({
      store: st, sessions: sess.sessions, projects: sess.ports.projects,
      repositories: sess.ports.repositories, approvedRoots: sess.ports.approvedRoots,
      github: ghSrc, local: localSrc,
      taskIndex: {scanTasks: async () => ({data: [], nextCursor: null, completeness: {status: 'complete', gaps: []}})},
      resolveTasks: () => [], clock: () => NOW,
    }, {origin: ORIGIN})
    const nextSvc = createContinuityNextService({
      service: svc, sessions: sess.sessions, resolveTasks: async () => [],
      listObservations: (_subject, sc) => createContinuityStore(st).listObservations(scopeKeyOf(sc)),
    }, {origin: ORIGIN})
    return {svc, nextSvc}
  }
  const ctxs = (sess, user) => ({
    wctx: (body, path = '/api/v1/continuity/preview') => sess.ctxFor(user, {method: 'POST', path, body}),
    rctx: () => sess.ctxFor(user, {method: 'GET', path: '/api/v1/continuity/state'}),
  })

  const h1 = makeStack(store, baseSession)
  const cx1 = ctxs(baseSession, alice)
  const p1 = await h1.svc.preview(cx1.wctx({}), {...scope, github: false, local: {alias: 'ws-main', read: true}})
  assert.ok(p1.unmatched.length >= 1, 'expected unmatched local materials: ' + JSON.stringify(p1.unmatched))
  const keepSid = String(p1.unmatched[0])
  const exclSid = String(p1.unmatched[p1.unmatched.length - 1])

  // Non-candidateMode apply with decisions (exercises projectDecisions in service.ts, not candidateMode).
  const applyDecisions = p1.unmatched.length > 1
    ? [{sourceId: exclSid, action: 'EXCLUDE', taskKeys: [], reason: '人工排除此来源'}]
    : [{sourceId: keepSid, action: 'EXCLUDE', taskKeys: [], reason: '人工排除唯一来源'}]
  const ignored = String(applyDecisions[0].sourceId)
  const snap1 = await h1.svc.apply(cx1.wctx({}, '/api/v1/continuity/apply'), {
    ...scope, previewId: p1.previewId, sourceDigest: p1.sourceDigest, expectedRevision: p1.expectedRevision,
    requestId: 'd02c-legacy-apply-excl-1', decisions: applyDecisions,
  })
  assert.equal(snap1.revision, 1)
  assert.ok(!snap1.suggestions.some(s => String(s.href ?? '').includes(encodeURIComponent(ignored))), 'Snapshot.suggestions do not reference EXCLUDEd source after legacy apply')

  const nxBefore = await h1.nextSvc.next(cx1.wctx({}, '/api/v1/continuity/next'), {...scope, intent: {kind: 'continue_next'}, lang: 'zh'})
  assert.equal(nxBefore.status, 'ok')
  assert.ok(nxBefore.cards.every(c => !String(c.href).includes(encodeURIComponent(ignored))))

  // Real SQLite close + openKnown restart with a fresh sessions/service/next stack (like D02A T07).
  store.close()
  const re = openKnown({directory, namespace: 'tally', migrations: migs})
  assert.equal(re.kind, 'opened', JSON.stringify(re))
  t.after(() => { try { re.store.close() } catch {} })
  const sess2 = makeRealSessions(re.store, () => clock.now())
  const alice2 = await sess2.login('alice', false)
  const h2 = makeStack(re.store, sess2)
  const cx2 = ctxs(sess2, alice2)
  const stAfter = await h2.svc.state(cx2.rctx(), {...scope})
  assert.deepEqual(stAfter, snap1, 'Snapshot recovered identically after Store restart')
  const nxAfter = await h2.nextSvc.next(cx2.wctx({}, '/api/v1/continuity/next'), {...scope, intent: {kind: 'continue_next'}, lang: 'zh'})
  assert.deepEqual(nxAfter.cards.map(c => c.cardId), nxBefore.cards.map(c => c.cardId), 'next cards/cardIds identical after restart')
  assert.ok(nxAfter.cards.every(c => !String(c.href).includes(encodeURIComponent(ignored))))
})
