import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync, readFileSync, readdirSync, statSync} from 'node:fs'
import {join} from 'node:path'
import {parseSourceLock, parseSourceLockJSON, sourceLockCanonical} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import {
  createIntakeLedger,
  importR11Intake,
  parseIntakeManifest,
} from '../../../../../packages/tally-data-business/src/r11/index.ts'
import {
  EN,
  MY,
  ZH,
  cleanBundle,
  fitRow,
  hasFinding,
  sha256,
  tempDir,
  writeJsonl,
  writeText,
  writeTrainerPool,
} from './fixtures.mjs'

const findingFor = (result, predicate) => result.findings.find(predicate)

test('clean authorized bundle: source mapping, per-purpose ArtifactPin, A01 SourceLock, three denominators and bidirectional readback', async t => {
  const dir = tempDir(t)
  const out = join(dir, 'out')
  const ledger = createIntakeLedger()
  const {manifest} = cleanBundle(dir)
  const r = await importR11Intake(manifest, {baseDir: dir, outputDir: out, ledger})

  assert.equal(r.schema, 'tally-r11-intake-result-v1')
  assert.equal(r.freezeBlocked, false)
  assert.equal(r.trainingAuthorized, true)
  assert.equal(r.status, 'READY')
  assert.deepEqual(r.blockers, [])
  assert.equal(r.trainingRows.length, 4)
  assert.ok(r.trainingRows.every(row => row.role === 'FIT'))
  assert.deepEqual(new Set(r.trainingRows.map(row => row.direction)), new Set(['zh-my', 'my-zh']))

  // Three denominators: raw non-sealed rows (4 fit + 1 dev + 1 retention = 6), families (6), direction-expanded rows (6).
  assert.deepEqual(r.denominators, {raw: 6, families: 6, directed: 6})
  assert.equal(r.counts.raw, 6)
  assert.equal(r.counts.families, 6)
  assert.equal(r.counts.directed, 6)
  assert.equal(r.counts.byPool.fit.raw, 4)
  assert.equal(r.counts.byPool.fit.loaded, 4)
  assert.equal(r.counts.byPool.fit.filtered, 0)
  assert.equal(r.counts.byPool.dev.raw, 1)
  assert.equal(r.counts.byPool.retention.raw, 1)
  assert.equal(r.sealed.declaredPools, 1)
  assert.equal(r.sealed.declaredRows, 128)
  assert.equal(r.sealed.filesOpened, 0)
  assert.equal(r.sealed.bytesRead, 0)

  // Source mapping never points into sealed files and maps each expanded row to its origin line.
  assert.equal(r.sourceMapping.length, 6)
  assert.ok(r.sourceMapping.every(m => m.role !== 'SEALED_TEST' && Number.isInteger(m.line) && m.line >= 1))
  for (const row of r.trainingRows) {
    assert.ok(r.sourceMapping.some(m => m.direction === row.direction && m.id === row.id && m.inTraining))
  }

  // ArtifactPin for locked authorized training views + separate sealed metadata pins (purpose SEALED_TEST, never RETENTION).
  assert.ok(r.artifactPins.length >= 1)
  assert.ok(r.artifactPins.every(p => p.role === 'FIT' && p.purpose === 'FIT'))
  assert.ok(r.sealed.pins.some(p => p.role === 'SEALED_TEST' && p.purpose === 'SEALED_TEST'))
  assert.ok(!r.sealed.pins.some(p => p.purpose === 'RETENTION'))
  for (const pin of r.artifactPins) {
    assert.equal(pin.project, manifest.project)
    assert.equal(pin.version, manifest.version)
    assert.match(pin.sha, /^[a-f0-9]{64}$/)
    assert.match(pin.reviewDigest, /^[a-f0-9]{64}$/)
  }
  assert.ok(r.sourceLock)
  assert.equal(parseSourceLock(r.sourceLock).ok, true)
  assert.equal(parseSourceLockJSON(sourceLockCanonical(r.sourceLock)).ok, true)
  assert.deepEqual(r.sourceLock.denominators, {raw: 4, families: 4, directed: 4}) // locked view only (not global 6)
  assert.equal(r.readback.verified, true)
  assert.equal(r.readback.sha256Verified, true)
  assert.equal(r.readback.fitRows, 4)
  assert.equal(r.readback.rows, 4) // only the authorized FIT training view is published to outputDir
  assert.deepEqual(r.readback.mismatches, [])
  assert.ok(r.equivalence.length >= 4)
  assert.ok(r.equivalence.every(e => e.equal === true), JSON.stringify(r.equivalence.filter(e => !e.equal)))
  for (const dirKey of ['zh-my', 'my-zh']) {
    assert.ok(r.loaderChecks.perDirection[dirKey].checked >= 1, `direction ${dirKey} was not revalidated by loader`)
    assert.ok(r.loaderChecks.perDirection[dirKey].accepted >= 1)
  }
  assert.ok(r.terminologyPins.length === 0)
  assert.ok(!JSON.stringify(r.findings).includes(ZH[0]))
})

