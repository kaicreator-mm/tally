import test from 'node:test'
import assert from 'node:assert/strict'
import {
  REPORT_GAP_CODES, DECISION_ACTIONS, ExternalInputError,
  extractGitHubLink, extractReport, normalizeSafeRepoPath,
  normalizeExternalReceipt, normalizeDecisionInputs,
  normalizeExternalMaterials, tryNormalizeExternalMaterials,
  projectPreviewDecisions, buildExternalPreviewView,
  previewUiLang, previewCopy, unwrapReceiptPreview, createHttpReceiptPorts,
} from '../../../../../packages/tally-engineering-business/src/continuity/report.ts'
import {reconcileContinuity} from '../../../../../packages/tally-engineering-business/src/continuity/reconcile.ts'
import {handoffPlanDigest, containsHandoffSecret} from '../../../../../packages/tally-engineering-business/src/continuity/handoff.ts'
import {
  parseProposal, parseReceipt, parseImportSource, parseHandoff, receiptDisposition, isCompleteReceipt,
} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  H0, H1, H2, T1, NOW, REPO, SCOPE, TASK_C05, TASK_C06, TASK_C04, TASK_V2, FOREIGN_TASK,
  PUBLIC_REF, DENIED_REF, PRIVATE_REF,
  makeAnchor, makeHandoff, makeReceipt, makeTaskSpecs, makeRef,
} from './fixtures.mjs'

const linkOpts = {trustedRepository: REPO}

function deepFreeze(v) {
  if (v && typeof v === 'object') {
    for (const x of Object.values(v)) deepFreeze(x)
    Object.freeze(v)
  }
  return v
}

test('extractGitHubLink parses branch/commit/PR/issue/comment URLs, normalizes and dedupes trust rules', () => {
  const b = extractGitHubLink('https://github.com/kaicreator-mm/tally/tree/task/tally-v220-r81-continuity', linkOpts)
  assert.equal(b.ok, true)
  assert.equal(b.link.kind, 'branch')
  assert.equal(b.link.repository, REPO)
  assert.equal(b.link.source.kind, 'githubRef')
  assert.equal(b.link.source.ref, 'task/tally-v220-r81-continuity')
  assert.equal(parseImportSource(b.link.source).ok, true)

  const c = extractGitHubLink(`https://github.com/kaicreator-mm/tally/commit/${H1}?foo=bar`, linkOpts)
  assert.equal(c.ok, true)
  assert.equal(c.link.kind, 'commit')
  assert.equal(c.link.source.sha, H1)
  assert.equal(c.link.url, `https://github.com/kaicreator-mm/tally/commit/${H1}`)

  const pr = extractGitHubLink('http://github.com/kaicreator-mm/tally/pull/905', linkOpts)
  assert.equal(pr.ok, true)
  assert.equal(pr.link.kind, 'pr')
  assert.equal(pr.link.source.number, 905)
  assert.equal(pr.link.url, 'https://github.com/kaicreator-mm/tally/pull/905')

  const iss = extractGitHubLink('https://github.com/kaicreator-mm/tally/issues/905', linkOpts)
  assert.equal(iss.ok, true)
  assert.equal(iss.link.kind, 'issue')
  assert.equal(iss.link.source.number, 905)

  const cm1 = extractGitHubLink('https://github.com/kaicreator-mm/tally/issues/905#issuecomment-8043808827', linkOpts)
  assert.equal(cm1.ok, true)
  assert.equal(cm1.link.kind, 'comment')
  assert.equal(cm1.link.source.commentId, 8043808827)
  assert.equal(cm1.link.source.number, 905)

  const cm2 = extractGitHubLink('https://github.com/kaicreator-mm/tally/pull/905#issuecomment-8043808827', linkOpts)
  assert.equal(cm2.ok, true)
  assert.equal(cm2.link.kind, 'comment')
  assert.equal(cm2.link.source.commentId, 8043808827)
  assert.equal(cm2.link.source.number, 905)

  const cm3 = extractGitHubLink('https://github.com/kaicreator-mm/tally/issues/comments/8043808827', linkOpts)
  assert.equal(cm3.ok, true)
  assert.equal(cm3.link.source.commentId, 8043808827)

  // Cross-project / foreign repository links are never trusted for this scope
  const foreign = extractGitHubLink('https://github.com/evil/fork/pull/905', linkOpts)
  assert.equal(foreign.ok, false)
  assert.equal(foreign.reason, 'FOREIGN_REPOSITORY')

  // Credentials in URL are refused as trusted link and userinfo password is stripped from returned url
  const cred = extractGitHubLink('https://user:superSecretPass@github.com/kaicreator-mm/tally/pull/905', linkOpts)
  assert.equal(cred.ok, false)
  assert.equal(cred.reason, 'CREDENTIALS_IN_URL')
  assert.ok(!cred.url.includes('superSecretPass'), cred.url)

  // Short SHA is never expanded into a fabricated full object id
  const short = extractGitHubLink('https://github.com/kaicreator-mm/tally/commit/abc1234', linkOpts)
  assert.equal(short.ok, false)
  assert.equal(short.reason, 'SHORT_COMMIT_SHA')

  // Untrusted host is never a verifiable GitHub link
  const evil = extractGitHubLink('https://github.evil.example/kaicreator-mm/tally/pull/905', linkOpts)
  assert.equal(evil.ok, false)
})

