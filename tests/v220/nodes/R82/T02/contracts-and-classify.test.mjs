import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'

import {
  EXCHANGE_INBOX_STATUSES,
  parseExchangeScanRequest,
  parseExchangeDownloadRequest,
  parseExchangePollRequest,
} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  classifyInboxCandidates,
  inboxItemKey,
  toInboxItemView,
} from '../../../../../apps/tally-host/src/continuity/exchange/inbox-diff.ts'

const sha = s => createHash('sha256').update(String(s)).digest('hex')
const scope = {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main'}

test('T02 contracts accept bounded logical scan/download/poll requests and reject paths, poll bypass and bulk flags', () => {
  assert.deepEqual([...EXCHANGE_INBOX_STATUSES], ['NEW', 'UPDATED', 'IMPORTED', 'CONFLICT', 'PARTIAL'])

  const scanOk = parseExchangeScanRequest({...scope, mappingId: 'exm-1'})
  assert.equal(scanOk.ok, true, JSON.stringify(scanOk))
  assert.equal(scanOk.value.limit, 50)
  assert.equal(parseExchangeScanRequest({...scope, remoteKey: 'drive', rootKey: 'inbox', cursor: 'abc', limit: 5}).ok, true)
  for (const bad of [
    {...scope, mappingId: 'exm-1', path: '/abs'}, {...scope, mappingId: 'exm-1', relativePath: '../x'},
    {...scope, mappingId: 'exm-1', localPath: 'C:\\x'}, {...scope, mappingId: 'exm-1', command: 'rclone ls'},
    {...scope, mappingId: 'exm-1', flags: ['--fast-list']}, {...scope, mappingId: 'exm-1', trigger: 'poll'},
    {...scope, mappingId: 'exm-1', imported: true}, {...scope, mappingId: 'exm-1', status: 'IMPORTED'},
    {...scope, mappingId: 'exm-1', actor: 'spoof'}, {...scope, mappingId: 'exm-1', verifier: 'v'},
    {...scope, mappingId: 'exm-1', limit: 0}, {...scope, mappingId: 'exm-1', limit: 999},
    {...scope, mappingId: 'exm-1', cursor: ''},
  ]) assert.equal(parseExchangeScanRequest(bad).ok, false, JSON.stringify(bad))
  assert.equal(parseExchangeScanRequest({...scope}).ok, false, 'scan requires mappingId or remoteKey/rootKey')

  const dlOk = parseExchangeDownloadRequest({...scope, mappingId: 'exm-1', itemIds: ['itm_abcdef0123456789'], requestId: 'req-dl-1'})
  assert.equal(dlOk.ok, true, JSON.stringify(dlOk))
  for (const bad of [
    {...scope, mappingId: 'exm-1', itemIds: [], requestId: 'r'},
    {...scope, mappingId: 'exm-1', itemIds: ['*'], requestId: 'r'},
    {...scope, mappingId: 'exm-1', itemIds: ['all'], requestId: 'r'},
    {...scope, mappingId: 'exm-1', itemIds: ['a', 'a'], requestId: 'r'},
    {...scope, mappingId: 'exm-1', itemIds: Array.from({length: 21}, (_, i) => 'itm_' + i), requestId: 'r'},
    {...scope, mappingId: 'exm-1', requestId: 'r'},
    {...scope, mappingId: 'exm-1', itemIds: ['itm_a'], requestId: ''},
    {...scope, mappingId: 'exm-1', itemIds: ['itm_a'], requestId: 'r', exportFormat: 'exe'},
    {...scope, mappingId: 'exm-1', itemIds: ['itm_a'], requestId: 'r', paths: ['/a']},
    {...scope, mappingId: 'exm-1', itemIds: ['itm_a'], requestId: 'r', path: '/a'},
    {...scope, mappingId: 'exm-1', itemIds: ['itm_a'], requestId: 'r', approved: true},
    {...scope, mappingId: 'exm-1', itemIds: ['itm_a'], requestId: 'r', status: 'IMPORTED'},
  ]) assert.equal(parseExchangeDownloadRequest(bad).ok, false, JSON.stringify(bad))

  const pollOk = parseExchangePollRequest({...scope, mappingId: 'exm-1', action: 'start'})
  assert.equal(pollOk.ok, true)
  for (const bad of [
    {...scope, mappingId: 'exm-1', action: 'run-now'}, {...scope, mappingId: 'exm-1', action: 'start', minIntervalMs: 1},
    {...scope, mappingId: 'exm-1', action: 'start', intervalMs: 1}, {...scope, mappingId: 'exm-1', action: 'start', command: 'x'},
  ]) assert.equal(parseExchangePollRequest(bad).ok, false, JSON.stringify(bad))
})

function candidate(rel, text, extra = {}) {
  const sourceId = extra.sourceId === undefined ? 'src-' + rel : extra.sourceId
  const itemKey = inboxItemKey(sourceId, rel)
  return {
    itemKey, sourceId, weakIdentity: sourceId === null, name: rel.slice(rel.lastIndexOf('/') + 1), relativePath: rel,
    entryKind: 'loose', size: text === null ? 3 : Buffer.byteLength(text), modTime: '2026-12-26T01:00:00Z',
    sha256: text === null ? null : sha(text), readyPresent: undefined, manifestPresent: undefined,
    ...extra,
  }
}

test('pure inbox classifier yields NEW/UPDATED/IMPORTED/CONFLICT/PARTIAL honestly and collapses unchanged repeat deltas', () => {
  const looseA = candidate('散件 A.txt', 'alpha')
  const pkgPartial = candidate('pkg-half', '', {
    entryKind: 'package', name: 'pkg-half', size: 10, readyPresent: false, manifestPresent: true,
    memberFiles: [{relativePath: 'pkg-half/payload.txt', name: 'payload.txt', size: 10, sha256: sha('payload'), modTime: '2026-12-26T01:00:00Z'}],
  })
  const pkgReady = candidate('pkg-full', '', {
    entryKind: 'package', name: 'pkg-full', size: 8, readyPresent: true, manifestPresent: true,
  })

  const r1 = classifyInboxCandidates({candidates: [looseA, pkgPartial, pkgReady], baseline: [], importedItemKeys: []})
  assert.equal(r1.items.find(i => i.itemKey === looseA.itemKey).status, 'NEW')
  const half1 = r1.items.find(i => i.itemKey === pkgPartial.itemKey)
  assert.equal(half1.status, 'PARTIAL')
  assert.equal(half1.entryKind, 'package')
  assert.equal(half1.readyPresent, false)
  assert.match(String(half1.reason) + String(half1.conflictReason ?? ''), /READY/)
  assert.ok(!r1.items.some(i => i.relativePath.startsWith('pkg-half/')), 'partial package members must not be emitted as loose items')
  assert.equal(r1.items.find(i => i.itemKey === pkgReady.itemKey).status, 'NEW')
  assert.equal(r1.counts.new, 2)
  assert.equal(r1.counts.partial, 1)

  // Repeat identical scan: unchanged loose/complete package are not re-listed as NEW; incomplete package stays visible.
  const r2 = classifyInboxCandidates({candidates: [looseA, pkgPartial, pkgReady], baseline: r1.baseline, importedItemKeys: []})
  assert.equal(r2.counts.new, 0)
  assert.equal(r2.counts.unchanged, 2)
  assert.ok(r2.items.some(i => i.itemKey === pkgPartial.itemKey && i.status === 'PARTIAL'))
  assert.ok(!r2.items.some(i => i.itemKey === looseA.itemKey))

  // Update and imported classification.
  const looseA2 = candidate('散件 A.txt', 'alpha-v2', {modTime: '2026-12-26T02:00:00Z'})
  const r3 = classifyInboxCandidates({candidates: [looseA2, pkgReady], baseline: r1.baseline, importedItemKeys: [pkgReady.itemKey]})
  assert.equal(r3.items.find(i => i.itemKey === looseA.itemKey).status, 'UPDATED')
  assert.equal(r3.items.find(i => i.itemKey === pkgReady.itemKey).status, 'IMPORTED')

  // Wire view projection never leaks server-side member descriptors or local fields.
  const view = toInboxItemView(r3.items.find(i => i.itemKey === looseA.itemKey))
  assert.equal(view.itemKey, looseA.itemKey)
  assert.equal('memberFiles' in view, false)
  assert.equal('localPath' in view, false)

  // Conflict cases.
  const dup1 = candidate('同名.txt', 'one', {sourceId: 'id-one'})
  const dup2 = candidate('同名.txt', 'two', {sourceId: 'id-two'})
  const rc = classifyInboxCandidates({candidates: [dup1, dup2], baseline: []})
  assert.equal(rc.counts.conflict, 2)
  assert.ok(rc.items.filter(i => i.status === 'CONFLICT').every(i => /DIFFERENT_ID|CONFLICT/.test(String(i.conflictReason))))

  const sameIdSameRevDiffSha = candidate('散件 A.txt', 'different-at-same-modtime', {modTime: looseA.modTime})
  const rs = classifyInboxCandidates({candidates: [sameIdSameRevDiffSha], baseline: r1.baseline})
  assert.equal(rs.items[0].status, 'CONFLICT')
  assert.match(String(rs.items[0].conflictReason), /DIGEST|CONFLICT/)

  // Package manifest hash conflict on same package identity via E03 reducer.
  const pkM1 = candidate('pkg-m', '', {entryKind: 'package', packageKey: 'pkg-same', manifestSha256: sha('m1'), readyPresent: true, manifestPresent: true})
  const bM1 = classifyInboxCandidates({candidates: [pkM1], baseline: []})
  const pkM2 = candidate('pkg-m', '', {entryKind: 'package', packageKey: 'pkg-same', manifestSha256: sha('m2'), readyPresent: true, manifestPresent: true})
  const rM2 = classifyInboxCandidates({candidates: [pkM2], baseline: bM1.baseline})
  assert.equal(rM2.items[0].status, 'CONFLICT')

  // Oversize metadata is listed but marked non-downloadable; weak/no-hash never fabricates sha256.
  const big = candidate('big.bin', '123456789012345')
  const rb = classifyInboxCandidates({candidates: [big], baseline: [], maxBytes: 10})
  assert.equal(rb.items[0].limitExceeded, true)
  assert.equal(rb.items[0].downloadable, false)

  const weak = candidate('no-hash.txt', null, {sourceId: null, sha256: null})
  const rw = classifyInboxCandidates({candidates: [weak], baseline: []})
  assert.equal(rw.items[0].weakIdentity, true)
  assert.equal(rw.items[0].sha256, null)
  assert.ok(rw.items[0].limitations.some(x => /WEAK_IDENTITY/.test(x)))
})
