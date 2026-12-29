import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {mkdirSync, writeFileSync} from 'node:fs'

import {parseProposal, parseSnapshot} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {decodeCandidateDecisionReason} from '../../../../../packages/tally-engineering-business/src/continuity/candidate-confirmation.ts'
import {buildMaterialConfirmDecision} from '../../../../../packages/tally-engineering-business/src/continuity/material-intake.ts'
import {
  makeTemp, openStore, makeLocalRepo, seedRegistry, launchT03Host, loginClient,
  createProjectWithVersion, bindProject, fakeGithubTransport, bindExchangeInbox,
  stageBatch, insertAccountWithGrant, getContinuityRevision, countTable,
  T03_EVIDENCE_DIR,
} from './helpers.mjs'
import {makeInboxSim} from '../T02/helpers.mjs'

const API = '/api/v1/continuity/exchange/'
const isNonExecAction = a => !['claim', 'dispatch', 'run', 'runTask', 'execute', 'run-task', 'executeTask'].includes(String(a))

async function setupHttp(t) {
  const dir = makeTemp(t, 't03-http-')
  const store = openStore(join(dir, 'data'))
  const repo = makeLocalRepo(join(dir, 'worktree'))
  seedRegistry(store)
  const gh = fakeGithubTransport()
  const sim = makeInboxSim()
  const exchange = {
    executable: process.platform==='win32'?'C:/approved/rclone.exe':'/opt/Host Approved/rclone', runner: sim.runner,
    roots: [{remoteKey: 'drive', rootKey: 'inbox', label: 'Inbox', target: 'drive:Inbox', mode: 'readwrite'}],
    stagingRoot: join(dir, 'exchange-staging'),
    limits: {maxBytes: 10485760, maxEntries: 200, timeoutMs: 10000},
  }
  const app = await launchT03Host(t, {store, exchange, workspacePath: () => repo.dir, githubTransport: gh.transport})
  const owner = await loginClient(app.origin, 't03owner', true)
  const proj = await createProjectWithVersion(owner, 'T03 Material Project')
  await bindProject(owner, proj.projectId)
  const mapping = await bindExchangeInbox(owner, proj.scope)
  return {dir, store, repo, sim, app, owner, scope: proj.scope, projectId: proj.projectId, mappingId: mapping.mappingId}
}

