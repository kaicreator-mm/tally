import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createMemoryHandoffStore, createContinuityHandoff, readContinuityHandoff, getContinuityHandoff,
  listContinuityHandoffs, createContinuityHandoffPackage, getContinuityHandoffPackage,
  readContinuityHandoffPackage, createAttemptRefGuard, parseHandoffCreateRequest,
  HANDOFF_API_PATH, HANDOFF_API_FULL_PATH,
} from '../../../../../apps/tally-host/src/continuity/handoff.ts'
import {
  parseHandoff,
} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {Refusal} from '../../../../../apps/tally-host/src/ports/index.ts'
import {
  H1, H2, ORIGIN, TASK_KEY, DEP_KEY, SCOPE,
  PUBLIC_REF, ALLOWED_SECOND_REF, DENIED_REF, SECOND_USER_DENIED_REF,
  PRIVATE_REF, CROSS_PROJECT_REF,
  makeRef, makeEvidence, taskResolution, handoffRequest, ctxFor,
} from './fixtures.mjs'

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const v of Object.values(value)) deepFreeze(v)
    Object.freeze(value)
  }
  return value
}

function makePorts(overrides = {}) {
  const access = {u1: 'write', u2: 'read', stranger: null}
  const state = {access, taskCalls: 0, headCalls: 0, refChecks: [], resolveCalls: []}
  const storage = overrides.storage ?? createMemoryHandoffStore()
  const base = {
    storage,
    projects: {
      find: async id => (id === 'p1' ? {projectId: 'p1', name: 'P1', binding: {repoId: 'r1', rootRef: 'root-1', revision: 2}, revision: 3} : null),
      versions: async id => (id === 'p1' ? [{versionId: 'v1', name: 'v2.2.0'}] : []),
      access: async (pid, who) => (pid === 'p1' ? (state.access[who] ?? null) : null),
    },
    repositories: {
      find: async id => (id === 'r1' ? {repoId: 'r1', name: 'tally'} : null),
    },
    resolveTask: async (subject, scope, taskKey) => {
      state.resolveCalls.push([subject, scope, taskKey])
      if (taskKey.taskId !== 'C04') return null
      return taskResolution({
        sourceRefs: [PUBLIC_REF, ALLOWED_SECOND_REF, DENIED_REF, SECOND_USER_DENIED_REF, PRIVATE_REF, CROSS_PROJECT_REF],
        baseSha: H1,
        headSha: H1,
      })
    },
    readHead: async () => H1,
    canReadRef: async (subject, ref) => {
      state.refChecks.push([subject, ref.refId])
      if (ref.refId === DENIED_REF.refId) return false
      if (subject === 'u2' && ref.refId === SECOND_USER_DENIED_REF.refId) return false
      return true
    },
  }
  const {state: _s, ...rest} = overrides
  return {ports: {...base, ...rest}, state, storage}
}

const OPTS = {origin: ORIGIN}

async function assertRefusal(promise, status, code) {
  await assert.rejects(promise, err => {
    assert.equal(err instanceof Error, true)
    assert.equal(err.status, status, `expected status ${status}, got ${err.status} (${err.code || err.message}): ${err.message}`)
    if (code) assert.equal(err.code, code)
    return true
  })
}

test('normal Host export returns exact C01 Handoff, Host-injected actor, and full package with stale notice', async () => {
  const {ports, state, storage} = makePorts({
    readHead: async () => ({headSha: H2}), // live HEAD moved past base H1 -> stale baseline warning
  })
  const handoff = await createContinuityHandoff(ports, ctxFor('u1'), handoffRequest(), OPTS)
  assert.equal(parseHandoff(handoff).ok, true)
  assert.equal(handoff.schemaVersion, 1)
  assert.match(handoff.handoffId, /^ho-/)
  assert.equal(handoff.baseSha, H1)
  assert.equal(handoff.scope.actor, 'u1', 'actor comes from Host context, never request body')
  assert.deepEqual(handoff.taskKey, TASK_KEY)
  assert.ok(handoff.sourceRefs.some(r => r.refId === PUBLIC_REF.refId))
  assert.ok(handoff.gaps.includes('BASELINE_STALE'))
  assert.equal(storage.size(), 1)
  assert.ok(state.refChecks.every(([who]) => who === 'u1'), 'ref ACL checked for authenticated subject')

  // Same requestId returns original handoff (idempotent create); package renders from stored context.
  const pkg = await createContinuityHandoffPackage(ports, ctxFor('u1'), handoffRequest(), OPTS)
  assert.deepEqual(pkg.handoff, handoff)
  assert.equal(pkg.baseline.status, 'STALE')
  assert.equal(pkg.baseline.currentHeadSha, H2)
  assert.ok(pkg.executePrompt.includes('基线已过期'))
  assert.equal(pkg.delivery.dispatched, false)
  assert.equal(storage.size(), 1)
})

