import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'

import {createNew, openKnown, sqlitePorts} from '../../../../../apps/tally-host/src/storage/index.ts'
import {registerRoutes, withCutover, registerMigrations} from '../../../../../apps/tally-host/src/routes/index.ts'
import {serveWeb} from '../../../../../apps/tally-host/src/routes/http.ts'
import {createHost} from '../../../../../apps/tally-host/src/entry.ts'
import {asId} from '../../../../../apps/tally-host/src/ports/index.ts'
import {scryptHasher} from '../../../../../apps/tally-host/src/session/index.ts'
import {CUTOVER, initialize, readState} from '../../../../../apps/tally-host/src/cutover/index.ts'
import {writer} from '../../../../../apps/tally-host/src/cutover/index.ts'
import {createContinuityService} from '../../../../../apps/tally-host/src/continuity/service.ts'
import {continuityRoutes, CONTINUITY_ROUTE_PATHS} from '../../../../../apps/tally-host/src/continuity/routes.ts'
import {tempDir, freePort, seedRegistry} from '../C06/fixtures.mjs'

const scopeBody = (projectId, versionId, extra = {}) => ({projectId, versionId, repoId: 'r1', ref: 'main', ...extra})

async function launchRegisterHost(t, {directory, mode = 'init', port}) {
  const p = port ?? (await freePort())
  const origin = 'http://127.0.0.1:' + p
  const migrations = withCutover(CUTOVER)
  let db
  if (mode === 'init') {
    const created = createNew({directory, namespace: 'tally', migrations})
    assert.equal(created.kind, 'opened', JSON.stringify(created))
    db = created.store
    initialize(db, 'c'.repeat(64))
  } else {
    const opened = openKnown({directory, namespace: 'tally', migrations})
    assert.equal(opened.kind, 'opened', JSON.stringify(opened))
    db = opened.store
  }
  seedRegistry(db, {repoId: 'r1', rootRef: 'ws-main'})
  const fenced = writer(db, readState(db))
  const host = registerRoutes(fenced, {origin, workspacePath: () => null})
  const server = serveWeb(host)
  server.listen(Number(p), '127.0.0.1')
  await once(server, 'listening')
  const stop = async () => {
    try { await new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }) } catch {}
    try { db.close() } catch {}
  }
  t.after(stop)
  return {origin, port: Number(p), host, server, db, stop}
}

async function launchStoreFeedbackHost(t, {directory, mode = 'init', port}) {
  const p = port ?? (await freePort())
  const origin = 'http://127.0.0.1:' + p
  const migrations = registerMigrations()
  let db
  if (mode === 'init') {
    const created = createNew({directory, namespace: 'tally', migrations})
    assert.equal(created.kind, 'opened', JSON.stringify(created))
    db = created.store
  } else {
    const opened = openKnown({directory, namespace: 'tally', migrations})
    assert.equal(opened.kind, 'opened', JSON.stringify(opened))
    db = opened.store
  }
  seedRegistry(db, {repoId: 'r1', rootRef: 'ws-main'})
  const hostPorts = sqlitePorts(db)
  // Wire sessions from createHost mount so real session/CSRF/origin gates run everywhere.
  const app = createHost(
    {clock: {now: () => new Date().toISOString()}, ids: {next: () => asId(randomUUID())}, log: {write: () => {}}, ...hostPorts},
    {
      origin,
      mount: sessions => {
        const realService = createContinuityService({
          store: db, sessions, projects: hostPorts.projects, repositories: hostPorts.repositories,
          approvedRoots: hostPorts.approvedRoots, clock: () => new Date().toISOString(),
        }, {origin})
        return continuityRoutes({service: realService, store: db, sessions, projects: hostPorts.projects})
      },
    },
  )
  const server = serveWeb(app, undefined)
  server.listen(Number(p), '127.0.0.1')
  await once(server, 'listening')
  const stop = async () => {
    try { await new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }) } catch {}
    try { db.close() } catch {}
  }
  t.after(stop)
  return {origin, port: Number(p), host: app, server, db, stop}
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
  const headers = {cookie, origin, 'x-csrf-token': csrf, 'content-type': 'application/json'}
  return {cookie, csrf, accountId: data.session.accountId, headers}
}

async function httpJson(url, init = {}) {
  const r = await fetch(url, init)
  const raw = await r.text()
  let body = null
  try { body = raw ? JSON.parse(raw) : null } catch { body = raw }
  return {status: r.status, body, raw}
}

