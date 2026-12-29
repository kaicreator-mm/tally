import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync, writeFileSync, existsSync, mkdirSync, rmSync, lstatSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL, fileURLToPath} from 'node:url'

import {registerRoutes} from '../../../../../apps/tally-host/src/routes/index.ts'
import {createRcloneAdapter} from '../../../../../apps/tally-host/src/adapters/rclone/index.ts'
import {callElement} from '../../../../../apps/tally-host/src/continuity/exchange/elements.ts'
import {inspectExchangePackage} from '../../../../../apps/tally-host/src/continuity/exchange/package-check.ts'
import {parseHandoff} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {handoffPromptTexts, copyHandoffText, unwrapHandoffValue} from '../../../../../apps/tally-web/src/features/v220/task-detail/handoff.ts'
import {seedRegistry, taskKey, hex64} from '../../R81/C06/fixtures.mjs'
import {runProcess, freePort, httpCall, loginHttp} from '../../../journeys/r81/lib/common.mjs'
import {startStagedChild, startStagedInProcess} from '../../../journeys/r81/lib/staged-harness.mjs'
import {makeTemp, openStore, launchHttpHost, loginClient, createProjectWithVersion, makeFakeRemoteRunner, resolveRealRcloneExe, EVIDENCE_DIR} from './helpers.mjs'

const repoRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const r4Dir = new URL('../../../../../apps/tally-host/src/elements/r4/', import.meta.url)
const sha256 = b => createHash('sha256').update(b).digest('hex')

// Windows Defender/search index can transiently hold freshly copied files; startInstalled already
// verifies every file against integrity.json before importing. Retry only when the module URL exists.
async function startStagedInProcessRetry(opts) {
  let last
  for (let attempt = 0; attempt < 4; attempt++) {
    try { return await startStagedInProcess(opts) }
    catch (e) {
      last = e
      const url = e && typeof e === 'object' ? e.url : undefined
      if (e?.code !== 'ERR_MODULE_NOT_FOUND' || typeof url !== 'string' || !existsSync(fileURLToPath(url))) throw e
      await new Promise(r => setTimeout(r, 400 * (attempt + 1)))
    }
  }
  throw last
}

