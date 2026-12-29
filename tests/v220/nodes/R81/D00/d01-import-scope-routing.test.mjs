// R8.1 D00 pre-fix RED tests for acceptance delta D01 (issue comment 8062871937).
// Pure-Node / SSR-style hook harness over real Import.tsx, projects/import.ts, registry.ts, Resume.tsx,
// client.ts, route-port.ts and real createShell controller. No browser, no network, no model, no dispatch.
//
// The main journey drives the REAL import page from '#/project-import' (input onChange -> preview button ->
// confirm button -> registry done -> location.hash -> shell navigation -> task link onClick -> task chat
// button -> Resume DAG button). It NEVER hand-writes a branch deep link to fake normal import.
// Separate small unit checks explicitly isolate downstream seams (registry task/chat URL parsing) and
// component props so each defect is independently locatable. Default main and cancel stay as PASS controls.
import test from 'node:test'
import assert from 'node:assert/strict'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'

import {buildD01Bundle, createRunner, findAll, textOf} from './d01-harness.mjs'
import {createWorld, TARGET_REF, TARGET_REPO, MAIN_HEAD, BRANCH_HEAD} from './d01-world.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..')
const webDir = join(root, 'apps', 'tally-web')

let bundlePromise = null
function getMod() {
  if (!bundlePromise) bundlePromise = buildD01Bundle(webDir).then(b => b.importBundle())
  return bundlePromise
}

const pureProjects = [
  {projectId: 'p1', name: 'Atlas', repository: '', binding: null, versions: [{versionId: 'v1', name: 'v2.2.0'}, {versionId: 'v2', name: 'v2.3.0'}]},
  {projectId: 'p2', name: 'Beta', repository: 'org/beta', binding: {repoId: 'repo-b', rootRef: 'ws-b'}, versions: [{versionId: 'v9', name: 'v1.0.0'}]},
]

const previewFor = input => ({
  scope: {projectId: input.projectId, versionId: input.versionId, repoId: input.repoId, ref: input.ref},
  bindingState: 'BOUND',
  inventory: {docs: [], buildEntries: [], testEntries: [], ads: {present: false, version: null, gaps: ['ADS_NOT_PRESENT']}, gaps: ['ADS_NOT_PRESENT']},
  candidates: [],
})

const findBtn = (tree, label) => findAll(tree, el => el.type === 'button' && textOf(el.props?.children).includes(label))[0]
const findByTestId = (tree, id) => findAll(tree, el => el.props?.['data-testid'] === id)[0]
const findInput = (tree, name) => findAll(tree, el => el.type === 'input' && el.props?.name === name)[0]

function scopeFromDoneArgs(args) {
  const [a, b, c] = args
  if (a && typeof a === 'object') return {projectId: a.projectId, versionId: a.versionId, repoId: a.repoId, ref: a.ref}
  if (c && typeof c === 'object') return {projectId: a, versionId: b, repoId: c.repoId, ref: c.ref}
  return {projectId: a, versionId: b, repoId: typeof c === 'string' ? c : undefined, ref: undefined}
}

async function mountStandaloneImport(mod, runner, {initialSelection, initialPreview, ports} = {}) {
  const props = {
    projects: pureProjects, lang: 'zh-CN',
    ...(initialSelection ? {initialSelection} : {}),
    ...(initialPreview !== undefined ? {initialPreview} : {}),
    ports,
  }
  const r = runner.mount(mod.ContinuityImport, props)
  await r.settle()
  return r
}

// Mount ContinuityResume with exact given props and optionally click its real refresh button to load now.
async function mountResumeAndLoad(mod, runner, props, {clickRefresh = true} = {}) {
  const r = runner.mount(mod.ContinuityResume, props)
  await r.settle()
  if (clickRefresh) {
    const refresh = findByTestId(r.tree, 'resume-refresh')
    if (refresh) refresh.props.onClick()
    await r.settle()
  }
  return r
}

function taskTableLinks(tree) {
  const out = []
  for (const el of findAll(tree, e => typeof e.type === 'function' && Array.isArray(e.props?.rows) && Array.isArray(e.props?.columns) && typeof e.props?.rowKey === 'function')) {
    const taskCol = el.props.columns.find(c => c.key === 'task')
    for (const row of el.props.rows) {
      out.push({href: el.props.rowKey(row), anchor: taskCol ? taskCol.cell(row) : null, row})
    }
  }
  return out
}

function dagLinks(tree) {
  const out = []
  const canvases = findAll(tree, e => typeof e.type === 'function' && Array.isArray(e.props?.rows) && typeof e.props?.item === 'function')
  for (const dc of canvases) {
    for (const row of dc.props.rows) {
      for (const n of row) {
        for (const a of findAll(dc.props.item(n), x => x.type === 'a')) out.push(a.props.href)
      }
    }
  }
  if (!canvases.length) {
    for (const a of findAll(tree, x => x.type === 'a')) if (String(a.props.href).includes('taskId=')) out.push(a.props.href)
  }
  return out
}

