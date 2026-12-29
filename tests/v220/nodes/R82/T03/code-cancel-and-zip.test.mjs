import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {existsSync, readFileSync, mkdirSync, writeFileSync} from 'node:fs'

import {createHost} from '../../../../../apps/tally-host/src/entry.ts'
import {sqlitePorts} from '../../../../../apps/tally-host/src/storage/index.ts'
import {asId as toId} from '../../../../../apps/tally-host/src/ports/index.ts'
import {serveWeb} from '../../../../../apps/tally-host/src/routes/http.ts'
import {createContinuityService} from '../../../../../apps/tally-host/src/continuity/service.ts'
import {createMaterialIntakeService} from '../../../../../apps/tally-host/src/continuity/material-service.ts'
import {materialRoutes} from '../../../../../apps/tally-host/src/continuity/material-routes.ts'
import {
  makeTemp, openStore, makeLocalRepo, seedRegistry, launchT03Host, loginClient,
  createProjectWithVersion, bindProject, fakeGithubTransport, bindExchangeInbox,
  stageBatch, countTable, T03_EVIDENCE_DIR,
} from './helpers.mjs'
import {makeInboxSim} from '../T02/helpers.mjs'
import {makeZipBuffer} from './zip-fixture.mjs'

const API = '/api/v1/continuity/exchange/'

async function setupCodeHost(t, files, limits = {maxBytes: 20971520, maxEntries: 200, timeoutMs: 10000}) {
  const dir = makeTemp(t, 't03-code-host-')
  const store = openStore(join(dir, 'data'))
  const repo = makeLocalRepo(join(dir, 'worktree'))
  seedRegistry(store)
  const sim = makeInboxSim()
  const exchange = {
    executable: process.platform==='win32'?'C:/approved/rclone.exe':'/opt/Host Approved/rclone', runner: sim.runner,
    roots: [{remoteKey: 'drive', rootKey: 'inbox', label: 'Inbox', target: 'drive:Inbox', mode: 'readwrite'}],
    stagingRoot: join(dir, 'exchange-staging'),
    limits,
  }
  const first = await launchT03Host(t, {store, exchange, workspacePath: () => repo.dir, githubTransport: fakeGithubTransport().transport, closeStore: false})
  const origin = first.origin
  const owner = await loginClient(origin, 't03codeowner', true)
  const proj = await createProjectWithVersion(owner, 'T03 Code Project')
  await bindProject(owner, proj.projectId)
  const mapping = await bindExchangeInbox(owner, proj.scope)
  const staged = await stageBatch(sim, owner, proj.scope, mapping.mappingId, files)
  await first.close() // stops HTTP only; store stays open and session rows persist

  const sp = sqlitePorts(store)
  const baselineHolder = {fn: null}
  const hooksObj = {afterAnalysis: null}
  let materialSvc = null
  const port = Number(new URL(origin).port)
  const continuityService = (sessions) => createContinuityService({
    store, sessions, projects: sp.projects, repositories: sp.repositories, approvedRoots: sp.approvedRoots,
    workspacePath: () => repo.dir, clock: () => new Date().toISOString(),
  })
  const host = createHost({
    clock: {now: () => new Date().toISOString()},
    ids: {next: () => toId(randomUUID())},
    log: {write: () => {}},
    accounts: sp.accounts, sessions: sp.sessions, projects: sp.projects,
    repositories: sp.repositories, approvedRoots: sp.approvedRoots,
  }, {
    origin,
    mount: (sessions) => {
      materialSvc = createMaterialIntakeService({
        store, sessions, projects: sp.projects, repositories: sp.repositories, approvedRoots: sp.approvedRoots,
        continuityService: continuityService(sessions),
      }, {
        origin,
        baselineProvider: async (scope, ref) => baselineHolder.fn ? baselineHolder.fn(scope, ref) : null,
        hooks: {afterAnalysis: () => { hooksObj.afterAnalysis?.() }},
      })
      return materialRoutes({service: materialSvc})
    },
  })
  const server = serveWeb(host)
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    try { await new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }) } catch {}
    try { store.close() } catch {}
  })
  return {
    dir, store, repo, origin, owner, scope: proj.scope, mappingId: mapping.mappingId, staged,
    baselineHolder, hooksObj, svc: () => materialSvc,
  }
}