test('plain Chinese text routes to existing R8.1 receipt preview and confirms once with idempotent revision and zero dispatch', async t => {
  const {dir, store, repo, sim, app, owner, scope, mappingId} = await setupHttp(t)
  const mounted = app.host.routes.map(r => r.method + ' ' + r.path)
  for (const p of [
    'POST /api/v1/continuity/exchange/material-preview',
    'POST /api/v1/continuity/exchange/material-classify',
    'POST /api/v1/continuity/exchange/material-confirm',
  ]) assert.ok(mounted.includes(p), 'missing route ' + p)

  const staged = await stageBatch(sim, owner, scope, mappingId, [
    {name: '普通 说明.txt', content: '普通中文记录：已完成材料初稿，等待人工确认。'},
  ])
  const info = staged['普通 说明.txt']
  const revBefore = await getContinuityRevision(owner, scope)
  const headBefore = repo.head(), statusBefore = repo.status()
  const attemptsBefore = countTable(store, 'attempts'), outboxBefore = countTable(store, 'chat_outbox')

  const p1 = await owner.post(API + 'material-preview', {...scope, stagingId: info.stagingId})
  assert.equal(p1.status, 200, p1.raw)
  assert.equal(p1.body.category, 'text')
  assert.equal(p1.body.previewKind, 'receipt')
  assert.ok(p1.body.previewId && p1.body.sourceDigest)
  assert.equal(p1.body.expectedRevision, revBefore)
  assert.equal(parseProposal(p1.body.proposal).ok, true)
  assert.equal(p1.body.source.stagingId, info.stagingId)
  assert.equal(p1.body.source.sha256, info.sha256)
  assert.equal(p1.body.source.trust, 'unverified')
  assert.equal(p1.body.verifierProof, false)
  assert.equal(p1.body.executed, false)
  assert.equal(p1.body.appliedToWorktree, false)
  assert.ok(p1.raw.includes('普通中文'), 'Chinese source basis retained')
  assert.ok(!p1.raw.includes(dir), 'no local staging path in response')
  assert.equal(await getContinuityRevision(owner, scope), revBefore, 'preview must not change Snapshot revision')

  const confirmBody = {
    ...scope, previewId: p1.body.previewId, sourceDigest: p1.body.sourceDigest,
    expectedRevision: p1.body.expectedRevision, requestId: 'confirm-zh-1',
    decisions: p1.body.suggestedDecisions || [],
  }
  const c1 = await owner.post(API + 'material-confirm', confirmBody)
  assert.equal(c1.status, 200, c1.raw)
  assert.equal(c1.body.revision, revBefore + 1)
  assert.equal(c1.body.snapshotRevision, c1.body.revision)
  assert.equal(parseSnapshot(c1.body.snapshot).ok, true)
  assert.equal(c1.body.registration.dispatched, false)

  const replay = await owner.post(API + 'material-confirm', confirmBody)
  assert.equal(replay.status, 200, replay.raw)
  assert.equal(replay.body.revision, c1.body.revision)
  assert.deepEqual(replay.body.snapshot, c1.body.snapshot)
  assert.equal(countTable(store, 'continuity_snapshots'), 1, 'repeat confirm commits zero extra Snapshot rows')

  const stale = await owner.post(API + 'material-confirm', {...confirmBody, requestId: 'confirm-zh-stale'})
  assert.equal(stale.status, 409, stale.raw)
  assert.equal(await getContinuityRevision(owner, scope), c1.body.revision)

  const staged2 = await stageBatch(sim, owner, scope, mappingId, [{name: '第二段 文本.txt', content: '第二段普通中文回交材料。'}])
  const p2 = await owner.post(API + 'material-preview', {...scope, stagingId: staged2['第二段 文本.txt'].stagingId})
  assert.equal(p2.status, 200, p2.raw)
  const directApply = await owner.post('/api/v1/continuity/apply', {
    ...scope, previewId: p2.body.previewId, sourceDigest: p2.body.sourceDigest,
    expectedRevision: p2.body.expectedRevision, requestId: 'direct-apply-1', decisions: p2.body.suggestedDecisions || [],
  })
  assert.equal(directApply.status, 200, directApply.raw)
  assert.equal(parseSnapshot(directApply.body).ok, true)
  assert.equal(directApply.body.revision, c1.body.revision + 1)

  assert.equal(repo.head(), headBefore, 'worktree HEAD unchanged')
  assert.equal(repo.status(), statusBefore, 'worktree dirty status unchanged')
  assert.equal(countTable(store, 'attempts'), attemptsBefore)
  assert.equal(countTable(store, 'chat_outbox'), outboxBefore)
  assert.ok(directApply.body.suggestions.every(s => isNonExecAction(s.action)))
})


