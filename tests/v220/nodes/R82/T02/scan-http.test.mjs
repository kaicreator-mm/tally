import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

import {EXCHANGE_ROUTE_PATHS} from '../../../../../apps/tally-host/src/continuity/exchange/routes.ts'
import {
  makeTemp, openStore, launchHttpHost, loginClient, createProjectWithVersion,
  makeInboxSim, sha256, T02_EVIDENCE_DIR,
} from './helpers.mjs'
import {mkdirSync, writeFileSync} from 'node:fs'

async function createSecondVersion(client, projectId, canonicalVersion = 'v2.2.1') {
  const list = await client.get('/api/v1/projects')
  const row = list.body.data.find(x => x.projectId === projectId)
  const r = await client.post('/api/v1/projects/' + encodeURIComponent(projectId) + '/versions', {
    schemaVersion: 1, action: 'createVersion', commandId: randomUUID(), expectedRevision: row.revision,
    scope: {kind: 'PROJECT', projectId, versionId: null}, payload: {canonicalVersion},
  })
  assert.equal(r.status, 202, r.raw)
  return r.body.evidenceRefs[0]
}

async function bindInbox(client, scope, extra = {}) {
  const r = await client.post('/api/v1/continuity/exchange/bind', {
    ...scope, remoteKey: 'drive', rootKey: 'inbox', direction: 'inbox', pollEnabled: false,
    requestId: 'bind-' + randomUUID().slice(0, 12), revision: 0, ...extra,
  })
  assert.equal(r.status, 200, r.raw)
  return r.body
}

function setupExchange(dir, sim, extra = {}) {
  return {
    executable: process.platform==='win32'?'C:\\approved\\rclone.exe':'/opt/Host Approved/rclone', runner: sim.runner,
    roots: [{remoteKey: 'drive', rootKey: 'inbox', label: 'Inbox root', target: 'drive:Inbox', mode: 'readwrite'}],
    stagingRoot: join(dir, 'exchange-staging'),
    limits: {maxBytes: 4096, maxEntries: 100, timeoutMs: 5000},
    pollMinIntervalMs: 10000,
    ...extra,
  }
}

function tableRowsIfExists(store, table, sql) {
  const has = store.select("SELECT name FROM sqlite_master WHERE type='table' AND name=?", [table], 1).length > 0
  return has ? store.select(sql, [], 10000) : []
}

function businessAndScanSnapshot(store) {
  return {
    snapshots: tableRowsIfExists(store, 'continuity_snapshots', 'SELECT scope_key, revision, body FROM continuity_snapshots ORDER BY scope_key, revision'),
    handoffs: tableRowsIfExists(store, 'continuity_handoffs', 'SELECT handoff_id, body FROM continuity_handoffs ORDER BY handoff_id'),
    commands: tableRowsIfExists(store, 'commands', 'SELECT command_id, digest FROM commands ORDER BY command_id'),
    inboxState: tableRowsIfExists(store, 'exchange_inbox_state', 'SELECT scope_key, committed_revision, watermark, committed_digest, body FROM exchange_inbox_state ORDER BY scope_key'),
    downloads: tableRowsIfExists(store, 'exchange_downloads', 'SELECT staging_id, body FROM exchange_downloads ORDER BY staging_id'),
  }
}

