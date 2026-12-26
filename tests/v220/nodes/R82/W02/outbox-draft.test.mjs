import test from 'node:test'
import assert from 'node:assert/strict'
import {loadWorkspaceMemory, saveWorkspaceMemory, scopeKeyOfWorkspace} from '../../../../../apps/tally-web/src/features/v220/continuity/exchange-workspace.ts'

function storage() {
  const values = new Map()
  return {getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value) }}
}

test('W02 inbox downloads are not outbox selections; only explicitly chosen attachment IDs persist', () => {
  const st = storage()
  const key = scopeKeyOfWorkspace({projectId: 'p', versionId: 'v', repoId: 'r', ref: 'task/a'})
  saveWorkspaceMemory(st, key, {stagedIds: ['s-only-read']})
  let m = loadWorkspaceMemory(st, key)
  assert.deepEqual(m.stagedIds, ['s-only-read'])
  assert.deepEqual(m.attachmentIds, [], 'downloaded staging must not become an outbox attachment')
  saveWorkspaceMemory(st, key, {attachmentIds: ['s-only-read']})
  m = loadWorkspaceMemory(st, key)
  assert.deepEqual(m.attachmentIds, ['s-only-read'])
})
