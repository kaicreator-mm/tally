import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from 'node:fs'
import {join, dirname} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {createRequire} from 'node:module'

import {parseProjectNextResult} from '../../../../../packages/tally-engineering-business/src/continuity/intent.ts'
import {snapshotOf, uninitOf, nextOkOf, nextClarifyOf, scopeOf, taskKeyOf, sha40, hex64} from '../C08/fixtures.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..')
const web = join(root, 'apps', 'tally-web')
const requireFromWeb = createRequire(join(web, 'package.json'))

const loadSchedule = () => import('../../../../../packages/tally-engineering-business/src/continuity/schedule.ts')

let bundled = null
function views() {
  bundled ??= (async () => {
    const {buildSync} = requireFromWeb('esbuild')
    const cacheRoot = join(web, 'node_modules', '.cache')
    mkdirSync(cacheRoot, {recursive: true})
    const dir = mkdtempSync(join(cacheRoot, 'c10-ssr-'))
    process.on('exit', () => { try { rmSync(dir, {recursive: true, force: true}) } catch {} })
    const entry = join(dir, 'entry.tsx')
    writeFileSync(entry, [
      "export {ContinuityResume} from " + JSON.stringify(join(web, 'src/features/v220/continuity/Resume.tsx').replaceAll('\\', '/')) + ";",
    ].join('\n'), 'utf8')
    const outfile = join(dir, 'views.mjs')
    buildSync({
      entryPoints: [entry], outfile, bundle: true, write: true,
      format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'silent',
      external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/server'],
      nodePaths: [join(web, 'node_modules')],
    })
    const reactHref = pathToFileURL(requireFromWeb.resolve('react')).href
    const serverHref = pathToFileURL(requireFromWeb.resolve('react-dom/server')).href
    const [mod, react, server] = await Promise.all([import(pathToFileURL(outfile).href), import(reactHref), import(serverHref)])
    const createElement = react.createElement ?? react.default.createElement
    const renderToStaticMarkup = server.renderToStaticMarkup ?? server.default.renderToStaticMarkup
    return {mod, render: (props) => renderToStaticMarkup(createElement(mod.ContinuityResume, props))}
  })()
  return bundled
}

function ulSlice(html, testId) {
  const marker = `data-testid="${testId}"`
  const at = html.indexOf(marker)
  assert.ok(at >= 0, 'missing list testid ' + testId)
  const start = html.lastIndexOf('<ul', at)
  const end = html.indexOf('</ul>', at)
  assert.ok(start >= 0 && end > start, 'well-formed ul for ' + testId)
  return html.slice(start, end + 5)
}

async function buildSummaryAndNext(lang = 'zh') {
  const {scheduleCoordination, summarizeSchedule, encodeScheduleBasis} = await loadSchedule()
  const scope = scopeOf('P1', 'V1')
  const tk = id => ({projectId: 'P1', versionId: 'V1', phase: 'implementation', taskId: id})
  const now = new Date().toISOString()
  const sched = scheduleCoordination({
    scope, now, lang: lang === 'en' ? 'en' : 'zh', agentConcurrency: 3,
    tasks: [
      {taskKey: tk('T_CPU1'), progress: 'IMPLEMENTED', reconciliation: 'CURRENT', writeSet: ['src/cpu1.ts'], dependsOn: []},
      {taskKey: tk('T_CPU2'), progress: 'IMPLEMENTED', reconciliation: 'CURRENT', writeSet: ['src/cpu2.ts'], dependsOn: []},
      {taskKey: tk('T_GPU'), progress: 'IMPLEMENTED', reconciliation: 'CURRENT', writeSet: ['src/gpu.ts'], requiresGpu: true, dependsOn: []},
      {taskKey: tk('T_LEASED'), progress: 'IMPLEMENTED', reconciliation: 'CURRENT', writeSet: ['src/leased.ts'], dependsOn: []},
      {taskKey: tk('T_HO'), progress: 'IMPLEMENTED', reconciliation: 'CURRENT', writeSet: ['src/ho.ts'], dependsOn: []},
    ],
    resourceStates: [{resource: 'gpu', status: 'busy', observedAt: now, holder: 'gpu-holder-1'}],
    leases: [{claimId: 'cl-web-1', taskKey: tk('T_LEASED'), taskId: 'T_LEASED', state: 'HELD', ownerState: 'alive', expiresAt: new Date(Date.now() + 600000).toISOString(), paths: ['src/leased.ts']}],
    handoffs: [{handoffId: 'ho-web-1', taskKey: tk('T_HO'), state: 'EXPORTED'}],
  })
  const summary = summarizeSchedule(sched)
  const base = nextOkOf({
    scope,
    cards: [
      // Use nextOkOf's standard cards shape via nextCardOf import-free construction below.
      nextOkOf({scope}).cards[0],
      {...nextOkOf({scope}).cards[1], cardId: 'c10-card-free1', taskKey: tk('T_CPU1'), nextSuggestion: {action: 'open-task', label: 'T_CPU1', href: '#/workbench?projectId=P1&versionId=V1', taskKey: tk('T_CPU1')}},
    ],
  })
  const raw = {...base, schedule: summary, basis: [...base.basis, encodeScheduleBasis(summary)]}
  return {summary, raw, base}
}