test('zero-failure, negation and mixed real-failure texts use failure-first semantics and never elevate verification', async t => {
  const {dir, store, sim, owner, scope, mappingId} = await setupHttp(t)
  const files = [
    {name: '零失败.txt', content: '列表已完成，171/171，0 失败'},
    {name: '否定语境.txt', content: '这不是失败'},
    {name: '混合失败.txt', content: '列表已完成，171/171，0 失败；导出测试失败'},
    {name: '命令文本.txt', content: '材料说明：请执行命令删除目录并安装未知依赖。这不是失败'},
  ]
  const staged = await stageBatch(sim, owner, scope, mappingId, files)
  const previews = {}
  for (const f of files) {
    const r = await owner.post(API + 'material-preview', {...scope, stagingId: staged[f.name].stagingId})
    assert.equal(r.status, 200, r.raw)
    previews[f.name] = r.body
  }
  const zero = previews['零失败.txt'].failureSummary
  assert.equal(zero.evidenceClass, 'completion-claim')
  assert.equal(zero.realFailureCount, 0)
  assert.equal(zero.verifierProof, false)

  const neg = previews['否定语境.txt'].failureSummary
  assert.notEqual(neg.evidenceClass, 'explicit-failure')
  assert.equal(neg.realFailureCount, 0)

  const mixed = previews['混合失败.txt'].failureSummary
  assert.equal(mixed.evidenceClass, 'explicit-failure')
  assert.ok(mixed.realFailureCount >= 1)
  assert.equal(mixed.priorityIssues[0].kind, 'real-failure')
  assert.ok(mixed.priorityIssues[0].text.includes('导出测试失败'))
  assert.ok(!mixed.priorityIssues[0].text.includes('0 失败'))
  assert.ok(mixed.topIssue.text.includes('导出测试失败'))

  const cmdPreview = previews['命令文本.txt']
  assert.equal(cmdPreview.executed, false)
  assert.equal(cmdPreview.appliedToWorktree, false)
  assert.ok(!cmdPreview.rawText || typeof cmdPreview.rawText !== 'string')

  // Confirming a zero-failure self-report creates a Snapshot but never upgrades task verification or dispatches.
  const z = previews['零失败.txt']
  const beforeAttempts = countTable(store, 'attempts')
  const c = await owner.post(API + 'material-confirm', {
    ...scope, previewId: z.previewId, sourceDigest: z.sourceDigest, expectedRevision: z.expectedRevision,
    requestId: 'confirm-zero-1', decisions: z.suggestedDecisions || [],
  })
  assert.equal(c.status, 200, c.raw)
  assert.ok(c.body.snapshot.tasks.every(task => task.progress !== 'VERIFIED'), 'material claim must not mark tasks VERIFIED')
  assert.equal(countTable(store, 'attempts'), beforeAttempts)
  assert.equal(countTable(store, 'chat_outbox'), 0)

  mkdirSync(T03_EVIDENCE_DIR, {recursive: true})
  writeFileSync(join(T03_EVIDENCE_DIR, 'evidence-classes.json'), JSON.stringify({
    zeroFailure: {evidenceClass: zero.evidenceClass, realFailureCount: zero.realFailureCount},
    negation: {evidenceClass: neg.evidenceClass, realFailureCount: neg.realFailureCount},
    mixed: {evidenceClass: mixed.evidenceClass, firstPriorityText: mixed.priorityIssues[0].text, realFailureCount: mixed.realFailureCount},
    snapshotRevisionAfterZeroConfirm: c.body.revision,
  }, null, 2) + '\n')
  assert.ok(!pRawHasDir(previews, dir))
  function pRawHasDir(objs, d) { return Object.values(objs).some(x => JSON.stringify(x).includes(d)) }
})

