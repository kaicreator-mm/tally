// R8.1 delta D04 (#780) regressions for two shared run-all failures on baseline/final feb29eca:
// 1) A-W02-FIRST-SUGGESTION-DIRECTLY-LOCATES-CHECK: on a normal scope whose only materials are
//    unrelated unclassified repo noise (a commit with no failure/gap/claim/partial text and no task
//    link, plus branch ref metadata), the unlinked material sat in PENDING_CANDIDATE tier 4 above
//    real unreviewed task review suggestions (tier 5). On a scope explicitly focused on one task
//    (Scope.taskKey), an unmatched material of the same evidence tier/subRank also displaced that
//    focused task's own review item from proposal.next[0]. Tested with generic task IDs (no W02
//    literal, no hardcoded task mapping, no directed taskKey filter in normal scope test).
// 2) Shared J09 sequence: T_A_ONLY baseline became PARTIAL/INCOMPLETE instead of VERIFIED/CURRENT
//    despite a current independent PASS receipt. Root cause: cross-test historical coverage pollution.
//    A prior GitHub HTTP 429 read stamped its aggregate partial coverage (gaps ['RATE_LIMITED']) onto
//    every emitted observation body (sources/common.ts); continuity_observations is INSERT OR IGNORE
//    on (scope_key, stable_id, source_revision, digest), so stale bodies survived later complete reads;
//    service.preview carriedObservations fed them into reconcileContinuity which merged inScopeObs[].coverage
//    into CURRENT run coverage even for a local-only (github:false) preview.
// Uses real SQLite Store + real createContinuityService + real local git source + real next service.
// No network GitHub, no model, no dispatch. Original acceptance-a and J09 assertions unmodified.
import test from 'node:test'
import assert from 'node:assert/strict'
import {writeFileSync, mkdirSync} from 'node:fs'
import {join} from 'node:path'

import {createContinuityService} from '../../../../apps/tally-host/src/continuity/service.ts'
import {createContinuityNextService} from '../../../../apps/tally-host/src/continuity/next.ts'
import {createLocalGitSource} from '../../../../apps/tally-host/src/continuity/sources/local-git.ts'
import {registerMigrations} from '../../../../apps/tally-host/src/routes/index.ts'
import {reconcileContinuity} from '../../../../packages/tally-engineering-business/src/index.ts'
import {nextEvidenceOrder} from '../../../../packages/tally-engineering-business/src/continuity/material-brief.ts'
import {openTempStore, makeRealSessions, seedRegistry, seedProject, makeLocalGitRepo, git, taskKey, ORIGIN, NOW} from '../../nodes/R81/C06/fixtures.mjs'
import {makeObs, makeEvidence} from '../../nodes/R81/C03/fixtures.mjs'

async function setupRealFixture(t, {pid = 'p-d04-prio', tasks = [], github = null, listEvidence = null} = {}) {
  const r = makeLocalGitRepo(t)
  mkdirSync(join(r.dir, 'docs'), {recursive: true})
  writeFileSync(join(r.dir, 'docs', 'notes.md'), 'initial docs notes\n', 'utf8')
  git(r.dir, ['add', 'docs/notes.md'])
  git(r.dir, ['commit', '-m', 'docs: initial unrelated notes'])
  const migs = registerMigrations()
  const {store} = openTempStore(t, {migrations: migs})
  const sess = makeRealSessions(store)
  const user = await sess.login('alice', true)
  const rid = 'r-d04-prio', rootRef = 'ws-main', vid = 'v1'
  seedRegistry(store, {repoId: rid, repoName: 'acme/d04-prio', rootRef})
  seedProject(store, {projectId: pid, versionId: vid, repoId: rid, rootRef, owner: user.accountId})
  const workspacePath = (rr, a) => (rr === rid && a === rootRef ? r.dir : null)
  const localSource = createLocalGitSource({workspacePath})
  const ports = {
    store, sessions: sess.sessions, projects: sess.ports.projects, repositories: sess.ports.repositories,
    approvedRoots: sess.ports.approvedRoots, workspacePath, local: localSource,
    resolveTasks: async () => tasks,
    clock: () => NOW,
  }
  if (github) ports.github = github
  if (listEvidence) ports.listEvidence = listEvidence
  const svc = createContinuityService(ports, {origin: ORIGIN})
  const scope = {projectId: pid, versionId: vid, repoId: rid, ref: 'main'}
  const wctx = (method, path, body = {}, query) =>
    sess.ctxFor(user, {method, path, ...(query ? {query} : {}), ...(method === 'GET' ? {} : {body}), origin: ORIGIN})
  const preview = body => svc.preview(wctx('POST', '/api/v1/continuity/preview'), {...scope, ...body})
  const applyPreview = async (p, requestId, decisions = []) => svc.apply(wctx('POST', '/api/v1/continuity/apply'), {
    ...scope, previewId: p.previewId, sourceDigest: p.sourceDigest, expectedRevision: p.expectedRevision,
    requestId, decisions,
  })
  return {store, sess, user, svc, scope, wctx, preview, applyPreview, r, workspacePath}
}