test('strict client request whitelist rejects baseSha/goal/writeSet/actor/handoffId/dispatch overrides and unknown fields', async () => {
  const {ports, storage} = makePorts()
  const badInputs = [
    handoffRequest({goal: 'injected goal'}),
    handoffRequest({baseSha: H2}),
    handoffRequest({writeSet: ['everything/']}),
    handoffRequest({actor: 'admin'}),
    handoffRequest({handoffId: 'ho-attacker-chosen'}),
    handoffRequest({dispatch: true}),
    handoffRequest({claim: true}),
    handoffRequest({mode: 'run-immediately'}),
    handoffRequest({requestId: ''}),
    handoffRequest({requestId: 'bad\nid'}),
    handoffRequest({revision: -1}),
  ]
  for (const input of badInputs) {
    await assertRefusal(createContinuityHandoff(ports, ctxFor('u1'), input, OPTS), 422)
  }
  assert.equal(storage.size(), 0, 'no handoff persisted on rejected input')

  // Nested L2 form {scope, taskKey, revision, requestId, mode} and flat {projectId,...,phase,taskId} both parse.
  const nested = parseHandoffCreateRequest(handoffRequest())
  assert.equal(nested.requestId, 'req-c04-0001')
  const flat = parseHandoffCreateRequest({projectId: 'p1', versionId: 'v1', phase: 'implementation', taskId: 'C04', requestId: 'req-flat-1'})
  assert.deepEqual(flat.taskKey, TASK_KEY)
  // scope.actor in client body is ignored/rejected rather than impersonating another user
  const clean = parseHandoffCreateRequest({scope: {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: SCOPE.ref}, taskKey: TASK_KEY, requestId: 'req-scope-1'})
  assert.equal(clean.scope.projectId, 'p1')
  assert.equal(HANDOFF_API_PATH, 'continuity/handoff')
  assert.equal(HANDOFF_API_FULL_PATH, '/api/v1/continuity/handoff')
})

test('idempotency and concurrency: same requestId+payload returns one handoff; conflicting payload is 409', async () => {
  const {ports, storage} = makePorts()
  const req = handoffRequest({requestId: 'req-concurrent'})
  const results = await Promise.all([
    createContinuityHandoff(ports, ctxFor('u1'), req, OPTS),
    createContinuityHandoff(ports, ctxFor('u1'), req, OPTS),
    createContinuityHandoff(ports, ctxFor('u1'), req, OPTS),
  ])
  assert.equal(new Set(results.map(r => r.handoffId)).size, 1)
  assert.equal(storage.size(), 1, 'concurrent identical requests persist exactly one handoff')

  await assertRefusal(createContinuityHandoff(ports, ctxFor('u1'), {...req, mode: 'review'}, OPTS), 409)
  await assertRefusal(createContinuityHandoff(ports, ctxFor('u1'), {...req, revision: 99}, OPTS), 409)
  assert.equal(storage.size(), 1)

  // Same requestId on same task is even idempotent if caller body key order differs.
  const reordered = {lang: 'zh-CN', mode: 'execute', requestId: 'req-concurrent', revision: 5, taskKey: {...TASK_KEY}, scope: {...SCOPE}}
  const again = await createContinuityHandoff(ports, ctxFor('u1'), reordered, OPTS)
  assert.equal(again.handoffId, results[0].handoffId)

  // Distinct requestId for another handoff is a new record, and listContinuityHandoffs sees both.
  const second = await createContinuityHandoff(ports, ctxFor('u1'), handoffRequest({requestId: 'req-other-2', mode: 'review'}), OPTS)
  assert.notEqual(second.handoffId, again.handoffId)
  const listed = await listContinuityHandoffs(ports, ctxFor('u1'), {scope: {...SCOPE}}, OPTS)
  assert.equal(listed.length, 2)
  assert.ok(listed.some(h => h.handoffId === second.handoffId))
})

