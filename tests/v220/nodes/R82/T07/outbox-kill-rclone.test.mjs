import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs'
import {join} from 'node:path'

import {createRcloneAdapter, createDefaultRcloneRunner} from '../../../../../apps/tally-host/src/adapters/rclone/index.ts'
import {createExchangeInboxService} from '../../../../../apps/tally-host/src/continuity/exchange/inbox-service.ts'
import {createExchangeInboxStore} from '../../../../../apps/tally-host/src/storage/exchange-inbox.ts'
import {createExchangeOutboxStore} from '../../../../../apps/tally-host/src/continuity/exchange/outbox-store.ts'
import {createContinuityStore, scopeKeyOf} from '../../../../../apps/tally-host/src/continuity/store.ts'
import {registerRoutes} from '../../../../../apps/tally-host/src/routes/index.ts'
import {serveWeb} from '../../../../../apps/tally-host/src/routes/http.ts'
import {once} from 'node:events'

import {
  seedOutboxFixture, reopenRealStore, makeTracker, trackStore, makeObservedRunner,
  wrapFaultAdapter, listFilesRecursive, countTable, makeCtx, sha256, T07_EVIDENCE_DIR,
} from './helpers.mjs'
import {buildServiceSet} from './service-factory.mjs'
import {buildDedupeKey} from '../../../../../packages/tally-engineering-business/src/continuity/recovery.ts'

function ctxOf(fx) {
  return makeCtx(fx.owner.accountId, fx.origin, 'POST')
}

async function t04ContextFor(set, fx, label) {
  fx.fakeGh.addCommit(label, {branch: 'main'})
  const t04p = await set.t04.preview(ctxOf(fx), {
    projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main', requestId: 't04-' + label + '-' + Date.now(),
  })
  return t04p
}

