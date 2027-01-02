import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {runEffect} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import {canonical} from '../../../../../packages/tally-contracts/src/extensions.ts'
import {recipe as baseRecipe, fit as baseFit, dev as baseDev} from '../D01/fixture.mjs'
import {world,dataRows,tempDir} from './helpers.mjs'
import {
  fixedPlanBody, fixedRun, killWorkers, largePlan, ok, remainingRequestFiles, sleep, until,
} from './transport-helpers.mjs'


test('G01-24 exitCode=12 / occupied launch receipt path still converges to the real result and releases the lease', async t => {
  const dir = tempDir(), dataRoot = join(dir, 'r11')
  killWorkers(t, dataRoot)
  const w = await world(t, {directory: dir, r11: {dataRoot, devices: ['cpu-0']}})
  const run = fixedRun(w)
  const read = ok(await w.r11.get(w.scope))
  const plan = ok(await w.r11.post(w.scope, {action: 'plan', revision: read.revision, ...fixedPlanBody(run, baseRecipe, baseFit, baseDev)}))
  const attempt = {key: run.key, graphRevision: run.graphRevision, attempt: 1, provider: 'r11-fixed-train',
    build: plan.planId, device: 'cpu-0', inputs: run.sourceLock, checkpoint: null}
  const effect = runEffect(attempt)
  mkdirSync(join(dataRoot, 'workers'), {recursive: true})
  // A directory at the launch-receipt path forces train-worker-entry launch to exit 12 after spawning run.
  mkdirSync(join(dataRoot, 'workers', `${effect}.launch.json`), {recursive: true})
  const started = ok(await w.r11.post(w.scope, {action: 'train', revision: plan.revision, planId: plan.planId, confirm: true}))
  assert.equal(started.effect, effect)
  assert.ok(['unknown', 'running', 'waiting', 'complete'].includes(started.state), JSON.stringify(started))
  const resultFile = join(dataRoot, 'workers', effect, 'result.json')
  let last = null
  if (started.state !== 'complete') {
    await until(() => existsSync(resultFile), 20000)
    await until(async () => {
      const reply = await w.r11.post(w.scope, {action: 'observe', revision: started.revision, effect, attempt: 1})
      last = reply
      if (reply.status !== 200) return null
      return reply.body.state === 'complete' ? reply.body : null
    }, 15000)
  }
  assert.equal(existsSync(resultFile), true, JSON.stringify(last))
  assert.equal(dataRows(w.store, 'SELECT state FROM r11_workers WHERE effect=?', [effect])[0].state, 'complete')
  assert.equal(dataRows(w.store, 'SELECT effect FROM r11_worker_leases WHERE device=?', ['cpu-0']).length, 0)
  const delivered = ok(await w.r11.post(w.scope, {action: 'deliver', revision: started.revision, effect, attempt: 1, confirm: true}))
  assert.equal(delivered.value.actualSteps, 6)
  assert.deepEqual(remainingRequestFiles(dataRoot), [])
})

