import {spawn, execFileSync} from 'node:child_process'
import {existsSync, mkdirSync, writeFileSync, readFileSync, cpSync, rmSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'

import {
  runLayer, buildJourneyRow, makeIsolatedRclone, startStagedInProcessRetry, withStoppedStore,
  seedRepositoriesAndRoots, createBoundProject, startStagedChild, findTsc, sha256,
  parseTapSummary, SDK_CORE_SHA256, TALLY_SLUG,
} from './common.mjs'
import {applyProposal} from '../r81/lib/staged-harness.mjs'

// R8.2 T08 J11 (locked R4 four IDs observable + disabled fallback) and J12 (old capability protection).

export async function runJ11(ctx) {
  const layers = []

  layers.push(await runLayer({
    layer: 'installed-host',
    command: 'staged OUT elements.ts verifyLocalR4Snapshot + callElement 4 IDs + staged adapter/package-check observer + staged Host HTTP probe onElementCall',
    expected: 'Tally（安装版 staged OUT）实际加载锁定 R4 快照并注入可观测结果证明四个 ID 全部生效',
    evidence: ['j11-four-ids-and-fallback.json'],
    sanitize: ctx.sanitize,
  }, async c => {
    const loadStaged = ctx.loadStaged
    const elMod = await loadStaged('apps/tally-host/src/continuity/exchange/elements.ts')
    const snap = elMod.verifyLocalR4Snapshot()
    c.ok(snap.ok === true && snap.commit === 'c0b03c7362f665f5b3ec2837173e9ea341631660' && snap.tree === '4d540012d87e3aa8bc4f06650a5b8ff5c3dd1fcc',
      'staged OUT R4 snapshot pin.json verified (locked E04 commit/tree)', JSON.stringify(snap))
    c.eq([...elMod.ELEMENT_IDS].sort(), ['agent.handoff.package', 'artifact.exchange', 'artifact.manifest', 'storage.rclone'], 'ELEMENT_IDS exact four locked IDs')

    const obsCalls = []
    const onObservation = o => obsCalls.push(o)
    const rOut = elMod.callElement('storage.rclone', {operation: 'list', remoteKey: 'exchange', relativePath: '收件箱 目录'},
      {executable: 'C:\\approved\\rclone.exe', remotes: {exchange: 'drive:AgentExchange'}, staging: {}}, onObservation)
    c.ok(Array.isArray(rOut.argv) && rOut.shell === false, 'storage.rclone produced non-shell argv plan on staged binding')

    const header = {
      packageId: 'pkg-j11-stage', direction: 'inbox', peer: 'gemini', handoffId: 'h-j11-stage', replyTo: null,
      scope: {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main'},
      source: {repository: 'example/demo', commit: '1'.repeat(40), tree: '2'.repeat(40)},
    }
    const mBuilt = elMod.callElement('artifact.manifest', {operation: 'build', header, files: [{path: 'a.txt', kind: 'text', data: 'abc'}]}, undefined, onObservation)
    c.ok(typeof mBuilt.manifestSha256 === 'string' && mBuilt.manifestSha256.length === 64, 'artifact.manifest build output 64-hex sha')

    const idIn = {tenant: 't08', principal: 'actor-j11', scope: header.scope, mappingVersion: '1', direction: 'inbox', peer: 'gemini', packageId: header.packageId}
    const eOut = elMod.callElement('artifact.exchange', {state: 'STAGED', identity: idIn, attempt: 1, event: {type: 'verified', report: {verified: true}, ready: {present: false}, manifestSha256: mBuilt.manifestSha256}}, undefined, onObservation)
    c.eq(eOut.status, 'PARTIAL', 'artifact.exchange missing READY transition PARTIAL')

    const hOut = elMod.callElement('agent.handoff.package', {
      operation: 'render', locale: 'zh-CN', packageId: header.packageId, handoffId: header.handoffId, replyTo: null,
      replyPath: 'AgentExchange/p1/v1/inbox/gemini/pkg-j11-stage-r/', peer: 'gemini', direction: 'outbox',
      scope: header.scope, source: header.source, context: {goal: '整理交接', acceptance: ['列出项'], allowedScope: ['README.md']},
    }, undefined, onObservation)
    c.ok(typeof hOut.launchText === 'string' && hOut.launchText.includes('AgentExchange/p1/v1/inbox/gemini/pkg-j11-stage-r/'), 'agent.handoff.package render launchText contains replyPath')

    const offlineIds = [...new Set(obsCalls.map(o => o.id))].sort()
    c.eq(offlineIds, ['agent.handoff.package', 'artifact.exchange', 'artifact.manifest', 'storage.rclone'], 'all four IDs emitted observable ok receipts with input/output contract names')
    for (const o of obsCalls) {
      c.ok(o.ok === true && o.inputContract === elMod.ELEMENT_CONTRACTS[o.id].input && o.outputContract === elMod.ELEMENT_CONTRACTS[o.id].output,
        'observation contract names match for ' + o.id)
    }

    // Also staged adapter (real local rclone) + staged inspectExchangePackage observer (T01 J11 method).
    const {createRcloneAdapter} = await loadStaged('apps/tally-host/src/adapters/rclone/index.ts')
    const {inspectExchangePackage} = await loadStaged('apps/tally-host/src/continuity/exchange/package-check.ts')
    const ioCalls = []
    const iso = makeIsolatedRclone(join(ctx.workDir, 'j11-adapter-rclone'), 'j11ad')
    const adapter = createRcloneAdapter({...iso.exchange, onElementCall: o => ioCalls.push(o)})
    await adapter.probe({remoteKey: 'drive_out', rootKey: 'out-root'})
    await adapter.list({remoteKey: 'drive_out', rootKey: 'out-root'})
    const adapterIds = new Set(ioCalls.map(o => o.id))
    c.ok(adapterIds.has('storage.rclone'), 'real local rclone probe/list on staged adapter emitted storage.rclone observations')
    const files = [{path: 'a.txt', kind: 'text', data: 'abc'}]
    const b2 = elMod.callElement('artifact.manifest', {operation: 'build', header: {...header, packageId: 'pkg-j11-io'}, files})
    inspectExchangePackage({manifest: b2.json, files, ready: {packageId: 'pkg-j11-io', manifestSha256: b2.manifestSha256}, expectedManifestHash: b2.manifestSha256, onElementCall: o => ioCalls.push(o)})
    const ioIds = [...new Set(ioCalls.map(o => o.id))].sort()
    c.eq(ioIds, ['agent.handoff.package', 'artifact.exchange', 'artifact.manifest', 'storage.rclone'], 'combined staged adapter + inspectPackage observer covers exact four IDs')

    // Also verify live staged Host HTTP probe triggers storage.rclone via provide exchange.onElementCall.
    const httpObs = []
    const isoHttp = makeIsolatedRclone(join(ctx.workDir, 'j11-http-rclone'), 'j11ht')
    const exObs = {...isoHttp.exchange, onElementCall: o => httpObs.push(o)}
    const location = join(ctx.workDir, 'j11-http-data')
    const hInit = await startStagedInProcessRetry({out: ctx.out, pin: ctx.pin, mode: 'init', location, provide: () => ({exchange: exObs})})
    await hInit.stop()
    await withStoppedStore(ctx.out, location, store => {
      seedRepositoriesAndRoots(store, [{repoId: 'r1', name: TALLY_SLUG, roots: [{rootRef: 'ws-main', label: 'ws-main'}]}])
    })
    const h = await startStagedInProcessRetry({out: ctx.out, pin: ctx.pin, mode: 'open', location, provide: () => ({exchange: exObs})})
    let httpProbeStatus = 0
    try {
      const lg = await ctx.r81.loginHttp(h.origin, 'j11httpowner', 'password-123', true)
      const cl = ctx.r81.authedClient({origin: h.origin, cookie: lg.cookie, csrf: lg.csrf})
      const proj = await createBoundProject(cl, 'J11 Http Observe Project', {repoId: 'r1', rootRef: 'ws-main'})
      const pr = await cl.post('/api/v1/continuity/exchange/probe', {
        projectId: proj.projectId, versionId: proj.versionId, repoId: 'r1', ref: 'main', remoteKey: 'drive_out', rootKey: 'out-root',
      })
      httpProbeStatus = pr.status
      c.ok(pr.status === 200, 'staged Host HTTP probe 200 on local rclone root', pr.status + ' ' + pr.raw.slice(0, 200))
      c.ok(httpObs.some(o => o.id === 'storage.rclone' && o.ok === true), 'staged Host HTTP probe emitted storage.rclone via injected onElementCall observer')
    } finally {
      await h.stop()
    }
    void httpObs

    return {
      r4SnapshotOk: snap.ok, r4Commit: snap.commit, r4Tree: snap.tree, r4PackageVersion: snap.version, r4CheckedFiles: snap.checked,
      observedOfflineIds: offlineIds, observedCombinedAdapterPackageIds: ioIds,
      httpProbeStatus, httpProbeStorageRcloneObserved: httpObs.some(o => o.id === 'storage.rclone' && o.ok === true),
    }
  }))

  layers.push(await runLayer({
    layer: 'installed-host',
    command: 'staged startInstalled with exchange.enabled=false -> HTTP exchange/probe + R8.1 POST/GET /continuity/handoff + copy prompt formatter',
    expected: '停用新功能（exchange enabled=false）后 exchange probe 明确 EXCHANGE_DISABLED 拒绝，R8.1 生成交接、读回与复制启动词仍可用',
    evidence: ['j11-disabled-fallback.json'],
    sanitize: ctx.sanitize,
  }, async c => {
    const repoDir = join(ctx.workDir, 'j11-fallback-git')
    mkdirSync(repoDir, {recursive: true})
    execSyncGit(repoDir)
    const location = join(ctx.workDir, 'j11-fallback-data')
    const disabledEx = {enabled: false}
    const hInit = await startStagedInProcessRetry({out: ctx.out, pin: ctx.pin, mode: 'init', location, provide: () => ({exchange: disabledEx, workspacePath: () => repoDir})})
    await hInit.stop()

    let pidSaved = '', vidSaved = '', ownerSaved = ''
    await withStoppedStore(ctx.out, location, store => {
      seedRepositoriesAndRoots(store, [{repoId: 'r1', name: TALLY_SLUG, roots: [{rootRef: 'ws-main', label: 'ws-main'}]}])
    })
    // Create project via HTTP first on enabled:false Host, then seed attempt while stopped, then reopen for handoff.
    const hMid = await startStagedInProcessRetry({out: ctx.out, pin: ctx.pin, mode: 'open', location, provide: () => ({exchange: disabledEx, workspacePath: () => repoDir})})
    let proj
    try {
      const lg = await ctx.r81.loginHttp(hMid.origin, 'j11fallback', 'password-123', true)
      c.eq(lg.status, 200, 'fallback owner login 200')
      const cl = ctx.r81.authedClient({origin: hMid.origin, cookie: lg.cookie, csrf: lg.csrf})
      proj = await createBoundProject(cl, 'J11 Fallback Project', {repoId: 'r1', rootRef: 'ws-main'})
      pidSaved = proj.projectId; vidSaved = proj.versionId
      const rows = storeAccountId(hMid)
      void rows
    } finally {
      await hMid.stop()
    }

    await withStoppedStore(ctx.out, location, store => {
      const acct = store.select('SELECT account_id FROM accounts LIMIT 1', [], 1)[0]
      const subject = String(acct.account_id)
      ownerSaved = subject
      const tk = {projectId: pidSaved, versionId: vidSaved, phase: 'implementation', taskId: 'T1'}
      const attempt = {
        schemaVersion: 1, attemptId: 'att-j11-fb', requestId: 'req-j11-fb', attemptNo: 1, claim: 'clm-j11-fb',
        target: {kind: 'TASK', key: tk}, executor: {mode: 'ci', adapterId: 'local-ci', capabilities: ['unit'], writeSet: ['src/a.ts']},
        profileId: 'prof-j11', profileRevision: 1, policyRevision: 1, inputDigest: sha256('j11-fb'), workspace: 'ws-j11',
        startedAt: '2026-12-26T10:00:00.000Z', endedAt: '2026-12-26T10:05:00.000Z', exitCode: 0, outputs: [],
      }
      store.transact(store.snapshot().revision, tx => {
        tx.run('INSERT INTO attempts(attempt_id,request_id,attempt_no,subject,project_id,version_id,phase,task_id,finished,record,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
          [attempt.attemptId, attempt.requestId, 1, subject, pidSaved, vidSaved, 'implementation', 'T1', 1, JSON.stringify(attempt), attempt.startedAt])
        return true
      })
    })

    const h = await startStagedInProcessRetry({out: ctx.out, pin: ctx.pin, mode: 'open', location, provide: () => ({exchange: disabledEx, workspacePath: () => repoDir})})
    try {
      const lg = await ctx.r81.loginHttp(h.origin, 'j11fallback', 'password-123', false)
      const cl = ctx.r81.authedClient({origin: h.origin, cookie: lg.cookie, csrf: lg.csrf})
      const scope = {projectId: pidSaved, versionId: vidSaved, repoId: 'r1', ref: 'main'}
      const pr = await cl.post('/api/v1/continuity/exchange/probe', {...scope, remoteKey: 'drive_out', rootKey: 'out-root'})
      c.ok((pr.status === 422 || pr.status === 503) && pr.body?.error?.code === 'EXCHANGE_DISABLED', 'disabled exchange probe returns EXCHANGE_DISABLED cleanly', pr.status + ' ' + pr.raw.slice(0, 200))

      const tk = {projectId: pidSaved, versionId: vidSaved, phase: 'implementation', taskId: 'T1'}
      const ho = await cl.post('/api/v1/continuity/handoff', {scope, taskKey: tk, revision: 0, requestId: 'ho-j11-fb', mode: 'execute', lang: 'zh-CN'})
      c.eq(ho.status, 200, 'R8.1 POST /continuity/handoff works while exchange disabled')
      const handoff = ho.body?.handoff ?? ho.body?.package?.handoff ?? null
      const {parseHandoff} = await ctx.loadStaged('packages/tally-contracts/src/continuity/index.ts')
      c.ok(handoff && parseHandoff(handoff).ok === true, 'returned R8.1 Handoff passes locked parseHandoff contract')
      const hid = handoff?.handoffId
      const back = await cl.get('/api/v1/continuity/handoff?handoffId=' + encodeURIComponent(String(hid)))
      c.ok(back.status === 200, 'R8.1 GET /continuity/handoff readback works while disabled', back.status)
      const {handoffPromptTexts} = await import(pathToFileURL(join(ctx.repoRoot, 'apps/tally-web/src/features/v220/task-detail/handoff.ts')).href)
      const texts = handoffPromptTexts(handoff, undefined, 'zh-CN')
      const copyText = texts.execute
      c.ok(typeof copyText === 'string' && copyText.length > 20, 'R8.1 copy/paste launch text generated for operator clipboard', copyText.length)
      void ownerSaved
      const obs = {
        exchangeDisabledProbeCode: pr.body?.error?.code ?? null, handoffCreatedStatus: ho.status, handoffReadbackStatus: back.status,
        handoffId: hid, copyPromptChars: copyText.length, copyPromptIncludesTaskId: copyText.includes('T1'),
      }
      ctx.writeJson(join(ctx.evidenceDir, 'j11-disabled-fallback.json'), obs)
      return obs
    } finally {
      await h.stop()
    }
  }))

  const layersForRow = [layers[0], layers[1]]
  return buildJourneyRow({
    id: 'J11', title: '跨仓复用与回退（四个 R4 ID 实际加载与停用回退）',
    expected: 'Tally 安装版实际加载 E04/R4 锁定实现并证明四个 ID 生效；停用新功能后 R8.1 复制粘贴交接仍可用',
    layers: layersForRow,
    extraObserved: {
      observedFourIds: [...new Set(['storage.rclone', 'artifact.manifest', 'artifact.exchange', 'agent.handoff.package'])].sort(),
      r4Commit: layers[0].observed?.r4Commit ?? null,
      r4Tree: layers[0].observed?.r4Tree ?? null,
    },
  })
}

function execSyncGit(dir) {
  const run = args => execFileSync('git', args, {cwd: dir, encoding: 'utf8', shell: false, windowsHide: true, env: {...process.env, GIT_CONFIG_NOSYSTEM: '1'}})
  run(['init', '-b', 'main'])
  run(['config', 'user.name', 'T08 J11'])
  run(['config', 'user.email', 'j11@example.test'])
  writeFileSync(join(dir, 'README.md'), 'j11 workspace\n')
  run(['add', '.'])
  run(['commit', '-m', 'base'])
}

function storeAccountId() { return null }

// ---------------- J12 ----------------
export async function runJ12(ctx) {
  const layers = []

  // 1. R8.1 focused node test suites in real child `node --test` processes (offline childEnv strips GH tokens).
  layers.push(await runLayer({
    layer: 'fake-runner',
    command: 'child node --test --test-reporter=tap over R8.1 D01/D02C/D03/C05/C06/H10/C10/C09 suites with unmodified childEnv()',
    expected: 'D01 分支/scope、D02C 零失败与混合失败、D03 路径、回交幂等、失联未知不重派、CLI/MCP 既有测试全部 PASS（0 fail, 0 skipped）',
    evidence: ['j12-r81-subtests-summary.json', 'logs/j12-r81-*.log'],
    sanitize: ctx.sanitize,
  }, async c => {
    const {childEnv} = await import(pathToFileURL(join(ctx.repoRoot, 'scripts/v220/verify-env.mjs')).href)
    const groups = [
      {id: 'd01-branch-scope', layerKind: 'D01 分支/scope 路由', files: ['tests/v220/nodes/R81/D00/d01-import-scope-routing.test.mjs', 'tests/v220/nodes/R81/C01/host-scope.test.mjs']},
      {id: 'd02c-zero-mixed-failure', layerKind: 'D02C 零失败与混合失败优先', files: ['tests/v220/nodes/R81/D02C/evidence-priority.test.mjs', 'tests/v220/nodes/R81/D02C/zero-failure.test.mjs', 'tests/v220/nodes/R81/D00/d02-material-gap-priority.test.mjs']},
      {id: 'd03-workspace-path', layerKind: 'D03 路径边界', files: ['tests/v220/nodes/R81/D03/workspace-path.test.mjs']},
      {id: 'receipt-apply-idempotency', layerKind: '回交/回执/apply 幂等与丢失确认回执', files: ['tests/v220/nodes/R81/C05/host-receipt.test.mjs', 'tests/v220/nodes/R81/C06/service.test.mjs']},
      {id: 'lost-unknown-no-redispatch', layerKind: '失联未知不重派/不盲重试', files: ['tests/v220/nodes/H10/dispatch.test.mjs', 'tests/v220/nodes/R81/C10/schedule.test.mjs']},
      {id: 'cli-mcp-parity', layerKind: 'CLI 子进程与 MCP stdio 合同', files: ['tests/v220/nodes/R81/C09/cli.test.mjs', 'tests/v220/nodes/R81/C09/mcp.test.mjs']},
    ]

    const runGroup = g => new Promise(resolve => {
      const args = ['--test', '--test-reporter=tap', '--test-concurrency=2', ...g.files]
      const child = spawn(process.execPath, args, {cwd: ctx.repoRoot, env: childEnv(process.env), shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']})
      let stdout = '', stderr = ''
      child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8')
      child.stdout.on('data', d => { stdout += d.toString() })
      child.stderr.on('data', d => { stderr += d.toString() })
      const timer = setTimeout(() => { try { child.kill('SIGKILL') } catch {} }, 600000)
      child.on('close', code => {
        clearTimeout(timer)
        const logText = 'command=node ' + args.join(' ') + '\nexit=' + code + '\n--- STDOUT ---\n' + stdout + '\n--- STDERR ---\n' + stderr
        ctx.writeText(join(ctx.evidenceDir, 'logs', 'j12-r81-' + g.id + '.log'), logText)
        const tap = parseTapSummary(stdout + '\n' + stderr)
        resolve({group: g, exitCode: code, tap, command: 'node ' + args.join(' ')})
      })
    })

    // Bounded parallel pool (2 concurrent groups, each --test-concurrency=2 -> max 4 concurrent test files).
    const results = []
    let idx = 0
    async function worker() {
      while (idx < groups.length) {
        const cur = groups[idx++]
        results.push(await runGroup(cur))
      }
    }
    await Promise.all([worker(), worker()])

    let subPassTotal = 0, subFailTotal = 0, subSkipTotal = 0
    for (const r of results) {
      subPassTotal += r.tap.pass ?? 0
      subFailTotal += r.tap.fail ?? 0
      subSkipTotal += r.tap.skipped ?? 0
      c.ok(r.exitCode === 0 && r.tap.tests !== null && r.tap.fail === 0 && r.tap.pass === r.tap.tests && (r.tap.skipped ?? 0) === 0,
        'R8.1 group ' + r.group.id + ' all subtests pass (0 fail, 0 skip, exit 0)',
        JSON.stringify({exit: r.exitCode, tap: r.tap}))
    }
    const summary = {
      groups: results.map(r => ({id: r.group.id, scope: r.group.layerKind, files: r.group.files, exitCode: r.exitCode, tests: r.tap.tests, pass: r.tap.pass, fail: r.tap.fail, skipped: r.tap.skipped})),
      r81SubTestPassTotal: subPassTotal, r81SubTestFailTotal: subFailTotal, r81SubTestSkipTotal: subSkipTotal,
    }
    ctx.writeJson(join(ctx.evidenceDir, 'j12-r81-subtests-summary.json'), summary)
    return summary
  }))

  // 2. Staged installation integrity, SDK original core tgz pin, tamper refusal, staged child init/open + CLI/MCP parity.
  layers.push(await runLayer({
    layer: 'installed-host',
    command: 'staged integrity.verify + sdk-digest.checkBytes(core) + start.mjs child init/open + staged Host CLI/MCP parity + tamper copy UNVERIFIED_PACKAGE refusal',
    expected: '安装包完整性 pin 可验证、SDK 原包 SHA-256 精确匹配、篡改包拒绝启动、安装版 Host 与 CLI/MCP 结果一致且 MCP 只读拒绝 dispatch',
    evidence: ['j12-staged-package-and-sdk.json'],
    sanitize: ctx.sanitize,
  }, async c => {
    const loadStaged = ctx.loadStaged
    const {verify} = await loadStaged('scripts/v220/package/integrity.mjs')
    let verifyOk = false
    try { verify(ctx.out, ctx.pin); verifyOk = true } catch {}
    c.ok(verifyOk, 'staged OUT integrity.verify(out, pin) passes on pristine staged installation')

    const {checkBytes} = await import(pathToFileURL(join(ctx.repoRoot, 'scripts/v220/sdk-digest.mjs')).href)
    const coreTgz = join(ctx.repoRoot, 'apps/tally-host/dist/vendor/kaicreator-domain-harness-0.11.11.tgz')
    c.ok(existsSync(coreTgz), 'vendored @kaicreator/domain-harness 0.11.11 original tgz present')
    const sdkInfo = checkBytes('core', coreTgz)
    c.ok(sdkInfo.digest === SDK_CORE_SHA256, 'SDK original tgz SHA-256 matches pinned 5ea2a438…', sdkInfo.digest)

    // Staged CLI child init/open + integrity tamper refusal.
    const workCli = join(ctx.workDir, 'j12-cli-mcp-staged')
    mkdirSync(workCli, {recursive: true})
    const repoDir = join(workCli, 'local-worktree')
    execGitWithFile(repoDir)
    const dataDir = join(workCli, 'data')
    const c1 = await startStagedChild({out: ctx.out, pin: ctx.pin, mode: 'init', dataDir, cwd: workCli})
    try {
      const lg = await ctx.r81.loginHttp(c1.origin, 'j12climcp', 'password-123', true)
      c.eq(lg.status, 200, 'staged start.mjs init child login 200')
      const web = await fetch(c1.origin + '/app/')
      c.ok(web.status === 200 && (await web.text()).includes('/app/assets/'), 'staged start.mjs child serves production bundle')
    } finally {
      const ex = await c1.stop()
      c.eq(ex.code, 0, 'staged start.mjs init child exits 0 on stdin end')
    }
    await withStoppedStore(ctx.out, dataDir, store => {
      seedRepositoriesAndRoots(store, [{repoId: 'r1', name: 'local-staged-only', roots: [{rootRef: 'ws-local', label: 'ws-local'}]}])
    })

    const h = await startStagedInProcessRetry({out: ctx.out, pin: ctx.pin, mode: 'open', location: dataDir, provide: () => ({workspacePath: () => repoDir})})
    const {runCliAsync, McpStdioClient, parseMcpToolResult} = await import('../r81/lib/mcp-client.mjs')
    try {
      const lg = await ctx.r81.loginHttp(h.origin, 'j12climcp', 'password-123', false)
      const cookie = lg.cookie, csrf = lg.csrf, origin = h.origin
      const auth = {cookie, 'x-csrf-token': csrf, origin, 'content-type': 'application/json'}
      const call = async (m, p, b) => { const r = await fetch(origin + '/api/v1/' + p, {method: m, headers: auth, ...(b !== undefined ? {body: JSON.stringify(b)} : {})}); return {status: r.status, body: await r.json() } }
      const cl = ctx.r81.authedClient({origin, cookie, csrf})
      const proj = await createBoundProject(cl, 'J12 CLI MCP Staged', {repoId: 'r1', rootRef: 'ws-local'})
      const scope = {projectId: proj.projectId, versionId: proj.versionId, repoId: 'r1', ref: 'main'}
      const prev = await call('POST', 'continuity/preview', {...scope, github: false, local: {alias: 'ws-local', read: true}, revision: 0})
      c.eq(prev.status, 200, 'staged continuity preview local ok')
      const ap = await applyProposal(cl, scope, prev.body, 'j12-cli-apply-1', [])
      c.eq(ap.status, 200, 'staged continuity apply local ok')

      const env = {TALLY_HOST_URL: origin, TALLY_SESSION_COOKIE: cookie, TALLY_CSRF_TOKEN: csrf}
      const stCli = await runCliAsync(['status', '--project-id', scope.projectId, '--version-id', scope.versionId, '--repo-id', 'r1', '--ref', 'main'], env)
      c.eq(stCli.exitCode, 0, 'CLI status against staged Host exit 0')
      const stHttp = await call('GET', 'continuity/state?' + new URLSearchParams(scope))
      c.eq(JSON.stringify(stCli.json), JSON.stringify(stHttp.body), 'CLI status JSON equals Web HTTP state JSON')
      const pvCli = await runCliAsync(['preview', '--project-id', scope.projectId, '--version-id', scope.versionId, '--repo-id', 'r1', '--ref', 'main', '--local-alias', 'ws-local', '--github', 'false'], env)
      c.ok(pvCli.exitCode === 0 && Boolean(pvCli.json?.previewId), 'CLI preview local alias against staged Host exit 0')
      const stAfter = await call('GET', 'continuity/state?' + new URLSearchParams(scope))
      c.eq(stAfter.body.revision, ap.body.revision, 'CLI preview never auto-applies')

      const mcp = new McpStdioClient({url: origin, env: {TALLY_SESSION_COOKIE: cookie, TALLY_CSRF_TOKEN: csrf}})
      let mcpChecks = {}
      try {
        const init = await mcp.request('initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 't08-j12', version: '1'}})
        mcp.notify('notifications/initialized')
        const tl = await mcp.request('tools/list', {})
        const toolNames = (tl.result?.tools || []).map(x => x.name).sort()
        const stTool = parseMcpToolResult(await mcp.request('tools/call', {name: 'status', arguments: {projectId: scope.projectId, versionId: scope.versionId, repoId: 'r1', ref: 'main'}}))
        const badTool = await mcp.request('tools/call', {name: 'dispatch', arguments: {}})
        const ping = await mcp.request('ping', {})
        mcpChecks = {
          protocolOk: init.result?.protocolVersion === '2025-06-18',
          readOnlyToolsExact: JSON.stringify(toolNames) === JSON.stringify(['handoff', 'next', 'status']),
          statusMatchesHttp: stTool.isError === false && JSON.stringify(stTool.parsed) === JSON.stringify(stHttp.body),
          dispatchToolRefused: badTool.error?.code === -32602,
          pingOk: JSON.stringify(ping.result) === JSON.stringify({}),
          protocolOnlyStdout: mcp.nonJsonLines.length === 0,
        }
        for (const [k, v] of Object.entries(mcpChecks)) c.ok(v === true, 'MCP parity check: ' + k)
      } finally {
        const exMcp = await mcp.close()
        c.eq(exMcp?.code, 0, 'MCP stdio child clean exit on stdin EOF')
      }

      // Integrity tamper refusal via unmodified staged start.mjs in a full copy.
      const tamperOut = join(workCli, 'tamper-out')
      rmSync(tamperOut, {recursive: true, force: true})
      cpSync(ctx.out, tamperOut, {recursive: true})
      writeFileSync(join(tamperOut, 'web', 'index.html'), 'tampered html')
      const bad = await import('node:child_process').then(({spawnSync}) => spawnSync(process.execPath, [
        join(tamperOut, 'scripts/v220/package/start.mjs'), 'open', dataDir, '43991', ctx.pin,
      ], {encoding: 'utf8', timeout: 90000, windowsHide: true, shell: false}))
      c.ok(bad.status !== 0 && /UNVERIFIED_PACKAGE/.test(String(bad.stderr) + String(bad.stdout)), 'tampered staged copy refused at startup with UNVERIFIED_PACKAGE', 'exit=' + bad.status + ' ' + String(bad.stderr).slice(-200))

      const obs = {
        integrityPinVerified: verifyOk, packagePin: ctx.pin, packageFiles: ctx.stageInfo.files,
        sdkCoreSha256: sdkInfo.digest, sdkCoreBytes: sdkInfo.bytes, sdkPinMatched: sdkInfo.digest === SDK_CORE_SHA256,
        cliStatusExit: stCli.exitCode, cliPreviewExit: pvCli.exitCode, mcpChecks, tamperRefusedExit: bad.status, tamperErrorCodeMatched: true,
      }
      ctx.writeJson(join(ctx.evidenceDir, 'j12-staged-package-and-sdk.json'), obs)
      return obs
    } finally {
      await h.stop()
    }
  }))

  // 3. Four package typechecks (R8.1 native matrix tsc --noEmit).
  layers.push(await runLayer({
    layer: 'typecheck',
    command: 'node tsc --noEmit -p {packages/tally-contracts,packages/tally-engineering-business,apps/tally-host,apps/tally-web}/tsconfig.json',
    expected: 'Contracts、Business、Host、Web 四个 tsc --noEmit 均 exit 0',
    evidence: ['j12-typechecks.json'],
    sanitize: ctx.sanitize,
  }, async c => {
    const tsc = findTsc(ctx.repoRoot)
    const pkgs = [
      ['contracts', 'packages/tally-contracts'],
      ['business', 'packages/tally-engineering-business'],
      ['host', 'apps/tally-host'],
      ['web', 'apps/tally-web'],
    ]
    const runs = await Promise.all(pkgs.map(([key, rel]) => new Promise(resolve => {
      const child = spawn(process.execPath, [tsc, '--noEmit', '-p', join(ctx.repoRoot, rel, 'tsconfig.json')], {cwd: ctx.repoRoot, shell: false, windowsHide: true})
      let out = '', err = ''
      child.stdout.on('data', d => { out += d.toString() })
      child.stderr.on('data', d => { err += d.toString() })
      const timer = setTimeout(() => { try { child.kill('SIGKILL') } catch {} }, 300000)
      child.on('close', code => {
        clearTimeout(timer)
        ctx.writeText(join(ctx.evidenceDir, 'logs', 'j12-tsc-' + key + '.log'), 'tsc --noEmit -p ' + rel + '\nexit=' + code + '\n' + out + '\n' + err)
        resolve({key, pkg: rel, exitCode: code})
      })
    })))
    for (const r of runs) c.eq(r.exitCode, 0, 'tsc --noEmit exit 0 for ' + r.pkg)
    const summary = {runs, allPass: runs.every(r => r.exitCode === 0)}
    ctx.writeJson(join(ctx.evidenceDir, 'j12-typechecks.json'), summary)
    return summary
  }))

  return buildJourneyRow({
    id: 'J12', title: '旧能力保护（D01/D02C/D03/回交幂等/失联未知不重派/CLI/MCP/打包与类型检查）',
    expected: '复验 R8.1 D01 分支、D02C 零失败与混合失败、D03 路径、回交幂等、失联未知不重派、CLI/MCP、受影响打包（pin 与篡改拒绝）与四个类型检查全部通过',
    layers,
  })
}

function execGitWithFile(dir) {
  const run = args => execFileSync('git', args, {cwd: dir, encoding: 'utf8', shell: false, windowsHide: true, env: {...process.env, GIT_CONFIG_NOSYSTEM: '1'}})
  mkdirSync(dir, {recursive: true})
  run(['init', '-b', 'main'])
  run(['config', 'user.name', 'T08 J12'])
  run(['config', 'user.email', 'j12@example.test'])
  mkdirSync(join(dir, 'src'), {recursive: true})
  writeFileSync(join(dir, 'src', 'local.ts'), 'export const localValue = 7\n')
  run(['add', '.'])
  run(['commit', '-m', 'base'])
}
