import assert from 'node:assert/strict'
import {mkdtempSync, realpathSync, rmSync, mkdirSync, writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {randomUUID, createHash} from 'node:crypto'

import {createNew, openKnown, sqlitePorts} from '../../../../../apps/tally-host/src/storage/index.ts'
import {registerRoutes, registerMigrations} from '../../../../../apps/tally-host/src/routes/index.ts'
import {createHost} from '../../../../../apps/tally-host/src/entry.ts'
import {serveWeb} from '../../../../../apps/tally-host/src/routes/http.ts'
import {asId} from '../../../../../apps/tally-host/src/ports/index.ts'
import {scryptHasher} from '../../../../../apps/tally-host/src/session/index.ts'
import {freePort, httpCall, loginHttp} from '../../../journeys/r81/lib/common.mjs'
import {createExchangeContextService} from '../../../../../apps/tally-host/src/continuity/exchange/context-service.ts'
import {exchangeContextRoutes} from '../../../../../apps/tally-host/src/continuity/exchange/context-routes.ts'
import {exchangeRoutes} from '../../../../../apps/tally-host/src/continuity/exchange/routes.ts'

export const T04_EVIDENCE_DIR = 'D:/xDev/_tmp/TALLY_V220_R82/tally/T04'
export const REPO_SLUG = 'acme/widgets'
export const sha40 = label => createHash('sha1').update(String(label)).digest('hex')
export const sha256 = b => createHash('sha256').update(b).digest('hex')

export function makeTemp(t, prefix = 'tally-t04-') {
  const dir = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), prefix)))
  t.after(() => { try { rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 100}) } catch {} })
  return dir
}

export function openStore(directory, mode = 'create') {
  const migrations = registerMigrations()
  const res = mode === 'create'
    ? createNew({directory, namespace: 'tally', migrations})
    : openKnown({directory, namespace: 'tally', migrations})
  assert.equal(res.kind, 'opened', JSON.stringify(res))
  return res.store
}

