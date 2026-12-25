import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'

import {openKnown, sqlitePorts} from '../../../../../apps/tally-host/src/storage/index.ts'
import {registerMigrations} from '../../../../../apps/tally-host/src/routes/index.ts'
import {createHost} from '../../../../../apps/tally-host/src/entry.ts'
import {serveWeb} from '../../../../../apps/tally-host/src/routes/http.ts'
import {Refusal, asId} from '../../../../../apps/tally-host/src/ports/index.ts'
import {createClaims} from '../../../../../apps/tally-host/src/claims/index.ts'
import {createGithub} from '../../../../../apps/tally-host/src/adapters/github/index.ts'
import {profileSettings} from '../../../../../apps/tally-host/src/integrations/index.ts'
import {createContinuityService} from '../../../../../apps/tally-host/src/continuity/service.ts'
import {continuityRoutes} from '../../../../../apps/tally-host/src/continuity/routes.ts'
import {createGithubReadPort} from '../../../../../apps/tally-host/src/adapters/github/read.ts'
import {createGithubContinuitySource} from '../../../../../apps/tally-host/src/continuity/sources/github.ts'
import {createLocalGitSource} from '../../../../../apps/tally-host/src/continuity/sources/local-git.ts'
import {unwrapHandoffValue} from '../../../../../apps/tally-web/src/features/v220/task-detail/handoff.ts'
import {createContinuityClient} from '../../../../../apps/tally-web/src/features/v220/continuity/client.ts'
import {snapshotOf} from '../C08/fixtures.mjs'
import {
  REPO, GH_H1, fastHasher, hex64, freePort, makeLocalGitRepo, seedGitHubFake,
  seedRegistry, seedProject, taskKey, taskSpecs, openTempStore,
} from '../C06/fixtures.mjs'

const NOW = '2026-12-25T12:00:00.000Z'
const SCOPE = {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main'}
const tk = (taskId) => taskKey(taskId, 'implementation', 'p1', 'v1')

const loadSchedule = () => import('../../../../../packages/tally-engineering-business/src/continuity/schedule.ts')

const omitKeys = (obj, keys) => Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k)))

async function httpJson(url, init = {}) {
  const r = await fetch(url, init)
  const raw = await r.text()
  let body = null
  try { body = raw ? JSON.parse(raw) : null } catch { body = raw }
  return {status: r.status, body, raw}
}

async function loginHttp(origin, name = 'owner', firstRun = false) {
  const r = await fetch(origin + '/api/v1/session', {
    method: 'POST', headers: {origin, 'content-type': 'application/json'},
    body: JSON.stringify(firstRun ? {name, password: 'password-123', firstRun: true} : {name, password: 'password-123'}),
  })
  assert.equal(r.status, 200, await r.clone().text())
  const data = await r.json()
  const cookie = r.headers.get('set-cookie').split(';')[0]
  const csrf = data.session.csrfToken
  const authHeaders = {cookie, origin, 'x-csrf-token': csrf, 'content-type': 'application/json'}
  const fetchLike = async (url, init = {}) => {
    const u = new URL(url, origin)
    const headers = {...(init.headers ?? {}), cookie, origin}
    const res = await fetch(u.href, {method: init.method ?? 'GET', headers, ...(init.body !== undefined ? {body: init.body} : {})})
    return {status: res.status, text: () => res.text()}
  }
  return {cookie, csrf, accountId: data.session.accountId, authHeaders, fetchLike}
}

function seedAccountDirect(store, name) {
  const accountId = asId('acct-' + name)
  store.transact(store.snapshot().revision, tx => {
    tx.run('INSERT INTO accounts(account_id,name,password_hash,roles,session_epoch,created_at) VALUES(?,?,?,?,?,?)',
      [accountId, name, fastHasher.hash('password-123'), '[]', 0, NOW])
    return true
  })
  return accountId
}