test('kill between upload and readback (Store closed mid-flight) + real openKnown Store restart -> restart-resume inspects remote first and writes only READY once', {timeout: 240000}, async t => {
  const fx = await seedOutboxFixture(t)
  const tracker = makeTracker()
  const baseRunner = createDefaultRcloneRunner({configPath: fx.r.cfgFile, homeDir: fx.r.adapterOptions.homeDir, tempDir: fx.r.adapterOptions.tempDir})
  const observedRunner = makeObservedRunner(baseRunner, tracker)
  const rcloneOpts = {...fx.r.adapterOptions, runner: observedRunner}
  const realAdapter = createRcloneAdapter(rcloneOpts)

  let manifestPutDone = false, killFired = false
  const wrapped = wrapFaultAdapter(realAdapter, {
    afterPutCallbacks: [(input) => { if (input.relativePath.endsWith('/manifest.json')) manifestPutDone = true }],
    beforePullHooks: [(input) => {
      if (manifestPutDone && !killFired && input.relativePath.endsWith('/START-HERE.md')) {
        killFired = true
        try { fx.store.close() } catch {}
        throw new Error('SIMULATED_PROCESS_KILL_DURING_READBACK')
      }
    }],
  })

  const set1 = buildServiceSet(fx, trackStore(fx.store, tracker), {adapter: wrapped.adapter, baseRcloneAdapter: realAdapter})
  const t04c = await t04ContextFor(set1, fx, 't07-kill-between-upload-readback')
  const prep = await set1.outbox.prepare(ctxOf(fx), {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main', contextPreviewId: t04c.previewId})
  const storeRevBeforeSend = fx.store.snapshot().revision
  const casBefore = createExchangeOutboxStore(fx.store).getByOperationId(prep.operationId).casRevision

  await assert.rejects(() => set1.outbox.send(ctxOf(fx), {
    projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, exportId: prep.exportId, approvedDigest: prep.approvedDigest,
  }))
  assert.equal(killFired, true, 'kill hook must have fired during readback pull')
  assert.equal(manifestPutDone, true, 'all payloads + manifest uploaded before kill')

  // Real backend state before restart: payload & manifest on disk, READY NOT written yet.
  const diskBefore = listFilesRecursive(fx.r.dirs.remoteOutDir)
  assert.ok(diskBefore.some(p => p.endsWith('START-HERE.md')), 'payload already uploaded to remote before kill')
  assert.ok(diskBefore.some(p => p.endsWith('manifest.json')), 'manifest uploaded before kill')
  assert.ok(!diskBefore.some(p => p.endsWith('READY.json')), 'READY must NOT exist before readback (killed before READY write)')

  // Real Store restart via openKnown (verifies evidence sidecar and identity).
  const store2 = reopenRealStore(fx.storeDir)
  t.after(() => { try { store2.close() } catch {} })
  const storeRevAtRestartOpen = store2.snapshot().revision
  assert.ok(storeRevAtRestartOpen >= storeRevBeforeSend)
  const rowRe = createExchangeOutboxStore(store2).getByOperationId(prep.operationId)
  assert.equal(rowRe.readyVerified, false)
  assert.ok(['UPLOADING', 'VERIFYING', 'UNKNOWN_REMOTE', 'RETRYABLE'].includes(rowRe.state), 'persisted non-terminal state survived crash: ' + rowRe.state)

  const tracker2 = makeTracker()
  tracker2.inTxDepth = tracker.inTxDepth
  // Shared txDepth tracker for cross-instance check
  const events2 = []
  const trackerShared = tracker
  void tracker2
  const wrapped2 = wrapFaultAdapter(createRcloneAdapter({...rcloneOpts, runner: makeObservedRunner(baseRunner, trackerShared)}), {runnerEvents: events2})
  const set2 = buildServiceSet(fx, trackStore(store2, trackerShared), {adapter: wrapped2.adapter})

  const res = await set2.recovery.recoverOperation(ctxOf(fx), {
    projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, operationId: prep.operationId, action: 'restart-resume',
  })
  assert.equal(res.ok, true, JSON.stringify(res).slice(0, 600))
  assert.equal(res.ready, true)
  assert.equal(res.readyVerified, true)
  assert.ok(res.state === 'READY' || res.state === 'WAITING_REPLY')

  // Remote must have been inspected before any put during resume; payloads not re-uploaded; READY put exactly once.
  const calls2 = events2.filter(e => e.kind === 'adapter-call')
  const firstCall = calls2[0]
  assert.ok(firstCall && ['list', 'probe', 'pull'].includes(firstCall.method), 'restart resume must inspect remote read-only first, first=' + JSON.stringify(firstCall))
  const firstPutIdx = calls2.findIndex(e => e.method === 'put')
  const firstReadIdx = calls2.findIndex(e => e.method === 'list' || e.method === 'pull' || e.method === 'probe')
  assert.ok(firstReadIdx >= 0 && (firstPutIdx < 0 || firstReadIdx < firstPutIdx), 'read inspection precedes any recovery upload')
  const putsDuringResume = calls2.filter(e => e.method === 'put').map(e => e.relativePath)
  assert.ok(putsDuringResume.length === 1 && putsDuringResume[0].endsWith('/READY.json'), 'only READY.json written on resume, got ' + JSON.stringify(putsDuringResume))
  assert.ok(listFilesRecursive(fx.r.dirs.remoteOutDir).some(p => p.endsWith('READY.json')))

  assert.equal(trackerShared.txViolations, 0, 'no real rclone process spawned inside a Store transaction')
  assert.equal(countTable(store2, 'continuity_snapshots'), 0, 'outbox resume writes zero Snapshot rows')
  assert.equal(createContinuityStore(store2).getScopeState(scopeKeyOf(fx.scopeA))?.revision ?? 0, 0)

  fx.faultMatrix = {
    scenario: 'kill-between-upload-and-readback',
    storeGlobalRevBeforeSend: storeRevBeforeSend,
    storeGlobalRevAtRestartOpen: storeRevAtRestartOpen,
    storeGlobalRevAfterResume: store2.snapshot().revision,
    casBefore, casAfter: res.casRevision,
    businessSnapshotRevisionBefore: 0, businessSnapshotRevisionAfter: 0,
    dedupeKey: res.dedupeKey,
    putsDuringResume,
    effectCounts: res.effectCounts ?? null,
    networkInTxViolations: trackerShared.txViolations,
  }
  mkdirSync(T07_EVIDENCE_DIR, {recursive: true})
  writeFileSync(join(T07_EVIDENCE_DIR, 'matrix-kill-between-upload-readback.json'), JSON.stringify(fx.faultMatrix, null, 2), 'utf8')
})

test('after-real timeout on upload -> UNKNOWN_REMOTE persisted; close + openKnown Store restart -> resume dedupes every already-uploaded file (put count <= 1 per path)', {timeout: 240000}, async t => {
  const fx = await seedOutboxFixture(t)
  const tracker = makeTracker()
  const realAdapter1 = createRcloneAdapter(fx.r.adapterOptions)
  const putInputs1 = []
  const wrapped1 = wrapFaultAdapter(realAdapter1, {
    faults: [{
      method: 'put', times: 1, mode: 'after-real', code: 'TIMEOUT',
      match: input => input.relativePath.endsWith('/attachments.json'),
    }],
  })
  // Record real put paths via wrapper calls in state.calls (method === 'put').
  const set1 = buildServiceSet(fx, trackStore(fx.store, tracker), {adapter: wrapped1.adapter, baseRcloneAdapter: realAdapter1})
  const t04c = await t04ContextFor(set1, fx, 't07-after-real-timeout')
  const prep = await set1.outbox.prepare(ctxOf(fx), {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main', contextPreviewId: t04c.previewId})

  const s1 = await set1.outbox.send(ctxOf(fx), {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, exportId: prep.exportId, approvedDigest: prep.approvedDigest})
  assert.equal(s1.state, 'UNKNOWN_REMOTE')
  assert.equal(s1.ready, false)
  const putsBeforeRestart = wrapped1.state.calls.filter(c => c.method === 'put').map(c => c.input.relativePath)
  const revBeforeClose = fx.store.snapshot().revision
  fx.store.close()

  const store2 = reopenRealStore(fx.storeDir)
  t.after(() => { try { store2.close() } catch {} })
  const revAtReopen = store2.snapshot().revision
  const wrapped2 = wrapFaultAdapter(createRcloneAdapter(fx.r.adapterOptions), {})
  const set2 = buildServiceSet(fx, trackStore(store2, tracker), {adapter: wrapped2.adapter})
  const res = await set2.recovery.recoverOperation(ctxOf(fx), {
    projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, operationId: prep.operationId, action: 'restart-resume',
  })
  assert.equal(res.ok, true)
  assert.equal(res.ready, true)

  const putsAfterRestart = wrapped2.state.calls.filter(c => c.method === 'put').map(c => c.input.relativePath)
  const allPuts = [...putsBeforeRestart, ...putsAfterRestart]
  const putCounts = {}
  for (const p of allPuts) putCounts[p.split('/').pop()] = (putCounts[p.split('/').pop()] ?? 0) + 1
  for (const [name, n] of Object.entries(putCounts)) assert.equal(n, 1, 'file ' + name + ' uploaded ' + n + ' times across restart (must be exactly 1)')

  fx.afterRealMatrix = {
    scenario: 'upload-after-real-timeout-restart-resume',
    preState: 'UNKNOWN_REMOTE',
    storeGlobalRevBeforeClose: revBeforeClose, storeGlobalRevAtReopen: revAtReopen, storeGlobalRevAfterResume: store2.snapshot().revision,
    dedupeKey: res.dedupeKey, putCountsByName: putCounts,
    resumeEffectCounts: res.effectCounts ?? null,
  }
  mkdirSync(T07_EVIDENCE_DIR, {recursive: true})
  writeFileSync(join(T07_EVIDENCE_DIR, 'matrix-upload-after-real-timeout.json'), JSON.stringify(fx.afterRealMatrix, null, 2), 'utf8')
})

test('two service instances sending same package concurrently with different window CSRF -> single-writer lease means zero duplicate uploads per path', {timeout: 180000}, async t => {
  const fx = await seedOutboxFixture(t)
  const realA = createRcloneAdapter(fx.r.adapterOptions)
  const realB = createRcloneAdapter(fx.r.adapterOptions)
  const wA = wrapFaultAdapter(realA, {})
  const wB = wrapFaultAdapter(realB, {})
  const setA = buildServiceSet(fx, fx.store, {adapter: wA.adapter, baseRcloneAdapter: realA})
  const setB = buildServiceSet(fx, fx.store, {adapter: wB.adapter, baseRcloneAdapter: realB})
  const ctx1 = ctxOf(fx), ctx2 = {...ctxOf(fx), request: {method: 'POST', path: '/api/v1/continuity/exchange/send', origin: fx.origin, csrf: 'window-2-csrf', cookie: 'window-2-cookie'}}

  const t04c = await t04ContextFor(setA, fx, 't07-two-window-send')
  const prep = await setA.outbox.prepare(ctx1, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main', contextPreviewId: t04c.previewId})
  wA.state.calls.length = 0; wB.state.calls.length = 0

  const [ra, rb] = await Promise.all([
    setA.outbox.send(ctx1, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, exportId: prep.exportId, approvedDigest: prep.approvedDigest}),
    setB.outbox.send(ctx2, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, exportId: prep.exportId, approvedDigest: prep.approvedDigest}),
  ])
  assert.equal(ra.ok, true, JSON.stringify(ra).slice(0, 400))
  assert.equal(rb.ok, true, JSON.stringify(rb).slice(0, 400))
  assert.equal(ra.packageId, rb.packageId)

  const allPuts = [...wA.state.calls, ...wB.state.calls].filter(c => c.method === 'put').map(c => c.input.relativePath)
  const counts = {}
  for (const p of allPuts) counts[p.split('/').pop()] = (counts[p.split('/').pop()] ?? 0) + 1
  for (const [name, n] of Object.entries(counts)) assert.equal(n, 1, 'single-writer violated for ' + name + ': uploaded ' + n + ' times across two windows')
  assert.ok(allPuts.length >= 4, 'uploads actually happened')

  fx.twoWindowMatrix = {
    scenario: 'two-window-concurrent-send-single-writer',
    coalescedObserved: Boolean(ra.replayed || rb.replayed || ra.coalesced || rb.coalesced),
    putCountsByName: counts, totalPutCount: allPuts.length,
    dedupeKeys: [ra, rb].map(r => buildDedupeKey({subject: String(fx.owner.accountId), projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main', mappingVersion: String(fx.outboxMapping.mappingId), direction: 'outbox', peer: 'gemini', packageId: String(r.packageId), manifestSha256: String(r.manifestSha256)})),
    attemptsCreated: 0, snapshotsCreated: countTable(fx.store, 'continuity_snapshots'),
  }
  mkdirSync(T07_EVIDENCE_DIR, {recursive: true})
  writeFileSync(join(T07_EVIDENCE_DIR, 'matrix-two-window-single-writer.json'), JSON.stringify(fx.twoWindowMatrix, null, 2), 'utf8')
  assert.equal(countTable(fx.store, 'continuity_snapshots'), 0)
})

test('revoke unsent survives restart & blocks send; uploaded operation cannot be revoked as unsent (remote never deleted); stop polling aborts in-flight scan; repeated download after restart', {timeout: 240000}, async t => {
  const fx = await seedOutboxFixture(t)
  const set = buildServiceSet(fx, fx.store)
  const ctx = ctxOf(fx)
  const t04c = await t04ContextFor(set, fx, 't07-revoke-base')
  const prepUnsent = await set.outbox.prepare(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main', contextPreviewId: t04c.previewId, notes: 'unsent'})

  const rev = await set.recovery.revokeUnsent(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, operationId: prepUnsent.operationId})
  assert.equal(rev.state, 'REVOKED')
  assert.equal(listFilesRecursive(fx.r.dirs.remoteOutDir).length, 0, 'revoke unsent wrote nothing to remote')
  await assert.rejects(() => set.outbox.send(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, exportId: prepUnsent.exportId, approvedDigest: prepUnsent.approvedDigest}), e => e.status >= 400 && e.status < 500)

  // Real restart -> still REVOKED and still unsendable.
  fx.store.close()
  const store2 = reopenRealStore(fx.storeDir)
  t.after(() => { try { store2.close() } catch {} })
  const set2 = buildServiceSet(fx, store2)
  assert.equal(createExchangeOutboxStore(store2).getByOperationId(prepUnsent.operationId).state, 'REVOKED')
  await assert.rejects(() => set2.outbox.send(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, exportId: prepUnsent.exportId, approvedDigest: prepUnsent.approvedDigest}), e => e.status >= 400 && e.status < 500)

  // Uploaded package cannot be revoked as unsent; remote files kept intact.
  const t04s = await set2.t04.preview(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main', requestId: 't04-rev-blocked'})
  const prepSent = await set2.outbox.prepare(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main', contextPreviewId: t04s.previewId, notes: 'will-upload'})
  const sentOk = await set2.outbox.send(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, exportId: prepSent.exportId, approvedDigest: prepSent.approvedDigest})
  assert.equal(sentOk.ok, true)
  const diskBeforeRevoke = listFilesRecursive(fx.r.dirs.remoteOutDir)
  await assert.rejects(() => set2.recovery.revokeUnsent(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, operationId: prepSent.operationId}),
    e => e.status === 409)
  assert.deepEqual(listFilesRecursive(fx.r.dirs.remoteOutDir), diskBeforeRevoke, 'failed revoke never deletes remote files')

  // Stop polling aborts in-flight tick scan and prevents watermark/baseline commit.
  const inboxStore = createExchangeInboxStore(store2)
  let listEnteredResolve
  const listEntered = new Promise(r => { listEnteredResolve = r })
  let abortObserved = false
  const baseForInbox = createRcloneAdapter(fx.r.adapterOptions)
  const slowInboxAdapter = {
    ...baseForInbox,
    list: async (input, runOptions = {}) => {
      if (input.relativePath === '' || input.relativePath === undefined) {
        listEnteredResolve()
        if (runOptions.signal && !runOptions.signal.aborted) {
          await new Promise(resolve => {
            const timer = setTimeout(resolve, 4000)
            runOptions.signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, {once: true})
          })
        }
        if (runOptions.signal?.aborted) abortObserved = true
      }
      return baseForInbox.list(input, runOptions)
    },
  }
  const sp = set2.sp
  const inboxSlow = createExchangeInboxService({
    store: store2, projects: sp.projects, adapter: slowInboxAdapter, roots: fx.r.roots,
  }, {origin: fx.origin, pollMinIntervalMs: 1000, stagingBaseDir: join(fx.r.work, 'slow-poll-staging')})
  const scopeBForPoll = {projectId: fx.scopeB.projectId, versionId: fx.scopeB.versionId, repoId: 'r1', ref: 'main'}
  // Bind an inbox mapping on B via Store-bound mapping service or use A's mapping? Use A mapping on A scope with fresh mapping baseline absent -> create new mapping on A second? Use B binding via HTTP not available now; bind via direct T01 service on store2:
  const {createExchangeService} = await import('../../../../../apps/tally-host/src/continuity/exchange/service.ts')
  const exchSvc = createExchangeService({store: store2, projects: sp.projects, adapter: baseForInbox, roots: fx.r.roots}, {origin: fx.origin})
  const bindB = await exchSvc.bind(ctx, {
    projectId: fx.scopeB.projectId, versionId: fx.scopeB.versionId, repoId: 'r1', ref: 'main',
    remoteKey: 'drive_in', rootKey: 'in-root', direction: 'inbox', pollEnabled: false, requestId: 'bind-in-b-' + Date.now(), revision: 0,
  })
  const scopeBMap = bindB.mappingId
  await inboxSlow.pollControl(ctx, {projectId: scopeBForPoll.projectId, versionId: scopeBForPoll.versionId, mappingId: scopeBMap, action: 'start'})
  assert.equal(inboxSlow.poller.status(inboxSlow.pollingKey(scopeBForPoll, scopeBMap)).enabled, true)

  const inboxStateCountFor = db => (db.select("SELECT name FROM sqlite_master WHERE type='table' AND name='exchange_inbox_state'", [], 1).length === 0 ? 0 : (db.select("SELECT count(*) AS n FROM exchange_inbox_state WHERE scope_key LIKE ?", ['%' + scopeBMap + '%'], 10)[0]?.n ?? 0))
  const stateCountBefore = inboxStateCountFor(store2)
  const pollKey = inboxSlow.pollingKey(scopeBForPoll, scopeBMap)
  const tickPromise = inboxSlow.poller.tick(pollKey)
  await listEntered // in-flight scan is inside first list (rclone lsjson) or delayed wrapper
  const setPoll = buildServiceSet(fx, store2, {inboxService: inboxSlow})
  const stopRes = await setPoll.recovery.stopPolling(ctx, {projectId: scopeBForPoll.projectId, versionId: scopeBForPoll.versionId, mappingId: scopeBMap})
  assert.equal(stopRes.enabled, false)
  assert.equal(stopRes.stopped, true)
  assert.equal(inboxSlow.poller.status(pollKey).enabled, false, 'poller timer entry removed on stop')
  await tickPromise
  assert.equal(abortObserved, true, 'in-flight scan received AbortSignal from stopPolling')
  const stateCountAfter = inboxStateCountFor(store2)
  assert.equal(stateCountAfter, stateCountBefore, 'aborted poll scan committed NO baseline/watermark')
  await new Promise(r => setTimeout(r, 120))
  assert.equal(inboxSlow.poller.status(pollKey).enabled, false, 'polling stays stopped (no timer restart)')

  // Repeated download after real Store restart: same requestId -> replay with ZERO new copyto pull; different requestId -> loose dedupe reuses staged file path.
  writeFileSync(join(fx.r.dirs.remoteInDir, '重复下载样本.txt'), '重复下载内容 DUP_DL_MARKER\n', 'utf8')
  const dlStoreBefore = countTable(store2, 'exchange_downloads')
  const scanD = await set2.inbox.scan(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, ref: 'main', mappingId: fx.inboxMapping.mappingId, limit: 50})
  const itD = scanD.items.find(i => i.name === '重复下载样本.txt')
  const dl1 = await set2.inbox.download(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, ref: 'main', mappingId: fx.inboxMapping.mappingId, itemIds: [itD.itemKey], requestId: 'dl-replay-req-1'})
  assert.equal(dl1.items.length, 1)
  const stgId1 = dl1.items[0].stagingId
  const stgLocalPath1 = inboxStore.getDownload(stgId1).localPath

  // Track rclone copyto pulls at runner level after reopen.
  const dlTracker = makeTracker()
  const baseR2 = createDefaultRcloneRunner({configPath: fx.r.cfgFile, homeDir: fx.r.adapterOptions.homeDir, tempDir: fx.r.adapterOptions.tempDir})
  const obsR2 = makeObservedRunner(baseR2, dlTracker)
  const adapterAfterRestart = createRcloneAdapter({...fx.r.adapterOptions, runner: obsR2})
  store2.close() // close store2 so only reopened store3 active
  const store3 = reopenRealStore(fx.storeDir)
  t.after(() => { try { store3.close() } catch {} })
  const inboxAfterRestart = createExchangeInboxService({store: store3, projects: sqliteProjects(store3), adapter: adapterAfterRestart, roots: fx.r.roots}, {origin: fx.origin, stagingBaseDir: join(fx.r.work, 't02-restarted-staging')})

  const dlReplay = await inboxAfterRestart.download(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, ref: 'main', mappingId: fx.inboxMapping.mappingId, itemIds: [itD.itemKey], requestId: 'dl-replay-req-1'})
  assert.equal(dlReplay.replayed, true)
  const copytoAfterReplay = dlTracker.runnerEvents.filter(e => e.cmd === 'copyto').length
  assert.equal(copytoAfterReplay, 0, 'replayed download after restart issues ZERO rclone copyto pulls')
  assert.equal(countTable(store3, 'exchange_downloads'), dlStoreBefore + 1)

  const dl2NewReq = await inboxAfterRestart.download(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, ref: 'main', mappingId: fx.inboxMapping.mappingId, itemIds: [itD.itemKey], requestId: 'dl-replay-req-2'})
  assert.equal(dl2NewReq.items.length, 1)
  const stgLocalPath2 = createExchangeInboxStore(store3).getDownload(dl2NewReq.items[0].stagingId).localPath
  assert.equal(stgLocalPath2, stgLocalPath1, 'deduplicated loose re-download reuses original staged file path (no duplicate copy)')
  mkdirSync(T07_EVIDENCE_DIR, {recursive: true})
  writeFileSync(join(T07_EVIDENCE_DIR, 'matrix-revoke-stoppoll-download.json'), JSON.stringify({
    scenario: 'revoke-unsent-stoppoll-repeat-download',
    revokeUnsentStateAfterRestart: 'REVOKED', sendAfterRevokeRefused: true,
    uploadedRevokeRefused409: true, remoteFilesPreserved: diskBeforeRevoke.length,
    pollAbortObserved: abortObserved, pollCommittedRowsDelta: stateCountAfter - stateCountBefore,
    pollEnabledAfterStop: inboxSlow.poller.status(pollKey).enabled,
    copytoCountForSameRequestIdReplayAfterRestart: copytoAfterReplay,
    copytoCountTotalIncludingNewRequestIdAfterReplay: dlTracker.runnerEvents.filter(e => e.cmd === 'copyto').length,
    downloadLooseReuseSamePath: stgLocalPath2 === stgLocalPath1,
  }, null, 2), 'utf8')
})

