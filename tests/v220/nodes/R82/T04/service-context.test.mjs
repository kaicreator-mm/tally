import test from 'node:test'
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'

import {parseHandoff} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {createContinuityStore, scopeKeyOf} from '../../../../../apps/tally-host/src/continuity/store.ts'
import {sqlitePorts} from '../../../../../apps/tally-host/src/storage/index.ts'
import {createExchangeContextService} from '../../../../../apps/tally-host/src/continuity/exchange/context-service.ts'
import {
  makeSeededProject, makeFakeGithub, makeEvidence, seedContinuityEvidence, countTable,
  assertNoContextWrites, assertNoLocalPathsOrSecrets, sha40, sha256, REPO_SLUG,
} from './helpers.mjs'

const TASK_ID = 'T04'
function tkFor(projectId, versionId, taskId = TASK_ID, phase = 'implementation') {
  return {projectId, versionId, phase, taskId}
}

async function setupSvc(t, opts = {}) {
  const env = await makeSeededProject(t, {slug: opts.slug ?? REPO_SLUG, ref: opts.ref ?? 'main'})
  const sp = sqlitePorts(env.store)
  const fake = opts.fake ?? env.fake
  const svc = createExchangeContextService({
    store: env.store,
    projects: sp.projects,
    repositories: sp.repositories,
    ...(fake ? {githubTransport: fake.transport} : {}),
    ...(opts.ports ?? {}),
  }, {origin: env.origin, ...(opts.options ?? {})})
  const cs = createContinuityStore(env.store)
  return {...env, sp, fake, svc, cs}
}

const readBody = (scope, over = {}) => ({projectId: scope.projectId, versionId: scope.versionId, ...over})

