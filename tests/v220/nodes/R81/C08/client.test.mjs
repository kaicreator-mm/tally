import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createContinuityClient, buildResumeModel, filterResumeTasks, initialResumeFilter,
  parseResumeFilter, createScopeRequestGuard, isInitializedSnapshot,
} from '../../../../../apps/tally-web/src/features/v220/continuity/client.ts'
import {C08_MESSAGES, c08Text, c08Locale} from '../../../../../apps/tally-web/src/i18n/v220/C08/index.ts'
import {proposalOf, scopeOf, snapshotOf, snapTask, uninitOf, nextOkOf, nextClarifyOf, taskKeyOf, sha40, hex64} from './fixtures.mjs'

function shellHttp(handler) {
  const calls = []
  return {
    calls,
    http: {
      async read(path) {
        calls.push({method: 'GET', path})
        const r = await handler('GET', path, undefined)
        return r
      },
      async write(path, body, csrf, method = 'POST') {
        calls.push({method, path, body, csrf})
        return handler(method, path, body, csrf)
      },
    },
  }
}

const okVal = value => ({ok: true, value})

test('state queries whitelisted continuity/state, parses Snapshot and UNINITIALIZED, and validates scope', async () => {
  const snap = snapshotOf({projectId: 'P1', versionId: 'V1'})
  const uninit = uninitOf('P1', 'V2')
  const {http, calls} = shellHttp(async (method, path) => {
    assert.equal(method, 'GET')
    assert.match(path, /^\/continuity\/state\?/)
    const q = new URL(path, 'http://local').searchParams
    for (const k of q.keys()) assert.ok(['projectId', 'versionId', 'repoId', 'ref', 'bindingRevision'].includes(k), 'unexpected state query key ' + k)
    assert.equal(q.get('projectId'), 'P1')
    return okVal(q.get('versionId') === 'V2' ? uninit : snap)
  })
  const client = createContinuityClient({http, csrfToken: 'csrf-1'})
  const s1 = await client.state({projectId: 'P1', versionId: 'V1'})
  assert.equal(isInitializedSnapshot(s1), true)
  assert.equal(s1.revision, 2)
  const s2 = await client.state({projectId: 'P1', versionId: 'V2'})
  assert.equal(isInitializedSnapshot(s2), false)
  assert.equal(s2.kind, 'UNINITIALIZED')
  assert.equal(calls.length, 2)

  // Never allow a response for another project or version to land on this scope.
  const cross = shellHttp(async () => okVal(snapshotOf({projectId: 'P2', versionId: 'V1'})))
  const crossClient = createContinuityClient({http: cross.http})
  await assert.rejects(() => crossClient.state({projectId: 'P1', versionId: 'V1'}), /SCOPE_MISMATCH/)

  // Malformed body and shell HttpResult failure envelopes surface explicit errors.
  const bad = createContinuityClient({http: shellHttp(async () => okVal({revision: 'two'})).http})
  await assert.rejects(() => bad.state({projectId: 'P1', versionId: 'V1'}), /SNAPSHOT|INVALID|CONTINUITY/)
  const offline = createContinuityClient({http: {read: async () => ({ok: false, failure: {kind: 'offline', code: 'OFFLINE'}}), write: async () => ({ok: false, failure: {kind: 'offline', code: 'OFFLINE'}})}})
  await assert.rejects(() => offline.state({projectId: 'P1', versionId: 'V1'}), /OFFLINE/)
})

test('state works with fetchLike over baseUrl and attaches cookie/headers via fetchLike', async () => {
  const seen = []
  const fetchLike = async (url, init) => {
    seen.push({url, init})
    return {status: 200, text: async () => JSON.stringify(uninitOf('P9', 'V9'))}
  }
  const client = createContinuityClient({fetchLike, csrfToken: 'csrf-9'})
  const st = await client.state({projectId: 'P9', versionId: 'V9'})
  assert.equal(st.projectId, 'P9')
  assert.equal(seen[0].url, '/api/v1/continuity/state?projectId=P9&versionId=V9&ref=main')
  assert.equal(seen[0].init.credentials, 'same-origin')
})

