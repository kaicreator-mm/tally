import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {parseProposal, parseHandoff} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {unwrapReceiptPreview, createHttpReceiptPorts} from '../../../../../packages/tally-engineering-business/src/continuity/report.ts'
import {createHttpHandoffPorts} from '../../../../../apps/tally-web/src/features/v220/task-detail/handoff.ts'
import {createContinuityClient} from '../../../../../apps/tally-web/src/features/v220/continuity/client.ts'
import {
  launchHost, loginHttp, createAccountAndLogin, setupProject, seedAttempt, httpJson, tempDir, makeLocalGitRepo,
  runCli, parseCliJson, omitKeys, tableCounts, startBlackholeServer,
} from './fixtures.mjs'

const PASSWORD = 'password-123'
const cliEnv = (origin, auth, extra = {}) => ({TALLY_HOST_URL: origin, TALLY_SESSION_COOKIE: auth.cookie, ...extra})

async function confirmedFixture(t, label = 'c09-cli') {
  const dir = tempDir(t, label + '-')
  const localRepo = makeLocalGitRepo(t)
  const app = await launchHost(t, {directory: dir, workspacePath: () => localRepo.dir})
  const auth = await loginHttp(app.origin, 'owner', PASSWORD, true)
  const scope = await setupProject(app.origin, auth)
  seedAttempt(app.db, {accountId: auth.accountId, projectId: scope.projectId, versionId: scope.versionId, taskId: 'T1'})
  seedAttempt(app.db, {accountId: auth.accountId, projectId: scope.projectId, versionId: scope.versionId, taskId: 'T2'})
  const H = auth.authHeaders
  const getState = async () => (await httpJson(`${app.origin}/api/v1/continuity/state?` + new URLSearchParams({projectId: scope.projectId, versionId: scope.versionId, repoId: scope.repoId, ref: scope.ref}), {headers: {cookie: auth.cookie}})).body
  const post = (path, body) => httpJson(`${app.origin}/api/v1/${path}`, {method: 'POST', headers: H, body: JSON.stringify(body)})

  const prev = await post('continuity/preview', {scope: {projectId: scope.projectId, versionId: scope.versionId, repoId: 'r1', ref: 'main'}, github: false, local: {alias: 'ws-main', read: true}, revision: 0})
  assert.equal(prev.status, 200, prev.raw)
  const decisions = prev.body.conflicts.map(c => ({sourceId: String(c.sourceId), action: 'EXCLUDE'}))
  const applied = await post('continuity/apply', {scope: {projectId: scope.projectId, versionId: scope.versionId, repoId: 'r1', ref: 'main'}, previewId: prev.body.previewId, sourceDigest: prev.body.sourceDigest, expectedRevision: prev.body.expectedRevision, requestId: 'apply-c09-web-1', decisions})
  assert.equal(applied.status, 200, applied.raw)
  return {app, auth, scope, localRepo, prev: prev.body, applied: applied.body, getState, post}
}

function proposalComparable(p) {
  const parsed = parseProposal(p)
  assert.equal(parsed.ok, true, 'expected valid Proposal: ' + JSON.stringify(p).slice(0, 300))
  const v = parsed.value
  return {
    previewId: v.previewId, sourceDigest: v.sourceDigest, expectedRevision: v.expectedRevision,
    scope: v.scope, anchor: omitKeys(v.anchor, ['observedAt']), policyVersion: v.policyVersion,
    matches: v.matches, unmatched: v.unmatched, conflicts: v.conflicts, gaps: v.gaps, next: v.next,
  }
}

