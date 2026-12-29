import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {readdirSync, existsSync} from 'node:fs'
import {randomUUID} from 'node:crypto'

import {callElement} from '../../../../../apps/tally-host/src/continuity/exchange/elements.ts'
import {createExchangePoller} from '../../../../../apps/tally-host/src/continuity/exchange/poller.ts'
import {
  makeTemp, openStore, launchHttpHost, loginClient, createProjectWithVersion,
  makeInboxSim, sha256, countFilesDeep, T02_EVIDENCE_DIR,
} from './helpers.mjs'
import {mkdirSync, writeFileSync} from 'node:fs'

function buildValidPackageFiles(pkgId, payloadRel, payloadText) {
  const header = {
    packageId: pkgId, direction: 'inbox', peer: 'gemini', handoffId: 'h-' + pkgId, replyTo: null,
    scope: {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main'},
    source: {repository: 'example/demo', commit: '1'.repeat(40), tree: '2'.repeat(40)},
  }
  const files = [{path: payloadRel, kind: 'text', data: payloadText}]
  const built = callElement('artifact.manifest', {operation: 'build', header, files})
  const readyText = JSON.stringify({packageId: pkgId, manifestSha256: built.manifestSha256}) + '\n'
  return {manifestText: built.json, readyText, files}
}

async function seedDownloadRemote(sim) {
  sim.addFile('loose-a.txt', 'content-A-中文')
  sim.addFile('loose-b.txt', 'content-B-不要拉')
  sim.addFile('未选 文件.txt', 'unselected-must-not-pull')
  const half = buildValidPackageFiles('pkg-half', 'payload.txt', 'half-payload')
  sim.addFile('pkg-half/manifest.json', half.manifestText)
  sim.addFile('pkg-half/payload.txt', 'half-payload')
  const full = buildValidPackageFiles('pkg-full', '中文 载荷.txt', '载荷内容 payload')
  sim.addFile('pkg-full/manifest.json', full.manifestText)
  sim.addFile('pkg-full/中文 载荷.txt', '载荷内容 payload')
  sim.addFile('pkg-full/READY.json', full.readyText)
  sim.addFile('报告 草稿.gdoc', 'gdoc-pointer-placeholder', {id: 'docs-drive-id-123', modTime: '2026-12-26T04:00:00Z'})
}

async function setupDownloadHost(t, {dir, store, sim, exchangeExtra = {}, closeStore = true}) {
  const exchange = {
    executable: process.platform==='win32'?'C:\\approved\\rclone.exe':'/opt/Host Approved/rclone', runner: sim.runner,
    roots: [{remoteKey: 'drive', rootKey: 'inbox', label: 'Inbox root', target: 'drive:Inbox', mode: 'readwrite'}],
    stagingRoot: join(dir, 'exchange-staging'),
    limits: {maxBytes: 1048576, maxEntries: 100, timeoutMs: 10000},
    docsExportFormat: 'txt',
    ...exchangeExtra,
  }
  const app = await launchHttpHost(t, {store, exchange, closeStore})
  const owner = await loginClient(app.origin, 't02owner', true)
  const {scope} = await createProjectWithVersion(owner, 'T02 Download Project')
  const b = await owner.post('/api/v1/continuity/exchange/bind', {
    ...scope, remoteKey: 'drive', rootKey: 'inbox', direction: 'inbox', pollEnabled: false,
    requestId: 'bind-' + randomUUID(), revision: 0,
  })
  assert.equal(b.status, 200, b.raw)
  const ctx = {request: {method: 'POST', path: '/api/v1/continuity/exchange/download', origin: app.origin, cookie: owner.cookie, csrf: owner.csrf}, traceId: 'trace-' + randomUUID(), actor: owner.accountId}
  return {exchange, app, owner, scope, mapping: b.body, ctx}
}

test('explicit selection downloads only chosen items into subject-isolated private staging with idempotency and E03 loose dedupe', async t => {
  const dir = makeTemp(t, 't02-selected-dl-')
  const store = openStore(join(dir, 'data'))
  const sim = makeInboxSim()
  await seedDownloadRemote(sim)
  const {app, owner, scope, mapping} = await setupDownloadHost(t, {dir, store, sim})
  const inbox = app.host.exchangeInbox

  const scan = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: mapping.mappingId, limit: 50})
  assert.equal(scan.status, 200, scan.raw)
  assert.equal(sim.copytoCalls.length, 0, 'scan itself never downloads file bytes')

  const itemA = scan.body.items.find(i => i.name === 'loose-a.txt')
  const docsItem = scan.body.items.find(i => i.entryKind === 'docs')
  assert.ok(itemA && docsItem, 'scan lists loose and docs items: ' + scan.raw)

  // Docs without configured Host exporter refuses honestly with UNCONFIGURED (never fake bytes).
  const noExporter = await owner.post('/api/v1/continuity/exchange/download', {
    ...scope, mappingId: mapping.mappingId, itemIds: [docsItem.itemKey], requestId: 'dl-docs-noexp',
  })
  assert.equal(noExporter.status, 422, noExporter.raw)
  assert.equal(noExporter.body.error.code, 'UNCONFIGURED')
  assert.ok(noExporter.body.error.next)

  // Select ONLY loose A.
  const dlBody = {...scope, mappingId: mapping.mappingId, itemIds: [itemA.itemKey], requestId: 'dl-a-only'}
  const d1 = await owner.post('/api/v1/continuity/exchange/download', dlBody)
  assert.equal(d1.status, 200, d1.raw)
  assert.equal(d1.replayed ?? d1.body.replayed, false)
  assert.equal(d1.body.items.length, 1)
  const vA = d1.body.items[0]
  assert.ok(vA.stagingId)
  assert.equal(vA.contentSha256, sha256(Buffer.from('content-A-中文')))
  assert.equal(vA.bytes, Buffer.byteLength('content-A-中文'))
  assert.equal(vA.trust, 'unverified')
  assert.ok(!('localPath' in vA) && !('rootPath' in vA))
  assert.ok(!d1.raw.includes(dir), 'download response must not leak local staging path')
  assert.equal(sim.copytoCalls.length, 1, 'only one selected file pulled')
  assert.equal(sim.copytoCalls[0].rel, 'loose-a.txt', 'only the selected relativePath pulled; unselected files untouched')

  // Owner reads staged bytes through Host method; other subject cannot read them.
  const readA = await inbox.readDownloadedBytes({
    request: {method: 'GET', path: '/api/v1/continuity/exchange/staging', origin: app.origin, cookie: owner.cookie},
    traceId: 'trace-read-a', actor: owner.accountId,
  }, vA.stagingId)
  assert.ok(Buffer.isBuffer(readA) && readA.toString('utf8') === 'content-A-中文')

  // Second user with project read access cannot read another subject's private staging record.
  store.transact(store.snapshot().revision, tx => {
    tx.run('INSERT INTO accounts(account_id,name,password_hash,roles,session_epoch,created_at) VALUES(?,?,?,?,?,?)',
      ['acct-other-t2', 'other-reader', 'x', '["reader"]', 0, new Date().toISOString()])
    tx.run('INSERT INTO grants(project_id,account_id,access) VALUES(?,?,?)', [scope.projectId, 'acct-other-t2', 'read'])
    return true
  })
  await assert.rejects(() => inbox.readDownloadedBytes({
    request: {method: 'GET', path: '/api/v1/continuity/exchange/staging', origin: app.origin},
    traceId: 'trace-other', actor: 'acct-other-t2',
  }, vA.stagingId, {trustedActorId: 'acct-other-t2'}), e => e.status === 403 || e.status === 404)

  // Same requestId replay returns original staging without new pull; different body with same requestId conflicts.
  const replay = await owner.post('/api/v1/continuity/exchange/download', dlBody)
  assert.equal(replay.status, 200, replay.raw)
  assert.equal(replay.body.replayed, true)
  assert.equal(replay.body.items[0].stagingId, vA.stagingId)
  assert.equal(sim.copytoCalls.length, 1)

  const conflict = await owner.post('/api/v1/continuity/exchange/download', {
    ...dlBody, itemIds: [scan.body.items.find(i => i.name === 'loose-b.txt').itemKey],
  })
  assert.equal(conflict.status, 409, conflict.raw)
  assert.equal(sim.copytoCalls.length, 1)

  // New request for identical loose content: E03 loose-item dedupe reuses bytes (physical file count unchanged).
  const filesBeforeReuse = countFilesDeep(join(dir, 'exchange-staging'))
  const reuseDl = await owner.post('/api/v1/continuity/exchange/download', {
    ...dlBody, requestId: 'dl-a-new-request',
  })
  assert.equal(reuseDl.status, 200, reuseDl.raw)
  assert.equal(reuseDl.body.items[0].disposition, 'reused')
  assert.equal(reuseDl.body.items[0].deduplicated, true)
  const readReused = await inbox.readDownloadedBytes({request: {method: 'GET', path: '/x', origin: app.origin, cookie: owner.cookie}, traceId: 'tr', actor: owner.accountId}, reuseDl.body.items[0].stagingId)
  assert.equal(readReused.toString('utf8'), 'content-A-中文')
  assert.equal(countFilesDeep(join(dir, 'exchange-staging')), filesBeforeReuse, 'reused content must not duplicate physical staging file')

  // Partial package selected stays package PARTIAL, never demoted to loose.
  const halfItem = scan.body.items.find(i => i.name === 'pkg-half')
  const beforeHalf = sim.copytoCalls.length
  const dHalf = await owner.post('/api/v1/continuity/exchange/download', {
    ...scope, mappingId: mapping.mappingId, itemIds: [halfItem.itemKey], requestId: 'dl-pkg-half',
  })
  assert.equal(dHalf.status, 200, dHalf.raw)
  const halfView = dHalf.body.items[0]
  assert.equal(halfView.entryKind, 'package')
  assert.equal(halfView.status, 'PARTIAL')
  assert.equal(halfView.complete, false)
  assert.equal(halfView.readyPresent, false)
  assert.ok(sim.copytoCalls.length > beforeHalf)
  assert.ok(sim.copytoCalls.slice(beforeHalf).every(c => c.rel.startsWith('pkg-half/')), 'only selected package members pulled')

  // Complete package selected downloads members, verifies manifest + READY -> STAGED verified, still unverified trust/no apply.
  const fullItem = scan.body.items.find(i => i.name === 'pkg-full')
  const beforeFull = sim.copytoCalls.length
  const dFull = await owner.post('/api/v1/continuity/exchange/download', {
    ...scope, mappingId: mapping.mappingId, itemIds: [fullItem.itemKey], requestId: 'dl-pkg-full',
  })
  assert.equal(dFull.status, 200, dFull.raw)
  const fullView = dFull.body.items[0]
  assert.equal(fullView.entryKind, 'package')
  assert.equal(fullView.status, 'STAGED', JSON.stringify(dFull.body))
  assert.equal(fullView.verified, true)
  assert.equal(fullView.complete, true)
  assert.ok(sim.copytoCalls.slice(beforeFull).every(c => c.rel.startsWith('pkg-full/')))

  // Business snapshots/tasks remain untouched by downloads to private staging.
  assert.equal(store.select('SELECT count(*) AS n FROM continuity_snapshots', [], 10)[0].n, 0)
})

