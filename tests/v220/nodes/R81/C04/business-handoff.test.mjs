import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {
  HANDOFF_RETURN_FORMAT, HANDOFF_GAP_CODES,
  normalizeHandoffLang, containsHandoffSecret, redactHandoffText, handoffPlanDigest,
  normalizeHandoffWriteSet, buildHandoff, tryBuildHandoff, buildReceiptTemplate,
  buildHandoffPackage, renderHandoffPackageFromContext, renderHandoffPrompt,
  buildHandoffReturnInstructions, buildHandoffContextMarkdown,
} from '../../../../../packages/tally-engineering-business/src/continuity/handoff.ts'
import {
  parseHandoff, parseReceipt, receiptDisposition,
} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  H1, H2, PLAN, TASK_KEY, OTHER_TASK_KEY, FOREIGN_TASK_KEY, DEP_KEY, SCOPE,
  PUBLIC_REF, ALLOWED_SECOND_REF, DENIED_REF, PRIVATE_REF, CROSS_PROJECT_REF,
  makeRef, makeEvidence, baseInput,
} from './fixtures.mjs'

const HANDOFF_KEYS = [
  'schemaVersion', 'handoffId', 'scope', 'taskKey', 'baseSha', 'planDigest', 'goal',
  'writeSet', 'acceptance', 'sourceRefs', 'previousAttempts', 'gaps', 'returnFormat',
].sort()

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const v of Object.values(value)) deepFreeze(v)
    Object.freeze(value)
  }
  return value
}

test('zh normal handoff matches exact C01 Handoff contract and emits concise Markdown + JSON package', () => {
  const input = deepFreeze(baseInput())
  const handoff = buildHandoff(input)
  const parsed = parseHandoff(handoff)
  assert.equal(parsed.ok, true, JSON.stringify(parsed))
  assert.deepEqual(Object.keys(handoff).sort(), HANDOFF_KEYS)
  assert.equal(handoff.schemaVersion, 1)
  assert.equal(handoff.handoffId, 'ho-c04-fixture-001')
  assert.equal(handoff.baseSha, H1)
  assert.equal(handoff.planDigest, PLAN)
  assert.equal(handoff.returnFormat, HANDOFF_RETURN_FORMAT)
  assert.equal(handoff.returnFormat, 'receipt-v1')
  assert.match(handoff.goal, /交接包/)
  assert.deepEqual(handoff.writeSet, [...new Set(handoff.writeSet)])
  assert.deepEqual([...handoff.writeSet].sort(), handoff.writeSet, 'writeSet canonically sorted and deduped')
  assert.ok(handoff.writeSet.includes('packages/tally-engineering-business/src/continuity/handoff.ts'))
  assert.ok(handoff.acceptance.length >= 3)
  assert.ok(handoff.acceptance.some(a => a.includes('verify:unit')))
  assert.ok(handoff.previousAttempts.includes('att-2'))
  assert.equal(handoff.scope.actor, undefined, 'pure business does not invent actor; Host injects it')

  const pkg = buildHandoffPackage(input)
  assert.equal(pkg.delivery.exported, true)
  assert.equal(pkg.delivery.sent, false)
  assert.equal(pkg.delivery.accepted, false)
  assert.equal(pkg.delivery.executed, false)
  assert.equal(pkg.delivery.dispatched, false)
  assert.ok(pkg.delivery.notice.includes('不代表已发送'))
  assert.ok(pkg.executePrompt.includes('handoffId') || pkg.executePrompt.includes(handoff.handoffId))
  assert.ok(pkg.executePrompt.includes(handoff.handoffId))
  assert.ok(pkg.executePrompt.includes(H1))
  assert.ok(pkg.executePrompt.includes('packages/tally-engineering-business/src/continuity/handoff.ts'))
  assert.ok(pkg.executePrompt.includes('C01'), 'prerequisite task id visible in prompt')
  assert.ok(pkg.executePrompt.includes('首次类型检查未通过'), 'failure experience included')
  assert.ok(pkg.executePrompt.includes('typecheck:business'), 'command identifier included')
  assert.ok(pkg.executePrompt.includes('receipt-v1'))
  assert.match(pkg.executePrompt, /无需安装 Tally|不需要安装 Tally|不依赖 Tally/)
  assert.match(pkg.executePrompt, /不代表已发送/)
  assert.ok(pkg.reviewPrompt.includes('复核'))
  assert.ok(pkg.reviewPrompt.includes('receipt-v1'))
  assert.notEqual(pkg.executePrompt, pkg.reviewPrompt, 'execute and review prompts are distinct')
  assert.equal(pkg.markdown, pkg.executePrompt, 'markdown follows mode (default execute)')
  assert.deepEqual(JSON.parse(pkg.json), handoff, 'package json is exact Handoff JSON (parseHandoff-clean)')

  // Claim vs receipt grading must be visibly distinct: prose claim never presented as independent receipt.
  assert.ok(pkg.executePrompt.includes('CLAIM'))
  assert.ok(pkg.executePrompt.includes('RECEIPT'))
  assert.match(pkg.executePrompt, /CLAIM[^\n]*声明|声明[^\n]*CLAIM/)

  // Receipt template is a valid incomplete Receipt with command identifiers pre-populated as NOT_RUN.
  const rt = parseReceipt(pkg.receiptTemplate)
  assert.equal(rt.ok, true, JSON.stringify(rt))
  assert.equal(rt.value.handoffId, handoff.handoffId)
  assert.equal(receiptDisposition(rt.value), 'PENDING_VERIFICATION')
  const checkIds = rt.value.checks.map(c => c.id)
  for (const expected of ['verify:unit', 'typecheck:business']) assert.ok(checkIds.includes(expected), `check ${expected} present`)
  assert.ok(rt.value.checks.every(c => c.result === 'NOT_RUN'))
  assert.ok(pkg.contextMarkdown.includes(handoff.handoffId) && pkg.contextMarkdown.includes('receipt-v1'))
})

