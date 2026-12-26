import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {existsSync, readFileSync, readdirSync, statSync} from 'node:fs'
import {join, relative, sep, isAbsolute} from 'node:path'
import {tmpdir, homedir} from 'node:os'
import {fileURLToPath} from 'node:url'

import {runR82Acceptance} from '../../../../../tests/v220/journeys/r82/run.mjs'

const root = fileURLToPath(new URL('../../../../../', import.meta.url))
const EVIDENCE_DIR = process.env.TALLY_R82_T08_EVIDENCE || 'D:/xDev/_tmp/TALLY_V220_R82/tally/T08'
const EXPECTED_HEAD = process.env.TALLY_R82_EXPECTED_HEAD || null

function git(args) {
  return execFileSync('git', args, {cwd: root, encoding: 'utf8', shell: false, windowsHide: true}).trim()
}

function walkFiles(dir) {
  const out = []
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) out.push(...walkFiles(p))
    else if (st.isFile()) out.push(p)
  }
  return out
}

test('R8.2 T08 full layered acceptance journeys replay: J01–J06 & J09–J12 PASS on real layers, J07/J08 external-only NOT_RUN with artifacts, sanitized evidence', {timeout: 1800000}, async t => {
  assert.equal(process.versions.node.split('.')[0], '24', 'T08 acceptance requires Node 24')
  const headBefore = git(['rev-parse', 'HEAD'])
  const statusBefore = git(['status', '--porcelain', '-uall'])
  const r4PinRaw = JSON.parse(readFileSync(join(root, 'apps/tally-host/src/elements/r4/pin.json'), 'utf8'))

  const results = await runR82Acceptance({
    evidenceDir: EVIDENCE_DIR,
    // Fresh per-run OS-temp work dir outside evidenceDir and outside repo (never leaves temp DBs or stage OUT in evidence).
    workDir: null,
    repoRoot: root,
  })

  const headAfter = git(['rev-parse', 'HEAD'])
  assert.equal(headAfter, headBefore, 'HEAD must not move during T08 journeys (no commit/push)')
  assert.equal(git(['status', '--porcelain', '-uall']), statusBefore, 'worktree git status must be byte-identical before and after journeys')

  // 1. Overall engineering gate and 12-row completeness.
  assert.equal(results.journeys.length, 12)
  assert.deepEqual(results.journeys.map(j => j.id), Array.from({length: 12}, (_, i) => 'J' + String(i + 1).padStart(2, '0')))
  assert.equal(results.engineeringGate.allExpectedMet, true, JSON.stringify(results.engineeringGate, null, 2))
  assert.deepEqual(results.engineeringGate.mandatoryFailed, [])
  assert.equal(results.engineeringGate.layerSigningConsistent, true)
  assert.equal(results.engineeringGate.uniqueGapsOk, true)
  assert.equal(results.headSha, headBefore)
  assert.match(results.sourceTree, /^[a-f0-9]{40}$/)
  assert.equal(results.r4Pin.commit, r4PinRaw.commit)
  assert.equal(results.r4Pin.tree, r4PinRaw.tree)
  assert.ok(results.stage.pin && results.stage.exitCode === 0, 'real stage.mjs ran with integrity pin')

  // 2. Mandatory journeys J01–J06 and J09–J12 all truly PASS with non-zero pass counts and all layers PASS.
  for (const id of ['J01', 'J02', 'J03', 'J04', 'J05', 'J06', 'J09', 'J10', 'J11', 'J12']) {
    const row = results.journeys.find(j => j.id === id)
    assert.equal(row.status, 'PASS', id + ' status=' + row.status + ' reasons=' + JSON.stringify(row.layers.flatMap(l => l.reasons || [])))
    assert.equal(row.passFailSkip.fail, 0, id + ' fail count')
    assert.ok(row.passFailSkip.pass > 0, id + ' has real pass checks')
    assert.ok(row.layers.length >= 1, id + ' has sub-layers')
    for (const l of row.layers) {
      assert.equal(l.status, 'PASS', id + ' layer ' + l.layer + ' status')
      assert.equal(l.exitCode, 0, id + ' layer ' + l.layer + ' exitCode')
      assert.equal(l.passFailSkip.fail, 0, id + ' layer ' + l.layer + ' fail')
    }
  }

  // Specific journey content checks (evidence carries numbers, not just booleans).
  const byId = Object.fromEntries(results.journeys.map(j => [j.id, j]))
  assert.ok(byId.J06.observed.realGithubNonGetRequests === 0, 'J06 real GitHub strictly GET-only')
  assert.equal(byId.J06.observed.t07CommitSha, 'e166f86afb3c1fe4fa27dcd3ddcd49a0e061a5b2')
  assert.equal(byId.J06.observed.t07TreeSha, 'bd213ad929d97218205e063776349ab4d1a7ee92')
  assert.ok(byId.J06.observed.realGithubGets >= 5)
  assert.ok(byId.J10.observed.screenshotsCount >= 12)
  assert.deepEqual([...byId.J10.observed.viewports].sort(), ['1280', '390'])
  assert.deepEqual([...byId.J10.observed.locales].sort(), ['en', 'zh-CN'])
  assert.equal(byId.J10.observed.exchangeBrowserStillTouched, false)
  assert.ok(byId.J11.observed.observedFourIds.sort().join(',') === ['agent.handoff.package', 'artifact.exchange', 'artifact.manifest', 'storage.rclone'].sort().join(','))

  // 3. J07 and J08 NOT_RUN ONLY for explicit external prerequisites, one unique gap each, zero fake claims.
  const j07 = byId.J07, j08 = byId.J08
  assert.equal(j07.status, 'NOT_RUN')
  assert.equal(j07.reasonCode, 'REAL_DRIVE_EXPLICIT_APPROVAL_MISSING')
  assert.deepEqual(j07.uniqueGaps, ['REAL_DRIVE_EXPLICIT_APPROVAL_MISSING'])
  assert.equal(j07.observed.realDriveCallsMade, 0)
  assert.equal(j07.observed.userDrivePermissionInferred, false)
  assert.ok(j07.layers.some(l => l.layer === 'real-drive' && l.status === 'NOT_RUN'))
  assert.ok(!j07.layers.some(l => l.layer === 'real-drive' && l.status === 'PASS'))

  assert.equal(j08.status, 'NOT_RUN')
  assert.equal(j08.reasonCode, 'GEMINI_HUMAN_SESSION_NOT_STARTED')
  assert.deepEqual(j08.uniqueGaps, ['GEMINI_HUMAN_SESSION_NOT_STARTED'])
  assert.equal(j08.observed.humanSimulationPerformed, false)
  assert.equal(j08.observed.geminiBrowserAutomationUsed, false)
  assert.equal(j08.observed.modelApiCalled, false)
  assert.ok(j08.layers.some(l => l.layer === 'human-gemini-web' && l.status === 'NOT_RUN'))

  // Launch text and minimal package persisted in T08 evidence dir and internally consistent.
  const launchPath = join(EVIDENCE_DIR, 'launch-text.txt')
  const zipPath = join(EVIDENCE_DIR, 'minimal-package.zip')
  const manifestPath = join(EVIDENCE_DIR, 'minimal-package', 'manifest.json')
  assert.ok(existsSync(launchPath), 'launch-text.txt saved')
  assert.ok(existsSync(zipPath), 'minimal-package.zip saved')
  assert.ok(existsSync(manifestPath), 'unpacked manifest.json saved')
  const launchText = readFileSync(launchPath, 'utf8').trim()
  const zipBytes = readFileSync(zipPath)
  assert.ok(zipBytes.length > 200 && zipBytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])))
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  assert.equal(manifest.packageId, j08.observed.packageId)
  assert.ok(launchText.includes(j08.observed.handoffId) && launchText.includes(j08.observed.replyPath), 'launch text mentions handoffId and replyPath')
  assert.ok(launchText.includes('START-HERE.md'))
  assert.ok(existsSync(join(EVIDENCE_DIR, 'J08-manual-todo.json')))
  assert.ok(existsSync(join(EVIDENCE_DIR, 'manual-steps.txt')))
  assert.ok(Array.isArray(results.externalGaps) && results.externalGaps.length === 2)
  assert.ok(Array.isArray(results.independentGaps) && results.independentGaps.some(g => g.gapId === 'MT_PRUNING_APPROVED_SAMPLE_DIR_NOT_SPECIFIED' && g.status === 'NOT_RUN'))

  // 4. Canonical six layers separated in summary; no layer cross-signed.
  for (const layer of ['pure', 'fake-runner', 'real-rclone-local', 'real-drive', 'human-gemini-web', 'installed-browser']) {
    assert.ok(results.byLayer.canonical[layer], 'canonical layer present: ' + layer)
  }
  assert.ok(results.byLayer.canonical.pure.pass > 0)
  assert.ok(results.byLayer.canonical['fake-runner'].pass > 0)
  assert.ok(results.byLayer.canonical['real-rclone-local'].pass > 0)
  assert.ok(results.byLayer.canonical['installed-browser'].pass > 0)
  assert.equal(results.byLayer.canonical['real-drive'].pass, 0)
  assert.ok(results.byLayer.canonical['real-drive'].notRun >= 1)
  assert.equal(results.byLayer.canonical['human-gemini-web'].pass, 0)
  assert.ok(results.byLayer.canonical['human-gemini-web'].notRun >= 1)

  // 5. results.json and screenshots and logs all present on disk.
  const diskResults = JSON.parse(readFileSync(join(EVIDENCE_DIR, 'results.json'), 'utf8'))
  assert.deepEqual(diskResults.journeys.map(j => [j.id, j.status]), results.journeys.map(j => [j.id, j.status]))
  const shotsDir = join(EVIDENCE_DIR, 'screenshots')
  const shots = readdirSync(shotsDir).filter(n => n.endsWith('.png'))
  assert.ok(shots.length >= 12, 'screenshots saved: ' + shots.length)
  for (const s of shots) assert.ok(statSync(join(shotsDir, s)).size > 2000, 'screenshot non-empty: ' + s)
  assert.ok(existsSync(join(EVIDENCE_DIR, 'SHA256SUMS')))
  assert.ok(existsSync(join(EVIDENCE_DIR, 'experience.jsonl')))
  assert.ok(existsSync(join(EVIDENCE_DIR, 'j-summary.json')))

  // 6. Evidence sanitization scan: zero machine paths, usernames, passwords, cookies or token substrings in any evidence file.
  const userProfile = process.env.USERPROFILE || homedir()
  const forbidden = [
    root, root.replaceAll('\\', '/'),
    userProfile, userProfile.replaceAll('\\', '/'),
    'C:\\Users\\', 'C:/Users/',
    EVIDENCE_DIR, EVIDENCE_DIR.replaceAll('/', '\\'),
    'password-123', 'tally_session=', 'ghp_', 'github_pat_',
  ]
  // Also never leak raw rclone local alias config target string or GitHub bearer token.
  let ghToken = null
  try {
    ghToken = execFileSync('gh', ['auth', 'token'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000}).trim()
  } catch {}
  if (ghToken && ghToken.length > 10) forbidden.push(ghToken)

  const leaks = []
  const allFiles = walkFiles(EVIDENCE_DIR)
  for (const f of allFiles) {
    const rel = relative(EVIDENCE_DIR, f)
    if (rel.startsWith('work' + sep) || rel.split(sep).includes('node_modules')) continue
    const ext = f.slice(f.lastIndexOf('.')).toLowerCase()
    if (['.json', '.jsonl', '.txt', '.log', '.csv', '.jsonl', '.md', ''].includes(ext) || ext === '.mjs') {
      const txt = readFileSync(f, 'utf8')
      for (const bad of forbidden) {
        if (bad && txt.includes(bad)) leaks.push(rel + ' contains forbidden ' + bad.slice(0, 18))
      }
    }
  }
  assert.deepEqual(leaks, [], 'evidence sanitization leaks found: ' + JSON.stringify(leaks.slice(0, 20)))

  // Also confirm expected HEAD pin matches prompt pin when running after T07 push.
  if (EXPECTED_HEAD) assert.equal(headAfter, EXPECTED_HEAD)
  void spawnSync
})
