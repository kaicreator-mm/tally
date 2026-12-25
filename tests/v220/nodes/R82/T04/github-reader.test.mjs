import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'

import {createGithubCommitContextReader} from '../../../../../apps/tally-host/src/adapters/github/commit-context.ts'
import {createFetchTransport} from '../../../../../apps/tally-host/src/adapters/github/transport.ts'
import {makeFakeGithub, sha40, REPO_SLUG} from './helpers.mjs'

const C1 = sha40('ghr-c1'), C2 = sha40('ghr-c2'), T1 = sha40('ghr-t1'), T2 = sha40('ghr-t2')

function makeSeededFake() {
  const gh = makeFakeGithub(REPO_SLUG)
  const a = gh.addCommit('base', {branch: 'task/t04-x', message: 'base subject', treeSha: T1, files: [{path: 'src/a.ts', status: 'modified', additions: 4, deletions: 2}]})
  const b = gh.addCommit('second', {branch: 'task/t04-x', parentSha: a.sha, message: 'second subject', treeSha: T2, files: [{path: 'src/b.ts', status: 'added', additions: 10, deletions: 0}]})
  return {gh, a: {sha: a.sha, treeSha: T1}, b: {sha: b.sha, treeSha: T2}}
}

test('commit-context reader: head, commit (files metadata only, no patch), tree and compare over fake transport', async () => {
  const {gh, a, b} = makeSeededFake()
  const audit = []
  const reader = createGithubCommitContextReader(gh.transport, {onRequest: r => audit.push(r), maxAttempts: 2})

  const h = await reader.head(REPO_SLUG, 'task/t04-x')
  assert.equal(h.ok, true)
  assert.equal(h.value, b.sha)

  const c = await reader.commit(REPO_SLUG, b.sha)
  assert.equal(c.ok, true, JSON.stringify(c))
  assert.equal(c.value.sha, b.sha)
  assert.equal(c.value.treeSha, b.treeSha)
  assert.deepEqual(c.value.parentShas, [a.sha])
  assert.equal(c.value.messageSummary, 'second subject')
  assert.equal(c.value.files.length, 1)
  assert.equal(c.value.files[0].path, 'src/b.ts')
  assert.equal(c.value.files[0].status, 'added')
  assert.equal(c.value.files[0].additions, 10)
  assert.equal(c.value.filesTruncated, false)
  assert.ok(!JSON.stringify(c.value).includes('RAW_PATCH_SHOULD_NEVER_LEAVE_ADAPTER'))

  const tr = await reader.tree(REPO_SLUG, b.treeSha)
  assert.equal(tr.ok, true, JSON.stringify(tr))
  assert.equal(tr.value.sha, b.treeSha)
  assert.equal(tr.value.entryCount, 1)
  assert.equal(tr.value.truncated, false)

  const cmp = await reader.compare(REPO_SLUG, a.sha, b.sha)
  assert.equal(cmp.ok, true)
  assert.equal(cmp.value.status, 'ahead')
  assert.equal(cmp.value.behindBy, 0)
  assert.equal(cmp.value.mergeBaseSha, a.sha)

  assert.ok(audit.length >= 4)
  assert.ok(audit.every(r => r.method === 'GET' && r.status === 200))
  assert.equal(gh.nonGetCalls().length, 0)
})

test('commit-context reader: bounded retry on 503, no retry on 404, sanitized secret redaction and strict input refusal', async () => {
  const {gh, b} = makeSeededFake()

  gh.failNext('/git/ref/', 2, 503)
  const audit1 = []
  const r1 = createGithubCommitContextReader(gh.transport, {onRequest: r => audit1.push(r), maxAttempts: 3})
  const ok1 = await r1.head(REPO_SLUG, 'task/t04-x')
  assert.equal(ok1.ok, true, JSON.stringify(ok1))
  assert.equal(ok1.attempts, 3)
  assert.equal(audit1.length, 3)

  gh.clearFaults()
  gh.failNext('/git/ref/', 5, 503)
  const audit2 = []
  const r2 = createGithubCommitContextReader(gh.transport, {onRequest: r => audit2.push(r), maxAttempts: 2})
  const fail2 = await r2.head(REPO_SLUG, 'task/t04-x')
  assert.equal(fail2.ok, false)
  assert.equal(fail2.retryable, true)
  assert.equal(audit2.length, 2)
  assert.ok(!JSON.stringify(fail2).includes('ghp_'))

  gh.clearFaults()
  const audit3 = []
  const r3 = createGithubCommitContextReader(gh.transport, {onRequest: r => audit3.push(r), maxAttempts: 3})
  const nf = await r3.commit(REPO_SLUG, sha40('missing-remote'))
  assert.equal(nf.ok, false)
  assert.equal(nf.reason, 'NOT_FOUND')
  assert.equal(nf.retryable, false)
  assert.equal(audit3.length, 1)

  // Secret in commit message summary must be redacted.
  gh.addCommit('secret-msg', {branch: 'main', message: 'fix token=supersecret123 ghp_1234567890abcdef done'})
  const sc = await r3.commit(REPO_SLUG, gh.getRef('main'))
  assert.equal(sc.ok, true)
  assert.ok(!JSON.stringify(sc.value).includes('supersecret123'))
  assert.ok(!JSON.stringify(sc.value).includes('ghp_1234567890abcdef'))

  // Invalid targets never reach transport.
  gh.clearCalls()
  for (const out of [
    await r3.head('bad owner', 'main'),
    await r3.head(REPO_SLUG, '../bad'),
    await r3.commit(REPO_SLUG, 'xyz'),
    await r3.tree(REPO_SLUG, '123'),
    await r3.compare(REPO_SLUG, 'a..b', 'main'),
  ]) {
    assert.equal(out.ok, false)
    assert.equal(out.reason, 'INVALID_TARGET')
  }
  assert.equal(gh.calls.length, 0)

  // Mismatched commit sha in body / mismatched tree sha rejected as MALFORMED.
  const fakeBad = async p => {
    if (p.includes('/commits/')) return {status: 200, headers: {}, body: JSON.stringify({sha: C2, commit: {tree: {sha: T1}}})}
    if (p.includes('/git/trees/')) return {status: 200, headers: {}, body: JSON.stringify({sha: T2, tree: []})}
    return {status: 404, headers: {}, body: '{}'}
  }
  const rb = createGithubCommitContextReader(fakeBad, {maxAttempts: 1})
  assert.equal((await rb.commit(REPO_SLUG, C1)).ok, false)
  assert.equal((await rb.tree(REPO_SLUG, T1)).ok, false)
})

