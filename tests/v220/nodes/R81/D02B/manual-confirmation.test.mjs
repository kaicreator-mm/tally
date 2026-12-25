// R8.1 delta D02B-T01..T10: manual confirmation & persistence of imported work candidates.
// Ordinary user in a project without ADS, without GitHub Issue and without prebuilt task graph can
// process candidates through existing import/takeover flow, persist via existing continuity
// Proposal / PreviewDecision / Snapshot / Store services, and recover after refresh/restart.
// Reuses C01 inventory, C03 reconcile/material briefs, C05 PreviewDecision normalization, C06 Store/apply.
// No real model runs, no paid APIs, no external dispatch, no fake taskKey, no test-only product API.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash, randomUUID} from 'node:crypto'
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from 'node:fs'
import {join, dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {once} from 'node:events'

import {parseProposal, parseSnapshot} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {inventoryDirectory} from '../../../../../packages/tally-engineering-business/src/continuity/inventory.ts'
import {
  CANDIDATE_REQUIREMENTS_ACTION,
  localCandidateSourceId,
  encodeCandidateDecisionReason,
  decodeCandidateDecisionReason,
  buildCandidateConfirmationDiff,
  candidateRequirementContextFromState,
} from '../../../../../packages/tally-engineering-business/src/continuity/candidate-confirmation.ts'
import {createContinuityService} from '../../../../../apps/tally-host/src/continuity/service.ts'
import {createContinuityStore, scopeKeyOf} from '../../../../../apps/tally-host/src/continuity/store.ts'
import {createContinuityNextService} from '../../../../../apps/tally-host/src/continuity/next.ts'
import {createLocalGitSource} from '../../../../../apps/tally-host/src/continuity/sources/local-git.ts'
import {createGithubContinuitySource} from '../../../../../apps/tally-host/src/continuity/sources/github.ts'
import {createGithubReadPort} from '../../../../../apps/tally-host/src/adapters/github/read.ts'
import {createFetchTransport} from '../../../../../apps/tally-host/src/adapters/github/transport.ts'
import {openKnown} from '../../../../../apps/tally-host/src/storage/index.ts'
import {registerRoutes, withCutover, registerMigrations} from '../../../../../apps/tally-host/src/routes/index.ts'
import {serveWeb} from '../../../../../apps/tally-host/src/routes/http.ts'
import {CUTOVER, initialize, readState, writer} from '../../../../../apps/tally-host/src/cutover/index.ts'
import {parseLocation} from '../../../../../apps/tally-web/src/shell/route-port.ts'
import {createContinuityClient, cleanApplyDecisions} from '../../../../../apps/tally-web/src/features/v220/continuity/client.ts'
import {
  openTempStore, makeRealSessions, seedRegistry, seedProject, serveGithubHttp, tempDir, freePort,
  makeLocalGitRepo, git, taskKey, ORIGIN, NOW, hex64,
} from '../C06/fixtures.mjs'
import {createFakeGithub, commentObj} from '../C02/fake-api.mjs'
import {buildD02BRunnerBundle, createRunner, findAll, textOf} from './runner-bundle.mjs'
import {createWorld} from '../D00/d01-world.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..')
const WEB_DIR = join(ROOT, 'apps', 'tally-web')
const requireFromWeb = createRequire(join(WEB_DIR, 'package.json'))
const TMP_BASE = process.env.D02B_TMP_BASE || join(tmpdir(), 'tally-r81-d02b-tests')
mkdirSync(TMP_BASE, {recursive: true})

const repoSpecId = (rid, cid) => localCandidateSourceId(rid, cid)
const mkScope = (projectId, versionId, repoId, ref = 'main') => ({projectId, versionId, repoId, ref})
const wctx = (sess, user, path = '/api/v1/continuity/preview', body = {}, query) =>
  sess.ctxFor(user, {method: query ? 'GET' : 'POST', path, body: query ? undefined : body, ...(query ? {query} : {}), origin: ORIGIN})

function makeRepoWithReadme(t, readmeText) {
  const r = makeLocalGitRepo(t)
  writeFileSync(join(r.dir, 'README.md'), readmeText, 'utf8')
  git(r.dir, ['add', 'README.md'])
  git(r.dir, ['commit', '-m', 'docs: add project README requirements'])
  return r.dir
}

function setupBoundProject(t, {pid = 'p-d02b-a', vid = 'v1', rid = 'r-d02b', rootRef = 'ws-main', slug = 'acme/widgets-d02b', readme, owner = 'alice', tasks = []} = {}) {
  const repoDir = makeRepoWithReadme(t, readme ?? [
    '# 本地既有项目说明',
    '',
    '## 未完成需求',
    '- [ ] 实现导出报表能力甲',
    '- [ ] 补充异常重试说明乙',
    '- [ ] 完善部署手册丙',
    '',
  ].join('\n'))
  const migs = registerMigrations()
  const {store, directory} = openTempStore(t, {migrations: migs})
  const sess = makeRealSessions(store)
  return (async () => {
    const user = await sess.login(owner, true)
    seedRegistry(store, {repoId: rid, repoName: slug, rootRef})
    seedProject(store, {projectId: pid, versionId: vid, repoId: rid, rootRef, owner: user.accountId})
    const cs = createContinuityStore(store)
    const makeStack = (st, sessionObj, clockNow = NOW) => {
      const csLocal = createContinuityStore(st)
      const localSource = createLocalGitSource({workspacePath: (r, a) => (r === rid && a === rootRef ? repoDir : null)})
      const svc = createContinuityService({
        store: st, sessions: sessionObj.sessions, projects: sessionObj.ports.projects,
        repositories: sessionObj.ports.repositories, approvedRoots: sessionObj.ports.approvedRoots,
        workspacePath: (r, a) => (r === rid && a === rootRef ? repoDir : null),
        local: localSource, resolveTasks: async () => tasks, clock: () => clockNow,
      }, {origin: ORIGIN})
      const nextSvc = createContinuityNextService({
        service: svc, sessions: sessionObj.sessions, resolveTasks: async () => tasks,
        listObservations: (_subject, sc) => csLocal.listObservations(scopeKeyOf(sc)),
      }, {origin: ORIGIN})
      return {svc, nextSvc, cs: csLocal}
    }
    const stack = makeStack(store, sess)
    const scopeIn = {projectId: pid, versionId: vid, repoId: rid, ref: 'main'}
    return {store, directory, sess, user, repoDir, cs, migs, makeStack, stack, scopeIn, rid, rootRef}
  })()
}

async function previewWithDetail(svc, sess, user, scopeIn, extra = {}) {
  const input = {scope: {...scopeIn}, github: false, local: {alias: 'ws-main', read: true}, includeCandidates: true, ...extra}
  // Normalize top-level scope fields (service.preview accepts either scope{} or flat projectId/versionId/repoId/ref).
  const body = {...input, projectId: scopeIn.projectId, versionId: scopeIn.versionId, repoId: scopeIn.repoId, ref: scopeIn.ref}
  delete body.scope
  const p = await svc.preview(wctx(sess, user), body)
  const d = await svc.getPreview(wctx(sess, user, '/api/v1/continuity/preview', {}, {projectId: scopeIn.projectId, versionId: scopeIn.versionId, repoId: scopeIn.repoId, ref: scopeIn.ref, previewId: String(p.previewId)}), {
    projectId: scopeIn.projectId, versionId: scopeIn.versionId, repoId: scopeIn.repoId, ref: scopeIn.ref, previewId: String(p.previewId),
  })
  return {p, d, body}
}

async function applyPreviewDecision(svc, sess, user, scopeIn, p, decisions, requestId) {
  return svc.apply(wctx(sess, user, '/api/v1/continuity/apply'), {
    ...scopeIn, previewId: p.previewId, sourceDigest: p.sourceDigest,
    expectedRevision: p.expectedRevision, requestId, decisions,
  })
}

function attemptCount(store) {
  const row = store.select('SELECT count(*) AS n FROM attempts', [], 1)[0]
  return Number(row.n)
}

function tableCount(store, table, where = '', params = []) {
  return Number(store.select(`SELECT count(*) AS n FROM ${table}${where ? ' WHERE ' + where : ''}`, params, 10)[0].n)
}

