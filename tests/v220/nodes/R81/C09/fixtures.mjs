import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createServer as createNetServer} from 'node:net'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {createNew, openKnown} from '../../../../../apps/tally-host/src/storage/index.ts'
import {registerRoutes, withCutover} from '../../../../../apps/tally-host/src/routes/index.ts'
import {serveWeb} from '../../../../../apps/tally-host/src/routes/http.ts'
import {CUTOVER, initialize, readState, writer} from '../../../../../apps/tally-host/src/cutover/index.ts'
import {scryptHasher} from '../../../../../apps/tally-host/src/session/index.ts'
import {
  REPO, hex64, tempDir, freePort, makeLocalGitRepo, seedGitHubFake, serveGithubHttp, seedRegistry,
} from '../C06/fixtures.mjs'

export {REPO, hex64, tempDir, freePort, makeLocalGitRepo, seedGitHubFake, serveGithubHttp, seedRegistry}

export const repoRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
export const CLI_PATH = fileURLToPath(new URL('../../../../../scripts/v220/continuity/cli.mjs', import.meta.url))
export const MCP_PATH = fileURLToPath(new URL('../../../../../scripts/v220/continuity/mcp.mjs', import.meta.url))

export function cleanChildEnv(overrides = {}) {
  const out = {...process.env}
  for (const key of Object.keys(out)) {
    if (key.startsWith('TALLY_') || /^NODE_TEST_CONTEXT$/i.test(key) || /^(?:GH|GITHUB)_[A-Z0-9_]*TOKEN$/i.test(key) || key === 'NODE_OPTIONS') {
      delete out[key]
    }
  }
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) delete out[k]
    else out[k] = String(v)
  }
  return out
}

export async function launchHost(t, {directory, mode = 'init', workspacePath, githubTransport, port}) {
  const p = port ?? Number(await freePort())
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
  const server = serveWeb(host)
  server.listen(p, '127.0.0.1')
  await once(server, 'listening')
  let stopped = false
  const stop = async () => {
    if (stopped) return
    stopped = true
    try { await new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }) } catch {}
    try { db.close() } catch {}
  }
  t.after(stop)
  return {origin, port: p, host, server, db, stop}
}

export async function httpJson(url, init = {}) {
  const r = await fetch(url, init)
  const raw = await r.text()
  let body = null
  try { body = raw ? JSON.parse(raw) : null } catch { body = raw }
  return {status: r.status, body, raw, headers: r.headers}
}

export async function loginHttp(origin, name = 'owner', password = 'password-123', firstRun = false) {
  const r = await fetch(origin + '/api/v1/session', {
    method: 'POST', headers: {origin, 'content-type': 'application/json'},
    body: JSON.stringify(firstRun ? {name, password, firstRun: true} : {name, password}),
  })
  const text = await r.text()
  assert.equal(r.status, 200, text)
  const data = JSON.parse(text)
  const cookie = r.headers.get('set-cookie').split(';')[0]
  const csrf = data.session.csrfToken
  const authHeaders = {cookie, origin, 'x-csrf-token': csrf, 'content-type': 'application/json'}
  const fetchLike = async (url, init = {}) => {
    const u = new URL(url, origin)
    const headers = {...(init.headers ?? {}), cookie, origin}
    const res = await fetch(u.href, {method: init.method ?? 'GET', headers, ...(init.body !== undefined ? {body: init.body} : {})})
    return {status: res.status, text: () => res.text()}
  }
  return {cookie, csrf, token: cookie.slice('tally_session='.length), accountId: data.session.accountId, authHeaders, fetchLike}
}

export async function createAccountAndLogin(origin, db, name, password, {projectId, access} = {}) {
  const accountId = 'acct-' + name
  const hash = scryptHasher().hash(password)
  db.transact(db.snapshot().revision, tx => {
    tx.run('INSERT INTO accounts(account_id,name,password_hash,roles,session_epoch,created_at) VALUES(?,?,?,?,?,?)',
      [accountId, name, hash, '[]', 0, new Date().toISOString()])
    if (projectId && access) {
      tx.run('INSERT INTO grants(project_id,account_id,access) VALUES(?,?,?)', [projectId, accountId, access])
    }
    return true
  })
  return loginHttp(origin, name, password, false)
}

