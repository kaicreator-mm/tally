import assert from 'node:assert/strict'
import {mkdtempSync, realpathSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, statSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {join, dirname, isAbsolute, basename} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {randomUUID, createHash} from 'node:crypto'

import {createNew, openKnown, sqlitePorts} from '../../../../../apps/tally-host/src/storage/index.ts'
import {registerRoutes, registerMigrations} from '../../../../../apps/tally-host/src/routes/index.ts'
import {createHost} from '../../../../../apps/tally-host/src/entry.ts'
import {serveWeb} from '../../../../../apps/tally-host/src/routes/http.ts'
import {asId} from '../../../../../apps/tally-host/src/ports/index.ts'
import {scryptHasher} from '../../../../../apps/tally-host/src/session/index.ts'
import {RcloneAdapterError} from '../../../../../apps/tally-host/src/adapters/rclone/index.ts'
import {createRcloneAdapter, createDefaultRcloneRunner} from '../../../../../apps/tally-host/src/adapters/rclone/index.ts'
import {createExchangeService} from '../../../../../apps/tally-host/src/continuity/exchange/service.ts'
import {createExchangeInboxService} from '../../../../../apps/tally-host/src/continuity/exchange/inbox-service.ts'
import {createExchangeContextService} from '../../../../../apps/tally-host/src/continuity/exchange/context-service.ts'
import {createExchangeOutboxService} from '../../../../../apps/tally-host/src/continuity/exchange/outbox-service.ts'
import {exchangeRoutes} from '../../../../../apps/tally-host/src/continuity/exchange/routes.ts'
import {callElement} from '../../../../../apps/tally-host/src/continuity/exchange/elements.ts'
import {freePort, httpCall, loginHttp} from '../../../journeys/r81/lib/common.mjs'

export const T05_EVIDENCE_DIR = 'D:/xDev/_tmp/TALLY_V220_R82/tally/T05'
export const SLUG = 'acme/widgets'
export const sha256 = b => createHash('sha256').update(b).digest('hex')
export const sha40 = label => createHash('sha1').update(String(label)).digest('hex')
export const fwd = p => String(p).replaceAll('\\', '/')

export function makeTemp(t, prefix = 'tally-t05-') {
  const dir = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), prefix)))
  t.after(() => { try { rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 100}) } catch {} })
  return dir
}

export function openStore(directory, mode = 'create') {
  const migrations = registerMigrations()
  const res = mode === 'create' ? createNew({directory, namespace: 'tally', migrations}) : openKnown({directory, namespace: 'tally', migrations})
  assert.equal(res.kind, 'opened', JSON.stringify(res))
  return res.store
}

export function countTable(store, table) {
  const exists = store.select("SELECT name FROM sqlite_master WHERE type='table' AND name=?", [table], 1).length > 0
  if (!exists) return 0
  return Number(store.select(`SELECT count(*) AS n FROM ${table}`, [], 10)[0].n)
}

export function upsertRepoSlug(store, repoId, slug, rootRef = 'ws-main') {
  store.transact(store.snapshot().revision, tx => {
    tx.run('INSERT INTO repositories(repo_id,name) VALUES(?,?) ON CONFLICT(repo_id) DO UPDATE SET name=excluded.name', [repoId, slug])
    tx.run('INSERT INTO approved_roots(repo_id,root_ref,label) VALUES(?,?,?) ON CONFLICT(repo_id,root_ref) DO UPDATE SET label=excluded.label', [repoId, rootRef, rootRef])
    return true
  })
}

export function resolveRealRcloneExe() {
  if (process.env.RCLONE_BIN && isAbsolute(process.env.RCLONE_BIN) && existsSync(process.env.RCLONE_BIN)) return process.env.RCLONE_BIN
  const name = process.platform === 'win32' ? 'rclone.exe' : 'rclone'
  for (const dir of (process.env.PATH ?? '').split(process.platform === 'win32' ? ';' : ':')) {
    if (!dir) continue
    const candidate = join(dir, name)
    if (existsSync(candidate)) return candidate
  }
  if (process.platform === 'win32') {
    const out = execFileSync('where.exe', ['rclone'], {encoding: 'utf8', windowsHide: true}).split(/\r?\n/).filter(Boolean)
    if (out[0]) return out[0].trim()
  }
  throw new Error('rclone executable not found')
}