test('en language produces English prompts, return instructions and delivery notice while preserving Chinese goal', () => {
  const input = baseInput({lang: 'en'})
  const pkg = buildHandoffPackage(input)
  assert.equal(pkg.lang, 'en')
  assert.match(pkg.executePrompt, /Goal/i)
  assert.match(pkg.executePrompt, /write set|Write set/i)
  assert.match(pkg.executePrompt, /Acceptance/i)
  assert.match(pkg.executePrompt, /without installing Tally/i)
  assert.match(pkg.executePrompt, /does not mean.*sent/i)
  assert.match(pkg.reviewPrompt, /review/i)
  assert.notEqual(pkg.reviewPrompt, pkg.executePrompt)
  assert.ok(pkg.executePrompt.includes('基于已知任务生成精简 Markdown'), 'UTF-8 Chinese task content survives en wrapper')
  assert.match(pkg.returnInstructions, /without installing Tally/i)
  assert.equal(pkg.delivery.notice, pkg.delivery.notice)
  assert.match(pkg.delivery.notice, /sent/i)
  assert.equal(pkg.baseline.status, 'CURRENT')
  assert.equal(pkg.baseline.warning, null)
})

test('determinism, canonicalization and render-context round-trip after reload are byte-identical', () => {
  const a = buildHandoffPackage(baseInput({writeSet: ['b.ts', 'a.ts', 'b.ts'], sourceRefs: [ALLOWED_SECOND_REF, PUBLIC_REF]}))
  const b = buildHandoffPackage(baseInput({writeSet: ['a.ts', 'b.ts'], sourceRefs: [PUBLIC_REF, ALLOWED_SECOND_REF]}))
  assert.deepEqual(a.handoff, b.handoff)
  assert.equal(a.executePrompt, b.executePrompt)
  assert.equal(a.contextMarkdown, b.contextMarkdown)

  // Simulate C06 persistence: only handoff JSON + renderContext JSON survive a serialization boundary.
  const stored = JSON.parse(JSON.stringify({handoff: a.handoff, renderContext: a.renderContext}))
  const restored = renderHandoffPackageFromContext(stored.handoff, stored.renderContext, 'execute')
  assert.equal(restored.executePrompt, a.executePrompt)
  assert.equal(restored.reviewPrompt, a.reviewPrompt)
  assert.equal(restored.contextMarkdown, a.contextMarkdown)
  assert.equal(restored.json, a.json)
  assert.deepEqual(JSON.parse(restored.json), a.handoff)

  // Rendering from Handoff alone (no extra context) also works and carries return instructions.
  const bare = renderHandoffPrompt(stored.handoff, 'review', {lang: 'en'})
  assert.ok(bare.includes(stored.handoff.handoffId))
  assert.match(bare, /without installing Tally/i)
  assert.equal(normalizeHandoffLang('zh'), 'zh-CN')
  assert.equal(normalizeHandoffLang('zh-CN'), 'zh-CN')
  assert.equal(normalizeHandoffLang('en'), 'en')
  assert.equal(normalizeHandoffLang('xx'), 'zh-CN')
})

