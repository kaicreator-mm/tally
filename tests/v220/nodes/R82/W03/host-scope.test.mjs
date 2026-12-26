import test from 'node:test'
import assert from 'node:assert/strict'
import {setupRcloneOutbox, makeT04Context} from '../T05/helpers.mjs'
import {createMaterialIntakeService} from '../../../../../apps/tally-host/src/continuity/material-service.ts'

function setMappingRef(store, mappingId, ref) {
  store.transact(store.snapshot().revision, tx => {
    const row = tx.get('SELECT body FROM exchange_mappings WHERE mapping_id=?', [mappingId])
    const body = JSON.parse(row.body)
    body.scope = {...body.scope, ref}
    tx.run('UPDATE exchange_mappings SET body=? WHERE mapping_id=?', [JSON.stringify(body), mappingId])
    return true
  })
}

test('W03 Host send rejects an operation when the active request ref differs; it never falls back to main or uploads', {timeout: 120000}, async t => {
  const env = await setupRcloneOutbox(t, {ref: 'main'})
  const t04 = await makeT04Context(env, 'w03-send-main')
  const prep = await env.outbox().prepare(env.owner.ctx('POST'), {...env.scope, contextPreviewId: t04.preview.previewId})
  await assert.rejects(() => env.outbox().send(env.owner.ctx('POST'), {
    ...env.scope, ref: 'task/b', exportId: prep.exportId, approvedDigest: prep.approvedDigest,
  }), e => e.status === 409 && e.code === 'OUT_OF_SCOPE' && String(e.reason).includes('SCOPE'))
  assert.equal(env.spy.of('put').length, 0)
})

test('W03 Host prepare rejects staging downloaded on branch A when preparing the same P/V on branch B', {timeout: 120000}, async t => {
  const env = await setupRcloneOutbox(t, {ref: 'main'})
  const staged = await env.stageLoose('branch-a.txt', 'branch A only')
  const t04b = await makeT04Context(env, 'w03-prepare-b', {ref: 'task/b'})
  setMappingRef(env.store, env.outboxMapping.mappingId, 'task/b')
  await assert.rejects(() => env.outbox().prepare(env.owner.ctx('POST'), {
    ...env.scope, ref: 'task/b', contextPreviewId: t04b.preview.previewId, attachmentIds: [staged.stagingId],
  }), e => e.status === 409 && e.code === 'OUT_OF_SCOPE' && String(e.reason).includes('STAGING'))
  assert.equal(env.spy.of('put').length, 0)
})

test('W03 Host material preview refuses branch A staging under branch B even for the same project/version', {timeout: 120000}, async t => {
  const env = await setupRcloneOutbox(t, {ref: 'main'})
  const staged = await env.stageLoose('material-a.txt', 'branch A material')
  const service = createMaterialIntakeService({store: env.store, projects: env.sp.projects, continuityService: {}}, {origin: env.origin})
  await assert.rejects(() => service.preview(env.owner.ctx('POST', '/api/v1/continuity/exchange/material-preview'), {
    ...env.scope, ref: 'task/b', stagingId: staged.stagingId, category: 'document',
  }), e => e.status === 409 && e.code === 'OUT_OF_SCOPE' && String(e.reason).includes('STAGING'))
})
