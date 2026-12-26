// R8.2 T08 shared journey utilities: isolation fixtures, staged loader wrappers, redaction, check counters.
// Never writes production code and never persists secrets or raw local machine paths into evidence files.

import {execFileSync} from 'node:child_process'
import {existsSync, mkdirSync, writeFileSync, readFileSync, realpathSync, lstatSync} from 'node:fs'
import {join, dirname, isAbsolute, relative, sep} from 'node:path'
import {tmpdir, homedir} from 'node:os'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'

import {
  httpCall, loginHttp, authedClient, freePort, sha256, cleanChildEnv, runProcess, parseTapSummary,
} from '../r81/lib/common.mjs'
import {
  stagedApis, withStoppedStore, seedRepositoriesAndRoots, createProjectVersionBound,
  startStagedInProcess, startStagedChild,
} from '../r81/lib/staged-harness.mjs'

export {httpCall, loginHttp, authedClient, freePort, sha256, cleanChildEnv, runProcess, parseTapSummary}
export {withStoppedStore, seedRepositoriesAndRoots, createProjectVersionBound, startStagedChild}

export const REPO_ROOT = realpathSync.native(fileURLToPath(new URL('../../../../', import.meta.url)))
export const CHROME = process.env.CHROMIUM_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
export const NON_MAIN_BRANCH = 'task/tally-v220-r82-exchange'
export const TALLY_SLUG = 'kaicreator-mm/tally'
export const T07_COMMIT = 'e166f86afb3c1fe4fa27dcd3ddcd49a0e061a5b2'
export const T07_TREE = 'bd213ad929d97218205e063776349ab4d1a7ee92'
export const SDK_CORE_SHA256 = '5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3'

export function fwd(p) { return String(p).replaceAll('\\', '/') }

let cachedRcloneExe = null
export function resolveRcloneExe() {
  if (cachedRcloneExe && existsSync(cachedRcloneExe)) return cachedRcloneExe
  if (process.env.RCLONE_BIN && isAbsolute(process.env.RCLONE_BIN) && existsSync(process.env.RCLONE_BIN)) {
    cachedRcloneExe = process.env.RCLONE_BIN
    return cachedRcloneExe
  }
  const name = process.platform === 'win32' ? 'rclone.exe' : 'rclone'
  for (const dir of (process.env.PATH ?? '').split(process.platform === 'win32' ? ';' : ':')) {
    if (!dir) continue
    const candidate = join(dir, name)
    if (existsSync(candidate)) { cachedRcloneExe = candidate; return candidate }
  }
  if (process.platform === 'win32') {
    const out = execFileSync('where.exe', ['rclone'], {encoding: 'utf8', windowsHide: true}).split(/\r?\n/).filter(Boolean)
    if (out[0]) { cachedRcloneExe = out[0].trim(); return cachedRcloneExe }
  }
  throw new Error('RCLONE_EXECUTABLE_NOT_FOUND')
}

export function findTsc(repoRoot = REPO_ROOT) {
  const candidates = [
    join(repoRoot, 'apps/tally-web/node_modules/typescript/bin/tsc'),
    join(repoRoot, 'apps/tally-host/node_modules/typescript/bin/tsc'),
    join(repoRoot, 'packages/tally-engineering-business/node_modules/typescript/bin/tsc'),
  ]
  const hit = candidates.find(p => existsSync(p))
  if (!hit) throw new Error('TSC_BINARY_NOT_FOUND')
  return hit
}