test('G01-25 lost launch receipt recovers a completed bound result, and rejects tampered results without preemption', async t => {
  const dir = tempDir(), dataRoot = join(dir, 'r11')
  killWorkers(t, dataRoot)
  const w = await world(t, {directory: dir, r11: {dataRoot, devices: ['cpu-0']}})
  const run = fixedRun(w)
  const read = ok(await w.r11.get(w.scope))
  const plan = ok(await w.r11.post(w.scope, {action: 'plan', revision: read.revision, ...fixedPlanBody(run, baseRecipe, baseFit, baseDev)}))
  const started = ok(await w.r11.post(w.scope, {action: 'train', revision: plan.revision, planId: plan.planId, confirm: true}))
  const effect = started.effect
  const resultFile = join(dataRoot, 'workers', effect, 'result.json')
  await until(async () => {
    const reply = await w.r11.post(w.scope, {action: 'observe', revision: started.revision, effect, attempt: 1})
    return existsSync(resultFile) && reply.status === 200 && reply.body.state === 'complete' ? reply.body : null
  }, 25000)
  const originalResult = readFileSync(resultFile)
  const loseLaunch = () => {
    w.store.transact(w.store.snapshot().revision, tx => {
      tx.run('DELETE FROM r11_worker_launches WHERE effect=?', [effect])
      tx.run("UPDATE r11_workers SET identity=NULL,result=NULL,state='submitted' WHERE effect=?", [effect])
      tx.run("UPDATE domain_attempts SET state='unknown',receipt=NULL WHERE effect=?", [effect])
      const worker = tx.get('SELECT device,epoch FROM r11_workers WHERE effect=?', [effect])
      tx.run('DELETE FROM r11_worker_leases WHERE device=?', [worker.device])
      tx.run('INSERT INTO r11_worker_leases(device,effect,epoch,expires,owner) VALUES(?,?,?,?,?)',
        [worker.device, effect, worker.epoch, Date.now() + 60000, w.scope.projectId])
    })
    rmSync(join(dataRoot, 'workers', `${effect}.launch.json`), {force: true})
  }
  loseLaunch()
  assert.equal(existsSync(join(dataRoot, 'workers', `${effect}.launch.json`)), false)
  const revision = ok(await w.r11.get(w.scope)).revision
  let last = null
  const recovered = await until(async () => {
    const reply = await w.r11.post(w.scope, {action: 'observe', revision, effect, attempt: 1})
    last = reply
    if (reply.status !== 200) return null
    return ['complete', 'failed'].includes(reply.body.state) ? reply.body : null
  }, 12000)
  assert.equal(recovered.state, 'complete', JSON.stringify(last))
  assert.equal(dataRows(w.store, 'SELECT state FROM r11_workers WHERE effect=?', [effect])[0].state, 'complete')
  assert.equal(dataRows(w.store, 'SELECT effect FROM r11_worker_leases WHERE device=?', ['cpu-0']).length, 0)
  const delivered = ok(await w.r11.post(w.scope, {action: 'deliver', revision: revision, effect, attempt: 1, confirm: true}))
  assert.equal(delivered.value.actualSteps, 6)
  // Tampered result content must never converge to complete.
  const tampered = JSON.parse(originalResult.toString('utf8'))
  tampered.receipt.value.actualSteps = 99
  writeFileSync(resultFile, JSON.stringify(tampered), 'utf8')
  loseLaunch()
  const rev2 = ok(await w.r11.get(w.scope)).revision
  const reply = await w.r11.post(w.scope, {action: 'observe', revision: rev2, effect, attempt: 1})
  assert.equal(reply.status, 200, JSON.stringify(reply.body))
  assert.notEqual(reply.body.state, 'complete', 'tampered receipt value must not complete')
  assert.equal(dataRows(w.store, 'SELECT effect FROM r11_deliveries WHERE effect=?', [effect]).length, 1)
  ok(await w.r11.post(w.scope, {action: 'deliver', revision: rev2, effect, attempt: 1, confirm: true}), 409)
})