// --- T01 无ADS无任务：可预览候选来源并人工确认，真实持久化，不建任务、不升级进度、不派发 ---
test('D02B-T01 无ADS无任务项目可人工确认候选并经 continuity/Snapshot 持久化且不建任务', async t => {
  const h = await setupBoundProject(t)
  const invDir = inventoryDirectory(h.repoDir, {repoId: h.rid, rootAlias: h.rootRef, ref: 'main'})
  assert.equal(invDir.ads.present, false, 'fixture project has no ADS')
  assert.equal(tableCount(h.store, 'continuity_snapshots'), 0)

  const {p, d} = await previewWithDetail(h.stack.svc, h.sess, h.user, h.scopeIn)
  assert.equal(parseProposal(p).ok, true)
  const invCand = invDir.candidates.find(c => c.title.includes('实现导出报表能力甲'))
  assert.ok(invCand, 'README candidate discovered')
  const sid = repoSpecId(h.rid, invCand.candidateId)
  assert.ok(p.unmatched.map(String).includes(sid), 'local README candidate is unmatched in preview')
  assert.ok(Array.isArray(d.items) && d.items.length > 0, 'getPreview returns rich items')
  const item0 = d.items.find(i => String(i.sourceId) === sid)
  assert.ok(item0, 'candidate item present in detail.items')
  assert.ok(item0.candidateTitle && item0.candidateTitle.includes('实现导出报表能力甲'), 'item candidateTitle from source: ' + item0.candidateTitle)
  assert.equal(item0.pendingClassification, true)
  assert.ok(item0.locator.includes('README.md'), 'item source locator visible: ' + item0.locator)
  assert.ok(Array.isArray(d.tasks) && d.tasks.length === 0, 'no existing task options offered for empty project')
  assert.ok(Array.isArray(d.candidates) && d.candidates.some(c => c.sourceId === sid))

  // Preview with manual confirm does NOT write active Snapshot or business rows yet.
  const reason = encodeCandidateDecisionReason({title: '实现导出报表能力甲（已核对）', notes: '人工确认该需求有效，待进入需求流程'})
  const dec = {sourceId: sid, action: 'CLASSIFY', taskKeys: [], reason}
  const {p: pPrev} = await previewWithDetail(h.stack.svc, h.sess, h.user, h.scopeIn, {decisions: [dec]})
  assert.ok(!pPrev.unmatched.map(String).includes(sid), 'preview projects manual confirmation out of unmatched')
  assert.equal(tableCount(h.store, 'continuity_snapshots'), 0, 'preview with decisions still writes zero Snapshots')
  assert.equal(tableCount(h.store, 'continuity_decisions'), 0, 'preview with decisions still writes zero applied decisions')
  assert.equal(tableCount(h.store, 'continuity_observations'), 0, 'preview writes zero confirmed observations')
  const stUninit = await h.stack.svc.state(sessCtxGet(h.sess, h.user, '/api/v1/continuity/state'), {...h.scopeIn})
  assert.equal(stUninit.kind, 'UNINITIALIZED', 'active continuity state remains uninitialized before apply')

  const snap = await applyPreviewDecision(h.stack.svc, h.sess, h.user, h.scopeIn, pPrev, [dec], 't01-apply-1')
  assert.equal(parseSnapshot(snap).ok, true)
  assert.equal(snap.revision, 1)
  assert.equal(snap.tasks.length, 0, 'manual confirmation without existing task must not fabricate Snapshot task')
  assert.ok(snap.suggestions.some(s => s.action === CANDIDATE_REQUIREMENTS_ACTION && String(s.href).includes('sourceId=' + encodeURIComponent(sid)) && !s.taskKey), 'Snapshot has candidate-requirements next suggestion carrying sourceId and no taskKey')
  assert.ok(!snap.suggestions.some(s => s.action === 'review-candidates' && String(s.href ?? '').includes(encodeURIComponent(sid))), 'confirmed source removed from review-candidates suggestions')
  assert.equal(tableCount(h.store, 'continuity_decisions'), 1)
  assert.ok(tableCount(h.store, 'continuity_observations', 'stable_id=?', [sid]) === 1, 'candidate observation persisted in continuity_observations')
  assert.equal(tableCount(h.store, 'continuity_handoffs'), 0)
  assert.equal(attemptCount(h.store), 0, 'zero execution attempts created')
})

function sessCtxGet(sess, user, path) {
  return sess.ctxFor(user, {method: 'GET', path, origin: ORIGIN})
}

// --- T02 README未完成要求：提取未完成项、排除已完成项、脱敏、来源可见 ---
test('D02B-T02 README未完成要求被识别为候选、排除已完成项且敏感内容脱敏', async t => {
  const secret = 'readmeSecretToken123456'
  const readme = [
    '# 仓库 README',
    '',
    '## 计划与要求',
    '- [ ] 实现订单导出 CSV（含筛选参数）',
    '- [x] 已完成的项目初始化',
    '* [ ] 补齐登录失败锁定逻辑',
    '1. [ ] 编写离线部署步骤',
    '- TODO: 清理临时缓存目录',
    '- [ ] 接入外部接口需配置 token=' + secret + ' 参数',
    '',
  ].join('\n')
  const h = await setupBoundProject(t, {readme, rid: 'r-readme', rootRef: 'ws-main', slug: 'acme/readme-fixture'})

  const inv1 = await h.stack.svc.inventory(wctx(h.sess, h.user, '/api/v1/continuity/inventory'), {
    projectId: h.scopeIn.projectId, versionId: h.scopeIn.versionId, repoId: h.rid, ref: 'main', rootRef: 'ws-main',
  })
  const inv2 = await h.stack.svc.inventory(wctx(h.sess, h.user, '/api/v1/continuity/inventory'), {
    projectId: h.scopeIn.projectId, versionId: h.scopeIn.versionId, repoId: h.rid, ref: 'main', rootRef: 'ws-main',
  })
  assert.equal(inv1.hasAds, false)
  assert.equal(inv1.inventory.ads.present, false)
  const readmeCands = inv1.candidates.filter(c => c.kind === 'readme-item')
  const titles = readmeCands.map(c => c.title).join('\n')
  assert.ok(titles.includes('实现订单导出 CSV'), 'unchecked - [ ] item extracted: ' + titles)
  assert.ok(titles.includes('补齐登录失败锁定逻辑'), 'unchecked * [ ] item extracted')
  assert.ok(titles.includes('编写离线部署步骤'), 'ordered 1. [ ] item extracted')
  assert.ok(titles.includes('清理临时缓存目录'), 'TODO bullet extracted')
  assert.ok(!titles.includes('已完成的项目初始化'), 'checked - [x] item must NOT be an unfinished candidate')
  for (const c of readmeCands) {
    assert.equal(c.sourcePath, 'README.md')
    assert.equal(c.repoId, h.rid)
    assert.equal(c.executable, false)
    assert.ok(typeof c.candidateId === 'string' && c.candidateId.length > 8)
    assert.ok(typeof c.excerpt === 'string' && c.excerpt.length > 0, 'candidate carries source excerpt')
  }
  const ids1 = readmeCands.map(c => c.candidateId).sort()
  const ids2 = inv2.candidates.filter(c => c.kind === 'readme-item').map(c => c.candidateId).sort()
  assert.deepEqual(ids1, ids2, 'README candidate IDs stable across repeated previews')
  assert.equal(new Set(readmeCands.map(c => c.candidateId)).size, readmeCands.length, 'README candidates deduped')

  const {d, p} = await previewWithDetail(h.stack.svc, h.sess, h.user, h.scopeIn)
  for (const c of readmeCands) {
    const sid = repoSpecId(h.rid, c.candidateId)
    assert.ok(p.unmatched.map(String).includes(sid), 'README candidate flows into continuity unmatched: ' + c.title)
    const brief = d.candidates.find(x => x.sourceId === sid)
    assert.ok(brief, 'candidate brief present for README candidate')
    assert.ok(brief.title && brief.title !== sid && brief.summary, 'brief has non-opaque title and summary')
  }
  const serialized = JSON.stringify({d, inv1})
  assert.ok(!serialized.includes(secret), 'secret from README redacted before preview output')
  assert.equal(tableCount(h.store, 'continuity_observations'), 0, 'inventory/preview do not persist observations before apply')

  // Normal Import page interactive candidate review (real ContinuityImport + real Host service ports):
  // load candidate review -> edit title & manual confirm -> persists real Snapshot; then cancel edit -> zero new business writes.
  const bundle = await buildD02BRunnerBundle(WEB_DIR)
  const runner = createRunner(bundle.reactShim)
  const impCand = readmeCands.find(c => c.title.includes('实现订单导出 CSV'))
  const sidImp = repoSpecId(h.rid, impCand.candidateId)
  const toBody = input => ({
    projectId: input.scope.projectId, versionId: input.scope.versionId, repoId: input.scope.repoId, ref: input.scope.ref,
    github: false, includeCandidates: true, ...(input.rootRef ? {rootRef: input.rootRef} : {}),
  })
  let applyCalls = 0
  const m = runner.mount(bundle.ContinuityImport, {
    projects: [{projectId: h.scopeIn.projectId, name: 'README项目', repository: h.rid, versions: [{versionId: 'v1', name: 'v1'}], binding: {repoId: h.rid, rootRef: 'ws-main'}}],
    lang: 'zh-CN',
    initialSelection: {...h.scopeIn, rootRef: 'ws-main'},
    initialPreview: {scope: inv1.scope, bindingState: 'BOUND', inventory: inv1.inventory, candidates: inv1.candidates},
    ports: {
      preview: async sel => ({scope: {projectId: sel.projectId, versionId: sel.versionId, repoId: sel.repoId, ref: sel.ref}, bindingState: 'BOUND', inventory: inv1.inventory, candidates: inv1.candidates}),
      bind: async () => { throw new Error('already bound project must not rebind') },
      candidates: {
        preview: async input => h.stack.svc.preview(wctx(h.sess, h.user), toBody(input)),
        getPreview: async input => h.stack.svc.getPreview(sessCtxGet(h.sess, h.user, '/api/v1/continuity/preview'), {
          projectId: input.scope.projectId, versionId: input.scope.versionId, repoId: input.scope.repoId, ref: input.scope.ref, previewId: input.previewId,
        }),
        apply: async input => {
          applyCalls++
          const cleaned = cleanApplyDecisions(input.decisions, undefined, input.scope)
          return h.stack.svc.apply(wctx(h.sess, h.user, '/api/v1/continuity/apply'), {
            projectId: input.scope.projectId, versionId: input.scope.versionId, repoId: input.scope.repoId, ref: input.scope.ref,
            previewId: input.previewId, sourceDigest: input.sourceDigest, expectedRevision: input.expectedRevision,
            decisions: cleaned, requestId: 'imp-apply-' + createHash('sha256').update(JSON.stringify(cleaned)).digest('hex').slice(0, 16),
          })
        },
      },
    },
  })
  await m.settle()
  findAll(m.tree, el => el.props?.['data-testid'] === 'import-load-candidates')[0].props.onClick()
  await m.waitFor(tree => findAll(tree, el => el.type === bundle.ContinuityPreview).length > 0, 10000, 'import page loads candidate ContinuityPreview child')
  await m.settle()
  let childEl = findAll(m.tree, el => el.type === bundle.ContinuityPreview)[0]
  const mc = runner.mount(childEl.type, childEl.props)
  await mc.settle()
  const syncChild = async () => {
    await m.settle()
    childEl = findAll(m.tree, el => el.type === bundle.ContinuityPreview)[0]
    if (childEl) { mc.setProps(childEl.props); await mc.settle() }
  }

  let art = findAll(mc.tree, el => el.type === 'article' && el.props?.['data-source-id'] === sidImp)[0]
  assert.ok(art, 'target README candidate item present on Import page')
  findAll(art, el => el.props?.['data-role'] === 'candidate-title-input')[0].props.onChange({target: {value: '导入页编辑：订单导出 CSV 报表'}})
  mc.sync()
  art = findAll(mc.tree, el => el.type === 'article' && el.props?.['data-source-id'] === sidImp)[0]
  findAll(art, el => el.props?.['data-role'] === 'candidate-confirm-unlinked')[0].props.onClick()
  mc.sync()
  findAll(mc.tree, el => el.props?.['data-testid'] === 'preview-confirm')[0].props.onClick()
  await mc.waitFor(() => applyCalls === 1 && h.stack.cs.getActiveSnapshot(scopeKeyOf(h.scopeIn))?.revision === 1, 10000, 'import candidate apply persisted')
  await m.settle()
  await syncChild()
  assert.equal(applyCalls, 1, 'Import page explicit confirm called apply once')
  assert.equal(tableCount(h.store, 'continuity_decisions'), 1)
  const savedDec = JSON.parse(h.store.select('SELECT body FROM continuity_decisions LIMIT 1', [], 1)[0].body)
  assert.ok(String(savedDec.reason).includes('导入页编辑：订单导出 CSV 报表'), 'Import page edited title persisted in decision')
  assert.equal(attemptCount(h.store), 0)

  // Now local edit + cancel on Import page -> no additional Snapshot or decision.
  const otherArt = findAll(mc.tree, el => el.type === 'article').find(a => a.props?.['data-source-id'] !== sidImp)
  findAll(otherArt, el => el.props?.['data-role'] === 'candidate-notes-input')[0].props.onChange({target: {value: '只改本地草稿不保存'}})
  mc.sync()
  findAll(mc.tree, el => el.props?.['data-testid'] === 'preview-cancel')[0].props.onClick()
  await m.settle()
  await mc.settle()
  assert.equal(applyCalls, 1, 'Import page cancel calls zero additional apply')
  assert.equal(tableCount(h.store, 'continuity_snapshots'), 1)
  assert.equal(tableCount(h.store, 'continuity_decisions'), 1)
  mc.unmount()
  m.unmount()
})

