import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {parseSourceLock} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import * as dataR11 from '../../../../../packages/tally-data-business/src/r11/index.ts'
import {MY, ZH, cleanBundle, fitRow, sha256, tempDir, writeJsonl, writeText} from './fixtures.mjs'

const {importR11Intake, createIntakeLedger, parseIntakeManifest} = dataR11
const HEX = (c) => c.repeat(64)
function r3Text(seed, isMy) {
  let a = seed >>> 0
  const rnd = () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296 }
  const lo = isMy ? 0x1000 : 0x4E00, span = isMy ? 34 : 3000
  const out = []
  for (let i = 0; i < (isMy ? 18 : 16); i++) out.push(lo + Math.floor(rnd() * span))
  return String.fromCodePoint(...out)
}

test('R3-P1 FIT pool role whitelist: eval/EVAL/validation/numeric/foo_bar/mismatched/null labels all get findings and never enter training or SourceLock', async t => {
  const dir = tempDir(t)
  const clean = [
    fitRow(0, {id: 'ok-0', group: 'ok-g0'}),
    fitRow(1, {id: 'ok-1', group: 'ok-g1'}),
    fitRow(2, {id: 'ok-2', group: 'ok-g2'}),
    fitRow(3, {id: 'ok-3', group: 'ok-g3'}),
  ]
  // Each bad row has otherwise clean schema, direction, text script, review and admission so ONLY role label can exclude it.
  const badSpecs = [
    ['role-eval-lower', {role: 'eval'}, 'EVAL_ROLE_IN_SOURCE'],
    ['role-EVAL-upper', {role: 'EVAL'}, 'EVAL_ROLE_IN_SOURCE'],
    ['role-validation-lower', {role: 'validation'}, 'EVAL_ROLE_IN_SOURCE'],
    ['role-VALIDATION-upper', {role: 'VALIDATION'}, 'EVAL_ROLE_IN_SOURCE'],
    ['role-numeric-123', {role: 123}, 'INVALID_ROLE_LABEL'],
    ['role-numeric-0', {role: 0}, 'INVALID_ROLE_LABEL'],
    ['role-foo-bar', {role: 'foo_bar'}, 'ROLE_MISMATCH'],
    ['role-empty', {role: ''}, 'INVALID_ROLE_LABEL'],
    ['role-blank', {role: '   '}, 'INVALID_ROLE_LABEL'],
    ['role-null-present', {role: null}, 'INVALID_ROLE_LABEL'],
    ['role-dev-in-fit', {role: 'dev'}, 'ROLE_MISMATCH'],
    ['role-ret-in-fit', {role: 'RETENTION'}, 'ROLE_MISMATCH'],
  ]
  const badRows = badSpecs.map(([id, patch], i) => ({
    id, group: `bad-g-${i}`, direction: 'zh-my',
    source: ZH[(i + 4) % ZH.length] + '角色反例' + String(i),
    target: MY[(i + 1) % MY.length],
    origin: 'role-counterexample', training_admitted: true,
    ...patch,
  }))
  const allRows = [...clean, ...badRows]
  // Absolute pool.file path passed deliberately also tests sourceMapping path hygiene.
  const absFitPath = join(dir, 'fit-with-abs-path.jsonl')
  const ff = writeJsonl(absFitPath, allRows)
  writeText(join(dir, 'review.md'), 'valid pool review receipt\n')
  const manifest = {
    schema: 'tally-r11-intake-v1', project: 'r3-role-whitelist', version: 'v1', licenseScope: 'local',
    sources: [{
      id: 'src-fit', kind: 'finetune-project', admitted: true, reviewFile: 'review.md',
      pools: [{name: 'fit', role: 'FIT', file: absFitPath, sha256: ff.sha256}],
    }],
  }
  const r = await importR11Intake(manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.freezeBlocked, false)
  assert.equal(r.trainingAuthorized, true)
  assert.deepEqual(r.trainingRows.map(x => x.id).sort(), ['ok-0', 'ok-1', 'ok-2', 'ok-3'])

  for (let i = 0; i < badSpecs.length; i++) {
    const [id, , expectedReason] = badSpecs[i]
    const f = r.findings.find(x => x.id === id)
    assert.ok(f, `missing finding for ${id} (reviewer found these entered training without finding)`)
    assert.equal(f.kind, 'FILTER')
    assert.equal(f.line, 5 + i, `line locator for ${id}`)
    assert.ok(f.reasons.length >= 1, `empty reasons for ${id}`)
    assert.ok(f.reasons.includes(expectedReason), `${id} expected ${expectedReason}, got ${JSON.stringify(f.reasons)}`)
  }
  assert.ok(!r.trainingRows.some(x => badSpecs.some(([id]) => x.id === id)), 'bad role rows in trainingRows')
  assert.ok(!r.sourceMapping.some(m => badSpecs.some(([id]) => m.id === id) && m.inTraining), 'bad role rows marked inTraining in sourceMapping')
  assert.ok(r.sourceLock && parseSourceLock(r.sourceLock).ok)
  assert.deepEqual(r.sourceLock.denominators, {raw: 4, families: 4, directed: 4})

  // No absolute host path leakage in sourceMapping locators when input file path was absolute.
  const smText = JSON.stringify(r.sourceMapping)
  assert.ok(!smText.includes(absFitPath) && !/[A-Za-z]:[\\/]/.test(smText), `absolute path leaked in sourceMapping: ${smText.slice(0, 200)}`)
})