test('Docs explicit export uses fixed format, Drive ID, revision and exported byte SHA-256 metadata', async t => {
  const dir = makeTemp(t, 't02-docs-dl-')
  const store = openStore(join(dir, 'data'))
  const sim = makeInboxSim()
  await seedDownloadRemote(sim)
  const exportedBytes = Buffer.from('Docs 固定导出正文（合成字节）\n', 'utf8')
  let exporterCalls = 0
  const docsExporter = async input => {
    exporterCalls++
    assert.equal(input.exportFormat, 'txt')
    return {bytes: exportedBytes, driveId: input.sourceId, modifiedVersion: 'drive-version-42'}
  }
  const {owner, scope, mapping} = await setupDownloadHost(t, {dir, store, sim, exchangeExtra: {docsExporter}})
  const scan = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: mapping.mappingId, limit: 50})
  const docsItem = scan.body.items.find(i => i.entryKind === 'docs')
  assert.ok(docsItem)
  assert.equal(docsItem.sourceId, 'docs-drive-id-123')

  // Non-fixed export format rejected before exporter runs.
  const wrongFormat = await owner.post('/api/v1/continuity/exchange/download', {
    ...scope, mappingId: mapping.mappingId, itemIds: [docsItem.itemKey], requestId: 'dl-doc-pdf', exportFormat: 'pdf',
  })
  assert.equal(wrongFormat.status, 422, wrongFormat.raw)
  assert.equal(exporterCalls, 0)

  const dl = await owner.post('/api/v1/continuity/exchange/download', {
    ...scope, mappingId: mapping.mappingId, itemIds: [docsItem.itemKey], requestId: 'dl-doc-txt',
  })
  assert.equal(dl.status, 200, dl.raw)
  const v = dl.body.items[0]
  assert.equal(v.entryKind, 'docs-export')
  assert.ok(v.export)
  assert.equal(v.export.exportFormat, 'txt')
  assert.equal(v.export.driveId, 'docs-drive-id-123')
  assert.equal(v.export.modifiedVersion, 'drive-version-42')
  assert.equal(v.export.contentSha256, sha256(exportedBytes))
  assert.equal(v.contentSha256, sha256(exportedBytes))
  assert.equal(exporterCalls, 1)

  // Docs staging file content verified from actual bytes on Host via store internal record.
  const row = store.select('SELECT body FROM exchange_downloads WHERE staging_id=?', [v.stagingId], 1)[0]
  const localPath = JSON.parse(row.body).localPath
  const {readFileSync} = await import('node:fs')
  assert.ok(readFileSync(localPath).equals(exportedBytes))
})

