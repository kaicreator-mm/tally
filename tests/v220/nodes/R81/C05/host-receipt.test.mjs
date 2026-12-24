import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {resolve, dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {
  previewContinuityReceipt, submitContinuityReceipt, listContinuityReceiptClues,
  createMemoryReceiptPreviewStore, parseReceiptPreviewRequest,
  RECEIPT_API_PATH, RECEIPT_API_FULL_PATH,
} from '../../../../../apps/tally-host/src/continuity/receipt.ts'
import {makeObservation, emptyCoverage, factsToSummary} from '../../../../../apps/tally-host/src/continuity/delta.ts'
import {Refusal} from '../../../../../apps/tally-host/src/ports/index.ts'
import {parseProposal, parseScope} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {receiptDisposition} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  H0, H1, H2, T1, NOW, ORIGIN, REPO, SCOPE, OTHER_VERSION_SCOPE, FOREIGN_SCOPE,
  TASK_C05, TASK_C06, TASK_C04, TASK_V2, FOREIGN_TASK,
  PUBLIC_REF, DENIED_REF, PRIVATE_REF,
  makeAnchor, makeHandoff, makeReceipt, storeHandoff, makeTaskSpecs, makePorts, previewRequest, ctxFor, assertRefusal,
} from './fixtures.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..')

const PR_URL = `https://github.com/kaicreator-mm/tally/pull/905`
const ISSUE_URL = `https://github.com/kaicreator-mm/tally/issues/905`
const COMMENT_URL = `https://github.com/kaicreator-mm/tally/issues/905#issuecomment-777001`
const COMMIT_URL = `https://github.com/kaicreator-mm/tally/commit/${H1}`
const BRANCH_URL = `https://github.com/kaicreator-mm/tally/tree/${SCOPE.ref}`

test('constants and request parser follow L2 POST continuity/receipt and reject overrides/spoofing', () => {
  assert.equal(RECEIPT_API_PATH, 'continuity/receipt')
  assert.equal(RECEIPT_API_FULL_PATH, '/api/v1/continuity/receipt')
  const parsed = parseReceiptPreviewRequest(previewRequest({requestId: 'req-fixed-1', handoffId: 'ho-1', source: PR_URL}))
  assert.equal(parsed.requestId, 'req-fixed-1')
  assert.equal(parsed.scope.projectId, 'p1')

  for (const bad of [
    {actor: 'admin'},
    {scope: {...SCOPE, actor: 'admin'}},
    {apply: true},
    {verified: true},
    {evidence: []},
    {dispatch: true},
    {handoffs: []},
    {requestId: ''},
    {revision: -1},
  ]) {
    assert.throws(() => parseReceiptPreviewRequest(previewRequest({requestId: 'req-ok-1', ...bad})), err => {
      assert.ok(err instanceof Refusal)
      assert.equal(err.status, 422)
      return true
    })
  }
  assert.throws(() => parseReceiptPreviewRequest({scope: SCOPE}), /INVALID_INPUT|requestId/)
})