test('commit-context reader over real createFetchTransport loopback HTTP is strictly GET-only, no redirect follow, timeout bounded', async t => {
  const hits = []
  const c = {sha: C1, tree: T1}
  const server = createServer((req, res) => {
    hits.push({method: req.method, url: req.url})
    const u = new URL(req.url, 'http://127.0.0.1')
    const p = decodeURIComponent(u.pathname)
    if (p === `/repos/${REPO_SLUG}/git/ref/heads/redirect`) {
      res.writeHead(302, {location: '/repos/should-never-be-followed'}); res.end(); return
    }
    if (p === `/repos/${REPO_SLUG}/git/ref/heads/slow`) {
      setTimeout(() => { try { res.writeHead(200, {'content-type': 'application/json'}); res.end('{}') } catch {} }, 400)
      return
    }
    res.writeHead(200, {'content-type': 'application/json'})
    if (p === `/repos/${REPO_SLUG}/git/ref/heads/task/t04-http`) {
      res.end(JSON.stringify({ref: 'refs/heads/task/t04-http', object: {type: 'commit', sha: c.sha}})); return
    }
    if (p === `/repos/${REPO_SLUG}/commits/${c.sha}`) {
      res.end(JSON.stringify({sha: c.sha, commit: {tree: {sha: c.tree}, message: 'http ok'}, parents: []})); return
    }
    if (p === `/repos/${REPO_SLUG}/git/trees/${c.tree}`) {
      res.end(JSON.stringify({sha: c.tree, tree: [{path: 'README.md', type: 'blob', mode: '100644'}], truncated: false})); return
    }
    res.writeHead(404, {'content-type': 'application/json'}); res.end('{"message":"Not Found"}')
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  t.after(() => new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }))
  const baseUrl = 'http://127.0.0.1:' + server.address().port

  const audit = []
  const transport = createFetchTransport({baseUrl, authorization: async () => null, timeoutMs: 1000})
  const reader = createGithubCommitContextReader(transport, {timeoutMs: 1000, maxAttempts: 1, onRequest: r => audit.push(r)})

  const h = await reader.head(REPO_SLUG, 'task/t04-http')
  const cm = await reader.commit(REPO_SLUG, C1)
  const tr = await reader.tree(REPO_SLUG, T1)
  assert.equal(h.ok && cm.ok && tr.ok, true)
  assert.equal(tr.value.sha, T1)

  // Every real HTTP request that reached the server was GET.
  assert.ok(hits.length >= 3)
  assert.ok(hits.every(x => x.method === 'GET'), JSON.stringify(hits))
  assert.ok(audit.every(x => x.method === 'GET'))

  // 302 redirect never followed to target.
  hits.length = 0
  const red = await reader.head(REPO_SLUG, 'redirect')
  assert.equal(red.ok, false)
  assert.ok(!hits.some(x => String(x.url).includes('should-never-be-followed')))

  // Timeout bounded and sanitized, no raw error message leaks.
  const slowTransport = createFetchTransport({baseUrl, authorization: async () => null, timeoutMs: 60})
  const slowReader = createGithubCommitContextReader(slowTransport, {timeoutMs: 60, maxAttempts: 1})
  const started = Date.now()
  const slow = await slowReader.head(REPO_SLUG, 'slow')
  assert.equal(slow.ok, false)
  assert.equal(slow.retryable, true)
  assert.ok(Date.now() - started < 380, 'timeout refusal must not wait for slow server body')
  assert.ok(typeof slow.reason === 'string' && !slow.reason.includes('/'))
})
