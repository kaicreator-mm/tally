import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {runEffect,sha256} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import {canonical} from '../../../../../packages/tally-contracts/src/extensions.ts'
import {world,dataRows} from './helpers.mjs'

const ok = (reply, status = 200) => {
  if (reply.status !== status) throw new Error(`expected ${status} got ${reply.status}: ${JSON.stringify(reply.body)}`)
  return reply.body
}
const routeSha = value => createHash('sha256').update(canonical(value)).digest('hex')

test('G01-33 legacy attempts without r11_attempts rebuild using every recorded checkpoint, not only the plan checkpoint', async t => {
  const w = await world(t, {r11: {devices: ['cpu-0']}})
  const runLock = 'ab'.repeat(32)
  const planId = 'b'.repeat(64)
  const cp2 = '1'.repeat(64), cp3 = '2'.repeat(64)
  const key = {projectId: w.scope.projectId, versionId: w.scope.versionId, phase: 'implementation', taskId: 'cpu-fixture'}
  const attempt2 = {key, graphRevision: 1, attempt: 2, provider: 'r11-cpu-fixture', build: planId,
    device: 'cpu-0', inputs: runLock, checkpoint: cp2}
  const effect = runEffect(attempt2)
  const value = {state: 'complete', startStep: 1, steps: 4, actualSteps: 4}
  const receipt = {sha256: sha256(value), value}
  const body = {kind: 'cpu-fixture', runLock, taskId: 'cpu-fixture', steps: 4, checkpointAt: 2}
  const wrote = w.store.transact(w.store.snapshot().revision, tx => {
    tx.run('INSERT INTO r11_plans(id,project,version,kind,digest,run_lock,device,state,task_id,effect,attempt,checkpoint,body,created_at,created_by) '
      + 'VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [planId, w.scope.projectId, w.scope.versionId, 'cpu-fixture', planId, runLock, 'cpu-0', 'submitted', 'cpu-fixture',
        effect, 2, cp3, JSON.stringify(body), Date.now(), 'legacy'])
    // Legacy attempts recorded two checkpoints; the plan row only remembers the latest one (cp3).
    tx.run('INSERT INTO r11_checkpoints(id,effect,epoch,global_step,binding) VALUES(?,?,?,?,?)',
      [cp2, 'e'.repeat(64), 1, 2, 'f'.repeat(64)])
    tx.run('INSERT INTO r11_checkpoints(id,effect,epoch,global_step,binding) VALUES(?,?,?,?,?)',
      [cp3, 'd'.repeat(64), 1, 3, 'f'.repeat(64)])
    tx.run('INSERT INTO domain_attempts(effect,project,version,device,request,state,receipt) VALUES(?,?,?,?,?,?,?)',
      [effect, w.scope.projectId, w.scope.versionId, 'cpu-0', routeSha(attempt2), 'complete', JSON.stringify(receipt)])
    return true
  })
  assert.equal(wrote.kind, 'applied')
  assert.equal(dataRows(w.store, 'SELECT effect FROM r11_attempts').length, 0)
  const delivered = ok(await w.r11.post(w.scope, {action: 'deliver', revision: 0, effect, attempt: 2, confirm: true}))
  assert.equal(delivered.effect, effect)
  assert.equal(delivered.attempt, 2)
  assert.equal(delivered.value.actualSteps, 4)
  assert.equal(delivered.resultDigest, receipt.sha256)
  assert.equal(dataRows(w.store, 'SELECT effect FROM r11_deliveries').length, 1)
  assert.equal(dataRows(w.store, 'SELECT state FROM r11_plans WHERE id=?', [planId])[0].state, 'delivered')
})
