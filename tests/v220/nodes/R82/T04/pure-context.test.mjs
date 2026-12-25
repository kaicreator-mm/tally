import test from 'node:test'
import assert from 'node:assert/strict'

import {
  parseExchangeContextPreviewRequest, parseExchangeContextVerifyRequest, parseExchangeContextQuery,
  EXCHANGE_CONTEXT_SOURCES,
} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  evaluateCommitFreshness, selectContextEvidence, historyModeBanner, decorateHandoffPackageForPinnedContext,
  HISTORICAL_COMMIT_GAP,
} from '../../../../../packages/tally-engineering-business/src/continuity/exchange-context.ts'
import {buildHandoffPackage} from '../../../../../packages/tally-engineering-business/src/continuity/handoff.ts'
import {sha40, sha256, REPO_SLUG} from './helpers.mjs'

const C1 = sha40('t04-c1'), C2 = sha40('t04-c2'), T1 = sha40('t04-t1'), T2 = sha40('t04-t2')
const TK = {projectId: 'p1', versionId: 'v1', phase: 'implementation', taskId: 'T04'}

function baseReq(over = {}) {
  return {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'task/tally-v220-r82-exchange', commit: C1, requestId: 'req-t04-1', ...over}
}

test('contracts: parseExchangeContextPreviewRequest accepts logical scope/manual commit and push receipt, normalizes refs/heads', () => {
  assert.ok(EXCHANGE_CONTEXT_SOURCES.includes('push-receipt'))
  assert.ok(EXCHANGE_CONTEXT_SOURCES.includes('manual'))

  const r1 = parseExchangeContextPreviewRequest(baseReq({ref: 'refs/heads/task/tally-v220-r82-exchange'}))
  assert.equal(r1.ok, true, JSON.stringify(r1))
  assert.equal(r1.value.ref, 'task/tally-v220-r82-exchange')
  assert.equal(r1.value.historyMode, false)
  assert.equal(r1.value.source, 'manual')
  assert.equal(r1.value.lang, 'zh-CN')
  assert.equal(r1.value.handoffMode, 'execute')
  assert.equal(r1.value.commit, C1)

  const r2 = parseExchangeContextPreviewRequest({
    projectId: 'p1', versionId: 'v1', ref: 'main', requestId: 'req-t04-2',
    pushReceipt: {commitSha: C2, treeSha: T2, status: 'SUCCESS', ok: true, repository: REPO_SLUG},
    historyMode: true,
  })
  assert.equal(r2.ok, true, JSON.stringify(r2))
  assert.equal(r2.value.source, 'push-receipt')
  assert.equal(r2.value.historyMode, true)
  assert.equal(r2.value.pushReceipt.commitSha, C2)

  // Explicit phase/taskId convenience maps to taskKey; scope taskKey must match project/version.
  const r3 = parseExchangeContextPreviewRequest(baseReq({phase: 'testing', taskId: 'J06'}))
  assert.equal(r3.ok, true)
  assert.deepEqual(r3.value.taskKey, {projectId: 'p1', versionId: 'v1', phase: 'testing', taskId: 'J06'})
})

test('contracts: strict whitelist rejects paths, actor, verifier, goal/writeSet overrides, push/autoSend and bad ids', () => {
  const bad = [
    baseReq({localPath: 'D:/x'}),
    baseReq({path: '/tmp/x'}),
    baseReq({actor: 'attacker'}),
    baseReq({verifier: 'admin'}),
    baseReq({goal: 'override goal'}),
    baseReq({writeSet: ['everything/']}),
    baseReq({push: true}),
    baseReq({autoPush: true}),
    baseReq({autoSend: true}),
    baseReq({command: 'git push'}),
    baseReq({connectionString: 'token=abc'}),
    baseReq({commit: 'not-a-sha'}),
    baseReq({commit: C1.toUpperCase() + 'g'}),
    baseReq({requestId: ''}),
    baseReq({requestId: 'bad\nid'}),
    baseReq({requestId: 'ghp_1234567890abcdef'}),
    baseReq({historyMode: 'yes'}),
    baseReq({taskKey: {projectId: 'OTHER', versionId: 'v1', phase: 'implementation', taskId: 'X'}}),
    baseReq({taskKey: {projectId: 'p1', versionId: 'v1', phase: 'invalid-phase', taskId: 'X'}}),
    baseReq({ref: '../evil'}),
    baseReq({ref: 'https://evil.example/x'}),
    baseReq({pushReceipt: {commitSha: 'bad'}}),
    baseReq({pushReceipt: {commitSha: C1, localPath: '/etc/passwd'}}),
  ]
  for (const input of bad) {
    const r = parseExchangeContextPreviewRequest(input)
    assert.equal(r.ok, false, 'expected rejection for ' + JSON.stringify(input))
    assert.equal(r.error.code, 'INVALID_INPUT')
    assert.ok(typeof r.error.path === 'string' && r.error.path.length > 0)
  }
})

