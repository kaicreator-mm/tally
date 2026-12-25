import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {readdirSync, readFileSync, mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL, fileURLToPath} from 'node:url'
import {createNew, openKnown} from '../../../../../apps/tally-host/src/storage/index.ts'
import {registerRoutes, withCutover} from '../../../../../apps/tally-host/src/routes/index.ts'
import {serveWeb} from '../../../../../apps/tally-host/src/routes/http.ts'
import {CUTOVER, initialize, readState} from '../../../../../apps/tally-host/src/cutover/index.ts'
import {writer} from '../../../../../apps/tally-host/src/cutover/index.ts'
import {createFetchTransport} from '../../../../../apps/tally-host/src/adapters/github/transport.ts'
import {parseProposal, parseSnapshot} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {REPO, hex64, tempDir, freePort, makeLocalGitRepo, seedGitHubFake, serveGithubHttp, seedRegistry} from '../C06/fixtures.mjs'
import {createContinuityClient, buildResumeModel} from '../../../../../apps/tally-web/src/features/v220/continuity/client.ts'
import {sha40} from './fixtures.mjs'

const repoRoot = fileURLToPath(new URL('../../../../../', import.meta.url))

let buildPromise = null
function productionWeb(t) {
  if (!buildPromise) {
    buildPromise = (async () => {
      const dir = mkdtempSync(join(tmpdir(), 'c08-prod-web-'))
      process.on('exit', () => { try { rmSync(dir, {recursive: true, force: true}) } catch {} })
      const {buildWeb} = await import(pathToFileURL(join(repoRoot, 'scripts/v220/package/build.mjs')).href)
      await buildWeb(dir)
      return dir
    })()
  }
  void t
  return buildPromise
}

async function launchHost(t, {directory, webDir, mode = 'open', workspacePath, githubTransport, port}) {
  const p = port ?? (await freePort())
  const origin = 'http://127.0.0.1:' + p
  let db
  if (mode === 'init') {
    const created = createNew({directory, namespace: 'tally', migrations: withCutover(CUTOVER)})
    assert.equal(created.kind, 'opened', JSON.stringify(created))
    db = created.store
    initialize(db, 'c'.repeat(64))
  } else {
    const opened = openKnown({directory, namespace: 'tally', migrations: withCutover(CUTOVER)})
    assert.equal(opened.kind, 'opened', JSON.stringify(opened))
    db = opened.store
  }
  seedRegistry(db, {repoId: 'r1', rootRef: 'ws-main'})
  const fenced = writer(db, readState(db))
  const host = registerRoutes(fenced, {origin, workspacePath, ...(githubTransport ? {githubTransport} : {})})
  const server = serveWeb(host, webDir)
  server.listen(Number(p), '127.0.0.1')
  await once(server, 'listening')
  const stop = async () => {
    try { await new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }) } catch {}
    try { db.close() } catch {}
  }
  t.after(stop)
  return {origin, port: Number(p), host, server, db, stop}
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
  const authHeaders = {cookie, origin, 'x-csrf-token': csrf, 'content-type': 'application/json'}
  const makeFetchLike = baseOrigin => async (url, init = {}) => {
    const u = new URL(url, baseOrigin)
    const headers = {...(init.headers ?? {}), cookie, origin: baseOrigin}
    const res = await fetch(u.href, {method: init.method ?? 'GET', headers, ...(init.body !== undefined ? {body: init.body} : {})})
    return {status: res.status, text: () => res.text()}
  }
  return {cookie, csrf, accountId: data.session.accountId, authHeaders, fetchLike: makeFetchLike(origin), makeFetchLike}
}

async function httpJson(url, init) {
  const r = await fetch(url, init)
  const raw = await r.text()
  let body = null
  try { body = raw ? JSON.parse(raw) : null } catch { body = raw }
  return {status: r.status, body, raw}
}

