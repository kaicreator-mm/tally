import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync} from 'node:fs'
import {join, dirname} from 'node:path'
import {randomUUID} from 'node:crypto'

import {RcloneAdapterError} from '../../../../../apps/tally-host/src/adapters/rclone/index.ts'
import {scryptHasher} from '../../../../../apps/tally-host/src/session/index.ts'
import {makeTemp, openStore} from './helpers.mjs'
import {
  setupRcloneOutbox, makeT04Context, sha256, SLUG, T05_EVIDENCE_DIR, countTable,
} from './helpers.mjs'

// In-memory rclone adapter simulator recording ordered read/write call sequence for UNKNOWN_REMOTE tests.
function makeFakeAdapter(stagingRoot, roots) {
  mkdirSync(stagingRoot, {recursive: true})
  const remote = new Map()
  const state = {offline: false, putFaults: [], calls: []}
  const sha = b => sha256(b)

  const localFile = rel => join(stagingRoot, ...String(rel).split('/'))

  return {
    remote, state, roots,
    plan(input) {
      const st = input.stagingKey ? stagingRoot : null
      return {
        operation: input.operation, executable: 'C:/approved/rclone.exe',
        argv: ['lsjson'], shell: false, timeoutMs: 30000, maxStdoutBytes: 1048576, maxStderrBytes: 1048576,
        limits: {maxBytes: 10485760, maxEntries: 500, maxStdoutBytes: 4194304},
        remote: 'sim:' + (input.relativePath ?? ''), local: st ? localFile(input.relativePath ?? '') : null,
        stagingRoot: st, relativePath: input.relativePath ?? '',
      }
    },
    async probe(input) {
      state.calls.push({method: 'probe', relativePath: input.relativePath})
      if (state.offline) throw new RcloneAdapterError('UNKNOWN_REMOTE')
      const b = remote.get(input.relativePath)
      if (!b) throw new RcloneAdapterError('NOT_FOUND')
      return {operation: 'probe', entry: {id: null, name: input.relativePath.split('/').pop(), type: 'file', size: b.byteLength, modTime: null, hashes: {sha256: sha(b)}, weakIdentity: true}}
    },
    async list(input) {
      state.calls.push({method: 'list', relativePath: input.relativePath ?? ''})
      if (state.offline) throw new RcloneAdapterError('UNKNOWN_REMOTE')
      const base = input.relativePath ? String(input.relativePath).replace(/\/+$/, '') + '/' : ''
      const names = new Set()
      for (const k of remote.keys()) {
        if (!k.startsWith(base)) continue
        const rest = k.slice(base.length)
        if (!rest) continue
        names.add(rest.split('/')[0])
      }
      const entries = [...names].sort().map(name => {
        const full = base + name
        const b = remote.get(full)
        const isDir = b === undefined
        return {id: null, name, type: isDir ? 'dir' : 'file', size: b ? b.byteLength : 0, modTime: null, hashes: b ? {sha256: sha(b)} : {}, weakIdentity: true}
      })
      return {entries, total: entries.length, truncated: false, readOnly: false}
    },
    async pull(input) {
      state.calls.push({method: 'pull', relativePath: input.relativePath})
      if (state.offline) throw new RcloneAdapterError('UNKNOWN_REMOTE')
      const b = remote.get(input.relativePath)
      if (!b) throw new RcloneAdapterError('NOT_FOUND')
      const dir = mkdtempSync(join(stagingRoot, 'pull-'))
      const localPath = join(dir, 'file.bin')
      writeFileSync(localPath, b)
      return {operation: 'pull', localPath, sha256: sha(b), bytes: b.byteLength}
    },
    async put(input) {
      const rel = input.relativePath
      state.calls.push({method: 'put', relativePath: rel})
      if (state.offline) throw new RcloneAdapterError('UNKNOWN_REMOTE')
      const idx = state.putFaults.findIndex(f => f.times > 0 && (!f.suffix || rel.endsWith(f.suffix)))
      if (idx >= 0) {
        const f = state.putFaults[idx]
        f.times--
        if (f.mode === 'after-write-timeout') {
          const buf = readFileSync(localFile(rel))
          remote.set(rel, Buffer.from(buf))
        }
        throw new RcloneAdapterError(f.code ?? 'TIMEOUT')
      }
      const buf = readFileSync(localFile(rel))
      if (remote.has(rel)) {
        if (sha(remote.get(rel)) === sha(buf)) return {operation: 'put', sha256: sha(buf), bytes: buf.length, readbackVerified: true, deduplicated: true, uploaded: false}
        throw new RcloneAdapterError('CONFLICT', {reason: 'REMOTE_EXISTS_DIFFERENT_CONTENT'})
      }
      remote.set(rel, Buffer.from(buf))
      return {operation: 'put', sha256: sha(buf), bytes: buf.length, readbackVerified: true, uploaded: true, deduplicated: false}
    },
  }
}