// --- T03 编辑确认：标题+说明编辑、确认前后差异、持久化往返 ---
test('D02B-T03 编辑候选标题与说明后确认，差异可核对且刷新后恢复编辑内容', async t => {
  const h = await setupBoundProject(t)
  const {d: d0} = await previewWithDetail(h.stack.svc, h.sess, h.user, h.scopeIn)
  const target = d0.items.find(i => i.pendingClassification && i.candidateTitle.includes('补充异常重试说明乙'))
  assert.ok(target, 'found pending candidate item')
  const sid = String(target.sourceId)
  const beforeTitle = target.candidateTitle
  const newTitle = '人工修订：补充异常重试与幂等说明'
  const newNotes = '说明：覆盖超时与 429 重试，最多 3 次；不改变现有任务进度。'
  const reason = encodeCandidateDecisionReason({title: newTitle, notes: newNotes})
  const decInput = {sourceId: sid, action: 'CLASSIFY', taskKeys: [], reason}

  const {p: p1} = await previewWithDetail(h.stack.svc, h.sess, h.user, h.scopeIn, {decisions: [decInput]})
  const detail1 = await h.stack.svc.getPreview(
    sessCtxGet(h.sess, h.user, '/api/v1/continuity/preview'),
    {projectId: h.scopeIn.projectId, versionId: h.scopeIn.versionId, repoId: h.rid, ref: 'main', previewId: String(p1.previewId)},
  )
  const item1 = detail1.items.find(i => String(i.sourceId) === sid)
  assert.ok(item1, 'item present after preview projection')
  assert.equal(item1.candidateTitle, newTitle, 'preview item reflects edited title')
  const decoded = decodeCandidateDecisionReason(item1.decision?.reason)
  assert.deepEqual(decoded, {title: newTitle, notes: newNotes}, 'edited title+notes round-trip from decision reason')
  assert.equal(item1.decision?.origin, 'HUMAN')
  assert.equal(item1.decision?.decidedBy, h.user.accountId, 'decidedBy injected from authenticated session')
  assert.deepEqual(item1.previousTaskKeys, [], 'previousTaskKeys preserved as before state')

  const diff = buildCandidateConfirmationDiff(d0.items, detail1.items)
  const row = diff.rows.find(r => r.sourceId === sid)
  assert.ok(row && row.changed, 'diff marks edited candidate as changed')
  assert.equal(row.beforeTitle, beforeTitle)
  assert.equal(row.afterTitle, newTitle)
  assert.notEqual(row.beforeStatus, row.afterStatus, 'diff shows before/after status change')
  assert.ok(diff.changedCount >= 1)

  // Interactive Preview.tsx component check: local edit + diff + cancel has no onConfirm call; confirm emits CLASSIFY [] decision.
  const bundle = await buildD02BRunnerBundle(WEB_DIR)
  const runner = createRunner(bundle.reactShim)
  const confirms = []
  const m = runner.mount(bundle.ContinuityPreview, {
    value: {proposal: p1, items: detail1.items, decisions: detail1.decisions},
    lang: 'zh-CN',
    tasks: [],
    onConfirm: payload => { confirms.push(payload) },
  })
  await m.settle()
  const articles = findAll(m.tree, el => el.type === 'article' && el.props?.['data-source-id'] === sid)
  assert.equal(articles.length, 1)
  const inputs = findAll(articles[0], el => el.props?.['data-role'] === 'candidate-title-input')
  assert.equal(inputs.length, 1, 'Preview renders title input for candidate')
  // Cancel via real preview-cancel button -> onConfirm never called.
  const cancelBtn = findAll(m.tree, el => el.type === 'button' && el.props?.['data-testid'] === 'preview-cancel')[0]
  cancelBtn.props.onClick()
  await m.settle()
  assert.equal(confirms.length, 0, 'cancel never triggers onConfirm/apply')
  m.unmount()

  const snap = await applyPreviewDecision(h.stack.svc, h.sess, h.user, h.scopeIn, p1, [decInput], 't03-apply-edit')
  assert.equal(snap.revision, 1)
  const {d: after} = await previewWithDetail(h.stack.svc, h.sess, h.user, h.scopeIn)
  const afterItem = after.items.find(i => String(i.sourceId) === sid)
  assert.equal(afterItem.candidateTitle, newTitle, 'fresh preview after apply recovers edited title from persisted decision')
  assert.deepEqual(decodeCandidateDecisionReason(afterItem.decision?.reason), {title: newTitle, notes: newNotes})
  assert.equal(afterItem.pendingClassification, false)
  assert.ok(!after.candidates.some(c => c.sourceId === sid), 'confirmed item no longer listed as unmatched candidate brief')
})

// --- T04 关联已有任务 + 纠正关联保留历史 ---
test('D02B-T04 有已有任务时可选择关联，纠正关联保留决定历史与不可变快照历史', async t => {
  const pid = 'p-link', vid = 'v1'
  const tkA = taskKey('TASK_ALPHA', 'implementation', pid, vid)
  const tkB = taskKey('TASK_BETA', 'implementation', pid, vid)
  const specs = [
    {taskKey: tkA, title: 'Alpha 模块实现', goal: 'Alpha 模块实现', writeSet: ['src/alpha-module.ts']},
    {taskKey: tkB, title: 'Beta 模块实现', goal: 'Beta 模块实现', writeSet: ['src/beta-module.ts']},
    // Foreign project spec from buggy upstream port must never enter taskOptions.
    {taskKey: taskKey('FOREIGN_T', 'implementation', 'p-other-project', vid), title: 'Foreign task'},
  ]
  const h = await setupBoundProject(t, {
    pid, vid, rid: 'r-link',
    readme: '# Link repo\n\n- [ ] 处理现场交接说明文档\n',
    tasks: specs,
  })
  const {d: d0} = await previewWithDetail(h.stack.svc, h.sess, h.user, h.scopeIn)
  assert.ok(Array.isArray(d0.tasks), 'detail returns taskOptions list')
  const taskIds = d0.tasks.map(x => x.taskKey.taskId)
  assert.ok(taskIds.includes('TASK_ALPHA') && taskIds.includes('TASK_BETA'), 'existing in-scope tasks offered: ' + JSON.stringify(taskIds))
  assert.ok(!taskIds.includes('FOREIGN_T'), 'cross-project task never offered in taskOptions')
  const item0 = d0.items.find(i => i.candidateTitle.includes('处理现场交接说明文档'))
  assert.ok(item0, 'candidate item found')
  const sid = String(item0.sourceId)

  const decLinkA = {sourceId: sid, action: 'CLASSIFY', taskKeys: [tkA], reason: encodeCandidateDecisionReason({title: '现场交接说明（归 Alpha）', notes: '归到 T_A'})}
  const {p: pLinkA} = await previewWithDetail(h.stack.svc, h.sess, h.user, h.scopeIn, {decisions: [decLinkA]})
  assert.ok(pLinkA.matches.some(m => String(m.sourceId) === sid && m.taskKey.taskId === 'TASK_ALPHA' && m.basis === 'EXPLICIT'))
  assert.ok(!pLinkA.unmatched.map(String).includes(sid))
  const snap1 = await applyPreviewDecision(h.stack.svc, h.sess, h.user, h.scopeIn, pLinkA, [decLinkA], 't04-link-a')
  assert.equal(snap1.revision, 1)
  const stTaskA = snap1.tasks.find(t => t.taskKey.taskId === 'TASK_ALPHA')
  assert.ok(stTaskA, 'Snapshot records linked task key')
  assert.notEqual(stTaskA.progress, 'VERIFIED', 'linking candidate never marks task VERIFIED')
  assert.ok(!snap1.tasks.some(t => t.taskKey.projectId !== pid || t.taskKey.versionId !== vid), 'no cross-project task in Snapshot')

  // Correct association from T_A to T_B on a fresh preview (prior decision projected in preview).
  const {p: pFresh, d: dFresh} = await previewWithDetail(h.stack.svc, h.sess, h.user, h.scopeIn)
  assert.ok(pFresh.matches.some(m => String(m.sourceId) === sid && m.taskKey.taskId === 'TASK_ALPHA'), 'prior applied link re-projected into fresh preview after refresh')
  assert.ok(!pFresh.unmatched.map(String).includes(sid), 'previously linked candidate does not reappear as new unmatched candidate')
  const itemFresh = dFresh.items.find(i => String(i.sourceId) === sid)
  assert.deepEqual(itemFresh.taskKeys.map(k => k.taskId), ['TASK_ALPHA'])

  const decLinkB = {sourceId: sid, action: 'CLASSIFY', taskKeys: [tkB], reason: encodeCandidateDecisionReason({title: '现场交接说明（改归 Beta）', notes: '改关联到 T_B'})}
  const {p: pLinkB} = await previewWithDetail(h.stack.svc, h.sess, h.user, h.scopeIn, {decisions: [decLinkB]})
  const snap2 = await applyPreviewDecision(h.stack.svc, h.sess, h.user, h.scopeIn, pLinkB, [decLinkB], 't04-link-b')
  assert.equal(snap2.revision, 2)
  assert.equal(snap2.previousRevision, 1)

  const {d: afterCorr, p: afterCorrP} = await previewWithDetail(h.stack.svc, h.sess, h.user, h.scopeIn)
  const corrItem = afterCorr.items.find(i => String(i.sourceId) === sid)
  assert.deepEqual(corrItem.taskKeys.map(k => k.taskId), ['TASK_BETA'], 'current effective link is TASK_B')
  assert.deepEqual(corrItem.previousTaskKeys.map(k => k.taskId), ['TASK_ALPHA'], 'previousTaskKeys shows prior association TASK_ALPHA')
  assert.ok(afterCorrP.matches.some(m => String(m.sourceId) === sid && m.taskKey.taskId === 'TASK_BETA'))
  assert.ok(!afterCorrP.matches.some(m => String(m.sourceId) === sid && m.taskKey.taskId === 'TASK_ALPHA'), 'old task link removed from current matches')

  // Decision history preserved in append-only table AND exposed in getPreview.decisionHistory.
  const dbRows = h.store.select('SELECT seq, body FROM continuity_decisions WHERE scope_key=? AND source_id=? ORDER BY seq ASC', [scopeKeyOf(h.scopeIn), sid], 100)
  assert.equal(dbRows.length, 2, 'correction appends a new decision row instead of overwriting history')
  const dHist0 = JSON.parse(dbRows[0].body), dHist1 = JSON.parse(dbRows[1].body)
  assert.deepEqual(dHist0.taskKeys.map(k => k.taskId), ['TASK_ALPHA'])
  assert.ok(String(dHist0.reason).includes('归到 T_A'), 'original reason text still intact in history row 1')
  assert.deepEqual(dHist1.taskKeys.map(k => k.taskId), ['TASK_BETA'])
  assert.notEqual(dHist0.decisionId, dHist1.decisionId)
  assert.ok(Array.isArray(afterCorr.decisionHistory), 'getPreview exposes scoped decisionHistory')
  const histForSid = afterCorr.decisionHistory.filter(x => String(x.sourceId) === sid)
  assert.equal(histForSid.length, 2, 'decisionHistory over service returns both history entries')

  const snaps = h.stack.cs.listSnapshots(scopeKeyOf(h.scopeIn))
  assert.equal(snaps.length, 2, 'immutable Snapshot revisions retained')
  assert.ok(snaps[0].tasks.some(t => t.taskKey.taskId === 'TASK_ALPHA'))
  assert.ok(snaps[1].tasks.some(t => t.taskKey.taskId === 'TASK_BETA'))
})