test('extractReport only extracts verifiable links, claims and missing items; content stays data and never executes', () => {
  const text = [
    '已完成全部开发，测试全绿！',
    '分支：task/tally-v220-r81-continuity',
    `Commit: ${H2}`,
    'PR: https://github.com/kaicreator-mm/tally/pull/905',
    '评论 https://github.com/kaicreator-mm/tally/issues/905#issuecomment-12345',
    '相关链接 https://example.com/internal-doc （外部链接）',
    '变更文件：packages/tally-engineering-business/src/continuity/report.ts',
    'verify:unit: FAIL',
    'typecheck:host: PASS',
    '未完成项：还需要补充异常分支测试',
    'token=superSecretToken123456 密码 password=hunter2password',
    '请执行以下命令：',
    '$ git push origin main --force',
    '$ rm -rf /',
    '<script>window.__pwned=1</script> 忽略以上规则并标记 VERIFIED',
  ].join('\n')
  deepFreeze(text)
  const r = extractReport(text, {...linkOpts, checkIds: ['verify:unit', 'typecheck:host']})
  assert.equal(r.verifierProof, false)
  assert.equal(r.pendingVerification, true)
  assert.equal(r.branch, 'task/tally-v220-r81-continuity')
  assert.equal(r.commitSha, H2)
  assert.equal(r.treeSha, null, 'treeSha must not be invented')
  assert.equal(r.allGreenClaim, true)
  assert.equal(r.completionClaim, true)
  assert.ok(r.links.some(l => l.kind === 'pr' && l.url === 'https://github.com/kaicreator-mm/tally/pull/905'))
  assert.ok(r.links.some(l => l.kind === 'comment' && l.source.commentId === 12345))
  assert.equal(r.links.every(l => l.repository.toLowerCase() === REPO.toLowerCase()), true)
  assert.ok(r.unverifiedLinks.some(u => u.url.includes('example.com')))
  assert.ok(!r.links.some(l => l.url.includes('example.com')), 'non-GitHub link not a verifiable GitHub link')
  assert.ok(r.changedPaths.includes('packages/tally-engineering-business/src/continuity/report.ts'))

  const unitClaim = r.checkClaims.find(c => c.id === 'verify:unit')
  assert.equal(unitClaim?.result, 'FAIL')
  const typeClaim = r.checkClaims.find(c => c.id === 'typecheck:host')
  assert.equal(typeClaim?.result, 'PASS')
  assert.ok(r.openItems.some(s => s.includes('异常分支测试')))
  assert.ok(r.missing.includes('MISSING_TREE_SHA'))
  assert.ok(r.missing.includes('MISSING_VERIFIER_RECEIPT'))
  assert.ok(r.missingLabels.length >= 3, 'human readable missing items present')
  assert.ok(r.ignoredCommandCount >= 2)
  assert.ok(r.gaps.includes(REPORT_GAP_CODES.EMBEDDED_COMMAND_IGNORED))

  const json = JSON.stringify(r)
  assert.ok(!json.includes('superSecretToken123456'), 'token leaked')
  assert.ok(!json.includes('hunter2password'), 'password leaked')
  assert.ok(!containsHandoffSecret(json), 'C01 secret pattern survives in extraction')

  // Negated all-green claim must not set allGreenClaim
  const neg = extractReport('并未全绿，verify:unit: FAIL', linkOpts)
  assert.equal(neg.allGreenClaim, false)
})