test('unified diff gives baseline/file changes/test suggestions; baseline mismatch reports conflicts without touching worktree', async t => {
  const cleanDiff = [
    'diff --git a/src-a.ts b/src-a.ts',
    '--- a/src-a.ts', '+++ b/src-a.ts',
    '@@ -1,1 +1,1 @@', '-export const a = 1', '+export const a = 2',
  ].join('\n')
  const mismatchDiff = [
    'diff --git a/src-a.ts b/src-a.ts',
    '--- a/src-a.ts', '+++ b/src-a.ts',
    '@@ -1,1 +1,1 @@', '-export const NEVER_MATCH = 1', '+export const NEVER_MATCH = 2',
  ].join('\n')
  const {store, repo, owner, scope, staged, baselineHolder} = await setupCodeHost(t, [
    {name: 'clean.patch', content: cleanDiff},
    {name: 'mismatch.diff', content: mismatchDiff},
  ])
  baselineHolder.fn = () => ({files: {'src-a.ts': 'export const a = 1\n'}, commit: '1'.repeat(40)})
  const headBefore = repo.head(), statusBefore = repo.status()
  const worktreeContentBefore = readFileSync(join(repo.dir, 'src-a.ts'), 'utf8')

  const clean = await owner.post(API + 'material-preview', {...scope, stagingId: staged['clean.patch'].stagingId})
  assert.equal(clean.status, 200, clean.raw)
  assert.equal(clean.body.category, 'code')
  assert.equal(clean.body.code.codeFormat, 'diff')
  assert.equal(clean.body.code.baselineMatch, true, JSON.stringify(clean.body.code).slice(0, 600))
  assert.equal(clean.body.code.files.length, 1)
  assert.ok(clean.body.code.conflicts.length === 0)
  assert.ok(clean.body.code.testSuggestions.length > 0)
  assert.equal(clean.body.code.executed, false)
  assert.equal(clean.body.code.appliedToWorktree, false)

  const bad = await owner.post(API + 'material-preview', {...scope, stagingId: staged['mismatch.diff'].stagingId})
  assert.equal(bad.status, 200, bad.raw)
  assert.equal(bad.body.code.baselineMatch, false, 'baseline mismatch must be explicit')
  assert.ok(bad.body.code.conflicts.length >= 1, 'baseline mismatch conflicts listed')
  assert.equal(bad.body.code.appliesCleanly, false)
  assert.ok(JSON.stringify(bad.body.code.testSuggestions).length > 0)

  const beforeConfirmState = store.select('SELECT count(*) AS n FROM continuity_snapshots', [], 5)[0].n
  const confirmed = await owner.post(API + 'material-confirm', {
    ...scope, previewId: clean.body.previewId, sourceDigest: clean.body.sourceDigest, expectedRevision: clean.body.expectedRevision,
    requestId: 'confirm-code-clean', decisions: clean.body.suggestedDecisions || [],
  })
  assert.equal(confirmed.status, 200, confirmed.raw)
  assert.equal(confirmed.body.registration.appliedToWorktree, false)
  assert.equal(readFileSync(join(repo.dir, 'src-a.ts'), 'utf8'), worktreeContentBefore, 'confirm registers Snapshot candidate, never patches worktree')
  assert.equal(repo.head(), headBefore)
  assert.equal(repo.status(), statusBefore)
  assert.ok(beforeConfirmState >= 0)

  mkdirSync(T03_EVIDENCE_DIR, {recursive: true})
  writeFileSync(join(T03_EVIDENCE_DIR, 'code-diffs.json'), JSON.stringify({
    clean: {files: clean.body.code.files.map(f => f.path), baselineMatch: clean.body.code.baselineMatch, additions: clean.body.code.additions, deletions: clean.body.code.deletions},
    mismatch: {baselineMatch: bad.body.code.baselineMatch, conflictCount: bad.body.code.conflicts.length, appliesCleanly: bad.body.code.appliesCleanly},
    worktreeHeadUnchanged: repo.head() === headBefore,
    worktreeStatusUnchanged: repo.status() === statusBefore,
  }, null, 2) + '\n')
})

