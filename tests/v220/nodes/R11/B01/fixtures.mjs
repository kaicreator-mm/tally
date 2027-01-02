import {createHash} from 'node:crypto'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'

export const sha256 = value => createHash('sha256').update(value).digest('hex')

export const ZH = [
  '今天我们在菜市场买新鲜的蔬菜和水果',
  '明天早上八点乘坐火车前往曼德勒市',
  '医生提醒病人按时服药并且注意休息',
  '书店位于十字路口东北方向拐角处旁边',
  '邮局工作人员帮助旅客填写国际包裹单',
  '学校图书馆周末延长开放到晚上十点整',
]

export const MY = [
  'မင်္ဂလာပါ ဒီနေ့ ဈေးမှာ အသီးအနှံစားစရာတွေ ဝယ်ပါမယ်',
  'မနက်ဖြန် နံနက် ရှစ်နာရီ ကားဖြင့် မန္တလေးမြို့သို့ ခရီးသွားမည်',
  'ဆရာဝန်က ဆေးဝါးကို အချိန်မီ မှန်မှန်သောက်ဖို့ သတိပေးပါတယ်',
  'စာအုပ်ဆိုင်သည် လမ်းဆုံး အရှေ့မြောက် ထောင့်တွင် တည်ရှိသည်',
  'ပို့ဆောင်ရေးဝန်ထမ်းက နိုင်ငံတကာ ကုန်ပို့စာအိတ်ကို လူကြီးမင်းများ ဖြည့်သွင်းပေးသည်',
  'ကျောင်းစာကြည့်တိုက်ကို သီတင်းပတ်ချဲ့ထွင် နေ့လည် ဆယ်နာရီအထိ ဖွင့်ထားသည်',
]

export const EN = [
  'We buy fresh fruit and vegetables at the market this morning.',
  'Tomorrow at eight we take a coach to the city of Mandalay.',
  'The doctor advises taking medicine on schedule and resting well.',
  'The bookshop stands beside the northeast corner of the crossing.',
  'Postal clerks help travelers fill out international parcel forms.',
  'The school library stays open until ten in the evening on weekends.',
]

export function tempDir(t, prefix = 'r11-b01-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  return dir
}

export function writeJsonl(path, rows) {
  mkdirSync(dirname(path), {recursive: true})
  const text = rows.map(r => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : '')
  writeFileSync(path, text, 'utf8')
  return {sha256: sha256(text), bytes: Buffer.byteLength(text), rows: rows.length}
}

export function writeText(path, text) {
  mkdirSync(dirname(path), {recursive: true})
  writeFileSync(path, text, 'utf8')
  return {sha256: sha256(text), bytes: Buffer.byteLength(text)}
}

export function fitRow(i, overrides = {}) {
  return {
    id: `fit-${i}`,
    group: `fam-fit-${i}`,
    role: 'FIT',
    direction: i % 2 === 0 ? 'zh-my' : 'my-zh',
    source: i % 2 === 0 ? ZH[i % ZH.length] : MY[i % MY.length],
    target: i % 2 === 0 ? MY[i % MY.length] : ZH[i % ZH.length],
    origin: 'local-fixture',
    training_admitted: true,
    ...overrides,
  }
}

// Real MT-Corpus local-admission trainer pool layout:
// admission.json + fit.jsonl + review.md with six admission flags and trainer digests.
export function writeTrainerPool(dir, rows, overrides = {}) {
  mkdirSync(dir, {recursive: true})
  const fit = writeJsonl(join(dir, 'fit.jsonl'), rows)
  const review = writeText(join(dir, 'review.md'), overrides.reviewText ?? '# Local review receipt\nReviewed and admitted for local fit.\n')
  const admission = {
    schema: 'mt-corpus-local-admission-v1.1',
    pool: overrides.pool ?? 'train_fixture',
    admission_id: overrides.admissionId ?? 'SYNTHETIC_LOCAL_ADMISSION_FOR_TESTS',
    fit_file: 'fit.jsonl',
    sha256: fit.sha256,
    review_sha256: review.sha256,
    fit_rows: rows.length,
    directions: rows.reduce((acc, r) => ({...acc, [r.direction]: (acc[r.direction] ?? 0) + 1}), {}),
    training_admitted: true,
    external_accepted: true,
    historical_checked: true,
    dev_disjoint: true,
    test_fingerprints_disjoint: true,
    family_disjoint: true,
    trainer_directions_supported: true,
    ...(overrides.admission ?? {}),
  }
  writeFileSync(join(dir, 'admission.json'), JSON.stringify(admission, null, 2) + '\n', 'utf8')
  return admission
}

// Baseline bundle with clean FIT (zh-my + my-zh), DEV, RETENTION and a SEALED_TEST pool
// whose file path intentionally does NOT exist: opening it would throw and fail the test.
export function cleanBundle(dir, overrides = {}) {
  const review = writeText(join(dir, 'review.md'), '# Review\nAccepted local review evidence.\n')
  const fitRows = [
    fitRow(0, {direction: 'zh-my', source: ZH[0], target: MY[0]}),
    fitRow(1, {direction: 'my-zh', source: MY[1], target: ZH[1]}),
    fitRow(2, {direction: 'zh-my', source: ZH[2], target: MY[2]}),
    fitRow(3, {direction: 'my-zh', source: MY[3], target: ZH[3]}),
  ]
  const devRows = [
    {id: 'dev-1', group: 'fam-dev-1', role: 'DEV_SELECTION', direction: 'zh-my', source: ZH[4], target: MY[4], origin: 'local-fixture'},
  ]
  const retRows = [
    {id: 'ret-1', group: 'fam-ret-1', role: 'RETENTION', direction: 'my-zh', source: MY[5], target: ZH[5], origin: 'local-fixture'},
  ]
  const fitFile = writeJsonl(join(dir, 'fit.jsonl'), fitRows)
  const devFile = writeJsonl(join(dir, 'dev.jsonl'), devRows)
  const retFile = writeJsonl(join(dir, 'retention.jsonl'), retRows)
  const manifest = {
    schema: 'tally-r11-intake-v1',
    project: 'r11-b01-fixture-project',
    version: 'v1',
    licenseScope: 'local-research-only',
    sources: [
      {
        id: 'synthetic-finetune',
        kind: 'finetune-project',
        admitted: true,
        reviewFile: 'review.md',
        pools: [
          {name: 'fit', role: 'FIT', file: 'fit.jsonl', sha256: fitFile.sha256},
          {name: 'dev', role: 'DEV', file: 'dev.jsonl', sha256: devFile.sha256},
          {name: 'retention', role: 'RETENTION', file: 'retention.jsonl', sha256: retFile.sha256},
          {
            name: 'sealed-test',
            role: 'SEALED_TEST',
            file: 'sealed-must-never-be-opened.jsonl',
            sha256: 'a'.repeat(64),
            declaredRows: 128,
            families: ['fam-sealed-only-1', 'fam-sealed-only-2'],
          },
        ],
      },
    ],
    ...overrides,
  }
  return {manifest, fitRows, devRows, retRows, reviewSha256: review.sha256, files: {fit: fitFile, dev: devFile, retention: retFile}}
}

export const reasonCodes = finding => new Set(finding?.reasons ?? [])
export const hasFinding = (result, {pool, id, reason}) =>
  result.findings.some(f => (pool === undefined || f.pool === pool) && (id === undefined || f.id === id) && (!reason || (f.reasons ?? []).includes(reason)))
