import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'

import {createFetchTransport} from '../../../../../apps/tally-host/src/adapters/github/transport.ts'
import {createGithubCommitContextReader} from '../../../../../apps/tally-host/src/adapters/github/commit-context.ts'
import {createExchangeContextService} from '../../../../../apps/tally-host/src/continuity/exchange/context-service.ts'
import {sqlitePorts} from '../../../../../apps/tally-host/src/storage/index.ts'
import {
  makeTemp, openStore, upsertRepoSlug, makeFakeGithub, launchT04HttpServer,
  createProjectWithVersion, bindProjectRepo, loginClient,
} from './helpers.mjs'

const SLUG = 'kaicreator-mm/tally'
const NON_EXISTENT_40 = 'f'.repeat(40)
const T07_COMMIT = 'e166f86afb3c1fe4fa27dcd3ddcd49a0e061a5b2'
const T07_TREE = 'bd213ad929d97218205e063776349ab4d1a7ee92'

function resolveAuthToken() {
  const envTok = process.env.GITHUB_TOKEN || process.env.GH_TOKEN
  if (envTok && envTok.trim()) return envTok.trim()
  try {
    const out = execFileSync('gh', ['auth', 'token'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 8000, shell: false, windowsHide: true}).trim()
    return out || null
  } catch { return null }
}

test('fake transport: HTTP 422 on commit maps to NOT_FOUND retryable:false with exactly 1 attempt (no retry), while 404/429/503 stay unchanged', async () => {
  const calls = []
  const mk = status => async path => {
    calls.push(path)
    return {status, headers: {}, body: status === 200 ? '{}' : JSON.stringify({message: 'fixture ' + status})}
  }
  const r422 = createGithubCommitContextReader(mk(422), {maxAttempts: 3, timeoutMs: 5000})
  const out422 = await r422.commit(SLUG, NON_EXISTENT_40)
  assert.equal(out422.ok, false)
  assert.equal(out422.reason, 'NOT_FOUND', '422 must be classified NOT_FOUND, got ' + out422.reason)
  assert.equal(out422.retryable, false, '422 must not be retryable')
  assert.equal(out422.status, 422)
  assert.equal(out422.attempts, 1, '422 must NOT retry: attempts=' + out422.attempts)
  assert.equal(calls.length, 1, 'transport invoked once only on 422, got ' + calls.length)

  calls.length = 0
  const r404 = await createGithubCommitContextReader(mk(404), {maxAttempts: 3}).commit(SLUG, NON_EXISTENT_40)
  assert.equal(r404.reason, 'NOT_FOUND')
  assert.equal(r404.retryable, false)
  assert.equal(r404.attempts, 1)

  const r429 = await createGithubCommitContextReader(mk(429), {maxAttempts: 2}).commit(SLUG, NON_EXISTENT_40)
  assert.equal(r429.reason, 'RATE_LIMITED')
  assert.equal(r429.retryable, true)
  assert.equal(r429.attempts, 2)

  const r503 = await createGithubCommitContextReader(mk(503), {maxAttempts: 2}).commit(SLUG, NON_EXISTENT_40)
  assert.equal(r503.reason, 'UNAVAILABLE')
  assert.equal(r503.retryable, true)
  assert.equal(r503.attempts, 2)
})

test('HTTP context-preview with fake GitHub 422 returns 422 NOT_FOUND / reason REMOTE_COMMIT_MISSING (never 503) and zero commit retries', async t => {
  const dir = makeTemp(t, 't04-422-http-')
  const store = openStore(join(dir, 'data'))
  t.after(() => { try { store.close() } catch {} })
  const slug = SLUG
  upsertRepoSlug(store, 'r1', slug)
  const fake = makeFakeGithub(slug)
  fake.addCommit('base-branch-main', {branch: 'main'})
  // Compose fake transport: branch head/tree/compare from fakeGh; any GET on /commits/<missing40> returns 422.
  const commitPathCalls = []
  let allRequests = 0, nonGetCount = 0
  const transport = async (path, init) => {
    allRequests++
    if ((init?.method ?? 'GET') !== 'GET') nonGetCount++
    const p = String(path)
    if (p.includes('/commits/' + NON_EXISTENT_40)) {
      commitPathCalls.push({method: init?.method ?? 'GET', path: p})
      return {status: 422, headers: {'content-type': 'application/json'}, body: JSON.stringify({message: 'No commit found for SHA: ' + NON_EXISTENT_40})}
    }
    return fake.transport(path, init)
  }

  const port = (await import('../../../journeys/r81/lib/common.mjs')).freePort
  const origin = 'http://127.0.0.1:' + (await port())
  const app = await launchT04HttpServer(t, {store, origin, githubTransport: transport})
  const owner = await loginClient(origin, 't04-422-owner', true)
  const proj = await createProjectWithVersion(owner, 'T04 422 Owner Project', 'v2.2.0', 'r1')
  await bindProjectRepo(owner, proj.projectId, 'r1')

  const before = allRequests
  const res = await owner.post('/api/v1/continuity/exchange/context-preview', {
    projectId: proj.projectId, versionId: proj.versionId, repoId: 'r1', ref: 'main',
    commit: NON_EXISTENT_40, requestId: 't04-422-http-req',
  })
  assert.equal(res.status, 422, 'expected HTTP 422 for nonexistent commit, got ' + res.status + ' ' + res.raw.slice(0, 300))
  assert.equal(res.body?.error?.code, 'NOT_FOUND', 'error code NOT_FOUND')
  assert.equal(res.body?.error?.reason, 'REMOTE_COMMIT_MISSING', 'error reason REMOTE_COMMIT_MISSING')
  assert.equal(typeof res.body?.error?.next, 'string')
  assert.ok(res.body?.error?.next.length > 0)
  assert.equal(res.body?.previewId, undefined, 'no context previewId persisted/returned on failed commit lookup')
  const delta = commitPathCalls.length
  assert.equal(delta, 1, 'missing commit /commits/<sha> must be requested exactly ONCE (no retry), got ' + delta + ' (all reqs delta=' + (allRequests - before) + ')')
  assert.equal(nonGetCount, 0, 'all GitHub requests stayed GET-only')
  assert.ok(!res.raw.includes('C:\\Users\\'))
})

