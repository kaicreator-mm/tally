import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdirSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'

import {createFetchTransport} from '../../../../../apps/tally-host/src/adapters/github/transport.ts'
import {createGithubCommitContextReader} from '../../../../../apps/tally-host/src/adapters/github/commit-context.ts'
import {createExchangeContextService} from '../../../../../apps/tally-host/src/continuity/exchange/context-service.ts'
import {sqlitePorts} from '../../../../../apps/tally-host/src/storage/index.ts'
import {makeSeededProject, T04_EVIDENCE_DIR} from './helpers.mjs'

const SLUG = 'kaicreator-mm/tally'
const BRANCH = 'task/tally-v220-r82-exchange'
const T03_COMMIT = '2e768bdb1183f4730618eb427490c39381713e6d'
const T03_TREE = '26d403c7da905bfbecd16a7c072ba6d169fc59ab'

function resolveAuthToken() {
  const envTok = process.env.GITHUB_TOKEN || process.env.GH_TOKEN
  if (envTok && envTok.trim()) return envTok.trim()
  try {
    const out = execFileSync('gh', ['auth', 'token'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 8000, shell: false, windowsHide: true}).trim()
    return out || null
  } catch { return null }
}

test('real GitHub GET-only readback: current branch head + T03 pushed commit tree verified via transport and context service (no upload/push)', async t => {
  const token = resolveAuthToken()
  const baseTransport = createFetchTransport({
    authorization: async () => (token ? (token.startsWith('Bearer ') ? token : 'Bearer ' + token) : null),
    timeoutMs: 20000,
  })
  const requests = []
  // Outermost audit wrapper captures EVERY HTTP request from both the direct adapter and the service.
  const transport = async (path, init) => {
    const method = init?.method ?? 'GET'
    const ans = await baseTransport(path)
    requests.push({method, path: String(path), status: ans?.status ?? null})
    return ans
  }
  const reader = createGithubCommitContextReader(transport, {
    timeoutMs: 20000, maxAttempts: 3,
  })

  // 1. Direct adapter readback: branch head, T03 commit, T03 tree and branch ancestry.
  const headRes = await reader.head(SLUG, BRANCH)
  assert.equal(headRes.ok, true, JSON.stringify(headRes))
  const liveHeadSha = headRes.value
  assert.match(liveHeadSha, /^[a-f0-9]{40}$/)

  const t03 = await reader.commit(SLUG, T03_COMMIT)
  assert.equal(t03.ok, true, JSON.stringify(t03))
  assert.equal(t03.value.sha, T03_COMMIT)
  assert.equal(t03.value.treeSha, T03_TREE, 'GitHub T03 commit tree matches pushed T03 tree')

  const treeRes = await reader.tree(SLUG, T03_TREE)
  assert.equal(treeRes.ok, true, JSON.stringify(treeRes))
  assert.equal(treeRes.value.sha, T03_TREE)
  assert.ok(treeRes.value.entryCount > 0)

  const cmp = await reader.compare(SLUG, T03_COMMIT, liveHeadSha)
  assert.equal(cmp.ok, true, JSON.stringify(cmp))
  const t03OnBranch = cmp.value.status === 'identical' || (cmp.value.mergeBaseSha === T03_COMMIT && cmp.value.behindBy === 0)
  assert.equal(t03OnBranch, true, 'T03 pushed commit is reachable from current task branch on GitHub')

  const headCommit = await reader.commit(SLUG, liveHeadSha)
  assert.equal(headCommit.ok, true)
  const branchHeadTree = headCommit.value.treeSha

  // 2. Full service + R8.1 Handoff generation bound to real GitHub commit/tree (temp local Store, synthetic local project).
  const env = await makeSeededProject(t, {slug: SLUG, ref: BRANCH, repoId: 'r-tally'})
  const sp = sqlitePorts(env.store)
  const svc = createExchangeContextService({
    store: env.store, projects: sp.projects, repositories: sp.repositories,
    githubTransport: transport,
  }, {origin: env.origin, readerOptions: {timeoutMs: 20000, maxAttempts: 3}})

  const latestPreview = await svc.preview(env.owner.ctx('POST'), {
    projectId: env.scope.projectId, versionId: env.scope.versionId, repoId: 'r-tally', ref: BRANCH,
    requestId: 't04-real-github-latest-' + Date.now(),
  })
  assert.equal(latestPreview.commitSha, liveHeadSha)
  assert.equal(latestPreview.treeSha, branchHeadTree)
  assert.equal(latestPreview.scope.ref, BRANCH)
  assert.equal(latestPreview.historyMode, false)
  assert.equal(latestPreview.delivery.uploaded, false)
  assert.equal(latestPreview.delivery.sent, false)
  assert.equal(latestPreview.delivery.pushed, false)
  assert.ok(latestPreview.githubGets.every(g => g.method === 'GET'))

  const t03Preview = await svc.preview(env.owner.ctx('POST'), {
    projectId: env.scope.projectId, versionId: env.scope.versionId, repoId: 'r-tally', ref: BRANCH,
    commit: T03_COMMIT, historyMode: liveHeadSha !== T03_COMMIT,
    requestId: 't04-real-github-t03-' + Date.now(),
  })
  assert.equal(t03Preview.commitSha, T03_COMMIT)
  assert.equal(t03Preview.treeSha, T03_TREE)
  assert.equal(t03Preview.scope.ref, BRANCH)
  assert.equal(t03Preview.scope.projectId, env.scope.projectId)
  assert.equal(t03Preview.handoff.baseSha, T03_COMMIT)
  if (t03Preview.historyMode) {
    assert.match(t03Preview.banner, /历史提交/)
    assert.ok(t03Preview.banner.includes(T03_COMMIT))
  } else {
    assert.equal(t03Preview.remoteHeadSha, T03_COMMIT)
  }

  // Pre-send live drift verification via fresh GETs (verification only — no send/upload).
  const latestVerify = await svc.verifyBeforeSend(env.owner.ctx('POST'), {
    projectId: env.scope.projectId, versionId: env.scope.versionId, previewId: latestPreview.previewId,
  })
  assert.equal(latestVerify.ok, true)
  assert.equal(latestVerify.commitSha, liveHeadSha)

  const t03Verify = await svc.verifyBeforeSend(env.owner.ctx('POST'), {
    projectId: env.scope.projectId, versionId: env.scope.versionId, previewId: t03Preview.previewId,
  })
  assert.equal(t03Verify.ok, true)
  assert.equal(t03Verify.commitSha, T03_COMMIT)
  assert.equal(t03Verify.treeSha, T03_TREE)

  assert.ok(requests.length > 0)
  assert.ok(requests.every(r => r.method === 'GET'), 'every real GitHub request was GET')
  const directAdapterRequests = 5 // head, t03 commit, t03 tree, compare, branch head commit
  const serviceReportedGets = latestPreview.githubRequestCount + t03Preview.githubRequestCount
    + latestVerify.githubRequestCount + t03Verify.githubRequestCount
  assert.equal(requests.length, directAdapterRequests + serviceReportedGets, 'outer transport audit reconciles with every service githubGets count')
  const methodCounts = {}
  for (const r of requests) methodCounts[r.method] = (methodCounts[r.method] ?? 0) + 1

  const evidence = {
    layer: 'real-github-get-only',
    repository: SLUG,
    ref: BRANCH,
    scope: {projectId: env.scope.projectId, versionId: env.scope.versionId, repoId: 'r-tally', ref: BRANCH},
    t03Commit: T03_COMMIT,
    t03Tree: T03_TREE,
    t03TreeVerified: t03.value.treeSha === T03_TREE && treeRes.value.sha === T03_TREE,
    t03TreeEntriesCount: treeRes.value.entryCount,
    t03OnBranch,
    branchHeadCommit: liveHeadSha,
    branchHeadTree,
    tokenAuthorizationUsed: token !== null,
    previewBindings: [
      {previewId: latestPreview.previewId, handoffId: latestPreview.handoffId, commitSha: latestPreview.commitSha, treeSha: latestPreview.treeSha, ref: latestPreview.scope.ref, historyMode: latestPreview.historyMode},
      {previewId: t03Preview.previewId, handoffId: t03Preview.handoffId, commitSha: t03Preview.commitSha, treeSha: t03Preview.treeSha, ref: t03Preview.scope.ref, historyMode: t03Preview.historyMode},
    ],
    verifyResults: [
      {ok: latestVerify.ok, commitSha: latestVerify.commitSha, remoteHeadSha: latestVerify.remoteHeadSha, getCount: latestVerify.githubGets.length},
      {ok: t03Verify.ok, commitSha: t03Verify.commitSha, remoteHeadSha: t03Verify.remoteHeadSha, getCount: t03Verify.githubGets.length},
    ],
    requests,
    requestMethods: [...new Set(requests.map(r => r.method))],
    requestMethodCounts: methodCounts,
    totalRequestCount: requests.length,
    nonGetCount: requests.filter(r => r.method !== 'GET').length,
    delivery: {uploaded: false, sent: false, pushed: false, dispatched: false},
    recordedAt: new Date().toISOString(),
  }

  mkdirSync(T04_EVIDENCE_DIR, {recursive: true})
  const text = JSON.stringify(evidence, null, 2)
  if (token) {
    assert.ok(!text.includes(token), 'evidence JSON must never contain authorization token')
    assert.ok(!text.includes('Bearer '), 'evidence JSON must never contain bearer header')
  }
  assert.ok(!text.includes(env.dir), 'evidence JSON must not contain local temp directory path')
  writeFileSync(join(T04_EVIDENCE_DIR, 'real-github-get.json'), text, 'utf8')
})