test('scan routes mount, empty inbox completes idempotently and never pulls bytes or changes tasks', async t => {
  const dir = makeTemp(t, 't02-empty-')
  const store = openStore(join(dir, 'data'))
  const sim = makeInboxSim()
  const exchange = setupExchange(dir, sim)
  const app = await launchHttpHost(t, {store, exchange})
  const owner = await loginClient(app.origin, 't02owner', true)
  const {scope} = await createProjectWithVersion(owner, 'T02 Empty Project')
  const mapping = await bindInbox(owner, scope)

  const mounted = app.host.routes.map(r => r.method + ' ' + r.path)
  for (const path of [
    'POST /api/v1/continuity/exchange/scan',
    'POST /api/v1/continuity/exchange/download',
    'POST /api/v1/continuity/exchange/poll',
  ]) {
    assert.ok(mounted.includes(path), 'missing mounted route ' + path)
    assert.ok(EXCHANGE_ROUTE_PATHS.includes(path))
  }

  const beforeSnap = businessAndScanSnapshot(store)
  const r1 = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: mapping.mappingId})
  assert.equal(r1.status, 200, r1.raw)
  assert.equal(r1.body.state, 'COMPLETED')
  assert.equal(r1.body.complete, true)
  assert.equal(r1.body.partial, false)
  assert.equal(r1.body.cursorAdvanced, true)
  assert.equal(r1.body.coverage.status, 'complete')
  assert.deepEqual(r1.body.items, [])
  assert.ok(typeof r1.body.watermark === 'string' && r1.body.watermark.length > 0)
  assert.equal(sim.copytoCalls.length, 0, 'scan must never pull file bytes')

  const r2 = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: mapping.mappingId})
  assert.equal(r2.status, 200)
  assert.equal(r2.body.state, 'COMPLETED')
  assert.equal(r2.body.watermark, r1.body.watermark, 'identical repeat scan must be idempotent with unchanged watermark')
  assert.equal(r2.body.cursorAdvanced, false, 'unchanged baseline repeat is a no-op, not a new watermark advance')
  assert.deepEqual(r2.body.items, [])
  assert.equal(sim.copytoCalls.length, 0)
  const afterSnap = businessAndScanSnapshot(store)
  assert.equal(afterSnap.snapshots.length, beforeSnap.snapshots.length)
  assert.equal(afterSnap.handoffs.length, beforeSnap.handoffs.length)
  assert.equal(afterSnap.commands.length, beforeSnap.commands.length, 'scan must not write commands/tasks')
  assert.equal(afterSnap.inboxState.length, 1, 'single baseline row per scope, not duplicates')

  // Unbound scope cannot scan.
  const unbound = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: 'exm-nonexistent'})
  assert.ok(unbound.status === 404 || unbound.status === 422, unbound.raw)
})

