import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync, spawn} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, dirname} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {createRequire} from 'node:module'
import {randomUUID} from 'node:crypto'
import {createNew, openKnown} from '../../../../../apps/tally-host/src/storage/index.ts'
import {registerRoutes, withCutover} from '../../../../../apps/tally-host/src/routes/index.ts'
import {serveWeb} from '../../../../../apps/tally-host/src/routes/http.ts'
import {CUTOVER, initialize, readState} from '../../../../../apps/tally-host/src/cutover/index.ts'
import {writer} from '../../../../../apps/tally-host/src/cutover/index.ts'
import {createFetchTransport} from '../../../../../apps/tally-host/src/adapters/github/transport.ts'
import {REPO, tempDir, freePort, makeLocalGitRepo, seedGitHubFake, serveGithubHttp, seedRegistry} from '../C06/fixtures.mjs'
import {hex64} from './fixtures.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..', '..', '..', '..')
const web = join(root, 'apps', 'tally-web')
const CHROME = process.env.CHROMIUM_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'

function runPython(args, env = {}, timeout = 240000) {
  const r = spawnSync('python', ['-E', '-B', ...args], {
    cwd: root, encoding: 'utf8', timeout, windowsHide: true, maxBuffer: 32 * 1024 * 1024,
    env: {...process.env, PYTHONIOENCODING: 'utf-8', CHROMIUM_PATH: CHROME, ...env},
  })
  assert.equal(r.error, undefined, r.error ? String(r.error.message ?? r.error) : '')
  assert.equal(r.status, 0, `python exit=${r.status}\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`)
  return r.stdout
}

