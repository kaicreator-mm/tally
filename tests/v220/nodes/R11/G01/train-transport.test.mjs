import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {runEffect,sha256} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import {createFixedTrainingRequest} from '../../../../../packages/tally-model-business/src/r11/index.ts'
import {canonical} from '../../../../../packages/tally-contracts/src/extensions.ts'
import {makeRun,recipe,fit,dev,entry as trainEntryPath} from '../D01/fixture.mjs'
import {world,dataRows,tempDir} from './helpers.mjs'
import {
  SENTINEL, corpusTexts, fixedPlanBody, fixedRun, largePlan, killWorkers, ok,
  remainingRequestFiles, sampleCommandLines, sensitiveHits, sleep, until,
} from './transport-helpers.mjs'

const sha = value => createHash('sha256').update(canonical(value)).digest('hex')
const entry = join(import.meta.dirname, '../../../../../apps/tally-host/src/routes/r11/train-worker-entry.ts')

test('G01-19 >32767-char fixed-train request dispatches through a private file, completes/delivers/reloads, survives restart and leaves no corpus in argv', async t => {
  const dir = tempDir(), dataRoot = join(dir, 'r11')
  killWorkers(t, dataRoot)
  const w = await world(t, {directory: dir, r11: {dataRoot, devices: ['cpu-0']}})
  const {run, recipe: bigRecipe, fit: fitRows, dev: devRows, retention} = largePlan(w, 8, 32)
  const encoded = Buffer.from(JSON.stringify({fit: fitRows, dev: devRows, retention})).toString('base64url')
  assert.ok(encoded.length > 16384, 'fixture must exercise large payload; got ' + encoded.length)
  assert.ok(Buffer.from(JSON.stringify({fit: fitRows, dev: devRows, retention, bigRecipe})).toString('base64url').length > 32767, 'request argv would exceed Windows 32767 limit')
  const read = ok(await w.r11.get(w.scope))
  const plan = ok(await w.r11.post(w.scope, {action: 'plan', revision: read.revision, ...fixedPlanBody(run, bigRecipe, fitRows, devRows, retention)}))
  assert.equal(plan.fit, 32)
  const lines = []
  const sampler = (async () => {
    await sleep(120)
    lines.push(...sampleCommandLines())
  })()
  let started, done
  try {
    started = ok(await w.r11.post(w.scope, {action: 'train', revision: plan.revision, planId: plan.planId, confirm: true}))
    assert.match(started.effect, /^[a-f0-9]{64}$/)
    assert.ok(['running', 'waiting', 'complete'].includes(started.state), JSON.stringify(started))
    const effect = started.effect
    done = await until(async () => {
      const reply = await w.r11.post(w.scope, {action: 'observe', revision: started.revision, effect, attempt: 1})
      if (reply.status !== 200) return null
      return reply.body.state === 'complete' ? reply.body : null
    }, 40000)
  } finally {
    await sampler
  }
  const effect = started.effect
  assert.ok(lines.length > 0, 'expected process command-line samples')
  assert.deepEqual(sensitiveHits(lines), [], 'raw or base64url corpus must not appear in process argv')
  assert.equal(done.receipt.value.actualSteps, 8)
  assert.match(done.receipt.value.resultDigest, /^[a-f0-9]{64}$/)
  assert.equal(dataRows(w.store, 'SELECT effect FROM r11_worker_leases').length, 0)
  assert.equal(dataRows(w.store, 'SELECT state FROM r11_workers WHERE effect=?', [effect])[0].state, 'complete')
  assert.deepEqual(remainingRequestFiles(dataRoot), [], 'request files must be cleaned up')
  await w.restart()
  const view = ok(await w.r11.get(w.scope))
  const delivered = ok(await w.r11.post(w.scope, {action: 'deliver', revision: view.revision, effect, attempt: 1, confirm: true}))
  assert.equal(delivered.value.actualSteps, 8)
  const reloaded = ok(await w.r11.post(w.scope, {action: 'reload', revision: delivered.revision, effect, attempt: 1}))
  assert.equal(reloaded.scope, 'INDEPENDENT_PROCESS_RELOAD')
  assert.equal(reloaded.translations.length, devRows.length)
})