test('secret credentials are redacted everywhere so C01 parseHandoff and parseReceipt never see a secret', () => {
  const secrets = [
    'ghp_1234567890abcdefghij',
    'github_pat_11ABCDEFGHIJ_abcdef1234567890',
    'sk-1234567890abcdefghijkl',
    'superSecretTokenValue98765',
    'hunter2PasswordValue',
    'bearerTokenValueABCDEFG',
    'PRIVATEKEYBODYLINE1234567890',
    'secretPassInUrl123',
  ]
  const poison = [
    `prefix ghp_1234567890abcdefghij suffix`,
    'github_pat_11ABCDEFGHIJ_abcdef1234567890',
    'key sk-1234567890abcdefghijkl here',
    'token=superSecretTokenValue98765',
    'password = "hunter2PasswordValue"',
    'Authorization: Bearer bearerTokenValueABCDEFG',
    '-----BEGIN RSA PRIVATE KEY-----\nPRIVATEKEYBODYLINE1234567890\n-----END RSA PRIVATE KEY-----',
    'see https://user:secretPassInUrl123@example.com/repo',
  ].join('\n')

  const input = baseInput({
    task: {...baseInput().task, goal: `实现交接。错误日志：${poison}`},
    failureExperience: [poison],
    evidence: [makeEvidence('ev-secret', {summary: `test failed: ${poison}`})],
  })
  const pkg = buildHandoffPackage(input)
  assert.equal(parseHandoff(pkg.handoff).ok, true, 'redacted Handoff passes C01 strict parser')
  const everything = [JSON.stringify(pkg.handoff), pkg.json, pkg.executePrompt, pkg.reviewPrompt, pkg.contextMarkdown, pkg.returnInstructions, JSON.stringify(pkg.receiptTemplate)].join('\n')
  for (const secret of secrets) assert.equal(everything.includes(secret), false, `secret leaked: ${secret}`)
  assert.equal(containsHandoffSecret(pkg.handoff.goal), false)
  assert.equal(containsHandoffSecret(pkg.executePrompt), false)
  assert.ok(everything.includes('[redacted]'))
})