test('non-main branch manual pushed commit: GitHub GET-only readback generates R8.1 handoff + previewable context, no Snapshot/dispatch/worktree change', async t => {
  const {store, owner, scope, fake, svc, cs, repo, origin} = await setupSvc(t, {ref: 'task/t04-non-main'})
  const c1 = fake.addCommit('c1-base', {branch: 'task/t04-non-main', message: 'feat: 非 main 分支基础', files: [{path: 'src/base.ts', status: 'modified'}]})
  const c2 = fake.addCommit('c2-head', {branch: 'task/t04-non-main', message: 'feat: 非 main 分支第二次提交', files: [{path: 'src/feature.ts', status: 'added', additions: 12, deletions: 0}]})
  const taskKey = tkFor(scope.projectId, scope.versionId)
  const goalText = '实现非 main 分支的交接目标（仅来自受信任务解析）'
  const svcWithTask = createExchangeContextService({
    store, projects: sqlitePorts(store).projects, repositories: sqlitePorts(store).repositories,
    githubTransport: fake.transport,
    resolveTasks: async () => [{taskKey, title: 'T04 非 main 任务', goal: goalText, writeSet: ['src/feature.ts', 'src/extra.ts'], criteria: [{id: 'verify:unit', text: '单元测试通过'}], rev: 4}],
  }, {origin})

  const beforeHead = repo.head(), beforeStatus = repo.status()
  const snapCountBefore = countTable(store, 'continuity_snapshots')
  const scopeStateBefore = cs.getScopeState(scopeKeyOf(scope))?.revision ?? 0

  const body = {projectId: scope.projectId, versionId: scope.versionId, repoId: 'r1', ref: 'task/t04-non-main', taskKey, requestId: 'req-non-main-1'}
  const out = await svcWithTask.preview(owner.ctx('POST'), body)

  assert.equal(out.replayed, false)
  assert.ok(out.previewId && out.handoffId && out.exportId === out.previewId)
  assert.equal(out.commitSha, c2.sha)
  assert.equal(out.commit, c2.sha)
  assert.equal(out.treeSha, c2.treeSha)
  assert.equal(out.tree, c2.treeSha)
  assert.equal(out.remoteHeadSha, c2.sha)
  assert.equal(out.historyMode, false)
  assert.equal(out.mode, 'latest')
  assert.equal(out.source, 'manual')
  assert.equal(out.scope.ref, 'task/t04-non-main')
  assert.equal(out.scope.repoId, 'r1')
  assert.equal(out.scope.actor, owner.accountId, 'scope.actor injected by Host from session/actor, never body')
  assert.deepEqual(out.taskKey, taskKey)

  // R8.1 Handoff contract and storage port interop.
  assert.equal(parseHandoff(out.handoff).ok, true, JSON.stringify(parseHandoff(out.handoff)))
  assert.equal(out.handoff.baseSha, c2.sha)
  assert.equal(out.package.baseline.status, 'CURRENT')
  assert.ok(out.handoff.goal.includes(goalText))
  assert.deepEqual(out.handoff.writeSet, ['src/extra.ts', 'src/feature.ts'], 'writeSet comes from trusted task spec, sorted')
  const storedByR81 = cs.handoffs.getById(out.handoffId)
  assert.ok(storedByR81, 'handoff persisted in formal continuity_handoffs table via R8.1 storage shape')
  assert.equal(storedByR81.handoff.handoffId, out.handoffId)
  assert.equal(storedByR81.owner, owner.accountId)
  assert.equal(countTable(store, 'continuity_handoffs'), 1)
  assert.equal(countTable(store, 'exchange_context_previews'), 1)

  // Previewable context reflects actual GitHub commit changes.
  assert.equal(out.context.pinnedCommit.sha, c2.sha)
  assert.equal(out.context.pinnedCommit.treeSha, c2.treeSha)
  assert.ok(out.context.changes.files.some(f => f.path === 'src/feature.ts'))
  assert.ok(!out.context.changes.files.some(f => f.path === 'src/base.ts'), 'parent commit file diff not mixed into this commit')
  assert.equal(out.context.changes.filesTruncated, false)
  assert.ok(out.sizeBytes > 0)
  assert.ok(out.summary && out.summary.sizeBytes === out.sizeBytes)
  assert.equal(out.delivery.sent, false)
  assert.equal(out.delivery.uploaded, false)
  assert.equal(out.delivery.pushed, false)
  assert.equal(out.delivery.dispatched, false)

  // All GitHub calls were GET under the correct repository.
  assert.ok(out.githubGets.length > 0)
  assert.ok(out.githubGets.every(g => g.method === 'GET' && g.path.startsWith('/repos/' + REPO_SLUG + '/')))
  assert.ok(out.githubGets.some(g => g.path.includes('/git/ref/')))
  assert.ok(out.githubGets.some(g => g.path.includes('/commits/')))
  assert.ok(out.githubGets.some(g => g.path.includes('/git/trees/')))
  assert.equal(fake.nonGetCalls().length, 0)

  // Snapshot / decisions / worktree untouched.
  assert.equal(countTable(store, 'continuity_snapshots'), snapCountBefore)
  assert.equal(cs.getScopeState(scopeKeyOf(scope))?.revision ?? 0, scopeStateBefore)
  assert.equal(repo.head(), beforeHead)
  assert.equal(repo.status(), beforeStatus)
  assertNoLocalPathsOrSecrets(JSON.stringify(out))
  assert.ok(!out.contextMarkdown.includes('RAW_PATCH'), 'context markdown contains no raw patch blobs')
})