test('R3-P1 FIT pool containing ONLY invalid role rows cannot produce trainingRows or SourceLock', async t => {
  const dir = tempDir(t)
  const rows = [
    {id: 'only-eval', group: 'g1', role: 'EVAL', direction: 'zh-my', source: ZH[0], target: MY[0], origin: 'x', training_admitted: true},
    {id: 'only-num', group: 'g2', role: 7, direction: 'zh-my', source: ZH[1], target: MY[1], origin: 'x', training_admitted: true},
    {id: 'only-foo', group: 'g3', role: 'foo_bar', direction: 'zh-my', source: ZH[2], target: MY[2], origin: 'x', training_admitted: true},
  ]
  const f = writeJsonl(join(dir, 'fit.jsonl'), rows)
  writeText(join(dir, 'review.md'), 'review\n')
  const r = await importR11Intake({
    schema: 'tally-r11-intake-v1', project: 'only-bad-roles', version: 'v1', licenseScope: 'local',
    sources: [{id: 's', kind: 'finetune-project', admitted: true, reviewFile: 'review.md', pools: [
      {name: 'fit', role: 'FIT', file: 'fit.jsonl', sha256: f.sha256},
    ]}],
  }, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.trainingAuthorized, false)
  assert.deepEqual(r.trainingRows, [])
  assert.deepEqual(r.artifactPins, [])
  assert.equal(r.sourceLock, null)
  assert.equal(r.findings.filter(x => x.kind === 'FILTER').length, 3)
})