test('J11: production adapter and package inspection invoke all four locked R4 IDs observably; disabled exchange keeps R8.1 copy/paste handoff working', async t => {
  const calls = []
  const onElementCall = o => calls.push(o)
  const dir = makeTemp(t, 't01-j11-ids-')
  const fake = makeFakeRemoteRunner()
  fake.files.set('drive:AgentExchange/a.txt', Buffer.from('abc'))
  const adapter = createRcloneAdapter({
    executable: process.platform==='win32'?'C:\\rclone\\rclone.exe':'/opt/Host Approved/rclone', runner: fake.runner, onElementCall,
    roots: [{remoteKey: 'r', rootKey: 'k', target: 'drive:AgentExchange'}],
    stagingRoot: join(dir, 'priv'),
  })
  await adapter.probe({remoteKey: 'r', rootKey: 'k'})
  await adapter.list({remoteKey: 'r', rootKey: 'k'})

  const header = {
    packageId: 'pkg-j11', direction: 'inbox', peer: 'gemini', handoffId: 'h-j11', replyTo: null,
    scope: {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main'},
    source: {repository: 'example/demo', commit: '1'.repeat(40), tree: '2'.repeat(40)},
  }
  const files = [{path: 'a.txt', kind: 'text', data: 'abc'}]
  const built = callElement('artifact.manifest', {operation: 'build', header, files})
  const result = inspectExchangePackage({
    manifest: built.json, files, ready: {packageId: 'pkg-j11', manifestSha256: built.manifestSha256},
    expectedManifestHash: built.manifestSha256, onElementCall,
  })
  assert.equal(result.complete, true)
  const ids = new Set(calls.map(c => c.id))
  assert.deepEqual([...ids].sort(), ['agent.handoff.package', 'artifact.exchange', 'artifact.manifest', 'storage.rclone'])

  // Feature switch off: exchange probe/bind refuse cleanly while R8.1 handoff generation, readback and clipboard copy succeed.
  const storeDir = join(dir, 'store')
  const store = openStore(storeDir)
  const originsPort = await freePort()
  const origin = 'http://127.0.0.1:' + originsPort
  const repoDir = makeTemp(t, 't01-j11-git-')
  // Minimal local git repo via git CLI for continuity local source / workspacePath.
  runProcess('git', ['init', '-b', 'main'], {cwd: repoDir})
  runProcess('git', ['config', 'user.name', 'T01'], {cwd: repoDir})
  runProcess('git', ['config', 'user.email', 't01@example.test'], {cwd: repoDir})
  writeFileSync(join(repoDir, 'README.md'), 'hello t01\n')
  runProcess('git', ['add', 'README.md'], {cwd: repoDir})
  runProcess('git', ['commit', '-m', 'base'], {cwd: repoDir})

  const host = registerRoutes(store, {origin, workspacePath: () => repoDir, exchange: {enabled: false, runner: fake.runner}})
  const {serveWeb} = await import('../../../../../apps/tally-host/src/routes/http.ts')
  const server = serveWeb(host)
  server.listen(originsPort, '127.0.0.1')
  await new Promise(r => server.once('listening', r))
  t.after(async () => {
    try { await new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }) } catch {}
    try { store.close() } catch {}
  })
  const owner = await loginClient(origin, 'j11owner', true)
  const p = await createProjectWithVersion(owner, 'J11 Fallback Project')
  seedRegistry(store, {repoId: 'r1', rootRef: 'ws-main'})
  const projectsList = await owner.get('/api/v1/projects')
  const prow = projectsList.body.data.find(x => x.projectId === p.scope.projectId)
  const bound = await owner.post('/api/v1/projects/' + encodeURIComponent(p.scope.projectId) + '/bindings', {
    schemaVersion: 1, action: 'bindProject', commandId: crypto.randomUUID(), expectedRevision: prow.revision,
    scope: {kind: 'PROJECT', projectId: p.scope.projectId, versionId: null},
    payload: {repoId: 'r1', rootRef: 'ws-main', executor: 'local-codex', environment: 'local'},
  })
  assert.equal(bound.status, 202, bound.raw)

  const tk = taskKey('T1', 'implementation', p.scope.projectId, p.scope.versionId)
  const attempt = {
    schemaVersion: 1, attemptId: 'att-t01-j11', requestId: 'req-t01-j11', attemptNo: 1, claim: 'clm-t01-j11',
    target: {kind: 'TASK', key: tk}, executor: {mode: 'ci', adapterId: 'local-ci', capabilities: ['unit'], writeSet: ['src/alpha.ts']},
    profileId: 'prof-t01', profileRevision: 1, policyRevision: 1, inputDigest: hex64('t01-j11-in'), workspace: 'ws-t01',
    startedAt: '2026-12-25T11:00:00.000Z', endedAt: '2026-12-25T11:05:00.000Z', exitCode: 0, outputs: [],
  }
  store.transact(store.snapshot().revision, tx => {
    tx.run('INSERT INTO attempts(attempt_id,request_id,attempt_no,subject,project_id,version_id,phase,task_id,finished,record,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      [attempt.attemptId, attempt.requestId, attempt.attemptNo, owner.accountId, p.scope.projectId, p.scope.versionId, 'implementation', 'T1', 1, JSON.stringify(attempt), attempt.startedAt])
    return true
  })

  const offProbe = await owner.post('/api/v1/continuity/exchange/probe', {...p.scope, remoteKey: 'r', rootKey: 'k'})
  assert.ok(offProbe.status === 422 || offProbe.status === 503, offProbe.raw)
  assert.equal(offProbe.body.error.code, 'EXCHANGE_DISABLED')
  assert.ok(offProbe.body.error.next || (offProbe.body.error.actions ?? []).length)

  const ho = await owner.post('/api/v1/continuity/handoff', {scope: p.scope, taskKey: tk, revision: 0, requestId: 'ho-j11-off', mode: 'execute', lang: 'zh-CN'})
  assert.equal(ho.status, 200, ho.raw)
  // R8.1 POST /continuity/handoff returns the HandoffPackage envelope; canonical Web unwrap extracts Handoff.
  const unwrapped = unwrapHandoffValue(ho.body)
  assert.ok(unwrapped.handoff, 'R8.1 handoff package must unwrap to a valid Handoff DTO: ' + ho.raw.slice(0, 300))
  assert.equal(parseHandoff(unwrapped.handoff).ok, true)
  assert.ok(ho.body && typeof ho.body === 'object' && 'handoff' in ho.body, 'R8.1 HandoffPackage response envelope preserved')
  const back = await owner.get('/api/v1/continuity/handoff?handoffId=' + encodeURIComponent(String(unwrapped.handoff.handoffId)))
  assert.equal(back.status, 200, back.raw)
  assert.equal(unwrapHandoffValue(back.body).handoff?.handoffId, unwrapped.handoff.handoffId)
  const texts = handoffPromptTexts(unwrapped.handoff, undefined, 'zh-CN')
  let copiedText = ''
  await copyHandoffText(texts.execute, async s => { copiedText = s })
  assert.ok(copiedText.includes(tk.taskId) || copiedText.includes(ho.body.goal), 'R8.1 handoff prompt copy/paste still produces launch text')
})

