import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

import {createExchangeInboxStore} from '../../../../../apps/tally-host/src/storage/exchange-inbox.ts'
import {
  makeTemp, openStore, launchHttpHost, loginClient, createProjectWithVersion,
  makeInboxSim, sha256, countFilesDeep,
} from './helpers.mjs'

const stateRows = store => store.select('SELECT scope_key, committed_revision, watermark, committed_digest, body FROM exchange_inbox_state ORDER BY scope_key', [], 100)
const downloadRows = store => store.select('SELECT staging_id FROM exchange_downloads', [], 100)

async function setupHost(t, dir, store, sim, limits = {maxBytes: 4096, maxEntries: 100, timeoutMs: 5000}) {
  const exchange = {
    executable: process.platform==='win32'?'C:\\approved\\rclone.exe':'/opt/Host Approved/rclone', runner: sim.runner,
    roots: [{remoteKey: 'drive', rootKey: 'inbox', label: 'Inbox', target: 'drive:Inbox', mode: 'readwrite'}],
    stagingRoot: join(dir, 'exchange-staging'),
    limits, pollMinIntervalMs: 60000,
  }
  const app = await launchHttpHost(t, {store, exchange})
  t.after(() => { try { app.host.exchangeInbox?.stopPolling?.() } catch {} })
  const owner = await loginClient(app.origin, 't02review', true)
  const {scope} = await createProjectWithVersion(owner, 'T02 Review Project')
  const b = await owner.post('/api/v1/continuity/exchange/bind', {
    ...scope, remoteKey: 'drive', rootKey: 'inbox', direction: 'inbox', pollEnabled: false,
    requestId: 'bind-' + randomUUID(), revision: 0,
  })
  assert.equal(b.status, 200, b.raw)
  return {exchange, app, owner, scope, mapping: b.body}
}

test('review 1: nested child file mutation after its directory was listed blocks watermark until stable retry', async t => {
  const dir = makeTemp(t, 't02-review-nested-')
  const store = openStore(join(dir, 'data'))
  const sim = makeInboxSim()
  sim.addFile('dirA/nested-a.txt', 'original-nested-content')
  sim.addFile('dirB/other.txt', 'other-content')

  const {app, owner, scope, mapping, exchange} = await setupHost(t, dir, store, sim)
  const clean1 = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: mapping.mappingId})
  assert.equal(clean1.status, 200)
  assert.equal(clean1.body.state, 'COMPLETED')
  const wm1 = clean1.body.watermark
  const beforeRows = stateRows(store)

  let mutated = false
  exchange.onScanEvent = ev => {
    // dirA was already listed (old nested bytes captured). Mutate nested file inside dirA AFTER dirA list;
    // root immediate entries (names/types of dirs/files at root) do NOT change.
    if (ev.type === 'directory-listed' && ev.rel === 'dirA' && !mutated) {
      mutated = true
      sim.addFile('dirA/nested-a.txt', 'mutated-nested-content-during-scan', {modTime: '2026-12-26T09:00:00Z'})
    }
  }

  const during = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: mapping.mappingId})
  assert.equal(during.status, 200, during.raw)
  assert.equal(mutated, true, 'hook must have run on dirA')
  assert.equal(during.body.state, 'PARTIAL', 'nested change after dirA listing must force PARTIAL, got ' + during.raw)
  assert.equal(during.body.cursorAdvanced, false)
  assert.equal(during.body.watermark, wm1, 'watermark must not advance on nested inconsistency')
  assert.equal(during.body.coverage.status, 'partial')
  assert.match(during.body.reason + ' ' + during.body.coverage.gaps.join(' '), /SOURCE_CHANGED|CHANGED/)
  assert.deepEqual(stateRows(store), beforeRows, 'committed baseline/watermark rows unchanged on nested inconsistency')

  // Cursor paging on the partial run still reads snapshot without extra remote listing.
  const lsBeforePage = sim.lsjsonCalls.length
  if (during.body.nextCursor) {
    const p = await owner.post('/api/v1/continuity/exchange/scan', {cursor: during.body.nextCursor})
    assert.equal(p.status, 200)
    assert.equal(sim.lsjsonCalls.length, lsBeforePage, 'page cursor must not trigger remote listing')
  }

  // Remote stable now -> retry performs complete recheck and advances once with UPDATED nested file.
  exchange.onScanEvent = null
  const retry = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: mapping.mappingId})
  assert.equal(retry.status, 200, retry.raw)
  assert.equal(retry.body.state, 'COMPLETED')
  assert.equal(retry.body.cursorAdvanced, true)
  assert.ok(retry.body.watermark !== wm1, 'stable changed nested content advances watermark once after retry')
  const updatedItem = retry.body.items.find(i => i.relativePath === 'dirA/nested-a.txt')
  assert.ok(updatedItem && updatedItem.status === 'UPDATED', 'mutated nested file reported UPDATED: ' + retry.raw)
  const repeat = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: mapping.mappingId})
  assert.equal(repeat.body.watermark, retry.body.watermark)
  assert.equal(repeat.body.counts.new, 0)
})