test('contracts: verify and read query parsers require project/version and preview/export/handoff reference', () => {
  const q1 = parseExchangeContextQuery({projectId: 'p1', versionId: 'v1', previewId: 'xctx-1'})
  assert.equal(q1.ok, true)
  const q2 = parseExchangeContextVerifyRequest({projectId: 'p1', versionId: 'v1', exportId: 'xctx-1'})
  assert.equal(q2.ok, true)
  assert.equal(parseExchangeContextVerifyRequest({projectId: 'p1', versionId: 'v1'}).ok, false)
  assert.equal(parseExchangeContextVerifyRequest({projectId: 'p1', versionId: 'v1', previewId: 'x', localPath: '/x'}).ok, false)
  assert.equal(parseExchangeContextQuery({projectId: 'p1'}).ok, false)
  assert.equal(parseExchangeContextQuery({projectId: 'p1', versionId: 'v1', previewId: 'a', exportId: 'b'}).ok, false)
})

test('business: evaluateCommitFreshness blocks drifted default export and marks explicit history mode prominently', () => {
  const cur = evaluateCommitFreshness({commitSha: C1, treeSha: T1, remoteHeadSha: C1, historyMode: false})
  assert.equal(cur.exportAllowed, true)
  assert.equal(cur.drifted, false)
  assert.equal(cur.headMatchesPinned, true)
  assert.equal(cur.status, 'CURRENT')

  const moved = evaluateCommitFreshness({commitSha: C1, treeSha: T1, remoteHeadSha: C2, historyMode: false})
  assert.equal(moved.exportAllowed, false, 'default never exports drifted result')
  assert.equal(moved.drifted, true)
  assert.equal(moved.status, 'STALE')
  assert.ok(moved.warnings.length > 0)

  const hist = evaluateCommitFreshness({commitSha: C1, treeSha: T1, remoteHeadSha: C2, historyMode: true})
  assert.equal(hist.exportAllowed, true)
  assert.equal(hist.historyMode, true)
  assert.equal(hist.headMoved, true)
  assert.ok(hist.warnings.includes(HISTORICAL_COMMIT_GAP))
  assert.ok(typeof hist.banner === 'string' && hist.banner.includes(C1) && hist.banner.includes(C2))
  assert.match(hist.banner, /历史提交/)
  assert.match(hist.banner, /HISTORICAL/i)

  // Even a historical pin at current head is explicitly labelled as pinned when historyMode was chosen.
  const histSame = evaluateCommitFreshness({commitSha: C1, treeSha: T1, remoteHeadSha: C1, historyMode: true})
  assert.equal(histSame.historyMode, true)
  assert.ok(histSame.warnings.includes(HISTORICAL_COMMIT_GAP))
})

test('business: selectContextEvidence includes only RECEIPT evidence on the verified pinned commit+tree and task', () => {
  const ev = (id, over) => ({
    evidenceId: id, taskKey: TK, criterionId: 'verify', sourceSha: C1, treeSha: T1,
    environment: 'node24', command: 'test', result: 'PASS', kind: 'RECEIPT',
    summary: id, ref: {kind: 'report', refId: id, label: id, digest: sha256('ref-' + id), mediaType: 'text/plain', origin: 'v'},
    ...over,
  })
  const input = [
    ev('ok-1'),
    ev('ok-fail', {result: 'FAIL'}),
    ev('claim-pass', {kind: 'CLAIM'}),
    ev('unpushed-local', {sourceSha: sha40('local-unpushed'), treeSha: sha40('local-tree-unpushed')}),
    ev('wrong-tree', {treeSha: T2}),
    ev('other-task', {taskKey: {...TK, taskId: 'OTHER'}}),
    ev('private-ev', {private: true}),
  ]
  const out = selectContextEvidence({evidence: input, taskKey: TK, commitSha: C1, treeSha: T1})
  assert.deepEqual(out.included.map(e => e.evidenceId).sort(), ['ok-1', 'ok-fail'])
  assert.equal(out.counts.verifiedPass, 1)
  assert.equal(out.counts.verifiedFail, 1)
  assert.equal(out.counts.claimExcluded, 1)
  assert.ok(out.counts.unpushedOrOtherCommitExcluded >= 2, 'local unpushed commit evidence and wrong-tree evidence excluded')
  assert.equal(out.counts.treeMismatchExcluded, 1)
  assert.equal(out.counts.otherTaskExcluded, 1)
})

test('business: decorateHandoffPackageForPinnedContext prepends prominent banner without mutating input or handoff JSON', () => {
  const pkg = buildHandoffPackage({
    scope: {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'task/x', taskKey: TK},
    task: {taskKey: TK, goal: 'g', writeSet: ['src/a.ts']},
    baseSha: C1, currentHeadSha: C2, handoffId: 'ho-test-banner', requestId: 'r1',
    gaps: [HISTORICAL_COMMIT_GAP],
  })
  const banner = historyModeBanner({commitSha: C1, treeSha: T1, ref: 'task/x', remoteHeadSha: C2, lang: 'zh-CN'})
  const beforeJson = pkg.json
  const decorated = decorateHandoffPackageForPinnedContext({pkg, banner})
  assert.equal(decorated.executePrompt.startsWith(banner), true)
  assert.equal(decorated.markdown.startsWith(banner), true)
  assert.equal(decorated.contextMarkdown.includes(banner), true)
  assert.equal(decorated.json, beforeJson)
  assert.equal(pkg.executePrompt.startsWith(banner), false, 'input package not mutated')
  assert.ok(decorated.handoff.gaps.includes(HISTORICAL_COMMIT_GAP))
})