test('G01-20 corpus sentinel is never placed in the launch/run process command line', async t => {
  const dir = tempDir(), dataRoot = join(dir, 'r11')
  killWorkers(t, dataRoot)
  const w = await world(t, {directory: dir, r11: {dataRoot, devices: ['cpu-0']}})
  const {fitText: fwd, devText, retText} = corpusTexts()
  const fitRows = [
    {id: 'fit-1', group: 'fit-fam-1', role: 'FIT', direction: 'zh-my', origin: 'local', source: fwd, target: fwd},
    {id: 'fit-2', group: 'fit-fam-2', role: 'FIT', direction: 'zh-my', origin: 'local', source: fwd, target: fwd},
  ]
  const devRows = [{id: 'dev-1', group: 'dev-fam-1', role: 'DEV_SELECTION', direction: 'zh-my', origin: 'local', source: devText, target: retText}]
  const smallRecipe = {rank: 2, recovery: false, samplingOrder: fitRows.map(row => row.id)}
  assert.ok(fwd.includes(SENTINEL))
  const run = fixedRun(w, {stepBudget: 16, effectiveBatch: {samples: 1, tokens: 100000}}, smallRecipe)
  const read = ok(await w.r11.get(w.scope))
  const plan = ok(await w.r11.post(w.scope, {action: 'plan', revision: read.revision, ...fixedPlanBody(run, smallRecipe, fitRows, devRows, [])}))
  const lines = []
  const sampler = (async () => {
    await sleep(100)
    lines.push(...sampleCommandLines())
  })()
  let started, done
  try {
    started = ok(await w.r11.post(w.scope, {action: 'train', revision: plan.revision, planId: plan.planId, confirm: true}))
    done = await until(async () => {
      const reply = await w.r11.post(w.scope, {action: 'observe', revision: started.revision, effect: started.effect, attempt: 1})
      if (reply.status !== 200) return null
      return reply.body.state === 'complete' ? reply.body : null
    }, 40000)
  } finally {
    await sampler
  }
  assert.equal(done.state, 'complete')
  assert.ok(lines.length > 0)
  assert.deepEqual(sensitiveHits(lines), [], 'decoded corpus sentinel leaked into argv: ' + JSON.stringify(sensitiveHits(lines)))
  assert.deepEqual(remainingRequestFiles(dataRoot), [])
})

test('G01-21 preflight and start reject missing reload/train runtime entries before any ledger row', async t => {
  const dir = tempDir(), dataRoot = join(dir, 'r11')
  // Missing Python reload entry (required runtime entry).
  const reloadMissing = join(dir, 'missing-reload.py')
  const w1 = await world(t, {directory: join(dir, 'w1'), r11: {dataRoot, devices: ['cpu-0'], reloadEntry: reloadMissing}})
  const {run: run1, recipe: rec1, fit: fit1, dev: dev1} = largePlan(w1, 2, 1)
  const read1 = ok(await w1.r11.get(w1.scope))
  const plan1 = ok(await w1.r11.post(w1.scope, {action: 'plan', revision: read1.revision, ...fixedPlanBody(run1, rec1, fit1, dev1, [])}))
  ok(await w1.r11.post(w1.scope, {action: 'preflight', revision: plan1.revision, planId: plan1.planId}), 503)
  ok(await w1.r11.post(w1.scope, {action: 'train', revision: plan1.revision, planId: plan1.planId, confirm: true}), 503)
  ok(await w1.r11.post(w1.scope, {action: 'submit', revision: plan1.revision, planId: plan1.planId, confirm: true}), 503)
  assert.equal(dataRows(w1.store, 'SELECT effect FROM domain_attempts').length, 0)
  assert.equal(dataRows(w1.store, 'SELECT effect FROM r11_workers').length, 0)
  assert.equal(dataRows(w1.store, 'SELECT device FROM r11_worker_leases').length, 0)
  assert.equal(existsSync(join(dataRoot, 'workers')), false)
  // Missing Python train entry (already checked in Round 2; keep as regression).
  const trainMissing = join(dir, 'missing-entry.py')
  const w2 = await world(t, {directory: join(dir, 'w2'), r11: {dataRoot, devices: ['cpu-0'], trainEntry: trainMissing}})
  const {run: run2, recipe: rec2, fit: fit2, dev: dev2} = largePlan(w2, 2, 1)
  const read2 = ok(await w2.r11.get(w2.scope))
  const plan2 = ok(await w2.r11.post(w2.scope, {action: 'plan', revision: read2.revision, ...fixedPlanBody(run2, rec2, fit2, dev2, [])}))
  ok(await w2.r11.post(w2.scope, {action: 'preflight', revision: plan2.revision, planId: plan2.planId}), 503)
  ok(await w2.r11.post(w2.scope, {action: 'train', revision: plan2.revision, planId: plan2.planId, confirm: true}), 503)
  assert.equal(dataRows(w2.store, 'SELECT effect FROM domain_attempts').length, 0)
})