function specOf(pid, vid, id, extra = {}) {
  return {
    taskKey: {projectId: pid, versionId: vid, phase: 'implementation', taskId: id},
    title: 'Goal for ' + id, goal: 'Goal for ' + id,
    criteria: ['c-' + id], writeSet: ['src/' + id.toLowerCase() + '.ts'],
    ...extra,
  }
}

test('normal unseeded scope recommendation puts ordinary task review ahead of unlinked unclassified materials in proposal, Snapshot suggestions and continue_next card[0]', async t => {
  const pid = 'p-d04-prio', vid = 'v1'
  const tasks = [specOf(pid, vid, 'T_BETA'), specOf(pid, vid, 'T_ALPHA')]
  const h = await setupRealFixture(t, {pid, tasks})

  // Commit an unrelated docs-only change (no task id, no writeSet overlap, no failure/gap/claim/partial words).
  writeFileSync(join(h.r.dir, 'docs', 'extra-notes.md'), 'plain notes update\n', 'utf8')
  git(h.r.dir, ['add', 'docs/extra-notes.md'])
  git(h.r.dir, ['commit', '-m', 'docs: update ordinary meeting notes (#991)'])

  const pv = await h.preview({github: false, local: {alias: 'ws-main', read: true}, includeCandidates: false})
  assert.ok(pv.unmatched.length >= 1, 'unrelated commit material is unmatched: ' + JSON.stringify(pv.unmatched))
  assert.ok(pv.next.some(n => n.action === 'review-candidates'), 'material review-candidates suggestion present')
  assert.ok(pv.next.some(n => n.action === 'review-evidence' && n.taskKey?.taskId === 'T_ALPHA'), 'task review suggestion present')

  const first = pv.next[0]
  t.diagnostic('normal scope proposal.next[0] ' + JSON.stringify(first))
  assert.equal(first.action, 'review-evidence', 'ordinary task review must precede unlinked unclassified material')
  assert.equal(first.taskKey?.taskId, 'T_ALPHA', 'lexically first unverified task (not unlinked material) leads next')
  assert.ok(String(first.href).includes('taskId=') && String(first.href).includes('T_ALPHA'), 'first href locates task directly')

  const snap = await h.applyPreview(pv, 'd04-prio-normal-apply-1')
  assert.equal(snap.suggestions[0]?.taskKey?.taskId, 'T_ALPHA', 'Snapshot suggestions[0] must also lead with first task')
  assert.equal(snap.suggestions[0]?.action, 'review-evidence')

  const nextSvc = createContinuityNextService({service: h.svc, sessions: h.sess.sessions}, {origin: ORIGIN})
  const nx = await nextSvc.next(h.wctx('POST', '/api/v1/continuity/next'), {
    ...h.scope, revision: snap.revision, intent: {kind: 'continue_next'}, lang: 'zh',
  })
  assert.equal(nx.status, 'ok')
  const c0 = nx.cards[0]
  t.diagnostic('normal scope continue_next card[0] ' + JSON.stringify({action: c0?.action, title: c0?.title, href: c0?.href, taskKey: c0?.taskKey}))
  assert.equal(c0?.taskKey?.taskId, 'T_ALPHA', 'continue_next first card targets first ordinary task')
  assert.ok(String(c0?.href).includes('taskId=') && String(c0?.href).includes('T_ALPHA'), 'card href includes taskId and task id')
  assert.ok(String(c0?.title).includes('T_ALPHA'), 'card title includes task id')
  assert.equal(c0?.executable, false)
  assert.equal(c0?.ready, false)
})

