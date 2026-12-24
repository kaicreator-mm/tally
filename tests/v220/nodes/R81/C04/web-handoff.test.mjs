import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readdirSync, existsSync, mkdirSync, rmSync} from 'node:fs'
import {join, resolve, dirname} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {
  handoffUiLang, handoffCopy, unwrapHandoffValue, copyHandoffText,
  buildHandoffContextDownload, buildHandoffJsonDownload, createHttpHandoffPorts,
  handoffRenderOptions,
} from '../../../../../apps/tally-web/src/features/v220/task-detail/handoff.ts'
import {buildHandoffPackage, buildHandoff} from '../../../../../packages/tally-engineering-business/src/continuity/handoff.ts'
import {
  H1, H2, SCOPE, TASK_KEY, PUBLIC_REF,
  baseInput, handoffRequest,
} from './fixtures.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..')
const webDir = join(root, 'apps', 'tally-web')
const require = createRequire(join(webDir, 'package.json'))
const pnpmDir = join(webDir, 'node_modules', '.pnpm')
const esbuildPkg = readdirSync(pnpmDir).map(d => join(pnpmDir, d, 'node_modules', 'esbuild')).find(p => existsSync(join(p, 'package.json')))

let renderSeq = 0
async function renderTsx(entryPath, exportName, props) {
  assert.ok(esbuildPkg, 'esbuild toolchain available')
  const {buildSync} = require(esbuildPkg)
  const React = require('react'), {renderToStaticMarkup} = require('react-dom/server')
  const dir = join(webDir, 'node_modules', '.cache', 'c04-handoff-tests')
  mkdirSync(dir, {recursive: true})
  const outfile = join(dir, exportName + '-' + (++renderSeq) + '.mjs')
  process.on('exit', () => { try { rmSync(outfile, {force: true}) } catch { /* best effort */ } })
  buildSync({
    entryPoints: [entryPath], outfile, bundle: true, format: 'esm', platform: 'node', jsx: 'automatic',
    external: ['react', 'react-dom', 'react-dom/server', 'react/jsx-runtime', 'react/jsx-dev-runtime'], logLevel: 'silent',
  })
  const mod = await import(pathToFileURL(outfile).href)
  return renderToStaticMarkup(React.createElement(mod[exportName], props))
}

const pkgZh = buildHandoffPackage(baseInput())
const pkgStale = buildHandoffPackage(baseInput({currentHeadSha: H2}))

test('pure handoff UI helpers: lang normalization, copy success vs clipboard failure manual fallback', async () => {
  assert.equal(handoffUiLang('zh'), 'zh-CN')
  assert.equal(handoffUiLang('zh-CN'), 'zh-CN')
  assert.equal(handoffUiLang('en'), 'en')
  assert.equal(handoffCopy['zh-CN'].copyExecute, '复制执行')
  assert.equal(handoffCopy['zh-CN'].copyReview, '复制复核')
  assert.equal(handoffCopy['zh-CN'].downloadContext, '下载上下文')
  assert.match(handoffCopy.en.copyExecute, /Copy execute/i)
  assert.match(handoffCopy.en.copyReview, /Copy review/i)
  assert.match(handoffCopy.en.downloadContext, /Download context/i)

  const copied = []
  const ok = await copyHandoffText('PROMPT_TEXT_123', async t => { copied.push(t) })
  assert.equal(ok.ok, true)
  assert.deepEqual(copied, ['PROMPT_TEXT_123'])

  // Clipboard rejected (permission denied / insecure context)
  const denied = await copyHandoffText('PROMPT_TEXT_123', async () => { throw new Error('NotAllowedError') })
  assert.equal(denied.ok, false)
  assert.equal(denied.mode, 'manual')
  assert.equal(denied.text, 'PROMPT_TEXT_123')
  assert.ok(typeof denied.reason === 'string' && denied.reason.length > 0)

  // Unavailable clipboard (explicit undefined writer + navigator without clipboard)
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  try {
    Object.defineProperty(globalThis, 'navigator', {value: {}, configurable: true})
    const unavailable = await copyHandoffText('FALLBACK_BODY')
    assert.equal(unavailable.ok, false)
    assert.equal(unavailable.mode, 'manual')
    assert.equal(unavailable.text, 'FALLBACK_BODY')
  } finally {
    if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav)
    else delete globalThis.navigator
  }
})

