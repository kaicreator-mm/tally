import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync} from 'node:fs'
import {join, dirname} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {createRequire} from 'node:module'
import {snapshotOf, uninitOf, nextOkOf, nextClarifyOf, scopeOf, taskKeyOf, sha40, hex64} from './fixtures.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..')
const web = join(root, 'apps', 'tally-web')
const requireFromWeb = createRequire(join(web, 'package.json'))

let bundled = null
function views() {
  bundled ??= (async () => {
    const {buildSync} = requireFromWeb('esbuild')
    const cacheRoot = join(web, 'node_modules', '.cache')
    mkdirSync(cacheRoot, {recursive: true})
    const dir = mkdtempSync(join(cacheRoot, 'c08-ssr-'))
    process.on('exit', () => { try { rmSync(dir, {recursive: true, force: true}) } catch {} })
    const entry = join(dir, 'entry.tsx')
    writeFileSync(entry, [
      "export {ContinuityResume} from " + JSON.stringify(join(web, 'src/features/v220/continuity/Resume.tsx').replaceAll('\\', '/')) + ";",
      "export {Workbench} from " + JSON.stringify(join(web, 'src/features/v220/workbench/Workbench.tsx').replaceAll('\\', '/')) + ";",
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
    return {mod, render: (name, props) => renderToStaticMarkup(createElement(mod[name], props))}
  })()
  return bundled
}

function sectionHtml(html, testId) {
  const marker = 'data-testid="' + testId + '"'
  const at = html.indexOf(marker)
  assert.ok(at >= 0, 'missing testid ' + testId + ' in rendered output')
  // Find enclosing section start before testId and its matching close (best effort for assertions).
  const start = html.lastIndexOf('<section', at)
  const end = html.indexOf('</section>', at)
  return html.slice(start >= 0 ? start : at, end >= 0 ? end + 10 : undefined)
}

test('Resume SSR renders all seven first-screen sections from real-shaped Snapshot and C07 next order', async () => {
  const {render} = await views()
  const snap = snapshotOf({
    projectId: 'P1', versionId: 'V1', revision: 4, previousRevision: 3,
    tasks: [
      {taskKey: taskKeyOf('T_OK'), progress: 'VERIFIED', reconciliation: 'CURRENT', evidenceIds: ['ev-1']},
      {taskKey: taskKeyOf('T_PART'), progress: 'PARTIAL', reconciliation: 'INCOMPLETE', evidenceIds: ['ev-2']},
      {taskKey: taskKeyOf('T_CONF'), progress: 'UNKNOWN', reconciliation: 'CONFLICT', evidenceIds: []},
    ],
    leaseRefs: ['lease-9'],
    activeHandoffs: [{
      schemaVersion: 1, handoffId: 'ho-1', scope: scopeOf('P1', 'V1'), taskKey: taskKeyOf('T_PART'),
      baseSha: sha40('a'), planDigest: hex64('d'), goal: 'Inspect partial implementation', writeSet: ['src/a.ts'], acceptance: ['verify:unit'],
      sourceRefs: [], previousAttempts: [], gaps: [], returnFormat: 'receipt-v1',
    }],
  })
  const next = nextOkOf({scope: scopeOf('P1', 'V1')})
  const tasks = [
    {key: taskKeyOf('T_RUN'), status: 'RUNNING', startedAt: '2026-12-25T08:00:00.000Z', completedAt: null, attempts: 1},
  ]
  const html = render('ContinuityResume', {
    scope: {projectId: 'P1', versionId: 'V1', repoId: 'r1', ref: 'main'},
    lang: 'zh-CN', autoLoad: false, showActions: false,
    initialState: snap, initialNext: next, initialTasks: tasks,
  })
  assert.match(html, /data-testid="continuity-resume"/)
  assert.match(html, /data-project-id="P1"/)
  assert.match(html, /data-version-id="V1"/)
  for (const id of ['resume-baseline', 'resume-external', 'resume-completed', 'resume-pending', 'resume-running', 'resume-blocked', 'resume-next']) {
    assert.ok(html.includes('data-testid="' + id + '"'), 'missing section ' + id)
  }
  assert.ok(html.includes(sha40('b')), 'baseline shows headSha')
  assert.ok(sectionHtml(html, 'resume-completed').includes('T_OK'))
  assert.ok(!sectionHtml(html, 'resume-completed').includes('T_PART'), 'PARTIAL task is not verified complete')
  assert.ok(sectionHtml(html, 'resume-pending').includes('T_PART'))
  assert.ok(sectionHtml(html, 'resume-running').includes('T_RUN'))
  assert.ok(!sectionHtml(html, 'resume-running').includes('T_OK'))
  assert.match(html, new RegExp('data-testid="resume-primary-next"[^>]*data-card-id="' + next.cards[0].cardId + '"|data-card-id="' + next.cards[0].cardId + '"[^>]*data-testid="resume-primary-next"'))
  const order = [...html.matchAll(/data-testid="resume-next-card"[^>]*data-card-id="([^"]+)"|data-card-id="([^"]+)"[^>]*data-testid="resume-next-card"/g)].map(m => m[1] ?? m[2])
  assert.deepEqual(order, next.cards.map(c => c.cardId), 'SSR next cards follow exact C07 card order')
  for (const id of ['resume-refresh', 'resume-clear-filters', 'resume-restore', 'resume-preview-open']) {
    assert.ok(html.includes('data-testid="' + id + '"'), 'missing control ' + id)
  }
  assert.ok(html.includes('#/implementation?projectId=P1'), 'task links reuse R8 taskHref format')
})

test('Resume SSR escapes untrusted task and suggestion text and never renders raw HTML', async () => {
  const {render} = await views()
  const baseCard = nextOkOf({scope: scopeOf('P1', 'V1')}).cards[0]
  const next = nextOkOf({scope: scopeOf('P1', 'V1')})
  next.cards[0] = {...baseCard, title: '<img src=x onerror=alert(1)>', summary: '<script>bad()</script>', href: '#/workbench?projectId=P1'}
  const html = render('ContinuityResume', {
    scope: {projectId: 'P1', versionId: 'V1'}, lang: 'en', autoLoad: false, showActions: false,
    initialNext: next,
  })
  assert.ok(!html.includes('<img src=x'), 'raw img tag must be escaped')
  assert.ok(!html.includes('<script>bad()'), 'raw script must be escaped')
  assert.ok(html.includes('&lt;img'), 'escaped text remains visible')
})

test('Resume SSR handles UNINITIALIZED and clarification states honestly', async () => {
  const {render} = await views()
  const html = render('ContinuityResume', {
    scope: {projectId: 'P1', versionId: 'V1'}, lang: 'zh-CN', autoLoad: false, showActions: false,
    initialState: uninitOf('P1', 'V1'),
    initialNext: nextClarifyOf({projectId: 'P1'}),
  })
  assert.ok(html.includes('CONTINUITY_UNINITIALIZED'))
  assert.ok(html.includes('data-testid="resume-clarification"'))
  assert.ok(html.includes('data-option-id="version:V2"'))
  assert.ok(html.includes('data-version-id="V2"'))
})

test('Workbench keeps original SSR byte shape without continuity and renders Resume when continuity given', async () => {
  const {render} = await views()
  const catalog = [{projectId: 'P', name: 'P', versions: [{versionId: 'v1', canonicalVersion: '2.2.0'}]}]
  const props = {
    subject: 'reader', projects: catalog,
    http: {read: async () => { throw Error('not needed on the server') }},
    timeZone: 'Asia/Yangon', locale: 'zh-CN',
  }
  globalThis.history = {state: null}
  const plain = render('Workbench', props)
  assert.equal((plain.match(/<label>/g) ?? []).length, 6)
  assert.equal((plain.match(/<button/g) ?? []).length, 2)

  const withCont = render('Workbench', {
    ...props,
    continuity: {
      scope: {projectId: 'P', versionId: 'v1'},
      autoLoad: false, showActions: false,
      initialState: snapshotOf({projectId: 'P', versionId: 'v1'}),
      initialNext: nextOkOf({scope: scopeOf('P', 'v1')}),
    },
  })
  assert.ok(withCont.includes('data-testid="continuity-resume"'))
  assert.ok(withCont.includes('task-board'), 'R8 task board still rendered alongside continuity')
  assert.ok(withCont.includes('resume-baseline') && withCont.includes('resume-next'))
})

test('shell.css provides C08 layout, dark-token and narrow-viewport rules without touching R8 task-filters contract', async () => {
  const css = readFileSync(join(web, 'src/shell/views/shell.css'), 'utf8')
  assert.match(css, /\.c08-resume/)
  assert.match(css, /\.c08-resume[^{]*\{[^}]*var\(--t-/)
  assert.match(css, /@media \(max-width: (?:[3-9]\d{2})px\)[\s\S]*\.c08-/)
  assert.match(css, /\.w01-main \.task-filters \{[^}]*flex-wrap: nowrap;/)
})