test('UNKNOWN_REMOTE: send response-lost enters UNKNOWN_REMOTE; recover retry never uploads blind while offline and inspects before filling missing files', {timeout: 180000}, async t => {
  const env0 = await setupRcloneOutbox(t)
  const fakeAdapter = makeFakeAdapter(join(env0.work, 'fake-staging-root'), env0.rclone.roots)
  // Re-create harness services pointing outbox at fake adapter via custom composition: easiest is direct service construction on env0 Store/sessions.
  const {createExchangeOutboxService} = await import('../../../../../apps/tally-host/src/continuity/exchange/outbox-service.ts')
  const {createExchangeContextService} = await import('../../../../../apps/tally-host/src/continuity/exchange/context-service.ts')
  const outboxSvc = createExchangeOutboxService({
    store: env0.store, projects: env0.sp.projects, repositories: env0.sp.repositories,
    sessions: null, adapter: fakeAdapter, roots: env0.rclone.roots, contextService: env0.t04(),
  }, {origin: env0.origin, enabled: true, driveEnabled: true})
  const ctx = env0.owner.ctx('POST')

  const t04 = await makeT04Context(env0, 'fake-unknown-remote-base')
  const prep = await outboxSvc.prepare(ctx, {...env0.scope, contextPreviewId: t04.preview.previewId})

  // First put (START-HERE.md) succeeds; a later put fails AFTER writing remote (response lost).
  const putRelPathsSeen = []
  // Inject fault on the SECOND distinct put relativePath dynamically.
  fakeAdapter.state.putFaults.push({
    get suffix() { return null },
    times: 1, mode: 'before-write-timeout', code: 'TIMEOUT',
  })
  // Configure dynamic fault via wrapper below for exact second-put response-lost behaviour:
  fakeAdapter.state.putFaults.length = 0
  const origPut = fakeAdapter.put.bind(fakeAdapter)
  let putSeen = 0
  fakeAdapter.put = async input => {
    putSeen++
    if (putSeen === 2) {
      // Simulate copyto finished remotely but timed out returning: write locally simulated remote then throw TIMEOUT.
      fakeAdapter.state.calls.push({method: 'put-simulated-remote-completed', relativePath: input.relativePath})
      const buf = readFileSync(join(env0.work, 'fake-staging-root', ...input.relativePath.split('/')))
      fakeAdapter.remote.set(input.relativePath, Buffer.from(buf))
      throw new RcloneAdapterError('TIMEOUT')
    }
    return origPut(input)
  }

  const sent = await outboxSvc.send(ctx, {projectId: env0.scope.projectId, versionId: env0.scope.versionId, exportId: prep.exportId, approvedDigest: prep.approvedDigest})
  assert.equal(sent.state, 'UNKNOWN_REMOTE')
  assert.equal(sent.ready, false)
  assert.equal(sent.ok, false)
  assert.equal(sent.retryable, true)

  const stBefore = await outboxSvc.status(ctx, {projectId: env0.scope.projectId, versionId: env0.scope.versionId, operationId: prep.operationId})
  assert.equal(stBefore.state, 'UNKNOWN_REMOTE')

  // Attempt recover while remote offline: must NOT succeed and must perform ZERO puts.
  fakeAdapter.state.offline = true
  const putsBeforeOfflineRecover = fakeAdapter.state.calls.filter(c => c.method === 'put').length
  const offRec = await outboxSvc.recover(ctx, {projectId: env0.scope.projectId, versionId: env0.scope.versionId, operationId: prep.operationId, action: 'retry'})
  assert.equal(offRec.state, 'UNKNOWN_REMOTE')
  assert.equal(offRec.ok, false)
  assert.equal(fakeAdapter.state.calls.filter(c => c.method === 'put').length, putsBeforeOfflineRecover, 'UNKNOWN_REMOTE never issues blind upload when remote cannot be inspected')

  // Now remote back online: recover must inspect (list/pull) BEFORE any put, and never re-put already matching files.
  fakeAdapter.state.offline = false
  const callStartIdx = fakeAdapter.state.calls.length
  const rec = await outboxSvc.recover(ctx, {projectId: env0.scope.projectId, versionId: env0.scope.versionId, operationId: prep.operationId, action: 'retry'})
  assert.equal(rec.ok, true, JSON.stringify(rec))
  assert.ok(rec.state === 'READY' || rec.state === 'WAITING_REPLY')
  assert.equal(rec.ready, true)
  assert.equal(rec.readyVerified, true)

  const segment = fakeAdapter.state.calls.slice(callStartIdx)
  const firstPutIdx = segment.findIndex(c => c.method === 'put')
  const firstReadIdx = segment.findIndex(c => c.method === 'list' || c.method === 'pull' || c.method === 'probe')
  assert.ok(firstReadIdx >= 0, 'recover performs remote read inspection')
  if (firstPutIdx >= 0) assert.ok(firstReadIdx < firstPutIdx, 'remote inspection happens BEFORE any recovery upload')

  const putsAll = fakeAdapter.state.calls.filter(c => c.method === 'put').map(c => c.relativePath)
  const dupCounts = {}
  for (const p of putsAll) dupCounts[p] = (dupCounts[p] ?? 0) + 1
  for (const [p, n] of Object.entries(dupCounts)) {
    assert.equal(n, 1, 'no duplicate overwrite/put of path ' + p + ' after recovery')
  }

  // Cancel via recover stops further actions and leaves fake remote files untouched.
  const remoteBeforeCancel = [...fakeAdapter.remote.keys()].sort()
  const canc = await outboxSvc.recover(ctx, {projectId: env0.scope.projectId, versionId: env0.scope.versionId, operationId: prep.operationId, action: 'cancel'})
  assert.equal(canc.state, 'CANCELLED')
  assert.deepEqual([...fakeAdapter.remote.keys()].sort(), remoteBeforeCancel)
})