// --- T05 忽略错误候选：EXCLUDE 持久化、不再作为待办候选出现、增量同步也不复活 ---
test('D02B-T05 忽略错误候选经 EXCLUDE 持久化，刷新/重复读取不复活且不产生全已核对假象', async t => {
  const SLUG = 'acme/widgets'
  const H = 'a'.repeat(40), T = 'b'.repeat(40)
  const fake = createFakeGithub({
    refs: {'heads/main': H},
    issues: [],
    pulls: [],
    comments: [
      commentObj(9101, 88, {body: '无关讨论甲：闲聊内容需要人工忽略', updated_at: '2026-12-24T10:00:00Z'}),
      commentObj(9102, 88, {body: '真实未完成事项：仍待核对处理', updated_at: '2026-12-24T10:00:00Z'}),
    ],
  })
  fake.addCommit(H, T, 'chore: base commit', [], '2026-12-20T10:00:00Z')
  const ghHttp = await serveGithubHttp(fake)
  t.after(() => ghHttp.close())

  const migs = registerMigrations()
  const {store} = openTempStore(t, {migrations: migs})
  const sess = makeRealSessions(store)
  const alice = await sess.login('alice', true)
  seedRegistry(store, {repoId: 'r-gh', repoName: SLUG, rootRef: 'ws-main'})
  seedProject(store, {projectId: 'p-gh', versionId: 'v1', repoId: 'r-gh', rootRef: 'ws-main', owner: alice.accountId})
  const ghSource = createGithubContinuitySource(
    createGithubReadPort(createFetchTransport({baseUrl: ghHttp.origin, authorization: async () => null}), {perPage: 50}),
    {now: () => NOW},
  )
  const svc = createContinuityService({
    store, sessions: sess.sessions, projects: sess.ports.projects, repositories: sess.ports.repositories,
    approvedRoots: sess.ports.approvedRoots, github: ghSource, resolveTasks: async () => [], clock: () => NOW,
  }, {origin: ORIGIN})
  const nextSvc = createContinuityNextService({
    service: svc, sessions: sess.sessions, resolveTasks: async () => [],
    listObservations: (_s, sc) => createContinuityStore(store).listObservations(scopeKeyOf(sc)),
  }, {origin: ORIGIN})
  const scopeIn = {projectId: 'p-gh', versionId: 'v1', repoId: 'r-gh', ref: 'main'}
  const ignoredSid = `github:comment:${SLUG}:9101`
  const keepSid = `github:comment:${SLUG}:9102`
  const getD = async previewId => svc.getPreview(sessCtxGet(sess, alice, '/api/v1/continuity/preview'), {...scopeIn, previewId: String(previewId)})

  const p0 = await svc.preview(wctx(sess, alice), {...scopeIn, local: false, includeCandidates: true})
  assert.ok(p0.unmatched.map(String).includes(ignoredSid))
  const p1 = await svc.preview(wctx(sess, alice), {
    ...scopeIn, local: false, includeCandidates: true,
    decisions: [{sourceId: ignoredSid, action: 'EXCLUDE', reason: '误导入的闲聊评论，人工忽略'}],
  })
  const snap1 = await svc.apply(wctx(sess, alice, '/api/v1/continuity/apply'), {
    ...scopeIn, previewId: p1.previewId, sourceDigest: p1.sourceDigest, expectedRevision: p1.expectedRevision,
    requestId: 't05-ignore-1', decisions: [{sourceId: ignoredSid, action: 'EXCLUDE', reason: '误导入的闲聊评论，人工忽略'}],
  })
  assert.equal(snap1.revision, 1)
  assert.ok(!snap1.suggestions.some(s => String(s.href ?? '').includes(encodeURIComponent(ignoredSid))), 'Snapshot suggestions do not reference ignored source for review')

  // Full fresh GitHub read (includeLists true) still returns the comment from source, but human EXCLUDE keeps it out of unmatched.
  const pAfter = await svc.preview(wctx(sess, alice), {...scopeIn, local: false, includeCandidates: true})
  assert.ok(!pAfter.unmatched.map(String).includes(ignoredSid), 'ignored comment not resurrected into unmatched on fresh full read')
  assert.ok(pAfter.unmatched.map(String).includes(keepSid), 'other unresolved comment still pending')
  const dAfter = await getD(pAfter.previewId)
  const ignoredItem = dAfter.items.find(i => String(i.sourceId) === ignoredSid)
  assert.ok(ignoredItem && ignoredItem.excluded === true && ignoredItem.category === 'EXCLUDED', 'ignored item shown as EXCLUDED in detail items')
  assert.equal(ignoredItem.decision?.action, 'EXCLUDE')
  assert.ok(!dAfter.candidates.some(c => c.sourceId === ignoredSid), 'ignored source absent from candidate briefs')

  const nx = await nextSvc.next(wctx(sess, alice, '/api/v1/continuity/next'), {
    ...scopeIn, intent: {kind: 'continue_next', origin: 'button'}, lang: 'zh',
  })
  assert.equal(nx.status, 'ok')
  const matCards = nx.cards.filter(c => c.action === 'review-candidates')
  assert.ok(matCards.some(c => String(c.href).includes(encodeURIComponent(keepSid)) || JSON.stringify(c).includes(keepSid)), 'remaining unresolved candidate still has review card')
  assert.ok(!matCards.some(c => JSON.stringify(c).includes(ignoredSid)), 'ignored candidate has no review-candidates card in next')
  assert.ok(!nx.cards.some(c => String(c.title).includes('任务证据当前已核对')), 'no false all-checked card')

  // Apply again with identical EXCLUDE decision (new requestId): decision_id UNIQUE dedupes, observation row count unchanged.
  const decRowsBefore = tableCount(store, 'continuity_decisions')
  const pAgain = await svc.preview(wctx(sess, alice), {...scopeIn, local: false, includeCandidates: true, decisions: [{sourceId: ignoredSid, action: 'EXCLUDE', reason: '误导入的闲聊评论，人工忽略'}]})
  await svc.apply(wctx(sess, alice, '/api/v1/continuity/apply'), {
    ...scopeIn, previewId: pAgain.previewId, sourceDigest: pAgain.sourceDigest, expectedRevision: pAgain.expectedRevision,
    requestId: 't05-ignore-2', decisions: [{sourceId: ignoredSid, action: 'EXCLUDE', reason: '误导入的闲聊评论，人工忽略'}],
  })
  assert.equal(tableCount(store, 'continuity_decisions'), decRowsBefore, 're-applying identical decision creates zero duplicate decision rows')
  assert.equal(tableCount(store, 'continuity_observations', 'stable_id=?', [ignoredSid]), 1, 'ignored source observation row deduped')
  assert.equal(attemptCount(store), 0)
})

