import test from 'node:test'
import assert from 'node:assert/strict'
import {recipe as baseRecipe, fit as baseFit, dev as baseDev} from '../D01/fixture.mjs'
import {world,dataRows} from './helpers.mjs'
import {fixedPlanBody, fixedRun, ok} from './transport-helpers.mjs'

test('G01-34 preflight executes external occupancy checks and reports work-dir containment without ledger side effects', async t => {
  let probes = 0
  const occupied = await world(t, {r11: {devices: ['cpu-0'],
    inspectExternal: async () => { probes += 1; return [{pid: 4242, birth: '1700000000000'}] }}})
  const run1 = fixedRun(occupied)
  const read1 = ok(await occupied.r11.get(occupied.scope))
  const plan1 = ok(await occupied.r11.post(occupied.scope, {action: 'plan', revision: read1.revision,
    ...fixedPlanBody(run1, baseRecipe, baseFit, baseDev)}))
  ok(await occupied.r11.post(occupied.scope, {action: 'preflight', revision: plan1.revision, planId: plan1.planId}), 409)
  ok(await occupied.r11.post(occupied.scope, {action: 'train', revision: plan1.revision, planId: plan1.planId, confirm: true}), 409)
  ok(await occupied.r11.post(occupied.scope, {action: 'submit', revision: plan1.revision, planId: plan1.planId, confirm: true}), 409)
  assert.ok(probes >= 2, 'preflight and submit must both probe external occupancy')
  assert.equal(dataRows(occupied.store, 'SELECT effect FROM domain_attempts').length, 0)
  assert.equal(dataRows(occupied.store, 'SELECT effect FROM r11_workers').length, 0)
  assert.equal(dataRows(occupied.store, 'SELECT device FROM r11_worker_leases').length, 0)
  assert.equal(dataRows(occupied.store, 'SELECT seq FROM r11_worker_timeline').length, 0)

  const broken = await world(t, {r11: {devices: ['cpu-0'], inspectExternal: async () => { throw Error('probe-failed') }}})
  const run2 = fixedRun(broken)
  const read2 = ok(await broken.r11.get(broken.scope))
  const plan2 = ok(await broken.r11.post(broken.scope, {action: 'plan', revision: read2.revision,
    ...fixedPlanBody(run2, baseRecipe, baseFit, baseDev)}))
  ok(await broken.r11.post(broken.scope, {action: 'preflight', revision: plan2.revision, planId: plan2.planId}), 409)
  ok(await broken.r11.post(broken.scope, {action: 'submit', revision: plan2.revision, planId: plan2.planId, confirm: true}), 409)
  assert.equal(dataRows(broken.store, 'SELECT effect FROM domain_attempts').length, 0)

  const clean = await world(t, {r11: {devices: ['cpu-0'], inspectExternal: async () => []}})
  const run3 = fixedRun(clean)
  const read3 = ok(await clean.r11.get(clean.scope))
  const plan3 = ok(await clean.r11.post(clean.scope, {action: 'plan', revision: read3.revision,
    ...fixedPlanBody(run3, baseRecipe, baseFit, baseDev)}))
  const pre = ok(await clean.r11.post(clean.scope, {action: 'preflight', revision: plan3.revision, planId: plan3.planId}))
  assert.equal(pre.ready, true)
  assert.ok(pre.checks.includes('external'), 'preflight checks must include external occupancy')
  assert.ok(pre.checks.includes('work-dir'), 'preflight checks must include work-dir containment')
  assert.ok(pre.checks.includes('runtime-entries'), 'preflight checks must include runtime entries')
  assert.equal(dataRows(clean.store, 'SELECT effect FROM domain_attempts').length, 0)
})