test('re-importing the same manifest adds zero ledger rows and writes zero new published files', async t => {
  const dir = tempDir(t)
  const out = join(dir, 'published')
  const ledger = createIntakeLedger()
  const {manifest} = cleanBundle(dir)
  const first = await importR11Intake(manifest, {baseDir: dir, outputDir: out, ledger})
  assert.equal(first.addedRows, 4)
  assert.equal(ledger.size, 4)
  const afterFirst = readdirSync(out).sort()
  assert.ok(afterFirst.length > 0)

  const second = await importR11Intake(structuredClone(manifest), {baseDir: dir, outputDir: out, ledger})
  assert.equal(second.addedRows, 0)
  assert.equal(ledger.size, 4)
  assert.equal(second.ledgerSize, 4)
  assert.deepEqual(readdirSync(out).sort(), afterFirst)
  assert.deepEqual(second.trainingRows, first.trainingRows)

  // A genuinely different manifest into the same ledger only appends its new rows.
  const dir2 = tempDir(t)
  const b2 = cleanBundle(dir2)
  b2.fitRows.push(fitRow(5, {id: 'fit-new', group: 'fam-fit-new', direction: 'zh-my', source: '社区文化中心周六举办传统手工艺品展览', target: 'ယဉ်ကျေးမှုဆိုင်ရာ ပြခန်းတွင် ကွန်ပျူတာ ပြသမှုကို လာရောက်ကြည့်ရှုနိုင်ပါသည်'}))
  const fitFile = writeJsonl(join(dir2, 'fit.jsonl'), b2.fitRows)
  b2.manifest.sources[0].pools[0].sha256 = fitFile.sha256
  const third = await importR11Intake(b2.manifest, {baseDir: dir2, outputDir: join(dir2, 'published'), ledger})
  assert.equal(third.freezeBlocked, false)
  assert.equal(third.addedRows, 1)
  assert.equal(ledger.size, 5)
})

test('family overlap between FIT and DEV blocks all training with locatable conflict rows', async t => {
  const dir = tempDir(t)
  const b = cleanBundle(dir)
  const leaked = {id: 'dev-leak-family', group: 'fam-fit-0', role: 'DEV_SELECTION', direction: 'zh-my', source: ZH[4], target: MY[5], origin: 'local-fixture'}
  // fam-fit-0 is row index 0 of fit.jsonl -> physical line 1.
  const devRows = [...b.devRows, leaked]
  writeJsonl(join(dir, 'dev.jsonl'), devRows)
  b.manifest.sources[0].pools[1].sha256 = sha256(readFileSync(join(dir, 'dev.jsonl')))
  const r = await importR11Intake(b.manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.freezeBlocked, true)
  assert.equal(r.trainingAuthorized, false)
  assert.deepEqual(r.trainingRows, [])
  assert.equal(r.sourceLock, null)
  assert.ok(r.blockers.some(x => x.code === 'CROSS_ROLE_FAMILY'), JSON.stringify(r.blockers))
  assert.ok(findingFor(r, f => f.pool === 'fit' && f.line === 1 && f.reasons.includes('CROSS_ROLE_FAMILY')))
  assert.ok(findingFor(r, f => f.pool === 'dev' && f.line === 2 && f.id === 'dev-leak-family' && f.reasons.includes('CROSS_ROLE_FAMILY')))
})

test('family overlap with SEALED_TEST declared families blocks training without ever opening the sealed file', async t => {
  const dir = tempDir(t)
  const b = cleanBundle(dir)
  // Declare only the family identifier of fit row 0 in sealed manifest metadata; file path stays nonexistent.
  b.manifest.sources[0].pools[3].families = ['fam-fit-0']
  b.manifest.sources[0].pools[3].declaredRows = 1
  const r = await importR11Intake(b.manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.freezeBlocked, true)
  assert.equal(r.trainingAuthorized, false)
  assert.deepEqual(r.trainingRows, [])
  assert.equal(r.sealed.filesOpened, 0)
  assert.equal(r.sealed.bytesRead, 0)
  assert.ok(r.blockers.some(x => x.code === 'CROSS_ROLE_FAMILY'))
  assert.ok(findingFor(r, f => f.pool === 'fit' && f.line === 1 && f.reasons.includes('CROSS_ROLE_FAMILY')))
})