async function setupProject(origin, auth, name = 'C11 Feedback Project') {
  const post = (path, body) => httpJson(origin + '/api/v1/' + path, {method: 'POST', headers: auth.headers, body: JSON.stringify(body)})
  const createdP = await post('projects', {schemaVersion: 1, action: 'createProject', commandId: randomUUID(), expectedRevision: 0, scope: {kind: 'GLOBAL'}, payload: {name}})
  assert.equal(createdP.status, 202, createdP.raw)
  const projectId = createdP.body.evidenceRefs[0]
  const createdV = await post(`projects/${projectId}/versions`, {schemaVersion: 1, action: 'createVersion', commandId: randomUUID(), expectedRevision: 0, scope: {kind: 'PROJECT', projectId, versionId: null}, payload: {canonicalVersion: 'v2.2.0'}})
  assert.equal(createdV.status, 202, createdV.raw)
  const versionId = createdV.body.evidenceRefs[0]
  const bound = await post(`projects/${projectId}/bindings`, {schemaVersion: 1, action: 'bindProject', commandId: randomUUID(), expectedRevision: 1, scope: {kind: 'PROJECT', projectId, versionId: null}, payload: {repoId: 'r1', rootRef: 'ws-main', executor: 'local-codex', environment: 'local'}})
  assert.equal(bound.status, 202, bound.raw)
  return {projectId, versionId}
}

test('HT1 production registerRoutes mounts C11 endpoints and serves record/summary/export over real HTTP', async t => {
  const dir = tempDir(t, 'c11-reg-')
  const app = await launchRegisterHost(t, {directory: dir + '/data', mode: 'init'})
  const keys = app.host.routes.map(r => r.method + ' ' + r.path)
  for (const expected of [
    'POST /api/v1/continuity/feedback',
    'GET /api/v1/continuity/feedback',
    'POST /api/v1/continuity/feedback/summary',
    'GET /api/v1/continuity/feedback/export',
    'POST /api/v1/continuity/feedback/export',
  ]) assert.ok(keys.includes(expected), 'missing C11 route ' + expected)
  for (const old of CONTINUITY_ROUTE_PATHS) assert.ok(keys.includes('GET ' + old) || keys.includes('POST ' + old), 'old route kept ' + old)

  const auth = await loginHttp(app.origin, 'owner', true)
  const {projectId, versionId} = await setupProject(app.origin, auth)
  const q = new URLSearchParams({projectId, versionId, repoId: 'r1', ref: 'main'}).toString()

  // Anonymous rejected on read and write.
  assert.equal((await httpJson(`${app.origin}/api/v1/continuity/feedback?${q}`)).status, 401)
  assert.equal((await httpJson(`${app.origin}/api/v1/continuity/feedback`, {
    method: 'POST', headers: {'content-type': 'application/json', origin: app.origin}, body: JSON.stringify(scopeBody(projectId, versionId, {outcome: 'success'})),
  })).status, 401)

  const scope = scopeBody(projectId, versionId)
  const postFb = body => httpJson(`${app.origin}/api/v1/continuity/feedback`, {method: 'POST', headers: auth.headers, body: JSON.stringify(body)})

  const ok = await postFb({scope, outcome: 'success', evidenceId: 'ev-ht1-reuse', elementQuery: '列表', elementIds: ['ui.list.page'], matchVerdict: 'hit', reason: '列表元件复用正常', verification: {status: 'PASS', commandId: 'test:web'}})
  assert.equal(ok.status, 200, ok.raw)
  assert.equal(ok.body.kind, 'FEEDBACK_RECORDED')
  assert.equal(ok.body.recorded, true)
  assert.equal(ok.body.record.actor, auth.accountId)

  const nohit = await postFb({scope, outcome: 'success', evidenceId: 'ev-ht1-nohit', elementQuery: '经验回流不存在的元件能力', elementIds: [], matchVerdict: 'no-hit', reason: '无命中需新增候选', verification: {status: 'PASS'}})
  assert.equal(nohit.status, 200, nohit.raw)

  // Duplicate same evidence returns deduplicated and summary count unchanged.
  const dup = await postFb({scope, outcome: 'success', evidenceId: 'ev-ht1-reuse', elementIds: ['ui.list.page'], reason: '重复回交', requestId: randomUUID()})
  assert.equal(dup.status, 200, dup.raw)
  assert.equal(dup.body.deduplicated, true)
  assert.equal(dup.body.recorded, false)

  const sum = await httpJson(`${app.origin}/api/v1/continuity/feedback?${q}`, {headers: auth.headers})
  assert.equal(sum.status, 200, sum.raw)
  assert.equal(sum.body.kind, 'FEEDBACK_SUMMARY')
  assert.equal(sum.body.total, 2)
  assert.equal(sum.body.outcomes.success, 2)
  assert.ok(sum.body.candidateCounts.reuse >= 1)
  assert.ok(sum.body.candidateCounts.new >= 1)
  assert.equal(sum.body.adopted, false)

  const expPost = await httpJson(`${app.origin}/api/v1/continuity/feedback/export`, {
    method: 'POST', headers: auth.headers, body: JSON.stringify({...scope, format: 'json'}),
  })
  assert.equal(expPost.status, 200, expPost.raw)
  assert.equal(expPost.body.kind, 'FEEDBACK_EXPORT')
  assert.equal(expPost.body.format, 'json')
  assert.equal(expPost.body.candidateCount, sum.body.candidates.length)
  assert.equal(expPost.body.published, false)
  const expDoc = JSON.parse(expPost.body.content)
  for (const c of expDoc.candidates) {
    for (const f of ['source', 'applicability', 'reason', 'verification', 'rollback']) assert.ok(c[f], 'export has ' + f)
  }

  const expMdPost = await httpJson(`${app.origin}/api/v1/continuity/feedback/export`, {
    method: 'POST', headers: auth.headers, body: JSON.stringify({...scope, format: 'markdown'}),
  })
  assert.equal(expMdPost.status, 200, expMdPost.raw)
  assert.equal(expMdPost.body.format, 'markdown')
  assert.match(expMdPost.body.mimeType, /^text\/markdown/)
  assert.ok(expMdPost.body.content.trimStart().startsWith('#'))
  assert.ok(!expMdPost.body.content.trimStart().startsWith('{'))
  assert.equal(expMdPost.body.document.format, 'markdown')

  const expGet = await httpJson(`${app.origin}/api/v1/continuity/feedback/export?${q}&format=markdown`, {headers: auth.headers})
  assert.equal(expGet.status, 200, expGet.raw)
  assert.equal(expGet.body.format, 'markdown')
  assert.equal(expGet.body.document.format, 'markdown')
  assert.match(expGet.body.content, /回退/)
  assert.match(expGet.body.content, /适用范围/)

  const expSummaryPost = await httpJson(`${app.origin}/api/v1/continuity/feedback/summary`, {
    method: 'POST', headers: auth.headers, body: JSON.stringify({scope}),
  })
  assert.equal(expSummaryPost.status, 200, expSummaryPost.raw)
  assert.equal(expSummaryPost.body.total, 2)
})

