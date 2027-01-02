import test from 'node:test'
import assert from 'node:assert/strict'
import {world,dataRows} from './helpers.mjs'

const ok = (reply, status = 200) => {
  if (reply.status !== status) throw new Error(`expected ${status} got ${reply.status}: ${JSON.stringify(reply.body)}`)
  return reply.body
}
const TTL = 3 * 24 * 60 * 60 * 1000

test('G01-31 silent revoke followed by immediate re-grant refreshes the grant epoch and hides the old chat partition', async t => {
  const w = await world(t, {r11: {devices: ['cpu-0']}})
  const read = ok(await w.r11.get(w.scope))
  const sent = ok(await w.r11.post(w.scope, {action: 'chatSend', revision: read.revision, messageId: 'm1',
    text: '导入 MM-Dict FIT', timeZone: 'Asia/Shanghai', ttlMs: TTL}))
  assert.equal(sent.cards.length, 1)
  assert.equal(ok(await w.r11.get(w.scope)).chat.proposals.length, 1)
  const before = dataRows(w.store, 'SELECT access,epoch,active FROM r11_grant_state WHERE project=? AND user_id=?',
    [w.scope.projectId, w.client.accountId])[0]
  assert.equal(before.active, 1)
  // Revoke and re-grant in the same gap with no r11 request between them.
  w.store.transact(w.store.snapshot().revision, tx => {
    tx.run('DELETE FROM grants WHERE project_id=? AND account_id=?', [w.scope.projectId, w.client.accountId])
    tx.run('INSERT INTO grants(project_id,account_id,access) VALUES(?,?,?)', [w.scope.projectId, w.client.accountId, 'write'])
  })
  const view = ok(await w.r11.get(w.scope))
  assert.equal(view.revision, sent.revision, 'GET must not bump the R11 revision')
  assert.equal(view.chat.proposals.length, 0, 'old pending proposals must not resurrect after silent revoke/re-grant')
  assert.equal(view.chat.summaries.length, 0)
  assert.equal(view.chat.tasks.length, 0)
  const after = dataRows(w.store, 'SELECT access,epoch,active FROM r11_grant_state WHERE project=? AND user_id=?',
    [w.scope.projectId, w.client.accountId])[0]
  assert.equal(after.active, 1)
  assert.equal(after.epoch, before.epoch + 1, 'grant epoch must advance on the silent revoke/re-grant cycle')
  // Old cards stay unreachable; a new message opens a fresh partition.
  const continued = ok(await w.r11.post(w.scope, {action: 'chatContinue', revision: view.revision}))
  assert.equal(continued.summaries.length, 0)
  assert.equal(continued.pendingCards.length, 0)
  const sent2 = ok(await w.r11.post(w.scope, {action: 'chatSend', revision: view.revision, messageId: 'm2',
    text: '训练 8 步', timeZone: 'Asia/Shanghai', ttlMs: TTL}))
  assert.equal(sent2.cards.length, 1)
  assert.notEqual(sent2.cards[0].proposalId, sent.cards[0].proposalId)
})