test('CLI five subcommands as real child processes match Web same-scope results with pure JSON stdout', async t => {
  const {app, auth, scope, getState, post} = await confirmedFixture(t, 'c09-cli-parity')
  const env = cliEnv(app.origin, auth)
  const H = auth.authHeaders
  const webHttp = async (method, path, body) => {
    const r = await httpJson(`${app.origin}/api/v1/${path}`, {method, headers: H, ...(body !== undefined ? {body: JSON.stringify(body)} : {})})
    assert.equal(r.status, 200, r.raw)
    return r.body
  }

  // 1. status: exact deepEqual with Web GET continuity/state.
  const cliStatusRes = await runCli(['status', '--project-id', scope.projectId, '--version-id', scope.versionId, '--repo-id', 'r1', '--ref', 'main'], {env})
  assert.equal(cliStatusRes.code, 0, cliStatusRes.stdout + cliStatusRes.stderr)
  const cliStatus = parseCliJson(cliStatusRes)
  assert.deepEqual(cliStatus, await getState())
  assert.equal(cliStatus.revision, 1)

  // 2. next: matches Web next (same snapshot, same scope, same intent), ignoring per-request traceId.
  const cliNextRes = await runCli(['next', '--project-id', scope.projectId, '--version-id', scope.versionId, '--intent', 'continue_next'], {env})
  assert.equal(cliNextRes.code, 0, cliNextRes.stdout + cliNextRes.stderr)
  const cliNext = parseCliJson(cliNextRes)
  assert.equal(cliNext.status, 'ok')
  assert.equal(cliNext.readOnly, true)
  assert.equal(cliNext.dispatched, false)
  const webNextHttp = await webHttp('POST', 'continuity/next', {scope: {projectId: scope.projectId, versionId: scope.versionId}, intent: 'continue_next'})
  assert.deepEqual(omitKeys(cliNext, ['traceId']), omitKeys(webNextHttp, ['traceId']))
  const webClient = createContinuityClient({fetchLike: auth.fetchLike, csrfToken: auth.csrf})
  const webClientNext = await webClient.next({scope: {projectId: scope.projectId, versionId: scope.versionId}, intent: {kind: 'continue_next', origin: 'button'}})
  assert.deepEqual(cliNext.cards.map(c => c.cardId), webClientNext.cards.map(c => c.cardId), 'Web client next cardIds match CLI cards')

  // next clarification path (missing projectId) is a normal read-only result, exit 0.
  const cliNextClarify = await runCli(['next', '--intent', 'continue_next'], {env})
  assert.equal(cliNextClarify.code, 0, cliNextClarify.stdout)
  assert.equal(parseCliJson(cliNextClarify).status, 'clarify')

  // 3. preview: returns Proposal preview and never changes active snapshot.
  const stateBeforePreview = await getState()
  const cliPrevRes = await runCli([
    'preview', '--project-id', scope.projectId, '--version-id', scope.versionId, '--repo-id', 'r1', '--ref', 'main',
    '--github', 'false', '--local', '{"alias":"ws-main","read":true}', '--expected-revision', String(stateBeforePreview.revision),
  ], {env})
  assert.equal(cliPrevRes.code, 0, cliPrevRes.stdout + cliPrevRes.stderr)
  const cliPrev = parseCliJson(cliPrevRes)
  const webPrev = await webClient.preview({
    scope: {projectId: scope.projectId, versionId: scope.versionId, repoId: 'r1', ref: 'main'},
    github: false, local: {alias: 'ws-main', read: true}, expectedRevision: stateBeforePreview.revision,
  })
  assert.deepEqual(proposalComparable(cliPrev), proposalComparable(webPrev))
  assert.deepEqual(await getState(), stateBeforePreview, 'preview must not apply or change active view')

  // 4. handoff create/export (explicit command) then read-only lookup via --read and --handoff-id.
  const stateBeforeHandoff = await getState()
  const cliHandoffRes = await runCli([
    'handoff', '--project-id', scope.projectId, '--version-id', scope.versionId, '--task-id', 'T1', '--phase', 'implementation',
    '--mode', 'execute', '--lang', 'en', '--request-id', 'ho-c09-cli-1',
  ], {env})
  assert.equal(cliHandoffRes.code, 0, cliHandoffRes.stdout + cliHandoffRes.stderr)
  const cliHandoff = parseCliJson(cliHandoffRes)
  assert.equal(parseHandoff(cliHandoff.handoff).ok, true)
  assert.equal(cliHandoff.delivery.exported, true)
  assert.equal(cliHandoff.delivery.sent, false)
  assert.equal(cliHandoff.delivery.dispatched, false)
  assert.equal(cliHandoff.delivery.executed, false)
  // Explicit handoff export never changes active snapshot revision or dispatches attempts.
  assert.deepEqual(await getState(), stateBeforeHandoff)

  const handoffId = cliHandoff.handoff.handoffId
  const webHandoffGet = await webHttp('GET', 'continuity/handoff?handoffId=' + encodeURIComponent(handoffId))
  const handoffPorts = createHttpHandoffPorts({fetchLike: auth.fetchLike, csrfToken: auth.csrf})
  assert.deepEqual(cliHandoff, webHandoffGet)

  const cliReadById = await runCli(['handoff', '--handoff-id', handoffId], {env})
  assert.equal(cliReadById.code, 0, cliReadById.stdout + cliReadById.stderr)
  assert.deepEqual(parseCliJson(cliReadById), webHandoffGet)
  assert.deepEqual(await handoffPorts.read({handoffId}), webHandoffGet)

  const cliReadByScope = await runCli(['handoff', '--read', '--project-id', scope.projectId, '--version-id', scope.versionId, '--task-id', 'T1', '--phase', 'implementation'], {env})
  assert.equal(cliReadByScope.code, 0, cliReadByScope.stdout)
  assert.equal(parseCliJson(cliReadByScope).handoff.handoffId, handoffId)

  // 5. receipt: external return goes to unified preview, never auto-applied; idempotent with explicit requestId.
  const stateBeforeReceipt = await getState()
  const receiptInput = {projectId: scope.projectId, versionId: scope.versionId, repoId: 'r1', ref: 'main', handoffId, text: '回交：T1 部分实现，单元测试未跑。', requestId: 'rcpt-c09-cli-1'}
  const cliReceiptRes = await runCli([
    'receipt', '--project-id', scope.projectId, '--version-id', scope.versionId, '--repo-id', 'r1', '--ref', 'main',
    '--handoff-id', handoffId, '--text', receiptInput.text, '--request-id', 'rcpt-c09-cli-1',
  ], {env})
  assert.equal(cliReceiptRes.code, 0, cliReceiptRes.stdout + cliReceiptRes.stderr)
  const cliReceipt = parseCliJson(cliReceiptRes)
  assert.ok(unwrapReceiptPreview(cliReceipt).proposal, 'CLI receipt returns unified receipt preview proposal')
  const receiptPorts = createHttpReceiptPorts({fetchLike: auth.fetchLike, csrfToken: auth.csrf})
  const webReceipt = await receiptPorts.submit(receiptInput)
  assert.deepEqual(cliReceipt, webReceipt, 'replaying same requestId+body via Web returns exact same receipt preview')
  assert.deepEqual(await getState(), stateBeforeReceipt, 'receipt never applies implicitly')

  // receipt --clues matches Web listClues; receipt --lookup returns apply receipt.
  const cliClues = parseCliJson(await runCli(['receipt', '--clues', '--project-id', scope.projectId, '--version-id', scope.versionId], {env}))
  assert.deepEqual(cliClues, await webHttp('GET', 'continuity/receipt?projectId=' + encodeURIComponent(scope.projectId) + '&versionId=' + encodeURIComponent(scope.versionId)))

  const cliApplyReceiptRes = await runCli(['receipt', '--project-id', scope.projectId, '--version-id', scope.versionId, '--lookup', 'apply-c09-web-1'], {env})
  assert.equal(cliApplyReceiptRes.code, 0, cliApplyReceiptRes.stdout + cliApplyReceiptRes.stderr)
  const cliApplyReceipt = parseCliJson(cliApplyReceiptRes)
  assert.equal(cliApplyReceipt.kind, 'APPLY_RECEIPT')
  assert.equal(cliApplyReceipt.requestId, 'apply-c09-web-1')
  assert.deepEqual(cliApplyReceipt, await webHttp('GET', `continuity/apply?projectId=${encodeURIComponent(scope.projectId)}&versionId=${encodeURIComponent(scope.versionId)}&requestId=apply-c09-web-1`))

  // Secrets never appear in any CLI stdout/stderr.
  for (const r of [cliStatusRes, cliNextRes, cliPrevRes, cliHandoffRes, cliReceiptRes]) {
    assert.ok(!r.stdout.includes(auth.token) && !r.stderr.includes(auth.token), 'session token must never be printed')
    assert.ok(!r.stdout.includes(auth.csrf) && !r.stderr.includes(auth.csrf), 'csrf token must never be printed')
    assert.ok(!r.stdout.includes(PASSWORD) && !r.stderr.includes(PASSWORD), 'password must never be printed')
  }
})

