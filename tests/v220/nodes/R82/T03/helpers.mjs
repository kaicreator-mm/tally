import assert from 'node:assert/strict'
import {mkdtempSync, realpathSync, rmSync, mkdirSync, writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {createHash} from 'node:crypto'

import {createNew, openKnown} from '../../../../../apps/tally-host/src/storage/index.ts'
import {registerRoutes, registerMigrations} from '../../../../../apps/tally-host/src/routes/index.ts'
import {serveWeb} from '../../../../../apps/tally-host/src/routes/http.ts'
import {scryptHasher} from '../../../../../apps/tally-host/src/session/index.ts'
import {freePort, httpCall, loginHttp} from '../../../journeys/r81/lib/common.mjs'

export {makeInboxSim} from '../T02/helpers.mjs'
export {resolveRealRcloneExe} from '../T02/helpers.mjs'

export const T03_EVIDENCE_DIR = 'D:/xDev/_tmp/TALLY_V220_R82/tally/T03'
export const sha256 = b => createHash('sha256').update(b).digest('hex')

export function makeTemp(t, prefix = 'tally-t03-') {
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
  git(['config', 'user.name', 'T03 Fixture'])
  git(['config', 'user.email', 't03@example.test'])
  writeFileSync(join(dir, 'src-a.ts'), 'export const a = 1\n')
  writeFileSync(join(dir, 'README.md'), '# T03 fixture\n')
  git(['add', '.'])
  git(['commit', '-m', 'base'])
  return {dir, head: () => git(['rev-parse', 'HEAD']), status: () => git(['status', '--porcelain'])}
}

export function seedRegistry(store, repoId = 'r1', rootRef = 'ws-main') {
  store.transact(store.snapshot().revision, tx => {
    tx.run('INSERT INTO repositories(repo_id,name) VALUES(?,?) ON CONFLICT(repo_id) DO UPDATE SET name=excluded.name', [repoId, 'example/repo'])
    tx.run('INSERT INTO approved_roots(repo_id,root_ref,label) VALUES(?,?,?) ON CONFLICT(repo_id,root_ref) DO UPDATE SET label=excluded.label', [repoId, rootRef, 'main workspace'])
    return true
  })
}

export async function launchT03Host(t, {store, exchange, workspacePath, githubTransport, origin: givenOrigin, closeStore = true}) {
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

export async function loginClient(origin, name = 't03owner', firstRun = true) {
  const r = await loginHttp(origin, name, 'password-123', firstRun)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const headers = {cookie: r.cookie, 'x-csrf-token': r.csrf}
  return {
    accountId: r.accountId, cookie: r.cookie, csrf: r.csrf, headers,
    get: (path, opts = {}) => httpCall(origin, 'GET', path, {headers, ...opts}),
    post: (path, body, opts = {}) => httpCall(origin, 'POST', path, {body, headers, ...opts}),
    ctx: (method = 'POST', path = '/api/v1/continuity/exchange/material-preview') => ({
      request: {method, path, origin: (origin), cookie: r.cookie, csrf: r.csrf},
      traceId: 'trace-' + randomUUID().slice(0, 12), actor: r.accountId,
    }),
  }
}

export async function createProjectWithVersion(client, name, canonicalVersion = 'v2.2.0') {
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
  return {projectId, versionId, scope: {projectId, versionId, repoId: 'r1', ref: 'main'}}
}

export async function bindProject(client, projectId) {
  const list = await client.get('/api/v1/projects')
  const row = list.body.data.find(x => x.projectId === projectId)
  const r = await client.post('/api/v1/projects/' + encodeURIComponent(projectId) + '/bindings', {
    schemaVersion: 1, action: 'bindProject', commandId: randomUUID(), expectedRevision: row.revision,
    scope: {kind: 'PROJECT', projectId, versionId: null},
    payload: {repoId: 'r1', rootRef: 'ws-main', executor: 'local-codex', environment: 'local'},
  })
  assert.equal(r.status, 202, r.raw)
}

export function fakeGithubTransport() {
  const calls = []
  const transport = async (path, init) => {
    calls.push({path: String(path), method: init?.method ?? 'GET'})
    return {status: 404, headers: {'content-type': 'application/json'}, body: JSON.stringify({message: 'Not Found (offline fixture)'})}
  }
  return {transport, calls}
}

export async function bindExchangeInbox(client, scope, extra = {}) {
  const r = await client.post('/api/v1/continuity/exchange/bind', {
    ...scope, remoteKey: 'drive', rootKey: 'inbox', direction: 'inbox', pollEnabled: false,
    requestId: 'bind-' + randomUUID(), revision: 0, ...extra,
  })
  assert.equal(r.status, 200, r.raw)
  return r.body
}

// Stage real local files through T02 scan + selected download into Host private staging on disk.
export async function createStager(client, scope, mappingId) {
  return {
    async stage(name, content, meta = {}) {
      return {name, content, meta}
    },
  }
}

// Stages a set of files at once via one T02 scan, then downloads each on demand and returns a map name -> staging receipt.
export async function stageBatch(sim, client, scope, mappingId, entries) {
  for (const e of entries) sim.addFile(e.name, e.content, {id: e.id ?? ('id-' + sha256(String(e.name)).slice(0, 16)), modTime: e.modTime ?? undefined, noSha: e.noSha ?? undefined})
  const scan = await client.post('/api/v1/continuity/exchange/scan', {...scope, mappingId, limit: 200})
  assert.equal(scan.status, 200, scan.raw)
  const out = {}
  for (const e of entries) {
    const item = scan.body.items.find(i => i.name === e.name)
    assert.ok(item, 'scan item missing for ' + e.name + ': ' + scan.raw.slice(0, 500))
    const dl = await client.post('/api/v1/continuity/exchange/download', {
      ...scope, mappingId, itemIds: [item.itemKey], requestId: 'stage-dl-' + randomUUID(),
    })
    assert.equal(dl.status, 200, dl.raw)
    out[e.name] = {stagingId: dl.body.items[0].stagingId, sha256: dl.body.items[0].contentSha256, itemKey: item.itemKey}
  }
  return out
}

export function insertAccountWithGrant(store, name, password, projectId, access = 'write') {
  const accountId = 'acct-' + randomUUID().replace(/-/g, '').slice(0, 12)
  store.transact(store.snapshot().revision, tx => {
    tx.run('INSERT INTO accounts(account_id,name,password_hash,roles,session_epoch,created_at) VALUES(?,?,?,?,?,?)',
      [accountId, name, scryptHasher().hash(password), JSON.stringify(['member']), 0, new Date().toISOString()])
    tx.run('INSERT INTO grants(project_id,account_id,access) VALUES(?,?,?)', [projectId, accountId, access])
    return true
  })
  return accountId
}

export function getContinuityRevision(client, scope) {
  return client.get('/api/v1/continuity/state?' + new URLSearchParams({projectId: scope.projectId, versionId: scope.versionId, repoId: scope.repoId, ref: scope.ref})).then(r => {
    assert.equal(r.status, 200, r.raw)
    return r.body.revision ?? 0
  })
}

export function countTable(store, table) {
  const exists = store.select("SELECT name FROM sqlite_master WHERE type='table' AND name=?", [table], 1).length > 0
  if (!exists) return 0
  return Number(store.select(`SELECT count(*) AS n FROM ${table}`, [], 10)[0].n)
}
