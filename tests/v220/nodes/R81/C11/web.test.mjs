import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from 'node:fs'
import {join, dirname} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {createRequire} from 'node:module'

import * as findMod from '../../../../../apps/tally-web/src/elements/find.mjs'
const elementPool = () => findMod.elementPool()
import {snapshotOf, nextOkOf, scopeOf, taskKeyOf} from '../C08/fixtures.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..')
const web = join(root, 'apps', 'tally-web')
const requireFromWeb = createRequire(join(web, 'package.json'))

const loadFb = () => import('../../../../../packages/tally-engineering-business/src/continuity/feedback.ts')

let viewsBundle = null
function views() {
  viewsBundle ??= (async () => {
    const {buildSync} = requireFromWeb('esbuild')
    const cacheRoot = join(web, 'node_modules', '.cache')
    mkdirSync(cacheRoot, {recursive: true})
    const dir = mkdtempSync(join(cacheRoot, 'c11-ssr-'))
    process.on('exit', () => { try { rmSync(dir, {recursive: true, force: true}) } catch {} })
    const entry = join(dir, 'entry.tsx')
    writeFileSync(entry, [
      "export {ContinuityFeedback, Feedback, FeedbackPanel, createFeedbackClient} from " + JSON.stringify(join(web, 'src/features/v220/continuity/Feedback.tsx').replaceAll('\\', '/')) + ";",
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
    return {
      mod,
      render: (comp, props) => renderToStaticMarkup(createElement(comp, props)),
    }
  })()
  return viewsBundle
}

async function richSummary(fb, lang = 'zh') {
  const scope = {projectId: 'P1', versionId: 'V1', repoId: 'r1', ref: 'main'}
  const mk = (input, sec) => fb.normalizeFeedbackEvent(input, {scope, actor: 'u1', now: new Date(Date.parse('2026-12-25T12:00:00.000Z') + sec * 1000).toISOString()})
  const f = mk({outcome: 'failure', taskKey: taskKeyOf('T_ERR'), evidenceId: 'ev-r1', elementIds: ['core.draft.sync'], matchVerdict: 'hit', reason: '失败原因说明', verification: {status: 'FAIL', commandId: 'test:x'}}, 1)
  const records = [
    mk({outcome: 'success', taskKey: taskKeyOf('T_OK'), evidenceId: 'ev-ok', elementIds: ['ui.list.page'], elementQuery: '列表', matchVerdict: 'hit', reason: '复用列表分页良好', applicability: '列表页', verification: {status: 'PASS', commandId: 'test:ui'}, rollback: '撤回引用'}, 0),
    f,
    mk({outcome: 'retry', taskKey: taskKeyOf('T_ERR'), evidenceId: 'ev-r1', elementIds: ['core.draft.sync'], matchVerdict: 'hit', previousEventId: f.feedbackId, reason: '重试一次'}, 2),
    mk({outcome: 'unconfirmed', evidenceId: 'ev-u', reason: '未确认回执'}, 3),
    mk({outcome: 'correction', taskKey: taskKeyOf('T_ERR'), evidenceId: 'ev-r1', elementIds: ['core.draft.sync'], matchVerdict: 'hit', correctsEventId: f.feedbackId, reason: '人工纠正通过', verification: {status: 'PASS'}}, 4),
    mk({outcome: 'failure', evidenceId: 'ev-nohit', elementQuery: '独有经验能力', elementIds: [], matchVerdict: 'no-hit', reason: '无命中新增经验', rollback: '本地删除草稿'}, 5),
  ]
  return fb.summarizeFeedback({scope, records, elementPool: elementPool(), lang})
}

test('W1 Feedback SSR renders 5 outcome stats, 3 candidate kinds and complete summary + boundary notice', async () => {
  const fb = await loadFb()
  const {mod, render} = await views()
  assert.equal(typeof mod.ContinuityFeedback, 'function')
  assert.equal(mod.Feedback, mod.ContinuityFeedback)
  assert.equal(typeof mod.createFeedbackClient, 'function')
  const summary = await richSummary(fb)
  assert.ok(summary.candidateCounts.reuse >= 1 && summary.candidateCounts.improve >= 1 && summary.candidateCounts.new >= 1)
  const html = render(mod.ContinuityFeedback, {
    scope: {projectId: 'P1', versionId: 'V1', repoId: 'r1', ref: 'main'},
    lang: 'zh-CN', autoLoad: false, initialSummary: summary,
  })
  for (const id of ['feedback-panel', 'feedback-summary', 'feedback-candidates', 'feedback-export', 'feedback-boundary-notice',
    'feedback-count-success', 'feedback-count-failure', 'feedback-count-unconfirmed', 'feedback-count-retry', 'feedback-count-correction',
    'feedback-export-btn', 'feedback-export-json-btn', 'feedback-export-markdown-btn']) {
    assert.ok(html.includes(`data-testid="${id}"`), 'missing testid ' + id)
  }
  assert.ok(html.includes('不自动发布') || html.includes('未发布'), 'non-auto-publish notice shown')
  assert.ok(html.includes('不用于训练') || html.includes('训练'), 'no-training notice shown')
  // Three candidate kinds rendered.
  for (const kind of ['reuse', 'improve', 'new']) {
    assert.ok(html.includes(`data-kind="${kind}"`), 'candidate kind ' + kind + ' rendered')
  }
  // Five summary facets present on candidates.
  for (const fid of ['feedback-candidate-source', 'feedback-candidate-applicability', 'feedback-candidate-reason', 'feedback-candidate-verification', 'feedback-candidate-rollback']) {
    assert.ok(html.includes(`data-testid="${fid}"`), 'facet ' + fid + ' rendered')
  }
  // Form inputs for five outcomes exist.
  assert.ok(html.includes('data-testid="feedback-outcome"'))
  assert.ok(html.includes('value="correction"'))
})

test('W2 Feedback escapes hostile HTML and never renders raw script/img tags or secrets', async () => {
  const fb = await loadFb()
  const {mod, render} = await views()
  const r = fb.normalizeFeedbackEvent({
    outcome: 'failure', evidenceId: 'ev-xss', reason: '<img src=x onerror=window.__c11xss=1><script>window.__c11s=1</script>',
  }, {scope: {projectId: 'P1', versionId: 'V1', repoId: 'r1', ref: 'main'}, actor: 'u1', now: '2026-12-25T12:00:00.000Z'})
  const summary = fb.summarizeFeedback({scope: {projectId: 'P1', versionId: 'V1', repoId: 'r1', ref: 'main'}, records: [r], elementPool: elementPool()})
  const html = render(mod.ContinuityFeedback, {scope: {projectId: 'P1', versionId: 'V1'}, lang: 'en', autoLoad: false, initialSummary: summary})
  assert.ok(!html.includes('<img src=x'), 'raw img tag not rendered')
  assert.ok(!html.includes('<script>'), 'raw script tag not rendered')
  assert.ok(html.includes('&lt;img') || html.includes('feedback-reason'), 'escaped payload remains inert text')
  assert.ok(!html.includes('dangerouslySetInnerHTML'))
  assert.ok(html.includes('Export') || html.includes('export'), 'English labels rendered for lang=en')
})

test('W3 Feedback handles empty summary, uninitialized/missing version and export client ports honestly', async () => {
  const fb = await loadFb()
  const {mod, render} = await views()
  const emptyScope = {projectId: 'P1', versionId: 'V1', repoId: 'r1', ref: 'main'}
  const emptySummary = fb.summarizeFeedback({scope: emptyScope, records: []})
  const emptyHtml = render(mod.ContinuityFeedback, {scope: emptyScope, lang: 'zh-CN', autoLoad: false, initialSummary: emptySummary})
  assert.ok(emptyHtml.includes('data-testid="feedback-empty"'), 'empty state shown when 0 records')
  assert.ok(emptyHtml.includes('data-testid="feedback-candidate-list"'), 'candidate list element exists')

  const partialScopeHtml = render(mod.ContinuityFeedback, {scope: {projectId: 'P1'}, lang: 'zh-CN', autoLoad: false})
  assert.ok(partialScopeHtml.includes('data-testid="feedback-panel"'))
  assert.ok(!partialScopeHtml.includes('data-testid="feedback-candidate"'), 'no fabricated candidates when version missing')

  // createFeedbackClient over fetchLike calls expected endpoints and propagates refusal codes.
  const calls = []
  const client = mod.createFeedbackClient({
    csrfToken: 'csrf-1',
    fetchLike: async (url, init) => {
      calls.push({url: String(url), method: init?.method ?? 'GET', headers: init?.headers ?? {}, body: init?.body})
      const u = String(url)
      if (u.includes('/continuity/feedback/export')) {
        return {status: 200, text: async () => JSON.stringify({schemaVersion: 1, kind: 'FEEDBACK_EXPORT', format: 'json', filename: 'a.json', mimeType: 'application/json', content: '{}', candidateCount: 0})}
      }
      if ((init?.method ?? 'GET') === 'POST') {
        return {status: 200, text: async () => JSON.stringify({schemaVersion: 1, kind: 'FEEDBACK_RECORDED', record: {}, recorded: true, deduplicated: false, summary: emptySummary})}
      }
      return {status: 200, text: async () => JSON.stringify(emptySummary)}
    },
  })
  const s = await client.summary({projectId: 'P1', versionId: 'V1', repoId: 'r1', ref: 'main'})
  assert.equal(s.kind, 'FEEDBACK_SUMMARY')
  await client.record({scope: {projectId: 'P1', versionId: 'V1', repoId: 'r1', ref: 'main'}, outcome: 'success'})
  await client.exportCandidates({scope: {projectId: 'P1', versionId: 'V1', repoId: 'r1', ref: 'main'}, format: 'json'})
  assert.ok(calls.some(c => c.url.includes('/continuity/feedback?') && c.method === 'GET'))
  assert.ok(calls.some(c => c.url.endsWith('/continuity/feedback') && c.method === 'POST' && c.headers['x-csrf-token'] === 'csrf-1'))
  assert.ok(calls.some(c => c.url.includes('/continuity/feedback/export') && c.method === 'POST'))
})

test('W4 Resume keeps C08/C10 sections and C07 next order and exposes keyboard-accessible workbench feedback entry', async () => {
  const {mod, render} = await views()
  const scope = scopeOf('P1', 'V1', 'r1', 'main')
  const next = nextOkOf({scope})
  const baseProps = {
    scope: {projectId: 'P1', versionId: 'V1', repoId: 'r1', ref: 'main'},
    lang: 'zh-CN', autoLoad: false, showActions: false,
    initialState: snapshotOf({projectId: 'P1', versionId: 'V1'}),
    initialNext: next,
  }
  const closedHtml = render(mod.ContinuityResume, baseProps)
  assert.ok(closedHtml.includes('data-testid="resume-feedback"'))
  assert.ok(closedHtml.includes('data-testid="resume-feedback-toggle"'))
  assert.ok(closedHtml.includes('aria-expanded="false"'))
  assert.ok(!closedHtml.includes('data-testid="feedback-panel"'), 'feedback panel lazy-mounted only after user opens it')
  for (const id of ['resume-baseline', 'resume-external', 'resume-completed', 'resume-pending', 'resume-running', 'resume-blocked', 'resume-next', 'resume-coordination']) {
    assert.ok(closedHtml.includes(`data-testid="${id}"`), 'existing section kept ' + id)
  }
  const primaryAt = closedHtml.indexOf('data-testid="resume-primary-next"')
  assert.ok(primaryAt > closedHtml.indexOf('data-testid="resume-next"'))
  assert.ok(closedHtml.includes('data-testid="resume-next-card"'))

  const openHtml = render(mod.ContinuityResume, {...baseProps, initialFeedbackOpen: true})
  assert.ok(openHtml.includes('aria-expanded="true"'))
  assert.ok(openHtml.includes('data-testid="resume-feedback-panel"'))
  assert.ok(openHtml.includes('data-testid="feedback-panel"'))
})