// --- T06 刷新/重启恢复：真实HTTP Host + 真实SQLite重启 + 真实Chrome基本操作 ---
test('D02B-T06 真实Host局部与真实Chrome证明确认/忽略/保留/取消持久化且刷新与重启后恢复', {timeout: 240000}, async t => {
  const REPO_ID = 'r-d02b-web', ROOT_REF = 'ws-main', SLUG = 'acme/widgets'
  const repoDir = makeRepoWithReadme(t, [
    '# D02B Web 仓库',
    '',
    '- [ ] 浏览器候选甲：补充导入导出核对',
    '- [ ] 浏览器候选乙：误抓取的错误线索',
    '- [ ] 浏览器候选丙：暂时无法确认的遗留项',
    '',
  ].join('\n'))
  // Loopback-only GitHub fixture transport aligned to the exact local git commit/tree (zero external network).
  const H_GH = git(repoDir, ['rev-parse', 'HEAD'])
  const T_GH = git(repoDir, ['rev-parse', 'HEAD^{tree}'])
  const fakeGh = createFakeGithub({refs: {'heads/main': H_GH}, issues: [], pulls: [], comments: []})
  fakeGh.addCommit(H_GH, T_GH, 'docs: base commit', [], '2026-12-20T10:00:00Z')
  const ghHttp = await serveGithubHttp(fakeGh)
  t.after(() => ghHttp.close())
  const githubTransport = createFetchTransport({baseUrl: ghHttp.origin, authorization: async () => null})
  const wsPath = (rid, rootRef) => (rid === REPO_ID && rootRef === ROOT_REF ? repoDir : null)
  const migs = withCutover(CUTOVER)
  const invTmp = inventoryDirectory(repoDir, {repoId: REPO_ID, rootAlias: ROOT_REF, ref: 'main'})
  const invFind = part => {
    const c = invTmp.candidates.find(x => x.kind === 'readme-item' && x.title.includes(part))
    assert.ok(c, 'inventory candidate found for ' + part)
    return {candidateId: c.candidateId, sourceId: repoSpecId(REPO_ID, c.candidateId)}
  }
  const cands = {
    a: invFind('浏览器候选甲'),
    b: invFind('浏览器候选乙'),
    c: invFind('浏览器候选丙'),
  }
  const edit = {title: '浏览器确认后的导入导出核对', notes: '浏览器补充的必要说明：仅核对已支付订单'}

  // Build browser bundle mounting REAL ContinuityResume and REAL RequirementContext wired to REAL Host HTTP.
  const webOut = mkdtempSync(join(TMP_BASE, 'web-'))
  t.after(() => { try { rmSync(webOut, {recursive: true, force: true}) } catch {} })
  const browserBundle = async boot => {
    const {buildSync} = requireFromWeb('esbuild')
    const entry = `
import React, {useEffect, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {ContinuityResume} from './src/features/v220/continuity/Resume.tsx'
import {RequirementContext} from './src/features/v220/continuity/RequirementContext.tsx'
import {createContinuityClient} from './src/features/v220/continuity/client.ts'
const BOOT = ${JSON.stringify(boot)}
const tokOf = x => (x && x.csrfToken) || (x && x.session && x.session.csrfToken) || ''
async function main() {
  let r = await fetch('/api/v1/session', {credentials: 'same-origin'})
  let j = await r.json().catch(() => ({}))
  let csrf = tokOf(j)
  if (!r.ok || !csrf) {
    r = await fetch('/api/v1/session', {method: 'POST', headers: {'content-type': 'application/json'}, credentials: 'same-origin', body: JSON.stringify({name: BOOT.user, password: BOOT.password})})
    j = await r.json()
    csrf = tokOf(j)
  }
  if (!csrf) throw new Error('NO_CSRF')
  const fetchLike = async (url, init) => {
    const headers = Object.assign({}, (init && init.headers) || {})
    const method = (init && init.method) || 'GET'
    if (method !== 'GET' && !headers['x-csrf-token']) headers['x-csrf-token'] = csrf
    const resp = await fetch(url, {method, headers, body: init && init.body, credentials: 'same-origin'})
    return {status: resp.status, text: () => resp.text()}
  }
  const client = createContinuityClient({fetchLike, csrfToken: csrf})
  function App() {
    const [hash, setHash] = useState(() => window.location.hash)
    useEffect(() => {
      const on = () => setHash(window.location.hash)
      window.addEventListener('hashchange', on)
      return () => window.removeEventListener('hashchange', on)
    }, [])
    if (hash.startsWith('#/requirements')) {
      const params = new URLSearchParams(hash.split('?')[1] || '')
      const pid = params.get('projectId') || BOOT.scope.projectId
      const vid = params.get('versionId') || BOOT.scope.versionId
      const rid = params.get('repoId') || BOOT.scope.repoId
      const ref = params.get('ref') || BOOT.scope.ref
      const sid = params.get('sourceId') || ''
      const loadState = () => client.state({projectId: pid, versionId: vid, repoId: rid, ref})
      return React.createElement('div', null,
        React.createElement(RequirementContext, {projectId: pid, versionId: vid, repoId: rid, branchRef: ref, sourceId: sid, lang: 'zh-CN', loadState}),
        React.createElement('div', {'data-testid': 'current-hash'}, hash))
    }
    return React.createElement(ContinuityResume, {
      scope: BOOT.scope,
      projects: [{projectId: BOOT.scope.projectId, name: 'D02B本地项目', repository: BOOT.slug, binding: {repoId: BOOT.scope.repoId, rootRef: BOOT.rootRef}, versions: [{versionId: BOOT.scope.versionId, name: 'v2.2.0'}]}],
      lang: 'zh-CN', fetchLike, csrfToken: csrf, autoLoad: true, showActions: true,
    })
  }
  createRoot(document.getElementById('root')).render(React.createElement(App))
}
main().catch(e => { document.body.setAttribute('data-boot-error', String(e && e.message || e)) })
`
    buildSync({
      stdin: {contents: entry, resolveDir: WEB_DIR, loader: 'tsx'},
      outfile: join(webOut, 'app.js'), bundle: true, format: 'iife', platform: 'browser', jsx: 'automatic', logLevel: 'silent',
    })
    writeFileSync(join(webOut, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>D02B</title></head><body><div id="root"></div><script src="/app/app.js"></script></body></html>', 'utf8')
  }

  const directory = join(tempDir(t, 'd02b-http-store-'), 'data')
  const migsRun = async (mode, port) => {
    const origin = 'http://127.0.0.1:' + port
    let db
    if (mode === 'init') {
      const {createNew} = await import('../../../../../apps/tally-host/src/storage/index.ts')
      const created = createNew({directory, namespace: 'tally', migrations: migs})
      assert.equal(created.kind, 'opened')
      db = created.store
      initialize(db, 'c'.repeat(64))
    } else {
      const opened = openKnown({directory, namespace: 'tally', migrations: migs})
      assert.equal(opened.kind, 'opened', JSON.stringify(opened))
      db = opened.store
    }
    seedRegistry(db, {repoId: REPO_ID, repoName: SLUG, rootRef: ROOT_REF})
    const fenced = writer(db, readState(db))
    const host = registerRoutes(fenced, {origin, workspacePath: wsPath, githubTransport})
    const server = serveWeb(host, webOut)
    server.listen(port, '127.0.0.1')
    await once(server, 'listening')
    let stopped = false
    const stop = async () => {
      if (stopped) return
      stopped = true
      try { await new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }) } catch {}
      try { db.close() } catch {}
    }
    return {origin, port, host, server, db, stop}
  }

  const runPy = async spec => {
    const specFile = join(tempDir(t, 'd02b-pyspec-'), 'spec.json')
    writeFileSync(specFile, JSON.stringify(spec), 'utf8')
    const script = join(ROOT, 'tests', 'v220', 'nodes', 'R81', 'D02B', 'browser.py')
    return await new Promise(resolveRun => {
      const child = spawn(process.env.PYTHON || 'python', ['-E', '-B', script, specFile], {
        cwd: ROOT, windowsHide: true, env: {...process.env, PYTHONIOENCODING: 'utf-8'},
      })
      let out = '', err = ''
      child.stdout.setEncoding('utf8').on('data', d => { out += d })
      child.stderr.setEncoding('utf8').on('data', d => { err += d })
      const timer = setTimeout(() => { try { child.kill() } catch {} }, 110000)
      child.on('error', e => { clearTimeout(timer); resolveRun({status: -1, out, err: err + String(e)}) })
      child.on('close', status => { clearTimeout(timer); resolveRun({status, out, err}) })
    })
  }

  const port1 = Number(await freePort())
  let app = await migsRun('init', port1)
  t.after(async () => { await app.stop() })
  const scopeIn = {projectId: '', versionId: '', repoId: REPO_ID, ref: 'main'}
  // Real project/version/binding commands over HTTP.
  const login1 = await fetch(app.origin + '/api/v1/session', {
    method: 'POST', headers: {origin: app.origin, 'content-type': 'application/json'},
    body: JSON.stringify({name: 'owner', password: 'password-123', firstRun: true}),
  })
  assert.equal(login1.status, 200, await login1.clone().text())
  const loginBody = await login1.json()
  const H = {
    cookie: login1.headers.get('set-cookie').split(';')[0], origin: app.origin,
    'x-csrf-token': loginBody.session.csrfToken, 'content-type': 'application/json',
  }
  const postHttp = async (path, body) => {
    const r = await fetch(app.origin + '/api/v1/' + path, {method: 'POST', headers: H, body: JSON.stringify(body)})
    const txt = await r.text()
    return {status: r.status, body: txt ? JSON.parse(txt) : null, raw: txt}
  }
  const cp = await postHttp('projects', {schemaVersion: 1, action: 'createProject', commandId: randomUUID(), expectedRevision: 0, scope: {kind: 'GLOBAL'}, payload: {name: 'D02B浏览器接管项目'}})
  assert.equal(cp.status, 202, cp.raw)
  const pid = cp.body.evidenceRefs[0]
  const cv = await postHttp(`projects/${pid}/versions`, {schemaVersion: 1, action: 'createVersion', commandId: randomUUID(), expectedRevision: 0, scope: {kind: 'PROJECT', projectId: pid, versionId: null}, payload: {canonicalVersion: 'v2.2.0'}})
  assert.equal(cv.status, 202, cv.raw)
  const vid = cv.body.evidenceRefs[0]
  const cb = await postHttp(`projects/${pid}/bindings`, {schemaVersion: 1, action: 'bindProject', commandId: randomUUID(), expectedRevision: 1, scope: {kind: 'PROJECT', projectId: pid, versionId: null}, payload: {repoId: REPO_ID, rootRef: ROOT_REF, executor: 'local-codex', environment: 'local'}})
  assert.equal(cb.status, 202, cb.raw)
  scopeIn.projectId = pid
  scopeIn.versionId = vid

  browserBundle({user: 'owner', password: 'password-123', scope: scopeIn, slug: SLUG, rootRef: ROOT_REF})

  const specBase = {
    origin: app.origin, chrome: process.env.CHROMIUM_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    scope: scopeIn, cands, edit,
  }
  const r1 = await runPy({...specBase, phase: 'phase1', out_dir: join(tempDir(t, 'd02b-shots1-'), 'shots')})
  assert.equal(r1.status, 0, 'phase1 Chrome failed:\nstdout=' + r1.out.slice(-3000) + '\nstderr=' + r1.err.slice(-3000))
  const m1 = /D02B_BROWSER_JSON:(\{.*\})/.exec(r1.out)
  assert.ok(m1, 'phase1 JSON result missing: ' + r1.out.slice(-1000))
  const j1 = JSON.parse(m1[1])
  assert.equal(j1.ok, true)
  assert.equal(j1.applyPosts, 1)

  // Independent server-side verification (outside browser) after browser phase1, before restart.
  const csHttp = createContinuityStore(app.db)
  const sk = scopeKeyOf(scopeIn)
  assert.ok(csHttp.listAppliedDecisions(sk).some(d => d.action === 'EXCLUDE'), 'server Store holds EXCLUDE decision from browser')
  assert.ok(csHttp.listObservations(sk).some(o => String(o.stableId) === cands.c.sourceId), 'kept-pending candidate C observation persisted in Store')

  // Real Host + SQLite restart: close server and DB, reopen SQLite via openKnown on new port.
  await app.stop()
  const port2 = Number(await freePort())
  app = await migsRun('open', port2)
  browserBundle({user: 'owner', password: 'password-123', scope: scopeIn, slug: SLUG, rootRef: ROOT_REF})

  // Node HTTP verification after restart using createContinuityClient over real fetchLike.
  const sLogin = await fetch(app.origin + '/api/v1/session', {
    method: 'POST', headers: {origin: app.origin, 'content-type': 'application/json'},
    body: JSON.stringify({name: 'owner', password: 'password-123'}),
  })
  assert.equal(sLogin.status, 200)
  const sBody = await sLogin.json()
  const cookie2 = sLogin.headers.get('set-cookie').split(';')[0]
  const fetchLike = async (url, init = {}) => {
    const u = new URL(url, app.origin)
    const headers = {...(init.headers ?? {}), cookie: cookie2, origin: app.origin}
    const res = await fetch(u.href, {method: init.method ?? 'GET', headers, body: init.body})
    return {status: res.status, text: () => res.text()}
  }
  const client = createContinuityClient({fetchLike, csrfToken: sBody.session.csrfToken})
  const stHttp = await client.state(scopeIn)
  assert.equal(stHttp.kind, undefined, 'restarted Host serves confirmed Snapshot, not UNINITIALIZED')
  assert.equal(stHttp.revision, 1)
  const detailViaClient = await client.getPreview({previewId: (await client.preview({scope: scopeIn, github: false, local: {alias: ROOT_REF, read: true}, includeCandidates: true})).previewId, scope: scopeIn})
  assert.ok(detailViaClient.items.length >= 3, 'client.getPreview parses rich items after restart')
  const aItemHttp = detailViaClient.items.find(i => String(i.sourceId) === cands.a.sourceId)
  assert.equal(aItemHttp.candidateTitle, edit.title)

  const r2 = await runPy({...specBase, origin: app.origin, phase: 'phase2', out_dir: join(tempDir(t, 'd02b-shots2-'), 'shots')})
  assert.equal(r2.status, 0, 'phase2 Chrome failed:\nstdout=' + r2.out.slice(-3000) + '\nstderr=' + r2.err.slice(-3000))
  const m2 = /D02B_BROWSER_JSON:(\{.*\})/.exec(r2.out)
  assert.ok(m2 && JSON.parse(m2[1]).ok, 'phase2 JSON ok missing: ' + r2.out.slice(-1000))
  t.diagnostic('realChrome=' + JSON.stringify({version: j1.chromeVersion, phase1: j1, phase2: JSON.parse(m2[1])}))
})