export function makeLocalRepo(dir) {
  mkdirSync(dir, {recursive: true})
  const git = args => execFileSync('git', args, {
    cwd: dir, encoding: 'utf8', shell: false, windowsHide: true,
    env: {...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0'},
  }).trim()
  git(['init', '-b', 'main'])
  git(['config', 'user.name', 'T04 Fixture'])
  git(['config', 'user.email', 't04@example.test'])
  writeFileSync(join(dir, 'src-a.ts'), 'export const a = 1\n')
  writeFileSync(join(dir, 'README.md'), '# T04 fixture\n')
  git(['add', '.'])
  git(['commit', '-m', 'local base'])
  return {
    dir, git,
    head: () => git(['rev-parse', 'HEAD']),
    status: () => git(['status', '--porcelain']),
    write: (name, content) => writeFileSync(join(dir, name), content, 'utf8'),
  }
}

export function countTable(store, table) {
  const exists = store.select("SELECT name FROM sqlite_master WHERE type='table' AND name=?", [table], 1).length > 0
  if (!exists) return 0
  return Number(store.select(`SELECT count(*) AS n FROM ${table}`, [], 10)[0].n)
}

export function refFor(taskKey) {
  return {
    kind: 'report', refId: 'ref-' + taskKey.taskId + '-' + Math.random().toString(36).slice(2, 8),
    label: 'Verifier report', digest: sha256('ref:' + taskKey.taskId), mediaType: 'text/markdown', origin: 'local-verifier',
  }
}

export function makeEvidence(taskKey, overrides = {}) {
  const id = overrides.evidenceId ?? ('ev-' + randomUUID().slice(0, 8))
  const sourceSha = overrides.sourceSha
  const treeSha = overrides.treeSha
  return {
    evidenceId: id, taskKey, criterionId: overrides.criterionId ?? 'verify:unit',
    sourceSha, treeSha, environment: 'local-node24-win32',
    command: overrides.command ?? 'verify:unit', result: overrides.result ?? 'PASS',
    ref: overrides.ref ?? refFor(taskKey),
    summary: overrides.summary ?? ('Evidence ' + id),
    kind: overrides.kind ?? 'RECEIPT', ...overrides,
  }
}

// Insert evidence directly into R8.1 continuity_evidence table (scope_key layout from continuity/store.ts).
export function seedContinuityEvidence(store, scope, ev) {
  const scopeKey = JSON.stringify([String(scope.projectId), String(scope.versionId), String(scope.repoId), String(scope.ref)])
  const taskKeyJson = JSON.stringify({projectId: ev.taskKey.projectId, versionId: ev.taskKey.versionId, phase: ev.taskKey.phase, taskId: ev.taskKey.taskId})
  store.transact(store.snapshot().revision, tx => {
    tx.run('INSERT OR REPLACE INTO continuity_evidence(scope_key,evidence_id,task_key,source_sha,tree_sha,result,kind,body) VALUES(?,?,?,?,?,?,?,?)',
      [scopeKey, String(ev.evidenceId), taskKeyJson, ev.sourceSha, ev.treeSha, String(ev.result), String(ev.kind), JSON.stringify(ev)])
    return true
  })
}

// Auditable fake GitHub REST transport: records every call's method & path, simulates refs, commits,
// trees, compare ancestry, one-shot/persistent HTTP faults, mid-call hooks and non-GET detection.
export function makeFakeGithub(slug = REPO_SLUG) {
  const state = {
    slug,
    refs: {},
    commits: {},
    trees: {},
    faults: [],
    hooks: [],
    omitFiles: false,
  }
  const calls = []

  const normBranch = r => String(r).replace(/^refs\/heads\//, '').replace(/^heads\//, '')

  function addCommit(label, opts = {}) {
    const branch = opts.branch !== undefined ? normBranch(opts.branch) : null
    const parentSha = opts.parentSha !== undefined ? opts.parentSha : (branch && state.refs['heads/' + branch] ? state.refs['heads/' + branch] : null)
    const sha = opts.sha ?? sha40('commit:' + label)
    const treeSha = opts.treeSha ?? sha40('tree:' + label)
    const message = opts.message ?? ('Commit ' + label)
    const files = (opts.files ?? [{path: 'src/' + label.replace(/[^A-Za-z0-9._-]/g, '-') + '.ts', status: 'modified', additions: 3, deletions: 1}])
      .map(f => ({path: f.path, status: f.status ?? 'modified', previousPath: f.previousPath ?? null, additions: f.additions ?? 1, deletions: f.deletions ?? 0}))
    const committedAt = opts.committedAt ?? '2026-12-26T08:00:00.000Z'
    state.commits[sha] = {sha, treeSha, parentShas: parentSha ? [parentSha] : [], message, committedAt, files}
    state.trees[treeSha] = files.map(f => ({path: f.path, mode: '100644', type: 'blob', sha: sha40('blob:' + sha + ':' + f.path), size: 120}))
    if (branch) state.refs['heads/' + branch] = sha
    return {sha, treeSha}
  }

  function chainFrom(sha) {
    const out = []
    const seen = new Set()
    let cur = sha
    while (cur && state.commits[cur] && !seen.has(cur)) {
      seen.add(cur)
      out.push(cur)
      cur = state.commits[cur].parentShas[0] ?? null
    }
    return out
  }

  function computeCompare(base, head) {
    if (base === head) {
      return {status: 'identical', ahead_by: 0, behind_by: 0, total_commits: 0, merge_base_commit: {sha: base}, commits: [], files: []}
    }
    const baseChain = chainFrom(base), headChain = chainFrom(head)
    const baseSet = new Set(baseChain), headSet = new Set(headChain)
    const headIdx = headChain.indexOf(base) // >=0 means base is ancestor of head (head ahead of base)
    const baseIdx = baseChain.indexOf(head) // >=0 means head is ancestor of base (head behind base)
    if (baseIdx >= 0) {
      const between = baseChain.slice(0, baseIdx)
      return {
        status: 'behind', ahead_by: 0, behind_by: baseIdx, total_commits: baseIdx,
        merge_base_commit: {sha: head},
        commits: between.reverse().map(s => commitBody(s)),
        files: filesBetween(head, base),
      }
    }
    if (headIdx >= 0) {
      const between = headChain.slice(0, headIdx)
      return {
        status: 'ahead', ahead_by: headIdx, behind_by: 0, total_commits: headIdx,
        merge_base_commit: {sha: base},
        commits: between.reverse().map(s => commitBody(s)),
        files: filesBetween(base, head),
      }
    }
    const lca = baseChain.find(s => headSet.has(s)) ?? baseChain.find(s => baseSet.has(s)) ?? null
    const aheadCommits = lca ? baseChain.slice(0, baseChain.indexOf(lca)) : baseChain
    const behindCommits = lca ? headChain.slice(0, headChain.indexOf(lca)) : headChain
    return {
      status: 'diverged', ahead_by: behindCommits.length, behind_by: aheadCommits.length, total_commits: aheadCommits.length + behindCommits.length,
      merge_base_commit: lca ? {sha: lca} : null,
      commits: behindCommits.reverse().map(s => commitBody(s)),
      files: [],
    }
  }

  function filesBetween(a, b) {
    const seen = new Map()
    for (const c of chainFrom(b)) {
      if (c === a) break
      for (const f of state.commits[c].files) if (!seen.has(f.path)) seen.set(f.path, f)
    }
    return [...seen.values()].map(f => ({filename: f.path, status: f.status, previous_filename: f.previousPath ?? undefined, additions: f.additions, deletions: f.deletions}))
  }

  function commitBody(sha) {
    const c = state.commits[sha]
    return {
      sha: c.sha,
      commit: {message: c.message, tree: {sha: c.treeSha}, committer: {date: c.committedAt}, author: {date: c.committedAt}},
      parents: c.parentShas.map(p => ({sha: p})),
      ...(state.omitFiles ? {} : {
        files: c.files.map(f => ({
          filename: f.path, status: f.status,
          ...(f.previousPath ? {previous_filename: f.previousPath} : {}),
          additions: f.additions, deletions: f.deletions,
          patch: '@@ RAW_PATCH_SHOULD_NEVER_LEAVE_ADAPTER @@',
        })),
      }),
    }
  }

  function reply(body, status = 200, headers = {}) {
    return {status, headers: {'content-type': 'application/json', ...headers}, body: typeof body === 'string' ? body : JSON.stringify(body)}
  }

  const transport = async (path, init) => {
    const method = init?.method ?? 'GET'
    calls.push({method, path: String(path)})
    for (const h of state.hooks) await h(String(path), state)
    const faultIdx = state.faults.findIndex(f => f.remaining > 0 && f.matches(String(path)))
    if (faultIdx >= 0) {
      const f = state.faults[faultIdx]
      f.remaining--
      return reply(f.body ?? {message: 'upstream fault secret ghp_1234567890abcdef'}, f.status, f.headers ?? {})
    }
    const u = new URL(String(path), 'https://api.github.com')
    const pathname = decodeURIComponent(u.pathname)
    const prefix = '/repos/' + slug
    if (!pathname.startsWith(prefix + '/')) return reply({message: 'Not Found (repo scope)'}, 404)

    const refPrefix = prefix + '/git/ref/'
    if (pathname.startsWith(refPrefix)) {
      const refName = pathname.slice(refPrefix.length)
      const key = refName.startsWith('refs/') ? refName.slice('refs/'.length) : (refName.startsWith('heads/') || refName.startsWith('tags/') ? refName : 'heads/' + refName)
      const sha = state.refs[key]
      if (!sha) return reply({message: 'Not Found'}, 404)
      return reply({ref: 'refs/' + key, object: {type: 'commit', sha}})
    }
    const treePrefix = prefix + '/git/trees/'
    if (pathname.startsWith(treePrefix)) {
      const treeSha = pathname.slice(treePrefix.length).split('?')[0]
      const tree = state.trees[treeSha]
      if (!tree) return reply({message: 'Not Found'}, 404)
      return reply({sha: treeSha, tree, truncated: false})
    }
    const commitPrefix = prefix + '/commits/'
    if (pathname.startsWith(commitPrefix)) {
      const sha = pathname.slice(commitPrefix.length).split('?')[0]
      if (!state.commits[sha]) return reply({message: 'Not Found'}, 404)
      return reply(commitBody(sha))
    }
    const comparePrefix = prefix + '/compare/'
    if (pathname.startsWith(comparePrefix)) {
      const rest = pathname.slice(comparePrefix.length)
      const at = rest.indexOf('...')
      if (at < 0) return reply({message: 'bad compare'}, 422)
      const base = rest.slice(0, at), head = rest.slice(at + 3)
      if (!state.commits[base] || !state.commits[head]) return reply({message: 'Not Found'}, 404)
      return reply(computeCompare(base, head))
    }
    return reply({message: 'Not Found (unmatched route)'}, 404)
  }

  return {
    state, transport, calls,
    addCommit,
    setRef: (ref, sha) => { state.refs['heads/' + normBranch(ref)] = sha },
    getRef: ref => state.refs['heads/' + normBranch(ref)] ?? null,
    removeCommit: sha => { delete state.commits[sha] },
    failNext: (match, times = 1, status = 503) => {
      const matches = typeof match === 'function' ? match : p => p.includes(String(match))
      state.faults.push({matches, remaining: times, status})
    },
    clearFaults: () => { state.faults.length = 0 },
    nonGetCalls: () => calls.filter(c => c.method !== 'GET'),
    clearCalls: () => { calls.length = 0 },
  }
}

export async function createProjectWithVersion(client, name, canonicalVersion = 'v2.2.0', repoId = 'r1') {
  const p = await client.post('/api/v1/projects', {
    schemaVersion: 1, action: 'createProject', commandId: randomUUID(), expectedRevision: 0,
    scope: {kind: 'GLOBAL'}, payload: {name},
  })
  assert.equal(p.status, 202, p.raw)
  const projectId = p.body.evidenceRefs[0]
  const v = await client.post('/api/v1/projects/' + encodeURIComponent(projectId) + '/versions', {
    schemaVersion: 1, action: 'createVersion', commandId: randomUUID(), expectedRevision: 0,
    scope: {kind: 'PROJECT', projectId, versionId: null}, payload: {canonicalVersion},
  })
  assert.equal(v.status, 202, v.raw)
  const versionId = v.body.evidenceRefs[0]
  return {projectId, versionId}
}

export async function bindProjectRepo(client, projectId, repoId = 'r1', rootRef = 'ws-main') {
  const list = await client.get('/api/v1/projects')
  const row = list.body.data.find(x => x.projectId === projectId)
  const r = await client.post('/api/v1/projects/' + encodeURIComponent(projectId) + '/bindings', {
    schemaVersion: 1, action: 'bindProject', commandId: randomUUID(), expectedRevision: row.revision,
    scope: {kind: 'PROJECT', projectId, versionId: null},
    payload: {repoId, rootRef, executor: 'local-codex', environment: 'local'},
  })
  assert.equal(r.status, 202, r.raw)
}

export function upsertRepoSlug(store, repoId, slug, rootRef = 'ws-main') {
  store.transact(store.snapshot().revision, tx => {
    tx.run('INSERT INTO repositories(repo_id,name) VALUES(?,?) ON CONFLICT(repo_id) DO UPDATE SET name=excluded.name', [repoId, slug])
    tx.run('INSERT INTO approved_roots(repo_id,root_ref,label) VALUES(?,?,?) ON CONFLICT(repo_id,root_ref) DO UPDATE SET label=excluded.label', [repoId, rootRef, rootRef])
    return true
  })
}

export function seedRegistry(store, repoId = 'r1', slug = REPO_SLUG) {
  upsertRepoSlug(store, repoId, slug)
}

export async function loginClient(origin, name = 't04owner', firstRun = true) {
  const r = await loginHttp(origin, name, 'password-123', firstRun)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const headers = {cookie: r.cookie, 'x-csrf-token': r.csrf, origin}
  return {
    accountId: r.accountId, cookie: r.cookie, csrf: r.csrf, headers,
    get: (path, opts = {}) => httpCall(origin, 'GET', path, {headers, ...opts}),
    post: (path, body, opts = {}) => httpCall(origin, 'POST', path, {body, headers, ...opts}),
    ctx: (method = 'POST', path = '/api/v1/continuity/exchange/context-preview') => ({
      request: {method, path, origin, cookie: r.cookie, csrf: r.csrf},
      traceId: 'trace-' + randomUUID().slice(0, 12), actor: r.accountId,
    }),
  }
}

export async function launchRegisterHost(t, {store, exchange, workspacePath, githubTransport, origin: givenOrigin, closeStore = true}) {
  const port = givenOrigin ? Number(new URL(givenOrigin).port) : await freePort()
  const origin = givenOrigin ?? 'http://127.0.0.1:' + port
  const opts = {origin}
  if (exchange !== undefined) opts.exchange = exchange
  if (workspacePath !== undefined) opts.workspacePath = workspacePath
  if (githubTransport !== undefined) opts.githubTransport = githubTransport
  const host = registerRoutes(store, opts)
  const server = serveWeb(host)
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  let closed = false
  const close = async () => {
    if (closed) return
    closed = true
    try { await new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }) } catch {}
    if (closeStore) { try { store.close() } catch {} }
  }
  t.after(close)
  return {origin, host, server, close, store}
}

