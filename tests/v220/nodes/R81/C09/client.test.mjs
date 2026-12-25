import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {
  ContinuityClientError, createContinuityHostClient, normalizeLoopbackOrigin, normalizeSessionCookie, serializeClientError,
} from '../../../../../apps/tally-host/src/continuity/client/http.ts'
import {
  MCP_TOOLS, MCP_TOOL_NAMES, McpInvalidParamsError, McpUnknownToolError, executeMcpTool,
} from '../../../../../apps/tally-host/src/continuity/client/operations.ts'
import {
  launchHost, loginHttp, setupProject, seedAttempt, tempDir, makeLocalGitRepo, startBlackholeServer, parseToolText,
} from './fixtures.mjs'

test('normalizeLoopbackOrigin accepts only loopback http(s) origins without userinfo, path, query or hash', () => {
  assert.equal(normalizeLoopbackOrigin('http://127.0.0.1:4173'), 'http://127.0.0.1:4173')
  assert.equal(normalizeLoopbackOrigin('http://127.0.0.1:4173/'), 'http://127.0.0.1:4173')
  assert.equal(normalizeLoopbackOrigin('http://localhost:4173'), 'http://localhost:4173')
  assert.equal(normalizeLoopbackOrigin('http://[::1]:4173'), 'http://[::1]:4173')
  const bad = [
    'http://example.com:4173', 'https://tally.internal', 'http://192.168.1.10:4173', 'http://10.0.0.5',
    'http://user:pass@127.0.0.1:4173', 'http://user@127.0.0.1:4173', 'http://127.0.0.1:4173/evil',
    'http://127.0.0.1:4173?token=abc', 'http://127.0.0.1:4173#x', 'ftp://127.0.0.1:21', 'file:///C:/tmp',
    'not-a-url', '', 'http://127.0.0.1:4173\r\nX-Evil: 1',
  ]
  for (const value of bad) {
    assert.throws(() => normalizeLoopbackOrigin(value), ContinuityClientError, 'should reject ' + value)
    try { normalizeLoopbackOrigin(value) } catch (e) { assert.equal(e.code, 'INVALID_HOST_URL') }
  }
})

test('normalizeSessionCookie accepts cookie pair, Set-Cookie string or bare token and blocks header injection', () => {
  assert.equal(normalizeSessionCookie('tally_session=abc123'), 'tally_session=abc123')
  assert.equal(normalizeSessionCookie('tally_session=abc123; Path=/api/v1; HttpOnly; SameSite=Strict'), 'tally_session=abc123')
  assert.equal(normalizeSessionCookie('  abc123  '), 'tally_session=abc123')
  for (const bad of ['', '   ', 'tally_session=\r\nX-Injected: 1', 'a b c', 'other=abc']) {
    assert.throws(() => normalizeSessionCookie(bad), ContinuityClientError)
  }
})