test('unified preview ingests branch, commit, PR, issue, comment URLs, report, local change and JSON receipt together', async () => {
  const {ports, handoffs} = makePorts({origin: undefined})
  const h = storeHandoff(handoffs, makeHandoff())
  const r = makeReceipt()

  const res = await previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({
    handoffId: h.handoffId,
    sources: [BRANCH_URL, COMMIT_URL, PR_URL, ISSUE_URL, COMMENT_URL],
    text: `回交报告：分支 ${SCOPE.ref}，Commit ${H1}，单元测试未跑完，剩余：补充边界测试。\n文件 packages/tally-engineering-business/src/continuity/report.ts`,
    local: {alias: 'ws-dev', commit: H0, dirty: true, changedPaths: ['tests/v220/nodes/R81/C05/new.test.mjs']},
    receipt: r,
  }), {origin: ORIGIN})

  assert.equal(res.schemaVersion, 1)
  assert.equal(parseProposal(res.proposal).ok, true)
  assert.equal(res.proposal.scope.actor, 'u1')
  assert.equal(res.proposal.expectedRevision, 5)
  assert.equal(res.canAdvanceWatermark, false)
  assert.equal(res.verifierProof, false)

  const kinds = new Set(res.items.map(i => i.sourceKind))
  for (const k of ['githubRef', 'commit', 'pr', 'issue', 'comment', 'report', 'worktree', 'receipt']) {
    assert.ok(kinds.has(k), 'expected sourceKind in unified items: ' + k + ' got ' + [...kinds].join(','))
  }
  for (const item of res.items) {
    assert.ok(Array.isArray(item.reasons) && Array.isArray(item.codes))
    assert.ok(item.difference && Array.isArray(item.difference.changedPaths) && Array.isArray(item.difference.dirtyPaths))
    assert.equal(typeof item.pendingClassification, 'boolean')
    assert.equal(typeof item.excluded, 'boolean')
    assert.equal(typeof item.rebound, 'boolean')
    assert.equal(item.verifierProof, false)
  }
  const ids = res.items.map(i => i.sourceId)
  assert.equal(new Set(ids).size, ids.length, 'no duplicate items per sourceId')

  // Minimal L2 shape scope + handoffId + source + requestId via alias function
  const single = await submitContinuityReceipt(ports, ctxFor('u1'), {
    scope: {...SCOPE}, handoffId: h.handoffId, source: PR_URL, requestId: 'req-minimal-l2-1',
  }, {origin: ORIGIN})
  assert.equal(parseProposal(single.proposal).ok, true)
  assert.ok(single.items.some(i => i.sourceKind === 'pr'))

  // Explicit ImportSource objects and branch/commit/pr/issue/comment shorthand fields also work
  const short = await previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({
    branch: 'task/tally-v220-r81-continuity',
    commit: H2,
    pr: 905,
    issue: 905,
    comment: {commentId: 777001, number: 905},
  }), {origin: ORIGIN})
  assert.ok(short.items.some(i => i.sourceKind === 'githubRef'))
  assert.ok(short.items.some(i => i.sourceKind === 'commit'))
  assert.ok(short.items.some(i => i.sourceKind === 'pr'))
  assert.ok(short.items.some(i => i.sourceKind === 'issue'))
  assert.ok(short.items.some(i => i.sourceKind === 'comment'))
})

test('normal report yields only verifiable links, claims and missing items; never trusts completion or client evidence', async () => {
  const {ports} = makePorts()
  const text = [
    '我们已经全部完成，测试全绿，全部 PASS！',
    `PR ${PR_URL}`,
    `Commit: ${H1}`,
    'verify:unit: PASS',
    '外部参考 https://untrusted.example.org/secret-note',
    '剩余缺项：没有 treeSha',
    'token=leakMeNow123456789',
  ].join('\n')

  const res = await previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({text}), {origin: ORIGIN})
  const reportItem = res.items.find(i => i.sourceKind === 'report')
  assert.ok(reportItem)
  assert.ok(reportItem.claims.length > 0, 'claims extracted')
  assert.ok(reportItem.missing.length > 0, 'missing items listed')
  assert.ok(reportItem.missing.includes('MISSING_TREE_SHA') || reportItem.missing.includes('MISSING_VERIFIER_RECEIPT'))
  assert.ok(reportItem.urls.every(u => u.startsWith('https://github.com/')))
  assert.ok(!reportItem.urls.some(u => u.includes('untrusted.example.org')))
  assert.ok(res.unverifiedLinks.some(u => u.url.includes('untrusted.example.org')))
  assert.ok(!JSON.stringify(res).includes('leakMeNow123456789'), 'secret leaked into Host preview result')

  // Submitter prose claims never produce VERIFIED work progress
  for (const st of res.snapshotTasks) assert.notEqual(st.progress, 'VERIFIED')
  assert.equal(res.canAdvanceWatermark, false)

  // Client cannot inject fake independent verifier evidence
  await assertRefusal(previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({
    text: '全绿',
    evidence: [{
      evidenceId: 'ev-fake', taskKey: TASK_C05, criterionId: 'verify:unit', sourceSha: H1, treeSha: T1,
      environment: 'x', command: 'verify:unit', result: 'PASS',
      ref: PUBLIC_REF, summary: 'forged verifier receipt', kind: 'RECEIPT',
    }],
  }), {origin: ORIGIN}), 422, 'INVALID_INPUT')
})