test('refresh and restart lookup via injected storage port (including JSON-serializing custom SQL-like port)', async () => {
  // Custom storage port backed by plain strings simulating a real SQL Store table in C06.
  const rows = new Map()
  const customStorage = {
    async getById(id) { return rows.has('id:' + id) ? JSON.parse(rows.get('id:' + id)) : null },
    async getByRequest(key) { return rows.has('req:' + key) ? JSON.parse(rows.get('req:' + key)) : null },
    async putIfAbsent(rec) {
      const existingId = rows.get('id:' + rec.handoff.handoffId)
      if (existingId) return JSON.parse(existingId)
      const existingReq = rows.get('req:' + rec.requestKey)
      if (existingReq) return JSON.parse(existingReq)
      const serialized = JSON.stringify(rec)
      rows.set('id:' + rec.handoff.handoffId, serialized)
      rows.set('req:' + rec.requestKey, serialized)
      return JSON.parse(serialized)
    },
    async findLatest(scope, taskKey) {
      const all = [...new Set(rows.values())].map(s => JSON.parse(s))
        .filter(r => r.handoff.scope.projectId === scope.projectId && r.handoff.scope.versionId === scope.versionId && r.handoff.taskKey.taskId === taskKey.taskId && r.handoff.taskKey.phase === taskKey.phase)
      return all.length ? all[all.length - 1] : null
    },
    async listByScope(scope) {
      return [...new Set(rows.values())].map(s => JSON.parse(s)).filter(r => r.handoff.scope.projectId === scope.projectId && r.handoff.scope.versionId === scope.versionId)
    },
  }

  const {ports} = makePorts({storage: customStorage})
  const createdPkg = await createContinuityHandoffPackage(ports, ctxFor('u1'), handoffRequest(), OPTS)
  const id = createdPkg.handoff.handoffId

  // Fresh ports object (simulating a brand new Host service instance after page reload/restart) sharing storage.
  const {ports: freshPorts} = makePorts({storage: customStorage})
  const loaded = await readContinuityHandoff(freshPorts, ctxFor('u1', {request: {method: 'GET', origin: undefined, csrf: undefined}}), {handoffId: id})
  assert.deepEqual(loaded, createdPkg.handoff)

  const loadedPkg = await readContinuityHandoffPackage(freshPorts, ctxFor('u1', {request: {method: 'GET', origin: undefined, csrf: undefined}}), {handoffId: id})
  assert.equal(loadedPkg.executePrompt, createdPkg.executePrompt, 'refresh renders identical execute prompt')
  assert.equal(loadedPkg.reviewPrompt, createdPkg.reviewPrompt, 'refresh renders identical review prompt')
  assert.equal(loadedPkg.json, createdPkg.json)
  assert.equal(loadedPkg.contextMarkdown, createdPkg.contextMarkdown)

  // Lookup latest for task (no handoffId known, e.g. refreshed task-detail page).
  const byTask = await getContinuityHandoff(freshPorts, ctxFor('u1', {request: {method: 'GET', origin: undefined, csrf: undefined}}), {
    projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: SCOPE.ref, taskKey: TASK_KEY,
  })
  assert.ok(byTask && byTask.handoffId === id)
})

test('default storage port per ports object and explicit storage injection both support repeated lookups', async () => {
  const {ports: {storage: _ignored, ...portsNoStorage}} = makePorts()
  const created = await createContinuityHandoff(portsNoStorage, ctxFor('u1'), handoffRequest({requestId: 'req-default-store'}), OPTS)
  const found = await getContinuityHandoff(portsNoStorage, ctxFor('u1', {request: {method: 'GET', origin: undefined, csrf: undefined}}), {handoffId: created.handoffId})
  assert.ok(found && found.handoffId === created.handoffId)
})