test('client error serialization never echoes upstream messages, raw bodies or secrets', async t => {
  const secretCookie = 'tally_session=super-secret-cookie-value-999'
  const secretCsrf = 'super-secret-csrf-value-888'
  const server = createServer((req, res) => {
    req.resume()
    req.on('end', () => {
      res.writeHead(401, {'content-type': 'application/json'})
      res.end(JSON.stringify({error: {code: 'SESSION_REQUIRED', message: `rejected cookie ${secretCookie} csrf ${secretCsrf}`}, debug: {secretCookie, secretCsrf}}))
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }))
  const origin = 'http://127.0.0.1:' + server.address().port
  const client = createContinuityHostClient({origin, cookie: secretCookie, csrfToken: secretCsrf, timeoutMs: 2000})
  await assert.rejects(() => client.state({projectId: 'p', versionId: 'v'}), err => {
    assert.ok(err instanceof ContinuityClientError)
    assert.equal(err.code, 'SESSION_REQUIRED')
    assert.equal(err.status, 401)
    const ser = JSON.stringify(serializeClientError(err)) + err.message + JSON.stringify(err)
    assert.ok(!ser.includes('super-secret-cookie-value-999'), 'cookie leaked in ' + ser)
    assert.ok(!ser.includes('super-secret-csrf-value-888'), 'csrf leaked in ' + ser)
    return true
  })
  await assert.rejects(() => client.next({projectId: 'p', versionId: 'v', intent: 'continue_next'}), err => {
    const ser = JSON.stringify(serializeClientError(err)) + err.message
    assert.ok(!ser.includes('super-secret-cookie-value-999'))
    assert.ok(!ser.includes('super-secret-csrf-value-888'))
    return true
  })
})

test('shared client runs over real Host HTTP with session/CSRF and timeout aborts blackhole cleanly', async t => {
  const localRepo = makeLocalGitRepo(t)
  const dir = tempDir(t, 'c09-client-')
  const app = await launchHost(t, {directory: dir, workspacePath: () => localRepo.dir})
  const auth = await loginHttp(app.origin, 'owner', 'password-123', true)
  const scope = await setupProject(app.origin, auth)
  seedAttempt(app.db, {accountId: auth.accountId, projectId: scope.projectId, versionId: scope.versionId, taskId: 'T1'})

  const client = createContinuityHostClient({
    origin: app.origin, cookie: auth.cookie, csrfToken: auth.csrf, timeoutMs: 20000,
  })
  const st = await client.state(scope)
  assert.equal(st.kind, 'UNINITIALIZED')
  const next = await client.next({projectId: scope.projectId, versionId: scope.versionId, intent: 'continue_next'})
  assert.equal(next.status, 'ok')
  assert.equal(next.readOnly, true)

  const blackhole = await startBlackholeServer(t)
  const slowClient = createContinuityHostClient({origin: blackhole.origin, cookie: auth.cookie, csrfToken: auth.csrf, timeoutMs: 150})
  const started = Date.now()
  await assert.rejects(() => slowClient.state({projectId: 'p', versionId: 'v'}), err => {
    assert.equal(err.code, 'TIMEOUT')
    assert.equal(err.retryable, true)
    return true
  })
  assert.ok(Date.now() - started < 5000, 'timeout must fire promptly')
})

test('MCP tool surface is exactly read-only status/next/handoff and handoff never calls create', async () => {
  assert.deepEqual(MCP_TOOLS.map(t => t.name).sort(), ['handoff', 'next', 'status'])
  assert.deepEqual([...MCP_TOOL_NAMES].sort(), ['handoff', 'next', 'status'])
  for (const tool of MCP_TOOLS) {
    assert.equal(tool.inputSchema.type, 'object')
    assert.equal(tool.inputSchema.additionalProperties, false, tool.name + ' must reject extra (e.g. credential) fields')
    assert.ok(typeof tool.description === 'string' && tool.description.length > 10)
  }

  const calls = []
  const fakeClient = {
    state: async input => { calls.push(['state', input]); return {revision: 3, tasks: []} },
    next: async input => { calls.push(['next', input]); return {status: 'ok', cards: []} },
    readHandoff: async input => { calls.push(['readHandoff', input]); return {handoff: {handoffId: 'ho-1'}} },
    createHandoff: async input => { calls.push(['createHandoff', input]); return {handoff: {handoffId: 'CREATED'}} },
  }
  const getClient = () => fakeClient

  const s = await executeMcpTool(getClient, 'status', {projectId: 'p1', versionId: 'v1'})
  assert.equal(s.isError, false)
  assert.equal(parseToolText(s).revision, 3)

  const h = await executeMcpTool(getClient, 'handoff', {handoffId: 'ho-1'})
  assert.equal(h.isError, false)
  assert.equal(parseToolText(h).handoff.handoffId, 'ho-1')
  assert.deepEqual(calls.map(c => c[0]), ['state', 'readHandoff'])

  // Passing mode/create-intent or extra fields to MCP handoff is rejected at schema level; never creates.
  await assert.rejects(() => executeMcpTool(getClient, 'handoff', {projectId: 'p1', versionId: 'v1', taskId: 'T1', phase: 'implementation', mode: 'execute'}), McpInvalidParamsError)
  await assert.rejects(() => executeMcpTool(getClient, 'handoff', {projectId: 'p1', versionId: 'v1', taskId: 'T1', phase: 'implementation', create: true}), McpInvalidParamsError)
  await assert.rejects(() => executeMcpTool(getClient, 'handoff', {}), McpInvalidParamsError)
  await assert.rejects(() => executeMcpTool(getClient, 'status', {projectId: 'p1'}), McpInvalidParamsError)
  await assert.rejects(() => executeMcpTool(getClient, 'status', {projectId: 42, versionId: 'v1'}), McpInvalidParamsError)
  await assert.rejects(() => executeMcpTool(getClient, 'status', {projectId: 'p1', versionId: 'v1', token: 'secret-tok'}), McpInvalidParamsError)
  for (const unknown of ['apply', 'restore', 'preview', 'receipt', 'shell', 'dispatch', 'exec', 'continuity_apply', 'run_command']) {
    await assert.rejects(() => executeMcpTool(getClient, unknown, {}), McpUnknownToolError)
  }
  assert.deepEqual(calls.map(c => c[0]), ['state', 'readHandoff'], 'rejected calls never reached client operations')

  // Aliases for read-only tools still only run read-only operations.
  const aliasH = await executeMcpTool(getClient, 'continuity_handoff', {projectId: 'p1', versionId: 'v1', taskId: 'T1', phase: 'implementation'})
  assert.equal(aliasH.isError, false)
  assert.equal(calls.at(-1)[0], 'readHandoff')

  // Upstream failure (401/timeout) becomes isError:true tool result, not a thrown protocol crash, and never leaks secrets.
  const failingClient = {
    state: async () => { throw Object.assign(new Error('network fail'), {code: 'SESSION_REQUIRED', status: 401, retryable: false}) },
    next: async () => { throw Object.assign(new Error('timed out'), {code: 'TIMEOUT', retryable: true}) },
    readHandoff: async () => { throw new Error('unexpected') },
  }
  const r401 = await executeMcpTool(() => failingClient, 'status', {projectId: 'p1', versionId: 'v1'})
  assert.equal(r401.isError, true)
  assert.equal(parseToolText(r401).error.code, 'SESSION_REQUIRED')
  const rTimeout = await executeMcpTool(() => failingClient, 'next', {projectId: 'p1', versionId: 'v1'})
  assert.equal(rTimeout.isError, true)
  assert.equal(parseToolText(rTimeout).error.code, 'TIMEOUT')
})
