// R8.1 delta D04 (#780) shared journey helpers for unseeded A/B/C on real stage.mjs OUT + staged Host.
// No pre-seeded task DAG, no taskKey-Issue mapping, no test-only workflows provider, no fabricated
// continuityEvidence answers and no real model / paid API / external dispatch. All git/test runs are local.
import {existsSync, mkdirSync, writeFileSync, readFileSync, realpathSync, mkdtempSync, copyFileSync} from 'node:fs'
import {join, dirname, resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL, fileURLToPath} from 'node:url'
import {createServer} from 'node:http'
import {spawn, execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createHash, randomUUID} from 'node:crypto'

export const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const common = await import(pathToFileURL(join(REPO_ROOT, 'tests/v220/journeys/r81/lib/common.mjs')).href)
const harness = await import(pathToFileURL(join(REPO_ROOT, 'tests/v220/journeys/r81/lib/staged-harness.mjs')).href)
export const C = common
export const H = harness
export const CHROME = process.env.CHROMIUM_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'

const execFileP = promisify(execFile)

export function defaultDeltaRoot() {
  if (process.env.D04_DELTA_ROOT) return realpathSync.native(process.env.D04_DELTA_ROOT)
  const winDelta = 'D:/xDev/_tmp/tally-i780-r81-delta'
  if (existsSync(winDelta)) return realpathSync.native(winDelta)
  const fallback = join(realpathSync.native(tmpdir()), 'tally-r81-d04-delta')
  mkdirSync(fallback, {recursive: true})
  return realpathSync.native(fallback)
}

export function makeArtifactRunDir(tag = 'run') {
  const base = process.env.D04_ARTIFACT_DIR || join(defaultDeltaRoot(), 'd04', 'runs')
  mkdirSync(base, {recursive: true})
  const dir = mkdtempSync(join(realpathSync.native(base), `${tag}-`))
  return realpathSync.native(dir)
}

export function fileSha256(p) {
  return createHash('sha256').update(readFileSync(p)).digest('hex')
}

export async function execAsync(cmd, args, opts = {}) {
  try {
    const r = await execFileP(cmd, args, {
      cwd: opts.cwd || REPO_ROOT,
      env: opts.env || common.cleanChildEnv({NO_COLOR: '1'}),
      timeout: opts.timeoutMs || 180000,
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
    })
    return {status: 0, stdout: r.stdout || '', stderr: r.stderr || ''}
  } catch (e) {
    return {status: typeof e.code === 'number' ? e.code : -1, stdout: e.stdout || '', stderr: (e.stderr || '') + String(e.message || e), error: String(e.message || e)}
  }
}

