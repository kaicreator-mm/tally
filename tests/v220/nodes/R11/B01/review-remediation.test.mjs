import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {parseSourceLock} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import * as dataR11 from '../../../../../packages/tally-data-business/src/r11/index.ts'
import {MY, ZH, cleanBundle, fitRow, sha256, tempDir, writeJsonl, writeText, writeTrainerPool} from './fixtures.mjs'

const {importR11Intake, createIntakeLedger, parseIntakeManifest} = dataR11

function prng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Deterministic CJK / Myanmar letter strings with low mutual trigram overlap.
function randText(rnd, lo, hi, count, len) {
  const chars = []
  for (let i = 0; i < len; i++) chars.push(lo + Math.floor(rnd() * (hi - lo)))
  return String.fromCodePoint(...chars)
}

function cleanMultiRoleBundle(dir, {fitCount = 2000, devCount = 500, retCount = 300} = {}) {
  const rnd = prng(20270102)
  const mkRows = (n, role, prefix) => {
    const rows = []
    for (let i = 0; i < n; i++) {
      const dirPair = i % 2 === 0 ? ['zh-my', randText(rnd, 0x4E00, 0x6000, 0, 16), randText(rnd, 0x1000, 0x1022, 0, 18)]
        : ['my-zh', randText(rnd, 0x1000, 0x1022, 0, 18), randText(rnd, 0x4E00, 0x6000, 0, 16)]
      rows.push({
        id: `${prefix}-${i}`, group: `fam-${prefix}-${i}`, role,
        direction: dirPair[0], source: dirPair[1], target: dirPair[2],
        origin: 'synthetic-multirole-review', training_admitted: true,
      })
    }
    return rows
  }
  const fitRows = mkRows(fitCount, 'FIT', 'f')
  const devRows = mkRows(devCount, 'DEV', 'd')
  const retRows = mkRows(retCount, 'RETENTION', 'r')
  const ff = writeJsonl(join(dir, 'fit.jsonl'), fitRows)
  const df = writeJsonl(join(dir, 'dev.jsonl'), devRows)
  const rf = writeJsonl(join(dir, 'ret.jsonl'), retRows)
  writeText(join(dir, 'review.md'), 'multi-role review evidence\n')
  const manifest = {
    schema: 'tally-r11-intake-v1', project: 'multi-role-project', version: 'v1', licenseScope: 'local-review',
    sources: [{
      id: 'multi-src', kind: 'finetune-project', admitted: true, reviewFile: 'review.md',
      pools: [
        {name: 'fit', role: 'FIT', file: 'fit.jsonl', sha256: ff.sha256},
        {name: 'dev', role: 'DEV', file: 'dev.jsonl', sha256: df.sha256},
        {name: 'retention', role: 'RETENTION', file: 'ret.jsonl', sha256: rf.sha256},
      ],
    }],
  }
  return {manifest, fitRows, devRows, retRows}
}

function baseSinglePoolManifest(dir, rows, poolName = 'fit', role = 'FIT', extraPool = {}) {
  const f = writeJsonl(join(dir, `${poolName}.jsonl`), rows)
  writeText(join(dir, 'review.md'), 'review evidence for remediation tests\n')
  return {
    manifest: {
      schema: 'tally-r11-intake-v1', project: 'remed-project', version: 'v1', licenseScope: 'local-review',
      sources: [{
        id: 'remed-src', kind: 'finetune-project', admitted: true, reviewFile: 'review.md',
        pools: [{name: poolName, role, file: `${poolName}.jsonl`, sha256: f.sha256, ...extraPool}],
      }],
    },
    fileInfo: f,
  }
}