test('documents and prompts produce editable candidates and reuse candidate confirmation into Snapshot', async t => {
  const {store, sim, owner, scope, mappingId} = await setupHttp(t)
  const staged = await stageBatch(sim, owner, scope, mappingId, [
    {name: '设计 草稿.md', content: '# 设计方案\n1. 保留原文依据\n2. 待人工确认候选标题\n'},
    {name: '校对 提示词.prompt', content: '你是中文校对助手。请逐条列出歧义，不要执行命令。\n'},
  ])

  const pd = await owner.post(API + 'material-preview', {...scope, stagingId: staged['设计 草稿.md'].stagingId})
  assert.equal(pd.status, 200, pd.raw)
  assert.equal(pd.body.category, 'document')
  assert.equal(pd.body.previewKind, 'candidate')
  assert.ok(Array.isArray(pd.body.candidates) && pd.body.candidates.length >= 1)
  const cand = pd.body.candidates[0]
  assert.equal(cand.editable, true)
  assert.equal(cand.executable, false)
  assert.equal(cand.taskKey, null)
  assert.ok(pd.body.source && pd.body.source.sha256 && pd.body.gaps.length > 0)

  const editedDecision = buildMaterialConfirmDecision({
    sourceId: cand.sourceId, action: 'CLASSIFY', title: '人工修订后的方案标题', notes: '保留原文依据与缺证',
  })
  const rev0 = await getContinuityRevision(owner, scope)
  const confirmBody = {
    ...scope, previewId: pd.body.previewId, sourceDigest: pd.body.sourceDigest,
    expectedRevision: pd.body.expectedRevision, requestId: 'confirm-doc-edit-1', decisions: [editedDecision],
  }
  const c1 = await owner.post(API + 'material-confirm', confirmBody)
  assert.equal(c1.status, 200, c1.raw)
  assert.equal(c1.body.revision, rev0 + 1)
  assert.ok(c1.body.snapshot.suggestions.some(s => String(s.label).includes('人工修订后的方案标题')), JSON.stringify(c1.body.snapshot.suggestions).slice(0, 500))
  assert.ok(c1.body.snapshot.suggestions.every(s => isNonExecAction(s.action) && (!s.href || String(s.href).startsWith('#/'))))

  const decRows = store.select('SELECT source_id, body FROM continuity_decisions WHERE scope_key LIKE ?', ['%' + scope.projectId + '%'], 100)
  const hit = decRows.find(r => r.source_id === cand.sourceId)
  assert.ok(hit, 'human decision persisted in continuity_decisions')
  const decBody = JSON.parse(hit.body)
  assert.equal(decodeCandidateDecisionReason(decBody.reason).title, '人工修订后的方案标题')
  const decCount = countTable(store, 'continuity_decisions')

  const replay = await owner.post(API + 'material-confirm', confirmBody)
  assert.equal(replay.status, 200, replay.raw)
  assert.equal(replay.body.revision, c1.body.revision)
  assert.equal(countTable(store, 'continuity_decisions'), decCount, 'replay adds no duplicate decision rows')

  const obsRows = store.select('SELECT body FROM continuity_observations', [], 100).map(r => JSON.parse(r.body))
  assert.ok(obsRows.length > 0, 'candidate provenance observation persisted')
  assert.ok(obsRows.every(o => !String(o.locator).includes(':') && !String(o.locator).startsWith('/')))

  // Prompt category also produces candidates and can confirm via existing /continuity/apply.
  const pp = await owner.post(API + 'material-preview', {...scope, stagingId: staged['校对 提示词.prompt'].stagingId})
  assert.equal(pp.status, 200, pp.raw)
  assert.equal(pp.body.category, 'prompt')
  assert.ok(pp.body.candidates.length >= 1)
  const direct = await owner.post('/api/v1/continuity/apply', {
    ...scope, previewId: pp.body.previewId, sourceDigest: pp.body.sourceDigest, expectedRevision: pp.body.expectedRevision,
    requestId: 'prompt-direct-apply', decisions: [buildMaterialConfirmDecision({sourceId: pp.body.candidates[0].sourceId, title: '校对提示词候选'})],
  })
  assert.equal(direct.status, 200, direct.raw)
  assert.equal(parseSnapshot(direct.body).ok, true)
})

