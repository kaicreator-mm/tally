import test from 'node:test'
import assert from 'node:assert/strict'
import {
  launchHost, loginHttp, createAccountAndLogin, setupProject, seedAttempt, httpJson, tempDir, makeLocalGitRepo,
  tableCounts, omitKeys, startBlackholeServer, McpSession, parseToolText,
} from './fixtures.mjs'

const PASSWORD = 'password-123'

async function setupMcpFixture(t, label = 'c09-mcp') {
  const dir = tempDir(t, label + '-')
  const localRepo = makeLocalGitRepo(t)
  const app = await launchHost(t, {directory: dir, workspacePath: () => localRepo.dir})
  const auth = await loginHttp(app.origin, 'owner', PASSWORD, true)
  const scope = await setupProject(app.origin, auth)
  seedAttempt(app.db, {accountId: auth.accountId, projectId: scope.projectId, versionId: scope.versionId, taskId: 'T1'})
  seedAttempt(app.db, {accountId: auth.accountId, projectId: scope.projectId, versionId: scope.versionId, taskId: 'T2'})
  const H = auth.authHeaders
  const getState = async () => (await httpJson(`${app.origin}/api/v1/continuity/state?` + new URLSearchParams({projectId: scope.projectId, versionId: scope.versionId, repoId: scope.repoId, ref: scope.ref}), {headers: {cookie: auth.cookie}})).body
  const post = (path, body, headers = H) => httpJson(`${app.origin}/api/v1/${path}`, {method: 'POST', headers, body: JSON.stringify(body)})

  const prev = await post('continuity/preview', {scope: {projectId: scope.projectId, versionId: scope.versionId, repoId: 'r1', ref: 'main'}, github: false, local: {alias: 'ws-main', read: true}, revision: 0})
  assert.equal(prev.status, 200, prev.raw)
  const decisions = prev.body.conflicts.map(c => ({sourceId: String(c.sourceId), action: 'EXCLUDE'}))
  const applied = await post('continuity/apply', {scope: {projectId: scope.projectId, versionId: scope.versionId, repoId: 'r1', ref: 'main'}, previewId: prev.body.previewId, sourceDigest: prev.body.sourceDigest, expectedRevision: prev.body.expectedRevision, requestId: 'apply-c09-mcp-base', decisions})
  assert.equal(applied.status, 200, applied.raw)

  // Create one existing handoff for T1 via Web HTTP; T2 deliberately has NO handoff.
  const ho = await post('continuity/handoff', {scope: {projectId: scope.projectId, versionId: scope.versionId, repoId: 'r1', ref: 'main'}, taskKey: {projectId: scope.projectId, versionId: scope.versionId, phase: 'implementation', taskId: 'T1'}, revision: applied.body.revision, requestId: 'ho-c09-mcp-existing', mode: 'execute', lang: 'en'})
  assert.equal(ho.status, 200, ho.raw)

  return {app, auth, scope, localRepo, getState, post, handoffPkg: ho.body, handoffId: ho.body.handoff.handoffId}
}

async function initMcp(mcp, protocolVersion = '2024-11-05') {
  const init = await mcp.request('initialize', {
    protocolVersion, capabilities: {}, clientInfo: {name: 'c09-test-client', version: '1.0.0'},
  })
  assert.equal(init.jsonrpc, '2.0')
  assert.ok(init.result && !init.error, 'initialize failed: ' + JSON.stringify(init))
  assert.equal(init.result.protocolVersion, protocolVersion)
  assert.ok(init.result.capabilities && typeof init.result.capabilities.tools === 'object')
  assert.ok(init.result.serverInfo && typeof init.result.serverInfo.name === 'string')
  mcp.notify('notifications/initialized')
  return init
}