test('G01-22 plan-valid 25k-char FIT source never throws ENAMETOOLONG and never strands the device lease', async t => {
  const dir = tempDir(), dataRoot = join(dir, 'r11')
  killWorkers(t, dataRoot)
  const w = await world(t, {directory: dir, r11: {dataRoot, devices: ['cpu-0']}})
  const big = SENTINEL + '密'.repeat(24982)
  const fitRows = [
    {id: 'fit-1', group: 'family-a', role: 'FIT', origin: 'local', direction: 'zh-my', source: big, target: 'က'},
    {id: 'fit-2', group: 'family-b', role: 'FIT', origin: 'local', direction: 'zh-my', source: '甲乙', target: 'ခ'},
  ]
  const devRows = [{id: 'dev-1', group: 'family-c', role: 'DEV_SELECTION', origin: 'local', direction: 'zh-my', source: '甲丙', target: 'က'}]
  const bigRecipe = {rank: 2, recovery: false, samplingOrder: fitRows.map(row => row.id)}
  const run = makeRun({
    key: {projectId: w.scope.projectId, versionId: w.scope.versionId, phase: 'implementation', taskId: 'r11-fixture'},
    sourceLock: 'ef'.repeat(32), planDigest: 'aa'.repeat(32), graphRevision: 1,
    stepBudget: 2, effectiveBatch: {samples: 1, tokens: 100000},
  }, bigRecipe)
  const read = ok(await w.r11.get(w.scope))
  const plan = ok(await w.r11.post(w.scope, {action: 'plan', revision: read.revision, ...fixedPlanBody(run, bigRecipe, fitRows, devRows, [])}))
  const started = ok(await w.r11.post(w.scope, {action: 'train', revision: plan.revision, planId: plan.planId, confirm: true}))
  assert.match(started.effect, /^[a-f0-9]{64}$/)
  assert.ok(['running', 'waiting', 'unknown', 'failed', 'complete'].includes(started.state), JSON.stringify(started))
  await w.restart()
  const terminal = await until(async () => {
    const reply = await w.r11.post(w.scope, {action: 'observe', revision: started.revision, effect: started.effect, attempt: 1})
    if (reply.status !== 200) return null
    return ['complete', 'failed'].includes(reply.body.state) ? reply.body : null
  }, 20000)
  assert.ok(['complete', 'failed'].includes(terminal.state))
  const after = ok(await w.r11.get(w.scope))
  assert.equal(dataRows(w.store, 'SELECT effect FROM r11_worker_leases WHERE device=?', ['cpu-0']).length, 0, 'lease must be released after terminal convergence')
  assert.equal(dataRows(w.store, 'SELECT effect FROM domain_attempts').length, 1)
  if (terminal.state === 'failed') {
    const recovered = ok(await w.r11.post(w.scope, {action: 'recover', revision: after.revision, effect: started.effect, attempt: 1}))
    assert.equal(recovered.state, 'failed')
    assert.equal(recovered.nextAttempt, 2)
  } else {
    const delivered = ok(await w.r11.post(w.scope, {action: 'deliver', revision: after.revision, effect: started.effect, attempt: 1, confirm: true}))
    assert.equal(delivered.value.actualSteps, 2)
  }
})

