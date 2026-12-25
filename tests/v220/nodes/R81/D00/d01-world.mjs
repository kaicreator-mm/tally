// Fake Host HTTP + real shell controller / route-port / registry world for D01 D00 tests.
// Host semantics modeled explicitly: main snapshot and branch snapshot have different anchors/tasks,
// and non-main scope requests echo exact ref/repoId in next responses so client scope checks can run.
import {snapshotOf, nextOkOf} from '../C08/fixtures.mjs'
import {createRunner, resolveResources, installBrowserEnv} from './d01-harness.mjs'

export const TARGET_REF = 'task/tally-i779-r8-web-element-adoption'
export const TARGET_REPO = 'repo-r8-web'
export const MAIN_HEAD = '1'.repeat(40)
export const BRANCH_HEAD = '2'.repeat(40)

const readWrap = (scope, data) => ({
  data, scope, revision: 5, observedAt: '2026-12-25T09:00:00.000Z',
  completeness: {status: 'complete'}, allowedActions: [],
})

export function createWorld(mod, {initialHash = '#/project-import'} = {}) {
  const env = installBrowserEnv(initialHash)
  const runner = createRunner(mod.reactShim)

  const PROJECTS = [
    {projectId: 'p1', name: 'Atlas', revision: 1, access: 'write', binding: null},
    {projectId: 'p2', name: 'Beta', revision: 1, access: 'write', binding: {repoId: 'repo-b', rootRef: 'ws-b'}},
    {projectId: 'p3', name: 'Gamma', revision: 1, access: 'write', binding: {repoId: 'repo-c', rootRef: 'ws-c'}},
  ]
  const versionsOf = pid => pid === 'p1'
    ? [{versionId: 'v1', canonicalVersion: 'v2.2.0', revision: 1}, {versionId: 'v2', canonicalVersion: 'v2.3.0', revision: 1}]
    : pid === 'p2'
      ? [{versionId: 'v9', canonicalVersion: 'v1.0.0', revision: 1}]
      : [{versionId: 'v10', canonicalVersion: 'v0.9.0', revision: 1}]

  const calls = []
  const threadsById = new Map()
  const allWrites = []

  function snapshotFor(pid, vid, ref) {
    const branch = ref !== 'main'
    return snapshotOf({
      projectId: pid, versionId: vid, revision: branch ? 7 : 3, previousRevision: branch ? 6 : 2,
      headSha: branch ? BRANCH_HEAD : MAIN_HEAD,
      tasks: [
        {taskKey: {projectId: pid, versionId: vid, phase: 'implementation', taskId: branch ? 'T_BRANCH' : 'T_MAIN'}, progress: 'PARTIAL', reconciliation: 'CURRENT', evidenceIds: [branch ? 'ev-branch' : 'ev-main']},
      ],
      suggestions: [{action: 'open-task', label: 'Inspect task', href: '#/implementation?projectId=' + pid + '&versionId=' + vid + '&taskId=' + (branch ? 'T_BRANCH' : 'T_MAIN')}],
    })
  }

  const http = {
    read: async path => {
      const u = new URL(path, 'http://local')
      const p = u.pathname, q = u.searchParams
      calls.push({method: 'GET', path: p, url: path, query: Object.fromEntries(u.searchParams.entries())})
      if (p === '/session') return {ok: true, value: {session: {sessionId: 's1', accountId: 'user-1', name: 'alice', roles: ['owner'], csrfToken: 'csrf-1', expiresAt: '2099-01-01T00:00:00Z'}}}
      if (p === '/account/preferences') return {ok: true, value: {language: null, background: 'light', agentConcurrency: 3}}
      if (p === '/projects') return {ok: true, value: readWrap({kind: 'VISIBLE_SET'}, PROJECTS.map(x => ({...x})))}
      const vm = p.match(/^\/projects\/([^/]+)\/versions$/)
      if (vm) {
        const pid = decodeURIComponent(vm[1])
        return {ok: true, value: readWrap({kind: 'PROJECT', projectId: pid, versionId: null}, versionsOf(pid))}
      }
      if (p === '/project-detail') return {ok: true, value: {items: [{version: q.get('projectId') === 'p1' ? 'v1' : 'x', content: 'goal'}]}}
      if (p === '/continuity/state') {
        return {ok: true, value: snapshotFor(q.get('projectId'), q.get('versionId'), q.get('ref') || 'main')}
      }
      if (p === '/tasks') {
        const pid = q.get('projectId'), vid = q.get('versionId')
        return {ok: true, value: readWrap({kind: 'PROJECT', projectId: pid, versionId: vid}, [])}
      }
      const td = p.match(/^\/tasks\/([^/]+)$/)
      if (td) {
        const taskId = decodeURIComponent(td[1])
        return {ok: true, value: {status: 'PLANNED', key: {projectId: q.get('projectId'), versionId: q.get('versionId'), phase: q.get('phase'), taskId}, goal: 'goal for ' + taskId, revision: 1}}
      }
      if (p === '/stage') {
        const pid = q.get('projectId'), vid = q.get('versionId'), ph = q.get('phase')
        return {ok: true, value: {graph: {projectId: pid, versionId: vid, phase: ph, revision: 1, nodes: [
          {key: {projectId: pid, versionId: vid, phase: ph, taskId: 'T_BRANCH'}, goal: 'Branch task', dependsOn: []},
        ]}, status: {}, gaps: []}}
      }
      if (p === '/thread-index') return {ok: true, value: {items: [], after: null}}
      if (p.startsWith('/threads/')) {
        const id = decodeURIComponent(p.split('/')[2])
        const found = threadsById.get(id)
        return {ok: true, value: found ? {...found, messages: [], fields: [], rounds: []} : {id, kind: 'DAG', subject: 'user-1', projectId: 'p1', versionId: 'v1', phase: 'implementation', taskId: '', last: 0, checkpoint: 0, updated: 100, revision: 1, targetRevision: 1, messages: [], fields: [], rounds: []}}
      }
      return {ok: false, failure: {kind: 'http', status: 404, code: 'NOT_FOUND', traceId: 'tr404', retryable: false, actions: []}}
    },
    write: async (path, body, csrf, method) => {
      const u = new URL(path, 'http://local')
      const p = u.pathname
      calls.push({method: method || 'POST', path: p, url: path, body: body !== undefined ? JSON.parse(JSON.stringify(body)) : undefined})
      if (body !== undefined || (method ?? 'POST') !== 'GET') allWrites.push({path: p, body})
      if (p === '/continuity/inventory') {
        return {ok: true, value: {
          scope: {projectId: body.projectId, versionId: body.versionId, repoId: body.repoId, ref: body.ref},
          bindingState: 'BOUND',
          inventory: {
            docs: [{path: 'README.md'}], buildEntries: [], testEntries: [],
            ads: {present: false, version: null, gaps: ['ADS_NOT_PRESENT']}, gaps: ['ADS_NOT_PRESENT'],
          },
          candidates: [{candidateId: 'cand-1', title: 'Candidate one', sourcePath: 'tasks/a.md'}],
        }}
      }
      if (p === '/continuity/next') {
        const sc = body.scope || {}
        const pid = sc.projectId || body.projectId || 'p1', vid = sc.versionId || body.versionId || 'v1'
        return {ok: true, value: nextOkOf({scope: {projectId: pid, versionId: vid, repoId: sc.repoId || 'unbound', ref: sc.ref || 'main'}})}
      }
      if (/^\/projects\/[^/]+\/bindings$/.test(p)) {
        const pid = decodeURIComponent(p.split('/')[2])
        const row = PROJECTS.find(x => x.projectId === pid)
        if (row) { row.binding = {repoId: body.payload.repoId, rootRef: body.payload.rootRef}; row.revision++ }
        return {ok: true, value: {evidenceRefs: ['ev-bind-' + row?.revision]}}
      }
      if (p === '/projects') {
        return {ok: true, value: {evidenceRefs: ['new-id-' + (PROJECTS.length + 1)]}}
      }
      if (p === '/threads') {
        const t = body || {}
        const key = t.key || {}
        const created = {
          id: 'th-' + (threadsById.size + 1), kind: t.kind || 'DAG', subject: 'user-1',
          projectId: t.projectId || key.projectId, versionId: t.versionId || key.versionId,
          phase: t.phase || key.phase, taskId: t.taskId || key.taskId || '',
          last: 0, checkpoint: 0, updated: 100, revision: 1, targetRevision: 1,
        }
        threadsById.set(created.id, created)
        return {ok: true, value: created}
      }
      if (/^\/threads\/[^/]+\/messages$/.test(p)) {
        const id = decodeURIComponent(p.split('/')[2])
        const prev = threadsById.get(id)
        const next = {...prev, last: (prev?.last ?? 0) + 1, revision: (prev?.revision ?? 1) + 1, updated: (prev?.updated ?? 100) + 1}
        threadsById.set(id, next)
        return {ok: true, value: next}
      }
      return {ok: true, value: {ok: true}}
    },
  }

  const routePort = mod.createHashRoutePort(env.hashSource)
  const shell = mod.createShell({http, routePort})

  async function startAndWaitReady() {
    shell.start()
    for (let i = 0; i < 100; i++) {
      const s = shell.getState()
      if (s.session.phase === 'signed-in' && s.catalog.phase === 'ready') {
        await env.flushHash()
        return
      }
      await new Promise(r => setTimeout(r, 5))
    }
    throw new Error('shell did not become ready: ' + JSON.stringify({session: shell.getState().session.phase, catalog: shell.getState().catalog.phase}))
  }

  const registry = mod.registerPages(http, mod.reactShim, 'zh-CN')
  const openPages = []
  async function mountPage(page) {
    const rootRunner = runner.mount(registry[page], {shell})
    await rootRunner.settle()
    const screenEl = rootRunner.tree
    const screenRunner = runner.mount(screenEl.type, screenEl.props)
    await screenRunner.settle()
    const entry = {
      rootRunner, screenRunner,
      async resolved() {
        await screenRunner.settle()
        return resolveResources(mod.reactShim, runner, screenRunner.tree)
      },
      unmount() { try { screenRunner.unmount() } catch {}; try { rootRunner.unmount() } catch {} },
    }
    openPages.push(entry)
    return entry
  }

  return {
    mod, env, runner, http, shell, registry, calls, allWrites, PROJECTS,
    clearCalls() { calls.length = 0; allWrites.length = 0 },
    startAndWaitReady, mountPage,
    async cleanup() {
      for (const p of openPages.splice(0)) p.unmount()
      env.restore()
    },
  }
}