test('push receipt handling: success verified on GitHub, failed/unpushed/wrong-branch/tree-mismatch receipts refused with zero writes', async t => {
  const {store, owner, scope, fake, svc} = await setupSvc(t)
  const pushed = fake.addCommit('pushed-a', {branch: 'main', message: 'pushed A'})
  const otherBranch = fake.addCommit('other-branch-only', {branch: 'task/other-branch', parentSha: null, message: 'only on other branch'})
  // Keep main head at `pushed` (other-branch commit used explicit branch so main ref stayed pushed.sha? addCommit updates named branch only).
  fake.setRef('main', pushed.sha)
  const unpushedLocalSha = sha40('local-unpushed-commit'), unpushedLocalTree = sha40('local-unpushed-tree')

  // Valid push receipt on current main head.
  const ok = await svc.prepare(owner.ctx('POST'), readBody(scope, {
    ref: 'main', source: 'push-receipt', requestId: 'req-pr-ok',
    pushReceipt: {commitSha: pushed.sha, treeSha: pushed.treeSha, ref: 'main', repository: REPO_SLUG, status: 'SUCCESS', ok: true},
  }))
  assert.equal(ok.source, 'push-receipt')
  assert.equal(ok.commitSha, pushed.sha)
  assert.equal(ok.treeSha, pushed.treeSha)

  // 1) Explicit failed push receipt -> refused.
  await assert.rejects(() => svc.preview(owner.ctx('POST'), readBody(scope, {
    ref: 'main', requestId: 'req-pr-failed',
    pushReceipt: {commitSha: unpushedLocalSha, treeSha: unpushedLocalTree, status: 'FAILED', ok: false},
  })), e => e.status >= 400 && e.status < 500 && (e.reason === 'PUSH_RECEIPT_FAILED' || e.code === 'CONFLICT'))
  assert.equal(countTable(store, 'exchange_context_previews'), 1)
  assert.equal(countTable(store, 'continuity_handoffs'), 1)

  // 2) Receipt claims SUCCESS but commit is not on GitHub at all (unpushed local commit) -> refused.
  await assert.rejects(() => svc.preview(owner.ctx('POST'), readBody(scope, {
    ref: 'main', requestId: 'req-pr-ghost',
    pushReceipt: {commitSha: unpushedLocalSha, treeSha: unpushedLocalTree, status: 'SUCCESS', ok: true},
  })), e => e.status >= 400 && e.status < 500)
  assert.equal(countTable(store, 'exchange_context_previews'), 1)
  assert.equal(countTable(store, 'continuity_handoffs'), 1)

  // 3) Commit exists on GitHub on another branch but NOT on requested ref -> refused.
  await assert.rejects(() => svc.preview(owner.ctx('POST'), readBody(scope, {
    ref: 'main', requestId: 'req-pr-wrongref', pushReceipt: {commitSha: otherBranch.sha, status: 'SUCCESS'},
  })), e => e.status >= 400 && e.status < 500 && e.reason === 'COMMIT_NOT_ON_REMOTE_REF')
  assert.equal(countTable(store, 'exchange_context_previews'), 1)

  // 4) Receipt treeSha contradicts GitHub commit tree -> refused.
  await assert.rejects(() => svc.preview(owner.ctx('POST'), readBody(scope, {
    ref: 'main', requestId: 'req-pr-badtree', pushReceipt: {commitSha: pushed.sha, treeSha: sha40('wrong-tree'), status: 'SUCCESS'},
  })), e => e.status >= 400 && e.status < 500)
  assert.equal(countTable(store, 'exchange_context_previews'), 1)

  // 5) Receipt ref or repository mismatches -> refused before cross-repo network.
  const callsBefore = fake.calls.length
  await assert.rejects(() => svc.preview(owner.ctx('POST'), readBody(scope, {
    ref: 'main', requestId: 'req-pr-ref-mis', pushReceipt: {commitSha: pushed.sha, ref: 'task/another', status: 'SUCCESS'},
  })), e => e.status === 409 || e.status === 422)
  await assert.rejects(() => svc.preview(owner.ctx('POST'), readBody(scope, {
    ref: 'main', requestId: 'req-pr-repo-mis', pushReceipt: {commitSha: pushed.sha, repository: 'evil/other', status: 'SUCCESS'},
  })), e => e.status === 409 || e.status === 422)
  assert.ok(!fake.calls.slice(callsBefore).some(c => c.path.includes('/repos/evil/other')))
  assert.equal(countTable(store, 'exchange_context_previews'), 1)
  assert.equal(countTable(store, 'continuity_handoffs'), 1)
})