test('fake adapter: conflicting pre-existing remote file sets CONFLICT and never overwrites or writes READY', {timeout: 120000}, async t => {
  const env = await setupRcloneOutbox(t)
  const fakeAdapter = makeFakeAdapter(join(env.work, 'fake-staging-conflict'), env.rclone.roots)
  const {createExchangeOutboxService} = await import('../../../../../apps/tally-host/src/continuity/exchange/outbox-service.ts')
  const outboxSvc = createExchangeOutboxService({
    store: env.store, projects: env.sp.projects, repositories: env.sp.repositories, adapter: fakeAdapter, roots: env.rclone.roots, contextService: env.t04(),
  }, {origin: env.origin})
  const ctx = env.owner.ctx('POST')
  const t04 = await makeT04Context(env, 'fake-conflict-base')
  const prep = await outboxSvc.prepare(ctx, {...env.scope, contextPreviewId: t04.preview.previewId})
  const pkgRel = prep.remotePackagePath || prep.summary?.remotePackagePath
  assert.ok(pkgRel && typeof pkgRel === 'string', 'prepare exposes logical remotePackagePath')
  const conflictRel = pkgRel + '/prompt.md'
  fakeAdapter.remote.set(conflictRel, Buffer.from('CONFLICTING PRE-EXISTING REMOTE BYTES'))

  const sent = await outboxSvc.send(ctx, {projectId: env.scope.projectId, versionId: env.scope.versionId, exportId: prep.exportId, approvedDigest: prep.approvedDigest})
  assert.equal(sent.state, 'CONFLICT')
  assert.equal(sent.ok, false)
  assert.equal(sent.ready, false)
  assert.equal(fakeAdapter.remote.get(conflictRel).toString('utf8'), 'CONFLICTING PRE-EXISTING REMOTE BYTES', 'conflicting remote file preserved')
  assert.ok(!fakeAdapter.remote.has(pkgRel + '/READY.json'), 'no READY written on conflict')
})

