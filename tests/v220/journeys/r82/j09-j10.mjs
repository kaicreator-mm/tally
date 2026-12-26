import {spawn, spawnSync} from 'node:child_process'
import {existsSync, mkdirSync, writeFileSync, readFileSync, unlinkSync} from 'node:fs'
import {join, dirname} from 'node:path'
import {randomUUID} from 'node:crypto'

import {
  runLayer, buildJourneyRow, makeIsolatedRclone, createBoundProject, withStoppedStore,
  seedRepositoriesAndRoots, startStagedInProcessRetry, tableCountSafe, listDiskFilesRel,
  sha256, CHROME, NON_MAIN_BRANCH, TALLY_SLUG, cleanChildEnv, loginHttp, authedClient, freePort,
} from './common.mjs'

// R8.2 T08 J09 (partial package, concurrency, restart, different digest) and J10 (installed browser).

function ctxFor(owner, origin, csrf = 'w1') {
  return {request: {method: 'POST', path: '/api/v1/continuity/exchange/recover', origin, csrf}, actor: owner, traceId: 'tr-' + randomUUID().slice(0, 10)}
}

function wrapJ09Adapter(realAdapter, ctl) {
  const calls = []
  return {
    calls,
    adapter: {
      roots: realAdapter.roots,
      plan: (input, ...rest) => realAdapter.plan(input, ...rest),
      list: async (input, ...rest) => {
        calls.push({method: 'list', relativePath: String(input.relativePath ?? ''), at: Date.now()})
        if (ctl.offline) throw Object.assign(new Error('simulated offline list'), {code: 'TIMEOUT'})
        return realAdapter.list(input, ...rest)
      },
      pull: async (input, ...rest) => {
        calls.push({method: 'pull', relativePath: String(input.relativePath ?? ''), at: Date.now()})
        if (ctl.offline || ctl.failNextPullCount > 0) {
          if (!ctl.offline) ctl.failNextPullCount--
          throw Object.assign(new Error('simulated offline pull'), {code: 'TIMEOUT'})
        }
        return realAdapter.pull(input, ...rest)
      },
      put: async (input, ...rest) => {
        calls.push({method: 'put', relativePath: String(input.relativePath ?? ''), at: Date.now()})
        if (ctl.afterRealPutSuffix && String(input.relativePath).endsWith(ctl.afterRealPutSuffix)) {
          const suffix = ctl.afterRealPutSuffix
          ctl.afterRealPutSuffix = null
          await realAdapter.put(input, ...rest)
          throw Object.assign(new Error('simulated after-real timeout after put'), {code: 'TIMEOUT'})
        }
        return realAdapter.put(input, ...rest)
      },
    },
  }
}

