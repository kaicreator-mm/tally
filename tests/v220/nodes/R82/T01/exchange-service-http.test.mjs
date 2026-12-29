import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

import {createRcloneAdapter} from '../../../../../apps/tally-host/src/adapters/rclone/index.ts'
import {createExchangeService} from '../../../../../apps/tally-host/src/continuity/exchange/service.ts'
import {sqlitePorts} from '../../../../../apps/tally-host/src/storage/index.ts'
import {scryptHasher} from '../../../../../apps/tally-host/src/session/index.ts'
import {EXCHANGE_ROUTE_PATHS} from '../../../../../apps/tally-host/src/continuity/exchange/routes.ts'
import {makeTemp, openStore, launchHttpHost, loginClient, createProjectWithVersion, makeFakeRemoteRunner} from './helpers.mjs'

function exchangeConfig(dir, fake, extra = {}) {
  return {
    executable: process.platform==='win32'?'C:\\HostApproved\\rclone.exe':'/opt/Host Approved/rclone',
    runner: fake.runner,
    roots: [
      {remoteKey: 'drive_main', rootKey: 'exchange', label: 'Drive Exchange', target: 'drive:AgentExchange', mode: 'readwrite'},
      {remoteKey: 'external_data', rootKey: 'readonly-set', label: 'External read-only data', target: 'drive:MTPruning', mode: 'readonly', readOnly: true, external: true},
      {remoteKey: 'restricted', rootKey: 'other-project-only', label: 'Restricted root', target: 'drive:Restricted', mode: 'readwrite', allowedProjectIds: ['project-that-does-not-exist']},
    ],
    staging: {work: join(dir, 'staging-work')},
    stagingRoot: join(dir, 'private-staging'),
    ...extra,
  }
}

async function insertAccount(store, name, password, grants = []) {
  const accountId = 'acct-' + randomUUID().slice(0, 12)
  store.transact(store.snapshot().revision, tx => {
    tx.run('INSERT INTO accounts(account_id,name,password_hash,roles,session_epoch,created_at) VALUES(?,?,?,?,?,?)',
      [accountId, name, scryptHasher().hash(password), JSON.stringify(['member']), 0, new Date().toISOString()])
    for (const g of grants) tx.run('INSERT INTO grants(project_id,account_id,access) VALUES(?,?,?)', [g.projectId, accountId, g.access])
    return true
  })
  return accountId
}