test('MCP stdio initialize / notifications / ping / tools/list replay: read-only tools only, clean shutdown, protocol-only stdout', async t => {
  const {app, auth, scope} = await setupMcpFixture(t, 'c09-mcp-init')
  const mcp = new McpSession(t, {env: {TALLY_HOST_URL: app.origin, TALLY_SESSION_COOKIE: auth.cookie}})
  const init = await initMcp(mcp, '2024-11-05')
  const rawInit = JSON.stringify(init)
  assert.ok(!rawInit.includes(auth.token) && !rawInit.includes(auth.csrf), 'initialize result must not leak credentials')

  // Notification MUST NOT produce any response line on stdout.
  const countBefore = mcp.messages.length
  mcp.notify('notifications/initialized')
  await new Promise(r => setTimeout(r, 150))
  assert.equal(mcp.messages.length, countBefore, 'notifications must not receive JSON-RPC responses')

  const ping = await mcp.request('ping', undefined, {id: 'ping-string-id'})
  assert.equal(ping.id, 'ping-string-id')
  assert.deepEqual(ping.result, {})

  const list = await mcp.request('tools/list', {})
  assert.ok(list.result && Array.isArray(list.result.tools))
  const names = list.result.tools.map(tool => tool.name).sort()
  assert.deepEqual(names, ['handoff', 'next', 'status'])
  for (const bad of ['apply', 'restore', 'preview', 'receipt', 'shell', 'dispatch', 'exec']) {
    assert.ok(!names.includes(bad))
  }
  for (const tool of list.result.tools) {
    assert.equal(tool.inputSchema.type, 'object')
    assert.equal(tool.inputSchema.additionalProperties, false)
    assert.ok(typeof tool.description === 'string' && tool.description.length > 10)
  }

  // Unsupported protocol version negotiation in an independent session returns a supported version.
  const mcp2 = new McpSession(t, {env: {TALLY_HOST_URL: app.origin, TALLY_SESSION_COOKIE: auth.cookie}})
  const init2 = await mcp2.request('initialize', {protocolVersion: '1999-01-01', capabilities: {}, clientInfo: {name: 'c09', version: '1'}})
  assert.ok(['2024-11-05', '2025-03-26', '2025-06-18'].includes(init2.result.protocolVersion))
  mcp2.notify('notifications/initialized')
  await mcp2.close()
  assert.equal(mcp2.exit.code, 0, 'MCP server must exit 0 on stdin EOF')

  await mcp.close()
  assert.equal(mcp.closedByKill, false, 'MCP exited cleanly on stdin EOF without kill')
  assert.equal(mcp.exit.code, 0)
  mcp.assertProtocolOnlyStdout()
  assert.equal(mcp.stderr, '', 'no unexpected stderr noise during normal protocol session: ' + mcp.stderr)
  void scope
})

test('MCP tools/call status/next/handoff read-only match Web scope results with zero implicit DB/git writes', async t => {
  const {app, auth, scope, localRepo, getState, post, handoffId} = await setupMcpFixture(t, 'c09-mcp-readonly')
  const beforeCounts = tableCounts(app.db)
  const stateBefore = await getState()
  const headBefore = localRepo.head()
  const handoffsBefore = beforeCounts.continuity_handoffs

  const mcp = new McpSession(t, {env: {TALLY_HOST_URL: app.origin, TALLY_SESSION_COOKIE: auth.cookie}})
  await initMcp(mcp)
  await mcp.request('tools/list', {})

  // status matches Web GET state for same scope.
  const rStatus = await mcp.callTool('status', {projectId: scope.projectId, versionId: scope.versionId, repoId: 'r1', ref: 'main'})
  assert.equal(rStatus.error, undefined)
  assert.equal(rStatus.result.isError, false)
  assert.deepEqual(parseToolText(rStatus.result), stateBefore)

  // next matches Web POST next (ignoring per-request traceId) and Web client next cardIds.
  const rNext = await mcp.callTool('next', {projectId: scope.projectId, versionId: scope.versionId, intent: 'continue_next'})
  assert.equal(rNext.result.isError, false)
  const nextBody = parseToolText(rNext.result)
  assert.equal(nextBody.status, 'ok')
  const webNext = (await post('continuity/next', {scope: {projectId: scope.projectId, versionId: scope.versionId}, intent: 'continue_next'})).body
  assert.deepEqual(omitKeys(nextBody, ['traceId']), omitKeys(webNext, ['traceId']))

  const rNextScoped = await mcp.callTool('next', {scope: {projectId: scope.projectId, versionId: scope.versionId}, intent: {kind: 'continue_next', origin: 'button'}, lang: 'zh'})
  const webClientNext = (await post('continuity/next', {scope: {projectId: scope.projectId, versionId: scope.versionId}, intent: {kind: 'continue_next', origin: 'button'}, lang: 'zh'})).body
  assert.deepEqual(parseToolText(rNextScoped.result).cards.map(c => c.cardId), webClientNext.cards.map(c => c.cardId))

  // handoff reads existing handoff by handoffId and by task scope; equals Web GET continuity/handoff.
  const rHo = await mcp.callTool('handoff', {handoffId})
  assert.equal(rHo.result.isError, false)
  const webHo = (await httpJson(`${app.origin}/api/v1/continuity/handoff?handoffId=` + encodeURIComponent(handoffId), {headers: {cookie: auth.cookie}})).body
  assert.deepEqual(parseToolText(rHo.result), webHo)

  const rHoByTask = await mcp.callTool('handoff', {projectId: scope.projectId, versionId: scope.versionId, taskId: 'T1', phase: 'implementation'})
  assert.equal(rHoByTask.result.isError, false)
  assert.equal(parseToolText(rHoByTask.result).handoff.handoffId, handoffId)

  // MCP handoff for a task with NO handoff returns not-found error and NEVER creates a handoff.
  const rHoMissing = await mcp.callTool('handoff', {projectId: scope.projectId, versionId: scope.versionId, taskId: 'T2', phase: 'implementation'})
  assert.equal(rHoMissing.error, undefined)
  assert.equal(rHoMissing.result.isError, true, 'missing handoff must surface isError:true')
  assert.equal(parseToolText(rHoMissing.result).error.code, 'NOT_FOUND')

  const rHoNonexistentId = await mcp.callTool('handoff', {handoffId: 'ho-does-not-exist-000'})
  assert.equal(rHoNonexistentId.result.isError, true)

  // Prove zero implicit writes: DB table counts, active Snapshot and git HEAD are all untouched.
  assert.equal(tableCounts(app.db).continuity_handoffs, handoffsBefore)
  assert.deepEqual(tableCounts(app.db), beforeCounts, 'read-only MCP tools must cause zero table writes')
  assert.deepEqual(await getState(), stateBefore)
  assert.equal(localRepo.head(), headBefore)

  mcp.assertProtocolOnlyStdout()
})

