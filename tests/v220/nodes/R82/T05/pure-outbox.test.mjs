import test from 'node:test'
import assert from 'node:assert/strict'

import {
  buildGeminiLaunchText, scanSensitiveFields, redactOutboundText, buildAttachmentPlan,
  buildReplyLinkDecision, buildStoredZip,
} from '../../../../../packages/tally-engineering-business/src/continuity/outbox-context.ts'
import {sha40, sha256, readStoredZipEntries} from './helpers.mjs'

const COMMIT = sha40('t05-pure-commit'), TREE = sha40('t05-pure-tree')

test('pure: L2 section 5 launch text template with unique title, baseline commit, replyPath and handoffId', () => {
  const replyPath = 'AgentExchange/p/v/inbox/gemini/pkg-123-reply/'
  const s = buildGeminiLaunchText({
    title: '导出核对任务 · pkg-123', goal: '完成导出测试修复\n第二行标题注入',
    commit: COMMIT, replyPath, handoffId: 'ho-abc', locale: 'zh-CN',
  })
  const expected = `请从 Drive 打开《导出核对任务 · pkg-123》或我附加的 START-HERE.md，按 prompt.md 完成 完成导出测试修复 第二行标题注入。基线 ${COMMIT}。无法打开私有仓库时请列出缺少的材料。请把结果和未完成项放在 ${replyPath}，注明 ho-abc。若无法写入，直接返回可保存的正文及文件清单。`
  assert.equal(s, expected)

  const en = buildGeminiLaunchText({title: 'Pkg pkg-1', goal: 'verify export', commit: COMMIT, replyPath, handoffId: 'ho-1', locale: 'en'})
  assert.ok(en.includes('START-HERE.md') && en.includes('prompt.md') && en.includes(COMMIT) && en.includes(replyPath) && en.includes('ho-1'))
  assert.ok(!/[\r\n]/.test(en))

  // Secrets in goal/title are redacted, never copied into launch text.
  const sec = buildGeminiLaunchText({title: 't token=topsecret99', goal: 'g', commit: COMMIT, replyPath, handoffId: 'ho-1'})
  assert.ok(!sec.includes('topsecret99'))
})

test('pure: sensitive field scan blocks credential classes without echoing secrets and counts path/link hints', () => {
  const secret = 'ghp_1234567890abcdef'
  const pem = '-----BEGIN PRIVATE KEY-----\\nMIIEvgIBADANBg\\n-----END PRIVATE KEY-----'
  const r = scanSensitiveFields([
    {label: 'note', text: '参考链接 https://example.test/doc，可执行 curl 下载'},
    {label: 'att-1', text: 'token = value ghp_1234567890abcdef and password=abc123456'},
    {label: 'att-2', text: 'key: ' + pem + ' path C:\\Users\\alice\\secret.txt'},
  ])
  assert.equal(r.checked, true)
  assert.equal(r.blocked, true)
  assert.ok(r.secretFindingCount >= 2)
  assert.ok(r.pathFindingCount >= 1)
  assert.equal(r.linkOrCommandWarning, true)
  assert.ok(typeof r.summary === 'string' && r.summary.length > 0)
  assert.ok(!JSON.stringify(r).includes(secret))
  assert.ok(!JSON.stringify(r).includes('abc123456'))
  assert.ok(!JSON.stringify(r).includes('MIIEvgIBADANBg'))
  assert.ok(!JSON.stringify(r).includes('alice'))

  const clean = scanSensitiveFields([{label: 'note', text: '普通说明，无凭据；链接 https://example.test 仅作提示'}])
  assert.equal(clean.blocked, false)
  assert.equal(clean.secretFindingCount, 0)
  assert.equal(clean.linkOrCommandWarning, true)

  const red = redactOutboundText('路径 C:\\Users\\bob\\doc.txt 与 token=supersecret123 已完成', 4096)
  assert.ok(!red.text.includes('supersecret123') && !red.text.includes('bob'))
  assert.ok(red.redactions >= 1)
})

test('pure: attachment plan keeps explicit text selections, lists metadata-only for binary/oversize/secret and flags collisions', () => {
  const cands = [
    {attachmentId: 'a1', name: '说明 文档.md', content: '# 文档\n正文内容\n', isText: true, bytes: 24, sha256: sha256('doc')},
    {attachmentId: 'a2', name: 'image.png', isText: false, bytes: 500, sha256: sha256('png')},
    {attachmentId: 'a3', name: 'big.txt', isText: true, content: 'x'.repeat(5000), bytes: 5000, sha256: sha256('big')},
    {attachmentId: 'a4', name: 'secret.txt', isText: true, content: 'api key ghp_1234567890abcdef', bytes: 24, sha256: sha256('sec')},
  ]
  const plan = buildAttachmentPlan({candidates: cands, maxArtifactBytes: 1000, maxTotalBytes: 10000, maxFiles: 10})
  assert.deepEqual(plan.included.map(x => x.attachmentId), ['a1'])
  assert.equal(plan.included[0].kind, 'text')
  assert.ok(plan.included[0].path.startsWith('references/'))
  const reasons = Object.fromEntries(plan.excluded.map(x => [x.attachmentId, x.reason]))
  assert.equal(reasons.a2, 'BINARY_ATTACHMENT_SUMMARY_ONLY')
  assert.equal(reasons.a3, 'LIMIT_METADATA_ONLY')
  assert.equal(reasons.a4, 'SENSITIVE_SECRET_BLOCKED')
  assert.equal(plan.sensitive.blocked, true, 'secret attachment marks sensitive check blocked for send')
  assert.ok(!JSON.stringify(plan).includes('ghp_1234567890abcdef'))
  assert.deepEqual(plan.conflicts, [])

  const dup = buildAttachmentPlan({candidates: [cands[0], {...cands[0]}], maxArtifactBytes: 1000, maxTotalBytes: 10000, maxFiles: 10})
  assert.ok(dup.conflicts.length > 0)
})