// Build isolated local rclone alias environment (two local folders mapped via isolated rclone.conf aliases).
// Never touches real user rclone.conf or HOME config, never uses real Drive.
export function makeIsolatedRclone(workDir, aliasPrefix = 't08r', opts = {}) {
  const base = join(workDir, 'rclone-' + aliasPrefix)
  const remoteOutDir = join(base, 'outbox remote 本地')
  const remoteInDir = join(base, 'inbox remote 本地')
  const stagingDir = join(base, 'staging 上传')
  const privateStaging = join(base, 'private 暂存')
  const cfgDir = join(base, 'cfg')
  const homeDir = join(base, 'home')
  const tempDir = join(base, 'tmp')
  for (const d of [remoteOutDir, remoteInDir, stagingDir, privateStaging, cfgDir, homeDir, tempDir]) mkdirSync(d, {recursive: true})
  const outAlias = aliasPrefix + 'out'
  const inAlias = aliasPrefix + 'in'
  const cfgFile = join(cfgDir, 'rclone.conf')
  const ini = [
    '[' + outAlias + ']', 'type = alias', 'remote = ' + fwd(remoteOutDir), '',
    '[' + inAlias + ']', 'type = alias', 'remote = ' + fwd(remoteInDir), '',
  ].join('\n')
  writeFileSync(cfgFile, ini, 'utf8')
  const roots = [
    {remoteKey: 'drive_out', rootKey: 'out-root', label: 'T08 isolated local outbox', target: outAlias + ':', mode: 'readwrite'},
    {remoteKey: 'drive_in', rootKey: 'in-root', label: 'T08 isolated local inbox', target: inAlias + ':', mode: 'readwrite'},
  ]
  const exe = resolveRcloneExe()
  const exchange = {
    executable: exe, configPath: cfgFile, homeDir, tempDir,
    roots, staging: {outbox: stagingDir, up: stagingDir, pkg: stagingDir}, stagingRoot: privateStaging,
    limits: {maxBytes: opts.maxBytes ?? 10485760, maxEntries: 500, timeoutMs: opts.timeoutMs ?? 60000},
    ...(opts.runner ? {runner: opts.runner} : {}),
    ...(opts.onElementCall ? {onElementCall: opts.onElementCall} : {}),
  }
  return {
    base, exe, cfgFile, homeDir, tempDir, remoteOutDir, remoteInDir, stagingDir, privateStaging,
    outAlias, inAlias, roots, exchange,
  }
}

export function makeStagedModuleLoader(out) {
  const cache = new Map()
  return async rel => {
    if (cache.has(rel)) return cache.get(rel)
    const p = pathToFileURL(join(out, ...rel.split('/'))).href
    const mod = await import(p)
    cache.set(rel, mod)
    return mod
  }
}

export async function startStagedInProcessRetry(opts) {
  let last
  for (let attempt = 0; attempt < 4; attempt++) {
    try { return await startStagedInProcess(opts) }
    catch (e) {
      last = e
      const url = e && typeof e === 'object' ? e.url : undefined
      if (e?.code !== 'ERR_MODULE_NOT_FOUND' || typeof url !== 'string' || !existsSync(fileURLToPath(url))) throw e
      await new Promise(r => setTimeout(r, 350 * (attempt + 1)))
    }
  }
  throw last
}

export function makeAuditedGithubTransport(createFetchTransport, token) {
  const base = createFetchTransport({
    timeoutMs: 20000,
    authorization: async () => (token ? (String(token).startsWith('Bearer ') ? String(token) : 'Bearer ' + token) : null),
  })
  const requests = []
  const transport = async (path, init) => {
    const method = String(init?.method ?? 'GET')
    const ans = await base(path, init)
    requests.push({method, path: String(path).split('?')[0], status: ans?.status ?? null})
    return ans
  }
  return {transport, requests}
}

export function resolveGithubToken() {
  const envTok = process.env.GITHUB_TOKEN || process.env.GH_TOKEN
  if (envTok && envTok.trim()) return envTok.trim()
  try {
    const out = execFileSync('gh', ['auth', 'token'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 8000, shell: false, windowsHide: true}).trim()
    return out || null
  } catch { return null }
}