// Launches a createHost HTTP server with real session/CSRF handling and T04 routes (and optional
// exchangeRoutes composition) mounted on the given origin port. Store stays open for the caller.
export async function launchT04HttpServer(t, {store, origin, githubTransport, resolveTasks, listEvidence, canReadRef, mountViaExchangeRoutes = false, serviceOptions = {}, taskSpec}) {
  const sp = sqlitePorts(store)
  const port = Number(new URL(origin).port)
  let capturedSessions = null
  let ctxService = null
  const host = createHost({
    clock: {now: () => new Date().toISOString()}, ids: {next: () => asId(randomUUID())}, log: {write: () => {}},
    accounts: sp.accounts, sessions: sp.sessions, projects: sp.projects, repositories: sp.repositories, approvedRoots: sp.approvedRoots,
  }, {
    origin,
    mount: (sessions) => {
      capturedSessions = sessions
      ctxService = createExchangeContextService({
        store, projects: sp.projects, repositories: sp.repositories, sessions,
        ...(githubTransport ? {githubTransport} : {}),
        ...(resolveTasks ? {resolveTasks} : {}),
        ...(listEvidence ? {listEvidence} : {}),
        ...(canReadRef ? {canReadRef} : {}),
        ...(taskSpec ? {resolveTask: async () => taskSpec} : {}),
      }, {origin, ...serviceOptions})
      if (mountViaExchangeRoutes) {
        const stubExchange = {
          probe: async () => ({}), bind: async () => ({}), listMappings: async () => [], listOptions: async () => ({}),
        }
        return [...exchangeRoutes({service: stubExchange, context: ctxService})]
      }
      return [...exchangeContextRoutes({service: ctxService})]
    },
  })
  const server = serveWeb(host)
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    try { await new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }) } catch {}
  })
  return {
    origin, host, server, store, sp,
    service: () => ctxService,
    sessionService: () => capturedSessions,
    closeHttp: async () => { try { await new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }) } catch {} },
  }
}