test('next reuses C07 transport, parses clarify and ok envelopes, and rejects cross-scope ok results', async () => {
  const okNext = nextOkOf({scope: scopeOf('P1', 'V1')})
  const clarify = nextClarifyOf({projectId: 'P1'})
  let mode = 'ok'
  const writes = []
  const client = createContinuityClient({
    csrfToken: 'csrf-next',
    http: {
      read: async () => okVal({session: {csrfToken: 'csrf-next'}}),
      write: async (path, body, csrf) => {
        writes.push({path, body, csrf})
        assert.equal(path, '/continuity/next')
        return okVal(mode === 'ok' ? okNext : clarify)
      },
    },
  })
  const r1 = await client.next({scope: {projectId: 'P1', versionId: 'V1'}, intent: {kind: 'continue_next', origin: 'button'}, revision: 2, lang: 'zh', requestId: 'rq-1'})
  assert.equal(r1.status, 'ok')
  assert.equal(writes[0].csrf, 'csrf-next')
  assert.equal(writes[0].body.intent.kind, 'continue_next')
  mode = 'clarify'
  const r2 = await client.next({scope: {projectId: 'P1'}, intent: {kind: 'continue_next', origin: 'button'}, candidateVersions: ['V1', 'V2']})
  assert.equal(r2.status, 'clarify')
  assert.equal(r2.reason, 'MULTIPLE_VERSIONS')

  const wrongScopeNext = nextOkOf({scope: scopeOf('P2', 'V1')})
  const badClient = createContinuityClient({csrfToken: 't', http: {read: async () => okVal({}), write: async () => okVal(wrongScopeNext)}})
  await assert.rejects(() => badClient.next({scope: {projectId: 'P1', versionId: 'V1'}, intent: {kind: 'continue_next'}}), /SCOPE_MISMATCH/)
})

test('preview sends only allowed Host fields and verifies proposal scope and expectedRevision', async () => {
  const sent = []
  const proposal = proposalOf({projectId: 'P1', versionId: 'V1', expectedRevision: 3, matches: [{sourceId: 'src-1', taskKey: taskKeyOf('T1'), basis: 'EXPLICIT'}]})
  const client = createContinuityClient({
    csrfToken: 'csrf-p',
    http: {
      read: async () => okVal({}),
      write: async (path, body, csrf) => { sent.push({path, body, csrf}); return okVal(proposal) },
    },
  })
  const out = await client.preview({scope: {projectId: 'P1', versionId: 'V1', repoId: 'r1', ref: 'main', actor: 'forged-actor'}, expectedRevision: 3, local: {alias: 'ws-main', read: true}, extraField: 'drop-me'})
  assert.equal(out.previewId, proposal.previewId)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].path, '/continuity/preview')
  assert.equal(sent[0].csrf, 'csrf-p')
  const body = sent[0].body
  const allowedTop = ['projectId', 'versionId', 'repoId', 'ref', 'scope', 'rootRef', 'sources', 'github', 'local', 'revision', 'expectedRevision', 'decisions', 'repository']
  for (const k of Object.keys(body)) assert.ok(allowedTop.includes(k), 'unexpected preview body key ' + k)
  assert.ok(!('actor' in body.scope) || body.scope.actor === undefined)
  for (const k of Object.keys(body.scope)) assert.ok(['projectId', 'versionId', 'repoId', 'ref', 'taskKey'].includes(k))
  assert.equal('extraField' in body, false)

  // RepoId omitted when empty/unbound placeholder so Host resolves binding.
  const noRepo = proposalOf({projectId: 'P1', versionId: 'V1', repoId: 'r1', ref: 'main', expectedRevision: 0})
  const c2 = createContinuityClient({csrfToken: 't', http: {read: async () => okVal({}), write: async (_p, b) => { sent.push(b); return okVal(noRepo) }}})
  await c2.preview({scope: {projectId: 'P1', versionId: 'V1', repoId: ''}})
  assert.equal('repoId' in sent.at(-1).scope, false)

  // Scope mismatch / expectedRevision mismatch in returned proposal refused.
  const wrong = createContinuityClient({http: {read: async () => okVal({}), write: async () => okVal(proposalOf({projectId: 'OTHER', versionId: 'V1'}))}})
  await assert.rejects(() => wrong.preview({scope: {projectId: 'P1', versionId: 'V1'}}), /SCOPE_MISMATCH/)
})

