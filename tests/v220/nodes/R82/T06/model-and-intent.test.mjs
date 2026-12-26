import test from 'node:test'
import assert from 'node:assert/strict'

import {
  resolveExchangeInstruction, EXCHANGE_INSTRUCTION_KINDS, PROJECT_INTENT_KINDS,
} from '../../../../../packages/tally-engineering-business/src/continuity/intent.ts'
import {
  createExchangeWorkspaceClient, buildWorkspaceEntrySummary, loadWorkspaceMemory,
  saveWorkspaceMemory, buildWorkbenchBuckets, scopeKeyOfWorkspace, nextStepForWorkspaceMemory,
} from '../../../../../apps/tally-web/src/features/v220/continuity/exchange-workspace.ts'

function fakeStorage() {
  const m = new Map()
  return {getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), _map: m}
}

test('intent.ts: T06 exchange instructions resolve to read-only preview-only actions; never upload/confirm/dispatch', () => {
  assert.ok(EXCHANGE_INSTRUCTION_KINDS.includes('exchange_check_updates'))
  assert.ok(EXCHANGE_INSTRUCTION_KINDS.includes('exchange_prepare_handoff'))
  assert.ok(EXCHANGE_INSTRUCTION_KINDS.includes('exchange_check_reply'))
  assert.equal(PROJECT_INTENT_KINDS.length, 5, 'R8.1 C07 intent kinds unchanged')

  const cases = [
    ['请检查更新', 'exchange_check_updates', 'inbox'],
    ['检查 Drive 更新', 'exchange_check_updates', 'inbox'],
    ['check updates please', 'exchange_check_updates', 'inbox'],
    ['准备交接', 'exchange_prepare_handoff', 'outbox'],
    ['交给 Gemini', 'exchange_prepare_handoff', 'outbox'],
    ['prepare handoff', 'exchange_prepare_handoff', 'outbox'],
    ['核对回报', 'exchange_check_reply', 'reply'],
    ['检查回交材料', 'exchange_check_reply', 'reply'],
    ['check reply', 'exchange_check_reply', 'reply'],
  ]
  for (const [text, kind, mode] of cases) {
    const r = resolveExchangeInstruction(text)
    assert.equal(r.kind, kind, text)
    assert.equal(r.matched, true)
    assert.equal(r.openPreview, true)
    assert.equal(r.action, 'open-preview-only')
    assert.equal(r.dialogMode, mode)
    assert.equal(r.upload, false)
    assert.equal(r.confirm, false)
    assert.equal(r.dispatch, false)
  }

  for (const bad of ['直接上传并确认完成派发', 'confirm and dispatch everything now', '', '   ', 123, null]) {
    const r = resolveExchangeInstruction(bad)
    assert.equal(r.openPreview, false)
    assert.equal(r.upload, false)
    assert.equal(r.confirm, false)
    assert.equal(r.dispatch, false)
  }
})

test('workspace model: all four entry points render identical package, non-default branch and next step', () => {
  const scope = {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'task/non-main-t06'}
  const mem = {contextPreviewId: 'xctx-1', packageId: 'pkg-same-001', operationId: 'op-1', exportId: 'exp-1'}
  const outputs = ['workbench', 'task', 'dag', 'chat'].map(entry => {
    const summary = buildWorkspaceEntrySummary({scope, memory: mem, entryPoint: entry, mode: 'outbox', lang: 'zh-CN'})
    return [summary.packageText, summary.branchText, summary.nextStepText].join('|')
  })
  assert.equal(new Set(outputs).size, 1, 'all entries display identical package/branch/next: ' + JSON.stringify(outputs))
  assert.ok(outputs[0].includes('pkg-same-001'))
  assert.ok(outputs[0].includes('task/non-main-t06'))
  assert.ok(nextStepForWorkspaceMemory({packageId: 'pkg-same-001'}, 'zh-CN').length > 0)
})

