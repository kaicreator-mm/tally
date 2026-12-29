import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'

import {createHost} from '../../../../../apps/tally-host/src/entry.ts'
import {sqlitePorts} from '../../../../../apps/tally-host/src/storage/index.ts'
import {asId} from '../../../../../apps/tally-host/src/ports/index.ts'
import {serveWeb} from '../../../../../apps/tally-host/src/routes/http.ts'
import {createContinuityService} from '../../../../../apps/tally-host/src/continuity/service.ts'
import {createContinuityStore} from '../../../../../apps/tally-host/src/continuity/store.ts'
import {createMaterialIntakeService} from '../../../../../apps/tally-host/src/continuity/material-service.ts'
import {createMaterialStore} from '../../../../../apps/tally-host/src/continuity/material-store.ts'
import {
  makeTemp, openStore, makeLocalRepo, seedRegistry, launchT03Host, loginClient,
  createProjectWithVersion, bindProject, fakeGithubTransport, bindExchangeInbox, stageBatch, countTable,
} from './helpers.mjs'
import {makeInboxSim} from '../T02/helpers.mjs'

async function setupReviewHarness(t, files) {
  const dir = makeTemp(t, 't03-review-cancel-')
  const realStore = openStore(join(dir, 'data'))
  const repo = makeLocalRepo(join(dir, 'worktree'))
  seedRegistry(realStore)
  const sim = makeInboxSim()
  const exchange = {
    executable: process.platform==='win32'?'C:/approved/rclone.exe':'/opt/Host Approved/rclone', runner: sim.runner,
    roots: [{remoteKey: 'drive', rootKey: 'inbox', label: 'Inbox', target: 'drive:Inbox', mode: 'readwrite'}],
    stagingRoot: join(dir, 'exchange-staging'),
    limits: {maxBytes: 10485760, maxEntries: 200, timeoutMs: 10000},
  }
  const first = await launchT03Host(t, {store: realStore, exchange, workspacePath: () => repo.dir, githubTransport: fakeGithubTransport().transport, closeStore: false})
  const origin = first.origin
  const owner = await loginClient(origin, 't03revowner', true)
  const proj = await createProjectWithVersion(owner, 'T03 Review Cancel Project')
  await bindProject(owner, proj.projectId)
  const mapping = await bindExchangeInbox(owner, proj.scope)
  const staged = await stageBatch(sim, owner, proj.scope, mapping.mappingId, files)
  await first.close() // HTTP stopped only; Store and session rows persist

  const hooksObj = {afterAnalysis: null, afterRealReceipt: null, afterNextTxCommit: null}
  const proxyStore = new Proxy(realStore, {
    get(target, prop, receiver) {
      if (prop === 'transact') {
        return (rev, work) => {
          const out = target.transact(rev, work)
          if (out.kind === 'applied' && hooksObj.afterNextTxCommit) {
            const fn = hooksObj.afterNextTxCommit
            hooksObj.afterNextTxCommit = null // fire once at exact commit boundary
            fn()
          }
          return out
        }
      }
      const val = Reflect.get(target, prop, receiver)
      return typeof val === 'function' ? val.bind(target) : val
    },
  })

  const sp = sqlitePorts(realStore)
  let materialSvc = null
  const port = Number(new URL(origin).port)
  const host = createHost({
    clock: {now: () => new Date().toISOString()}, ids: {next: () => asId(randomUUID())}, log: {write: () => {}},
    accounts: sp.accounts, sessions: sp.sessions, projects: sp.projects, repositories: sp.repositories, approvedRoots: sp.approvedRoots,
  }, {
    origin,
    mount: (sessions) => {
      const realCs = createContinuityService({
        store: realStore, sessions, projects: sp.projects, repositories: sp.repositories, approvedRoots: sp.approvedRoots,
        workspacePath: () => repo.dir, clock: () => new Date().toISOString(),
      })
      const wrappedCs = {
        ...realCs,
        receipt: (ctx, input) => Promise.resolve(realCs.receipt(ctx, input)).then(out => {
          hooksObj.afterRealReceipt?.()
          return out
        }),
      }
      materialSvc = createMaterialIntakeService({
        store: proxyStore, sessions, projects: sp.projects, continuityService: wrappedCs,
      }, {origin, hooks: {afterAnalysis: () => hooksObj.afterAnalysis?.()}})
      return []
    },
  })
  const server = serveWeb(host)
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    try { await new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }) } catch {}
    try { realStore.close() } catch {}
  })
  return {realStore, origin, owner, scope: proj.scope, staged, hooksObj, svc: () => materialSvc, cs: createContinuityStore(realStore), matStore: createMaterialStore(realStore)}
}

const isCancelled = e => e && e.code === 'CANCELLED'

test('review pre-aborted text and candidate previews do zero Store transactions (pre-commit cancel = zero writes)', async t => {
  const {realStore, owner, scope, staged, svc} = await setupReviewHarness(t, [
    {name: '预取消文本.txt', content: '预取消普通文本内容'},
    {name: '预取消文档.md', content: '# 预取消文档内容\n'},
  ])
  for (const name of ['预取消文本.txt', '预取消文档.md']) {
    const revBefore = realStore.snapshot().revision
    const pBefore = countTable(realStore, 'continuity_previews'), sBefore = countTable(realStore, 'continuity_snapshots')
    const ac = new AbortController(); ac.abort()
    await assert.rejects(() => svc().preview(owner.ctx('POST'), {...scope, stagingId: staged[name].stagingId}, {signal: ac.signal}), isCancelled)
    assert.equal(realStore.snapshot().revision, revBefore, 'pre-commit cancel must perform ZERO Store write transactions')
    assert.equal(countTable(realStore, 'continuity_previews'), pBefore)
    assert.equal(countTable(realStore, 'continuity_snapshots'), sBefore)
  }
})

