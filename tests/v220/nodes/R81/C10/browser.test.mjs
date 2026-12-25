import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {join, dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'
import {randomUUID} from 'node:crypto'

import {sqlitePorts} from '../../../../../apps/tally-host/src/storage/index.ts'
import {registerMigrations} from '../../../../../apps/tally-host/src/routes/index.ts'
import {createHost} from '../../../../../apps/tally-host/src/entry.ts'
import {asId} from '../../../../../apps/tally-host/src/ports/index.ts'
import {scryptHasher} from '../../../../../apps/tally-host/src/session/index.ts'
import {profileSettings} from '../../../../../apps/tally-host/src/integrations/index.ts'
import {continuityRoutes} from '../../../../../apps/tally-host/src/continuity/routes.ts'
import {fastHasher, seedRegistry, seedProject, taskKey, openTempStore} from '../C06/fixtures.mjs'
import {snapshotOf} from '../C08/fixtures.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..', '..', '..', '..')
const web = join(root, 'apps', 'tally-web')
const requireFromWeb = createRequire(join(web, 'package.json'))
const CHROME = process.env.CHROMIUM_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'

function runPythonAsync(args, env = {}, timeout = 180000) {
  return new Promise((resolve, reject) => {
    const child = spawn('python', ['-E', '-B', ...args], {
      cwd: root, windowsHide: true,
      env: {...process.env, PYTHONIOENCODING: 'utf-8', CHROMIUM_PATH: CHROME, ...env},
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = '', stderr = ''
    child.stdout.on('data', d => { stdout += d.toString('utf8') })
    child.stderr.on('data', d => { stderr += d.toString('utf8') })
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL') } catch {}
      reject(new Error(`python timed out after ${timeout}ms\nstdout:\n${stdout}\nstderr:\n${stderr}`))
    }, timeout)
    child.on('error', err => { clearTimeout(timer); reject(err) })
    child.on('close', code => {
      clearTimeout(timer)
      if (code === 0) resolve(stdout)
      else reject(new Error(`python exit=${code}\nstdout:\n${stdout}\nstderr:\n${stderr}`))
    })
  })
}