test('real Chrome over shell+registry (scripted Host timing): 7 sections, slow switch isolation, retry, filter clear, DAG, keyboard, dark, zh/en, 390/1280, empty & clarify', {timeout: 180000}, () => {
  const cacheParent = join(web, 'node_modules', '.cache')
  mkdirSync(cacheParent, {recursive: true})
  const tmp = mkdtempSync(join(cacheParent, 'c08-browser-'))
  try {
    const entry = join(tmp, 'entry.tsx')
    const bundle = join(tmp, 'bundle.js')
    const entryCode = `
import * as React from 'react'
import {createRoot} from 'react-dom/client'
import {App} from ${JSON.stringify(join(web, 'src/shell/views/index.tsx').replaceAll('\\', '/'))}
import {createShell, createHashRoutePort} from ${JSON.stringify(join(web, 'src/shell/index.ts').replaceAll('\\', '/'))}
import {registerPages} from ${JSON.stringify(join(web, 'src/shell/registry.ts').replaceAll('\\', '/'))}

const H1 = '1'.repeat(40), H2 = '2'.repeat(40), T1 = 'a'.repeat(40), T2 = 'b'.repeat(40), BASE = '9'.repeat(40), PD = 'd'.repeat(64)
const taskKey = (taskId, projectId, versionId, phase = 'implementation') => ({projectId, versionId, phase, taskId})
const st = {calls: [], failStateOnceFor: null, delayStateByProject: {}}
window.__c08 = st

const PROJECTS = [
  {projectId: 'P1', name: 'Alpha P1', revision: 1, access: 'write', binding: {repoId: 'r1', rootRef: 'ws-p1', executor: 'local-codex', environment: 'local'}},
  {projectId: 'P2', name: 'Beta P2', revision: 1, access: 'write', binding: {repoId: 'r2', rootRef: 'ws-p2', executor: 'local-codex', environment: 'local'}},
  {projectId: 'P3', name: 'Empty P3', revision: 1, access: 'write', binding: {repoId: 'r3', rootRef: 'ws-p3', executor: 'local-codex', environment: 'local'}},
]
const VERSIONS = {
  P1: [{versionId: 'V1', canonicalVersion: 'v2.2.0', revision: 1}, {versionId: 'V2', canonicalVersion: 'v2.3.0', revision: 1}],
  P2: [{versionId: 'VB1', canonicalVersion: 'v1.0.0', revision: 1}],
  P3: [{versionId: 'VC1', canonicalVersion: 'v0.1.0', revision: 1}],
}
const readWrap = (scope, data) => ({data, scope, revision: 5, observedAt: '2026-12-25T09:00:00.000Z', completeness: {status: 'complete'}, allowedActions: []})

function snapshotFor(pid, vid) {
  if (pid === 'P3') return null
  const p1 = pid === 'P1'
  const tasks = p1 ? [
    {taskKey: taskKey('T_OK', pid, vid), progress: 'VERIFIED', reconciliation: 'CURRENT', evidenceIds: ['ev-1']},
    {taskKey: taskKey('T_PART', pid, vid), progress: 'PARTIAL', reconciliation: 'CURRENT', evidenceIds: ['ev-2']},
    {taskKey: taskKey('T_CLAIM', pid, vid), progress: 'CLAIMED_ONLY', reconciliation: 'INCOMPLETE', evidenceIds: []},
    {taskKey: taskKey('T_CONF', pid, vid), progress: 'UNKNOWN', reconciliation: 'CONFLICT', evidenceIds: []},
    {taskKey: taskKey('T_OK', pid, vid, 'testing'), progress: 'PARTIAL', reconciliation: 'CURRENT', evidenceIds: ['ev-testing']},
  ] : [
    {taskKey: taskKey('T_P2_WORK', pid, vid), progress: 'PARTIAL', reconciliation: 'CURRENT', evidenceIds: ['ev-p2']},
  ]
  return {
    revision: p1 ? 3 : 1,
    anchor: {baseSha: BASE, headSha: p1 ? H1 : H2, treeSha: p1 ? T1 : T2, observedAt: '2026-12-25T08:00:00.000Z', bindingRevision: 1, planDigest: PD, revision: p1 ? 3 : 1},
    coverage: {status: 'complete', truncated: false, invisible: [], deleted: [], drafts: [], gaps: []},
    confirmedAt: '2026-12-25T08:01:00.000Z',
    tasks, activeHandoffs: [], leaseRefs: p1 ? ['lease-1'] : [], pendingDecisions: [],
    suggestions: [{action: 'review-evidence', label: p1 ? 'Review evidence T_PART' : 'Review evidence T_P2_WORK', href: '#/workbench?projectId=' + pid + '&versionId=' + vid}],
    previousRevision: p1 ? 2 : null,
  }
}
function uninitFor(pid, vid, repoId) {
  return {schemaVersion: 1, kind: 'UNINITIALIZED', initialized: false, projectId: pid, versionId: vid, repoId, ref: 'main', bindingRevision: 1, revision: 0, offline: false, incomplete: true, reason: 'CONTINUITY_UNINITIALIZED', coverage: {status: 'partial', truncated: false, invisible: [], deleted: [], drafts: [], gaps: ['CONTINUITY_UNINITIALIZED']}, gaps: ['CONTINUITY_UNINITIALIZED'], capabilityGaps: []}
}
function card(scope, cardId, action, title, extra = {}) {
  const href = extra.href || ('#/workbench?projectId=' + scope.projectId + '&versionId=' + scope.versionId)
  const tk = extra.taskKey
  const intent = extra.intent || 'continue_next'
  return {
    cardId, kind: extra.kind || 'next-candidate', intent, action, title,
    summary: extra.summary || 'summary of ' + title, scope: {projectId: scope.projectId, versionId: scope.versionId, repoId: scope.repoId || 'r1', ref: scope.ref || 'main'},
    ...(tk ? {taskKey: tk} : {}), priority: extra.priority ?? 3, ready: extra.ready !== false,
    basis: extra.basis || ['snapshot.revision=3'], reasons: extra.reasons || ['reason for ' + title], evidenceRefs: [], gaps: extra.gaps || [],
    href, target: {kind: tk ? 'task' : 'workbench', href, projectId: scope.projectId, versionId: scope.versionId, ...(tk ? {taskKey: tk} : {})},
    links: [], c06: {method: 'GET', path: '/api/v1/continuity/state', scope: {projectId: scope.projectId, versionId: scope.versionId, repoId: scope.repoId || 'r1', ref: scope.ref || 'main'}, revision: 3, intent, ...(tk ? {taskKey: tk} : {})},
    nextSuggestion: {action, label: title, href, ...(tk ? {taskKey: tk} : {})},
    executable: false, autoApplicable: false, executionRoute: 'existing-claim-dispatch',
  }
}
function nextFor(body) {
  const sc = body.scope || {}
  const pid = sc.projectId, vid = sc.versionId
  const intentObj = body.intent && typeof body.intent === 'object' ? body.intent : {text: String(body.intent || '')}
  const kind = intentObj.kind || 'continue_next'
  const lang = body.lang === 'en' ? 'en' : 'zh'
  if (!pid || !vid) {
    const reason = !pid ? 'PROJECT_REQUIRED' : 'MULTIPLE_VERSIONS'
    const opts = pid ? (VERSIONS[pid] || []).map(v => ({id: 'version:' + v.versionId, label: v.canonicalVersion, projectId: pid, versionId: v.versionId})) : [{id: 'project:P1', label: 'Alpha P1', projectId: 'P1'}]
    const href = '#/workbench'
    return {schemaVersion: 1, kind: 'NEXT_CLARIFICATION', status: 'clarify', reason, questions: [lang === 'en' ? 'Clarify target version' : '请先澄清目标版本'], options: opts, scopeInput: {projectId: pid}, cards: [], suggestions: [], next: [], gaps: [reason], href, target: {kind: 'versions', href, projectId: pid}, clarification: {reason, questions: ['clarify'], options: opts}, traceId: 'tr-clarify', readOnly: true, dispatched: false, executed: false}
  }
  const proj = PROJECTS.find(p => p.projectId === pid)
  const snap = snapshotFor(pid, vid)
  // Match Host default next resolution when repoId omitted by request scope.
  const resolvedScope = {projectId: pid, versionId: vid, repoId: sc.repoId || 'unbound', ref: sc.ref || 'main'}
  let cards = []
  if (kind === 'continue_next') {
    if (!snap) {
      cards = [
        card(resolvedScope, 'c07-uninit-preview-' + pid, 'reconcile-sources', lang === 'en' ? 'Read and preview project sources first' : '先读取并预览项目来源', {priority: 0, ready: false, gaps: ['CONTINUITY_UNINITIALIZED'], href: '#/projects?projectId=' + pid + '&versionId=' + vid}),
        card(resolvedScope, 'c07-uninit-wb-' + pid, 'open-workbench', lang === 'en' ? 'Open workbench' : '打开工作台', {priority: 3, ready: true}),
      ]
    } else {
      for (const s of snap.suggestions) {
        cards.push(card(resolvedScope, 'c07-snap-' + s.action + '-' + pid + '-' + vid, s.action, s.label, {kind: 'snapshot-suggestion', priority: 2, ready: true, gaps: ['EVIDENCE_REVIEW_REQUIRED'], href: s.href}))
      }
      for (const t of snap.tasks.filter(x => !(x.progress === 'VERIFIED' && x.reconciliation === 'CURRENT'))) {
        const tk = t.taskKey
        cards.push(card(resolvedScope, 'c07-task-' + tk.taskId + '-' + vid, 'open-task', (lang === 'en' ? 'Inspect next task ' : '查看任务 ') + tk.taskId, {taskKey: tk, priority: 4, ready: false, gaps: ['PARTIAL_PROGRESS_OPEN'], href: '#/implementation?projectId=' + pid + '&versionId=' + vid + '&taskId=' + tk.taskId}))
      }
    }
  } else {
    const href = '#/workbench?projectId=' + pid + '&versionId=' + vid
    cards = [card(resolvedScope, 'c07-' + kind + '-' + pid + '-' + vid, kind === 'generate_handoff' ? 'generate-handoff' : 'open-workbench', kind + ' card', {intent: kind, href})]
  }
  const first = cards[0]
  return {
    schemaVersion: 1, kind: 'NEXT_RECOMMENDATION', status: 'ok', intent: kind, intentLabel: kind, scope: resolvedScope,
    revision: snap ? snap.revision : 0, requestedRevision: typeof body.revision === 'number' ? body.revision : null, initialized: Boolean(snap), anchor: snap ? snap.anchor : null,
    suggestions: cards.map(c => ({...c.nextSuggestion})), next: cards.map(c => ({...c.nextSuggestion})), cards,
    basis: ['scope=' + pid + '/' + vid], gaps: snap ? [] : ['CONTINUITY_UNINITIALIZED'], href: first.href, target: first.target, prs: [], handoff: null, clarification: null,
    traceId: 'tr-next', ...(body.requestId ? {requestId: body.requestId} : {}), readOnly: true, dispatched: false, executed: false,
  }
}

function taskRowsFor(pid, vid) {
  const proj = PROJECTS.find(p => p.projectId === pid)
  const ver = (VERSIONS[pid] || []).find(v => v.versionId === vid)
  if (!proj || !ver || pid === 'P3') return []
  const defs = pid === 'P1'
    ? [['T_RUN', 'RUNNING'], ['T_QUEUE', 'REQUESTED'], ['T_OK', 'SUCCEEDED']]
    : [['T_P2_RUN', 'RUNNING']]
  return defs.map(([taskId, status], i) => ({
    key: taskKey(taskId, pid, vid), projectName: proj.name, canonicalVersion: ver.canonicalVersion, status,
    startedAt: '2026-12-25T07:00:00.000Z', completedAt: status === 'SUCCEEDED' ? '2026-12-25T07:30:00.000Z' : null,
    updatedAt: '2026-12-25T07:00:00.000Z', attempts: 1 + i,
  }))
}

function handleApi(method, path, body) {
  st.calls.push({method, path})
  const u = new URL(path, 'http://local')
  const p = u.pathname
  const q = u.searchParams
  if (p === '/session') return {ok: true, value: {session: {sessionId: 's-c08', accountId: 'u-c08', name: 'alice', roles: ['owner'], csrfToken: 'csrf-c08', expiresAt: '2099-01-01T00:00:00Z'}}}
  if (p === '/account/preferences') return {ok: true, value: {language: null, background: window.__c08Bg || 'light', agentConcurrency: 3}}
  if (p === '/projects' && method === 'GET') return {ok: true, value: readWrap({kind: 'VISIBLE_SET'}, PROJECTS)}
  const vm = p.match(/^\\/projects\\/([^/]+)\\/versions$/)
  if (vm) return {ok: true, value: readWrap({kind: 'PROJECT', projectId: vm[1], versionId: null}, VERSIONS[vm[1]] || [])}
  if (p === '/project-detail') return {ok: true, value: {items: [{version: q.get('projectId'), content: ''}]}}
  if (p === '/continuity/state') {
    const pid = q.get('projectId'), vid = q.get('versionId')
    const proj = PROJECTS.find(x => x.projectId === pid)
    const snap = snapshotFor(pid, vid)
    return {ok: true, value: snap || uninitFor(pid, vid, proj?.binding?.repoId || 'r1')}
  }
  if (p === '/continuity/next' && method === 'POST') return {ok: true, value: nextFor(body)}
  if (p === '/continuity/preview' && method === 'POST') {
    const sc = body.scope || body
    return {ok: true, value: {
      previewId: 'pv-scripted-' + sc.projectId + '-' + sc.versionId,
      scope: {projectId: sc.projectId, versionId: sc.versionId, repoId: sc.repoId || 'r1', ref: sc.ref || 'main'},
      anchor: {baseSha: BASE, headSha: '5'.repeat(40), treeSha: T1, observedAt: '2026-12-25T08:05:00.000Z', bindingRevision: 1, planDigest: PD, revision: 0},
      expectedRevision: 3, sourceDigest: 'e'.repeat(64), policyVersion: 'r8.1-c08',
      matches: [{sourceId: 'src-match-1', taskKey: taskKey('T_PART', sc.projectId, sc.versionId), basis: 'EXPLICIT'}],
      unmatched: [], conflicts: [], gaps: [], next: [{action: 'review-candidates', label: 'Review', href: '#/workbench'}],
      expiresAt: '2099-12-25T09:00:00.000Z',
    }}
  }
  if (p === '/continuity/apply' && method === 'POST') {
    const sc = body.scope || body
    const s = snapshotFor(sc.projectId, sc.versionId) || snapshotFor('P1', 'V1')
    return {ok: true, value: {...s, revision: (s?.revision || 0) + 1}}
  }
  if (p === '/continuity/restore' && method === 'POST') {
    const sc = body.scope || body
    const s = snapshotFor(sc.projectId, sc.versionId)
    return {ok: true, value: {...s, revision: (s?.revision || 2) + 1, previousRevision: s?.revision || 2}}
  }
  if (p === '/tasks') {
    const pid = q.get('projectId'), vid = q.get('versionId')
    const rows = pid ? taskRowsFor(pid, vid) : Object.keys(VERSIONS).flatMap(k => VERSIONS[k].flatMap(v => taskRowsFor(k, v.versionId)))
    const scope = pid ? {kind: 'PROJECT', projectId: pid, versionId: vid} : {kind: 'VISIBLE_SET'}
    return {ok: true, value: {...readWrap(scope, rows), data: rows}}
  }
  if (p === '/task-count') return {ok: true, value: {total: 0, scope: {kind: 'VISIBLE_SET'}}}
  if (p === '/stage') {
    const pid = q.get('projectId'), vid = q.get('versionId'), phase = q.get('phase')
    const k = id => ({projectId: pid, versionId: vid, phase, taskId: id})
    return {ok: true, value: {graph: {projectId: pid, versionId: vid, phase, revision: 2, nodes: [
      {key: k('T_OK'), goal: 'Done task', dependsOn: []},
      {key: k('T_PART'), goal: 'Partial task', dependsOn: [k('T_OK')]},
      {key: k('T_NEXT'), goal: 'Next task', dependsOn: [k('T_PART')]},
    ]}, status: {}, gaps: [], reviewed: true}}
  }
  if (p === '/threads' && method === 'POST') {
    return {ok: true, value: {id: 'th-scripted-1', kind: body.kind, subject: 'u-c08', projectId: body.projectId, versionId: body.versionId, phase: body.phase, taskId: '', last: 0, checkpoint: 0, updated: 100, revision: 1, targetRevision: 1}}
  }
  const tm = p.match(/^\\/threads\\/([^/]+)$/)
  if (tm) return {ok: true, value: {id: tm[1], kind: 'DAG', subject: 'u-c08', projectId: 'P1', versionId: 'V1', phase: 'implementation', taskId: '', last: 0, checkpoint: 0, updated: 100, revision: 1, targetRevision: 1, messages: [], fields: [], rounds: []}}
  if (p === '/thread-index') return {ok: true, value: {items: [], after: null}}
  return {ok: false, failure: {kind: 'http', status: 404, code: 'NOT_FOUND', traceId: 'tr404', retryable: false, actions: []}}
}

window.__mountC08 = opts => {
  window.__c08Bg = opts.background || 'light'
  const rawHttp = {
    read: async path => {
      const u = new URL(path, 'http://local')
      if (u.pathname === '/continuity/state') {
        const pid = u.searchParams.get('projectId')
        const delay = st.delayStateByProject[pid] || 0
        if (st.failStateOnceFor === pid) {
          st.failStateOnceFor = null
          return {ok: false, failure: {kind: 'offline', code: 'OFFLINE', retryable: true, actions: ['retry']}}
        }
        if (delay) await new Promise(r => setTimeout(r, delay))
      }
      return handleApi('GET', path)
    },
    write: async (path, body, csrf) => handleApi('POST', path, body, csrf),
  }
  window.__c08Http = rawHttp
  const locale = opts.locale || 'zh-CN'
  const routePort = createHashRoutePort({
    getHash: () => window.location.hash,
    setHash: h => { window.location.hash = h },
    addEventListener: (t, fn) => window.addEventListener(t, fn),
    removeEventListener: (t, fn) => window.removeEventListener(t, fn),
  })
  const shell = createShell({http: rawHttp, routePort})
  window.__shellC08 = shell
  const registry = registerPages(rawHttp, React, locale)
  if (window.__rootC08) window.__rootC08.unmount()
  window.__rootC08 = createRoot(document.getElementById('root'))
  window.__rootC08.render(React.createElement(App, {shell, locale, registry}))
  shell.start()
}
`
    writeFileSync(entry, entryCode, 'utf8')
    const require = createRequire(join(web, 'package.json'))
    require('esbuild').buildSync({
      entryPoints: [entry], outfile: bundle, bundle: true, write: true, format: 'iife', platform: 'browser',
      jsx: 'automatic', logLevel: 'silent', absWorkingDir: web, nodePaths: [join(web, 'node_modules')],
    })
    const out = runPython([join(here, 'browser.py'), '--mode', 'shell', '--bundle', bundle])
    assert.match(out, /C08 shell browser matrix PASS/)
    return out
  } finally {
    rmSync(tmp, {recursive: true, force: true})
  }
})