// --- PASS controls (baseline green; must stay green after fix) --------------------------------

test('D01 CONTROL pure import flow: confirmImport keeps repoId, slash ref and rootRef in selection', async () => {
  const mod = await getMod()
  let s = mod.initialImportState(pureProjects, {projectId: 'p1', versionId: 'v1'})
  s = mod.selectImportVersion(s, pureProjects, 'v2')
  s = mod.updateImportSelection(s, {repoId: TARGET_REPO, ref: TARGET_REF, rootRef: 'ws-main'})
  const ports = {preview: async i => previewFor(i), bind: async i => ({projectId: i.projectId, repository: 'org/repo'})}
  s = await mod.previewImport(s, pureProjects, ports)
  s = await mod.confirmImport(s, pureProjects, ports)
  assert.equal(s.stage, 'done')
  assert.equal(s.selection.projectId, 'p1')
  assert.equal(s.selection.versionId, 'v2')
  assert.equal(s.selection.repoId, TARGET_REPO)
  assert.equal(s.selection.ref, TARGET_REF)
  assert.equal(s.selection.rootRef, 'ws-main')
})

test('D01 CONTROL ContinuityImport cancel: never calls bind/done, enters cancelled state', async t => {
  const mod = await getMod()
  let binds = 0, dones = 0, cancels = 0
  const r = await mountStandaloneImport(mod, createRunner(mod.reactShim), {
    initialSelection: {projectId: 'p1', versionId: 'v1', repoId: TARGET_REPO, ref: TARGET_REF, rootRef: 'ws-main'},
    ports: {
      preview: async i => previewFor(i),
      bind: async i => { binds++; return {projectId: i.projectId} },
      done: () => { dones++ },
      cancel: () => { cancels++ },
    },
  })
  t.after(() => r.unmount())
  findBtn(r.tree, '取消').props.onClick()
  await r.settle()
  assert.equal(binds, 0)
  assert.equal(dones, 0)
  assert.equal(cancels, 1)
  assert.match(textOf(r.tree), /已取消|Cancelled/)
})

// (runner created per mount via createRunner(mod.reactShim))

test('D01 CONTROL client scope: non-main next/state forward repoId+ref while default main next keeps C08 parity', async t => {
  const mod = await getMod()
  const bodies = [], urls = []
  const fetchLike = async (url, init) => {
    urls.push({url, init})
    if (url.endsWith('/continuity/next')) {
      const b = JSON.parse(init.body)
      bodies.push(b)
      const sc = b.scope || {}
      const {nextOkOf, scopeOf} = await import('../C08/fixtures.mjs')
      return {status: 200, text: async () => JSON.stringify(nextOkOf({scope: scopeOf(sc.projectId || 'p1', sc.versionId || 'v1', sc.repoId || 'unbound', sc.ref || 'main')}))}
    }
    if (url.includes('/continuity/state')) {
      const u = new URL(url, 'http://local')
      const {snapshotOf} = await import('../C08/fixtures.mjs')
      return {status: 200, text: async () => JSON.stringify(snapshotOf({projectId: u.searchParams.get('projectId'), versionId: u.searchParams.get('versionId')}))}
    }
    return {status: 200, text: async () => JSON.stringify({session: {csrfToken: 'c'}})}
  }
  const client = mod.createContinuityClient({fetchLike, csrfToken: 'c'})
  await client.next({scope: {projectId: 'p1', versionId: 'v1', repoId: TARGET_REPO, ref: TARGET_REF}, intent: {kind: 'continue_next'}})
  assert.equal(bodies[0].scope.ref, TARGET_REF)
  assert.equal(bodies[0].scope.repoId, TARGET_REPO)
  await client.next({scope: {projectId: 'p1', versionId: 'v1', repoId: TARGET_REPO, ref: 'main'}, intent: {kind: 'continue_next'}})
  assert.equal('ref' in bodies[1].scope, false, 'main next keeps C12/C08 cardId parity (no ref)')
  await client.state({projectId: 'p1', versionId: 'v1', repoId: TARGET_REPO, ref: TARGET_REF})
  const stateUrl = urls.find(u => u.url.includes('/continuity/state')).url
  assert.equal(new URL(stateUrl, 'http://local').searchParams.get('ref'), TARGET_REF)
  assert.equal(new URL(stateUrl, 'http://local').searchParams.get('repoId'), TARGET_REPO)
})

