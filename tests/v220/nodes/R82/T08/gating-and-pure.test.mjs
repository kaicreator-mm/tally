import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, writeFileSync, readFileSync, readdirSync, mkdirSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

import {
  evaluateRealDriveGate, evaluateGeminiManualGate, evaluateMtPruningGate,
  validateHumanGeminiReceipt,
} from '../../../../../tests/v220/journeys/r82/gating.mjs'
import {sampleApprovedMtPruningDirReadOnly} from '../../../../../tests/v220/journeys/r82/sampling.mjs'
import {
  MANDATORY_JOURNEY_IDS, CANONICAL_LAYERS, EXTERNAL_NOT_RUN_CODES,
  computeEngineeringGate, computeLayerSummary,
} from '../../../../../tests/v220/journeys/r82/summary.mjs'
import {buildRealDrivePlanIfApproved} from '../../../../../tests/v220/journeys/r82/j07-j08.mjs'

function mkTempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  t.after(() => { try { rmSync(dir, {recursive: true, force: true, maxRetries: 3, retryDelay: 50}) } catch {} })
  return dir
}

test('J07 real Drive gate requires explicit 4-part approval and never infers gdrive permission from env or user rclone config', () => {
  const source = readFileSync(new URL('../../../../../tests/v220/journeys/r82/gating.mjs', import.meta.url), 'utf8')
  assert.ok(!/gdrive/i.test(source), 'gating module must never reference or infer gdrive remotes')

  for (const env of [
    {},
    {RCLONE_CONFIG: 'C:/Users/someone/AppData/Roaming/rclone/rclone.conf'},
    {RCLONE_REMOTE: 'gdrive:AgentExchange'},
    {TALLY_R82_DRIVE_REMOTE: 'gdrive'},
    {TALLY_R82_ALLOW_REAL_DRIVE: '1'},
    {TALLY_R82_ALLOW_REAL_DRIVE: '1', TALLY_R82_DRIVE_APPROVED_REMOTE: 'drive_test'},
    {TALLY_R82_ALLOW_REAL_DRIVE: 'true', TALLY_R82_DRIVE_APPROVED_REMOTE: 'drive_test', TALLY_R82_DRIVE_APPROVED_CONFIG: 'x', TALLY_R82_DRIVE_APPROVED_ROOT: 'sub'},
  ]) {
    const r = evaluateRealDriveGate(env, {configExists: true})
    assert.equal(r.allowed, false, JSON.stringify(env))
    assert.equal(r.uniqueGap, r.code)
  }

  const partial = evaluateRealDriveGate({TALLY_R82_ALLOW_REAL_DRIVE: '1'}, {configExists: true})
  assert.equal(partial.code, 'REAL_DRIVE_EXPLICIT_APPROVAL_MISSING')
  assert.ok(Array.isArray(partial.missing) && partial.missing.length >= 3)

  const unsafeRoot = evaluateRealDriveGate({
    TALLY_R82_ALLOW_REAL_DRIVE: '1',
    TALLY_R82_DRIVE_APPROVED_REMOTE: 'drive_test',
    TALLY_R82_DRIVE_APPROVED_CONFIG: 'cfg',
    TALLY_R82_DRIVE_APPROVED_ROOT: '/',
  }, {configExists: true})
  assert.equal(unsafeRoot.allowed, false)
  assert.equal(unsafeRoot.code, 'REAL_DRIVE_APPROVED_ROOT_UNSAFE')

  const traversalRoot = evaluateRealDriveGate({
    TALLY_R82_ALLOW_REAL_DRIVE: '1',
    TALLY_R82_DRIVE_APPROVED_REMOTE: 'drive_test',
    TALLY_R82_DRIVE_APPROVED_CONFIG: 'cfg',
    TALLY_R82_DRIVE_APPROVED_ROOT: '../escape',
  }, {configExists: true})
  assert.equal(traversalRoot.allowed, false)

  const missingCfg = evaluateRealDriveGate({
    TALLY_R82_ALLOW_REAL_DRIVE: '1',
    TALLY_R82_DRIVE_APPROVED_REMOTE: 'drive_test',
    TALLY_R82_DRIVE_APPROVED_CONFIG: 'cfg',
    TALLY_R82_DRIVE_APPROVED_ROOT: 'AgentExchange/T08Synthetic',
  }, {configExists: false})
  assert.equal(missingCfg.allowed, false)

  const okEnv = {
    TALLY_R82_ALLOW_REAL_DRIVE: '1',
    TALLY_R82_DRIVE_APPROVED_REMOTE: 'drive_test',
    TALLY_R82_DRIVE_APPROVED_CONFIG: 'cfg',
    TALLY_R82_DRIVE_APPROVED_ROOT: 'AgentExchange/T08Synthetic',
  }
  const ok = evaluateRealDriveGate(okEnv, {configExists: true})
  assert.equal(ok.allowed, true)
  assert.equal(ok.rootPath, 'AgentExchange/T08Synthetic')
  const plan = buildRealDrivePlanIfApproved(okEnv, {configExists: true, stagingRoot: '/tmp/s', stagingDir: '/tmp/u', cfgFile: 'cfg'})
  assert.equal(plan.approved, true)
  assert.ok(plan.roots.every(r => r.target.endsWith('AgentExchange/T08Synthetic') || r.target.includes('AgentExchange/T08Synthetic')), 'targets must stay under approved root subfolder, never bare remote root')
})

