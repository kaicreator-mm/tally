import test from 'node:test'
import assert from 'node:assert/strict'
import {loadWorkspaceMemory, saveWorkspaceMemory, scopeKeyOfWorkspace} from '../../../../../apps/tally-web/src/features/v220/continuity/exchange-workspace.ts'

function storage() {
  const values = new Map()
  return {getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value) }}
}

test('W03 memory is isolated by subject, project, version, repository and normalized ref; A→B→A restores only A', () => {
  const st = storage()
  const a = {subject: 'owner-a', projectId: 'p', versionId: 'v', repoId: 'r', ref: 'task/a'}
  const aQualified = {...a, ref: 'refs/heads/task/a'}
  const b = {...a, ref: 'task/b'}
  assert.equal(scopeKeyOfWorkspace(a), scopeKeyOfWorkspace(aQualified), 'canonical ref spellings must share one scope')
  assert.notEqual(scopeKeyOfWorkspace(a), scopeKeyOfWorkspace(b), 'same project/version on another branch must be isolated')
  assert.notEqual(scopeKeyOfWorkspace(a), scopeKeyOfWorkspace({...a, subject: 'owner-b'}))
  assert.notEqual(scopeKeyOfWorkspace(a), scopeKeyOfWorkspace({...a, repoId: 'other'}))
  saveWorkspaceMemory(st, scopeKeyOfWorkspace(a), {notes: 'A draft', packageId: 'pkg-A', stagedIds: ['s-A']})
  saveWorkspaceMemory(st, scopeKeyOfWorkspace(b), {notes: 'B draft', packageId: 'pkg-B', stagedIds: ['s-B']})
  assert.equal(loadWorkspaceMemory(st, scopeKeyOfWorkspace(b)).packageId, 'pkg-B')
  assert.equal(loadWorkspaceMemory(st, scopeKeyOfWorkspace(b)).notes, 'B draft')
  const restored = loadWorkspaceMemory(st, scopeKeyOfWorkspace(aQualified))
  assert.equal(restored.packageId, 'pkg-A')
  assert.equal(restored.notes, 'A draft')
  assert.deepEqual(restored.stagedIds, ['s-A'])
})
