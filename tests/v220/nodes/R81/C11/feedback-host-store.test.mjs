import test from 'node:test'
import assert from 'node:assert/strict'

import {openKnown} from '../../../../../apps/tally-host/src/storage/index.ts'
import {registerMigrations} from '../../../../../apps/tally-host/src/routes/index.ts'
import {createContinuityService} from '../../../../../apps/tally-host/src/continuity/service.ts'
import {Refusal} from '../../../../../apps/tally-host/src/ports/index.ts'
import {
  ORIGIN, NOW, seedRegistry, seedProject, makeRealSessions, taskKey, openTempStore,
} from '../C06/fixtures.mjs'

const loadHostFeedback = () => import('../../../../../apps/tally-host/src/continuity/feedback.ts')
const scope = {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main'}

async function harness(t) {
  const migs = registerMigrations()
  const {store, directory} = openTempStore(t, {migrations: migs})
  const baseSession = makeRealSessions(store, () => NOW)
  const alice = await baseSession.login('alice', true)
  const bob = await baseSession.login('bob', false)
  seedRegistry(store, {repoId: 'r1', rootRef: 'ws-main'})
  seedProject(store, {projectId: 'p1', versionId: 'v1', owner: alice.accountId})
  const service = createContinuityService({
    store, sessions: baseSession.sessions, projects: baseSession.ports.projects,
    repositories: baseSession.ports.repositories, approvedRoots: baseSession.ports.approvedRoots,
    clock: () => NOW,
  }, {origin: ORIGIN})
  const postCtx = (who, extra = {}) => baseSession.ctxFor(who, {method: 'POST', path: '/api/v1/continuity/feedback', ...extra})
  const getCtx = (who, extra = {}) => baseSession.ctxFor(who, {method: 'GET', path: '/api/v1/continuity/feedback', ...extra})
  return {store, directory, migs, baseSession, alice, bob, service, postCtx, getCtx}
}

async function makeSvc(hf, h, extra = {}) {
  return hf.createContinuityFeedbackService({
    service: h.service, store: h.store, sessions: h.baseSession.sessions,
    projects: h.baseSession.ports.projects, clock: () => NOW, ...extra,
  }, {origin: ORIGIN})
}

test('H1 Store-backed feedback survives real close/reopen and keeps dedupe after restart', async t => {
  const hf = await loadHostFeedback()
  const h = await harness(t)
  const svc = await makeSvc(hf, h)

  const okRec = await svc.record(h.postCtx(h.alice), {
    scope, outcome: 'success', evidenceId: 'ev-h1-ok', elementQuery: '去重', elementIds: ['data.text.dedup'],
    reason: '复用验证通过', verification: {status: 'PASS', commandId: 'test:unit'},
  })
  assert.equal(okRec.kind, 'FEEDBACK_RECORDED')
  assert.equal(okRec.recorded, true)
  assert.equal(okRec.deduplicated, false)
  assert.equal(okRec.record.actor, h.alice.accountId)

  const failRec = await svc.record(h.postCtx(h.alice), {
    scope, outcome: 'failure', evidenceId: 'ev-h1-f', reason: '校验失败', verification: {status: 'FAIL'},
  })
  const corrRec = await svc.record(h.postCtx(h.alice), {
    scope, outcome: 'correction', evidenceId: 'ev-h1-f', correctsEventId: failRec.record.feedbackId,
    reason: '人工纠正后复验通过', verification: {status: 'PASS'},
  })
  assert.equal(corrRec.recorded, true)

  const before = await svc.summary(h.getCtx(h.alice), scope)
  assert.equal(before.total, 3)
  assert.equal(before.outcomes.success, 1)
  assert.equal(before.outcomes.failure, 1)
  assert.equal(before.outcomes.correction, 1)
  assert.equal(before.corrections.correctedFailureCount, 1)
  assert.equal(before.corrections.unresolvedFailureCount, 0)

  // Cold close + reopen on the exact same SQLite directory with unchanged migration sequence.
  h.store.close()
  const reopened = openKnown({directory: h.directory, namespace: 'tally', migrations: h.migs})
  assert.equal(reopened.kind, 'opened', JSON.stringify(reopened))
  t.after(() => { try { reopened.store.close() } catch {} })
  assert.equal(reopened.store.snapshot().status, 'writable')

  const reopenedSession = makeRealSessions(reopened.store, () => NOW)
  const reopenedService = createContinuityService({
    store: reopened.store, sessions: reopenedSession.sessions, projects: reopenedSession.ports.projects,
    repositories: reopenedSession.ports.repositories, approvedRoots: reopenedSession.ports.approvedRoots,
    clock: () => NOW,
  }, {origin: ORIGIN})
  const svc2 = await makeSvc(hf, h, {
    store: reopened.store, service: reopenedService, sessions: reopenedSession.sessions, projects: reopenedSession.ports.projects,
  })
  const rGet = (query) => reopenedSession.ctxFor(h.alice, {method: 'GET', path: '/api/v1/continuity/feedback'})
  const rPost = () => reopenedSession.ctxFor(h.alice, {method: 'POST', path: '/api/v1/continuity/feedback'})
  void rGet
  const after = await svc2.summary(rGet(), scope)
  assert.deepEqual(after.records, before.records, 'persisted redacted records identical after cold reopen')
  assert.deepEqual(after.outcomes, before.outcomes)
  assert.deepEqual(after.candidates, before.candidates)

  // Re-submitting same evidence after restart still does not count twice.
  const dup = await svc2.record(rPost(), {
    scope, outcome: 'success', evidenceId: 'ev-h1-ok', reason: '重交同一证据', requestId: 'brand-new-req-after-restart',
  })
  assert.equal(dup.recorded, false)
  assert.equal(dup.deduplicated, true)
  assert.equal(dup.record.feedbackId, okRec.record.feedbackId)
  const afterDup = await svc2.summary(rGet(), scope)
  assert.deepEqual(afterDup, after, 'summary unchanged by duplicate evidence submission')
})

test('H2 requestId idempotency: same key + same body replays, same key + different body refuses 409', async t => {
  const hf = await loadHostFeedback()
  const h = await harness(t)
  const svc = await makeSvc(hf, h)
  const body = {scope, outcome: 'failure', evidenceId: 'ev-h2', reason: '第一次记录', requestId: 'req-h2-fixed'}

  const r1 = await svc.record(h.postCtx(h.alice), body)
  const r2 = await svc.record(h.postCtx(h.alice), {...body})
  assert.equal(r1.recorded, true)
  assert.equal(r2.replayed, true)
  assert.equal(r2.deduplicated, true)
  assert.equal(r2.record.feedbackId, r1.record.feedbackId)

  let conflict = null
  try {
    await svc.record(h.postCtx(h.alice), {...body, reason: '篡改同键不同内容'})
  } catch (e) { conflict = e }
  assert.ok(conflict instanceof Refusal)
  assert.equal(conflict.status, 409)
  assert.equal(conflict.code, 'REQUEST_CONFLICT')

  const sum = await svc.summary(h.getCtx(h.alice), scope)
  assert.equal(sum.total, 1)
  assert.equal(sum.records[0].reason, '第一次记录')
})

test('H3 concurrent submissions of identical evidence never double count (evidence-level and request-level)', async t => {
  const hf = await loadHostFeedback()
  const h = await harness(t)
  const svc = await makeSvc(hf, h)

  // 12 concurrent deliveries of the same evidence with 12 DIFFERENT requestIds -> evidence dedupe under concurrency.
  const results = await Promise.all(Array.from({length: 12}, (_, i) =>
    svc.record(h.postCtx(h.alice), {
      scope, outcome: 'failure', evidenceId: 'ev-concurrent-same', reason: '并发重复证据 #' + i,
      requestId: 'req-conc-diff-' + i,
    })))
  const insertedCount = results.filter(r => r.recorded).length
  assert.equal(insertedCount, 1, 'only one concurrent insert of identical evidence+outcome')
  assert.equal(results.filter(r => r.deduplicated).length, 11)
  assert.equal(insertedCount + results.filter(r => r.deduplicated).length, 12, 'exact partition of 12 submissions')
  assert.equal(new Set(results.map(r => r.record.feedbackId)).size, 1)

  // 12 concurrent submissions with the SAME requestId and same content -> one insert, 11 clean replays, no 409s.
  const sameBody = {scope, outcome: 'success', evidenceId: 'ev-concurrent-req', reason: '同键并发', requestId: 'req-conc-same'}
  const r2 = await Promise.all(Array.from({length: 12}, () => svc.record(h.postCtx(h.alice), {...sameBody})))
  assert.equal(r2.filter(r => r.recorded).length, 1)
  assert.equal(r2.filter(r => r.replayed).length, 11)

  const sum = await svc.summary(h.getCtx(h.alice), scope)
  assert.equal(sum.total, 2)
  assert.equal(sum.outcomes.failure, 1)
  assert.equal(sum.outcomes.success, 1)
})

test('H4 cross-project/version/binding isolation, body actor spoof ignored, CSRF/session/origin enforced', async t => {
  const hf = await loadHostFeedback()
  const h = await harness(t)
  seedProject(h.store, {projectId: 'p2', versionId: 'v2', owner: h.bob.accountId})
  const svc = await makeSvc(hf, h)
  const scopeP2 = {projectId: 'p2', versionId: 'v2', repoId: 'r1', ref: 'main'}

  // Bob's project p2 cannot be read or written by alice.
  for (const fn of [
    () => svc.summary(h.getCtx(h.alice), scopeP2),
    () => svc.record(h.postCtx(h.alice), {scope: scopeP2, outcome: 'success', evidenceId: 'x'}),
  ]) {
    let err = null
    try { await fn() } catch (e) { err = e }
    assert.ok(err instanceof Refusal)
    assert.ok(err.status === 403 || err.status === 404, 'cross-project refused with 403/404, got ' + (err && err.status))
  }

  // Cross-scope taskKey rejected (p2 task inside p1 feedback).
  await assert.rejects(() => svc.record(h.postCtx(h.alice), {
    scope, outcome: 'success', taskKey: taskKey('T_X', 'implementation', 'p2', 'v2'),
  }), e => e instanceof Refusal && e.status === 422 && e.code === 'TASK_OUT_OF_SCOPE')

  // Unknown version rejected.
  await assert.rejects(() => svc.summary(h.getCtx(h.alice), {...scope, versionId: 'v-missing'}),
    e => e instanceof Refusal && e.status === 422 && e.code === 'VERSION_UNKNOWN')

  // Repository mismatch on write rejected.
  await assert.rejects(() => svc.record(h.postCtx(h.alice), {
    scope: {...scope, repoId: 'other-repo'}, outcome: 'success',
  }), e => e instanceof Refusal && e.status === 422 && (e.code === 'REPOSITORY_OUT_OF_SCOPE' || e.code === 'REPOSITORY_UNKNOWN'))

  // Body actor spoof is ignored: server-injected actor wins.
  const spoof = await svc.record(h.postCtx(h.alice), {
    scope, outcome: 'success', evidenceId: 'ev-spoof', actor: h.bob.accountId,
  })
  assert.equal(spoof.record.actor, h.alice.accountId)

  // CSRF missing -> 403 CSRF_REFUSED.
  await assert.rejects(() => svc.record(h.postCtx(h.alice, {csrf: ''}), {scope, outcome: 'success', evidenceId: 'ev-no-csrf'}),
    e => e instanceof Refusal && e.status === 403)

  // Bad origin -> 403.
  await assert.rejects(() => svc.record(h.postCtx(h.alice, {origin: 'https://evil.example.com'}), {scope, outcome: 'success', evidenceId: 'ev-bad-origin'}),
    e => e instanceof Refusal && e.status === 403)

  // Anonymous -> 401 SESSION_REQUIRED.
  await assert.rejects(() => svc.record({request: {method: 'POST', path: '/api/v1/continuity/feedback', origin: ORIGIN, body: {scope, outcome: 'success'}}, traceId: 'tr-anon'}, {scope, outcome: 'success'}),
    e => e instanceof Refusal && e.status === 401)

  // Bob sees none of Alice's p1 feedback in his own summary.
  const bobSum = await svc.summary(h.getCtx(h.bob), scopeP2)
  assert.equal(bobSum.total, 0)
})

test('H5 feedback never mutates C06 snapshots/progress/evidence/handoffs, schema_migrations or opens sessions cleanly', async t => {
  const hf = await loadHostFeedback()
  const h = await harness(t)
  const countRows = (store, table) => Number(store.select(`SELECT count(*) AS n FROM ${table}`, [], 1)[0].n)
  const tables = ['continuity_snapshots', 'continuity_observations', 'continuity_evidence', 'continuity_decisions',
    'continuity_apply_receipts', 'continuity_handoffs', 'continuity_watermarks', 'attempts', 'claims']
  const beforeCounts = Object.fromEntries(tables.map(tb => [tb, countRows(h.store, tb)]))
  const beforeMigRows = countRows(h.store, 'schema_migrations')
  const beforeScopeState = h.store.select('SELECT count(*) AS n FROM continuity_scope_state', [], 1)[0].n

  const svc = await makeSvc(hf, h)
  for (let i = 0; i < 6; i++) {
    await svc.record(h.postCtx(h.alice), {
      scope, outcome: i % 2 === 0 ? 'failure' : 'correction', evidenceId: 'ev-ni-' + i,
      reason: '归档但绝不升级任务状态 ' + i, taskKey: taskKey('T1'),
    })
  }
  await svc.summary(h.getCtx(h.alice), scope)
  await svc.exportCandidates(h.postCtx(h.alice), {...scope, format: 'json'})

  for (const tb of tables) {
    assert.equal(countRows(h.store, tb), beforeCounts[tb], tb + ' row count unchanged by feedback')
  }
  assert.equal(h.store.select('SELECT count(*) AS n FROM continuity_scope_state', [], 1)[0].n, beforeScopeState)
  assert.equal(countRows(h.store, 'schema_migrations'), beforeMigRows, 'no ad-hoc migration rows inserted')

  // Cold reopen still passes Store identity/migration prefix verification (not isolated).
  h.store.close()
  const reopened = openKnown({directory: h.directory, namespace: 'tally', migrations: h.migs})
  assert.equal(reopened.kind, 'opened', 'reopen after feedback is not isolated: ' + JSON.stringify(reopened))
  assert.equal(reopened.store.snapshot().status, 'writable')
  reopened.store.close()
})