export async function setupProject(origin, auth, name = 'C09 Project', canonicalVersion = 'v2.2.0') {
  const post = (path, body) => httpJson(origin + '/api/v1/' + path, {method: 'POST', headers: auth.authHeaders, body: JSON.stringify(body)})
  const createdP = await post('projects', {schemaVersion: 1, action: 'createProject', commandId: randomUUID(), expectedRevision: 0, scope: {kind: 'GLOBAL'}, payload: {name}})
  assert.equal(createdP.status, 202, createdP.raw)
  const projectId = createdP.body.evidenceRefs[0]
  const createdV = await post(`projects/${projectId}/versions`, {schemaVersion: 1, action: 'createVersion', commandId: randomUUID(), expectedRevision: 0, scope: {kind: 'PROJECT', projectId, versionId: null}, payload: {canonicalVersion}})
  assert.equal(createdV.status, 202, createdV.raw)
  const versionId = createdV.body.evidenceRefs[0]
  const bound = await post(`projects/${projectId}/bindings`, {
    schemaVersion: 1, action: 'bindProject', commandId: randomUUID(), expectedRevision: 1,
    scope: {kind: 'PROJECT', projectId, versionId: null},
    payload: {repoId: 'r1', rootRef: 'ws-main', executor: 'local-codex', environment: 'local'},
  })
  assert.equal(bound.status, 202, bound.raw)
  return {projectId, versionId, repoId: 'r1', ref: 'main'}
}

export function seedAttempt(db, {accountId, projectId, versionId, taskId = 'T1', phase = 'implementation', attemptNo = 1, writeSet = ['src/alpha.ts']}) {
  const startedAt = '2026-12-25T10:0' + attemptNo + ':00.000Z'
  const endedAt = '2026-12-25T10:05:00.000Z'
  const attempt = {
    schemaVersion: 1, attemptId: `att-${taskId}-${attemptNo}-${randomUUID().slice(0, 8)}`, requestId: `req-${taskId}-${attemptNo}-${randomUUID().slice(0, 8)}`, attemptNo,
    claim: `clm-${taskId}-${attemptNo}-${randomUUID().slice(0, 8)}`,
    target: {kind: 'TASK', key: {projectId, versionId, phase, taskId}},
    executor: {mode: 'ci', adapterId: 'local-ci', capabilities: ['unit'], writeSet},
    profileId: 'prof-c09', profileRevision: 1, policyRevision: 1, inputDigest: hex64('c09-' + taskId), workspace: 'ws-c09',
    startedAt, endedAt, exitCode: 0, outputs: [],
  }
  db.transact(db.snapshot().revision, tx => {
    tx.run('INSERT INTO attempts(attempt_id,request_id,attempt_no,subject,project_id,version_id,phase,task_id,finished,record,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      [attempt.attemptId, attempt.requestId, attempt.attemptNo, accountId, projectId, versionId, phase, taskId, 1, JSON.stringify(attempt), attempt.startedAt])
    return true
  })
}

const COUNT_TABLES = [
  'continuity_scope_state', 'continuity_snapshots', 'continuity_apply_receipts', 'continuity_previews',
  'continuity_observations', 'continuity_evidence', 'continuity_decisions', 'continuity_watermarks',
  'continuity_handoffs', 'continuity_receipt_preview_requests', 'continuity_receipt_preview_clues',
  'continuity_receipt_preview_decisions', 'attempts', 'grants',
]

export function tableCounts(db) {
  const out = {}
  for (const table of COUNT_TABLES) {
    const rows = db.select(`SELECT COUNT(*) AS n FROM ${table}`, [], 10)
    out[table] = Number(rows[0]?.n ?? -1)
  }
  return out
}

export function runCli(args, {env = {}, cwd = repoRoot, timeoutMs = 30000, input} = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI_PATH, ...args], {
      cwd, env: cleanChildEnv(env), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', c => { stdout += c })
    child.stderr.on('data', c => { stderr += c })
    const timer = setTimeout(() => {
      try { child.kill() } catch {}
      reject(new Error('CLI child timed out after ' + timeoutMs + 'ms; stdout=' + stdout + ' stderr=' + stderr))
    }, timeoutMs)
    child.on('error', err => { clearTimeout(timer); reject(err) })
    child.on('close', (code, signal) => { clearTimeout(timer); resolve({code, signal, stdout, stderr}) })
    if (input !== undefined) child.stdin.end(input)
    else child.stdin.end()
  })
}

export function parseCliJson(res) {
  assert.ok(res.stdout.trim().length > 0, 'expected JSON on CLI stdout, got empty; code=' + res.code + ' stderr=' + res.stderr)
  let parsed
  try { parsed = JSON.parse(res.stdout) } catch (e) {
    throw new Error('CLI stdout is not a single pure JSON document: ' + e.message + '\nstdout=' + res.stdout.slice(0, 2000) + '\nstderr=' + res.stderr.slice(0, 1000))
  }
  return parsed
}

export function omitKeys(value, keys) {
  if (Array.isArray(value)) return value.map(v => omitKeys(v, keys))
  if (value && typeof value === 'object') {
    const out = {}
    for (const k of Object.keys(value)) if (!keys.includes(k)) out[k] = omitKeys(value[k], keys)
    return out
  }
  return value
}

export function parseToolText(result) {
  assert.ok(result && Array.isArray(result.content), 'expected MCP tool result content array, got ' + JSON.stringify(result)?.slice(0, 300))
  const text = result.content.filter(c => c && c.type === 'text').map(c => c.text).join('')
  return JSON.parse(text)
}