async function launchRealHost({directory, webDir, mode, workspacePath, githubTransport}) {
  const port = Number(await freePort())
  const origin = 'http://127.0.0.1:' + port
  let db
  if (mode === 'init') {
    const created = createNew({directory, namespace: 'tally', migrations: withCutover(CUTOVER)})
    assert.equal(created.kind, 'opened')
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
  const server = serveWeb(host, webDir)
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  let stopped = false
  const stop = async () => {
    if (stopped) return
    stopped = true
    try { await new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }) } catch {}
    try { db.close() } catch {}
  }
  return {origin, port, host, server, db, stop}
}

function seedAttempt(db, {accountId, projectId, versionId, taskId, running = false, exitCode = 0, attemptNo = 1}) {
  const startedAt = `2026-12-25T10:0${attemptNo}:00.000Z`
  const endedAt = running ? null : '2026-12-25T10:05:00.000Z'
  const attempt = {
    schemaVersion: 1, attemptId: `att-${projectId}-${taskId}-${attemptNo}`, requestId: `req-${projectId}-${taskId}-${attemptNo}`, attemptNo,
    claim: `clm-${projectId}-${taskId}-${attemptNo}`,
    target: {kind: 'TASK', key: {projectId, versionId, phase: 'implementation', taskId}},
    executor: {mode: 'ci', adapterId: 'local-ci', capabilities: ['unit'], writeSet: ['src/' + taskId + '.ts']},
    profileId: 'prof-c08', profileRevision: 1, policyRevision: 1, inputDigest: hex64('a'), workspace: 'ws-c08',
    startedAt, endedAt, exitCode: running ? null : exitCode, outputs: [],
  }
  db.transact(db.snapshot().revision, tx => {
    tx.run('INSERT INTO attempts(attempt_id,request_id,attempt_no,subject,project_id,version_id,phase,task_id,finished,record,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      [attempt.attemptId, attempt.requestId, attemptNo, accountId, projectId, versionId, 'implementation', taskId, running ? 0 : 1, JSON.stringify(attempt), startedAt])
    return true
  })
}

async function runPythonAsync(args, env = {}, timeout = 260000) {
  return await new Promise((resolve, reject) => {
    const child = spawn('python', ['-E', '-B', ...args], {
      cwd: root, windowsHide: true,
      env: {...process.env, PYTHONIOENCODING: 'utf-8', CHROMIUM_PATH: CHROME, ...env},
    })
    let out = '', err = '', settled = false
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', d => { out = (out + d).slice(-8 * 1024 * 1024); if (process.env.C08_STREAM) process.stdout.write(d) })
    child.stderr.on('data', d => { err = (err + d).slice(-8 * 1024 * 1024); if (process.env.C08_STREAM) process.stderr.write(d) })
    const timer = setTimeout(() => {
      if (settled) return
      try { child.kill('SIGKILL') } catch {}
      if (!settled) { settled = true; reject(new Error('python journey timed out\n' + out + '\n' + err)) }
    }, timeout)
    child.on('error', e => { if (!settled) { settled = true; clearTimeout(timer); reject(e) } })
    child.on('exit', code => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (code === 0) resolve(out)
      else reject(new Error(`python exit=${code}\nstdout:\n${out}\nstderr:\n${err}`))
    })
  })
}

