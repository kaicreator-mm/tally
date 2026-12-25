import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {createNew} from '../../../../../apps/tally-host/src/storage/index.ts'
import {registerRoutes,withCutover} from '../../../../../apps/tally-host/src/routes/index.ts'
import {serveWeb} from '../../../../../apps/tally-host/src/routes/http.ts'
import {CUTOVER,initialize,readState} from '../../../../../apps/tally-host/src/cutover/index.ts'
import {writer} from '../../../../../apps/tally-host/src/cutover/index.ts'
import {createFetchTransport} from '../../../../../apps/tally-host/src/adapters/github/transport.ts'
import {REPO,tempDir,freePort,makeLocalGitRepo,seedGitHubFake,serveGithubHttp,seedRegistry} from '../C06/fixtures.mjs'

async function launchHost(t, {directory, workspacePath, githubTransport}) {
  const port = await freePort()
  const origin = 'http://127.0.0.1:' + port
  const created = createNew({directory, namespace: 'tally', migrations: withCutover(CUTOVER)})
  assert.equal(created.kind, 'opened')
  const db = created.store
  initialize(db, 'c'.repeat(64))
  seedRegistry(db, {repoId: 'r1', rootRef: 'ws-main'})
  const fenced = writer(db, readState(db))
  const host = registerRoutes(fenced, {origin, workspacePath, ...(githubTransport ? {githubTransport} : {})})
  const server = serveWeb(host)
  server.listen(Number(port), '127.0.0.1')
  await once(server, 'listening')
  const stop = async () => {
    try { await new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }) } catch {}
    try { db.close() } catch {}
  }
  t.after(stop)
  return {origin, host, db, stop}
}

async function loginHttp(origin, name = 'owner', firstRun = false) {
  const r = await fetch(origin + '/api/v1/session', {
    method: 'POST', headers: {origin, 'content-type': 'application/json'},
    body: JSON.stringify(firstRun ? {name, password: 'password-123', firstRun: true} : {name, password: 'password-123'}),
  })
  assert.equal(r.status, 200, await r.clone().text())
  const data = await r.json()
  const cookie = r.headers.get('set-cookie').split(';')[0]
  const csrf = data.session.csrfToken
  return {cookie, csrf, authHeaders: {cookie, origin, 'x-csrf-token': csrf, 'content-type': 'application/json'}}
}

async function httpJson(url, init) {
  const r = await fetch(url, init)
  const raw = await r.text()
  let body = null
  try { body = raw ? JSON.parse(raw) : null } catch { body = raw }
  return {status: r.status, body, raw}
}

async function setupProject(origin, auth) {
  const post = (path, body) => httpJson(origin + '/api/v1/' + path, {method: 'POST', headers: auth.authHeaders, body: JSON.stringify(body)})
  const createdP = await post('projects', {schemaVersion: 1, action: 'createProject', commandId: randomUUID(), expectedRevision: 0, scope: {kind: 'GLOBAL'}, payload: {name: 'C07 Project'}})
  assert.equal(createdP.status, 202, createdP.raw)
  const projectId = createdP.body.evidenceRefs[0]
  const createdV = await post(`projects/${projectId}/versions`, {schemaVersion: 1, action: 'createVersion', commandId: randomUUID(), expectedRevision: 0, scope: {kind: 'PROJECT', projectId, versionId: null}, payload: {canonicalVersion: 'v2.2.0'}})
  assert.equal(createdV.status, 202, createdV.raw)
  const versionId = createdV.body.evidenceRefs[0]
  const bound = await post(`projects/${projectId}/bindings`, {schemaVersion: 1, action: 'bindProject', commandId: randomUUID(), expectedRevision: 1, scope: {kind: 'PROJECT', projectId, versionId: null}, payload: {repoId: 'r1', rootRef: 'ws-main', executor: 'local-codex', environment: 'local'}})
  assert.equal(bound.status, 202, bound.raw)
  return {projectId, versionId, repoId: 'r1', ref: 'main'}
}

test('production registerRoutes mounts POST /api/v1/continuity/next with session, CSRF and origin gates', async t => {
  const dir = tempDir(t, 'c07-http-auth-')
  const {host, origin} = await launchHost(t, {directory: dir, workspacePath: () => null})
  assert.ok(host.routes.some(r => r.method === 'POST' && r.path === '/api/v1/continuity/next'), 'next route mounted on production host')

  const auth = await loginHttp(origin, 'owner', true)
  const scope = {projectId: 'any', versionId: 'any'}
  const body = {scope, intent: '继续推进'}
  const anon = await httpJson(origin + '/api/v1/continuity/next', {method: 'POST', headers: {origin, 'content-type': 'application/json'}, body: JSON.stringify(body)})
  assert.equal(anon.status, 401, anon.raw)
  const noCsrf = await httpJson(origin + '/api/v1/continuity/next', {method: 'POST', headers: {cookie: auth.cookie, origin, 'content-type': 'application/json'}, body: JSON.stringify(body)})
  assert.equal(noCsrf.status, 403, noCsrf.raw)
  const badOrigin = await httpJson(origin + '/api/v1/continuity/next', {method: 'POST', headers: {cookie: auth.cookie, 'x-csrf-token': auth.csrf, origin: 'http://evil.example', 'content-type': 'application/json'}, body: JSON.stringify(body)})
  assert.equal(badOrigin.status, 403, badOrigin.raw)

  // Authenticated unselected project/version clarifies (200 domain clarification, not ad-hoc error).
  const clarify = await httpJson(origin + '/api/v1/continuity/next', {method: 'POST', headers: auth.authHeaders, body: JSON.stringify({intent: '继续推进'})})
  assert.equal(clarify.status, 200, clarify.raw)
  assert.equal(clarify.body.status, 'clarify')
  assert.equal(clarify.body.reason, 'PROJECT_REQUIRED')
})

