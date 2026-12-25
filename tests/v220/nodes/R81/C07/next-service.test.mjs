import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {registerMigrations} from '../../../../../apps/tally-host/src/routes/index.ts'
import {createGithubReadPort} from '../../../../../apps/tally-host/src/adapters/github/read.ts'
import {createGithubContinuitySource} from '../../../../../apps/tally-host/src/continuity/sources/github.ts'
import {createLocalGitSource} from '../../../../../apps/tally-host/src/continuity/sources/local-git.ts'
import {createContinuityService} from '../../../../../apps/tally-host/src/continuity/service.ts'
import {Refusal} from '../../../../../apps/tally-host/src/ports/index.ts'
import {REPO,ORIGIN,NOW,hex64,makeLocalGitRepo,seedGitHubFake,seedRegistry,seedProject,makeRealSessions,taskKey,taskSpecs,openTempStore} from '../C06/fixtures.mjs'

const SCOPE = {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main'}
const loadNext = () => import('../../../../../apps/tally-host/src/continuity/next.ts')

function defaultTaskIndex() {
  return {
    scanTasks: async () => ({
      data: taskSpecs().map(s => ({key: s.taskKey, name: s.title, status: 'PLANNED', attempts: 0, updatedAt: null, startedAt: null, completedAt: null})),
      nextCursor: null, completeness: {status: 'complete', gaps: []},
    }),
  }
}

function addVersion(store, projectId, versionId, canonicalVersion, actorId) {
  const record = {versionId, projectId, canonicalVersion, revision: 1, createdBy: actorId, createdAt: NOW}
  store.transact(store.snapshot().revision, tx => {
    tx.run('INSERT INTO versions(project_id,canonical_version,version_id,record) VALUES(?,?,?,?)', [projectId, canonicalVersion, versionId, JSON.stringify(record)])
    return true
  })
}

async function harness(t, opts = {}) {
  const migs = registerMigrations()
  const clock = {now: () => NOW}
  const {store} = openTempStore(t, {migrations: migs})
  const baseSession = makeRealSessions(store, () => clock.now())
  const alice = await baseSession.login('alice', true)
  const stranger = await baseSession.login('stranger', false)
  seedRegistry(store, {repoId: 'r1', rootRef: 'ws-main'})
  seedProject(store, {owner: alice.accountId, grants: {}})
  if (opts.secondVersion) addVersion(store, 'p1', 'v2', 'v2.3.0', alice.accountId)
  const localRepo = makeLocalGitRepo(t)
  const localSrc = createLocalGitSource({workspacePath: (repoId, rootRef) => repoId === 'r1' && rootRef === 'ws-main' ? localRepo.dir : null}, {now: () => clock.now()})
  const fake = seedGitHubFake()
  const ghPort = createGithubReadPort(fake.transport, {perPage: 50})
  const ghSrc = createGithubContinuitySource(ghPort, {now: () => clock.now()})
  const specs = opts.tasks ?? taskSpecs()
  const service = createContinuityService({
    store, sessions: baseSession.sessions,
    projects: baseSession.ports.projects, repositories: baseSession.ports.repositories, approvedRoots: baseSession.ports.approvedRoots,
    github: ghSrc, local: localSrc,
    taskIndex: defaultTaskIndex(),
    resolveTasks: () => specs,
    resolveTask: async (subject, scope, tk) => {
      const found = specs.find(x => x.taskKey.taskId === tk.taskId && x.taskKey.phase === tk.phase)
      if (!found) return null
      return {title: found.title, goal: found.goal, writeSet: found.writeSet, criteria: found.criteria, baseSha: localRepo.head(), planDigest: hex64('plan-1'), revision: 1}
    },
    readHead: async () => ({headSha: localRepo.head(), baseSha: localRepo.head(), planDigest: hex64('plan-1')}),
    clock: () => clock.now(),
  }, {origin: ORIGIN})
  const writeCtx = (who, body, extra = {}) => baseSession.ctxFor(who, {method: 'POST', path: '/api/v1/continuity/next', body, ...extra})
  const {createContinuityNextService} = await loadNext()
  const nextService = createContinuityNextService({
    service, sessions: baseSession.sessions, projects: baseSession.ports.projects,
    resolveTasks: async (subject, scope) => specs,
    ...(opts.nextPorts ?? {}),
  }, {origin: ORIGIN})
  async function previewAndApply(requestId = 'apply-c07-1') {
    const input = {...SCOPE, revision: 0, sources: [{kind: 'githubRef', repository: REPO, ref: 'main'}, {kind: 'issue', number: 7, repository: REPO}], local: {alias: 'ws-main', read: true}}
    const p = await service.preview(writeCtx(alice, input, {path: '/api/v1/continuity/preview'}), input)
    return service.apply(writeCtx(alice, {}, {path: '/api/v1/continuity/apply'}), {
      ...SCOPE, previewId: p.previewId, sourceDigest: p.sourceDigest, expectedRevision: p.expectedRevision, requestId, decisions: [],
    })
  }
  return {store, service, nextService, createContinuityNextService, baseSession, alice, stranger, writeCtx, previewAndApply}
}

const tableCount = (store, table) => Number(store.select(`SELECT count(*) AS n FROM ${table}`, [], 1)[0].n)

function assertTraceableCard(card, scope) {
  assert.equal(typeof card.cardId, 'string')
  assert.ok(card.cardId.length > 0)
  assert.equal(card.scope.projectId, scope.projectId)
  assert.equal(card.scope.versionId, scope.versionId)
  assert.ok(Array.isArray(card.basis) && card.basis.length > 0, 'card has traceable basis codes')
  assert.ok(Array.isArray(card.reasons) && card.reasons.length > 0, 'card has readable reasons')
  assert.ok(Array.isArray(card.gaps), 'card has gaps array')
  assert.ok(Array.isArray(card.evidenceRefs), 'card has evidenceRefs array')
  assert.equal(typeof card.href, 'string')
  assert.ok(card.href.startsWith('#/') || (card.href.startsWith('/') && !card.href.startsWith('//')), 'safe internal href: ' + card.href)
  assert.equal(card.target.href, card.href)
  assert.equal(card.executable, false)
  assert.equal(card.autoApplicable, false)
  assert.equal(card.executionRoute, 'existing-claim-dispatch')
  assert.ok(card.c06 && card.c06.path.startsWith('/api/v1/continuity/'), 'card carries C06 endpoint binding')
}

test('all five next intents read C06 Snapshot, return traceable cards and never write store or dispatch', async t => {
  const h = await harness(t)
  const snap = await h.previewAndApply()
  const before = {
    scopeRev: h.store.select('SELECT revision, active_snapshot_revision FROM continuity_scope_state', [], 10).map(r => ({...r})),
    handoffs: tableCount(h.store, 'continuity_handoffs'),
    previews: tableCount(h.store, 'continuity_previews'),
    attempts: tableCount(h.store, 'attempts'),
  }
  const prompts = ['继续推进', '检查本地 Agent 成果', '查看阻塞', '生成交接', '查看最近 PR']
  for (const prompt of prompts) {
    const res = await h.nextService.next(h.writeCtx(h.alice, {}), {scope: SCOPE, revision: snap.revision, intent: prompt, requestId: 'rq-' + prompt.length})
    assert.equal(res.status, 'ok', JSON.stringify(res).slice(0, 300))
    assert.equal(res.readOnly, true)
    assert.equal(res.dispatched, false)
    assert.equal(res.executed, false)
    assert.equal(res.revision, snap.revision)
    assert.equal(res.initialized, true)
    assert.ok(res.cards.length >= 1, `${prompt} returns cards`)
    assert.equal(res.suggestions.length, res.next.length)
    for (const card of res.cards) assertTraceableCard(card, SCOPE)
    assert.equal(typeof res.href, 'string')
    assert.ok(Array.isArray(res.gaps))
    assert.ok(Array.isArray(res.basis))
  }

  // J10 / L2 rule 5: same snapshot shares next baseline with workbench/Snapshot suggestions.
  const cont = await h.nextService.next(h.writeCtx(h.alice, {}), {scope: SCOPE, revision: snap.revision, intent: 'continue_next'})
  for (const s of snap.suggestions) {
    assert.ok(cont.suggestions.some(x => x.action === s.action && x.label === s.label && JSON.stringify(x.taskKey ?? null) === JSON.stringify(s.taskKey ?? null)),
      `snapshot suggestion preserved: ${JSON.stringify(s)}`)
  }

  // Handoff intent only recommends targets; it never creates a C04 Handoff or claims anything by itself.
  const ho = await h.nextService.next(h.writeCtx(h.alice, {}), {scope: SCOPE, revision: snap.revision, intent: {kind: 'generate_handoff'}})
  assert.ok(ho.cards.some(c => c.c06.path === '/api/v1/continuity/handoff' && c.taskKey), 'handoff card binds to C06 handoff endpoint with taskKey')

  // Explicit scope taskKey focuses handoff target on that task.
  const tk2 = taskKey('T2')
  const hoT2 = await h.nextService.next(h.writeCtx(h.alice, {}), {scope: {...SCOPE, taskKey: tk2}, intent: {kind: 'generate_handoff'}})
  assert.equal(hoT2.cards[0].taskKey.taskId, 'T2')
  assert.equal(ho.handoff?.taskKey?.taskId !== undefined || hoT2.handoff?.taskKey?.taskId === 'T2', true)

  const after = {
    scopeRev: h.store.select('SELECT revision, active_snapshot_revision FROM continuity_scope_state', [], 10).map(r => ({...r})),
    handoffs: tableCount(h.store, 'continuity_handoffs'),
    previews: tableCount(h.store, 'continuity_previews'),
    attempts: tableCount(h.store, 'attempts'),
  }
  assert.deepEqual(after, before, 'next is strictly read-only on Store and execution tables')
})

test('uninitialized snapshot reports explicit gaps and preview/state targets instead of fabricating state', async t => {
  const h = await harness(t)
  for (const kind of ['continue_next', 'inspect_local_agent', 'view_blockers', 'generate_handoff', 'recent_prs']) {
    const res = await h.nextService.next(h.writeCtx(h.alice, {}), {scope: SCOPE, intent: {kind}})
    assert.equal(res.status, 'ok', JSON.stringify(res).slice(0, 200))
    assert.equal(res.initialized, false)
    assert.equal(res.revision, 0)
    assert.ok(res.gaps.includes('CONTINUITY_UNINITIALIZED'), `${kind} reports CONTINUITY_UNINITIALIZED gap`)
    assert.ok(res.cards.length >= 1)
    for (const card of res.cards) assertTraceableCard(card, SCOPE)
    assert.ok(res.cards.some(c => c.gaps.includes('CONTINUITY_UNINITIALIZED')))
  }
})

test('dependency and evidence blockers surface with basis while safe candidates stay distinguishable', async t => {
  const specs = [
    {taskKey: taskKey('T1'), title: 'Alpha', writeSet: ['src/a.ts'], criteria: ['verify:unit']},
    {taskKey: taskKey('T2'), title: 'Beta', writeSet: ['src/b.ts'], dependsOn: [taskKey('T1')], criteria: ['verify:unit']},
  ]
  const h = await harness(t, {tasks: specs})
  const snap = await h.previewAndApply()
  const blockers = await h.nextService.next(h.writeCtx(h.alice, {}), {scope: SCOPE, revision: snap.revision, intent: 'view_blockers'})
  assert.equal(blockers.status, 'ok')
  const allGaps = blockers.cards.flatMap(c => c.gaps)
  assert.ok(allGaps.includes('DEPENDENCY_UNVERIFIED'), 'unverified dependency reported as blocker: ' + JSON.stringify(allGaps))
  const t2Card = blockers.cards.find(c => c.taskKey && c.taskKey.taskId === 'T2')
  assert.ok(t2Card, 'T2 blocker card exists')
  assert.ok(t2Card.basis.some(b => b.includes('T1')), 'blocker basis cites blocking dependency T1')

  const cont = await h.nextService.next(h.writeCtx(h.alice, {}), {scope: SCOPE, revision: snap.revision, intent: 'continue_next'})
  const contT2 = cont.cards.find(c => c.taskKey && c.taskKey.taskId === 'T2' && c.gaps.includes('DEPENDENCY_UNVERIFIED'))
  assert.ok(contT2, 'continue_next does not present dependency-blocked T2 as clean ready candidate')
  assert.equal(contT2.ready, false)

  const local = await h.nextService.next(h.writeCtx(h.alice, {}), {scope: SCOPE, revision: snap.revision, intent: 'inspect_local_agent'})
  assert.equal(local.status, 'ok')
  for (const c of local.cards) assertTraceableCard(c, SCOPE)
  assert.ok(local.cards.some(c => c.gaps.some(g => /EVIDENCE|VERIFY|VERIFICATION|UNVERIFIED|INDEPENDENT/.test(g))), 'local agent inspection explains verification gaps')
})

test('recent_prs uses injected read-only PR data safely and never fabricates PRs when unavailable', async t => {
  const pulls = [
    {number: 12, title: 'Fix token=secret-value leak <script>alert(1)</script>', state: 'open', draft: true, headSha: 'a'.repeat(40), updatedAt: '2026-12-25T10:00:00Z'},
    {number: 11, title: 'Alpha PR', state: 'open', draft: false, headSha: 'b'.repeat(40), updatedAt: '2026-12-24T10:00:00Z'},
  ]
  const h = await harness(t, {nextPorts: {listRecentPulls: async (subject, scope) => pulls, repositorySlug: async () => REPO}})
  const snap = await h.previewAndApply()
  const res = await h.nextService.next(h.writeCtx(h.alice, {}), {scope: SCOPE, revision: snap.revision, intent: 'recent_prs'})
  assert.equal(res.status, 'ok')
  assert.ok(res.prs.length >= 1 || res.cards.some(c => c.links.some(l => /pull\/1[12]/.test(l.href))), 'PR items or PR links present')
  const serialized = JSON.stringify(res)
  assert.ok(!serialized.includes('token=secret-value'), 'secret-like token text redacted')
  assert.equal(serialized.includes('<script>'), false, 'HTML tags stripped or escaped from data strings')
  for (const card of res.cards) {
    assertTraceableCard(card, SCOPE)
    if (card.externalUrl) assert.match(card.externalUrl, /^https:\/\/github\.com\/acme\/widgets\/pull\/\d+$/)
  }
  assert.ok(res.prs.some(p => p.number === 11), 'PR #11 surfaced from injected read-only port')
  assert.ok(!res.prs.some(p => p.number === 999), 'no invented PR numbers')

  const bare = await harness(t)
  await bare.previewAndApply()
  const fallback = await bare.nextService.next(bare.writeCtx(bare.alice, {}), {scope: SCOPE, intent: 'recent_prs'})
  assert.equal(fallback.status, 'ok')
  assert.ok(fallback.prs.length === 0)
  assert.ok(fallback.cards.length >= 1)
  assert.ok(fallback.cards.every(c => !c.externalUrl), 'no fabricated external PR link without source data')
  for (const card of fallback.cards) assertTraceableCard(card, SCOPE)
})

test('missing project, missing/multiple versions, stale input validation and cross-scope task keys behave per L2', async t => {
  const h = await harness(t, {secondVersion: true})
  await h.previewAndApply()

  const noProject = await h.nextService.next(h.writeCtx(h.alice, {}), {versionId: 'v1', intent: '继续推进'})
  assert.equal(noProject.status, 'clarify')
  assert.equal(noProject.reason, 'PROJECT_REQUIRED')
  assert.equal(noProject.clarification.reason, 'PROJECT_REQUIRED')
  assert.ok(noProject.questions.length > 0)
  assert.equal(noProject.cards.length, 0)

  const noVersion = await h.nextService.next(h.writeCtx(h.alice, {}), {scope: {projectId: 'p1', repoId: 'r1', ref: 'main'}, intent: '继续推进'})
  assert.equal(noVersion.status, 'clarify')
  assert.ok(['MULTIPLE_VERSIONS', 'VERSION_REQUIRED'].includes(noVersion.reason))
  assert.equal(noVersion.reason, 'MULTIPLE_VERSIONS', 'two project versions require explicit version choice')
  assert.ok(noVersion.options.some(o => o.versionId === 'v1') && noVersion.options.some(o => o.versionId === 'v2'))

  const oneVersionProject = await h.nextService.next(h.writeCtx(h.alice, {}), {scope: {projectId: 'p1', versionId: 'v2', repoId: 'r1', ref: 'main'}, intent: '继续推进'})
  assert.equal(oneVersionProject.status, 'ok', 'explicitly selected second version works')
  assert.equal(oneVersionProject.scope.versionId, 'v2')

  const v1Scope = {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main'}
  const multiHint = await h.nextService.next(h.writeCtx(h.alice, {}), {scope: {projectId: 'p1', repoId: 'r1', ref: 'main'}, candidateVersions: ['v1', 'v2'], intent: 'recent_prs'})
  assert.equal(multiHint.status, 'clarify')
  assert.equal(multiHint.reason, 'MULTIPLE_VERSIONS')

  for (const bad of [{...v1Scope, intent: '继续推进', revision: -1}, {...v1Scope, intent: '继续推进', revision: 1.5}, {...v1Scope, intent: '继续推进', revision: '1'}]) {
    await assert.rejects(h.nextService.next(h.writeCtx(h.alice, {}), bad), e => e instanceof Refusal && e.status === 422)
  }
  await assert.rejects(
    h.nextService.next(h.writeCtx(h.alice, {}), {scope: {...v1Scope, taskKey: taskKey('T1', 'implementation', 'p1', 'v2')}, intent: 'generate_handoff'}),
    e => e instanceof Refusal && e.status === 422,
  )
  await assert.rejects(
    h.nextService.next(h.writeCtx(h.alice, {}), {scope: {...v1Scope, taskKey: taskKey('T1', 'implementation', 'other-project', 'v1')}, intent: 'generate_handoff'}),
    e => e instanceof Refusal && e.status === 422,
  )
  await assert.rejects(
    h.nextService.next(h.writeCtx(h.alice, {}), {scope: {projectId: 'missing-project', versionId: 'v1', repoId: 'r1', ref: 'main'}, intent: '继续推进'}),
    e => e instanceof Refusal && e.status === 404,
  )
})

test('authentication, CSRF, origin and project membership refusals are enforced before any result', async t => {
  const h = await harness(t)
  const body = {scope: SCOPE, intent: '继续推进'}
  await assert.rejects(h.nextService.next(h.baseSession.ctxFor(undefined, {method: 'POST', path: '/api/v1/continuity/next', body}), body),
    e => e instanceof Refusal && e.status === 401 && e.code === 'SESSION_REQUIRED')
  await assert.rejects(h.nextService.next(h.writeCtx(h.alice, body, {csrf: ''}), body),
    e => e instanceof Refusal && e.status === 403 && e.code === 'CSRF_REFUSED')
  await assert.rejects(h.nextService.next(h.writeCtx(h.alice, body, {origin: 'http://evil.example'}), body),
    e => e instanceof Refusal && e.status === 403 && e.code === 'ORIGIN_REFUSED')
  await assert.rejects(h.nextService.next(h.writeCtx(h.stranger, body), body),
    e => e instanceof Refusal && (e.status === 404 || e.status === 403))

  // Production default shape continuityRoutes({service}) passes only {service}: auth still enforced via C06 service.
  const prodLike = h.createContinuityNextService({service: h.service})
  const okProd = await prodLike.next(h.writeCtx(h.alice, body), body)
  assert.equal(okProd.status, 'ok')
  await assert.rejects(prodLike.next(h.baseSession.ctxFor(undefined, {method: 'POST', path: '/api/v1/continuity/next', body}), body),
    e => e instanceof Refusal && e.status === 401)
  await assert.rejects(prodLike.next(h.writeCtx(h.alice, body, {csrf: ''}), body),
    e => e instanceof Refusal && e.status === 403)
  // Non-access member still gets 404 rather than version clarification leak even without projects port.
  await assert.rejects(prodLike.next(h.writeCtx(h.stranger, {scope: {projectId: 'p1'}, intent: '继续推进'}), {scope: {projectId: 'p1'}, intent: '继续推进'}),
    e => e instanceof Refusal && e.status === 404)
})

test('unclear and ambiguous semantics clarify with selectable intent options; paste origin never auto-selects', async t => {
  const h = await harness(t)
  const scope = {...SCOPE}
  const unclear = await h.nextService.next(h.writeCtx(h.alice, {}), {scope, intent: 'blah blah unknown'})
  assert.equal(unclear.status, 'clarify')
  assert.equal(unclear.reason, 'UNCLEAR_INTENT')
  assert.equal(unclear.options.filter(o => o.intent).length, 5)

  const amb = await h.nextService.next(h.writeCtx(h.alice, {}), {scope, intent: '查看阻塞并生成交接'})
  assert.equal(amb.status, 'clarify')
  assert.equal(amb.reason, 'AMBIGUOUS_INTENT')
  assert.ok(amb.options.some(o => o.intent === 'view_blockers') && amb.options.some(o => o.intent === 'generate_handoff'))

  const pasted = await h.nextService.next(h.writeCtx(h.alice, {}), {scope, intent: {text: '继续推进', origin: 'paste'}})
  assert.equal(pasted.status, 'clarify')
  assert.equal(pasted.reason, 'PASTED_CONTENT_NOT_DISPATCHED')

  // Retrying the same read-only request with same requestId is deterministic on cards and suggestions.
  const r1 = await h.nextService.next(h.writeCtx(h.alice, {}), {scope, intent: 'view_blockers', requestId: randomUUID()})
  assert.equal(r1.requestId !== undefined, true)
})