test('D01 CONTROL Resume given explicit non-main scope queries state/next and ProjectActions in that scope', async t => {
  const mod = await getMod()
  const w = createWorld(mod)
  t.after(() => w.cleanup())
  w.clearCalls()
  const r = await mountResumeAndLoad(mod, w.runner, {
    scope: {projectId: 'p1', versionId: 'v1', repoId: TARGET_REPO, ref: TARGET_REF},
    http: w.http, csrfToken: 'csrf-1', subject: 'user-1', autoLoad: true, lang: 'zh',
  })
  t.after(() => r.unmount())
  const stateCalls = w.calls.filter(c => c.path === '/continuity/state')
  const nextCalls = w.calls.filter(c => c.path === '/continuity/next')
  assert.ok(stateCalls.length >= 1)
  assert.equal(stateCalls.at(-1).query.ref, TARGET_REF)
  assert.equal(stateCalls.at(-1).query.repoId, TARGET_REPO)
  assert.ok(nextCalls.length >= 1)
  assert.equal(nextCalls.at(-1).body.scope.ref, TARGET_REF)
  assert.equal(nextCalls.at(-1).body.scope.repoId, TARGET_REPO)
  assert.ok(textOf(r.tree).includes(BRANCH_HEAD), 'branch anchor headSha rendered')
  const pa = findAll(r.tree, el => typeof el.type === 'function' && el.props?.scope && 'candidateVersions' in el.props)[0]
  assert.ok(pa, 'ProjectActions rendered')
  assert.equal(pa.props.scope.ref, TARGET_REF)
  assert.equal(pa.props.scope.repoId, TARGET_REPO)
})

// --- RED pure / component boundary tests -------------------------------------------------------

test('D01 RED pure project switch: selectImportProject must not carry previous project branch ref unchecked into new project', async () => {
  const mod = await getMod()
  let s = mod.initialImportState(pureProjects, {projectId: 'p1', versionId: 'v1', repoId: TARGET_REPO, ref: TARGET_REF})
  s = mod.selectImportProject(s, pureProjects, 'p2')
  assert.equal(s.selection.projectId, 'p2')
  assert.equal(s.selection.repoId, 'repo-b', 'repoId revalidated to new project binding')
  assert.notEqual(s.selection.ref, TARGET_REF, 'previous project branch ref must not silently carry into another project (import.ts selectImportProject)')
})

test('D01 RED ContinuityImport done: confirmed selection repoId and slash ref are lost at done callback boundary', async t => {
  const mod = await getMod()
  const doneCalls = []
  let binds = 0
  const r = await mountStandaloneImport(mod, createRunner(mod.reactShim), {
    initialSelection: {projectId: 'p1', versionId: 'v1'},
    ports: {
      preview: async i => previewFor(i),
      bind: async i => { binds++; return {projectId: i.projectId} },
      done: (...args) => { doneCalls.push(args) },
    },
  })
  t.after(() => r.unmount())
  findInput(r.tree, 'repoId').props.onChange({target: {value: TARGET_REPO}})
  r.sync()
  findInput(r.tree, 'ref').props.onChange({target: {value: TARGET_REF}})
  r.sync()
  findInput(r.tree, 'rootRef').props.onChange({target: {value: 'ws-main'}})
  await r.settle()
  findBtn(r.tree, '预览盘点').props.onClick()
  await r.waitFor(tree => textOf(tree).includes('盘点预览结果'), 3000, 'preview panel')
  findBtn(r.tree, '确认导入').props.onClick()
  await r.waitFor(() => doneCalls.length === 1, 3000, 'done called once')
  const extracted = scopeFromDoneArgs(doneCalls[0])
  assert.equal(binds, 1, 'confirm bound once')
  assert.equal(extracted.projectId, 'p1')
  assert.equal(extracted.versionId, 'v1')
  assert.equal(extracted.repoId, TARGET_REPO, 'done lost repoId: raw args=' + JSON.stringify(doneCalls[0]))
  assert.equal(extracted.ref, TARGET_REF, 'done lost ref: raw args=' + JSON.stringify(doneCalls[0]))
})

test('D01 RED shell navigation: navigate({page:workbench}) from branch URL must keep repoId/ref in hash', async t => {
  const mod = await getMod()
  const startHash = '#/workbench?projectId=p1&versionId=v1&repoId=' + TARGET_REPO + '&ref=' + encodeURIComponent(TARGET_REF)
  const w = createWorld(mod, {initialHash: startHash})
  t.after(() => w.cleanup())
  await w.startAndWaitReady()
  assert.equal(mod.parseContinuityHashScope(w.env.location.hash).ref, TARGET_REF, 'precondition: branch scope initially on URL')
  w.shell.navigate({page: 'projects'})
  await w.env.flushHash()
  w.shell.navigate({page: 'workbench'})
  await w.env.flushHash()
  assert.deepEqual(mod.parseContinuityHashScope(w.env.location.hash), {repoId: TARGET_REPO, ref: TARGET_REF},
    'shell navigation stripped repoId/ref from hash: actual=' + w.env.location.hash)
})

test('D01 RED registry import initialSelection: URL repoId is dropped while ref is read (isolated URL-init seam)', async t => {
  const mod = await getMod()
  const w = createWorld(mod, {initialHash: '#/project-import?projectId=p1&versionId=v1&repoId=' + TARGET_REPO + '&ref=' + encodeURIComponent(TARGET_REF)})
  t.after(() => w.cleanup())
  await w.startAndWaitReady()
  const page = await w.mountPage('project-import')
  const resolved = await page.resolved()
  const impEl = findAll(resolved, el => el.type === mod.ContinuityImport)[0]
  assert.ok(impEl)
  assert.equal(impEl.props.initialSelection?.repoId, TARGET_REPO, 'initialSelection dropped repoId: ' + JSON.stringify(impEl.props.initialSelection))
  assert.equal(impEl.props.initialSelection?.ref, TARGET_REF)
})