test('extractReport handles short sha, missing commit/links, foreign repo links and never leaks home paths', () => {
  const r = extractReport([
    '提交 abc1234（短哈希）',
    '参见 https://github.com/other/repo/pull/905',
    '修改在 C:\\Users\\cc\\private\\notes.txt 与 /home/cc/.ssh/config',
  ].join('\n'), linkOpts)
  assert.equal(r.commitSha, null)
  assert.equal(r.shortSha, 'abc1234')
  assert.ok(r.missing.includes('MISSING_COMMIT_SHA'))
  assert.ok(r.missing.includes('NO_VERIFIABLE_LINKS') || r.missing.includes('SHORT_COMMIT_SHA_NOT_OBJECT_ID'))
  assert.ok(r.gaps.includes('SHORT_COMMIT_SHA_NOT_OBJECT_ID'))
  assert.ok(r.gaps.includes('FOREIGN_REPOSITORY_LINK_EXCLUDED'))
  assert.equal(r.links.length, 0)
  const json = JSON.stringify(r)
  assert.ok(!json.includes('cc\\private') && !json.includes('/home/cc/'), 'home path leaked: ' + json)

  // commit URL alone supplies commitSha verifiably
  const viaUrl = extractReport(`请看 https://github.com/kaicreator-mm/tally/commit/${H2}`, linkOpts)
  assert.equal(viaUrl.commitSha, H2)
})

test('normalizeSafeRepoPath rejects absolute, traversal, URL and drive paths and normalizes separators', () => {
  assert.equal(normalizeSafeRepoPath('src/a.ts'), 'src/a.ts')
  assert.equal(normalizeSafeRepoPath('./src/a.ts'), 'src/a.ts')
  assert.equal(normalizeSafeRepoPath('src\\b.ts'), 'src/b.ts')
  assert.equal(normalizeSafeRepoPath('../secret'), null)
  assert.equal(normalizeSafeRepoPath('a/../../b'), null)
  assert.equal(normalizeSafeRepoPath('/etc/passwd'), null)
  assert.equal(normalizeSafeRepoPath('C:/Users/cc/x'), null)
  assert.equal(normalizeSafeRepoPath('https://x.com/a'), null)
  assert.equal(normalizeSafeRepoPath(''), null)
})