test('exchange routes are mounted, enforce session/CSRF/origin and reject paths, connection strings and commands over HTTP', async t => {
  const dir = makeTemp(t, 't01-http-sec-')
  const store = openStore(join(dir, 'data'))
  const fake = makeFakeRemoteRunner()
  const app = await launchHttpHost(t, {store, exchange: exchangeConfig(dir, fake)})
  const owner = await loginClient(app.origin, 't01owner', true)
  const {projectId, versionId, scope} = await createProjectWithVersion(owner, 'T01 Security Project')

  const keys = app.host.routes.map(r => r.method + ' ' + r.path)
  for (const expected of EXCHANGE_ROUTE_PATHS) assert.ok(keys.includes(expected), 'missing mounted route ' + expected)

  const noSession = await owner.post('/api/v1/continuity/exchange/probe', {...scope, remoteKey: 'drive_main', rootKey: 'exchange'}, {headers: {'content-type': 'application/json'}})
  assert.equal(noSession.status, 401)
  const badCsrf = await owner.post('/api/v1/continuity/exchange/probe', {...scope, remoteKey: 'drive_main', rootKey: 'exchange'}, {headers: {cookie: owner.cookie, 'x-csrf-token': 'wrong', origin: app.origin, 'content-type': 'application/json'}})
  assert.equal(badCsrf.status, 403)
  const badOrigin = await owner.post('/api/v1/continuity/exchange/probe', {...scope, remoteKey: 'drive_main', rootKey: 'exchange'}, {headers: {...owner.headers, origin: 'http://evil.example'}})
  assert.equal(badOrigin.status, 403)

  const forbiddenFields = [
    {path: 'D:\\secret'}, {localPath: '/etc/passwd'}, {rootPath: 'C:\\Users\\real'}, {executable: 'C:\\evil.exe'},
    {command: 'rclone sync --delete'}, {argv: ['sync']}, {args: ['--config', 'x']}, {remote: 'drive:RawTarget'},
    {url: 'https://drive.google.com'}, {connectionString: 'token=secret'}, {actor: 'spoof'}, {verifier: 'spoof'},
    {status: 'READY'}, {staging: 'C:\\staging'}, {cwd: 'C:\\'}, {env: {RCLONE_CONFIG: 'x'}}, {configPath: 'x'},
  ]
  for (const extra of forbiddenFields) {
    const r = await owner.post('/api/v1/continuity/exchange/probe', {...scope, remoteKey: 'drive_main', rootKey: 'exchange', ...extra})
    assert.equal(r.status, 400, 'expected 400 for ' + JSON.stringify(extra) + ' got ' + r.status + ' ' + r.raw)
    assert.ok(r.body?.error?.code)
    assert.ok(!r.raw.includes('C:\\Users\\real') && !r.raw.includes('token=secret'), 'must not echo raw secrets/paths')
    const b = await owner.post('/api/v1/continuity/exchange/bind', {
      ...scope, remoteKey: 'drive_main', rootKey: 'exchange', direction: 'outbox', pollEnabled: false,
      requestId: 'bad-' + randomUUID(), revision: 0, ...extra,
    })
    assert.equal(b.status, 400, 'bind expected 400 for ' + JSON.stringify(extra) + ' got ' + b.status)
  }

  const opts = await owner.get('/api/v1/continuity/exchange/options?projectId=' + encodeURIComponent(projectId))
  assert.equal(opts.status, 200, opts.raw)
  assert.ok(Array.isArray(opts.body.items))
  assert.ok(opts.body.items.some(x => x.remoteKey === 'drive_main' && x.rootKey === 'exchange'))
  assert.ok(!opts.raw.includes('drive:AgentExchange'), 'options must not expose remote target binding: ' + opts.raw)
  assert.ok(!opts.raw.includes('drive:MTPruning'), 'options must not expose remote target binding')
  assert.ok(!opts.raw.includes(dir), 'options must not expose local directory')
  assert.ok(!opts.raw.includes('C:\\HostApproved'), 'options must not expose executable path')

  // Unconfigured root gets actionable sanitized error with next step and repair actions.
  const unconf = await owner.post('/api/v1/continuity/exchange/probe', {...scope, remoteKey: 'unknown_remote', rootKey: 'exchange'})
  assert.equal(unconf.status, 422, unconf.raw)
  assert.equal(unconf.body.error.code, 'UNCONFIGURED')
  assert.equal(typeof unconf.body.error.next, 'string')
  assert.ok(unconf.body.error.next.length > 0)
  assert.ok(Array.isArray(unconf.body.error.actions) && unconf.body.error.actions.length > 0)
  assert.ok(!unconf.raw.includes(dir))
})