async function followResume(w,mod,tree) {
  const link=findAll(tree,el=>el.type==='a' && el.props.href?.startsWith('#/project-resume?'))[0]
  assert.ok(link,'project continuity link')
  const previous=w.env.location.hash
  w.env.location.hash=link.props.href
  await w.env.flushHash()
  const page=await w.mountPage('project-resume')
  const target=findAll(await page.resolved(),el=>el.type===mod.ContinuityResume)[0]
  w.env.location.hash=previous
  await w.env.flushHash()
  return target
}

test('D01 RED registry task entry: task detail ContinuityResume scope hardcodes ref main and omits repoId (isolated URL seam)', async t => {
  const mod = await getMod()
  const w = createWorld(mod, {initialHash: '#/project-import'})
  t.after(() => w.cleanup())
  await w.startAndWaitReady()
  // Establish selection first via real URL navigation, then put repoId/ref params on task URL and verify URL kept them.
  w.env.location.hash = '#/implementation?projectId=p1&versionId=v1&taskId=T_BRANCH'
  await w.env.flushHash()
  w.env.location.hash = '#/implementation?projectId=p1&versionId=v1&taskId=T_BRANCH&repoId=' + TARGET_REPO + '&ref=' + encodeURIComponent(TARGET_REF)
  await w.env.flushHash()
  assert.equal(mod.parseContinuityHashScope(w.env.location.hash).ref, TARGET_REF, 'precondition: URL itself carries branch ref')
  const taskPage = await w.mountPage('implementation')
  const resolved = await taskPage.resolved()
  const resumeEl = await followResume(w,mod,resolved)
  assert.ok(resumeEl, 'task detail renders ContinuityResume')
  assert.equal(resumeEl.props.scope?.ref, TARGET_REF, 'task entry hardcoded main ref: scope=' + JSON.stringify(resumeEl.props.scope))
  assert.equal(resumeEl.props.scope?.repoId, TARGET_REPO)
})

test('D01 RED registry Chat entry: Chat ContinuityResume scope drops branch repoId/ref and falls back to main (isolated URL seam)', async t => {
  const mod = await getMod()
  const w = createWorld(mod, {initialHash: '#/project-import'})
  t.after(() => w.cleanup())
  await w.startAndWaitReady()
  w.env.location.hash = '#/implementation?projectId=p1&versionId=v1&taskId=T_BRANCH&repoId=' + TARGET_REPO + '&ref=' + encodeURIComponent(TARGET_REF)
  await w.env.flushHash()
  const taskPage = await w.mountPage('implementation')
  await taskPage.resolved()
  // Click real task chat button inside the task article (via TaskPage-like flow button rendered by Screen).
  const tree0 = await taskPage.resolved()
  const chatBtn = findAll(tree0, el => el.type === 'button' && /任务会话|Task chat/.test(textOf(el.props?.children)))[0]
  assert.ok(chatBtn, 'task chat button rendered: ' + JSON.stringify(findAll(tree0, el => el.type === 'button').map(b => textOf(b.props.children))))
  chatBtn.props.onClick()
  await new Promise(r => setTimeout(r, 30))
  await taskPage.screenRunner.settle()
  const chatTree = await taskPage.resolved()
  const chatResume = await followResume(w,mod,chatTree)
  assert.ok(chatResume, 'Chat renders ContinuityResume')
  assert.equal(chatResume.props.scope?.ref ?? 'main', TARGET_REF, 'Chat Resume scope ref missing/defaulted to main: ' + JSON.stringify(chatResume.props.scope))
  assert.equal(chatResume.props.scope?.repoId, TARGET_REPO)
})

test('D01 RED registry onScopeChange: switching project on branch-scoped URL must not write stale repoId/ref onto new project', async t => {
  const mod = await getMod()
  const w = createWorld(mod, {initialHash: '#/project-resume?projectId=p1&versionId=v1&repoId=' + TARGET_REPO + '&ref=' + encodeURIComponent(TARGET_REF)})
  t.after(() => w.cleanup())
  await w.startAndWaitReady()
  const page = await w.mountPage('project-resume')
  const resolved = await page.resolved()
  const resumeEl = findAll(resolved, el => el.type === mod.ContinuityResume)[0]
  assert.ok(resumeEl && typeof resumeEl.props.onScopeChange === 'function')
  resumeEl.props.onScopeChange('p2', 'v9')
  await w.env.flushHash()
  const route = mod.parseLocation(w.env.location.hash)
  const scope = mod.parseContinuityHashScope(w.env.location.hash)
  assert.equal(route.projectId, 'p2')
  assert.ok(!(scope.repoId === TARGET_REPO || scope.ref === TARGET_REF),
    'stale p1 repoId/ref leaked onto switched project p2 URL: hash=' + w.env.location.hash + ' scope=' + JSON.stringify(scope))
})

