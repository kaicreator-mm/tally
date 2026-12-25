import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'

import {registerMigrations} from '../../../../../apps/tally-host/src/routes/index.ts'
import {createClaims} from '../../../../../apps/tally-host/src/claims/index.ts'
import {createGithub} from '../../../../../apps/tally-host/src/adapters/github/index.ts'
import {profileSettings} from '../../../../../apps/tally-host/src/integrations/index.ts'
import {
  GH_H1, NOW, fastHasher, hex64, openTempStore, seedGitHubFake, seedProject, seedRegistry,
  makeRealSessions, taskKey,
} from '../C06/fixtures.mjs'

const SCOPE = {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main'}

const loadResources = () => import('../../../../../apps/tally-host/src/continuity/resources.ts')
const loadSchedule = () => import('../../../../../packages/tally-engineering-business/src/continuity/schedule.ts')

async function claimsHarness(t, opts = {}) {
  const {store} = openTempStore(t, {migrations: registerMigrations()})
  let nowMs = Date.parse(opts.now ?? NOW)
  const clock = {now: () => new Date(nowMs).toISOString()}
  const baseSession = makeRealSessions(store, clock.now)
  const alice = await baseSession.login('alice', true)
  const bob = await baseSession.login('bob', false)
  seedRegistry(store, {repoId: 'r1', rootRef: 'ws-main'})
  seedProject(store, {projectId: 'p1', versionId: 'v1', repoId: 'r1', rootRef: 'ws-main', owner: alice.accountId, grants: {[bob.accountId]: 'write'}})

  const fake = seedGitHubFake()
  const realGithub = createGithub(fake.transport)
  let githubCalls = 0
  const trackedGithub = new Proxy(realGithub, {
    get(target, prop, receiver) {
      const val = Reflect.get(target, prop, receiver)
      if (typeof val !== 'function') return val
      return (...args) => { githubCalls++; return val.apply(target, args) }
    },
  })
  let ownerSeq = 0
  const makeClaims = (livenessProbe = async () => 'unknown') => {
    const processId = 42000 + (++ownerSeq)
    return createClaims({
      store, clock,
      ids: {next: () => randomUUID()},
      log: {write: () => {}},
      projects: baseSession.ports.projects,
      repositories: baseSession.ports.repositories,
      github: trackedGithub,
      owner: {hostId: 'host-c10', processId, incarnationNonce: 'nonce-' + processId},
      liveness: {probe: livenessProbe},
    })
  }
  const holderClaims = makeClaims()
  async function acquireBob(taskId, writeSet) {
    const req = {
      commandId: randomUUID(), requestId: randomUUID(), attemptNo: 1, expectedRevision: 0,
      key: taskKey(taskId), native: null,
      head: {repoId: 'r1', ref: 'main', commit: GH_H1}, writeSet,
    }
    const ready = await holderClaims.assessReadiness(bob.accountId, req)
    assert.equal(ready.ready, true, 'precondition: bob lease acquire is ready: ' + JSON.stringify(ready))
    req.expectedRevision = ready.verdict.revision
    return holderClaims.acquireLease(bob.accountId, req)
  }
  const advanceMs = ms => { nowMs += ms }
  return {
    store, clock, baseSession, alice, bob, holderClaims, acquireBob, advanceMs,
    getGithubCalls: () => githubCalls,
    resetGithubCalls: () => { githubCalls = 0 },
  }
}

function insertAttempt(store, {accountId, taskId, running = true, capabilities = ['cpu'], writeSet = [`src/${taskId}.ts`], attemptNo = 1}) {
  const startedAt = '2026-12-25T11:50:00.000Z'
  const endedAt = running ? null : '2026-12-25T11:55:00.000Z'
  const attempt = {
    schemaVersion: 1, attemptId: `att-${taskId}-${attemptNo}`, requestId: `req-${taskId}-${attemptNo}`, attemptNo,
    claim: `clm-${taskId}-${attemptNo}`,
    target: {kind: 'TASK', key: taskKey(taskId)},
    executor: {mode: 'ci', adapterId: 'local-ci', capabilities, writeSet},
    profileId: 'prof-c10', profileRevision: 1, policyRevision: 1, inputDigest: hex64('input'), workspace: 'ws-c10',
    startedAt, endedAt, exitCode: running ? null : 0, outputs: [],
  }
  store.transact(store.snapshot().revision, tx => {
    tx.run('INSERT INTO attempts(attempt_id,request_id,attempt_no,subject,project_id,version_id,phase,task_id,finished,record,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      [attempt.attemptId, attempt.requestId, attemptNo, accountId, 'p1', 'v1', 'implementation', taskId, running ? 0 : 1, JSON.stringify(attempt), startedAt])
    return true
  })
}

test('R1 passive reader reads real claim leases and preferences.agentConcurrency via SQL only, zero GitHub calls, zero Store writes', async t => {
  const {readContinuityResources} = await loadResources()
  const h = await claimsHarness(t)
  const claim = await h.acquireBob('T1', ['src/alpha.ts'])
  assert.equal(claim.state, 'HELD')
  profileSettings(h.store, fastHasher).savePreferences(h.alice.accountId, h.store.snapshot().revision, {
    language: 'zh-CN', background: 'dark', agentConcurrency: 2,
  })

  const claimsBefore = h.store.select('SELECT claim_id, state, expires_at, record FROM claims ORDER BY claim_id', [], 100)
  const leasesBefore = h.store.select('SELECT resource_key, branch, claim_id, generation FROM claim_leases ORDER BY resource_key', [], 100)
  const storeRevBefore = h.store.snapshot().revision
  h.resetGithubCalls()

  const facts = await readContinuityResources(
    {store: h.store, clock: h.clock.now, liveness: {probe: async () => 'alive'}},
    {subject: h.alice.accountId, scope: SCOPE, now: h.clock.now()},
  )
  assert.equal(h.getGithubCalls(), 0, 'passive resource/lease reader performs zero GitHub network calls')
  assert.equal(h.store.snapshot().revision, storeRevBefore, 'passive reader performs zero Store writes')
  assert.deepEqual(h.store.select('SELECT claim_id, state, expires_at, record FROM claims ORDER BY claim_id', [], 100), claimsBefore)
  assert.deepEqual(h.store.select('SELECT resource_key, branch, claim_id, generation FROM claim_leases ORDER BY resource_key', [], 100), leasesBefore)

  assert.equal(facts.leaseStateKnown, true)
  assert.equal(facts.leases.length, 1)
  const l = facts.leases[0]
  assert.equal(l.claimId, claim.claimId)
  assert.equal(l.state, 'HELD')
  assert.equal(l.taskId ?? l.taskKey?.taskId, 'T1')
  assert.ok((l.paths ?? l.writeSet ?? []).some(p => String(p).includes('src/alpha.ts')), 'lease paths include claimed write set: ' + JSON.stringify(l.paths))
  assert.equal(facts.agentConcurrency, 2)
  assert.equal(facts.agentConcurrencySource, 'preferences')

  // Another subject without a preferences row gets the existing bounded default 3.
  const bobFacts = await readContinuityResources({store: h.store}, {subject: h.bob.accountId, scope: SCOPE, now: h.clock.now()})
  assert.equal(bobFacts.agentConcurrency, 3)
  assert.equal(bobFacts.agentConcurrencySource, 'default')

  // Explicit port override wins and is bounded 1..6.
  const overridden = await readContinuityResources(
    {store: h.store, agentConcurrency: async () => 5},
    {subject: h.alice.accountId, scope: SCOPE, now: h.clock.now()},
  )
  assert.equal(overridden.agentConcurrency, 5)
  assert.equal(overridden.agentConcurrencySource, 'port')
})

test('R2 expired lease owner liveness states (unknown/alive/dead/unprobed) map to readiness-consistent coordination blockers', async t => {
  const {readContinuityResources} = await loadResources()
  const {scheduleCoordination} = await loadSchedule()
  const h = await claimsHarness(t)
  const claim = await h.acquireBob('T2', ['src/beta.ts'])
  h.advanceMs(16 * 60 * 1000) // beyond 15-minute default lease TTL; session TTL is 1h

  for (const [probeResult, expectedBlocker] of [
    ['unknown', 'LEASE_OWNER_UNKNOWN'],
    ['alive', 'LEASE_OWNER_ALIVE'],
    ['dead', null],
  ]) {
    const facts = await readContinuityResources(
      {store: h.store, clock: h.clock.now, liveness: {probe: async () => probeResult}},
      {subject: h.alice.accountId, scope: SCOPE, now: h.clock.now()},
    )
    const l = facts.leases.find(x => x.claimId === claim.claimId)
    assert.ok(l, 'expired HELD lease row still present and reported')
    assert.equal(l.ownerState, probeResult)
    const sched = scheduleCoordination({
      scope: SCOPE, now: h.clock.now(),
      tasks: [{taskKey: taskKey('T2'), progress: 'IMPLEMENTED', reconciliation: 'CURRENT', writeSet: ['src/beta.ts']}],
      leases: facts.leases, runs: facts.runs, leaseStateKnown: facts.leaseStateKnown,
    })
    if (expectedBlocker === null) {
      assert.ok(sched.parallelTaskIds.includes('T2'), 'confirmed dead expired lease can be taken over through claim path after re-check')
    } else {
      assert.ok(sched.restrictedTaskIds.includes('T2'))
      assert.ok(sched.restricted.find(x => x.taskId === 'T2').blockers.includes(expectedBlocker))
    }
  }

  // Without a liveness port, expired holder state must default to unknown (never guessed dead or alive).
  const unprobed = await readContinuityResources({store: h.store, clock: h.clock.now}, {subject: h.alice.accountId, scope: SCOPE, now: h.clock.now()})
  assert.equal(unprobed.leases.find(x => x.claimId === claim.claimId)?.ownerState, 'unknown')
  const row = h.store.select('SELECT state FROM claims WHERE claim_id = ?', [claim.claimId], 2)[0]
  assert.equal(row.state, 'HELD', 'expired lease row is never released or mutated by passive coordination reads')
})

test('R3 unfinished attempts block running tasks and derive fresh passive GPU busy state; finished attempts do not', async t => {
  const {readContinuityResources} = await loadResources()
  const {scheduleCoordination} = await loadSchedule()
  const h = await claimsHarness(t)
  insertAttempt(h.store, {accountId: h.alice.accountId, taskId: 'G_RUN', running: true, capabilities: ['gpu'], writeSet: ['src/gpu-run.ts']})
  insertAttempt(h.store, {accountId: h.alice.accountId, taskId: 'G_DONE', running: false, capabilities: ['gpu'], writeSet: ['src/gpu-done.ts'], attemptNo: 2})
  insertAttempt(h.store, {accountId: h.alice.accountId, taskId: 'C_DONE', running: false, capabilities: ['cpu'], writeSet: ['src/c-done.ts'], attemptNo: 3})

  const facts = await readContinuityResources({store: h.store, clock: h.clock.now}, {subject: h.alice.accountId, scope: SCOPE, now: h.clock.now()})
  assert.ok(facts.runs.some(r => r.taskId === 'G_RUN' || r.taskKey?.taskId === 'G_RUN'))
  assert.ok(!facts.runs.some(r => r.taskId === 'G_DONE' || r.taskKey?.taskId === 'G_DONE'), 'finished attempt is not an active running fact')
  const gpuObs = facts.resourceStates.find(r => r.resource === 'gpu')
  assert.ok(gpuObs, 'running GPU-capable attempt yields passive gpu resource observation')
  assert.equal(gpuObs.status, 'busy')
  assert.ok(gpuObs.observedAt, 'derived observation carries observedAt timestamp')

  const sched = scheduleCoordination({
    scope: SCOPE, now: h.clock.now(),
    resourceStates: facts.resourceStates,
    runs: facts.runs,
    tasks: [
      {taskKey: taskKey('G_RUN'), progress: 'IMPLEMENTED', reconciliation: 'CURRENT', writeSet: ['src/gpu-run.ts'], capabilities: ['gpu']},
      {taskKey: taskKey('G_NEXT'), progress: 'IMPLEMENTED', reconciliation: 'CURRENT', writeSet: ['src/gpu-next.ts'], capabilities: ['gpu']},
      {taskKey: taskKey('G_DONE'), progress: 'IMPLEMENTED', reconciliation: 'CURRENT', writeSet: ['src/gpu-done.ts'], capabilities: ['gpu']},
      {taskKey: taskKey('C_DONE'), progress: 'IMPLEMENTED', reconciliation: 'CURRENT', writeSet: ['src/c-done.ts']},
      {taskKey: taskKey('C_OK'), progress: 'IMPLEMENTED', reconciliation: 'CURRENT', writeSet: ['src/c-ok.ts']},
    ],
  })
  assert.ok(sched.restrictedTaskIds.includes('G_RUN'))
  assert.ok(sched.restrictedTaskIds.includes('G_NEXT'), 'GPU occupied by running GPU attempt blocks another GPU task')
  assert.ok(sched.restricted.find(x => x.taskId === 'G_NEXT').blockers.includes('GPU_BUSY'))
  const gDone = sched.restricted.find(x => x.taskId === 'G_DONE')
  assert.ok(gDone && !gDone.blockers.includes('RUNNING_ATTEMPT') && gDone.occupiedBy === null, 'finished GPU attempt itself never blocks or occupies G_DONE')
  assert.ok(sched.parallelTaskIds.includes('C_DONE'), 'task with finished attempt and no current blockers is parallel-eligible')
  assert.ok(sched.parallelTaskIds.includes('C_OK'), 'CPU task still runs while GPU busy')
})

test('R4 plan_events supplies passive writeSet/dependsOn/capabilities specs; injected listResources normalizes status and booleans', async t => {
  const {readContinuityResources} = await loadResources()
  const h = await claimsHarness(t)
  const graph = {
    projectId: 'p1', versionId: 'v1', phase: 'implementation', revision: 1, upstreamDigests: [], policyRevision: 1,
    nodes: [
      {
        key: taskKey('GP1'), rev: 1, goal: 'GPU plan task', dependsOn: [], inputs: [], expected: [], criteria: ['verify:gpu'],
        executor: {mode: 'agent', adapterId: 'local-codex', profileRevision: 1, capabilities: ['gpu'], writeSet: ['src/gpu-plan.ts']},
      },
      {
        key: taskKey('GP2'), rev: 1, goal: 'Depends on GP1', dependsOn: [taskKey('GP1')], inputs: [], expected: [], criteria: [],
        executor: {mode: 'agent', adapterId: 'local-codex', profileRevision: 1, capabilities: [], writeSet: ['src/cpu-plan.ts']},
      },
    ],
  }
  h.store.transact(h.store.snapshot().revision, tx => {
    tx.run('INSERT INTO plan_events(scope, seq, record) VALUES (?,?,?)', ['c10-plan-scope', 1, JSON.stringify({seq: 1, graph, digest: hex64('plan-graph')})])
    return true
  })

  const facts = await readContinuityResources({
    store: h.store,
    listResources: async () => [
      {resource: 'GPU', status: 'BUSY', observedAt: NOW, holder: 'gpu-job-7'},
      {name: 'cpu', busy: false, observedAt: NOW},
    ],
  }, {subject: h.alice.accountId, scope: SCOPE, now: h.clock.now()})

  const gp1 = facts.storeSpecs.find(s => s.taskKey.taskId === 'GP1')
  assert.ok(gp1, 'plan_events node GP1 present in storeSpecs')
  assert.deepEqual(gp1.writeSet, ['src/gpu-plan.ts'])
  assert.ok((gp1.capabilities ?? []).includes('gpu'))
  const gp2 = facts.storeSpecs.find(s => s.taskKey.taskId === 'GP2')
  assert.equal(gp2?.dependsOn?.[0]?.taskId, 'GP1')

  const gpu = facts.resourceStates.find(r => r.resource === 'gpu')
  assert.equal(gpu?.status, 'busy')
  assert.equal(gpu?.holder, 'gpu-job-7')
  const cpu = facts.resourceStates.find(r => r.resource === 'cpu')
  assert.equal(cpu?.status, 'idle')
})

test('R5 failed Store reads surface explicit gaps and leaseStateKnown=false instead of treating unknown as free', async t => {
  const {readContinuityResources} = await loadResources()
  const {scheduleCoordination} = await loadSchedule()
  const failingStore = {
    select(sql) {
      if (/from\s+claims\b|join\s+claims\b/i.test(sql)) throw new Error('SQLITE_BUSY: claims unavailable')
      if (/from\s+preferences\b/i.test(sql)) throw new Error('no such table: preferences')
      if (/from\s+attempts\b/i.test(sql)) throw new Error('SQLITE_IOERR: attempts')
      return []
    },
  }
  const facts = await readContinuityResources({store: failingStore}, {subject: 'acct-1', scope: SCOPE, now: NOW})
  assert.equal(facts.leaseStateKnown, false)
  assert.equal(facts.agentConcurrency, 3)
  assert.ok(facts.gaps.includes('CLAIMS_READ_UNAVAILABLE'), JSON.stringify(facts.gaps))
  assert.ok(facts.gaps.some(g => g.includes('PREFERENCES')), JSON.stringify(facts.gaps))
  assert.ok(facts.gaps.some(g => g.includes('ATTEMPTS')), JSON.stringify(facts.gaps))

  const sched = scheduleCoordination({
    scope: SCOPE, now: NOW,
    tasks: [{taskKey: taskKey('A'), progress: 'IMPLEMENTED', reconciliation: 'CURRENT', writeSet: ['src/a.ts']}],
    leases: facts.leases, runs: facts.runs, leaseStateKnown: facts.leaseStateKnown,
    agentConcurrency: facts.agentConcurrency,
  })
  assert.equal(sched.parallel.length, 0)
  assert.equal(sched.restricted.length, 1)
  assert.ok(sched.restricted[0].blockers.includes('LEASE_STATE_UNKNOWN') || sched.restricted[0].blockers.includes('UNKNOWN_EXECUTION'))
})