test('private text, private items, raw log fields and user home paths are withheld or redacted', () => {
  const input = baseInput({
    task: {...baseInput().task, goal: '正常目标 <private>私密对话记录不应外泄</private> 结尾'},
    failureExperience: [
      {summary: 'FAILURE_ITEM_PRIVATE_MARKER_555 内部私有复盘', private: true},
      {summary: '正常经验但附原始日志', rawLog: 'RAWLOG_SECRET_LINE_998877 token=rawlogtoken123'},
      '<private>PRIVATE_BLOCK_CONTENT_777</private>可见修复建议',
    ],
    attempts: [
      {attemptId: 'att-ok', status: 'FAILED', summary: '可见失败原因：类型不匹配'},
      {attemptId: 'att-hidden', status: 'FAILED', private: true, summary: 'ATTEMPT_PRIVATE_SUMMARY_666'},
    ],
    evidence: [
      makeEvidence('ev-public-ok', {summary: '公开回执摘要可见'}),
      makeEvidence('ev-private-1', {private: true, summary: 'EVIDENCE_PRIVATE_SUMMARY_888'}),
      makeEvidence('ev-paths', {summary: 'failed at C:\\Users\\alice\\secret\\notes.txt and /home/bob/private/run.log and file:///D:/private/x'}),
    ],
  })
  const pkg = buildHandoffPackage(input)
  assert.equal(parseHandoff(pkg.handoff).ok, true)
  const all = [pkg.json, pkg.executePrompt, pkg.reviewPrompt, pkg.contextMarkdown].join('\n')
  for (const marker of [
    '私密对话记录不应外泄', 'FAILURE_ITEM_PRIVATE_MARKER_555', 'RAWLOG_SECRET_LINE_998877', 'rawlogtoken123',
    'PRIVATE_BLOCK_CONTENT_777', 'ATTEMPT_PRIVATE_SUMMARY_666', 'EVIDENCE_PRIVATE_SUMMARY_888', 'alice', 'bob',
  ]) assert.equal(all.includes(marker), false, `private marker leaked: ${marker}`)
  assert.ok(all.includes('可见修复建议'))
  assert.ok(all.includes('可见失败原因：类型不匹配'))
  assert.ok(pkg.handoff.previousAttempts.includes('att-ok'))
  assert.equal(pkg.handoff.previousAttempts.includes('att-hidden'), false, 'private attempt metadata excluded')
})

test('unauthorized, private, malformed and cross-project source refs are filtered without leaking labels', () => {
  const allowed = new Set([PUBLIC_REF.refId, ALLOWED_SECOND_REF.refId])
  const refs = [
    PUBLIC_REF, ALLOWED_SECOND_REF, DENIED_REF, PRIVATE_REF, CROSS_PROJECT_REF,
    makeRef('bad digest ref!!', {digest: 'not-hex'}), // invalid Ref -> filtered, never crashes
  ]
  // Even allowedRefIds must not rescue a cross-project/private ref.
  const input = baseInput({
    sourceRefs: refs,
    allowedRefIds: [...allowed, DENIED_REF.refId, PRIVATE_REF.refId, CROSS_PROJECT_REF.refId],
    canUseRef: r => {
      if (r.refId === 'boom') throw new Error('acl backend down')
      return r.refId !== DENIED_REF.refId
    },
  })
  // Add a ref that throws inside canUseRef
  input.sourceRefs = [...refs, makeRef('boom', {label: 'ACL_THROW_LABEL_12345'})]
  const pkg = buildHandoffPackage(input)
  assert.equal(parseHandoff(pkg.handoff).ok, true)
  assert.deepEqual(pkg.handoff.sourceRefs.map(r => r.refId).sort(), [ALLOWED_SECOND_REF.refId, PUBLIC_REF.refId].sort())
  assert.ok(pkg.handoff.gaps.includes('REFS_FILTERED'))
  const all = [pkg.json, pkg.executePrompt, pkg.reviewPrompt, pkg.contextMarkdown].join('\n')
  for (const hidden of ['DENIED_SECRET_REF_LABEL_9911', 'PRIVATE_MARKED_REF_LABEL_3355', 'FOREIGN_PROJECT_REF_LABEL_4488', 'ACL_THROW_LABEL_12345', DENIED_REF.refId, CROSS_PROJECT_REF.refId]) {
    assert.equal(all.includes(hidden), false, `filtered ref leaked: ${hidden}`)
  }
  assert.ok(all.includes(PUBLIC_REF.label))
  assert.ok(pkg.redaction.refsFiltered >= 4)
})