export function createSanitizer({repoRoot, workDir, evidenceDir, out, rcloneExe, githubToken}) {
  const replacements = []
  const addPath = (value, label) => {
    if (!value || typeof value !== 'string' || value.length < 3) return
    replacements.push([value, label], [fwd(value), label], [value.replaceAll('/', '\\'), label])
  }
  addPath(workDir, '<WORK_DIR>')
  addPath(out, '<STAGE_OUT>')
  addPath(evidenceDir, '<EVIDENCE_DIR>')
  addPath(repoRoot, '<REPO_ROOT>')
  addPath(tmpdir(), '<TMP_DIR>')
  addPath(homedir(), '<USER_HOME>')
  addPath(process.env.USERPROFILE, '<USER_HOME>')
  addPath(process.env.APPDATA, '<APPDATA>')
  addPath(process.env.LOCALAPPDATA, '<LOCALAPPDATA>')
  if (rcloneExe) replacements.push([rcloneExe, '<RCLONE_EXE>'], [fwd(rcloneExe), '<RCLONE_EXE>'])
  if (githubToken) replacements.push([githubToken, '<REDACTED_GH_TOKEN>'], ['Bearer ' + githubToken, '<REDACTED_BEARER>'])
  // De-duplicate and sort longest first so nested paths replace outer path cleanly.
  const uniq = [...new Map(replacements.map(([a, b]) => [a, [a, b]])).values()].sort((x, y) => y[0].length - x[0].length)

  function text(input) {
    let s = String(input ?? '')
    for (const [needle, label] of uniq) if (needle) s = s.split(needle).join(label)
    s = s.replace(/gh[pousr]_[A-Za-z0-9]{10,}/g, '<REDACTED_GH_TOKEN>')
      .replace(/github_pat_[A-Za-z0-9_]{10,}/g, '<REDACTED_GH_PAT>')
      .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, '<REDACTED_SK>')
      .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '<REDACTED_PRIVATE_KEY>')
      .replace(/tally_session=[^;\s"']+/g, 'tally_session=<REDACTED_COOKIE>')
      .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer <REDACTED>')
      .replace(/("(?:csrfToken|csrf|password|token|cookie|authorization)"\s*:\s*")[^"]*(")/gi, '$1<REDACTED>$2')
      .replace(/password-123/g, '<TEST_PASSWORD>')
      .replace(/[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s"'<>]+/g, '<USER_PROFILE>')
      .replace(/\/home\/[^/\s"'<>]+/g, '<USER_HOME>')
    return s
  }
  function json(value) {
    return JSON.parse(text(JSON.stringify(value ?? null)))
  }
  return {text, json}
}

export function ensureDir(p) { mkdirSync(p, {recursive: true}); return p }

export function writeJsonSanitized(file, value, sanitize) {
  ensureDir(dirname(file))
  writeFileSync(file, sanitize.text(JSON.stringify(sanitize.json(value), null, 2)) + '\n', 'utf8')
  return file
}

export function writeTextSanitized(file, value, sanitize) {
  ensureDir(dirname(file))
  writeFileSync(file, sanitize.text(value), 'utf8')
  return file
}

export class Checks {
  constructor() { this.passed = 0; this.failures = [] }
  get failCount() { return this.failures.length }
  ok(cond, label, detail = '') {
    if (cond) this.passed++
    else this.failures.push({label: String(label), detail: String(detail ?? '').slice(0, 600)})
    return Boolean(cond)
  }
  eq(actual, expected, label) {
    const a = JSON.stringify(actual), b = JSON.stringify(expected)
    return this.ok(a === b, label, 'actual=' + a + ' expected=' + b)
  }
  counts() { return {pass: this.passed, fail: this.failures.length, skip: 0} }
}

// Runs a layer function collecting all failed checks (does not throw on assertion failure so full
// failure matrix is recorded). Unexpected errors mark layer FAIL with sanitized reason.
export async function runLayer({layer, command, expected, evidence = [], sanitize}, fn) {
  const t0 = Date.now()
  const c = new Checks()
  let observed = {}, exitCode = 0, reasons = []
  try {
    const out = await fn(c)
    observed = out ?? {}
    if (c.failCount > 0) {
      exitCode = 1
      reasons = c.failures.map(f => f.label + ': ' + f.detail)
    }
  } catch (e) {
    exitCode = 1
    if (c.failCount === 0) c.failures.push({label: 'UNEXPECTED_LAYER_ERROR', detail: String(e?.message || e)})
    observed = {...observed, unexpectedError: String(e?.code ? e.code + ': ' : '') + String(e?.message || e)}
    reasons = [...c.failures.map(f => f.label + ': ' + f.detail)]
  }
  const passFailSkip = {pass: c.passed, fail: c.failCount, skip: 0}
  const status = passFailSkip.fail === 0 ? 'PASS' : 'FAIL'
  return {
    layer, status, command: sanitize.text(command), expected: sanitize.text(expected),
    exitCode: status === 'PASS' ? 0 : 1,
    passFailSkip, observed: sanitize.json(observed), reasons: reasons.map(r => sanitize.text(r)),
    evidence: evidence.map(e => sanitize.text(e)), durationMs: Date.now() - t0,
  }
}

export function listDiskFilesRel(rootDir) {
  const out = []
  function walk(d, rel) {
    if (!existsSync(d)) return
    for (const name of readdirSyncSorted(d)) {
      const full = join(d, name)
      const st = lstatSync(full)
      const r = rel ? rel + '/' + name : name
      if (st.isDirectory()) walk(full, r)
      else if (st.isFile()) out.push(r)
    }
  }
  walk(rootDir, '')
  return out.sort()
}

import {readdirSync} from 'node:fs'
function readdirSyncSorted(d) { return readdirSync(d).sort() }

export function sha256File(p) { return sha256(readFileSync(p)) }

export function worktreeSnapshot(repoDir) {
  const git = args => execFileSync('git', args, {
    cwd: repoDir, encoding: 'utf8', shell: false, windowsHide: true,
    env: {...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0'},
  })
  const head = git(['rev-parse', 'HEAD']).trim()
  const status = git(['status', '--porcelain', '-uall'])
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']).trim()
  return {head, status, branch}
}

export async function apiJson(origin, method, path, body, session) {
  return httpCall(origin, method, path, {
    body: body === undefined ? undefined : body,
    cookie: session?.cookie,
    csrf: session?.csrf,
    headers: session?.cookie ? {cookie: session.cookie, 'x-csrf-token': session.csrf} : {},
  })
}

export async function loginSession(origin, name = 't08owner', firstRun = true) {
  const r = await loginHttp(origin, name, 'password-123', firstRun)
  if (r.status !== 200) throw new Error('LOGIN_FAILED status=' + r.status + ' body=' + r.rawSafe || '')
  return {cookie: r.cookie, csrf: r.csrf, accountId: r.accountId, client: authedClient({origin, cookie: r.cookie, csrf: r.csrf})}
}

export async function createBoundProject(client, name, {repoId = 'r1', rootRef = 'ws-main', canonicalVersion = 'v2.2.0'} = {}) {
  return createProjectVersionBound(client, {projectName: name, canonicalVersion, repoId, rootRef})
}

export function tableCountSafe(store, table) {
  const exists = store.select("SELECT name FROM sqlite_master WHERE type='table' AND name=?", [table], 1).length > 0
  if (!exists) return 0
  return Number(store.select(`SELECT count(*) AS n FROM ${table}`, [], 1)[0].n)
}

export function hasTableRowMatch(store, sql, params = []) {
  try { return store.select(sql, params, 10) } catch { return [] }
}

export function relativeEvidencePath(evidenceDir, absPath) {
  return relative(evidenceDir, absPath).split(sep).join('/')
}

export {stagedApis}

export function countFilesInDir(dir) { return listDiskFilesRel(dir).length }

export function buildJourneyRow({id, title, expected, layers, observed = {}, durationMs, extraObserved = {}}) {
  const pass = layers.reduce((n, l) => n + (l.passFailSkip?.pass || 0), 0)
  const fail = layers.reduce((n, l) => n + (l.passFailSkip?.fail || 0), 0)
  const skip = layers.reduce((n, l) => n + (l.passFailSkip?.skip || 0), 0)
  const allPass = fail === 0 && layers.length > 0 && layers.every(l => l.status === 'PASS' && l.exitCode === 0)
  const commands = layers.map(l => l.command)
  return {
    id, title,
    status: allPass ? 'PASS' : 'FAIL',
    reasonCode: allPass ? null : 'MANDATORY_LAYER_FAILED',
    uniqueGaps: [],
    command: commands.length === 1 ? commands[0] : commands.join(' || '),
    commands,
    expected,
    passFailSkip: {pass, fail, skip},
    exitCodes: layers.map(l => l.exitCode),
    durationMs: durationMs ?? layers.reduce((n, l) => n + (l.durationMs || 0), 0),
    layers,
    observed: {...observed, ...extraObserved},
    failures: layers.flatMap(l => (l.reasons || []).map(r => l.layer + ': ' + r)),
  }
}
