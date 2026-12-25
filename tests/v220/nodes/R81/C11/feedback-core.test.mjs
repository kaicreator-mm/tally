import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

import * as findMod from '../../../../../apps/tally-web/src/elements/find.mjs'
const findElements = (...a) => findMod.findElements(...a)
const elementPool = () => findMod.elementPool()
import {containsHandoffSecret} from '../../../../../packages/tally-engineering-business/src/continuity/handoff.ts'

const loadFeedback = () => import('../../../../../packages/tally-engineering-business/src/continuity/feedback.ts')
const loadPin = async () => (await import('../../../../../apps/tally-web/src/elements/r3/pin.json', {with: {type: 'json'}})).default

const scope = {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main'}
const NOW = '2026-12-25T12:00:00.000Z'
const sha40 = ch => String(ch).repeat(40)
const tk = (taskId, projectId = 'p1') => ({projectId, versionId: 'v1', phase: 'implementation', taskId})

function normCtx(fb, overrides = {}) {
  return {scope, actor: 'acct-1', now: NOW, allowedElementIds: fb.R8_LOCKED_ELEMENT_IDS, ...overrides}
}

test('B1 five feedback outcomes recorded and summarized with explicit non-action guarantees', async () => {
  const fb = await loadFeedback()
  assert.deepEqual([...fb.FEEDBACK_OUTCOMES], ['success', 'failure', 'unconfirmed', 'retry', 'correction'])
  assert.deepEqual([...fb.FEEDBACK_CANDIDATE_KINDS], ['reuse', 'improve', 'new'])
  const inputs = [
    {outcome: 'success', evidenceId: 'ev-b1-ok', verification: {status: 'PASS', commandId: 'test:unit'}},
    {outcome: 'failure', evidenceId: 'ev-b1-fail', verification: {status: 'FAIL', commandId: 'test:unit'}},
    {outcome: 'unconfirmed', evidenceId: 'ev-b1-unc', reason: '外部回执未到'},
    {outcome: 'retry', evidenceId: 'ev-b1-retry', reason: '网络超时后重试'},
    {outcome: 'correction', evidenceId: 'ev-b1-corr', reason: '人工纠正分类'},
  ]
  const records = inputs.map((x, i) => fb.normalizeFeedbackEvent(x, normCtx(fb, {now: new Date(Date.parse(NOW) + i * 1000).toISOString()})))
  assert.equal(records.length, 5)
  for (const r of records) {
    assert.equal(r.schemaVersion, 1)
    assert.equal(typeof r.feedbackId, 'string')
    assert.ok(r.feedbackId.startsWith('fb-'))
    assert.equal(r.actor, 'acct-1')
    assert.equal(r.scope.projectId, 'p1')
    assert.equal(r.scope.versionId, 'v1')
    assert.equal(r.adopted, false)
    assert.equal(r.published, false)
    assert.equal(r.trainingAllowed, false)
    assert.equal(r.statusUpgraded, false)
    assert.equal(r.dispatched, false)
  }
  const summary = fb.summarizeFeedback({scope, records})
  assert.equal(summary.kind, 'FEEDBACK_SUMMARY')
  assert.equal(summary.total, 5)
  assert.deepEqual(summary.outcomes, {success: 1, failure: 1, unconfirmed: 1, retry: 1, correction: 1})
  assert.equal(summary.adopted, false)
  assert.equal(summary.published, false)
  assert.equal(summary.autoPublish, false)
  assert.equal(summary.statusUpgraded, false)
  assert.equal(summary.taskStatusChanged, false)
  assert.equal(summary.trainingAllowed, false)
  assert.equal(summary.dispatched, false)
  assert.equal(summary.executed, false)
  assert.ok(Array.isArray(summary.mustNot) && summary.mustNot.includes('DO_NOT_AUTO_PUBLISH_DOMAIN_ELEMENTS'))
  assert.ok(summary.mustNot.includes('DO_NOT_USE_FOR_TRAINING'))
})

test('B2 identical evidence not double counted; requestId binds request digest and ignores timestamp', async () => {
  const fb = await loadFeedback()
  const a = fb.normalizeFeedbackEvent({outcome: 'success', evidenceId: 'ev-same', evidenceDigest: undefined, reason: '通过'},
    normCtx(fb, {now: '2026-12-25T12:00:01.000Z'}))
  // Same request content with different clock and different requestId keeps requestDigest for its own content
  const sameReqLater = fb.normalizeFeedbackEvent({outcome: 'success', evidenceId: 'ev-same', reason: '通过', requestId: 'req-b2-1'},
    normCtx(fb, {now: '2026-12-25T12:05:00.000Z'}))
  const sameReqSameTime = fb.normalizeFeedbackEvent({outcome: 'success', evidenceId: 'ev-same', reason: '通过', requestId: 'req-b2-1'},
    normCtx(fb, {now: NOW}))
  assert.equal(sameReqLater.requestDigest, sameReqSameTime.requestDigest, 'requestDigest excludes clock')
  assert.equal(sameReqLater.requestId, 'req-b2-1')
  assert.notEqual(a.requestId, 'req-b2-1')

  // Duplicate evidence re-delivered with a NEW requestId and slightly different wording still dedupes by evidence+outcome.
  const dup1 = fb.normalizeFeedbackEvent({outcome: 'success', evidenceId: 'ev-dup-1', requestId: 'r1', reason: '通过'},
    normCtx(fb, {now: '2026-12-25T12:00:01.000Z'}))
  const dup2 = fb.normalizeFeedbackEvent({outcome: 'success', evidenceId: 'ev-dup-1', requestId: 'r2', reason: '再次汇报同一结果'},
    normCtx(fb, {now: '2026-12-25T12:00:09.000Z'}))
  assert.equal(dup1.dedupeKey, dup2.dedupeKey)
  assert.equal(dup1.feedbackId, dup2.feedbackId)
  const dd = fb.dedupeFeedbackRecords([dup1, dup2, dup1])
  assert.equal(dd.records.length, 1)
  assert.equal(dd.duplicateCount, 2)
  const summary = fb.summarizeFeedback({scope, records: [dup1, dup2]})
  assert.equal(summary.total, 1)
  assert.equal(summary.outcomes.success, 1, 'same evidence counted once')

  // Fallback evidence identity without explicit evidenceId uses sourceSha (+ commandId).
  const c1 = fb.normalizeFeedbackEvent({outcome: 'failure', sourceSha: sha40('b'), commandId: 'test:unit', reason: 'x'}, normCtx(fb))
  const c2 = fb.normalizeFeedbackEvent({outcome: 'failure', sourceSha: sha40('b'), commandId: 'test:unit', reason: 'y'}, normCtx(fb))
  assert.equal(c1.dedupeKey, c2.dedupeKey)
})

test('B3 no-hit retrieval proposes a new candidate with complete 5-part summary and export', async () => {
  const fb = await loadFeedback()
  const pool = elementPool()
  const r = fb.normalizeFeedbackEvent({
    outcome: 'success', evidenceId: 'ev-nohit-1', elementQuery: '经验回流专属归档', elementIds: [], matchVerdict: 'no-hit',
    reason: '14项检索无命中，本地人工规则可复用', applicability: '跨版本经验核对场景',
    commandId: 'test:c11', verification: {status: 'PASS', summary: 'node --test 通过'},
    rollback: '撤回本地候选草稿引用，不影响线上 Element',
  }, normCtx(fb))
  assert.equal(r.matchVerdict, 'no-hit')
  const summary = fb.summarizeFeedback({scope, records: [r], elementPool: pool})
  assert.equal(summary.candidateCounts.new, 1)
  assert.equal(summary.candidateCounts.reuse, 0)
  const c = summary.candidates[0]
  assert.equal(c.kind, 'new')
  assert.equal(c.targetElementId, null)
  assert.equal(c.adopted, false)
  assert.equal(c.published, false)
  assert.equal(c.status, 'candidate')
  assert.equal(c.trainingAllowed, false)
  assert.equal(c.requiresHumanReview, true)
  for (const field of ['source', 'reason', 'verification', 'rollback', 'applicability']) {
    assert.ok(c[field] !== undefined && c[field] !== null && c[field] !== '', 'candidate has ' + field)
    assert.ok(c.summary[field] !== undefined, 'candidate.summary has ' + field)
  }
  assert.equal(c.source.projectId, 'p1')
  assert.ok(c.source.evidenceIds.includes('ev-nohit-1'))
  assert.ok(c.rollback.includes('撤回'))

  const exp = fb.buildFeedbackExport(summary, {format: 'json'})
  assert.equal(exp.format, 'json')
  assert.match(exp.filename, /^[A-Za-z0-9._-]+\.json$/)
  const parsed = JSON.parse(exp.content)
  assert.equal(parsed.candidates.length, 1)
  assert.equal(parsed.adopted, false)
  assert.equal(parsed.published, false)
  assert.equal(parsed.trainingAllowed, false)
  for (const field of ['source', 'applicability', 'reason', 'verification', 'rollback']) {
    assert.ok(parsed.candidates[0][field], 'export candidate has ' + field)
  }
})

test('B4 locked 14 retrieval hit + positive experience proposes reuse candidate; forged element IDs filtered', async () => {
  const fb = await loadFeedback()
  assert.equal(typeof elementPool, 'function')
  assert.equal(elementPool().length, 14)
  assert.equal(fb.R8_LOCKED_ELEMENT_IDS.length, 14)
  const poolIds = new Set(elementPool().map(e => e.id))
  assert.deepEqual(new Set(fb.R8_LOCKED_ELEMENT_IDS), poolIds)
  const pin = await loadPin()
  assert.equal(fb.R8_ELEMENT_PIN.commit, pin.commit)
  assert.equal(fb.R8_ELEMENT_PIN.repository, pin.repository)

  const r = fb.normalizeFeedbackEvent({
    outcome: 'success', evidenceId: 'ev-reuse-1', elementQuery: '文本去重',
    elementIds: ['data.text.dedup', 'forged.not.in.pool'], matchVerdict: 'hit',
    reason: '复用去重元件清理重复行有效', commandId: 'test:dedup',
    verification: {status: 'PASS', commandId: 'test:dedup'},
  }, normCtx(fb))
  assert.deepEqual(r.elementIds, ['data.text.dedup'], 'non-pool element IDs removed')
  assert.ok(r.gaps.includes('ELEMENT_ID_FILTERED'))

  const summary = fb.summarizeFeedback({scope, records: [r], elementPool: elementPool()})
  const reuse = summary.candidates.find(c => c.kind === 'reuse')
  assert.ok(reuse, 'reuse candidate proposed')
  assert.equal(reuse.targetElementId, 'data.text.dedup')
  assert.equal(reuse.adopted, false)
  assert.equal(reuse.verification.status, 'PASS')
  assert.equal(reuse.verification.verified, true)
  assert.ok(!summary.candidates.some(c => String(c.targetElementId).includes('forged')))

  // Client claiming hit with ONLY forged IDs cannot create a fake reuse candidate.
  const forgedOnly = fb.normalizeFeedbackEvent({
    outcome: 'success', elementIds: ['evil.fake'], matchVerdict: 'hit', reason: '伪造命中',
  }, normCtx(fb))
  assert.deepEqual(forgedOnly.elementIds, [])
  const forgedSum = fb.summarizeFeedback({scope, records: [forgedOnly], elementPool: elementPool()})
  assert.ok(!forgedSum.candidates.some(c => c.kind === 'reuse'), 'no reuse of unverified/forged element')
})

test('B5 false match never proposes reuse; produces improve candidate for boundary/terms review', async () => {
  const fb = await loadFeedback()
  const r = fb.normalizeFeedbackEvent({
    outcome: 'failure', evidenceId: 'ev-fm-1', elementQuery: '语义去重', elementIds: ['data.text.dedup'],
    matchVerdict: 'false-match', reason: '误匹配：语义相似去重被当成字面行去重',
    verification: {status: 'FAIL', commandId: 'test:match'}, rollback: '不使用该匹配结果',
  }, normCtx(fb))
  const summary = fb.summarizeFeedback({scope, records: [r], elementPool: elementPool()})
  assert.ok(!summary.candidates.some(c => c.kind === 'reuse'), 'false match must not yield reuse')
  const c = summary.candidates.find(x => x.kind === 'improve')
  assert.ok(c, 'improve candidate exists for false match')
  assert.equal(c.doNotAdoptMatchedElement, true)
  assert.ok(c.basisCodes.includes('FALSE_MATCH'))
  assert.match(c.reason, /误匹配|false match/i)
  assert.equal(c.adopted, false)

  // find.mjs evaluateElementMatch helper over locked search
  const {evaluateElementMatch} = await import('../../../../../apps/tally-web/src/elements/find.mjs')
  assert.equal(typeof evaluateElementMatch, 'function')
  const em = evaluateElementMatch('Task DAG页面', 'data.text.dedup')
  assert.equal(em.known, true)
  assert.equal(em.verdict, 'false-match')
  assert.equal(em.elementInResults, false)
})

test('B6 failure -> retry -> manual correction keeps negative archive, links chain and resolves failure', async () => {
  const fb = await loadFeedback()
  const t1 = tk('T_FIX', 'p1')
  const f1 = fb.normalizeFeedbackEvent({
    outcome: 'failure', taskKey: t1, evidenceId: 'ev-chain-1', attemptId: 'att-1', commandId: 'test:unit',
    reason: '初次验证失败', verification: {status: 'FAIL', commandId: 'test:unit'},
  }, normCtx(fb, {now: '2026-12-25T12:01:00.000Z'}))
  const r1 = fb.normalizeFeedbackEvent({
    outcome: 'retry', taskKey: t1, evidenceId: 'ev-chain-1', attemptId: 'att-2', previousEventId: f1.feedbackId, commandId: 'test:unit',
    reason: '修正环境后重试', verification: {status: 'FAIL', commandId: 'test:unit'},
  }, normCtx(fb, {now: '2026-12-25T12:02:00.000Z'}))
  const c1 = fb.normalizeFeedbackEvent({
    outcome: 'correction', taskKey: t1, evidenceId: 'ev-chain-1', attemptId: 'att-3', correctsEventId: f1.feedbackId,
    previousEventId: r1.feedbackId, commandId: 'test:unit', reason: '人工纠正判断并复验通过', rollback: '回退到上一提交',
    verification: {status: 'PASS', commandId: 'test:unit'},
  }, normCtx(fb, {now: '2026-12-25T12:03:00.000Z'}))
  // A second failure on another task that remains uncorrected.
  const fOpen = fb.normalizeFeedbackEvent({
    outcome: 'failure', taskKey: tk('T_OPEN', 'p1'), evidenceId: 'ev-open-1', commandId: 'test:other',
    reason: '仍未定位的失败', verification: {status: 'FAIL', commandId: 'test:other'},
  }, normCtx(fb, {now: '2026-12-25T12:04:00.000Z'}))

  const summary = fb.summarizeFeedback({scope, records: [c1, fOpen, f1, r1], elementPool: elementPool()})
  assert.equal(summary.outcomes.failure, 2, 'original negative failures stay archived')
  assert.equal(summary.outcomes.retry, 1)
  assert.equal(summary.outcomes.correction, 1)
  assert.equal(summary.corrections.correctedFailureCount, 1)
  assert.equal(summary.corrections.unresolvedFailureCount, 1)
  assert.ok(summary.corrections.correctedFailureIds.includes(f1.feedbackId))
  assert.ok(summary.corrections.unresolvedFailureIds.includes(fOpen.feedbackId))
  assert.ok(summary.corrections.correctedFailureIds.length >= 1)
  assert.ok(summary.chains.some(ch => ch.corrected === true && ch.feedbackIds.includes(f1.feedbackId) && ch.feedbackIds.includes(c1.feedbackId)))
  // Open failure never turns into a verified reuse candidate.
  assert.ok(!summary.candidates.some(c => c.kind === 'reuse' && c.source.feedbackIds.includes(fOpen.feedbackId)))
  // Cross-task correction must not silently resolve another task's unrelated failure.
  const crossCorr = fb.normalizeFeedbackEvent({
    outcome: 'correction', taskKey: tk('T_OTHER2', 'p1'), evidenceId: 'ev-unrelated-999', reason: '另一任务的经验修正',
  }, normCtx(fb, {now: '2026-12-25T12:05:00.000Z'}))
  const sum2 = fb.summarizeFeedback({scope, records: [fOpen, crossCorr]})
  assert.equal(sum2.corrections.unresolvedFailureIds.includes(fOpen.feedbackId), true, 'unrelated correction on different task/evidence does not close failure')
})

test('B7 private fields, secrets, paths and <private> blocks redacted before storage and export', async () => {
  const fb = await loadFeedback()
  const secretReason = '失败详情 password=hunter2 token=tok_live_abcdef123456 Bearer abcdefghijklmnop ghp_1234567890abcdefghijklmnop ' +
    '-----BEGIN RSA PRIVATE KEY----- abc -----END RSA PRIVATE KEY----- <private>内部私聊决策不可外发</private> ' +
    'C:\\Users\\cc\\secret\\notes.txt /home/alice/private/a.log'
  const r = fb.normalizeFeedbackEvent({
    outcome: 'failure', evidenceId: 'ev-priv-1', reason: secretReason, summaryText: 'api_key: "sk-1234567890abcdefgh"',
    password: 'top-level-password-999', token: 'ghp_99999999999999999999', privateNote: '私有备注绝不能入库',
    chatHistory: [{role: 'user', text: '私聊内容'}], internalSecret: 'confidential-value',
  }, normCtx(fb))
  assert.equal('password' in r, false)
  assert.equal('token' in r, false)
  assert.equal('privateNote' in r, false)
  assert.equal('chatHistory' in r, false)
  assert.equal('internalSecret' in r, false)
  assert.ok(r.privateFieldsRedacted >= 5)
  assert.ok(r.gaps.includes('PRIVATE_REDACTED'))
  const rawJson = JSON.stringify(r)
  for (const leak of ['hunter2', 'tok_live_abcdef123456', 'ghp_1234567890', 'BEGIN RSA PRIVATE KEY', '内部私聊决策不可外发',
    'cc\\secret', 'alice', 'sk-1234567890', 'top-level-password-999', '私有备注绝不能入库', '私聊内容', 'confidential-value']) {
    assert.ok(!rawJson.includes(leak), 'record must not leak ' + leak)
  }
  assert.equal(containsHandoffSecret(r.reason), false)

  const summary = fb.summarizeFeedback({scope, records: [r], elementPool: elementPool()})
  const jsonExp = fb.buildFeedbackExport(summary, {format: 'json'}).content
  const mdExp = fb.buildFeedbackExport(summary, {format: 'markdown'}).content
  for (const out of [JSON.stringify(summary), jsonExp, mdExp]) {
    for (const leak of ['hunter2', 'tok_live_abcdef123456', '内部私聊决策不可外发', '私有备注绝不能入库', 'confidential-value']) {
      assert.ok(!out.includes(leak), 'summary/export must not leak ' + leak)
    }
  }
  // Defense in depth: even a caller-constructed dirty summary string is redacted at export boundary.
  const dirty = {...summary, records: [{...summary.records[0], reason: 'password=hunter2Again token=abc_def_ghi_jkl_123'}]}
  dirty.candidates = summary.candidates.map(c => ({...c, reason: 'password=hunter2Again token=abc_def_ghi_jkl_123'}))
  const dirtyOut = fb.buildFeedbackExport(dirty, {format: 'json'}).content
  assert.ok(!dirtyOut.includes('hunter2Again'))
  assert.ok(!dirtyOut.includes('abc_def_ghi_jkl_123'))
})

test('B8 export produces complete Markdown + JSON deterministically and escapes raw HTML', async () => {
  const fb = await loadFeedback()
  const r = fb.normalizeFeedbackEvent({
    outcome: 'success', evidenceId: 'ev-md-1', elementIds: ['ui.list.page'], matchVerdict: 'hit',
    reason: '列表分页 <script>window.__pwn=1</script> 复用良好', commandId: 'test:list',
    verification: {status: 'PASS', commandId: 'test:list'},
  }, normCtx(fb))
  const summary = fb.summarizeFeedback({scope, records: [r], elementPool: elementPool()})
  const a = fb.buildFeedbackExport(summary, {format: 'markdown'})
  const b = fb.buildFeedbackExport(summary, {format: 'markdown'})
  assert.equal(a.content, b.content, 'markdown export byte-identical')
  assert.match(a.filename, /^[A-Za-z0-9._-]+\.md$/)
  assert.match(a.mimeType, /markdown/)
  assert.ok(a.content.includes('来源') || a.content.includes('Source'))
  assert.ok(a.content.includes('适用范围'))
  assert.ok(a.content.includes('原因'))
  assert.ok(a.content.includes('验证'))
  assert.ok(a.content.includes('回退'))
  assert.ok(!a.content.includes('<script>'), 'raw script tag never emitted unescaped')

  const j1 = fb.buildFeedbackExport(summary, {format: 'json'})
  const j2 = fb.buildFeedbackExport(summary, {format: 'json'})
  assert.equal(j1.content, j2.content, 'json export byte-identical across calls (no wall clock)')
  const doc = JSON.parse(j1.content)
  assert.equal(doc.candidates.length, summary.candidates.length)
  assert.equal(doc.candidateCount, summary.candidates.length)
  assert.equal(doc.adopted, false)
  assert.equal(doc.autoPublish, false)

  // Filtering candidate subset works and never invents candidates.
  const sub = fb.buildFeedbackExport(summary, {format: 'json', candidateIds: ['ec-does-not-exist']})
  assert.equal(sub.candidateCount, 0)
})

test('B9 failure paths: invalid outcome, cross-scope taskKey, bad sha, forged PASS claim and bad verdict rejected', async () => {
  const fb = await loadFeedback()
  const rejects = (fn, code) => {
    let err = null
    try { fn() } catch (e) { err = e }
    assert.ok(err, 'expected error ' + code)
    assert.equal(err.code, code, 'expected code ' + code + ', got ' + (err && err.code) + ' (' + (err && err.message) + ')')
    assert.ok(err.status >= 400 && err.status < 500)
  }
  rejects(() => fb.normalizeFeedbackEvent({outcome: 'magic-done'}, normCtx(fb)), 'INVALID_OUTCOME')
  rejects(() => fb.normalizeFeedbackEvent({outcome: 'success', taskKey: tk('T1', 'p2')}, normCtx(fb)), 'TASK_OUT_OF_SCOPE')
  rejects(() => fb.normalizeFeedbackEvent({outcome: 'success', taskKey: {projectId: 'p1', versionId: 'vX', phase: 'implementation', taskId: 'T1'}}, normCtx(fb)), 'TASK_OUT_OF_SCOPE')
  rejects(() => fb.normalizeFeedbackEvent({outcome: 'success', sourceSha: 'not-a-full-sha'}, normCtx(fb)), 'INVALID_INPUT')
  rejects(() => fb.normalizeFeedbackEvent({outcome: 'success', evidenceDigest: 'zzzz'}, normCtx(fb)), 'INVALID_INPUT')
  rejects(() => fb.normalizeFeedbackEvent({outcome: 'success', matchVerdict: 'maybe'}, normCtx(fb)), 'INVALID_INPUT')
  rejects(() => fb.normalizeFeedbackEvent({outcome: 'success', verification: {status: 'BOGUS'}}, normCtx(fb)), 'INVALID_INPUT')
  // Claimed success contradicted by failing verification cannot be upgraded.
  rejects(() => fb.normalizeFeedbackEvent({outcome: 'success', verification: {status: 'FAIL', commandId: 'test:unit'}}, normCtx(fb)), 'OUTCOME_VERIFICATION_CONFLICT')
  rejects(() => fb.normalizeFeedbackEvent(null, normCtx(fb)), 'INVALID_INPUT')
  rejects(() => fb.normalizeFeedbackEvent([], normCtx(fb)), 'INVALID_INPUT')

  // Unconfirmed feedback never claims PASS verification or status upgrade.
  const u = fb.normalizeFeedbackEvent({outcome: 'unconfirmed', reason: '只看到 Issue 关闭，无测试证据'}, normCtx(fb))
  const s = fb.summarizeFeedback({scope, records: [u]})
  assert.equal(s.candidates[0].verification.verified, false)
  assert.notEqual(s.candidates[0].verification.status, 'PASS')
  assert.equal(s.statusUpgraded, false)
})

test('B10 R8 pinned commit and 14-item pool identity match locked findElements catalog', async () => {
  const fb = await loadFeedback()
  const all = findElements('')
  assert.equal(all.length, 14)
  const pin = await loadPin()
  assert.equal(fb.R8_ELEMENT_PIN.commit, pin.commit)
  assert.equal(fb.R8_LOCKED_ELEMENT_IDS.length, 14)
  assert.deepEqual([...fb.R8_LOCKED_ELEMENT_IDS].sort(), all.map(e => e.id).sort())
  assert.equal(fb.FEEDBACK_RETRIEVAL_POOL_SIZE, 14)
  // Sanity check findElements pin file on disk stays untouched
  const pinRaw = JSON.parse(readFileSync(new URL('../../../../../apps/tally-web/src/elements/r3/pin.json', import.meta.url), 'utf8'))
  assert.equal(pinRaw.commit, fb.R8_ELEMENT_PIN.commit)
})
