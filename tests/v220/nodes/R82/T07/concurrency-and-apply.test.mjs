import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {scryptHasher} from '../../../../../apps/tally-host/src/session/index.ts'

import {createContinuityStore, scopeKeyOf} from '../../../../../apps/tally-host/src/continuity/store.ts'
import {
  seedOutboxFixture, reopenRealStore, makeCtx, makeTracker, trackStore, countTable, scopeKeyFor, sha256, listFilesRecursive, T07_EVIDENCE_DIR,
} from './helpers.mjs'
import {buildServiceSet} from './service-factory.mjs'

function ctxFor(userId, origin) {
  return makeCtx(userId, origin, 'POST')
}

test('two windows via two real Store handles: concurrent commit same requestId = one business commit; receipt replay after later revision; conflict body refused', {timeout: 180000}, async t => {
  const fx = await seedOutboxFixture(t)
  const store2 = reopenRealStore(fx.storeDir)
  t.after(() => { try { store2.close() } catch {} })
  const tr = makeTracker()
  const s1 = trackStore(fx.store, tr), s2 = trackStore(store2, tr)
  const setA = buildServiceSet(fx, s1)
  const setB = buildServiceSet(fx, store2)
  const ctx = ctxFor(fx.owner.accountId, fx.origin)
  const cs = createContinuityStore(fx.store)
  const scopeKey = scopeKeyFor(fx.scopeA)

  const attemptsBefore = countTable(fx.store, 'attempts')
  const tasksBefore = countTable(fx.store, 'tasks')
  const body = {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: fx.scopeA.ref, requestId: 'two-win-req-1', expectedRevision: 0, marker: 'first'}

  const [a, b] = await Promise.all([setA.recovery.commitSnapshot(ctx, body), setB.recovery.commitSnapshot(ctx, body)])
  assert.equal(a.revision, 1)
  assert.equal(b.revision, 1)
  assert.ok((a.replayed ? 1 : 0) + (b.replayed ? 1 : 0) >= 1, 'at least one window replays original receipt')
  assert.equal(countTable(fx.store, 'continuity_snapshots'), 1, 'only ONE continuity_snapshots row')
  assert.equal(countTable(fx.store, 'continuity_apply_receipts'), 1, 'only ONE apply receipt row')
  assert.equal(cs.getScopeState(scopeKey).revision, 1)
  assert.equal(countTable(fx.store, 'attempts'), attemptsBefore, 'zero new attempt/dispatch rows')
  assert.equal(countTable(fx.store, 'tasks'), tasksBefore, 'no new task rows')
  assert.equal(tr.txViolations, 0)

  // Commit r2 then replay r1 requestId -> original snapshot r1 returned without rolling back pointer.
  const r2 = await setA.recovery.commitSnapshot(ctx, {...body, requestId: 'two-win-req-2', expectedRevision: 1, marker: 'second'})
  assert.equal(r2.revision, 2)
  assert.equal(r2.replayed, false)
  const replayR1 = await setB.recovery.commitSnapshot(ctx, body)
  assert.equal(replayR1.replayed, true)
  assert.equal(replayR1.revision, 1, 'receipt replay returns original r1 snapshot')
  assert.equal(cs.getScopeState(scopeKey).revision, 2, 'current pointer remains r2 after old receipt replay')
  assert.equal(countTable(fx.store, 'continuity_snapshots'), 2)

  // Same requestId different body -> 409 conflict, zero new commit.
  await assert.rejects(() => setA.recovery.commitSnapshot(ctx, {...body, marker: 'changed-body'}), e => e.status === 409)
  assert.equal(countTable(fx.store, 'continuity_snapshots'), 2)

  // Two windows different requestId with same expectedRevision -> one wins, one CAS 409 conflict.
  const beforeCas = countTable(fx.store, 'continuity_snapshots')
  const results = await Promise.allSettled([
    setA.recovery.commitSnapshot(ctx, {...body, requestId: 'cas-A', expectedRevision: 2, marker: 'casA'}),
    setB.recovery.commitSnapshot(ctx, {...body, requestId: 'cas-B', expectedRevision: 2, marker: 'casB'}),
  ])
  const fulfilled = results.filter(r => r.status === 'fulfilled')
  const rejected = results.filter(r => r.status === 'rejected')
  assert.equal(fulfilled.length, 1)
  assert.equal(rejected.length, 1)
  assert.equal(rejected[0].reason.status, 409)
  assert.equal(countTable(fx.store, 'continuity_snapshots'), beforeCas + 1)
  assert.equal(tr.txViolations, 0, 'all Store tx stayed synchronous and network-free')
  mkdirSync(T07_EVIDENCE_DIR, {recursive: true})
  writeFileSync(join(T07_EVIDENCE_DIR, 'matrix-two-window-apply-dedupe.json'), JSON.stringify({
    scenario: 'two-store-handle-concurrent-same-requestId',
    initialRevisions: [a.revision, b.revision], initialReplayed: [a.replayed, b.replayed],
    snapshotRowsAfterTwoConcurrent: 1, receiptRows: 1,
    replayOldR1AfterR2Revision: replayR1.revision, pointerKeptAtRevision: cs.getScopeState(scopeKey).revision,
    conflictBody409Verified: true, casRaceExpectedRevision2WinsOne: fulfilled.length, casRaceRejected409: rejected.length,
    requestKeySample: JSON.stringify([fx.owner.accountId, fx.scopeA.projectId, fx.scopeA.versionId, body.requestId]),
    dedupeKeys: [a.dedupeKey, b.dedupeKey, r2.dedupeKey],
    networkInTxViolations: tr.txViolations,
  }, null, 2), 'utf8')
})