test('HT2 CSRF, Origin, project ACL, cross-project isolation and request conflict enforced over HTTP', async t => {
  const dir = tempDir(t, 'c11-acl-')
  const app = await launchRegisterHost(t, {directory: dir + '/data', mode: 'init'})
  const owner = await loginHttp(app.origin, 'owner', true)
  const {projectId, versionId} = await setupProject(app.origin, owner)
  const scope = scopeBody(projectId, versionId)
  const url = `${app.origin}/api/v1/continuity/feedback`
  const q = new URLSearchParams(scope).toString()

  // Missing CSRF on POST -> 403.
  const noCsrf = await httpJson(url, {
    method: 'POST', headers: {cookie: owner.cookie, origin: app.origin, 'content-type': 'application/json'},
    body: JSON.stringify({scope, outcome: 'success'}),
  })
  assert.equal(noCsrf.status, 403)

  // Evil Origin on GET -> 403; evil Origin on POST -> 403.
  assert.equal((await httpJson(`${url}?${q}`, {headers: {cookie: owner.cookie, origin: 'https://evil.example.com'}})).status, 403)
  assert.equal((await httpJson(url, {
    method: 'POST', headers: {cookie: owner.cookie, origin: 'https://evil.example.com', 'x-csrf-token': owner.csrf, 'content-type': 'application/json'},
    body: JSON.stringify({scope, outcome: 'success'}),
  })).status, 403)

  // Cross-project taskKey -> 422.
  const badTk = await httpJson(url, {
    method: 'POST', headers: owner.headers,
    body: JSON.stringify({scope, outcome: 'success', taskKey: {projectId: 'other-proj', versionId, phase: 'implementation', taskId: 'T1'}}),
  })
  assert.equal(badTk.status, 422)

  // Second user without grant cannot read/write owner's project feedback (404/403).
  app.db.transact(app.db.snapshot().revision, tx => {
    tx.run('INSERT INTO accounts(account_id,name,password_hash,roles,session_epoch,created_at) VALUES(?,?,?,?,?,?)',
      ['acct-outsider-c11', 'outsider-c11', scryptHasher().hash('password-123'), '[]', 0, new Date().toISOString()])
    return true
  })
  const outsider = await loginHttp(app.origin, 'outsider-c11', false)
  assert.notEqual((await httpJson(`${url}?${q}`, {headers: outsider.headers})).status, 200)
  const outPost = await httpJson(url, {method: 'POST', headers: outsider.headers, body: JSON.stringify({scope, outcome: 'success'})})
  assert.ok(outPost.status === 403 || outPost.status === 404, 'outsider write refused, got ' + outPost.status)

  // Same requestId different body -> 409 REQUEST_CONFLICT.
  const reqId = randomUUID()
  assert.equal((await httpJson(url, {method: 'POST', headers: owner.headers, body: JSON.stringify({scope, outcome: 'failure', evidenceId: 'ev-c1', reason: 'A', requestId: reqId})})).status, 200)
  const conflict = await httpJson(url, {method: 'POST', headers: owner.headers, body: JSON.stringify({scope, outcome: 'failure', evidenceId: 'ev-c1', reason: 'B', requestId: reqId})})
  assert.equal(conflict.status, 409)
  assert.equal(conflict.body.error.code, 'REQUEST_CONFLICT')
})