// P1-1: hash-indexed isolation allows real-scale multi-role imports far beyond 4096 brute-force pairs.
test('P1-1 clean large FIT+DEV+RETENTION multi-role (1.75M cross-role pairs >> 4096) is NOT frozen by scan budget', async t => {
  const dir = tempDir(t)
  const {manifest} = cleanMultiRoleBundle(dir, {fitCount: 2000, devCount: 500, retCount: 300})
  // Old brute-force cross-role pairs = 2000*500 + 2000*300 + 500*300 = 1,750,000 >> MAX_PAIRS 4096.
  const r = await importR11Intake(manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  const blockerCodes = r.blockers.map(b => b.code)
  assert.ok(!blockerCodes.includes('ISOLATION_SCAN_TRUNCATED'), `unexpected scan truncation on clean multi-role: ${JSON.stringify(r.blockers.slice(0, 3))}`)
  assert.equal(r.freezeBlocked, false)
  assert.equal(r.trainingAuthorized, true)
  assert.equal(r.trainingRows.length, r.counts.byPool.fit.loaded)
  assert.ok(r.trainingRows.length >= 1900, `too few clean FIT rows loaded: ${r.trainingRows.length}`)
  assert.ok(r.counts.byPool.dev.raw === 500 && r.counts.byPool.retention.raw === 300)
  assert.equal(r.sealed.filesOpened, 0)
})

test('P1-1 genuine candidate-budget or postings overflow still fails closed with blocker and zero publication', async t => {
  await t.test('maxComparisons tiny budget exceeded by genuine near-duplicate candidates', async () => {
    const dir = tempDir(t)
    const mk = (i, role) => ({id: `${role}-${i}`, group: `g-${role}-${i}`, role, direction: 'zh-my', source: `今天我们在菜市场买新鲜的蔬菜水果送货上门${i}`, target: MY[i % MY.length], origin: 'x', training_admitted: true})
    const fitRows = Array.from({length: 4}, (_, i) => ({...mk(i, 'FIT'), id: `f${i}`, group: `fg${i}`}))
    const devRows = Array.from({length: 4}, (_, i) => ({...mk(10 + i, 'DEV'), id: `d${i}`, group: `dg${i}`, source: `今天我们在菜市场买新鲜的蔬菜水果送货上门${20 + i}`}))
    const ff = writeJsonl(join(dir, 'f.jsonl'), fitRows)
    const df = writeJsonl(join(dir, 'd.jsonl'), devRows)
    writeText(join(dir, 'review.md'), 'review\n')
    const out = join(dir, 'out')
    const manifest = {
      schema: 'tally-r11-intake-v1', project: 'overflow-cmp', version: 'v1', licenseScope: 'local-review',
      isolationBudget: {maxComparisons: 1},
      sources: [{id: 's', kind: 'finetune-project', admitted: true, reviewFile: 'review.md', pools: [
        {name: 'fit', role: 'FIT', file: 'f.jsonl', sha256: ff.sha256},
        {name: 'dev', role: 'DEV', file: 'd.jsonl', sha256: df.sha256},
      ]}],
    }
    const r = await importR11Intake(manifest, {baseDir: dir, outputDir: out})
    assert.ok(r.blockers.some(b => b.code === 'ISOLATION_SCAN_TRUNCATED'), JSON.stringify(r.blockers))
    assert.equal(r.freezeBlocked, true)
    assert.equal(r.trainingAuthorized, false)
    assert.deepEqual(r.trainingRows, [])
    assert.deepEqual(r.artifactPins, [])
    assert.equal(r.readback.verified, false)
    assert.ok(!existsSync(out) || readdirSync(out).length === 0, 'failed overflow import must not publish files')
  })

  await t.test('natural-language high trigram fanout (591-like postings) must NOT be mistaken for truncation', async () => {
    const dir = tempDir(t)
    // 80 FIT + 80 DEV rows all sharing a long common trigram prefix with distinct endings -> postings bucket ~160 >> 512? use 600 rows -> >512 fanout!
    const mk = (i, role, tag) => fitRow(i, {id: `${role}-${i}`, group: `${role}-fam-${i}`, role, direction: 'zh-my', source: ZH[0] + '常见词组前缀串' + tag + String(1000 + i), target: MY[i % MY.length]})
    const fitRows = Array.from({length: 300}, (_, i) => mk(i, 'FIT', '甲'))
    const devRows = Array.from({length: 300}, (_, i) => mk(i, 'DEV', '乙'))
    const ff = writeJsonl(join(dir, 'f.jsonl'), fitRows)
    const df = writeJsonl(join(dir, 'd.jsonl'), devRows)
    writeText(join(dir, 'review.md'), 'review\n')
    const r = await importR11Intake({
      schema: 'tally-r11-intake-v1', project: 'high-fanout-ok', version: 'v1', licenseScope: 'local-review',
      sources: [{id: 's', kind: 'finetune-project', admitted: true, reviewFile: 'review.md', pools: [
        {name: 'fit', role: 'FIT', file: 'f.jsonl', sha256: ff.sha256},
        {name: 'dev', role: 'DEV', file: 'd.jsonl', sha256: df.sha256},
      ]}],
    }, {baseDir: dir, outputDir: join(dir, 'out')})
    // High postings fanout itself must NEVER trigger ISOLATION_SCAN_TRUNCATED (whether or not near-overlap blockers fire).
    assert.ok(!r.blockers.some(b => b.code === 'ISOLATION_SCAN_TRUNCATED'), JSON.stringify(r.blockers.map(b => b.code)))
    assert.equal(r.loaderChecks.isolation.truncated, false)
    assert.ok(r.loaderChecks.isolation.maxPostingBucketSizeObserved >= 512, 'fanout bucket >512 was actually exercised')
  })
})

// P1-2: missing source/target filtered first + denominators; trainingAuthorized=false publishes nothing.
test('P1-2 missing/empty/non-string source or target filtered first with exact locators and counted in denominators', async t => {
  const dir = tempDir(t)
  const cleanA = fitRow(0, {id: 'clean-a', group: 'g-clean-a'})
  const cleanB = fitRow(3, {id: 'clean-b', group: 'g-clean-b'})
  const rows = [
    cleanA,
    {id: 'no-source', group: 'g-ns', role: 'FIT', direction: 'zh-my', target: MY[1], origin: 'x', training_admitted: true},
    {id: 'empty-target', group: 'g-et', role: 'FIT', direction: 'zh-my', source: ZH[1], target: '   ', origin: 'x', training_admitted: true},
    {id: 'num-source', group: 'g-num', role: 'FIT', direction: 'zh-my', source: 12345, target: MY[2], origin: 'x', training_admitted: true},
    cleanB,
  ]
  const {manifest} = baseSinglePoolManifest(dir, rows)
  const r = await importR11Intake(manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.freezeBlocked, false)
  assert.equal(r.trainingAuthorized, true)
  assert.deepEqual(r.trainingRows.map(x => x.id).sort(), ['clean-a', 'clean-b'])
  assert.equal(r.counts.byPool.fit.raw, 5)
  assert.equal(r.counts.byPool.fit.loaded, 2)
  assert.equal(r.counts.byPool.fit.filtered, 3)
  assert.equal(r.counts.byPool.fit.raw, r.counts.byPool.fit.loaded + r.counts.byPool.fit.filtered)
  for (const [id, line] of [['no-source', 2], ['empty-target', 3], ['num-source', 4]]) {
    const f = r.findings.find(x => x.id === id && x.reasons.includes('INVALID_FIELD'))
    assert.ok(f, `missing INVALID_FIELD locator for ${id}: ${JSON.stringify(r.findings)}`)
    assert.equal(f.line, line)
    assert.equal(f.kind, 'FILTER')
  }
})

test('P1-2 whenever trainingAuthorized=false: trainingRows, artifactPins are empty, readback not published and nothing written to outputDir', async t => {
  for (const scenario of ['cross-pool-conflict', 'no-clean-fit']) {
    await t.test(scenario, async () => {
      const dir = tempDir(t)
      const b = cleanBundle(dir)
      if (scenario === 'cross-pool-conflict') {
        const leak = {...b.devRows[0], group: 'fam-fit-0'}
        writeJsonl(join(dir, 'dev.jsonl'), [...b.devRows, leak])
        b.manifest.sources[0].pools[1].sha256 = sha256(readFileSync(join(dir, 'dev.jsonl')))
      } else {
        b.manifest.sources[0].pools[0].sha256 = '0'.repeat(64) // fit hash mismatch -> fit unadmitted
      }
      const out = join(dir, 'out')
      const r = await importR11Intake(b.manifest, {baseDir: dir, outputDir: out})
      assert.equal(r.trainingAuthorized, false)
      assert.deepEqual(r.trainingRows, [])
      assert.deepEqual(r.artifactPins, [])
      assert.equal(r.sourceLock, null)
      assert.equal(r.readback.verified, false)
      assert.equal(r.readback.sha256Verified, false)
      assert.equal(r.readback.published, false)
      assert.deepEqual(r.publishedFiles ?? [], [])
      assert.ok(!existsSync(out) || readdirSync(out).length === 0, `${scenario}: outputDir must have no published files`)
    })
  }
})

// P1-3: no outputDir cannot set verified/trainingAuthorized true; missing TS ID consistency fails.
test('P1-3 without outputDir trainingAuthorized, readback.verified and readback.sha256Verified are all false', async t => {
  const dir = tempDir(t)
  const {manifest} = cleanBundle(dir)
  const r = await importR11Intake(manifest, {baseDir: dir})
  assert.equal(r.trainingAuthorized, false)
  assert.equal(r.readback.verified, false)
  assert.equal(r.readback.sha256Verified, false)
  assert.deepEqual(r.trainingRows, [])
  assert.deepEqual(r.artifactPins, [])
  assert.equal(r.sourceLock, null)
})

test('P1-3 TS ID set consistency: same-length different IDs fails digest equality, and post-publish tamper flips verifyPublishedIntake to unauthorized', async t => {
  assert.equal(typeof dataR11.idsMatchByDigest, 'function', 'idsMatchByDigest must be exported')
  assert.equal(typeof dataR11.verifyPublishedIntake, 'function', 'verifyPublishedIntake must be exported')
  assert.equal(dataR11.idsMatchByDigest(['a', 'b'], ['b', 'a']), true)
  assert.equal(dataR11.idsMatchByDigest(['a', 'b'], ['a', 'c']), false, 'same-length different IDs must fail')
  assert.equal(dataR11.idsMatchByDigest(['a', 'b'], ['a']), false, 'missing ID must fail')

  const dir = tempDir(t)
  const {manifest} = cleanBundle(dir)
  const out = join(dir, 'out')
  const r = await importR11Intake(manifest, {baseDir: dir, outputDir: out})
  assert.equal(r.trainingAuthorized, true)
  const cleanCheck = await dataR11.verifyPublishedIntake(r)
  assert.equal(cleanCheck.trainingAuthorized, true)
  assert.equal(cleanCheck.verified, true)
  assert.equal(cleanCheck.idsVerified, true)

  // Tamper a published shard's ID on disk (re-valid JSON row count, different ID).
  const victim = r.publishedFiles.find(f => f.role === 'FIT')
  const vpath = join(out, victim.file)
  const lines = readFileSync(vpath, 'utf8').split('\n').filter(Boolean)
  const obj = JSON.parse(lines[0])
  obj.id = obj.id + '-TAMPERED-ID'
  lines[0] = JSON.stringify(obj)
  writeFileSync(vpath, lines.join('\n') + '\n')
  const tampered = await dataR11.verifyPublishedIntake(r)
  assert.equal(tampered.verified, false)
  assert.equal(tampered.trainingAuthorized, false)
  assert.ok(!tampered.idsVerified || !tampered.sha256Verified)
})

// P1-4: case-normalized sealed/test/split labels all blocked; non-FIT roles never hardcoded to FIT.
test('P1-4 sealed/test/split labels in any casing are all blocked before text use and never enter mapping or training', async t => {
  const dir = tempDir(t)
  const variants = [
    {role: 'sealed_test'}, {role: 'Sealed_Test'}, {role: 'SEALED_TEST'}, {role: 'independent_eval'},
    {role: 'INDEPENDENT_EVAL'}, {role: 'TEST'}, {role: 'test'}, {split: 'Test'}, {split: 'TEST'},
    {split: 'Sealed_Test'}, {split: 'independent_test'}, {split: 'sealed-test'},
  ]
  const cleanRows = [fitRow(0), fitRow(1), fitRow(2), fitRow(3)]
  const smuggled = variants.map((v, i) => ({
    id: `smug-${i}`, group: `smug-fam-${i}`, direction: 'zh-my',
    source: cleanRows[i % 4].source, target: cleanRows[i % 4].target, origin: 'smuggled', training_admitted: true,
    review: {verdict: 'ACCEPT', reviewer: 'r1'},
    ...v,
  }))
  const {manifest} = baseSinglePoolManifest(dir, [...cleanRows, ...smuggled])
  const r = await importR11Intake(manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.freezeBlocked, false)
  for (let i = 0; i < variants.length; i++) {
    const f = r.findings.find(x => x.id === `smug-${i}`)
    assert.ok(f, `missing finding for smug-${i} (${JSON.stringify(variants[i])})`)
    assert.ok(f.reasons.includes('SEALED_ROLE_IN_SOURCE'), `label ${JSON.stringify(variants[i])} got reasons ${JSON.stringify(f.reasons)}`)
    assert.equal(f.line, 5 + i)
  }
  assert.deepEqual(new Set(r.trainingRows.map(x => x.id)), new Set(['fit-0', 'fit-1', 'fit-2', 'fit-3']))
  assert.ok(!r.sourceMapping.some(m => String(m.id).startsWith('smug-')))
  assert.equal(r.counts.byPool.fit.raw, cleanRows.length + smuggled.length)
  assert.equal(r.counts.byPool.fit.loaded, cleanRows.length)
  assert.equal(r.counts.byPool.fit.filtered, smuggled.length)
  assert.equal(r.readback.fitRows, cleanRows.length)
})

test('P1-4 role/split mismatch labels (case-insensitive) are filtered with ROLE_MISMATCH, never rewritten to FIT for training', async t => {
  const dir = tempDir(t)
  const rows = [
    fitRow(0, {id: 'ok-fit'}),
    fitRow(1, {id: 'lower-dev-role', role: 'dev'}),
    fitRow(2, {id: 'upper-dev-split', split: 'DEV'}),
    fitRow(3, {id: 'devsel-label', role: 'dev_selection'}),
    fitRow(4, {id: 'ok-fit-2'}),
  ]
  const {manifest} = baseSinglePoolManifest(dir, rows)
  const r = await importR11Intake(manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.deepEqual(r.trainingRows.map(x => x.id).sort(), ['ok-fit', 'ok-fit-2'])
  for (const id of ['lower-dev-role', 'upper-dev-split', 'devsel-label']) {
    const f = r.findings.find(x => x.id === id)
    assert.ok(f && f.reasons.includes('ROLE_MISMATCH'), `${id} must carry ROLE_MISMATCH: ${JSON.stringify(f)}`)
  }
})

// P1-5: same-source conflicts by id, across 96-row chunks, cross-pool and cross-FIT different translations.
test('P1-5 same id with conflicting translations blocks training (ID_CONFLICT)', async t => {
  const dir = tempDir(t)
  const r1 = fitRow(0, {id: 'dup-id', group: 'g1', direction: 'zh-my', source: ZH[0], target: MY[0]})
  const r2 = fitRow(2, {id: 'dup-id', group: 'g2', direction: 'zh-my', source: ZH[2], target: MY[2]})
  const r3 = fitRow(4, {id: 'other-id', group: 'g3', direction: 'zh-my', source: ZH[4], target: MY[4]})
  const {manifest} = baseSinglePoolManifest(dir, [r1, r2, r3])
  const r = await importR11Intake(manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.freezeBlocked, true)
  assert.equal(r.trainingAuthorized, false)
  assert.deepEqual(r.trainingRows, [])
  assert.ok(r.blockers.some(b => b.code === 'ID_CONFLICT'), JSON.stringify(r.blockers))
  assert.ok(r.findings.filter(f => f.reasons.includes('ID_CONFLICT')).length >= 2)
})

test('P1-5 same-source different-translation conflicts are caught ACROSS 96-row assess chunks (chunk 0 vs chunk 1)', async t => {
  await t.test('same normalized source text in chunk 0 and chunk 1 with different target', async () => {
    const dir = tempDir(t)
    const base = []
    for (let i = 0; i < 160; i++) {
      base.push(fitRow(i, {id: `row-${i}`, group: `fam-${i}`, direction: 'zh-my', source: ZH[i % ZH.length] + '编号' + String(1000 + i), target: MY[i % MY.length]}))
    }
    // Row index 0 (line 1, chunk 0) and index 120 (line 121, chunk 1) share exact source but have different targets.
    base[0] = {...base[0], id: 'cross-chunk-a', source: '跨块同源测试句子甲一号', target: MY[0]}
    base[120] = {...base[120], id: 'cross-chunk-b', source: '跨块同源测试句子甲一号', target: MY[3]}
    const {manifest} = baseSinglePoolManifest(dir, base)
    const r = await importR11Intake(manifest, {baseDir: dir, outputDir: join(dir, 'out')})
    // Both individual rows passed per-chunk quality screening (proves the conflict was invisible to 96-row chunks):
    const qIds = r.findings.filter(f => f.reason === 'QUALITY_FILTER' || f.reasons.includes('QUALITY_FILTER')).map(f => f.id)
    assert.ok(!qIds.includes('cross-chunk-a') && !qIds.includes('cross-chunk-b'), 'fixture should pass per-chunk assess individually')
    assert.equal(r.freezeBlocked, true)
    assert.equal(r.trainingAuthorized, false)
    assert.deepEqual(r.trainingRows, [])
    assert.ok(r.blockers.some(b => b.code === 'SOURCE_TRANSLATION_CONFLICT' || b.code === 'TRILINGUAL_SOURCE_CONFLICT'), JSON.stringify(r.blockers))
    const lines = new Set(r.findings.filter(f => f.reasons.some(c => c === 'SOURCE_TRANSLATION_CONFLICT' || c === 'TRILINGUAL_SOURCE_CONFLICT')).map(f => f.line))
    assert.ok(lines.has(1) && lines.has(121), `expected conflict lines 1 and 121, got ${[...lines]}`)
  })

  await t.test('same id across >96 rows with different source/target also blocks', async () => {
    const dir = tempDir(t)
    const base = []
    for (let i = 0; i < 150; i++) {
      base.push(fitRow(i, {id: `row-${i}`, group: `fam-${i}`, direction: 'zh-my', source: ZH[i % ZH.length] + '编号' + String(2000 + i), target: MY[i % MY.length]}))
    }
    base[0] = {...base[0], id: 'id-far-apart', group: 'fa-1'}
    base[140] = {...base[140], id: 'id-far-apart', group: 'fa-2'}
    const {manifest} = baseSinglePoolManifest(dir, base)
    const r = await importR11Intake(manifest, {baseDir: dir, outputDir: join(dir, 'out')})
    assert.equal(r.trainingAuthorized, false)
    assert.deepEqual(r.trainingRows, [])
    assert.ok(r.blockers.some(b => b.code === 'ID_CONFLICT'), JSON.stringify(r.blockers))
  })
})

test('P1-5 cross-FIT-pool and cross-role same-source different-translation block (not silent dedup)', async t => {
  await t.test('two FIT pools sharing source with different targets', async () => {
    const dir = tempDir(t)
    const a = fitRow(0, {id: 'a1', group: 'ga1', direction: 'zh-my', source: '同一个中文源句在两个池里出现', target: MY[0]})
    const b = {...fitRow(2, {id: 'b1', group: 'gb1', direction: 'zh-my'}), source: '同一个中文源句在两个池里出现', target: MY[3]}
    const fa = writeJsonl(join(dir, 'fa.jsonl'), [a])
    const fb = writeJsonl(join(dir, 'fb.jsonl'), [b])
    writeText(join(dir, 'review.md'), 'review\n')
    const manifest = {
      schema: 'tally-r11-intake-v1', project: 'cross-fit-src', version: 'v1', licenseScope: 'local',
      sources: [{id: 's1', kind: 'finetune-project', admitted: true, reviewFile: 'review.md', pools: [
        {name: 'fit-a', role: 'FIT', file: 'fa.jsonl', sha256: fa.sha256},
        {name: 'fit-b', role: 'FIT', file: 'fb.jsonl', sha256: fb.sha256},
      ]}],
    }
    const r = await importR11Intake(manifest, {baseDir: dir, outputDir: join(dir, 'out')})
    assert.equal(r.freezeBlocked, true)
    assert.deepEqual(r.trainingRows, [])
    assert.ok(r.blockers.some(x => x.code === 'SOURCE_TRANSLATION_CONFLICT' || x.code === 'TRILINGUAL_SOURCE_CONFLICT'), JSON.stringify(r.blockers))
  })

  await t.test('cross-pool id conflict with different content across FIT pools', async () => {
    const dir = tempDir(t)
    const fa = writeJsonl(join(dir, 'fa.jsonl'), [fitRow(0, {id: 'shared-pk'})])
    const fb = writeJsonl(join(dir, 'fb.jsonl'), [fitRow(2, {id: 'shared-pk'})])
    writeText(join(dir, 'review.md'), 'review\n')
    const r = await importR11Intake({
      schema: 'tally-r11-intake-v1', project: 'cross-fit-id', version: 'v1', licenseScope: 'local',
      sources: [{id: 's1', kind: 'finetune-project', admitted: true, reviewFile: 'review.md', pools: [
        {name: 'fit-a', role: 'FIT', file: 'fa.jsonl', sha256: fa.sha256},
        {name: 'fit-b', role: 'FIT', file: 'fb.jsonl', sha256: fb.sha256},
      ]}],
    }, {baseDir: dir, outputDir: join(dir, 'out')})
    assert.equal(r.trainingAuthorized, false)
    assert.deepEqual(r.trainingRows, [])
    assert.ok(r.blockers.some(x => x.code === 'ID_CONFLICT'), JSON.stringify(r.blockers))
  })
})

// P2: shard pin binds ordered on-disk view manifest; ordered publishedFiles manifest written to disk and read back.
test('P2 multi-shard publication writes ordered index manifest to disk, pin sha matches on-disk view manifest, all re-readable', async t => {
  const dir = tempDir(t)
  const rows = []
  const rndShard = prng(424242)
  for (let i = 0; i < 25; i++) {
    rows.push(fitRow(i % 6, {id: `shard-row-${i}`, group: `shard-fam-${i}`, direction: 'zh-my', source: randText(rndShard, 0x4E00, 0x6000, 0, 16), target: MY[i % 6]}))
  }
  const {manifest} = baseSinglePoolManifest(dir, rows, 'fit', 'FIT', {shardRows: 10})
  // Put shardRows at top level too (supported config surface)
  manifest.shardRows = 10
  const out = join(dir, 'out')
  const r = await importR11Intake(manifest, {baseDir: dir, outputDir: out})
  assert.equal(r.trainingAuthorized, true)
  assert.ok(r.publishedIndex, 'publishedIndex must be returned')
  const idxPath = join(out, r.publishedIndex.file)
  assert.ok(existsSync(idxPath), 'published index manifest must exist on disk')
  const idxBytes = readFileSync(idxPath)
  assert.equal(sha256(idxBytes), r.publishedIndex.sha256)
  const onDiskIndex = JSON.parse(idxBytes.toString('utf8'))
  assert.ok(Array.isArray(onDiskIndex.files) && onDiskIndex.files.length >= 2, `expected multiple shards, got ${onDiskIndex.files.length}`)
  assert.deepEqual(r.publishedFiles.map(f => f.file), onDiskIndex.files.map(f => f.file), 'returned publishedFiles must be in on-disk manifest order')
  assert.deepEqual(r.publishedFiles.map(f => f.shardIndex), r.publishedFiles.map((_, i) => i))

  assert.ok(r.artifactPins.length >= 1)
  assert.ok(Array.isArray(r.publishedViews) && r.publishedViews.length === r.artifactPins.length)
  for (const pin of r.artifactPins) {
    const pv = r.publishedViews.find(v => v.pinId === pin.id || v.sha256 === pin.sha)
    assert.ok(pv, 'publishedViews entry must map pin to its on-disk manifest')
    const vmBytes = readFileSync(join(out, pv.file))
    assert.equal(sha256(vmBytes), pin.sha, 'pin.sha must equal SHA-256 of on-disk view manifest bytes')
    const vm = JSON.parse(vmBytes.toString('utf8'))
    assert.ok(Array.isArray(vm.shards) && vm.shards.length >= 2, 'view manifest lists ordered shards')
    assert.deepEqual(vm.shards.map(s => s.sha256), r.publishedFiles.map(f => f.sha256), 'pin view manifest must bind exact ordered shard shas')
    for (const s of vm.shards) assert.equal(sha256(readFileSync(join(out, s.file))), s.sha256, 'each shard sha on disk matches view manifest')
  }
})

// P2: cross-pool id dedup of identical content + default persistent stateFile re-import addedRows=0 across fresh calls/process.
test('P2 identical duplicate id across FIT pools is deduplicated (never duplicated in trainingRows)', async t => {
  const dir = tempDir(t)
  const shared = fitRow(0, {id: 'dup-same-content', group: 'same-g'})
  const fa = writeJsonl(join(dir, 'fa.jsonl'), [shared])
  const fb = writeJsonl(join(dir, 'fb.jsonl'), [shared, fitRow(2, {id: 'unique-b', group: 'gb2'})])
  writeText(join(dir, 'review.md'), 'review\n')
  const r = await importR11Intake({
    schema: 'tally-r11-intake-v1', project: 'dedup-fit', version: 'v1', licenseScope: 'local',
    sources: [{id: 's1', kind: 'finetune-project', admitted: true, reviewFile: 'review.md', pools: [
      {name: 'fit-a', role: 'FIT', file: 'fa.jsonl', sha256: fa.sha256},
      {name: 'fit-b', role: 'FIT', file: 'fb.jsonl', sha256: fb.sha256},
    ]}],
  }, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.trainingAuthorized, true)
  assert.equal(new Set(r.trainingRows.map(x => x.id)).size, r.trainingRows.length, 'trainingRows must not duplicate ids')
  assert.equal(r.trainingRows.filter(x => x.id === 'dup-same-content').length, 1)
  assert.ok(r.findings.some(f => f.reasons.includes('DUPLICATE_ID')))
})

test('P2 default stateFile persists ledger on disk: fresh calls without ledger or stateFile get addedRows=0, including a new process', async t => {
  const dir = tempDir(t)
  const out = join(dir, 'out')
  const {manifest} = cleanBundle(dir)
  const manifestPath = join(dir, 'private-manifest.json')
  writeFileSync(manifestPath, JSON.stringify(manifest))

  const first = await importR11Intake(manifestPath, {baseDir: dir, outputDir: out})
  assert.equal(first.trainingAuthorized, true)
  assert.equal(first.addedRows, 4)

  // Second call with NO ledger object and NO stateFile option -> must load persisted default ledger.
  const second = await importR11Intake(manifestPath, {baseDir: dir, outputDir: out})
  assert.equal(second.addedRows, 0, 'fresh call must load default persisted stateFile ledger')
  assert.equal(second.ledgerSize, first.ledgerSize)

  // Third call in a separate Node process with a brand-new JS realm.
  const tsUrl = new URL('../../../../../packages/tally-data-business/src/r11/index.ts', import.meta.url).href
  const code = `import {importR11Intake} from ${JSON.stringify(tsUrl)}; const r = await importR11Intake(${JSON.stringify(manifestPath)}, {baseDir: ${JSON.stringify(dir)}, outputDir: ${JSON.stringify(out)}}); console.log(JSON.stringify({addedRows: r.addedRows, ledgerSize: r.ledgerSize, trainingAuthorized: r.trainingAuthorized}));`
  const child = spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', code], {encoding: 'utf8', timeout: 120000})
  assert.equal(child.status, 0, child.stderr.slice(0, 400))
  const parsed = JSON.parse(child.stdout.trim().split(/\r?\n/).pop())
  assert.equal(parsed.trainingAuthorized, true)
  assert.equal(parsed.addedRows, 0, 'separate process re-import must add zero rows via default persisted stateFile')
})

// P2: SourceLock denominators/familyDigest cover ONLY the locked authorized view, immune to unadmitted noise pools.
test('P2 SourceLock denominators/familyDigest bind only locked authorized training rows, not global raw or unadmitted pools', async t => {
  const dir = tempDir(t)
  const b = cleanBundle(dir)
  // Put noise in a SEPARATE unadmitted pool so clean pool's source file bytes (and lineage sha) are untouched.
  const noisy = Array.from({length: 10}, (_, i) => ({
    id: `noise-${i}`, group: `fam-noise-${i}`, direction: 'zh-my',
    source: `未准入噪声源句编号${i}号文本`, target: MY[i % MY.length], origin: 'noise', training_admitted: false,
  }))
  const nf = writeJsonl(join(dir, 'noise.jsonl'), noisy)
  b.manifest.sources[0].pools.push({name: 'noise-unadmitted', role: 'FIT', file: 'noise.jsonl', sha256: nf.sha256})
  b.manifest.sources[0].pools[0].file = 'clean-fit.jsonl'
  const cleanFitFile = writeJsonl(join(dir, 'clean-fit.jsonl'), b.fitRows)
  b.manifest.sources[0].pools[0].sha256 = cleanFitFile.sha256

  const r1 = await importR11Intake(b.manifest, {baseDir: dir, outputDir: join(dir, 'out1')})
  assert.equal(r1.trainingAuthorized, true)
  assert.equal(r1.trainingRows.length, 4)
  assert.deepEqual(r1.sourceLock.denominators, {raw: 4, families: 4, directed: 4})
  assert.notEqual(r1.sourceLock.denominators.raw, r1.counts.raw)
  assert.deepEqual(r1.sourceLock.roles, ['FIT'])
  assert.deepEqual(r1.sourceLock.purposes, ['FIT'])
  assert.ok(r1.sourceLock.artifacts.every(p => p.role === 'FIT' && p.purpose === 'FIT'))

  // Bundle containing ONLY the locked clean FIT pool (same review.md, same project/version) -> identical SourceLock lock & familyDigest.
  const dirSolo = tempDir(t)
  const bSolo = cleanBundle(dirSolo)
  // Keep only the clean fit pool and point to the exact same clean-fit bytes.
  writeFileSync(join(dirSolo, 'clean-fit.jsonl'), readFileSync(join(dir, 'clean-fit.jsonl')))
  bSolo.manifest.sources[0].pools = [{...bSolo.manifest.sources[0].pools[0], file: 'clean-fit.jsonl', sha256: cleanFitFile.sha256}]
  const rSolo = await importR11Intake(bSolo.manifest, {baseDir: dirSolo, outputDir: join(dirSolo, 'out')})
  assert.equal(rSolo.trainingAuthorized, true)
  assert.equal(r1.sourceLock.lock, rSolo.sourceLock.lock, 'SourceLock must be identical to a bundle with only the locked view')
  assert.equal(r1.sourceLock.familyDigest, rSolo.sourceLock.familyDigest)
  assert.deepEqual(r1.sourceLock.denominators, rSolo.sourceLock.denominators)

  // Changing more noise pool size leaves SourceLock untouched, whereas changing a locked row changes the lock.
  writeJsonl(join(dir, 'noise.jsonl'), [...noisy, ...noisy.map((n, i) => ({...n, id: `noise-more-${i}`, group: `fam-noise-more-${i}`}))])
  const nf2 = writeJsonl(join(dir, 'noise.jsonl'), [...noisy, ...noisy.map((n, i) => ({...n, id: `noise-more-${i}`, group: `fam-noise-more-${i}`}))])
  b.manifest.sources.at(-1).sha256 = nf2.sha256
  const r1b = await importR11Intake(b.manifest, {baseDir: dir, outputDir: join(dir, 'out1b')})
  assert.equal(r1b.trainingAuthorized, true)
  assert.equal(r1b.sourceLock.lock, r1.sourceLock.lock)
  assert.equal(r1b.sourceLock.familyDigest, r1.sourceLock.familyDigest)

  const dirChanged = tempDir(t)
  const bC = cleanBundle(dirChanged)
  bC.fitRows[0] = {...bC.fitRows[0], target: 'နေ့သစ်ရောင်ခြည်ကို စောင့်မျှော်နေပါသည်'}
  const cf = writeJsonl(join(dirChanged, 'fit.jsonl'), bC.fitRows)
  bC.manifest.sources[0].pools[0].sha256 = cf.sha256
  const rChanged = await importR11Intake(bC.manifest, {baseDir: dirChanged, outputDir: join(dirChanged, 'out')})
  assert.equal(rChanged.trainingAuthorized, true)
  assert.notEqual(rChanged.sourceLock.lock, r1.sourceLock.lock, 'changing a locked row target must change SourceLock')
})

// P2: terminology pin binds own pool full content + own reviewDigest; admitted never OR-ed across pools.
test('P2 terminology pins bind per-pool full content and review; admitted is strict per pool and aggregate AND (never cross-pool OR)', async t => {
  const dir = tempDir(t)
  const goodRows = [
    {id: 'gw1', word: 'ကျပ်', term_zh: '缅元甲', term_my: 'ကျပ်', family: 'term-a1'},
    {id: 'gw2', word: 'မင်္ဂလာပါ', term_zh: '你好甲', term_my: 'မင်္ဂလာပါ', family: 'term-a2'},
  ]
  const badRows = [
    {id: 'bw1', word: 'ကျပ်', term_zh: '不同释义乙', term_my: 'ကျပ်', family: 'term-b1'},
  ]
  const gf = writeJsonl(join(dir, 'good.jsonl'), goodRows)
  const bf = writeJsonl(join(dir, 'bad.jsonl'), badRows)
  writeText(join(dir, 'good-review.md'), 'GOOD POOL SPECIFIC REVIEW RECEIPT A\n')
  writeText(join(dir, 'bad-review.md'), 'BAD POOL REVIEW THAT IS NOT ADMITTED B\n')

  const manifest = {
    schema: 'tally-r11-intake-v1', project: 'two-dicts', version: 'v1', licenseScope: 'local-research',
    sources: [
      {id: 'dict-good', kind: 'mm-dict', admitted: true, reviewFile: 'good-review.md',
        pools: [{name: 'terms-good', role: 'FIT', file: 'good.jsonl', sha256: gf.sha256}]},
      {id: 'dict-bad', kind: 'mm-dict', admitted: false, reviewFile: 'bad-review.md',
        pools: [{name: 'terms-bad', role: 'FIT', file: 'bad.jsonl', sha256: bf.sha256}]},
    ],
  }
  const r = await importR11Intake(manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.terminologyPins.length, 1, 'only admitted pool gets a terminology pin')
  assert.equal(r.terminology.pools['terms-good'].admitted, true)
  assert.equal(r.terminology.pools['terms-bad'].admitted, false)
  assert.equal(r.terminology.admitted, false, 'aggregate admitted must not OR across pools (false when one pool unadmitted)')
  const goodPin = r.terminologyPins[0]
  assert.equal(goodPin.reviewDigest, sha256(readFileSync(join(dir, 'good-review.md'))))
  assert.notEqual(goodPin.reviewDigest, sha256(readFileSync(join(dir, 'bad-review.md'))))

  // Pin sha must be unchanged by the presence of pool B -> binds only own pool's full content.
  const soloDir = tempDir(t)
  writeJsonl(join(soloDir, 'good.jsonl'), goodRows)
  writeText(join(soloDir, 'good-review.md'), 'GOOD POOL SPECIFIC REVIEW RECEIPT A\n')
  const soloR = await importR11Intake({
    schema: 'tally-r11-intake-v1', project: 'two-dicts', version: 'v1', licenseScope: 'local-research',
    sources: [{id: 'dict-good', kind: 'mm-dict', admitted: true, reviewFile: 'good-review.md',
      pools: [{name: 'terms-good', role: 'FIT', file: 'good.jsonl', sha256: gf.sha256}]}],
  }, {baseDir: soloDir, outputDir: join(soloDir, 'out')})
  assert.equal(soloR.terminologyPins.length, 1)
  assert.equal(goodPin.sha, soloR.terminologyPins[0].sha, 'terminology pin sha must bind only own pool full content, independent of other pools')
  // Changing content inside good pool changes its pin sha.
  writeJsonl(join(soloDir, 'good.jsonl'), [...goodRows, {id: 'gw3', word: 'ရေပြား', term_zh: '新增词条', term_my: 'ရေပြား', family: 'term-a3'}])
  const gfNew = sha256(readFileSync(join(soloDir, 'good.jsonl')))
  const soloR2 = await importR11Intake({
    schema: 'tally-r11-intake-v1', project: 'two-dicts', version: 'v1', licenseScope: 'local-research',
    sources: [{id: 'dict-good', kind: 'mm-dict', admitted: true, reviewFile: 'good-review.md',
      pools: [{name: 'terms-good', role: 'FIT', file: 'good.jsonl', sha256: gfNew}]}],
  }, {baseDir: soloDir, outputDir: join(soloDir, 'out2')})
  assert.notEqual(soloR2.terminologyPins[0].sha, goodPin.sha, 'changing own pool content must change terminology pin sha')
})

// P2: SEALED pins never masquerade as RETENTION; blocked result exposes no FIT pins.
test('P2 SEALED metadata pins use purpose SEALED_TEST (never RETENTION) and blocked runs expose zero FIT pins', async t => {
  await t.test('clean bundle sealed pins purpose SEALED_TEST and absent from training artifactPins', async () => {
    const dir = tempDir(t)
    const {manifest} = cleanBundle(dir)
    const r = await importR11Intake(manifest, {baseDir: dir, outputDir: join(dir, 'out')})
    assert.ok(Array.isArray(r.sealed.pins) && r.sealed.pins.length === 1)
    for (const p of r.sealed.pins) {
      assert.equal(p.role, 'SEALED_TEST')
      assert.equal(p.purpose, 'SEALED_TEST')
      assert.notEqual(p.purpose, 'RETENTION')
    }
    assert.ok(r.artifactPins.every(p => p.role !== 'SEALED_TEST'))
  })

  await t.test('blocked cross-pool conflict exposes zero FIT artifactPins and no sourceLock', async () => {
    const dir = tempDir(t)
    const b = cleanBundle(dir)
    writeJsonl(join(dir, 'dev.jsonl'), [{...b.devRows[0], group: 'fam-fit-0'}])
    b.manifest.sources[0].pools[1].sha256 = sha256(readFileSync(join(dir, 'dev.jsonl')))
    const r = await importR11Intake(b.manifest, {baseDir: dir, outputDir: join(dir, 'out')})
    assert.equal(r.trainingAuthorized, false)
    assert.deepEqual(r.artifactPins, [])
    assert.equal(r.sourceLock, null)
    assert.deepEqual(r.trainingRows, [])
  })
})

// P2: admission_problems and fit_rows reconciliation exposed in result, flagging declared fit_rows mismatch.
test('P2 result exposes admission_problems and fit_rows reconciliation (declared vs actual fit_rows/directions) and flags mismatch', async t => {
  const dir = tempDir(t)
  const goodRows = [
    {id: 'g1', family: 'f1', direction: 'zh-my', source: ZH[0], reference: MY[0], split: 'fit', training_admitted: true},
    {id: 'g2', family: 'f2', direction: 'my-zh', source: MY[1], reference: ZH[1], split: 'fit', training_admitted: true},
  ]
  const badRows = [
    {id: 'b1', family: 'bf1', direction: 'zh-my', source: ZH[2], reference: MY[2], split: 'fit', training_admitted: true},
    {id: 'b2', family: 'bf2', direction: 'zh-my', source: ZH[3], reference: MY[3], split: 'fit', training_admitted: true},
  ]
  writeTrainerPool(join(dir, 'good-pool'), goodRows, {pool: 'good_pool'})
  writeTrainerPool(join(dir, 'flag-pool'), badRows, {pool: 'flag_pool', admission: {training_admitted: false, fit_rows: 99}})
  const r = await importR11Intake({
    schema: 'tally-r11-intake-v1', project: 'fit-rows-recon', version: 'v1', licenseScope: 'local',
    sources: [{id: 's', kind: 'finetune-project', admitted: true, pools: [
      {name: 'good-pool', role: 'FIT', dir: 'good-pool'},
      {name: 'flag-pool', role: 'FIT', dir: 'flag-pool'},
    ]}],
  }, {baseDir: dir, outputDir: join(dir, 'out')})

  assert.ok(Array.isArray(r.admission_problems), 'top-level admission_problems array required')
  assert.ok(Array.isArray(r.counts.byPool['flag-pool'].admission_problems), 'per-pool admission_problems array required')
  const flagCodes = r.counts.byPool['flag-pool'].admission_problems
  assert.ok(flagCodes.some(c => String(c).includes('training_admitted')), `expected flag problem code, got ${JSON.stringify(flagCodes)}`)
  assert.ok(flagCodes.includes('FIT_ROWS_MISMATCH'), `expected FIT_ROWS_MISMATCH, got ${JSON.stringify(flagCodes)}`)
  assert.ok(r.admission_problems.some(e => e.pool === 'flag-pool'))

  assert.ok(r.fit_rows && r.fit_rows.byPool, 'fit_rows.byPool reconciliation required')
  assert.equal(r.fit_rows.byPool['good-pool'].declared, 2)
  assert.equal(r.fit_rows.byPool['good-pool'].raw, 2)
  assert.equal(r.fit_rows.byPool['good-pool'].matchesDeclared, true)
  assert.equal(r.fit_rows.byPool['good-pool'].directionsMatch, true)
  assert.equal(r.fit_rows.byPool['flag-pool'].declared, 99)
  assert.equal(r.fit_rows.byPool['flag-pool'].raw, 2)
  assert.equal(r.fit_rows.byPool['flag-pool'].matchesDeclared, false)
  assert.equal(r.counts.byPool['flag-pool'].admitted, false)
  assert.deepEqual(r.trainingRows.map(x => x.id), ['g1', 'g2'])
})