test('scan lists NEW/UPDATED/IMPORTED/PARTIAL, pages snapshot without re-fetching, persists watermark across restart', async t => {
  const dir = makeTemp(t, 't02-diff-page-')
  const dbDir = join(dir, 'data')
  let store = openStore(dbDir)
  const sim = makeInboxSim()
  sim.addFile('散件 A.txt', 'alpha-content')
  sim.addFile('散件 B.txt', 'beta-content')
  sim.addFile('no-hash.txt', 'gamma-content', {noSha: true})
  sim.addFile('pkg-half/manifest.json', '{}')
  sim.addFile('pkg-half/payload.txt', 'payload-half')
  sim.addFile('pkg-full/manifest.json', '{}')
  sim.addFile('pkg-full/payload.txt', 'payload-full')
  sim.addFile('pkg-full/READY.json', '{}')

  const importedShas = new Set()
  const exchange = setupExchange(dir, sim, {isItemImported: info => importedShas.has(info.sha256)})
  let app = await launchHttpHost(t, {store, exchange, closeStore: false})
  const owner = await loginClient(app.origin, 't02owner', true)
  const {scope} = await createProjectWithVersion(owner, 'T02 Diff Project')
  const mapping = await bindInbox(owner, scope)

  const first = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: mapping.mappingId, limit: 2})
  assert.equal(first.status, 200, first.raw)
  assert.equal(first.body.state, 'COMPLETED')
  assert.equal(first.body.total, 5, '3 loose files + 2 packages (partial package not decomposed into loose): ' + first.body.total)
  assert.equal(first.body.items.length, 2)
  assert.ok(first.body.nextCursor, 'first page must provide nextCursor')
  assert.ok(!first.raw.includes(dir), 'scan response must not contain local filesystem paths: ' + first.raw.slice(0, 300))

  const lsCountAfterScan = sim.lsjsonCalls.length
  const allItems = [...first.body.items]
  let nextCursor = first.body.nextCursor
  let pages = 1
  while (nextCursor) {
    const p = await owner.post('/api/v1/continuity/exchange/scan', {cursor: nextCursor, limit: 2})
    assert.equal(p.status, 200, p.raw)
    assert.equal(p.body.scanId, first.body.scanId, 'page cursor reads the same scan snapshot')
    allItems.push(...p.body.items)
    nextCursor = p.body.nextCursor
    pages++
    assert.ok(pages <= 10, 'cursor must terminate')
  }
  assert.equal(pages, 3)
  assert.equal(allItems.length, 5)
  assert.equal(new Set(allItems.map(i => i.itemKey)).size, 5, 'paged items have no duplicates')
  assert.equal(sim.lsjsonCalls.length, lsCountAfterScan, 'cursor paging must not issue new remote listing calls')

  const half = allItems.find(i => i.name === 'pkg-half')
  assert.ok(half)
  assert.equal(half.entryKind, 'package')
  assert.equal(half.status, 'PARTIAL')
  assert.equal(half.readyPresent, false)
  const noHash = allItems.find(i => i.name === 'no-hash.txt')
  assert.equal(noHash.sha256, null, 'missing backend hash must stay null, never fabricated')
  assert.ok(Array.isArray(noHash.limitations) && noHash.limitations.length > 0)

  // Update A and mark B content as imported via trusted Host port; partial package remains visible.
  sim.addFile('散件 A.txt', 'alpha-content-v2', {modTime: '2026-12-26T03:00:00Z'})
  importedShas.add(sha256(Buffer.from('beta-content')))
  const second = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: mapping.mappingId, limit: 50})
  assert.equal(second.status, 200)
  const itemA = second.body.items.find(i => i.name === '散件 A.txt')
  const itemB = second.body.items.find(i => i.name === '散件 B.txt')
  assert.equal(itemA?.status, 'UPDATED')
  assert.equal(itemB?.status, 'IMPORTED')
  assert.ok(second.body.items.some(i => i.name === 'pkg-half' && i.status === 'PARTIAL'))
  assert.ok(!second.body.items.some(i => i.name === '散件 B.txt' && i.status === 'NEW'))
  assert.equal(second.body.watermark !== first.body.watermark, true, 'new content complete scan advances watermark')
  const committedWm = second.body.watermark
  const committedRev = second.body.committedRevision

  mkdirSync(T02_EVIDENCE_DIR, {recursive: true})
  writeFileSync(join(T02_EVIDENCE_DIR, 'scan-diffs.json'), JSON.stringify({
    layer: 'fake-runner-over-real-Store-HTTP',
    firstSummary: {total: first.body.total, counts: first.body.counts, watermark: first.body.watermark},
    secondSummary: {counts: second.body.counts, watermark: second.body.watermark, statuses: second.body.items.map(i => ({name: i.name, status: i.status}))},
    pagedNoDuplicates: new Set(allItems.map(i => i.itemKey)).size === 5 && sim.lsjsonCalls.length === lsCountAfterScan,
  }, null, 2) + '\n')

  // Repeat identical complete scan is a no-op on watermark.
  const repeat = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: mapping.mappingId, limit: 50})
  assert.equal(repeat.body.watermark, committedWm)
  assert.equal(repeat.body.committedRevision, committedRev)
  assert.equal(repeat.body.cursorAdvanced, false)

  // Cold restart Store and Host: committed watermark/baseline survive; old in-memory page cursor expires cleanly.
  await app.close()
  store.close()
  store = openStore(dbDir, 'open')
  app = await launchHttpHost(t, {store, exchange, closeStore: true})
  const owner2 = await loginClient(app.origin, 't02owner', false)
  const afterRestart = await owner2.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: mapping.mappingId, limit: 50})
  assert.equal(afterRestart.status, 200, afterRestart.raw)
  assert.equal(afterRestart.body.watermark, committedWm, 'watermark survives Store/Host restart')
  assert.equal(afterRestart.body.counts.new, 0, 'items from committed baseline are not re-reported as NEW after restart')
  const oldCursor = await owner2.post('/api/v1/continuity/exchange/scan', {cursor: first.body.nextCursor})
  assert.ok(oldCursor.status === 409 || oldCursor.status === 422, oldCursor.raw)
  assert.ok(oldCursor.body?.error?.next)
})