test('W1 Resume SSR renders parallel/restricted/resource/handoff coordination after parseProjectNextResult and preserves C07 next order', async () => {
  const {render} = await views()
  const {summary, raw} = await buildSummaryAndNext('zh')
  const parsed = parseProjectNextResult(raw)
  assert.equal('schedule' in parsed, false, 'client-style parser strips raw .schedule; basis must carry summary')

  const snap = snapshotOf({
    projectId: 'P1', versionId: 'V1', revision: 2,
    tasks: [
      {taskKey: taskKeyOf('T_CPU1'), progress: 'PARTIAL', reconciliation: 'CURRENT', evidenceIds: []},
    ],
  })
  const html = render({
    scope: {projectId: 'P1', versionId: 'V1', repoId: 'r1', ref: 'main'}, lang: 'zh-CN', autoLoad: false, showActions: false,
    initialState: snap, initialNext: parsed,
  })
  assert.ok(html.includes('data-testid="resume-coordination"'), 'C10 coordination section rendered')
  assert.ok(html.includes('data-testid="resume-agent-concurrency"'), 'agentConcurrency shown')

  const par = ulSlice(html, 'resume-parallel-tasks')
  assert.ok(par.includes('data-task-id="T_CPU1"') && par.includes('data-task-id="T_CPU2"'), par)
  assert.ok(!par.includes('data-task-id="T_GPU"') && !par.includes('data-task-id="T_LEASED"') && !par.includes('data-task-id="T_HO"'), 'restricted tasks not in parallel list: ' + par)

  const res = ulSlice(html, 'resume-restricted-tasks')
  assert.ok(res.includes('data-task-id="T_GPU"') && res.includes('GPU_BUSY'), res)
  assert.ok(res.includes('data-task-id="T_LEASED"') && res.includes('ACTIVE_LEASE'), res)
  assert.ok(res.includes('data-task-id="T_HO"') && res.includes('UNKNOWN_EXECUTION'), res)

  assert.ok(html.includes('data-testid="resume-resource-states"'), 'passive resource states rendered')
  assert.ok(html.includes('data-testid="resume-handoff-recheck"'), 'handoff execution recheck notice rendered')
  assert.ok(html.includes(sha40('b')) || html.includes('resume-baseline'), 'baseline still rendered')

  // C07 next cards & primary next remain exact C07 order untouched.
  assert.match(html, new RegExp('data-testid="resume-primary-next"[^>]*data-card-id="' + parsed.cards[0].cardId + '"|data-card-id="' + parsed.cards[0].cardId + '"[^>]*data-testid="resume-primary-next"'))
  const order = [...html.matchAll(/data-testid="resume-next-card"[^>]*data-card-id="([^"]+)"|data-card-id="([^"]+)"[^>]*data-testid="resume-next-card"/g)].map(m => m[1] ?? m[2])
  assert.deepEqual(order, parsed.cards.map(c => c.cardId))
  assert.ok(summary.parallelTaskIds.length === 2)
})