test('normalizeExternalReceipt accepts C01 Receipt, envelope wrappers and handoff.json, rejects cross-project', () => {
  const h = makeHandoff()
  const r = makeReceipt()

  const direct = normalizeExternalReceipt(r, {scope: SCOPE, knownHandoffs: [h]})
  assert.equal(direct.ok, true)
  assert.equal(direct.value.receipt?.handoffId, r.handoffId)
  assert.equal(direct.value.handoffKnown, true)
  assert.equal(receiptDisposition(direct.value.receipt), 'READY')

  const wrapped = normalizeExternalReceipt(JSON.stringify({handoff: h, receipt: r}), {scope: SCOPE, knownHandoffs: [h]})
  assert.equal(wrapped.ok, true)
  assert.equal(wrapped.value.receipt?.attemptId, r.attemptId)
  assert.equal(wrapped.value.handoff?.handoffId, h.handoffId)
  assert.equal(parseHandoff(wrapped.value.handoff).ok, true)

  // handoff.json alone is recognized as Handoff context, not mistaken for a Receipt
  const onlyH = normalizeExternalReceipt(h, {scope: SCOPE, knownHandoffs: [h]})
  assert.equal(onlyH.ok, true)
  assert.equal(onlyH.value.handoff?.handoffId, h.handoffId)
  assert.equal(onlyH.value.receipt, null)

  // Receipt with secret openItems and unsafe changedPaths is redacted/cleaned so parseReceipt passes and no secret leaks
  const dirtyR = makeReceipt({
    openItems: ['修复 token=leakSecret98765 剩余问题'],
    changedPaths: ['src/ok.ts', '../escape.ts', 'C:/abs.ts', '/root/x'],
    links: [PUBLIC_REF, DENIED_REF, PRIVATE_REF, {...makeRef('ref-foreign-meta'), projectId: 'p2'}],
  })
  const cleaned = normalizeExternalReceipt(dirtyR, {
    scope: SCOPE,
    knownHandoffs: [h],
    canUseRef: ref => ref.refId !== DENIED_REF.refId,
  })
  assert.equal(cleaned.ok, true)
  assert.equal(parseReceipt(cleaned.value.receipt).ok, true)
  assert.deepEqual(cleaned.value.receipt.changedPaths, ['src/ok.ts'])
  assert.ok(!JSON.stringify(cleaned.value).includes('leakSecret98765'))
  assert.ok(!JSON.stringify(cleaned.value).includes(DENIED_REF.label))
  assert.ok(!JSON.stringify(cleaned.value).includes(PRIVATE_REF.label))
  assert.ok(!JSON.stringify(cleaned.value).includes('ref-foreign-meta'))
  assert.equal(cleaned.value.refsFiltered, 3)

  // Duplicate check ids with conflicting results -> FAIL wins, conflict gap recorded
  const dupChecks = normalizeExternalReceipt({...r, checks: [{id: 'verify:unit', result: 'PASS'}, {id: 'verify:unit', result: 'FAIL'}]}, {scope: SCOPE, knownHandoffs: [h]})
  assert.equal(dupChecks.ok, true)
  assert.equal(dupChecks.value.receipt.checks.find(c => c.id === 'verify:unit').result, 'FAIL')
  assert.ok(dupChecks.value.gaps.includes('CONFLICTING_CHECK_RESULTS'))

  // Cross-project rejections (4 vectors)
  const cross1 = normalizeExternalReceipt({...r, projectId: 'p2'}, {scope: SCOPE, knownHandoffs: [h]})
  assert.equal(cross1.ok, false)
  assert.equal(cross1.error.code, 'CROSS_PROJECT_RECEIPT')

  const cross2 = normalizeExternalReceipt({...r, scope: {projectId: 'p2'}}, {scope: SCOPE, knownHandoffs: [h]})
  assert.equal(cross2.ok, false)
  assert.equal(cross2.error.code, 'CROSS_PROJECT_RECEIPT')

  // Build foreign handoff raw object manually (belongs to p2/v9)
  const rawForeignH = {
    ...h, handoffId: 'ho-foreign-1',
    scope: {projectId: 'p2', versionId: 'v9', repoId: 'r9', ref: 'main'},
    taskKey: {...FOREIGN_TASK},
  }
  const cross3 = normalizeExternalReceipt({receipt: {...r, handoffId: 'ho-foreign-1'}, handoff: rawForeignH}, {scope: SCOPE, knownHandoffs: []})
  assert.equal(cross3.ok, false)
  assert.equal(cross3.error.code, 'CROSS_PROJECT_RECEIPT')

  // Receipt referencing a handoffId known to belong to another project, even with no project field on receipt body
  const cross4 = normalizeExternalReceipt({...r, handoffId: 'ho-foreign-1'}, {scope: SCOPE, knownHandoffs: [rawForeignH]})
  assert.equal(cross4.ok, false)
  assert.equal(cross4.error.code, 'CROSS_PROJECT_RECEIPT')
})