test('applyPreview whitelists decisions, merges excluded items, keeps requestId stable per identical body', async () => {
  const sent = []
  const snap = snapshotOf({projectId: 'P1', versionId: 'V1', revision: 4, previousRevision: 3})
  const client = createContinuityClient({
    csrfToken: 'csrf-a',
    http: {
      read: async () => okVal({}),
      write: async (path, body, csrf) => {
        sent.push({path, body, csrf})
        assert.equal(path, '/continuity/apply')
        return okVal(snap)
      },
    },
  })
  const tk = taskKeyOf('T_PART')
  const payload = {
    previewId: 'pv-9', sourceDigest: hex64('f'), expectedRevision: 3,
    scope: {projectId: 'P1', versionId: 'V1', repoId: 'r1', ref: 'main'},
    decisions: [
      {decisionId: 'pd-1', sourceId: 's-excl', action: 'EXCLUDE', taskKeys: [tk], decidedBy: 'spoof', origin: 'HUMAN', decidedAt: '2026-12-25T00:00:00.000Z', reason: 'manual'},
      {decisionId: 'pd-2', sourceId: 's-inc', action: 'INCLUDE', taskKeys: [tk], decidedBy: 'u', origin: 'HUMAN', decidedAt: '2026-12-25T00:00:00.000Z'},
    ],
    excludedSourceIds: ['s-excl', 's-extra'],
  }
  // EXCLUDE with non-empty taskKeys from UI local state must be cleaned to EXCLUDE without taskKeys.
  const r1 = await client.applyPreview(payload)
  assert.equal(r1.revision, 4)
  const b1 = sent[0].body
  const allowedTop = ['projectId', 'versionId', 'repoId', 'ref', 'taskKey', 'scope', 'bindingRevision', 'previewId', 'sourceDigest', 'expectedRevision', 'requestId', 'decisions']
  for (const k of Object.keys(b1)) assert.ok(allowedTop.includes(k), 'unexpected apply body key ' + k)
  for (const d of b1.decisions) {
    for (const k of Object.keys(d)) assert.ok(['sourceId', 'action', 'taskKey', 'taskKeys', 'reason', 'decisionId'].includes(k), 'decision leaked key ' + k)
    if (d.action === 'EXCLUDE') assert.equal('taskKeys' in d, false)
  }
  assert.equal(b1.decisions.length, 3) // s-excl, s-inc, s-extra
  assert.equal(new Set(b1.decisions.map(d => d.sourceId)).size, 3)

  // Identical retry (different decision ordering) reuses deterministic requestId.
  await client.applyPreview({...payload, decisions: [...payload.decisions].reverse()})
  assert.equal(sent[1].body.requestId, b1.requestId)
  assert.equal(typeof b1.requestId, 'string')
  assert.ok(b1.requestId.length > 8 && b1.requestId.length <= 200)

  // Changed decisions produce a new requestId (never collide into REQUEST_CONFLICT for different body).
  await client.applyPreview({...payload, decisions: payload.decisions.filter(d => d.sourceId !== 's-inc')})
  assert.notEqual(sent[2].body.requestId, b1.requestId)
  assert.equal(typeof payload.decisions[0].decidedBy, 'string') // input not mutated

  // Out-of-scope or target-less non-EXCLUDE decisions fail locally before any HTTP write.
  const countBefore = sent.length
  await assert.rejects(() => client.applyPreview({...payload, decisions: [{sourceId: 's-bad', action: 'INCLUDE', taskKeys: [taskKeyOf('X', 'implementation', 'P2', 'V1')]}]}), /SCOPE|TASK/)
  await assert.rejects(() => client.applyPreview({...payload, decisions: [{sourceId: 's-empty', action: 'REMAP', taskKeys: []}]}), /TASK|DECISION/)
  assert.equal(sent.length, countBefore, 'invalid decisions never reach Host apply')

  // Returned Snapshot for a different project is rejected by scope guard.
  const crossSnap = snapshotOf({projectId: 'P2', versionId: 'V1', revision: 1, previousRevision: null})
  const cross = createContinuityClient({csrfToken: 't', http: {read: async () => okVal({}), write: async () => okVal(crossSnap)}})
  await assert.rejects(() => cross.apply({scope: {projectId: 'P1', versionId: 'V1'}, previewId: 'pv-x', sourceDigest: hex64('a'), expectedRevision: 0}), /SCOPE_MISMATCH/)
})