test('only evidenced changes and tests: local uncommitted files, unpushed commits, CLAIMs and foreign-task evidence excluded', async t => {
  const {store, owner, scope, fake, svc, repo} = await setupSvc(t)
  const c1 = fake.addCommit('remote-c1', {branch: 'main', message: 'pushed verified commit', files: [{path: 'src/pushed.ts', status: 'added'}]})
  fake.setRef('main', c1.sha)

  // Real local unpushed commit and dirty uncommitted file in local worktree (never pushed to fake GitHub).
  writeFileSync(repo.dir + '/src-unpushed.ts', 'export const localOnly = 1\n')
  repo.git(['add', 'src-unpushed.ts'])
  repo.git(['commit', '-m', 'LOCAL ONLY UNPUSHED COMMIT'])
  const localOnlySha = repo.head()
  writeFileSync(repo.dir + '/UNCOMMITTED_LOCAL_ONLY_SECRET.txt', 'secret dirty worktree content')

  const taskKey = tkFor(scope.projectId, scope.versionId)
  const otherTk = tkFor(scope.projectId, scope.versionId, 'OTHER-TASK')

  // Seed evidence into formal R8.1 continuity_evidence table (default reader finds it without injected port).
  seedContinuityEvidence(store, scope, makeEvidence(taskKey, {evidenceId: 'ev-receipt-on-c1', sourceSha: c1.sha, treeSha: c1.treeSha, result: 'PASS', kind: 'RECEIPT'}))
  seedContinuityEvidence(store, scope, makeEvidence(taskKey, {evidenceId: 'ev-receipt-fail-c1', sourceSha: c1.sha, treeSha: c1.treeSha, result: 'FAIL', kind: 'RECEIPT', command: 'verify:e2e'}))
  seedContinuityEvidence(store, scope, makeEvidence(taskKey, {evidenceId: 'ev-local-unpushed', sourceSha: localOnlySha, treeSha: sha40('local-only-tree'), result: 'PASS', kind: 'RECEIPT'}))
  seedContinuityEvidence(store, scope, makeEvidence(taskKey, {evidenceId: 'ev-claim-only', sourceSha: c1.sha, treeSha: c1.treeSha, result: 'PASS', kind: 'CLAIM'}))
  seedContinuityEvidence(store, scope, makeEvidence(otherTk, {evidenceId: 'ev-other-task', sourceSha: c1.sha, treeSha: c1.treeSha, result: 'PASS', kind: 'RECEIPT'}))

  const out = await svc.preview(owner.ctx('POST'), {
    projectId: scope.projectId, versionId: scope.versionId, ref: 'main',
    taskKey, requestId: 'req-evidence-filter',
  })
  assert.equal(out.commitSha, c1.sha)

  // Context verified test summary counts only the two RECEIPT records on exact commit+tree.
  assert.equal(out.context.tests.verifiedReceiptCount, 2)
  assert.equal(out.context.tests.passCount, 1)
  assert.equal(out.context.tests.failCount, 1)
  const ids = out.context.tests.results.map(r => r.evidenceId).sort()
  assert.deepEqual(ids, ['ev-receipt-fail-c1', 'ev-receipt-on-c1'])
  assert.ok(out.context.tests.unpushedOrOtherCommitExcluded >= 1)
  assert.ok(out.context.tests.claimsExcluded >= 1)
  assert.equal(out.context.localUncommittedExcluded, true)
  assert.equal(out.context.localUnpushedExcluded, true)

  // R8.1 handoff package evidenceSummary also contains ONLY verified commit evidence.
  const summaryIds = out.package.renderContext.evidenceSummary.map(e => e.evidenceId).sort()
  assert.deepEqual(summaryIds, ['ev-receipt-fail-c1', 'ev-receipt-on-c1'])

  // Local unpushed commit sha and dirty filename never appear in context changes or prompts.
  assert.ok(!JSON.stringify(out.context.changes).includes(localOnlySha))
  assert.ok(!out.context.changes.files.some(f => f.path.includes('UNCOMMITTED_LOCAL_ONLY_SECRET') || f.path.includes('src-unpushed')))
  assert.ok(!JSON.stringify(out.package).includes('UNCOMMITTED_LOCAL_ONLY_SECRET'))
  assert.ok(!JSON.stringify(out.context).includes('UNCOMMITTED_LOCAL_ONLY_SECRET'))

  // Remote-only changes listed from GitHub commit (src/pushed.ts), not local-only files.
  assert.ok(out.context.changes.files.some(f => f.path === 'src/pushed.ts'))
})

