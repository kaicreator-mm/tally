import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdirSync, mkdtempSync, rmSync, existsSync, readFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {join, resolve, dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {
  previewContinuityReceipt, listContinuityReceiptClues, createMemoryReceiptPreviewStore,
} from '../../../../../apps/tally-host/src/continuity/receipt.ts'
import {createMemoryHandoffStore} from '../../../../../apps/tally-host/src/continuity/handoff.ts'
import {Refusal} from '../../../../../apps/tally-host/src/ports/index.ts'
import {
  H1, SCOPE, REPO, ORIGIN, TASK_C05, TASK_C06, FOREIGN_TASK, FOREIGN_SCOPE,
  makeAnchor, makeHandoff, makeTaskSpecs,
} from './fixtures.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..')
const webDir = join(root, 'apps', 'tally-web')
const require = createRequire(join(webDir, 'package.json'))
const TMP_BASE = process.env.C05_TMP_BASE || 'D:/xDev/_tmp/tally-i780-r81/c05-test-work'

test('C05 unified return & difference preview flow in real Chromium (conflict, decisions, clues dedup, reload, cross-project, zh/en, 390px)', {timeout: 120000}, async t => {
  mkdirSync(TMP_BASE, {recursive: true})
  const dir = mkdtempSync(join(TMP_BASE, 'browser-'))
  t.after(() => { try { rmSync(dir, {recursive: true, force: true}) } catch { /* best effort */ } })
  const bundlePath = join(dir, 'app.js')
  const {buildSync} = require('esbuild')
  const source = `
import {createRoot} from 'react-dom/client'
import {createElement as h} from 'react'
import {Receipt, createHttpReceiptPorts} from './src/features/v220/continuity/Receipt.tsx'
const params = new URLSearchParams(location.search)
const lang = params.get('lang') === 'en' ? 'en' : 'zh-CN'
const ports = createHttpReceiptPorts({baseUrl: '/api/v1', csrfToken: 'csrf-browser-ok'})
createRoot(document.getElementById('root')).render(h(Receipt, {
  scope: ${JSON.stringify(SCOPE)},
  lang,
  revision: 5,
  anchor: ${JSON.stringify(makeAnchor())},
  repository: ${JSON.stringify(REPO)},
  handoffId: 'ho-c05-0001',
  tasks: [
    {taskKey: ${JSON.stringify(TASK_C05)}, title: '外部回交与差异预览'},
    {taskKey: ${JSON.stringify(TASK_C06)}, title: '事务接管与中断恢复'},
  ],
  ports,
  onConfirm: async (payload) => {
    window.__confirmedDecisions = payload.decisions
    await fetch('/__confirmLog', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(payload)})
  },
}))
`
  buildSync({
    stdin: {contents: source, resolveDir: webDir, loader: 'tsx'},
    outfile: bundlePath, bundle: true, format: 'iife', platform: 'browser', jsx: 'automatic', logLevel: 'silent',
  })

  const storage = createMemoryReceiptPreviewStore()
  const handoffs = createMemoryHandoffStore()
  handoffs.putIfAbsent({
    handoff: makeHandoff(), requestKey: 'rk-c05', requestDigest: 'd'.repeat(64), owner: 'u1', revision: 5,
    mode: 'execute', lang: 'zh-CN', createdAt: makeAnchor().observedAt, context: {},
  })
  handoffs.putIfAbsent({
    handoff: {...makeHandoff(), handoffId: 'ho-foreign-p2', scope: {...FOREIGN_SCOPE}, taskKey: {...FOREIGN_TASK}},
    requestKey: 'rk-foreign', requestDigest: 'e'.repeat(64), owner: 'u1', revision: 1,
    mode: 'execute', lang: 'zh-CN', createdAt: makeAnchor().observedAt, context: {},
  })

  const stats = {previewPosts: 0, confirmLogs: 0, applyHits: 0, dispatchHits: 0}
  const hostPorts = {
    storage,
    handoffs,
    projects: {
      find: async id => (id === 'p1' ? {projectId: 'p1', name: 'P1', binding: {repoId: 'r1', rootRef: 'root-1', revision: 1}, revision: 3} : null),
      versions: async id => (id === 'p1' ? [{versionId: 'v1'}] : []),
      access: async (pid, who) => (pid === 'p1' && who === 'u1' ? 'write' : null),
    },
    repositories: {find: async id => (id === 'r1' ? {repoId: 'r1', name: REPO} : null)},
    anchor: async () => makeAnchor(),
    resolveTasks: async () => makeTaskSpecs(),
    clock: () => makeAnchor().observedAt,
  }
  const originOpt = {origin: ORIGIN}
  // Browser origin will be http://127.0.0.1:<port>; trust it dynamically via options per request.

  const server = createServer(async (req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1')
    const sendJson = (status, obj) => {
      res.writeHead(status, {'content-type': 'application/json; charset=utf-8'})
      res.end(JSON.stringify(obj))
    }
    try {
      if (u.pathname === '/__cluesRaw') {
        res.writeHead(200, {'content-type': 'text/plain; charset=utf-8'})
        res.end(JSON.stringify(storage.allClues()))
        return
      }
      if (u.pathname === '/__stats') {
        return sendJson(200, {
          ...stats,
          clueCount: storage.clueCount(),
          requestCount: storage.requestCount(),
          decisionCount: storage.decisionCount(),
        })
      }
      if (u.pathname.includes('/apply')) { stats.applyHits++; return sendJson(200, {ok: true}) }
      if (u.pathname.includes('/dispatch')) { stats.dispatchHits++; return sendJson(200, {ok: true}) }
      if (u.pathname === '/__confirmLog' && req.method === 'POST') {
        stats.confirmLogs++
        let raw = ''
        for await (const c of req) raw += c
        JSON.parse(raw || '{}')
        return sendJson(200, {ok: true, applied: false})
      }
      if (u.pathname === '/api/v1/continuity/receipt' && req.method === 'POST') {
        stats.previewPosts++
        let raw = ''
        for await (const c of req) raw += c
        const body = JSON.parse(raw || '{}')
        const ctx = {
          request: {method: 'POST', path: '/continuity/receipt', origin: req.headers.origin, csrf: req.headers['x-csrf-token']},
          traceId: 'trace-c05-browser', actor: 'u1',
        }
        const out = await previewContinuityReceipt(hostPorts, ctx, body, {origin: req.headers.origin || ORIGIN})
        return sendJson(200, out)
      }
      if (u.pathname === '/api/v1/continuity/receipt' && req.method === 'GET') {
        const ctx = {
          request: {method: 'GET', path: '/continuity/receipt', origin: req.headers.origin},
          traceId: 'trace-c05-get', actor: 'u1',
        }
        const q = {
          projectId: u.searchParams.get('projectId') || SCOPE.projectId,
          versionId: u.searchParams.get('versionId') || SCOPE.versionId,
          ...(u.searchParams.get('repoId') ? {repoId: u.searchParams.get('repoId')} : {}),
        }
        const out = await listContinuityReceiptClues(hostPorts, ctx, q, {origin: req.headers.origin || ORIGIN})
        return sendJson(200, out)
      }
      if (u.pathname === '/app.js') {
        res.writeHead(200, {'content-type': 'text/javascript; charset=utf-8'})
        res.end(readFileSync(bundlePath))
        return
      }
      res.writeHead(200, {'content-type': 'text/html; charset=utf-8'})
      res.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>C05 Continuity</title></head><body style="margin:0"><div id="root"></div><script src="/app.js"></script></body></html>')
    } catch (e) {
      const status = e instanceof Refusal ? e.status : 500
      const code = e instanceof Refusal ? e.code : 'INTERNAL'
      sendJson(status, {error: {code, traceId: 't', retryable: false, actions: [], ...(e instanceof Refusal && e.path ? {path: e.path} : {})}})
    }
  })

  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
  const origin = `http://127.0.0.1:${server.address().port}`
  t.after(() => new Promise(resolveClose => {
    server.close(() => resolveClose())
    server.closeAllConnections?.()
  }))
  void originOpt

  const chromeCandidates = [
    process.env.CHROMIUM_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean)
  const chrome = chromeCandidates.find(p => existsSync(p)) || chromeCandidates[0]
  const python = process.env.PYTHON || 'python'
  const pyScript = join(root, 'tests/v220/nodes/R81/C05/browser.py')
  const r = await new Promise(resolveRun => {
    const child = spawn(python, [pyScript, origin, chrome], {stdio: ['ignore', 'pipe', 'pipe']})
    let stdout = '', stderr = '', spawnErr = null
    child.stdout.setEncoding('utf8').on('data', d => { stdout += d })
    child.stderr.setEncoding('utf8').on('data', d => { stderr += d })
    const timer = setTimeout(() => { try { child.kill() } catch { /* best effort */ } }, 100000)
    child.on('error', err => { spawnErr = err })
    child.on('close', status => { clearTimeout(timer); resolveRun({error: spawnErr, status, stdout, stderr}) })
  })
  if (r.error && r.error.code === 'ENOENT') { t.skip('ENV_BLOCKED: python interpreter not found'); return }
  if (r.status === 2) { t.skip('ENV_BLOCKED: playwright python package unavailable'); return }
  assert.equal(r.status, 0, 'stdout:\n' + (r.stdout || '') + '\nstderr:\n' + (r.stderr || ''))
  assert.match(r.stdout, /C05 Chromium assertions passed/)
})