export function makeFakeGithub(slug = SLUG) {
  const state = {slug, refs: {}, commits: {}, trees: {}}
  const calls = []
  const transport = async path => {
    calls.push({method: 'GET', path: String(path)})
    const u = new URL(String(path), 'https://api.github.com')
    const pathname = decodeURIComponent(u.pathname)
    const prefix = '/repos/' + slug
    if (!pathname.startsWith(prefix + '/')) return {status: 404, headers: {}, body: '{"message":"Not Found"}'}
    const rep = (b, status = 200) => ({status, headers: {}, body: JSON.stringify(b)})
    if (pathname.startsWith(prefix + '/git/ref/')) {
      const refName = pathname.slice((prefix + '/git/ref/').length)
      const key = refName.startsWith('refs/') ? refName.slice(5) : (refName.startsWith('heads/') ? refName : 'heads/' + refName)
      const sha = state.refs[key]
      return sha ? rep({ref: 'refs/' + key, object: {type: 'commit', sha}}) : rep({message: 'Not Found'}, 404)
    }
    if (pathname.startsWith(prefix + '/git/trees/')) {
      const treeSha = pathname.slice((prefix + '/git/trees/').length)
      const tree = state.trees[treeSha]
      return tree ? rep({sha: treeSha, tree, truncated: false}) : rep({message: 'Not Found'}, 404)
    }
    if (pathname.startsWith(prefix + '/commits/')) {
      const sha = pathname.slice((prefix + '/commits/').length)
      const c = state.commits[sha]
      return c ? rep({sha: c.sha, commit: {message: c.message, tree: {sha: c.treeSha}, committer: {date: '2026-12-26T10:00:00Z'}}, parents: c.parentShas.map(p => ({sha: p})), files: []}) : rep({message: 'Not Found'}, 404)
    }
    if (pathname.startsWith(prefix + '/compare/')) {
      const rest = pathname.slice((prefix + '/compare/').length)
      const at = rest.indexOf('...')
      const base = rest.slice(0, at), head = rest.slice(at + 3)
      const chainOf = s => {
        const out = []; let cur = s; const seen = new Set()
        while (cur && state.commits[cur] && !seen.has(cur)) { seen.add(cur); out.push(cur); cur = state.commits[cur].parentShas[0] ?? null }
        return out
      }
      if (base === head) return rep({status: 'identical', ahead_by: 0, behind_by: 0, total_commits: 0, merge_base_commit: {sha: base}, commits: [], files: []})
      const hc = chainOf(head), bi = hc.indexOf(base)
      if (bi >= 0) return rep({status: 'ahead', ahead_by: bi, behind_by: 0, total_commits: bi, merge_base_commit: {sha: base}, commits: [], files: []})
      return rep({status: 'diverged', ahead_by: 1, behind_by: 1, total_commits: 2, merge_base_commit: {sha: sha40('mb-' + base + head)}, commits: [], files: []})
    }
    return {status: 404, headers: {}, body: '{"message":"Not Found"}'}
  }
  return {
    transport, calls,
    addCommit(label, opts = {}) {
      const branch = opts.branch ?? 'main'
      const key = 'heads/' + branch
      const parentSha = opts.parentSha !== undefined ? opts.parentSha : (state.refs[key] ?? null)
      const sha = sha40('commit:' + label), treeSha = sha40('tree:' + label)
      state.commits[sha] = {sha, treeSha, parentShas: parentSha ? [parentSha] : [], message: opts.message ?? label}
      state.trees[treeSha] = [{path: 'README.md', mode: '100644', type: 'blob'}]
      if (branch) state.refs[key] = sha
      return {sha, treeSha}
    },
    setRef(branch, sha) { state.refs['heads/' + branch] = sha },
    getRef(branch = 'main') { return state.refs['heads/' + branch] ?? null },
  }
}