test('FIT / RETENTION / SEALED family conflicts are blocked across non-adjacent role pairs too', async t => {
  const dir = tempDir(t)
  const b = cleanBundle(dir)
  // RETENTION row reuses FIT family fam-fit-2.
  const retRows = [{...b.retRows[0], group: 'fam-fit-2'}]
  writeJsonl(join(dir, 'retention.jsonl'), retRows)
  b.manifest.sources[0].pools[2].sha256 = sha256(readFileSync(join(dir, 'retention.jsonl')))
  const r = await importR11Intake(b.manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.freezeBlocked, true)
  assert.deepEqual(r.trainingRows, [])
  assert.ok(findingFor(r, f => f.pool === 'retention' && f.line === 1 && f.reasons.includes('CROSS_ROLE_FAMILY')))
})

test('near-duplicate source across FIT and DEV blocks training (Jaccard >= 0.75, len >= 6)', async t => {
  const dir = tempDir(t)
  const b = cleanBundle(dir)
  // Near copy of ZH[0] (changes only two characters, trigram Jaccard well above 0.75).
  const nearSource = '今天我们在菜市场买新鲜的蔬菜和水果。'
  const devRows = [{id: 'dev-near', group: 'fam-dev-near', role: 'DEV_SELECTION', direction: 'zh-my', source: nearSource, target: MY[4], origin: 'local-fixture'}]
  writeJsonl(join(dir, 'dev.jsonl'), devRows)
  b.manifest.sources[0].pools[1].sha256 = sha256(readFileSync(join(dir, 'dev.jsonl')))
  const r = await importR11Intake(b.manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.freezeBlocked, true)
  assert.equal(r.trainingAuthorized, false)
  assert.deepEqual(r.trainingRows, [])
  assert.ok(r.blockers.some(x => x.code === 'CROSS_ROLE_NEAR_DUPLICATE'), JSON.stringify(r.blockers))
  assert.ok(findingFor(r, f => f.pool === 'fit' && f.line === 1 && f.reasons.includes('CROSS_ROLE_NEAR_DUPLICATE')))
  assert.ok(findingFor(r, f => f.pool === 'dev' && f.id === 'dev-near' && f.reasons.includes('CROSS_ROLE_NEAR_DUPLICATE')))
})

test('reverse translation pair between FIT zh-my and RETENTION my-zh is blocked and locatable', async t => {
  const dir = tempDir(t)
  const b = cleanBundle(dir)
  const reversed = {id: 'ret-reverse', group: 'fam-ret-reverse', role: 'RETENTION', direction: 'my-zh', source: MY[0], target: ZH[0], origin: 'local-fixture'}
  writeJsonl(join(dir, 'retention.jsonl'), [reversed])
  b.manifest.sources[0].pools[2].sha256 = sha256(readFileSync(join(dir, 'retention.jsonl')))
  const r = await importR11Intake(b.manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.freezeBlocked, true)
  assert.deepEqual(r.trainingRows, [])
  assert.ok(r.blockers.some(x => x.code === 'REVERSE_PAIR_CONFLICT'), JSON.stringify(r.blockers))
  assert.ok(findingFor(r, f => f.pool === 'fit' && f.id === 'fit-0' && f.reasons.includes('REVERSE_PAIR_CONFLICT')))
  assert.ok(findingFor(r, f => f.pool === 'retention' && f.id === 'ret-reverse' && f.reasons.includes('REVERSE_PAIR_CONFLICT')))
})