test('task-focused scope (Scope.taskKey) proposal.next[0] directly targets that focused task review ahead of same-tier unmatched material', async t => {
  const pid = 'p-d04-focus', vid = 'v1'
  const tkFocus = {projectId: pid, versionId: vid, phase: 'implementation', taskId: 'T_FOCUS'}
  const tasks = [specOf(pid, vid, 'T_FOCUS', {criteria: ['c-focus']}), specOf(pid, vid, 'T_OTHER')]
  let headSha = '', treeSha = ''
  const github = {
    async read() {
      const cov = {status: 'complete', truncated: false, invisible: [], deleted: [], drafts: [], gaps: []}
      return {
        schemaVersion: 1,
        observations: [makeObs({
          sourceKind: 'comment', stableId: 'github:comment:acme/d04-prio:880099', scope: {projectId: pid, versionId: vid, repoId: 'r-d04-prio', ref: 'main'},
          sourceRevision: '2026-12-25T08:00:00.000Z', locator: 'repos/acme%2Fd04-prio/issues/comments/880099', coverage: cov,
          facts: {kind: 'comment', id: 880099, issueNumber: 77, text: '网关环境原包校验因缺少签名依赖包失败 FAIL，需补环境凭证', repository: 'acme/d04-prio'},
        })],
        coverage: cov,
        watermarkCandidate: null, canAdvanceWatermark: true, mappingFrozen: false,
        headSha, treeSha, baseSha: null, sourceDigest: 'f'.repeat(64), diagnostics: [],
      }
    },
  }
  let liveEvidence = []
  const h = await setupRealFixture(t, {pid, tasks, github, listEvidence: async () => liveEvidence})
  headSha = git(h.r.dir, ['rev-parse', 'HEAD']).trim()
  treeSha = git(h.r.dir, ['rev-parse', 'HEAD^{tree}']).trim()
  // Focused task itself has current failed check -> its review label is tier 1 explicit-failure.
  liveEvidence = [makeEvidence({
    evidenceId: 'ev-focus-fail-1', taskKey: tkFocus, criterionId: 'c-focus', sourceSha: headSha, treeSha: treeSha,
    result: 'FAIL', kind: 'RECEIPT', command: 'node --test focus.test.mjs',
  })]

  // Focused preview via official Scope.taskKey field (same shape Scope contract supports).
  const pv = await h.svc.preview(h.wctx('POST', '/api/v1/continuity/preview'), {
    ...h.scope, taskKey: tkFocus, github: {includeLists: false, includeDependencies: false}, local: false, includeCandidates: false,
  })
  t.diagnostic('focused proposal.next[0..3] ' + JSON.stringify(pv.next.slice(0, 4)))
  assert.ok(pv.next.some(n => n.action === 'review-candidates'), 'precondition: unmatched material candidates emitted')
  const focusedItem = pv.next.find(n => n.taskKey?.taskId === 'T_FOCUS')
  assert.ok(focusedItem, 'precondition: focused task review item present in proposal.next')
  const fo = nextEvidenceOrder(focusedItem)
  const cands = pv.next.filter(n => n.action === 'review-candidates')
  assert.ok(cands.some(c => { const co = nextEvidenceOrder(c); return co.tier === fo.tier && co.subRank === fo.subRank }),
    'precondition: a candidate material shares focused task evidence tier/subRank so tie-break is exercised: ' + JSON.stringify(pv.next))

  assert.equal(pv.next[0]?.taskKey?.taskId, 'T_FOCUS', 'focused scope next[0] must carry the focused taskKey')
  assert.ok(String(pv.next[0]?.href).includes('taskId=') && String(pv.next[0]?.href).includes('T_FOCUS'), 'focused next[0] href targets task directly')
})