// Isolated real rclone local-alias configuration with separate outbox and inbox backends.
export function makeIsolatedRclone(t, prefix = 't05-iso-rclone-') {
  const work = makeTemp(t, prefix)
  const remoteOutDir = join(work, 'outbox 远端 本地'), remoteInDir = join(work, 'inbox 远端 本地'), roDir = join(work, 'ro 只读 外部')
  const stagingDir = join(work, 'staging 上传'), privateStaging = join(work, 'private 回读暂存')
  const cfgDir = join(work, 'cfg'), homeDir = join(work, 'home'), tempDir = join(work, 'tmp')
  for (const d of [remoteOutDir, remoteInDir, roDir, stagingDir, privateStaging, cfgDir, homeDir, tempDir]) mkdirSync(d, {recursive: true})
  const cfgFile = join(cfgDir, 'rclone.conf')
  const ini = [
    '[t05out]', 'type = alias', 'remote = ' + fwd(remoteOutDir), '',
    '[t05in]', 'type = alias', 'remote = ' + fwd(remoteInDir), '',
    '[t05ro]', 'type = alias', 'remote = ' + fwd(roDir), '',
  ].join('\n')
  writeFileSync(cfgFile, ini, 'utf8')

  const exe = resolveRealRcloneExe()
  const defaultRunner = createDefaultRcloneRunner({configPath: cfgFile, homeDir, tempDir})
  const roots = [
    {remoteKey: 'drive_out', rootKey: 'out-root', label: 'Local Outbox', target: 't05out:', mode: 'readwrite'},
    {remoteKey: 'drive_in', rootKey: 'in-root', label: 'Local Inbox', target: 't05in:', mode: 'readwrite'},
    {remoteKey: 'drive_ro', rootKey: 'ro-root', label: 'External ReadOnly', target: 't05ro:', mode: 'readonly', readOnly: true, external: true},
  ]
  const adapterOptions = {
    executable: exe, runner: defaultRunner, roots,
    staging: {outbox: stagingDir, work: stagingDir},
    stagingRoot: privateStaging, configPath: cfgFile, homeDir, tempDir,
    limits: {maxBytes: 10485760, maxEntries: 500, timeoutMs: 60000},
  }
  return {work, dirs: {remoteOutDir, remoteInDir, roDir, stagingDir, privateStaging}, roots, adapterOptions, exe, cfgFile}
}

// Records adapter calls and supports fault injection (e.g. response lost AFTER write completes).
export function wrapAdapterSpy(adapter) {
  const spy = {
    calls: [], faults: [],
    clear() { this.calls.length = 0 },
    of(method) { return this.calls.filter(c => c.method === method) },
  }
  async function run(method, input, fn) {
    const rec = {method, input: structuredClone(input ?? {}), ok: null}
    spy.calls.push(rec)
    for (let i = 0; i < spy.faults.length; i++) {
      const f = spy.faults[i]
      if (f.times <= 0 || f.method !== method) continue
      if (f.match && !f.match(input ?? {})) continue
      f.times--
      if (f.action) await f.action(input ?? {})
      const err = f.error ?? new RcloneAdapterError(f.code ?? 'UNKNOWN_REMOTE', {reason: f.reason ?? 'INJECTED_FAULT'})
      rec.ok = false; rec.fault = f.code ?? 'UNKNOWN_REMOTE'
      throw err
    }
    const out = await fn()
    rec.ok = true
    return out
  }
  const wrapped = {
    roots: adapter.roots,
    plan: (input, ...rest) => adapter.plan(input, ...rest),
    probe: (input, ...rest) => run('probe', input, () => adapter.probe(input, ...rest)),
    list: (input, ...rest) => run('list', input, () => adapter.list(input, ...rest)),
    pull: (input, ...rest) => run('pull', input, () => adapter.pull(input, ...rest)),
    put: (input, ...rest) => run('put', input, () => adapter.put(input, ...rest)),
    execute: (input, ...rest) => adapter.execute(input, ...rest),
    runRclone: (input, ...rest) => adapter.runRclone(input, ...rest),
  }
  return {wrapped, spy}
}