test('HT3 correction-after-failure, false-match and private redaction verified over real HTTP JSON', async t => {
  const dir = tempDir(t, 'c11-e2e-')
  const app = await launchStoreFeedbackHost(t, {directory: dir + '/data', mode: 'init'})
  const owner = await loginHttp(app.origin, 'owner', true)
  const {projectId, versionId} = await setupProject(app.origin, owner)
  const scope = scopeBody(projectId, versionId)
  const url = `${app.origin}/api/v1/continuity/feedback`

  const send = body => httpJson(url, {method: 'POST', headers: owner.headers, body: JSON.stringify(body)})
  const f = await send({scope, outcome: 'failure', taskKey: {projectId, versionId, phase: 'implementation', taskId: 'T9'}, evidenceId: 'ev-e2e-f', elementIds: ['core.draft.sync'], reason: '草稿同步 password=superpw123456 失败 <private>内部复盘</private>', password: 'field-pw-9988', privateNote: '私密批注', verification: {status: 'FAIL'}})
  assert.equal(f.status, 200, f.raw)
  const fm = await send({scope, outcome: 'failure', evidenceId: 'ev-e2e-fm', elementQuery: 'Task DAG页面', elementIds: ['data.text.dedup'], matchVerdict: 'false-match', reason: '把 DAG 页面误判成去重元件'})
  assert.equal(fm.status, 200, fm.raw)
  const c = await send({scope, outcome: 'correction', taskKey: {projectId, versionId, phase: 'implementation', taskId: 'T9'}, evidenceId: 'ev-e2e-f', correctsEventId: f.body.record.feedbackId, reason: '修正脱敏后复验通过', verification: {status: 'PASS'}})
  assert.equal(c.status, 200, c.raw)

  const sum = await httpJson(`${url}?${new URLSearchParams(scope)}`, {headers: owner.headers})
  assert.equal(sum.status, 200)
  assert.equal(sum.body.outcomes.failure, 2)
  assert.equal(sum.body.outcomes.correction, 1)
  assert.equal(sum.body.corrections.correctedFailureCount, 1)
  assert.equal(sum.body.corrections.unresolvedFailureCount, 1)
  assert.ok(!sum.body.candidates.some(x => x.kind === 'reuse' && x.source.feedbackIds.includes(fm.body.record.feedbackId)))
  assert.ok(!sum.raw.includes('superpw123456'))
  assert.ok(!sum.raw.includes('field-pw-9988'))
  assert.ok(!sum.raw.includes('私密批注'))
  assert.ok(!sum.raw.includes('内部复盘'))

  const exp = await httpJson(`${app.origin}/api/v1/continuity/feedback/export`, {
    method: 'POST', headers: owner.headers, body: JSON.stringify({...scope, format: 'markdown'}),
  })
  assert.equal(exp.status, 200)
  assert.ok(!exp.raw.includes('superpw123456'))
  assert.ok(!exp.raw.includes('field-pw-9988'))
  assert.ok(!exp.raw.includes('私密批注'))
})