test('cross-repository, wrong repoId, cross-project and stranger refusals never touch other repos or Store', async t => {
  const {store, owner, scope, fake, svc} = await setupSvc(t)
  const c1 = fake.addCommit('main-c1', {branch: 'main'})
  const strangerCtx = {request: {method: 'POST', path: '/api/v1/continuity/exchange/context-preview', origin: svc ? undefined : undefined}, actor: 'acct-stranger'}
  strangerCtx.request.origin = owner.ctx('POST').request.origin

  // Cross repo via repoId (bound repoId is r1).
  await assert.rejects(() => svc.preview(owner.ctx('POST'), {projectId: scope.projectId, versionId: scope.versionId, repoId: 'r-other', ref: 'main', commit: c1.sha, requestId: 'x-repo-1'}),
    e => e.status === 409 || e.status === 422 || e.status === 403)
  // Cross repo via explicit repository slug mismatch.
  fake.clearCalls()
  await assert.rejects(() => svc.preview(owner.ctx('POST'), {projectId: scope.projectId, versionId: scope.versionId, repository: 'evil/other', ref: 'main', commit: c1.sha, requestId: 'x-repo-2'}),
    e => (e.status === 409 || e.status === 422 || e.status === 403) && (e.reason === 'REPOSITORY_OUT_OF_SCOPE' || e.code === 'OUT_OF_SCOPE'))
  assert.ok(!fake.calls.some(c => c.path.includes('evil')), 'never queries an unbound repository slug')
  assert.equal(countTable(store, 'exchange_context_previews'), 0)

  // Cross repo via repositorySlug from different binding (second repo seeded with a different slug than binding repo? r1 has acme/widgets).
  // Stranger with no project grant -> 404 and zero writes.
  await assert.rejects(() => svc.preview(strangerCtx, {projectId: scope.projectId, versionId: scope.versionId, ref: 'main', commit: c1.sha, requestId: 'x-stranger'}),
    e => e.status === 404)
  assert.equal(countTable(store, 'exchange_context_previews'), 0)
  assert.equal(countTable(store, 'continuity_handoffs'), 0)

  // Version from another project -> 422 VERSION_UNKNOWN, zero GitHub calls for bogus target.
  fake.clearCalls()
  await assert.rejects(() => svc.preview(owner.ctx('POST'), {projectId: scope.projectId, versionId: 'v-does-not-exist', ref: 'main', commit: c1.sha, requestId: 'x-ver'}),
    e => e.status === 422)
  assert.equal(fake.calls.length, 0)
})

test('retry and idempotency: transient fault auto-retried; persistent failure zero Store writes and same requestId retry succeeds; conflict on changed body', async t => {
  const {store, owner, scope, fake, svc} = await setupSvc(t)
  const c1 = fake.addCommit('r1', {branch: 'main'})
  const c2 = fake.addCommit('r2', {branch: 'main', parentSha: c1.sha})
  const baseBody = {projectId: scope.projectId, versionId: scope.versionId, ref: 'main', requestId: 'req-retry-idem-1'}

  // Persistent failure first: all GET head attempts 503 -> retryable refusal, zero Store write revision change.
  fake.failNext('/git/ref/', 10, 503)
  const revBefore = store.snapshot().revision
  await assert.rejects(() => svc.preview(owner.ctx('POST'), baseBody), e => e.retryable === true || e.status === 503)
  assert.equal(store.snapshot().revision, revBefore, 'failed preview must not run Store write transaction')
  assert.equal(countTable(store, 'exchange_context_previews'), 0)
  assert.equal(countTable(store, 'continuity_handoffs'), 0)

  // Retry after recovery with the SAME requestId and body succeeds (no poisoned request record).
  fake.clearFaults()
  const afterRecover = await svc.preview(owner.ctx('POST'), baseBody)
  assert.equal(afterRecover.commitSha, c2.sha)
  assert.equal(countTable(store, 'exchange_context_previews'), 1)
  assert.equal(countTable(store, 'continuity_handoffs'), 1)

  // Same requestId + same body -> idempotent replay, no new rows.
  const replay = await svc.preview(owner.ctx('POST'), baseBody)
  assert.equal(replay.replayed, true)
  assert.equal(replay.previewId, afterRecover.previewId)
  assert.equal(replay.handoffId, afterRecover.handoffId)
  assert.equal(countTable(store, 'exchange_context_previews'), 1)
  assert.equal(countTable(store, 'continuity_handoffs'), 1)

  // Same requestId + different body (e.g. explicit commit C1) -> 409 conflict, zero extra rows.
  await assert.rejects(() => svc.preview(owner.ctx('POST'), {...baseBody, commit: c1.sha}),
    e => e.status === 409 && (e.code === 'CONFLICT' || e.reason === 'REQUEST_CONFLICT'))
  assert.equal(countTable(store, 'exchange_context_previews'), 1)
  assert.equal(countTable(store, 'continuity_handoffs'), 1)

  // Fresh requestId with single transient 503 auto-retried by reader and succeeds.
  fake.failNext('/git/ref/', 1, 503)
  const retried = await svc.preview(owner.ctx('POST'), {...baseBody, requestId: 'req-retry-auto-2'})
  assert.equal(retried.commitSha, c2.sha)
  assert.ok(fake.calls.filter(c => c.path.includes('/git/ref/')).length >= 2)
})

