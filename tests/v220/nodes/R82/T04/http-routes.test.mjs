import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'

import {EXCHANGE_ROUTE_PATHS} from '../../../../../apps/tally-host/src/continuity/exchange/routes.ts'
import {EXCHANGE_CONTEXT_ROUTE_PATHS} from '../../../../../apps/tally-host/src/continuity/exchange/context-routes.ts'
import {
  makeSeededProject, launchRegisterHost, launchT04HttpServer, openStore, makeTemp, createProjectWithVersion,
  assertNoLocalPathsOrSecrets,
} from './helpers.mjs'

test('default registerRoutes mounts T04 exchange context routes and rejects unauthenticated/CSRF/invalid bodies before any network', async t => {
  const dir = makeTemp(t, 't04-default-mount-')
  const store = openStore(join(dir, 'data'))
  t.after(() => { try { store.close() } catch {} })
  const app = await launchRegisterHost(t, {store})

  const keys = app.host.routes.map(r => r.method + ' ' + r.path)
  for (const expected of EXCHANGE_CONTEXT_ROUTE_PATHS) assert.ok(keys.includes(expected), 'missing T04 route ' + expected)
  for (const expected of EXCHANGE_CONTEXT_ROUTE_PATHS) assert.ok(EXCHANGE_ROUTE_PATHS.includes(expected), 'EXCHANGE_ROUTE_PATHS includes ' + expected)

  const owner = (await import('./helpers.mjs')).loginClient
  const client = await owner(app.origin, 't04-default-owner', true)
  const proj = await createProjectWithVersion(client, 'T04 default mount project')
  const body = {projectId: proj.projectId, versionId: proj.versionId, repoId: 'r1', ref: 'main', requestId: 'req-def-1'}

  const noSession = await client.post('/api/v1/continuity/exchange/context-preview', body, {headers: {'content-type': 'application/json'}})
  assert.equal(noSession.status, 401)

  const badCsrf = await client.post('/api/v1/continuity/exchange/context-preview', body, {headers: {cookie: client.cookie, 'x-csrf-token': 'wrong', origin: app.origin}})
  assert.equal(badCsrf.status, 403)

  const badOrigin = await client.post('/api/v1/continuity/exchange/context-preview', body, {headers: {...client.headers, origin: 'http://evil.example'}})
  assert.equal(badOrigin.status, 403)

  for (const extra of [{localPath: 'C:\\Users\\SecretPath\\f.txt'}, {actor: 'spoof'}, {command: 'git push origin main'}, {path: '/etc/passwd'}]) {
    const r = await client.post('/api/v1/continuity/exchange/context-preview', {...body, ...extra})
    assert.ok(r.status === 400 || r.status === 422, 'expected 4xx for forbidden field: ' + JSON.stringify(r))
    assert.ok(r.body && r.body.error && typeof r.body.error.code === 'string')
    assert.ok(typeof r.body.error.next === 'string' && r.body.error.next.length > 0)
    assert.ok(Array.isArray(r.body.error.actions))
    assertNoLocalPathsOrSecrets(r.raw)
    assert.ok(!r.raw.includes('SecretPath'), 'never echo submitted secret path value')
  }

  const badGet = await client.get('/api/v1/continuity/exchange/context-preview?projectId=' + encodeURIComponent(proj.projectId) + '&versionId=' + encodeURIComponent(proj.versionId))
  assert.ok(badGet.status === 400 || badGet.status === 422)
  assert.ok(badGet.body.error && typeof badGet.body.error.code === 'string')

  // Invalid verify body also refused with next before GitHub I/O.
  const badVerify = await client.post('/api/v1/continuity/exchange/context-verify', {projectId: proj.projectId, versionId: proj.versionId})
  assert.ok(badVerify.status === 400 || badVerify.status === 422)
  assert.ok(typeof badVerify.body.error.next === 'string')
})