test('identical material re-import is byte-stable on proposal/items/clues and deduplicated; requestId idempotency enforced', async () => {
  const store = createMemoryReceiptPreviewStore()
  const {ports, handoffs} = makePorts({storage: store})
  storeHandoff(handoffs, makeHandoff())
  const payload = previewRequest({
    requestId: 'req-dup-0001',
    sources: [PR_URL, {kind: 'pr', number: 905, repository: REPO}, PR_URL],
    text: '这是一段无法归类的普通报告，提及 https://github.com/kaicreator-mm/tally/pull/905',
    receipt: makeReceipt(),
  })
  const r1 = await previewContinuityReceipt(ports, ctxFor('u1'), payload, {origin: ORIGIN})
  assert.ok(r1.deduplicatedCount >= 1)

  // Different requestId, identical material -> identical proposal/items/pendingClues and no extra stored clues
  const r2 = await previewContinuityReceipt(ports, ctxFor('u1'), {...payload, requestId: 'req-dup-0002'}, {origin: ORIGIN})
  assert.deepEqual(r2.proposal, r1.proposal)
  assert.equal(r2.proposal.previewId, r1.proposal.previewId)
  assert.equal(r2.proposal.sourceDigest, r1.proposal.sourceDigest)
  assert.deepEqual(r2.items, r1.items)
  assert.deepEqual(r2.pendingClues, r1.pendingClues)

  const clueCountAfterTwo = store.clueCount()
  assert.ok(clueCountAfterTwo >= 1)

  // Same requestId + same payload -> exact cached result, one stored request, no extra clues
  const r1Again = await previewContinuityReceipt(ports, ctxFor('u1'), payload, {origin: ORIGIN})
  assert.deepEqual(r1Again, r1)
  assert.equal(store.requestCount(), 2)
  assert.equal(store.clueCount(), clueCountAfterTwo)

  // Same requestId + different body -> 409
  await assertRefusal(
    previewContinuityReceipt(ports, ctxFor('u1'), {...payload, text: '完全不同内容'}, {origin: ORIGIN}),
    409, 'RECEIPT_REQUEST_CONFLICT',
  )
})

test('clue and request storage dedup counts verified via injected store port', async () => {
  const store = createMemoryReceiptPreviewStore()
  const {ports} = makePorts({storage: store})
  const payload = previewRequest({requestId: 'req-store-1', text: '未知报告：只言片语，无从核对'})
  const r1 = await previewContinuityReceipt(ports, ctxFor('u1'), payload, {origin: ORIGIN})
  assert.equal(store.requestCount(), 1)
  const cluesStored = store.clueCount()
  assert.ok(cluesStored >= 1)

  await previewContinuityReceipt(ports, ctxFor('u1'), {...payload, requestId: 'req-store-2'}, {origin: ORIGIN})
  assert.equal(store.requestCount(), 2)
  assert.equal(store.clueCount(), cluesStored, 'repeat import must not duplicate pending clues in storage')

  // Failed cross-project request leaves no half-written request or clue
  await assertRefusal(
    previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({requestId: 'req-bad-cross', receipt: makeReceipt({handoffId: 'x'}) && {...makeReceipt(), projectId: 'p2'}}), {origin: ORIGIN}),
    422, 'CROSS_PROJECT_RECEIPT',
  )
  assert.equal(store.requestCount(), 2)
  assert.equal(store.clueCount(), cluesStored)

  // listContinuityReceiptClues reloads persisted clues and enforces read access
  const listed = await listContinuityReceiptClues(ports, ctxFor('u1'), {projectId: 'p1', versionId: 'v1'})
  const arr = Array.isArray(listed) ? listed : listed.clues
  assert.equal(arr.length, cluesStored)
  assert.ok(arr.every(c => c.status === 'PENDING_VERIFICATION'))
  await assertRefusal(listContinuityReceiptClues(ports, ctxFor('stranger'), {projectId: 'p1', versionId: 'v1'}), 404, 'NOT_FOUND')
})