// Blackhole TCP server: accepts TCP connections and never writes any HTTP response bytes.
export async function startBlackholeServer(t) {
  const sockets = new Set()
  const server = createNetServer(socket => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => {})
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const close = () => new Promise(resolve => {
    for (const s of sockets) s.destroy()
    server.close(() => resolve())
  })
  t.after(close)
  return {origin, close}
}

export class McpSession {
  constructor(t, {args = [], env = {}, cwd = repoRoot} = {}) {
    this.child = spawn(process.execPath, [MCP_PATH, ...args], {
      cwd, env: cleanChildEnv(env), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    })
    this.rawLines = []
    this.messages = []
    this.parseErrors = []
    this.stderr = ''
    this.exit = null
    this.closedByKill = false
    this.nextId = 1
    this.waiters = new Map()
    this.lineWaiters = []
    let buf = ''
    this.child.stdout.setEncoding('utf8')
    this.child.stdout.on('data', chunk => {
      buf += chunk
      let idx
      while ((idx = buf.indexOf('\n')) >= 0) {
        let line = buf.slice(0, idx)
        buf = buf.slice(idx + 1)
        if (line.endsWith('\r')) line = line.slice(0, -1)
        if (!line.trim()) continue
        this.rawLines.push(line)
        try {
          const msg = JSON.parse(line)
          this.messages.push(msg)
          this.handleMessage(msg)
        } catch {
          this.parseErrors.push(line)
        }
        for (const fn of [...this.lineWaiters]) fn()
      }
    })
    this.child.stderr.setEncoding('utf8')
    this.child.stderr.on('data', c => { this.stderr += c })
    this.exitPromise = new Promise(resolve => {
      this.child.on('close', (code, signal) => {
        this.exit = {code, signal}
        for (const w of this.waiters.values()) {
          clearTimeout(w.timer)
          w.reject(new Error(`MCP child exited before response (code=${code}, signal=${signal}); stderr=${this.stderr.slice(0, 500)}`))
        }
        this.waiters.clear()
        for (const fn of [...this.lineWaiters]) fn()
        resolve(this.exit)
      })
    })
    this.child.stdin.on('error', () => {})
    t.after(async () => { await this.close() })
  }

  handleMessage(msg) {
    if (msg && typeof msg === 'object' && !Array.isArray(msg) && Object.hasOwn(msg, 'id') && msg.id !== null && this.waiters.has(msg.id)) {
      const w = this.waiters.get(msg.id)
      this.waiters.delete(msg.id)
      clearTimeout(w.timer)
      w.resolve(msg)
    }
  }

  onLine() {
    return new Promise(resolve => {
      const fn = () => {
        this.lineWaiters = this.lineWaiters.filter(x => x !== fn)
        resolve()
      }
      this.lineWaiters.push(fn)
    })
  }

  sendRaw(text) {
    this.child.stdin.write(text + '\n')
  }

  sendMessage(obj) {
    this.sendRaw(JSON.stringify(obj))
  }

  notify(method, params) {
    this.sendMessage({jsonrpc: '2.0', method, ...(params !== undefined ? {params} : {})})
  }

  async request(method, params, {timeoutMs = 10000, id} = {}) {
    const reqId = id !== undefined ? id : this.nextId++
    const msg = {jsonrpc: '2.0', id: reqId, method, ...(params !== undefined ? {params} : {})}
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters.delete(reqId)
        reject(new Error(`MCP request ${method} (id=${reqId}) timed out after ${timeoutMs}ms; rawLines=${this.rawLines.length} stderr=${this.stderr.slice(0, 500)}`))
      }, timeoutMs)
      this.waiters.set(reqId, {resolve, reject, timer})
      this.sendMessage(msg)
    })
  }

  callTool(name, args, opts) {
    return this.request('tools/call', {name, arguments: args}, opts)
  }

  assertProtocolOnlyStdout() {
    assert.deepEqual(this.parseErrors, [], 'every non-empty stdout line from MCP must be valid JSON: ' + this.parseErrors.join('\n').slice(0, 500))
    assert.ok(this.rawLines.length > 0, 'expected protocol messages on stdout')
    for (const line of this.rawLines) {
      const m = JSON.parse(line)
      assert.ok(m && typeof m === 'object' && !Array.isArray(m), 'protocol message must be an object')
      assert.equal(m.jsonrpc, '2.0', 'stdout line must be JSON-RPC 2.0: ' + line.slice(0, 200))
      assert.ok(Object.hasOwn(m, 'result') || Object.hasOwn(m, 'error'), 'stdout line must carry result or error: ' + line.slice(0, 200))
    }
  }

  async close() {
    if (this.exit) return this.exit
    try { this.child.stdin.end() } catch {}
    const timeout = new Promise(r => setTimeout(() => r('TIMEOUT'), 4000))
    const result = await Promise.race([this.exitPromise, timeout])
    if (result === 'TIMEOUT') {
      this.closedByKill = true
      try { this.child.kill() } catch {}
      try { await this.exitPromise } catch {}
    }
    return this.exit
  }
}