test('missing page, offline, source-change and oversize show partial results without advancing watermark; retry has no duplicates', async t => {
  const dir = makeTemp(t, 't02-partial-retry-')
  const store = openStore(join(dir, 'data'))
  mkdirSync(T02_EVIDENCE_DIR, {recursive: true})

  let networkOff = false
  let mutateDuringScan = false
  let missingPageOn = false
  const baseSim = makeInboxSim('drive:Inbox', {
    failRule: target => {
      if (networkOff) return 'network'
      if (target === 'drive:Inbox/dirB' && missingPageOn) return 'network'
      return null
    },
    onEvent: ev => {
      if (ev.type === 'lsjson' && ev.rel === 'dirA' && mutateDuringScan) {
        baseSim.addFile('root-a.txt', 'changed-while-scanning', {modTime: '2026-12-26T06:00:00Z'})
        mutateDuringScan = false
      }
    },
  })
  baseSim.addFile('root-a.txt', 'root-a-content')
  baseSim.addFile('dirA/a1.txt', 'dir-a-a1')
  baseSim.addFile('dirA/a2.txt', 'dir-a-a2')
  baseSim.addFile('dirB/b1.txt', 'dir-b-b1')
  const sim = baseSim
  const ex = setupExchange(dir, sim)
  const app = await launchHttpHost(t, {store, exchange: ex})
  const owner = await loginClient(app.origin, 't02owner', true)
  const {scope} = await createProjectWithVersion(owner, 'T02 Partial Project')
  const mapping = await bindInbox(owner, scope)

  const clean1 = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: mapping.mappingId, limit: 50})
  assert.equal(clean1.status, 200)
  assert.equal(clean1.body.state, 'COMPLETED')
  const priorWm = clean1.body.watermark
  const priorStateRows = tableRowsIfExists(store, 'exchange_inbox_state', 'SELECT scope_key, committed_revision, watermark, committed_digest, body FROM exchange_inbox_state')
  const priorBusiness = businessAndScanSnapshot(store)

  // 1. Missing second directory page: partial results visible, watermark/baseline untouched.
  missingPageOn = true
  const partial = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: mapping.mappingId, limit: 50})
  assert.equal(partial.status, 200, partial.raw)
  assert.equal(partial.body.state, 'PARTIAL')
  assert.equal(partial.body.partial, true)
  assert.equal(partial.body.cursorAdvanced, false)
  assert.equal(partial.body.watermark, priorWm)
  assert.equal(partial.body.coverage.status, 'partial')
  assert.ok(partial.body.coverage.gaps.length > 0)
  assert.ok(partial.body.items.some(i => i.relativePath === 'dirA/a1.txt'), 'partial results already read remain visible: ' + partial.raw.slice(0, 500))
  assert.ok(partial.body.next && partial.body.next.length > 0)
  assert.deepEqual(tableRowsIfExists(store, 'exchange_inbox_state', 'SELECT scope_key, committed_revision, watermark, committed_digest, body FROM exchange_inbox_state'), priorStateRows)
  assert.deepEqual(businessAndScanSnapshot(store).snapshots, priorBusiness.snapshots)
  missingPageOn = false
  // A real external change arrives while the remote listing was failing; complete retry commits it once.
  baseSim.addFile('dirB/b2-after-recovery.txt', 'new-file-after-recovery')

  // Retry after recovery completes cleanly without duplicate items; subsequent repeat has zero NEW.
  const retried = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: mapping.mappingId, limit: 50})
  assert.equal(retried.status, 200)
  assert.equal(retried.body.state, 'COMPLETED')
  assert.equal(retried.body.coverage.status, 'complete')
  assert.equal(retried.body.cursorAdvanced, true)
  assert.equal(new Set(retried.body.items.map(i => i.itemKey)).size, retried.body.items.length)
  const afterRetryRepeat = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: mapping.mappingId, limit: 50})
  assert.equal(afterRetryRepeat.body.counts.new, 0)
  assert.equal(afterRetryRepeat.body.watermark, retried.body.watermark)
  assert.equal(tableRowsIfExists(store, 'exchange_inbox_state', 'SELECT scope_key FROM exchange_inbox_state').length, 1)

  writeFileSync(join(T02_EVIDENCE_DIR, 'retry-no-duplicates.json'), JSON.stringify({
    partialRun: {state: partial.body.state, coverageStatus: partial.body.coverage.status, gaps: partial.body.coverage.gaps, partialItemsVisible: partial.body.items.length, cursorAdvanced: partial.body.cursorAdvanced, watermarkUnchanged: partial.body.watermark === priorWm},
    retryRun: {state: retried.body.state, uniqueItems: new Set(retried.body.items.map(i => i.itemKey)).size, totalItems: retried.body.items.length, cursorAdvanced: retried.body.cursorAdvanced},
    repeatAfterRetry: {counts: afterRetryRepeat.body.counts, watermarkUnchanged: afterRetryRepeat.body.watermark === retried.body.watermark, committedBaselineRowCount: 1},
  }, null, 2) + '\n')

  // 2. Offline first page -> partial view offline:true, watermark unchanged, retry recovers.
  networkOff = true
  const off = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: mapping.mappingId})
  assert.equal(off.status, 200, off.raw)
  assert.equal(off.body.state, 'PARTIAL')
  assert.equal(off.body.offline, true)
  assert.equal(off.body.cursorAdvanced, false)
  assert.equal(off.body.watermark, retried.body.watermark)
  networkOff = false
  const recovered = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: mapping.mappingId})
  assert.equal(recovered.body.state, 'COMPLETED')
  assert.equal(recovered.body.watermark, retried.body.watermark, 'offline failure and clean unchanged retry must not create duplicate baseline')

  // 3. Change during scan -> source-changed partial, no advance; retry completes.
  mutateDuringScan = true
  const changed = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: mapping.mappingId})
  assert.equal(changed.status, 200, changed.raw)
  assert.equal(changed.body.state, 'PARTIAL')
  assert.equal(changed.body.cursorAdvanced, false)
  assert.match(changed.body.reason + ' ' + changed.body.coverage.gaps.join(' '), /SOURCE_CHANGED|CHANGED/)
  const afterChange = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: mapping.mappingId})
  assert.equal(afterChange.body.state, 'COMPLETED')

  // 4. Over-limit item metadata is listed, never pulled, blocks watermark advance, and explicit download fails LIMIT.
  sim.addFile('huge.bin', Buffer.alloc(9000, 9))
  const bigScan = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: mapping.mappingId, limit: 50})
  const hugeItem = bigScan.body.items.find(i => i.name === 'huge.bin')
  assert.ok(hugeItem, 'oversize item metadata must be listed: ' + bigScan.raw)
  assert.equal(hugeItem.limitExceeded, true)
  assert.equal(hugeItem.downloadable, false)
  assert.equal(bigScan.body.cursorAdvanced, false)
  assert.equal(bigScan.body.watermark, afterChange.body.watermark)
  const beforeCopy = sim.copytoCalls.length
  const dlBig = await owner.post('/api/v1/continuity/exchange/download', {
    ...scope, mappingId: mapping.mappingId, itemIds: [hugeItem.itemKey], requestId: 'dl-big-1',
  })
  assert.equal(dlBig.status, 422, dlBig.raw)
  assert.equal(dlBig.body.error.code, 'LIMIT')
  assert.ok(dlBig.body.error.next)
  assert.equal(sim.copytoCalls.length, beforeCopy, 'oversize item must not be pulled')
})

