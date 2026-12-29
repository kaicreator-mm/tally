import assert from 'node:assert/strict'
import {mkdtempSync, realpathSync, rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {createNew, openKnown} from '../../../../../apps/tally-host/src/storage/index.ts'
import {registerRoutes, registerMigrations} from '../../../../../apps/tally-host/src/routes/index.ts'
import {serveWeb} from '../../../../../apps/tally-host/src/routes/http.ts'
import {freePort, httpCall, loginHttp} from '../../../journeys/r81/lib/common.mjs'

export const REPO_ROOT = new URL('../../../../../', import.meta.url)
export const EVIDENCE_DIR = process.env.TALLY_R82_T01_EVIDENCE ?? (process.platform==='win32'?'D:/xDev/_tmp/TALLY_V220_R82/tally/T01':join(tmpdir(),'tally-r82-t01'))

export function makeTemp(t, prefix = 'tally-t01-') {
  const dir = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), prefix)))
  t.after(() => {
    try { rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 100}) } catch {}
  })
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

export async function launchHttpHost(t, {store, exchange, origin, workspacePath, closeStore = true}) {
  const port = origin ? Number(new URL(origin).port) : await freePort()
  const actualOrigin = origin ?? 'http://127.0.0.1:' + port
  const opts = {origin: actualOrigin}
  if (exchange !== undefined) opts.exchange = exchange
  if (workspacePath !== undefined) opts.workspacePath = workspacePath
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
  return {origin: actualOrigin, host, server, close, store}
}

export async function loginClient(origin, name = 't01owner', firstRun = true) {
  const r = await loginHttp(origin, name, 'password-123', firstRun)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const headers = {cookie: r.cookie, 'x-csrf-token': r.csrf}
  return {
    accountId: r.accountId, cookie: r.cookie, csrf: r.csrf, headers,
    get: (path, opts = {}) => httpCall(origin, 'GET', path, {headers, ...opts}),
    post: (path, body, opts = {}) => httpCall(origin, 'POST', path, {body, headers, ...opts}),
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

export const sha256Hex = async (buf) => (await import('node:crypto')).createHash('sha256').update(buf).digest('hex')

import {delimiter} from 'node:path'
import {execFileSync} from 'node:child_process'
export function resolveRealRcloneExe() {
  if (process.env.RCLONE_BIN && existsSync(process.env.RCLONE_BIN)) return process.env.RCLONE_BIN
  const name = process.platform === 'win32' ? 'rclone.exe' : 'rclone'
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!dir) continue
    const candidate = join(dir, name)
    if (existsSync(candidate)) return candidate
  }
  if (process.platform === 'win32') {
    const out = execFileSync('where.exe', ['rclone'], {encoding: 'utf8', windowsHide: true}).split(/\r?\n/).filter(Boolean)
    if (out[0]) return out[0].trim()
  }
  throw new Error('rclone executable not found on PATH')
}

import {readFileSync, writeFileSync, mkdirSync, existsSync} from 'node:fs'
import {dirname, basename} from 'node:path'
import {createHash as nodeCreateHash} from 'node:crypto'