export async function loginClient(origin, name, firstRun = true) {
  const r = await loginHttp(origin, name, 'password-123', firstRun)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const headers = {cookie: r.cookie, 'x-csrf-token': r.csrf, origin}
  return {
    accountId: r.accountId, cookie: r.cookie, csrf: r.csrf, headers,
    get: (path, opts = {}) => httpCall(origin, 'GET', path, {headers, ...opts}),
    post: (path, body, opts = {}) => httpCall(origin, 'POST', path, {body, headers, ...opts}),
    ctx: (method = 'POST', path = '/api/v1/continuity/exchange/prepare') => ({
      request: {method, path, origin, cookie: r.cookie, csrf: r.csrf},
      traceId: 'trace-' + randomUUID().slice(0, 12), actor: r.accountId,
    }),
  }
}

export async function createProjectWithVersion(client, name) {
  const p = await client.post('/api/v1/projects', {
    schemaVersion: 1, action: 'createProject', commandId: randomUUID(), expectedRevision: 0,
    scope: {kind: 'GLOBAL'}, payload: {name},
  })
  assert.equal(p.status, 202, p.raw)
  const projectId = p.body.evidenceRefs[0]
  const v = await client.post('/api/v1/projects/' + encodeURIComponent(projectId) + '/versions', {
    schemaVersion: 1, action: 'createVersion', commandId: randomUUID(), expectedRevision: 0,
    scope: {kind: 'PROJECT', projectId, versionId: null}, payload: {canonicalVersion: 'v2.2.0'},
  })
  assert.equal(v.status, 202, v.raw)
  return {projectId, versionId: v.body.evidenceRefs[0]}
}

export async function bindProjectRepo(client, projectId, repoId = 'r1') {
  const list = await client.get('/api/v1/projects')
  const row = list.body.data.find(x => x.projectId === projectId)
  const r = await client.post('/api/v1/projects/' + encodeURIComponent(projectId) + '/bindings', {
    schemaVersion: 1, action: 'bindProject', commandId: randomUUID(), expectedRevision: row.revision,
    scope: {kind: 'PROJECT', projectId, versionId: null},
    payload: {repoId, rootRef: 'ws-main', executor: 'local-codex', environment: 'local'},
  })
  assert.equal(r.status, 202, r.raw)
}

