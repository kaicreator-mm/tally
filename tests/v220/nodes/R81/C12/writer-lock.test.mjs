import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {existsSync, mkdirSync, readFileSync, realpathSync, rmSync, mkdtempSync, writeFileSync} from 'node:fs'
import {join, dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL, fileURLToPath} from 'node:url'

import {startStagedChild} from '../../../journeys/r81/lib/staged-harness.mjs'
import {stageProduction} from '../../../journeys/r81/lib/staged-harness.mjs'
import {freePort, cleanChildEnv, loginHttp} from '../../../journeys/r81/lib/common.mjs'

// Start.mjs PID writer.lock stale recovery tests on REAL stage.mjs output and REAL start.mjs child processes.
// Existing R8.1/C12/M01 tests are not edited; old multi-writer {code:'EEXIST'} assertions are re-verified.

const repoRoot = realpathSync(fileURLToPath(new URL('../../../../../', import.meta.url)))

function newWork(t, prefix) {
  const dir = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), prefix)))
  t.after(() => { try { rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 120}) } catch {} })
  return dir
}

function getStage(t) {
  const parent = newWork(t, 't07-wlock-stage-')
  return stageProduction(repoRoot, join(parent, 'install'), join(parent, 'stage-logs'))
}

function runCliOpenSync(out, dataDir, port, pin) {
  const script = join(out, 'scripts/v220/package/start.mjs')
  const r = spawnSync(process.execPath, [script, 'open', dataDir, String(port), pin], {
    cwd: dirname(dataDir), env: cleanChildEnv(), encoding: 'utf8', timeout: 90000, windowsHide: true, shell: false,
  })
  return {status: r.status, signal: r.signal, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error ? String(r.error.message) : null}
}

async function loadStagedStart(out) {
  return import(pathToFileURL(join(out, 'scripts/v220/package/start.mjs')).href)
}

function writeLock(dataDir, content) {
  writeFileSync(join(dataDir, 'writer.lock'), content, 'utf8')
}
function readLock(dataDir) {
  return readFileSync(join(dataDir, 'writer.lock'), 'utf8')
}
function assertPidDead(pid) {
  assert.throws(() => process.kill(pid, 0), e => e && e.code === 'ESRCH', 'expected pid ' + pid + ' to be dead (ESRCH)')
}

test('start.mjs PID lock: init -> real SIGKILL -> open same dataDir recovers stale lock; live lock still refused with EEXIST; clean stop removes lock; graceful reopen works', {timeout: 360000}, async t => {
  const s = getStage(t)
  assert.equal(s.exitCode, 0)
  const work = newWork(t, 't07-wlock-t1-')
  const dataDir = join(work, 'data')
  const lock = join(dataDir, 'writer.lock')
  const pin = s.pin, out = s.out

  const c1 = await startStagedChild({out, pin, mode: 'init', dataDir})
  const lg = await loginHttp(c1.origin, 'wlockowner', 'password-123', true)
  assert.equal(lg.status, 200)
  assert.equal(readLock(dataDir), String(c1.pid), 'start.mjs must write its numeric PID into writer.lock on creation')

  // Hard OS SIGKILL -> lock file remains behind with dead PID.
  const killed = await c1.kill()
  assert.ok(killed.code !== 0 || killed.signal !== null, 'SIGKILLed child did not exit gracefully: ' + JSON.stringify(killed))
  assert.equal(existsSync(lock), true, 'writer.lock remains after SIGKILL')
  assert.equal(readLock(dataDir), String(c1.pid), 'stale lock still records killed process PID')
  assertPidDead(c1.pid)

  // Reopen same dataDir via real start.mjs must recover confirmed-dead PID lock and start serving.
  const c2 = await startStagedChild({out, pin, mode: 'open', dataDir})
  let stoppedC2 = false
  try {
    assert.equal(readLock(dataDir), String(c2.pid), 'new holder PID written after stale takeover')
    const lg2 = await loginHttp(c2.origin, 'wlockowner', 'password-123', false)
    assert.equal(lg2.status, 200, 'reopened Host serves sessions after SIGKILL recovery')

    // Old multi-writer protection unweakened: in-process startInstalled rejects with exact {code:'EEXIST'}.
    const {startInstalled} = await loadStagedStart(out)
    const p2 = await freePort()
    await assert.rejects(startInstalled({mode: 'open', location: dataDir, port: String(p2), pin}), e => e && e.code === 'EEXIST', 'second startInstalled while first holds lock must reject code EEXIST')
    assert.equal(readLock(dataDir), String(c2.pid), 'active lock file untouched by rejected second startInstalled')

    // Second real start.mjs child also refused while first alive.
    await assert.rejects(startStagedChild({out, pin, mode: 'open', dataDir}), 'second start.mjs open on same dataDir must fail while first running')
    assert.equal(readLock(dataDir), String(c2.pid), 'active lock still unchanged after rejected second child')
    const aliveCheck = await fetch(c2.origin + '/app/')
    assert.equal(aliveCheck.status, 200, 'original lock holder Host still alive and serving after concurrent start attempts')
  } finally {
    await c2.stop()
    stoppedC2 = true
  }
  assert.equal(stoppedC2, true)
  assert.equal(existsSync(lock), false, 'graceful stop removes writer.lock')

  // Clean reopen after graceful stop works.
  const c3 = await startStagedChild({out, pin, mode: 'open', dataDir})
  const ex3 = await c3.stop()
  assert.equal(ex3.code, 0)
  assert.equal(existsSync(lock), false)

  // Stale lock with normally-exited dead PID also recovered (not only SIGKILL).
  const short = spawn(process.execPath, ['-e', 'process.exit(0)'], {stdio: 'ignore', shell: false, windowsHide: true})
  const deadPid = short.pid
  await new Promise(r => short.once('exit', r))
  assertPidDead(deadPid)
  writeLock(dataDir, String(deadPid))
  const c4 = await startStagedChild({out, pin, mode: 'open', dataDir})
  const ex4 = await c4.stop()
  assert.equal(ex4.code, 0)
  assert.equal(existsSync(lock), false)
})