test('cancelled download commits zero Store receipts and cleans attempt staging', async t => {
  const dir2 = makeTemp(t, 't02-cancel-dl-')
  const store2 = openStore(join(dir2, 'data'))
  const ac = new AbortController()
  let abortedOnFirst = false
  const cancelRunnerSim = makeInboxSim('drive:Inbox', {
    onEvent: ev => {
      if (ev.type === 'copyto' && !abortedOnFirst) {
        abortedOnFirst = true
        ac.abort()
      }
    },
  })
  cancelRunnerSim.addFile('loose-a.txt', 'content-A-中文')
  cancelRunnerSim.addFile('loose-b.txt', 'content-B')
  const {owner: owner2, scope: scope2, mapping: mapping2, app: app2} = await setupDownloadHost(t, {
    dir: dir2, store: store2, sim: cancelRunnerSim,
  })
  const inbox2 = app2.host.exchangeInbox
  const s2 = await owner2.post('/api/v1/continuity/exchange/scan', {...scope2, mappingId: mapping2.mappingId, limit: 50})
  const ids = ['loose-a.txt', 'loose-b.txt'].map(name => s2.body.items.find(i => i.name === name).itemKey)
  const tableExistedBefore = store2.select("SELECT name FROM sqlite_master WHERE type='table' AND name='exchange_downloads'", [], 1).length > 0
  const beforeDownloadsRows = tableExistedBefore ? store2.select('SELECT staging_id FROM exchange_downloads', [], 100) : []

  const res = await inbox2.download({
    request: {method: 'POST', path: '/api/v1/continuity/exchange/download', origin: app2.origin, cookie: owner2.cookie, csrf: owner2.csrf},
    traceId: 'trace-cancel-dl', actor: owner2.accountId,
  }, {
    ...scope2, mappingId: mapping2.mappingId, itemIds: ids, requestId: 'dl-cancel-batch',
  }, {signal: ac.signal})

  assert.equal(res.state, 'CANCELLED')
  assert.equal(res.cancelled, true)
  assert.equal(res.items.length, 0, 'cancelled batch commits zero download receipts')
  assert.equal(cancelRunnerSim.copytoCalls.length, 1, 'second selected item must never be pulled after cancel')
  const afterDownloadsRows = store2.select('SELECT staging_id FROM exchange_downloads', [], 100)
  assert.deepEqual(afterDownloadsRows, beforeDownloadsRows, 'cancel must write zero rows to exchange_downloads')
  assert.equal(store2.select('SELECT count(*) AS n FROM continuity_snapshots', [], 10)[0].n, 0)
  assert.equal(countFilesDeep(join(dir2, 'exchange-staging', 't02-inbox')), 0, 'cancelled attempt staging files are cleaned')

  // Evidence: cancellation zero-write record (relative/table counts only).
  mkdirSync(T02_EVIDENCE_DIR, {recursive: true})
  writeFileSync(join(T02_EVIDENCE_DIR, 'cancel-zero-write.json'), JSON.stringify({
    scanCancelAndDownloadCancel: {
      downloadCancelled: res.cancelled,
      receiptsBefore: beforeDownloadsRows.length,
      receiptsAfter: afterDownloadsRows.length,
      stagingFilesAfterCleanup: countFilesDeep(join(dir2, 'exchange-staging', 't02-inbox')),
      businessSnapshotsAfter: store2.select('SELECT count(*) AS n FROM continuity_snapshots', [], 10)[0].n,
    },
  }, null, 2) + '\n')
})