test('apply verifies expectedRevision progression and activeHandoffs/task scope on response', async () => {
  const wrongRevSnap = snapshotOf({projectId: 'P1', versionId: 'V1', revision: 9, previousRevision: 8})
  const c = createContinuityClient({csrfToken: 't', http: {read: async () => okVal({}), write: async () => okVal(wrongRevSnap)}})
  await assert.rejects(() => c.apply({scope: {projectId: 'P1', versionId: 'V1'}, previewId: 'pv', sourceDigest: hex64('a'), expectedRevision: 1, decisions: []}), /REVISION|SCOPE/)

  const badTaskSnap = snapshotOf({projectId: 'P1', versionId: 'V1', revision: 1, previousRevision: null, tasks: [snapTask('T_X', 'PARTIAL', 'CURRENT', [], {projectId: 'OTHER', versionId: 'V1'})]})
  const c2 = createContinuityClient({csrfToken: 't', http: {read: async () => okVal({}), write: async () => okVal(badTaskSnap)}})
  await assert.rejects(() => c2.apply({scope: {projectId: 'P1', versionId: 'V1'}, previewId: 'pv', sourceDigest: hex64('a'), expectedRevision: 0, decisions: []}), /SCOPE_MISMATCH/)
})

test('restore validates target and expected revisions before HTTP and sends exact restore body', async () => {
  let writes = 0
  let sentBody
  const snap = snapshotOf({projectId: 'P1', versionId: 'V1', revision: 5, previousRevision: 4})
  const client = createContinuityClient({csrfToken: 'csrf-r', http: {read: async () => okVal({}), write: async (path, body) => { writes++; sentBody = {path, body}; return okVal(snap) }}})
  await assert.rejects(() => client.restore({scope: {projectId: 'P1', versionId: 'V1'}, targetRevision: 0, expectedRevision: 4}), /REVISION/)
  await assert.rejects(() => client.restore({scope: {projectId: 'P1', versionId: 'V1'}, targetRevision: 1.5, expectedRevision: 4}), /REVISION/)
  assert.equal(writes, 0)
  const out = await client.restore({scope: {projectId: 'P1', versionId: 'V1'}, targetRevision: 1, expectedRevision: 4})
  assert.equal(out.revision, 5)
  assert.equal(sentBody.path, '/continuity/restore')
  assert.deepEqual(Object.keys(sentBody.body).sort(), ['expectedRevision', 'requestId', 'scope', 'targetRevision'].sort())
  assert.equal(sentBody.body.targetRevision, 1)
  assert.equal(sentBody.body.expectedRevision, 4)
})

test('stage graph reader returns in-scope DAG nodes and refuses foreign scope, tolerates local-only', async () => {
  const nodes = [
    {key: taskKeyOf('A'), goal: 'A', dependsOn: []},
    {key: taskKeyOf('B'), goal: 'B', dependsOn: [taskKeyOf('A')]},
  ]
  let returned = {graph: {projectId: 'P1', versionId: 'V1', phase: 'implementation', revision: 1, nodes}, status: {}, gaps: [], reviewed: true}
  const client = createContinuityClient({http: {read: async path => { assert.match(path, /^\/stage\?/); return okVal(returned) }, write: async () => okVal({})}})
  const g = await client.stage({projectId: 'P1', versionId: 'V1', phase: 'implementation'})
  assert.equal(g.nodes.length, 2)
  returned = {kind: 'local-only', name: 'x', page: 'implementation', projectId: 'P1', versionId: 'V1', access: 'local', repository: null, reason: 'NO_PLANNER'}
  assert.equal(await client.stage({projectId: 'P1', versionId: 'V1', phase: 'implementation'}), null)
  returned = {graph: {projectId: 'P2', versionId: 'V1', phase: 'implementation', revision: 1, nodes: []}, status: {}}
  await assert.rejects(() => client.stage({projectId: 'P1', versionId: 'V1', phase: 'implementation'}), /SCOPE/)
})