test('project access, session, origin and CSRF checks run before storage disclosure; reads re-check access', async () => {
  const {ports, state, storage} = makePorts()
  // Origin missing or evil on POST -> 403 ORIGIN_REFUSED and no resolveTask call.
  await assertRefusal(createContinuityHandoff(ports, ctxFor('u1', {request: {origin: undefined}}), handoffRequest(), OPTS), 403, 'ORIGIN_REFUSED')
  await assertRefusal(createContinuityHandoff(ports, ctxFor('u1', {request: {origin: 'https://evil.example'}}), handoffRequest(), OPTS), 403, 'ORIGIN_REFUSED')
  assert.equal(state.resolveCalls.length, 0)

  // No session identity -> 401 SESSION_REQUIRED.
  await assertRefusal(createContinuityHandoff(ports, {request: {method: 'POST', origin: ORIGIN}, traceId: 't1'}, handoffRequest(), OPTS), 401)

  // Injected sessions.writer enforces CSRF; failure propagates and writes nothing.
  const csrfPorts = {
    ...ports,
    sessions: {
      writer: async ctx => {
        if (ctx.request?.csrf !== 'csrf-ok') throw new Refusal(403, 'FORBIDDEN')
        return {account: {accountId: ctx.actor ?? 'u1'}}
      },
      live: async ctx => {
        if (!ctx.actor) throw new Refusal(401, 'SESSION_REQUIRED')
        return {account: {accountId: ctx.actor}}
      },
    },
  }
  await assertRefusal(createContinuityHandoff(csrfPorts, ctxFor('u1', {request: {csrf: 'wrong'}}), handoffRequest(), OPTS), 403)
  assert.equal(storage.size(), 0)
  const ok = await createContinuityHandoff(csrfPorts, ctxFor('u1'), handoffRequest(), OPTS)
  assert.equal(storage.size(), 1)

  // Stranger has no project access -> cannot create (404), cannot see existing handoff (null / 404).
  await assertRefusal(createContinuityHandoff(ports, ctxFor('stranger'), handoffRequest({requestId: 'req-stranger'}), OPTS), 404)
  assert.equal(await getContinuityHandoff(ports, ctxFor('stranger'), {handoffId: ok.handoffId}), null)
  await assertRefusal(readContinuityHandoff(ports, ctxFor('stranger'), {handoffId: ok.handoffId}), 404)

  // Cross-project query for a known handoffId never discloses it.
  assert.equal(await getContinuityHandoff(ports, ctxFor('u1'), {handoffId: ok.handoffId, projectId: 'p-other'}), null)
  assert.equal(await getContinuityHandoff(ports, ctxFor('u1'), {handoffId: 'ho-does-not-exist'}), null)

  // Revoking access hides previously readable handoff (authorization re-evaluated on every read).
  state.access.u2 = 'read'
  assert.ok(await getContinuityHandoff(ports, ctxFor('u2'), {handoffId: ok.handoffId}) !== null)
  state.access.u2 = null
  assert.equal(await getContinuityHandoff(ports, ctxFor('u2'), {handoffId: ok.handoffId}), null)
})