async function startCustomNextServer(t, {store, clock, nextPorts, service, wrapMount}) {
  const port = await freePort()
  const origin = 'http://127.0.0.1:' + port
  const ports = sqlitePorts(store)
  const host = createHost(
    {clock, ids: {next: () => asId(randomUUID())}, log: {write: () => {}}, ...ports},
    {
      origin, hasher: fastHasher,
      mount: sessions => {
        const steps = continuityRoutes({
          service,
          nextPorts: {sessions, projects: ports.projects, store, clock: clock.now, ...(nextPorts ?? {})},
        })
        return wrapMount ? wrapMount({sessions, steps}) : steps
      },
    },
  )
  const server = serveWeb(host)
  server.listen(Number(port), '127.0.0.1')
  await once(server, 'listening')
  const stop = async () => {
    try { await new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }) } catch {}
  }
  t.after(stop)
  return {origin, host, server, stop, ports}
}

function snapWithTasks(rows, {revision = 2, activeHandoffs = [], leaseRefs = []} = {}) {
  return snapshotOf({
    projectId: 'p1', versionId: 'v1', revision, previousRevision: revision - 1,
    tasks: rows.map(r => ({taskKey: tk(r.id), progress: r.progress ?? 'IMPLEMENTED', reconciliation: r.reconciliation ?? 'CURRENT', evidenceIds: (r.progress ?? 'IMPLEMENTED') === 'VERIFIED' ? ['ev-' + r.id] : []})),
    activeHandoffs, leaseRefs, suggestions: [],
  })
}

function makeLeaseService(store, clockNow) {
  const ports = sqlitePorts(store)
  const fake = seedGitHubFake()
  const realGithub = createGithub(fake.transport)
  let githubCalls = 0
  const github = new Proxy(realGithub, {
    get(target, prop, receiver) {
      const val = Reflect.get(target, prop, receiver)
      if (typeof val !== 'function') return val
      return (...args) => { githubCalls++; return val.apply(target, args) }
    },
  })
  const service = createClaims({
    store, clock: {now: clockNow},
    ids: {next: () => randomUUID()}, log: {write: () => {}},
    projects: ports.projects, repositories: ports.repositories, github,
    owner: {hostId: 'host-c10', processId: 5150, incarnationNonce: 'nonce-c10'},
    liveness: {probe: async () => 'unknown'},
  })
  return {
    service,
    getGithubCalls: () => githubCalls,
    resetGithubCalls: () => { githubCalls = 0 },
  }
}

async function acquireWith(claimsService, subject, taskId, writeSet) {
  const req = {
    commandId: randomUUID(), requestId: randomUUID(), attemptNo: 1, expectedRevision: 0,
    key: tk(taskId), native: null,
    head: {repoId: 'r1', ref: 'main', commit: GH_H1}, writeSet,
  }
  const ready = await claimsService.assessReadiness(subject, req)
  assert.equal(ready.ready, true, 'lease precondition ready: ' + JSON.stringify(ready))
  req.expectedRevision = ready.verdict.revision
  return claimsService.acquireLease(subject, req)
}