test('HT4 Store-backed HTTP feedback survives server + SQLite close/reopen and keeps dedupe', async t => {
  const baseDir = tempDir(t, 'c11-restart-')
  const dir = baseDir + '/data'
  const app1 = await launchStoreFeedbackHost(t, {directory: dir, mode: 'init'})
  const owner1 = await loginHttp(app1.origin, 'owner', true)
  const {projectId, versionId} = await setupProject(app1.origin, owner1)
  const scope = scopeBody(projectId, versionId)

  const r1 = await httpJson(`${app1.origin}/api/v1/continuity/feedback`, {
    method: 'POST', headers: owner1.headers,
    body: JSON.stringify({scope, outcome: 'success', evidenceId: 'ev-restart-1', elementIds: ['ui.dag.page'], reason: '重启前成功', verification: {status: 'PASS'}}),
  })
  assert.equal(r1.status, 200, r1.raw)
  await app1.stop()

  const app2 = await launchStoreFeedbackHost(t, {directory: dir, mode: 'open'})
  // Re-login after restart (password account row persisted).
  const owner2 = await loginHttp(app2.origin, 'owner', false)
  const sum = await httpJson(`${app2.origin}/api/v1/continuity/feedback?${new URLSearchParams(scope)}`, {headers: owner2.headers})
  assert.equal(sum.status, 200, sum.raw)
  assert.equal(sum.body.total, 1)
  assert.equal(sum.body.records[0].reason, '重启前成功')

  const dup = await httpJson(`${app2.origin}/api/v1/continuity/feedback`, {
    method: 'POST', headers: owner2.headers,
    body: JSON.stringify({scope, outcome: 'success', evidenceId: 'ev-restart-1', reason: '重启后重复回交同一证据'}),
  })
  assert.equal(dup.status, 200, dup.raw)
  assert.equal(dup.body.deduplicated, true)
  const sum2 = await httpJson(`${app2.origin}/api/v1/continuity/feedback?${new URLSearchParams(scope)}`, {headers: owner2.headers})
  assert.equal(sum2.body.total, 1)
})

test('HT5 invalid inputs over HTTP return 4xx Refusal envelope and never leak secrets or dispatch work', async t => {
  const dir = tempDir(t, 'c11-neg-')
  const app = await launchStoreFeedbackHost(t, {directory: dir + '/data', mode: 'init'})
  const owner = await loginHttp(app.origin, 'owner', true)
  const {projectId, versionId} = await setupProject(app.origin, owner)
  const scope = scopeBody(projectId, versionId)
  const url = `${app.origin}/api/v1/continuity/feedback`

  const badCases = [
    [{scope, outcome: 'delivered-done'}, 422],
    [{scope, outcome: 'success', sourceSha: 'badsha'}, 422],
    [{scope: {...scope, projectId: 'other'}, outcome: 'success'}, 404],
    [{scope: {...scope, projectId: 'missing-p-999', versionId: 'v-x'}, outcome: 'success'}, 404],
    [{...scope, outcome: 'success', verification: {status: 'FAIL'}}, 422],
  ]
  for (const [body, expectedStatus] of badCases) {
    const r = await httpJson(url, {method: 'POST', headers: owner.headers, body: JSON.stringify(body)})
    assert.equal(r.status, expectedStatus, `expected ${expectedStatus} for ${JSON.stringify(body)} got ${r.status} ${r.raw}`)
    assert.ok(r.body && r.body.error && typeof r.body.error.code === 'string')
    assert.ok(r.body.error.traceId)
  }

  // Invalid scope version -> 422 VERSION_UNKNOWN.
  const badV = await httpJson(url, {method: 'POST', headers: owner.headers, body: JSON.stringify({...scope, versionId: 'v-none', outcome: 'success'})})
  assert.equal(badV.status, 422)
  assert.equal(badV.body.error.code, 'VERSION_UNKNOWN')

  // XSS payload is stored only as inert redacted/escaped text in JSON (never executed or HTML-rendered by API).
  const xss = '<img src=x onerror=window.__c11pwn=1>'
  const x = await httpJson(url, {method: 'POST', headers: owner.headers, body: JSON.stringify({scope, outcome: 'unconfirmed', evidenceId: 'ev-xss', reason: xss})})
  assert.equal(x.status, 200)
  const sum = await httpJson(`${url}?${new URLSearchParams(scope)}`, {headers: owner.headers})
  assert.equal(sum.status, 200)
  assert.ok(sum.raw.includes(xss), 'text retained as data in JSON string')
  assert.ok(x.body.summary.dispatched === false && x.body.summary.executed === false)
  assert.equal(Number(app.db.select('SELECT count(*) AS n FROM attempts', [], 1)[0].n), 0, 'no fake attempts dispatched')
})