test('claiming all green while checks fail displays conflict (proposal + items + details) and never verifies', async () => {
  const {ports, handoffs} = makePorts()
  storeHandoff(handoffs, makeHandoff())

  // Case 1: text report claims all green and itself lists a failing check
  const r1 = await previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({
    handoffId: 'ho-c05-0001',
    text: '已完成全部工作，测试全绿，所有检查通过。\n但是：verify:unit: FAIL',
  }), {origin: ORIGIN})
  assert.equal(parseProposal(r1.proposal).ok, true)
  assert.ok(r1.proposal.conflicts.some(c => c.reason === 'CLAIM_ALL_GREEN_CHECK_FAILED'), 'proposal.conflicts shows claim conflict')
  assert.ok(r1.proposal.gaps.includes('CLAIM_ALL_GREEN_CHECK_FAILED'))
  assert.ok(r1.claimConflicts.some(c => c.code === 'CLAIM_ALL_GREEN_CHECK_FAILED'))
  assert.ok(r1.items.some(i => i.conflicted && i.conflicts.includes('CLAIM_ALL_GREEN_CHECK_FAILED')))
  assert.equal(r1.readyForConfirmation, false)
  for (const st of r1.snapshotTasks) assert.notEqual(st.progress, 'VERIFIED')

  // Case 2: text claims all green while accompanying JSON receipt checks FAIL
  const r2 = await previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({
    handoffId: 'ho-c05-0001',
    text: '全部完成，全绿通过，无失败项。',
    receipt: makeReceipt({checks: [{id: 'verify:unit', result: 'FAIL'}], openItems: ['还有失败未修复']}),
  }), {origin: ORIGIN})
  assert.ok(r2.proposal.conflicts.some(c => c.reason === 'CLAIM_ALL_GREEN_CHECK_FAILED') || r2.proposal.gaps.includes('CLAIM_ALL_GREEN_CHECK_FAILED'))
  assert.ok(r2.items.some(i => i.conflicts.includes('CLAIM_ALL_GREEN_CHECK_FAILED')))

  // Case 3: server-side independent verifier FAIL evidence contradicts all-green report (verifier evidence from port only)
  const p3 = makePorts({
    listEvidence: async () => [{
      evidenceId: 'ev-verifier-fail-1', taskKey: TASK_C05, criterionId: 'verify:unit', sourceSha: H1, treeSha: T1,
      environment: 'node24-linux', command: 'verify:unit', result: 'FAIL',
      ref: PUBLIC_REF, summary: 'Independent verifier observed failing test', kind: 'RECEIPT',
    }],
  })
  storeHandoff(p3.handoffs, makeHandoff())
  const r3 = await previewContinuityReceipt(p3.ports, ctxFor('u1'), previewRequest({
    handoffId: 'ho-c05-0001',
    anchor: makeAnchor({headSha: H1, treeSha: T1}),
    text: `全绿通过！Commit ${H1}`,
  }), {origin: ORIGIN})
  assert.ok(r3.proposal.conflicts.length > 0 || r3.proposal.gaps.includes('CLAIM_ALL_GREEN_CHECK_FAILED'))
  for (const st of r3.snapshotTasks) assert.notEqual(st.progress, 'VERIFIED')
})

test('unknown report and incomplete/unknown-handoff receipts are saved as PENDING_VERIFICATION clues', async () => {
  const store = createMemoryReceiptPreviewStore()
  const {ports, handoffs} = makePorts({storage: store})
  storeHandoff(handoffs, makeHandoff())

  const res = await previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({
    text: '神秘回执：改了点什么，总之好了（没有任何链接、哈希或任务号）',
    receipt: makeReceipt({attemptId: 'att-incomplete-1', sourceSha: null, treeSha: null, checks: [], openItems: ['测试还没跑']}),
    sources: [{kind: 'receipt', handoffId: 'ho-never-registered'}],
  }), {origin: ORIGIN})

  assert.equal(parseProposal(res.proposal).ok, true)
  assert.ok(res.pendingClues.some(c => c.status === 'PENDING_VERIFICATION' && c.reasonCodes.includes('UNKNOWN_REPORT_PENDING_VERIFICATION')))
  assert.ok(res.pendingClues.some(c => c.reasonCodes.includes('INCOMPLETE_RECEIPT_PENDING_VERIFICATION')))
  assert.ok(res.pendingClues.some(c => c.reasonCodes.includes('RECEIPT_HANDOFF_UNKNOWN')))
  assert.ok(res.items.some(i => i.sourceKind === 'report' && i.pendingClassification))
  assert.ok(res.items.some(i => i.sourceKind === 'receipt' && i.pendingVerification))
  assert.ok(res.proposal.unmatched.length >= 1, 'unclassified sources appear in proposal.unmatched')

  // Receipt body itself was incomplete per C01 receiptDisposition semantics (metadata in item)
  assert.equal(receiptDisposition(makeReceipt({sourceSha: null})), 'PENDING_VERIFICATION')
})