test('start.mjs PID lock: foreign live PID and EPERM permission-unknown locks must refuse and NEVER delete lock', {timeout: 240000}, async t => {
  const s = getStage(t)
  const work = newWork(t, 't07-wlock-t2-')
  const dataDir = join(work, 'data')
  const lock = join(dataDir, 'writer.lock')
  const pin = s.pin, out = s.out

  const init = await startStagedChild({out, pin, mode: 'init', dataDir})
  const exInit = await init.stop()
  assert.equal(exInit.code, 0)
  assert.equal(existsSync(lock), false)

  // Separate live OS process PID as lock holder.
  const sleeper = spawn(process.execPath, ['-e', 'setInterval(()=>{},60000)'], {stdio: 'ignore', shell: false, windowsHide: true})
  await new Promise(r => setTimeout(r, 400))
  assert.equal(sleeper.exitCode, null, 'sleeper process alive')
  const livePid = sleeper.pid
  try {
    assert.doesNotThrow(() => process.kill(livePid, 0))
    writeLock(dataDir, String(livePid))

    const {startInstalled} = await loadStagedStart(out)
    await assert.rejects(startInstalled({mode: 'open', location: dataDir, port: String(await freePort()), pin}), e => e && e.code === 'EEXIST')
    assert.equal(readLock(dataDir), String(livePid), 'live foreign PID lock file NOT deleted by startInstalled refusal')

    const cli = runCliOpenSync(out, dataDir, await freePort(), pin)
    assert.notEqual(cli.status, 0, 'start.mjs CLI refuses live foreign PID lock with non-zero exit')
    assert.ok(/EEXIST/.test(cli.stderr + cli.stdout), 'refusal error carries EEXIST: ' + cli.stderr.slice(-300))
    assert.equal(readLock(dataDir), String(livePid), 'live foreign PID lock file NOT deleted after CLI refusal')
    assert.equal(sleeper.exitCode, null, 'sleeper holder process never killed')
  } finally {
    try { sleeper.kill('SIGKILL') } catch {}
    await new Promise(r => sleeper.once('exit', r))
  }
  assertPidDead(livePid)

  // EPERM (permission unknown -> possibly alive): stub only process.kill(targetPid, 0) to throw EPERM.
  const fakePid = 654321
  writeLock(dataDir, String(fakePid))
  const {startInstalled} = await loadStagedStart(out)
  const origKill = process.kill.bind(process)
  process.kill = (p, sig) => {
    if (p === fakePid && sig === 0) throw Object.assign(new Error('EPERM: operation not permitted'), {code: 'EPERM'})
    return origKill(p, sig)
  }
  try {
    await assert.rejects(startInstalled({mode: 'open', location: dataDir, port: String(await freePort()), pin}), e => e && e.code === 'EEXIST')
  } finally {
    process.kill = origKill
  }
  assert.equal(readLock(dataDir), String(fakePid), 'EPERM permission-unknown lock must fail closed and keep lock file')
})

test('start.mjs PID lock: legacy empty and malformed lock files fail closed and are NEVER blind-deleted', {timeout: 240000}, async t => {
  const s = getStage(t)
  const work = newWork(t, 't07-wlock-t3-')
  const dataDir = join(work, 'data')
  const lock = join(dataDir, 'writer.lock')
  const pin = s.pin, out = s.out

  const init = await startStagedChild({out, pin, mode: 'init', dataDir})
  const exInit = await init.stop()
  assert.equal(exInit.code, 0)

  const badContents = ['', '   ', '\n', 'abc', '0', '-12', '12.5', '007', '12 34', '99999999999999999999', '123\nabc']
  for (let i = 0; i < badContents.length; i++) {
    const content = badContents[i]
    writeLock(dataDir, content)
    const cli = runCliOpenSync(out, dataDir, await freePort(), pin)
    assert.notEqual(cli.status, 0, 'bad lock content #' + i + ' must refuse start with non-zero exit')
    assert.ok(/EEXIST/.test(cli.stderr + cli.stdout), 'bad lock refusal mentions EEXIST: ' + cli.stderr.slice(-200))
    assert.equal(existsSync(lock), true, 'bad lock file must still exist after refusal #' + i)
    assert.equal(readLock(dataDir), content, 'bad lock content byte-identical (never blind-deleted) #' + i)
  }

  writeLock(dataDir, '')
  const {startInstalled} = await loadStagedStart(out)
  await assert.rejects(startInstalled({mode: 'open', location: dataDir, port: String(await freePort()), pin}), e => e && e.code === 'EEXIST')
  assert.equal(readLock(dataDir), '', 'legacy empty lock untouched by startInstalled refusal')
})