test('G01-26 exit12 lost-launch fixed train supports live cancel/recover and converges once the real worker exits', async t => {
  const dir = tempDir(), dataRoot = join(dir, 'r11')
  killWorkers(t, dataRoot)
  const w = await world(t, {directory: dir, r11: {dataRoot, devices: ['cpu-0']}})
  const {run, recipe, fit, dev, retention} = largePlan(w, 32, 32)
  const read = ok(await w.r11.get(w.scope))
  const plan = ok(await w.r11.post(w.scope, {action: 'plan', revision: read.revision, ...fixedPlanBody(run, recipe, fit, dev, retention)}))
  const attempt = {key: run.key, graphRevision: run.graphRevision, attempt: 1, provider: 'r11-fixed-train',
    build: plan.planId, device: 'cpu-0', inputs: run.sourceLock, checkpoint: null}
  const effect = runEffect(attempt)
  mkdirSync(join(dataRoot, 'workers'), {recursive: true})
  mkdirSync(join(dataRoot, 'workers', `${effect}.launch.json`), {recursive: true})
  const started = ok(await w.r11.post(w.scope, {action: 'train', revision: plan.revision, planId: plan.planId, confirm: true}))
  assert.equal(started.effect, effect)
  assert.ok(['unknown', 'running', 'waiting'].includes(started.state), JSON.stringify(started))
  const identityFile = join(dataRoot, 'workers', effect, 'identity.json')
  await until(() => existsSync(identityFile), 15000)
  assert.equal(dataRows(w.store, 'SELECT effect FROM r11_worker_leases WHERE device=?', ['cpu-0']).length, 1)
  const rev = ok(await w.r11.get(w.scope)).revision
  const cancelReply = await w.r11.post(w.scope, {action: 'cancel', revision: rev, effect, attempt: 1})
  assert.notEqual(cancelReply.status, 500, JSON.stringify(cancelReply.body))
  if (cancelReply.status === 200) {
    assert.equal(cancelReply.body.cancelled, true)
    const recovered = ok(await w.r11.post(w.scope, {action: 'recover', revision: cancelReply.body.revision, effect, attempt: 1}))
    // A real cancel before completion yields confirmed failure; if the worker already wrote its
    // bound result before the kill landed, the confirmed exit converges to complete instead.
    assert.ok(['failed', 'complete'].includes(recovered.state), JSON.stringify(recovered))
    if (recovered.state === 'failed') {
      assert.equal(recovered.reconciled, true)
      assert.equal(recovered.nextAttempt, 2)
    } else {
      assert.equal(recovered.reconciled, false)
    }
  } else {
    assert.equal(cancelReply.status, 409, JSON.stringify(cancelReply.body))
    const recovered = ok(await w.r11.post(w.scope, {action: 'recover', revision: rev, effect, attempt: 1}))
    assert.equal(recovered.state, 'complete')
  }
  assert.equal(dataRows(w.store, 'SELECT effect FROM r11_worker_leases WHERE device=?', ['cpu-0']).length, 0)
  const finalState = dataRows(w.store, 'SELECT state FROM domain_attempts WHERE effect=?', [effect])[0].state
  assert.ok(['complete', 'failed'].includes(finalState), finalState)
})

test('G01-27 non-file result/identity paths are controlled failures, not 500s', async t => {
  const dir = tempDir(), dataRoot = join(dir, 'r11')
  killWorkers(t, dataRoot)
  const w = await world(t, {directory: dir, r11: {dataRoot, devices: ['cpu-0']}})
  const run = fixedRun(w)
  const read = ok(await w.r11.get(w.scope))
  const plan = ok(await w.r11.post(w.scope, {action: 'plan', revision: read.revision, ...fixedPlanBody(run, baseRecipe, baseFit, baseDev)}))
  const started = ok(await w.r11.post(w.scope, {action: 'train', revision: plan.revision, planId: plan.planId, confirm: true}))
  const effect = started.effect
  const resultFile = join(dataRoot, 'workers', effect, 'result.json')
  await until(async () => {
    const reply = await w.r11.post(w.scope, {action: 'observe', revision: started.revision, effect, attempt: 1})
    return existsSync(resultFile) && reply.status === 200 && reply.body.state === 'complete' ? reply.body : null
  }, 25000)
  rmSync(resultFile, {force: true})
  mkdirSync(resultFile, {recursive: true})
  w.store.transact(w.store.snapshot().revision, tx => {
    tx.run('DELETE FROM r11_worker_launches WHERE effect=?', [effect])
    tx.run("UPDATE r11_workers SET identity=NULL,result=NULL,state='submitted' WHERE effect=?", [effect])
    tx.run("UPDATE domain_attempts SET state='unknown',receipt=NULL WHERE effect=?", [effect])
    const worker = tx.get('SELECT device,epoch FROM r11_workers WHERE effect=?', [effect])
    tx.run('DELETE FROM r11_worker_leases WHERE device=?', [worker.device])
    tx.run('INSERT INTO r11_worker_leases(device,effect,epoch,expires,owner) VALUES(?,?,?,?,?)',
      [worker.device, effect, worker.epoch, Date.now() + 60000, w.scope.projectId])
  })
  const rev = ok(await w.r11.get(w.scope)).revision
  const reply = await w.r11.post(w.scope, {action: 'observe', revision: rev, effect, attempt: 1})
  assert.notEqual(reply.status, 500, JSON.stringify(reply.body))
  assert.equal(reply.status, 200, JSON.stringify(reply.body))
  assert.notEqual(reply.body.state, 'complete')
  assert.ok(['failed', 'unknown'].includes(reply.body.state), JSON.stringify(reply.body))
})