test('cross-task and cross-scope evidence is excluded; command IDs filter shell strings and populate checks', () => {
  const input = baseInput({
    evidence: [
      makeEvidence('ev-mine', {summary: '本任务证据可见'}),
      makeEvidence('ev-other-task', {taskKey: OTHER_TASK_KEY, summary: 'OTHER_TASK_EVIDENCE_LEAK'}),
      makeEvidence('ev-foreign-task', {taskKey: FOREIGN_TASK_KEY, summary: 'FOREIGN_PROJECT_EVIDENCE_LEAK'}),
    ],
    commandIds: ['verify:unit', 'good-check-2', 'rm -rf / ; echo PWNED_SHELL_COMMAND', 'curl http://evil'],
  })
  const pkg = buildHandoffPackage(input)
  assert.ok(pkg.executePrompt.includes('本任务证据可见'))
  assert.equal(pkg.executePrompt.includes('OTHER_TASK_EVIDENCE_LEAK'), false)
  assert.equal(pkg.executePrompt.includes('FOREIGN_PROJECT_EVIDENCE_LEAK'), false)
  assert.equal(pkg.executePrompt.includes('PWNED_SHELL_COMMAND'), false, 'shell command masquerading as id not listed as command identifier')
  assert.ok(pkg.handoff.gaps.includes('COMMAND_ID_FILTERED'))
  assert.ok(pkg.handoff.gaps.includes('CROSS_SCOPE_EVIDENCE_EXCLUDED'))
  assert.ok(pkg.receiptTemplate.checks.some(c => c.id === 'good-check-2'))
  assert.ok(pkg.receiptTemplate.checks.every(c => c.id !== 'rm -rf / ; echo PWNED_SHELL_COMMAND'))
})

test('stale baseline (moved HEAD or plan drift) is explicit in gaps, package, Markdown and download context', () => {
  const zh = buildHandoffPackage(baseInput({baseSha: H1, currentHeadSha: H2}))
  assert.equal(zh.baseline.status, 'STALE')
  assert.equal(zh.baseline.baseSha, H1)
  assert.equal(zh.baseline.currentHeadSha, H2)
  assert.ok(zh.baseline.warning && zh.baseline.warning.includes(H2))
  assert.ok(zh.handoff.gaps.includes('BASELINE_STALE'))
  assert.ok(zh.executePrompt.includes(H2) && zh.executePrompt.includes('基线已过期'))
  assert.ok(zh.reviewPrompt.includes('基线已过期'))
  assert.ok(zh.contextMarkdown.includes('基线已过期'))

  const en = buildHandoffPackage(baseInput({baseSha: H1, currentHeadSha: H2, lang: 'en'}))
  assert.match(en.baseline.warning, /stale|differs|moved/i)
  assert.match(en.executePrompt, /Stale baseline/i)

  // Round-trip via pure Handoff alone still surfaces stale warning because gap code is in Handoff.gaps.
  const fromBare = renderHandoffPrompt(zh.handoff, 'execute', {lang: 'zh-CN'})
  assert.match(fromBare, /基线已过期/)

  const planDrift = buildHandoffPackage(baseInput({planDigest: PLAN, currentPlanDigest: 'e'.repeat(64)}))
  assert.equal(planDrift.baseline.status, 'STALE')
  assert.ok(planDrift.handoff.gaps.includes('PLAN_STALE'))
})