test('review 2a: package members each under maxBytes but sum above maxBytes refused pre-pull with zero copyto and zero Store writes', async t => {
  const dir = makeTemp(t, 't02-review-sum-preflight-')
  const store = openStore(join(dir, 'data'))
  const sim = makeInboxSim()
  const contents = [Buffer.alloc(40, 1), Buffer.alloc(40, 2), Buffer.alloc(40, 3)]
  contents.forEach((buf, i) => sim.addFile(`pkg-sum/m${i + 1}.bin`, buf))
  const {owner, scope, mapping} = await setupHost(t, dir, store, sim, {maxBytes: 100, maxEntries: 100, timeoutMs: 5000})
  const scopeKey = JSON.stringify([mapping.mappingId, String(scope.projectId), String(scope.versionId), String(scope.repoId), scope.ref])

  // Seed package candidate with package-level size 50 (< maxBytes) so pre-pull package total preflight itself is tested;
  // individual members are each 40 (<100) but sum is 120 (>100).
  const memberFiles = contents.map((buf, i) => ({
    relativePath: `pkg-sum/m${i + 1}.bin`, name: `m${i + 1}.bin`, size: 40, sha256: sha256(buf), modTime: '2026-12-26T01:00:00Z',
  }))
  const pkgItem = {
    itemKey: 'itm_pkgsum_preflight_1', sourceId: null, weakIdentity: true, name: 'pkg-sum', relativePath: 'pkg-sum',
    entryKind: 'package', size: 50, modTime: '2026-12-26T01:00:00Z', sha256: null, revision: 'rev-pkg-sum',
    status: 'NEW', limitExceeded: false, downloadable: true, conflictReason: null, reason: 'FIRST_SEEN', limitations: [], memberFiles,
  }
  const inboxStore = createExchangeInboxStore(store)
  inboxStore.commitCompleteScan({
    scopeKey, mappingId: mapping.mappingId, projectId: scope.projectId, versionId: scope.versionId,
    expectedCommittedRevision: 0, watermark: 'wm-seed-1', committedDigest: 'seed-digest', items: [pkgItem], nowIso: new Date().toISOString(),
  })

  assert.ok(memberFiles.every(m => m.size < 100) && memberFiles.reduce((s, m) => s + m.size, 0) > 100, 'fixture members each < maxBytes, sum > maxBytes')
  const beforeCopy = sim.copytoCalls.length
  const beforeState = stateRows(store)
  const r = await owner.post('/api/v1/continuity/exchange/download', {
    ...scope, mappingId: mapping.mappingId, itemIds: [pkgItem.itemKey], requestId: 'dl-pkg-sum-preflight',
  })
  assert.equal(r.status, 422, 'package sum > maxBytes must fail preflight with 422 LIMIT, got ' + r.raw)
  assert.equal(r.body.error.code, 'LIMIT')
  assert.ok(r.body.error.next)
  assert.equal(sim.copytoCalls.length, beforeCopy, 'preflight rejection before any pull must have ZERO copyto calls')
  assert.deepEqual(downloadRows(store), [], 'preflight rejection must write ZERO download receipt rows')
  assert.deepEqual(stateRows(store), beforeState, 'preflight rejection must not mutate scan baseline')
  assert.equal(countFilesDeep(join(dir, 'exchange-staging')), 0, 'preflight rejection leaves ZERO local staged/temp files')
})

test('review 2b: actual downloaded byte sum above maxBytes (underreported listing sizes) fails LIMIT and rolls back Store/files', async t => {
  const dir = makeTemp(t, 't02-review-sum-actual-')
  const store = openStore(join(dir, 'data'))
  const sim = makeInboxSim()
  const contents = [Buffer.alloc(80, 4), Buffer.alloc(80, 5), Buffer.alloc(80, 6)]
  contents.forEach((buf, i) => sim.addFile(`pkg-under/m${i + 1}.bin`, buf))
  const {owner, scope, mapping} = await setupHost(t, dir, store, sim, {maxBytes: 100, maxEntries: 100, timeoutMs: 5000})
  const scopeKey = JSON.stringify([mapping.mappingId, String(scope.projectId), String(scope.versionId), String(scope.repoId), scope.ref])

  // Metadata sizes underreported as 10 each (total 30 <= 100 passes preflight); real pulled bytes 80 each (80 < 100 individual).
  const memberFiles = contents.map((buf, i) => ({
    relativePath: `pkg-under/m${i + 1}.bin`, name: `m${i + 1}.bin`, size: 10, sha256: sha256(buf), modTime: '2026-12-26T01:00:00Z',
  }))
  const pkgItem = {
    itemKey: 'itm_pkgunder_actual_1', sourceId: null, weakIdentity: true, name: 'pkg-under', relativePath: 'pkg-under',
    entryKind: 'package', size: 20, modTime: '2026-12-26T01:00:00Z', sha256: null, revision: 'rev-pkg-under',
    status: 'NEW', limitExceeded: false, downloadable: true, conflictReason: null, reason: 'FIRST_SEEN', limitations: [], memberFiles,
  }
  createExchangeInboxStore(store).commitCompleteScan({
    scopeKey, mappingId: mapping.mappingId, projectId: scope.projectId, versionId: scope.versionId,
    expectedCommittedRevision: 0, watermark: 'wm-seed-2', committedDigest: 'seed-digest-2', items: [pkgItem], nowIso: new Date().toISOString(),
  })

  const r = await owner.post('/api/v1/continuity/exchange/download', {
    ...scope, mappingId: mapping.mappingId, itemIds: [pkgItem.itemKey], requestId: 'dl-pkg-under-actual',
  })
  assert.equal(r.status, 422, 'actual cumulative downloaded bytes > maxBytes must fail LIMIT, got ' + r.raw)
  assert.equal(r.body.error.code, 'LIMIT')
  assert.deepEqual(downloadRows(store), [], 'failed batch must roll back / write zero download rows')
  assert.equal(countFilesDeep(join(dir, 'exchange-staging')), 0, 'failed batch must clean all staged and adapter temp files')
})