test('cross-project receipts are refused with CROSS_PROJECT_RECEIPT and never pollute matches or stores', async () => {
  const store = createMemoryReceiptPreviewStore()
  const {ports, handoffs} = makePorts({storage: store})
  const foreignHandoff = {
    ...makeHandoff(),
    handoffId: 'ho-foreign-p2',
    scope: {...FOREIGN_SCOPE},
    taskKey: {...FOREIGN_TASK},
  }
  storeHandoff(handoffs, foreignHandoff)
  storeHandoff(handoffs, makeHandoff())

  const foreignReceipt = {
    handoffId: 'ho-foreign-p2', attemptId: 'att-foreign-1', sourceSha: H1, treeSha: T1,
    changedPaths: ['src/foreign.ts'], checks: [{id: 'verify:unit', result: 'PASS'}], openItems: [], links: [],
  }

  const beforeReq = store.requestCount(), beforeClues = store.clueCount(), beforeDec = store.decisionCount()
  await assertRefusal(previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({receipt: foreignReceipt}), {origin: ORIGIN}), 422, 'CROSS_PROJECT_RECEIPT')
  await assertRefusal(previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({sources: [{kind: 'receipt', handoffId: 'ho-foreign-p2'}]}), {origin: ORIGIN}), 422, 'CROSS_PROJECT_RECEIPT')
  await assertRefusal(previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({handoffId: 'ho-foreign-p2'}), {origin: ORIGIN}), 422, 'CROSS_PROJECT_RECEIPT')
  await assertRefusal(previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({receipt: {...makeReceipt(), scope: {projectId: 'p2'}}}), {origin: ORIGIN}), 422, 'CROSS_PROJECT_RECEIPT')
  assert.equal(store.requestCount(), beforeReq)
  assert.equal(store.clueCount(), beforeClues)
  assert.equal(store.decisionCount(), beforeDec)

  // Cross-project and cross-version remap decision targets rejected too
  await assertRefusal(previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({
    source: PR_URL,
    decisions: [{sourceId: 'github:pr:kaicreator-mm/tally:905', action: 'REMAP', taskKey: FOREIGN_TASK}],
  }), {origin: ORIGIN}), 422, 'DECISION_TARGET_OUT_OF_SCOPE')
  await assertRefusal(previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({
    source: PR_URL,
    decisions: [{sourceId: 'github:pr:kaicreator-mm/tally:905', action: 'REMAP', taskKey: TASK_V2}],
  }), {origin: ORIGIN}), 422, 'DECISION_TARGET_OUT_OF_SCOPE')

  // Same-project cross-version receipt -> conflict requiring human decision, never EXPLICIT auto-match
  const v2Handoff = makeHandoff({handoffId: 'ho-v2-1', scope: {...OTHER_VERSION_SCOPE}, taskKey: {...TASK_V2}})
  storeHandoff(handoffs, v2Handoff)
  const vRes = await previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({
    receipt: makeReceipt({handoffId: 'ho-v2-1', attemptId: 'att-v2', changedPaths: [], links: []}),
  }), {origin: ORIGIN})
  assert.ok(!vRes.proposal.matches.some(m => m.sourceId.includes('ho-v2-1') && m.basis === 'EXPLICIT'))
  assert.ok(vRes.proposal.conflicts.some(c => c.reason === 'CROSS_VERSION_TASK_KEY' && c.sourceId.includes('ho-v2-1')))
})