test('readScopeTasks reads /tasks for exact scope and rejects cross-project rows', async () => {
  const rows = [
    {key: taskKeyOf('T_RUN'), projectName: 'P1', canonicalVersion: 'v2.2.0', status: 'RUNNING', startedAt: '2026-12-25T07:00:00.000Z', completedAt: null, updatedAt: '2026-12-25T07:00:00.000Z', attempts: 1},
    {key: taskKeyOf('T_DONE'), projectName: 'P1', canonicalVersion: 'v2.2.0', status: 'SUCCEEDED', startedAt: '2026-12-25T06:00:00.000Z', completedAt: '2026-12-25T06:30:00.000Z', updatedAt: '2026-12-25T06:30:00.000Z', attempts: 1},
  ]
  const client = createContinuityClient({
    http: {
      read: async path => {
        assert.match(path, /^\/tasks\?/)
        return okVal({data: rows, scope: {kind: 'PROJECT', projectId: 'P1', versionId: 'V1'}, revision: 3, observedAt: '2026-12-25T07:00:00.000Z', completeness: {status: 'complete'}, allowedActions: []})
      },
      write: async () => okVal({}),
    },
  })
  const list = await client.readTasks({projectId: 'P1', versionId: 'V1'})
  assert.equal(list.length, 2)
  assert.deepEqual(list.map(r => r.key.taskId), ['T_RUN', 'T_DONE'])

  const badRows = [{...rows[0], key: taskKeyOf('T_RUN', 'implementation', 'OTHER', 'V1')}]
  const badClient = createContinuityClient({
    http: {
      read: async () => okVal({data: badRows, scope: {kind: 'PROJECT', projectId: 'P1', versionId: 'V1'}, revision: 3, observedAt: '2026-12-25T07:00:00.000Z', completeness: {status: 'complete'}, allowedActions: []}),
      write: async () => okVal({}),
    },
  })
  await assert.rejects(() => badClient.readTasks({projectId: 'P1', versionId: 'V1'}), /SCOPE/)
})

test('ScopeRequestGuard drops late answers from superseded project scopes and unmount', () => {
  const guard = createScopeRequestGuard()
  const a = guard.begin('P1:V1')
  assert.equal(guard.isCurrent(a), true)
  const b = guard.begin('P2:V1')
  assert.equal(guard.isCurrent(a), false, 'switching to P2 invalidates in-flight P1 token')
  assert.equal(guard.isCurrent(b), true)
  // Re-selecting P1 again still invalidates the OLD P1 token (new generation).
  const a2 = guard.begin('P1:V1')
  assert.equal(guard.isCurrent(a), false)
  assert.equal(guard.isCurrent(a2), true)
  guard.invalidate()
  assert.equal(guard.isCurrent(a2), false)
})