test('D01 RED Resume task links: task table hrefs from branch scope drop repoId/ref', async t => {
  const mod = await getMod()
  const w = createWorld(mod)
  t.after(() => w.cleanup())
  const r = await mountResumeAndLoad(mod, w.runner, {
    scope: {projectId: 'p1', versionId: 'v1', repoId: TARGET_REPO, ref: TARGET_REF},
    http: w.http, csrfToken: 'csrf-1', subject: 'user-1', autoLoad: true, lang: 'zh',
  })
  t.after(() => r.unmount())
  const links = taskTableLinks(r.tree).map(x => x.href)
  assert.ok(links.length > 0, 'expected task links rendered')
  for (const href of links) {
    assert.deepEqual(mod.parseContinuityHashScope(href), {repoId: TARGET_REPO, ref: TARGET_REF}, 'task link dropped repoId/ref: ' + href)
  }
})

test('D01 RED Resume DAG read: /stage request omits branch repoId/ref even with explicit branch scope prop', async t => {
  const mod = await getMod()
  const w = createWorld(mod)
  t.after(() => w.cleanup())
  const r = await mountResumeAndLoad(mod, w.runner, {
    scope: {projectId: 'p1', versionId: 'v1', repoId: TARGET_REPO, ref: TARGET_REF},
    http: w.http, csrfToken: 'csrf-1', subject: 'user-1', autoLoad: true, lang: 'zh',
  })
  t.after(() => r.unmount())
  findByTestId(r.tree, 'resume-view-dag').props.onClick()
  await r.settle()
  const stageCalls = w.calls.filter(c => c.path === '/stage')
  assert.ok(stageCalls.length >= 1, 'stage endpoint queried when opening DAG')
  const last = stageCalls.at(-1)
  assert.equal(last.query.ref, TARGET_REF, '/stage query missing branch ref: ' + last.url)
  assert.equal(last.query.repoId, TARGET_REPO, '/stage query missing repoId: ' + last.url)
})

test('D01 RED Resume DAG node links: rendered DAG links drop repoId/ref', async t => {
  const mod = await getMod()
  const w = createWorld(mod)
  t.after(() => w.cleanup())
  const r = await mountResumeAndLoad(mod, w.runner, {
    scope: {projectId: 'p1', versionId: 'v1', repoId: TARGET_REPO, ref: TARGET_REF},
    http: w.http, csrfToken: 'csrf-1', subject: 'user-1', autoLoad: true, lang: 'zh',
  })
  t.after(() => r.unmount())
  findByTestId(r.tree, 'resume-view-dag').props.onClick()
  await r.settle()
  const links = dagLinks(r.tree)
  assert.ok(links.length > 0, 'expected DAG node links rendered')
  for (const href of links) {
    assert.deepEqual(mod.parseContinuityHashScope(href), {repoId: TARGET_REPO, ref: TARGET_REF}, 'DAG link dropped repoId/ref: ' + href)
  }
})

test('D01 RED Resume project switch: switching to another project queries it with previous project repoId/ref', async t => {
  const mod = await getMod()
  const w = createWorld(mod)
  t.after(() => w.cleanup())
  const resumeProjects = [
    {projectId: 'p1', name: 'Atlas', binding: {repoId: TARGET_REPO}, versions: [{versionId: 'v1', name: 'v1'}, {versionId: 'v2', name: 'v2'}]},
    {projectId: 'p2', name: 'Beta', binding: {repoId: 'repo-b'}, versions: [{versionId: 'v9', name: 'v9'}]},
  ]
  const r = await mountResumeAndLoad(mod, w.runner, {
    scope: {projectId: 'p1', versionId: 'v1', repoId: TARGET_REPO, ref: TARGET_REF},
    projects: resumeProjects,
    http: w.http, csrfToken: 'csrf-1', subject: 'user-1', autoLoad: true, lang: 'zh',
  })
  t.after(() => r.unmount())
  findByTestId(r.tree, 'resume-project-select').props.onChange({target: {value: 'p2'}})
  await r.settle()
  const p2StateCalls = w.calls.filter(c => c.path === '/continuity/state' && c.query.projectId === 'p2')
  assert.ok(p2StateCalls.length >= 1, 'expected state query for switched project p2')
  const last = p2StateCalls.at(-1)
  assert.ok(last.query.ref !== TARGET_REF && last.query.repoId !== TARGET_REPO,
    'switched project p2 queried with previous project p1 repoId/ref: ' + last.url)
})

// --- Main end-to-end registry import journey (no hand-filled deep links) -----------------------