test('manual decisions (exclude/remap/classify/include) are traceable, update Proposal and persist deduplicated', async () => {
  const store = createMemoryReceiptPreviewStore()
  const {ports, handoffs} = makePorts({storage: store})
  storeHandoff(handoffs, makeHandoff())

  // PR #905 matches C05 via REGISTERED link; unknown report is unmatched
  const baseReq = previewRequest({
    requestId: 'req-dec-1',
    sources: [PR_URL, {kind: 'worktree', alias: 'ws-meta', commit: H1, dirty: false, changedPaths: ['docs/unrelated-doc.md']}],
    text: '未关联任何任务的独立说明文本 qqq-unmatched-123',
  })
  const base = await previewContinuityReceipt(ports, ctxFor('u1'), baseReq, {origin: ORIGIN})
  const prItem = base.items.find(i => i.sourceKind === 'pr')
  assert.ok(prItem)
  assert.equal(prItem.basis, 'REGISTERED')
  const unmatchedItem = base.items.find(i => i.category === 'PENDING_CLASSIFICATION' && i.sourceKind === 'report')
  assert.ok(unmatchedItem)

  const decisions = [
    {sourceId: unmatchedItem.sourceId, action: 'EXCLUDE', reason: '人工排除：与 C05 无关'},
    {sourceId: prItem.sourceId, action: 'REMAP', taskKey: TASK_C06, reason: '人工改绑到 C06'},
  ]
  const r1 = await previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({
    ...baseReq, requestId: 'req-dec-2', decisions,
  }), {origin: ORIGIN})
  assert.equal(parseProposal(r1.proposal).ok, true)
  assert.equal(r1.decisions.length, 2)
  for (const d of r1.decisions) {
    assert.equal(d.origin, 'HUMAN')
    assert.equal(d.decidedBy, 'u1')
    assert.ok(typeof d.reason === 'string' && d.reason.length > 0)
    assert.ok(d.decisionId.startsWith('pd-'))
    assert.equal(d.decidedAt, NOW)
  }
  const exItem = r1.items.find(i => i.sourceId === unmatchedItem.sourceId)
  assert.equal(exItem.excluded, true)
  assert.equal(exItem.category, 'EXCLUDED')
  assert.equal(exItem.decision.decidedBy, 'u1')
  assert.ok(!r1.proposal.matches.some(m => m.sourceId === unmatchedItem.sourceId))
  assert.ok(!r1.proposal.unmatched.includes(unmatchedItem.sourceId))

  const rbItem = r1.items.find(i => i.sourceId === prItem.sourceId)
  assert.equal(rbItem.rebound, true)
  assert.equal(rbItem.category, 'REBOUND')
  assert.equal(rbItem.taskKeys[0].taskId, 'C06')
  assert.ok(r1.proposal.matches.some(m => m.sourceId === prItem.sourceId && m.taskKey.taskId === 'C06' && m.basis === 'EXPLICIT'))
  assert.ok(!r1.proposal.matches.some(m => m.sourceId === prItem.sourceId && m.taskKey.taskId === 'C05'))

  // Repeat with SAME decisions (new requestId) -> stable decision records, no duplicate stored decisions
  const r2 = await previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({
    ...baseReq, requestId: 'req-dec-3', decisions: [...decisions].reverse(),
  }), {origin: ORIGIN})
  assert.deepEqual(r2.decisions, r1.decisions)
  assert.deepEqual(r2.proposal, r1.proposal)
  assert.equal(store.decisionCount(), 2)

  // Re-import without re-sending decisions -> persisted human decisions remain active for these sourceIds
  const r3 = await previewContinuityReceipt(ports, ctxFor('u1'), {...baseReq, requestId: 'req-dec-4'}, {origin: ORIGIN})
  assert.equal(r3.items.find(i => i.sourceId === unmatchedItem.sourceId).excluded, true)
  assert.equal(r3.items.find(i => i.sourceId === prItem.sourceId).rebound, true)

  // Multi-target CLASSIFY (一笔覆盖多项) + spoofed decidedBy refusal
  const r4 = await previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({
    ...baseReq, requestId: 'req-dec-5',
    decisions: [{sourceId: unmatchedItem.sourceId, action: 'CLASSIFY', taskKeys: [TASK_C05, TASK_C06], reason: '人工归类到两项'}],
  }), {origin: ORIGIN})
  const c05m = r4.proposal.matches.filter(m => m.sourceId === unmatchedItem.sourceId)
  assert.equal(c05m.length, 2)
  assert.ok(c05m.some(m => m.taskKey.taskId === 'C05') && c05m.some(m => m.taskKey.taskId === 'C06'))
  // Earlier EXCLUDE for same source superseded by explicit CLASSIFY
  assert.equal(r4.items.find(i => i.sourceId === unmatchedItem.sourceId).excluded, false)

  await assertRefusal(previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({
    decisions: [{sourceId: unmatchedItem.sourceId, action: 'EXCLUDE', decidedBy: 'attacker'}],
  }), {origin: ORIGIN}), 422, 'INVALID_DECISION')
})