test('trilingual same-source cross-pool leak and conflicting trilingual target both block as TRILINGUAL_SOURCE_CONFLICT', async (t) => {
  await t.test('same trilingual unit_id in FIT and DEV', async () => {
    const dir = tempDir(t)
    const b = cleanBundle(dir)
    b.fitRows[0] = {...b.fitRows[0], unit_id: 'tri-unit-42'}
    const fitFile = writeJsonl(join(dir, 'fit.jsonl'), b.fitRows)
    b.manifest.sources[0].pools[0].sha256 = fitFile.sha256
    const devRows = [{...b.devRows[0], unit_id: 'tri-unit-42', group: 'fam-dev-other', source: ZH[4], target: MY[4]}]
    const devFile = writeJsonl(join(dir, 'dev.jsonl'), devRows)
    b.manifest.sources[0].pools[1].sha256 = devFile.sha256
    const r = await importR11Intake(b.manifest, {baseDir: dir, outputDir: join(dir, 'out')})
    assert.equal(r.freezeBlocked, true)
    assert.deepEqual(r.trainingRows, [])
    assert.ok(r.blockers.some(x => x.code === 'TRILINGUAL_SOURCE_CONFLICT'), JSON.stringify(r.blockers))
    assert.ok(findingFor(r, f => f.pool === 'fit' && f.id === 'fit-0' && f.reasons.includes('TRILINGUAL_SOURCE_CONFLICT')))
    assert.ok(findingFor(r, f => f.pool === 'dev' && f.reasons.includes('TRILINGUAL_SOURCE_CONFLICT')))
  })

  await t.test('same trilingual unit_id with two conflicting translations in same direction', async () => {
    const dir = tempDir(t)
    const triRows = [
      {unit_id: 'unit-a', group: 'fam-tri-a', zh: ZH[0], en: EN[0], my: MY[0], origin: 'tri-fixture'},
      {unit_id: 'unit-a', group: 'fam-tri-a', zh: ZH[0], en: EN[0], my: MY[2], origin: 'tri-fixture'},
      {unit_id: 'unit-b', group: 'fam-tri-b', zh: ZH[1], en: EN[1], my: MY[1], origin: 'tri-fixture'},
    ]
    const triFile = writeJsonl(join(dir, 'tri.jsonl'), triRows)
    const manifest = {
      schema: 'tally-r11-intake-v1',
      project: 'tri-conflict-project',
      version: 'v1',
      licenseScope: 'local-research',
      sources: [{
        id: 'tri-view',
        kind: 'trilingual-view',
        admitted: true,
        directions: ['zh-my', 'my-zh'],
        pools: [{name: 'fit', role: 'FIT', file: 'tri.jsonl', sha256: triFile.sha256, review: {verdict: 'ACCEPT', reviewer: 'reviewer-1'}}],
      }],
    }
    // Source-level reviewFile omitted: give pool review via reviewFile so review is complete.
    const review = writeText(join(dir, 'review.md'), 'review evidence\n')
    manifest.sources[0].reviewFile = 'review.md'
    assert.ok(review.sha256)
    const r = await importR11Intake(manifest, {baseDir: dir, outputDir: join(dir, 'out')})
    assert.equal(r.freezeBlocked, true)
    assert.equal(r.trainingAuthorized, false)
    assert.deepEqual(r.trainingRows, [])
    assert.ok(r.blockers.some(x => x.code === 'TRILINGUAL_SOURCE_CONFLICT'), JSON.stringify(r.blockers))
    const conflictFindings = r.findings.filter(f => f.reasons.includes('TRILINGUAL_SOURCE_CONFLICT'))
    assert.deepEqual(new Set(conflictFindings.map(f => f.line)), new Set([1, 2]))
  })
})

test('missing row review, overlong response and unadmitted rows are filtered with exact line/id locators while clean siblings load', async t => {
  const dir = tempDir(t)
  const review = writeText(join(dir, 'review.md'), 'pool review evidence\n')
  assert.ok(review.sha256)
  const rows = [
    fitRow(0, {direction: 'zh-my', source: ZH[0], target: MY[0], review: {verdict: 'ACCEPT', reviewer: 'r1'}}),
    fitRow(1, {id: 'row-missing-review', group: 'fam-mr', direction: 'zh-my', source: ZH[1], target: MY[1]}), // missing review entirely
    fitRow(2, {id: 'row-no-reviewer', group: 'fam-nr', direction: 'my-zh', source: MY[2], target: ZH[2], review: {verdict: 'ACCEPT'}}), // reviewer missing
    fitRow(3, {id: 'row-overlong', group: 'fam-long', direction: 'zh-my', source: ZH[3], target: 'မ'.repeat(4097), review: {verdict: 'ACCEPT', reviewer: 'r1'}}),
    fitRow(4, {id: 'row-unadmitted', group: 'fam-unad', direction: 'zh-my', source: ZH[4], target: MY[4], training_admitted: false, review: {verdict: 'ACCEPT', reviewer: 'r1'}}),
    fitRow(5, {id: 'row-clean-2', group: 'fam-clean-2', direction: 'my-zh', source: MY[5], target: ZH[5], review: {verdict: 'ACCEPT', reviewer: 'r1'}}),
  ]
  const fit = writeJsonl(join(dir, 'fit.jsonl'), rows)
  const manifest = {
    schema: 'tally-r11-intake-v1',
    project: 'row-filters',
    version: 'v1',
    licenseScope: 'local-research',
    sources: [{
      id: 'src-1',
      kind: 'finetune-project',
      admitted: true,
      reviewFile: 'review.md',
      pools: [{name: 'fit', role: 'FIT', file: 'fit.jsonl', sha256: fit.sha256, rowReviewRequired: true}],
    }],
  }
  const r = await importR11Intake(manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.freezeBlocked, false)
  assert.deepEqual(r.trainingRows.map(x => x.id).sort(), ['fit-0', 'row-clean-2'])

  const expectLocate = (id, line, reason) => {
    assert.ok(hasFinding(r, {pool: 'fit', id, reason}), `missing ${id}/${reason}: ${JSON.stringify(r.findings)}`)
    const f = findingFor(r, f => f.id === id && f.reasons.includes(reason))
    assert.equal(f.line, line)
    assert.equal(f.index, line - 1)
    assert.equal(f.sourceSha256, fit.sha256)
  }
  expectLocate('row-missing-review', 2, 'MISSING_REVIEW')
  expectLocate('row-no-reviewer', 3, 'MISSING_REVIEW')
  expectLocate('row-overlong', 4, 'RESPONSE_TOO_LONG')
  expectLocate('row-unadmitted', 5, 'ROW_NOT_ADMITTED')

  assert.equal(r.counts.byPool.fit.raw, 6)
  assert.equal(r.counts.byPool.fit.loaded, 2)
  assert.equal(r.counts.byPool.fit.filtered, 4)
  assert.equal(r.counts.filtered, 4)
  assert.equal(r.findings.filter(f => f.kind === 'FILTER').length, 4)
  assert.equal(r.filterReasons.MISSING_REVIEW, 2)
  assert.equal(r.filterReasons.RESPONSE_TOO_LONG, 1)
  assert.equal(r.filterReasons.ROW_NOT_ADMITTED, 1)
  assert.equal(r.readback.fitRows, 2)
  assert.ok(r.equivalence.every(e => e.equal === true))
  assert.ok(!JSON.stringify(r.findings).includes('မ'.repeat(50)), 'findings must not leak raw corpus text')
})