test('real GitHub read-only counterexample: nonexistent commit returns HTTP 422 -> reader NOT_FOUND in 1 attempt and service preview 422 REMOTE_COMMIT_MISSING; T07 commit positive control', {timeout: 120000}, async t => {
  const token = resolveAuthToken()
  const base = createFetchTransport({
    timeoutMs: 20000,
    authorization: async () => (token ? (token.startsWith('Bearer ') ? token : 'Bearer ' + token) : null),
  })
  const requests = []
  const transport = async (path, init) => {
    const ans = await base(path)
    requests.push({method: init?.method ?? 'GET', path: String(path), status: ans?.status ?? null})
    return ans
  }
  const reader = createGithubCommitContextReader(transport, {timeoutMs: 20000, maxAttempts: 3})

  const direct = await reader.commit(SLUG, NON_EXISTENT_40)
  assert.equal(direct.ok, false, 'nonexistent commit not ok')
  assert.equal(direct.status, 422, 'real GitHub responds 422 for nonexistent commit SHA, got ' + direct.status)
  assert.equal(direct.reason, 'NOT_FOUND', 'reader reason NOT_FOUND for real GitHub 422, got ' + direct.reason)
  assert.equal(direct.retryable, false)
  assert.equal(direct.attempts, 1, 'real 422 commit must be fetched once without retry, attempts=' + direct.attempts)
  assert.equal(requests.length, 1, 'outer transport audit sees exactly 1 HTTP request, got ' + JSON.stringify(requests))
  assert.equal(requests[0].method, 'GET')

  // Service-level preview with real GitHub transport (audited at transport boundary).
  const dir = makeTemp(t, 't04-422-real-svc-')
  const store = openStore(join(dir, 'data'))
  t.after(() => { try { store.close() } catch {} })
  upsertRepoSlug(store, 'r1', SLUG)
  const sp = sqlitePorts(store)
  // Minimal project + grant row directly so service authorizeProject succeeds offline.
  const nowIso = new Date().toISOString()
  store.transact(store.snapshot().revision, tx => {
    tx.run('INSERT INTO projects(project_id,source_id,record) VALUES(?,?,?)', ['p-422-real', 'local', JSON.stringify({projectId: 'p-422-real', name: 'P422', binding: {repoId: 'r1', rootRef: 'main', revision: 1}, revision: 1, createdBy: 'u422', createdAt: nowIso})])
    tx.run('INSERT INTO versions(project_id,canonical_version,version_id,record) VALUES(?,?,?,?)', ['p-422-real', 'v2.2.0', 'v-422-real', JSON.stringify({projectId: 'p-422-real', versionId: 'v-422-real', canonicalVersion: 'v2.2.0'})])
    tx.run('INSERT INTO grants(project_id,account_id,access) VALUES(?,?,?)', ['p-422-real', 'u422', 'write'])
    return true
  })
  void sp
  const origin = 'http://127.0.0.1:39991'
  const svc = createExchangeContextService({store, projects: sqlitePorts(store).projects, repositories: sqlitePorts(store).repositories, githubTransport: transport}, {origin, readerOptions: {timeoutMs: 20000, maxAttempts: 3}})
  const ctx = {request: {method: 'POST', path: '/api/v1/continuity/exchange/context-preview', origin}, actor: 'u422', traceId: 't-422-real'}
  const beforeSvc = requests.length
  await assert.rejects(
    () => svc.preview(ctx, {projectId: 'p-422-real', versionId: 'v-422-real', repoId: 'r1', ref: 'main', commit: NON_EXISTENT_40, requestId: 't04-422-real-preview'}),
    e => {
      assert.equal(e.status, 422, 'service must reject 422 not ' + e.status)
      assert.equal(e.code, 'NOT_FOUND')
      assert.equal(e.reason, 'REMOTE_COMMIT_MISSING', 'service error reason REMOTE_COMMIT_MISSING, got ' + e.reason)
      return true
    },
  )
  const svcReqs = requests.slice(beforeSvc)
  const commitReqs = svcReqs.filter(r => r.path.includes('/commits/' + NON_EXISTENT_40))
  assert.equal(commitReqs.length, 1, 'service missing commit lookup must issue EXACTLY 1 commit GET (no retry), got ' + JSON.stringify(svcReqs))
  assert.ok(svcReqs.every(r => r.method === 'GET'), 'all real GitHub requests GET-only: ' + JSON.stringify(svcReqs))

  // Positive control: T07 pushed commit still resolves in 1 GET attempt with pinned tree.
  const pos = await reader.commit(SLUG, T07_COMMIT)
  assert.equal(pos.ok, true)
  assert.equal(pos.value.sha, T07_COMMIT)
  assert.equal(pos.value.treeSha, T07_TREE)
  assert.equal(pos.attempts, 1)
  assert.ok(requests.every(r => r.method === 'GET'))
})