test('D01 RED end-to-end import journey (real page confirm, no hand-typed deep links): repoId/ref and branch anchor survive to URL/projects/workbench/task/Chat/DAG', async t => {
  const mod = await getMod()
  const w = createWorld(mod, {initialHash: '#/project-import'})
  t.after(() => w.cleanup())
  await w.startAndWaitReady()

  const impPage = await w.mountPage('project-import')
  const impResolved = await impPage.resolved()
  const importEl = findAll(impResolved, el => el.type === mod.ContinuityImport)[0]
  assert.ok(importEl, 'project-import route renders ContinuityImport')

  const doneArgsList = []
  const origDone = importEl.props.ports.done
  const runner = w.runner
  const importRunner = runner.mount(mod.ContinuityImport, {
    ...importEl.props,
    ports: {...importEl.props.ports, done: (...args) => { doneArgsList.push(args); return origDone?.(...args) }},
  })
  t.after(() => importRunner.unmount())
  await importRunner.settle()

  // User selects repo + slash branch + approved root alias on the import form.
  findInput(importRunner.tree, 'repoId').props.onChange({target: {value: TARGET_REPO}})
  importRunner.sync()
  findInput(importRunner.tree, 'ref').props.onChange({target: {value: TARGET_REF}})
  importRunner.sync()
  findInput(importRunner.tree, 'rootRef').props.onChange({target: {value: 'ws-main'}})
  await importRunner.settle()
  findBtn(importRunner.tree, '预览盘点').props.onClick()
  await importRunner.waitFor(tree => textOf(tree).includes('盘点预览结果'), 3000, 'inventory preview')
  findBtn(importRunner.tree, '确认导入').props.onClick()
  await importRunner.waitFor(() => doneArgsList.length === 1, 3000, 'done fired after confirm')
  await importRunner.settle()
  await w.env.flushHash()

  const inventoryPost = w.calls.find(c => c.path === '/continuity/inventory' && c.method === 'POST')
  const bindingPosts = w.allWrites.filter(x => /\/bindings$/.test(x.path))
  const doneArgs = doneArgsList[0]
  const hashAfterImport = w.env.location.hash

  // Follow ONLY real emitted hashes / real rendered link clicks / real shell navigation / real button clicks.
  // 1) Projects Continue page at real hashAfterImport.
  const projectsPage = await w.mountPage('project-resume')
  const projectsResolved = await projectsPage.resolved()
  const projectsResumeEl = findAll(projectsResolved, el => el.type === mod.ContinuityResume)[0]
  w.clearCalls()
  const projectsResumeRunner = await mountResumeAndLoad(mod, runner, projectsResumeEl.props, {clickRefresh: true})
  t.after(() => projectsResumeRunner.unmount())
  const projectsStateUrls = w.calls.filter(c => c.path === '/continuity/state').map(c => c.url)
  const projectsRendered = textOf(projectsResumeRunner.tree)

  // Click the first rendered task link in Projects Resume via its real onClick (registry onOpenTarget).
  const firstTask = taskTableLinks(projectsResumeRunner.tree)[0]
  const clickedTaskHref = firstTask?.href ?? ''
  if (firstTask?.anchor?.props?.onClick) {
    firstTask.anchor.props.onClick({preventDefault() {}})
  } else if (projectsResumeEl.props.onOpenTarget) {
    projectsResumeEl.props.onOpenTarget(clickedTaskHref)
  }
  await w.env.flushHash()
  const hashAfterTaskClick = w.env.location.hash

  // Task detail page rendered after real task link click.
  const taskPage = await w.mountPage('implementation')
  const taskResolved = await taskPage.resolved()
  const taskResumeEl = await followResume(w,mod,taskResolved)
  let taskStateUrls = [], taskRendered = '', taskResumeProps = taskResumeEl?.props ?? {}
  let chatResumeEl = null, chatStateUrls = [], chatRendered = ''
  if (taskResumeEl) {
    w.clearCalls()
    const tr = await mountResumeAndLoad(mod, runner, taskResumeEl.props, {clickRefresh: true})
    taskStateUrls = w.calls.filter(c => c.path === '/continuity/state').map(c => c.url)
    taskRendered = textOf(tr.tree)
    tr.unmount()

    // Real task chat button click on task page -> Chat view.
    const taskTreeBeforeChat = await taskPage.resolved()
    const chatBtn = findAll(taskTreeBeforeChat, el => el.type === 'button' && /任务会话|Task chat/.test(textOf(el.props?.children)))[0]
    if (chatBtn) {
      chatBtn.props.onClick()
      await new Promise(r => setTimeout(r, 30))
      await taskPage.screenRunner.settle()
      const chatResolved = await taskPage.resolved()
      chatResumeEl = await followResume(w,mod,chatResolved) ?? null
      if (chatResumeEl) {
        w.clearCalls()
        const cr = await mountResumeAndLoad(mod, runner, chatResumeEl.props, {clickRefresh: true})
        chatStateUrls = w.calls.filter(c => c.path === '/continuity/state').map(c => c.url)
        chatRendered = textOf(cr.tree)
        cr.unmount()
      }
    }
  }

  // Workbench reached via real Shell navigation from the post-import location.
  w.shell.navigate({page: 'workbench'})
  await w.env.flushHash()
  const hashAfterWbNav = w.env.location.hash
  const wbPage = await w.mountPage('workbench')
  const wbResolved = await wbPage.resolved()
  const wbEl = findAll(wbResolved, el => el.type === mod.Workbench)[0]
  assert.ok(wbEl)
  assert.equal(wbEl.props.continuity,undefined)
  w.env.location.hash=hashAfterImport
  await w.env.flushHash()
  const wbScope = projectsResumeEl.props.scope
  w.clearCalls()
  const wbResumeRunner = await mountResumeAndLoad(mod, runner, projectsResumeEl.props, {clickRefresh: true})
  t.after(() => wbResumeRunner.unmount())
  const wbStateUrls = w.calls.filter(c => c.path === '/continuity/state').map(c => c.url)
  const wbRendered = textOf(wbResumeRunner.tree)

  // Open DAG on dedicated Resume via real DAG button.
  findByTestId(wbResumeRunner.tree, 'resume-view-dag')?.props.onClick()
  await wbResumeRunner.settle()
  const wbStageUrls = w.calls.filter(c => c.path === '/stage').map(c => c.url)
  const wbDagLinks = dagLinks(wbResumeRunner.tree)

  const checkAnchorScope = (label, scopeProps, stateUrls, rendered) => {
    const effRef = scopeProps?.ref ?? 'main'
    const effRepo = scopeProps?.repoId
    assert.equal(effRef, TARGET_REF, label + ' effective ref=' + effRef + ' (expected ' + TARGET_REF + '), scope=' + JSON.stringify(scopeProps) + ' stateUrls=' + JSON.stringify(stateUrls))
    assert.equal(effRepo, TARGET_REPO, label + ' effective repoId=' + String(effRepo) + ' scope=' + JSON.stringify(scopeProps))
    assert.ok(stateUrls.some(u => new URL(u, 'http://local').searchParams.get('ref') === TARGET_REF),
      label + ' no state GET queried branch ref: ' + JSON.stringify(stateUrls))
    assert.ok(rendered.includes(BRANCH_HEAD) && !rendered.includes(MAIN_HEAD),
      label + ' rendered anchor is main (' + MAIN_HEAD.slice(0, 8) + ') instead of branch (' + BRANCH_HEAD.slice(0, 8) + ')')
  }

  await t.test('precondition: real import form previewed and confirmed selected slash branch and repo', () => {
    assert.ok(inventoryPost, 'inventory preview HTTP called')
    assert.equal(inventoryPost.body.ref, TARGET_REF)
    assert.equal(inventoryPost.body.repoId, TARGET_REPO)
    assert.equal(bindingPosts.length, 1, 'one binding write on confirm')
    assert.equal(bindingPosts[0].body.payload.repoId, TARGET_REPO)
    assert.match(textOf(importRunner.tree), /导入完成|Import complete/)
  })

  await t.test('Import done passes repoId and ref from confirmed selection', () => {
    const s = scopeFromDoneArgs(doneArgs)
    t.diagnostic('doneArgs=' + JSON.stringify(doneArgs))
    assert.equal(s.repoId, TARGET_REPO, 'done args missing repoId')
    assert.equal(s.ref, TARGET_REF, 'done args missing ref')
  })

  await t.test('URL after import confirmation carries repoId and ref', () => {
    t.diagnostic('hashAfterImport=' + hashAfterImport)
    assert.deepEqual(mod.parseContinuityHashScope(hashAfterImport), {repoId: TARGET_REPO, ref: TARGET_REF})
  })

  await t.test('Projects Continue Resume requests branch scope and renders branch anchor', () => {
    t.diagnostic(JSON.stringify({scope: projectsResumeEl.props.scope, projectsStateUrls, hasBranchHead: projectsRendered.includes(BRANCH_HEAD)}))
    checkAnchorScope('projects Resume', projectsResumeEl.props.scope ?? {}, projectsStateUrls, projectsRendered)
  })

  await t.test('Workbench navigation keeps branch scope in URL and Resume renders branch anchor', () => {
    t.diagnostic(JSON.stringify({hashAfterWbNav, wbScope, wbStateUrls}))
    assert.deepEqual(mod.parseContinuityHashScope(hashAfterWbNav), {repoId: TARGET_REPO, ref: TARGET_REF}, 'workbench URL lost scope')
    checkAnchorScope('workbench Resume', wbScope, wbStateUrls, wbRendered)
  })

  await t.test('Task link and task detail ContinuityResume keep branch scope (not main) and branch anchor', () => {
    t.diagnostic(JSON.stringify({clickedTaskHref, hashAfterTaskClick, taskScope: taskResumeProps.scope, taskStateUrls}))
    assert.deepEqual(mod.parseContinuityHashScope(clickedTaskHref), {repoId: TARGET_REPO, ref: TARGET_REF}, 'task href dropped branch scope')
    assert.ok(taskResumeEl)
    checkAnchorScope('task Resume', taskResumeProps.scope ?? {}, taskStateUrls, taskRendered)
  })

  await t.test('Chat ContinuityResume (opened via real task chat button) keeps branch scope and branch anchor', () => {
    t.diagnostic(JSON.stringify({chatScope: chatResumeEl?.props.scope, chatStateUrls}))
    assert.ok(chatResumeEl, 'Chat ContinuityResume rendered')
    checkAnchorScope('chat Resume', chatResumeEl.props.scope ?? {}, chatStateUrls, chatRendered)
  })

  await t.test('DAG context on Resume queries stage and links nodes within branch scope', () => {
    t.diagnostic(JSON.stringify({wbStageUrls, wbDagLinks}))
    assert.ok(wbStageUrls.length > 0, 'DAG queried /stage')
    for (const u of wbStageUrls) {
      assert.equal(new URL(u, 'http://local').searchParams.get('ref'), TARGET_REF, 'DAG /stage lost ref: ' + u)
    }
    assert.ok(wbDagLinks.length > 0)
    for (const href of wbDagLinks) assert.deepEqual(mod.parseContinuityHashScope(href), {repoId: TARGET_REPO, ref: TARGET_REF}, 'DAG link lost scope: ' + href)
  })

  // Safety guardrail: journey never dispatched/applied anything.
  assert.ok(!w.allWrites.some(x => x.path.includes('/dispatch') || x.path.includes('/continuity/apply') || x.path.includes('/claims')))
})