test('MCP invalid args, unknown tools/methods, malformed JSON and credential-in-args never break protocol or leak secrets', async t => {
  const {app, auth, scope} = await setupMcpFixture(t, 'c09-mcp-neg')
  const beforeCounts = tableCounts(app.db)
  const mcp = new McpSession(t, {env: {TALLY_HOST_URL: app.origin, TALLY_SESSION_COOKIE: auth.cookie}})
  await initMcp(mcp)

  for (const badName of ['nonexistent_tool', 'apply', 'restore', 'preview', 'receipt', 'shell', 'dispatch', 'exec', 'continuity_apply']) {
    const r = await mcp.callTool(badName, {})
    assert.ok(r.error, 'unknown tool must return JSON-RPC error: ' + badName)
    assert.equal(r.error.code, -32602)
  }

  const secretPw = 'mcp-secret-pw-424242'
  const secretCookie = 'mcp-secret-cookie-898989'
  const invalidCalls = [
    ['status', {}],
    ['status', {projectId: 123, versionId: 'v'}],
    ['status', {projectId: 'p', versionId: 'v', unexpected: true}],
    ['status', {projectId: 'p', versionId: 'v', password: secretPw}],
    ['status', {projectId: 'p', versionId: 'v', cookie: 'tally_session=' + secretCookie}],
    ['status', {projectId: 'p', versionId: 'v', timeoutMs: -5}],
    ['next', {scope: 'not-an-object'}],
    ['handoff', {}],
    ['handoff', {projectId: 'p', versionId: 'v', taskId: 'T1'}],
    ['handoff', {handoffId: 'ho-1', mode: 'execute'}],
  ]
  for (const [name, args] of invalidCalls) {
    const r = await mcp.callTool(name, args)
    assert.ok(r.error && r.error.code === -32602, `invalid args for ${name} expected -32602, got ` + JSON.stringify(r))
  }

  for (const badArgs of ['string-instead-of-object', [1, 2], null]) {
    const r = await mcp.request('tools/call', {name: 'status', arguments: badArgs})
    assert.ok(r.error && r.error.code === -32602, 'non-object arguments must return -32602')
  }

  // Unknown JSON-RPC method with id -> -32601; notification with unknown method -> no reply.
  const unk = await mcp.request('unknown/method', {}, {id: 'm-unknown-1'})
  assert.equal(unk.id, 'm-unknown-1')
  assert.equal(unk.error.code, -32601)
  const beforeNotify = mcp.messages.length
  mcp.sendMessage({jsonrpc: '2.0', method: 'notifications/unknown-thing', params: {}})
  await new Promise(r => setTimeout(r, 120))
  assert.equal(mcp.messages.length, beforeNotify)

  // Malformed JSON line -> -32700 Parse error with id null, then subsequent valid request still works.
  mcp.sendRaw('{"jsonrpc":"2.0","id":777,"method":broken-json')
  const parseErrDeadline = Date.now() + 5000
  while (!mcp.messages.some(m => m.error && m.error.code === -32700) && Date.now() < parseErrDeadline) {
    await mcp.onLine()
  }
  const pe = mcp.messages.find(m => m.error && m.error.code === -32700)
  assert.ok(pe, 'expected -32700 parse error response')
  assert.equal(pe.id, null)

  const pingAfter = await mcp.request('ping', {}, {id: 1000})
  assert.deepEqual(pingAfter.result, {})

  // Valid call still works after malformed input and error responses.
  const okAfter = await mcp.callTool('status', {projectId: scope.projectId, versionId: scope.versionId})
  assert.equal(okAfter.result.isError, false)

  mcp.assertProtocolOnlyStdout()
  const allOutput = mcp.rawLines.join('\n') + '\n' + mcp.stderr
  assert.ok(!allOutput.includes(secretPw), 'password argument leaked')
  assert.ok(!allOutput.includes(secretCookie), 'cookie argument leaked')
  assert.ok(!allOutput.includes(auth.token), 'session token leaked')
  assert.ok(!allOutput.includes(auth.csrf), 'csrf token leaked')
  assert.deepEqual(tableCounts(app.db), beforeCounts, 'invalid/unknown MCP calls cause zero DB writes')
})