test('history mode and drift after preview: default refuses drifted export and pre-send send; explicit history mode marked and verified on ref', async t => {
  const {store, owner, scope, fake, svc} = await setupSvc(t, {ref: 'task/drift'})
  const ref = 'task/drift'
  const c1 = fake.addCommit('drift-c1', {branch: ref, message: 'first'})
  const t1 = c1.treeSha

  // Preview pinned to C1 while head is C1.
  const p1 = await svc.preview(owner.ctx('POST'), {projectId: scope.projectId, versionId: scope.versionId, ref, commit: c1.sha, requestId: 'req-drift-p1'})
  assert.equal(p1.commitSha, c1.sha)
  assert.equal(p1.treeSha, t1)

  // Remote branch moves to C2 after preview.
  const c2 = fake.addCommit('drift-c2', {branch: ref, parentSha: c1.sha, message: 'second'})

  // Default read/export refuses to export drifted result.
  await assert.rejects(() => svc.getPreview(owner.ctx('GET'), {projectId: scope.projectId, versionId: scope.versionId, previewId: p1.previewId}),
    e => e.status === 409 && e.code === 'STALE')
  await assert.rejects(() => svc.exportPreview(owner.ctx('GET'), {projectId: scope.projectId, versionId: scope.versionId, exportId: p1.previewId}),
    e => e.status === 409 && e.code === 'STALE')

  // Pre-send re-verification performs fresh GETs and refuses drift in default mode.
  fake.clearCalls()
  await assert.rejects(() => svc.verifyBeforeSend(owner.ctx('POST'), {projectId: scope.projectId, versionId: scope.versionId, previewId: p1.previewId}),
    e => e.status === 409 && e.code === 'STALE' && (e.reason === 'HEAD_MOVED' || e.reason !== undefined))
  assert.ok(fake.calls.some(c => c.path.includes('/git/ref/') && c.path.includes('task/')), 'verifyBeforeSend re-read GitHub ref head live')
  assert.ok(fake.nonGetCalls().length === 0)

  // Fresh generation picks up new head C2.
  const p2 = await svc.preview(owner.ctx('POST'), {projectId: scope.projectId, versionId: scope.versionId, ref, requestId: 'req-drift-p2'})
  assert.equal(p2.commitSha, c2.sha)
  assert.equal(p2.commitSha === c1.sha, false)

  // Selecting C1 without historyMode after head moved refuses by default (no silent historical export).
  await assert.rejects(() => svc.preview(owner.ctx('POST'), {projectId: scope.projectId, versionId: scope.versionId, ref, commit: c1.sha, requestId: 'req-drift-old-no-hist'}),
    e => e.status === 409 || e.code === 'STALE')

  // Explicit history mode pins C1 and marks it prominently everywhere.
  const hp = await svc.preview(owner.ctx('POST'), {projectId: scope.projectId, versionId: scope.versionId, ref, commit: c1.sha, historyMode: true, requestId: 'req-hist-1'})
  assert.equal(hp.historyMode, true)
  assert.equal(hp.mode, 'history')
  assert.equal(hp.commitSha, c1.sha)
  assert.equal(hp.treeSha, t1)
  assert.equal(hp.headDrifted ?? hp.context.headDrifted, true)
  assert.match(hp.banner, /历史提交/)
  assert.ok(hp.banner.includes(c1.sha) && hp.banner.includes(c2.sha))
  assert.ok(hp.package.executePrompt.includes(hp.banner))
  assert.ok(hp.package.contextMarkdown.includes('HISTORICAL_COMMIT_PINNED') || hp.package.contextMarkdown.includes(hp.banner))
  assert.ok(hp.handoff.gaps.includes('HISTORICAL_COMMIT_PINNED'))

  // Pre-send on explicit history mode succeeds while C1 remains reachable on ref (branch moving to C2 is expected).
  const vh = await svc.verifyBeforeSend(owner.ctx('POST'), {projectId: scope.projectId, versionId: scope.versionId, previewId: hp.previewId})
  assert.equal(vh.ok, true)
  assert.equal(vh.verified, true)
  assert.equal(vh.commitSha, c1.sha)
  assert.equal(vh.treeSha, t1)
  assert.equal(vh.remoteHeadSha, c2.sha)
  assert.equal(vh.historyMode, true)
  assert.equal(vh.delivery.sent, false)
  assert.ok(vh.githubGets.every(g => g.method === 'GET'))

  // Branch force-reset to an unrelated commit where C1 is no longer reachable on ref -> even history pre-send refuses.
  const unrelated = fake.addCommit('unrelated-root', {branch: null, parentSha: null, message: 'unrelated root'})
  fake.setRef(ref, unrelated.sha)
  await assert.rejects(() => svc.verifyBeforeSend(owner.ctx('POST'), {projectId: scope.projectId, versionId: scope.versionId, previewId: hp.previewId}),
    e => e.status === 409 || e.status === 422)

  // Remote commit deleted after preview -> both read/export and pre-send refuse (never export without GitHub proof).
  fake.removeCommit(c2.sha)
  await assert.rejects(() => svc.verifyBeforeSend(owner.ctx('POST'), {projectId: scope.projectId, versionId: scope.versionId, previewId: p2.previewId}),
    e => e.status >= 400 && e.status < 500)
  await assert.rejects(() => svc.getPreview(owner.ctx('GET'), {projectId: scope.projectId, versionId: scope.versionId, previewId: p2.previewId}),
    e => e.status >= 400 && e.status < 500)
  assert.equal(countTable(store, 'continuity_snapshots'), 0)
})

test('cancel: pre-aborted and mid-GitHub-read abort reject CANCELLED with zero Store write transactions or handoff rows', async t => {
  const {store, owner, scope, fake, svc} = await setupSvc(t)
  const c1 = fake.addCommit('cancel-c1', {branch: 'main'})

  const ac1 = new AbortController()
  ac1.abort()
  await assertNoContextWrites(store, async () => {
    await assert.rejects(() => svc.preview(owner.ctx('POST'), {projectId: scope.projectId, versionId: scope.versionId, ref: 'main', commit: c1.sha, requestId: 'req-cancel-1'}, {signal: ac1.signal}),
      e => e.code === 'CANCELLED')
  })

  // Abort fires during first GitHub GET -> pre-commit cancel must still produce zero Store writes.
  const ac2 = new AbortController()
  fake.state.hooks.push(() => { ac2.abort() })
  try {
    await assertNoContextWrites(store, async () => {
      await assert.rejects(() => svc.preview(owner.ctx('POST'), {projectId: scope.projectId, versionId: scope.versionId, ref: 'main', commit: c1.sha, requestId: 'req-cancel-2'}, {signal: ac2.signal}),
        e => e.code === 'CANCELLED')
    })
  } finally {
    fake.state.hooks.length = 0
  }
})