// --- Journey-level PASS controls: default main and cancel -------------------------------------

test('D01 CONTROL journey default main: confirming default main import lands on projects and resolves main scope', async t => {
  const mod = await getMod()
  const w = createWorld(mod, {initialHash: '#/project-import'})
  t.after(() => w.cleanup())
  await w.startAndWaitReady()
  const impPage = await w.mountPage('project-import')
  const impEl = findAll(await impPage.resolved(), el => el.type === mod.ContinuityImport)[0]
  const ir = w.runner.mount(mod.ContinuityImport, impEl.props)
  t.after(() => ir.unmount())
  await ir.settle()
  // Keep default ref (main), supply approved rootRef and preview/confirm through real buttons.
  const refVal = findInput(ir.tree, 'ref').props.value
  assert.equal(refVal, 'main', 'import default ref stays main')
  // Unbound project requires explicit repoId; ref is left at default 'main'.
  findInput(ir.tree, 'repoId').props.onChange({target: {value: TARGET_REPO}})
  ir.sync()
  findInput(ir.tree, 'rootRef').props.onChange({target: {value: 'ws-main'}})
  await ir.settle()
  findBtn(ir.tree, '预览盘点').props.onClick()
  await ir.waitFor(tree => textOf(tree).includes('盘点预览结果'), 3000, 'main preview')
  findBtn(ir.tree, '确认导入').props.onClick()
  await ir.waitFor(() => w.env.location.hash.startsWith('#/project-resume'), 3000, 'navigated to projects after main confirm')
  await w.env.flushHash()
  assert.equal(mod.parseLocation(w.env.location.hash).page, 'project-resume')
  assert.equal(mod.parseContinuityHashScope(w.env.location.hash).ref ?? 'main', 'main')
  const pp = await w.mountPage('project-resume')
  const resumeEl = findAll(await pp.resolved(), el => el.type === mod.ContinuityResume)[0]
  assert.equal(resumeEl.props.scope?.ref ?? 'main', 'main')
})