test('N1 real HTTP next consumes real claims leases, write-set conflicts, dependencies and preferences.agentConcurrency; never writes or releases', async t => {
  const {scheduleSummaryOf} = await loadSchedule()
  const {store} = openTempStore(t, {migrations: registerMigrations()})
  let nowIso = NOW
  const clock = {now: () => nowIso}
  const specs = [
    {taskKey: tk('T_LEASE'), writeSet: ['src/leased.ts'], dependsOn: []},
    {taskKey: tk('T_OVERLAP'), writeSet: ['src/leased.ts'], dependsOn: []},
    {taskKey: tk('T_FREE_A'), writeSet: ['src/free-a.ts'], dependsOn: []},
    {taskKey: tk('T_FREE_B'), writeSet: ['src/free-b.ts'], dependsOn: []},
    {taskKey: tk('T_DEP_ON_LEASED'), writeSet: ['src/dep.ts'], dependsOn: [tk('T_LEASE')]},
  ]
  const snap = snapWithTasks([
    {id: 'T_LEASE'}, {id: 'T_OVERLAP'}, {id: 'T_FREE_A'}, {id: 'T_FREE_B'}, {id: 'T_DEP_ON_LEASED'},
  ])
  const stubService = {
    state: async () => snap,
    apply: async () => { throw new Refusal(422, 'INVALID_INPUT', {path: '$'}) },
  }
  const app = await startCustomNextServer(t, {store, clock, service: stubService, nextPorts: {resolveTasks: async () => specs}})
  const auth = await loginHttp(app.origin, 'owner', true)
  seedRegistry(store, {repoId: 'r1', rootRef: 'ws-main'})
  seedProject(store, {projectId: 'p1', versionId: 'v1', repoId: 'r1', rootRef: 'ws-main', owner: auth.accountId})
  const bobId = seedAccountDirect(store, 'bob')
  store.transact(store.snapshot().revision, tx => {
    tx.run('INSERT INTO grants(project_id,account_id,access) VALUES(?,?,?)', ['p1', bobId, 'write'])
    return true
  })
  const {service: leaseSvc, getGithubCalls, resetGithubCalls} = makeLeaseService(store, clock.now)
  const lease = await acquireWith(leaseSvc, bobId, 'T_LEASE', ['src/leased.ts'])
  profileSettings(store, fastHasher).savePreferences(auth.accountId, store.snapshot().revision, {language: 'zh-CN', background: 'dark', agentConcurrency: 3})

  const tableSnapshot = () => ({
    rev: store.snapshot().revision,
    claims: store.select('SELECT claim_id, state, expires_at, record FROM claims ORDER BY claim_id', [], 100),
    leases: store.select('SELECT resource_key, claim_id, generation FROM claim_leases ORDER BY resource_key', [], 100),
    commands: store.select('SELECT actor_id, command_id FROM commands ORDER BY command_id', [], 100),
    attempts: store.select('SELECT attempt_id FROM attempts', [], 100),
  })
  const before = tableSnapshot()
  resetGithubCalls()

  const body = {scope: SCOPE, revision: snap.revision, intent: {kind: 'continue_next', origin: 'button'}, lang: 'zh'}
  const r1 = await httpJson(app.origin + '/api/v1/continuity/next', {method: 'POST', headers: auth.authHeaders, body: JSON.stringify(body)})
  assert.equal(r1.status, 200, r1.raw)
  assert.equal(getGithubCalls(), 0, 'next performs zero GitHub network calls (no assessReadiness/readNativeEdges network)')

  const s1 = scheduleSummaryOf(r1.body)
  assert.ok(s1, 'next raw body exposes C10 schedule summary')
  assert.equal(s1.agentConcurrency, 3)
  assert.deepEqual(s1.parallelTaskIds, ['T_FREE_A', 'T_FREE_B'])
  assert.deepEqual(s1.recommendedTaskIds, ['T_FREE_A', 'T_FREE_B'])
  assert.ok(!s1.recommendedTaskIds.includes('T_DEP_ON_LEASED'), 'dependent on open/leased task is never recommended')
  const leaseItem = s1.restricted.find(x => x.taskId === 'T_LEASE')
  assert.ok(leaseItem, 'leased task retained in restricted')
  assert.ok(leaseItem.blockers.includes('ACTIVE_LEASE') && leaseItem.blockers.includes('LEASE_HELD'))
  assert.ok(leaseItem.basis.some(b => b.includes(lease.claimId)), 'basis cites real claim id')
  const overlapItem = s1.restricted.find(x => x.taskId === 'T_OVERLAP')
  assert.ok(overlapItem.blockers.includes('WRITE_SET_CONFLICT'), JSON.stringify(overlapItem.blockers))
  assert.ok(overlapItem.basis.some(b => b.includes('src/leased')))

  const leaseCard = r1.body.cards.find(c => c.taskKey?.taskId === 'T_LEASE')
  assert.ok(leaseCard, 'T_LEASE has a card in next')
  assert.equal(leaseCard.ready, false)
  assert.ok(leaseCard.gaps.includes('ACTIVE_LEASE'))
  assert.equal(leaseCard.executable, false)
  assert.equal(leaseCard.executionRoute, 'existing-claim-dispatch')
  const freeCard = r1.body.cards.find(c => c.taskKey?.taskId === 'T_FREE_A' && c.kind === 'next-candidate')
  assert.ok(freeCard && freeCard.ready === true, 'independent CPU candidate card is ready and non-executable-by-service')
  assert.equal(freeCard.executable, false)

  // Repeat call byte-deterministic ignoring traceId.
  const r2 = await httpJson(app.origin + '/api/v1/continuity/next', {method: 'POST', headers: auth.authHeaders, body: JSON.stringify(body)})
  assert.deepEqual(omitKeys(r2.body, ['traceId']), omitKeys(r1.body, ['traceId']), 'repeated next calls on unchanged state are byte-identical')

  // Caller revision hint differences (Workbench passes snapshot revision; Chat ProjectActions passes
  // thread revision or none) must NOT change per-task C10 blockers/cards — J10 cross-surface consistency.
  const rHint = await httpJson(app.origin + '/api/v1/continuity/next', {
    method: 'POST', headers: auth.authHeaders,
    body: JSON.stringify({...body, revision: snap.revision + 99, intent: {kind: 'continue_next'}}),
  })
  assert.equal(rHint.status, 200)
  assert.deepEqual(rHint.body.cards.map(c => c.cardId), r1.body.cards.map(c => c.cardId), 'caller revision hint never changes C10 cardIds')
  assert.ok(rHint.body.gaps.includes('REVISION_CHANGED'), 'mismatched revision hint still reported at scope gaps per C07')

  // Web client (which runs parseProjectNextResult and strips raw .schedule) still recovers summary from basis.
  const client = createContinuityClient({fetchLike: auth.fetchLike, csrfToken: auth.csrf})
  const clientNext = await client.next({scope: SCOPE, revision: snap.revision, intent: {kind: 'continue_next', origin: 'button'}, lang: 'zh'})
  assert.equal('schedule' in clientNext, false, 'client parser strips unknown raw schedule field')
  const clientSummary = scheduleSummaryOf(clientNext)
  assert.ok(clientSummary, 'schedule summary survives parseProjectNextResult via basis')
  assert.deepEqual(clientSummary.parallelTaskIds, s1.parallelTaskIds)
  assert.deepEqual(clientNext.cards.map(c => c.cardId), r1.body.cards.map(c => c.cardId), 'client next cardIds equal HTTP cards on same scope')

  assert.deepEqual(tableSnapshot(), before, 'next performs zero Store writes and never releases leases')

  // agentConcurrency change in preferences is consumed on the very next read (1 active lease occupies 1 slot).
  profileSettings(store, fastHasher).savePreferences(auth.accountId, store.snapshot().revision, {language: 'zh-CN', background: 'dark', agentConcurrency: 2})
  const cap2 = scheduleSummaryOf((await httpJson(app.origin + '/api/v1/continuity/next', {method: 'POST', headers: auth.authHeaders, body: JSON.stringify(body)})).body)
  assert.equal(cap2.agentConcurrency, 2)
  assert.equal(cap2.availableSlots, 1)
  assert.deepEqual(cap2.parallelTaskIds, ['T_FREE_A'])
  assert.ok(cap2.restricted.find(x => x.taskId === 'T_FREE_B')?.blockers.includes('AGENT_CONCURRENCY_LIMIT'))

  profileSettings(store, fastHasher).savePreferences(auth.accountId, store.snapshot().revision, {language: 'zh-CN', background: 'dark', agentConcurrency: 1})
  const cap1 = scheduleSummaryOf((await httpJson(app.origin + '/api/v1/continuity/next', {method: 'POST', headers: auth.authHeaders, body: JSON.stringify(body)})).body)
  assert.equal(cap1.agentConcurrency, 1)
  assert.equal(cap1.availableSlots, 0)
  assert.deepEqual(cap1.parallelTaskIds, [])
  assert.ok(cap1.restricted.find(x => x.taskId === 'T_FREE_A')?.blockers.includes('AGENT_CONCURRENCY_LIMIT'))
  void nowIso
})