// In-memory remote namespace with real local filesystem staging for copyto endpoints.
// Honors --ignore-existing and never reports hashChecked/bytes itself (Host must read back bytes).
export function makeFakeRemoteRunner(options = {}) {
  const files = options.files ?? new Map()
  const dirs = options.dirs ?? new Set(['drive:AgentExchange'])
  const calls = []
  const envs = []
  const sha = b => nodeCreateHash('sha256').update(b).digest('hex')
  const entryFor = (full, isRoot = false) => {
    if (files.has(full)) {
      const data = files.get(full)
      const name = full.slice(full.lastIndexOf('/') + 1)
      return {ID: options.withIds === false ? undefined : 'id-' + sha(name).slice(0, 10), IsDir: false, Name: name, Path: name, Size: data.byteLength, ModTime: '2026-12-26T00:00:00Z', ...(options.noHashes ? {} : {Hashes: {sha256: sha(data), md5: 'd41d8cd98f00b204e9800998ecf8427e'}})}
    }
    return {IsDir: true, Name: isRoot ? '' : full.slice(full.lastIndexOf('/') + 1), Path: isRoot ? '' : full.slice(full.lastIndexOf('/') + 1), Size: 0, ModTime: '2026-12-26T00:00:00Z', Hashes: {}}
  }
  const runner = async (executable, argv, runOptions, context) => {
    calls.push({executable, argv: [...argv], options: {...runOptions}, context: {...context}})
    if (runOptions.env) envs.push(runOptions.env)
    assert.equal(runOptions.shell, false, 'runner must always be invoked with shell:false')
    const mode = typeof options.behavior === 'function' ? options.behavior(context, argv) : options.behavior
    if (mode === 'hang') return new Promise(() => {})
    if (mode === 'spawn-enoent') return {spawnCode: 'ENOENT', exitCode: null, stdout: '', stderr: ''}
    if (mode === 'denied') return {exitCode: 1, stdout: '', stderr: 'permission denied for C:\\private\\token\\secret.txt user token=abc123'}
    if (mode === 'timeout-outcome') return {exitCode: null, timedOut: true, stdout: '', stderr: ''}
    if (mode === 'cancel-outcome') return {exitCode: null, aborted: true, stdout: '', stderr: ''}

    if (argv[0] === 'version') return {exitCode: 0, stdout: 'rclone v1.75.1\n- os/version: synthetic-test\n', stderr: ''}
    if (argv[0] === 'lsjson') {
      const dash = argv.indexOf('--')
      const target = argv[dash + 1]
      const isStat = argv.includes('--stat')
      if (isStat) {
        const existsFile = files.has(target)
        const prefix = target.endsWith(':') ? target : target + '/'
        const existsDir = dirs.has(target) || [...files.keys()].some(k => k.startsWith(prefix)) || [...dirs].some(d => d.startsWith(prefix))
        if (!existsFile && !existsDir) return {exitCode: 3, stdout: '', stderr: 'directory not found'}
        return {exitCode: 0, stdout: JSON.stringify(entryFor(target, !existsFile)), stderr: ''}
      }
      if (argv.includes('--hash') === false) return {exitCode: 1, stdout: '', stderr: 'missing --hash'}
      const prefix = target.endsWith(':') ? target : target + '/'
      const children = new Map()
      for (const [k, v] of files) {
        if (!k.startsWith(prefix)) continue
        const rest = k.slice(prefix.length)
        const seg = rest.split('/')[0]
        const childFull = prefix + seg
        if (!rest.includes('/')) children.set(seg, entryFor(k))
        else if (!children.has(seg)) children.set(seg, {IsDir: true, Name: seg, Path: seg, Size: 0, ModTime: '2026-12-26T00:00:00Z', Hashes: {}})
        if (!files.has(childFull) && rest.includes('/')) dirs.add(childFull)
      }
      for (const d of dirs) {
        if (d.startsWith(prefix) && d !== target) {
          const seg = d.slice(prefix.length).split('/')[0]
          if (!children.has(seg)) children.set(seg, entryFor(prefix + seg))
        }
      }
      return {exitCode: 0, stdout: JSON.stringify([...children.values()]), stderr: ''}
    }
    if (argv[0] === 'copyto') {
      const dash = argv.indexOf('--')
      const src = argv[dash + 1], dst = argv[dash + 2]
      const maxIdx = argv.indexOf('--max-transfer')
      const maxBytes = maxIdx >= 0 ? Number(argv[maxIdx + 1]) : Infinity
      if (context.operation === 'pull') {
        if (!files.has(src)) return {exitCode: 3, stdout: '', stderr: 'source not found'}
        const data = files.get(src)
        if (data.byteLength > maxBytes) return {exitCode: 8, stdout: '', stderr: 'max transfer limit'}
        if (existsSync(dst)) return {exitCode: 0, stdout: '', stderr: ''}
        mkdirSync(dirname(dst), {recursive: true})
        writeFileSync(dst, mode === 'corrupt-readback' ? Buffer.from('corrupted!') : data)
        return {exitCode: 0, stdout: '', stderr: ''}
      }
      if (context.operation === 'put') {
        if (!existsSync(src)) return {exitCode: 3, stdout: '', stderr: 'local source not found'}
        const data = readFileSync(src)
        if (data.byteLength > maxBytes) return {exitCode: 8, stdout: '', stderr: 'max transfer limit'}
        if (!files.has(dst)) files.set(dst, Buffer.from(data))
        return {exitCode: 0, stdout: '', stderr: ''}
      }
      return {exitCode: 1, stdout: '', stderr: 'unexpected copyto operation'}
    }
    return {exitCode: 1, stdout: '', stderr: 'unsupported command'}
  }
  return {runner, files, dirs, calls, envs}
}