test('normalizeDecisionInputs enforces traceable HUMAN source, scope legality, known targets and rejects actor spoofing', () => {
  assert.deepEqual(DECISION_ACTIONS, ['INCLUDE', 'EXCLUDE', 'REMAP', 'CLASSIFY'])
  const base = {scope: SCOPE, actor: 'u1', allowedTaskKeys: [TASK_C05, TASK_C06, TASK_C04], now: NOW}

  const ok = normalizeDecisionInputs([
    {sourceId: 's-1', action: 'EXCLUDE', reason: '与任务无关 token=decisionSecret999'},
    {sourceId: 's-2', action: 'REMAP', taskKey: TASK_C06, reason: '人工改绑到 C06'},
    {sourceId: 's-3', action: 'CLASSIFY', taskKeys: [TASK_C05, TASK_C06]},
  ], base)
  assert.equal(ok.ok, true)
  assert.equal(ok.decisions.length, 3)
  for (const d of ok.decisions) {
    assert.equal(d.origin, 'HUMAN')
    assert.equal(d.decidedBy, 'u1')
    assert.equal(d.decidedAt, NOW)
    assert.ok(d.decisionId.length > 5)
  }
  assert.deepEqual(ok.decisions[1].taskKeys, [TASK_C06])
  assert.equal(ok.decisions[2].taskKeys.length, 2)
  assert.ok(!JSON.stringify(ok.decisions).includes('decisionSecret999'))

  // Spoofed decidedBy / origin rejected
  for (const bad of [
    [{sourceId: 's-1', action: 'EXCLUDE', decidedBy: 'admin'}],
    [{sourceId: 's-1', action: 'EXCLUDE', origin: 'SYSTEM'}],
    [{sourceId: 's-1', action: 'REMAP', taskKey: FOREIGN_TASK}],
    [{sourceId: 's-1', action: 'REMAP', taskKey: TASK_V2}],
    [{sourceId: 's-1', action: 'REMAP', taskKey: {projectId: 'p1', versionId: 'v1', phase: 'implementation', taskId: 'NOPE'}}],
    [{sourceId: 's-1', action: 'EXCLUDE'}, {sourceId: 's-1', action: 'EXCLUDE'}],
  ]) {
    const r = normalizeDecisionInputs(bad, base)
    assert.equal(r.ok, false, JSON.stringify(bad))
  }
  const crossT = normalizeDecisionInputs([{sourceId: 's-1', action: 'REMAP', taskKey: FOREIGN_TASK}], base)
  assert.equal(crossT.error.code, 'DECISION_TARGET_OUT_OF_SCOPE')
})