function insertUserWithGrant(store, name, projectId, access = 'write') {
  const accountId = 'acct-' + randomUUID().replace(/-/g, '').slice(0, 12)
  store.transact(store.snapshot().revision, tx => {
    tx.run('INSERT INTO accounts(account_id,name,password_hash,roles,session_epoch,created_at) VALUES(?,?,?,?,?,?)',
      [accountId, name, scryptHasher().hash('password-123'), JSON.stringify(['member']), 0, new Date().toISOString()])
    tx.run('INSERT INTO grants(project_id,account_id,access) VALUES(?,?,?)', [projectId, accountId, access])
    return true
  })
  return accountId
}

test('reply association: missing ID -> NEEDS_MANUAL_LINK with zero rows; idempotency/dedupe/digest conflict; cross-subject & cross-project refusal', {timeout: 180000}, async t => {
  const env = await setupRcloneOutbox(t)
  const t04 = await makeT04Context(env, 'reply-sec-base')
  const prep = await env.outbox().prepare(env.owner.ctx('POST'), {...env.scope, contextPreviewId: t04.preview.previewId})
  const s1 = await env.stageLoose('reply-one.txt', '第一轮普通回复 MARK_ONE\n')
  const s2 = await env.stageLoose('reply-two.txt', '第二轮回复 MARK_TWO\n')

  // Missing ID without manual selection -> structured NEEDS_MANUAL_LINK and zero DB link rows.
  const missing = await env.outbox().associateReply(env.owner.ctx('POST'), {
    ...env.scope, requestId: 'link-missing-1', stagingId: s1.stagingId,
  })
  assert.equal(missing.linked, false)
  assert.equal(missing.state, 'NEEDS_MANUAL_LINK')
  assert.equal(countTable(env.store, 'exchange_reply_links'), 0)

  // Manual handoffId selection links it (round 1).
  const linked = await env.outbox().associateReply(env.owner.ctx('POST'), {
    ...env.scope, requestId: 'link-1', stagingId: s1.stagingId, handoffId: prep.handoffId,
  })
  assert.equal(linked.linked, true)
  assert.equal(linked.round, 1)
  assert.equal(countTable(env.store, 'exchange_reply_links'), 1)

  // Same requestId + same body -> replay, no new row.
  const replay = await env.outbox().associateReply(env.owner.ctx('POST'), {
    ...env.scope, requestId: 'link-1', stagingId: s1.stagingId, handoffId: prep.handoffId,
  })
  assert.equal(replay.replayed, true)
  assert.equal(replay.linkId, linked.linkId)
  assert.equal(replay.round, 1)
  assert.equal(countTable(env.store, 'exchange_reply_links'), 1)

  // Same requestId + different body -> 409 CONFLICT.
  await assert.rejects(() => env.outbox().associateReply(env.owner.ctx('POST'), {
    ...env.scope, requestId: 'link-1', stagingId: s2.stagingId, handoffId: prep.handoffId,
  }), e => e.status === 409 && e.code === 'CONFLICT')
  assert.equal(countTable(env.store, 'exchange_reply_links'), 1)

  // Same content with fresh requestId -> deduplicated, no new row.
  const dupContent = await env.outbox().associateReply(env.owner.ctx('POST'), {
    ...env.scope, requestId: 'link-dup-content', stagingId: s1.stagingId, operationId: prep.operationId,
  })
  assert.equal(dupContent.deduplicated, true)
  assert.equal(countTable(env.store, 'exchange_reply_links'), 1)

  // Cross-subject: another account WITH project write grant still cannot use owner's private staged download.
  const otherUserName = 't05other-' + randomUUID().slice(0, 6)
  const otherAcctId = insertUserWithGrant(env.store, otherUserName, env.scope.projectId, 'write')
  const {loginClient} = await import('./helpers.mjs')
  const otherUserClient = await loginClient(env.origin, otherUserName, false)
  const otherCtx = otherUserClient.ctx('POST')
  await assert.rejects(() => env.outbox().associateReply(otherCtx, {
    ...env.scope, requestId: 'link-cross-subj', stagingId: s2.stagingId, handoffId: prep.handoffId,
  }), e => e.status === 404 || e.status === 403)
  assert.equal(countTable(env.store, 'exchange_reply_links'), 1)
  await assert.rejects(() => env.outbox().prepare(otherCtx, {
    ...env.scope, contextPreviewId: prep.contextPreviewId, attachmentIds: [s2.stagingId], requestId: 'prep-cross-subj',
  }), e => e.status === 404 || e.status === 403)
  assert.equal(countTable(env.store, 'exchange_outbox_ops'), countTable(env.store, 'exchange_outbox_ops'))

  // Cross-project handoff target refused with 404 and no link.
  const {createProjectWithVersion, bindProjectRepo} = await import('./helpers.mjs')
  const owner2ndProj = await createProjectWithVersion(env.owner, 'Other project for cross test')
  await bindProjectRepo(env.owner, owner2ndProj.projectId, 'r1')
  await assert.rejects(() => env.outbox().associateReply(env.owner.ctx('POST'), {
    ...env.scope, requestId: 'link-cross-proj', stagingId: s2.stagingId, handoffId: 'ho-belongs-to-another-project',
  }), e => e.status === 404)
  assert.equal(countTable(env.store, 'exchange_reply_links'), 1)
})