// --- T07 重复导入：候选/任务/执行不重复，收据幂等 ---
test('D02B-T07 重复导入与重复确认不重复候选、任务或执行，requestId 重放返回原快照', async t => {
  const pid = 'p-dup', vid = 'v1', rid = 'r-dup'
  const tkExist = taskKey('TASK_EXIST', 'implementation', pid, vid)
  const h = await setupBoundProject(t, {
    pid, vid, rid,
    readme: '# Dup\n\n- [ ] 去重验证候选内容\n- [ ] 待保留候选内容\n',
    tasks: [{taskKey: tkExist, title: 'Existing task', writeSet: ['src/exist.ts']}],
  })
  const {d: d0} = await previewWithDetail(h.stack.svc, h.sess, h.user, h.scopeIn)
  const cItem = d0.items.find(i => i.candidateTitle.includes('去重验证候选内容'))
  assert.ok(cItem)
  const sid = String(cItem.sourceId)
  const dec = {sourceId: sid, action: 'CLASSIFY', taskKeys: [tkExist], reason: encodeCandidateDecisionReason({title: '去重验证候选内容', notes: '关联既有任务'})}

  const {p: p1} = await previewWithDetail(h.stack.svc, h.sess, h.user, h.scopeIn, {decisions: [dec]})
  const snap1 = await applyPreviewDecision(h.stack.svc, h.sess, h.user, h.scopeIn, p1, [dec], 't07-fixed-req')
  assert.equal(snap1.revision, 1)

  // Same requestId replay returns identical Snapshot and does not advance revision or write duplicate rows.
  const obsRows1 = tableCount(h.store, 'continuity_observations')
  const decRows1 = tableCount(h.store, 'continuity_decisions')
  const snap1Replay = await applyPreviewDecision(h.stack.svc, h.sess, h.user, h.scopeIn, p1, [dec], 't07-fixed-req')
  assert.deepEqual(snap1Replay, snap1, 'identical requestId replays durable receipt with original Snapshot')
  assert.equal(tableCount(h.store, 'continuity_snapshots'), 1)

  // Repeated fresh imports with NEW requestIds: CAS advances Snapshot revision but dedupes rows & task entries.
  for (let i = 0; i < 3; i++) {
    const {p, d} = await previewWithDetail(h.stack.svc, h.sess, h.user, h.scopeIn, {decisions: [dec]})
    assert.ok(!p.unmatched.map(String).includes(sid), `import #${i}: confirmed candidate not in unmatched`)
    assert.ok(!d.candidates.some(c => c.sourceId === sid), `import #${i}: confirmed candidate not duplicated in candidate list`)
    const snapN = await applyPreviewDecision(h.stack.svc, h.sess, h.user, h.scopeIn, p, [dec], 't07-new-req-' + i)
    assert.equal(snapN.revision, 2 + i)
    const taskIds = snapN.tasks.map(x => `${x.taskKey.projectId}/${x.taskKey.versionId}/${x.taskKey.phase}/${x.taskKey.taskId}`)
    assert.equal(new Set(taskIds).size, taskIds.length, 'Snapshot.tasks has no duplicate task keys')
    assert.equal(taskIds.filter(x => x.endsWith('/TASK_EXIST')).length, 1, 'linked existing task appears exactly once')
  }
  assert.equal(tableCount(h.store, 'continuity_observations'), obsRows1, 'repeated imports add zero duplicate observation rows')
  assert.equal(tableCount(h.store, 'continuity_decisions'), decRows1, 'repeated identical decisions add zero decision rows')
  assert.equal(attemptCount(h.store), 0, 'repeated imports never create executions')
  assert.equal(tableCount(h.store, 'continuity_handoffs'), 0)
})