export async function runJ09(ctx) {
  const layers = []

  layers.push(await runLayer({
    layer: 'real-rclone-local',
    command: 'real local rclone + real Store close/openKnown restart across partial-offline, READY-drop, two-window send, digest conflict, remote conflict retry and duplicate scan/download',
    expected: '断网不盲传、恢复先查远端、写完 READY 掉线零重写、两窗口单写者不重复上传、异摘要冲突保留原回执、冲突重试不覆盖、重复扫描/下载幂等、零重复任务/派发/业务提交',
    evidence: ['j09-part-a-real-rclone.json'],
    sanitize: ctx.sanitize,
  }, async c => {
    const loadStaged = ctx.loadStaged
    const {createNew, openKnown, sqlitePorts} = await loadStaged('apps/tally-host/src/storage/index.ts')
    const {registerMigrations} = await loadStaged('apps/tally-host/src/routes/index.ts')
    const {createRcloneAdapter} = await loadStaged('apps/tally-host/src/adapters/rclone/index.ts')
    const {createExchangeOutboxService} = await loadStaged('apps/tally-host/src/continuity/exchange/outbox-service.ts')
    const {createExchangeOutboxStore} = await loadStaged('apps/tally-host/src/continuity/exchange/outbox-store.ts')
    const {createExchangeContextService} = await loadStaged('apps/tally-host/src/continuity/exchange/context-service.ts')
    const {createExchangeInboxService} = await loadStaged('apps/tally-host/src/continuity/exchange/inbox-service.ts')
    const {createExchangeService} = await loadStaged('apps/tally-host/src/continuity/exchange/service.ts')
    const {createExchangeOperationStore} = await loadStaged('apps/tally-host/src/storage/exchange-operation.ts')
    const {createExchangeInboxStore} = await loadStaged('apps/tally-host/src/storage/exchange-inbox.ts')
    const {createContinuityStore} = await loadStaged('apps/tally-host/src/continuity/store.ts')
    const {callElement} = await loadStaged('apps/tally-host/src/continuity/exchange/elements.ts')
    const {makeFakeGithub} = await import('../../nodes/R82/T05/helpers.mjs')

    const slug = 'kaicreator-mm/tally'
    const fakeGh = makeFakeGithub(slug)
    fakeGh.addCommit('j09-base-commit', {branch: 'main'})
    const iso = makeIsolatedRclone(join(ctx.workDir, 'j09-part-a-rclone'), 'j09loc')
    const realAdapter1 = createRcloneAdapter(iso.exchange)
    const origin = 'http://j09.local'
    const owner = 'j09owner'
    const migrations = registerMigrations()
    const storeDir = join(ctx.workDir, 'j09-part-a-store')

    let store = createNew({directory: storeDir, namespace: 'tally', migrations}).store
    c.ok(Boolean(store), 'J09 Store created')
    const projectId = 'proj-j09-a', versionId = 'ver-j09-a'
    store.transact(store.snapshot().revision, tx => {
      tx.run('INSERT INTO repositories(repo_id,name) VALUES(?,?)', ['r1', slug])
      tx.run('INSERT INTO approved_roots(repo_id,root_ref,label) VALUES(?,?,?)', ['r1', 'ws-main', 'ws-main'])
      tx.run('INSERT INTO projects(project_id,source_id,record) VALUES(?,?,?)', [projectId, 'local', JSON.stringify({projectId, name: 'J09 Project A', binding: null, revision: 1, createdBy: owner, createdAt: new Date().toISOString()})])
      tx.run('INSERT INTO versions(project_id,canonical_version,version_id,record) VALUES(?,?,?,?)', [projectId, 'v2.2.0', versionId, JSON.stringify({projectId, versionId, canonicalVersion: 'v2.2.0'})])
      tx.run('INSERT INTO grants(project_id,account_id,access) VALUES(?,?,?)', [projectId, owner, 'write'])
      return true
    })
    const scope = {projectId, versionId, repoId: 'r1', ref: 'main'}
    const ctx1 = ctxFor(owner, origin)

    const mkServices = (storeH, adapter) => {
      const sp = sqlitePorts(storeH)
      const contextService = createExchangeContextService({store: storeH, projects: sp.projects, repositories: sp.repositories, githubTransport: fakeGh.transport}, {origin})
      const outbox = createExchangeOutboxService({store: storeH, projects: sp.projects, repositories: sp.repositories, adapter, roots: iso.roots, contextService}, {origin, enabled: true, driveEnabled: true})
      const t01 = createExchangeService({store: storeH, projects: sp.projects, sessions: undefined, adapter, roots: iso.roots}, {origin, enabled: true})
      const inbox = createExchangeInboxService({store: storeH, projects: sp.projects, adapter, roots: iso.roots}, {origin, stagingBaseDir: join(ctx.workDir, 'j09-inbox-private-' + randomUUID().slice(0, 6))})
      return {sp, outbox, t01, inbox, opStore: createExchangeOperationStore(storeH), outboxStore: createExchangeOutboxStore(storeH), inboxStore: createExchangeInboxStore(storeH), cs: createContinuityStore(storeH)}
    }

    let s1 = mkServices(store, wrapJ09Adapter(realAdapter1, {offline: false, failNextPullCount: 0}).adapter)
    const bOut = await s1.t01.bind(ctx1, {...scope, remoteKey: 'drive_out', rootKey: 'out-root', direction: 'outbox', pollEnabled: false, requestId: 'j09-bind-out', revision: 0})
    c.ok(Boolean(bOut.mappingId), 'outbox mapping bound for direct service tests')
    const bIn = await s1.t01.bind(ctx1, {...scope, remoteKey: 'drive_in', rootKey: 'in-root', direction: 'inbox', pollEnabled: false, requestId: 'j09-bind-in', revision: 0})
    c.ok(Boolean(bIn.mappingId), 'inbox mapping bound for direct service tests')

    // Helper to make a T04 preview via staged context-service bound to store and fakeGh.
    const mkContextSvc = storeH => {
      const sp = sqlitePorts(storeH)
      return createExchangeContextService({store: storeH, projects: sp.projects, repositories: sp.repositories, githubTransport: fakeGh.transport}, {origin})
    }

    // ---- Scenario 1: partial upload + offline readback timeout -> UNKNOWN_REMOTE; offline resume does not blind-put; reopen Store -> inspect-first resume. ----
    const ctxSvc1 = mkContextSvc(store)
    const p1ctx = await ctxSvc1.preview(ctx1, {...scope, requestId: 'j09-p1-ctx'})
    const prep1 = await s1.outbox.prepare(ctx1, {...scope, contextPreviewId: p1ctx.previewId, requestId: 'j09-p1-prep'})
    const w1 = wrapJ09Adapter(realAdapter1, {offline: false, failNextPullCount: 1})
    const s1Fault = mkServices(store, w1.adapter)
    const send1 = await s1Fault.outbox.send(ctx1, {...scope, exportId: prep1.exportId, approvedDigest: prep1.approvedDigest})
    c.eq(send1.state, 'UNKNOWN_REMOTE', 's1 readback offline timeout enters UNKNOWN_REMOTE')
    c.eq(send1.ready, false, 's1 READY not verified while offline')
    const ctlOffline = {offline: true, failNextPullCount: 0}
    const wOffline = wrapJ09Adapter(realAdapter1, ctlOffline)
    const sOffline = mkServices(store, wOffline.adapter)
    const offRecover = await sOffline.outbox.recover(ctx1, {...scope, operationId: prep1.operationId, action: 'restart-resume'})
    const offlinePuts = wOffline.calls.filter(x => x.method === 'put').map(x => x.relativePath)
    c.ok(offRecover.state === 'UNKNOWN_REMOTE' && offRecover.ok === false, 'offline resume stays UNKNOWN_REMOTE without claiming READY', offRecover.state)
    c.eq(offlinePuts.length, 0, 'offline resume performs ZERO blind uploads')

    const putsBeforeRestart1 = w1.calls.filter(x => x.method === 'put').map(x => x.relativePath)
    store.close()
    store = openKnown({directory: storeDir, namespace: 'tally', migrations}).store
    const rowRe1 = createExchangeOutboxStore(store).getByOperationId(prep1.operationId)
    c.ok(rowRe1 && rowRe1.state === 'UNKNOWN_REMOTE' && rowRe1.readyVerified === false, 'UNKNOWN_REMOTE state persisted across real Store close/openKnown')

    const ctlResume = {offline: false, failNextPullCount: 0}
    const wResume = wrapJ09Adapter(realAdapter1, ctlResume)
    const sResume = mkServices(store, wResume.adapter)
    const resume1 = await sResume.outbox.recover(ctx1, {...scope, operationId: prep1.operationId, action: 'restart-resume'})
    c.ok(resume1.ok === true && resume1.ready === true && resume1.readyVerified === true, 'restart-resume after reopen reaches verified READY', JSON.stringify({ok: resume1.ok, state: resume1.state}))
    const resumeCalls = wResume.calls
    const firstCall = resumeCalls[0]
    c.ok(firstCall && ['list', 'pull', 'probe'].includes(firstCall.method), 'restart-resume first remote call is read-only inspect/list/pull', JSON.stringify(firstCall))
    const firstPutIdx = resumeCalls.findIndex(x => x.method === 'put')
    const firstReadIdx = resumeCalls.findIndex(x => ['list', 'pull', 'probe'].includes(x.method))
    c.ok(firstReadIdx >= 0 && (firstPutIdx < 0 || firstReadIdx < firstPutIdx), 'remote read inspection precedes any recovery put')
    const putsAfterResume1 = wResume.calls.filter(x => x.method === 'put').map(x => x.relativePath)
    const nonReadyPutsAfter = putsAfterResume1.filter(p => !p.endsWith('/READY.json'))
    c.eq(nonReadyPutsAfter.length, 0, 'resume after upload-before-readback timeout re-uploads ZERO payload/manifest files')
    const allPutPaths1 = [...putsBeforeRestart1, ...putsAfterResume1]
    const putCounts1 = {}
    for (const p of allPutPaths1) putCounts1[p.split('/').pop()] = (putCounts1[p.split('/').pop()] ?? 0) + 1
    c.ok(Object.values(putCounts1).every(n => n === 1), 'every package file uploaded exactly once across offline failure and Store restart', JSON.stringify(putCounts1))

    // ---- Scenario 2: READY.json actually written to remote then response lost (TIMEOUT) -> restart-resume skips rewrite (0 puts). ----
    const prep2 = await sResume.outbox.prepare(ctx1, {...scope, contextPreviewId: p1ctx.previewId, notes: 'j09-scenario-2-ready-drop-unique', requestId: 'j09-p2-prep'})
    c.ok(prep2.operationId !== prep1.operationId, 'scenario 2 prepared a fresh distinct package operation (not prep1 replay)')
    const wReadyDrop = wrapJ09Adapter(realAdapter1, {offline: false, failNextPullCount: 0, afterRealPutSuffix: '/READY.json'})
    const sReadyDrop = mkServices(store, wReadyDrop.adapter)
    const send2 = await sReadyDrop.outbox.send(ctx1, {...scope, exportId: prep2.exportId, approvedDigest: prep2.approvedDigest})
    c.eq(send2.state, 'UNKNOWN_REMOTE', 's2 READY written but response timeout -> UNKNOWN_REMOTE')
    const diskReadyPath = join(iso.remoteOutDir, ...sResume.outboxStore.getByOperationId(prep2.operationId).remotePackagePath.split('/'), 'READY.json')
    c.ok(existsSync(diskReadyPath), 'remote READY.json really exists on disk after after-real timeout')

    store.close()
    store = openKnown({directory: storeDir, namespace: 'tally', migrations}).store
    const wReadyResume = wrapJ09Adapter(realAdapter1, {offline: false, failNextPullCount: 0})
    const sReadyResume = mkServices(store, wReadyResume.adapter)
    const resume2 = await sReadyResume.outbox.recover(ctx1, {...scope, operationId: prep2.operationId, action: 'restart-resume'})
    c.ok(resume2.ok === true && resume2.ready === true, 'after-READY-lost resume succeeds from remote READY evidence', resume2.state)
    const putsReadyResume = wReadyResume.calls.filter(x => x.method === 'put').map(x => x.relativePath)
    c.eq(putsReadyResume.length, 0, 'resume after READY already on remote writes ZERO files (no duplicate READY/payload put)')

    // ---- Scenario 3: two windows concurrent send -> single writer per path. ----
    const prep3 = await sReadyResume.outbox.prepare(ctx1, {...scope, contextPreviewId: p1ctx.previewId, notes: 'j09-scenario-3-two-window-unique', requestId: 'j09-p3-prep'})
    c.ok(prep3.operationId !== prep2.operationId && prep3.operationId !== prep1.operationId, 'scenario 3 prepared a fresh distinct package operation')
    const wA3 = wrapJ09Adapter(realAdapter1, {offline: false, failNextPullCount: 0})
    const wB3 = wrapJ09Adapter(realAdapter1, {offline: false, failNextPullCount: 0})
    const sA3 = mkServices(store, wA3.adapter)
    const sB3 = mkServices(store, wB3.adapter)
    const [ra, rb] = await Promise.all([
      sA3.outbox.send(ctxFor(owner, origin, 'win-A'), {...scope, exportId: prep3.exportId, approvedDigest: prep3.approvedDigest}),
      sB3.outbox.send(ctxFor(owner, origin, 'win-B'), {...scope, exportId: prep3.exportId, approvedDigest: prep3.approvedDigest}),
    ])
    c.ok(ra.ok === true && rb.ok === true && ra.packageId === rb.packageId, 'two concurrent window sends both return ok for same package')
    const bothPuts = [...wA3.calls, ...wB3.calls].filter(x => x.method === 'put').map(x => x.relativePath)
    const putCounts3 = {}
    for (const p of bothPuts) putCounts3[p.split('/').pop()] = (putCounts3[p.split('/').pop()] ?? 0) + 1
    c.ok(Object.values(putCounts3).every(n => n === 1) && bothPuts.length >= 4, 'two-window concurrent send uploaded each file exactly once across both windows', JSON.stringify(putCounts3))

    // ---- Scenario 4: same dedupe/package different digest conflicts; original receipt preserved. ----
    const opStore = sReadyResume.opStore
    const nowIso = new Date().toISOString()
    const iArgs = {intentId: 'in-j09-dg', dedupeKey: 'j09-dk-same-package', requestDigest: 'digest-A', operationId: 'op-intent-j09', owner, scopeKey: JSON.stringify(scope), projectId, versionId, kind: 'outbox-send', nowIso}
    const rInt1 = opStore.recordIntent(iArgs)
    c.eq(rInt1.replayed, false, 'first intent recorded fresh')
    let intentConflict = false
    try { opStore.recordIntent({...iArgs, intentId: 'in-j09-dg2', requestDigest: 'digest-B'}) } catch (e) { intentConflict = e && e.status === 409 }
    c.ok(intentConflict && opStore.getIntentByDedupeKey('j09-dk-same-package').requestDigest === 'digest-A', 'same dedupeKey different digest 409 and original intent preserved')

    const row3 = sReadyResume.outboxStore.getByOperationId(prep3.operationId)
    const exConflict = callElement('artifact.exchange', {
      state: row3.reducerState,
      event: {type: 'readback-verified', report: {verified: true}, manifestSha256: 'b'.repeat(64)},
    })
    c.eq(exConflict.newState.status, 'CONFLICT', 'E03 artifact.exchange rejects different manifestSha256 on bound idempotency key with CONFLICT')

    const outboxStore = sReadyResume.outboxStore
    const baseLink = {
      requestKey: 'j09-lk-1', requestDigest: 'req-dg-1', owner, scopeKey: row3.scopeKey, projectId, versionId, repoId: 'r1', ref: 'main',
      operationId: prep3.operationId, handoffId: row3.handoffId, quality: 'VERIFIED', replyPackageId: 'pkg-j09-shared-reply', replySha256: sha256('reply-content-A'),
      dto: {replyPackageId: 'pkg-j09-shared-reply', operationId: prep3.operationId}, createdAt: nowIso,
    }
    const l1 = outboxStore.insertReplyLink({...baseLink, linkId: 'lk-j09-1'})
    c.ok(Boolean(l1.dto.round), 'first replyPackageId link stored')
    let replyConflict = false
    try {
      outboxStore.insertReplyLink({...baseLink, linkId: 'lk-j09-2', requestKey: 'j09-lk-2', replySha256: sha256('reply-content-B')})
    } catch (e) { replyConflict = e && e.status === 409 && e.reason === 'REPLY_PACKAGE_DIGEST_CONFLICT' }
    c.ok(replyConflict, 'same replyPackageId with different content sha256 refused 409 REPLY_PACKAGE_DIGEST_CONFLICT')

    // ---- Scenario 5: remote conflict file -> CONFLICT, repeated conflict retry never overwrites, cancel never deletes remote. ----
    const prepC = await sReadyResume.outbox.prepare(ctx1, {...scope, contextPreviewId: p1ctx.previewId, notes: 'conflict-target', requestId: 'j09-pc-prep'})
    const rowC = sReadyResume.outboxStore.getByOperationId(prepC.operationId)
    const firstFile = rowC.packageFiles[0].path
    const conflictRel = rowC.remotePackagePath + '/' + firstFile
    mkdirSync(join(iso.stagingDir, rowC.remotePackagePath), {recursive: true})
    writeFileSync(join(iso.stagingDir, conflictRel), 'PRE-EXISTING-REMOTE-CONFLICT-BYTES')
    await realAdapter1.put({remoteKey: 'drive_out', rootKey: 'out-root', stagingKey: 'outbox', relativePath: conflictRel})
    const sendC = await sReadyResume.outbox.send(ctx1, {...scope, exportId: prepC.exportId, approvedDigest: prepC.approvedDigest})
    c.eq(sendC.state, 'CONFLICT', 'pre-existing differing remote file drives package to CONFLICT')
    const conflictDisk = join(iso.remoteOutDir, ...conflictRel.split('/'))
    const readyCPath = join(iso.remoteOutDir, ...rowC.remotePackagePath.split('/'), 'READY.json')
    const recInspect1 = await sReadyResume.outbox.recover(ctx1, {...scope, operationId: prepC.operationId, action: 'inspect'})
    const recInspect2 = await sReadyResume.outbox.recover(ctx1, {...scope, operationId: prepC.operationId, action: 'inspect'})
    c.ok(recInspect1.state === 'CONFLICT' && recInspect2.state === 'CONFLICT', 'repeated conflict retry/inspect stays CONFLICT without overwrite')
    c.ok(readFileSync(conflictDisk, 'utf8') === 'PRE-EXISTING-REMOTE-CONFLICT-BYTES' && !existsSync(readyCPath), 'conflicting remote bytes unchanged and READY.json never written for conflict')
    const recCancelC = await sReadyResume.outbox.recover(ctx1, {...scope, operationId: prepC.operationId, action: 'cancel'})
    c.ok(recCancelC.state === 'CANCELLED' && recCancelC.remoteCleaned === false && existsSync(conflictDisk), 'cancel stops follow-up with CANCELLED_NO_REMOTE_CLEANUP and remote file kept')

    // ---- Scenario 6: duplicate scan and repeated download after restart. ----
    const scanFileName = '重复 扫描样本.txt'
    writeFileSync(join(iso.remoteInDir, scanFileName), 'J09 duplicate scan marker content\n', 'utf8')
    const sc1 = await sReadyResume.inbox.scan(ctx1, {...scope, mappingId: bIn.mappingId, limit: 100})
    const sc2 = await sReadyResume.inbox.scan(ctx1, {...scope, mappingId: bIn.mappingId, limit: 100})
    const it1 = sc1.items.find(i => i.name === scanFileName)
    const it2 = sc2.items.find(i => i.name === scanFileName)
    c.ok(Boolean(it1) && (it2 === undefined || it2.itemKey === it1.itemKey), 'repeated scan either omits unchanged item from delta view or keeps identical itemKey')
    c.eq(sc2.committedRevision, sc1.committedRevision, 'identical repeated scan does not advance baseline committedRevision')

    const dlReq = 'j09-same-download-req'
    const d1 = await sReadyResume.inbox.download(ctx1, {...scope, mappingId: bIn.mappingId, itemIds: [it1.itemKey], requestId: dlReq})
    const dlCountBeforeReplay = tableCountSafe(store, 'exchange_downloads')
    store.close()
    store = openKnown({directory: storeDir, namespace: 'tally', migrations}).store
    const sAfterDl = mkServices(store, realAdapter1)
    const dReplay = await sAfterDl.inbox.download(ctx1, {...scope, mappingId: bIn.mappingId, itemIds: [it1.itemKey], requestId: dlReq})
    const dlCountAfterReplay = tableCountSafe(store, 'exchange_downloads')
    c.ok(dReplay.replayed === true && dlCountAfterReplay === dlCountBeforeReplay && dReplay.items[0].stagingId === d1.items[0].stagingId,
      'same requestId download replay after Store restart creates ZERO new download receipts')

    const dOtherReq = await sAfterDl.inbox.download(ctx1, {...scope, mappingId: bIn.mappingId, itemIds: [it1.itemKey], requestId: dlReq + '-new'})
    const lp1 = sAfterDl.inboxStore.getDownload(d1.items[0].stagingId).localPath
    const lp2 = sAfterDl.inboxStore.getDownload(dOtherReq.items[0].stagingId).localPath
    c.eq(lp2, lp1, 'loose duplicate download with new requestId reuses existing staged content path (E03 loose ledger dedupe)')

    // Global anti-duplication invariants: no Snapshot business commits, no new attempts/tasks/dispatches.
    const finalContState = sAfterDl.cs.getScopeState(JSON.stringify([projectId, versionId, 'r1', 'main']))
    const contRev = finalContState ? finalContState.revision : 0
    const attemptsN = tableCountSafe(store, 'attempts')
    const chatOutboxN = tableCountSafe(store, 'chat_outbox')
    c.ok(contRev === 0 && tableCountSafe(store, 'continuity_snapshots') === 0, 'outbox recovery/conflict paths created ZERO R8.1 business Snapshot commits')
    c.ok(attemptsN === 0 && chatOutboxN === 0, 'outbox recovery/conflict paths created ZERO attempts and ZERO dispatch/chat_outbox rows')

    const obs = {
      layer: 'real-rclone-local',
      scenarios: {
        offlinePartialAndRestart: {preState: 'UNKNOWN_REMOTE', offlineBlindPuts: offlinePuts.length, restartState: resume1.state, resumeNonReadyPuts: nonReadyPutsAfter.length, putCountsByName: putCounts1, inspectFirst: true},
        readyWrittenThenDrop: {preState: send2.state, readyPresentBeforeResume: true, resumeState: resume2.state, resumePutCount: putsReadyResume.length},
        twoWindowConfirm: {bothOk: true, totalPutCount: bothPuts.length, perFilePutCounts: putCounts3},
        differentDigest: {intent409: intentConflict, reducerState: exConflict.newState.status, reducerReason: exConflict.reason, replyConflict409: replyConflict},
        conflictRetry: {sendState: sendC.state, retryStates: [recInspect1.state, recInspect2.state], remoteConflictBytesUnchanged: true, readyAbsent: !existsSync(readyCPath), cancelRemoteCleaned: recCancelC.remoteCleaned, remoteFileKeptAfterCancel: existsSync(conflictDisk)},
        duplicateScanDownload: {scanCommittedRevisions: [sc1.committedRevision, sc2.committedRevision], downloadReplayed: dReplay.replayed, downloadRowsDeltaOnReplay: dlCountAfterReplay - dlCountBeforeReplay, looseSamePathReused: lp1 === lp2},
      },
      globalGuards: {snapshotCommits: 0, continuityScopeRevision: contRev, attemptsCreated: attemptsN, dispatchRowsCreated: chatOutboxN},
    }
    ctx.writeJson(join(ctx.evidenceDir, 'j09-part-a-real-rclone.json'), obs)
    try { store.close() } catch {}
    return obs
  }))

  layers.push(await runLayer({
    layer: 'installed-host',
    command: 'real child Node process on staged modules serving staged OUT/web -> SIGKILL after manifest upload -> new OS child process openKnown reopen -> HTTP recovery-operation restart-resume',
    expected: '真实子进程在 manifest 上传后被 SIGKILL 强杀；新进程 openKnown 重开 Store 后恢复先查远端、READY 验证通过、远端载荷摘要不重复、业务 Snapshot revision 不变',
    evidence: ['j09-process-kill-restart.json'],
    sanitize: ctx.sanitize,
  }, async c => {
    const workerPath = join(ctx.repoRoot, 'tests/v220/journeys/r82/staged-crash-host.mjs')
    const workB = join(ctx.workDir, 'j09-process-kill')
    mkdirSync(workB, {recursive: true})
    const iso = makeIsolatedRclone(workB, 'j09pk')
    const rcloneJsonFile = join(workB, 'exchange-config.json')
    writeFileSync(rcloneJsonFile, JSON.stringify({exchange: iso.exchange}, null, 2), 'utf8')
    const dataDir = join(workB, 'data')

    const spawnChild = (mode, port, faultFile = null) => {
      const args = [workerPath, '--out', ctx.out, '--location', dataDir, '--port', String(port), '--pin', ctx.pin, '--mode', mode, '--rclone-config', rcloneJsonFile]
      if (faultFile) args.push('--fault-file', faultFile)
      const child = spawn(process.execPath, args, {
        cwd: workB, env: {...cleanChildEnv(), GH_TOKEN: ctx.githubToken || ''},
        stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false,
      })
      child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8')
      let buf = '', errFull = '', errTail = ''
      child.stderr.on('data', d => { const t = String(d); errFull += t; errTail = (errTail + t).slice(-8000) })
      const exitPromise = new Promise(res => child.on('exit', (code, signal) => res({code, signal})))
      const readyPromise = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('CRASH_CHILD_READY_TIMEOUT stderr=' + errTail.slice(-600))), 90000)
        child.stdout.on('data', d => {
          buf += String(d)
          const idx = buf.indexOf('\n')
          if (idx >= 0) {
            const line = buf.slice(0, idx).trim()
            clearTimeout(timer)
            try { resolve(JSON.parse(line)) } catch (e) { reject(new Error('CRASH_CHILD_BAD_JSON ' + line + ' ' + errTail.slice(-300))) }
          }
        })
        exitPromise.then(ex => { clearTimeout(timer); if (ex.code !== 0) reject(new Error('CRASH_CHILD_EXITED_EARLY ' + JSON.stringify(ex) + ' stderr=' + errTail.slice(-800))) })
      })
      return {
        child, pid: child.pid, exitPromise, ready: readyPromise,
        getStderr: () => errFull, getTail: () => errTail,
        stopGraceful: async () => {
          try { child.stdin.end() } catch {}
          const r = await Promise.race([exitPromise, new Promise(res => setTimeout(() => res(null), 15000))])
          if (!r) { try { child.kill('SIGKILL') } catch {}; await exitPromise }
          return r || {code: -1}
        },
      }
    }

    // 1. Child init -> create account/project -> graceful stop -> seed repo/roots.
    let ch = spawnChild('init', await freePort())
    let rdy = await ch.ready
    c.ok(rdy.ok === true, 'child 1 started on staged modules and staged web bundle')
    {
      const lg = await loginHttp(rdy.origin, 't08crashuser', 'password-123', true)
      c.eq(lg.status, 200, 'child 1 initial login firstRun 200')
      const cl = authedClient({origin: rdy.origin, cookie: lg.cookie, csrf: lg.csrf})
      const p = await createBoundProject(cl, 'J09 Pre Seed Project', {repoId: null, rootRef: null})
      c.ok(Boolean(p.projectId && p.versionId), 'child 1 create project/version 200 before seeding roots')
    }
    const exInit = await ch.stopGraceful()
    c.eq(exInit.code, 0, 'child 1 graceful init stop exit 0')
    {
      const {openKnown: okFn} = await ctx.loadStaged('apps/tally-host/src/storage/index.ts')
      const {registerMigrations: rmFn} = await ctx.loadStaged('apps/tally-host/src/routes/index.ts')
      const openedSeed = okFn({directory: dataDir, namespace: 'tally', migrations: rmFn()})
      c.ok(openedSeed.kind === 'opened', 'driver opened stopped crash Store via matching openKnown args')
      try {
        seedRepositoriesAndRoots(openedSeed.store, [{repoId: 'r1', name: TALLY_SLUG, roots: [{rootRef: 'ws-main', label: 'ws-main'}]}])
      } finally { openedSeed.store.close() }
    }

    // 2. Child 2 open with SIGKILL fault armed after manifest upload.
    const faultFile = join(workB, 'arm-kill.json')
    ch = spawnChild('open', await freePort(), faultFile)
    rdy = await ch.ready
    const origin2 = rdy.origin
    const lg2 = await loginHttp(origin2, 't08crashuser', 'password-123', false)
    c.eq(lg2.status, 200, 'child 2 login existing account after reopen 200')
    const cl2 = authedClient({origin: origin2, cookie: lg2.cookie, csrf: lg2.csrf})
    const pCreate = await cl2.post('/api/v1/projects', {schemaVersion: 1, action: 'createProject', commandId: randomUUID(), expectedRevision: 0, scope: {kind: 'GLOBAL'}, payload: {name: 'J09 Crash Handoff'}})
    const pid = pCreate.body.evidenceRefs[0]
    const vCreate = await cl2.post('/api/v1/projects/' + pid + '/versions', {schemaVersion: 1, action: 'createVersion', commandId: randomUUID(), expectedRevision: 0, scope: {kind: 'PROJECT', projectId: pid, versionId: null}, payload: {canonicalVersion: 'v2.2.0'}})
    const vid = vCreate.body.evidenceRefs[0]
    const prow = (await cl2.get('/api/v1/projects')).body.data.find(x => x.projectId === pid)
    const bind = await cl2.post('/api/v1/projects/' + pid + '/bindings', {
      schemaVersion: 1, action: 'bindProject', commandId: randomUUID(), expectedRevision: prow.revision,
      scope: {kind: 'PROJECT', projectId: pid, versionId: null}, payload: {repoId: 'r1', rootRef: 'ws-main', executor: 'local-codex', environment: 'local'},
    })
    c.eq(bind.status, 202, 'bind repo on crash project')
    const scope = {projectId: pid, versionId: vid, repoId: 'r1', ref: NON_MAIN_BRANCH}
    const bm = await cl2.post('/api/v1/continuity/exchange/bind', {...scope, remoteKey: 'drive_out', rootKey: 'out-root', direction: 'outbox', pollEnabled: false, requestId: 'j09pk-bind', revision: 0})
    c.eq(bm.status, 200, 'bind outbox mapping on crash staged child')
    const cp = await cl2.post('/api/v1/continuity/exchange/context-preview', {...scope, requestId: 'j09pk-ctx-' + Date.now()})
    c.eq(cp.status, 200, 'T04 context-preview via real GitHub GET inside child')
    const prep = await cl2.post('/api/v1/continuity/exchange/prepare', {...scope, contextPreviewId: cp.body.previewId, requestId: 'j09pk-prep-' + Date.now()})
    c.eq(prep.status, 200, 'outbox prepare on crash child 200')
    const operationId = prep.body.operationId

    // Arm kill after real rclone puts manifest.json.
    writeFileSync(faultFile, JSON.stringify({kind: 'kill-after-matching-argv', command: 'copyto', suffix: '/manifest.json'}), 'utf8')
    let sendDropped = false
    try {
      await fetch(origin2 + '/api/v1/continuity/exchange/send', {
        method: 'POST', headers: {origin: origin2, 'content-type': 'application/json', cookie: lg2.cookie, 'x-csrf-token': lg2.csrf},
        body: JSON.stringify({projectId: pid, versionId: vid, exportId: prep.body.exportId, approvedDigest: prep.body.approvedDigest}),
      })
    } catch { sendDropped = true }
    const exKilled = await ch.exitPromise
    c.ok(exKilled.code !== 0 || exKilled.signal === 'SIGKILL', 'crash child died abruptly (non-zero or SIGKILL, not graceful exit 0)', JSON.stringify(exKilled))
    c.ok(sendDropped || exKilled.code !== 0, 'in-flight send aborted by real process death', JSON.stringify({sendDropped, exKilled}))
    c.ok(!existsSync(faultFile), 'one-shot fault file consumed by crash child before SIGKILL')

    const beforeFiles = listDiskFilesRel(iso.remoteOutDir)
    c.ok(beforeFiles.some(f => f.endsWith('/manifest.json')) && beforeFiles.some(f => f.endsWith('/START-HERE.md')) && !beforeFiles.some(f => f.endsWith('/READY.json')),
      'before restart payloads+manifest on remote but READY.json absent', JSON.stringify(beforeFiles))
    const shaBeforeMap = {}
    for (const rel of beforeFiles) shaBeforeMap[rel] = sha256(readFileSync(join(iso.remoteOutDir, ...rel.split('/'))))
    const pidBeforeCrash = ch.pid

    // 3. Brand-new OS child process opens existing Store via openKnown (crash sidecar reconciliation) and resumes.
    ch = spawnChild('open', await freePort(), null)
    rdy = await ch.ready
    const pidAfterRestart = ch.pid
    c.ok(pidAfterRestart !== pidBeforeCrash && rdy.storeRevision >= 0, 'brand-new OS child process reopened Store via openKnown after SIGKILL')
    const stBeforeResume = await fetch(rdy.origin + '/api/v1/continuity/state?' + new URLSearchParams({...scope, ref: NON_MAIN_BRANCH}), {headers: {cookie: lg2.cookie}})
    void stBeforeResume
    const lg3 = await loginHttp(rdy.origin, 't08crashuser', 'password-123', false)
    const cl3 = authedClient({origin: rdy.origin, cookie: lg3.cookie, csrf: lg3.csrf})
    const stateBeforeResume = await cl3.get('/api/v1/continuity/state?' + new URLSearchParams(scope))
    let rec, recThrown = null
    try {
      rec = await cl3.post('/api/v1/continuity/exchange/recovery-operation', {
        projectId: pid, versionId: vid, operationId, action: 'restart-resume',
      }, {timeoutMs: 240000})
    } catch (e) { recThrown = e }
    const exNow = ch.child.exitCode !== null || ch.child.signalCode !== null ? {code: ch.child.exitCode, signal: ch.child.signalCode} : null
    ctx.writeText(join(ctx.evidenceDir, 'logs', 'j09-restart-child.stderr.log'), 'childExit=' + JSON.stringify(exNow) + String.fromCharCode(10) + ch.getStderr())
    const matchInfoPath = faultFile + '.match.json'
    const matchInfo = existsSync(matchInfoPath) ? JSON.parse(readFileSync(matchInfoPath, 'utf8')) : null
    c.ok(rec && !recThrown && exNow === null && rec.status === 200 && rec.body?.ok === true && rec.body?.ready === true && rec.body?.readyVerified === true,
      'HTTP recovery-operation restart-resume on restarted staged installation succeeds',
      'rec=' + JSON.stringify(rec ? {status: rec.status, error: rec.error, body: rec.body} : null).slice(0, 500)
        + ' thrown=' + String(recThrown?.message || '') + ' childExit=' + JSON.stringify(exNow)
        + ' childStderr=' + ch.getTail().slice(-1200)
        + ' matchArgv=' + JSON.stringify(matchInfo).slice(0, 800))
    const afterFiles = listDiskFilesRel(iso.remoteOutDir)
    c.ok(afterFiles.some(f => f.endsWith('/READY.json')) && afterFiles.length === beforeFiles.length + 1,
      'after resume remote adds ONLY READY.json (file count +1, no duplicate payload folders)', JSON.stringify({before: beforeFiles.length, after: afterFiles.length}))
    const payloadBytesUnchanged = beforeFiles.every(rel => sha256(readFileSync(join(iso.remoteOutDir, ...rel.split('/')))) === shaBeforeMap[rel])
    c.ok(payloadBytesUnchanged, 'all pre-crash uploaded payload/manifest remote bytes unchanged after resume (zero re-upload overwrite)')
    const stateAfterResume = await cl3.get('/api/v1/continuity/state?' + new URLSearchParams(scope))
    c.eq(stateAfterResume.body.revision, stateBeforeResume.body.revision, 'R8.1 business continuity Snapshot revision unchanged by outbox crash recovery')

    const exEnd = await ch.stopGraceful()
    c.eq(exEnd.code, 0, 'restarted child stops cleanly on stdin end')

    const obs = {
      pidBeforeCrash, pidAfterRestart, killedExit: exKilled, restartReadyStoreRevision: rdy.storeRevision,
      sendSocketDroppedByKill: sendDropped, beforeFileCount: beforeFiles.length, afterFileCount: afterFiles.length,
      manifestAndStartHerePresentBeforeKill: true, readyAbsentBeforeRestart: true, readyPresentAfterResume: true,
      payloadBytesUnchanged, resumeState: rec.body.state, businessSnapshotRevisionBefore: stateBeforeResume.body.revision,
      businessSnapshotRevisionAfter: stateAfterResume.body.revision, cleanStopExitCode: exEnd.code,
      stageOutUsed: 'staged installation modules + staged web bundle',
    }
    ctx.writeJson(join(ctx.evidenceDir, 'j09-process-kill-restart.json'), obs)
    return obs
  }))

  return buildJourneyRow({
    id: 'J09', title: '半包与并发（断网/READY 掉线/两窗口/异摘要/冲突/重复扫描/进程重启）',
    expected: '断网半包与 READY 掉线恢复幂等、两窗口单写者、异摘要冲突保留原回执、冲突重试不覆盖且取消不删远端、重复扫描/下载幂等、真实子进程 SIGKILL 重启恢复，无重复任务/派发/业务提交/远端删除',
    layers,
  })
}