test('G01-23 train worker entry reads a bound private request file only and rejects forged/arbitrary requests', () => {
  const base = mkdtempSync(join(tmpdir(), 'r11-g01-entry-'))
  try {
    const root = join(base, 'workers'), workDir = join(base, 'work')
    const build = (overrides = {}, trainingOverrides = {}) => {
      const run = makeRun({
        key: {projectId: 'proj', versionId: 'ver', phase: 'implementation', taskId: 'r11-fixture'},
        sourceLock: 'ef'.repeat(32), planDigest: 'aa'.repeat(32), graphRevision: 1, stepBudget: 2,
      })
      const attempt = {key: run.key, graphRevision: run.graphRevision, attempt: 1, provider: 'r11-fixed-train',
        build: 'ab'.repeat(32), device: 'cpu-0', inputs: run.sourceLock, checkpoint: null, ...overrides}
      const effect = runEffect(attempt)
      const training = createFixedTrainingRequest(run, recipe, fit, dev, [], {workDir})
      const request = {
        schemaVersion: 2, root, effect, device: 'cpu-0', leaseEpoch: 1, runLock: run.runLock, planId: attempt.build,
        attempt, attemptDigest: sha256(attempt), workDir, trainEntry: trainEntryPath, python: 'python',
        training: {...training, ...trainingOverrides},
      }
      return {effect, request}
    }
    const writeRequest = request => {
      mkdirSync(root, {recursive: true})
      const path = join(root, `${request.effect}.request.json`)
      writeFileSync(path, JSON.stringify(request), 'utf8')
      return path
    }
    // Valid bound request: launch reads the private file, run deletes it and writes identity/result.
    const valid = build()
    const requestPath = writeRequest(valid.request)
    const launched = spawnSync(process.execPath, ['--experimental-strip-types', entry, 'launch', root, valid.effect], {
      encoding: 'utf8', timeout: 30000, cwd: root,
    })
    assert.equal(launched.status, 0, launched.stderr)
    const resultPath = join(workDir, 'result.json')
    const end = Date.now() + 20000
    while (!existsSync(resultPath) && Date.now() < end) {
      try { spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},50)'], {timeout: 5000}) } catch {}
    }
    assert.equal(existsSync(resultPath), true, 'direct request-file dispatch must produce result.json')
    const result = JSON.parse(readFileSync(resultPath, 'utf8'))
    assert.equal(result.state, 'complete')
    assert.equal(existsSync(join(root, valid.effect, 'identity.json')), true)
    assert.equal(existsSync(requestPath), false, 'run must remove its request file after a valid read')
    // Forged attempt/effect binding is rejected before any identity/result is written.
    const forgedRoot = join(base, 'forged-workers')
    mkdirSync(forgedRoot, {recursive: true})
    try {
      const original = build()
      const forgedEffect = runEffect({...original.request.attempt, attempt: 2})
      const request = {...original.request, root: forgedRoot, effect: forgedEffect,
        attempt: {...original.request.attempt, attempt: 2}}
      const path = join(forgedRoot, `${forgedEffect}.request.json`)
      writeFileSync(path, JSON.stringify(request), 'utf8')
      const ran = spawnSync(process.execPath, ['--experimental-strip-types', entry, 'run', forgedRoot, forgedEffect], {
        encoding: 'utf8', timeout: 20000, cwd: forgedRoot,
      })
      assert.notEqual(ran.status, 0, 'mismatched attempt/effect/attemptDigest must be rejected')
      assert.equal(existsSync(join(forgedRoot, forgedEffect, 'identity.json')), false)
      assert.equal(existsSync(join(forgedRoot, forgedEffect, 'result.json')), false)
      // Arbitrary trainEntry path from the request is rejected.
      const badEntry = build({}, {})
      const evil = {...badEntry.request, root: forgedRoot, trainEntry: join(forgedRoot, 'evil.py')}
      const evilPath = join(forgedRoot, `${badEntry.effect}.request.json`)
      writeFileSync(evilPath, JSON.stringify(evil), 'utf8')
      const ranEvil = spawnSync(process.execPath, ['--experimental-strip-types', entry, 'run', forgedRoot, badEntry.effect], {
        encoding: 'utf8', timeout: 20000, cwd: forgedRoot,
      })
      assert.notEqual(ranEvil.status, 0, 'request must not redirect trainEntry')
      assert.equal(existsSync(join(forgedRoot, badEntry.effect, 'identity.json')), false)
      // Path traversal / non-digest effect is rejected outright.
      const bad = spawnSync(process.execPath, ['--experimental-strip-types', entry, 'run', root, '../escape'], {
        encoding: 'utf8', timeout: 20000, cwd: root,
      })
      assert.notEqual(bad.status, 0)
    } finally { rmSync(forgedRoot, {recursive: true, force: true}) }
  } finally { rmSync(base, {recursive: true, force: true}) }
})