test('buildResumeModel separates progress, reconciliation and execution dimensions and keeps exact C07 next order', () => {
  const snap = snapshotOf({
    projectId: 'P1', versionId: 'V1', revision: 7, previousRevision: 6,
    tasks: [
      snapTask('T_VER', 'VERIFIED', 'CURRENT', ['ev-1']),
      snapTask('T_STALE_VER', 'VERIFIED', 'STALE', ['ev-2']),
      snapTask('T_IMPL', 'IMPLEMENTED', 'CURRENT', ['ev-3']),
      snapTask('T_CLAIM', 'CLAIMED_ONLY', 'CURRENT', []),
      snapTask('T_CONF', 'UNKNOWN', 'CONFLICT', []),
    ],
    leaseRefs: ['lease-1'],
    activeHandoffs: [{
      schemaVersion: 1, handoffId: 'ho-1', scope: scopeOf('P1', 'V1'), taskKey: taskKeyOf('T_IMPL'),
      baseSha: sha40('a'), planDigest: hex64('d'), goal: 'Do T_IMPL', writeSet: ['src/a.ts'], acceptance: ['verify:unit'],
      sourceRefs: [], previousAttempts: [], gaps: [], returnFormat: 'receipt-v1',
    }],
    pendingDecisions: [{decisionId: 'pd-1', kind: 'MAPPING', sourceIds: ['src-c'], candidates: [taskKeyOf('T_CONF')]}],
  })
  // Unsorted priorities on purpose: C07 next order is authoritative, Workbench must not re-sort.
  const cardsInOrder = [
    {cardId: 'c07-z-first', action: 'open-task', taskId: 'T_IMPL', ready: true, priority: 9},
    {cardId: 'c07-a-blocked', action: 'open-task', taskId: 'T_CONF', ready: false, priority: 1},
  ]
  const customNext = nextOkOf({
    scope: scopeOf('P1', 'V1'),
    cards: cardsInOrder.map((c, i) => ({
      ...nextOkOf({scope: scopeOf('P1', 'V1')}).cards[1],
      cardId: c.cardId, action: c.action, taskKey: taskKeyOf(c.taskId), ready: c.ready, priority: c.priority,
      gaps: c.ready ? [] : ['DEPENDENCY_UNVERIFIED'],
      nextSuggestion: {action: c.action, label: 'Card ' + i, href: '#/workbench?projectId=P1&versionId=V1'},
    })),
  })
  const tasks = [
    {key: taskKeyOf('T_RUN'), status: 'RUNNING', startedAt: '2026-12-25T08:00:00.000Z', completedAt: null, attempts: 1},
    {key: taskKeyOf('T_QUEUE'), status: 'REQUESTED', startedAt: null, completedAt: null, attempts: 0},
    {key: taskKeyOf('T_VER'), status: 'SUCCEEDED', startedAt: '2026-12-25T06:00:00.000Z', completedAt: '2026-12-25T06:10:00.000Z', attempts: 1},
  ]
  const proposal = proposalOf({projectId: 'P1', versionId: 'V1', expectedRevision: 7, matches: [{sourceId: 'src-1', taskKey: taskKeyOf('T_IMPL'), basis: 'EXPLICIT'}], unmatched: ['src-u'], gaps: ['COVERAGE_PARTIAL']})
  const model = buildResumeModel({state: snap, nextResult: customNext, tasks, previewProposal: proposal})

  assert.equal(model.initialized, true)
  assert.deepEqual(model.completed.map(t => t.taskKey.taskId), ['T_VER'], 'only VERIFIED+CURRENT is verified complete')
  assert.deepEqual(model.pendingVerification.map(t => t.taskKey.taskId), ['T_STALE_VER', 'T_IMPL', 'T_CLAIM', 'T_CONF'])
  assert.deepEqual(model.running.map(r => r.key.taskId), ['T_RUN'], 'only RUNNING attempts are running; SUCCEEDED task-index is not VERIFIED progress')
  assert.equal(model.queuedCount, 1)
  assert.equal(model.activeHandoffs.length, 1)
  assert.deepEqual(model.leaseRefs, ['lease-1'])
  assert.deepEqual(model.nextCards.map(c => c.cardId), ['c07-z-first', 'c07-a-blocked'], 'next cards stay in exact C07 order')
  assert.equal(model.primaryNext.cardId, 'c07-z-first')
  assert.deepEqual(model.suggestions.map(s => s.label), customNext.suggestions.map(s => s.label))
  assert.ok(model.blockedCards.some(c => c.cardId === 'c07-a-blocked'), 'non-ready next card appears in blocked')
  assert.ok(model.blockedTasks.some(t => t.taskKey.taskId === 'T_CONF'))
  assert.equal(model.external.previewLoaded, true)
  assert.equal(model.external.matched, 1)
  assert.equal(model.external.unmatched, 1)
  assert.equal(model.baseline.revision, 7)
  assert.equal(model.baseline.baseSha, sha40('a'))
  assert.equal(model.baseline.previousRevision, 6)

  // Without previewProposal external summary stays honest about not having loaded a new preview.
  const noPreview = buildResumeModel({state: snap, nextResult: customNext, tasks})
  assert.equal(noPreview.external.previewLoaded, false)
  assert.equal(noPreview.external.matched, 0)

  // Uninitialized model never invents tasks or baseline SHAs and preserves C07 reconcile card.
  const uninitNext = nextOkOf({scope: scopeOf('P1', 'V1'), cards: [{...nextOkOf({scope: scopeOf('P1', 'V1')}).cards[0], action: 'reconcile-sources'}], revision: 0})
  const um = buildResumeModel({state: uninitOf('P1', 'V1'), nextResult: uninitNext, tasks: []})
  assert.equal(um.initialized, false)
  assert.equal(um.baseline, null)
  assert.ok(um.uninitializedGaps.includes('CONTINUITY_UNINITIALIZED'))
  assert.equal(um.completed.length, 0)
  assert.equal(um.nextCards.length, 1)
  assert.equal(um.primaryNext.action, 'reconcile-sources')
})