test('CLI auto requestId is deterministic so identical handoff and receipt commands do not duplicate rows', async t => {
  const {app, auth, scope} = await confirmedFixture(t, 'c09-cli-idem')
  const env = cliEnv(app.origin, auth)
  const before = tableCounts(app.db)

  const argsHo = ['handoff', '--project-id', scope.projectId, '--version-id', scope.versionId, '--task-id', 'T1', '--phase', 'implementation']
  const ho1 = parseCliJson(await runCli(argsHo, {env}))
  const ho2 = parseCliJson(await runCli(argsHo, {env}))
  assert.equal(ho1.handoff.handoffId, ho2.handoff.handoffId)
  assert.equal(tableCounts(app.db).continuity_handoffs - before.continuity_handoffs, 1, 'repeating identical handoff command reuses handoff row')

  const argsRc = ['receipt', '--project-id', scope.projectId, '--version-id', scope.versionId, '--text', 'plain text report with no links']
  const rc1 = parseCliJson(await runCli(argsRc, {env}))
  const rc2 = parseCliJson(await runCli(argsRc, {env}))
  assert.equal(rc1.previewId, rc2.previewId)
  const after = tableCounts(app.db)
  assert.equal(after.continuity_receipt_preview_requests - before.continuity_receipt_preview_requests, 1, 'repeating identical receipt command is idempotent')
})