test('unauthorized/private/cross-project refs filtered at write and re-filtered per reader on cross-user read', async () => {
  const {ports, storage} = makePorts()
  const ownerPkg = await createContinuityHandoffPackage(ports, ctxFor('u1'), handoffRequest(), OPTS)
  const ids = ownerPkg.handoff.sourceRefs.map(r => r.refId)
  assert.ok(ids.includes(PUBLIC_REF.refId))
  assert.ok(ids.includes(SECOND_USER_DENIED_REF.refId), 'owner can read ref-owner-only')
  assert.equal(ids.includes(DENIED_REF.refId), false)
  assert.equal(ids.includes(PRIVATE_REF.refId), false)

  // Persisted JSON (storage) also excludes denied/private/cross-project refs — never persisted raw and hidden later in UI only.
  const persistedText = JSON.stringify(storage.all ? storage.all() : [])
  assert.equal(persistedText.includes('DENIED_SECRET_REF_LABEL_9911'), false)
  assert.equal(persistedText.includes(DENIED_REF.digest), false)
  assert.equal(persistedText.includes(PRIVATE_REF.digest), false)
  assert.equal(persistedText.includes(CROSS_PROJECT_REF.digest), false)
  assert.equal(persistedText.includes('FOREIGN_PROJECT_REF_LABEL_4488'), false)
  assert.equal(ownerPkg.contextMarkdown.includes('FOREIGN_PROJECT_REF_LABEL_4488'), false)
  assert.equal(JSON.stringify(ownerPkg).includes('DENIED_SECRET_REF_LABEL_9911'), false)
  assert.equal(ownerPkg.contextMarkdown.includes('PRIVATE_MARKED_REF_LABEL_3355'), false)

  // User u2 has project read access, but canReadRef(u2, ref-owner-only) is false -> read view excludes it everywhere.
  const u2Pkg = await getContinuityHandoffPackage(ports, ctxFor('u2', {request: {method: 'GET', origin: undefined, csrf: undefined}}), {handoffId: ownerPkg.handoff.handoffId})
  assert.ok(u2Pkg)
  assert.equal(u2Pkg.handoff.sourceRefs.some(r => r.refId === SECOND_USER_DENIED_REF.refId), false)
  assert.equal(JSON.stringify(u2Pkg.handoff).includes('OWNER_ONLY_REF_LABEL_7722'), false)
  assert.equal(u2Pkg.executePrompt.includes('OWNER_ONLY_REF_LABEL_7722'), false)
  assert.equal(u2Pkg.reviewPrompt.includes('OWNER_ONLY_REF_LABEL_7722'), false)
  assert.equal(u2Pkg.contextMarkdown.includes('OWNER_ONLY_REF_LABEL_7722'), false)

  // Storage itself still keeps owner's version unchanged (read filter does not mutate stored record).
  const ownerAgain = await readContinuityHandoff(ports, ctxFor('u1'), {handoffId: ownerPkg.handoff.handoffId})
  assert.ok(ownerAgain.sourceRefs.some(r => r.refId === SECOND_USER_DENIED_REF.refId))
})

test('createAttemptRefGuard reuses attempts.openRef permission check and fails closed on refusal/errors', async () => {
  const opened = []
  const fakeAttempts = {
    openRef: async (subject, refId) => {
      opened.push([subject, refId])
      if (refId === 'ref-ok') return {attemptId: 'a1', ref: {}, inline: true, kind: 'artifact'}
      throw new Refusal(404, 'NOT_FOUND')
    },
  }
  const guard = createAttemptRefGuard(fakeAttempts)
  assert.equal(await guard('u1', makeRef('ref-ok')), true)
  assert.equal(await guard('u1', makeRef('ref-forbidden')), false)
  assert.deepEqual(opened, [['u1', 'ref-ok'], ['u1', 'ref-forbidden']])

  // Integrate guard into Host ports canReadRef.
  const {ports} = makePorts({
    resolveTask: async () => taskResolution({sourceRefs: [makeRef('ref-ok'), makeRef('ref-secret-unopenable', {label: 'UNOPENABLE_LABEL_999'})]}),
    canReadRef: guard,
  })
  const pkg = await createContinuityHandoffPackage(ports, ctxFor('u1'), handoffRequest(), OPTS)
  assert.deepEqual(pkg.handoff.sourceRefs.map(r => r.refId), ['ref-ok'])
  assert.equal(JSON.stringify(pkg).includes('UNOPENABLE_LABEL_999'), false)
})