test('J08 Gemini manual gate never accepts API keys/cookies as human execution and requires human receipt fields', () => {
  for (const env of [
    {},
    {GEMINI_API_KEY: 'key'},
    {GOOGLE_API_KEY: 'key'},
    {GEMINI_WEB_URL: 'https://gemini.example/'},
    {TALLY_R82_GEMINI_HUMAN_RECEIPT: '/tmp/nonexistent-receipt.json'},
  ]) {
    const r = evaluateGeminiManualGate(env, {receiptExists: false})
    assert.equal(r.started, false)
    assert.equal(r.code, 'GEMINI_HUMAN_SESSION_NOT_STARTED')
    assert.equal(r.uniqueGap, 'GEMINI_HUMAN_SESSION_NOT_STARTED')
  }
  const withFile = evaluateGeminiManualGate({TALLY_R82_GEMINI_HUMAN_RECEIPT: '/tmp/r.json'}, {receiptExists: true})
  assert.equal(withFile.started, true)

  assert.equal(validateHumanGeminiReceipt(null).valid, false)
  assert.equal(validateHumanGeminiReceipt({humanConfirmed: true}).valid, false)
  const good = validateHumanGeminiReceipt({
    humanConfirmed: true, openedDriveMaterials: true, geminiReturnedArtifact: true,
    returnedFileSha256: 'a'.repeat(64), operatorNote: '人工在 Gemini Web 打开并导出回复',
  })
  assert.equal(good.valid, true, JSON.stringify(good))
})

