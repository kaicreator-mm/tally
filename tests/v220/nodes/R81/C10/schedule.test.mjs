import test from 'node:test'
import assert from 'node:assert/strict'

const NOW = '2026-12-25T12:00:00.000Z'
const SCOPE = {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main'}
const k = (taskId, extra = {}) => ({projectId: 'p1', versionId: 'v1', phase: 'implementation', taskId, ...extra})

const load = () => import('../../../../../packages/tally-engineering-business/src/continuity/schedule.ts')

const openTask = (taskId, extra = {}) => ({
  taskKey: k(taskId), progress: 'IMPLEMENTED', reconciliation: 'CURRENT', writeSet: [`src/${taskId.toLowerCase()}.ts`], ...extra,
})

const itemById = (list, id) => list.find(x => x.taskId === id || x.taskKey?.taskId === id)

test('S1 normal: parallel independent tasks listed; dependent on open task restricted with traceable blockers; pure and deterministic', async () => {
  const {scheduleCoordination, summarizeSchedule, encodeScheduleBasis, decodeScheduleBasis, scheduleSummaryOf} = await load()
  const input = {
    scope: SCOPE, now: NOW, lang: 'zh', agentConcurrency: 3,
    tasks: [
      {taskKey: k('T0'), progress: 'VERIFIED', reconciliation: 'CURRENT', writeSet: ['src/base.ts']},
      openTask('A', {writeSet: ['src/a.ts'], dependsOn: [k('T0')]}),
      openTask('B', {writeSet: ['src/b.ts'], dependsOn: []}),
      openTask('C', {writeSet: ['src/c/'], dependsOn: [k('T0')]}),
      openTask('D', {writeSet: ['src/d.ts'], dependsOn: [k('A')]}),
    ],
  }
  const snapshotBefore = structuredClone(input)
  const r = scheduleCoordination(input)
  assert.deepEqual(input, snapshotBefore, 'scheduleCoordination never mutates caller input')
  assert.deepEqual(r.parallelTaskIds, ['A', 'B', 'C'])
  assert.deepEqual(r.recommendedTaskIds, ['A', 'B', 'C'])
  assert.deepEqual(r.restrictedTaskIds, ['D'])
  assert.ok(r.completedTaskIds.includes('T0'))
  const d = itemById(r.restricted, 'D')
  assert.ok(d.blockers.includes('DEPENDENCY_UNVERIFIED'))
  assert.ok(d.basis.some(b => b.includes('A')), 'blocker basis cites blocking dependency A: ' + JSON.stringify(d.basis))
  assert.ok(d.reasons.length > 0)
  for (const p of r.parallel) {
    assert.equal(p.blockers.length, 0)
    assert.equal(p.ready, true)
    assert.equal(p.executable, false)
    assert.equal(p.autoApplicable, false)
    assert.equal(p.reCheckRequired, true, 'actual execution always re-checks claims/leases/readiness')
  }
  assert.equal(r.readOnly, true)
  assert.equal(r.dispatched, false)
  assert.equal(r.executed, false)
  assert.equal(r.leasesReleased, 0)
  assert.equal(r.networkScanned, false)

  const r2 = scheduleCoordination(structuredClone(input))
  assert.deepEqual(r2, r, 'identical semantic input produces deep-equal result')
  const summary = summarizeSchedule(r)
  assert.equal('checkedAt' in summary, false, 'summary excludes wall-clock checkedAt for cross-request determinism')
  assert.deepEqual(decodeScheduleBasis([encodeScheduleBasis(summary)]), summary)
  assert.deepEqual(decodeScheduleBasis(['noise', encodeScheduleBasis(summary)]), summary)
  assert.equal(decodeScheduleBasis(['c10.schedule={broken']), null)
  assert.deepEqual(scheduleSummaryOf({status: 'ok', schedule: summary, basis: []})?.parallelTaskIds, ['A', 'B', 'C'])
  assert.deepEqual(scheduleSummaryOf({status: 'ok', basis: [encodeScheduleBasis(summary)]})?.parallelTaskIds, ['A', 'B', 'C'])
  assert.equal(scheduleSummaryOf({status: 'ok', basis: ['nothing']}), null)
})

test('S2 same write-set conflicts: active holder conflict and ready-pair overlap never run concurrently', async () => {
  const {scheduleCoordination} = await load()
  // (a) Active lease held on src/shared/a.ts by T1; T2 writes the exact same file; T3 writes a disjoint path.
  const r = scheduleCoordination({
    scope: SCOPE, now: NOW,
    tasks: [
      openTask('T1', {writeSet: ['src/shared/a.ts']}),
      openTask('T2', {writeSet: ['src/shared/a.ts']}),
      openTask('T3', {writeSet: ['src/other.ts']}),
    ],
    leases: [{
      claimId: 'cl-shared-1', taskKey: k('T1'), taskId: 'T1', subject: 'bob', state: 'HELD', ownerState: 'alive',
      expiresAt: '2026-12-25T12:15:00.000Z', paths: ['src/shared/a.ts'], repoId: 'r1', ref: 'main',
    }],
  })
  assert.deepEqual(r.parallelTaskIds, ['T3'])
  assert.deepEqual(r.recommendedTaskIds, ['T3'])
  const t1 = itemById(r.restricted, 'T1')
  assert.ok(t1.blockers.includes('ACTIVE_LEASE') && t1.blockers.includes('LEASE_HELD'))
  assert.equal(t1.occupiedBy, 'cl-shared-1')
  const t2 = itemById(r.restricted, 'T2')
  assert.ok(t2.blockers.includes('WRITE_SET_CONFLICT'), JSON.stringify(t2.blockers))
  assert.ok(t2.basis.some(b => b.startsWith('writeSetOverlap=') && b.includes('src/shared')), JSON.stringify(t2.basis))
  assert.ok(t2.conflictsWith.includes('T1') || t2.basis.some(b => b.includes('cl-shared-1')), 'basis cites holder task or lease')

  // (b) Two otherwise-ready candidates with overlapping directory/file write sets are never both in parallel.
  const r2 = scheduleCoordination({
    scope: SCOPE, now: NOW,
    tasks: [
      openTask('U1', {writeSet: ['src/shared/mod.ts']}),
      openTask('U2', {writeSet: ['src/shared/']}),
      openTask('U3', {writeSet: ['src/disjoint.ts']}),
    ],
  })
  assert.deepEqual(r2.parallelTaskIds, ['U1', 'U3'])
  assert.deepEqual(r2.restrictedTaskIds, ['U2'])
  const u2 = itemById(r2.restricted, 'U2')
  assert.ok(u2.blockers.includes('WRITE_SET_CONFLICT'))
  assert.ok(u2.basis.some(b => b.includes('U1')), 'basis names the parallel task U1 it conflicts with')
  assert.ok(u2.reasons.length > 0)
  assert.ok(!r2.recommendedTaskIds.includes('U2'))
})

test('S3 active, released and expired leases follow existing readiness owner-state semantics and never release leases', async () => {
  const {scheduleCoordination} = await load()
  const leases = [
    {claimId: 'cl-live', taskKey: k('L1'), taskId: 'L1', subject: 'bob', state: 'HELD', ownerState: 'alive', expiresAt: '2026-12-25T12:15:00.000Z', paths: ['src/l1.ts']},
    {claimId: 'cl-released', taskKey: k('L2'), taskId: 'L2', state: 'RELEASED', expiresAt: '2026-12-25T12:15:00.000Z', paths: ['src/l2.ts']},
    {claimId: 'cl-exp-unknown', taskKey: k('L3'), taskId: 'L3', state: 'HELD', ownerState: 'unknown', expiresAt: '2026-12-25T11:00:00.000Z', paths: ['src/l3.ts']},
    {claimId: 'cl-exp-alive', taskKey: k('L4'), taskId: 'L4', state: 'HELD', ownerState: 'alive', expiresAt: '2026-12-25T11:00:00.000Z', paths: ['src/l4.ts']},
    {claimId: 'cl-exp-dead', taskKey: k('L5'), taskId: 'L5', state: 'HELD', ownerState: 'dead', expiresAt: '2026-12-25T11:00:00.000Z', paths: ['src/l5.ts']},
  ]
  const before = structuredClone(leases)
  const r = scheduleCoordination({
    scope: SCOPE, now: NOW,
    tasks: ['L1', 'L2', 'L3', 'L4', 'L5'].map(id => openTask(id, {writeSet: [`src/${id.toLowerCase()}.ts`]})),
    leases,
  })
  assert.deepEqual(leases, before, 'input leases are never mutated or released')
  assert.equal(r.leasesReleased, 0)
  const l1 = itemById(r.restricted, 'L1')
  assert.ok(l1.blockers.includes('ACTIVE_LEASE') && l1.blockers.includes('LEASE_HELD'))
  assert.equal(l1.executionStatus, 'leased')
  assert.ok(r.parallelTaskIds.includes('L2'), 'RELEASED lease does not block')
  const l3 = itemById(r.restricted, 'L3')
  assert.ok(l3.blockers.includes('LEASE_OWNER_UNKNOWN') && l3.blockers.includes('UNKNOWN_EXECUTION'))
  assert.equal(l3.executionStatus, 'unknown')
  const l4 = itemById(r.restricted, 'L4')
  assert.ok(l4.blockers.includes('LEASE_OWNER_ALIVE'), JSON.stringify(l4.blockers))
  assert.ok(!l4.blockers.includes('LEASE_HELD'), 'expired lease is not reported as unexpired HELD')
  assert.ok(r.parallelTaskIds.includes('L5'), 'expired lease with confirmed dead owner does not block parallel recommendation (claim path re-checks at execution)')
  assert.ok(r.leases.active >= 1 && r.leases.expired >= 3)
})

test('S4 unknown execution (explicit, unknown run status, unreadable lease state) stays restricted and recommends independent work', async () => {
  const {scheduleCoordination} = await load()
  const r = scheduleCoordination({
    scope: SCOPE, now: NOW,
    tasks: [openTask('U1'), openTask('U2', {writeSet: ['src/u2.ts']}), openTask('CLEAN', {writeSet: ['src/clean.ts']})],
    unknownExecutionTaskIds: ['U1'],
    runs: [{attemptId: 'att-unknown-1', taskId: 'U2', taskKey: k('U2'), status: 'UNKNOWN', finished: false, writeSet: ['src/u2.ts']}],
  })
  assert.ok(itemById(r.restricted, 'U1').blockers.includes('UNKNOWN_EXECUTION'))
  assert.ok(itemById(r.restricted, 'U2').blockers.includes('UNKNOWN_EXECUTION'))
  assert.deepEqual(r.parallelTaskIds, ['CLEAN'])
  assert.deepEqual(r.recommendedTaskIds, ['CLEAN'])

  const unknownLeases = scheduleCoordination({
    scope: SCOPE, now: NOW, leaseStateKnown: false, leaseRefs: ['cl-hidden-1'],
    tasks: [openTask('A'), openTask('B')],
  })
  assert.equal(unknownLeases.parallel.length, 0)
  assert.equal(unknownLeases.restricted.length, 2)
  assert.ok(unknownLeases.gaps.includes('LEASE_FACTS_UNKNOWN'))
  for (const item of unknownLeases.restricted) {
    assert.ok(item.blockers.includes('LEASE_STATE_UNKNOWN') || item.blockers.includes('UNKNOWN_EXECUTION'))
    assert.ok(item.basis.length > 0 && item.reasons.length > 0)
  }
})

test('S5 GPU busy and GPU unknown keep GPU tasks restricted, recommend independent CPU work, never dependent work', async () => {
  const {scheduleCoordination} = await load()
  const tasks = [
    openTask('G1', {requiresGpu: true, writeSet: ['src/g1.ts']}),
    openTask('G2', {capabilities: ['gpu'], writeSet: ['src/g2.ts']}),
    openTask('C1', {writeSet: ['src/c1.ts']}),
    openTask('C2_DEP', {writeSet: ['src/c2.ts'], dependsOn: [k('G1')]}),
  ]
  const busy = scheduleCoordination({
    scope: SCOPE, now: NOW, lang: 'en', tasks,
    resourceStates: [{resource: 'gpu', status: 'busy', observedAt: '2026-12-25T11:59:50.000Z', holder: 'external-render-job'}],
  })
  assert.deepEqual(busy.parallelTaskIds, ['C1'])
  assert.deepEqual(busy.recommendedTaskIds, ['C1'])
  for (const id of ['G1', 'G2']) {
    const item = itemById(busy.restricted, id)
    assert.ok(item, id + ' retained in restricted')
    assert.ok(item.blockers.includes('RESOURCE_BUSY') && item.blockers.includes('GPU_BUSY'), id + ' blockers: ' + item.blockers.join(','))
  }
  assert.ok(itemById(busy.restricted, 'G1').basis.includes('resource=gpu:busy'))
  assert.ok(itemById(busy.restricted, 'G1').basis.some(b => b.includes('external-render-job')))
  const g1EnReason = itemById(busy.restricted, 'G1').reasons.join(' ')
  assert.match(g1EnReason, /GPU/i)
  assert.match(g1EnReason, /busy/i)
  assert.ok(itemById(busy.restricted, 'C2_DEP').blockers.includes('DEPENDENCY_UNVERIFIED'), 'CPU task depending on restricted GPU task is not recommended')
  assert.equal(busy.resources.find(x => x.resource === 'gpu')?.status, 'busy')

  for (const resourceStates of [[], [{resource: 'gpu', status: 'unknown', observedAt: '2026-12-25T11:59:55.000Z'}]]) {
    const unk = scheduleCoordination({
      scope: SCOPE, now: NOW, lang: 'zh',
      tasks: [openTask('G1', {resources: ['gpu'], writeSet: ['src/g1.ts']}), openTask('C1', {writeSet: ['src/c1.ts']})],
      resourceStates,
    })
    const g1 = itemById(unk.restricted, 'G1')
    assert.ok(g1.blockers.includes('RESOURCE_UNKNOWN') && g1.blockers.includes('GPU_STATE_UNKNOWN'), JSON.stringify(g1.blockers))
    assert.deepEqual(unk.parallelTaskIds, ['C1'])
  }
})

test('S6 stale state: stale/expired idle resource observation never proves idle; stale snapshot/revision blocks parallel', async () => {
  const {scheduleCoordination} = await load()
  const tasks = [openTask('G1', {requiresGpu: true, writeSet: ['src/g1.ts']}), openTask('C1', {writeSet: ['src/c1.ts']})]
  for (const gpuState of [
    {resource: 'gpu', status: 'idle', observedAt: '2026-12-25T11:00:00.000Z'},
    {resource: 'gpu', status: 'idle', observedAt: '2026-12-25T11:59:50.000Z', expiresAt: '2026-12-25T11:59:00.000Z'},
  ]) {
    const r = scheduleCoordination({scope: SCOPE, now: NOW, tasks, resourceStates: [gpuState]})
    assert.equal(r.resources.find(x => x.resource === 'gpu')?.status, 'stale')
    const g1 = itemById(r.restricted, 'G1')
    assert.ok(g1.blockers.includes('RESOURCE_STATE_STALE') && g1.blockers.includes('STALE_STATE'), JSON.stringify(g1.blockers))
    assert.deepEqual(r.parallelTaskIds, ['C1'], 'stale GPU observation never blocks independent CPU task')
  }
  const freshIdle = scheduleCoordination({
    scope: SCOPE, now: NOW, tasks,
    resourceStates: [{resource: 'gpu', status: 'idle', observedAt: '2026-12-25T11:59:55.000Z'}],
  })
  assert.equal(freshIdle.resources.find(x => x.resource === 'gpu')?.status, 'idle')
  assert.deepEqual(freshIdle.parallelTaskIds.sort(), ['C1', 'G1'])

  for (const staleFields of [
    {stale: true},
    {stateObservedAt: '2026-12-25T10:00:00.000Z', stateTtlMs: 60_000},
    {expectedRevision: 3, revision: 4},
  ]) {
    const sr = scheduleCoordination({scope: SCOPE, now: NOW, tasks: [openTask('C1'), openTask('C2', {writeSet: ['src/c2.ts']})], ...staleFields})
    assert.equal(sr.staleState, true, JSON.stringify(staleFields))
    assert.ok(sr.gaps.includes('STALE_STATE'))
    assert.equal(sr.parallel.length, 0)
    assert.ok(sr.restricted.every(x => x.blockers.includes('STALE_STATE')))
  }
})

test('S7 prerequisite change blocks direct and transitive dependents with basis, never unrelated independent work', async () => {
  const {scheduleCoordination} = await load()
  const r = scheduleCoordination({
    scope: SCOPE, now: NOW, lang: 'zh',
    tasks: [
      openTask('P', {writeSet: ['src/p.ts']}),
      openTask('M', {writeSet: ['src/m.ts'], dependsOn: [k('P')]}),
      openTask('N', {writeSet: ['src/n.ts'], dependsOn: [k('M')]}),
      openTask('I', {writeSet: ['src/i.ts'], dependsOn: []}),
    ],
    prerequisiteChanges: [{taskKey: k('P'), reason: 'contract-input-changed', changedPaths: ['src/contract.ts']}],
  })
  for (const id of ['P', 'M', 'N']) {
    const item = itemById(r.restricted, id)
    assert.ok(item, id + ' is restricted by prerequisite change')
    assert.ok(item.blockers.includes('PREREQUISITE_CHANGED'), id + ' blockers: ' + item.blockers.join(','))
    assert.ok(item.basis.some(b => b.includes('P')), 'basis names changed prerequisite P: ' + item.basis.join(' '))
  }
  const p = itemById(r.restricted, 'P')
  assert.ok(p.basis.some(b => b.includes('contract-input-changed') || b.includes('src/contract.ts')), 'own change cites reason/path')
  assert.deepEqual(r.parallelTaskIds, ['I'])
  assert.deepEqual(r.recommendedTaskIds, ['I'], 'recommend work that does not depend on changed prerequisite')

  const staleDep = scheduleCoordination({
    scope: SCOPE, now: NOW,
    tasks: [
      {taskKey: k('P'), progress: 'VERIFIED', reconciliation: 'STALE', writeSet: ['src/p.ts']},
      openTask('M', {writeSet: ['src/m.ts'], dependsOn: [k('P')]}),
    ],
  })
  const m = itemById(staleDep.restricted, 'M')
  assert.ok(m.blockers.includes('DEPENDENCY_UNVERIFIED') && m.blockers.includes('PREREQUISITE_CHANGED'))

  const planDrift = scheduleCoordination({
    scope: SCOPE, now: NOW,
    planDigest: 'e'.repeat(64), expectedPlanDigest: 'f'.repeat(64),
    tasks: [openTask('I1')],
  })
  assert.ok(itemById(planDrift.restricted, 'I1')?.blockers.includes('PREREQUISITE_CHANGED'), 'plan digest change marks open candidates PREREQUISITE_CHANGED')
})

test('S8 handoff changes handoff state only; execution recheck required; agentConcurrency bounds parallel wave and counts active executors', async () => {
  const {scheduleCoordination} = await load()
  const r = scheduleCoordination({
    scope: SCOPE, now: NOW, lang: 'zh', agentConcurrency: 3,
    tasks: [openTask('H1', {writeSet: ['src/h1.ts']}), openTask('H2', {writeSet: ['src/h2.ts']})],
    handoffs: [{handoffId: 'ho-1', taskKey: k('H1'), state: 'EXPORTED', writeSet: ['src/h1.ts']}],
  })
  assert.equal(r.handoffOnlyChangesState, true)
  assert.equal(r.handoffs.open, 1)
  assert.equal(r.handoffs.executionAssumed, false)
  assert.equal(r.handoffs.recheckRequired, true)
  assert.ok(r.gaps.includes('HANDOFF_EXECUTION_RECHECK_REQUIRED'))
  const h1 = itemById(r.restricted, 'H1')
  assert.ok(h1.blockers.includes('ACTIVE_HANDOFF_CHECK_REQUIRED') && h1.blockers.includes('UNKNOWN_EXECUTION'))
  assert.equal(h1.handoffId, 'ho-1')
  assert.equal(h1.handoffState, 'EXPORTED')
  assert.equal(h1.reCheckRequired, true)
  assert.equal(h1.executable, false)
  assert.ok(h1.reasons.some(x => /重新检查|重查|recheck|re-check/i.test(x)), 'reason explains execution must be re-checked: ' + h1.reasons.join(' '))
  assert.deepEqual(r.parallelTaskIds, ['H2'])

  const cap1 = scheduleCoordination({
    scope: SCOPE, now: NOW, agentConcurrency: 1,
    tasks: [openTask('A'), openTask('B', {writeSet: ['src/b-other.ts']})],
  })
  assert.equal(cap1.agentConcurrency, 1)
  assert.deepEqual(cap1.parallelTaskIds, ['A'])
  const bCap = itemById(cap1.restricted, 'B')
  assert.ok(bCap.blockers.includes('AGENT_CONCURRENCY_LIMIT'))
  assert.ok(bCap.basis.some(b => b.includes('agentConcurrency')))

  const occupied = scheduleCoordination({
    scope: SCOPE, now: NOW, agentConcurrency: 2,
    tasks: [openTask('NEW1'), openTask('R1'), openTask('R2')],
    runs: [
      {attemptId: 'run-1', taskId: 'R1', taskKey: k('R1'), status: 'RUNNING', finished: false, writeSet: ['src/r1.ts']},
      {attemptId: 'run-2', taskId: 'R2', taskKey: k('R2'), status: 'RUNNING', finished: false, writeSet: ['src/r2.ts']},
    ],
  })
  assert.equal(occupied.activeExecutorCount, 2)
  assert.equal(occupied.availableSlots, 0)
  assert.ok(itemById(occupied.restricted, 'NEW1').blockers.includes('AGENT_CONCURRENCY_LIMIT'))

  assert.equal(scheduleCoordination({scope: SCOPE, now: NOW, agentConcurrency: 99, tasks: [openTask('A')]}).agentConcurrency, 3)
  assert.equal(scheduleCoordination({scope: SCOPE, now: NOW, agentConcurrency: 0, tasks: [openTask('A')]}).agentConcurrency, 3)
})

test('S9 boundaries: cross-scope deps excluded/reported, dependency cycles terminate, hostile text sanitized, pairwise parallel disjoint', async () => {
  const {scheduleCoordination, schedulePathsOverlap} = await load()
  assert.equal(schedulePathsOverlap('src/A.ts', 'src/a.ts'), true)
  assert.equal(schedulePathsOverlap('src/a', 'src/ab'), false)
  assert.equal(schedulePathsOverlap('src/shared/', 'src/shared/file.ts'), true)

  const r = scheduleCoordination({
    scope: SCOPE, now: NOW,
    tasks: [
      openTask('X1', {dependsOn: [k('OTHER', {versionId: 'v2'})]}),
      openTask('CY1', {dependsOn: [k('CY2')]}),
      openTask('CY2', {dependsOn: [k('CY1')]}),
      {taskKey: k('FOREIGN', {projectId: 'other-project'}), progress: 'IMPLEMENTED', reconciliation: 'CURRENT', writeSet: ['src/foreign.ts']},
      openTask('HOSTILE', {writeSet: ['src/hostile.ts']}),
    ],
    prerequisiteChanges: [{taskKey: k('HOSTILE'), reason: '<script>alert(1)</script> token=ghp_abcdefghijklmnopqrstuvwx'}],
  })
  const x1 = itemById(r.restricted, 'X1')
  assert.ok(x1.blockers.includes('CROSS_SCOPE_DEPENDENCY') && x1.blockers.includes('DEPENDENCY_UNVERIFIED'))
  assert.ok(itemById(r.restricted, 'CY1').blockers.includes('DEPENDENCY_CYCLE'))
  assert.ok(itemById(r.restricted, 'CY2').blockers.includes('DEPENDENCY_CYCLE'))
  assert.equal(itemById(r.parallel, 'FOREIGN'), undefined)
  assert.equal(itemById(r.restricted, 'FOREIGN'), undefined)
  const serialized = JSON.stringify(r)
  assert.equal(serialized.includes('<script>'), false, 'raw HTML never emitted in schedule reasons/basis')
  assert.equal(serialized.includes('ghp_abcdefghijklmnopqrstuvwx'), false, 'credential-like tokens never emitted verbatim')

  // Parallel pairwise disjointness stress check across overlapping directory/file paths.
  const many = scheduleCoordination({
    scope: SCOPE, now: NOW, agentConcurrency: 6,
    tasks: [
      openTask('P1', {writeSet: ['pkg/a']}),
      openTask('P2', {writeSet: ['pkg/a/file.ts']}),
      openTask('P3', {writeSet: ['pkg/b/file.ts']}),
      openTask('P4', {writeSet: ['pkg/b']}),
      openTask('P5', {writeSet: ['pkg/c']}),
    ],
  })
  for (let i = 0; i < many.parallel.length; i++) {
    for (let j = i + 1; j < many.parallel.length; j++) {
      for (const a of many.parallel[i].writeSet) for (const b of many.parallel[j].writeSet) {
        assert.equal(schedulePathsOverlap(a, b), false, `parallel pair overlaps: ${a} vs ${b}`)
      }
    }
  }
  assert.ok(many.parallel.length >= 2)
})