test('HTTP routes over real session+CSRF: preview, get, pre-send verify, drift STALE with next/reason, scope mismatch 404 and idempotent replay', async t => {
  const env = await makeSeededProject(t, {slug: 'acme/widgets', ref: 'main'})
  const c1 = env.fake.addCommit('http-c1', {branch: 'main', message: 'http commit one'})
  const server = await launchT04HttpServer(t, {
    store: env.store, origin: env.origin, githubTransport: env.fake.transport, mountViaExchangeRoutes: true,
  })
  const owner = env.owner

  const previewBody = {projectId: env.scope.projectId, versionId: env.scope.versionId, repoId: 'r1', ref: 'main', commit: c1.sha, requestId: 'http-t04-req-1'}
  const created = await owner.post('/api/v1/continuity/exchange/context-preview', previewBody)
  assert.equal(created.status, 200, created.raw)
  assert.ok(created.body.previewId && created.body.handoffId)
  assert.equal(created.body.commitSha, c1.sha)
  assert.equal(created.body.treeSha, c1.treeSha)
  assertNoLocalPathsOrSecrets(created.raw)

  const replay = await owner.post('/api/v1/continuity/exchange/context-preview', previewBody)
  assert.equal(replay.status, 200)
  assert.equal(replay.body.replayed, true)
  assert.equal(replay.body.previewId, created.body.previewId)

  const q = new URLSearchParams({projectId: env.scope.projectId, versionId: env.scope.versionId, previewId: created.body.previewId})
  const got = await owner.get('/api/v1/continuity/exchange/context-preview?' + q.toString())
  assert.equal(got.status, 200, got.raw)
  assert.equal(got.body.previewId, created.body.previewId)

  const verOk = await owner.post('/api/v1/continuity/exchange/context-verify', {projectId: env.scope.projectId, versionId: env.scope.versionId, previewId: created.body.previewId})
  assert.equal(verOk.status, 200, verOk.raw)
  assert.equal(verOk.body.ok, true)
  assert.equal(verOk.body.commitSha, c1.sha)
  assert.equal(verOk.body.delivery.sent, false)

  // Missing CSRF on context-verify refused 403.
  const noCsrf = await owner.post('/api/v1/continuity/exchange/context-verify', {projectId: env.scope.projectId, versionId: env.scope.versionId, previewId: created.body.previewId}, {headers: {cookie: owner.cookie, origin: env.origin}})
  assert.equal(noCsrf.status, 403)

  // Scope mismatch on read (other version in same project) -> 404 (no cross-scope disclosure).
  const otherVersion = await createProjectWithVersionViaSameProject(owner, env.projectId, 'v9.9.9')
  const crossQ = new URLSearchParams({projectId: env.scope.projectId, versionId: otherVersion, previewId: created.body.previewId})
  const cross = await owner.get('/api/v1/continuity/exchange/context-preview?' + crossQ.toString())
  assert.equal(cross.status, 404)

  // Remote branch moves -> GET export and pre-send verify refuse STALE with reason/next/actions, never exporting drifted content.
  const c2 = env.fake.addCommit('http-c2', {branch: 'main', parentSha: c1.sha, message: 'http commit two'})
  assert.notEqual(c2.sha, c1.sha)

  const gotMoved = await owner.get('/api/v1/continuity/exchange/context-preview?' + q.toString())
  assert.equal(gotMoved.status, 409, gotMoved.raw)
  assert.equal(gotMoved.body.error.code, 'STALE')
  assert.equal(gotMoved.body.error.retryable, true)
  assert.ok(typeof gotMoved.body.error.next === 'string' && gotMoved.body.error.next.length > 0)
  assert.ok(Array.isArray(gotMoved.body.error.actions) && gotMoved.body.error.actions.length > 0)

  const verMoved = await owner.post('/api/v1/continuity/exchange/context-verify', {projectId: env.scope.projectId, versionId: env.scope.versionId, previewId: created.body.previewId})
  assert.equal(verMoved.status, 409, verMoved.raw)
  assert.equal(verMoved.body.error.code, 'STALE')
  assert.equal(verMoved.body.error.reason, 'HEAD_MOVED')
  assert.ok(typeof verMoved.body.error.next === 'string' && verMoved.body.error.next.length > 0)
  assertNoLocalPathsOrSecrets(verMoved.raw)
  assert.ok(!verMoved.raw.includes(c2.sha + 'secret'), 'sanitized output')

  assert.ok(server.host)
})

async function createProjectWithVersionViaSameProject(client, projectId, canonicalVersion) {
  const {randomUUID} = await import('node:crypto')
  const list = await client.get('/api/v1/projects')
  const row = list.body.data.find(x => x.projectId === projectId)
  const v = await client.post('/api/v1/projects/' + encodeURIComponent(projectId) + '/versions', {
    schemaVersion: 1, action: 'createVersion', commandId: randomUUID(), expectedRevision: row.revision,
    scope: {kind: 'PROJECT', projectId, versionId: null}, payload: {canonicalVersion},
  })
  assert.equal(v.status, 202, v.raw)
  return v.body.evidenceRefs[0]
}