test('J05 MT-Pruning approved-dir gate only accepts explicit variable and read-only sampler never touches forbidden subsets or symlinks', t => {
  assert.equal(evaluateMtPruningGate({}).approved, false)
  assert.equal(evaluateMtPruningGate({MT_PRUNING_DIR: '/tmp/x'}).approved, false)
  assert.equal(evaluateMtPruningGate({MT_PRUNING_APPROVED_DIR: '/tmp/x'}).approved, false)
  const g1 = evaluateMtPruningGate({TALLY_R82_MT_PRUNING_APPROVED_DIR: '/missing/dir'}, {dirExists: false})
  assert.equal(g1.approved, false)
  assert.equal(g1.gapCode, 'MT_PRUNING_APPROVED_DIR_NOT_FOUND')

  const goodDir = mkTempDir(t, 't08-mt-good-')
  writeFileSync(join(goodDir, 'sample-a.csv'), 'id,v\n1,a\n2,b\n1,a\n', 'utf8')
  writeFileSync(join(goodDir, 'sample-b.jsonl'), '{"id":1}\n{bad\n{"id":2}\n', 'utf8')
  writeFileSync(join(goodDir, 'ignored.bin'), Buffer.from([1, 2, 3]))
  const before = Object.fromEntries(readdirSync(goodDir).map(n => [n, readFileSync(join(goodDir, n))]))

  const g2 = evaluateMtPruningGate({TALLY_R82_MT_PRUNING_APPROVED_DIR: goodDir}, {dirExists: true})
  assert.equal(g2.approved, true)
  const s = sampleApprovedMtPruningDirReadOnly(goodDir)
  assert.equal(s.readOnly, true)
  assert.equal(s.fileCount, 2)
  assert.equal(s.trainExecuted, false)
  assert.equal(s.writebackExecuted, false)
  assert.equal(s.allBytesUnchanged, true)
  const csvStat = s.samples.find(x => x.fileName === 'sample-a.csv')
  assert.ok(csvStat)
  assert.equal(csvStat.rowCount, 3)
  assert.equal(csvStat.duplicateCount, 1)
  const jlStat = s.samples.find(x => x.fileName === 'sample-b.jsonl')
  assert.equal(jlStat.parseErrorCount, 1)
  assert.deepEqual(jlStat.parseErrorLines, [2])
  assert.ok(s.samples.every(x => !x.fileName.includes('/') && !x.fileName.includes('\\')), 'sampler evidence carries bare file names only')
  for (const [n, buf] of Object.entries(before)) assert.ok(readFileSync(join(goodDir, n)).equals(buf), 'file ' + n + ' byte-identical after sampling')
  assert.deepEqual(readdirSync(goodDir).sort(), Object.keys(before).sort(), 'no extra files written into approved dir')

  const trainDir = mkTempDir(t, 't08-mt-train-')
  writeFileSync(join(trainDir, 'ok.csv'), 'a,b\n1,2\n', 'utf8')
  mkdirSync(join(trainDir, 'holdout'))
  writeFileSync(join(trainDir, 'holdout', 'secret.csv'), 'x\n', 'utf8')
  assert.throws(() => sampleApprovedMtPruningDirReadOnly(trainDir), e => e.code === 'MT_PRUNING_FORBIDDEN_SUBSET_DIR_PRESENT')
  assert.ok(readFileSync(join(trainDir, 'holdout', 'secret.csv'), 'utf8') === 'x\n')

  const linkDir = mkTempDir(t, 't08-mt-link-')
  writeFileSync(join(linkDir, 'target.csv'), 'a\n1\n', 'utf8')
  const symDir = mkTempDir(t, 't08-mt-sym-')
  try {
    const {symlinkSync} = requireFs()
    symlinkSync(join(linkDir, 'target.csv'), join(symDir, 'link.csv'))
  } catch {
    // If symlink privilege is unavailable on host, verify guard via junction-less file filter behavior is skipped explicitly.
  }
  if (readdirSync(symDir).length > 0) {
    assert.throws(() => sampleApprovedMtPruningDirReadOnly(symDir), e => e.code === 'MT_PRUNING_SYMLINK_REFUSED')
  }
})

import {symlinkSync as _symlinkSync} from 'node:fs'
function requireFs() { return {symlinkSync: _symlinkSync} }

function fakeJourneys(overrides = {}) {
  const baseLayer = (layer, status = 'PASS') => ({
    layer, status, command: 'test', exitCode: status === 'PASS' ? 0 : (status === 'NOT_RUN' ? null : 1),
    passFailSkip: {pass: status === 'PASS' ? 2 : 0, fail: status === 'FAIL' ? 1 : 0, skip: 0},
  })
  const rows = []
  for (const id of MANDATORY_JOURNEY_IDS) {
    const layer = id === 'J10' ? 'installed-browser' : 'real-rclone-local'
    rows.push({id, status: 'PASS', reasonCode: null, uniqueGaps: [], layers: [baseLayer(layer, 'PASS')], passFailSkip: {pass: 2, fail: 0, skip: 0}})
  }
  rows.push({
    id: 'J07', status: 'NOT_RUN', reasonCode: EXTERNAL_NOT_RUN_CODES.J07, uniqueGaps: [EXTERNAL_NOT_RUN_CODES.J07],
    layers: [baseLayer('real-drive', 'NOT_RUN')], passFailSkip: {pass: 0, fail: 0, skip: 0},
  })
  rows.push({
    id: 'J08', status: 'NOT_RUN', reasonCode: EXTERNAL_NOT_RUN_CODES.J08, uniqueGaps: [EXTERNAL_NOT_RUN_CODES.J08],
    layers: [baseLayer('human-gemini-web', 'NOT_RUN')], passFailSkip: {pass: 0, fail: 0, skip: 0},
  })
  return rows.map(r => ({...r, ...(overrides[r.id] ? overrides[r.id](r) : {})}))
}