test('D01 CONTROL journey cancel: cancelling branch import via real button creates no binding and stays on import URL', async t => {
  const mod = await getMod()
  const w = createWorld(mod, {initialHash: '#/project-import'})
  t.after(() => w.cleanup())
  await w.startAndWaitReady()
  const beforeHash = w.env.location.hash
  const impPage = await w.mountPage('project-import')
  const impEl = findAll(await impPage.resolved(), el => el.type === mod.ContinuityImport)[0]
  const ir = w.runner.mount(mod.ContinuityImport, impEl.props)
  t.after(() => ir.unmount())
  await ir.settle()
  findInput(ir.tree, 'repoId').props.onChange({target: {value: TARGET_REPO}})
  ir.sync()
  findInput(ir.tree, 'ref').props.onChange({target: {value: TARGET_REF}})
  await ir.settle()
  findBtn(ir.tree, '预览盘点').props.onClick()
  await ir.waitFor(tree => tree && textOf(tree).includes('盘点预览结果'), 3000, 'preview before cancel')
  w.clearCalls()
  findBtn(ir.tree, '取消').props.onClick()
  await ir.settle()
  await w.env.flushHash()
  assert.equal(w.env.location.hash, beforeHash, 'cancel must not navigate away from import URL')
  assert.ok(!w.allWrites.some(x => /\/bindings$/.test(x.path)), 'cancel wrote zero bindings')
  assert.ok(!w.calls.some(x => x.path === '/continuity/apply'), 'cancel applied nothing')
  assert.match(textOf(ir.tree), /已取消|Cancelled/)
})