test('filterResumeTasks and filter serialization round-trip and recover from corrupt storage', () => {
  const tasks = [
    snapTask('AlphaBuild', 'VERIFIED', 'CURRENT', ['e1']),
    snapTask('BetaFix', 'PARTIAL', 'INCOMPLETE', ['e2'], {phase: 'testing'}),
    snapTask('GammaDoc', 'CLAIMED_ONLY', 'CURRENT', []),
  ]
  const base = initialResumeFilter()
  assert.equal(filterResumeTasks(tasks, base).length, 3)
  assert.deepEqual(filterResumeTasks(tasks, {...base, query: 'betafix'}).map(t => t.taskKey.taskId), ['BetaFix'])
  assert.deepEqual(filterResumeTasks(tasks, {...base, phase: 'testing'}).map(t => t.taskKey.taskId), ['BetaFix'])
  assert.deepEqual(filterResumeTasks(tasks, {...base, group: 'completed'}).map(t => t.taskKey.taskId), ['AlphaBuild'])
  assert.equal(filterResumeTasks(tasks, {...base, group: 'pending'}).length, 2)

  const f = {...base, query: 'Alpha', group: 'completed'}
  const roundTrip = parseResumeFilter(JSON.parse(serializeFilter(f)))
  assert.deepEqual(roundTrip, f)
  assert.deepEqual(parseResumeFilter(null), base)
  assert.deepEqual(parseResumeFilter({query: 42, group: 'not-a-group', phase: 1}), base)
  assert.deepEqual(parseResumeFilter('bad string'), base)
})

function serializeFilter(f) {
  return JSON.stringify(f)
}

test('C08 i18n tables are key- and placeholder-aligned and format both locales', () => {
  const zh = C08_MESSAGES['zh-CN'], en = C08_MESSAGES.en
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort())
  assert.ok(Object.keys(zh).length >= 30)
  for (const k of Object.keys(zh)) {
    assert.ok(typeof zh[k] === 'string' && zh[k].trim() !== '')
    assert.ok(typeof en[k] === 'string' && en[k].trim() !== '')
    const ph = s => (s.match(/\{\w+\}/g) ?? []).sort()
    assert.deepEqual(ph(zh[k]), ph(en[k]), 'placeholder parity for ' + k)
  }
  assert.equal(c08Locale('en'), 'en')
  assert.equal(c08Locale('zh-CN'), 'zh-CN')
  assert.equal(c08Locale('zh'), 'zh-CN')
  assert.equal(c08Text('en', 'title'), en.title)
  assert.notEqual(c08Text('en', 'title'), c08Text('zh-CN', 'title'))
  assert.equal(c08Text('fr', 'title'), zh.title, 'unknown locale falls back to zh-CN')
  assert.ok(c08Text('zh-CN', 'completed').length > 0)
})