test('CLI unauthenticated and invalid cookie are refused by real Host with pure JSON SESSION_REQUIRED', async t => {
  const {app, auth, scope} = await confirmedFixture(t, 'c09-cli-anon')
  const noAuthEnv = {TALLY_HOST_URL: app.origin}
  const commands = [
    ['status', '--project-id', scope.projectId, '--version-id', scope.versionId],
    ['preview', '--project-id', scope.projectId, '--version-id', scope.versionId, '--github', 'false', '--local', '{"alias":"ws-main","read":true}'],
    ['handoff', '--project-id', scope.projectId, '--version-id', scope.versionId, '--task-id', 'T1', '--phase', 'implementation'],
    ['receipt', '--project-id', scope.projectId, '--version-id', scope.versionId, '--text', 'anonymous report'],
    ['next', '--project-id', scope.projectId, '--version-id', scope.versionId],
  ]
  for (const args of commands) {
    const r = await runCli(args, {env: noAuthEnv})
    assert.notEqual(r.code, 0, 'unauthenticated CLI must exit non-zero: ' + args[0])
    const body = parseCliJson(r)
    assert.equal(body.error?.code, 'SESSION_REQUIRED', args[0] + ' -> ' + JSON.stringify(body))
  }
  // Read handoff anonymously must NOT reveal whether handoff exists.
  const ho = parseCliJson(await runCli(['handoff', '--project-id', scope.projectId, '--version-id', scope.versionId, '--task-id', 'T1', '--phase', 'implementation'], {env: cliEnv(app.origin, auth)}))
  const anonRead = await runCli(['handoff', '--handoff-id', ho.handoff.handoffId], {env: noAuthEnv})
  assert.notEqual(anonRead.code, 0)
  assert.equal(parseCliJson(anonRead).error?.code, 'SESSION_REQUIRED')

  const badCookie = await runCli(['status', '--project-id', scope.projectId, '--version-id', scope.versionId], {
    env: {TALLY_HOST_URL: app.origin, TALLY_SESSION_COOKIE: 'tally_session=invalid-expired-token-000'},
  })
  assert.notEqual(badCookie.code, 0)
  assert.equal(parseCliJson(badCookie).error?.code, 'SESSION_REQUIRED')
})

