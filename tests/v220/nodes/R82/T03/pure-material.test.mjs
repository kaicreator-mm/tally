import test from 'node:test'
import assert from 'node:assert/strict'

import {
  MATERIAL_CATEGORIES,
  parseMaterialPreviewRequest,
  parseMaterialClassifyRequest,
  parseMaterialConfirmRequest,
  detectMaterialCategory,
  summarizeMaterialEvidence,
  previewDataset,
  previewCodeDiff,
  previewSourceFile,
  buildMaterialConfirmDecision,
} from '../../../../../packages/tally-engineering-business/src/continuity/material-intake.ts'
import {inspectZipBytes} from '../../../../../packages/tally-engineering-business/src/continuity/zip-intake.ts'
import {makeZipBuffer} from './zip-fixture.mjs'

const scope = {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main'}

test('material DTO parsers enforce staging references, explicit categories and no spoofed verifier/path fields', () => {
  const p = parseMaterialPreviewRequest({...scope, stagingId: 'stg_abc'})
  assert.equal(p.ok, true, JSON.stringify(p))
  assert.equal(parseMaterialPreviewRequest({...scope, stagingId: 'stg_abc', category: 'data'}).ok, true)
  for (const bad of [
    {...scope}, {...scope, stagingId: ''}, {...scope, stagingId: 's1', path: '/abs/x'},
    {...scope, stagingId: 's1', localPath: 'C:\\x'}, {...scope, stagingId: 's1', command: 'unzip x'},
    {...scope, stagingId: 's1', actor: 'spoof'}, {...scope, stagingId: 's1', verifier: 'me'},
    {...scope, stagingId: 's1', status: 'VERIFIED'}, {...scope, stagingId: 's1', execute: true},
    {...scope, stagingId: 's1', category: 'weird-category'}, {...scope, stagingId: 's1', applyToWorktree: true},
  ]) assert.equal(parseMaterialPreviewRequest(bad).ok, false, JSON.stringify(bad))

  const c = parseMaterialClassifyRequest({...scope, stagingId: 'stg_abc', category: 'document', reason: '人工归类', expectedRevision: 0})
  assert.equal(c.ok, true, JSON.stringify(c))
  assert.equal(parseMaterialClassifyRequest({...scope, stagingId: 'stg_abc', category: 'nope'}).ok, false)

  const cf = parseMaterialConfirmRequest({...scope, previewId: 'pv-1', sourceDigest: 'a'.repeat(64), expectedRevision: 0, requestId: 'req-1', decisions: []})
  assert.equal(cf.ok, true, JSON.stringify(cf))
  for (const bad of [
    {...scope, previewId: 'pv-1', sourceDigest: 'bad', expectedRevision: 0, requestId: 'r'},
    {...scope, previewId: 'pv-1', sourceDigest: 'a'.repeat(64), expectedRevision: -1, requestId: 'r'},
    {...scope, previewId: 'pv-1', sourceDigest: 'a'.repeat(64), expectedRevision: 0, requestId: 'r', verifier: 'me'},
    {...scope, previewId: 'pv-1', sourceDigest: 'a'.repeat(64), expectedRevision: 0, requestId: 'r', status: 'DONE'},
    {...scope, previewId: 'pv-1', sourceDigest: 'a'.repeat(64), expectedRevision: 0, requestId: 'r', decisions: 'INCLUDE'},
    {...scope, previewId: 'pv-1', sourceDigest: 'a'.repeat(64), expectedRevision: 0, requestId: 'r', applyToWorktree: true},
  ]) assert.equal(parseMaterialConfirmRequest(bad).ok, false, JSON.stringify(bad))
  assert.ok(MATERIAL_CATEGORIES.includes('unknown') && MATERIAL_CATEGORIES.includes('binary'))
})

test('category detection covers text/document/prompt/data/code/zip/report/binary/unknown and honors manual override', () => {
  assert.equal(detectMaterialCategory({text: '普通中文说明：记录本次调整背景。'}).category, 'text')
  assert.equal(detectMaterialCategory({fileName: '设计.md', text: '# 设计'}).category, 'document')
  assert.equal(detectMaterialCategory({fileName: '校对.prompt', text: '你是审校助手'}).category, 'prompt')
  assert.equal(detectMaterialCategory({fileName: 'a.csv', text: 'id,v\n1,2'}).dataFormat, 'csv')
  assert.equal(detectMaterialCategory({fileName: 'a.jsonl', text: '{"a":1}'}).dataFormat, 'jsonl')
  assert.equal(detectMaterialCategory({fileName: 'a.json', text: '{"a":1}'}).dataFormat, 'json')
  const d = detectMaterialCategory({fileName: 'fix.diff', text: '--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-a\n+b\n'})
  assert.equal(d.category, 'code'); assert.equal(d.codeFormat, 'diff')
  const s = detectMaterialCategory({fileName: 'x.ts', text: 'export const x = 1\n'})
  assert.equal(s.category, 'code'); assert.equal(s.codeFormat, 'source')
  const z = detectMaterialCategory({fileName: 'a.zip', bytes: makeZipBuffer([{name: 'a.txt', data: 'a'}])})
  assert.equal(z.category, 'code'); assert.equal(z.codeFormat, 'zip')
  const b = detectMaterialCategory({fileName: 'img.bin', bytes: Buffer.from([0, 255, 254, 0, 1, 2])})
  assert.equal(b.category, 'binary')
  assert.equal(detectMaterialCategory({fileName: 'blob.weirdext', text: '%%% 未识别材料 ::: 123'}).category, 'unknown')
  assert.equal(detectMaterialCategory({fileName: 'blob.weirdext', text: '%%% x', manualCategory: 'prompt'}).category, 'prompt')
})

test('evidence priority reuses D02C zero-failure, negation and real-failure precedence', () => {
  const plain = summarizeMaterialEvidence('普通中文说明，记录材料背景。')
  assert.notEqual(plain.evidenceClass, 'explicit-failure')
  assert.equal(plain.realFailureCount, 0)

  const zero = summarizeMaterialEvidence('列表已完成，171/171，0 失败')
  assert.equal(zero.evidenceClass, 'completion-claim')
  assert.equal(zero.realFailureCount, 0)
  assert.equal(zero.verifierProof, false)

  for (const neg of ['这不是失败', '该现象并非失败']) {
    const n = summarizeMaterialEvidence(neg)
    assert.notEqual(n.evidenceClass, 'explicit-failure')
    assert.equal(n.realFailureCount, 0)
  }

  const mixed = summarizeMaterialEvidence('列表已完成，171/171，0 失败；导出测试失败')
  assert.equal(mixed.evidenceClass, 'explicit-failure')
  assert.ok(mixed.realFailureCount >= 1)
  assert.equal(mixed.priorityIssues[0].kind, 'real-failure')
  assert.ok(mixed.priorityIssues[0].text.includes('导出测试失败'))
  assert.ok(!mixed.priorityIssues[0].text.includes('0 失败'), '0-failure claim must not occupy first failure item')
  assert.ok(mixed.topIssue && mixed.topIssue.text.includes('导出测试失败'))
  assert.equal(mixed.pendingVerification, true)
})

test('CSV, JSON and JSONL previews show schema/nulls/duplicates/samples and exact JSONL physical bad-line numbers', () => {
  const csv = previewDataset({format: 'csv', text: 'id,name,score\n1,甲,90\n2,乙,\n1,甲,90\n'})
  assert.equal(csv.rowCount, 3)
  assert.equal(csv.duplicateCount, 1)
  assert.equal(csv.nullCounts.score, 1)
  assert.equal(csv.schema.length, 3)
  assert.ok(Array.isArray(csv.sample) && csv.sample.length >= 1)
  assert.equal(csv.trainable, false)
  assert.equal(csv.claimsFullValidation, false)
  assert.equal(csv.executed, false)
  assert.ok(csv.sampleRange && typeof csv.sampleRange.linesRead === 'number')

  const js = previewDataset({format: 'json', text: JSON.stringify([{id: 1, v: null}, {id: 2, v: 'x'}])})
  assert.equal(js.rowCount, 2)
  assert.equal(js.nullCounts.v, 1)

  const lines = ['{"id":1}', '', '{"id":1}', '{broken', '{"id":2}', '[bad']
  const jl = previewDataset({format: 'jsonl', text: lines.join('\n')})
  assert.deepEqual(jl.parseErrors.map(e => e.line), [4, 6], 'JSONL bad lines must report exact 1-based physical line numbers')
  assert.equal(jl.rowCount, 3, 'three valid JSONL rows (lines 1, 3, 5)')
  assert.equal(jl.duplicateCount, 1)
  assert.equal(jl.fullValidationClaimed, false)
  assert.equal(jl.trainable, false)
  assert.ok(jl.parseErrors.every(e => typeof e.message === 'string' && e.message.length > 0))
})

test('unified diff and source static previews give baseline, file diffs, conflicts and non-executed test suggestions', () => {
  const diff = [
    'diff --git a/src/a.ts b/src/a.ts',
    'index 1111111..2222222 100644',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -1,2 +1,2 @@',
    ' const a = 1',
    '-export const b = 2',
    '+export const b = 3',
    'diff --git a/scripts/deploy.sh b/scripts/deploy.sh',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/scripts/deploy.sh',
    '@@ -0,0 +1,1 @@',
    '+echo deploy',
  ].join('\n')
  const baseContent = 'const a = 1\nexport const b = 2\n'
  const ok = previewCodeDiff({text: diff, baselineFiles: {'src/a.ts': baseContent}})
  assert.equal(ok.files.length, 2)
  assert.equal(ok.baselineMatch, true)
  assert.equal(ok.conflicts.length, 0)
  assert.ok(ok.additions >= 2 && ok.deletions >= 1)
  assert.ok(ok.testSuggestions.length > 0)
  assert.ok(ok.sensitivePaths.some(p => p.includes('scripts/deploy.sh')))
  assert.equal(ok.executed, false)
  assert.equal(ok.appliedToWorktree, false)

  const bad = previewCodeDiff({text: diff, baselineFiles: {'src/a.ts': 'const a = 999\nexport const other = 42\n'}})
  assert.equal(bad.baselineMatch, false)
  assert.equal(bad.appliesCleanly, false)
  assert.ok(bad.conflicts.length >= 1, 'baseline mismatch must produce explicit conflict entries')
  assert.ok(JSON.stringify(bad.conflicts).length < 20000)

  const noBase = previewCodeDiff({text: diff, baselineFiles: null})
  assert.equal(noBase.baselineMatch, null)
  assert.ok(noBase.gaps.includes('PATCH_BASELINE_UNVERIFIED'))

  const src = previewSourceFile({fileName: 'src/new.ts', text: 'export const v = 2\n', baselineText: 'export const v = 1\n'})
  assert.equal(src.codeFormat, 'source')
  assert.equal(src.files[0].changeStatus, 'modified')
  assert.ok(src.testSuggestions.length > 0 && src.executed === false)

  const dec = buildMaterialConfirmDecision({sourceId: 'src-1', action: 'CLASSIFY', title: '新标题', notes: '补充说明'})
  assert.equal(dec.action, 'CLASSIFY')
  assert.ok(String(dec.reason).includes('新标题'))
})

test('ZIP inspection safely reads valid entries in memory and falls back on traversal, symlinks, limits and corrupt archives without executing scripts', () => {
  const valid = makeZipBuffer([
    {name: 'docs/a.txt', data: 'hello'},
    {name: '中文 目录/样本.txt', data: '中文内容'},
  ])
  const ok = inspectZipBytes(valid)
  assert.equal(ok.archiveSafe, true)
  assert.equal(ok.expanded, true)
  assert.equal(ok.mode, 'files')
  assert.equal(ok.files.length, 2)
  assert.ok(ok.compressedBytes === valid.byteLength && ok.totalUncompressedBytes > 0)
  assert.equal(ok.executed, false)
  assert.equal(ok.appliedToWorktree, false)

  const evil = makeZipBuffer([
    {name: '../outside.txt', data: 'escape'},
    {name: '/abs/evil.txt', data: 'abs'},
    {name: 'link.txt', data: 'link', mode: 0o120777},
    {name: 'safe.txt', data: 'safe'},
  ])
  const bad = inspectZipBytes(evil)
  assert.equal(bad.archiveSafe, false)
  assert.equal(bad.expanded, false)
  assert.equal(bad.files.length, 0, 'unsafe archive must not return extracted file entries')
  assert.ok(bad.unsafeEntryNames.some(n => n.includes('..')))

  const scriptZip = makeZipBuffer([
    {name: 'package.json', data: JSON.stringify({scripts: {postinstall: 'node marker.js'}})},
  ])
  const sz = inspectZipBytes(scriptZip)
  assert.ok(sz.scriptsDetected.some(s => String(s).includes('postinstall')))
  assert.equal(sz.scriptsExecuted, 0)
  assert.equal(sz.executed, false)

  const bombHeader = inspectZipBytes(valid, {maxUncompressedBytes: 3})
  assert.equal(bombHeader.expanded, false)
  assert.equal(bombHeader.mode, 'attachment')
  assert.match(String(bombHeader.reason), /LIMIT|UNCOMPRESSED/)

  const corrupt = inspectZipBytes(Buffer.from('PK\x03\x04corrupt-not-a-zip', 'binary'))
  assert.equal(corrupt.expanded, false)
  assert.equal(corrupt.mode, 'attachment')
})
