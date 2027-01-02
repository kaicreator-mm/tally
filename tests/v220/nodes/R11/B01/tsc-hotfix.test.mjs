import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync, writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {cleanBundle, sha256, tempDir} from './fixtures.mjs'
import {importR11Intake, verifyPublishedIntake} from '../../../../../packages/tally-data-business/src/r11/index.ts'

const INTAKE_TS_PATH = fileURLToPath(new URL('../../../../../packages/tally-data-business/src/r11/intake.ts', import.meta.url))

function twoShardManifest(dir) {
  const {manifest} = cleanBundle(dir)
  manifest.sources[0].pools[0].shardRows = 2
  return manifest
}

function writeViewManifestWithUpdatedSha(viewPath, viewEntry, vm) {
  const text = JSON.stringify(vm, null, 2) + '\n'
  writeFileSync(viewPath, text, 'utf8')
  viewEntry.sha256 = sha256(text)
}

test('hotfix-tsc: authorized publishedFiles always carry strict boolean shaVerified (JSON round-trip lossless)', async t => {
  const dir = tempDir(t)
  const manifest = twoShardManifest(dir)
  const r = await importR11Intake(manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.trainingAuthorized, true)
  assert.equal(r.publishedFiles.length, 2)
  for (const pf of r.publishedFiles) {
    assert.equal(typeof pf.shaVerified, 'boolean', `shaVerified must be strict boolean, got ${typeof pf.shaVerified}`)
    assert.equal(pf.shaVerified, true, `published shard shaVerified must be true after verified commit, got ${pf.shaVerified}`)
  }
  assert.deepEqual(JSON.parse(JSON.stringify(r.publishedFiles)), r.publishedFiles, 'publishedFiles must survive JSON round-trip without dropping undefined fields')
  const vp = await verifyPublishedIntake(r)
  assert.equal(vp.verified, true, JSON.stringify(vp.mismatches))
  assert.equal(vp.pinManifestsVerified, true)

  // Static guard for exactOptionalPropertyTypes assignment on line ~656: never pass bare `pf.shaVerified` directly.
  const src = readFileSync(INTAKE_TS_PATH, 'utf8')
  assert.ok(!/\bshaVerified:\s*pf\.shaVerified\s*[,}]/.test(src), 'shaVerified must not be assigned bare optional pf.shaVerified (fails exactOptionalPropertyTypes and can drop key in JSON)')
})

test('hotfix-tsc: verifyPublishedIntake rejects swapped shard order in .view.json via shards.every per-index branch without throwing', async t => {
  const dir = tempDir(t)
  const manifest = twoShardManifest(dir)
  const r = await importR11Intake(manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.trainingAuthorized, true)
  assert.equal(r.publishedFiles.length, 2)

  const viewEntry = {...r.publishedViews[0]}
  const viewPath = join(r.publicationDir, viewEntry.file)
  const vm = JSON.parse(readFileSync(viewPath, 'utf8'))
  assert.equal(vm.shards.length, 2)
  const swapped = structuredClone(vm)
  swapped.shards = [vm.shards[1], vm.shards[0]]
  const tampered = structuredClone(r)
  const tView = tampered.publishedViews.find(v => v.file === viewEntry.file)
  writeViewManifestWithUpdatedSha(viewPath, tView, swapped)

  const vp = await verifyPublishedIntake(tampered)
  assert.equal(vp.verified, false)
  assert.equal(vp.trainingAuthorized, false)
  assert.equal(vp.pinManifestsVerified, false)
  assert.ok(vp.mismatches.some(m => m.startsWith('view-manifest-shards-mismatch:')), JSON.stringify(vp.mismatches))
})

test('hotfix-tsc: verifyPublishedIntake handles shard-count/pool-count mismatches safely (no undefined pf dereference)', async t => {
  const dir = tempDir(t)
  const manifest = twoShardManifest(dir)
  const r = await importR11Intake(manifest, {baseDir: dir, outputDir: join(dir, 'out')})
  assert.equal(r.trainingAuthorized, true)
  const viewEntry0 = r.publishedViews[0]
  const viewPath = join(r.publicationDir, viewEntry0.file)
  const vm = JSON.parse(readFileSync(viewPath, 'utf8'))
  assert.equal(vm.shards.length, 2)

  // Case A: .view.json lists MORE shards than expectedPoolFiles for that pool (length guard must reject before indexing).
  const tA = structuredClone(r)
  const vA = tA.publishedViews.find(v => v.file === viewEntry0.file)
  const vmExtra = structuredClone(vm)
  vmExtra.shards.push({...vm.shards[0], file: 'bogus-extra-shard.jsonl', shardIndex: 2})
  writeViewManifestWithUpdatedSha(viewPath, vA, vmExtra)
  const vpA = await verifyPublishedIntake(tA)
  assert.equal(vpA.verified, false)
  assert.equal(vpA.pinManifestsVerified, false)
  assert.ok(vpA.mismatches.some(m => m.startsWith('view-manifest-shards-mismatch:')))

  // Case B: .view.json lists FEWER shards (empty) than expectedPoolFiles; spec.files loop must see missing vmShard and fail closed without throwing.
  const tB = structuredClone(r)
  const vB = tB.publishedViews.find(v => v.file === viewEntry0.file)
  const vmEmpty = structuredClone(vm)
  vmEmpty.shards = []
  writeViewManifestWithUpdatedSha(viewPath, vB, vmEmpty)
  const vpB = await verifyPublishedIntake(tB)
  assert.equal(vpB.verified, false)
  assert.equal(vpB.pinManifestsVerified, false)
  assert.equal(vpB.idsVerified, false)

  // Case C: publishedViews pool label mismatches publishedFiles pools -> expectedPoolFiles for that pool is empty while disk .view.json sha still matches.
  const tC = structuredClone(r)
  const vC = tC.publishedViews.find(v => v.file === viewEntry0.file)
  writeViewManifestWithUpdatedSha(viewPath, vC, vm)
  vC.pool = 'pool-with-zero-expected-files'
  const vpC = await verifyPublishedIntake(tC)
  assert.equal(vpC.verified, false)
  assert.equal(vpC.pinManifestsVerified, false)
  assert.ok(vpC.mismatches.some(m => m.startsWith('view-manifest-shards-mismatch:')), JSON.stringify(vpC.mismatches))
})

test('hotfix-tsc: intake.ts narrows expectedPoolFiles[i] instead of non-narrowing Boolean(pf) guard (noUncheckedIndexedAccess)', () => {
  const src = readFileSync(INTAKE_TS_PATH, 'utf8')
  assert.ok(!/Boolean\(pf\)\s*&&/.test(src), 'Boolean(pf) does not narrow pf for TypeScript under noUncheckedIndexedAccess')
  assert.ok(/const pf = expectedPoolFiles\[i\]/.test(src), 'expected per-index lookup from expectedPoolFiles missing')
  assert.ok(/if\s*\(\s*!pf\s*\)\s*return false\s*\n\s*const idsDigest/.test(src), 'expected explicit `if (!pf) return false` narrowing before using pf.file/pf.sha256')
})