test('N2 real HTTP next handles GPU busy/unknown/stale CPU-continue and prerequisite changes with basis and non-dependent recommendations', async t => {
  const {scheduleSummaryOf} = await loadSchedule()
  const {store} = openTempStore(t, {migrations: registerMigrations()})
  const clock = {now: () => NOW}
  const specs = [
    {taskKey: tk('G_GPU'), writeSet: ['src/gpu.ts'], dependsOn: [], resources: ['gpu']},
    {taskKey: tk('C_CPU'), writeSet: ['src/cpu.ts'], dependsOn: []},
    {taskKey: tk('P_BASE'), writeSet: ['src/pbase.ts'], dependsOn: []},
    {taskKey: tk('C_AFTER_P'), writeSet: ['src/afterp.ts'], dependsOn: [tk('P_BASE')]},
    {taskKey: tk('C_INDEP'), writeSet: ['src/indep.ts'], dependsOn: []},
  ]
  // P_BASE is an already VERIFIED+CURRENT prerequisite (completed), so C_AFTER_P is initially parallel
  // until P_BASE's own inputs/prerequisite change.
  const snap = snapWithTasks([
    {id: 'G_GPU'}, {id: 'C_CPU'},
    {id: 'P_BASE', progress: 'VERIFIED', reconciliation: 'CURRENT'},
    {id: 'C_AFTER_P'}, {id: 'C_INDEP'},
  ])
  const state = {gpu: 'busy', observedAt: NOW, prereqs: []}
  const stubService = {state: async () => snap}
  const app = await startCustomNextServer(t, {
    store, clock, service: stubService,
    nextPorts: {
      resolveTasks: async () => specs,
      listResources: async () => [{resource: 'gpu', status: state.gpu, observedAt: state.observedAt}],
      prerequisiteChanges: async () => state.prereqs,
    },
  })
  const auth = await loginHttp(app.origin, 'owner', true)
  seedRegistry(store, {repoId: 'r1', rootRef: 'ws-main'})
  seedProject(store, {projectId: 'p1', versionId: 'v1', repoId: 'r1', rootRef: 'ws-main', owner: auth.accountId})

  const callNext = async () => {
    const r = await httpJson(app.origin + '/api/v1/continuity/next', {
      method: 'POST', headers: auth.authHeaders,
      body: JSON.stringify({scope: {projectId: 'p1', versionId: 'v1'}, intent: {kind: 'continue_next'}, revision: snap.revision}),
    })
    assert.equal(r.status, 200, r.raw)
    return scheduleSummaryOf(r.body)
  }

  const sBusy = await callNext()
  assert.deepEqual(sBusy.parallelTaskIds, ['C_AFTER_P', 'C_CPU', 'C_INDEP'])
  assert.ok(sBusy.recommendedTaskIds.includes('C_CPU'))
  const gBusyItem = sBusy.restricted.find(x => x.taskId === 'G_GPU')
  assert.ok(gBusyItem.blockers.includes('GPU_BUSY') || gBusyItem.blockers.includes('RESOURCE_BUSY'))
  assert.ok(gBusyItem.reasons.length > 0 && gBusyItem.basis.length > 0)
  assert.ok(!sBusy.recommendedTaskIds.includes('G_GPU'))

  state.gpu = 'unknown'
  const sUnk = await callNext()
  assert.ok(sUnk.restricted.find(x => x.taskId === 'G_GPU')?.blockers.includes('GPU_STATE_UNKNOWN'))
  assert.ok(sUnk.parallelTaskIds.includes('C_CPU'))

  state.gpu = 'idle'
  state.observedAt = '2026-12-25T10:00:00.000Z' // 2 hours stale
  const sStale = await callNext()
  const gStaleItem = sStale.restricted.find(x => x.taskId === 'G_GPU')
  assert.ok(gStaleItem.blockers.includes('RESOURCE_STATE_STALE') || gStaleItem.blockers.includes('STALE_STATE'), JSON.stringify(gStaleItem.blockers))
  assert.ok(sStale.parallelTaskIds.includes('C_CPU'))

  state.gpu = 'idle'
  state.observedAt = NOW
  state.prereqs = [{taskKey: tk('P_BASE'), reason: 'upstream-contract-changed', changedPaths: ['src/contract.ts']}]
  const sPre = await callNext()
  for (const id of ['C_AFTER_P']) {
    const item = sPre.restricted.find(x => x.taskId === id)
    assert.ok(item, id + ' restricted by prerequisite change')
    assert.ok(item.blockers.includes('PREREQUISITE_CHANGED'))
    assert.ok(item.basis.some(b => b.includes('P_BASE') || b.includes('contract.ts') || b.includes('upstream-contract-changed')))
  }
  assert.ok(sPre.completedTaskIds.includes('P_BASE'), 'completed verified prerequisite stays in completedTaskIds')
  assert.ok(sPre.parallelTaskIds.includes('C_INDEP') && sPre.parallelTaskIds.includes('C_CPU'))
  assert.ok(!sPre.recommendedTaskIds.includes('P_BASE') && !sPre.recommendedTaskIds.includes('C_AFTER_P'))
  assert.equal(sPre.resources.find(r => r.resource === 'gpu')?.status, 'idle')
})
test('N3 real C06 preview/apply/handoff + HTTP next: handoff changes only handoff state, execution recheck required, auth/CSRF/input enforced', async t => {
  const {scheduleSummaryOf} = await loadSchedule()
  const {store} = openTempStore(t, {migrations: registerMigrations()})
  const clock = {now: () => NOW}
  const localRepo = makeLocalGitRepo(t)
  const fake = seedGitHubFake()
  const ghSrc = createGithubContinuitySource(createGithubReadPort(fake.transport, {perPage: 50}), {now: () => clock.now()})
  const localSrc = createLocalGitSource({workspacePath: (repoId, rootRef) => repoId === 'r1' && rootRef === 'ws-main' ? localRepo.dir : null}, {now: () => clock.now()})
  const specs = taskSpecs()
  let realService = null
  const defaultTaskIndex = {
    scanTasks: async () => ({
      data: specs.map(s => ({key: s.taskKey, name: s.title, status: 'PLANNED', attempts: 0, updatedAt: null, startedAt: null, completedAt: null})),
      nextCursor: null, completeness: {status: 'complete', gaps: []},
    }),
  }

  const port = await freePort()
  const origin = 'http://127.0.0.1:' + port
  const ports = sqlitePorts(store)
  const host = createHost(
    {clock, ids: {next: () => asId(randomUUID())}, log: {write: () => {}}, ...ports},
    {
      origin, hasher: fastHasher,
      mount: sessions => {
        realService = createContinuityService({
          store, sessions,
          projects: ports.projects, repositories: ports.repositories, approvedRoots: ports.approvedRoots,
          github: ghSrc, local: localSrc, taskIndex: defaultTaskIndex,
          resolveTasks: () => specs,
          resolveTask: async (subject, scope, taskKeyIn) => {
            const found = specs.find(x => x.taskKey.taskId === taskKeyIn.taskId && x.taskKey.phase === taskKeyIn.phase)
            if (!found) return null
            return {title: found.title, goal: found.goal, writeSet: found.writeSet, criteria: found.criteria, baseSha: localRepo.head(), planDigest: hex64('plan-c10'), revision: 1}
          },
          readHead: async () => ({headSha: localRepo.head(), baseSha: localRepo.head(), planDigest: hex64('plan-c10')}),
          clock: () => clock.now(),
        }, {origin})
        return continuityRoutes({
          service: realService,
          nextPorts: {sessions, projects: ports.projects, store, clock: clock.now, resolveTasks: async () => specs, prerequisiteChanges: async () => []},
        })
      },
    },
  )
  const server = serveWeb(host)
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    try { await new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }) } catch {}
  })
  const app = {origin}
  const auth = await loginHttp(origin, 'owner', true)
  seedRegistry(store, {repoId: 'r1', rootRef: 'ws-main'})
  seedProject(store, {projectId: 'p1', versionId: 'v1', repoId: 'r1', rootRef: 'ws-main', owner: auth.accountId})

  // Note: createHost created sessions bound to its own origin (app.origin), matching createContinuityService origin.
  const client = createContinuityClient({fetchLike: auth.fetchLike, csrfToken: auth.csrf})
  const preview = await client.preview({scope: SCOPE, sources: [{kind: 'githubRef', repository: REPO, ref: 'main'}, {kind: 'issue', number: 7, repository: REPO}], local: {alias: 'ws-main', read: true}})
  const decisions = preview.conflicts.map(c => ({sourceId: String(c.sourceId), action: 'EXCLUDE'}))
  const snap = await client.apply({
    scope: SCOPE, previewId: preview.previewId, sourceDigest: preview.sourceDigest,
    expectedRevision: preview.expectedRevision, requestId: 'c10-takeover-apply-1', decisions,
  })
  assert.ok(snap.revision >= 1)

  const post = (path, body, headers = auth.authHeaders) => httpJson(app.origin + '/api/v1/' + path, {method: 'POST', headers, body: JSON.stringify(body)})

  // Negative auth / CSRF / origin / unknown field before and after handoff.
  const anon = await post('continuity/next', {scope: SCOPE, intent: '继续推进'}, {origin: app.origin, 'content-type': 'application/json'})
  assert.equal(anon.status, 401, anon.raw)
  const noCsrf = await post('continuity/next', {scope: SCOPE, intent: '继续推进'}, {cookie: auth.cookie, origin: app.origin, 'content-type': 'application/json'})
  assert.equal(noCsrf.status, 403, noCsrf.raw)
  const badOrigin = await post('continuity/next', {scope: SCOPE, intent: '继续推进'}, {...auth.authHeaders, origin: 'http://evil.example'})
  assert.equal(badOrigin.status, 403, badOrigin.raw)
  const extraKey = await post('continuity/next', {scope: SCOPE, intent: '继续推进', unknownC10Field: true})
  assert.equal(extraKey.status, 422, extraKey.raw)
  const crossTask = await post('continuity/next', {scope: {...SCOPE, taskKey: taskKey('T1', 'implementation', 'p1', 'other-v')}, intent: 'generate_handoff'})
  assert.equal(crossTask.status, 422, crossTask.raw)

  const countsBeforeHo = {
    handoffs: Number(store.select('SELECT count(*) AS n FROM continuity_handoffs', [], 5)[0].n),
    claims: Number(store.select('SELECT count(*) AS n FROM claims', [], 5)[0].n),
    attempts: Number(store.select('SELECT count(*) AS n FROM attempts', [], 5)[0].n),
    activeLeases: Number(store.select('SELECT count(*) AS n FROM claim_leases WHERE claim_id IS NOT NULL', [], 5)[0].n),
    activeSnapshotRev: store.select('SELECT active_snapshot_revision AS r FROM continuity_scope_state', [], 5)[0]?.r,
  }

  // Real handoff export via C06: writes a handoff record only, never claims/releases a lease or starts an attempt.
  const hoRes = await post('continuity/handoff', {
    scope: SCOPE, taskKey: tk('T1'), revision: snap.revision, requestId: 'c10-ho-export-1', mode: 'execute',
  })
  assert.equal(hoRes.status, 200, hoRes.raw)
  const unwrapped = unwrapHandoffValue(hoRes.body)
  assert.ok(unwrapped.handoff, 'exported handoff present in response')
  const hoId = unwrapped.handoff.handoffId

  const countsAfterHo = {
    handoffs: Number(store.select('SELECT count(*) AS n FROM continuity_handoffs', [], 5)[0].n),
    claims: Number(store.select('SELECT count(*) AS n FROM claims', [], 5)[0].n),
    attempts: Number(store.select('SELECT count(*) AS n FROM attempts', [], 5)[0].n),
    activeLeases: Number(store.select('SELECT count(*) AS n FROM claim_leases WHERE claim_id IS NOT NULL', [], 5)[0].n),
    activeSnapshotRev: store.select('SELECT active_snapshot_revision AS r FROM continuity_scope_state', [], 5)[0]?.r,
  }
  assert.equal(countsAfterHo.handoffs, countsBeforeHo.handoffs + 1, 'handoff state table recorded one new handoff')
  assert.equal(countsAfterHo.claims, countsBeforeHo.claims, 'handoff export claims no lease')
  assert.equal(countsAfterHo.attempts, countsBeforeHo.attempts, 'handoff export starts no attempt')
  assert.equal(countsAfterHo.activeLeases, countsBeforeHo.activeLeases)
  assert.equal(countsAfterHo.activeSnapshotRev, countsBeforeHo.activeSnapshotRev, 'handoff export does not advance confirmed snapshot revision')

  // Even though stored Snapshot.activeHandoffs predates this handoff export, next passively reads live handoff records.
  const storeRevBeforeNext = store.snapshot().revision
  const nextRes = await post('continuity/next', {scope: SCOPE, revision: snap.revision, intent: {kind: 'continue_next'}})
  assert.equal(nextRes.status, 200, nextRes.raw)
  assert.equal(store.snapshot().revision, storeRevBeforeNext, 'next writes nothing to Store')

  const summary = scheduleSummaryOf(nextRes.body)
  assert.ok(summary)
  assert.equal(summary.handoffOnlyChangesState, true)
  assert.ok(summary.handoffs.open >= 1)
  assert.equal(summary.handoffs.executionAssumed, false)
  const t1 = summary.restricted.find(x => x.taskId === 'T1')
  assert.ok(t1, 'handed-off T1 retained in restricted until execution re-check')
  assert.equal(t1.handoffId, hoId)
  assert.ok(t1.blockers.includes('ACTIVE_HANDOFF_CHECK_REQUIRED') && t1.blockers.includes('UNKNOWN_EXECUTION'), JSON.stringify(t1.blockers))
  assert.equal(t1.reCheckRequired, true)
  assert.equal(t1.executable, false)
  assert.ok(!summary.parallelTaskIds.includes('T1') && !summary.recommendedTaskIds.includes('T1'))

  const t1Card = nextRes.body.cards.find(c => c.taskKey?.taskId === 'T1' && c.gaps.includes('ACTIVE_HANDOFF_CHECK_REQUIRED'))
  assert.ok(t1Card, 'T1 next card carries handoff recheck gap')
  assert.equal(t1Card.ready, false)
  assert.equal(t1Card.executable, false)
  assert.equal(t1Card.executionRoute, 'existing-claim-dispatch')
})