test('summary and engineering gate enforce mandatory PASS, external-only NOT_RUN with one unique gap, and forbid cross-layer signing', () => {
  const okRows = fakeJourneys()
  const gate = computeEngineeringGate(okRows)
  assert.equal(gate.allExpectedMet, true, JSON.stringify(gate))
  assert.deepEqual(gate.mandatoryFailed, [])
  assert.equal(gate.uniqueGapsOk, true)
  assert.equal(gate.layerSigningConsistent, true)

  const ls = computeLayerSummary(okRows)
  assert.deepEqual(Object.keys(ls.canonical).sort(), [...CANONICAL_LAYERS].sort())
  assert.equal(ls.canonical['real-drive'].pass, 0)
  assert.ok(ls.canonical['real-drive'].notRun >= 1)
  assert.equal(ls.canonical['human-gemini-web'].pass, 0)
  assert.ok(ls.canonical['human-gemini-web'].notRun >= 1)
  assert.ok(ls.canonical['real-rclone-local'].pass > 0)
  assert.ok(ls.canonical['installed-browser'].pass > 0)

  // Mandatory journey FAIL or NOT_RUN must block engineering gate.
  assert.equal(computeEngineeringGate(fakeJourneys({J03: r => ({...r, status: 'FAIL'})})).allExpectedMet, false)
  assert.equal(computeEngineeringGate(fakeJourneys({J10: r => ({...r, status: 'NOT_RUN'})})).allExpectedMet, false)

  // J07/J08 NOT_RUN only allowed with exact external reason code and exactly one unique gap.
  assert.equal(computeEngineeringGate(fakeJourneys({J07: r => ({...r, reasonCode: 'INTERNAL_ERROR'})})).allExpectedMet, false)
  assert.equal(computeEngineeringGate(fakeJourneys({J07: r => ({...r, uniqueGaps: []})})).uniqueGapsOk, false)
  assert.equal(computeEngineeringGate(fakeJourneys({J08: r => ({...r, uniqueGaps: ['g1', 'g2']})})).uniqueGapsOk, false)

  // Layer impersonation guards: pure/fake-runner layer cannot sign real-drive PASS; NOT_RUN real-drive cannot coexist with real-drive PASS.
  const impostorJ07 = fakeJourneys({J07: r => ({...r, status: 'PASS', layers: [{...r.layers[0], layer: 'pure', status: 'PASS'}]})})
  assert.equal(computeEngineeringGate(impostorJ07).layerSigningConsistent, false)
  assert.equal(computeEngineeringGate(impostorJ07).allExpectedMet, false)

  const splitSign = fakeJourneys({
    J07: r => ({
      ...r, status: 'NOT_RUN',
      layers: [...r.layers, {layer: 'real-drive', status: 'PASS', passFailSkip: {pass: 1, fail: 0, skip: 0}}],
    }),
  })
  assert.equal(computeEngineeringGate(splitSign).layerSigningConsistent, false)

  const fakeDrivePassOnJ08 = fakeJourneys({
    J08: r => ({
      ...r, status: 'PASS',
      layers: [{layer: 'fake-runner', status: 'PASS', passFailSkip: {pass: 1, fail: 0, skip: 0}}],
    }),
  })
  assert.equal(computeEngineeringGate(fakeDrivePassOnJ08).layerSigningConsistent, false)
})