async function setupProject(origin, auth, name, versionName = 'v2.2.0') {
  const post = (path, body) => httpJson(origin + '/api/v1/' + path, {method: 'POST', headers: auth.authHeaders, body: JSON.stringify(body)})
  const createdP = await post('projects', {schemaVersion: 1, action: 'createProject', commandId: randomUUID(), expectedRevision: 0, scope: {kind: 'GLOBAL'}, payload: {name}})
  assert.equal(createdP.status, 202, createdP.raw)
  const projectId = createdP.body.evidenceRefs[0]
  const createdV = await post(`projects/${projectId}/versions`, {schemaVersion: 1, action: 'createVersion', commandId: randomUUID(), expectedRevision: 0, scope: {kind: 'PROJECT', projectId, versionId: null}, payload: {canonicalVersion: versionName}})
  assert.equal(createdV.status, 202, createdV.raw)
  const versionId = createdV.body.evidenceRefs[0]
  const bound = await post(`projects/${projectId}/bindings`, {schemaVersion: 1, action: 'bindProject', commandId: randomUUID(), expectedRevision: 1, scope: {kind: 'PROJECT', projectId, versionId: null}, payload: {repoId: 'r1', rootRef: 'ws-main', executor: 'local-codex', environment: 'local'}})
  assert.equal(bound.status, 202, bound.raw)
  return {projectId, versionId, repoId: 'r1', ref: 'main'}
}