test('poller throttles by clock, prevents overlap, stops cleanly and never runs unless explicitly started', async t => {
  let nowMs = 1000
  const timers = []
  const poller = createExchangePoller({
    minIntervalMs: 10000,
    now: () => nowMs,
    setTimer: (fn, ms) => { const h = {fn, ms, unref() {}}; timers.push(h); return h },
    clearTimer: () => {},
  })
  let runs = 0
  let releaseCurrent = null
  const runFn = async () => {
    runs++
    if (runs === 2) await new Promise(r => { releaseCurrent = r })
    return {ok: true, runs}
  }
  const st0 = poller.status('m1')
  assert.equal(st0.enabled, false, 'polling is off by default')
  poller.start('m1', runFn, 10000)
  assert.equal(poller.status('m1').enabled, true)

  const t1 = await poller.tick('m1')
  assert.equal(t1.ran, true)
  assert.equal(runs, 1)
  nowMs += 1000
  const t2 = await poller.tick('m1')
  assert.equal(t2.ran, false, 'tick inside throttle window is skipped')
  assert.equal(runs, 1)

  // Advance beyond interval: tick starts run 2 and keeps running; overlapping tick is skipped.
  nowMs += 10000
  const pendingTick = poller.tick('m1')
  while (!releaseCurrent) await new Promise(r => setTimeout(r, 5))
  const overlap = await poller.tick('m1')
  assert.equal(overlap.ran, false, 'poller never overlaps its own in-flight tick')
  assert.equal(runs, 2)
  releaseCurrent()
  await pendingTick

  poller.stop('m1')
  assert.equal(poller.status('m1').enabled, false)
  nowMs += 60000
  const afterStop = await poller.tick('m1')
  assert.equal(afterStop.ran, false)
  assert.equal(runs, 2)
  poller.stopAll()
})