test('duplicate remote name conflict does not advance watermark; version switch isolation and cancel zero business writes', async t => {
  const dir = makeTemp(t, 't02-conflict-ver-cancel-')
  const store = openStore(join(dir, 'data'))
  const sim = makeInboxSim('drive:Inbox', {
    extraRaw: target => {
      if (sim.injectDup && target === 'drive:Inbox') {
        return [{ID: 'dup-other-id', IsDir: false, Name: '同名.txt', Path: '同名.txt', Size: 3, ModTime: '2026-12-26T08:00:00Z', Hashes: {sha256: sha256(Buffer.from('bbb'))}}]
      }
      return []
    },
  })
  sim.injectDup = false
  sim.addFile('同名.txt', 'aaa', {id: 'dup-first-id'})
  sim.addFile('stable.txt', 'stable')

  const exchange = setupExchange(dir, sim)
  const app = await launchHttpHost(t, {store, exchange, closeStore: false})
  const owner = await loginClient(app.origin, 't02owner', true)
  const p1 = await createProjectWithVersion(owner, 'T02 Version One')
  const v2 = await createSecondVersion(owner, p1.scope.projectId, 'v2.2.1')
  const scopeV1 = p1.scope
  const scopeV2 = {...p1.scope, versionId: v2}
  const m1 = await bindInbox(owner, scopeV1)

  // Duplicate remote name with different ID on inbox -> conflict/partial view without advancing watermark.
  sim.injectDup = true
  const dupScan = await owner.post('/api/v1/continuity/exchange/scan', {...scopeV1, mappingId: m1.mappingId})
  assert.equal(dupScan.status, 200, dupScan.raw)
  assert.equal(dupScan.body.cursorAdvanced, false)
  assert.equal(dupScan.body.watermark, null)
  assert.ok(dupScan.body.coverage.status === 'partial' || dupScan.body.counts.conflict > 0)
  sim.injectDup = false
  const cleanScan = await owner.post('/api/v1/continuity/exchange/scan', {...scopeV1, mappingId: m1.mappingId})
  assert.equal(cleanScan.body.state, 'COMPLETED')
  assert.equal(cleanScan.body.cursorAdvanced, true)
  const v1Watermark = cleanScan.body.watermark

  // Wrong version scope with V1 mappingId is rejected without touching V1 watermark.
  const wrongVer = await owner.post('/api/v1/continuity/exchange/scan', {...scopeV2, mappingId: m1.mappingId})
  assert.ok(wrongVer.status >= 400 && wrongVer.status < 500, wrongVer.raw)
  assert.ok(wrongVer.body?.error?.next || wrongVer.body?.error?.actions?.length)

  // V2 bound mapping has its own independent baseline/watermark.
  const m2 = await bindInbox(owner, scopeV2)
  const scanV2 = await owner.post('/api/v1/continuity/exchange/scan', {...scopeV2, mappingId: m2.mappingId})
  assert.equal(scanV2.status, 200, scanV2.raw)
  assert.equal(scanV2.body.committedRevision, 1, 'V2 baseline starts at its own revision 1')
  const v1After = await owner.post('/api/v1/continuity/exchange/scan', {...scopeV1, mappingId: m1.mappingId})
  assert.equal(v1After.body.watermark, v1Watermark)

  // Cancel mid-scan: zero Store writes to business tables, committed baseline and download receipts.
  sim.addDir('sub-x')
  sim.addFile('sub-x/x1.txt', 'x-one')
  sim.addFile('sub-x/x2.txt', 'x-two')
  const beforeCancel = businessAndScanSnapshot(store)
  const lsBeforeCancel = sim.lsjsonCalls.length

  const ac = new AbortController()
  exchange.onScanEvent = ev => {
    if (ev.type === 'directory-listed' && ev.rel === 'sub-x') ac.abort()
  }
  const inbox = app.host.exchangeInbox
  assert.ok(inbox, 'registerRoutes must expose exchangeInbox runtime for Host lifecycle/tests')
  const run = await inbox.scan({
    request: {method: 'POST', path: '/api/v1/continuity/exchange/scan', origin: app.origin, cookie: owner.cookie, csrf: owner.csrf},
    traceId: 'trace-t02-cancel', actor: owner.accountId,
  }, {...scopeV1, mappingId: m1.mappingId}, {signal: ac.signal})
  assert.equal(run.state, 'CANCELLED')
  assert.equal(run.cancelled, true)
  assert.equal(run.cursorAdvanced, false)
  assert.equal(run.watermark, v1Watermark)
  assert.deepEqual(businessAndScanSnapshot(store), beforeCancel, 'cancelled scan must not write Store business, baseline or staging receipts')

  // Pre-aborted signal does zero remote listing calls and zero Store writes.
  sim.lsjsonCalls.length = 0
  const ac2 = new AbortController()
  ac2.abort()
  const preCancel = await inbox.scan({
    request: {method: 'POST', path: '/api/v1/continuity/exchange/scan', origin: app.origin, cookie: owner.cookie, csrf: owner.csrf},
    traceId: 'trace-t02-precancel', actor: owner.accountId,
  }, {...scopeV1, mappingId: m1.mappingId}, {signal: ac2.signal})
  assert.equal(preCancel.state, 'CANCELLED')
  assert.equal(sim.lsjsonCalls.length, 0, 'pre-cancelled scan performs zero lsjson calls')
  assert.deepEqual(businessAndScanSnapshot(store), beforeCancel)
  assert.ok(lsBeforeCancel >= 0)
})