test('pool-level missing review file and missing reviewer receipt block pool rows with locatable MISSING_REVIEW', async t => {
  const dir = tempDir(t)
  writeTrainerPool(join(dir, 'pool-ok'), [
    {id: 'p1', family: 'pf1', direction: 'zh-my', source: ZH[0], reference: MY[0], split: 'fit', training_admitted: true},
  ])
  writeTrainerPool(join(dir, 'pool-empty-review'), [
    {id: 'p2', family: 'pf2', direction: 'zh-my', source: ZH[1], reference: MY[1], split: 'fit', training_admitted: true},
  ], {reviewText: ''})

  const manifest = {
    schema: 'tally-r11-intake-v1',
    project: 'dir-pools',
    version: 'v1',
    licenseScope: 'local-research',
    sources: [{
      id: 'existing-trainer-pools',
      kind: 'finetune-project',
      admitted: true,
      pools: [
        {name: 'pool-ok', role: 'FIT', dir: 'pool-ok'},
        {name: 'pool-empty-review', role: 'FIT', dir: 'pool-empty-review'},
      ],
    }],
  }
  const r = await importR11Intake(manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.deepEqual(r.trainingRows.map(x => x.id), ['p1'])
  assert.ok(hasFinding(r, {pool: 'pool-empty-review', id: 'p2', reason: 'MISSING_REVIEW'}))
  assert.equal(r.counts.byPool['pool-empty-review'].loaded, 0)
  assert.equal(r.counts.byPool['pool-empty-review'].filtered, 1)
  assert.equal(r.counts.byPool['pool-ok'].raw, 1)
  assert.equal(r.counts.byPool['pool-ok'].loaded, 1)
})

test('existing trainer pool dir contract (six flags, sha256, review) blocks unadmitted pools locatably and maps reference/family fields', async t => {
  const dir = tempDir(t)
  const rows = [
    {id: 'tp-1', family: 't-fam-1', direction: 'zh-my', source: ZH[0], reference: MY[0], split: 'fit', training_admitted: true, source_dataset: 'real-adapter'},
    {id: 'tp-2', family: 't-fam-2', direction: 'my-zh', source: MY[1], reference: ZH[1], split: 'fit', training_admitted: true, source_dataset: 'real-adapter'},
  ]
  writeTrainerPool(join(dir, 'unadmitted-pool'), rows, {admission: {training_admitted: false, trainer_directions_supported: false}})
  const before = statSync(join(dir, 'unadmitted-pool')).mtimeMs
  const manifest = {
    schema: 'tally-r11-intake-v1',
    project: 'real-trainer-pool',
    version: 'v1',
    licenseScope: 'local-research',
    sources: [{
      id: 'existing-pool-dir',
      kind: 'finetune-project',
      admitted: true,
      pools: [{name: 'train_zhmy', role: 'FIT', dir: 'unadmitted-pool'}],
    }],
  }
  const r = await importR11Intake(manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.trainingAuthorized, false)
  assert.deepEqual(r.trainingRows, [])
  assert.equal(r.counts.byPool.train_zhmy.raw, 2)
  assert.equal(r.counts.byPool.train_zhmy.loaded, 0)
  assert.equal(r.counts.byPool.train_zhmy.filtered, 2)
  assert.equal(r.counts.byPool.train_zhmy.admitted, false)
  assert.equal(r.counts.byDirection['zh-my'].raw, 1)
  assert.equal(r.counts.byDirection['my-zh'].raw, 1)
  for (const id of ['tp-1', 'tp-2']) {
    assert.ok(hasFinding(r, {pool: 'train_zhmy', id, reason: 'ROW_NOT_ADMITTED'}))
  }
  // Source dir was only read, never written; output went only to our outputDir.
  assert.equal(statSync(join(dir, 'unadmitted-pool')).mtimeMs, before)
  assert.ok(!existsSync(join(dir, 'unadmitted-pool', 'view.json')))
})

test('unadmitted trilingual source manifest (training_admitted=false / PENDING_VERIFICATION) excludes all its rows with locatable reasons', async t => {
  const dir = tempDir(t)
  const triRows = [
    {unit_id: 'u1', group: 'tg1', zh: ZH[0], en: EN[0], my: MY[0], training_admitted: false},
    {unit_id: 'u2', group: 'tg2', zh: ZH[1], en: EN[1], my: MY[1], training_admitted: false},
  ]
  const f = writeJsonl(join(dir, 'tri.jsonl'), triRows)
  writeText(join(dir, 'review.md'), 'partial review, not training admitted\n')
  const manifest = {
    schema: 'tally-r11-intake-v1',
    project: 'unadmitted-trilingual',
    version: 'v1',
    licenseScope: 'local-research',
    sources: [{
      id: 'drive-tri-pending',
      kind: 'trilingual-view',
      admitted: false,
      admissionStatus: 'PENDING_VERIFICATION',
      reviewFile: 'review.md',
      directions: ['zh-my', 'my-zh'],
      pools: [{name: 'fit', role: 'FIT', file: 'tri.jsonl', sha256: f.sha256}],
    }],
  }
  const r = await importR11Intake(manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.trainingAuthorized, false)
  assert.deepEqual(r.trainingRows, [])
  assert.equal(r.counts.byPool.fit.raw, 2)
  assert.equal(r.counts.directed, 4) // two source rows expanded into two directions each
  assert.equal(r.counts.byPool.fit.loaded, 0)
  assert.equal(r.counts.byPool.fit.filtered, 4)
  assert.ok(r.findings.every(x => x.reasons.includes('ROW_NOT_ADMITTED')))
  assert.equal(r.sourceLock, null)
})

test('existing loader quality checks run per direction and their original reason codes are preserved (script mismatch)', async t => {
  const dir = tempDir(t)
  const b = cleanBundle(dir)
  // Row 2 (line 3) target is Latin English for zh-my direction -> existing quality.assess flags TARGET_SCRIPT_UNEXPECTED.
  b.fitRows[2] = {...b.fitRows[2], id: 'bad-script-target', target: 'This is plainly English text and not Myanmar script'}
  const fit = writeJsonl(join(dir, 'fit.jsonl'), b.fitRows)
  b.manifest.sources[0].pools[0].sha256 = fit.sha256
  const r = await importR11Intake(b.manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.ok(!r.trainingRows.some(x => x.id === 'bad-script-target'))
  const f = findingFor(r, x => x.id === 'bad-script-target')
  assert.ok(f)
  assert.equal(f.line, 3)
  const codes = [...(f.reasons ?? []), ...(f.loaderReasons ?? [])]
  assert.ok(codes.includes('TARGET_SCRIPT_UNEXPECTED'), JSON.stringify(f))
  assert.ok(!r.trainingRows.some(x => x.id === 'bad-script-target'))
})

test('sealed bodies are never opened even when non-sealed files try to smuggle SEALED_TEST / INDEPENDENT_EVAL rows', async t => {
  const dir = tempDir(t)
  const b = cleanBundle(dir)
  // Nonexistent sealed file and a directory as another sealed pool path — both would fail if read.
  b.manifest.sources[0].pools.push({
    name: 'sealed-dir-decoy',
    role: 'SEALED_TEST',
    file: 'dev.jsonl', // path to a directory (mkdir below shadows? use nested dir)
  })
  b.manifest.sources[0].pools.at(-1).file = 'sealed-dir-target'
  b.manifest.sources[0].pools.at(-1).sha256 = 'b'.repeat(64)
  b.manifest.sources[0].pools.at(-1).declaredRows = 3
  writeText(join(dir, 'sealed-dir-target', 'placeholder.txt'), 'not sealed data\n')

  // Smuggled sealed/test row inside a FIT file: must never enter training or conflict text comparison.
  const smuggled = {id: 'smuggled-seal', group: 'fam-smuggled', role: 'SEALED_TEST', direction: 'zh-my', source: ZH[0], target: MY[0], origin: 'x'}
  const fit = writeJsonl(join(dir, 'fit.jsonl'), [...b.fitRows, smuggled])
  b.manifest.sources[0].pools[0].sha256 = fit.sha256
  const r = await importR11Intake(b.manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.sealed.filesOpened, 0)
  assert.equal(r.sealed.bytesRead, 0)
  assert.equal(r.sealed.declaredPools, 2)
  assert.ok(!r.trainingRows.some(x => x.id === 'smuggled-seal'))
  assert.ok(!r.sourceMapping.some(x => x.id === 'smuggled-seal'))
  assert.ok(!r.findings.some(f => JSON.stringify(f).includes('smuggled') && JSON.stringify(f).includes(MY[0])))
  assert.ok(r.findings.some(f => f.id === 'smuggled-seal' && f.line === 5))
  assert.equal(r.readback.fitRows, r.trainingRows.length)
})

test('MM-Dict default is terminology reference only (never training), and real unadmitted dictionary rows stay locatable', async (t) => {
  await t.test('admitted MM-Dict synthetic authorization produces terminology pin with zero training rows', async () => {
    const dir = tempDir(t)
    const dictRows = [
      {id: 'w1', word: 'ကျပ်', lang_code: 'my', pos: 'noun', term_zh: '缅元', term_my: 'ကျပ်', gloss: '缅元', family: 'term-kyat'},
      {id: 'w2', word: 'မင်္ဂလာပါ', lang_code: 'my', pos: 'interjection', term_zh: '你好', term_my: 'မင်္ဂလာပါ', gloss: '你好', family: 'term-hello'},
    ]
    const df = writeJsonl(join(dir, 'mm-dict.jsonl'), dictRows)
    writeText(join(dir, 'dict-review.md'), 'dictionary terminology review\n')
    const manifest = {
      schema: 'tally-r11-intake-v1',
      project: 'dict-ref',
      version: 'v1',
      licenseScope: 'local-research',
      sources: [{
        id: 'mm-dict-local',
        kind: 'mm-dict',
        admitted: true,
        reviewFile: 'dict-review.md',
        pools: [{name: 'terminology', role: 'FIT', file: 'mm-dict.jsonl', sha256: df.sha256}],
      }],
    }
    const r = await importR11Intake(manifest, {baseDir: dir, outputDir: join(dir, 'out')})
    assert.deepEqual(r.trainingRows, [])
    assert.equal(r.trainingAuthorized, false)
    assert.equal(r.terminologyPins.length, 1)
    assert.equal(r.terminologyPins[0].purpose, 'TERMINOLOGY')
    assert.equal(r.terminologyPins[0].role, 'REFERENCE')
    assert.equal(r.terminology.accepted, 2)
    assert.equal(r.terminology.rawEntries, 2)
    assert.equal(r.terminology.admitted, true)
    assert.equal(r.sourceLock, null)
    assert.equal(r.trainingAuthorized, false)
    assert.equal(r.readback.verified, false) // dictionary-only is not a training view; readback never publishes
  })

  await t.test('unadmitted MM-Dict rows are reported with locatable reasons and never used', async () => {
    const dir = tempDir(t)
    const dictRows = [
      {id: 'w1', word: 'ကျပ်', term_zh: '缅元', term_my: 'ကျပ်', family: 'term-kyat'},
      {id: 'w2', word: 'မင်္ဂလာပါ', term_zh: '你好', term_my: 'မင်္ဂလာပါ', family: 'term-hello'},
    ]
    writeJsonl(join(dir, 'mm-dict.jsonl'), dictRows)
    const manifest = {
      schema: 'tally-r11-intake-v1',
      project: 'dict-unadmitted',
      version: 'v1',
      licenseScope: 'unknown',
      sources: [{
        id: 'mm-dict-raw',
        kind: 'mm-dict',
        admitted: false,
        pools: [{name: 'terminology', role: 'FIT', file: 'mm-dict.jsonl', sha256: sha256(readFileSync(join(dir, 'mm-dict.jsonl')))}],
      }],
    }
    const r = await importR11Intake(manifest, {baseDir: dir, outputDir: join(dir, 'out')})
    assert.equal(r.terminology.admitted, false)
    assert.equal(r.terminology.accepted, 0)
    assert.deepEqual(r.trainingRows, [])
    assert.equal(r.terminologyPins.length, 0)
    assert.equal(r.readback.verified, false) // trainingAuthorized=false -> training readback is never published
    assert.ok(hasFinding(r, {pool: 'terminology', id: 'w1', reason: 'ROW_NOT_ADMITTED'}))
    assert.ok(hasFinding(r, {pool: 'terminology', id: 'w2', reason: 'ROW_NOT_ADMITTED'}))
  })
})

test('trilingual view assigns families BEFORE direction expansion and keeps per-direction trainer filtering explicit', async t => {
  const dir = tempDir(t)
  const triRows = [
    {unit_id: 'u1', group: 'shared-family-a', zh: ZH[0], en: EN[0], my: MY[0], origin: 'tri'},
    {unit_id: 'u2', group: 'shared-family-a', zh: ZH[1], en: EN[1], my: MY[1], origin: 'tri'}, // same family! Also check near match avoided
    {unit_id: 'u3', group: 'family-b', zh: ZH[2], en: EN[2], my: MY[2], origin: 'tri'},
  ]
  // Note: u1/u2 share group -> same family intentionally to verify family denominator counts 2 families BEFORE expansion;
  // same-family rows within FIT are one family, which is allowed within the same role (no cross-role family conflict).
  const f = writeJsonl(join(dir, 'tri.jsonl'), triRows)
  writeText(join(dir, 'review.md'), 'trilingual synthetic review\n')
  const manifest = {
    schema: 'tally-r11-intake-v1',
    project: 'tri-expand',
    version: 'v1',
    licenseScope: 'local-research',
    sources: [{
      id: 'tri-view',
      kind: 'trilingual-view',
      admitted: true,
      reviewFile: 'review.md',
      directions: ['zh-my', 'my-zh', 'zh-en'],
      pools: [{name: 'fit', role: 'FIT', file: 'tri.jsonl', sha256: f.sha256}],
    }],
  }
  const r = await importR11Intake(manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.counts.raw, 3) // raw source rows
  assert.equal(r.counts.families, 2) // two distinct families before expansion
  assert.equal(r.counts.directed, 9) // 3 rows x 3 directions
  assert.equal(r.sourceMapping.length, 9)
  assert.equal(r.freezeBlocked, false)
  // 1.8B trainer supports only zh-my / my-zh: zh-en rows must not enter 1.8B training rows and carry a locatable reason.
  const zhEnFindings = r.findings.filter(x => x.direction === 'zh-en')
  assert.equal(zhEnFindings.length, 3)
  assert.ok(zhEnFindings.every(x => x.reasons.includes('DIRECTION_UNSUPPORTED')))
  assert.ok(r.trainingRows.every(x => x.direction === 'zh-my' || x.direction === 'my-zh'))
  assert.equal(r.trainingRows.length, 6)
  assert.ok(r.equivalence.every(e => e.equal === true), JSON.stringify(r.equivalence.filter(e => !e.equal)))
  assert.equal(parseSourceLock(r.sourceLock).ok, true)
})

test('strict manifest parsing rejects duplicate keys, wrong schema and non-finite numbers; hash drift never trains', async t => {
  assert.throws(() => parseIntakeManifest('{"schema":"tally-r11-intake-v1","schema":"tally-r11-intake-v1"}'), /DUPLICATE_KEY/)
  assert.throws(() => parseIntakeManifest('{"schema":"other","project":"p","version":"v","sources":[]}'), /schema/)
  assert.throws(() => parseIntakeManifest('{"schema":"tally-r11-intake-v1","x":NaN}'))
  assert.throws(() => parseIntakeManifest('{"schema":"tally-r11-intake-v1","x":1e999}'), /NOT_JSON|SCHEMA/)

  const dir = tempDir(t)
  const b = cleanBundle(dir)
  b.manifest.sources[0].pools[0].sha256 = '0'.repeat(64)
  const r = await importR11Intake(b.manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.trainingAuthorized, false)
  assert.deepEqual(r.trainingRows, [])
  assert.ok(r.findings.some(f => f.reasons.includes('SOURCE_HASH_MISMATCH')))
})

test('read-only real project directory layout (project.json + relative dataset pools) is never mutated', async t => {
  const dir = tempDir(t)
  const proj = join(dir, 'existing-finetune-project')
  writeText(join(proj, 'project.json'), JSON.stringify({schema: 1, domain: 'zh-my', acquisition_policy: 'NEVER'}) + '\n')
  const fitRows = [
    {id: 'x1', family: 'xf1', direction: 'zh-my', source: ZH[0], reference: MY[0], split: 'fit', training_admitted: true},
    {id: 'x2', family: 'xf2', direction: 'my-zh', source: MY[1], reference: ZH[1], split: 'fit', training_admitted: true},
  ]
  writeTrainerPool(join(proj, 'pools', 'fit-main'), fitRows, {pool: 'fit_main'})
  const snapshotTree = root => {
    const out = []
    const walk = d => {
      for (const name of readdirSync(d).sort()) {
        const p = join(d, name)
        const st = statSync(p)
        if (st.isDirectory()) walk(p)
        else out.push([p.slice(root.length), sha256(readFileSync(p))])
      }
    }
    walk(root)
    return out
  }
  const before = snapshotTree(proj)
  const r = await importR11Intake({
    schema: 'tally-r11-intake-v1',
    project: 'existing-project-ro',
    version: 'v1',
    licenseScope: 'local-research',
    sources: [{
      id: 'project-dir',
      kind: 'finetune-project',
      projectDir: 'existing-finetune-project',
      admitted: true,
      pools: [{name: 'fit_main', role: 'FIT', dir: 'pools/fit-main'}],
    }],
  }, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.trainingRows.length, 2)
  assert.equal(r.freezeBlocked, false)
  assert.deepEqual(snapshotTree(proj), before)
})