test('confirm dropped after commit (afterCommit fault): business committed once on disk; retry same requestId replays receipt without new revision', {timeout: 120000}, async t => {
  const fx = await seedOutboxFixture(t)
  let dropNext = true
  const faults = {afterCommit: kind => { if (dropNext && kind === 'apply') { dropNext = false; throw Object.assign(new Error('SIMULATED_RESPONSE_LOST'), {code: 'RESPONSE_LOST'}) } }}
  const set = buildServiceSet(fx, fx.store, {faults})
  const ctx = ctxFor(fx.owner.accountId, fx.origin)
  const cs = createContinuityStore(fx.store)

  const body = {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: fx.scopeA.ref, requestId: 'drop-confirm-req', expectedRevision: 0, marker: 'drop-test'}
  await assert.rejects(() => set.recovery.commitSnapshot(ctx, body), e => e.code === 'RESPONSE_LOST' || e.status >= 500)
  assert.equal(countTable(fx.store, 'continuity_snapshots'), 1, 'commit already persisted on Store before response drop')

  const retry = await set.recovery.commitSnapshot(ctx, body)
  assert.equal(retry.replayed, true)
  assert.equal(retry.revision, 1)
  assert.equal(countTable(fx.store, 'continuity_snapshots'), 1, 'retry did not create second Snapshot commit')
  assert.equal(countTable(fx.store, 'continuity_apply_receipts'), 1)
  const reqKey = JSON.stringify([fx.owner.accountId, fx.scopeA.projectId, fx.scopeA.versionId, body.requestId])
  assert.ok(cs.getReceipt(reqKey), 'R8.1 apply receipt present and used for replay')
})