test('listing truncated by Host maxEntries is honestly partial coverage, visible partial items and no watermark advance', async t => {
  const dir = makeTemp(t, 't02-truncated-list-')
  const store = openStore(join(dir, 'data'))
  const sim = makeInboxSim()
  for (let i = 1; i <= 5; i++) sim.addFile('f' + i + '.txt', 'content-' + i)
  const ex = setupExchange(dir, sim, {limits: {maxBytes: 4096, maxEntries: 2, timeoutMs: 5000}})
  const app = await launchHttpHost(t, {store, exchange: ex})
  const owner = await loginClient(app.origin, 't02trunc', true)
  const {scope} = await createProjectWithVersion(owner, 'T02 Truncated Listing')
  const mapping = await bindInbox(owner, scope)

  const r = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: mapping.mappingId, limit: 50})
  assert.equal(r.status, 200, r.raw)
  assert.equal(r.body.state, 'PARTIAL')
  assert.equal(r.body.complete, false)
  assert.equal(r.body.partial, true)
  assert.equal(r.body.cursorAdvanced, false)
  assert.equal(r.body.coverage.status, 'partial')
  assert.equal(r.body.coverage.truncated, true)
  assert.ok(r.body.coverage.gaps.some(g => /TRUNCATED/.test(g)))
  assert.ok(r.body.items.length >= 1 && r.body.items.length <= 2, 'partial truncated items visible within Host entry cap')
  assert.equal(r.body.watermark, null)
  assert.equal(tableRowsIfExists(store, 'exchange_inbox_state', 'SELECT scope_key FROM exchange_inbox_state').length, 0, 'no committed baseline row on truncated read')
})