test('W2 Resume escapes untrusted schedule reason/basis text and never renders raw HTML', async () => {
  const {render} = await views()
  const {summary, raw} = await buildSummaryAndNext('zh')
  const hostile = structuredClone(summary)
  hostile.restricted[0] = {
    ...hostile.restricted[0],
    reasons: ['<img src=x onerror=alert(1)>'],
    basis: ['<script>alert(2)</script>'],
  }
  const parsed = parseProjectNextResult({...raw, schedule: hostile, basis: raw.basis})
  void parsed
  // Bypass parser for React-escaping test (same as C08 XSS test): supply schedule directly.
  const html = render({
    scope: {projectId: 'P1', versionId: 'V1'}, lang: 'zh-CN', autoLoad: false, showActions: false,
    initialNext: {...raw, schedule: hostile},
  })
  assert.equal(html.includes('<img src=x'), false, 'raw img tag not rendered')
  assert.equal(html.includes('<script>alert(2)'), false, 'raw script tag not rendered')
  assert.ok(html.includes('&lt;img src=x'), 'escaped text still visible')
})

test('W3 Resume handles missing schedule summary and uninitialized/clarify without fabricating parallel tasks', async () => {
  const {render} = await views()
  const legacyNext = nextOkOf({scope: scopeOf('P1', 'V1')})
  const html = render({
    scope: {projectId: 'P1', versionId: 'V1'}, lang: 'zh-CN', autoLoad: false, showActions: false,
    initialState: snapshotOf({projectId: 'P1', versionId: 'V1'}), initialNext: legacyNext,
  })
  assert.ok(html.includes('data-testid="resume-coordination"'), 'coordination section present even for legacy next')
  assert.ok(html.includes('data-summary-state="unavailable"'), 'missing summary explicitly marked unavailable')
  assert.equal(html.includes('data-testid="resume-parallel-task"'), false, 'no fabricated parallel tasks without summary facts')

  const uninitHtml = render({
    scope: {projectId: 'P1', versionId: 'V1'}, lang: 'zh-CN', autoLoad: false, showActions: false,
    initialState: uninitOf('P1', 'V1'), initialNext: nextClarifyOf({projectId: 'P1'}),
  })
  assert.ok(uninitHtml.includes('data-testid="resume-clarification"'))
  assert.equal(uninitHtml.includes('data-testid="resume-parallel-task"'), false)
})

test('W4 Resume coordination renders bilingual labels and stale-state indicator', async () => {
  const {render} = await views()
  const enBuilt = await buildSummaryAndNext('en')
  const enHtml = render({
    scope: {projectId: 'P1', versionId: 'V1'}, lang: 'en', autoLoad: false, showActions: false,
    initialNext: {...enBuilt.raw},
  })
  assert.match(enHtml, /Parallel independent tasks/i)
  assert.match(enHtml, /Restricted tasks/i)

  const zhBuilt = await buildSummaryAndNext('zh')
  const zhHtml = render({
    scope: {projectId: 'P1', versionId: 'V1'}, lang: 'zh-CN', autoLoad: false, showActions: false,
    initialNext: {...zhBuilt.raw},
  })
  assert.ok(zhHtml.includes('可并行') && zhHtml.includes('受限'), 'Chinese labels present')

  const staleSummary = {...zhBuilt.summary, staleState: true}
  const staleHtml = render({
    scope: {projectId: 'P1', versionId: 'V1'}, lang: 'zh-CN', autoLoad: false, showActions: false,
    initialNext: {...zhBuilt.raw, schedule: staleSummary},
  })
  assert.ok(staleHtml.includes('data-stale-state="true"') || staleHtml.includes('data-testid="resume-coordination-stale"'), 'stale state visibly flagged')
  assert.ok(hex64('d').length === 64, 'fixture sanity')
})