// Full harness: real Store + real session/CSRF HTTP host with T01/T02/T04/T05 exchange routes,
// real rclone adapter (spy-wrapped) and offline fake GitHub transport.
export async function setupRcloneOutbox(t, opts = {}) {
  const rclone = makeIsolatedRclone(t)
  const work = rclone.work
  const store = openStore(join(work, 'data'))
  upsertRepoSlug(store, 'r1', opts.slug ?? SLUG)
  let closedStore = false
  t.after(() => { if (!closedStore) { closedStore = true; try { store.close() } catch {} } })

  const fakeGh = opts.fakeGh ?? makeFakeGithub(opts.slug ?? SLUG)
  const port = await freePort()
  const origin = 'http://127.0.0.1:' + port

  // Seed users, project, binding and exchange mappings via full registerRoutes HTTP.
  const seedHost = registerRoutes(store, {origin, exchange: rclone.adapterOptions, githubTransport: fakeGh.transport, workspacePath: () => join(work, 'workspace')})
  const seedServer = serveWeb(seedHost)
  seedServer.listen(port, '127.0.0.1')
  await once(seedServer, 'listening')
  const owner = await loginClient(origin, 't05owner-' + randomUUID().slice(0, 6), true)
  const proj = await createProjectWithVersion(owner, 'T05 Rclone Project ' + randomUUID().slice(0, 5))
  await bindProjectRepo(owner, proj.projectId, 'r1')
  upsertRepoSlug(store, 'r1', opts.slug ?? SLUG)

  async function bindMapping(remoteKey, rootKey, direction, requestId) {
    const r = await owner.post('/api/v1/continuity/exchange/bind', {
      projectId: proj.projectId, versionId: proj.versionId, repoId: 'r1', ref: opts.ref ?? 'main',
      remoteKey, rootKey, direction, pollEnabled: false, requestId, revision: 0,
    })
    assert.equal(r.status, 200, r.raw)
    return r.body
  }
  const outboxMapping = opts.skipOutboxMapping ? null : await bindMapping('drive_out', 'out-root', 'outbox', 'bind-out-' + randomUUID())
  const inboxMapping = await bindMapping('drive_in', 'in-root', 'inbox', 'bind-in-' + randomUUID())
  await new Promise(r => { seedServer.close(() => r()); seedServer.closeAllConnections?.() })

  const realAdapter = createRcloneAdapter(rclone.adapterOptions)
  const {wrapped: spyAdapter, spy} = wrapAdapterSpy(realAdapter)
  const sp = sqlitePorts(store)
  const scope = {projectId: proj.projectId, versionId: proj.versionId, repoId: 'r1', ref: opts.ref ?? 'main'}

  let t01Svc = null, t02Svc = null, t04Svc = null, t05Svc = null
  const host = createHost({
    clock: {now: () => new Date().toISOString()}, ids: {next: () => asId(randomUUID())}, log: {write: () => {}},
    accounts: sp.accounts, sessions: sp.sessions, projects: sp.projects, repositories: sp.repositories, approvedRoots: sp.approvedRoots,
  }, {
    origin,
    mount: (sessions) => {
      t01Svc = createExchangeService({store, projects: sp.projects, sessions, adapter: realAdapter, roots: rclone.roots}, {origin})
      t02Svc = createExchangeInboxService({store, projects: sp.projects, sessions, adapter: realAdapter, roots: rclone.roots}, {
        origin, stagingBaseDir: join(work, 't02-staging'), ...(opts.t02Options ?? {}),
      })
      t04Svc = createExchangeContextService({store, projects: sp.projects, repositories: sp.repositories, sessions, githubTransport: fakeGh.transport}, {origin})
      t05Svc = createExchangeOutboxService({
        store, projects: sp.projects, repositories: sp.repositories, sessions,
        adapter: opts.customAdapter ?? spyAdapter, roots: rclone.roots,
        contextService: opts.contextService ?? t04Svc,
        ...(opts.onElementCall ? {onElementCall: opts.onElementCall} : {}),
      }, {origin, driveEnabled: opts.driveEnabled !== false, ...(opts.t05Options ?? {})})
      return [...exchangeRoutes({service: t01Svc, inbox: t02Svc, context: t04Svc, outbox: t05Svc})]
    },
  })
  const server = serveWeb(host)
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    try { await new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }) } catch {}
    if (!closedStore) { closedStore = true; try { store.close() } catch {} }
  })

  async function scanInbox() {
    const r = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId: inboxMapping.mappingId, limit: 200})
    assert.equal(r.status, 200, r.raw)
    return r.body
  }
  async function downloadItems(itemIds) {
    const r = await owner.post('/api/v1/continuity/exchange/download', {
      ...scope, mappingId: inboxMapping.mappingId, itemIds, requestId: 't05-dl-' + randomUUID(),
    })
    assert.equal(r.status, 200, r.raw)
    return r.body
  }
  async function stageLoose(name, content) {
    const full = join(rclone.dirs.remoteInDir, name)
    mkdirSync(dirname(full), {recursive: true})
    writeFileSync(full, Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'))
    const scan = await scanInbox()
    const item = scan.items.find(i => i.name === name && i.relativePath === name)
    assert.ok(item, 'loose inbox item not found: ' + name + ' ' + JSON.stringify(scan.items.map(i => i.name)))
    const dl = await downloadItems([item.itemKey])
    return dl.items[0]
  }
  async function stagePackage(dirName, filesMap) {
    for (const [rel, content] of Object.entries(filesMap)) {
      const full = join(rclone.dirs.remoteInDir, dirName, ...rel.split('/'))
      mkdirSync(dirname(full), {recursive: true})
      writeFileSync(full, Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'))
    }
    const scan = await scanInbox()
    const item = scan.items.find(i => i.entryKind === 'package' && i.relativePath === dirName)
    assert.ok(item, 'package inbox item not found for ' + dirName + ': ' + JSON.stringify(scan.items.map(i => ({n: i.name, k: i.entryKind, r: i.relativePath}))))
    const dl = await downloadItems([item.itemKey])
    return dl.items[0]
  }

  return {
    work, store, origin, owner, scope, projectId: proj.projectId, versionId: proj.versionId,
    rclone, realAdapter, adapter: spyAdapter, spy, fakeGh, sp, outboxMapping, inboxMapping,
    outbox: () => t05Svc, t04: () => t04Svc, t02: () => t02Svc, t01: () => t01Svc,
    scanInbox, downloadItems, stageLoose, stagePackage,
  }
}

// Creates a T04 context preview on fake GitHub branch `ref` for env.scope.
export async function makeT04Context(env, label = 'base', opts = {}) {
  const ref = opts.ref ?? env.scope.ref ?? 'main'
  const commit = env.fakeGh.addCommit(label, {branch: ref, message: opts.message ?? label})
  const prev = await env.t04().preview(env.owner.ctx('POST'), {
    projectId: env.scope.projectId, versionId: env.scope.versionId, repoId: env.scope.repoId, ref,
    ...(opts.taskKey ? {taskKey: opts.taskKey} : {}), requestId: 't04-ctx-' + label + '-' + randomUUID().slice(0, 6),
    ...(opts.historyMode !== undefined ? {historyMode: opts.historyMode} : {}),
  })
  return {commit, preview: prev}
}

export function listDiskFiles(root) {
  if (!existsSync(root)) return []
  const out = []
  const walk = dir => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name)
      const st = statSync(full)
      if (st.isDirectory()) walk(full)
      else if (st.isFile()) out.push(full)
    }
  }
  walk(root)
  return out.sort()
}