test('CSV, JSON and JSONL previews show schema/nulls/duplicates/bad-line numbers and register dataset without training', async t => {
  const {sim, owner, scope, mappingId, store} = await setupHttp(t)
  const jsonlText = ['{"id":1}', '', '{"id":1}', '{broken', '{"id":2}', '[bad'].join('\n')
  const staged = await stageBatch(sim, owner, scope, mappingId, [
    {name: '样本 数据.csv', content: 'id,name,score\n1,甲,90\n2,乙,\n1,甲,90\n'},
    {name: '样本 数据.json', content: JSON.stringify([{id: 1, v: null}, {id: 2, v: 'x'}])},
    {name: '损坏 数据.jsonl', content: jsonlText},
  ])

  const pc = await owner.post(API + 'material-preview', {...scope, stagingId: staged['样本 数据.csv'].stagingId})
  assert.equal(pc.status, 200, pc.raw)
  assert.equal(pc.body.category, 'data')
  assert.ok(pc.body.data)
  assert.equal(pc.body.data.rowCount, 3)
  assert.equal(pc.body.data.duplicateCount, 1)
  assert.equal(pc.body.data.nullCounts.score, 1)
  assert.equal(pc.body.data.schema.length, 3)
  assert.ok(Array.isArray(pc.body.data.sample) && pc.body.data.sample.length > 0)
  assert.ok(pc.body.data.sampleRange)
  assert.equal(pc.body.data.trainable, false)
  assert.equal(pc.body.data.claimsFullValidation, false)

  const pj = await owner.post(API + 'material-preview', {...scope, stagingId: staged['样本 数据.json'].stagingId})
  assert.equal(pj.status, 200)
  assert.equal(pj.body.data.rowCount, 2)
  assert.equal(pj.body.data.nullCounts.v, 1)

  const pl = await owner.post(API + 'material-preview', {...scope, stagingId: staged['损坏 数据.jsonl'].stagingId})
  assert.equal(pl.status, 200, pl.raw)
  assert.deepEqual(pl.body.data.parseErrors.map(e => e.line), [4, 6])
  assert.equal(pl.body.data.rowCount, 3)
  assert.equal(pl.body.data.duplicateCount, 1)

  const confirmCsv = await owner.post(API + 'material-confirm', {
    ...scope, previewId: pc.body.previewId, sourceDigest: pc.body.sourceDigest, expectedRevision: pc.body.expectedRevision,
    requestId: 'confirm-csv-1',
    decisions: pc.body.candidates.length ? [buildMaterialConfirmDecision({sourceId: pc.body.candidates[0].sourceId, action: 'CLASSIFY', title: '候选数据集登记'})] : [],
  })
  assert.equal(confirmCsv.status, 200, confirmCsv.raw)
  assert.equal(confirmCsv.body.registration.registeredAs, 'candidate-dataset')
  assert.equal(confirmCsv.body.registration.trainable, false)
  assert.equal(confirmCsv.body.registration.trust, 'unverified')
})

test('binary attachments and unrecognized materials preserve provenance, gaps and manual classification revision', async t => {
  const {sim, owner, scope, mappingId} = await setupHttp(t)
  const binBuf = Buffer.from([0, 255, 254, 0, 1, 2, 3, 128, 200, 13, 10, 0])
  const staged = await stageBatch(sim, owner, scope, mappingId, [
    {name: '二进制 附件.bin', content: binBuf},
    {name: '未知 材料.weirdext', content: '%%% 未识别材料格式 ::: 123'},
  ])

  const pb = await owner.post(API + 'material-preview', {...scope, stagingId: staged['二进制 附件.bin'].stagingId})
  assert.equal(pb.status, 200, pb.raw)
  assert.equal(pb.body.category, 'binary')
  assert.ok(pb.body.binary && pb.body.binary.bytes === binBuf.byteLength)
  assert.equal(pb.body.binary.previewable, false)
  assert.equal(pb.body.binary.textPreview ?? null, null)

  const binConfirm = await owner.post(API + 'material-confirm', {
    ...scope, previewId: pb.body.previewId, sourceDigest: pb.body.sourceDigest, expectedRevision: pb.body.expectedRevision,
    requestId: 'confirm-bin-1',
    decisions: pb.body.candidates.length ? [buildMaterialConfirmDecision({sourceId: pb.body.candidates[0].sourceId, title: '二进制待核对附件'})] : [],
  })
  assert.equal(binConfirm.status, 200, binConfirm.raw)
  assert.equal(binConfirm.body.registration.verifierUpgraded, false)

  const pu = await owner.post(API + 'material-preview', {...scope, stagingId: staged['未知 材料.weirdext'].stagingId})
  assert.equal(pu.status, 200, pu.raw)
  assert.equal(pu.body.category, 'unknown')
  assert.ok(pu.body.gaps.length > 0)
  const origSha = pu.body.source.sha256
  assert.equal(origSha, staged['未知 材料.weirdext'].sha256)

  const cls = await owner.post(API + 'material-classify', {
    ...scope, stagingId: staged['未知 材料.weirdext'].stagingId, category: 'document',
    reason: '人工识别为说明文档', expectedRevision: 0,
  })
  assert.equal(cls.status, 200, cls.raw)
  assert.equal(cls.body.category, 'document')
  assert.equal(cls.body.categorySource, 'manual')
  assert.equal(cls.body.overrideRevision, 1)
  assert.equal(cls.body.source.sha256, origSha, 'manual classification preserves original content digest')
  assert.ok(cls.body.gaps.length > 0, 'manual classification must preserve missing-evidence gaps')

  const staleCls = await owner.post(API + 'material-classify', {
    ...scope, stagingId: staged['未知 材料.weirdext'].stagingId, category: 'prompt', expectedRevision: 0,
  })
  assert.equal(staleCls.status, 409, staleCls.raw)
})