test('pure: reply association decision handles replyTo, manual target, missing ID, stale baseline, partial package and loose', () => {
  const targets = [
    {operationId: 'op-1', handoffId: 'ho-1', packageId: 'pkg-1', commitSha: COMMIT, taskKey: {projectId: 'p', versionId: 'v', phase: 'implementation', taskId: 'T1'}},
    {operationId: 'op-2', handoffId: 'ho-2', packageId: 'pkg-2', commitSha: TREE, taskKey: {projectId: 'p', versionId: 'v', phase: 'implementation', taskId: 'T2'}},
  ]

  // Missing replyTo and no manual selection -> NEEDS_MANUAL_LINK with safe candidates, not linked.
  const miss = buildReplyLinkDecision({
    reply: {kind: 'loose', packageId: null, replyTo: null, replySourceCommit: null, complete: false, verified: false, readyPresent: false, partial: true, gaps: []},
    candidates: targets, requested: {},
  })
  assert.equal(miss.ok, true)
  assert.equal(miss.linked, false)
  assert.equal(miss.state, 'NEEDS_MANUAL_LINK')
  assert.ok(String(miss.reason).includes('MISSING_REPLY'))

  // replyTo points to packageId/ho-1 -> auto linked round candidate.
  const auto = buildReplyLinkDecision({
    reply: {kind: 'package', packageId: 'pkg-reply-1', replyTo: 'ho-1', replySourceCommit: COMMIT, complete: true, verified: true, readyPresent: true, readyMatched: true, partial: false, gaps: []},
    candidates: targets, requested: {},
  })
  assert.equal(auto.linked, true)
  assert.equal(auto.target.operationId, 'op-1')
  assert.equal(auto.quality, 'COMPLETE_VERIFIED')
  assert.equal(auto.baselineStatus, 'CURRENT')
  assert.equal(auto.staleBaseline, false)

  // Old baseline reply -> linked but flagged staleBaseline with STALE_REPLY_BASELINE gap and unverified trust.
  const stale = buildReplyLinkDecision({
    reply: {kind: 'package', packageId: 'pkg-reply-2', replyTo: 'pkg-1', replySourceCommit: TREE, complete: true, verified: true, readyPresent: true, readyMatched: true, partial: false, gaps: []},
    candidates: targets, requested: {},
  })
  assert.equal(stale.linked, true)
  assert.equal(stale.baselineStatus, 'STALE')
  assert.equal(stale.staleBaseline, true)
  assert.ok(stale.gaps.includes('STALE_REPLY_BASELINE'))
  assert.equal(stale.trust, 'unverified')

  // Package missing READY -> PARTIAL package quality, never demoted to loose.
  const noReady = buildReplyLinkDecision({
    reply: {kind: 'package', packageId: 'pkg-reply-3', replyTo: null, replySourceCommit: COMMIT, complete: false, verified: false, readyPresent: false, readyMatched: null, partial: true, gaps: ['MISSING_READY_PARTIAL']},
    candidates: targets, requested: {handoffId: 'ho-1'},
  })
  assert.equal(noReady.linked, true)
  assert.equal(noReady.quality, 'PARTIAL')
  assert.equal(noReady.loose, false)
  assert.equal(noReady.demotedToLoose, false)
  assert.equal(noReady.gaps.includes('MISSING_READY_PARTIAL'), true)

  // Explicit replyTo conflicts with manual target -> 409 conflict result.
  const conflict = buildReplyLinkDecision({
    reply: {kind: 'loose', replyTo: null, complete: false, verified: false, readyPresent: false, partial: true, gaps: []},
    candidates: targets, requested: {handoffId: 'ho-1', replyTo: 'ho-2'},
  })
  assert.equal(conflict.ok, false)
  assert.equal(conflict.status, 409)

  // replyTo pointing to nonexistent handoff -> 404 result, never silently picks another.
  const unknown = buildReplyLinkDecision({
    reply: {kind: 'loose', replyTo: 'ho-does-not-exist', complete: false, verified: false, readyPresent: false, partial: true, gaps: []},
    candidates: targets, requested: {},
  })
  assert.equal(unknown.ok, false)
  assert.equal(unknown.status, 404)
})

test('pure: buildStoredZip emits valid deterministic UTF-8 STORED zip entries with exact bytes', () => {
  const files = [
    {path: 'START-HERE.md', content: '# 开始\n'},
    {path: 'references/说明.txt', content: '中文内容 abc\n'},
    {path: 'empty.txt', content: ''},
  ]
  const z1 = buildStoredZip(files)
  const z2 = buildStoredZip(files)
  assert.deepEqual(Buffer.from(z1), Buffer.from(z2), 'zip build is deterministic')
  const entries = readStoredZipEntries(Buffer.from(z1))
  assert.equal(entries.length, 3)
  for (let i = 0; i < files.length; i++) {
    assert.equal(entries[i].name, files[i].path)
    assert.equal(entries[i].data.toString('utf8'), files[i].content)
  }
})
