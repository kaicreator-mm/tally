import test from 'node:test'
import assert from 'node:assert/strict'
import {world,dataRows} from './helpers.mjs'
import {join} from 'node:path'
import {killWorkers, ok, sleep, terminateWorkers} from './transport-helpers.mjs'

const RUN_LOCK = 'ab'.repeat(32)

test('G01-29 same-revision concurrent submit is idempotent for the same plan and 409 busy for another plan (test Store)', async t => {
  const w = await world(t, {r11: {devices: ['cpu-0']}})
  killWorkers(t, join(w.directory, 'r11'))
  const read = ok(await w.r11.get(w.scope))
  const plan = ok(await w.r11.post(w.scope, {action: 'plan', revision: read.revision, kind: 'cpu-fixture', runLock: RUN_LOCK,
    steps: 2, checkpointAt: 1, holdAfterCheckpoint: true, taskId: 'p1', device: 'cpu-0'}))
  const [a, b] = await Promise.all([
    w.r11.post(w.scope, {action: 'submit', revision: plan.revision, planId: plan.planId, confirm: true}),
    w.r11.post(w.scope, {action: 'submit', revision: plan.revision, planId: plan.planId, confirm: true}),
  ])
  assert.notEqual(a.status, 500, JSON.stringify(a.body))
  assert.notEqual(b.status, 500, JSON.stringify(b.body))
  assert.deepEqual([a.status, b.status].sort((x, y) => x - y), [200, 200], JSON.stringify([a.body, b.body]))
  assert.equal(a.body.effect, b.body.effect)
  assert.equal(a.body.attempt, 1)
  assert.equal(b.body.attempt, 1)
  assert.ok(['running', 'waiting', 'complete'].includes(a.body.state), JSON.stringify(a.body))
  assert.equal(dataRows(w.store, 'SELECT effect FROM domain_attempts').length, 1)
  assert.equal(dataRows(w.store, 'SELECT effect FROM r11_workers').length, 1)
  assert.equal(dataRows(w.store, 'SELECT device FROM r11_worker_leases').length, 1)
  assert.equal(dataRows(w.store, "SELECT type FROM r11_worker_timeline WHERE effect=? AND type='SUBMIT'", [a.body.effect]).length, 1)
  assert.equal(ok(await w.r11.get(w.scope)).revision, 2, 'concurrent duplicate must not bump twice')
  terminateWorkers(join(w.directory, 'r11'))
  // Different plans on the same device at the same revision: one wins, the other is 409 CONFLICT (never 500).
  const w2 = await world(t, {r11: {devices: ['cpu-0']}})
  killWorkers(t, join(w2.directory, 'r11'))
  const read2 = ok(await w2.r11.get(w2.scope))
  const p1 = ok(await w2.r11.post(w2.scope, {action: 'plan', revision: read2.revision, kind: 'cpu-fixture', runLock: RUN_LOCK,
    steps: 2, checkpointAt: 1, holdAfterCheckpoint: true, taskId: 'p1', device: 'cpu-0'}))
  const p2 = ok(await w2.r11.post(w2.scope, {action: 'plan', revision: p1.revision, kind: 'cpu-fixture', runLock: 'cd'.repeat(32),
    steps: 2, checkpointAt: 1, holdAfterCheckpoint: true, taskId: 'p2', device: 'cpu-0'}))
  const [x, y] = await Promise.all([
    w2.r11.post(w2.scope, {action: 'submit', revision: p2.revision, planId: p1.planId, confirm: true}),
    w2.r11.post(w2.scope, {action: 'submit', revision: p2.revision, planId: p2.planId, confirm: true}),
  ])
  assert.notEqual(x.status, 500, JSON.stringify(x.body))
  assert.notEqual(y.status, 500, JSON.stringify(y.body))
  assert.deepEqual([x.status, y.status].sort((m, n) => m - n), [200, 409], JSON.stringify([x.body, y.body]))
  const conflict = x.status === 409 ? x : y
  assert.equal(conflict.body.error?.code, 'CONFLICT')
  assert.equal(dataRows(w2.store, 'SELECT effect FROM domain_attempts').length, 1)
  assert.equal(dataRows(w2.store, 'SELECT effect FROM r11_workers').length, 1)
  assert.equal(dataRows(w2.store, 'SELECT device FROM r11_worker_leases').length, 1)
  const plans = dataRows(w2.store, 'SELECT id,state,effect FROM r11_plans ORDER BY created_at,id')
  assert.equal(plans.filter(row => row.state === 'submitted').length, 1)
  assert.equal(plans.filter(row => row.state === 'planned' && row.effect === null).length, 1)
  terminateWorkers(join(w2.directory, 'r11'))
})

test('G01-30 concurrent chatConfirm at the same revision is idempotent and never creates two task receipts', async t => {
  const w = await world(t, {r11: {devices: ['cpu-0']}})
  const read = ok(await w.r11.get(w.scope))
  const sent = ok(await w.r11.post(w.scope, {action: 'chatSend', revision: read.revision, messageId: 'm1',
    text: '导入 MM-Dict FIT', timeZone: 'Asia/Shanghai', ttlMs: 3 * 24 * 60 * 60 * 1000}))
  const proposal = sent.cards[0].proposalId
  const [a, b] = await Promise.all([
    w.r11.post(w.scope, {action: 'chatConfirm', revision: sent.revision, proposalId: proposal}),
    w.r11.post(w.scope, {action: 'chatConfirm', revision: sent.revision, proposalId: proposal}),
  ])
  assert.notEqual(a.status, 500, JSON.stringify(a.body))
  assert.notEqual(b.status, 500, JSON.stringify(b.body))
  assert.deepEqual([a.status, b.status].sort((x, y) => x - y), [200, 200], JSON.stringify([a.body, b.body]))
  assert.equal(a.body.taskId, b.body.taskId)
  assert.equal(a.body.autoStart, false)
  assert.equal(dataRows(w.store, 'SELECT task_id FROM r11_task_receipts').length, 1)
  const view = ok(await w.r11.get(w.scope))
  assert.equal(view.revision, sent.revision + 1, 'single confirm must bump revision once')
  assert.equal(view.chat.tasks.length, 1)
  assert.equal(view.chat.proposals.find(card => card.proposalId === proposal).status, 'consumed')
  await sleep(10)
})