test('MCP unauthenticated and invalid/missing Host config return structured tool errors while initialize and tools/list still work', async t => {
  const {app, scope, handoffId} = await setupMcpFixture(t, 'c09-mcp-unauth')

  const cases = [
    {TALLY_HOST_URL: app.origin}, // no session at all
    {TALLY_HOST_URL: app.origin, TALLY_SESSION_COOKIE: 'tally_session=bad-token-xyz'}, // invalid session
  ]
  for (const env of cases) {
    const mcp = new McpSession(t, {env})
    await initMcp(mcp)
    const list = await mcp.request('tools/list', {})
    assert.equal(list.result.tools.length, 3)

    const calls = [
      ['status', {projectId: scope.projectId, versionId: scope.versionId}],
      ['next', {projectId: scope.projectId, versionId: scope.versionId, intent: 'continue_next'}],
      ['handoff', {handoffId}], // even with a real handoffId, unauthenticated must NOT read it
    ]
    for (const [tool, args] of calls) {
      const r = await mcp.callTool(tool, args)
      assert.equal(r.error, undefined, 'tool execution failure should be tool error result, not protocol crash')
      assert.equal(r.result.isError, true, tool + ' must be isError when unauthenticated')
      assert.equal(parseToolText(r.result).error.code, 'SESSION_REQUIRED')
    }
    mcp.assertProtocolOnlyStdout()
    assert.ok(!mcp.rawLines.join('').includes('bad-token-xyz'))
  }

  // Missing Host URL entirely: protocol handshake/list still work, tools/call returns structured error, no crash.
  const mcpNoUrl = new McpSession(t, {env: {}})
  await initMcp(mcpNoUrl)
  const listNoUrl = await mcpNoUrl.request('tools/list', {})
  assert.equal(listNoUrl.result.tools.length, 3)
  const rNoUrl = await mcpNoUrl.callTool('status', {projectId: 'p', versionId: 'v'})
  assert.equal(rNoUrl.result.isError, true)
  assert.ok(parseToolText(rNoUrl.result).error.code)
  mcpNoUrl.assertProtocolOnlyStdout()
})

test('MCP timeout on unresponsive Host returns TIMEOUT error result and server keeps serving protocol', async t => {
  const blackhole = await startBlackholeServer(t)
  const env = {TALLY_HOST_URL: blackhole.origin, TALLY_SESSION_COOKIE: 'tally_session=x', TALLY_TIMEOUT_MS: '150'}
  const mcp = new McpSession(t, {env})
  await initMcp(mcp)

  const t0 = Date.now()
  const r1 = await mcp.callTool('status', {projectId: 'p', versionId: 'v'}, {timeoutMs: 10000})
  assert.equal(r1.result.isError, true)
  assert.equal(parseToolText(r1.result).error.code, 'TIMEOUT')
  assert.ok(Date.now() - t0 < 5000)

  // Per-call timeoutMs override (non-secret numeric parameter).
  const r2 = await mcp.callTool('next', {projectId: 'p', versionId: 'v', timeoutMs: 120}, {timeoutMs: 10000})
  assert.equal(r2.result.isError, true)
  assert.equal(parseToolText(r2.result).error.code, 'TIMEOUT')

  // Server survives timeouts and answers ping and tools/list normally.
  const ping = await mcp.request('ping', {})
  assert.deepEqual(ping.result, {})
  const list = await mcp.request('tools/list', {})
  assert.equal(list.result.tools.length, 3)
  mcp.assertProtocolOnlyStdout()
})