export async function gitAsync(cwd, args) {
  const r = await execAsync('git', args, {cwd, env: common.cleanChildEnv({
    GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_AUTHOR_NAME: 'D04 External Worker', GIT_AUTHOR_EMAIL: 'ext@local.invalid',
    GIT_COMMITTER_NAME: 'D04 External Worker', GIT_COMMITTER_EMAIL: 'ext@local.invalid',
  })})
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed (${r.status}): ${r.stderr.slice(-400)}`)
  return r.stdout.trim()
}

export async function freePortAsync() {
  return common.freePort()
}

// Host lifecycle on one real stage.mjs OUT with graceful stop/open on a stable port (session cookies survive restart via SQLite).
export class StagedHostController {
  constructor({out, pin, dataDir}) {
    this.out = out
    this.pin = pin
    this.dataDir = dataDir
    this.h = null
    this.port = null
    this.origin = null
    this.provide = undefined
    this.restarts = 0
  }
  async initDb() {
    const h = await H.startStagedInProcess({out: this.out, pin: this.pin, mode: 'init', location: this.dataDir})
    this.port = h.port
    await h.stop()
  }
  async start({mode = 'open', provide = undefined, port = undefined} = {}) {
    if (this.h) throw new Error('HOST_ALREADY_RUNNING')
    this.provide = provide
    const usePort = port !== undefined ? Number(port) : (this.port ?? undefined)
    this.h = await H.startStagedInProcess({out: this.out, pin: this.pin, mode, location: this.dataDir, ...(usePort ? {port: usePort} : {}), provide})
    this.port = this.h.port
    this.origin = this.h.origin
    return this.h
  }
  async stop() {
    if (!this.h) return
    const h = this.h
    this.h = null
    await h.stop()
  }
  async restart({provide = this.provide, whileStopped = null} = {}) {
    await this.stop()
    let extra = null
    if (whileStopped) extra = await whileStopped(this.dataDir, this.out)
    this.h = await H.startStagedInProcess({out: this.out, pin: this.pin, mode: 'open', location: this.dataDir, port: this.port, provide})
    this.origin = this.h.origin
    this.provide = provide
    this.restarts++
    return {origin: this.origin, port: this.port, restarts: this.restarts, extra}
  }
}

// Read-only raw SQLite query while Host is live (opens mode=ro, no Store open / no writes / no writer.lock).
// Uses a short python stdlib sqlite3 subprocess so it never writes journals or opens domain Store handles.
export async function sqliteReadOnly(dataDir, sql, params = []) {
  const dbFile = join(dataDir, 'tally.sqlite')
  const py = 'import json,sqlite3,sys;db,p,pr=sys.argv[1],sys.argv[2],json.loads(sys.argv[3]);c=sqlite3.connect("file:"+db.replace("\\\\","/")+"?mode=ro",uri=True,timeout=10);cur=c.execute(p,pr);names=[d[0] for d in cur.description or []];rows=[dict(zip(names,r)) for r in cur.fetchall()];c.close();print(json.dumps(rows,ensure_ascii=False))'
  const r = await execAsync('python', ['-B', '-c', py, dbFile, sql, JSON.stringify(params)], {timeoutMs: 30000})
  if (r.status !== 0) throw new Error('sqliteReadOnly failed: ' + r.stderr.slice(-300))
  return JSON.parse(r.stdout.trim() || '[]')
}

export async function dbTableCountsLive(dataDir, tables) {
  const out = {}
  for (const t of tables) {
    const rows = await sqliteReadOnly(dataDir, `SELECT COUNT(*) AS n FROM ${t}`)
    out[t] = Number(rows[0]?.n ?? 0)
  }
  return out
}

// Real verifier evidence ledger for B: every entry comes from an actual `node --test --test-reporter=tap`
// subprocess execution on a clean committed git tree. Never fabricates CLAIM or PASS entries by hand.
export function makeVerifierLedger({runsDir}) {
  mkdirSync(runsDir, {recursive: true})
  const ledger = []
  const runs = []
  const make = (taskKey, criteriaIds) => ({
    list: () => ledger.slice(),
    get runs() { return runs.slice() },
    async run({cwd, tag, pattern = null, testFile = 'tests/criteria.test.mjs'}) {
      const dirtyBefore = await gitAsync(cwd, ['status', '--porcelain'])
      if (dirtyBefore !== '') throw new Error(`verifier worktree must be clean before test run (${tag}): ${dirtyBefore}`)
      const commit = await gitAsync(cwd, ['rev-parse', 'HEAD'])
      const tree = await gitAsync(cwd, ['rev-parse', 'HEAD^{tree}'])
      const args = ['--test', '--test-reporter=tap', ...(pattern ? [`--test-name-pattern=${pattern}`] : []), testFile]
      const r = await execAsync(process.execPath, args, {cwd, timeoutMs: 120000})
      const dirtyAfter = await gitAsync(cwd, ['status', '--porcelain'])
      const logText = r.stdout + '\n--- STDERR ---\n' + r.stderr
      const logFile = join(runsDir, `${tag}.tap.log`)
      writeFileSync(logFile, logText, 'utf8')
      const logDigest = createHash('sha256').update(logText, 'utf8').digest('hex')
      const byName = common.parseTapByName(r.stdout)
      const summary = common.parseTapSummary(r.stdout)
      const emitted = []
      for (const cid of criteriaIds) {
        const res = byName.pass.includes(cid) ? 'PASS' : byName.fail.includes(cid) ? 'FAIL' : null
        if (!res) continue // only criteria actually executed to pass/fail become verifier evidence
        const evidenceId = `ev-ver-${tag}-${cid}`
        const entry = {
          evidenceId, taskKey: {...taskKey}, criterionId: cid, sourceSha: commit, treeSha: tree,
          environment: `${process.platform}-node${process.versions.node}-real-subprocess`,
          command: [process.execPath, ...args].join(' '),
          result: res,
          ref: {refId: 'ref-log-' + logDigest.slice(0, 24), kind: 'report', label: `Verifier TAP log ${tag} (sha256=${logDigest.slice(0, 16)})`, digest: logDigest, mediaType: 'text/plain', origin: 'local-verifier-node-test'},
          summary: `Real node --test subprocess exit=${r.status} pass=${summary.pass ?? 0} fail=${summary.fail ?? 0} for criterion ${cid} at ${commit.slice(0, 12)}`,
          kind: 'RECEIPT',
        }
        if (!ledger.some(e => e.evidenceId === evidenceId)) ledger.push(entry)
        emitted.push(entry)
      }
      const rec = {tag, cwd, commit, tree, exitCode: r.status, command: args.join(' '), tap: summary, passNames: byName.pass, failNames: byName.fail, emittedCount: emitted.length, emittedIds: emitted.map(e => e.evidenceId), logFile, logSha256: logDigest, dirtyAfter}
      runs.push(rec)
      return rec
    },
  })
  return make
}

// Isolated W02 SDK original package check on exact R8 source commit (real git clone + real node --test, zero model).
export async function runW02IsolatedVerifier({repoRoot, workDir, evidenceDir, r8Source, r8Tree, sdkSha, sdkSha256Expected, sdkRel}) {
  const iso = join(workDir, 'w02-isolated-r8')
  mkdirSync(iso, {recursive: true})
  const cloneDir = join(iso, 'checkout')
  const repoSrc = repoRoot
  await gitAsync(iso, ['clone', '--quiet', repoSrc, cloneDir])
  await gitAsync(cloneDir, ['checkout', '--quiet', '--detach', r8Source])
  const head = await gitAsync(cloneDir, ['rev-parse', 'HEAD'])
  const tree = await gitAsync(cloneDir, ['rev-parse', 'HEAD^{tree}'])
  const srcTgz = join(repoRoot, sdkRel)
  const shaBefore = fileSha256(srcTgz)
  const dstTgz = join(cloneDir, sdkRel)
  mkdirSync(dirname(dstTgz), {recursive: true})
  copyFileSync(srcTgz, dstTgz)
  const shaAfter = fileSha256(dstTgz)
  // Reuse read-only junction to web node_modules if present (same pattern as C12 acceptance-a; lock files compared).
  const nmSrc = join(repoRoot, 'apps/tally-web/node_modules')
  const nmDst = join(cloneDir, 'apps/tally-web/node_modules')
  if (!existsSync(nmDst) && existsSync(nmSrc)) {
    const {symlinkSync} = await import('node:fs')
    symlinkSync(nmSrc, nmDst, 'junction')
  }
  const r = await execAsync(process.execPath, ['--test', '--test-reporter=tap', 'tests/v220/nodes/W02/settings.test.mjs'], {cwd: cloneDir, timeoutMs: 180000})
  const tap = common.parseTapSummary(r.stdout)
  mkdirSync(evidenceDir, {recursive: true})
  const logFile = join(evidenceDir, 'w02-isolated-verifier.tap.log')
  const logText = r.stdout + '\n--- STDERR ---\n' + r.stderr
  writeFileSync(logFile, logText, 'utf8')
  const logSha256 = createHash('sha256').update(logText, 'utf8').digest('hex')
  const pass = shaBefore === sdkSha256Expected && shaAfter === sdkSha256Expected && head === r8Source && tree === r8Tree && r.status === 0 && tap.pass === 3 && tap.fail === 0 && tap.skipped === 0
  return {pass, head, tree, expectedTree: r8Tree, shaBefore, shaAfter, exitCode: r.status, tap, logFile, logSha256}
}

// Normal Chat task-request flow (threads -> messages -> complete checkpoint) through real Host HTTP.
// No DB writes, no DAG seeding. Used to add an unrelated real TaskIndex task via product API.
export async function createNormalTaskRequest(client, key, text, tag) {
  const t = await client.post('/api/v1/threads', {kind: 'TASK', key})
  if (t.status !== 200) return {ok: false, step: 'threads', status: t.status, body: t.body}
  const tid = t.body.id
  const m = await client.post(`/api/v1/threads/${tid}/messages`, {
    after: Number(t.body.last),
    message: {schemaVersion: 1, clientMessageId: `cm-${tag}-${randomUUID().slice(0, 8)}`, event: {kind: 'text', text}},
  })
  if (m.status !== 200) return {ok: false, step: 'messages', status: m.status, body: m.body}
  const v = m.body
  const c = await client.post(`/api/v1/threads/${tid}/complete`, {
    commandId: `cmd-${tag}-${randomUUID().slice(0, 8)}`,
    expectedRevision: Number(v.revision),
    expectedCheckpoint: Number(v.checkpoint),
    throughSeq: Number(v.last),
    formPatch: {},
    targetRevision: Number(v.targetRevision),
  })
  if (c.status !== 200) return {ok: false, step: 'complete', status: c.status, body: c.body}
  return {ok: true, threadId: tid, checkpointState: c.body.state, requestKind: c.body.request?.kind || null, revision: v.revision}
}

// Loopback JSON bridge used ONLY by Python test driver (never called from browser JS; browser network audit excludes it).
export async function startBridge(actions) {
  const token = 'd04br-' + randomUUID()
  const server = createServer((req, res) => {
    const send = (code, obj) => {
      res.writeHead(code, {'content-type': 'application/json'})
      res.end(JSON.stringify(obj))
    }
    if (req.method !== 'POST' || req.headers['x-d04-token'] !== token) { send(403, {ok: false, error: 'FORBIDDEN'}); return }
    let raw = ''
    req.on('data', c => { raw += c; if (raw.length > 4 * 1024 * 1024) req.destroy() })
    req.on('end', async () => {
      try {
        const name = String(req.url || '').replace(/^\//, '')
        const fn = actions[name]
        if (!fn) { send(404, {ok: false, error: 'UNKNOWN_ACTION ' + name}); return }
        const body = raw ? JSON.parse(raw) : {}
        const result = await fn(body)
        send(200, {ok: true, result})
      } catch (e) {
        send(500, {ok: false, error: String(e?.stack || e).slice(0, 2000)})
      }
    })
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const origin = `http://127.0.0.1:${server.address().port}`
  return {
    origin, token,
    close: () => new Promise(r => server.close(r)),
  }
}