test('clean offline stage rebuild is deterministic, carries locked R4 pins and five real production dirs, and staged Host matches dev probe and starts without rclone', {timeout: 600000, concurrency: false}, async t => {
  mkdirSync(EVIDENCE_DIR, {recursive: true})
  const stageParent = join(EVIDENCE_DIR, 'stage-work')
  rmSync(stageParent, {recursive: true, force: true, maxRetries: 5, retryDelay: 200})
  mkdirSync(stageParent, {recursive: true})
  const outA = join(stageParent, 'install-a')
  const outB = join(stageParent, 'install-b')

  const r1 = runProcess(process.execPath, [join(repoRoot, 'scripts/v220/package/stage.mjs'), outA], {cwd: repoRoot, timeoutMs: 300000})
  writeFileSync(join(EVIDENCE_DIR, 'stage.log'), r1.stdout + '\n--- STDERR ---\n' + r1.stderr, 'utf8')
  assert.equal(r1.status, 0, 'first stage failed: ' + r1.stderr.slice(-1200))
  const infoA = JSON.parse(r1.stdout.trim().split(/\r?\n/).at(-1))

  const r2 = runProcess(process.execPath, [join(repoRoot, 'scripts/v220/package/stage.mjs'), outB], {cwd: repoRoot, timeoutMs: 300000})
  writeFileSync(join(EVIDENCE_DIR, 'stage-rebuild.log'), r2.stdout + '\n--- STDERR ---\n' + r2.stderr, 'utf8')
  assert.equal(r2.status, 0, 'second clean stage failed: ' + r2.stderr.slice(-1200))
  const infoB = JSON.parse(r2.stdout.trim().split(/\r?\n/).at(-1))
  assert.equal(infoA.pin, infoB.pin, 'two clean stage rebuilds must produce identical package integrity pin')
  assert.equal(infoA.files, infoB.files)

  // Five Host production dependencies remain real directories, never symlinks.
  for (const name of ['@kaicreator/domain-harness', '@photostructure/sqlite', 'node-addon-api', 'node-gyp-build', 'yaml']) {
    const st = lstatSync(join(outA, 'node_modules', ...name.split('/')))
    assert.ok(st.isDirectory() && !st.isSymbolicLink(), name + ' must be real directory')
  }

  // Staged R4 runtime files match pin and source-lock byte digests and load directly from stage with no sibling checkout.
  const pin = JSON.parse(readFileSync(new URL('pin.json', r4Dir), 'utf8'))
  for (const f of pin.files) {
    const stagedBytes = readFileSync(join(outA, 'apps/tally-host/src/elements/r4', f.name))
    assert.equal(sha256(stagedBytes), f.sha256, 'staged sha256 ' + f.name)
    assert.ok(stagedBytes.equals(readFileSync(new URL(f.name, r4Dir))), 'staged bytes equal dev source bytes ' + f.name)
  }
  assert.equal(sha256(readFileSync(join(outA, 'apps/tally-host/src/elements/r4/source-lock.json'))), pin.evidence.sourceLockSha256)
  assert.ok(!existsSync(join(outA, 'apps/tally-host/src/elements/r4/contracts.d.mts')))

  const stagedIdx = await import(pathToFileURL(join(outA, 'apps/tally-host/src/elements/r4/index.mjs')).href)
  const stagedContracts = await import(pathToFileURL(join(outA, 'apps/tally-host/src/elements/r4/contracts.mjs')).href)
  const rPlan = stagedIdx.rclone({operation: 'probe', remoteKey: 'x'}, {executable: 'C:\\rclone.exe', remotes: {x: 'drive:Exchange'}})
  stagedContracts.assertContract('rclone-request-v1', rPlan, 'output')
  const h = {packageId: 'pkg-st', direction: 'inbox', peer: 'gemini', handoffId: 'h-st', replyTo: null, scope: {projectId: 'p', versionId: 'v', repoId: 'r', ref: 'main'}, source: {repository: 'a/b', commit: '1'.repeat(40), tree: '2'.repeat(40)}}
  const mBuilt = stagedIdx.manifest({operation: 'build', header: h, files: [{path: 'a.txt', data: 'abc'}]})
  stagedContracts.assertContract('manifest-request-v1', mBuilt, 'output')
  const exOut = stagedIdx.exchange({state: 'DRAFT', event: {type: 'approve'}, identity: {tenant: 't', principal: 'p', scope: h.scope, mappingVersion: '1', direction: 'outbox', peer: 'gemini', packageId: 'pkg-st'}, attempt: 1})
  stagedContracts.assertContract('exchange-request-v1', exOut, 'output')
  const hOut = stagedIdx.handoffPackage({operation: 'inspect', manifest: mBuilt.json, files: [{path: 'a.txt', data: 'abc'}], ready: {packageId: 'pkg-st', manifestSha256: mBuilt.manifestSha256}})
  assert.equal(hOut.verified, true)
  stagedContracts.assertContract('handoff-request-v1', hOut, 'output')

  // Real staged child process init/open with NO rclone and NO exchange provide: startup, R8.1 state and exchange options/mappings work; probe reports actionable UNCONFIGURED.
  const dataDir = join(stageParent, 'child-data')
  const c1 = await startStagedChild({out: outA, pin: infoA.pin, mode: 'init', dataDir})
  let c1Stopped = false
  t.after(async () => { if (!c1Stopped) { try { await c1.stop() } catch {} } })
  try {
    const login = await loginHttp(c1.origin, 'stageowner', 'password-123', true)
    assert.equal(login.status, 200)
    const auth = {cookie: login.cookie, 'x-csrf-token': login.csrf}
    const cp = await httpCall(c1.origin, 'POST', '/api/v1/projects', {headers: auth, body: {schemaVersion: 1, action: 'createProject', commandId: crypto.randomUUID(), expectedRevision: 0, scope: {kind: 'GLOBAL'}, payload: {name: 'Stage T01 Project'}}})
    assert.equal(cp.status, 202, cp.raw)
    const projectId = cp.body.evidenceRefs[0]
    const cv = await httpCall(c1.origin, 'POST', `/api/v1/projects/${encodeURIComponent(projectId)}/versions`, {headers: auth, body: {schemaVersion: 1, action: 'createVersion', commandId: crypto.randomUUID(), expectedRevision: 0, scope: {kind: 'PROJECT', projectId, versionId: null}, payload: {canonicalVersion: 'v2.2.0'}}})
    assert.equal(cv.status, 202, cv.raw)
    const versionId = cv.body.evidenceRefs[0]
    const scope = {projectId, versionId, repoId: 'r1', ref: 'main'}
    const stProbe = await httpCall(c1.origin, 'POST', '/api/v1/continuity/exchange/probe', {headers: auth, body: {...scope, remoteKey: 'none', rootKey: 'none'}})
    assert.equal(stProbe.status, 422, stProbe.raw)
    assert.equal(stProbe.body.error.code, 'UNCONFIGURED')
    assert.ok(stProbe.body.error.next || stProbe.body.error.actions.length)
    assert.ok(!stProbe.raw.includes(outA), 'installed error must not leak install path')
    const stState = await httpCall(c1.origin, 'GET', '/api/v1/continuity/state?' + new URLSearchParams(scope), {headers: {cookie: login.cookie}})
    assert.equal(stState.status, 200, stState.raw)
  } finally {
    const ex = await c1.stop()
    c1Stopped = true
    assert.equal(ex.code, 0, 'staged child init must exit cleanly')
  }

  // Reopen staged Host with injected exchange ports via startInstalled provide (embedding seam) and compare probe DTO with dev composition.
  const fake = makeFakeRemoteRunner()
  const exchangeProvide = {
    executable: process.platform==='win32'?'C:\\HostApproved\\rclone.exe':'/opt/Host Approved/rclone', runner: fake.runner,
    roots: [{remoteKey: 'drive_main', rootKey: 'exchange', label: 'Approved root', target: 'drive:AgentExchange', mode: 'readwrite'}],
    stagingRoot: join(stageParent, 'staged-private'),
  }
  const stagedHost = await startStagedInProcessRetry({out: outA, pin: infoA.pin, mode: 'open', location: dataDir, provide: () => ({exchange: exchangeProvide})})
  try {
    const login = await loginHttp(stagedHost.origin, 'stageowner', 'password-123', false)
    assert.equal(login.status, 200)
    const auth = {cookie: login.cookie, 'x-csrf-token': login.csrf}
    const listProjects = await httpCall(stagedHost.origin, 'GET', '/api/v1/projects', {headers: {cookie: login.cookie}})
    const projectId = listProjects.body.data[0].projectId
    const listVersions = await httpCall(stagedHost.origin, 'GET', `/api/v1/projects/${encodeURIComponent(projectId)}/versions`, {headers: {cookie: login.cookie}})
    const versionId = listVersions.body.data[0].versionId
    const scope = {projectId, versionId, repoId: 'r1', ref: 'main'}
    const stMappings = await httpCall(stagedHost.origin, 'GET', '/api/v1/continuity/exchange/mappings?projectId=' + encodeURIComponent(projectId), {headers: {cookie: login.cookie}})
    assert.equal(stMappings.status, 200, stMappings.raw)
    const stProbe = await httpCall(stagedHost.origin, 'POST', '/api/v1/continuity/exchange/probe', {headers: auth, body: {...scope, remoteKey: 'drive_main', rootKey: 'exchange'}})
    assert.equal(stProbe.status, 200, stProbe.raw)
    assert.match(String(stProbe.body.version), /1\.75\.1/)
    assert.ok(!stProbe.raw.includes('drive:AgentExchange'))
    assert.ok(!stProbe.raw.includes(stageParent))

    // Dev composition with identical exchange ports returns identical sanitized probe DTO (installed == dev).
    const devDir = makeTemp(t, 't01-dev-parity-')
    const devStore = openStore(join(devDir, 'data'))
    const devApp = await launchHttpHost(t, {store: devStore, exchange: exchangeProvide})
    const devOwner = await loginClient(devApp.origin, 'devowner', true)
    const devP = await createProjectWithVersion(devOwner, 'Dev Parity Project')
    const devProbe = await devOwner.post('/api/v1/continuity/exchange/probe', {...devP.scope, remoteKey: 'drive_main', rootKey: 'exchange'})
    assert.equal(devProbe.status, 200, devProbe.raw)
    const comparable = b => ({version: b.version, capabilities: b.capabilities, policy: b.policy, readOnly: b.readOnly, accessMode: b.accessMode, remoteKey: b.remoteKey, rootKey: b.rootKey})
    assert.deepEqual(comparable(stProbe.body), comparable(devProbe.body), 'installed probe DTO matches development probe DTO')

    writeFileSync(join(EVIDENCE_DIR, 'stage-pins.json'), JSON.stringify({pinA: infoA.pin, pinB: infoB.pin, files: infoA.files, equal: infoA.pin === infoB.pin}, null, 2) + '\n', 'utf8')
  } finally {
    await stagedHost.stop()
  }

  // Installed real-rclone-local probe via staged startInstalled + provide: real binary on isolated local backend.
  {
    const BS = String.fromCharCode(92)
    const realWork = join(stageParent, 'installed-real-rclone')
    const remoteRoot = join(realWork, 'remote root 本地')
    const cfgDir = join(realWork, 'cfg')
    mkdirSync(remoteRoot, {recursive: true})
    mkdirSync(cfgDir, {recursive: true})
    const cfgFile = join(cfgDir, 'rclone.conf')
    writeFileSync(cfgFile, '[t01stage]\ntype = alias\nremote = ' + remoteRoot.split(BS).join('/') + '\n', 'utf8')
    const realExe = resolveRealRcloneExe()
    const realExchange = {
      executable: realExe, configPath: cfgFile, homeDir: join(realWork, 'home'), tempDir: join(realWork, 'tmp'),
      roots: [{remoteKey: 'drive_local', rootKey: 'exchange-root', label: 'Local root', target: 't01stage:', mode: 'readwrite'}],
      stagingRoot: join(realWork, 'private-staging'),
    }
    const installedReal = await startStagedInProcessRetry({
      out: outA, pin: infoA.pin, mode: 'init', location: join(realWork, 'data'),
      provide: () => ({exchange: realExchange}),
    })
    try {
      const login = await loginHttp(installedReal.origin, 'realowner', 'password-123', true)
      assert.equal(login.status, 200)
      const auth = {cookie: login.cookie, 'x-csrf-token': login.csrf}
      const cp = await httpCall(installedReal.origin, 'POST', '/api/v1/projects', {headers: auth, body: {schemaVersion: 1, action: 'createProject', commandId: crypto.randomUUID(), expectedRevision: 0, scope: {kind: 'GLOBAL'}, payload: {name: 'Installed Real Probe'}}})
      assert.equal(cp.status, 202, cp.raw)
      const projectId = cp.body.evidenceRefs[0]
      const cv = await httpCall(installedReal.origin, 'POST', `/api/v1/projects/${encodeURIComponent(projectId)}/versions`, {headers: auth, body: {schemaVersion: 1, action: 'createVersion', commandId: crypto.randomUUID(), expectedRevision: 0, scope: {kind: 'PROJECT', projectId, versionId: null}, payload: {canonicalVersion: 'v2.2.0'}}})
      assert.equal(cv.status, 202, cv.raw)
      const versionId = cv.body.evidenceRefs[0]
      const scope = {projectId, versionId, repoId: 'r1', ref: 'main'}
      const p = await httpCall(installedReal.origin, 'POST', '/api/v1/continuity/exchange/probe', {headers: auth, body: {...scope, remoteKey: 'drive_local', rootKey: 'exchange-root'}})
      assert.equal(p.status, 200, p.raw)
      assert.match(String(p.body.version), /1\.75\.1/)
      assert.equal(p.body.policy.canWrite, true)
      assert.equal(p.body.policy.readOnly, false)
      assert.ok(!p.raw.includes(remoteRoot) && !p.raw.includes(realExe) && !p.raw.includes('t01stage:'), 'installed real probe response sanitized: ' + p.raw)

      // Compare with dev adapter/service probe against identical isolated local backend.
      const {createExchangeService} = await import('../../../../../apps/tally-host/src/continuity/exchange/service.ts')
      const {createRcloneAdapter} = await import('../../../../../apps/tally-host/src/adapters/rclone/index.ts')
      const devDir = makeTemp(t, 't01-dev-real-parity-')
      const devStore = openStore(join(devDir, 'data'))
      const devRoots = [{remoteKey: 'drive_local', rootKey: 'exchange-root', label: 'Local root', target: 't01stage:', mode: 'readwrite'}]
      const devAdapter = createRcloneAdapter({
        ...realExchange, stagingRoot: join(devDir, 'priv'), roots: devRoots,
      })
      const devService = createExchangeService({store: devStore, projects: (await import('../../../../../apps/tally-host/src/storage/index.ts')).sqlitePorts(devStore).projects, adapter: devAdapter, roots: devRoots}, {})
      devStore.transact(devStore.snapshot().revision, tx => {
        tx.run('INSERT INTO projects(project_id,source_id,record) VALUES(?,?,?)', [projectId, 'local', JSON.stringify({projectId, name: 'DevReal', binding: null, revision: 0, createdBy: 'dev', createdAt: new Date().toISOString()})])
        tx.run('INSERT INTO versions(project_id,canonical_version,version_id,record) VALUES(?,?,?,?)', [projectId, 'v2.2.0', versionId, JSON.stringify({projectId, versionId, canonicalVersion: 'v2.2.0'})])
        tx.run('INSERT INTO grants(project_id,account_id,access) VALUES(?,?,?)', [projectId, 'dev', 'write'])
        return true
      })
      const devProbe = await devService.probe(
        {request: {method: 'POST', path: '/api/v1/continuity/exchange/probe', origin: 'http://dev.local'}, traceId: 't-dev-real', actor: 'dev'},
        {...scope, remoteKey: 'drive_local', rootKey: 'exchange-root'},
      )
      const pick = b => ({version: b.version, capabilities: b.capabilities, policy: b.policy, readOnly: b.readOnly, accessMode: b.accessMode, remoteKey: b.remoteKey, rootKey: b.rootKey})
      assert.deepEqual(pick(p.body), pick(devProbe), 'installed real-rclone probe DTO equals development probe DTO')
      writeFileSync(join(EVIDENCE_DIR, 'installed-probe.json'), JSON.stringify({installed: pick(p.body), dev: pick(devProbe), equal: true}, null, 2) + '\n', 'utf8')
      devStore.close()
    } finally {
      await installedReal.stop()
    }
  }
})