test('probe, bind, project/version mapping, read-only roots, idempotency, CAS and restart recovery on real Store', async t => {
  const dir = makeTemp(t, 't01-bind-restart-')
  const dbDir = join(dir, 'data')
  const store = openStore(dbDir)
  const fake = makeFakeRemoteRunner()
  const cfg = exchangeConfig(dir, fake)
  let app = await launchHttpHost(t, {store, exchange: cfg, closeStore: false})
  const owner = await loginClient(app.origin, 't01owner', true)
  const p1 = await createProjectWithVersion(owner, 'T01 Project One')
  const p2 = await createProjectWithVersion(owner, 'T01 Project Two')

  // Probe read-only root and read/write root; bind rejects outbox to read-only root but allows inbox/read-only mapping.
  const pr = await owner.post('/api/v1/continuity/exchange/probe', {...p1.scope, remoteKey: 'drive_main', rootKey: 'exchange'})
  assert.equal(pr.status, 200, pr.raw)
  assert.match(String(pr.body.version), /1\.75\.1/)
  assert.equal(pr.body.policy.canWrite, true)
  assert.equal(pr.body.policy.readOnly, false)

  const roOutbox = await owner.post('/api/v1/continuity/exchange/bind', {
    ...p1.scope, remoteKey: 'external_data', rootKey: 'readonly-set', direction: 'outbox', pollEnabled: false,
    requestId: 'bind-ro-outbox', revision: 0,
  })
  assert.equal(roOutbox.status, 422, roOutbox.raw)
  assert.equal(roOutbox.body.error.code, 'DENIED')
  assert.ok(roOutbox.body.error.readOnly === true || roOutbox.body.error.reason === 'READ_ONLY')
  assert.equal(typeof roOutbox.body.error.next, 'string')

  const roInbox = await owner.post('/api/v1/continuity/exchange/bind', {
    ...p1.scope, remoteKey: 'external_data', rootKey: 'readonly-set', direction: 'inbox', pollEnabled: false,
    requestId: 'bind-ro-inbox', revision: 0,
  })
  assert.equal(roInbox.status, 200, roInbox.raw)
  assert.equal(roInbox.body.readOnly, true)
  assert.equal(roInbox.body.accessMode, 'readonly')
  assert.equal(roInbox.body.external, true)
  assert.ok(!JSON.stringify(roInbox.body).includes(dir))

  const bindBody = {...p1.scope, remoteKey: 'drive_main', rootKey: 'exchange', direction: 'outbox', pollEnabled: false, requestId: 'bind-req-1', revision: 0}
  const b1 = await owner.post('/api/v1/continuity/exchange/bind', bindBody)
  assert.equal(b1.status, 200, b1.raw)
  assert.ok(b1.body.mappingId)
  assert.equal(b1.body.revision, 1)
  assert.equal(b1.body.pollEnabled, false)
  assert.equal(b1.body.direction, 'outbox')
  assert.equal(b1.body.projectId ?? b1.body.scope.projectId, p1.scope.projectId)
  assert.ok(!JSON.stringify(b1.body).includes('drive:AgentExchange'))
  assert.ok(!JSON.stringify(b1.body).includes('C:\\HostApproved'))

  // Replay same requestId + same body returns same receipt/mapping; different body conflicts.
  const replay = await owner.post('/api/v1/continuity/exchange/bind', bindBody)
  assert.equal(replay.status, 200, replay.raw)
  assert.equal(replay.body.mappingId, b1.body.mappingId)
  assert.equal(replay.body.revision, 1)
  const reqConflict = await owner.post('/api/v1/continuity/exchange/bind', {...bindBody, pollEnabled: true})
  assert.equal(reqConflict.status, 409, reqConflict.raw)

  // Update with mappingId and current revision; stale revision conflicts; polling never starts a background timer in T01.
  const callsBeforeUpdate = fake.calls.length
  const upd = await owner.post('/api/v1/continuity/exchange/bind', {
    ...bindBody, mappingId: b1.body.mappingId, pollEnabled: true, revision: 1, requestId: 'bind-req-2',
  })
  assert.equal(upd.status, 200, upd.raw)
  assert.equal(upd.body.mappingId, b1.body.mappingId)
  assert.equal(upd.body.revision, 2)
  assert.equal(upd.body.pollEnabled, true)
  await new Promise(r => setTimeout(r, 120))
  assert.equal(fake.calls.length, callsBeforeUpdate, 'T01 bind must not start polling or remote I/O')

  const stale = await owner.post('/api/v1/continuity/exchange/bind', {
    ...bindBody, mappingId: b1.body.mappingId, pollEnabled: false, revision: 0, requestId: 'bind-req-stale',
  })
  assert.equal(stale.status, 409, stale.raw)
  assert.equal(typeof stale.body.error.next, 'string')

  // Wrong project / wrong version scope for existing mappingId is refused and leaves original mapping untouched.
  const wrongProj = await owner.post('/api/v1/continuity/exchange/bind', {
    ...p2.scope, mappingId: b1.body.mappingId, remoteKey: 'drive_main', rootKey: 'exchange',
    direction: 'outbox', pollEnabled: false, revision: 2, requestId: 'bind-wrong-proj',
  })
  assert.ok(wrongProj.status >= 400 && wrongProj.status < 500, 'wrong project must fail: ' + wrongProj.status + ' ' + wrongProj.raw)
  assert.ok(wrongProj.body?.error?.code)
  assert.ok(wrongProj.body?.error?.next || (wrongProj.body?.error?.actions ?? []).length > 0)

  // Root restricted to another project cannot be bound here (Host authorization cannot be expanded).
  const restricted = await owner.post('/api/v1/continuity/exchange/bind', {
    ...p1.scope, remoteKey: 'restricted', rootKey: 'other-project-only', direction: 'inbox', pollEnabled: false,
    revision: 0, requestId: 'bind-restricted',
  })
  assert.ok(restricted.status === 403 || restricted.status === 422, restricted.raw)

  // Read-only project member can probe but cannot bind; unrelated user sees 404 on project scope.
  await insertAccount(store, 't01reader', 'password-123', [{projectId: p1.scope.projectId, access: 'read'}])
  const reader = await loginClient(app.origin, 't01reader', false)
  const readerProbe = await reader.post('/api/v1/continuity/exchange/probe', {...p1.scope, remoteKey: 'drive_main', rootKey: 'exchange'})
  assert.equal(readerProbe.status, 200, readerProbe.raw)
  const readerBind = await reader.post('/api/v1/continuity/exchange/bind', bindBody)
  assert.equal(readerBind.status, 403, readerBind.raw)
  assert.ok(readerBind.body?.error?.next || (readerBind.body?.error?.actions ?? []).length > 0)

  await insertAccount(store, 't01stranger', 'password-123', [])
  const stranger = await loginClient(app.origin, 't01stranger', false)
  const strangerList = await stranger.get('/api/v1/continuity/exchange/mappings?projectId=' + encodeURIComponent(p1.scope.projectId))
  assert.equal(strangerList.status, 404)

  // Graceful restart: close HTTP server and Store, reopen SQLite with registerMigrations (no new migration IDs needed), verify mapping reference recovery.
  await app.close()
  store.close()
  const reopened = openStore(dbDir, 'open')
  fake.calls.length = 0
  app = await launchHttpHost(t, {store: reopened, exchange: cfg, closeStore: true})
  const owner2 = await loginClient(app.origin, 't01owner', false)
  const list = await owner2.get('/api/v1/continuity/exchange/mappings?projectId=' + encodeURIComponent(p1.scope.projectId) + '&versionId=' + encodeURIComponent(p1.scope.versionId))
  assert.equal(list.status, 200, list.raw)
  const found = list.body.items.find(x => x.mappingId === b1.body.mappingId)
  assert.ok(found, 'persisted mapping reference must survive restart: ' + list.raw)
  assert.equal(found.revision, 2)
  assert.equal(found.pollEnabled, true)
  assert.equal(found.remoteKey, 'drive_main')
  assert.equal(found.rootKey, 'exchange')
  assert.ok(!list.raw.includes('drive:AgentExchange'))
  assert.ok(!list.raw.includes(dir))

  // Re-probe after restart via persisted mapping reference (remoteKey/rootKey resolved from Host config).
  const reprobe = await owner2.post('/api/v1/continuity/exchange/probe', {
    ...p1.scope, mappingId: b1.body.mappingId, remoteKey: 'drive_main', rootKey: 'exchange',
  })
  assert.equal(reprobe.status, 200, reprobe.raw)
  assert.equal(reprobe.body.remoteKey, 'drive_main')

  // Wrong project on probe by mapping reference is also refused.
  const crossProbe = await owner2.post('/api/v1/continuity/exchange/probe', {
    ...p2.scope, mappingId: b1.body.mappingId, remoteKey: 'drive_main', rootKey: 'exchange',
  })
  assert.ok(crossProbe.status >= 400 && crossProbe.status < 500)
})