test('carried historical 429 observation coverage never pollutes later local-only preview coverage or blocks VERIFIED, while active 429 read still blocks', async t => {
  const pid = 'p-d04-cov', vid = 'v1'
  const tkA = taskKey('T_ALPHA', 'implementation', pid, vid)
  const tasks = [{taskKey: tkA, title: 'Alpha feature', goal: 'Alpha feature', criteria: ['c-a1'], writeSet: ['src/a.ts']}]
  const limitedCov = {status: 'partial', truncated: false, invisible: [], deleted: [], drafts: [], gaps: ['RATE_LIMITED']}
  let ghMode = 'limited'

  const baseFixture = await setupRealFixture(t, {pid, tasks})
  mkdirSync(join(baseFixture.r.dir, 'src'), {recursive: true})
  writeFileSync(join(baseFixture.r.dir, 'src', 'a.ts'), 'export const a = 1\n', 'utf8')
  git(baseFixture.r.dir, ['add', 'src/a.ts'])
  git(baseFixture.r.dir, ['commit', '-m', 'feat: base alpha'])
  const baseHead = git(baseFixture.r.dir, ['rev-parse', 'HEAD']).trim()
  const baseTree = git(baseFixture.r.dir, ['rev-parse', 'HEAD^{tree}']).trim()

  const liveEvidence = {items: []}
  const mkObsForRead = cov => makeObs({
    sourceKind: 'commit', stableId: 'github:commit:acme/d04-prio:' + baseHead, scope: baseFixture.scope,
    sourceRevision: baseHead, locator: 'repos/acme%2Fd04-prio/commits/' + baseHead, coverage: cov,
    facts: {kind: 'commit', sha: baseHead, treeSha: baseTree, messageSummary: 'docs: remote commit under rate limit', repository: 'acme/d04-prio'},
  })
  // Real-shaped SourceReadResult with aggregate coverage stamped on observation (as sources/common.ts does).
  const ghReader = {
    async read() {
      const limited = ghMode === 'limited'
      const cov = limited ? limitedCov : {status: 'complete', truncated: false, invisible: [], deleted: [], drafts: [], gaps: []}
      return {
        schemaVersion: 1,
        observations: [mkObsForRead(cov)],
        coverage: cov,
        watermarkCandidate: {kind: 'github', repository: 'acme/d04-prio', ref: 'main', headSha: baseHead, treeSha: baseTree, cursor: null, observedAt: NOW, sourceDigest: 'c'.repeat(64)},
        canAdvanceWatermark: !limited,
        mappingFrozen: false,
        headSha: baseHead, treeSha: baseTree, baseSha: null,
        sourceDigest: limited ? 'd'.repeat(64) : 'e'.repeat(64),
        diagnostics: limited ? [{code: 'RATE_LIMITED', retryable: true, status: 429, resource: 'repos/acme/d04-prio/issues', message: 'simulated 429'}] : [],
      }
    },
  }
  // Rebuild service with github stub added on the SAME store and task/evidence ports.
  const {store, sess} = baseFixture
  const localSource = createLocalGitSource({workspacePath: baseFixture.workspacePath})
  const svc = createContinuityService({
    store, sessions: sess.sessions, projects: sess.ports.projects, repositories: sess.ports.repositories,
    approvedRoots: sess.ports.approvedRoots, workspacePath: baseFixture.workspacePath,
    local: localSource, github: ghReader,
    resolveTasks: async () => tasks,
    listEvidence: async () => liveEvidence.items,
    clock: () => NOW,
  }, {origin: ORIGIN})
  const preview = body => svc.preview(baseFixture.wctx('POST', '/api/v1/continuity/preview'), {...baseFixture.scope, ...body})
  const applyPreview = async (p, requestId) => svc.apply(baseFixture.wctx('POST', '/api/v1/continuity/apply'), {
    ...baseFixture.scope, previewId: p.previewId, sourceDigest: p.sourceDigest, expectedRevision: p.expectedRevision, requestId, decisions: [],
  })

  // 1. Historical journey reads GitHub during simulated HTTP 429 and applies partial snapshot (J03 pattern).
  const pvLimited = await preview({github: {includeLists: true}, local: false})
  assert.ok(pvLimited.gaps.includes('RATE_LIMITED'), 'active 429 preview proposal.gaps carries RATE_LIMITED: ' + JSON.stringify(pvLimited.gaps))
  const snapLimited = await applyPreview(pvLimited, 'd04-cov-429-apply-1')
  assert.equal(snapLimited.coverage.status, 'partial')
  assert.ok(snapLimited.coverage.gaps.includes('RATE_LIMITED'))

  // 2. Set current independent verifier PASS receipt for T_ALPHA c-a1 on current local git base commit.
  const evId = 'ev-d04-cov-alpha-pass'
  liveEvidence.items = [makeEvidence({
    evidenceId: evId, taskKey: tkA, criterionId: 'c-a1', sourceSha: baseHead, treeSha: baseTree,
    result: 'PASS', kind: 'RECEIPT', command: 'node --test alpha.test.mjs',
  })]

  // 3. Later journey runs local-only preview (github:false) on the SAME scope (J09 baseline pattern).
  const pvBase = await preview({github: false, local: {alias: 'ws-main', read: true}})
  t.diagnostic('local-only baseline proposal.gaps ' + JSON.stringify(pvBase.gaps))
  assert.ok(!pvBase.gaps.includes('RATE_LIMITED') && !pvBase.gaps.includes('COVERAGE_PARTIAL'),
    'carried historical 429 coverage must not pollute current local-only coverage/gaps: ' + JSON.stringify(pvBase.gaps))
  const snapBase = await applyPreview(pvBase, 'd04-cov-local-base-apply')
  assert.equal(snapBase.coverage.status, 'complete', 'Snapshot coverage complete for clean local-only read: ' + JSON.stringify(snapBase.coverage))
  assert.deepEqual(snapBase.coverage.gaps, [])
  const rowBase = snapBase.tasks.find(t => t.taskKey.taskId === 'T_ALPHA')
  t.diagnostic('local-only baseline T_ALPHA ' + JSON.stringify(rowBase))
  assert.equal(rowBase?.progress, 'VERIFIED', 'T_ALPHA must be VERIFIED on current PASS receipt, not degraded by historical 429')
  assert.equal(rowBase?.reconciliation, 'CURRENT', 'T_ALPHA reconciliation must be CURRENT')

  // 4. Unrelated doc-only commit preserves VERIFIED/CURRENT; related writeSet code commit marks STALE and retains evidenceIds.
  writeFileSync(join(baseFixture.r.dir, 'docs', 'guide.md'), '# guide unrelated update\n', 'utf8')
  git(baseFixture.r.dir, ['add', 'docs/guide.md'])
  git(baseFixture.r.dir, ['commit', '-m', 'docs: unrelated guide change'])
  const snapDoc = await applyPreview(await preview({github: false, local: {alias: 'ws-main', read: true}}), 'd04-cov-doc-apply')
  const rowDoc = snapDoc.tasks.find(t => t.taskKey.taskId === 'T_ALPHA')
  assert.equal(rowDoc?.progress, 'VERIFIED')
  assert.equal(rowDoc?.reconciliation, 'CURRENT')

  writeFileSync(join(baseFixture.r.dir, 'src', 'a.ts'), 'export const a = 2\n', 'utf8')
  git(baseFixture.r.dir, ['add', 'src/a.ts'])
  git(baseFixture.r.dir, ['commit', '-m', 'feat: touch alpha writeSet'])
  const snapCode = await applyPreview(await preview({github: false, local: {alias: 'ws-main', read: true}}), 'd04-cov-code-apply')
  const rowCode = snapCode.tasks.find(t => t.taskKey.taskId === 'T_ALPHA')
  assert.notEqual(rowCode?.progress, 'VERIFIED')
  assert.equal(rowCode?.reconciliation, 'STALE')
  assert.ok(rowCode?.evidenceIds.includes(evId), 'prior evidence id retained after relevant change')

  // 5. Safety invariant: a CURRENT active 429 GitHub read (with PASS receipt present) still reports partial
  //    coverage and still blocks VERIFIED/CURRENT — current source-read coverage gating is never weakened.
  ghMode = 'limited'
  // Move HEAD back is unnecessary; evidence is for base commit, local false means anchor from github recheck baseHead.
  const pvActive429 = await preview({github: {includeLists: true}, local: false})
  assert.ok(pvActive429.gaps.includes('RATE_LIMITED'), 'current active 429 source read must surface RATE_LIMITED in gaps')
  const snapActive429 = await applyPreview(pvActive429, 'd04-cov-active-429-apply')
  assert.equal(snapActive429.coverage.status, 'partial', 'current active 429 Snapshot coverage must remain partial')
  assert.ok(snapActive429.coverage.gaps.includes('RATE_LIMITED'))
  assert.ok(snapActive429.tasks.every(t => !(t.progress === 'VERIFIED' && t.reconciliation === 'CURRENT')),
    'active 429 read must not yield CURRENT VERIFIED tasks')
})

test('pure reconcileContinuity still honors observation-level coverage for bare callers that pass no coverage input', () => {
  const scope = {projectId: 'p-bare', versionId: 'v1', repoId: 'r-bare', ref: 'main'}
  const partialObs = makeObs({
    sourceKind: 'commit', stableId: 'github:commit:acme/x:' + 'a'.repeat(40), scope, sourceRevision: 'a'.repeat(40),
    coverage: {status: 'partial', truncated: true, invisible: [], deleted: [], drafts: [], gaps: ['PAGINATION_INCOMPLETE']},
    facts: {kind: 'commit', sha: 'a'.repeat(40), messageSummary: 'plain commit'},
  })
  const r = reconcileContinuity({
    scope,
    anchor: {baseSha: null, headSha: 'a'.repeat(40), treeSha: 'b'.repeat(40), observedAt: NOW, bindingRevision: 1, planDigest: 'c'.repeat(64), revision: 0},
    observations: [partialObs], tasks: [], taskIndex: [],
  })
  assert.equal(r.coverage.status, 'partial', 'bare reconcileContinuity without input.coverage still merges o.coverage')
  assert.ok(r.coverage.gaps.includes('PAGINATION_INCOMPLETE'))
})
