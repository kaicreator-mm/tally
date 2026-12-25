import test from 'node:test'
import assert from 'node:assert/strict'

import {createGithubReadPort} from '../../../../../apps/tally-host/src/adapters/github/read.ts'
import {createExchangeContextService} from '../../../../../apps/tally-host/src/continuity/exchange/context-service.ts'
import {sqlitePorts} from '../../../../../apps/tally-host/src/storage/index.ts'
import {makeSeededProject, countTable, sha40, REPO_SLUG} from './helpers.mjs'

function makeService(env, extraPorts) {
  const sp = sqlitePorts(env.store)
  return createExchangeContextService({
    store: env.store, projects: sp.projects, repositories: sp.repositories, ...extraPorts,
  }, {origin: env.origin})
}

function reqBody(env, requestId) {
  return {projectId: env.scope.projectId, versionId: env.scope.versionId, repoId: 'r1', ref: 'main', requestId}
}

test('review tree boundary: custom githubRead/reader WITHOUT tree port fails closed (TREE_PORT_UNAVAILABLE / UNCONFIGURED), zero Store rows', async t => {
  const env = await makeSeededProject(t, {slug: REPO_SLUG, ref: 'main'})
  const c1 = env.fake.addCommit('tree-c1', {branch: 'main', files: [{path: 'src/a.ts'}, {path: 'src/b.ts'}]})
  const base = createGithubReadPort(env.fake.transport)

  // Only head/commit/compare supplied: no tree/readTree capability.
  const noTreeGithubRead = {head: base.head, commit: base.commit, compare: base.compare}
  const svc1 = makeService(env, {githubRead: noTreeGithubRead})
  await assert.rejects(() => svc1.preview(env.owner.ctx('POST'), reqBody(env, 'req-no-tree-ghread')), e => {
    assert.ok(e.status >= 400 && e.status < 500, 'expected 4xx refusal, got ' + e.status + ' ' + (e.code ?? ''))
    assert.ok(e.code === 'UNCONFIGURED' || e.code === 'TREE_PORT_UNAVAILABLE' || e.reason === 'TREE_PORT_UNAVAILABLE', 'code=' + e.code + ' reason=' + e.reason)
    return true
  })
  assert.equal(countTable(env.store, 'exchange_context_previews'), 0)
  assert.equal(countTable(env.store, 'continuity_handoffs'), 0)

  // Custom reader object without tree method must also fail closed.
  const noTreeReader = {head: base.head, commit: base.commit, compare: base.compare}
  const svc2 = makeService(env, {reader: noTreeReader})
  await assert.rejects(() => svc2.preview(env.owner.ctx('POST'), reqBody(env, 'req-no-tree-reader')), e => {
    assert.ok(e.status >= 400 && e.status < 500)
    assert.ok(e.code === 'UNCONFIGURED' || e.code === 'TREE_PORT_UNAVAILABLE' || e.reason === 'TREE_PORT_UNAVAILABLE')
    return true
  })
  assert.equal(countTable(env.store, 'exchange_context_previews'), 0)
  assert.equal(countTable(env.store, 'continuity_handoffs'), 0)
  assert.equal(env.fake.nonGetCalls().length, 0)
})

test('review tree boundary: custom tree port returning wrong sha, empty object, or missing counts is refused with zero Store rows', async t => {
  const env = await makeSeededProject(t, {slug: REPO_SLUG, ref: 'main'})
  const c1 = env.fake.addCommit('tree-c2', {branch: 'main'})
  const base = createGithubReadPort(env.fake.transport)

  const badValues = [
    {sha: sha40('different-tree'), entryCount: 0, truncated: false},
    {},
    {sha: c1.treeSha}, // sha echoed without any tree entries/count metadata
  ]
  for (let i = 0; i < badValues.length; i++) {
    const badVal = badValues[i]
    const githubRead = {
      head: base.head, commit: base.commit, compare: base.compare,
      tree: async () => ({ok: true, value: badVal, pages: 1}),
    }
    const svc = makeService(env, {githubRead})
    await assert.rejects(() => svc.preview(env.owner.ctx('POST'), reqBody(env, 'req-bad-tree-' + i)), e => {
      assert.ok(e.status >= 400 && e.status < 500, 'bad tree metadata must be 4xx, got ' + e.status)
      return true
    })
    assert.equal(countTable(env.store, 'exchange_context_previews'), 0)
    assert.equal(countTable(env.store, 'continuity_handoffs'), 0)
  }
})

test('review tree boundary: production createGithubReadPort via githubRead does REAL tree GET and reports real entryCount (not 0 fallback)', async t => {
  const env = await makeSeededProject(t, {slug: REPO_SLUG, ref: 'main'})
  const c1 = env.fake.addCommit('tree-c3', {branch: 'main', files: [{path: 'a.ts'}, {path: 'src/b.ts'}, {path: 'README.md'}]})
  const readPort = createGithubReadPort(env.fake.transport)
  const svc = makeService(env, {githubRead: readPort})

  env.fake.clearCalls()
  const out = await svc.preview(env.owner.ctx('POST'), reqBody(env, 'req-real-readport-tree'))
  assert.equal(out.commitSha, c1.sha)
  assert.equal(out.treeSha, c1.treeSha)
  assert.ok(env.fake.calls.some(c => c.path.includes('/git/trees/' + c1.treeSha)), 'actual GitHub GET /git/trees/{treeSha} was issued')
  assert.ok(out.githubGets.some(g => g.method === 'GET' && g.path.includes('/git/trees/' + c1.treeSha)), 'githubGets audit includes tree GET')
  assert.ok(out.context.tree, 'context.tree summary present')
  assert.equal(out.context.tree.sha, c1.treeSha)
  assert.equal(out.context.tree.entryCount, 3, 'tree entryCount comes from actual GitHub tree response (3 entries), never fabricated 0')
  assert.equal(out.context.tree.truncated, false)
})