test('HTTP poll start/stop/status lifecycle, manual and poll share single in-flight scan, manual not poll-throttled, access revocation stops polling', async t => {
  const dir = makeTemp(t, 't02-poll-integration-')
  const store = openStore(join(dir, 'data'))
  let nowMs = 100000
  let holdNextRootList = false
  let releaseList = null
  let enteredList = null
  const sim = makeInboxSim('drive:Inbox')
  sim.addFile('poll-a.txt', 'poll-a-content')
  const baseRunner = sim.runner
  const wrappedRunner = async (exe, argv, opts, ctx) => {
    if (holdNextRootList && argv[0] === 'lsjson' && !argv.includes('--stat')) {
      holdNextRootList = false
      enteredList?.()
      await new Promise(r => { releaseList = r })
    }
    return baseRunner(exe, argv, opts, ctx)
  }

  const exchange = {
    executable: process.platform==='win32'?'C:\\approved\\rclone.exe':'/opt/Host Approved/rclone', runner: wrappedRunner,
    roots: [{remoteKey: 'drive', rootKey: 'inbox', label: 'Inbox', target: 'drive:Inbox', mode: 'readwrite'}],
    stagingRoot: join(dir, 'exchange-staging'), limits: {maxBytes: 4096, maxEntries: 100, timeoutMs: 5000},
    pollMinIntervalMs: 10000, pollNow: () => nowMs,
  }
  const app = await launchHttpHost(t, {store, exchange})
  t.after(() => { try { app.host.exchangeInbox?.stopPolling?.() } catch {} })
  const owner = await loginClient(app.origin, 't02owner', true)
  const {scope} = await createProjectWithVersion(owner, 'T02 Poll Project')
  const mapping = await bindInboxPoll(owner, scope)

  const pollBody = { ...scope, mappingId: mapping.mappingId }
  const s0 = await owner.post('/api/v1/continuity/exchange/poll', {...pollBody, action: 'status'})
  assert.equal(s0.status, 200, s0.raw)
  assert.equal(s0.body.enabled, false, 'poll default off after bind with pollEnabled false')

  // Explicit start via HTTP.
  const start = await owner.post('/api/v1/continuity/exchange/poll', {...pollBody, action: 'start'})
  assert.equal(start.status, 200, start.raw)
  assert.equal(start.body.enabled, true)
  const inbox = app.host.exchangeInbox
  const key = inbox.pollingKey(scope, mapping.mappingId)

  const tick1 = await inbox.poller.tick(key)
  assert.equal(tick1.ran, true)
  assert.equal(tick1.result.trigger, 'poll')
  const lsAfterFirstPoll = sim.lsjsonCalls.length
  const tickThrottled = await inbox.poller.tick(key)
  assert.equal(tickThrottled.ran, false, 'second immediate poll tick is throttled')
  assert.equal(sim.lsjsonCalls.length, lsAfterFirstPoll, 'throttled poll performs zero remote lsjson calls')

  // Manual refresh at same clock instant is NOT throttled and uses same service scan implementation.
  const manual = await owner.post('/api/v1/continuity/exchange/scan', pollBody)
  assert.equal(manual.status, 200, manual.raw)
  assert.equal(manual.body.trigger, 'manual')

  // Concurrent manual scan and poll tick coalesce onto the SAME in-flight remote scan.
  const nonStatBefore = sim.lsjsonCalls.filter(c => !c.isStat).length
  let enteredP
  const enteredPromise = new Promise(r => { enteredP = r })
  enteredList = enteredP
  holdNextRootList = true
  const inboxCtx = {
    request: {method: 'POST', path: '/api/v1/continuity/exchange/scan', origin: app.origin, cookie: owner.cookie, csrf: owner.csrf},
    traceId: 'trace-sf', actor: owner.accountId,
  }
  const manualFlight = inbox.scan(inboxCtx, {...scope, mappingId: mapping.mappingId}, {signal: undefined})
  await enteredPromise
  nowMs += 10000 // ensure poll interval elapsed
  const pollTickFlight = inbox.poller.tick(key)
  releaseList()
  const [mRes, pRes] = await Promise.all([manualFlight, pollTickFlight])
  const pScan = pRes.result ?? pRes
  assert.ok(pScan && pScan.scanId, 'poll tick returns scan view: ' + JSON.stringify(pRes).slice(0, 200))
  assert.equal(mRes.scanId, pScan.scanId, 'manual and poll share a single scan snapshot')
  const nonStatDuring = sim.lsjsonCalls.filter(c => !c.isStat).length - nonStatBefore
  assert.equal(nonStatDuring, 2, 'coalesced scan performs only pre+post root lsjson (one scan, not two): ' + nonStatDuring)

  // Revoke project grant -> next poll tick fails authorization BEFORE remote I/O and poller disables itself.
  store.transact(store.snapshot().revision, tx => {
    tx.run('DELETE FROM grants WHERE project_id=? AND account_id=?', [scope.projectId, owner.accountId])
    return true
  })
  nowMs += 60000
  const lsBeforeRevoke = sim.lsjsonCalls.length
  const revokedTick = await inbox.poller.tick(key)
  assert.equal(revokedTick.ran === false || revokedTick.stopped === true || revokedTick.error, true, JSON.stringify(revokedTick))
  const stAfterRevoke = await owner.post('/api/v1/continuity/exchange/poll', {...pollBody, action: 'status'})
  assert.equal(stAfterRevoke.body.enabled, false, 'polling stops automatically when actor loses project authorization')
  assert.equal(sim.lsjsonCalls.length, lsBeforeRevoke, 'revoked actor poll must not call remote lsjson')
})

async function bindInboxPoll(client, scope) {
  const r = await client.post('/api/v1/continuity/exchange/bind', {
    ...scope, remoteKey: 'drive', rootKey: 'inbox', direction: 'inbox', pollEnabled: false,
    requestId: 'bind-poll-' + randomUUID(), revision: 0,
  })
  assert.equal(r.status, 200, r.raw)
  return r.body
}
