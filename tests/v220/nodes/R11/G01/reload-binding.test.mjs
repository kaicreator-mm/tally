import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {recipe as baseRecipe, fit as baseFit, dev as baseDev} from '../D01/fixture.mjs'
import {world,tempDir} from './helpers.mjs'
import {fixedPlanBody, fixedRun, killWorkers, ok, until} from './transport-helpers.mjs'

test('G01-32 reload refuses a result.json whose content no longer matches the stored receipt resultDigest', async t => {
  const dir = tempDir(), dataRoot = join(dir, 'r11')
  killWorkers(t, dataRoot)
  const w = await world(t, {directory: dir, r11: {dataRoot, devices: ['cpu-0']}})
  const run = fixedRun(w)
  const read = ok(await w.r11.get(w.scope))
  const plan = ok(await w.r11.post(w.scope, {action: 'plan', revision: read.revision, ...fixedPlanBody(run, baseRecipe, baseFit, baseDev)}))
  const started = ok(await w.r11.post(w.scope, {action: 'train', revision: plan.revision, planId: plan.planId, confirm: true}))
  const done = await until(async () => {
    const reply = await w.r11.post(w.scope, {action: 'observe', revision: started.revision, effect: started.effect, attempt: 1})
    return reply.status === 200 && reply.body.state === 'complete' ? reply.body : null
  }, 25000)
  assert.match(done.receipt.value.resultDigest, /^[a-f0-9]{64}$/)
  const resultPath = join(dataRoot, 'train', plan.planId, 'attempt-1', 'result.json')
  const original = readFileSync(resultPath, 'utf8')
  const valid = ok(await w.r11.post(w.scope, {action: 'reload', revision: started.revision, effect: started.effect, attempt: 1}))
  assert.equal(valid.scope, 'INDEPENDENT_PROCESS_RELOAD')
  // Tamper with the persisted model file: reload must refuse rather than relabel a replaced model.
  const tampered = JSON.parse(original)
  tampered.actualSteps = 123
  writeFileSync(resultPath, JSON.stringify(tampered), 'utf8')
  const refused = await w.r11.post(w.scope, {action: 'reload', revision: started.revision, effect: started.effect, attempt: 1})
  assert.equal(refused.status, 409, JSON.stringify(refused.body))
  // Even a nested adapter change is caught by the receipt resultDigest binding.
  const tamperedAdapter = JSON.parse(original)
  if (tamperedAdapter.adapter && typeof tamperedAdapter.adapter === 'object') tamperedAdapter.adapter.base = 'evil-base'
  else tamperedAdapter.scope = 'TAMPERED'
  writeFileSync(resultPath, JSON.stringify(tamperedAdapter), 'utf8')
  const refusedAdapter = await w.r11.post(w.scope, {action: 'reload', revision: started.revision, effect: started.effect, attempt: 1})
  assert.equal(refusedAdapter.status, 409, JSON.stringify(refusedAdapter.body))
  // Restoring the exact original bytes restores reload availability.
  writeFileSync(resultPath, original, 'utf8')
  const restored = ok(await w.r11.post(w.scope, {action: 'reload', revision: started.revision, effect: started.effect, attempt: 1}))
  assert.equal(restored.scope, 'INDEPENDENT_PROCESS_RELOAD')
  assert.deepEqual(restored.translations, valid.translations)
})