test('local changes keep dirty paths separate and never accept filesystem paths or read outside alias', async () => {
  const localCalls = []
  const fakeLocalObs = makeObservation({
    sourceKind: 'worktree', stableId: 'worktree:r1:ws-registered', sourceRevision: H1,
    observedAt: NOW, scope: {...SCOPE, actor: 'u1'}, locator: 'worktrees/ws-registered/status',
    coverage: emptyCoverage(),
    facts: {kind: 'worktree', alias: 'ws-registered', dirty: true, unstaged: ['src/dirty-from-git.ts']},
  })
  const {ports} = makePorts({
    local: {
      read: async input => {
        localCalls.push(input)
        return {
          schemaVersion: 1, observations: [fakeLocalObs], coverage: emptyCoverage(), watermarkCandidate: null,
          canAdvanceWatermark: false, mappingFrozen: false, headSha: H1, treeSha: T1, baseSha: null,
          sourceDigest: 'a'.repeat(64), diagnostics: [],
        }
      },
    },
  })

  const res = await previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({
    local: {alias: 'ws-dev', commit: H1, dirty: true, changedPaths: ['packages/tally-engineering-business/src/continuity/report.ts']},
  }), {origin: ORIGIN})
  const wt = res.items.find(i => i.sourceKind === 'worktree')
  assert.equal(wt.difference.dirty, true)
  assert.ok(wt.difference.dirtyPaths.includes('packages/tally-engineering-business/src/continuity/report.ts'))
  assert.ok(!wt.difference.changedPaths.includes('packages/tally-engineering-business/src/continuity/report.ts'), 'uncommitted path not shown as committed change')
  assert.ok(res.proposal.gaps.includes('DIRTY_WORKTREE_NOT_DELIVERED'))
  assert.equal(localCalls.length, 0, 'metadata local change does not touch git reader')

  // Opt-in registered alias read through injected C02 local port
  const res2 = await previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({
    local: {alias: 'ws-registered', read: true},
  }), {origin: ORIGIN})
  assert.equal(localCalls.length, 1)
  assert.equal(localCalls[0].alias, 'ws-registered')
  assert.equal(localCalls[0].scope.actor, 'u1')
  assert.ok(res2.items.some(i => i.sourceKind === 'worktree' && i.difference.dirtyPaths.includes('src/dirty-from-git.ts')))

  // Unsafe alias and unknown rootPath rejected before any local port invocation
  for (const badLocal of [
    {alias: 'C:/Users/cc', dirty: true},
    {alias: '../outside', dirty: true},
    {alias: '/abs/path', dirty: true},
    {alias: 'a/b', dirty: true},
    {alias: 'ws-ok', rootPath: '/etc', dirty: true},
  ]) {
    await assert.rejects(
      previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({local: badLocal}), {origin: ORIGIN}),
      err => { assert.equal(err.status, 422); return true },
    )
  }
  assert.equal(localCalls.length, 1, 'unsafe aliases never reach local git port')
})

test('auth, session, origin, version, repository and ref ACL boundaries enforced; sensitive labels never leak', async () => {
  const {ports} = makePorts()
  await assertRefusal(previewContinuityReceipt(ports, ctxFor(null), previewRequest({source: PR_URL}), {origin: ORIGIN}), 401, 'SESSION_REQUIRED')
  await assertRefusal(previewContinuityReceipt(ports, ctxFor('u1', {request: {origin: 'https://evil.example'}}), previewRequest({source: PR_URL}), {origin: ORIGIN}), 403, 'ORIGIN_REFUSED')
  await assertRefusal(previewContinuityReceipt(ports, ctxFor('stranger'), previewRequest({source: PR_URL}), {origin: ORIGIN}), 404, 'NOT_FOUND')
  await assertRefusal(previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({scope: {...SCOPE, versionId: 'v-nope'}, source: PR_URL}), {origin: ORIGIN}), 422, 'VERSION_UNKNOWN')
  await assertRefusal(previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({scope: {...SCOPE, repoId: 'r-other'}, source: PR_URL}), {origin: ORIGIN}), 422, 'REPOSITORY_OUT_OF_SCOPE')

  // Session writer overrides ctx.actor
  const sessPorts = {
    ...ports,
    projects: {
      ...ports.projects,
      access: async (pid, who) => (pid === 'p1' && (who === 'u1' || who === 'u-session-authority') ? 'write' : null),
    },
    sessions: {writer: async () => ({account: {accountId: 'u-session-authority'}}), live: async () => ({account: {accountId: 'u-session-authority'}})},
  }
  const sRes = await previewContinuityReceipt(sessPorts, ctxFor('u1'), previewRequest({source: PR_URL}), {origin: ORIGIN})
  assert.equal(sRes.proposal.scope.actor, 'u-session-authority')

  // ACL-denied and private receipt links filtered from output, observations, clues and persisted storage
  const store = createMemoryReceiptPreviewStore()
  const aclPorts = {
    ...ports,
    storage: store,
    canReadRef: async (subject, ref) => ref.refId !== DENIED_REF.refId,
  }
  const aclRes = await previewContinuityReceipt(aclPorts, ctxFor('u1'), previewRequest({
    handoffId: 'ho-c05-0001',
    receipt: makeReceipt({links: [PUBLIC_REF, DENIED_REF, PRIVATE_REF]}),
  }), {origin: ORIGIN})
  const serialized = JSON.stringify(aclRes) + JSON.stringify(store.allClues())
  for (const bad of [DENIED_REF.label, DENIED_REF.refId, DENIED_REF.digest, PRIVATE_REF.label, PRIVATE_REF.refId]) {
    assert.ok(!serialized.includes(bad), 'filtered ref leaked: ' + bad)
  }
  assert.ok(serialized.includes(PUBLIC_REF.refId) || aclRes.items.some(i => i.sourceKind === 'receipt'))
  assert.ok(aclRes.refsFiltered >= 2)

  // Injected C02 GitHub reader resolves PR content; reference placeholder deduped by stableId
  let ghCalled = 0
  const ghPorts = {
    ...ports,
    github: {
      read: async input => {
        ghCalled++
        assert.equal(input.scope.actor, 'u1')
        assert.ok(Array.isArray(input.sources))
        const obs = makeObservation({
          sourceKind: 'pr', stableId: 'github:pr:kaicreator-mm/tally:905', sourceRevision: H2,
          observedAt: NOW, scope: input.scope, locator: 'repos/kaicreator-mm%2Ftally/pulls/905',
          coverage: emptyCoverage(),
          facts: {kind: 'pr', number: 905, state: 'open', title: '外部回交与差异预览', repository: REPO, headSha: H1},
        })
        return {
          schemaVersion: 1, observations: [obs], coverage: emptyCoverage(), watermarkCandidate: null,
          canAdvanceWatermark: false, mappingFrozen: false, headSha: H1, treeSha: T1, baseSha: null,
          sourceDigest: 'b'.repeat(64), diagnostics: [],
        }
      },
    },
  }
  const ghRes = await previewContinuityReceipt(ghPorts, ctxFor('u1'), previewRequest({source: PR_URL}), {origin: ORIGIN})
  assert.equal(ghCalled, 1)
  const ghPrItems = ghRes.items.filter(i => i.sourceKind === 'pr' && i.sourceId === 'github:pr:kaicreator-mm/tally:905')
  assert.equal(ghPrItems.length, 1, 'remote PR observation and URL placeholder deduped to one item')
  assert.equal(ghPrItems[0].basis, 'REGISTERED')
  assert.ok(!ghPrItems[0].missing.includes('REMOTE_SOURCE_NOT_FETCHED'), 'resolved PR not marked unfetched')
})