test('R3-P2 pool.role normalization is identical in parseIntakeManifest and core.py; INDEPENDENT_EVAL manifest-only allowed with zero reads and no lowercase KeyError', async t => {
  const dir = tempDir(t)
  // INDEPENDENT_EVAL without file or dir, mixed case
  const mSeal1 = parseIntakeManifest({
    schema: 'tally-r11-intake-v1', project: 'seal-norm', version: 'v1',
    sources: [{id: 's', kind: 'finetune-project', pools: [
      {name: 'sealed-no-file', role: 'INDEPENDENT_EVAL', sha256: HEX('a'), declaredRows: 42, families: []},
    ]}],
  })
  assert.equal(mSeal1.sources[0].pools[0].role, 'SEALED_TEST')

  const mSeal2 = parseIntakeManifest(JSON.stringify({
    schema: 'tally-r11-intake-v1', project: 'seal-norm2', version: 'v1',
    sources: [{id: 's', kind: 'finetune-project', pools: [
      {name: 'sealed-lower-no-file', role: 'independent_eval', declaredRows: 17, families: ['seal-fam-alpha']},
      {name: 'sealed-test-lower', role: 'sealed_test', declaredRows: 9},
    ]}],
  }))
  assert.equal(mSeal2.sources[0].pools[0].role, 'SEALED_TEST')
  assert.equal(mSeal2.sources[0].pools[1].role, 'SEALED_TEST')

  // Run imports of manifest-only sealed pools (with zero filesystem path for sealed at all).
  const rs1 = await importR11Intake(mSeal1, {baseDir: dir, outputDir: join(dir, 'out-s1')})
  assert.equal(rs1.sealed.filesOpened, 0)
  assert.equal(rs1.sealed.bytesRead, 0)
  assert.equal(rs1.sealed.declaredPools, 1)
  assert.equal(rs1.sealed.declaredRows, 42)
  assert.equal(rs1.sealed.pins[0].role, 'SEALED_TEST')
  assert.equal(rs1.sealed.pins[0].purpose, 'SEALED_TEST')

  // Clean FIT pool with lowercase pool.role '  fit  ' and rows WITHOUT role key (or matching 'fit' stripped/upper)
  const fitRowsNoRoleKey = [
    {id: 'nr0', group: 'ng0', direction: 'zh-my', source: ZH[0], target: MY[0], origin: 'local', training_admitted: true},
    {id: 'nr1', group: 'ng1', direction: 'my-zh', source: MY[1], target: ZH[1], origin: 'local', training_admitted: true},
    {id: 'lowercase-role-ok', group: 'ng2', role: 'fit', direction: 'zh-my', source: ZH[2], target: MY[2], origin: 'local', training_admitted: true},
  ]
  const ff = writeJsonl(join(dir, 'clean-fit.jsonl'), fitRowsNoRoleKey)
  writeText(join(dir, 'review.md'), 'review evidence\n')
  const mLower = parseIntakeManifest({
    schema: 'tally-r11-intake-v1', project: 'lower-pool-role', version: 'v1', licenseScope: 'local',
    sources: [{id: 's', kind: 'finetune-project', admitted: true, reviewFile: 'review.md', pools: [
      {name: 'fit-lower', role: '  fIt ', file: 'clean-fit.jsonl', sha256: ff.sha256},
      {name: 'sealed-ind-eval', role: 'INDEPENDENT_EVAL', declaredRows: 5},
    ]}],
  })
  assert.equal(mLower.sources[0].pools[0].role, 'FIT')
  assert.equal(mLower.sources[0].pools[1].role, 'SEALED_TEST')
  const rl = await importR11Intake(mLower, {baseDir: dir, outputDir: join(dir, 'out-l')})
  assert.equal(rl.trainingAuthorized, true, `lowercase pool role import failed: ${JSON.stringify(rl.gateErrors)}`)
  assert.equal(rl.sealed.filesOpened, 0)
  assert.equal(rl.sealed.bytesRead, 0)
  assert.deepEqual(rl.trainingRows.map(x => x.id).sort(), ['lowercase-role-ok', 'nr0', 'nr1'])

  // Normalization mapping checks for dev_selection and retention
  for (const [inputRole, expected] of [['dev_selection', 'DEV'], ['Dev', 'DEV'], ['retention', 'RETENTION'], ['Fit', 'FIT']]) {
    const mp = parseIntakeManifest({
      schema: 'tally-r11-intake-v1', project: 'norm-check', version: 'v1',
      sources: [{id: 's', kind: 'finetune-project', pools: [{name: 'p1', role: inputRole, file: 'x.jsonl', sha256: HEX('b')}]}],
    })
    assert.equal(mp.sources[0].pools[0].role, expected, `pool.role ${inputRole} normalization mismatch`)
  }

  // Invalid pool roles rejected cleanly with descriptive error (never opaque KeyError).
  for (const badRole of ['foo_bar', 'EVAL', 'validation', 123, null, '']) {
    assert.throws(() => parseIntakeManifest({
      schema: 'tally-r11-intake-v1', project: 'bad-role', version: 'v1',
      sources: [{id: 's', kind: 'finetune-project', pools: [{name: 'p1', role: badRole, file: 'x.jsonl'}]}],
    }), /role/i, `pool.role ${String(badRole)} should be rejected cleanly`)
  }
})