export async function runBrowserDriver({scenario, cfg, artifactDir, timeoutMs = 600000}) {
  const script = join(REPO_ROOT, 'tests/v220/journeys/r81-delta/browser-d04.py')
  const runDir = join(artifactDir, `browser-${scenario}`)
  mkdirSync(runDir, {recursive: true})
  const cfgPath = join(runDir, 'config.json')
  const resultPath = join(runDir, 'results.json')
  const fullCfg = {...cfg, scenario, resultPath, shotDir: join(runDir, 'screenshots')}
  writeFileSync(cfgPath, JSON.stringify(fullCfg, null, 2), 'utf8')
  const r = await new Promise(resolveP => {
    const child = spawn('python', ['-u', '-B', script, cfgPath], {
      cwd: runDir,
      env: common.cleanChildEnv({PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', CHROMIUM_PATH: cfg.chromium || CHROME}),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      shell: false,
    })
    let out = '', err = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', d => { out += d })
    child.stderr.on('data', d => { err += d })
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL') } catch {}
      resolveP({status: -99, signal: 'SIGKILL', error: 'PY_TIMEOUT', stdout: out, stderr: err})
    }, timeoutMs)
    child.on('error', e => { clearTimeout(timer); resolveP({status: -1, signal: null, error: String(e.message), stdout: out, stderr: err}) })
    child.on('exit', (code, signal) => { clearTimeout(timer); resolveP({status: code, signal, error: null, stdout: out, stderr: err}) })
  })
  writeFileSync(join(runDir, 'python.stdout.log'), r.stdout, 'utf8')
  writeFileSync(join(runDir, 'python.stderr.log'), r.stderr, 'utf8')
  let results = null
  if (existsSync(resultPath)) {
    try { results = JSON.parse(readFileSync(resultPath, 'utf8')) } catch (e) { results = {parseError: String(e.message)} }
  }
  return {exitCode: r.status, signal: r.signal, error: r.error, stdoutTail: r.stdout.slice(-4000), stderrTail: r.stderr.slice(-4000), runDir, resultPath, results}
}

export function httpJsonServerCanary() {
  return new Promise(resolveP => {
    const hits = []
    const server = createServer((req, res) => {
      hits.push({method: req.method, url: req.url})
      res.writeHead(200, {'content-type': 'text/plain'})
      res.end('canary')
    })
    server.listen(0, '127.0.0.1', () => {
      resolveP({origin: `http://127.0.0.1:${server.address().port}`, hits, close: () => new Promise(r => server.close(r))})
    })
  })
}