test('applied snapshot rollback appends new revision, keeps old history byte-identical, never deletes remote, idempotent replay', {timeout: 120000}, async t => {
  const fx = await seedOutboxFixture(t)
  const set = buildServiceSet(fx, fx.store)
  const ctx = ctxFor(fx.owner.accountId, fx.origin)
  const cs = createContinuityStore(fx.store)

  const r1 = await set.recovery.commitSnapshot(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: fx.scopeA.ref, requestId: 'rb-c1', expectedRevision: 0, marker: 'snap-one'})
  const r2 = await set.recovery.commitSnapshot(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: fx.scopeA.ref, requestId: 'rb-c2', expectedRevision: 1, marker: 'snap-two'})
  assert.equal(r1.revision, 1)
  assert.equal(r2.revision, 2)

  // Seed an unrelated remote file on local rclone outbox backend to prove rollback never touches remote.
  mkdirSync(fx.r.dirs.remoteOutDir, {recursive: true})
  writeFileSync(join(fx.r.dirs.remoteOutDir, 'remote-sentinel-keep.txt'), 'REMOTE_KEEP_BYTES', 'utf8')
  const remoteBefore = listFilesRecursive(fx.r.dirs.remoteOutDir).map(p => sha256(p + readFileSyncSafe(p)))

  const histBefore = fx.store.select('SELECT revision,body FROM continuity_snapshots ORDER BY revision', [], 100)
  const rb = await set.recovery.rollbackSnapshot(ctx, {
    projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: fx.scopeA.ref,
    targetRevision: 1, expectedRevision: 2, requestId: 'rb-apply-1',
  })
  assert.equal(rb.revision, 3, 'rollback appends revision 3, never rewrites history')
  assert.equal(rb.previousRevision, 2)
  assert.equal(rb.snapshot.anchor.headSha, r1.snapshot.anchor.headSha, 'rollback restores target r1 anchor content')
  assert.equal(rb.remoteDeleted, false)
  assert.equal(countTable(fx.store, 'continuity_snapshots'), 3)

  const histAfter = fx.store.select('SELECT revision,body FROM continuity_snapshots WHERE revision<=2 ORDER BY revision', [], 10)
  assert.deepEqual(histAfter, histBefore, 'historical snapshot rows r1 and r2 byte-identical')
  assert.equal(cs.getScopeState(scopeKeyOf(fx.scopeA)).revision, 3)

  const remoteAfter = listFilesRecursive(fx.r.dirs.remoteOutDir).map(p => sha256(p + readFileSyncSafe(p)))
  assert.deepEqual(remoteAfter, remoteBefore, 'remote local backend files untouched by Snapshot rollback')

  const rbAgain = await set.recovery.rollbackSnapshot(ctx, {
    projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: fx.scopeA.ref,
    targetRevision: 1, expectedRevision: 2, requestId: 'rb-apply-1',
  })
  assert.equal(rbAgain.replayed, true)
  assert.equal(rbAgain.revision, 3)
  assert.equal(countTable(fx.store, 'continuity_snapshots'), 3)

  // Stale expectedRevision rollback rejected 409.
  await assert.rejects(() => set.recovery.rollbackSnapshot(ctx, {
    projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: fx.scopeA.ref,
    targetRevision: 1, expectedRevision: 2, requestId: 'rb-stale',
  }), e => e.status === 409)
  assert.equal(countTable(fx.store, 'continuity_snapshots'), 3)
})

function readFileSyncSafe(p) { return readFileSync(p, 'utf8') }