test('download files and unwrapHandoffValue handle Handoff, package and HTTP wrapper shapes', () => {
  const md = buildHandoffContextDownload(pkgZh.handoff, pkgZh.renderContext, 'zh-CN')
  assert.equal(md.fileName, `handoff-${pkgZh.handoff.handoffId}.md`)
  assert.match(md.mimeType, /markdown/)
  assert.ok(md.content.includes(pkgZh.handoff.handoffId) && md.content.includes('receipt-v1'))
  assert.ok(md.content.includes(H1))

  const jsonFile = buildHandoffJsonDownload(pkgZh.handoff)
  assert.equal(jsonFile.fileName, `handoff-${pkgZh.handoff.handoffId}.json`)
  assert.deepEqual(JSON.parse(jsonFile.content), pkgZh.handoff)

  assert.deepEqual(unwrapHandoffValue(pkgZh.handoff).handoff, pkgZh.handoff)
  assert.equal(unwrapHandoffValue({handoff: pkgZh.handoff, executePrompt: pkgZh.executePrompt}).handoff?.handoffId, pkgZh.handoff.handoffId)
  assert.equal(unwrapHandoffValue({items: pkgZh.handoff}).handoff?.handoffId, pkgZh.handoff.handoffId)
  assert.equal(unwrapHandoffValue({items: [pkgZh.handoff]}).handoff?.handoffId, pkgZh.handoff.handoffId)
  assert.equal(unwrapHandoffValue({garbage: true}).handoff, null)
  assert.equal(unwrapHandoffValue(null).handoff, null)

  // handoffRenderOptions strips private context but lets UI override language
  const optsEn = handoffRenderOptions(pkgZh, 'en')
  assert.equal(optsEn.lang, 'en')
  assert.equal(optsEn.baselineStatus, 'CURRENT')
})

test('createHttpHandoffPorts posts reference-only L2 request, reads on refresh and surfaces error codes', async () => {
  const calls = []
  const h = buildHandoff(baseInput())
  const fetchLike = async (url, init) => {
    calls.push({url, init})
    if (init?.method === 'POST') {
      return {status: 200, text: async () => JSON.stringify({handoff: h, executePrompt: 'EXP'})}
    }
    if (url.includes('handoffId=missing')) {
      return {status: 404, text: async () => JSON.stringify({error: {code: 'NOT_FOUND', traceId: 't', retryable: false, actions: []}})}
    }
    if (url.includes('handoffId=forbidden')) {
      return {status: 403, text: async () => JSON.stringify({error: {code: 'FORBIDDEN', traceId: 't', retryable: false, actions: []}})}
    }
    return {status: 200, text: async () => JSON.stringify(h)}
  }
  const ports = createHttpHandoffPorts({fetchLike, baseUrl: '/api/v1', csrfToken: 'csrf-web-1'})
  const created = await ports.create({
    scope: SCOPE, taskKey: TASK_KEY, revision: 5, requestId: 'req-web-1', mode: 'execute', lang: 'zh-CN',
  })
  const post = calls[0]
  assert.equal(post.url, '/api/v1/continuity/handoff')
  assert.equal(post.init.method, 'POST')
  assert.equal(post.init.credentials, 'same-origin')
  assert.equal(post.init.headers['x-csrf-token'], 'csrf-web-1')
  const body = JSON.parse(post.init.body)
  assert.equal(body.requestId, 'req-web-1')
  assert.equal(body.taskKey.taskId, 'C04')
  assert.equal(body.goal, undefined)
  assert.equal(body.baseSha, undefined)
  assert.equal(body.writeSet, undefined)
  assert.equal(unwrapHandoffValue(created).handoff?.handoffId, h.handoffId)

  const readBack = await ports.read({handoffId: h.handoffId})
  assert.equal(unwrapHandoffValue(readBack).handoff?.handoffId, h.handoffId)
  assert.equal(calls[1].init.method, 'GET')
  assert.ok(calls[1].url.startsWith('/api/v1/continuity/handoff?'))

  assert.equal(await ports.read({handoffId: 'missing'}), null, '404 on read returns null (no handoff yet) not an exception')
  await assert.rejects(ports.read({handoffId: 'forbidden'}), /FORBIDDEN/)
  assert.equal(handoffRequest().taskKey.taskId, 'C04')
})

test('createHttpHandoffPorts also adapts shell Http client (read/write with failure unions)', async () => {
  const h = buildHandoff(baseInput())
  const httpCalls = []
  const http = {
    read: async path => {
      httpCalls.push(['read', path])
      return {ok: true, value: h}
    },
    write: async (path, body, csrf) => {
      httpCalls.push(['write', path, body, csrf])
      return {ok: true, value: {items: h}}
    },
  }
  const ports = createHttpHandoffPorts({http, csrfToken: 'tok-9'})
  const c = await ports.create({scope: SCOPE, taskKey: TASK_KEY, revision: 1, requestId: 'r-1', mode: 'review', lang: 'en'})
  assert.equal(unwrapHandoffValue(c).handoff?.handoffId, h.handoffId)
  assert.deepEqual(httpCalls[0][0], 'write')
  assert.equal(httpCalls[0][1], '/continuity/handoff', 'Http client already carries /api/v1 base path')
  assert.equal(httpCalls[0][3], 'tok-9')

  const r = await ports.read({scope: SCOPE, taskKey: TASK_KEY})
  assert.equal(unwrapHandoffValue(r).handoff?.handoffId, h.handoffId)
  assert.deepEqual(httpCalls[1][0], 'read')
  assert.ok(httpCalls[1][1].startsWith('/continuity/handoff?'))
})