test('C05 modules never execute external commands, fetch arbitrary URLs or touch dispatch/apply; browser-safe report.ts', () => {
  const reportSrc = readFileSync(join(root, 'packages/tally-engineering-business/src/continuity/report.ts'), 'utf8')
  const receiptSrc = readFileSync(join(root, 'apps/tally-host/src/continuity/receipt.ts'), 'utf8')
  const previewSrc = readFileSync(join(root, 'apps/tally-web/src/features/v220/continuity/Preview.tsx'), 'utf8')
  const receiptTsxSrc = readFileSync(join(root, 'apps/tally-web/src/features/v220/continuity/Receipt.tsx'), 'utf8')

  const pureBusinessSrc = reportSrc.split('// ---- HTTP client ports')[0]
  assert.ok(pureBusinessSrc.length > reportSrc.length * 0.8)
  for (const [name, src] of [['report.ts pure logic', pureBusinessSrc], ['receipt.ts', receiptSrc]]) {
    assert.ok(!src.includes('child_process'), name + ' must not import child_process')
    assert.ok(!/\bexecSync\s*\(|\bspawnSync\s*\(|\bfetch\s*\(/.test(src), name + ' must not run shell or fetch URLs')
    assert.ok(!/\.dispatch\s*\(|\.apply\s*\(|\.claim\s*\(/.test(src), name + ' must not dispatch/apply/claim')
  }
  // Web HTTP adapter only talks to fixed /continuity/receipt path, never to report-supplied URLs.
  assert.ok(reportSrc.includes('fetchFn(fullPath + querySuffix'))
  assert.equal((reportSrc.match(/\bfetch\s*\(/g) || []).length, 1)
  assert.ok(!/from\s+['"]node:/.test(reportSrc), 'report.ts must be browser-safe without node: imports')
  assert.ok(!/from\s+['"]\.\/(reconcile|impact)\.ts['"]/.test(reportSrc), 'report.ts must not pull node:crypto reconcile/impact graph')
  assert.ok(!reportSrc.includes('teams/evidence') && !reportSrc.includes('teams/index'), 'report.ts must not pull teams codec modules')
  for (const [name, src] of [['Preview.tsx', previewSrc], ['Receipt.tsx', receiptTsxSrc]]) {
    assert.ok(!src.includes('dangerouslySetInnerHTML'), name + ' must not render raw HTML')
    assert.ok(!src.includes('.innerHTML'), name + ' must not write innerHTML')
  }
})