test('R3-P2 direct Python core.py pool.role normalization matches TS (no lowercase KeyError; unknown role clean error without abs path leak)', async t => {
  const dir = tempDir(t)
  const fitRows = [
    {id: 'py0', group: 'pg0', direction: 'zh-my', source: ZH[0], target: MY[0], training_admitted: true},
  ]
  writeJsonl(join(dir, 'fit.jsonl'), fitRows)
  writeText(join(dir, 'review.md'), 'review\n')
  const sha = sha256(readFileSync(join(dir, 'fit.jsonl')))
  const cliPath = fileURLToPath(new URL('../../../../../apps/tally-host/src/specialization/r11/intake/cli.py', import.meta.url))

  // 1) Direct Python call with lowercase pool.role 'fit' and INDEPENDENT_EVAL without file -> exit 0 and canonical roles.
  const req1 = {
    action: 'intake', baseDir: dir, outputDir: null, allowPublish: false,
    manifest: {
      schema: 'tally-r11-intake-v1', project: 'py-direct', version: 'v1', licenseScope: 'local',
      sources: [{id: 's', kind: 'finetune-project', admitted: true, reviewFile: 'review.md', pools: [
        {name: 'fit', role: 'fit', file: 'fit.jsonl', sha256: sha},
        {name: 'seal', role: 'independent_eval', declaredRows: 3},
      ]}],
    },
  }
  const pyExe = process.platform === 'win32' ? 'python' : 'python3'
  const run1 = spawnSync(pyExe, ['-I', '-B', cliPath], {input: JSON.stringify(req1), encoding: 'utf8', timeout: 60000})
  assert.equal(run1.status, 0, run1.stderr.slice(0, 400))
  const out1 = JSON.parse(run1.stdout)
  assert.equal(out1.counts.byPool.fit.admitted, true)
  assert.equal(out1.counts.byPool.fit.loaded, 1)
  assert.equal(out1.sealed.filesOpened, 0)

  // 2) Direct Python call with unknown pool.role -> non-zero exit, ValueError message (not KeyError), stderr must not leak host absolute paths once sanitized by TS importR11Intake.
  const req2 = structuredClone(req1)
  req2.manifest.sources[0].pools = [{name: 'bad', role: 'foo_bar', file: 'fit.jsonl'}]
  const run2 = spawnSync(pyExe, ['-I', '-B', cliPath], {input: JSON.stringify(req2), encoding: 'utf8', timeout: 60000})
  assert.notEqual(run2.status, 0)
  assert.ok(!/KeyError/.test(run2.stderr), `must not raise KeyError: ${run2.stderr.slice(-200)}`)

  // TS importR11Intake wraps Python failures -> thrown error must not leak absolute host paths.
  let thrownMsg = ''
  try {
    await importR11Intake({
      schema: 'tally-r11-intake-v1', project: 'ts-err-sanitize', version: 'v1',
      sources: [{id: 's', kind: 'finetune-project', pools: [{name: 'bad', role: 'foo_bar', file: 'fit.jsonl'}]}],
    }, {baseDir: dir, outputDir: join(dir, 'out-err')})
    assert.fail('expected importR11Intake to reject unknown pool.role in TS parse')
  } catch (e) {
    thrownMsg = String(e?.message ?? e)
  }
  assert.ok(!/[A-Za-z]:[\\/]/.test(thrownMsg) && !/\\Users\\|\/home\//.test(thrownMsg), `absolute path leaked in error: ${thrownMsg}`)

  // Also trigger a Python-side exception AFTER TS parse (e.g. direct core via nonexistent baseDir type or bad JSON lines? use manifest with duplicate pool names bypassed? Instead pass invalid UTF-8/JSON content via Python direct and check sanitize helper via non-string source row? Use TS manifest with pool.dir nonexistent -> handled gracefully. Trigger Python ValueError via manifest where direction has invalid format causing require? Use Python direct error message check plus TS failure message from missing sources object forced via string manipulation of stdin is internal. Test TS sanitize on induced Python error through pool.maxResponseChars non-numeric string that passes TS optional check!)
  let pyErrMsg = ''
  try {
    await importR11Intake({
      schema: 'tally-r11-intake-v1', project: 'py-err-sanitize', version: 'v1',
      sources: [{id: 's', kind: 'finetune-project', admitted: true, reviewFile: 'review.md', pools: [
        {name: 'fit', role: 'FIT', file: 'fit.jsonl', maxResponseChars: 'not-an-int'},
      ]}],
    }, {baseDir: dir, outputDir: join(dir, 'out-err2')})
  } catch (e) {
    pyErrMsg = String(e?.message ?? e)
  }
  assert.ok(pyErrMsg.length > 0, 'expected Python ValueError on non-integer maxResponseChars')
})

test('R3-P2 byDirection / byPool / counts / sourceMapping loaded & filtered semantics are mutually consistent (incl. loadedFit/loadedIsolation/loadedTerminology split)', async t => {
  const dir = tempDir(t)
  // FIT: 3 clean + 1 bad role + 1 missing source -> raw 5, loadedFit 3, filtered 2.
  const fitRows = [
    fitRow(0, {id: 'f-ok-0'}), fitRow(1, {id: 'f-ok-1'}), fitRow(2, {id: 'f-ok-2'}),
    {id: 'f-bad-role', group: 'fbr', role: 'foo_bar', direction: 'zh-my', source: ZH[3], target: MY[3], origin: 'x', training_admitted: true},
    {id: 'f-no-src', group: 'fns', direction: 'zh-my', source: '', target: MY[4], origin: 'x', training_admitted: true},
  ]
  // DEV: 3 rows (2 clean DEV + 1 role mismatch 'fit' inside DEV) -> raw 3, loadedIsolation 2, filtered 1.
  const devRows = [
    {id: 'd-ok-0', group: 'dg0', role: 'DEV', direction: 'zh-my', source: r3Text(101, false), target: r3Text(102, true), origin: 'd'},
    {id: 'd-ok-1', group: 'dg1', role: 'DEV', direction: 'my-zh', source: r3Text(103, true), target: r3Text(104, false), origin: 'd'},
    {id: 'd-bad-role', group: 'dg2', role: 'fit', direction: 'zh-my', source: r3Text(105, false), target: r3Text(106, true), origin: 'd'},
  ]
  // RETENTION: 2 clean rows -> raw 2, loadedIsolation 2, filtered 0.
  const retRows = [
    {id: 'r-ok-0', group: 'rg0', role: 'RETENTION', direction: 'zh-my', source: r3Text(107, false), target: r3Text(108, true), origin: 'r'},
    {id: 'r-ok-1', group: 'rg1', role: 'RETENTION', direction: 'my-zh', source: r3Text(109, true), target: r3Text(110, false), origin: 'r'},
  ]
  const ff = writeJsonl(join(dir, 'fit.jsonl'), fitRows)
  const df = writeJsonl(join(dir, 'dev.jsonl'), devRows)
  const rf = writeJsonl(join(dir, 'ret.jsonl'), retRows)
  writeText(join(dir, 'review.md'), 'review evidence\n')
  const r = await importR11Intake({
    schema: 'tally-r11-intake-v1', project: 'lane-consistency', version: 'v1', licenseScope: 'local',
    sources: [{id: 's', kind: 'finetune-project', admitted: true, reviewFile: 'review.md', pools: [
      {name: 'fit', role: 'FIT', file: 'fit.jsonl', sha256: ff.sha256},
      {name: 'dev', role: 'DEV', file: 'dev.jsonl', sha256: df.sha256},
      {name: 'ret', role: 'RETENTION', file: 'ret.jsonl', sha256: rf.sha256},
    ]}],
  }, {baseDir: dir, outputDir: join(dir, 'out')})

  assert.equal(r.trainingAuthorized, true)
  assert.deepEqual(r.trainingRows.map(x => x.id).sort(), ['f-ok-0', 'f-ok-1', 'f-ok-2'])

  // Per-pool identities and split fields
  for (const [pname, p] of Object.entries(r.counts.byPool)) {
    assert.equal(p.raw, p.loaded + p.filtered, `${pname} raw != loaded + filtered`)
    assert.equal(typeof p.loadedFit, 'number', `${pname} missing loadedFit`)
    assert.equal(typeof p.loadedIsolation, 'number', `${pname} missing loadedIsolation`)
    assert.equal(typeof p.loadedTerminology, 'number', `${pname} missing loadedTerminology`)
    assert.equal(p.loaded, p.loadedFit + p.loadedIsolation + p.loadedTerminology, `${pname} loaded split sum mismatch`)
  }
  assert.equal(r.counts.byPool.fit.raw, 5)
  assert.equal(r.counts.byPool.fit.loadedFit, 3)
  assert.equal(r.counts.byPool.fit.filtered, 2)
  assert.equal(r.counts.byPool.dev.raw, 3)
  assert.equal(r.counts.byPool.dev.loadedFit, 0)
  assert.equal(r.counts.byPool.dev.loadedIsolation, 2)
  assert.equal(r.counts.byPool.dev.filtered, 1)
  assert.equal(r.counts.byPool.ret.loadedIsolation, 2)

  // Top-level counts sums and lane split sums
  const sum = k => Object.values(r.counts.byPool).reduce((s, p) => s + p[k], 0)
  assert.equal(r.counts.raw, sum('raw'))
  assert.equal(r.counts.loaded, sum('loaded'))
  assert.equal(r.counts.filtered, sum('filtered'))
  assert.equal(r.counts.loadedFit, sum('loadedFit'))
  assert.equal(r.counts.loadedIsolation, sum('loadedIsolation'))
  assert.equal(r.counts.loadedTerminology, sum('loadedTerminology'))
  assert.equal(r.counts.loaded, r.counts.loadedFit + r.counts.loadedIsolation + r.counts.loadedTerminology)
  assert.equal(r.counts.loadedFit, r.trainingRows.length)
  assert.equal(r.counts.filtered, r.findings.filter(f => f.kind === 'FILTER').length, 'counts.filtered must equal number of FILTER findings')

  // byDirection per-direction and sum invariants; sourceMapping.loaded consistent with byDirection
  for (const [d, v] of Object.entries(r.counts.byDirection)) {
    assert.equal(v.raw, v.loaded + v.filtered, `byDirection[${d}] raw != loaded + filtered`)
    assert.equal(v.loaded, v.loadedFit + v.loadedIsolation, `byDirection[${d}] loaded split mismatch`)
    const smLoadedDir = r.sourceMapping.filter(m => m.direction === d && m.loaded).length
    assert.equal(v.loaded, smLoadedDir, `byDirection[${d}].loaded != count(sourceMapping loaded)`)
    assert.equal(v.loadedFit, r.sourceMapping.filter(m => m.direction === d && m.loaded && m.role === 'FIT').length)
  }
  const sumDir = k => Object.values(r.counts.byDirection).reduce((s, v) => s + v[k], 0)
  assert.equal(sumDir('raw'), r.counts.directed)
  assert.equal(r.counts.directed, r.sourceMapping.length)
  assert.equal(sumDir('loaded'), r.counts.loaded - r.counts.loadedTerminology)
  assert.equal(r.sourceMapping.filter(m => m.loaded).length, sumDir('loaded'))
  assert.equal(r.sourceMapping.filter(m => m.inTraining).length, r.trainingRows.length)
})

test('R3-fix ledgerSize never mixes mergedEntries and caller ledger (union synced on authorized and unauthorized paths)', async t => {
  const dir = tempDir(t)
  const out = join(dir, 'out')
  const {manifest} = cleanBundle(dir)
  const manifestPath = join(dir, 'manifest.json')
  writeFileSync(manifestPath, JSON.stringify(manifest))
  const stateFile = join(dir, 'external-state.json')

  // Pre-seed default stateFile with 2 unrelated prior entries from an earlier import.
  const seededEntries = [
    {key: 'prior-key-1', id: 'prior-1', pool: 'old-pool', direction: 'zh-my', rowDigest: HEX('1')},
    {key: 'prior-key-2', id: 'prior-2', pool: 'old-pool', direction: 'my-zh', rowDigest: HEX('2')},
  ]
  mkdirSync(out, {recursive: true})
  writeFileSync(stateFile, JSON.stringify({schema: 'tally-r11-intake-ledger/v1', entries: seededEntries}))

  const callerLedger = createIntakeLedger() // fresh empty in-memory ledger; persisted file already has 2
  const r1 = await importR11Intake(manifestPath, {baseDir: dir, outputDir: out, stateFile, ledger: callerLedger})
  assert.equal(r1.trainingAuthorized, true)
  assert.equal(r1.addedRows, 4)
  assert.equal(r1.ledgerSize, 6, 'ledgerSize must be effective merged ledger size (2 prior + 4 new)')
  assert.equal(callerLedger.size, r1.ledgerSize, 'caller ledger.size must equal reported ledgerSize (no mixed sources)')

  // Second fresh caller ledger (empty) + same stateFile -> addedRows 0, ledgerSize 6, caller ledger.size synced to 6.
  const callerLedger2 = createIntakeLedger()
  const r2 = await importR11Intake(manifestPath, {baseDir: dir, outputDir: out, stateFile, ledger: callerLedger2})
  assert.equal(r2.addedRows, 0)
  assert.equal(r2.ledgerSize, 6)
  assert.equal(callerLedger2.size, 6)

  // Unauthorized import with fresh ledger against same populated stateFile -> ledgerSize consistent and stateFile not grown by failed import.
  const blockedDir = tempDir(t)
  const b2 = cleanBundle(blockedDir)
  b2.manifest.sources[0].pools[0].sha256 = '0'.repeat(64)
  const failLedger = createIntakeLedger()
  const rf = await importR11Intake(b2.manifest, {baseDir: blockedDir, outputDir: join(blockedDir, 'out-fail'), stateFile, ledger: failLedger})
  assert.equal(rf.trainingAuthorized, false)
  assert.equal(rf.addedRows, 0)
  assert.equal(rf.ledgerSize, failLedger.size, 'ledgerSize consistent with caller ledger on failure too')
  assert.ok(rf.ledgerSize >= 6)
})

test('R3-fix dead isolationBudget.maxPostingsPerTerm is removed/rejected explicitly and idsMatchByDigest self-comparison is gone', async t => {
  assert.throws(() => parseIntakeManifest({
    schema: 'tally-r11-intake-v1', project: 'dead-knob', version: 'v1',
    isolationBudget: {maxPostingsPerTerm: 3},
    sources: [{id: 's', kind: 'finetune-project', pools: [{name: 'p', role: 'FIT', file: 'x.jsonl'}]}],
  }), /maxPostingsPerTerm|maxComparisons/, 'removed dead maxPostingsPerTerm knob must be rejected explicitly, never silently ignored')

  // Valid maxComparisons-only budget still accepted.
  const ok = parseIntakeManifest({
    schema: 'tally-r11-intake-v1', project: 'live-knob', version: 'v1',
    isolationBudget: {maxComparisons: 500},
    sources: [{id: 's', kind: 'finetune-project', pools: [{name: 'p', role: 'FIT', file: 'x.jsonl'}]}],
  })
  assert.equal(ok.isolationBudget.maxComparisons, 500)

  // Source hygiene: no idsMatchByDigest(x, x) self-comparison anywhere in intake.ts.
  const src = readFileSync(fileURLToPath(new URL('../../../../../packages/tally-data-business/src/r11/intake.ts', import.meta.url)), 'utf8')
  const selfCmp = /idsMatchByDigest\(\s*([A-Za-z_$][\w$]*)\s*,\s*\1\s*\)/
  assert.ok(!selfCmp.test(src), 'idsMatchByDigest called with identical variable on both sides (self-comparison)')
})

test('R3-P1 absolute path never leaks in findings or fit_rows/admission_problems outputs either', async t => {
  const dir = tempDir(t)
  const absFile = join(dir, 'sub', 'fit-abs.jsonl')
  const rows = [{id: 'bad1', group: 'g', role: 'foo_bar', direction: 'zh-my', source: ZH[0], target: MY[0], training_admitted: true}]
  writeJsonl(absFile, rows)
  writeText(join(dir, 'review.md'), 'review\n')
  const r = await importR11Intake({
    schema: 'tally-r11-intake-v1', project: 'abs-leak-check', version: 'v1', licenseScope: 'local',
    sources: [{id: 's', kind: 'finetune-project', admitted: true, reviewFile: 'review.md', pools: [
      {name: 'fit', role: 'FIT', file: absFile, sha256: sha256(readFileSync(absFile))},
    ]}],
  }, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.trainingAuthorized, false)
  for (const part of [r.sourceMapping, r.findings, r.admission_problems, r.fit_rows, r.counts.byPool]) {
    const s = JSON.stringify(part)
    assert.ok(!s.includes(dir) && !/[A-Za-z]:[\\/]/.test(s), `absolute path leaked: ${s.slice(0, 300)}`)
  }
})