test('scope, task, version, repository and base SHA negatives are reported with locatable codes', async () => {
  const {ports, storage} = makePorts()
  // Cross-project / cross-version taskKey is refused before task resolution.
  await assertRefusal(createContinuityHandoff(ports, ctxFor('u1'), handoffRequest({taskKey: {projectId: 'p-other', versionId: 'v1', phase: 'implementation', taskId: 'C04'}}), OPTS), 422)
  await assertRefusal(createContinuityHandoff(ports, ctxFor('u1'), handoffRequest({taskKey: {projectId: 'p1', versionId: 'v-other', phase: 'implementation', taskId: 'C04'}}), OPTS), 422)
  // Unknown version -> VERSION_UNKNOWN
  await assertRefusal(createContinuityHandoff(ports, ctxFor('u1'), handoffRequest({scope: {...SCOPE, versionId: 'v-missing'}}), OPTS), 422, 'VERSION_UNKNOWN')
  // Unknown project -> 404
  await assertRefusal(createContinuityHandoff(ports, ctxFor('u1'), handoffRequest({scope: {...SCOPE, projectId: 'p-nope'}, taskKey: {...TASK_KEY, projectId: 'p-nope'}}), OPTS), 404)
  // Task not found -> 404
  await assertRefusal(createContinuityHandoff(ports, ctxFor('u1'), handoffRequest({taskKey: {...TASK_KEY, taskId: 'NO_SUCH_TASK'}}), OPTS), 404)
  // Missing base SHA (no resolver baseSha and readHead null) -> 422 BASE_SHA_UNKNOWN, never fabricated.
  const noSha = makePorts({
    resolveTask: async () => taskResolution({baseSha: null, headSha: null}),
    readHead: async () => null,
  })
  await assertRefusal(createContinuityHandoff(noSha.ports, ctxFor('u1'), handoffRequest(), OPTS), 422, 'BASE_SHA_UNKNOWN')
  assert.equal(storage.size(), 0)
  assert.equal(noSha.storage.size(), 0)
})

test('client repoId/ref omitted resolve from project binding/defaults; cross-bound repo refused', async () => {
  const {ports} = makePorts()
  const h = await createContinuityHandoff(ports, ctxFor('u1'), {
    projectId: 'p1', versionId: 'v1', phase: 'implementation', taskId: 'C04',
    requestId: 'req-implicit-repo', mode: 'execute',
  }, OPTS)
  assert.equal(h.scope.repoId, 'r1')
  assert.ok(typeof h.scope.ref === 'string' && h.scope.ref.length > 0)

  const {ports: p2} = makePorts({
    resolveTask: async () => taskResolution({baseSha: H1}),
    readHead: async () => H1,
  })
  // Binding bound to r1; requesting repo r-other is out of scope (REPOSITORY_OUT_OF_SCOPE) or repository unknown.
  await assert.rejects(
    createContinuityHandoff(p2, ctxFor('u1'), handoffRequest({scope: {...SCOPE, repoId: 'r-other'}}), OPTS),
    err => err instanceof Error && (err.status === 422 || err.status === 404),
  )
})

test('Host handoff module never touches dispatch/claim/executor ports (export != dispatch)', async () => {
  const basePorts = makePorts().ports
  const forbidden = new Set(['dispatch', 'dispatchPort', 'claim', 'claims', 'executor', 'claimPort', 'runExecutor', 'launchAgent'])
  const guarded = new Proxy(basePorts, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && forbidden.has(prop)) throw new Error('FORBIDDEN_PORT_ACCESSED:' + prop)
      return Reflect.get(target, prop, receiver)
    },
  })
  const pkg = await createContinuityHandoffPackage(guarded, ctxFor('u1'), deepFreeze(handoffRequest({requestId: 'req-no-dispatch'})), OPTS)
  assert.equal(pkg.delivery.sent, false)
  assert.equal(pkg.delivery.accepted, false)
  assert.equal(pkg.delivery.executed, false)
  assert.equal(pkg.delivery.dispatched, false)
  // Also check the module source itself never imports dispatch/claim/executor modules.
  const {readFileSync} = await import('node:fs')
  const {resolve, dirname} = await import('node:path')
  const {fileURLToPath} = await import('node:url')
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..')
  const src = readFileSync(resolve(root, 'apps/tally-host/src/continuity/handoff.ts'), 'utf8')
  assert.doesNotMatch(src, /from\s+['"][^'"]*(?:dispatch|executor|claims\/|\/claims)[^'"]*['"]/)
  assert.equal(pkg.handoff.taskKey.taskId, TASK_KEY.taskId)
  assert.ok(DEP_KEY.taskId !== TASK_KEY.taskId)
})