test('workspace memory: notes draft & package references persist and stay isolated per scope; corrupt storage safe', () => {
  const storage = fakeStorage()
  const scopeA = {projectId: 'pA', versionId: 'v1', ref: 'task/a'}
  const scopeB = {projectId: 'pB', versionId: 'v1', ref: 'main'}
  saveWorkspaceMemory(storage, scopeKeyOfWorkspace(scopeA), {notes: '甲项目草稿：第三轮核对', packageId: 'pkg-A', contextPreviewId: 'xctx-A'})
  saveWorkspaceMemory(storage, scopeKeyOfWorkspace(scopeB), {notes: '乙项目不同草稿'})

  const a = loadWorkspaceMemory(storage, scopeKeyOfWorkspace(scopeA))
  const b = loadWorkspaceMemory(storage, scopeKeyOfWorkspace(scopeB))
  assert.equal(a.notes, '甲项目草稿：第三轮核对')
  assert.equal(a.packageId, 'pkg-A')
  assert.equal(b.notes, '乙项目不同草稿')
  assert.equal(b.packageId, '')

  storage.setItem('t06-exchange-memory:' + JSON.stringify(['bad', 'x']), '{broken json')
  assert.deepEqual(loadWorkspaceMemory(storage, JSON.stringify(['bad', 'x'])).notes, '')
})

test('workspace buckets: inbox / waitingReply / issues classification and empty states', () => {
  const b = buildWorkbenchBuckets({
    scanItems: [
      {itemKey: 'i1', name: '新提示词.md', status: 'NEW', entryKind: 'loose', size: 100},
      {itemKey: 'i2', name: '坏包', status: 'PARTIAL', entryKind: 'package', size: 50},
      {itemKey: 'i3', name: '冲突文件', status: 'CONFLICT', entryKind: 'loose', size: 20},
    ],
    opsStatuses: [
      {operationId: 'op-ready', packageId: 'pkg-ready', state: 'WAITING_REPLY', ready: true},
      {operationId: 'op-unk', packageId: 'pkg-unk', state: 'UNKNOWN_REMOTE', ready: false, reason: 'TIMEOUT_UNKNOWN_REMOTE'},
    ],
  })
  assert.equal(b.inbox.length, 1)
  assert.equal(b.waitingReply.length, 1)
  assert.equal(b.waitingReply[0].packageId, 'pkg-ready')
  assert.ok(b.issues.some(x => x.id === 'i2') && b.issues.some(x => x.id === 'i3') && b.issues.some(x => x.id === 'op-unk'))

  const empty = buildWorkbenchBuckets({scanItems: [], opsStatuses: []})
  assert.deepEqual(empty, {inbox: [], waitingReply: [], issues: []})
})

test('workspace client: lazy (zero calls until invoked), CSRF header, field whitelist and sanitized error', async () => {
  const calls = []
  const fetchLike = async (url, init = {}) => {
    calls.push({url: String(url), method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : null})
    if (String(url).endsWith('/session')) return new Response(JSON.stringify({session: {csrfToken: 'csrf-t06'}}), {status: 200})
    if (String(url).includes('bad') || (init.body && String(init.body).includes('bad'))) return new Response(JSON.stringify({error: {code: 'STALE', next: '重新生成预览', reason: 'HEAD_MOVED', message: 'raw secret path C:\\Users\\x'}}), {status: 409})
    return new Response(JSON.stringify({ok: true, items: []}), {status: 200})
  }
  const client = createExchangeWorkspaceClient({fetchLike})
  assert.equal(calls.length, 0, 'creating client performs zero network calls')

  await client.prepareOutbox({projectId: 'p', versionId: 'v', contextPreviewId: 'xctx-1', localPath: 'C:\\x', path: '/bad', actor: 'spoof'})
  const prep = calls.find(c => c.url.endsWith('/exchange/prepare'))
  assert.ok(prep)
  assert.equal(prep.headers['x-csrf-token'], 'csrf-t06')
  assert.equal(prep.body.localPath, undefined)
  assert.equal(prep.body.path, undefined)
  assert.equal(prep.body.actor, undefined)

  await assert.rejects(() => client.sendOutbox({projectId: 'p', versionId: 'v', exportId: 'bad', approvedDigest: 'a'.repeat(64), command: 'rm'}), e => {
    assert.equal(e.code, 'STALE')
    assert.equal(e.status, 409)
    assert.equal(e.reason, 'HEAD_MOVED')
    assert.equal(e.next, '重新生成预览')
    assert.ok(!String(e.message).includes('Users'), 'raw server message with local path not exposed')
    return true
  })

  await client.outboxStatus({projectId: 'p', versionId: 'v', operationId: 'op-1'})
  const st = calls.find(c => c.url.includes('/exchange/status'))
  assert.equal(st.method, 'GET')
})
