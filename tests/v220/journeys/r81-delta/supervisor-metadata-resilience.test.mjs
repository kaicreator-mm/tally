// R8.1 delta D04 (#780) supervisor state metadata resilience under transient Windows file-share locks.
// Exposes real product race seen in cumulative local-matrix reg-M01 (local-launcher.test.mjs:245 got 'starting'
// instead of 'failed' after supervisor exited 1): saveState atomic renameSync fails with EPERM under transient
// FileShare.None lock on state.json and bare `catch{}` swallows it, leaving stale 'starting' metadata forever.
// Uses real supervisor child process and real PowerShell FileShare.None handle (no product test hooks).
import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {randomBytes} from 'node:crypto'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const localHost = join(ROOT, 'scripts/v220/package/local-host.mjs')

function setupCase(childExitDelayMs) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'd04-sup-lock-')))
  const out = join(root, 'out')
  const script = join(out, 'scripts/v220/package/start.mjs')
  mkdirSync(join(out, 'scripts/v220/package'), {recursive: true})
  writeFileSync(script, `setTimeout(()=>{process.stderr.write('fixture refused startup\\n');process.exit(3)},${childExitDelayMs})\n`, 'utf8')
  const data = join(root, 'data')
  const stateDir = data + '.local-host'
  const statePath = join(stateDir, 'state.json')
  const lockMarker = join(root, 'locked.marker')
  const instanceId = randomBytes(16).toString('hex')
  const pin = 'a'.repeat(64)
  const port = String(47000 + Math.floor(Math.random() * 1500))
  const args = [localHost, '--start', script, '--out', out, '--data', data, '--port', port, '--pin', pin, '--mode', 'open', '--state-dir', stateDir, '--instance', instanceId]
  return {root, stateDir, statePath, lockMarker, instanceId, args}
}

function startExclusiveLocker(statePath, lockMarker, lockMs, requireChildPid) {
  const p = statePath.replaceAll('\\', '/').replaceAll('/', '\\\\')
  const m = lockMarker.replaceAll('\\', '/').replaceAll('/', '\\\\')
  const cond = requireChildPid
    ? `if($j.childPid){break}`
    : `break`
  const ps = [
    "$ErrorActionPreference='Stop'",
    `$p='${p}'`,
    'while($true){ if(Test-Path -LiteralPath $p){ try{ $j=Get-Content -LiteralPath $p -Raw | ConvertFrom-Json; ' + cond + ' }catch{} }; Start-Sleep -Milliseconds 10 }',
    `$fs=[System.IO.File]::Open($p,'Open','Read','None')`,
    `[IO.File]::WriteAllText('${m}', 'locked')`,
    `Start-Sleep -Milliseconds ${lockMs}`,
    '$fs.Dispose()',
  ].join('; ')
  return spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true})
}

test('supervisor records failed startup (not stale starting) across transient FileShare.None lock on state.json', {timeout: 30000}, async t => {
  if (process.platform !== 'win32') { t.skip('Windows FileShare.None lock semantics'); return }
  const c = setupCase(450)
  const locker = startExclusiveLocker(c.statePath, c.lockMarker, 800, true)
  const lockerExit = once(locker, 'exit')
  const supervisor = spawn(process.execPath, c.args, {cwd: c.root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true})
  const supExit = once(supervisor, 'exit')
  let stderr = ''
  supervisor.stderr.on('data', ch => { stderr += ch })
  const [code] = await supExit
  await lockerExit
  await new Promise(r => setTimeout(r, 80))
  try {
    const state = JSON.parse(readFileSync(c.statePath, 'utf8'))
    const tmpLeftovers = readdirSync(c.stateDir).filter(n => n.includes('.tmp-'))
    assert.equal(code, 1, 'failed startup must exit 1; stderr=' + stderr.slice(-400))
    assert.equal(state.instanceId, c.instanceId)
    assert.equal(state.state, 'failed', 'supervisor exited 1 but left stale state.state=' + state.state + ' error=' + String(state.error) + ' stderr=' + stderr.slice(-300))
    assert.ok(typeof state.error === 'string' && state.error.includes('CHILD_EXITED_BEFORE_READY'), 'expected failure reason persisted, got ' + JSON.stringify(state.error))
    assert.deepEqual(tmpLeftovers, [], 'failed saveState left temp files behind: ' + tmpLeftovers.join(','))
    assert.ok(existsSync(join(c.stateDir, 'host.log')))
    assert.equal(existsSync(join(c.stateDir, 'stop.request.json')), false)
  } finally {
    rmSync(c.root, {recursive: true, force: true})
  }
})

test('supervisor retries transient state lock on initial childPid write and still persists failed state', {timeout: 30000}, async t => {
  if (process.platform !== 'win32') { t.skip('Windows FileShare.None lock semantics'); return }
  const c = setupCase(600)
  const locker = startExclusiveLocker(c.statePath, c.lockMarker, 850, false)
  const lockerExit = once(locker, 'exit')
  const supervisor = spawn(process.execPath, c.args, {cwd: c.root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true})
  const supExit = once(supervisor, 'exit')
  let stderr = ''
  supervisor.stderr.on('data', ch => { stderr += ch })
  const [code] = await supExit
  await lockerExit
  await new Promise(r => setTimeout(r, 80))
  try {
    const state = JSON.parse(readFileSync(c.statePath, 'utf8'))
    const tmpLeftovers = readdirSync(c.stateDir).filter(n => n.includes('.tmp-'))
    assert.equal(code, 1, 'failed startup must exit 1; stderr=' + stderr.slice(-400))
    assert.equal(state.instanceId, c.instanceId)
    assert.equal(state.state, 'failed', 'stale state after lock contention: ' + JSON.stringify({state: state.state, error: state.error, childPid: state.childPid}))
    assert.ok(typeof state.error === 'string' && (state.error.includes('CHILD_EXITED_BEFORE_READY') || state.error.includes('SUPERVISOR_')))
    assert.deepEqual(tmpLeftovers, [], 'temp files left behind after retries: ' + tmpLeftovers.join(','))
  } finally {
    rmSync(c.root, {recursive: true, force: true})
  }
})