export async function makeSeededProject(t, {slug = REPO_SLUG, ref = 'main', repoId = 'r1'} = {}) {
  const dir = makeTemp(t, 't04-proj-')
  const store = openStore(join(dir, 'data'))
  const repo = makeLocalRepo(join(dir, 'worktree'))
  upsertRepoSlug(store, repoId, slug)
  t.after(() => { try { store.close() } catch {} })
  const fake = makeFakeGithub(slug)
  const reg = await launchRegisterHost(t, {store, githubTransport: fake.transport, workspacePath: () => repo.dir, closeStore: false})
  const owner = await loginClient(reg.origin, 't04owner-' + randomUUID().slice(0, 6), true)
  const proj = await createProjectWithVersion(owner, 'T04 Project ' + randomUUID().slice(0, 6), 'v2.2.0', repoId)
  await bindProjectRepo(owner, proj.projectId, repoId)
  upsertRepoSlug(store, repoId, slug)
  await reg.close()
  const scope = {projectId: proj.projectId, versionId: proj.versionId, repoId, ref}
  return {dir, store, repo, origin: reg.origin, owner, projectId: proj.projectId, versionId: proj.versionId, scope, fake, slug, repoId}
}

export async function assertNoContextWrites(store, fn) {
  const revBefore = store.snapshot().revision
  const handoffsBefore = countTable(store, 'continuity_handoffs')
  const previewsBefore = countTable(store, 'exchange_context_previews')
  await fn()
  assert.equal(store.snapshot().revision, revBefore, 'Store write revision must be unchanged')
  assert.equal(countTable(store, 'continuity_handoffs'), handoffsBefore, 'no continuity_handoffs row written')
  assert.equal(countTable(store, 'exchange_context_previews'), previewsBefore, 'no exchange_context_previews row written')
}

export function assertNoLocalPathsOrSecrets(serialized) {
  assert.ok(!/C:\\Users\\/i.test(serialized), 'serialized output must not leak Windows user paths')
  assert.ok(!/\/home\/[A-Za-z0-9._-]+\//.test(serialized), 'serialized output must not leak Unix home paths')
  assert.ok(!/ghp_[A-Za-z0-9]{10,}/.test(serialized), 'serialized output must not leak token patterns')
  assert.ok(!serialized.includes('RAW_PATCH_SHOULD_NEVER_LEAVE_ADAPTER'), 'raw patch text must not leak')
}