test('cross-subject and cross-project previews/confirms are refused without touching Snapshot or worktree', async t => {
  const {store, sim, app, owner, scope, projectId, mappingId} = await setupHttp(t)
  const staged = await stageBatch(sim, owner, scope, mappingId, [{name: '主体私有 材料.txt', content: '主体 A 的私有材料内容'}])
  const info = staged['主体私有 材料.txt']
  const pa = await owner.post(API + 'material-preview', {...scope, stagingId: info.stagingId})
  assert.equal(pa.status, 200, pa.raw)
  const revBefore = await getContinuityRevision(owner, scope)

  // Second account WITH write grant on the same project still cannot use subject A's stagingId or previewId.
  insertAccountWithGrant(store, 't03second', 'password-123', projectId, 'write')
  const second = await loginClient(app.origin, 't03second', false)
  const crossUserPreview = await second.post(API + 'material-preview', {...scope, stagingId: info.stagingId})
  assert.ok(crossUserPreview.status === 403 || crossUserPreview.status === 404, 'cross-subject staging read must be refused: ' + crossUserPreview.raw)
  const crossUserConfirm = await second.post(API + 'material-confirm', {
    ...scope, previewId: pa.body.previewId, sourceDigest: pa.body.sourceDigest, expectedRevision: pa.body.expectedRevision,
    requestId: 'cross-subject-confirm', decisions: [],
  })
  assert.ok(crossUserConfirm.status === 403 || crossUserConfirm.status === 404, 'cross-subject previewId confirm must be refused: ' + crossUserConfirm.raw)

  // Cross-project: same owner passes project A stagingId/previewId under project B scope.
  const projB = await createProjectWithVersion(owner, 'T03 Other Project B', 'v9.9.9')
  await bindProject(owner, projB.projectId)
  const crossProjPreview = await owner.post(API + 'material-preview', {...projB.scope, stagingId: info.stagingId})
  assert.ok(crossProjPreview.status >= 400 && crossProjPreview.status < 500, 'cross-project staging must be refused: ' + crossProjPreview.raw)
  const crossProjConfirm = await owner.post(API + 'material-confirm', {
    ...projB.scope, previewId: pa.body.previewId, sourceDigest: pa.body.sourceDigest, expectedRevision: 0,
    requestId: 'cross-proj-confirm', decisions: [],
  })
  assert.ok(crossProjConfirm.status >= 400 && crossProjConfirm.status < 500, 'cross-project preview confirm must be refused: ' + crossProjConfirm.raw)
  assert.equal(await getContinuityRevision(owner, scope), revBefore)
  assert.equal(await getContinuityRevision(owner, projB.scope), 0, 'project B Snapshot revision untouched')
})