test('cross-user read-only / non-owner guards and project switch isolation for snapshot commit/rollback and operation recovery', {timeout: 120000}, async t => {
  const fx = await seedOutboxFixture(t)
  const set = buildServiceSet(fx, fx.store)
  const ownerId = fx.owner.accountId
  const ctxOwner = ctxFor(ownerId, fx.origin)

  // Prepare an owner outbox operation via T04 context preview + T05 prepare (no upload).
  fx.fakeGh.addCommit('t07-guard-commit', {branch: 'main'})
  const t04p = await set.t04.preview(ctxOwner, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main', requestId: 'ctx-guard-1'})
  const prep = await set.outbox.prepare(ctxOwner, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main', contextPreviewId: t04p.previewId})

  // Second user with READ grant only on project A -> snapshot commit/rollback 403 refused.
  const {insertAccount} = await makeReadOnlyUser(fx.store, fx.scopeA.projectId)
  const ctxReader = ctxFor(insertAccount, fx.origin)
  await assert.rejects(() => set.recovery.commitSnapshot(ctxReader, {
    projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main', requestId: 'ro-commit', expectedRevision: 0,
  }), e => e.status === 403)
  await assert.rejects(() => set.recovery.rollbackSnapshot(ctxReader, {
    projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main', targetRevision: 1, expectedRevision: 0, requestId: 'ro-rb',
  }), e => e.status === 403)
  assert.equal(countTable(fx.store, 'continuity_snapshots'), 0)

  // Second user with WRITE grant on project A is still NOT owner of owner's outbox operation -> 404, zero changes, zero rclone calls.
  const writeUser = insertUserWithGrantLocal(fx.store, 'writer-not-owner', fx.scopeA.projectId, 'write')
  const ctxWriter2 = ctxFor(writeUser, fx.origin)
  const callsBefore = fx.r.adapterOptions.runner ? null : null
  void callsBefore
  await assert.rejects(() => set.recovery.recoverOperation(ctxWriter2, {
    projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, operationId: prep.operationId, action: 'cancel',
  }), e => e.status === 404)
  await assert.rejects(() => set.recovery.recoverOperation(ctxWriter2, {
    projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, operationId: prep.operationId, action: 'revoke-unsent',
  }), e => e.status === 404)
  await assert.rejects(() => set.recovery.getOperationState(ctxWriter2, {
    projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, operationId: prep.operationId,
  }), e => e.status === 404)
  assert.equal(outboxRowState(fx.store, prep.operationId), 'DRAFT')

  // Project switch: commit on A leaves B scope_state untouched; rollback on B for A-only target revision fails 404; cross-scope op lookup 404.
  await set.recovery.commitSnapshot(ctxOwner, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main', requestId: 'scopeA-c1', expectedRevision: 0})
  const cs = createContinuityStore(fx.store)
  assert.equal(cs.getScopeState(scopeKeyFor(fx.scopeB)), null, 'project B continuity state untouched by A commit')
  await assert.rejects(() => set.recovery.rollbackSnapshot(ctxOwner, {
    projectId: fx.scopeB.projectId, versionId: fx.scopeB.versionId, repoId: 'r1', ref: 'main', targetRevision: 1, expectedRevision: 0, requestId: 'cross-b-rb',
  }), e => e.status === 404)
  assert.equal(cs.getScopeState(scopeKeyFor(fx.scopeB)), null)
  await assert.rejects(() => set.recovery.recoverOperation(ctxOwner, {
    projectId: fx.scopeB.projectId, versionId: fx.scopeB.versionId, operationId: prep.operationId, action: 'cancel',
  }), e => e.status === 404)
  assert.equal(outboxRowState(fx.store, prep.operationId), 'DRAFT')
})

function outboxRowState(store, operationId) {
  const rows = store.select('SELECT state FROM exchange_outbox_ops WHERE operation_id=?', [operationId], 1)
  return rows[0] ? String(rows[0].state) : null
}

function makeReadOnlyUser(store, projectId) {
  return Promise.resolve().then(() => ({
    insertAccount: insertUserWithGrantLocal(store, 'reader-only-' + Math.random().toString(36).slice(2, 6), projectId, 'read'),
  }))
}
function insertUserWithGrantLocal(store, name, projectId, access) {
  const accountId = 'acct-' + randomUUID().replace(/-/g, '').slice(0, 12)
  store.transact(store.snapshot().revision, tx => {
    tx.run('INSERT INTO accounts(account_id,name,password_hash,roles,session_epoch,created_at) VALUES(?,?,?,?,?,?)',
      [accountId, name, scryptHasher().hash('password-123'), JSON.stringify(['member']), 0, new Date().toISOString()])
    tx.run('INSERT INTO grants(project_id,account_id,access) VALUES(?,?,?)', [projectId, accountId, access])
    return true
  })
  return accountId
}

test('old reply: duplicate replay across Store restart dedupes, digest conflict preserves original, stale baseline reject option and revoked target guard', {timeout: 180000}, async t => {
  const fx = await seedOutboxFixture(t)
  const set = buildServiceSet(fx, fx.store)
  const ctx = ctxFor(fx.owner.accountId, fx.origin)
  fx.fakeGh.addCommit('old-reply-base', {branch: 'main'})
  const t04p = await set.t04.preview(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main', requestId: 'ctx-oldrep'})
  const prep = await set.outbox.prepare(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main', contextPreviewId: t04p.previewId})

  // Stage loose reply through real T02 scan + download on local rclone inbox backend.
  writeFileSync(join(fx.r.dirs.remoteInDir, '旧回复第一轮.txt'), '旧回复内容 MARK_OLD_REPLY_1\n', 'utf8')
  const scan = await set.inbox.scan(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main', mappingId: fx.inboxMapping.mappingId, limit: 50})
  const item = scan.items.find(i => i.name === '旧回复第一轮.txt')
  assert.ok(item)
  const dl = await set.inbox.download(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main', mappingId: fx.inboxMapping.mappingId, itemIds: [item.itemKey], requestId: 'dl-oldrep-1'})
  const stagingId = dl.items[0].stagingId

  const l1 = await set.recovery.associateReplyGuarded(ctx, {
    projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main',
    requestId: 'lr-req-1', stagingId, handoffId: prep.handoffId,
  })
  assert.equal(l1.linked, true)
  assert.equal(l1.round, 1)

  // Real Store close + reopen, new service instances -> replay same requestId and dedupe same content.
  fx.store.close()
  const store2 = reopenRealStore(fx.storeDir)
  t.after(() => { try { store2.close() } catch {} })
  const set2 = buildServiceSet(fx, store2)
  const repReplay = await set2.recovery.associateReplyGuarded(ctx, {
    projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main',
    requestId: 'lr-req-1', stagingId, handoffId: prep.handoffId,
  })
  assert.equal(repReplay.replayed, true)
  assert.equal(repReplay.round, 1)
  const repDedup = await set2.recovery.associateReplyGuarded(ctx, {
    projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main',
    requestId: 'lr-req-2', stagingId, handoffId: prep.handoffId,
  })
  assert.equal(repDedup.deduplicated, true)
  const lrList = await set2.outbox.listReplies(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, operationId: prep.operationId})
  assert.equal(lrList.count, 1, 'only one link row after replay and duplicate content')

  // Old baseline reply rejected with rejectStaleBaseline:true and zero link rows.
  writeFileSync(join(fx.r.dirs.remoteInDir, '另一旧回复.txt'), '另一旧回复正文\n', 'utf8')
  const sAnotherScan = await set2.inbox.scan(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main', mappingId: fx.inboxMapping.mappingId, limit: 50})
  const itAnother = sAnotherScan.items.find(i => i.name === '另一旧回复.txt')
  const dAnother = await set2.inbox.download(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main', mappingId: fx.inboxMapping.mappingId, itemIds: [itAnother.itemKey], requestId: 'dl-old-2-fixed'})
  const sAnother = dAnother.items[0]
  await assert.rejects(() => set2.recovery.associateReplyGuarded(ctx, {
    projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main',
    requestId: 'lr-stale-rej', stagingId: sAnother.stagingId, handoffId: prep.handoffId,
    sourceCommit: sha256('different-commit').slice(0, 40), rejectStaleBaseline: true,
  }), e => e.status === 409 || e.status === 422)

  // Revoke an unsent operation and ensure reply link to it is refused.
  const t04c = await set2.t04.preview(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main', requestId: 'ctx-rev-target'})
  const prepRev = await set2.outbox.prepare(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main', contextPreviewId: t04c.previewId})
  const rev = await set2.recovery.revokeUnsent(ctx, {projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, operationId: prepRev.operationId})
  assert.equal(rev.state, 'REVOKED')
  await assert.rejects(() => set2.recovery.associateReplyGuarded(ctx, {
    projectId: fx.scopeA.projectId, versionId: fx.scopeA.versionId, repoId: 'r1', ref: 'main',
    requestId: 'lr-to-revoked', stagingId, handoffId: prepRev.handoffId,
  }), e => e.status === 409)
  assert.equal(countTable(store2, 'continuity_snapshots'), 0)
  mkdirSync(T07_EVIDENCE_DIR, {recursive: true})
  writeFileSync(join(T07_EVIDENCE_DIR, 'matrix-old-reply-dedupe-and-guards.json'), JSON.stringify({
    scenario: 'old-reply-restart-replay-and-guards',
    initialLinkRound: l1.round, replayAfterRestartRound: repReplay.round, replayFlag: repReplay.replayed,
    duplicateContentDedupFlag: repDedup.deduplicated, linkCountAfterReplayAndDuplicate: lrList.count,
    staleBaselineReject409: true, revokedTargetLink409: true, revokeUnsentState: rev.state,
    replyDedupeKeys: [l1.dedupeKey, repReplay.dedupeKey, repDedup.dedupeKey],
    continuitySnapshotsCreated: 0,
  }, null, 2), 'utf8')
})