test('P0 real Host + real Chrome + production build: takeover -> external handback -> apply -> restart recovery -> Workbench/Chat next consistency (no route mocking)', {timeout: 300000}, async t => {
  const webDir = mkdtempSync(join(tmpdir(), 'c08-real-web-'))
  const dataDir = tempDir(t, 'c08-real-data-')
  t.after(() => { try { rmSync(webDir, {recursive: true, force: true}) } catch {} })
  const {buildWeb} = await import(pathToFileURL(join(root, 'scripts/v220/package/build.mjs')).href)
  await buildWeb(webDir)

  const localRepo = makeLocalGitRepo(t)
  const fake = seedGitHubFake()
  const ghHttp = await serveGithubHttp(fake)
  t.after(() => ghHttp.close())
  const workspacePath = (repoId, rootRef) => repoId === 'r1' && rootRef === 'ws-main' ? localRepo.dir : null
  const githubTransport = createFetchTransport({baseUrl: ghHttp.origin, authorization: async () => null})

  let app = await launchRealHost({directory: dataDir, webDir, mode: 'init', workspacePath, githubTransport})
  t.after(async () => { await app.stop() })

  // Seed 3 real projects via production HTTP command routes (before browser journey starts).
  const loginR = await fetch(app.origin + '/api/v1/session', {
    method: 'POST', headers: {origin: app.origin, 'content-type': 'application/json'},
    body: JSON.stringify({name: 'owner', password: 'password-123', firstRun: true}),
  })
  assert.equal(loginR.status, 200)
  const accountId = (await loginR.clone().json()).session.accountId
  const cookie = loginR.headers.get('set-cookie').split(';')[0]
  const csrf = (await loginR.json()).session.csrfToken
  const H = {origin: app.origin, cookie, 'x-csrf-token': csrf, 'content-type': 'application/json'}
  const post = async (path, body) => {
    const r = await fetch(app.origin + '/api/v1/' + path, {method: 'POST', headers: H, body: JSON.stringify(body)})
    const j = await r.json()
    assert.ok(r.status === 200 || r.status === 202, path + ' -> ' + r.status + ' ' + JSON.stringify(j))
    return j
  }
  const setup = async (name) => {
    const projectId = (await post('projects', {schemaVersion: 1, action: 'createProject', commandId: randomUUID(), expectedRevision: 0, scope: {kind: 'GLOBAL'}, payload: {name}})).evidenceRefs[0]
    const versionId = (await post(`projects/${projectId}/versions`, {schemaVersion: 1, action: 'createVersion', commandId: randomUUID(), expectedRevision: 0, scope: {kind: 'PROJECT', projectId, versionId: null}, payload: {canonicalVersion: 'v2.2.0'}})).evidenceRefs[0]
    await post(`projects/${projectId}/bindings`, {schemaVersion: 1, action: 'bindProject', commandId: randomUUID(), expectedRevision: 1, scope: {kind: 'PROJECT', projectId, versionId: null}, payload: {repoId: 'r1', rootRef: 'ws-main', executor: 'local-codex', environment: 'local'}})
    return {projectId, versionId}
  }
  const A = await setup('C08 Real Alpha')
  const B = await setup('C08 Real Beta')
  const C = await setup('C08 Real Empty')

  seedAttempt(app.db, {accountId, projectId: A.projectId, versionId: A.versionId, taskId: 'T_A_RUN', running: true})
  seedAttempt(app.db, {accountId, projectId: A.projectId, versionId: A.versionId, taskId: 'T_A_PART', running: false, exitCode: 1, attemptNo: 2})
  seedAttempt(app.db, {accountId, projectId: B.projectId, versionId: B.versionId, taskId: 'T_B_ONLY', running: false, exitCode: 0, attemptNo: 3})

  // Pre-apply project B to revision 1 via real HTTP so project switching has two distinct confirmed scopes.
  const prevB = await post('continuity/preview', {...B, repoId: 'r1', ref: 'main', local: {alias: 'ws-main', read: true}})
  await post('continuity/apply', {...B, repoId: 'r1', ref: 'main', previewId: prevB.previewId, sourceDigest: prevB.sourceDigest, expectedRevision: prevB.expectedRevision, requestId: 'c08-seed-b-apply-1', decisions: prevB.conflicts.map(c => ({sourceId: String(c.sourceId), action: 'EXCLUDE'}))})

  // Control server for real Host restart on a fresh port from the same on-disk SQLite store.
  const ctrlServer = createServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/control/restart') {
      try {
        await app.stop()
        app = await launchRealHost({directory: dataDir, webDir, mode: 'open', workspacePath, githubTransport})
        res.writeHead(200, {'content-type': 'application/json'})
        res.end(JSON.stringify({origin: app.origin, restarted: true}))
      } catch (e) {
        res.writeHead(500, {'content-type': 'application/json'})
        res.end(JSON.stringify({error: String(e?.message ?? e)}))
      }
      return
    }
    res.writeHead(404)
    res.end()
  })
  ctrlServer.listen(0, '127.0.0.1')
  await once(ctrlServer, 'listening')
  const ctrlOrigin = 'http://127.0.0.1:' + ctrlServer.address().port
  t.after(() => new Promise(r => { ctrlServer.close(() => r()); ctrlServer.closeAllConnections?.() }))

  const out = await runPythonAsync([join(here, 'browser.py'), '--mode', 'real'], {
    C08_ORIGIN: app.origin,
    C08_CTRL: ctrlOrigin,
    C08_A: JSON.stringify(A),
    C08_B: JSON.stringify(B),
    C08_C: JSON.stringify(C),
  }, 280000)
  assert.match(out, /C08 P0 real Host real Chrome journey PASS/)
  return out
})