// --- T08 取消：无任何业务变更（无快照/决定/观测/水位/绑定变化） ---
test('D02B-T08 取消候选处理与未确认预览均无业务写入或业务状态变化', async t => {
  const h = await setupBoundProject(t, {
    readme: '# Cancel repo\n\n- [ ] 取消测试候选事项\n',
  })
  const beforeSnapCount = tableCount(h.store, 'continuity_snapshots')
  const beforeDecCount = tableCount(h.store, 'continuity_decisions')
  const beforeObsCount = tableCount(h.store, 'continuity_observations')
  const beforeWmCount = tableCount(h.store, 'continuity_watermarks')
  const beforeScopeState = tableCount(h.store, 'continuity_scope_state')

  // Stage preview WITH local candidate decisions, then cancel (never call apply).
  const {d} = await previewWithDetail(h.stack.svc, h.sess, h.user, h.scopeIn)
  const sid = String(d.items.find(i => i.candidateTitle.includes('取消测试候选事项')).sourceId)
  await previewWithDetail(h.stack.svc, h.sess, h.user, h.scopeIn, {
    decisions: [
      {sourceId: sid, action: 'CLASSIFY', taskKeys: [], reason: encodeCandidateDecisionReason({title: '本不该落库的标题', notes: '取消'})},
    ],
  })

  assert.equal(tableCount(h.store, 'continuity_snapshots'), beforeSnapCount, 'cancelled preview wrote zero snapshots')
  assert.equal(tableCount(h.store, 'continuity_decisions'), beforeDecCount, 'cancelled preview wrote zero applied decisions')
  assert.equal(tableCount(h.store, 'continuity_observations'), beforeObsCount, 'cancelled preview wrote zero confirmed observations')
  assert.equal(tableCount(h.store, 'continuity_watermarks'), beforeWmCount, 'cancelled preview advanced zero watermarks')
  assert.equal(tableCount(h.store, 'continuity_scope_state'), beforeScopeState, 'cancelled preview changed zero scope active pointers')
  const st = await h.stack.svc.state(sessCtxGet(h.sess, h.user, '/api/v1/continuity/state'), {...h.scopeIn})
  assert.equal(st.kind, 'UNINITIALIZED', 'active continuity state still uninitialized after cancel')
  const projRow = h.store.select('SELECT record FROM projects WHERE project_id=?', [h.scopeIn.projectId], 1)[0]
  assert.equal(JSON.parse(projRow.record).revision, 1, 'project record revision unchanged by preview/cancel')

  // Pure import flow cancel never calls bind/done ports.
  const {initialImportState, cancelImport} = await import('../../../../../apps/tally-web/src/features/v220/projects/import.ts')
  const st0 = initialImportState([{projectId: h.scopeIn.projectId, name: 'P', repository: 'acme/x', versions: [{versionId: 'v1', name: 'v1'}]}], {projectId: h.scopeIn.projectId, repoId: h.rid, ref: 'main'})
  const cancelled = cancelImport(st0)
  assert.equal(cancelled.cancelled, true)

  // Interactive Preview.tsx cancel after editing title resets local decisions and calls onCancel but NOT onConfirm.
  const bundle = await buildD02BRunnerBundle(WEB_DIR)
  const runner = createRunner(bundle.reactShim)
  let confirmCount = 0, cancelCount = 0
  const {p: baseP} = await previewWithDetail(h.stack.svc, h.sess, h.user, h.scopeIn)
  const m2 = runner.mount(bundle.ContinuityPreview, {
    value: {proposal: baseP, items: d.items, decisions: d.decisions},
    lang: 'zh-CN',
    onConfirm: () => { confirmCount++ },
    onCancel: () => { cancelCount++ },
  })
  await m2.settle()
  let art = findAll(m2.tree, el => el.type === 'article' && el.props?.['data-source-id'] === sid)[0]
  const titleInput = findAll(art, el => el.props?.['data-role'] === 'candidate-title-input')[0]
  titleInput.props.onChange({target: {value: '本地草稿标题'}})
  m2.sync()
  art = findAll(m2.tree, el => el.type === 'article' && el.props?.['data-source-id'] === sid)[0]
  const confirmLocalBtn = findAll(art, el => el.props?.['data-role'] === 'candidate-confirm-unlinked')[0]
  confirmLocalBtn.props.onClick()
  await m2.settle()
  assert.equal(confirmCount, 0, 'staging local candidate confirm does not call onConfirm before footer apply')
  const cancelBtn = findAll(m2.tree, el => el.props?.['data-testid'] === 'preview-cancel')[0]
  cancelBtn.props.onClick()
  await m2.settle()
  assert.equal(cancelCount, 1)
  assert.equal(confirmCount, 0, 'cancel after local staging never triggers confirm')
  m2.unmount()
  assert.equal(tableCount(h.store, 'continuity_decisions'), 0)
})

// --- T09 跨项目拒绝：跨项目任务键/来源/previewId/actor 全部拒绝且不串数据 ---
test('D02B-T09 跨项目任务键、来源、预览ID与无权限用户均被拒绝且不串写数据', async t => {
  const migs = registerMigrations()
  const {store} = openTempStore(t, {migrations: migs})
  const sess = makeRealSessions(store)
  const alice = await sess.login('alice', true)
  const mallory = await sess.login('mallory', false)
  const rid = 'r-shared'
  seedRegistry(store, {repoId: rid, repoName: 'acme/shared-repo', rootRef: 'ws-main'})
  seedProject(store, {projectId: 'p-one', versionId: 'v1', repoId: rid, rootRef: 'ws-main', owner: alice.accountId})
  seedProject(store, {projectId: 'p-two', versionId: 'v-p2', repoId: rid, rootRef: 'ws-main', owner: mallory.accountId, grants: {[alice.accountId]: 'write'}})

  const dirA = makeRepoWithReadme(t, '# A\n\n- [ ] 项目一专属候选材料\n')
  const localA = createLocalGitSource({workspacePath: (r, a) => (r === rid && a === 'ws-main' ? dirA : null)})
  const svc = createContinuityService({
    store, sessions: sess.sessions, projects: sess.ports.projects, repositories: sess.ports.repositories,
    approvedRoots: sess.ports.approvedRoots, workspacePath: () => dirA, local: localA,
    resolveTasks: async (_s, sc) => (sc.projectId === 'p-one' ? [{taskKey: taskKey('TASK_P1', 'implementation', 'p-one', 'v1'), title: 'P1 task'}] : []),
    clock: () => NOW,
  }, {origin: ORIGIN})

  const s1 = mkScope('p-one', 'v1', rid, 'main')
  const s2 = mkScope('p-two', 'v-p2', rid, 'main')
  const p1 = await svc.preview(wctx(sess, alice), {...s1, github: false, local: {alias: 'ws-main', read: true}, includeCandidates: true})
  const d1 = await svc.getPreview(sessCtxGet(sess, alice, '/api/v1/continuity/preview'), {...s1, previewId: String(p1.previewId)})
  const sid1 = String(d1.items.find(i => i.candidateTitle.includes('项目一专属候选材料')).sourceId)

  // Apply one P1 decision so P1 has decision history and observations.
  const dec1 = {sourceId: sid1, action: 'CLASSIFY', taskKeys: [], reason: 'P1 人工确认'}
  await svc.apply(wctx(sess, alice, '/api/v1/continuity/apply'), {
    ...s1, previewId: p1.previewId, sourceDigest: p1.sourceDigest, expectedRevision: p1.expectedRevision, requestId: 't09-p1-apply', decisions: [dec1],
  })

  const assertRejected = async (fn, label) => {
    let threw = false
    try { await fn() } catch (e) {
      threw = true
      assert.ok((e.status >= 400 && e.status < 500), label + ' expected 4xx refusal, got ' + e.status + ' ' + (e.code || e.message))
    }
    assert.ok(threw, label + ' must be refused')
  }

  // 1. Cross-project taskKey in decision on P1 -> 422.
  const foreignTk = taskKey('TASK_P2', 'implementation', 'p-two', 'v-p2')
  await assertRejected(() => svc.preview(wctx(sess, alice), {
    ...s1, github: false, local: {alias: 'ws-main', read: true}, includeCandidates: true,
    decisions: [{sourceId: sid1, action: 'CLASSIFY', taskKeys: [foreignTk]}],
  }), 'cross-project taskKey in preview decisions')

  // 2. Cross-version taskKey in decision on P1 -> 422.
  await assertRejected(() => svc.preview(wctx(sess, alice), {
    ...s1, github: false, local: {alias: 'ws-main', read: true}, includeCandidates: true,
    decisions: [{sourceId: sid1, action: 'CLASSIFY', taskKeys: [taskKey('TASK_P1', 'implementation', 'p-one', 'v-other')]}],
  }), 'cross-version taskKey in preview decisions')

  // 3. Unknown sourceId (not in P1 scope) decision on P1 -> 422 DECISION_SOURCE_UNKNOWN.
  await assertRejected(() => svc.preview(wctx(sess, alice), {
    ...s1, github: false, local: {alias: 'ws-main', read: true}, includeCandidates: true,
    decisions: [{sourceId: 'source-from-project-two-only', action: 'EXCLUDE'}],
  }), 'foreign sourceId in decisions')

  // 4. Mallory (no grant on P1) cannot preview/getPreview/apply on P1.
  await assertRejected(() => svc.preview(wctx(sess, mallory), {...s1, github: false, includeCandidates: true}), 'unauthorized project preview')
  await assertRejected(() => svc.getPreview(sessCtxGet(sess, mallory, '/api/v1/continuity/preview'), {...s1, previewId: String(p1.previewId)}), 'unauthorized getPreview')
  await assertRejected(() => svc.apply(wctx(sess, mallory, '/api/v1/continuity/apply'), {
    ...s1, previewId: p1.previewId, sourceDigest: p1.sourceDigest, expectedRevision: p1.expectedRevision, requestId: 't09-mallory', decisions: [dec1],
  }), 'unauthorized apply by other project owner')

  // 5. Alice takes P1 previewId but applies with P2 scope -> SCOPE_MISMATCH, zero writes to P2 scope tables.
  await assertRejected(() => svc.apply(wctx(sess, alice, '/api/v1/continuity/apply'), {
    ...s2, previewId: p1.previewId, sourceDigest: p1.sourceDigest, expectedRevision: 0, requestId: 't09-cross-scope-apply', decisions: [dec1],
  }), 'apply P1 preview into P2 scope')

  // 6. getPreview cross-project scope query rejected even for owner of both? Use P2 query with P1 previewId -> refused.
  await assertRejected(() => svc.getPreview(sessCtxGet(sess, alice, '/api/v1/continuity/preview'), {...s2, previewId: String(p1.previewId)}), 'getPreview cross-project scope')

  // P2 scope must have zero snapshots/decisions/observations and UNINITIALIZED state; P2 decisions isolated.
  const sk2 = scopeKeyOf(s2)
  assert.equal(tableCount(store, 'continuity_snapshots', 'scope_key=?', [sk2]), 0, 'P2 has zero snapshots')
  assert.equal(tableCount(store, 'continuity_decisions', 'scope_key=?', [sk2]), 0, 'P2 has zero decisions leaked from P1')
  const st2 = await svc.state(sessCtxGet(sess, mallory, '/api/v1/continuity/state'), {...s2})
  assert.equal(st2.kind, 'UNINITIALIZED', 'P2 continuity state unaffected by P1 apply')
  assert.equal(tableCount(store, 'continuity_decisions', 'scope_key=?', [scopeKeyOf(s1)]), 1, 'P1 has only its own 1 decision')
})