test('N4 C10 next output survives real SQLite close/reopen and HTTP server restart byte-identically (ignoring traceId)', async t => {
  const {scheduleSummaryOf} = await loadSchedule()
  const dirHolder = openTempStore(t, {migrations: registerMigrations()})
  const directory = dirHolder.directory
  const store1 = dirHolder.store
  const clock = {now: () => NOW}
  const specs = [
    {taskKey: tk('A1'), writeSet: ['src/a1.ts'], dependsOn: []},
    {taskKey: tk('B1'), writeSet: ['src/b1.ts'], dependsOn: []},
  ]
  const snap = snapWithTasks([{id: 'A1'}, {id: 'B1'}])
  const stub1 = {state: async () => snap}
  const app1 = await startCustomNextServer(t, {store: store1, clock, service: stub1, nextPorts: {resolveTasks: async () => specs}})
  const auth1 = await loginHttp(app1.origin, 'owner', true)
  seedRegistry(store1, {repoId: 'r1', rootRef: 'ws-main'})
  // Login account preference is stored in real preferences table and reloaded from disk after reopen.
  profileSettings(store1, fastHasher).savePreferences(auth1.accountId, store1.snapshot().revision, {language: 'zh-CN', background: 'dark', agentConcurrency: 2})
  seedProject(store1, {projectId: 'p1', versionId: 'v1', repoId: 'r1', rootRef: 'ws-main', owner: auth1.accountId})

  const body = {scope: {projectId: 'p1', versionId: 'v1'}, revision: snap.revision, intent: {kind: 'continue_next'}}
  const r1 = await httpJson(app1.origin + '/api/v1/continuity/next', {method: 'POST', headers: auth1.authHeaders, body: JSON.stringify(body)})
  assert.equal(r1.status, 200, r1.raw)
  const sum1 = scheduleSummaryOf(r1.body)
  assert.ok(sum1, 'C10 summary present before restart')
  assert.deepEqual(sum1.parallelTaskIds, ['A1', 'B1'])
  assert.equal(sum1.agentConcurrency, 2)
  await app1.stop()
  store1.close()

  const reopened = openKnown({directory, namespace: 'tally', migrations: registerMigrations()})
  assert.equal(reopened.kind, 'opened', JSON.stringify(reopened))
  const store2 = reopened.store
  t.after(() => { try { store2.close() } catch {} })
  const app2 = await startCustomNextServer(t, {store: store2, clock, service: stub1, nextPorts: {resolveTasks: async () => specs}})
  const r2 = await httpJson(app2.origin + '/api/v1/continuity/next', {
    method: 'POST',
    headers: {cookie: auth1.cookie, origin: app2.origin, 'x-csrf-token': auth1.csrf, 'content-type': 'application/json'},
    body: JSON.stringify(body),
  })
  assert.equal(r2.status, 200, r2.raw)
  assert.deepEqual(omitKeys(r2.body, ['traceId']), omitKeys(r1.body, ['traceId']), 'next with C10 coordination is identical across real Store/server restart')
})