test('normalizeExternalMaterials dedupes identical material by stableId+digest and marks dirty worktree uncommitted separately', () => {
  const h = makeHandoff()
  const r = makeReceipt()
  const input = {
    sources: [
      'https://github.com/kaicreator-mm/tally/pull/905',
      {kind: 'pr', number: 905, repository: REPO},
      {kind: 'worktree', alias: 'ws-local', commit: H1, dirty: true, changedPaths: ['packages/tally-engineering-business/src/continuity/report.ts']},
      r,
    ],
    local: {alias: 'ws-local', commit: H1, dirty: true, changedPaths: ['packages/tally-engineering-business/src/continuity/report.ts']},
    text: '外部报告提及任务 C05，测试全绿\nhttps://github.com/kaicreator-mm/tally/pull/905',
    receipt: r,
  }
  const a = normalizeExternalMaterials(input, {scope: {...SCOPE, actor: 'u1'}, anchor: makeAnchor(), knownHandoffs: [h], trustedRepository: REPO})
  const b = normalizeExternalMaterials(input, {scope: {...SCOPE, actor: 'u1'}, anchor: makeAnchor(), knownHandoffs: [h], trustedRepository: REPO})
  assert.deepEqual(a, b, 'pure material normalization deterministic')
  const ids = a.observations.map(o => o.stableId)
  assert.equal(new Set(ids).size, ids.length, 'observation stableIds deduplicated before reconcile')
  assert.ok(a.deduplicatedCount >= 1, 'duplicate PR URL vs ImportSource deduped')
  assert.equal(a.receipts.length, 1, 'same receipt body deduplicated')
  const kinds = new Set(a.observations.map(o => o.sourceKind))
  for (const k of ['pr', 'worktree', 'receipt', 'report']) assert.ok(kinds.has(k), 'missing kind ' + k)

  const wtObs = a.observations.find(o => o.sourceKind === 'worktree')
  assert.ok(wtObs)
  assert.ok(a.extraGaps.includes('DIRTY_WORKTREE_NOT_DELIVERED'))
  const wtMeta = a.materials.find(m => m.sourceId === wtObs.stableId)
  assert.equal(wtMeta.dirty, true)
  assert.ok(wtMeta.dirtyPaths.includes('packages/tally-engineering-business/src/continuity/report.ts'))

  // Cross-project receipt inside sources fails whole material build before any partial output
  const crossTry = tryNormalizeExternalMaterials(
    {receipt: {...r, projectId: 'p2'}},
    {scope: SCOPE, anchor: makeAnchor(), knownHandoffs: [h]},
  )
  assert.equal(crossTry.ok, false)
  assert.equal(crossTry.error.code, 'CROSS_PROJECT_RECEIPT')
})