test('MCP permissions match Web per session (read-only member, outsider, live session revocation)', async t => {
  const {app, auth, scope, post, handoffId} = await setupMcpFixture(t, 'c09-mcp-perm')
  const reader = await createAccountAndLogin(app.origin, app.db, 'reader-mcp', PASSWORD, {projectId: scope.projectId, access: 'read'})
  const outsider = await createAccountAndLogin(app.origin, app.db, 'outsider-mcp', PASSWORD, {})

  const mcpReader = new McpSession(t, {args: ['--url', app.origin], env: {TALLY_SESSION_COOKIE: reader.cookie}})
  await initMcp(mcpReader)
  const sr = await mcpReader.callTool('status', {projectId: scope.projectId, versionId: scope.versionId})
  assert.equal(sr.result.isError, false)
  assert.deepEqual(parseToolText(sr.result), (await httpJson(`${app.origin}/api/v1/continuity/state?projectId=${scope.projectId}&versionId=${scope.versionId}&repoId=r1&ref=main`, {headers: {cookie: reader.cookie}})).body)

  const hr = await mcpReader.callTool('handoff', {handoffId})
  assert.equal(hr.result.isError, false)
  assert.equal(parseToolText(hr.result).handoff.handoffId, handoffId)
  mcpReader.assertProtocolOnlyStdout()

  const mcpOut = new McpSession(t, {env: {TALLY_HOST_URL: app.origin, TALLY_SESSION_COOKIE: outsider.cookie}})
  await initMcp(mcpOut)
  const so = await mcpOut.callTool('status', {projectId: scope.projectId, versionId: scope.versionId})
  assert.equal(so.result.isError, true)
  assert.equal(parseToolText(so.result).error.code, 'NOT_FOUND')
  const hoOut = await mcpOut.callTool('handoff', {handoffId})
  assert.equal(hoOut.result.isError, true)
  assert.equal(parseToolText(hoOut.result).error.code, 'NOT_FOUND')
  mcpOut.assertProtocolOnlyStdout()

  // Live session revocation: closing session via Web DELETE makes already-running MCP lose access on next call.
  const extraSession = await loginHttp(app.origin, 'owner', PASSWORD, false)
  const mcpRevoke = new McpSession(t, {env: {TALLY_HOST_URL: app.origin, TALLY_SESSION_COOKIE: extraSession.cookie}})
  await initMcp(mcpRevoke)
  const okBefore = await mcpRevoke.callTool('status', {projectId: scope.projectId, versionId: scope.versionId})
  assert.equal(okBefore.result.isError, false)
  const closed = await fetch(`${app.origin}/api/v1/session`, {method: 'DELETE', headers: extraSession.authHeaders})
  assert.equal(closed.status, 200)
  const afterRevoke = await mcpRevoke.callTool('status', {projectId: scope.projectId, versionId: scope.versionId})
  assert.equal(afterRevoke.result.isError, true)
  assert.equal(parseToolText(afterRevoke.result).error.code, 'SESSION_REQUIRED')
  mcpRevoke.assertProtocolOnlyStdout()
  void auth
})

test('MCP status accepts scope object and credential argv flags exit non-zero with zero stdout bytes and no leak', async t => {
  const {app, auth, scope} = await setupMcpFixture(t, 'c09-mcp-extra')
  const mcp = new McpSession(t, {env: {TALLY_HOST_URL: app.origin, TALLY_SESSION_COOKIE: auth.cookie}})
  await initMcp(mcp)
  const r = await mcp.callTool('status', {scope: {projectId: scope.projectId, versionId: scope.versionId}})
  assert.equal(r.result.isError, false, JSON.stringify(r))
  const st = parseToolText(r.result)
  assert.equal(st.revision, 1)
  mcp.assertProtocolOnlyStdout()

  const {spawn} = await import('node:child_process')
  const {MCP_PATH, cleanChildEnv} = await import('./fixtures.mjs')
  const secret = 'mcp-argv-secret-777777'
  const res = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MCP_PATH, '--password=' + secret], {env: cleanChildEnv(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true})
    let stdout = '', stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', c => { stdout += c })
    child.stderr.on('data', c => { stderr += c })
    child.on('close', (code, signal) => resolve({code, signal, stdout, stderr}))
    child.on('error', reject)
    child.stdin.end()
  })
  assert.notEqual(res.code, 0)
  assert.equal(res.stdout, '', 'stdout must contain zero non-protocol bytes')
  assert.ok(!res.stderr.includes(secret), 'secret must not be echoed on stderr')
})