import {sqlitePorts} from '../../../../../apps/tally-host/src/storage/index.ts'
function sqliteProjects(store) { return sqlitePorts(store).projects }

test('T07 HTTP routes mounted on default registerRoutes and enforce session/CSRF/input whitelist', {timeout: 120000}, async t => {
  const {EXCHANGE_RECOVERY_ROUTE_PATHS} = await import('../../../../../apps/tally-host/src/continuity/exchange/recovery-routes.ts')
  const {EXCHANGE_ROUTE_PATHS} = await import('../../../../../apps/tally-host/src/continuity/exchange/routes.ts')
  const {makeTemp, openStore, loginClient, createProjectWithVersion} = await import('./helpers.mjs')
  const dir = makeTemp(t, 't07-http-default-')
  const store = openStore(join(dir, 'data'))
  t.after(() => { try { store.close() } catch {} })
  const {freePort: fpHttp} = await import('../../../journeys/r81/lib/common.mjs')
  const origin = 'http://127.0.0.1:' + (await fpHttp())
  const host = registerRoutes(store, {origin})
  const server = serveWeb(host)
  server.listen(Number(new URL(origin).port), '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }))

  const keys = host.routes.map(r => r.method + ' ' + r.path)
  for (const p of EXCHANGE_RECOVERY_ROUTE_PATHS) {
    assert.ok(keys.includes(p), 'default registerRoutes mounts ' + p)
    assert.ok(EXCHANGE_ROUTE_PATHS.includes(p))
  }

  const owner = await loginClient(origin, 't07-http-user', true)
  const proj = await createProjectWithVersion(owner, 'T07 HTTP Default Project')
  const body = {projectId: proj.projectId, versionId: proj.versionId, repoId: 'r1', ref: 'main', requestId: 'http-t07-1', expectedRevision: 0}

  const noSession = await owner.post('/api/v1/continuity/exchange/snapshot-commit', body, {headers: {'content-type': 'application/json'}})
  assert.equal(noSession.status, 401)
  const badCsrf = await owner.post('/api/v1/continuity/exchange/snapshot-commit', body, {headers: {cookie: owner.cookie, 'x-csrf-token': 'wrong', origin}})
  assert.equal(badCsrf.status, 403)
  const badField = await owner.post('/api/v1/continuity/exchange/snapshot-commit', {...body, localPath: 'C:\\Users\\secret.txt'})
  assert.ok(badField.status === 400 || badField.status === 422)
  assert.ok(badField.body.error && typeof badField.body.error.next === 'string')
  assert.ok(!badField.raw.includes('secret.txt'))
  const badAction = await owner.post('/api/v1/continuity/exchange/recovery-operation', {projectId: proj.projectId, versionId: proj.versionId, operationId: 'op-x', action: 'bogus-action'})
  assert.ok(badAction.status === 400 || badAction.status === 422)
  const badPoll = await owner.post('/api/v1/continuity/exchange/stop-poll', {projectId: proj.projectId, versionId: proj.versionId, mappingId: 'm-unknown', unexpected: 1})
  assert.ok(badPoll.status === 400 || badPoll.status === 422 || badPoll.status === 404)
})