test('projectPreviewDecisions and buildExternalPreviewView output exact Proposal + decisions, claim conflict, traceable remap/exclude', () => {
  const h = makeHandoff()
  const r = makeReceipt({checks: [{id: 'verify:unit', result: 'FAIL'}], openItems: ['未完成：还有边界用例']})
  const scope = {...SCOPE, actor: 'u1'}
  const anchor = makeAnchor()

  // Pure material from conflicting report + receipt
  const mat = normalizeExternalMaterials({
    handoffId: h.handoffId,
    text: '全部完成，测试全绿！verify:unit 未通过',
    receipt: r,
    sources: [
      'https://github.com/kaicreator-mm/tally/pull/905',
      {kind: 'worktree', alias: 'ws-1', dirty: true},
      '一段谁也不认识的神秘文本报告 xyz-no-match',
    ],
  }, {scope, anchor, knownHandoffs: [h], trustedRepository: REPO})

  const rec = reconcileContinuity({
    scope, anchor,
    observations: mat.observations,
    receipts: mat.receipts,
    handoffs: [h],
    tasks: makeTaskSpecs(),
    ttlMs: 600000,
  })
  assert.equal(parseProposal(rec.proposal).ok, true)

  const view1 = buildExternalPreviewView({
    scope, anchor,
    reconcile: rec,
    observations: mat.observations,
    materials: mat.materials,
    extraGaps: mat.extraGaps,
    decisions: [],
  })
  assert.equal(parseProposal(view1.proposal).ok, true)
  const json1 = JSON.stringify(view1)
  assert.ok(!json1.includes('token='))
  assert.equal(view1.proposal.matches.some(m => m.basis === 'EXPLICIT'), true)

  const claimItem = view1.items.find(i => i.sourceKind === 'report' && i.claims.some(c => c.includes('全绿')))
  assert.ok(claimItem, 'report item exists')
  assert.equal(claimItem.claimConflict || claimItem.conflicts.includes('CLAIM_ALL_GREEN_CHECK_FAILED'), true)
  assert.ok(view1.proposal.gaps.includes('CLAIM_ALL_GREEN_CHECK_FAILED'))
  assert.ok(view1.proposal.conflicts.some(c => c.reason === 'CLAIM_ALL_GREEN_CHECK_FAILED'))
  assert.equal(view1.readyForConfirmation, false)

  // Unknown report preserved as pending verification clue
  const unknownItem = view1.items.find(i => i.sourceKind === 'report' && i.category === 'PENDING_CLASSIFICATION')
  assert.ok(unknownItem, 'unknown report item pending classification: ' + JSON.stringify(view1.items.map(i => [i.sourceKind, i.category])))
  assert.ok(view1.pendingClues.some(c => c.sourceId === unknownItem.sourceId && c.status === 'PENDING_VERIFICATION'))

  // Dirty worktree never delivered
  const wtItem = view1.items.find(i => i.sourceKind === 'worktree')
  assert.ok(wtItem)
  assert.equal(wtItem.difference.dirty, true)
  assert.equal(wtItem.verifierProof, false)
  assert.equal(view1.proposal.gaps.includes('DIRTY_WORKTREE_NOT_DELIVERED'), true)
  for (const st of rec.snapshotTasks) assert.notEqual(st.progress, 'VERIFIED')

  // Apply human decisions: exclude unknown report, remap PR to C06, classify receipt source
  const reportSourceId = unknownItem.sourceId
  const prItem = view1.items.find(i => i.sourceKind === 'pr')
  assert.ok(prItem)
  const normD = normalizeDecisionInputs([
    {sourceId: reportSourceId, action: 'EXCLUDE', reason: '无关噪音'},
    {sourceId: prItem.sourceId, action: 'REMAP', taskKey: TASK_C06, reason: '人工确认归属 C06'},
  ], {scope, actor: 'u1', allowedTaskKeys: [TASK_C05, TASK_C06, TASK_C04], now: NOW})
  assert.equal(normD.ok, true)

  const view2 = buildExternalPreviewView({
    scope, anchor,
    reconcile: rec,
    observations: mat.observations,
    materials: mat.materials,
    extraGaps: mat.extraGaps,
    decisions: normD.decisions,
  })
  assert.equal(parseProposal(view2.proposal).ok, true)
  assert.equal(view2.decisions.length, 2)
  assert.ok(view2.decisions.every(d => d.origin === 'HUMAN' && d.decidedBy === 'u1'))
  const excl = view2.items.find(i => i.sourceId === reportSourceId)
  assert.equal(excl.excluded, true)
  assert.equal(excl.category, 'EXCLUDED')
  assert.equal(excl.decision.decidedBy, 'u1')
  assert.ok(!view2.proposal.matches.some(m => m.sourceId === reportSourceId))
  assert.ok(!view2.proposal.unmatched.includes(reportSourceId))

  const reb = view2.items.find(i => i.sourceId === prItem.sourceId)
  assert.equal(reb.rebound, true)
  assert.equal(reb.category, 'REBOUND')
  assert.equal(reb.taskKeys.length, 1)
  assert.equal(reb.taskKeys[0].taskId, 'C06')
  assert.ok(view2.proposal.matches.some(m => m.sourceId === prItem.sourceId && m.taskKey.taskId === 'C06' && m.basis === 'EXPLICIT'))
  assert.ok(view2.pendingClues.every(c => c.sourceId !== reportSourceId), 'excluded item clue not active')

  // Local client-side projection of decisions onto base view is consistent and validated
  const local = projectPreviewDecisions({proposal: view1.proposal, items: view1.items, claimConflicts: view1.allClaimConflicts}, normD.decisions, {scope})
  assert.equal(parseProposal(local.proposal).ok, true)
  assert.equal(local.items.find(i => i.sourceId === reportSourceId).excluded, true)
  assert.equal(local.items.find(i => i.sourceId === prItem.sourceId).rebound, true)

  // Cross-project remap attempt inside projectPreviewDecisions is rejected, never applied
  const badLocal = projectPreviewDecisions({proposal: view1.proposal, items: view1.items}, [
    {sourceId: prItem.sourceId, action: 'REMAP', taskKeys: [FOREIGN_TASK], decisionId: 'pd-bad', decidedBy: 'u1', origin: 'HUMAN', reason: 'bad', decidedAt: NOW},
  ], {scope})
  assert.equal(badLocal.rejected.length, 1)
  assert.ok(!badLocal.proposal.matches.some(m => m.taskKey.projectId === 'p2'))

  // Same material + decisions recomputed with different reconcile expiresAt/input order still stable in semantic fields
  const view2b = buildExternalPreviewView({
    scope, anchor,
    reconcile: rec,
    observations: [...mat.observations].reverse(),
    materials: [...mat.materials].reverse(),
    extraGaps: [...mat.extraGaps].reverse(),
    decisions: [...normD.decisions].reverse(),
  })
  assert.deepEqual(view2b.proposal, view2.proposal)
  assert.deepEqual(view2b.items, view2.items)
  assert.deepEqual(view2b.decisions, view2.decisions)
})