test('real HTTP next uses C06 snapshot state, clarifies scope, and ordinary chat messages stay on original threads', async t => {
  const dir = tempDir(t, 'c07-http-e2e-')
  const localRepo = makeLocalGitRepo(t)
  const fake = seedGitHubFake()
  const ghHttp = await serveGithubHttp(fake)
  t.after(() => ghHttp.close())
  const workspacePath = (repoId, rootRef) => repoId === 'r1' && rootRef === 'ws-main' ? localRepo.dir : null
  const githubTransport = createFetchTransport({baseUrl: ghHttp.origin, authorization: async () => null})
  const {origin, host} = await launchHost(t, {directory: dir, workspacePath, githubTransport})
  const auth = await loginHttp(origin, 'owner', true)
  const H = auth.authHeaders
  const post = (path, body, headers = H) => httpJson(origin + '/api/v1/' + path, {method: 'POST', headers, body: JSON.stringify(body)})
  const get = path => httpJson(origin + '/api/v1/' + path, {method: 'GET', headers: {cookie: auth.cookie}})

  const scope = await setupProject(origin, auth)

  // Ordinary conversation route still accepts exact command words as ordinary chat text.
  const threadRes = await post('threads', {kind: 'DAG', projectId: scope.projectId, versionId: scope.versionId, phase: 'implementation'})
  assert.equal(threadRes.status, 200, threadRes.raw)
  const thread = threadRes.body
  const appended = await post(`threads/${thread.id}/messages`, {
    revision: thread.revision, after: thread.last,
    message: {schemaVersion: 1, clientMessageId: randomUUID(), event: {kind: 'text', text: '继续推进'}},
  })
  assert.equal(appended.status, 200, appended.raw)
  assert.equal(appended.body.last, thread.last + 1)
  assert.equal(appended.body.messages.at(-1).text, '继续推进')

  // Command endpoint never appends to ordinary chat thread and never writes an assistant reply for it.
  const nextBeforeThread = await get('threads/' + thread.id)
  const cont = await post('continuity/next', {scope, intent: '继续推进', requestId: 'c07-next-req-1'})
  assert.equal(cont.status, 200, cont.raw)
  assert.equal(cont.body.status, 'ok')
  assert.equal(cont.body.readOnly, true)
  assert.equal(cont.body.dispatched, false)
  assert.equal(cont.body.executed, false)
  assert.equal(cont.body.requestId, 'c07-next-req-1')
  assert.ok(cont.body.cards.length > 0)
  const afterNextThread = await get('threads/' + thread.id)
  assert.equal(afterNextThread.body.last, nextBeforeThread.body.last)
  assert.deepEqual(afterNextThread.body.messages, nextBeforeThread.body.messages)

  // Retry with same requestId and same body returns same suggestions/cards (no side effects).
  const contRetry = await post('continuity/next', {scope, intent: '继续推进', requestId: 'c07-next-req-1'})
  assert.equal(contRetry.status, 200)
  assert.deepEqual(contRetry.body.cards, cont.body.cards)
  assert.deepEqual(contRetry.body.suggestions, cont.body.suggestions)

  // Preview + apply into C06 -> next cards anchor to confirmed C06 Snapshot.
  const prev = await post('continuity/preview', {...scope, revision: 0, sources: [{kind: 'githubRef', repository: REPO, ref: 'main'}], local: {alias: 'ws-main', read: true}})
  assert.equal(prev.status, 200, prev.raw)
  const apply = await post('continuity/apply', {...scope, previewId: prev.body.previewId, sourceDigest: prev.body.sourceDigest, expectedRevision: prev.body.expectedRevision, requestId: 'c07-apply-1', decisions: prev.body.conflicts.map(c => ({sourceId: String(c.sourceId), action: 'EXCLUDE'}))})
  assert.equal(apply.status, 200, apply.raw)
  const afterSnap = await post('continuity/next', {scope, intent: {kind: 'inspect_local_agent'}, revision: apply.body.revision})
  assert.equal(afterSnap.status, 200, afterSnap.raw)
  assert.equal(afterSnap.body.initialized, true)
  assert.equal(afterSnap.body.revision, apply.body.revision)
  for (const card of afterSnap.body.cards) {
    assert.equal(card.scope.projectId, scope.projectId)
    assert.equal(card.scope.versionId, scope.versionId)
    assert.equal(card.scope.repoId, 'r1')
    assert.ok(card.basis.length > 0)
  }

  // Ordinary message in thread STILL works after continuity commands (no hijack of chat transport).
  const beforeAgain = await get('threads/' + thread.id)
  const again = await post(`threads/${thread.id}/messages`, {
    revision: beforeAgain.body.revision, after: beforeAgain.body.last,
    message: {schemaVersion: 1, clientMessageId: randomUUID(), event: {kind: 'text', text: '普通对话仍然可用'}},
  })
  assert.equal(again.status, 200, again.raw)
  assert.equal(again.body.messages.at(-1).text, '普通对话仍然可用')

  // Invalid input shape rejected with standard refusal envelope.
  const bad = await post('continuity/next', {scope, intent: '继续推进', revision: -3})
  assert.equal(bad.status, 422)
  assert.ok(bad.body?.error?.code)
  assert.equal(host.routes.filter(r => r.path === '/api/v1/continuity/next').length, 1)
})
