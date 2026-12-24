import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdirSync, mkdtempSync, rmSync, existsSync} from 'node:fs'
import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {join, resolve, dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {
  createMemoryHandoffStore, createContinuityHandoffPackage, getContinuityHandoffPackage,
} from '../../../../../apps/tally-host/src/continuity/handoff.ts'
import {Refusal} from '../../../../../apps/tally-host/src/ports/index.ts'
import {
  H1, H2, TASK_KEY, SCOPE, PUBLIC_REF, DENIED_REF, PRIVATE_REF,
  taskResolution,
} from './fixtures.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..')
const webDir = join(root, 'apps', 'tally-web')
const require = createRequire(join(webDir, 'package.json'))
const TMP_BASE = process.env.C04_TMP_BASE || 'D:/xDev/_tmp/tally-i780-r81/c04-test-work'

test('C04 handoff flow in real Chromium: zh/en, copy execute/review, clipboard fallback, download, reload persistence, no dispatch', {timeout: 120000}, async t => {
  mkdirSync(TMP_BASE, {recursive: true})
  const dir = mkdtempSync(join(TMP_BASE, 'browser-'))
  t.after(() => { try { rmSync(dir, {recursive: true, force: true}) } catch { /* best effort */ } })
  const bundlePath = join(dir, 'app.js')
  const {buildSync} = require('esbuild')
  const source = `
import {createRoot} from 'react-dom/client'
import {createElement as h} from 'react'
import {ContinuityHandoff} from './src/features/v220/continuity/Handoff.tsx'
import {createHttpHandoffPorts} from './src/features/v220/task-detail/handoff.ts'
const params = new URLSearchParams(location.search)
const lang = params.get('lang') === 'en' ? 'en' : 'zh-CN'
const ports = createHttpHandoffPorts({baseUrl: '/api/v1'})
createRoot(document.getElementById('root')).render(h(ContinuityHandoff, {
  scope: ${JSON.stringify(SCOPE)},
  taskKey: ${JSON.stringify(TASK_KEY)},
  lang,
  revision: 5,
  ports,
}))
`
  buildSync({stdin: {contents: source, resolveDir: webDir, loader: 'tsx'}, outfile: bundlePath, bundle: true, format: 'iife', platform: 'browser', jsx: 'automatic', logLevel: 'silent'})

  const storage = createMemoryHandoffStore()
  const stats = {createPosts: 0, readGets: 0, dispatchHits: 0}
  const handoffPorts = {
    storage,
    projects: {
      find: async id => (id === 'p1' ? {projectId: 'p1', name: 'P1', binding: {repoId: 'r1', rootRef: 'root-1'}, revision: 1} : null),
      versions: async id => (id === 'p1' ? [{versionId: 'v1'}] : []),
      access: async (pid, who) => (pid === 'p1' && who === 'browser-user' ? 'write' : null),
    },
    resolveTask: async () => taskResolution({
      goal: '实现 C04 交接包与执行提示词 <script>window.__xss=1</script>',
      baseSha: H1,
      headSha: H2,
      sourceRefs: [PUBLIC_REF, DENIED_REF, PRIVATE_REF],
      failureExperience: ['首次失败 token=browserSecret999 需脱敏'],
    }),
    readHead: async () => H2,
    canReadRef: async (_subject, ref) => ref.refId !== DENIED_REF.refId,
  }

  const server = createServer(async (req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1')
    const sendJson = (status, obj) => {
      res.writeHead(status, {'content-type': 'application/json; charset=utf-8'})
      res.end(JSON.stringify(obj))
    }
    try {
      if (u.pathname === '/__stats') return sendJson(200, {...stats, stored: storage.size()})
      if (u.pathname.includes('/dispatch') || u.pathname.includes('/claim')) {
        stats.dispatchHits++
        return sendJson(200, {ok: true})
      }
      if (u.pathname === '/api/v1/continuity/handoff' && req.method === 'POST') {
        stats.createPosts++
        let raw = ''
        for await (const chunk of req) raw += chunk
        const body = JSON.parse(raw || '{}')
        const ctx = {
          request: {method: 'POST', path: '/continuity/handoff', origin: req.headers.origin, csrf: req.headers['x-csrf-token']},
          traceId: 'trace-c04-browser', actor: 'browser-user',
        }
        const origin = `http://127.0.0.1:${server.address().port}`
        const pkg = await createContinuityHandoffPackage(handoffPorts, ctx, body, {origin})
        return sendJson(200, pkg)
      }
      if (u.pathname === '/api/v1/continuity/handoff' && req.method === 'GET') {
        stats.readGets++
        const q = Object.fromEntries(u.searchParams.entries())
        let cleanQuery
        if (q.handoffId) cleanQuery = {handoffId: q.handoffId}
        else if (q.taskId && q.phase) {
          cleanQuery = {projectId: q.projectId, versionId: q.versionId, taskKey: {projectId: q.projectId, versionId: q.versionId, phase: q.phase, taskId: q.taskId}}
        } else cleanQuery = {scope: {projectId: q.projectId, versionId: q.versionId, repoId: q.repoId, ref: q.ref}}
        const ctx = {request: {method: 'GET', path: '/continuity/handoff', origin: req.headers.origin}, traceId: 'trace-c04-get', actor: 'browser-user'}
        const pkg = await getContinuityHandoffPackage(handoffPorts, ctx, cleanQuery)
        if (!pkg) return sendJson(404, {error: {code: 'NOT_FOUND', traceId: 't', retryable: false, actions: []}})
        return sendJson(200, pkg)
      }
      if (u.pathname === '/app.js') {
        const {readFileSync} = await import('node:fs')
        res.writeHead(200, {'content-type': 'text/javascript; charset=utf-8'})
        res.end(readFileSync(bundlePath))
        return
      }
      res.writeHead(200, {'content-type': 'text/html; charset=utf-8'})
      res.end('<!doctype html><html><head><meta charset="utf-8"><title>C04 Handoff</title></head><body><div id="root"></div><script src="/app.js"></script></body></html>')
    } catch (e) {
      const status = e instanceof Refusal ? e.status : 500
      const code = e instanceof Refusal ? e.code : 'INTERNAL'
      sendJson(status, {error: {code, traceId: 't', retryable: false, actions: [], ...(e instanceof Refusal && e.path ? {path: e.path} : {})}})
    }
  })

  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
  const port = server.address().port
  const origin = `http://127.0.0.1:${port}`
  t.after(() => new Promise(resolveClose => {
    server.close(() => resolveClose())
    server.closeAllConnections?.()
  }))

  const chromeCandidates = [
    process.env.CHROMIUM_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean)
  const chrome = chromeCandidates.find(p => existsSync(p)) || chromeCandidates[0]
  const python = process.env.PYTHON || 'python'
  const pyScript = join(root, 'tests/v220/nodes/R81/C04/browser.py')
  // Async spawn keeps the in-process Node HTTP server event loop unblocked while Chromium runs.
  const r = await new Promise(resolveRun => {
    const child = spawn(python, [pyScript, origin, chrome], {stdio: ['ignore', 'pipe', 'pipe']})
    let stdout = '', stderr = '', spawnErr = null
    child.stdout.setEncoding('utf8').on('data', d => { stdout += d })
    child.stderr.setEncoding('utf8').on('data', d => { stderr += d })
    const timer = setTimeout(() => { try { child.kill() } catch { /* best effort */ } }, 90000)
    child.on('error', err => { spawnErr = err })
    child.on('close', status => { clearTimeout(timer); resolveRun({error: spawnErr, status, stdout, stderr}) })
  })
  if (r.error && r.error.code === 'ENOENT') { t.skip('ENV_BLOCKED: python interpreter not found'); return }
  if (r.status === 2) { t.skip('ENV_BLOCKED: playwright python package unavailable'); return }
  assert.equal(r.status, 0, 'stdout:\n' + (r.stdout || '') + '\nstderr:\n' + (r.stderr || ''))
  assert.match(r.stdout, /C04 Chromium assertions passed/)
})