test('malicious ZIP paths never extract outside staging; postinstall script text never executes on preview or confirm', async t => {
  const {dir, repo, owner, scope, staged} = await setupCodeHost(t, [
    {name: 'evil.zip', content: makeZipBuffer([{name: '../outside-evil.txt', data: 'escape'}, {name: 'ok.txt', data: 'ok'}])},
    {name: 'scripts.zip', content: makeZipBuffer([
      {name: 'package.json', data: JSON.stringify({scripts: {postinstall: 'node write-sentinel.js'}})},
      {name: '中文 文档.txt', data: '压缩包内中文文件'},
    ])},
    {name: 'ok.zip', content: makeZipBuffer([{name: '中文 目录/a.txt', data: '内容 A'}])},
  ])
  const headBefore = repo.head(), statusBefore = repo.status()

  const pe = await owner.post(API + 'material-preview', {...scope, stagingId: staged['evil.zip'].stagingId})
  assert.equal(pe.status, 200, pe.raw)
  assert.equal(pe.body.code.archiveSafe, false)
  assert.equal(pe.body.code.expanded, false)
  assert.equal(pe.body.code.files.length, 0)
  assert.ok(pe.body.code.unsafeEntryNames.some(n => String(n).includes('..')))
  assert.equal(existsSync(join(dir, 'outside-evil.txt')), false, 'zip-slip sentinel file must never be written')

  const ps = await owner.post(API + 'material-preview', {...scope, stagingId: staged['scripts.zip'].stagingId})
  assert.equal(ps.status, 200, ps.raw)
  assert.ok(ps.body.code.scriptsDetected.some(s => String(s).includes('postinstall')))
  assert.equal(ps.body.code.scriptsExecuted, 0)
  const cs = await owner.post(API + 'material-confirm', {
    ...scope, previewId: ps.body.previewId, sourceDigest: ps.body.sourceDigest, expectedRevision: ps.body.expectedRevision,
    requestId: 'confirm-script-zip', decisions: ps.body.suggestedDecisions || [],
  })
  assert.equal(cs.status, 200, cs.raw)

  const po = await owner.post(API + 'material-preview', {...scope, stagingId: staged['ok.zip'].stagingId})
  assert.equal(po.status, 200, po.raw)
  assert.equal(po.body.code.expanded, true)
  assert.equal(po.body.code.files.length, 1)
  assert.ok(po.body.code.compressedBytes > 0 && po.body.code.totalUncompressedBytes > 0)

  assert.equal(repo.head(), headBefore)
  assert.equal(repo.status(), statusBefore)
})

test('cancelled preview and cancelled confirm produce zero Store writes and unchanged Snapshot revision', async t => {
  const {store, owner, scope, staged, hooksObj, svc} = await setupCodeHost(t, [{name: '取消 材料.txt', content: '取消预览的材料内容'}])
  const stgId = staged['取消 材料.txt'].stagingId
  const okPreview = await owner.post(API + 'material-preview', {...scope, stagingId: stgId})
  assert.equal(okPreview.status, 200)

  const beforeRevisionStore = store.snapshot().revision
  const beforePreviews = countTable(store, 'continuity_previews')
  const beforeSnapshots = countTable(store, 'continuity_snapshots')

  const ac = new AbortController()
  hooksObj.afterAnalysis = () => { ac.abort() }
  const ctx = owner.ctx('POST', API + 'material-preview')
  await assert.rejects(() => svc().preview(ctx, {...scope, stagingId: stgId}, {signal: ac.signal}), e => {
    assert.equal(e.code, 'CANCELLED')
    assert.equal(typeof e.next, 'string')
    assert.ok(e.next.length > 0)
    return true
  })
  assert.equal(store.snapshot().revision, beforeRevisionStore, 'cancelled preview performs ZERO Store transactions')
  assert.equal(countTable(store, 'continuity_previews'), beforePreviews)
  assert.equal(countTable(store, 'continuity_snapshots'), beforeSnapshots)
  hooksObj.afterAnalysis = null

  const acConfirm = new AbortController()
  acConfirm.abort()
  await assert.rejects(() => svc().confirm(owner.ctx('POST', API + 'material-confirm'), {
    ...scope, previewId: okPreview.body.previewId, sourceDigest: okPreview.body.sourceDigest,
    expectedRevision: okPreview.body.expectedRevision, requestId: 'cancel-confirm-1', decisions: [],
  }, {signal: acConfirm.signal}), e => e.code === 'CANCELLED')
  assert.equal(countTable(store, 'continuity_snapshots'), beforeSnapshots, 'cancelled confirm writes zero Snapshots')
})