test('failure paths: invalid SHA, unsafe writeSet, cross-project scope/taskKey mismatch are rejected cleanly', () => {
  for (const badSha of ['short', 'zzzz', 'a'.repeat(39), '']) {
    const input = baseInput({baseSha: badSha})
    assert.throws(() => buildHandoff(input), /BASE_SHA_INVALID/)
    const r = tryBuildHandoff(input)
    assert.equal(r.ok, false)
    assert.equal(r.error.code, 'BASE_SHA_INVALID')
  }
  for (const badPath of ['../outside.txt', 'a/../../b.ts', '/abs/path.ts', 'C:\\Windows\\system32', 'a//b.ts', 'https://x/y']) {
    const r = tryBuildHandoff(baseInput({task: {...baseInput().task, writeSet: [badPath]}}))
    assert.equal(r.ok, false, `writeSet must be rejected: ${badPath}`)
  }
  assert.throws(() => normalizeHandoffWriteSet(['../x']), /WRITE_SET|HANDOFF_WRITE_SET/)
  assert.deepEqual(normalizeHandoffWriteSet(['a\\b.ts', 'a/b.ts', './c.ts']), ['a/b.ts', 'c.ts'])

  const wrongProj = tryBuildHandoff(baseInput({task: {...baseInput().task, taskKey: {...FOREIGN_TASK_KEY, projectId: 'p2'}}}))
  assert.equal(wrongProj.ok, false)
  const wrongVer = tryBuildHandoff(baseInput({task: {...baseInput().task, taskKey: {...TASK_KEY, versionId: 'v-other'}}}))
  assert.equal(wrongVer.ok, false)
  const badScope = tryBuildHandoff(baseInput({scope: {...SCOPE, ref: 'https://evil.example/repo'}}))
  assert.equal(badScope.ok, false)
})

test('field permissions (allowedFields) withhold goal and writeSet from Handoff and rendered prompts', () => {
  const secretGoal = 'CONFIDENTIAL_GOAL_TEXT_12345'
  const pkg = buildHandoffPackage(baseInput({
    allowedFields: ['title'], // goal and writeSet omitted by field ACL
    task: {...baseInput().task, goal: secretGoal, writeSet: ['private/path/secret.ts']},
  }))
  assert.equal(parseHandoff(pkg.handoff).ok, true)
  assert.deepEqual(pkg.handoff.writeSet, [])
  assert.equal(pkg.handoff.goal.includes(secretGoal), false)
  assert.ok(pkg.handoff.gaps.includes('GOAL_WITHHELD'))
  assert.ok(pkg.handoff.gaps.includes('WRITE_SET_WITHHELD'))
  const all = pkg.json + pkg.executePrompt + pkg.reviewPrompt + pkg.contextMarkdown
  assert.equal(all.includes(secretGoal), false)
  assert.equal(all.includes('private/path/secret.ts'), false)
})

test('pure sha256 plan digest helper matches node:crypto and Markdown never renders raw HTML from data', () => {
  const payload = {b: 1, a: ['中文', 'x'], nested: {z: true, y: null}}
  const canonical = '{"a":["中文","x"],"b":1,"nested":{"y":null,"z":true}}'
  assert.equal(handoffPlanDigest(payload), createHash('sha256').update(canonical, 'utf8').digest('hex'))
  assert.equal(typeof handoffPlanDigest, 'function')

  const evilGoal = '正常</p><script>window.__pwn=1</script><img src=x onerror=alert(1)>'
  const pkg = buildHandoffPackage(baseInput({task: {...baseInput().task, goal: evilGoal}}))
  assert.equal(pkg.executePrompt.includes('<script>'), false, 'raw script tag not rendered as HTML in Markdown')
  assert.equal(pkg.contextMarkdown.includes('<script>'), false)
  assert.ok(pkg.executePrompt.includes('&lt;script&gt;'))

  const returnText = buildHandoffReturnInstructions(pkg.handoff, 'zh-CN')
  assert.ok(returnText.includes('receipt-v1') && returnText.includes(pkg.handoff.handoffId))
  const doc = buildHandoffContextMarkdown(pkg.handoff, {lang: 'zh-CN'})
  assert.ok(doc.includes(pkg.handoff.handoffId))
})

test('helper gaps constant exposes expected machine-readable codes', () => {
  assert.equal(HANDOFF_GAP_CODES.BASELINE_STALE, 'BASELINE_STALE')
  assert.equal(HANDOFF_GAP_CODES.REFS_FILTERED, 'REFS_FILTERED')
  assert.equal(redactHandoffText('ok'), 'ok')
  assert.equal(HANDOFF_GAP_CODES.ACCEPTANCE_UNSPECIFIED, 'ACCEPTANCE_UNSPECIFIED')
})