test('Handoff.tsx renders Chinese, English, stale warning, delivery notice, escaping and no raw HTML', {timeout: 30000}, async () => {
  const entry = join(webDir, 'src/features/v220/continuity/Handoff.tsx')
  const ports = {create: async () => pkgZh, read: async () => null}
  const htmlZh = await renderTsx(entry, 'ContinuityHandoff', {
    scope: SCOPE, taskKey: TASK_KEY, lang: 'zh-CN', initialPackage: pkgZh, ports, autoLoad: false,
  })
  assert.match(htmlZh, /复制执行/)
  assert.match(htmlZh, /复制复核/)
  assert.match(htmlZh, /下载上下文/)
  assert.ok(htmlZh.includes(pkgZh.handoff.handoffId))
  assert.ok(htmlZh.includes(`data-handoff-id="${pkgZh.handoff.handoffId}"`))
  assert.ok(htmlZh.includes('不代表已发送'))
  assert.match(htmlZh, /HandoffSample|公开验收报告/)

  const htmlEn = await renderTsx(entry, 'Handoff', {
    scope: SCOPE, taskKey: TASK_KEY, lang: 'en', initialPackage: pkgStale, ports, autoLoad: false,
  })
  assert.match(htmlEn, /Copy execute/i)
  assert.match(htmlEn, /Copy review/i)
  assert.match(htmlEn, /Download context/i)
  assert.match(htmlEn, /Stale baseline/i)
  assert.match(htmlEn, /role="alert"/)
  assert.match(htmlEn, /does not mean/i)

  // XSS strings inside goal/sourceRefs labels never become raw HTML
  const xssPkg = buildHandoffPackage(baseInput({
    task: {...baseInput().task, goal: 'goal <script>window.__xss=1</script>'},
    sourceRefs: [{...PUBLIC_REF, label: '<img src=x onerror=alert(1)>'}],
  }))
  const htmlXss = await renderTsx(entry, 'ContinuityHandoff', {
    scope: SCOPE, taskKey: TASK_KEY, lang: 'zh-CN', initialPackage: xssPkg, ports, autoLoad: false,
  })
  assert.equal(htmlXss.includes('<script>window.__xss=1</script>'), false)
  assert.equal(htmlXss.includes('<img src=x onerror=alert(1)>'), false)
  assert.ok(htmlXss.includes('&lt;script&gt;'))
})

test('task-detail TaskPage integrates Handoff section alongside original attempt UI (with and without injected props)', {timeout: 30000}, async () => {
  const entry = join(webDir, 'src/features/v220/task-detail/TaskPage.tsx')
  const attempts = [
    {status: 'EXITED', attemptId: 'run-2', attemptNo: 2, startedAt: '2026-12-21T03:00:00.000Z', endedAt: '2026-12-21T03:30:00.000Z', exitCode: 0, adapter: 'codex'},
    {status: 'FAILED', attemptId: 'run-1', attemptNo: 1, startedAt: '2026-12-21T01:00:00.000Z', endedAt: '2026-12-21T01:30:00.000Z', exitCode: 1, adapter: 'claude'},
  ]
  const load = async () => ({next: null, rows: []})
  const baseProps = {
    target: TASK_KEY, status: 'FAILED', attempts, lang: 'zh', chat: () => {}, edit: () => {}, load, open: async () => ({}),
  }
  const htmlInjected = await renderTsx(entry, 'TaskPage', {
    ...baseProps,
    handoff: {scope: SCOPE, initialPackage: pkgStale, ports: {create: async () => pkgStale}, autoLoad: false},
  })
  assert.match(htmlInjected, /执行尝试 2 · 当前 · run-2 · EXITED/)
  assert.match(htmlInjected, /执行尝试 1 · 历史 · run-1 · FAILED/)
  assert.match(htmlInjected, /continuity-handoff/)
  assert.match(htmlInjected, /复制执行/)
  assert.match(htmlInjected, /复制复核/)
  assert.match(htmlInjected, /下载上下文/)
  assert.match(htmlInjected, /基线已过期/)

  const htmlDefault = await renderTsx(entry, 'TaskPage', baseProps)
  assert.match(htmlDefault, /continuity-handoff/, 'TaskPage renders handoff entry even without extra props')
  assert.match(htmlDefault, /role="tablist"/)
  assert.doesNotMatch(htmlDefault, /完成标准/)

  const htmlEn = await renderTsx(entry, 'TaskPage', {...baseProps, lang: 'en', handoff: {scope: SCOPE, initialHandoff: pkgZh.handoff}})
  assert.match(htmlEn, /Copy execute/i)
  assert.match(htmlEn, /Download context/i)
})