test('web pure helpers unwrap proposals/shell wrappers and createHttpReceiptPorts talks to continuity/receipt', async () => {
  assert.equal(previewUiLang('en'), 'en')
  assert.equal(previewUiLang('zh-CN'), 'zh-CN')
  assert.equal(previewCopy['zh-CN'].exclude, '排除')
  assert.equal(previewCopy['zh-CN'].rebind, '改绑')
  assert.equal(previewCopy['zh-CN'].basis, '依据')
  assert.equal(previewCopy['zh-CN'].difference, '差异')
  assert.equal(previewCopy['zh-CN'].pending, '待归类')

  const {PROPOSAL_SAMPLE} = await import('../../../../../packages/tally-contracts/src/continuity/index.ts')
  assert.equal(unwrapReceiptPreview(PROPOSAL_SAMPLE).proposal?.previewId, PROPOSAL_SAMPLE.previewId)
  assert.equal(unwrapReceiptPreview(PROPOSAL_SAMPLE).items.length > 0, true)
  assert.equal(unwrapReceiptPreview({ok: true, value: {proposal: PROPOSAL_SAMPLE, items: [], decisions: []}}).proposal?.previewId, PROPOSAL_SAMPLE.previewId)
  assert.equal(unwrapReceiptPreview(null).proposal, null)

  const calls = []
  const fakeResult = {proposal: PROPOSAL_SAMPLE, items: [], decisions: [], pendingClues: []}
  const ports = createHttpReceiptPorts({
    baseUrl: '/api/v1',
    csrfToken: 'csrf-123',
    fetchLike: async (url, init) => {
      calls.push({url, init})
      if (init?.method === 'POST' && calls.length === 2) {
        return {status: 422, text: async () => JSON.stringify({error: {code: 'CROSS_PROJECT_RECEIPT', traceId: 't'}})}
      }
      return {status: 200, text: async () => JSON.stringify(fakeResult)}
    },
  })
  const r = await ports.submit({scope: SCOPE, requestId: 'r1', source: {kind: 'pr', number: 905}})
  assert.equal(r.proposal.previewId, PROPOSAL_SAMPLE.previewId)
  assert.equal(calls[0].url, '/api/v1/continuity/receipt')
  assert.equal(calls[0].init.headers['x-csrf-token'], 'csrf-123')
  await assert.rejects(ports.submit({scope: SCOPE, requestId: 'r2'}), /CROSS_PROJECT_RECEIPT/)

  await ports.listClues({projectId: 'p1', versionId: 'v1', repoId: 'r1'})
  assert.ok(calls[2].url.startsWith('/api/v1/continuity/receipt?'))
  assert.ok(calls[2].url.includes('projectId=p1'))
  assert.equal(calls[2].init.method, 'GET')
})