test('review text abort right after receipt commit returns committed preview (never CANCELLED masking Store writes)', async t => {
  const {realStore, owner, scope, staged, hooksObj, svc, cs, matStore} = await setupReviewHarness(t, [{name: '回执后取消.txt', content: '回执写入后中断的文本内容'}])
  const stgId = staged['回执后取消.txt'].stagingId
  const ac = new AbortController()
  // Simulate abort arriving inside service.receipt just after receipt has already written Store rows.
  hooksObj.afterRealReceipt = () => { ac.abort() }
  const result = await svc().preview(owner.ctx('POST'), {...scope, stagingId: stgId}, {signal: ac.signal})
  assert.ok(result && result.previewId, 'committed preview must be returned, not CANCELLED after Store writes')
  assert.equal(result.staged, true)
  assert.notEqual(result.cancelled, true)
  assert.ok(cs.getPreview(result.previewId), 'R8.1 staged preview row exists')
  assert.ok(matStore.getPreviewRecord(result.previewId), 'material preview registry record also committed (preview is confirmable)')

  // Committed preview is confirmable through the normal confirmation path.
  const confirmed = await svc().confirm(owner.ctx('POST'), {
    ...scope, previewId: result.previewId, sourceDigest: result.sourceDigest,
    expectedRevision: result.expectedRevision, requestId: 'confirm-after-abort-txt', decisions: result.suggestedDecisions || [],
  })
  assert.ok(confirmed && confirmed.revision >= 1)
  assert.ok(realStore.select('SELECT count(*) AS n FROM material_previews WHERE preview_id=?', [result.previewId], 5).length === 1)
})

test('review candidate abort right after putPreviewIfAbsent returns committed preview with registry written, not CANCELLED', async t => {
  const {realStore, owner, scope, staged, hooksObj, svc, cs, matStore} = await setupReviewHarness(t, [{name: '暂存后取消.md', content: '# 候选标题\n候选正文\n'}])
  const stgId = staged['暂存后取消.md'].stagingId
  const ac = new AbortController()
  // Abort fires exactly after the cs.putPreviewIfAbsent Store transaction commits (first tx of candidate staging).
  hooksObj.afterNextTxCommit = () => { ac.abort() }
  const result = await svc().preview(owner.ctx('POST'), {...scope, stagingId: stgId}, {signal: ac.signal})
  assert.ok(result && result.previewId, 'candidate preview committed by putPreviewIfAbsent must not be masked by CANCELLED')
  assert.ok(cs.getPreview(result.previewId), 'continuity_previews committed row present')
  assert.ok(matStore.getPreviewRecord(result.previewId), 'material registry row present (no half-committed preview state)')

  const confirmed = await svc().confirm(owner.ctx('POST'), {
    ...scope, previewId: result.previewId, sourceDigest: result.sourceDigest,
    expectedRevision: result.expectedRevision, requestId: 'confirm-after-abort-cand',
    decisions: [result.candidates[0] ? {sourceId: result.candidates[0].sourceId, action: 'CLASSIFY', taskKeys: []} : []].flat(),
  })
  assert.ok(confirmed && confirmed.revision >= 1)
})

test('review manualClassify preview cancel/failure leaves previous override untouched and performs no override Store write', async t => {
  const {realStore, owner, scope, staged, hooksObj, svc, matStore} = await setupReviewHarness(t, [{name: '先归类 原文.weirdext', content: '%%% 未识别材料原文 ::: 999'}])
  const stgId = staged['先归类 原文.weirdext'].stagingId

  const first = await svc().manualClassify(owner.ctx('POST'), {...scope, stagingId: stgId, category: 'document', expectedRevision: 0})
  assert.equal(first.overrideRevision, 1)
  assert.equal(first.category, 'document')
  const oldOverride = matStore.getOverride(owner.accountId, stgId)
  assert.equal(oldOverride.category, 'document')
  assert.equal(oldOverride.revision, 1)

  // Preview cancels mid-analysis before staging: old override must remain unchanged and Store revision must not change.
  const beforeStoreRev = realStore.snapshot().revision
  const ac = new AbortController()
  hooksObj.afterAnalysis = () => { ac.abort() }
  await assert.rejects(
    () => svc().manualClassify(owner.ctx('POST'), {...scope, stagingId: stgId, category: 'data', expectedRevision: 1}, {signal: ac.signal}),
    isCancelled,
  )
  const afterOverride = matStore.getOverride(owner.accountId, stgId)
  assert.equal(afterOverride.category, 'document', 'cancelled manualClassify preview must not overwrite previous category')
  assert.equal(afterOverride.revision, 1, 'cancelled manualClassify preview must not bump override revision')
  assert.equal(realStore.snapshot().revision, beforeStoreRev, 'cancelled manualClassify preview must not write override Store transaction')
  hooksObj.afterAnalysis = null
})