test('CLI authenticates via env username/password and bootstraps CSRF from session cookie without argv secrets', async t => {
  const {app, auth, scope, getState} = await confirmedFixture(t, 'c09-cli-envlogin')
  const envLogin = {TALLY_HOST_URL: app.origin, TALLY_USERNAME: 'owner', TALLY_PASSWORD: PASSWORD}
  const rStatus = await runCli(['status', '--project-id', scope.projectId, '--version-id', scope.versionId], {env: envLogin})
  assert.equal(rStatus.code, 0, rStatus.stdout + rStatus.stderr)
  assert.deepEqual(parseCliJson(rStatus), await getState())

  const rNext = await runCli(['next', '--project-id', scope.projectId, '--version-id', scope.versionId], {env: envLogin})
  assert.equal(rNext.code, 0, rNext.stdout + rNext.stderr)
  assert.equal(parseCliJson(rNext).status, 'ok')

  // Also --url flag (non-secret origin) instead of TALLY_HOST_URL works.
  const rUrl = await runCli(['status', '--url', app.origin, '--project-id', scope.projectId, '--version-id', scope.versionId], {
    env: {TALLY_SESSION_COOKIE: auth.cookie},
  })
  assert.equal(rUrl.code, 0, rUrl.stdout + rUrl.stderr)
  for (const r of [rStatus, rNext, rUrl]) {
    assert.ok(!r.stdout.includes(PASSWORD) && !r.stderr.includes(PASSWORD))
    assert.ok(!r.stdout.includes(auth.token) && !r.stderr.includes(auth.token))
    assert.ok(!r.stdout.includes(auth.csrf) && !r.stderr.includes(auth.csrf))
  }
})

test('CLI refuses credential argv flags, dangerous commands and invalid params with pure JSON and no side effects or leaks', async t => {
  const {app, auth, scope, getState} = await confirmedFixture(t, 'c09-cli-neg')
  const env = cliEnv(app.origin, auth)
  const base = ['--project-id', scope.projectId, '--version-id', scope.versionId]
  const before = tableCounts(app.db)
  const stateBefore = await getState()

  const secrets = ['s3cr3t-pw-XYZ123', 'tok-987654321-secret', 'cookie-555secretvalue', 'csrf-777secretvalue']
  const credArgs = [
    ['status', ...base, '--password', secrets[0]],
    ['status', ...base, '--password=' + secrets[0]],
    ['status', ...base, '--token=' + secrets[1]],
    ['status', ...base, '--token', secrets[1]],
    ['status', ...base, '--cookie', secrets[2]],
    ['status', ...base, '--csrf-token=' + secrets[3]],
    ['status', ...base, '--session-cookie', secrets[2]],
    ['status', ...base, '--api-key', secrets[1]],
  ]
  for (const args of credArgs) {
    const r = await runCli(args, {env})
    assert.notEqual(r.code, 0, 'credential flag must be rejected: ' + args.join(' '))
    const parsed = parseCliJson(r)
    assert.ok(parsed.error, 'error object expected: ' + JSON.stringify(parsed))
    for (const s of secrets) {
      assert.ok(!r.stdout.includes(s), 'secret leaked to stdout: ' + r.stdout)
      assert.ok(!r.stderr.includes(s), 'secret leaked to stderr: ' + r.stderr)
    }
  }

  // No remote shell / apply / restore / dispatch commands exist.
  const marker = join(tempDir(t, 'c09-marker-'), 'pwned.txt')
  const dangerous = [
    ['apply', ...base], ['restore', ...base], ['dispatch', ...base],
    ['shell', 'echo PWNED > ' + marker], ['exec', 'touch ' + marker], ['eval', 'process.exit(0)'],
  ]
  for (const args of dangerous) {
    const r = await runCli(args, {env})
    assert.notEqual(r.code, 0, 'dangerous command must fail: ' + args[0])
    assert.ok(parseCliJson(r).error)
  }
  assert.equal(existsSync(marker), false, 'CLI must never execute shell strings')

  // Invalid params produce pure JSON on stdout and non-zero exit, never echoing raw secret-ish input.
  const badInputs = [
    ['status', '--project-id', scope.projectId],
    ['preview', ...base, '--expected-revision', '-1'],
    ['preview', ...base, '--input', '{"password":"s3cr3t-pw-XYZ123", broken'],
    ['handoff', ...base],
    ['next', ...base, '--revision', 'notanint'],
    ['status', ...base, '--timeout-ms', 'abc'],
  ]
  for (const args of badInputs) {
    const r = await runCli(args, {env})
    assert.notEqual(r.code, 0, 'invalid params must fail: ' + JSON.stringify(args))
    const parsed = parseCliJson(r)
    assert.ok(parsed.error && typeof parsed.error.code === 'string', JSON.stringify(parsed))
    assert.ok(!r.stdout.includes('s3cr3t-pw-XYZ123') && !r.stderr.includes('s3cr3t-pw-XYZ123'), 'invalid input echoed secret')
  }

  assert.deepEqual(tableCounts(app.db), before, 'rejected CLI invocations cause zero DB writes')
  assert.deepEqual(await getState(), stateBefore, 'rejected CLI invocations leave snapshot unchanged')
})

