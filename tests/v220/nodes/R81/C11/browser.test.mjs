import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {createServer} from 'node:http'
import {existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {join, dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'

import {sqlitePorts} from '../../../../../apps/tally-host/src/storage/index.ts'
import {registerMigrations} from '../../../../../apps/tally-host/src/routes/index.ts'
import {createHost} from '../../../../../apps/tally-host/src/entry.ts'
import {asId} from '../../../../../apps/tally-host/src/ports/index.ts'
import {scryptHasher} from '../../../../../apps/tally-host/src/session/index.ts'
import {createContinuityService} from '../../../../../apps/tally-host/src/continuity/service.ts'
import {continuityRoutes} from '../../../../../apps/tally-host/src/continuity/routes.ts'
import {seedRegistry, seedProject, openTempStore} from '../C06/fixtures.mjs'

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

test('real Chrome over real HTTP: workbench opens feedback summary, dedup, correction, redaction, export and 390/en/dark/keyboard', {timeout: 240000}, async t => {
  if (!existsSync(CHROME)) return t.skip('Chrome executable unavailable at CHROMIUM_PATH')
  const cacheParent = join(web, 'node_modules', '.cache')
  mkdirSync(cacheParent, {recursive: true})
  const tmp = mkdtempSync(join(cacheParent, 'c11-browser-'))
  t.after(() => { try { rmSync(tmp, {recursive: true, force: true}) } catch {} })

  const entry = join(tmp, 'entry.tsx')
  const bundle = join(tmp, 'bundle.js')
  writeFileSync(entry, [
    "import * as React from 'react'",
    "import {createRoot} from 'react-dom/client'",
    "import {ContinuityResume} from " + JSON.stringify(join(web, 'src/features/v220/continuity/Resume.tsx').replaceAll('\\', '/')),
    "let root = null;",
    "window.__mountC11 = (props) => { if (!root) root = createRoot(document.getElementById('root')); root.render(React.createElement(ContinuityResume, {...props, ports: {readTasks: async () => []}})); };",
  ].join('\n'), 'utf8')
  requireFromWeb('esbuild').buildSync({
    entryPoints: [entry], outfile: bundle, bundle: true, write: true,
    format: 'iife', platform: 'browser', jsx: 'automatic', logLevel: 'silent',
    nodePaths: [join(web, 'node_modules')],
  })
  const bundleText = readFileSync(bundle, 'utf8')
  assert.ok(bundleText.includes('resume-feedback-toggle'), 'Resume bundle includes C11 feedback toggle')
  assert.ok(bundleText.includes('feedback-export-btn'), 'bundle includes C11 export button')
  assert.ok(!bundleText.includes('@kaicreator/domain-harness'), 'browser bundle has zero SDK closure')

  const {store} = openTempStore(t, {migrations: registerMigrations()})
  seedRegistry(store, {repoId: 'r1', rootRef: 'ws-main'})
  store.transact(store.snapshot().revision, tx => {
    tx.run('INSERT INTO accounts(account_id,name,password_hash,roles,session_epoch,created_at) VALUES(?,?,?,?,?,?)',
      ['acct-owner-c11', 'owner-c11', scryptHasher().hash('password-123'), '[]', 0, new Date().toISOString()])
    return true
  })
  seedProject(store, {projectId: 'p1', versionId: 'v1', repoId: 'r1', rootRef: 'ws-main', owner: 'acct-owner-c11'})

  const port = await new Promise((resolve, reject) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)) })
    s.on('error', reject)
  })
  const origin = 'http://127.0.0.1:' + port
  const hostPorts = sqlitePorts(store)
  const appHost = createHost(
    {clock: {now: () => new Date().toISOString()}, ids: {next: () => asId(randomUUID())}, log: {write: () => {}}, ...hostPorts},
    {
      origin,
      mount: sessions => {
        const realService = createContinuityService({
          store, sessions, projects: hostPorts.projects, repositories: hostPorts.repositories,
          approvedRoots: hostPorts.approvedRoots, clock: () => new Date().toISOString(),
        }, {origin})
        return continuityRoutes({
          service: realService, store, sessions, projects: hostPorts.projects,
          nextPorts: {sessions, projects: hostPorts.projects, store},
        })
      },
    },
  )

  const shellCss = readFileSync(join(web, 'src/shell/views/shell.css'))
  const html = '<!doctype html><html data-background="light"><head><meta charset="utf-8"><link rel="stylesheet" href="/shell.css"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>'
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', origin)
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
        res.end(bundleText)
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
    } catch (e) {
      console.error('C11 browser test server error:', e)
      res.writeHead(500, {'content-type': 'application/json'})
      res.end(JSON.stringify({error: {code: 'TEST_SERVER_ERROR', detail: e instanceof Error ? e.message : String(e)}}))
    }
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    try { await new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }) } catch {}
  })

  const loginRes = await fetch(origin + '/api/v1/session', {
    method: 'POST', headers: {origin, 'content-type': 'application/json'},
    body: JSON.stringify({name: 'owner-c11', password: 'password-123'}),
  })
  assert.equal(loginRes.status, 200, await loginRes.clone().text())
  const loginData = await loginRes.json()
  const cookiePair = loginRes.headers.get('set-cookie').split(';')[0]
  const csrf = loginData.session.csrfToken

  const out = await runPythonAsync([
    join(here, 'browser.py'),
    '--origin', origin, '--cookie', cookiePair, '--csrf', csrf,
    '--project', 'p1', '--version', 'v1',
  ])
  assert.match(out, /C11 feedback real Chrome workbench journey PASS/)
})