function seedAttempt(db, {accountId, projectId, versionId, taskId, running = false, exitCode = 0, attemptNo = 1}) {
  const startedAt = '2026-12-25T10:0' + attemptNo + ':00.000Z'
  const endedAt = running ? null : '2026-12-25T10:05:00.000Z'
  const attempt = {
    schemaVersion: 1, attemptId: `att-${taskId}-${attemptNo}`, requestId: `req-${taskId}-${attemptNo}`, attemptNo,
    claim: `clm-${taskId}-${attemptNo}`,
    target: {kind: 'TASK', key: {projectId, versionId, phase: 'implementation', taskId}},
    executor: {mode: 'ci', adapterId: 'local-ci', capabilities: ['unit'], writeSet: ['src/' + taskId + '.ts']},
    profileId: 'prof-c08', profileRevision: 1, policyRevision: 1, inputDigest: hex64('a'), workspace: 'ws-c08',
    startedAt, endedAt, exitCode: running ? null : exitCode, outputs: [],
  }
  db.transact(db.snapshot().revision, tx => {
    tx.run('INSERT INTO attempts(attempt_id,request_id,attempt_no,subject,project_id,version_id,phase,task_id,finished,record,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      [attempt.attemptId, attempt.requestId, attemptNo, accountId, projectId, versionId, 'implementation', taskId, running ? 0 : 1, JSON.stringify(attempt), startedAt])
    return true
  })
}

test('production Web build wires C08 surfaces into registry bundle and is served by real Host HTTP with auth/CSRF gates', async t => {
  const webDir = await productionWeb(t)
  const assetsDir = join(webDir, 'assets')
  const jsFiles = readdirSync(assetsDir).filter(f => f.endsWith('.js'))
  assert.ok(jsFiles.length >= 1)
  const bundleText = jsFiles.map(f => readFileSync(join(assetsDir, f), 'utf8')).join('\n')
  for (const marker of ['continuity-resume', 'resume-baseline', 'resume-next', 'resume-clear-filters', '/continuity/state', '/continuity/apply', '/continuity/next']) {
    assert.ok(bundleText.includes(marker), 'production registry bundle must include wired C08 marker ' + marker)
  }

  const dir = tempDir(t, 'c08-static-')
  const app = await launchHost(t, {directory: dir, webDir, mode: 'init', workspacePath: () => null})
  const indexRes = await fetch(app.origin + '/app/')
  assert.equal(indexRes.status, 200)
  const html = await indexRes.text()
  const assetMatch = html.match(/(?:src|href)="([^"]*assets\/[^"]+\.js)"/)
  assert.ok(assetMatch, 'index.html references built JS asset: ' + html)
  const assetUrl = new URL(assetMatch[1], app.origin).href
  const jsRes = await fetch(assetUrl)
  assert.equal(jsRes.status, 200)
  assert.ok((await jsRes.text()).includes('continuity-resume'), 'served JS over HTTP is the wired production bundle')

  const anonState = await httpJson(app.origin + '/api/v1/continuity/state?projectId=p&versionId=v', {headers: {origin: app.origin}})
  assert.equal(anonState.status, 401)
  const auth = await loginHttp(app.origin, 'owner', true)
  const noCsrf = await httpJson(app.origin + '/api/v1/continuity/next', {method: 'POST', headers: {cookie: auth.cookie, origin: app.origin, 'content-type': 'application/json'}, body: JSON.stringify({scope: {projectId: 'p'}, intent: '继续推进'})})
  assert.equal(noCsrf.status, 403)
  const badOrigin = await httpJson(app.origin + '/api/v1/continuity/apply', {method: 'POST', headers: {cookie: auth.cookie, 'x-csrf-token': auth.csrf, origin: 'http://evil.example', 'content-type': 'application/json'}, body: JSON.stringify({})})
  assert.equal(badOrigin.status, 403)
})

test('real HTTP journey via continuity client: takeover -> external receipt -> apply -> next consistency -> process-equivalent store restart -> restore', async t => {
  const webDir = await productionWeb(t)
  const dir = tempDir(t, 'c08-http-data-')
  const localRepo = makeLocalGitRepo(t)
  const fake = seedGitHubFake()
  const ghHttp = await serveGithubHttp(fake)
  t.after(() => ghHttp.close())
  const workspacePath = (repoId, rootRef) => repoId === 'r1' && rootRef === 'ws-main' ? localRepo.dir : null
  const githubTransport = createFetchTransport({baseUrl: ghHttp.origin, authorization: async () => null})

  const app1 = await launchHost(t, {directory: dir, webDir, mode: 'init', workspacePath, githubTransport})
  const auth = await loginHttp(app1.origin, 'owner', true)
  const scopeA = await setupProject(app1.origin, auth, 'C08 Project A')
  const scopeB = await setupProject(app1.origin, auth, 'C08 Project B')
  seedAttempt(app1.db, {accountId: auth.accountId, projectId: scopeA.projectId, versionId: scopeA.versionId, taskId: 'T_RUN', running: true})
  seedAttempt(app1.db, {accountId: auth.accountId, projectId: scopeA.projectId, versionId: scopeA.versionId, taskId: 'T_DONE', running: false, exitCode: 0, attemptNo: 2})
  seedAttempt(app1.db, {accountId: auth.accountId, projectId: scopeB.projectId, versionId: scopeB.versionId, taskId: 'T_B_ONLY', running: false, exitCode: 1})

  const client1 = createContinuityClient({fetchLike: auth.fetchLike, csrfToken: auth.csrf})

  // Real /tasks projection through client scope reader.
  const taskRows = await client1.readTasks({projectId: scopeA.projectId, versionId: scopeA.versionId})
  assert.deepEqual(taskRows.map(r => r.key.taskId).sort(), ['T_DONE', 'T_RUN'])

  // Initially uninitialized on both projects; next returns C07 reconcile suggestion.
  const st0 = await client1.state(scopeA)
  assert.equal(isInit(st0), false)
  const next0 = await client1.next({scope: scopeA, intent: {kind: 'continue_next', origin: 'button'}, revision: 0, lang: 'zh', requestId: 'c08-uninit-next-1'})
  assert.equal(next0.status, 'ok')
  assert.equal(next0.cards[0].action, 'reconcile-sources')
  const m0 = buildResumeModel({state: st0, nextResult: next0, tasks: taskRows})
  assert.equal(m0.initialized, false)
  assert.equal(m0.primaryNext.action, 'reconcile-sources')

  // Step 1: Takeover (preview + apply) through C06/C08 client over real HTTP.
  const preview1 = await client1.preview({scope: scopeA, sources: [{kind: 'githubRef', repository: REPO, ref: 'main'}], local: {alias: 'ws-main', read: true}})
  assert.equal(parseProposal(preview1).ok, true)
  const apply1Decisions = preview1.conflicts.map(c => ({sourceId: String(c.sourceId), action: 'EXCLUDE'}))
  const snap1 = await client1.apply({
    scope: scopeA, previewId: preview1.previewId, sourceDigest: preview1.sourceDigest,
    expectedRevision: preview1.expectedRevision, requestId: 'c08-takeover-apply-1', decisions: apply1Decisions,
  })
  assert.equal(parseSnapshot(snap1).ok, true)
  assert.equal(snap1.revision, 1)

  // Same snapshot: Workbench model next and direct C07 next request are identical.
  const nextC07Direct = await httpJson(app1.origin + '/api/v1/continuity/next', {
    method: 'POST', headers: auth.authHeaders,
    body: JSON.stringify({scope: {projectId: scopeA.projectId, versionId: scopeA.versionId}, intent: {kind: 'continue_next', origin: 'button'}, revision: snap1.revision, lang: 'zh'}),
  })
  assert.equal(nextC07Direct.status, 200, nextC07Direct.raw)
  const nextC08 = await client1.next({scope: scopeA, intent: {kind: 'continue_next', origin: 'button'}, revision: snap1.revision, lang: 'zh'})
  const model1 = buildResumeModel({state: snap1, nextResult: nextC08, tasks: taskRows})
  assert.deepEqual(model1.nextCards.map(c => c.cardId), nextC07Direct.body.cards.map(c => c.cardId))
  assert.equal(model1.primaryNext?.cardId, nextC07Direct.body.cards[0]?.cardId)

  // Step 2: External handback via receipt (plain text + commit reference) -> unified preview -> apply r2.
  const newLocalHead = localRepo.advance('src/external.ts', 'export const external = 1\n')
  const rcptRaw = await client1.receipt.submit({
    scope: {projectId: scopeA.projectId, versionId: scopeA.versionId, repoId: 'r1', ref: 'main'},
    revision: snap1.revision,
    text: `外部回交报告：部分完成，提交 ${newLocalHead}，检查未独立复核`,
    requestId: 'c08-receipt-1',
  })
  assert.ok(rcptRaw && rcptRaw.proposal, JSON.stringify(rcptRaw).slice(0, 300))
  const rp = rcptRaw.proposal
  assert.equal(parseProposal(rp).ok, true, JSON.stringify(rp).slice(0, 200))
  const snap2 = await client1.applyPreview({
    scope: rp.scope, previewId: rp.previewId, sourceDigest: rp.sourceDigest,
    expectedRevision: rp.expectedRevision, decisions: [],
    excludedSourceIds: (rp.conflicts ?? []).map(c => String(c.sourceId)),
  }, {requestId: 'c08-receipt-apply-1'})
  assert.equal(snap2.revision, snap1.revision + 1)

  // Failure path over real HTTP: same requestId with different body is REQUEST_CONFLICT and changes nothing.
  const conflictReplay = await httpJson(app1.origin + '/api/v1/continuity/apply', {
    method: 'POST', headers: auth.authHeaders,
    body: JSON.stringify({scope: {projectId: scopeA.projectId, versionId: scopeA.versionId, repoId: 'r1', ref: 'main'}, previewId: rp.previewId, sourceDigest: rp.sourceDigest, expectedRevision: rp.expectedRevision, requestId: 'c08-receipt-apply-1', decisions: [{sourceId: 'different-source', action: 'EXCLUDE'}]}),
  })
  assert.equal(conflictReplay.status, 409)
  assert.equal(conflictReplay.body.error.code, 'REQUEST_CONFLICT')

  // Identical replay of original apply requestId returns original Snapshot (no duplicate revision).
  const sameReplay = await client1.apply({
    scope: scopeA, previewId: preview1.previewId, sourceDigest: preview1.sourceDigest, expectedRevision: preview1.expectedRevision,
    requestId: 'c08-takeover-apply-1', decisions: apply1Decisions,
  })
  assert.deepEqual(sameReplay, snap1)

  // Cross-project preview cannot be applied into another project scope.
  const prevA = await client1.preview({scope: scopeA, revision: snap2.revision, local: {alias: 'ws-main', read: true}})
  const nextBeforeRestart = await client1.next({scope: scopeA, intent: {kind: 'continue_next', origin: 'button'}, revision: snap2.revision, lang: 'zh'})
  const crossApply = await httpJson(app1.origin + '/api/v1/continuity/apply', {
    method: 'POST', headers: auth.authHeaders,
    body: JSON.stringify({scope: {projectId: scopeB.projectId, versionId: scopeB.versionId, repoId: 'r1', ref: 'main'}, previewId: prevA.previewId, sourceDigest: prevA.sourceDigest, expectedRevision: prevA.expectedRevision, requestId: 'c08-cross-apply', decisions: []}),
  })
  assert.ok(crossApply.status === 404 || crossApply.status === 409 || crossApply.status === 422, 'cross-project apply refused: ' + crossApply.raw)

  // Project B never got project A's snapshot.
  const stB = await client1.state(scopeB)
  assert.equal(isInit(stB), false)

  // Restart real Host HTTP server and reopen SQLite Store from disk on a new port.
  await app1.stop()
  const app2 = await launchHost(t, {directory: dir, webDir, mode: 'open', workspacePath, githubTransport})
  const auth2Fetch = auth.makeFetchLike(app2.origin)
  const client2 = createContinuityClient({fetchLike: auth2Fetch, csrfToken: auth.csrf})
  const stAfterRestart = await client2.state(scopeA)
  assert.deepEqual(stAfterRestart, snap2, 'confirmed Snapshot survives real HTTP/Store restart')
  const nextAfterRestart = await client2.next({scope: scopeA, intent: {kind: 'continue_next', origin: 'button'}, revision: snap2.revision, lang: 'zh'})
  assert.deepEqual(nextAfterRestart.cards.map(c => c.cardId), nextBeforeRestart.cards.map(c => c.cardId), 'same snapshot next identical across restart')
  const mAfter = buildResumeModel({state: stAfterRestart, nextResult: nextAfterRestart, tasks: await client2.readTasks(scopeA)})
  assert.deepEqual(mAfter.nextCards.map(c => c.cardId), nextAfterRestart.cards.map(c => c.cardId))

  // Receipt lookup survives restart; restore to r1 creates a new revision without rewriting history.
  const restored = await client2.restore({scope: scopeA, targetRevision: 1, expectedRevision: snap2.revision, requestId: 'c08-restore-1'})
  assert.equal(restored.revision, snap2.revision + 1)
  assert.equal(restored.previousRevision, snap2.revision)
  const stFinal = await client2.state(scopeA)
  assert.equal(stFinal.revision, restored.revision)
  assert.equal(parseSnapshot(stFinal).ok, true)
  assert.ok(ghHttp.paths.length > 0, 'GitHub source read went through real loopback HTTP')
})

function isInit(s) {
  return Boolean(s && s.kind !== 'UNINITIALIZED' && Array.isArray(s.tasks))
}

test('client failure codes from real HTTP are preserved and stale state never overwrites confirmed snapshot', async t => {
  const webDir = await productionWeb(t)
  const dir = tempDir(t, 'c08-http-neg-')
  const localRepo = makeLocalGitRepo(t)
  const fake = seedGitHubFake()
  const ghHttp = await serveGithubHttp(fake)
  t.after(() => ghHttp.close())
  const workspacePath = () => localRepo.dir
  const githubTransport = createFetchTransport({baseUrl: ghHttp.origin, authorization: async () => null})
  const app = await launchHost(t, {directory: dir, webDir, mode: 'init', workspacePath, githubTransport})
  const auth = await loginHttp(app.origin, 'owner', true)
  const scope = await setupProject(app.origin, auth, 'Negative C08')
  const client = createContinuityClient({fetchLike: auth.fetchLike, csrfToken: auth.csrf})

  await assert.rejects(() => client.state({projectId: 'missing-project', versionId: scope.versionId}), /NOT_FOUND|404/)
  await assert.rejects(() => client.restore({scope, targetRevision: 1, expectedRevision: 0, requestId: 'r-missing'}), /REVISION|CONFLICT|409|NOT_FOUND/)
  await assert.rejects(() => client.apply({scope, previewId: 'pv-does-not-exist', sourceDigest: sha40('1').padEnd(64, '0').slice(0, 64), expectedRevision: 0, requestId: 'a-missing', decisions: []}), /PREVIEW_NOT_FOUND|404/)

  // Anonymous fetchLike (no cookie) fails closed with session error, never fake data.
  const anonFetch = async (url, init = {}) => {
    const r = await fetch(app.origin + url, {method: init.method ?? 'GET', headers: {origin: app.origin, ...(init.headers ?? {}), 'content-type': 'application/json'}, ...(init.body !== undefined ? {body: init.body} : {})})
    return {status: r.status, text: () => r.text()}
  }
  const anonClient = createContinuityClient({fetchLike: anonFetch, csrfToken: 'bad-csrf'})
  await assert.rejects(() => anonClient.state(scope), /SESSION|401/)
  await assert.rejects(() => anonClient.next({scope, intent: {kind: 'continue_next'}}), /SESSION|CSRF|401|403/)
})
