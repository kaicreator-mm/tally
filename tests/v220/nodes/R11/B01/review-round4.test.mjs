import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync, readFileSync, readdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {MY, ZH, cleanBundle, fitRow, sha256, tempDir, writeJsonl, writeText} from './fixtures.mjs'
import * as dataR11 from '../../../../../packages/tally-data-business/src/r11/index.ts'

const {importR11Intake, parseIntakeManifest} = dataR11

test('R4-P1 DEV pool with row role DEV_SELECTION overlapping FIT family stays in isolation and blocks training (not ROLE_MISMATCH dropped)', async t => {
  const dir = tempDir(t)
  const fitRows = [
    fitRow(0, {id: 'fit-0', group: 'fam-fit-0', direction: 'zh-my', source: ZH[0], target: MY[0]}),
    fitRow(1, {id: 'fit-1', group: 'fam-fit-1', direction: 'my-zh', source: MY[1], target: ZH[1]}),
  ]
  // All DEV rows carry legacy alias role 'DEV_SELECTION'; one overlaps FIT group 'fam-fit-0' with unrelated text.
  const devRows = [
    {id: 'dev-clean', group: 'fam-dev-clean', role: 'DEV_SELECTION', direction: 'zh-my', source: ZH[4], target: MY[4], origin: 'd'},
    {id: 'dev-fam-leak', group: 'fam-fit-0', role: 'DEV_SELECTION', direction: 'zh-my', source: '完全不同方向的泄漏家族样本句子', target: 'အသစ်ပြောင်းထားသည့် ဘာသာပြန်ဆိုချက် အသစ်ပါ', origin: 'd'},
  ]
  const ff = writeJsonl(join(dir, 'fit.jsonl'), fitRows)
  const df = writeJsonl(join(dir, 'dev.jsonl'), devRows)
  writeText(join(dir, 'review.md'), 'pool review evidence\n')
  const manifest = {
    schema: 'tally-r11-intake-v1', project: 'devsel-alias-family', version: 'v1', licenseScope: 'local',
    sources: [{id: 's', kind: 'finetune-project', admitted: true, reviewFile: 'review.md', pools: [
      {name: 'fit', role: 'FIT', file: 'fit.jsonl', sha256: ff.sha256},
      {name: 'dev', role: 'DEV', file: 'dev.jsonl', sha256: df.sha256},
    ]}],
  }
  const r = await importR11Intake(manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.ok(!r.findings.some(f => f.pool === 'dev' && f.reasons.includes('ROLE_MISMATCH')), `DEV_SELECTION alias wrongly got ROLE_MISMATCH: ${JSON.stringify(r.findings)}`)
  assert.equal(r.freezeBlocked, true)
  assert.equal(r.trainingAuthorized, false)
  assert.deepEqual(r.trainingRows, [])
  assert.ok(r.blockers.some(b => b.code === 'CROSS_ROLE_FAMILY'), JSON.stringify(r.blockers))
  assert.ok(r.findings.some(f => f.pool === 'fit' && f.line === 1 && f.reasons.includes('CROSS_ROLE_FAMILY')), 'FIT overlap row not located in conflict')
  assert.ok(r.findings.some(f => f.pool === 'dev' && f.id === 'dev-fam-leak' && f.line === 2 && f.reasons.includes('CROSS_ROLE_FAMILY')), 'DEV_SELECTION row was dropped from isolation instead of blocking')
})

test('R4-P1 pool role DEV_SELECTION alias normalizes and row role DEV_SELECTION reverse overlap blocks FIT', async t => {
  const dir = tempDir(t)
  const fitRows = [fitRow(0, {id: 'fit-a', group: 'fa', direction: 'zh-my', source: ZH[0], target: MY[0]})]
  const devRows = [{id: 'dev-rev', group: 'gd-rev', role: 'DEV_SELECTION', direction: 'my-zh', source: MY[0], target: ZH[0], origin: 'd'}]
  const ff = writeJsonl(join(dir, 'fit.jsonl'), fitRows)
  const df = writeJsonl(join(dir, 'dev.jsonl'), devRows)
  writeText(join(dir, 'review.md'), 'review\n')
  const m = parseIntakeManifest({
    schema: 'tally-r11-intake-v1', project: 'devsel-pool-alias', version: 'v1', licenseScope: 'local',
    sources: [{id: 's', kind: 'finetune-project', admitted: true, reviewFile: 'review.md', pools: [
      {name: 'fit', role: 'FIT', file: 'fit.jsonl', sha256: ff.sha256},
      {name: 'dev', role: 'DEV_SELECTION', file: 'dev.jsonl', sha256: df.sha256},
    ]}],
  })
  assert.equal(m.sources[0].pools[1].role, 'DEV', 'pool role DEV_SELECTION must normalize to DEV')
  const r = await importR11Intake(m, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.trainingAuthorized, false)
  assert.equal(r.freezeBlocked, true)
  assert.deepEqual(r.trainingRows, [])
  assert.ok(r.blockers.some(b => b.code === 'REVERSE_PAIR_CONFLICT'), `reverse overlap not caught: ${JSON.stringify(r.blockers)}`)
  assert.ok(r.findings.some(f => f.pool === 'dev' && f.id === 'dev-rev' && f.reasons.includes('REVERSE_PAIR_CONFLICT')))
})

test('R4-P1 clean DEV rows with role DEV_SELECTION alias load into isolation (loadedIsolation) with zero ROLE_MISMATCH and zero training rows', async t => {
  const dir = tempDir(t)
  const b = cleanBundle(dir)
  b.devRows[0].role = 'DEV_SELECTION'
  b.devRows[0].group = 'fam-dev-clean-alias'
  const df = writeJsonl(join(dir, 'dev.jsonl'), b.devRows)
  b.manifest.sources[0].pools[1].sha256 = df.sha256
  const r = await importR11Intake(b.manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.trainingAuthorized, true)
  assert.ok(!r.findings.some(f => f.pool === 'dev' && f.reasons.includes('ROLE_MISMATCH')))
  assert.equal(r.counts.byPool.dev.loadedIsolation, 1)
  assert.equal(r.counts.byPool.dev.loadedFit, 0)
  assert.equal(r.counts.byPool.dev.filtered, 0)
  assert.ok(r.trainingRows.every(x => x.sourcePool !== 'dev'))
  assert.equal(r.counts.loadedIsolation, 2) // dev 1 + retention 1 (ret has role RETENTION)
})

test('R4-P1 FIT pool still rejects row role DEV_SELECTION / DEV / dev_selection with ROLE_MISMATCH and never puts them in SourceLock', async t => {
  const dir = tempDir(t)
  const clean = [fitRow(0, {id: 'fit-keep-0'}), fitRow(2, {id: 'fit-keep-2'})]
  const bad = ['DEV_SELECTION', 'DEV', 'dev_selection'].map((rl, i) => ({
    id: `bad-role-${i}`, group: `bad-rg-${i}`, role: rl, direction: 'zh-my',
    source: `角色别名在FIT池必须拒绝编号${100 + i}`, target: MY[(i + 2) % MY.length],
    origin: 'x', training_admitted: true,
  }))
  const ff = writeJsonl(join(dir, 'fit.jsonl'), [...clean, ...bad])
  writeText(join(dir, 'review.md'), 'review\n')
  const r = await importR11Intake({
    schema: 'tally-r11-intake-v1', project: 'fit-reject-dev-alias', version: 'v1', licenseScope: 'local',
    sources: [{id: 's', kind: 'finetune-project', admitted: true, reviewFile: 'review.md', pools: [
      {name: 'fit', role: 'FIT', file: 'fit.jsonl', sha256: ff.sha256},
    ]}],
  }, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.trainingAuthorized, true)
  assert.deepEqual(r.trainingRows.map(x => x.id).sort(), ['fit-keep-0', 'fit-keep-2'])
  for (let i = 0; i < 3; i++) {
    const f = r.findings.find(x => x.id === `bad-role-${i}`)
    assert.ok(f && f.reasons.includes('ROLE_MISMATCH'), `missing ROLE_MISMATCH for ${bad[i].role}: ${JSON.stringify(f)}`)
    assert.equal(f.line, 3 + i)
  }
  assert.ok(r.sourceLock && r.sourceLock.denominators.raw === 2)
})

test('R4-P1 row role comparison uses ROLES_MAP.get(rv.strip().upper()) === role (whitespace and case aliases)', async t => {
  const dir = tempDir(t)
  const fitRows = [fitRow(0, {id: 'ok-fit'})]
  // DEV pool with whitespace/case alias ' dev_SeLeCtIoN ' overlapping FIT family -> must map to DEV and block FIT via family conflict.
  const devRows = [{id: 'sp-alias-leak', group: 'fam-fit-0', role: ' dev_SeLeCtIoN ', direction: 'zh-my', source: '与FIT不同文本的同族保护样本', target: 'ကိုယ်ပိုင်ဘာသာပြန်စာသားအသစ်', origin: 'd'}]
  const ff = writeJsonl(join(dir, 'fit.jsonl'), fitRows)
  const df = writeJsonl(join(dir, 'dev.jsonl'), devRows)
  writeText(join(dir, 'review.md'), 'review\n')
  const r = await importR11Intake({
    schema: 'tally-r11-intake-v1', project: 'strip-upper-map', version: 'v1', licenseScope: 'local',
    sources: [{id: 's', kind: 'finetune-project', admitted: true, reviewFile: 'review.md', pools: [
      {name: 'fit', role: 'FIT', file: 'fit.jsonl', sha256: ff.sha256},
      {name: 'dev', role: 'DEV', file: 'dev.jsonl', sha256: df.sha256},
    ]}],
  }, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.ok(!r.findings.some(f => f.id === 'sp-alias-leak' && f.reasons.includes('ROLE_MISMATCH')), JSON.stringify(r.findings))
  assert.ok(r.findings.some(f => f.id === 'sp-alias-leak' && f.reasons.includes('CROSS_ROLE_FAMILY')))
  assert.equal(r.trainingAuthorized, false)
  assert.deepEqual(r.trainingRows, [])
})

test('R4-incidental mutable default stateFile lives OUTSIDE publication outputDir (outputDir contains ONLY declared immutable files)', async t => {
  const parent = tempDir(t)
  const outDir = join(parent, 'published-views')
  const {manifest} = cleanBundle(parent)
  const r1 = await importR11Intake(manifest, {baseDir: parent, outputDir: outDir})
  assert.equal(r1.trainingAuthorized, true)
  const actual = readdirSync(outDir).sort()
  const expected = [
    ...r1.publishedFiles.map(f => f.file),
    ...r1.publishedViews.map(v => v.file),
    r1.publishedIndex.file,
  ].sort()
  assert.deepEqual(actual, expected, `outputDir must contain only declared immutable files, got ${JSON.stringify(actual)}`)
  assert.ok(!existsSync(join(outDir, 'intake-ledger.json')), 'mutable ledger must not sit inside publication outputDir')

  // Default persistent ledger outside outputDir still gives addedRows=0 on fresh call.
  const r2 = await importR11Intake(manifest, {baseDir: parent, outputDir: outDir})
  assert.equal(r2.addedRows, 0)
  assert.deepEqual(readdirSync(outDir).sort(), expected)
})

test('R4-incidental different default outputDir ledgers do not cross-contaminate and stateFile:false disables persistence cleanly', async t => {
  const parent = tempDir(t)
  const outA = join(parent, 'out-a')
  const outB = join(parent, 'out-b')
  const {manifest} = cleanBundle(parent)
  const a1 = await importR11Intake(manifest, {baseDir: parent, outputDir: outA})
  assert.equal(a1.addedRows, 4)
  // Importing into a DIFFERENT outputDir under same parent must have its own isolated ledger (not see outA's rows as duplicates).
  const b1 = await importR11Intake(manifest, {baseDir: parent, outputDir: outB})
  assert.equal(b1.addedRows, 4, 'different outputDir must not share ledger namespace')
  assert.equal(b1.ledgerSize, a1.ledgerSize)
  assert.deepEqual(readdirSync(outB).sort(), readdirSync(outA).sort())

  // stateFile:false opt-out: fresh ledger each call -> both count full additions.
  const d1 = await importR11Intake(manifest, {baseDir: parent, outputDir: join(parent, 'out-optout'), stateFile: false})
  const d2 = await importR11Intake(manifest, {baseDir: parent, outputDir: join(parent, 'out-optout'), stateFile: false})
  assert.equal(d1.addedRows, 4)
  assert.equal(d2.addedRows, 4)
  assert.deepEqual(readdirSync(d1.publicationDir).sort(), d1.publishedFiles.map(f => f.file).sort().concat(d1.publishedViews.map(v => v.file), d1.publishedIndex.file).sort())
})

test('R4-incidental byDirection documentation marker and domain identities hold across non-string source, dictionary and sealed pools', async t => {
  const dir = tempDir(t)
  const fitRows = [
    fitRow(0, {id: 'ok0'}), fitRow(1, {id: 'ok1'}),
    {id: 'num-src', group: 'g-num-src', direction: 'zh-my', source: 123, target: MY[2], origin: 'x', training_admitted: true},
  ]
  const dictRows = [
    {id: 'w1', word: 'ကျပ်', term_zh: '缅元甲', term_my: 'ကျပ်', family: 'tw1'},
    {id: 'w2', word: 'မင်္ဂလာပါ', term_zh: '你好甲', term_my: 'မင်္ဂလာပါ', family: 'tw2'},
  ]
  const ff = writeJsonl(join(dir, 'fit.jsonl'), fitRows)
  const tf = writeJsonl(join(dir, 'terms.jsonl'), dictRows)
  writeText(join(dir, 'review.md'), 'review evidence\n')
  const r = await importR11Intake({
    schema: 'tally-r11-intake-v1', project: 'bydir-doc-domain', version: 'v1', licenseScope: 'local',
    sources: [
      {id: 'fit-s', kind: 'finetune-project', admitted: true, reviewFile: 'review.md', pools: [{name: 'fit', role: 'FIT', file: 'fit.jsonl', sha256: ff.sha256}]},
      {id: 'dict-s', kind: 'mm-dict', admitted: true, reviewFile: 'review.md', licenseScope: 'local', pools: [{name: 'terms', role: 'FIT', file: 'terms.jsonl', sha256: tf.sha256}]},
    ],
  }, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.trainingAuthorized, true)
  // Non-string source row is filtered in byPool but NOT a text-directional row in sourceMapping -> domain documented and exact.
  assert.equal(r.counts.byPool.fit.raw, 3)
  assert.equal(r.counts.byPool.fit.filtered, 1)
  assert.equal(r.counts.byPool.fit.raw, r.counts.byPool.fit.loaded + r.counts.byPool.fit.filtered)
  assert.ok(r.findings.some(f => f.id === 'num-src' && f.reasons.includes('INVALID_FIELD') && f.line === 3))
  assert.equal(r.sourceMapping.length, r.counts.directed)
  assert.ok(r.counts.directed < r.counts.raw, 'byDirection/sourceMapping domain is directional text rows, smaller than physical raw here')

  const sumD = k => Object.values(r.counts.byDirection).reduce((s, v) => s + v[k], 0)
  for (const [dk, v] of Object.entries(r.counts.byDirection)) {
    assert.equal(v.raw, v.loaded + v.filtered)
    assert.equal(v.loaded, v.loadedFit + v.loadedIsolation)
    assert.equal(v.loaded, r.sourceMapping.filter(m => m.direction === dk && m.loaded).length)
  }
  assert.equal(sumD('raw'), r.counts.directed)
  assert.equal(sumD('loadedFit'), r.counts.loadedFit)
  assert.equal(sumD('loadedFit'), r.trainingRows.length)
  assert.equal(sumD('loadedIsolation'), r.counts.loadedIsolation)
  assert.equal(r.counts.loadedTerminology, 2)
  assert.equal(r.counts.filtered, r.findings.filter(f => f.kind === 'FILTER').length)

  const tsText = readFileSync(fileURLToPath(new URL('../../../../../packages/tally-data-business/src/r11/intake.ts', import.meta.url)), 'utf8')
  assert.ok(tsText.includes('byDirection-domain:'), 'intake.ts must carry explicit byDirection-domain contract comment')
})

test('R4-incidental terminology freeze boundary: release only when not frozen, explicit frozen/released fields, screening counts reconciled', async t => {
  const makeDict = (dir, name, rows) => {
    const f = writeJsonl(join(dir, `${name}.jsonl`), rows)
    writeText(join(dir, `${name}-review.md`), `review of ${name}\n`)
    return {name, file: `${name}.jsonl`, sha256: f.sha256}
  }
  const mkRows = (prefix, n) => Array.from({length: n}, (_, i) => ({id: `${prefix}-${i}`, word: `ခေါ်စဉ်${i}`, term_zh: `词条${prefix}${i}`, term_my: `ခေါ်စဉ်${i}`, family: `fam-${prefix}-${i}`}))

  // (a) Non-frozen two admitted terminology pools -> both pins released, releasedTotal === accepted.
  {
    const dir = tempDir(t)
    const a = makeDict(dir, 'da', mkRows('a', 3))
    const b = makeDict(dir, 'db', mkRows('b', 2))
    const r = await importR11Intake({
      schema: 'tally-r11-intake-v1', project: 'term-nonfrozen', version: 'v1', licenseScope: 'local',
      sources: [
        {id: 'da-s', kind: 'mm-dict', admitted: true, reviewFile: 'da-review.md', pools: [{name: a.name, role: 'FIT', file: a.file, sha256: a.sha256}]},
        {id: 'db-s', kind: 'mm-dict', admitted: true, reviewFile: 'db-review.md', pools: [{name: b.name, role: 'FIT', file: b.file, sha256: b.sha256}]},
      ],
    }, {baseDir: dir, outputDir: join(dir, 'out')})
    assert.equal(r.freezeBlocked, false)
    assert.equal(r.terminology.frozen, false)
    assert.equal(r.terminologyPins.length, 2)
    assert.equal(r.terminology.pinsReleasedCount, 2)
    assert.equal(r.terminology.releasedTotal, r.terminology.accepted)
    assert.equal(r.terminology.releasedTotal, 5)
    for (const p of Object.values(r.terminology.pools)) assert.equal(p.released, p.accepted)
  }

  // (b) Admitted dict + cross-pool FIT/DEV conflict -> frozen: pins [] and released=0 while screening counts reconcile.
  {
    const dir = tempDir(t)
    const d = makeDict(dir, 'dt', mkRows('t', 4))
    const b = cleanBundle(dir)
    // Use separate clean fit/dev pool causing CROSS_ROLE_FAMILY alongside terminology source.
    b.manifest.sources.push({
      id: 'dict-term', kind: 'mm-dict', admitted: true, reviewFile: 'dt-review.md', licenseScope: 'local',
      pools: [{name: d.name, role: 'FIT', file: d.file, sha256: d.sha256}],
    })
    b.manifest.sources[0].pools.push({
      name: 'sealed-extra', role: 'SEALED_TEST', file: 'sealed-extra-never.jsonl', sha256: 'c'.repeat(64), declaredRows: 0, families: [],
    })
    // Overwrite reviewFile for dict source explicitly points to existing dt-review.md (already set above).
    // Trigger cross-pool FIT/DEV family conflict on cleanBundle pools:
    b.devRows[0] = {...b.devRows[0], group: 'fam-fit-0'}
    const df = writeJsonl(join(dir, 'dev.jsonl'), b.devRows)
    b.manifest.sources[0].pools[1].sha256 = df.sha256
    // Add the clean fit pool file fresh into dir (cleanBundle wrote fit.jsonl already; ensure fit group fam-fit-0 exists):
    assert.equal(b.fitRows[0].group, 'fam-fit-0')
    const r = await importR11Intake(b.manifest, {baseDir: dir, outputDir: join(dir, 'out')})
    assert.equal(r.freezeBlocked, true)
    assert.equal(r.trainingAuthorized, false)
    assert.equal(r.terminology.frozen, true)
    assert.deepEqual(r.terminologyPins, [])
    assert.equal(r.terminology.pinsReleasedCount, 0)
    assert.equal(r.terminology.releasedTotal, 0)
    assert.equal(r.terminology.pools[d.name].released, 0)
    // Screening counts remain honest and reconcile in byPool/raw.
    assert.equal(r.terminology.pools[d.name].accepted, 4)
    assert.equal(r.terminology.pools[d.name].accepted, r.counts.byPool[d.name].loaded)
    assert.equal(r.counts.byPool[d.name].raw, r.counts.byPool[d.name].loaded + r.counts.byPool[d.name].filtered)
  }
})