export function assertNoLocalPaths(text) {
  const s = typeof text === 'string' ? text : JSON.stringify(text)
  assert.ok(!/C:\\Users\\/i.test(s) && !s.includes('\\Users\\'), 'leaked Windows user path')
  assert.ok(!/\/home\/[A-Za-z0-9._-]+\//.test(s), 'leaked Unix home path')
  assert.ok(!/ghp_[A-Za-z0-9]{10,}/.test(s), 'leaked token pattern')
}

// Minimal STORED ZIP reader for verifying T05 zipBase64 downloads (checks EOCD, central & local headers).
export function readStoredZipEntries(bufInput) {
  const buf = Buffer.from(bufInput)
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  assert.ok(eocd >= 0, 'EOCD signature found')
  const count = buf.readUInt16LE(eocd + 10)
  let offset = buf.readUInt32LE(eocd + 16)
  const out = []
  for (let n = 0; n < count; n++) {
    assert.equal(buf.readUInt32LE(offset), 0x02014b50, 'central directory signature')
    const method = buf.readUInt16LE(offset + 10)
    const compSize = buf.readUInt32LE(offset + 20)
    const nameLen = buf.readUInt16LE(offset + 28)
    const extraLen = buf.readUInt16LE(offset + 30)
    const commentLen = buf.readUInt16LE(offset + 32)
    const localOffset = buf.readUInt32LE(offset + 42)
    const name = buf.subarray(offset + 46, offset + 46 + nameLen).toString('utf8')
    assert.equal(buf.readUInt32LE(localOffset), 0x04034b50, 'local header signature')
    const lNameLen = buf.readUInt16LE(localOffset + 26), lExtraLen = buf.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + lNameLen + lExtraLen
    const data = buf.subarray(dataStart, dataStart + compSize)
    assert.equal(method, 0, 'stored method')
    out.push({name, data, method})
    offset += 46 + nameLen + extraLen + commentLen
  }
  return out
}

// Builds a compliant incoming reply package using locked R4 render + manifest elements.
export function buildReplyPackageFiles({packageId, handoffId, replyTo, scope, source, goal, taskKey = null, payload = [], unfinished = []}) {
  const rendered = callElement('agent.handoff.package', {
    operation: 'render', packageId, handoffId, replyTo, peer: 'gemini', direction: 'inbox',
    scope, source, locale: 'zh-CN',
    context: {goal, acceptance: ['核对回交说明'], allowedScope: ['仅回交材料'], unfinished, taskKey},
    artifacts: payload.map(p => ({path: p.path, content: p.content, kind: 'text'})),
  })
  const built = callElement('artifact.manifest', {
    operation: 'build', header: rendered.manifestInput.header,
    files: rendered.files.map(f => ({path: f.path, kind: f.kind, data: f.content})),
  })
  const out = {}
  for (const f of rendered.files) out[f.path] = f.content
  out['manifest.json'] = built.json
  out['READY.json'] = JSON.stringify({packageId, manifestSha256: built.manifestSha256}) + '\n'
  return {filesMap: out, manifestSha256: built.manifestSha256, manifestJson: built.json}
}