// --- T10 无正式任务创建条件入口：明确下一步、携带候选上下文进入既有需求/计划流程、不伪造 taskKey ---
test('D02B-T10 无正式任务创建条件时给出可执行下一步并携带候选上下文进入既有需求/计划流程', async t => {
  const dir = tempDir(t, 'd02b-t10-host-')
  const directory = join(dir, 'data')
  const migs = withCutover(CUTOVER)
  const port = Number(await freePort())
  const origin = 'http://127.0.0.1:' + port
  const {createNew} = await import('../../../../../apps/tally-host/src/storage/index.ts')
  const created = createNew({directory, namespace: 'tally', migrations: migs})
  assert.equal(created.kind, 'opened')
  const db = created.store
  initialize(db, 'c'.repeat(64))
  const REPO_ID = 'r-t10', ROOT_REF = 'ws-main', SLUG = 'acme/t10-repo'
  const repoDir = makeRepoWithReadme(t, '# T10 repo\n\n- [ ] 无任务项目里的核心需求候选\n')
  const wsPath = (rid, rootRef) => (rid === REPO_ID && rootRef === ROOT_REF ? repoDir : null)
  seedRegistry(db, {repoId: REPO_ID, repoName: SLUG, rootRef: ROOT_REF})
  const fenced = writer(db, readState(db))
  const host = registerRoutes(fenced, {origin, workspacePath: wsPath})
  const webOut = mkdtempSync(join(TMP_BASE, 't10-web-'))
  writeFileSync(join(webOut, 'index.html'), '<!doctype html><html><body></body></html>')
  const server = serveWeb(host, webOut)
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    try { await new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }) } catch {}
    try { db.close() } catch {}
    try { rmSync(webOut, {recursive: true, force: true}) } catch {}
  })

  assert.ok(host.routes.some(r => r.method === 'POST' && r.path === '/api/v1/plan'), 'normal POST /api/v1/plan route mounted')
  assert.ok(host.routes.some(r => r.method === 'POST' && r.path === '/api/v1/continuity/handoff'), 'normal continuity handoff route mounted')

  const login = await fetch(origin + '/api/v1/session', {
    method: 'POST', headers: {origin, 'content-type': 'application/json'},
    body: JSON.stringify({name: 'owner', password: 'password-123', firstRun: true}),
  })
  assert.equal(login.status, 200)
  const lj = await login.json()
  const H = {cookie: login.headers.get('set-cookie').split(';')[0], origin, 'x-csrf-token': lj.session.csrfToken, 'content-type': 'application/json'}
  const httpCall = async (method, path, body) => {
    const r = await fetch(origin + '/api/v1/' + path, {method, headers: method === 'GET' ? {cookie: H.cookie, origin} : H, ...(body !== undefined ? {body: JSON.stringify(body)} : {})})
    const txt = await r.text()
    let parsed = null
    try { parsed = txt ? JSON.parse(txt) : null } catch {}
    return {status: r.status, body: parsed, raw: txt}
  }
  const cp = await httpCall('POST', 'projects', {schemaVersion: 1, action: 'createProject', commandId: randomUUID(), expectedRevision: 0, scope: {kind: 'GLOBAL'}, payload: {name: 'T10无任务项目'}})
  const pid = cp.body.evidenceRefs[0]
  const cv = await httpCall('POST', `projects/${pid}/versions`, {schemaVersion: 1, action: 'createVersion', commandId: randomUUID(), expectedRevision: 0, scope: {kind: 'PROJECT', projectId: pid, versionId: null}, payload: {canonicalVersion: 'v2.2.0'}})
  const vid = cv.body.evidenceRefs[0]
  const cb = await httpCall('POST', `projects/${pid}/bindings`, {schemaVersion: 1, action: 'bindProject', commandId: randomUUID(), expectedRevision: 1, scope: {kind: 'PROJECT', projectId: pid, versionId: null}, payload: {repoId: REPO_ID, rootRef: ROOT_REF, executor: 'local-codex', environment: 'local'}})
  assert.equal(cb.status, 202, cb.raw)

  const scopeIn = {projectId: pid, versionId: vid, repoId: REPO_ID, ref: 'main'}
  const prevHttp = await httpCall('POST', 'continuity/preview', {...scopeIn, github: false, local: {alias: ROOT_REF, read: true}, includeCandidates: true})
  assert.equal(prevHttp.status, 200, prevHttp.raw)
  const p = prevHttp.body
  const detHttp = await httpCall('GET', `continuity/preview?${new URLSearchParams({...scopeIn, previewId: String(p.previewId)}).toString()}`)
  assert.equal(detHttp.status, 200, detHttp.raw)
  const det = detHttp.body
  assert.ok(Array.isArray(det.tasks) && det.tasks.length === 0, 'no formal tasks exist to link to')
  const cand = det.candidates.find(c => c.title.includes('无任务项目里的核心需求候选'))
  assert.ok(cand, 'candidate present in HTTP preview detail')

  const reason = encodeCandidateDecisionReason({title: '核心导出需求（人工确认版）', notes: '走正常需求生成流程'})
  const dec = {sourceId: cand.sourceId, action: 'CLASSIFY', taskKeys: [], reason}
  const applyHttp = await httpCall('POST', 'continuity/apply', {
    ...scopeIn, previewId: p.previewId, sourceDigest: p.sourceDigest, expectedRevision: p.expectedRevision, requestId: 't10-apply-1', decisions: [dec],
  })
  assert.equal(applyHttp.status, 200, applyHttp.raw)
  const snap = applyHttp.body
  assert.equal(parseSnapshot(snap).ok, true)
  assert.equal(snap.tasks.length, 0, 'no formal task fabricated in Snapshot.tasks')

  const nextSug = snap.suggestions.find(s => s.action === CANDIDATE_REQUIREMENTS_ACTION)
  assert.ok(nextSug, 'Snapshot suggestions provide candidate-requirements next step')
  assert.equal(nextSug.taskKey, undefined, 'candidate-requirements suggestion never carries fabricated taskKey')
  assert.ok(nextSug.label.includes('核心导出需求（人工确认版）'), 'suggestion carries edited candidate title: ' + nextSug.label)
  assert.ok(nextSug.href.startsWith('#/requirements?') && nextSug.href.includes('sourceId='), 'suggestion href enters requirements page with sourceId context: ' + nextSug.href)
  assert.ok(nextSug.href.length <= 600)

  // Route-port parses requirement flow URL onto real existing 'requirements' page with project/version/ref/repoId.
  const loc = parseLocation(nextSug.href)
  assert.equal(loc.page, 'requirements')
  assert.equal(loc.projectId, pid)
  assert.equal(loc.versionId, vid)
  assert.equal(loc.repoId, REPO_ID)
  assert.equal(loc.ref, 'main')

  // Pure context extraction from persisted Snapshot state.
  const ctxInfo = candidateRequirementContextFromState(snap, cand.sourceId)
  assert.equal(ctxInfo.found, true)
  assert.ok(ctxInfo.label.includes('核心导出需求（人工确认版）'))

  // RequirementContext React component renders candidate context + formal task / handoff explanation.
  const bundle = await buildD02BRunnerBundle(WEB_DIR)
  const runner = createRunner(bundle.reactShim)
  const m = runner.mount(bundle.RequirementContext, {
    projectId: pid, versionId: vid, repoId: REPO_ID, branchRef: 'main', sourceId: cand.sourceId, lang: 'zh-CN',
    loadState: async () => snap,
  })
  await m.settle()
  const compText = textOf(m.tree)
  assert.ok(compText.includes('核心导出需求（人工确认版）'), 'RequirementContext shows persisted candidate title: ' + compText)
  assert.ok(/正式任务/.test(compText) && /需求|计划/.test(compText), 'RequirementContext explains formal task via requirement/plan flow: ' + compText)
  assert.ok(/交接/.test(compText), 'RequirementContext explains handoff still needs formal task: ' + compText)
  m.unmount()

  // Real shell + real registerPages 'requirements' route renders RequirementContext banner for hash with sourceId.
  const w = createWorld(bundle, {initialHash: '#/requirements?projectId=p1&versionId=v1&sourceId=' + encodeURIComponent(cand.sourceId)})
  const origRead = w.http.read
  w.http.read = async path => {
    const r = await origRead(path)
    const u = new URL(path, 'http://local')
    if (u.pathname === '/continuity/state' && r && r.ok && r.value && !r.value.kind) {
      return {ok: true, value: {...r.value, suggestions: [...(r.value.suggestions ?? []), nextSug]}}
    }
    return r
  }
  try {
    await w.startAndWaitReady()
    const entry = await w.mountPage('requirements')
    const resolvedTree = await entry.resolved()
    const ctxNodes = findAll(resolvedTree, el => typeof el.type === 'function' && (el.type === bundle.RequirementContext || el.type.name === 'RequirementContext'))
    assert.equal(ctxNodes.length, 1, 'real registry requirements page renders RequirementContext element for #/requirements?sourceId=...')
    assert.ok(textOf(resolvedTree).includes('流程会话'), 'normal requirements flow controls still present alongside candidate context')
    const cm = runner.mount(ctxNodes[0].type, ctxNodes[0].props)
    await cm.settle()
    assert.ok(textOf(cm.tree).includes('核心导出需求（人工确认版）'), 'registry-mounted context banner shows candidate title: ' + textOf(cm.tree).slice(0, 300))
    cm.unmount()
    await entry.unmount()
  } finally {
    await w.cleanup()
  }

  // Pure next suggestion from real C07 next service includes non-task candidate-requirements entry.
  // Normal POST /plan with no planner/workflows refuses cleanly and creates zero tasks.
  const planRes = await httpCall('POST', 'plan', {projectId: pid, versionId: vid, phase: 'requirements'})
  assert.ok(planRes.status >= 400 && planRes.status < 600, 'plan without planner refuses cleanly, got ' + planRes.status + ' ' + planRes.raw)

  // Normal handoff entry requires formal task: handoff for nonexistent taskKey refused, zero handoff rows written.
  const fakeTk = taskKey('NEVER_FABRICATED_TASK', 'implementation', pid, vid)
  const hoRes = await httpCall('POST', 'continuity/handoff', {
    ...scopeIn, taskKey: fakeTk, phase: 'implementation', taskId: 'NEVER_FABRICATED_TASK',
    revision: snap.revision, requestId: 't10-handoff-missing-task', mode: 'execute', lang: 'zh-CN',
  })
  assert.ok(hoRes.status >= 400 && hoRes.status < 500, 'handoff for non-formal task must be refused 4xx, got ' + hoRes.status + ' ' + hoRes.raw)
  assert.equal(tableCount(db, 'continuity_handoffs'), 0, 'refused handoff wrote zero handoff rows')
  assert.equal(attemptCount(db), 0, 'zero execution attempts from requirement entry / plan / handoff checks')
})