test('missing executable, timeout and cancellation return sanitized actionable feedback through service/HTTP', async t => {
  const dir = makeTemp(t, 't01-faults-')
  const store = openStore(join(dir, 'data'))
  const fake = makeFakeRemoteRunner()
  const app = await launchHttpHost(t, {store, exchange: exchangeConfig(dir, fake)})
  const owner = await loginClient(app.origin, 't01owner', true)
  const {scope, projectId} = await createProjectWithVersion(owner, 'T01 Fault Project')

  // Probe with missing executable binary on disk via real default runner (no runner injection).
  const missingExe = join(dir, 'does-not-exist-rclone.exe')
  const appMissing = await launchHttpHost(t, {
    store, exchange: {
      executable: missingExe, roots: [{remoteKey: 'drive_main', rootKey: 'exchange', target: 'drive:AgentExchange'}],
      stagingRoot: join(dir, 'priv-missing'),
    }, closeStore: false,
  })
  const missRes = await import('../../../journeys/r81/lib/common.mjs').then(m => m.httpCall(appMissing.origin, 'POST', '/api/v1/continuity/exchange/probe', {
    headers: {cookie: owner.cookie, 'x-csrf-token': owner.csrf}, body: {...scope, remoteKey: 'drive_main', rootKey: 'exchange'},
  }))
  assert.equal(missRes.status, 422, missRes.raw)
  assert.equal(missRes.body.error.code, 'UNCONFIGURED')
  assert.equal(typeof missRes.body.error.next, 'string')
  assert.ok(!missRes.raw.includes(missingExe), 'missing executable path must not leak')
  assert.ok(!missRes.raw.includes(dir))
  await appMissing.close()

  // HTTP timeout with non-resolving runner and small Host-configured limit -> 503 TIMEOUT retryable.
  const hang = makeFakeRemoteRunner({behavior: 'hang'})
  const appTimeout = await launchHttpHost(t, {
    store, exchange: exchangeConfig(dir, hang, {limits: {timeoutMs: 80}}), closeStore: false,
  })
  const timeoutRes = await import('../../../journeys/r81/lib/common.mjs').then(m => m.httpCall(appTimeout.origin, 'POST', '/api/v1/continuity/exchange/probe', {
    headers: {cookie: owner.cookie, 'x-csrf-token': owner.csrf}, body: {...scope, remoteKey: 'drive_main', rootKey: 'exchange'},
  }))
  assert.equal(timeoutRes.status, 503, timeoutRes.raw)
  assert.equal(timeoutRes.body.error.code, 'TIMEOUT')
  assert.equal(timeoutRes.body.error.retryable, true)
  assert.equal(typeof timeoutRes.body.error.next, 'string')
  await appTimeout.close()

  // Direct service cancellation signal -> CANCELLED with next step and no side effects.
  const adapter = createRcloneAdapter({
    executable: process.platform==='win32'?'C:\\approved\\rclone.exe':'/opt/Host Approved/rclone', runner: fake.runner,
    roots: exchangeConfig(dir, fake).roots, stagingRoot: join(dir, 'svc-priv'),
  })
  const service = createExchangeService({
    store, projects: sqlitePorts(store).projects, adapter, roots: exchangeConfig(dir, fake).roots,
  }, {origin: app.origin})
  const ac = new AbortController()
  ac.abort()
  await assert.rejects(() => service.probe({
    request: {method: 'POST', path: '/api/v1/continuity/exchange/probe', origin: app.origin},
    traceId: 'trace-t01-cancel', actor: owner.accountId,
  }, {...scope, remoteKey: 'drive_main', rootKey: 'exchange'}, {signal: ac.signal}), e => {
    assert.equal(e.code, 'CANCELLED')
    assert.equal(typeof e.next, 'string')
    assert.ok(e.next.length > 0)
    return true
  })
  assert.ok(projectId)
})