test('real Chrome over real HTTP Resume: GPU busy -> idle parallel update, lease/handoff blockers, dark & 390 & English', {timeout: 240000}, async t => {
  if (!existsSync(CHROME)) return t.skip('Chrome executable unavailable at CHROMIUM_PATH')
  const cacheParent = join(web, 'node_modules', '.cache')
  mkdirSync(cacheParent, {recursive: true})
  const tmp = mkdtempSync(join(cacheParent, 'c10-browser-'))
  t.after(() => { try { rmSync(tmp, {recursive: true, force: true}) } catch {} })

  const entry = join(tmp, 'entry.tsx')
  const bundle = join(tmp, 'bundle.js')
  writeFileSync(entry, [
    "import * as React from 'react'",
    "import {createRoot} from 'react-dom/client'",
    "import {ContinuityResume} from " + JSON.stringify(join(web, 'src/features/v220/continuity/Resume.tsx').replaceAll('\\', '/')),
    "let root = null;",
    "window.__mountC10 = (props) => { if (!root) root = createRoot(document.getElementById('root')); root.render(React.createElement(ContinuityResume, props)); };",
  ].join('\n'), 'utf8')
  requireFromWeb('esbuild').buildSync({
    entryPoints: [entry], outfile: bundle, bundle: true, write: true,
    format: 'iife', platform: 'browser', jsx: 'automatic', logLevel: 'silent',
    nodePaths: [join(web, 'node_modules')],
  })

  const {store} = openTempStore(t, {migrations: registerMigrations()})
  seedRegistry(store, {repoId: 'r1', rootRef: 'ws-main'})

  const tk = id => taskKey(id, 'implementation', 'p1', 'v1')
  const specs = [
    {taskKey: tk('T_CPU1'), writeSet: ['src/cpu1.ts'], dependsOn: []},
    {taskKey: tk('T_CPU2'), writeSet: ['src/cpu2.ts'], dependsOn: []},
    {taskKey: tk('T_GPU'), writeSet: ['src/gpu.ts'], dependsOn: [], resources: ['gpu']},
    {taskKey: tk('T_LEASED'), writeSet: ['src/leased.ts'], dependsOn: []},
    {taskKey: tk('T_HO'), writeSet: ['src/ho.ts'], dependsOn: []},
  ]
  const mkSnap = () => snapshotOf({
    projectId: 'p1', versionId: 'v1', revision: 2, previousRevision: 1,
    tasks: specs.map(s => ({taskKey: s.taskKey, progress: 'IMPLEMENTED', reconciliation: 'CURRENT', evidenceIds: []})),
    activeHandoffs: [], leaseRefs: [], suggestions: [],
  })
  const snap = mkSnap()
  const state = {gpu: 'busy'}

  // Seed active lease in real claims tables directly for browser test fixture (active unexpired HELD).
  const holderAccount = 'acct-holder-web'
  store.transact(store.snapshot().revision, tx => {
    tx.run('INSERT INTO accounts(account_id,name,password_hash,roles,session_epoch,created_at) VALUES(?,?,?,?,?,?)',
      [holderAccount, 'holder-web', 'x', '[]', 0, '2026-12-25T11:00:00.000Z'])
    const claim = {
      schemaVersion: 1, claimId: 'cl-browser-lease-1', requestId: 'req-browser-1', attemptNo: 1, subject: holderAccount,
      key: tk('T_LEASED'), native: null, head: {repoId: 'r1', ref: 'main', commit: 'a'.repeat(40)},
      resources: [], paths: ['src/leased.ts'],
      owner: {hostId: 'h', processId: 999, incarnationNonce: 'n'},
      generation: 1, revision: 1, acquiredAt: '2026-12-25T11:50:00.000Z',
      expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(), state: 'HELD', takenBy: null, releasedAt: null,
    }
    tx.run('INSERT INTO claims(claim_id,request_id,attempt_no,subject,state,expires_at,record) VALUES(?,?,?,?,?,?,?)',
      [claim.claimId, claim.requestId, 1, holderAccount, 'HELD', claim.expiresAt, JSON.stringify(claim)])
    tx.run('INSERT INTO claim_leases(resource_key,branch,claim_id,generation) VALUES(?,?,?,?)',
      ['r1\nrefs/heads/main\nsrc/leased.ts', 'r1\nrefs/heads/main\n', claim.claimId, 1])
    const handoff = {
      schemaVersion: 1, handoffId: 'ho-browser-1', scope: {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main'},
      taskKey: tk('T_HO'), baseSha: 'a'.repeat(40), planDigest: 'd'.repeat(64), goal: 'External GPU task handoff',
      writeSet: ['src/ho.ts'], acceptance: ['verify:unit'], sourceRefs: [], previousAttempts: [], gaps: [], returnFormat: 'receipt-v1',
    }
    const rec = {handoff, requestKey: 'rk-ho-browser-1', requestDigest: 'e'.repeat(64), owner: holderAccount, revision: 2, createdAt: '2026-12-25T11:55:00.000Z'}
    tx.run('INSERT INTO continuity_handoffs(handoff_id,request_key,request_digest,owner,project_id,version_id,repo_id,ref,task_key,revision,created_at,body) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      [handoff.handoffId, rec.requestKey, rec.requestDigest, holderAccount, 'p1', 'v1', 'r1', 'main', JSON.stringify(tk('T_HO')), 2, rec.createdAt, JSON.stringify(rec)])
    return true
  })

  const stubService = {
    state: async () => snap,
    apply: async () => { throw new Error('not used') },
  }

  const port = await new Promise((resolve, reject) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)) })
    s.on('error', reject)
  })
  const origin = 'http://127.0.0.1:' + port
  const hostPorts = sqlitePorts(store)
  const host = createHost(
    {clock: {now: () => new Date().toISOString()}, ids: {next: () => asId(randomUUID())}, log: {write: () => {}}, ...hostPorts},
    {
      origin,
      mount: sessions => continuityRoutes({
        service: stubService,
        nextPorts: {
          sessions, projects: hostPorts.projects, store,
          resolveTasks: async () => specs,
          listResources: async () => [{resource: 'gpu', status: state.gpu, observedAt: new Date().toISOString(), ...(state.gpu === 'busy' ? {holder: 'gpu-ext-1'} : {})}],
        },
      }),
    },
  )
  const appHost = host

  const shellCss = readFileSync(join(web, 'src/shell/views/shell.css'))
  const bundleBytes = readFileSync(bundle)
  const html = '<!doctype html><html data-background="light"><head><meta charset="utf-8"><link rel="stylesheet" href="/shell.css"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>'

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', origin)
      if (req.method === 'POST' && url.pathname === '/__test/gpu') {
        state.gpu = 'idle'
        res.writeHead(200, {'content-type': 'application/json'})
        res.end('{"ok":true}')
        return
      }
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, {'content-type': 'text/html; charset=utf-8'})
        res.end(html)
        return
      }
      if (req.method === 'GET' && url.pathname === '/shell.css') {
        res.writeHead(200, {'content-type': 'text/css; charset=utf-8'})
        res.end(shellCss)
        return
      }
      if (req.method === 'GET' && url.pathname === '/bundle.js') {
        res.writeHead(200, {'content-type': 'application/javascript; charset=utf-8'})
        res.end(bundleBytes)
        return
      }
      if (url.pathname.startsWith('/api/v1/')) {
        const chunks = []
        for await (const c of req) chunks.push(c)
        const size = Buffer.concat(chunks).length
        const input = {
          method: req.method, path: url.pathname,
          ...(req.headers.cookie ? {cookie: req.headers.cookie} : {}),
          ...(req.headers.origin ? {origin: req.headers.origin} : {}),
          ...(typeof req.headers['x-csrf-token'] === 'string' ? {csrf: req.headers['x-csrf-token']} : {}),
          ...(size ? {body: JSON.parse(Buffer.concat(chunks).toString('utf8'))} : {}),
          ...(url.search ? {query: Object.fromEntries(url.searchParams)} : {}),
        }
        const reply = await appHost.handle(input)
        res.writeHead(reply.status, {'Content-Type': 'application/json;charset=utf-8', ...(reply.headers ?? {})})
        res.end(JSON.stringify(reply.body))
        return
      }
      res.writeHead(404)
      res.end()
    } catch {
      res.writeHead(500, {'content-type': 'application/json'})
      res.end('{"error":{"code":"TEST_SERVER_ERROR"}}')
    }
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    try { await new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }) } catch {}
  })

  // Real HTTP password login through server (account seeded with real scrypt hash, no first-run gate needed).
  store.transact(store.snapshot().revision, tx => {
    tx.run('INSERT INTO accounts(account_id,name,password_hash,roles,session_epoch,created_at) VALUES(?,?,?,?,?,?)',
      ['acct-owner-c10', 'owner-c10', scryptHasher().hash('password-123'), '[]', 0, new Date().toISOString()])
    return true
  })
  const loginRes = await fetch(origin + '/api/v1/session', {
    method: 'POST', headers: {origin, 'content-type': 'application/json'},
    body: JSON.stringify({name: 'owner-c10', password: 'password-123'}),
  })
  assert.equal(loginRes.status, 200, await loginRes.clone().text())
  const loginData = await loginRes.json()
  const setCookie = loginRes.headers.get('set-cookie')
  const cookiePair = setCookie.split(';')[0]
  const csrf = loginData.session.csrfToken

  profileSettings(store, fastHasher).savePreferences(
    loginData.session.accountId, store.snapshot().revision, {language: 'zh-CN', background: 'light', agentConcurrency: 4},
  )
  seedProject(store, {projectId: 'p1', versionId: 'v1', repoId: 'r1', rootRef: 'ws-main', owner: loginData.session.accountId})

  // Override session hasher on createHost to match login — createHost default scryptHasher handled the real login above.
  const out = await runPythonAsync([
    join(here, 'browser.py'),
    '--origin', origin, '--cookie', cookiePair, '--csrf', csrf,
  ])
  assert.match(out, /C10 Resume real Chrome coordination journey PASS/)
})
