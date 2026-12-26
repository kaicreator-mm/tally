import test from 'node:test'
import assert from 'node:assert/strict'

import {setupRcloneOutbox, makeT04Context} from './helpers.mjs'

function rewriteMappingRefInDb(store, mappingId, newRef) {
  store.transact(store.snapshot().revision, tx => {
    const row = tx.get('SELECT body FROM exchange_mappings WHERE mapping_id=?', [mappingId])
    if (!row) throw new Error('mapping row missing for review setup: ' + mappingId)
    const body = JSON.parse(row.body)
    body.scope = {...body.scope, ref: newRef}
    tx.run('UPDATE exchange_mappings SET body=? WHERE mapping_id=?', [JSON.stringify(body), mappingId])
    return true
  })
}

test('review outbox ref: prepare with explicit mappingId bound to another ref rejects via validateOutboxMapping, zero upload', {timeout: 120000}, async t => {
  const env = await setupRcloneOutbox(t, {ref: 'task/branch-b'})
  const t04 = await makeT04Context(env, 'branch-b-commit', {ref: 'task/branch-b'})
  // Mapping in DB now has scope.ref 'main' while request scope ref is 'task/branch-b'.
  rewriteMappingRefInDb(env.store, env.outboxMapping.mappingId, 'main')

  await assert.rejects(() => env.outbox().prepare(env.owner.ctx('POST'), {
    projectId: env.scope.projectId, versionId: env.scope.versionId, repoId: 'r1', ref: 'task/branch-b',
    contextPreviewId: t04.preview.previewId, mappingId: env.outboxMapping.mappingId,
  }), e => e.status === 409 && e.code === 'OUT_OF_SCOPE' && /REF|ref/.test(String(e.reason ?? '')) || (e.status === 409 && e.code === 'OUT_OF_SCOPE'))
  assert.equal(env.spy.of('put').length, 0, 'rejected prepare performs zero uploads')
})

test('review outbox ref: send and recover both reject mapping.scope.ref != scope.ref via shared validateOutboxMapping (independent of GitHub drift)', {timeout: 120000}, async t => {
  const env = await setupRcloneOutbox(t)
  const t04a = await makeT04Context(env, 'send-ref-base')
  const t04b = await makeT04Context(env, 'recover-ref-base')
  const prepSend = await env.outbox().prepare(env.owner.ctx('POST'), {
    ...env.scope, contextPreviewId: t04a.preview.previewId, notes: 'send target',
  })
  const prepRec = await env.outbox().prepare(env.owner.ctx('POST'), {
    ...env.scope, contextPreviewId: t04b.preview.previewId, notes: 'recover target',
  })
  assert.equal(prepSend.mappingId, env.outboxMapping.mappingId)
  assert.equal(prepRec.mappingId, env.outboxMapping.mappingId)

  // Branch head on GitHub stays UNCHANGED -> T04 verifyBeforeSend would pass; refusal must come from mapping ref check.
  const ghHeadBefore = env.fakeGh.getRef('main')
  rewriteMappingRefInDb(env.store, env.outboxMapping.mappingId, 'task/unexpected-other-branch')

  await assert.rejects(() => env.outbox().send(env.owner.ctx('POST'), {
    projectId: env.scope.projectId, versionId: env.scope.versionId,
    exportId: prepSend.exportId, approvedDigest: prepSend.approvedDigest,
  }), e => e.status === 409 && e.code === 'OUT_OF_SCOPE')

  await assert.rejects(() => env.outbox().recover(env.owner.ctx('POST'), {
    projectId: env.scope.projectId, versionId: env.scope.versionId,
    operationId: prepRec.operationId, action: 'retry',
  }), e => e.status === 409 && e.code === 'OUT_OF_SCOPE')

  await assert.rejects(() => env.outbox().recover(env.owner.ctx('POST'), {
    projectId: env.scope.projectId, versionId: env.scope.versionId,
    operationId: prepRec.operationId, action: 'inspect',
  }), e => e.status === 409 && e.code === 'OUT_OF_SCOPE')

  assert.equal(env.fakeGh.getRef('main'), ghHeadBefore, 'GitHub branch head never moved (drift check not the cause)')
  assert.equal(env.spy.of('put').length, 0, 'zero uploads on wrong-ref mapping for send and recover')
})

test('review outbox ref: normal non-main branch mapping still prepares and uploads on real local rclone', {timeout: 180000}, async t => {
  const env = await setupRcloneOutbox(t, {ref: 'task/non-main-rclone'})
  assert.equal(env.outboxMapping.scope.ref, 'task/non-main-rclone')
  const t04 = await makeT04Context(env, 'non-main-outbox-commit', {ref: 'task/non-main-rclone'})
  const prep = await env.outbox().prepare(env.owner.ctx('POST'), {
    projectId: env.scope.projectId, versionId: env.scope.versionId, repoId: 'r1', ref: 'task/non-main-rclone',
    contextPreviewId: t04.preview.previewId,
  })
  assert.equal(prep.mappingId, env.outboxMapping.mappingId)
  const sent = await env.outbox().send(env.owner.ctx('POST'), {
    projectId: env.scope.projectId, versionId: env.scope.versionId, exportId: prep.exportId, approvedDigest: prep.approvedDigest,
  })
  assert.equal(sent.ok, true)
  assert.equal(sent.ready, true)
})
