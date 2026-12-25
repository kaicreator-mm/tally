import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync, writeFileSync, readFileSync, existsSync} from 'node:fs'
import {dirname, join} from 'node:path'

import {
  makeTemp, openStore, makeLocalRepo, seedRegistry, launchT03Host, loginClient,
  createProjectWithVersion, bindProject, fakeGithubTransport, resolveRealRcloneExe,
  countTable, getContinuityRevision, T03_EVIDENCE_DIR,
} from './helpers.mjs'

test('real local staging bytes from real rclone v1.75.1 feed T03 preview and Snapshot confirm without Drive or model', {timeout: 240000}, async t => {
  const realExe = resolveRealRcloneExe()
  const work = makeTemp(t, 't03-real-staging-')
  const remoteRoot = join(work, 'remote root 本地')
  const cfgDir = join(work, 'cfg'), homeDir = join(work, 'home'), tempDir = join(work, 'tmp')
  for (const d of [remoteRoot, cfgDir, homeDir, tempDir]) mkdirSync(d, {recursive: true})
  const cfgFile = join(cfgDir, 'rclone.conf')
  writeFileSync(cfgFile, '[t03real]\ntype = alias\nremote = ' + remoteRoot.replaceAll(String.fromCharCode(92), '/') + '\n', 'utf8')

  const jsonl = ['{"id":1}', '{"id":2}', '{broken', '{"id":4}'].join('\n') + '\n'
  mkdirSync(remoteRoot, {recursive: true})
  writeFileSync(join(remoteRoot, '真实 数据.jsonl'), Buffer.from(jsonl, 'utf8'))
  writeFileSync(join(remoteRoot, '真实 文本.txt'), Buffer.from('来自真实本地 rclone 暂存的中文回交文本。', 'utf8'))
  writeFileSync(join(remoteRoot, '真实 说明.md'), Buffer.from('# 真实说明\n- 候选一条\n', 'utf8'))

  const store = openStore(join(work, 'data'))
  const repo = makeLocalRepo(join(work, 'worktree'))
  seedRegistry(store)
  const exchange = {
    executable: realExe, configPath: cfgFile, homeDir, tempDir,
    roots: [{remoteKey: 'local_real', rootKey: 'inbox', label: 'Real local inbox', target: 't03real:', mode: 'readwrite'}],
    stagingRoot: join(work, 'host staging'),
    limits: {maxBytes: 10485760, maxEntries: 100, timeoutMs: 60000},
  }
  const app = await launchT03Host(t, {store, exchange, workspacePath: () => repo.dir, githubTransport: fakeGithubTransport().transport})
  const owner = await loginClient(app.origin, 't03realowner', true)
  const proj = await createProjectWithVersion(owner, 'T03 Real Staging Project')
  await bindProject(owner, proj.projectId)
  const scope = proj.scope

  const bind = await owner.post('/api/v1/continuity/exchange/bind', {
    ...scope, remoteKey: 'local_real', rootKey: 'inbox', direction: 'inbox', pollEnabled: false,
    requestId: 'bind-real-t03', revision: 0,
  })
  assert.equal(bind.status, 200, bind.raw)
  const mappingId = bind.body.mappingId

  const scan = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId, limit: 50})
  assert.equal(scan.status, 200, scan.raw)
  const byName = Object.fromEntries(scan.body.items.map(i => [i.name, i.itemKey]))

  const dlJsonl = await owner.post('/api/v1/continuity/exchange/download', {
    ...scope, mappingId, itemIds: [byName['真实 数据.jsonl']], requestId: 'dl-real-jsonl',
  })
  assert.equal(dlJsonl.status, 200, dlJsonl.raw)
  const dlText = await owner.post('/api/v1/continuity/exchange/download', {
    ...scope, mappingId, itemIds: [byName['真实 文本.txt']], requestId: 'dl-real-text',
  })
  assert.equal(dlText.status, 200, dlText.raw)
  const dlDoc = await owner.post('/api/v1/continuity/exchange/download', {
    ...scope, mappingId, itemIds: [byName['真实 说明.md']], requestId: 'dl-real-doc',
  })
  assert.equal(dlDoc.status, 200, dlDoc.raw)

  const headBefore = repo.head(), statusBefore = repo.status()

  const pData = await owner.post('/api/v1/continuity/exchange/material-preview', {
    ...scope, stagingId: dlJsonl.body.items[0].stagingId,
  })
  assert.equal(pData.status, 200, pData.raw)
  assert.equal(pData.body.category, 'data')
  assert.equal(pData.body.data.rowCount, 3)
  assert.deepEqual(pData.body.data.parseErrors.map(e => e.line), [3])

  const pText = await owner.post('/api/v1/continuity/exchange/material-preview', {
    ...scope, stagingId: dlText.body.items[0].stagingId,
  })
  assert.equal(pText.status, 200, pText.raw)
  assert.equal(pText.body.category, 'text')
  assert.equal(pText.body.previewKind, 'receipt')

  const pDoc = await owner.post('/api/v1/continuity/exchange/material-preview', {
    ...scope, stagingId: dlDoc.body.items[0].stagingId,
  })
  assert.equal(pDoc.status, 200, pDoc.raw)
  assert.equal(pDoc.body.category, 'document')

  const confirm = await owner.post('/api/v1/continuity/exchange/material-confirm', {
    ...scope, previewId: pText.body.previewId, sourceDigest: pText.body.sourceDigest, expectedRevision: pText.body.expectedRevision,
    requestId: 'confirm-real-staged-text', decisions: pText.body.suggestedDecisions || [],
  })
  assert.equal(confirm.status, 200, confirm.raw)
  assert.equal(confirm.body.revision, 1)
  assert.equal(await getContinuityRevision(owner, scope), 1)
  assert.equal(repo.head(), headBefore)
  assert.equal(repo.status(), statusBefore)
  assert.equal(countTable(store, 'attempts'), 0)
  assert.equal(countTable(store, 'chat_outbox'), 0)

  mkdirSync(T03_EVIDENCE_DIR, {recursive: true})
  writeFileSync(join(T03_EVIDENCE_DIR, 'real-staging-material.json'), JSON.stringify({
    layer: 'real-rclone-local-verified-staging-bytes',
    badJsonlLines: pData.body.data.parseErrors.map(e => e.line),
    textCategory: pText.body.category, docCategory: pDoc.body.category,
    confirmedSnapshotRevision: confirm.body.revision,
    attemptsDispatched: 0, chatOutboxDispatches: 0,
  }, null, 2) + '\n', 'utf8')
  assert.ok(existsSync(join(work, 'host staging')))
  assert.ok(readFileSync)
})