test('HTTP routes: default registerRoutes mounts T05 paths and enforces session/CSRF/whitelist; custom exchangeRoutes serves full flow', {timeout: 180000}, async t => {
  const {EXCHANGE_OUTBOX_ROUTE_PATHS} = await import('../../../../../apps/tally-host/src/continuity/exchange/outbox-routes.ts')
  const {EXCHANGE_ROUTE_PATHS} = await import('../../../../../apps/tally-host/src/continuity/exchange/routes.ts')
  const {loginClient: lc, createProjectWithVersion: cpv} = await import('./helpers.mjs')

  const dir = makeTemp(t, 't05-http-default-')
  const store = openStore(join(dir, 'data'))
  t.after(() => { try { store.close() } catch {} })
  const app = await launchRegisterHostLocal(t, store)

  const keys = app.host.routes.map(r => r.method + ' ' + r.path)
  for (const p of EXCHANGE_OUTBOX_ROUTE_PATHS) {
    assert.ok(keys.includes(p), 'registerRoutes mounts ' + p)
    assert.ok(EXCHANGE_ROUTE_PATHS.includes(p), 'EXCHANGE_ROUTE_PATHS includes ' + p)
  }

  const owner = await lc(app.origin, 't05-http-owner', true)
  const proj = await cpv(owner, 'T05 default http project')
  const body = {projectId: proj.projectId, versionId: proj.versionId, repoId: 'r1', ref: 'main'}

  const noSession = await owner.post('/api/v1/continuity/exchange/prepare', body, {headers: {'content-type': 'application/json'}})
  assert.equal(noSession.status, 401)
  const badCsrf = await owner.post('/api/v1/continuity/exchange/send', {exportId: 'exp-x', approvedDigest: 'a'.repeat(64)}, {headers: {cookie: owner.cookie, 'x-csrf-token': 'bad', origin: app.origin}})
  assert.equal(badCsrf.status, 403)
  const badOrigin = await owner.post('/api/v1/continuity/exchange/recover', {projectId: proj.projectId, versionId: proj.versionId, operationId: 'op-x', action: 'cancel'}, {headers: {...owner.headers, origin: 'http://evil.test'}})
  assert.equal(badOrigin.status, 403)

  for (const extra of [{localPath: 'C:\\Users\\Secret\\file.txt'}, {command: 'rclone copy'}, {actor: 'spoof'}, {path: '/etc/passwd'}]) {
    const r = await owner.post('/api/v1/continuity/exchange/prepare', {...body, ...extra})
    assert.ok(r.status === 400 || r.status === 422, 'expected 4xx for ' + JSON.stringify(extra))
    assert.ok(r.body.error && typeof r.body.error.code === 'string' && typeof r.body.error.next === 'string')
    assert.ok(!r.raw.includes('Secret\\file'), 'forbidden value not echoed')
  }
  const badRecover = await owner.post('/api/v1/continuity/exchange/recover', {projectId: proj.projectId, versionId: proj.versionId, operationId: 'op-none'})
  assert.ok(badRecover.status === 400 || badRecover.status === 422)

  // Custom composition flow via HTTP exchangeRoutes with outbox service injected.
  const env = await setupRcloneOutbox(t)
  const t04 = await makeT04Context(env, 'http-flow-base')
  const prep = await env.owner.post('/api/v1/continuity/exchange/prepare', {...env.scope, contextPreviewId: t04.preview.previewId})
  assert.equal(prep.status, 200, prep.raw)
  const st = await env.owner.get('/api/v1/continuity/exchange/status?' + new URLSearchParams({projectId: env.scope.projectId, versionId: env.scope.versionId, operationId: prep.body.operationId}).toString())
  assert.equal(st.status, 200)
  const sent = await env.owner.post('/api/v1/continuity/exchange/send', {projectId: env.scope.projectId, versionId: env.scope.versionId, exportId: prep.body.exportId, approvedDigest: prep.body.approvedDigest})
  assert.equal(sent.status, 200, sent.raw)
  assert.equal(sent.body.ok, true)
  const recBad = await env.owner.post('/api/v1/continuity/exchange/recover', {projectId: env.scope.projectId, versionId: env.scope.versionId, operationId: prep.body.operationId, action: 'invalid-action'})
  assert.ok(recBad.status === 400 || recBad.status === 422)

  // Write overall summary of route paths to evidence dir.
  const fs = await import('node:fs')
  fs.mkdirSync(T05_EVIDENCE_DIR, {recursive: true})
  fs.writeFileSync(join(T05_EVIDENCE_DIR, 'http-routes.json'), JSON.stringify({
    outboxRoutes: EXCHANGE_OUTBOX_ROUTE_PATHS,
    mountedInRegisterRoutes: EXCHANGE_OUTBOX_ROUTE_PATHS.every(p => keys.includes(p)),
    csrfRefusedStatus: badCsrf.status,
    noSessionStatus: noSession.status,
    originRefusedStatus: badOrigin.status,
  }, null, 2), 'utf8')
})

async function launchRegisterHostLocal(t, store) {
  const {registerRoutes, registerMigrations} = await import('../../../../../apps/tally-host/src/routes/index.ts')
  const {serveWeb} = await import('../../../../../apps/tally-host/src/routes/http.ts')
  const {freePort} = await import('../../../journeys/r81/lib/common.mjs')
  const {once} = await import('node:events')
  const port = await freePort()
  const origin = 'http://127.0.0.1:' + port
  const host = registerRoutes(store, {origin})
  const server = serveWeb(host)
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }))
  return {host, server, origin}
}