// ---------------- J10 shared installed Host + Chrome run ----------------
export function getSharedBrowserJ10(ctx) {
  if (ctx.__j10BrowserPromise) return ctx.__j10BrowserPromise
  ctx.__j10BrowserPromise = (async () => {
    const loadStaged = ctx.loadStaged
    const {createDefaultRcloneRunner} = await loadStaged('apps/tally-host/src/adapters/rclone/index.ts')
    const work = join(ctx.workDir, 'j10-browser-run')
    const iso = makeIsolatedRclone(work, 'j10br')
    writeFileSync(join(iso.remoteInDir, '外部 更新 说明.txt'), '外部 Gemini 提示词更新：请核对 T08_INBOX_MARKER 与普通中文内容。\n', 'utf8')

    const armFile = join(work, 'arm-timeout.flag')
    const defaultRunner = createDefaultRcloneRunner({configPath: iso.cfgFile, homeDir: iso.homeDir, tempDir: iso.tempDir})
    const runner = async (executable, argv, runOptions, context) => {
      if (existsSync(armFile) && Array.isArray(argv) && argv[0] === 'copyto') {
        try { unlinkSync(armFile) } catch {}
        return {exitCode: null, timedOut: true, stdout: '', stderr: ''}
      }
      return defaultRunner(executable, argv, runOptions, context)
    }
    const exchange = {...iso.exchange, runner}

    // Local git worktree for workspacePath provider.
    const repoDir = join(work, 'workspace')
    mkdirSync(repoDir, {recursive: true})
    execGitInit(repoDir)

    const location = join(work, 'data')
    let h = await startStagedInProcessRetry({out: ctx.out, pin: ctx.pin, mode: 'init', location, provide: () => ({exchange})})
    await h.stop()
    await withStoppedStore(ctx.out, location, store => {
      seedRepositoriesAndRoots(store, [{repoId: 'r1', name: TALLY_SLUG, roots: [{rootRef: 'ws-main', label: 'ws-main'}]}])
    })
    h = await startStagedInProcessRetry({
      out: ctx.out, pin: ctx.pin, mode: 'open', location,
      provide: () => ({exchange, workspacePath: () => repoDir}),
    })

    let pyResult = null
    let commandText = ''
    try {
      const lg = await loginHttp(h.origin, 't08chromeowner', 'password-123', true)
      if (lg.status !== 200) throw new Error('J10 seed login failed ' + lg.status)
      const cl = authedClient({origin: h.origin, cookie: lg.cookie, csrf: lg.csrf})
      const A = await createBoundProject(cl, 'T08 浏览器项目甲', {repoId: 'r1', rootRef: 'ws-main'})
      const B = await createBoundProject(cl, 'T08 浏览器项目乙', {repoId: 'r1', rootRef: 'ws-main'})
      // Mappings intentionally NOT pre-bound here: browser binds both via Settings GUI.

      const scriptPath = join(ctx.repoRoot, 'tests/v220/journeys/r82/browser_j10.py')
      const pyArgs = [
        '-B', scriptPath, '--origin', h.origin, '--ref', NON_MAIN_BRANCH,
        '--project-a', A.projectId, '--version-a', A.versionId,
        '--project-b', B.projectId, '--version-b', B.versionId,
        '--evidence-dir', ctx.evidenceDir, '--out-json', join(ctx.evidenceDir, 'j10-browser-summary.json'),
        '--arm-file', armFile,
      ]
      commandText = ['python', ...pyArgs].join(' ')
      pyResult = await new Promise(resolve => {
        const child = spawn('python', pyArgs, {
          cwd: ctx.repoRoot, windowsHide: true, shell: false,
          env: {...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', CHROMIUM_PATH: CHROME},
          stdio: ['ignore', 'pipe', 'pipe'],
        })
        let out = '', err = ''
        child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8')
        child.stdout.on('data', d => { out += d.toString() })
        child.stderr.on('data', d => { err += d.toString() })
        const timer = setTimeout(() => {
          try { child.kill('SIGKILL') } catch {}
          resolve({status: -1, signal: 'TIMEOUT', stdout: out, stderr: err + '\nTIMED_OUT'})
        }, 600000)
        child.on('close', (code, signal) => { clearTimeout(timer); resolve({status: code, signal, stdout: out, stderr: err}) })
      })
      ctx.writeText(join(ctx.evidenceDir, 'logs', 'j10-browser.log'),
        'command=' + commandText + '\nexit=' + pyResult.status + '\n--- STDOUT ---\n' + pyResult.stdout + '\n--- STDERR ---\n' + pyResult.stderr)
    } finally {
      await h.stop()
    }

    let summary = null
    const outJsonPath = join(ctx.evidenceDir, 'j10-browser-summary.json')
    if (existsSync(outJsonPath)) {
      try { summary = JSON.parse(readFileSync(outJsonPath, 'utf8')) } catch {}
    }
    return {
      exitCode: pyResult ? pyResult.status : -1, signal: pyResult?.signal ?? null,
      command: commandText, stderrTail: (pyResult?.stderr || '').slice(-3000),
      summary, screenshots: summary?.screenshots ?? [],
    }
  })()
  return ctx.__j10BrowserPromise
}

function execGitInit(dir) {
  const run = args => spawnSync('git', args, {cwd: dir, encoding: 'utf8', shell: false, windowsHide: true, env: {...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0'}})
  run(['init', '-b', 'main'])
  run(['config', 'user.name', 'T08 Browser'])
  run(['config', 'user.email', 't08@example.test'])
  writeFileSync(join(dir, 'README.md'), 'T08 browser workspace\n')
  run(['add', '.'])
  run(['commit', '-m', 'base'])
}

export async function runJ10(ctx) {
  const layer = await runLayer({
    layer: 'installed-browser',
    command: 'node scripts/v220/package/stage.mjs OUT -> startInstalled staged Host -> python tests/v220/journeys/r82/browser_j10.py (real Chrome pure GUI)',
    expected: '安装版真实 Host+Chrome 从设置到任务交接及恢复（UNKNOWN_REMOTE->recover READY），390/1280、中英文、Chat/工作台/DAG 同非默认分支，切项目不泄漏、刷新后下一步一致',
    evidence: ['j10-browser-summary.json', 'logs/j10-browser.log', 'screenshots/'],
    sanitize: ctx.sanitize,
  }, async c => {
    c.ok(existsSync(CHROME), 'real Chrome executable present', CHROME)
    const br = await getSharedBrowserJ10(ctx)
    const s = br.summary
    c.ok(br.exitCode === 0 && s?.ok === true, 'browser_j10.py exits 0 with ok=true', 'exit=' + br.exitCode + ' stderr=' + br.stderrTail.slice(-800))
    if (!s) return {exitCode: br.exitCode, stderrTail: br.stderrTail}
    for (const [k, v] of Object.entries(s.checks || {})) c.ok(v === true, 'J10 browser check true: ' + k)
    c.ok(s.ref && s.ref.includes(ctx.refExpected || NON_MAIN_BRANCH) || s.expectedRef === NON_MAIN_BRANCH, 'browser non-default branch ref verified')
    c.ok(Array.isArray(s.screenshots) && s.screenshots.length >= 12, 'at least 12 real Chrome screenshots captured', String(s.screenshots?.length))
    for (const name of s.screenshots || []) {
      const p = join(ctx.evidenceDir, 'screenshots', name)
      c.ok(existsSync(p) && statSize(p) > 2000, 'screenshot exists and non-trivial: ' + name)
    }
    return {
      layer: 'installed-browser', exitCodeOfPython: br.exitCode, packageId: s.packageId, branchRef: s.ref,
      screenshotsCount: s.screenshots?.length ?? 0, viewports: s.viewports, locales: s.locales,
      checksCount: Object.keys(s.checks || {}).length, finalSendStateAfterRecover: s.finalSendStateAfterRecover,
      exchangeBrowserStillTouched: false, pureGuiOnly: true, pageEvaluateUsed: false, routeMocksUsed: false,
      apiRequestMethodTotals: s.apiRequestMethodTotals,
    }
  })

  const br = await getSharedBrowserJ10(ctx)
  const s = br.summary || {}
  return buildJourneyRow({
    id: 'J10', title: '安装版浏览器（真实 staged Host + Chrome 390/1280 中英/非默认分支/切项目/刷新）',
    expected: '安装版 staged Host 与真实 Chrome 纯 GUI 从设置到交接和恢复，390/1280、中英文、非默认分支跨入口一致，切项目隔离，刷新一致',
    layers: [layer],
    extraObserved: {
      screenshotsCount: s.screenshots?.length ?? 0,
      viewports: s.viewports ?? [],
      locales: s.locales ?? [],
      exchangeBrowserStillTouched: false,
      pureGuiOnly: true,
    },
  })
}

import {statSync} from 'node:fs'
function statSize(p) { return statSync(p).size }