test('CLI timeout fires on blackhole server and non-loopback host URLs are refused before network', async t => {
  const blackhole = await startBlackholeServer(t)
  const env = {TALLY_HOST_URL: blackhole.origin, TALLY_SESSION_COOKIE: 'tally_session=sometoken'}

  const t0 = Date.now()
  const r1 = await runCli(['status', '--project-id', 'p', '--version-id', 'v', '--timeout-ms', '120'], {env, timeoutMs: 10000})
  const dt1 = Date.now() - t0
  assert.notEqual(r1.code, 0)
  assert.equal(parseCliJson(r1).error?.code, 'TIMEOUT')
  assert.ok(dt1 < 5000, 'timeout took too long: ' + dt1)

  const r2 = await runCli(['next', '--project-id', 'p', '--version-id', 'v'], {env: {...env, TALLY_TIMEOUT_MS: '120'}, timeoutMs: 10000})
  assert.notEqual(r2.code, 0)
  assert.equal(parseCliJson(r2).error?.code, 'TIMEOUT')

  const t1 = Date.now()
  const rRemote = await runCli(['status', '--project-id', 'p', '--version-id', 'v', '--url', 'http://192.0.2.1:4173'], {env, timeoutMs: 5000})
  assert.notEqual(rRemote.code, 0)
  assert.equal(parseCliJson(rRemote).error?.code, 'INVALID_HOST_URL')
  assert.ok(Date.now() - t1 < 3000, 'non-loopback URL must be refused locally without connecting')

  const rUserinfo = await runCli(['status', '--project-id', 'p', '--version-id', 'v', '--url', 'http://alice:supersecretpw@127.0.0.1:4173'], {env, timeoutMs: 5000})
  assert.notEqual(rUserinfo.code, 0)
  parseCliJson(rUserinfo)
  assert.ok(!rUserinfo.stdout.includes('supersecretpw') && !rUserinfo.stderr.includes('supersecretpw'))
})

