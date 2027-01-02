import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdirSync,symlinkSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {parseSourceLock} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import {world,dataRows,tempDir} from './helpers.mjs'

const ok = (reply, status = 200) => {
  if (reply.status !== status) throw new Error(`expected ${status} got ${reply.status}: ${JSON.stringify(reply.body)}`)
  return reply.body
}
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const jsonl = rows => rows.map(row => JSON.stringify(row)).join('\n') + '\n'

test('G01-28 intake rejects admissionFile and admission-referenced fit_file escapes; outside files cannot authorize a SourceLock', async t => {
  const dir = tempDir()
  const intakeRoot = join(dir, 'intake')
  const secret = join(dir, 'secret')
  mkdirSync(join(intakeRoot, 'pool'), {recursive: true})
  mkdirSync(secret, {recursive: true})
  const fitRow = {id: 'fit-1', group: 'fam-fit-1', role: 'FIT', direction: 'zh-my', source: '源文本秘密内容', target: 'ပစ်မှတ်', origin: 'local-fixture', training_admitted: true}
  const devRow = {id: 'dev-1', group: 'fam-dev-1', role: 'DEV', direction: 'zh-my', source: '开发源', target: 'ဖွံ့ဖြိုး', origin: 'local-fixture'}
  const retRow = {id: 'ret-1', group: 'fam-ret-1', role: 'RETENTION', direction: 'my-zh', source: 'မြန်မာ', target: '保留目标', origin: 'local-fixture'}
  const fitText = jsonl([fitRow]), devText = jsonl([devRow]), retText = jsonl([retRow])
  const reviewText = '# Review\nAccepted local review evidence.\n'
  // Legitimate in-root files.
  writeFileSync(join(intakeRoot, 'pool', 'fit.jsonl'), fitText, 'utf8')
  writeFileSync(join(intakeRoot, 'pool', 'review.md'), reviewText, 'utf8')
  writeFileSync(join(intakeRoot, 'dev.jsonl'), devText, 'utf8')
  writeFileSync(join(intakeRoot, 'retention.jsonl'), retText, 'utf8')
  const flags = {training_admitted: true, external_accepted: true, historical_checked: true,
    dev_disjoint: true, test_fingerprints_disjoint: true, family_disjoint: true}
  const admissionFor = (fitFile, fitBytes) => ({
    schema: 'mt-corpus-local-admission-v1.1', pool: 'fit', fit_file: fitFile,
    sha256: sha(fitBytes), review_sha256: sha(reviewText), fit_rows: 1, directions: {'zh-my': 1},
    ...flags,
  })
  // Secret outside files.
  const secretFit = join(secret, 'secret-fit.jsonl')
  writeFileSync(secretFit, fitText, 'utf8')
  const secretAdmission = join(secret, 'admission.json')
  writeFileSync(secretAdmission, JSON.stringify(admissionFor(secretFit, fitText)), 'utf8')
  // Relative-escape files placed under intakeRoot but outside the pool directory.
  const outsideFit = join(intakeRoot, 'outside-fit.jsonl')
  writeFileSync(outsideFit, fitText, 'utf8')
  const outsideAdmission = join(intakeRoot, 'outside-admission.json')
  writeFileSync(outsideAdmission, JSON.stringify(admissionFor('../outside-fit.jsonl', fitText)), 'utf8')
  // In-pool admission whose fit_file escapes.
  const validManifest = project => ({
    schema: 'tally-r11-intake-v1', project, version: '',
    licenseScope: 'local-research-only',
    sources: [{
      id: 'synthetic-finetune', kind: 'finetune-project', admitted: true,
      pools: [
        {name: 'fit', role: 'FIT', dir: 'pool'},
        {name: 'dev', role: 'DEV', file: 'dev.jsonl', sha256: sha(devText)},
        {name: 'retention', role: 'RETENTION', file: 'retention.jsonl', sha256: sha(retText)},
      ],
    }],
  })
  const w = await world(t, {directory: dir, r11: {dataRoot: join(dir, 'r11'), intakeRoot, devices: ['cpu-0']}})
  const baseManifest = validManifest(w.scope.projectId)
  baseManifest.version = w.scope.versionId
  const read = ok(await w.r11.get(w.scope))
  const attempt = async (label, manifest) => {
    const reply = await w.r11.post(w.scope, {action: 'intake', revision: read.revision, manifest})
    assert.equal(reply.status, 422, `${label}: ${JSON.stringify(reply.body)}`)
    assert.equal(dataRows(w.store, 'SELECT id FROM r11_intakes').length, 0, `${label} must not persist an intake`)
    assert.equal(dataRows(w.store, 'SELECT project FROM r11_state WHERE project=?', [w.scope.projectId])[0]?.revision ?? 0, read.revision, `${label} must not bump revision`)
  }
  // (1) admissionFile absolute path outside intakeRoot.
  const m1 = structuredClone(baseManifest)
  m1.sources[0].pools[0].admissionFile = secretAdmission
  await attempt('absolute admissionFile', m1)
  // (2) admissionFile relative escape.
  const m2 = structuredClone(baseManifest)
  m2.sources[0].pools[0].admissionFile = '../outside-admission.json'
  await attempt('relative admissionFile', m2)
  // (3) in-pool admission JSON whose fit_file is an absolute path outside intakeRoot.
  mkdirSync(join(intakeRoot, 'pool-abs'), {recursive: true})
  writeFileSync(join(intakeRoot, 'pool-abs', 'review.md'), reviewText, 'utf8')
  writeFileSync(join(intakeRoot, 'pool-abs', 'admission.json'), JSON.stringify(admissionFor(secretFit, fitText)), 'utf8')
  const m3 = structuredClone(baseManifest)
  m3.sources[0].pools[0].dir = 'pool-abs'
  await attempt('admission fit_file absolute escape', m3)
  // (4) in-pool admission JSON whose fit_file uses ../ to escape the pool/intakeRoot.
  mkdirSync(join(intakeRoot, 'pool-rel'), {recursive: true})
  writeFileSync(join(intakeRoot, 'pool-rel', 'review.md'), reviewText, 'utf8')
  writeFileSync(join(intakeRoot, 'pool-rel', 'admission.json'), JSON.stringify(admissionFor('../outside-fit.jsonl', fitText)), 'utf8')
  const m4 = structuredClone(baseManifest)
  m4.sources[0].pools[0].dir = 'pool-rel'
  await attempt('admission fit_file relative escape', m4)
  // (5) projectDir escape.
  const m5 = structuredClone(baseManifest)
  m5.sources[0].projectDir = '../secret'
  await attempt('projectDir escape', m5)
  // (6) symlink admissionFile pointing outside intakeRoot (skipped where symlink creation is unavailable).
  let symlinkOk = true
  try { symlinkSync(secretAdmission, join(intakeRoot, 'pool', 'linked-admission.json')) } catch { symlinkOk = false }
  if (symlinkOk) {
    const m6 = structuredClone(baseManifest)
    m6.sources[0].pools[0].admissionFile = 'linked-admission.json'
    await attempt('symlinked admissionFile', m6)
  }
  // (7) The legitimate in-root pool dir admission still authorizes training with only in-root artifacts.
  const validAdmission = JSON.stringify(admissionFor('fit.jsonl', fitText))
  writeFileSync(join(intakeRoot, 'pool', 'admission.json'), validAdmission, 'utf8')
  const importedReply = await w.r11.post(w.scope, {action: 'intake', revision: read.revision, manifest: baseManifest})
  assert.equal(importedReply.status, 200, JSON.stringify(importedReply.body))
  const imported = importedReply.body
  assert.equal(imported.trainingAuthorized, true, JSON.stringify(imported))
  assert.equal(parseSourceLock(imported.sourceLock).ok, true)
  assert.equal(dataRows(w.store, 'SELECT id FROM r11_intakes').length, 1)
  const serialized = JSON.stringify(imported)
  assert.equal(serialized.includes(fitRow.source), false, 'raw corpus must not be returned')
  assert.equal(serialized.includes(fitRow.target), false, 'raw corpus must not be returned')
  assert.ok(imported.sourceLock.artifacts.length >= 1)
  assert.equal(imported.sourceLock.artifacts.every(pin => pin.id.startsWith('synthetic-finetune:')), true)
  assert.equal(imported.sourceLock.artifacts.some(pin => pin.sha === sha(Buffer.from(secretAdmission))), false)
  assert.equal(serialized.includes('secret-fit'), false, 'outside files must not be referenced by the SourceLock')
  const repeat = ok(await w.r11.post(w.scope, {action: 'intake', revision: imported.revision, manifest: baseManifest}))
  assert.equal(repeat.idempotent, true)
  assert.equal(repeat.runId, imported.runId)
  assert.equal(repeat.revision, imported.revision)
})