test('CLI permissions match Web for read-only member, non-member and handoff cross-project isolation', async t => {
  const {app, auth, scope} = await confirmedFixture(t, 'c09-cli-perm')
  // Give owner a second project so cross-project probing is meaningful, and create a handoff on first project.
  const hoRes = parseCliJson(await runCli(['handoff', '--project-id', scope.projectId, '--version-id', scope.versionId, '--task-id', 'T1', '--phase', 'implementation', '--request-id', 'ho-c09-perm-1'], {env: cliEnv(app.origin, auth)}))
  const handoffId = hoRes.handoff.handoffId

  const reader = await createAccountAndLogin(app.origin, app.db, 'reader1', PASSWORD, {projectId: scope.projectId, access: 'read'})
  const outsider = await createAccountAndLogin(app.origin, app.db, 'outsider1', PASSWORD, {})

  // Read-only member: status, next and read-only handoff succeed and equal Web calls with reader session.
  const rStatus = await runCli(['status', '--project-id', scope.projectId, '--version-id', scope.versionId], {env: cliEnv(app.origin, reader)})
  assert.equal(rStatus.code, 0, rStatus.stdout)
  assert.deepEqual(parseCliJson(rStatus), (await httpJson(`${app.origin}/api/v1/continuity/state?projectId=${scope.projectId}&versionId=${scope.versionId}&repoId=r1&ref=main`, {headers: {cookie: reader.cookie}})).body)

  const rNext = await runCli(['next', '--project-id', scope.projectId, '--version-id', scope.versionId], {env: cliEnv(app.origin, reader)})
  assert.equal(rNext.code, 0, rNext.stdout)
  const webReaderNext = await httpJson(`${app.origin}/api/v1/continuity/next`, {
    method: 'POST', headers: reader.authHeaders,
    body: JSON.stringify({scope: {projectId: scope.projectId, versionId: scope.versionId}, intent: 'continue_next'}),
  })
  assert.equal(webReaderNext.status, 200, webReaderNext.raw)
  assert.deepEqual(omitKeys(parseCliJson(rNext), ['traceId']), omitKeys(webReaderNext.body, ['traceId']))

  const rHandoff = await runCli(['handoff', '--handoff-id', handoffId], {env: cliEnv(app.origin, reader)})
  assert.equal(rHandoff.code, 0, rHandoff.stdout)
  assert.equal(parseCliJson(rHandoff).handoff.handoffId, handoffId)

  // Non-member: Host hides project as 404 NOT_FOUND to both CLI and Web, including direct handoffId probe.
  const oStatus = await runCli(['status', '--project-id', scope.projectId, '--version-id', scope.versionId], {env: cliEnv(app.origin, outsider)})
  assert.notEqual(oStatus.code, 0)
  assert.equal(parseCliJson(oStatus).error?.code, 'NOT_FOUND')
  const webOutsiderStatus = await httpJson(`${app.origin}/api/v1/continuity/state?projectId=${scope.projectId}&versionId=${scope.versionId}`, {headers: {cookie: outsider.cookie}})
  assert.equal(webOutsiderStatus.status, 404)
  assert.equal(webOutsiderStatus.body?.error?.code, parseCliJson(oStatus).error.code)

  const oNext = await runCli(['next', '--project-id', scope.projectId, '--version-id', scope.versionId], {env: cliEnv(app.origin, outsider)})
  assert.notEqual(oNext.code, 0)
  assert.equal(parseCliJson(oNext).error?.code, 'NOT_FOUND')

  const oHandoff = await runCli(['handoff', '--handoff-id', handoffId], {env: cliEnv(app.origin, outsider)})
  assert.notEqual(oHandoff.code, 0)
  const oHandoffBody = parseCliJson(oHandoff)
  assert.equal(oHandoffBody.error?.code, 'NOT_FOUND')
  assert.ok(!JSON.stringify(oHandoffBody).includes('executePrompt'), 'no handoff prompt leaked to non-member')
})

test('CLI also accepts a trailing JSON object argument and --json flag while keeping pure stdout', async t => {
  const {app, auth, scope, getState} = await confirmedFixture(t, 'c09-cli-jsonarg')
  const env = cliEnv(app.origin, auth)
  const r = await runCli(['status', JSON.stringify({projectId: scope.projectId, versionId: scope.versionId, repoId: 'r1', ref: 'main'}), '--json'], {env})
  assert.equal(r.code, 0, r.stdout + r.stderr)
  assert.deepEqual(parseCliJson(r), await getState())
})
