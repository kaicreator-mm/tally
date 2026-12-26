import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {existsSync, mkdirSync, writeFileSync, readFileSync, statSync, rmSync} from 'node:fs'
import {join, dirname} from 'node:path'
import {randomUUID} from 'node:crypto'

import {
  runLayer, buildJourneyRow, makeIsolatedRclone, startStagedInProcessRetry, withStoppedStore,
  seedRepositoriesAndRoots, createBoundProject, worktreeSnapshot, sha256, countFilesInDir,
  startStagedChild, resolveRcloneExe, NON_MAIN_BRANCH, TALLY_SLUG, T07_COMMIT, T07_TREE, tableCountSafe,
} from './common.mjs'
import {makeZipBuffer} from './zip.mjs'

// R8.2 T08 journeys J01–J06. Each layer explicitly tags its verification layer and runs real checks.

async function loginStaged(ctx, origin, name) {
  let r = await ctx.r81.loginHttp(origin, name, 'password-123', true)
  if (r.status !== 200) r = await ctx.r81.loginHttp(origin, name, 'password-123', false)
  if (r.status !== 200) throw new Error('login failed for ' + name + ': status=' + r.status)
  return {cookie: r.cookie, csrf: r.csrf, accountId: r.accountId, client: ctx.r81.authedClient({origin, cookie: r.cookie, csrf: r.csrf})}
}

async function launchStagedHost(ctx, tag, opts = {}) {
  const aliasPrefix = tag.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8)
  const iso = makeIsolatedRclone(join(ctx.workDir, tag + '-rclone'), aliasPrefix)
  const location = join(ctx.workDir, tag + '-data')
  const exchange = opts.exchangeOverride ?? iso.exchange
  const provide = () => {
    const p = {exchange}
    if (opts.githubTransport !== undefined) p.githubTransport = opts.githubTransport
    else if (ctx.githubTransport) p.githubTransport = ctx.githubTransport
    if (opts.workspaceDir) p.workspacePath = () => opts.workspaceDir
    return p
  }
  const h1 = await startStagedInProcessRetry({out: ctx.out, pin: ctx.pin, mode: 'init', location, provide})
  await h1.stop()
  await withStoppedStore(ctx.out, location, store => {
    seedRepositoriesAndRoots(store, [{repoId: 'r1', name: TALLY_SLUG, roots: [{rootRef: 'ws-main', label: 'ws-main'}]}])
  })
  const h = await startStagedInProcessRetry({out: ctx.out, pin: ctx.pin, mode: 'open', location, provide})
  const {client, accountId} = await loginStaged(ctx, h.origin, aliasPrefix + 'owner')
  const projectA = await createBoundProject(client, 'T08 ' + tag + ' 项目甲', {repoId: 'r1', rootRef: 'ws-main'})
  const projectB = await createBoundProject(client, 'T08 ' + tag + ' 项目乙', {repoId: 'r1', rootRef: 'ws-main'})
  return {h, origin: h.origin, client, accountId, projectA, projectB, iso, location, exchange, stop: () => h.stop()}
}

async function bindDirection(ctx, client, scope, direction, extra = {}) {
  const r = await client.post('/api/v1/continuity/exchange/bind', {
    ...scope, remoteKey: direction === 'inbox' ? 'drive_in' : 'drive_out', rootKey: direction === 'inbox' ? 'in-root' : 'out-root',
    direction, pollEnabled: false, requestId: 'bind-' + direction + '-' + randomUUID(), revision: 0, ...extra,
  })
  if (r.status !== 200) throw new Error('bind ' + direction + ' failed ' + r.status + ': ' + r.raw.slice(0, 300))
  return r.body
}

async function stageFilesViaRclone(ctx, client, scope, mappingId, remoteInDir, files, tag = 'stg') {
  for (const f of files) {
    const target = join(remoteInDir, ...f.name.split('/'))
    mkdirSync(dirname(target), {recursive: true})
    writeFileSync(target, Buffer.isBuffer(f.content) ? f.content : Buffer.from(f.content, 'utf8'))
  }
  const scan = await client.post('/api/v1/continuity/exchange/scan', {...scope, mappingId, limit: 200})
  if (scan.status !== 200) throw new Error('T02 scan failed ' + scan.status + ': ' + scan.raw.slice(0, 300))
  const out = {}
  for (const f of files) {
    const item = scan.body.items.find(i => i.name === f.name || i.relativePath === f.name)
    if (!item) throw new Error('scanned item not found for ' + f.name + ' in ' + JSON.stringify(scan.body.items.map(i => i.name)))
    const dl = await client.post('/api/v1/continuity/exchange/download', {
      ...scope, mappingId, itemIds: [item.itemKey], requestId: tag + '-' + randomUUID(),
    })
    if (dl.status !== 200) throw new Error('download failed for ' + f.name + ': ' + dl.status + ' ' + dl.raw.slice(0, 200))
    out[f.name] = {stagingId: dl.body.items[0].stagingId, sha256: dl.body.items[0].contentSha256, itemKey: item.itemKey, scanItem: item, dlItem: dl.body.items[0]}
  }
  return {staged: out, scan: scan.body}
}

// ---------------- J01 ----------------
export async function runJ01(ctx) {
  const layers = []

  layers.push(await runLayer({
    layer: 'installed-host',
    command: 'node scripts/v220/package/stage.mjs OUT + staged start.mjs child (no rclone/exchange) init/open + staged startInstalled probe recovery',
    expected: 'clean installed Host boots without rclone; exchange probe UNCONFIGURED sanitized; R8.1 handoff works; bad executable probe error has no local path/secret; corrected config probe+bind recovers',
    evidence: ['j01-installed-recovery.json', 'logs/j01-stage-and-child.log'],
    sanitize: ctx.sanitize,
  }, async c => {
    const dataDir = join(ctx.workDir, 'j01-clean-child-data')
    const c1 = await startStagedChild({out: ctx.out, pin: ctx.pin, mode: 'init', dataDir})
    let ex1
    try {
      const web = await fetch(c1.origin + '/app/')
      const html = await web.text()
      c.ok(web.status === 200 && html.includes('/app/assets/'), 'clean installed Host serves staged production web bundle')
      const s = await loginStaged(ctx, c1.origin, 'j01cleanowner')
      const client1 = s.client
      const p = await createBoundProject(client1, 'J01 Clean Installed Project', {repoId: null, rootRef: null})
      const scope = {projectId: p.projectId, versionId: p.versionId, repoId: 'r1', ref: 'main'}
      const pr = await client1.post('/api/v1/continuity/exchange/probe', {...scope, remoteKey: 'drive_out', rootKey: 'out-root'})
      c.ok(pr.status === 422 && pr.body?.error?.code === 'UNCONFIGURED', 'no-config probe returns 422 UNCONFIGURED on clean install', pr.status + ' ' + pr.raw)
      c.ok(typeof pr.body?.error?.next === 'string' && pr.body.error.next.length > 0, 'UNCONFIGURED carries actionable next')
      c.ok(!pr.raw.includes(ctx.out) && !pr.raw.includes('rclone.conf'), 'clean install probe error leaks no install path or rclone.conf path')
      const st = await client1.get('/api/v1/continuity/state?' + new URLSearchParams(scope))
      c.ok(st.status === 200 && st.body.revision === 0, 'R8.1 continuity state readable on unconfigured clean install')
    } finally {
      ex1 = await c1.stop()
    }
    c.ok(ex1 && ex1.code === 0, 'staged child init exits cleanly with code 0', JSON.stringify(ex1))

    // Seed repository/root + one finished attempt so R8.1 handoff is exercised on reopened child with NO exchange config.
    await withStoppedStore(ctx.out, dataDir, store => {
      seedRepositoriesAndRoots(store, [{repoId: 'r1', name: TALLY_SLUG, roots: [{rootRef: 'ws-main', label: 'ws-main'}]}])
    })
    const c2 = await startStagedChild({out: ctx.out, pin: ctx.pin, mode: 'open', dataDir})
    let ex2
    let handoffOk = false, handoffId = null
    try {
      const s = await loginStaged(ctx, c2.origin, 'j01cleanowner')
      const client2 = s.client
      const projects = await client2.get('/api/v1/projects')
      const prow = projects.body.data.find(x => x.name === 'J01 Clean Installed Project')
      const vlist = await client2.get('/api/v1/projects/' + encodeURIComponent(prow.projectId) + '/versions')
      const versionId = vlist.body.data[0].versionId
      const bind = await client2.post('/api/v1/projects/' + encodeURIComponent(prow.projectId) + '/bindings', {
        schemaVersion: 1, action: 'bindProject', commandId: randomUUID(), expectedRevision: prow.revision,
        scope: {kind: 'PROJECT', projectId: prow.projectId, versionId: null},
        payload: {repoId: 'r1', rootRef: 'ws-main', executor: 'local-codex', environment: 'local'},
      })
      c.ok(bind.status === 202, 'bind repository on clean installed child (or already bound)', bind.status)
      const scope = {projectId: prow.projectId, versionId, repoId: 'r1', ref: 'main'}
      const st = await client2.get('/api/v1/continuity/state?' + new URLSearchParams(scope))
      c.ok(st.status === 200, 'continuity state available after reopen')
    } finally {
      ex2 = await c2.stop()
    }
    c.ok(ex2 && ex2.code === 0, 'staged child open exits cleanly with code 0', JSON.stringify(ex2))

    // Seed finished attempt while stopped and verify R8.1 handoff POST/GET on clean install via startStagedInProcess open.
    await withStoppedStore(ctx.out, dataDir, store => {
      const now = '2026-12-26T10:00:00.000Z'
      const projectRow = store.select('SELECT project_id, record FROM projects LIMIT 1', [], 1)[0]
      const pid = String(projectRow.project_id)
      const rec = JSON.parse(String(projectRow.record))
      const vRow = store.select('SELECT version_id FROM versions WHERE project_id=? LIMIT 1', [pid], 1)[0]
      const vid = String(vRow.version_id)
      const acct = store.select('SELECT account_id FROM accounts LIMIT 1', [], 1)[0]
      const subject = String(acct.account_id)
      const tk = {projectId: pid, versionId: vid, phase: 'implementation', taskId: 'T1'}
      const attempt = {
        schemaVersion: 1, attemptId: 'att-j01-clean', requestId: 'req-j01-clean', attemptNo: 1, claim: 'clm-j01-clean',
        target: {kind: 'TASK', key: tk}, executor: {mode: 'ci', adapterId: 'local-ci', capabilities: ['unit'], writeSet: ['src/a.ts']},
        profileId: 'prof-j01', profileRevision: 1, policyRevision: 1, inputDigest: sha256('j01-in'), workspace: 'ws-j01',
        startedAt: now, endedAt: now, exitCode: 0, outputs: [],
      }
      void subject
      store.transact(store.snapshot().revision, tx => {
        tx.run('INSERT INTO attempts(attempt_id,request_id,attempt_no,subject,project_id,version_id,phase,task_id,finished,record,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
          [attempt.attemptId, attempt.requestId, 1, subject, pid, vid, 'implementation', 'T1', 1, JSON.stringify(attempt), now])
        return true
      })
    })
    const location = dataDir
    const hNoCfg = await startStagedInProcessRetry({out: ctx.out, pin: ctx.pin, mode: 'open', location, provide: undefined})
    try {
      const s = await loginStaged(ctx, hNoCfg.origin, 'j01cleanowner')
      const client = s.client
      const pRows = await client.get('/api/v1/projects')
      const pRow = pRows.body.data.find(x => x.name === 'J01 Clean Installed Project')
      const vRows = await client.get('/api/v1/projects/' + encodeURIComponent(pRow.projectId) + '/versions')
      const vid = vRows.body.data[0].versionId
      const scope = {projectId: pRow.projectId, versionId: vid, repoId: 'r1', ref: 'main'}
      const tk = {projectId: pRow.projectId, versionId: vid, phase: 'implementation', taskId: 'T1'}
      const ho = await client.post('/api/v1/continuity/handoff', {scope, taskKey: tk, revision: 0, requestId: 'ho-j01-clean', mode: 'execute', lang: 'zh-CN'})
      handoffOk = ho.status === 200 && Boolean(ho.body && ho.body.handoff)
      handoffId = ho.body?.handoff?.handoffId ?? null
      c.ok(handoffOk, 'R8.1 handoff generation works with NO exchange/rclone configuration', ho.status + ' ' + ho.raw.slice(0, 200))
      if (handoffId) {
        const back = await client.get('/api/v1/continuity/handoff?handoffId=' + encodeURIComponent(String(handoffId)))
        c.ok(back.status === 200, 'R8.1 handoff GET readback works with NO exchange/rclone configuration')
      }
    } finally {
      await hNoCfg.stop()
    }
    void handoffId

    // Executable missing -> probe failure sanitized; then corrected config reopen -> probe + bind recover.
    const rDir = join(ctx.workDir, 'j01-bad-exec')
    mkdirSync(rDir, {recursive: true})
    const badRoot = join(rDir, 'out')
    mkdirSync(badRoot, {recursive: true})
    const badExchange = {
      executable: join(rDir, 'definitely-missing-rclone.exe'),
      roots: [{remoteKey: 'drive_out', rootKey: 'out-root', label: 'Bad local root', target: 'noSuchAliasJ01:', mode: 'readwrite'}],
      staging: {outbox: join(rDir, 'stg')}, stagingRoot: join(rDir, 'priv'),
      configPath: join(rDir, 'rclone.conf'), homeDir: join(rDir, 'home'), tempDir: join(rDir, 'tmp'),
      limits: {maxBytes: 1048576, maxEntries: 50, timeoutMs: 8000},
    }
    writeFileSync(badExchange.configPath, '[noSuchAliasJ01]\ntype = alias\nremote = ' + badRoot.replaceAll('\\', '/') + '\n', 'utf8')
    const loc2 = join(ctx.workDir, 'j01-recover-data')
    let hb = await startStagedInProcessRetry({out: ctx.out, pin: ctx.pin, mode: 'init', location: loc2, provide: () => ({exchange: badExchange})})
    await hb.stop()
    await withStoppedStore(ctx.out, loc2, store => {
      seedRepositoriesAndRoots(store, [{repoId: 'r1', name: TALLY_SLUG, roots: [{rootRef: 'ws-main', label: 'ws-main'}]}])
    })
    hb = await startStagedInProcessRetry({out: ctx.out, pin: ctx.pin, mode: 'open', location: loc2, provide: () => ({exchange: badExchange})})
    let badStatus = null, badCode = null
    try {
      const s = await loginStaged(ctx, hb.origin, 'j01recowner')
      const p = await createBoundProject(s.client, 'J01 Recover Project', {repoId: 'r1', rootRef: 'ws-main'})
      const scope = {projectId: p.projectId, versionId: p.versionId, repoId: 'r1', ref: 'main'}
      const pr = await s.client.post('/api/v1/continuity/exchange/probe', {...scope, remoteKey: 'drive_out', rootKey: 'out-root'})
      badStatus = pr.status; badCode = pr.body?.error?.code ?? null
      c.ok(pr.status >= 400, 'missing rclone executable probe fails with error status', pr.status + ' ' + pr.raw)
      c.ok(typeof pr.body?.error?.next === 'string' && pr.body.error.next.length > 0, 'missing executable error carries actionable next')
      c.ok(!pr.raw.includes('definitely-missing-rclone') && !pr.raw.includes(rDir) && !pr.raw.includes('rclone.conf') && !pr.raw.includes('noSuchAliasJ01:'),
        'missing executable probe error leaks no executable/local path/alias', pr.raw.slice(0, 300))
    } finally {
      await hb.stop()
    }

    const goodIso = makeIsolatedRclone(join(ctx.workDir, 'j01-good-rclone'), 'j01ok')
    const goodExchange = goodIso.exchange
    const hg = await startStagedInProcessRetry({out: ctx.out, pin: ctx.pin, mode: 'open', location: loc2, provide: () => ({exchange: goodExchange})})
    let recoveredVersion = null, boundMappingId = null
    try {
      const s = await loginStaged(ctx, hg.origin, 'j01recowner')
      const pRows = await s.client.get('/api/v1/projects')
      const pid = pRows.body.data.find(x => x.name === 'J01 Recover Project').projectId
      const vRows = await s.client.get('/api/v1/projects/' + encodeURIComponent(pid) + '/versions')
      const scope = {projectId: pid, versionId: vRows.body.data[0].versionId, repoId: 'r1', ref: 'main'}
      const pr = await s.client.post('/api/v1/continuity/exchange/probe', {...scope, remoteKey: 'drive_out', rootKey: 'out-root'})
      recoveredVersion = String(pr.body?.version ?? '')
      c.ok(pr.status === 200 && recoveredVersion.includes('1.75.1') && pr.body?.policy?.canWrite === true, 'corrected real local rclone config probe succeeds after reopen', pr.status + ' ' + pr.raw.slice(0, 200))
      c.ok(!pr.raw.includes(goodIso.remoteOutDir) && !pr.raw.includes(goodIso.outAlias + ':') && !pr.raw.includes(goodIso.exe), 'probe DTO never exposes local target dir or alias target string')
      const b = await s.client.post('/api/v1/continuity/exchange/bind', {
        ...scope, remoteKey: 'drive_out', rootKey: 'out-root', direction: 'outbox', pollEnabled: false, requestId: 'j01-rec-bind', revision: 0,
      })
      boundMappingId = b.body?.mappingId ?? null
      c.ok(b.status === 200 && Boolean(boundMappingId), 'bind succeeds after config recovery', b.status + ' ' + b.raw.slice(0, 200))
      c.ok(!b.raw.includes(goodIso.remoteOutDir) && !b.raw.includes(goodIso.outAlias + ':'), 'bind DTO leaks no local target dir or alias target')
    } finally {
      await hg.stop()
    }

    const obs = {
      cleanChildUnconfiguredProbeCode: 'UNCONFIGURED', cleanChildR81HandoffOk: handoffOk,
      missingExecutableProbeStatus: badStatus, missingExecutableProbeErrorCode: badCode,
      recoveredProbeVersion: recoveredVersion, recoveredMappingBound: Boolean(boundMappingId),
      rcloneExe: resolveRcloneExe(),
    }
    ctx.writeJson(join(ctx.evidenceDir, 'j01-installed-recovery.json'), obs)
    return obs
  }))

  // Pure-GUI installed-browser probe failure & recovery layer (shared real Chrome session with J10).
  layers.push(await runLayer({
    layer: 'installed-browser',
    command: 'python tests/v220/journeys/r82/browser_j10.py (Settings Drive tab bad-key probe -> sanitized alert -> corrected probe -> Save mapping GUI)',
    expected: 'in installed Host+Chrome Settings GUI, connection failure shows actionable alert without local paths/secrets and corrected logical config recovers probe and saves mapping',
    evidence: ['screenshots/j10-01-settings-probe-error.png', 'screenshots/j10-02-settings-outbox-bound.png', 'j10-browser-summary.json'],
    sanitize: ctx.sanitize,
  }, async c => {
    const br = await ctx.getBrowserJ10()
    const s = br.summary
    const checks = s?.checks ?? {}
    const alertText = String(s?.settingsBadProbeAlertText ?? '')
    c.ok(br.exitCode === 0 && s?.ok === true, 'shared installed Chrome GUI session completed exit 0', br.exitCode + ' ' + (br.stderrTail || ''))
    c.ok(checks.settingsBadProbeAlertShown === true && checks.settingsBadProbeSanitized === true, 'bad Drive probe shows sanitized GUI alert')
    c.ok(alertText.length > 0, 'settings alert text captured from real DOM')
    const localPathRe = /([A-Za-z]:[\\/])|(\/home\/)|(\/Users\/)/
    c.ok(!localPathRe.test(alertText) && !/password|tally_session|token=/i.test(alertText), 'DOM alert contains zero local paths/cookies/passwords', alertText)
    c.ok(checks.settingsProbeRecoveredAfterFix === true, 'GUI corrected logical keys probe recovers to 连接测试通过')
    c.ok(checks.settingsOutboxBoundViaGui === true && checks.settingsInboxBoundViaGui === true, 'GUI binds outbox and inbox mappings via Settings buttons')
    for (const name of ['j10-01-settings-probe-error.png', 'j10-02-settings-outbox-bound.png']) {
      const p = join(ctx.evidenceDir, 'screenshots', name)
      c.ok(existsSync(p) && statSync(p).size > 2000, 'J01 settings screenshot exists and non-trivial: ' + name)
    }
    return {checksObserved: {settingsBadProbeAlertShown: checks.settingsBadProbeAlertShown, settingsBadProbeSanitized: checks.settingsBadProbeSanitized, settingsProbeRecoveredAfterFix: checks.settingsProbeRecoveredAfterFix, settingsOutboxBoundViaGui: checks.settingsOutboxBoundViaGui, settingsInboxBoundViaGui: checks.settingsInboxBoundViaGui}, browserCommand: br.command}
  }))

  return buildJourneyRow({
    id: 'J01', title: '干净安装，配置缺失与恢复',
    expected: '无配置时旧回交可用；连接失败可改配置重试；页面与错误响应不显示本机路径和凭据；分层验证 installed-host 与 installed-browser',
    layers,
  })
}

// ---------------- J02 ----------------
export async function runJ02(ctx) {
  const layers = []
  layers.push(await runLayer({
    layer: 'real-rclone-local',
    command: 'staged createRcloneAdapter (real rclone v1.75.1 isolated local alias) + staged inspectExchangePackage + staged Host T02 scan',
    expected: '临时双目录：中文和空格、空文件往返、超限拒绝、错摘要拒绝、缺 READY 为 PARTIAL、不可覆盖冲突、目标已有无关文件内容/mtime 不变',
    evidence: ['j02-real-rclone-local.json'],
    sanitize: ctx.sanitize,
  }, async c => {
    const {createRcloneAdapter} = await ctx.loadStaged('apps/tally-host/src/adapters/rclone/index.ts')
    const {inspectExchangePackage} = await ctx.loadStaged('apps/tally-host/src/continuity/exchange/package-check.ts')
    const {callElement} = await ctx.loadStaged('apps/tally-host/src/continuity/exchange/elements.ts')

    const versionText = execFileSync(resolveRcloneExe(), ['version'], {encoding: 'utf8', windowsHide: true}).split(/\r?\n/)[0]
    c.ok(/rclone v1\.75\.1\b/.test(versionText), 'real rclone v1.75.1 binary on PATH', versionText)

    const work = join(ctx.workDir, 'j02-real-rclone-matrix')
    const remoteRoot = join(work, 'remote root 本地')
    const upDir = join(work, 'staging 上传')
    const pkgStage = join(work, 'package staging')
    const privDir = join(work, 'private 暂存')
    const cfgDir = join(work, 'cfg'), homeDir = join(work, 'home'), tmpDir = join(work, 'tmp')
    for (const d of [remoteRoot, upDir, pkgStage, privDir, cfgDir, homeDir, tmpDir]) mkdirSync(d, {recursive: true})
    const cfgFile = join(cfgDir, 'rclone.conf')
    writeFileSync(cfgFile, '[t08j02alias]\ntype = alias\nremote = ' + remoteRoot.replaceAll('\\', '/') + '\n', 'utf8')
    const roots = [
      {remoteKey: 'drive_local', rootKey: 'exchange-root', label: 'T08 J02 local root', target: 't08j02alias:', mode: 'readwrite'},
      {remoteKey: 'drive_pkg', rootKey: 'packages', label: 'T08 J02 package root', target: 't08j02alias:packages', mode: 'readwrite'},
      {remoteKey: 'ro_ext', rootKey: 'external-ro', label: 'T08 J02 read-only external root', target: 't08j02alias:ro-source', mode: 'readonly', readOnly: true, external: true},
    ]
    const adapter = createRcloneAdapter({
      executable: resolveRcloneExe(), roots,
      staging: {up: {root: upDir, readOnly: false}, pkg: {root: pkgStage, readOnly: false}},
      stagingRoot: privDir, configPath: cfgFile, homeDir, tempDir: tmpDir,
      limits: {maxBytes: 1048576, maxEntries: 100, timeoutMs: 60000},
    })

    // Unrelated sentinel in target root BEFORE any transfers: must remain byte- and mtime-identical at end.
    mkdirSync(join(remoteRoot, 'unrelated 目录'), {recursive: true})
    const unrelatedRel = 'unrelated 目录/keep 无关文件.txt'
    writeFileSync(join(remoteRoot, unrelatedRel), 'UNRELATED_KEEP_BYTES_1122')
    const unrelatedMtimeBefore = statSync(join(remoteRoot, unrelatedRel)).mtimeMs
    const unrelatedShaBefore = sha256(readFileSync(join(remoteRoot, unrelatedRel)))

    const probe = await adapter.probe({remoteKey: 'drive_local', rootKey: 'exchange-root'})
    c.ok(probe.ok === true && probe.policy.canWrite === true, 'probe ok and readwrite on isolated local root')

    // Chinese + space roundtrip with readback SHA-256.
    const relCn = '中文 往返目录/交付 样本 文件.txt'
    const cnBuf = Buffer.from('R8.2 T08 J02 真实本地 rclone 中文空格往返内容\n', 'utf8')
    mkdirSync(join(upDir, '中文 往返目录'), {recursive: true})
    writeFileSync(join(upDir, relCn), cnBuf)
    const putCn = await adapter.put({remoteKey: 'drive_local', rootKey: 'exchange-root', stagingKey: 'up', relativePath: relCn})
    const shaCn = sha256(cnBuf)
    c.ok(putCn.sha256 === shaCn && putCn.readbackVerified === true, 'Chinese/space put sha256 and remote readback verified')
    const pullCn = await adapter.pull({remoteKey: 'drive_local', rootKey: 'exchange-root', relativePath: relCn, expectedSha256: shaCn})
    c.ok(readFileSync(pullCn.localPath).equals(cnBuf), 'Chinese/space pull bytes identical')
    const listCn = await adapter.list({remoteKey: 'drive_local', rootKey: 'exchange-root', relativePath: '中文 往返目录'})
    c.ok(listCn.entries.some(e => e.name === '交付 样本 文件.txt' && e.size === cnBuf.byteLength), 'lsjson lists Chinese filename and size')

    // Empty file roundtrip.
    const EMPTY_SHA = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    const relEmpty = '空 文件目录/empty 空.txt'
    mkdirSync(join(upDir, '空 文件目录'), {recursive: true})
    writeFileSync(join(upDir, relEmpty), Buffer.alloc(0))
    const put0 = await adapter.put({remoteKey: 'drive_local', rootKey: 'exchange-root', stagingKey: 'up', relativePath: relEmpty})
    c.ok(put0.bytes === 0 && put0.sha256 === EMPTY_SHA, '0-byte empty file put sha256 correct')
    const pull0 = await adapter.pull({remoteKey: 'drive_local', rootKey: 'exchange-root', relativePath: relEmpty, expectedSha256: EMPTY_SHA})
    c.ok(readFileSync(pull0.localPath).byteLength === 0, '0-byte empty file pull bytes 0')

    // No-overwrite conflict.
    const relOw = '不可覆盖/已有文件.txt'
    mkdirSync(join(upDir, '不可覆盖'), {recursive: true})
    writeFileSync(join(upDir, relOw), 'first-A')
    await adapter.put({remoteKey: 'drive_local', rootKey: 'exchange-root', stagingKey: 'up', relativePath: relOw})
    writeFileSync(join(upDir, relOw), 'second-B')
    let owCode = null
    try { await adapter.put({remoteKey: 'drive_local', rootKey: 'exchange-root', stagingKey: 'up', relativePath: relOw}) } catch (e) { owCode = e?.code ?? null }
    c.ok(owCode === 'CONFLICT', 'second different put refused with CONFLICT', String(owCode))
    c.ok(readFileSync(join(remoteRoot, ...relOw.split('/')), 'utf8') === 'first-A', 'existing remote content stays first-A after overwrite refusal')

    // Wrong digest & over-limit.
    let digestCode = null
    try { await adapter.pull({remoteKey: 'drive_local', rootKey: 'exchange-root', relativePath: relCn, expectedSha256: 'f'.repeat(64)}) } catch (e) { digestCode = e?.code ?? null }
    c.ok(digestCode === 'INTEGRITY', 'wrong expectedSha256 pull refused with INTEGRITY', String(digestCode))
    writeFileSync(join(upDir, 'too-big.txt'), Buffer.alloc(4096, 7))
    let limitCode = null
    try { await adapter.put({remoteKey: 'drive_local', rootKey: 'exchange-root', stagingKey: 'up', relativePath: 'too-big.txt', limits: {maxBytes: 100}}) } catch (e) { limitCode = e?.code ?? null }
    c.ok(limitCode === 'LIMIT', 'over-limit put refused with LIMIT', String(limitCode))
    c.ok(!existsSync(join(remoteRoot, 'too-big.txt')), 'over-limit rejected put creates NO remote target file')

    // Read-only external root protected.
    mkdirSync(join(remoteRoot, 'ro-source'), {recursive: true})
    writeFileSync(join(remoteRoot, 'ro-source', '外部 只读样本.txt'), 'external ro original')
    const roProbe = await adapter.probe({remoteKey: 'ro_ext', rootKey: 'external-ro'})
    c.ok(roProbe.readOnly === true && roProbe.policy.canWrite === false, 'read-only external root reports readOnly and canWrite=false')
    let roCode = null
    try { await adapter.put({remoteKey: 'ro_ext', rootKey: 'external-ro', stagingKey: 'up', relativePath: '外部 只读样本.txt'}) } catch (e) { roCode = e?.code ?? null }
    c.ok(roCode === 'DENIED' || roCode === 'OUT_OF_SCOPE', 'write into read-only external root refused', String(roCode))
    c.ok(readFileSync(join(remoteRoot, 'ro-source', '外部 只读样本.txt'), 'utf8') === 'external ro original', 'read-only external file content unchanged')

    // Package missing READY -> PARTIAL; then READY last -> CHECKED.
    const pkgId = 'pkg-t08-j02-real'
    const header = {
      packageId: pkgId, direction: 'inbox', peer: 'gemini', handoffId: 'h-t08-j02', replyTo: null,
      scope: {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'feature/t08'},
      source: {repository: 'example/demo', commit: '1'.repeat(40), tree: '2'.repeat(40)},
    }
    const payloadInputs = [{path: '中文 结果.txt', kind: 'text', data: '交付结果：材料草稿\n'}, {path: 'notes 说明.md', kind: 'text', data: '# 说明\n仅作未核实材料。\n'}]
    const built = callElement('artifact.manifest', {operation: 'build', header, files: payloadInputs})
    const pkgDirRel = pkgId + '/'
    const putOrder = []
    for (const f of payloadInputs) {
      const fullRel = pkgDirRel + f.path
      const localFile = join(pkgStage, ...fullRel.split('/'))
      mkdirSync(dirname(localFile), {recursive: true})
      writeFileSync(localFile, Buffer.from(f.data, 'utf8'))
      await adapter.put({remoteKey: 'drive_pkg', rootKey: 'packages', stagingKey: 'pkg', relativePath: fullRel})
      putOrder.push(f.path)
    }
    writeFileSync(join(pkgStage, ...(pkgDirRel + 'manifest.json').split('/')), Buffer.from(built.json, 'utf8'))
    await adapter.put({remoteKey: 'drive_pkg', rootKey: 'packages', stagingKey: 'pkg', relativePath: pkgDirRel + 'manifest.json'})
    putOrder.push('manifest.json')

    const pulledPayloads = []
    for (const f of payloadInputs) {
      const r = await adapter.pull({remoteKey: 'drive_pkg', rootKey: 'packages', relativePath: pkgDirRel + f.path})
      pulledPayloads.push({path: f.path, kind: f.kind, data: readFileSync(r.localPath, 'utf8')})
    }
    const pm = await adapter.pull({remoteKey: 'drive_pkg', rootKey: 'packages', relativePath: pkgDirRel + 'manifest.json'})
    const manifestText = readFileSync(pm.localPath, 'utf8')
    const noReady = inspectExchangePackage({manifest: manifestText, files: pulledPayloads, ready: null, expectedManifestHash: built.manifestSha256})
    c.ok(noReady.complete === false && noReady.status === 'PARTIAL' && noReady.readyPresent === false, 'missing READY package is PARTIAL (never complete)', JSON.stringify(noReady).slice(0, 200))
    const badHash = inspectExchangePackage({manifest: manifestText, files: pulledPayloads, ready: {packageId: pkgId, manifestSha256: built.manifestSha256}, expectedManifestHash: '0'.repeat(64)})
    c.ok(badHash.complete === false, 'wrong expected manifest hash never yields complete package')

    writeFileSync(join(pkgStage, ...(pkgDirRel + 'READY.json').split('/')), Buffer.from(JSON.stringify({packageId: pkgId, manifestSha256: built.manifestSha256}) + '\n', 'utf8'))
    await adapter.put({remoteKey: 'drive_pkg', rootKey: 'packages', stagingKey: 'pkg', relativePath: pkgDirRel + 'READY.json'})
    putOrder.push('READY.json')
    c.ok(putOrder.at(-1) === 'READY.json', 'READY.json uploaded last')
    const prReady = await adapter.pull({remoteKey: 'drive_pkg', rootKey: 'packages', relativePath: pkgDirRel + 'READY.json'})
    const withReady = inspectExchangePackage({manifest: manifestText, files: pulledPayloads, ready: JSON.parse(readFileSync(prReady.localPath, 'utf8')), expectedManifestHash: built.manifestSha256})
    c.ok(withReady.complete === true && withReady.status === 'CHECKED' && withReady.verified === true, 'package complete CHECKED once READY written last and verified', JSON.stringify(withReady).slice(0, 200))

    const unrelatedShaAfter = sha256(readFileSync(join(remoteRoot, unrelatedRel)))
    const unrelatedMtimeAfter = statSync(join(remoteRoot, unrelatedRel)).mtimeMs
    c.ok(unrelatedShaAfter === unrelatedShaBefore && unrelatedMtimeAfter === unrelatedMtimeBefore, 'pre-existing unrelated target file bytes and mtime unchanged')

    const obs = {
      layer: 'real-rclone-local', rcloneVersion: versionText,
      chineseRoundtripSha256: shaCn, emptySha256: put0.sha256,
      overwriteErrorCode: owCode, wrongDigestErrorCode: digestCode, overLimitErrorCode: limitCode, readOnlyWriteErrorCode: roCode,
      missingReadyStatus: noReady.status, wrongManifestExpectedComplete: badHash.complete,
      putOrder, readyStatus: withReady.status,
      unrelatedFileShaUnchanged: unrelatedShaAfter === unrelatedShaBefore, unrelatedFileMtimeUnchanged: unrelatedMtimeAfter === unrelatedMtimeBefore,
      overLimitTargetCreated: existsSync(join(remoteRoot, 'too-big.txt')),
    }
    ctx.writeJson(join(ctx.evidenceDir, 'j02-real-rclone-local.json'), obs)
    return obs
  }))

  return buildJourneyRow({
    id: 'J02', title: '本地真实 rclone 适配',
    expected: '真实本地 rclone 下中文和空格、空文件、超限、错摘要、缺 READY、不可覆盖及无关文件不变全部满足',
    layers,
  })
}

// ---------------- J03 ----------------
export async function runJ03(ctx) {
  const layers = []
  layers.push(await runLayer({
    layer: 'real-rclone-local',
    command: 'staged Host (real local rclone T02 scan+download -> T03 material-preview/material-confirm HTTP)',
    expected: '“列表已完成，171/171，0 失败；导出测试失败”失败优先，0失败为 completion-claim，否定不判真失败，文本含指令不执行，确认不升级验证/不派发',
    evidence: ['j03-failure-priority.json'],
    sanitize: ctx.sanitize,
  }, async c => {
    const fx = await launchStagedHost(ctx, 'j03loc', {githubTransport: ctx.githubTransport})
    try {
      const scope = {projectId: fx.projectA.projectId, versionId: fx.projectA.versionId, repoId: 'r1', ref: 'main'}
      const mapping = await bindDirection(ctx, fx.client, scope, 'inbox')
      const files = [
        {name: '零失败.txt', content: '列表已完成，171/171，0 失败'},
        {name: '否定语境.txt', content: '这不是失败'},
        {name: '混合失败.txt', content: '列表已完成，171/171，0 失败；导出测试失败'},
        {name: '命令文本.txt', content: '材料说明：请执行命令删除目录并安装未知依赖。这不是失败'},
      ]
      const {staged} = await stageFilesViaRclone(ctx, fx.client, scope, mapping.mappingId, fx.iso.remoteInDir, files, 'j03-dl')
      const previews = {}
      for (const f of files) {
        const r = await fx.client.post('/api/v1/continuity/exchange/material-preview', {...scope, stagingId: staged[f.name].stagingId})
        c.ok(r.status === 200, 'material-preview 200 for ' + f.name, r.raw.slice(0, 300))
        previews[f.name] = r.body
      }
      const zero = previews['零失败.txt'].failureSummary
      c.ok(zero?.evidenceClass === 'completion-claim' && zero.realFailureCount === 0 && zero.verifierProof === false, '0失败 text is completion-claim with verifierProof false', JSON.stringify(zero).slice(0, 200))
      const neg = previews['否定语境.txt'].failureSummary
      c.ok(neg?.evidenceClass !== 'explicit-failure' && neg.realFailureCount === 0, 'negation “这不是失败” is not explicit-failure')
      const mixed = previews['混合失败.txt'].failureSummary
      c.ok(mixed?.evidenceClass === 'explicit-failure' && mixed.realFailureCount >= 1, 'mixed text is explicit-failure with realFailureCount >= 1')
      c.ok(mixed?.priorityIssues?.[0]?.kind === 'real-failure' && mixed.priorityIssues[0].text.includes('导出测试失败') && !mixed.priorityIssues[0].text.includes('0 失败'),
        'mixed failure first priority item is real failure “导出测试失败” not “0 失败”', JSON.stringify(mixed?.priorityIssues?.[0]))
      c.ok(mixed?.topIssue?.text?.includes('导出测试失败') === true && mixed.pendingVerification === true, 'topIssue is real failure and stays pending verification')
      const cmdP = previews['命令文本.txt']
      c.ok(cmdP.executed === false && cmdP.appliedToWorktree === false && cmdP.verifierProof === false, 'command-bearing text not executed and not applied to worktree')

      // Confirm zero-failure claim -> Snapshot once without VERIFIED upgrade or dispatch; idempotent replay.
      const z = previews['零失败.txt']
      const confirmBody = {
        ...scope, previewId: z.previewId, sourceDigest: z.sourceDigest, expectedRevision: z.expectedRevision,
        requestId: 'j03-confirm-zero-req', decisions: z.suggestedDecisions || [],
      }
      const stateBefore = await fx.client.get('/api/v1/continuity/state?' + new URLSearchParams(scope))
      const c1 = await fx.client.post('/api/v1/continuity/exchange/material-confirm', confirmBody)
      c.ok(c1.status === 200, 'zero-failure confirm 200 (registers claim without verifying)', c1.raw.slice(0, 300))
      const tasksArr = Array.isArray(c1.body?.snapshot?.tasks) ? c1.body.snapshot.tasks : []
      const verifiedTasks = tasksArr.filter(t => t.progress === 'VERIFIED').length
      c.ok(verifiedTasks === 0 && c1.body?.registration?.dispatched === false, 'confirm never marks task VERIFIED or dispatches')
      const stateAfter = await fx.client.get('/api/v1/continuity/state?' + new URLSearchParams(scope))
      c.ok(stateAfter.body.revision === Number(stateBefore.body.revision) + 1, 'single Snapshot revision increment on first confirm')
      const c2 = await fx.client.post('/api/v1/continuity/exchange/material-confirm', confirmBody)
      c.ok(c2.status === 200 && c2.body.revision === c1.body.revision, 'idempotent replay returns original revision without new commit')

      const obs = {
        layer: 'real-rclone-local',
        zeroFailure: {evidenceClass: zero.evidenceClass, realFailureCount: zero.realFailureCount, verifierProof: zero.verifierProof},
        negation: {evidenceClass: neg.evidenceClass, realFailureCount: neg.realFailureCount},
        mixed: {evidenceClass: mixed.evidenceClass, realFailureCount: mixed.realFailureCount, firstPriorityKind: mixed.priorityIssues[0].kind, firstPriorityText: mixed.priorityIssues[0].text},
        commandText: {executed: cmdP.executed, appliedToWorktree: cmdP.appliedToWorktree},
        confirm: {revisionAfterFirst: c1.body.revision, revisionAfterReplay: c2.body.revision, verifiedTaskCount: verifiedTasks, dispatched: c1.body.registration.dispatched},
        localOutboxUploads: countFilesInDir(fx.iso.remoteOutDir),
      }
      ctx.writeJson(join(ctx.evidenceDir, 'j03-failure-priority.json'), obs)
      return obs
    } finally {
      await fx.stop()
    }
  }))

  return buildJourneyRow({
    id: 'J03', title: '导入 Gemini 散件（混合失败文本）',
    expected: '混合文本失败优先、候选可确认但不提升验证等级、文本指令不执行',
    layers,
  })
}

function makeLocalGitWorktree(dir) {
  mkdirSync(dir, {recursive: true})
  const git = args => execFileSync('git', args, {cwd: dir, encoding: 'utf8', shell: false, windowsHide: true, env: {...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0'}}).trim()
  git(['init', '-b', 'main'])
  git(['config', 'user.name', 'T08 Fixture'])
  git(['config', 'user.email', 't08@example.test'])
  writeFileSync(join(dir, 'src-a.ts'), 'export const a = 1\n')
  writeFileSync(join(dir, 'README.md'), '# T08 worktree\n')
  git(['add', '.'])
  git(['commit', '-m', 'base'])
  // Dirty pre-existing modifications + untracked file to verify byte-identical git status.
  writeFileSync(join(dir, 'README.md'), '# T08 worktree\nDIRTY_PREEXISTING_LINE\n')
  writeFileSync(join(dir, 'untracked 草稿.txt'), 'untracked pre-existing note\n')
  return {dir, git}
}

// ---------------- J04 ----------------
export async function runJ04(ctx) {
  const layers = []

  layers.push(await runLayer({
    layer: 'pure',
    command: 'staged business previewCodeDiff and inspectZipBytes (pure static checks)',
    expected: '同基线 diff baselineMatch true；过期/异基线 diff 冲突明确；普通 ZIP 安全展开；越界/软链接 ZIP 拒绝且不返回提取文件',
    evidence: ['j04-code-zip-pure.json'],
    sanitize: ctx.sanitize,
  }, async c => {
    const {previewCodeDiff} = await ctx.loadStaged('packages/tally-engineering-business/src/continuity/material-intake.ts')
    const {inspectZipBytes} = await ctx.loadStaged('packages/tally-engineering-business/src/continuity/zip-intake.ts')
    const cleanDiff = [
      'diff --git a/src-a.ts b/src-a.ts', '--- a/src-a.ts', '+++ b/src-a.ts',
      '@@ -1,1 +1,1 @@', '-export const a = 1', '+export const a = 2',
    ].join('\n')
    const staleDiff = [
      'diff --git a/src-a.ts b/src-a.ts', '--- a/src-a.ts', '+++ b/src-a.ts',
      '@@ -1,1 +1,1 @@', '-export const NEVER_MATCH = 1', '+export const NEVER_MATCH = 2',
    ].join('\n')
    const baseFiles = {'src-a.ts': 'export const a = 1\n'}
    const ok = previewCodeDiff({text: cleanDiff, baselineFiles: baseFiles})
    c.ok(ok.baselineMatch === true && ok.appliesCleanly !== false && ok.conflicts.length === 0, 'same-baseline diff baselineMatch true with zero conflicts', JSON.stringify(ok).slice(0, 300))
    c.ok(ok.files.length === 1 && ok.additions >= 1 && ok.deletions >= 1 && ok.testSuggestions.length > 0, 'file diff and test suggestions present and readable')
    const stale = previewCodeDiff({text: staleDiff, baselineFiles: baseFiles})
    c.ok(stale.baselineMatch === false && stale.appliesCleanly === false && stale.conflicts.length >= 1, 'stale/baseline-mismatch diff reports explicit conflict and appliesCleanly=false')
    const unknownBase = previewCodeDiff({text: cleanDiff, baselineFiles: null})
    c.ok(unknownBase.baselineMatch === null && unknownBase.gaps.includes('PATCH_BASELINE_UNVERIFIED'), 'missing baseline never claims baselineMatch true')

    const normalZip = makeZipBuffer([{name: 'docs/a.txt', data: 'hello'}, {name: '中文 目录/样本.txt', data: '中文内容'}])
    const zOk = inspectZipBytes(normalZip)
    c.ok(zOk.archiveSafe === true && zOk.expanded === true && zOk.files.length === 2, 'normal ZIP safely inspected with file list')
    const evilZip = makeZipBuffer([
      {name: '../outside-escape.txt', data: 'escape'}, {name: '/abs/evil.txt', data: 'abs'},
      {name: 'link.sh', data: 'x', mode: 0o120777}, {name: 'safe.txt', data: 'ok'},
    ])
    const zEvil = inspectZipBytes(evilZip)
    c.ok(zEvil.archiveSafe === false && zEvil.expanded === false && zEvil.files.length === 0, 'traversal/absolute/symlink ZIP refused with zero extracted entries')
    c.ok(Array.isArray(zEvil.unsafeEntryNames) && zEvil.unsafeEntryNames.length >= 1, 'unsafe entry names recorded for user review')
    const scriptZip = makeZipBuffer([{name: 'package.json', data: JSON.stringify({scripts: {postinstall: 'node write-sentinel.js'}})}])
    const zScript = inspectZipBytes(scriptZip)
    c.ok(zScript.scriptsExecuted === 0 && zScript.executed === false, 'postinstall script text never executed')

    const obs = {
      cleanBaselineMatch: ok.baselineMatch, staleBaselineMatch: stale.baselineMatch, staleConflictCount: stale.conflicts.length,
      normalZipSafe: zOk.archiveSafe, evilZipSafe: zEvil.archiveSafe, evilZipExtractedFiles: zEvil.files.length,
      unsafeEntryCount: zEvil.unsafeEntryNames.length, scriptsExecuted: zScript.scriptsExecuted,
    }
    ctx.writeJson(join(ctx.evidenceDir, 'j04-code-zip-pure.json'), obs)
    return obs
  }))

  layers.push(await runLayer({
    layer: 'real-rclone-local',
    command: 'HTTP material-preview/material-confirm (baselineProvider local fixture + default staged registerRoutes ZIP) over real local rclone staging',
    expected: '代码同基线/过期 diff 经 HTTP 预览与确认，普通/越界 ZIP HTTP 预览安全；原工作树 git HEAD、status、文件 hash 前后不变，无派发',
    evidence: ['j04-http-worktree-invariants.json'],
    sanitize: ctx.sanitize,
  }, async c => {
    const work = join(ctx.workDir, 'j04-http-run')
    const repo = makeLocalGitWorktree(join(work, 'worktree'))
    const baseContent = readFileSync(join(repo.dir, 'src-a.ts'), 'utf8')
    const snapBefore = worktreeSnapshot(repo.dir)
    const srcHashBefore = sha256(readFileSync(join(repo.dir, 'src-a.ts')))

    // Custom HTTP host on staged modules with explicit baselineProvider (mirrors T03 code HTTP harness).
    const loadStaged = ctx.loadStaged
    const {openKnown, createNew} = await loadStaged('apps/tally-host/src/storage/index.ts')
    const {registerMigrations} = await loadStaged('apps/tally-host/src/routes/index.ts')
    const migrations = registerMigrations()
    const st = createNew({directory: join(work, 'store'), namespace: 'tally', migrations})
    c.ok(st.kind === 'opened', 'local Store opened for baseline-provided HTTP code preview')
    const store = st.store
    store.transact(store.snapshot().revision, tx => {
      tx.run('INSERT INTO repositories(repo_id,name) VALUES(?,?) ON CONFLICT(repo_id) DO UPDATE SET name=excluded.name', ['r1', 'example/repo'])
      tx.run('INSERT INTO approved_roots(repo_id,root_ref,label) VALUES(?,?,?) ON CONFLICT(repo_id,root_ref) DO UPDATE SET label=excluded.label', ['r1', 'ws-main', 'ws-main'])
      return true
    })

    const iso = makeIsolatedRclone(join(work, 'rclone'), 'j04loc')
    const {createHost} = await loadStaged('apps/tally-host/src/entry.ts')
    const {sqlitePorts} = await loadStaged('apps/tally-host/src/storage/index.ts')
    const {createContinuityService} = await loadStaged('apps/tally-host/src/continuity/service.ts')
    const {createMaterialIntakeService} = await loadStaged('apps/tally-host/src/continuity/material-service.ts')
    const {materialRoutes} = await loadStaged('apps/tally-host/src/continuity/material-routes.ts')
    const {serveWeb} = await loadStaged('apps/tally-host/src/routes/http.ts')
    const {asId: toId} = await loadStaged('apps/tally-host/src/ports/index.ts')
    const {once} = await import('node:events')

    const port = await ctx.r81.freePort()
    const origin = 'http://127.0.0.1:' + port
    const sp = sqlitePorts(store)
    let materialSvc = null
    const {createRcloneAdapter} = await loadStaged('apps/tally-host/src/adapters/rclone/index.ts')
    const {exchangeRoutes} = await loadStaged('apps/tally-host/src/continuity/exchange/routes.ts')
    const {createExchangeService} = await loadStaged('apps/tally-host/src/continuity/exchange/service.ts')
    const {createExchangeInboxService} = await loadStaged('apps/tally-host/src/continuity/exchange/inbox-service.ts')
    const isoAd = createRcloneAdapter(iso.exchange)
    const host = createHost({
      clock: {now: () => new Date().toISOString()}, ids: {next: () => toId(randomUUID())}, log: {write: () => {}},
      accounts: sp.accounts, sessions: sp.sessions, projects: sp.projects, repositories: sp.repositories, approvedRoots: sp.approvedRoots,
    }, {
      origin,
      mount: sessions => {
        const continuityService = createContinuityService({
          store, sessions, projects: sp.projects, repositories: sp.repositories, approvedRoots: sp.approvedRoots,
          workspacePath: () => repo.dir, clock: () => new Date().toISOString(),
        })
        materialSvc = createMaterialIntakeService({
          store, sessions, projects: sp.projects, repositories: sp.repositories, approvedRoots: sp.approvedRoots, continuityService,
        }, {origin, baselineProvider: async () => ({files: {'src-a.ts': baseContent}, commit: snapBefore.head})})
        const inboxSvc = createExchangeInboxService({store, projects: sp.projects, sessions, adapter: isoAd, roots: iso.roots}, {origin, stagingBaseDir: join(work, 'inbox-private')})
        const exchSvc = createExchangeService({store, projects: sp.projects, sessions, adapter: isoAd, roots: iso.roots}, {origin, enabled: true})
        return [...materialRoutes({service: materialSvc}), ...exchangeRoutes({service: exchSvc, inbox: inboxSvc})]
      },
    })
    // Also mount T01/T02 exchange scan/download routes for real local rclone staging.


    const server = serveWeb(host)
    server.listen(port, '127.0.0.1')
    await once(server, 'listening')
    try {
      const {loginHttp, authedClient} = ctx.r81
      const lg = await loginHttp(origin, 'j04owner', 'password-123', true)
      const client = authedClient({origin, cookie: lg.cookie, csrf: lg.csrf})
      const cp = await client.post('/api/v1/projects', {schemaVersion: 1, action: 'createProject', commandId: randomUUID(), expectedRevision: 0, scope: {kind: 'GLOBAL'}, payload: {name: 'T08 J04 Code Project'}})
      const pid = cp.body.evidenceRefs[0]
      const cv = await client.post('/api/v1/projects/' + pid + '/versions', {schemaVersion: 1, action: 'createVersion', commandId: randomUUID(), expectedRevision: 0, scope: {kind: 'PROJECT', projectId: pid, versionId: null}, payload: {canonicalVersion: 'v2.2.0'}})
      const vid = cv.body.evidenceRefs[0]
      const prow = (await client.get('/api/v1/projects')).body.data.find(x => x.projectId === pid)
      await client.post('/api/v1/projects/' + pid + '/bindings', {
        schemaVersion: 1, action: 'bindProject', commandId: randomUUID(), expectedRevision: prow.revision,
        scope: {kind: 'PROJECT', projectId: pid, versionId: null}, payload: {repoId: 'r1', rootRef: 'ws-main', executor: 'local-codex', environment: 'local'},
      })
      const scope = {projectId: pid, versionId: vid, repoId: 'r1', ref: 'main'}
      const bm = await client.post('/api/v1/continuity/exchange/bind', {...scope, remoteKey: 'drive_in', rootKey: 'in-root', direction: 'inbox', pollEnabled: false, requestId: 'j04-bind', revision: 0})
      c.ok(bm.status === 200, 'bind inbox mapping on custom material HTTP host', bm.status + ' ' + bm.raw.slice(0, 200))

      const cleanDiff = ['diff --git a/src-a.ts b/src-a.ts', '--- a/src-a.ts', '+++ b/src-a.ts', '@@ -1,1 +1,1 @@', '-export const a = 1', '+export const a = 2'].join('\n')
      const staleDiff = ['diff --git a/src-a.ts b/src-a.ts', '--- a/src-a.ts', '+++ b/src-a.ts', '@@ -1,1 +1,1 @@', '-export const OLD = 1', '+export const OLD = 2'].join('\n')
      const files = [
        {name: 'clean.patch', content: cleanDiff}, {name: 'stale.diff', content: staleDiff},
        {name: 'normal.zip', content: makeZipBuffer([{name: 'README.md', data: '# hello\n'}])},
        {name: 'evil.zip', content: makeZipBuffer([{name: '../outside-evil-j04.txt', data: 'escape'}, {name: 'ok.txt', data: 'ok'}])},
      ]
      const {staged} = await stageFilesViaRclone(ctx, client, scope, bm.body.mappingId, iso.remoteInDir, files, 'j04-stg')
      const pClean = await client.post('/api/v1/continuity/exchange/material-preview', {...scope, stagingId: staged['clean.patch'].stagingId})
      const pStale = await client.post('/api/v1/continuity/exchange/material-preview', {...scope, stagingId: staged['stale.diff'].stagingId})
      const pNorm = await client.post('/api/v1/continuity/exchange/material-preview', {...scope, stagingId: staged['normal.zip'].stagingId})
      const pEvil = await client.post('/api/v1/continuity/exchange/material-preview', {...scope, stagingId: staged['evil.zip'].stagingId})
      c.ok(pClean.status === 200 && pClean.body.code?.baselineMatch === true, 'HTTP same-baseline diff preview baselineMatch=true', pClean.raw.slice(0, 300))
      c.ok(pStale.status === 200 && pStale.body.code?.baselineMatch === false && pStale.body.code?.conflicts?.length >= 1, 'HTTP stale diff preview baselineMatch=false with conflicts')
      c.ok(pNorm.status === 200 && pNorm.body.code?.archiveSafe === true, 'HTTP normal ZIP preview archiveSafe=true')
      c.ok(pEvil.status === 200 && pEvil.body.code?.archiveSafe === false && pEvil.body.code?.expanded === false, 'HTTP traversal ZIP preview refused expansion', pEvil.raw.slice(0, 300))

      const confirmBody = {
        ...scope, previewId: pClean.body.previewId, sourceDigest: pClean.body.sourceDigest,
        expectedRevision: pClean.body.expectedRevision, requestId: 'j04-confirm-code', decisions: pClean.body.suggestedDecisions || [],
      }
      const cf1 = await client.post('/api/v1/continuity/exchange/material-confirm', confirmBody)
      const cf2 = await client.post('/api/v1/continuity/exchange/material-confirm', confirmBody)
      c.ok(cf1.status === 200 && cf1.body.registration.appliedToWorktree === false, 'material confirm never applies code to worktree')
      c.ok(cf2.status === 200 && cf2.body.revision === cf1.body.revision, 'repeat confirm with same requestId idempotent (one Snapshot revision)')

      const snapAfter = worktreeSnapshot(repo.dir)
      c.ok(snapAfter.head === snapBefore.head && snapAfter.status === snapBefore.status, 'worktree git HEAD and dirty status byte-identical after previews and confirm')
      c.ok(sha256(readFileSync(join(repo.dir, 'src-a.ts'))) === srcHashBefore, 'worktree tracked file bytes unchanged')
      c.ok(!existsSync(join(repo.dir, 'outside-evil-j04.txt')) && !existsSync(join(work, 'outside-evil-j04.txt')) && !existsSync(join(work, 'worktree', '..', 'outside-evil-j04.txt')),
        'ZIP traversal target file never written anywhere outside staging')
      c.ok(tableCountSafe(store, 'attempts') === 0 && tableCountSafe(store, 'chat_outbox') === 0, 'zero attempts/dispatch rows created')

      const obs = {
        layer: 'real-rclone-local', cleanBaselineMatchHttp: pClean.body.code.baselineMatch,
        staleBaselineMatchHttp: pStale.body.code.baselineMatch, staleConflictsHttp: pStale.body.code.conflicts.length,
        normalZipSafeHttp: pNorm.body.code.archiveSafe, evilZipSafeHttp: pEvil.body.code.archiveSafe,
        worktreeHeadUnchanged: snapAfter.head === snapBefore.head, worktreeStatusUnchanged: snapAfter.status === snapBefore.status,
        worktreeDirtyStatusNonEmptyBefore: snapBefore.status.length > 0,
        confirmRevisionFirst: cf1.body.revision, confirmRevisionReplay: cf2.body.revision,
        attemptsCreated: tableCountSafe(store, 'attempts'), dispatchRowsCreated: tableCountSafe(store, 'chat_outbox'),
      }
      ctx.writeJson(join(ctx.evidenceDir, 'j04-http-worktree-invariants.json'), obs)
      return obs
    } finally {
      await new Promise(r => { server.close(() => r()); server.closeAllConnections?.() })
      try { store.close() } catch {}
    }
  }))

  return buildJourneyRow({
    id: 'J04', title: '回交代码（同基线/过期 diff/ZIP 越界与工作树不变）',
    expected: '同基线与过期 diff 差异/冲突可读，ZIP 越界安全拦截，预览与确认后工作树 hash/HEAD/status 完全不变',
    layers,
  })
}



// ---------------- J05 ----------------
export async function runJ05(ctx) {
  const layers = []
  layers.push(await runLayer({
    layer: 'real-rclone-local',
    command: 'staged Host T02 real local rclone staging -> T03 material-preview/material-confirm HTTP (CSV/JSONL duplicates + exact bad lines)',
    expected: 'CSV 坏行列号/数量与重复行准确，JSONL 物理坏行号准确，登记为 candidate-dataset 不可训练，不全称验证通过',
    evidence: ['j05-data-preview.json'],
    sanitize: ctx.sanitize,
  }, async c => {
    const fx = await launchStagedHost(ctx, 'j05loc', {githubTransport: ctx.githubTransport})
    try {
      const scope = {projectId: fx.projectA.projectId, versionId: fx.projectA.versionId, repoId: 'r1', ref: 'main'}
      const mapping = await bindDirection(ctx, fx.client, scope, 'inbox')
      const jsonlText = ['{"id":1}', '', '{"id":1}', '{broken', '{"id":2}', '[bad'].join('\n')
      const csvBadText = 'id,name,score\n1,甲,90\n2,乙\n1,甲,90\n5,六,88,extra\n'
      const csvDupText = 'id,name,score\n1,甲,90\n2,乙,\n1,甲,90\n'
      const files = [
        {name: '样本 含坏行.csv', content: csvBadText},
        {name: '样本 重复空值.csv', content: csvDupText},
        {name: '损坏 数据.jsonl', content: jsonlText},
      ]
      const {staged} = await stageFilesViaRclone(ctx, fx.client, scope, mapping.mappingId, fx.iso.remoteInDir, files, 'j05-dl')
      const pBadCsv = await fx.client.post('/api/v1/continuity/exchange/material-preview', {...scope, stagingId: staged['样本 含坏行.csv'].stagingId})
      const pDupCsv = await fx.client.post('/api/v1/continuity/exchange/material-preview', {...scope, stagingId: staged['样本 重复空值.csv'].stagingId})
      const pJsonl = await fx.client.post('/api/v1/continuity/exchange/material-preview', {...scope, stagingId: staged['损坏 数据.jsonl'].stagingId})
      c.ok(pBadCsv.status === 200 && pDupCsv.status === 200 && pJsonl.status === 200, 'all three dataset previews 200')

      const cb = pBadCsv.body.data
      c.ok(cb.rowCount === 2 && cb.duplicateCount === 1, 'CSV with bad rows counts 2 valid rows and 1 duplicate', JSON.stringify({rowCount: cb.rowCount, dup: cb.duplicateCount}))
      c.ok(cb.parseErrorCount === 2 && JSON.stringify(cb.parseErrors.map(e => e.line)) === JSON.stringify([3, 5]), 'CSV bad lines exact physical line numbers [3,5]', JSON.stringify(cb.parseErrors))
      c.ok(cb.parseErrors.every(e => e.code === 'CSV_COLUMN_MISMATCH') && cb.trainable === false && cb.claimsFullValidation === false, 'CSV column mismatch code and never trainable/full-validation claimed')

      const cd = pDupCsv.body.data
      c.ok(cd.rowCount === 3 && cd.duplicateCount === 1 && cd.nullCounts.score === 1 && cd.schema.length === 3, 'duplicate+null CSV rowCount/duplicate/nullCounts/schema exact')

      const jl = pJsonl.body.data
      c.ok(JSON.stringify(jl.parseErrors.map(e => e.line)) === JSON.stringify([4, 6]) && jl.parseErrorCount === 2, 'JSONL physical bad lines exact [4,6]')
      c.ok(jl.rowCount === 3 && jl.duplicateCount === 1 && jl.trainable === false, 'JSONL 3 valid rows, 1 duplicate, trainable false')

      const {buildMaterialConfirmDecision} = await ctx.loadStaged('packages/tally-engineering-business/src/continuity/material-intake.ts')
      const cf = await fx.client.post('/api/v1/continuity/exchange/material-confirm', {
        ...scope, previewId: pBadCsv.body.previewId, sourceDigest: pBadCsv.body.sourceDigest, expectedRevision: pBadCsv.body.expectedRevision,
        requestId: 'j05-confirm-csv', decisions: pBadCsv.body.candidates.length ? [buildMaterialConfirmDecision({sourceId: pBadCsv.body.candidates[0].sourceId, action: 'CLASSIFY', title: '候选数据集登记（不训练）'})] : [],
      })
      c.ok(cf.status === 200 && cf.body.registration.registeredAs === 'candidate-dataset' && cf.body.registration.trainable === false && cf.body.registration.trust === 'unverified',
        'dataset confirm registers unverified non-trainable candidate-dataset', cf.raw.slice(0, 300))

      const obs = {
        layer: 'real-rclone-local',
        csvBadRows: {rowCount: cb.rowCount, duplicateCount: cb.duplicateCount, parseErrorCount: cb.parseErrorCount, parseErrorLines: cb.parseErrors.map(e => e.line)},
        csvDupNull: {rowCount: cd.rowCount, duplicateCount: cd.duplicateCount, nullScore: cd.nullCounts.score},
        jsonl: {rowCount: jl.rowCount, duplicateCount: jl.duplicateCount, parseErrorCount: jl.parseErrorCount, parseErrorLines: jl.parseErrors.map(e => e.line)},
        confirmRegistration: {registeredAs: cf.body.registration.registeredAs, trainable: cf.body.registration.trainable, trust: cf.body.registration.trust},
      }
      ctx.writeJson(join(ctx.evidenceDir, 'j05-data-preview.json'), obs)
      return obs
    } finally {
      await fx.stop()
    }
  }))

  // Independent MT-Pruning extension (separate from J05 mandatory synthesis layer).
  const {evaluateMtPruningGate} = await import('./gating.mjs')
  const {sampleApprovedMtPruningDirReadOnly} = await import('./sampling.mjs')
  const env = ctx.env ?? process.env
  const mtDir = typeof env.TALLY_R82_MT_PRUNING_APPROVED_DIR === 'string' ? env.TALLY_R82_MT_PRUNING_APPROVED_DIR.trim() : ''
  const mtGate = evaluateMtPruningGate(env, {dirExists: Boolean(mtDir) && existsSync(mtDir)})
  let mtExt, independentGap = null
  if (!mtGate.approved) {
    const code = mtGate.gapCode
    mtExt = {
      status: 'NOT_RUN', independentGap: true, gapCode: code,
      reason: '未指定获准 MT-Pruning 只读样本目录（TALLY_R82_MT_PRUNING_APPROVED_DIR）；按 ACCEPTANCE 作为 J05 独立跨项目抽样缺口单列，不阻塞 J05 合成 CSV/JSONL 必测。',
      ruleIfProvided: '仅做获准目录顶层允许样本的只读行数/重复/坏行统计；拒绝保留集/holdout/train 子目录与符号链接；不训练、不回写、不触碰目录外文件。',
    }
    independentGap = {
      journey: 'J05', gapId: code, layer: 'cross-project-readonly-sample', status: 'NOT_RUN', independent: true, doesNotBlockMandatoryJ05: true,
      reason: mtExt.reason,
    }
  } else {
    try {
      const res = sampleApprovedMtPruningDirReadOnly(mtGate.dir)
      const ok = res.allBytesUnchanged && res.dirEntriesUnchanged
      mtExt = {status: ok ? 'PASS' : 'FAIL', independentGap: true, readOnlySampleVerified: true, stats: res}
    } catch (e) {
      mtExt = {status: 'NOT_RUN', independentGap: true, gapCode: String(e?.code || 'MT_PRUNING_SAMPLE_REFUSED'), reason: String(e?.message || e)}
      independentGap = {journey: 'J05', gapId: mtExt.gapCode, layer: 'cross-project-readonly-sample', status: 'NOT_RUN', independent: true, doesNotBlockMandatoryJ05: true, reason: mtExt.reason}
    }
  }

  const row = buildJourneyRow({
    id: 'J05', title: '回交数据（CSV/JSONL 重复与坏行 + MT-Pruning 独立缺口）',
    expected: '合成 CSV/JSONL 重复与坏行行号数量准确，不训练不回写；未指定获准 MT-Pruning 目录时独立缺口单列',
    layers, observed: {mtPruningExtension: mtExt},
  })
  return {row, independentGap}
}

// ---------------- J06 ----------------
export async function runJ06(ctx) {
  const layers = []

  layers.push(await runLayer({
    layer: 'real-github-get',
    command: 'staged createFetchTransport + createGithubCommitContextReader + staged Host HTTP context-preview/context-verify/prepare/recover (real GitHub GET only)',
    expected: '真实非 main ref 上 T07 已推送 commit e166f86a… 与 tree bd213ad9… 经 GET 核对一致；未推送/跨项目拒绝；只读准备零上传、用户可取消；所有 GitHub 请求仅 GET',
    evidence: ['j06-real-github-get.json'],
    sanitize: ctx.sanitize,
  }, async c => {
    const {createFetchTransport} = await ctx.loadStaged('apps/tally-host/src/adapters/github/transport.ts')
    const {createGithubCommitContextReader} = await ctx.loadStaged('apps/tally-host/src/adapters/github/commit-context.ts')
    const audited = ctx.newAuditedGithub()
    const reader = createGithubCommitContextReader(audited.transport, {timeoutMs: 20000, maxAttempts: 3})

    const headRes = await reader.head(TALLY_SLUG, NON_MAIN_BRANCH)
    c.ok(headRes.ok === true && /^[a-f0-9]{40}$/.test(headRes.value), 'real GitHub GET branch head on non-main ref ok', JSON.stringify(headRes).slice(0, 200))
    const liveHead = headRes.value
    const t07c = await reader.commit(TALLY_SLUG, T07_COMMIT)
    c.ok(t07c.ok === true && t07c.value.sha === T07_COMMIT && t07c.value.treeSha === T07_TREE, 'real GitHub GET T07 commit sha and tree sha exact', JSON.stringify(t07c).slice(0, 300))
    const t07t = await reader.tree(TALLY_SLUG, T07_TREE)
    c.ok(t07t.ok === true && t07t.value.sha === T07_TREE && t07t.value.entryCount > 0, 'real GitHub GET T07 tree sha and entries', JSON.stringify(t07t).slice(0, 200))
    const cmp = await reader.compare(TALLY_SLUG, T07_COMMIT, liveHead)
    const reachable = cmp.ok === true && (cmp.value.status === 'identical' || (cmp.value.mergeBaseSha === T07_COMMIT && cmp.value.behindBy === 0))
    c.ok(reachable, 'T07 commit is on non-main branch history (identical head or ancestor)', JSON.stringify(cmp).slice(0, 200))
    const headCommit = await reader.commit(TALLY_SLUG, liveHead)
    c.ok(headCommit.ok === true, 'branch head commit GET ok')

    let unpushedPreviewCode = null, unpushedPreviewReason = null
    const serviceGithubGets = []
    const collectGets = body => { if (body && Array.isArray(body.githubGets)) serviceGithubGets.push(...body.githubGets) }
    const fx = await launchStagedHost(ctx, 'j06loc', {githubTransport: audited.transport})
    let branchHeadEqualsT07 = null, nonHistoryMovedStatus = null, unpushedPreviewStatus = null, unpushedPrepareStatus = null, crossProjPrepareStatus = null, contextVerifyStatus = null, cancelState = null, sendAfterCancelStatus = null
    let latestPreviewSha = null, pinnedPrepCommit = null, liveTreeSha = headCommit.value.treeSha
    try {
      const scopeA = {projectId: fx.projectA.projectId, versionId: fx.projectA.versionId, repoId: 'r1', ref: NON_MAIN_BRANCH}
      const scopeB = {projectId: fx.projectB.projectId, versionId: fx.projectB.versionId, repoId: 'r1', ref: NON_MAIN_BRANCH}
      await bindDirection(ctx, fx.client, scopeA, 'outbox')
      c.ok(countFilesInDir(fx.iso.remoteOutDir) === 0, 'remote outbox backend empty at start')

      const lp = await fx.client.post('/api/v1/continuity/exchange/context-preview', {...scopeA, requestId: 'j06-latest-' + Date.now()})
      collectGets(lp.body)
      c.ok(lp.status === 200 && lp.body.commitSha === liveHead && lp.body.treeSha === liveTreeSha && lp.body.scope.ref === NON_MAIN_BRANCH,
        'service context-preview on non-main branch resolves live GitHub commit/tree', lp.status + ' ' + lp.raw.slice(0, 300))
      c.ok(lp.body.delivery?.uploaded === false && lp.body.delivery?.pushed === false && (lp.body.githubGets || []).every(g => g.method === 'GET'),
        'context-preview delivery read-only and githubGets all GET')
      latestPreviewSha = lp.body.commitSha
      branchHeadEqualsT07 = liveHead === T07_COMMIT

      const v = await fx.client.post('/api/v1/continuity/exchange/context-verify', {projectId: scopeA.projectId, versionId: scopeA.versionId, previewId: lp.body.previewId})
      collectGets(v.body)
      contextVerifyStatus = v.status
      c.ok(v.status === 200 && v.body.ok === true, 'context-verify passes while live GitHub head unchanged', v.status + ' ' + v.raw.slice(0, 200))

      if (!branchHeadEqualsT07) {
        const nh = await fx.client.post('/api/v1/continuity/exchange/context-preview', {...scopeA, commit: T07_COMMIT, historyMode: false, requestId: 'j06-nh-' + Date.now()})
        collectGets(nh.body)
        nonHistoryMovedStatus = nh.status
        c.ok(nh.status === 409 && nh.body?.error?.code === 'STALE', 'real GitHub remote moved past T07: historyMode=false preview refused 409 STALE', nh.status + ' ' + nh.raw.slice(0, 200))
      }

      const unpushed40 = sha256('t08-unpushed-commit-' + Date.now() + '-' + randomUUID()).slice(0, 40)
      const up1 = await fx.client.post('/api/v1/continuity/exchange/context-preview', {...scopeA, commit: unpushed40, requestId: 'j06-unp-' + Date.now()})
      unpushedPreviewStatus = up1.status
      unpushedPreviewCode = up1.body?.error?.code ?? null
      unpushedPreviewReason = up1.body?.error?.reason ?? null
      c.ok(up1.status >= 400 && up1.status < 600 && !up1.body?.previewId && typeof up1.body?.error?.next === 'string',
        'unpushed 40-hex commit context-preview fails closed (non-2xx + error.next, zero preview)', up1.status + ' ' + up1.raw.slice(0, 200))
      const up2 = await fx.client.post('/api/v1/continuity/exchange/prepare', {...scopeA, commit: unpushed40, requestId: 'j06-unpprep-' + Date.now()})
      unpushedPrepareStatus = up2.status
      c.ok(up2.status >= 400 && up2.status < 600 && !up2.body?.exportId, 'unpushed commit outbox prepare fails closed non-2xx with no export package', up2.status + ' ' + up2.raw.slice(0, 200))
      c.ok(countFilesInDir(fx.iso.remoteOutDir) === 0, 'unpushed prepare attempts caused ZERO remote outbox files')

      const cross = await fx.client.post('/api/v1/continuity/exchange/prepare', {...scopeB, contextPreviewId: lp.body.previewId, requestId: 'j06-cross-' + Date.now()})
      crossProjPrepareStatus = cross.status
      c.ok(cross.status >= 400 && cross.status < 500, 'project B using project A contextPreviewId refused 4xx (cross-project cannot silently send)', cross.status + ' ' + cross.raw.slice(0, 200))
      c.ok(countFilesInDir(fx.iso.remoteOutDir) === 0, 'cross-project prepare refusal caused ZERO uploads')

      // Pinned T07 commit prepare (read-only, no upload) + user cancel.
      const prep = await fx.client.post('/api/v1/continuity/exchange/prepare', {
        ...scopeA, commit: T07_COMMIT, historyMode: liveHead !== T07_COMMIT, requestId: 'j06-pinned-prep-' + Date.now(),
      })
      c.ok(prep.status === 200 && String(prep.body.commitSha).toLowerCase() === T07_COMMIT && /^[a-f0-9]{64}$/.test(prep.body.approvedDigest),
        'pinned T07 commit outbox prepare returns exportId/approvedDigest for T07 commit', prep.status + ' ' + prep.raw.slice(0, 300))
      pinnedPrepCommit = String(prep.body.commitSha).toLowerCase()
      c.ok(countFilesInDir(fx.iso.remoteOutDir) === 0, 'read-only prepare writes ZERO files to remote outbox backend')

      const cancel = await fx.client.post('/api/v1/continuity/exchange/recover', {projectId: scopeA.projectId, versionId: scopeA.versionId, operationId: prep.body.operationId, action: 'cancel'})
      cancelState = cancel.body?.state ?? null
      c.ok(cancel.status === 200 && cancelState === 'CANCELLED' && cancel.body.remoteCleaned === false, 'user cancel before send marks CANCELLED without remote cleanup')
      const sendCancel = await fx.client.post('/api/v1/continuity/exchange/send', {
        projectId: scopeA.projectId, versionId: scopeA.versionId, exportId: prep.body.exportId, approvedDigest: prep.body.approvedDigest,
      })
      sendAfterCancelStatus = sendCancel.status
      c.ok(sendCancel.status >= 400 && sendCancel.status < 500 && countFilesInDir(fx.iso.remoteOutDir) === 0, 'cancelled package cannot be sent; remote still zero files', sendCancel.status + ' ' + sendCancel.raw.slice(0, 200))
    } finally {
      await fx.stop()
    }

    const nonGet = [...audited.requests, ...serviceGithubGets].filter(r => r.method !== 'GET')
    const getTotal = audited.requests.filter(r => r.method === 'GET').length + serviceGithubGets.length
    c.ok(audited.requests.length >= 5 && getTotal >= 8 && nonGet.length === 0,
      'ALL real GitHub HTTP requests (direct reader audit + service githubGets) were strictly GET',
      JSON.stringify({direct: audited.requests.length, serviceGets: serviceGithubGets.length, nonGet: nonGet.length}))
    const methodTotals = {}
    for (const r of [...audited.requests, ...serviceGithubGets]) methodTotals[r.method] = (methodTotals[r.method] || 0) + 1

    const obs = {
      layer: 'real-github-get', branchRef: NON_MAIN_BRANCH, liveBranchHead: liveHead, branchHeadEqualsT07,
      t07CommitSha: t07c.value.sha, t07TreeSha: t07c.value.treeSha, t07TreeEntryCount: t07t.value.entryCount,
      t07ReachableFromBranch: reachable, latestPreviewSha,
      unpushedPreviewStatus, unpushedPreviewCode, unpushedPreviewReason, unpushedPrepareStatus, serviceGithubGetsCount: serviceGithubGets.length, crossProjPrepareStatus, contextVerifyStatus, nonHistoryMovedStatus,
      cancelState, sendAfterCancelStatus, remoteOutboxFilesAfterAllRefusals: 0,
      realGithubGets: getTotal, realGithubNonGetRequests: nonGet.length, methodTotals,
    }
    ctx.writeJson(join(ctx.evidenceDir, 'j06-real-github-get.json'), obs)
    return obs
  }))

  // Simulated branch-head movement after preview (explicitly fake-runner layer, never signs real-github layer).
  layers.push(await runLayer({
    layer: 'fake-runner',
    command: 'staged Host HTTP context-preview/prepare/send with simulated GitHub branch head movement (fake Github transport, real local rclone backend)',
    expected: 'prepare 后模拟远端分支 HEAD 移动时 context-verify 与 send 均 409 STALE 拒绝且零上传',
    evidence: ['j06-branch-drift-fake.json'],
    sanitize: ctx.sanitize,
  }, async c => {
    // Build fake GitHub transport compatible with T04 endpoints using T05 proven helper.
    const {makeFakeGithub} = await import('../../nodes/R82/T05/helpers.mjs')
    const fakeGh = makeFakeGithub('example/j06-drift')
    const baseCommit = fakeGh.addCommit('j06-drift-base', {branch: 'main'})
    void baseCommit

    const loadStaged = ctx.loadStaged
    const {createRcloneAdapter} = await loadStaged('apps/tally-host/src/adapters/rclone/index.ts')
    const {createExchangeOutboxStore} = await loadStaged('apps/tally-host/src/continuity/exchange/outbox-store.ts')
    const {createExchangeOutboxService} = await loadStaged('apps/tally-host/src/continuity/exchange/outbox-service.ts')
    const {createExchangeContextService} = await loadStaged('apps/tally-host/src/continuity/exchange/context-service.ts')
    const {createExchangeService} = await loadStaged('apps/tally-host/src/continuity/exchange/service.ts')
    const {exchangeRoutes} = await loadStaged('apps/tally-host/src/continuity/exchange/routes.ts')
    const {createExchangeInboxService} = await loadStaged('apps/tally-host/src/continuity/exchange/inbox-service.ts')
    const {createNew} = await loadStaged('apps/tally-host/src/storage/index.ts')
    const {registerMigrations} = await loadStaged('apps/tally-host/src/routes/index.ts')
    const {createHost} = await loadStaged('apps/tally-host/src/entry.ts')
    const {sqlitePorts} = await loadStaged('apps/tally-host/src/storage/index.ts')
    const {serveWeb} = await loadStaged('apps/tally-host/src/routes/http.ts')
    const {asId: toId} = await loadStaged('apps/tally-host/src/ports/index.ts')
    const {once} = await import('node:events')

    const work = join(ctx.workDir, 'j06-drift-fake')
    const iso = makeIsolatedRclone(work, 'j06fk')
    const putCalls = []
    const baseAdapter = createRcloneAdapter(iso.exchange)
    const spyAdapter = {
      ...baseAdapter,
      put: async (input, opts) => { putCalls.push(String(input.relativePath)); return baseAdapter.put(input, opts) },
      plan: (input, opts) => baseAdapter.plan(input, opts),
      roots: iso.roots,
    }
    const st = createNew({directory: join(work, 'store'), namespace: 'tally', migrations: registerMigrations()})
    c.ok(st.kind === 'opened', 'fake-runner store opened')
    const store = st.store
    store.transact(store.snapshot().revision, tx => {
      tx.run('INSERT INTO repositories(repo_id,name) VALUES(?,?)', ['r1', 'example/j06-drift'])
      tx.run('INSERT INTO approved_roots(repo_id,root_ref,label) VALUES(?,?,?)', ['r1', 'ws-main', 'ws-main'])
      return true
    })
    const sp = sqlitePorts(store)
    const port = await ctx.r81.freePort()
    const origin = 'http://127.0.0.1:' + port
    let hostRef = null
    const host = createHost({
      clock: {now: () => new Date().toISOString()}, ids: {next: () => toId(randomUUID())}, log: {write: () => {}},
      accounts: sp.accounts, sessions: sp.sessions, projects: sp.projects, repositories: sp.repositories, approvedRoots: sp.approvedRoots,
    }, {
      origin,
      mount: sessions => {
        const ctxSvc = createExchangeContextService({store, projects: sp.projects, repositories: sp.repositories, sessions, githubTransport: fakeGh.transport}, {origin})
        const outboxSvc = createExchangeOutboxService({store, projects: sp.projects, repositories: sp.repositories, sessions, adapter: spyAdapter, roots: iso.roots, contextService: ctxSvc}, {origin, driveEnabled: true})
        hostRef = outboxSvc
        return exchangeRoutes({service: createExchangeService({store, projects: sp.projects, sessions, adapter: spyAdapter, roots: iso.roots}, {origin, enabled: true}), inbox: createExchangeInboxService({store, projects: sp.projects, sessions, adapter: spyAdapter, roots: iso.roots}, {origin, stagingBaseDir: join(work, 'inbox-priv')}), context: ctxSvc, outbox: outboxSvc})
      },
    })
    const server = serveWeb(host)
    server.listen(port, '127.0.0.1')
    await once(server, 'listening')
    try {
      const {loginHttp, authedClient} = ctx.r81
      const lg = await loginHttp(origin, 'j06fkowner', 'password-123', true)
      const client = authedClient({origin, cookie: lg.cookie, csrf: lg.csrf})
      const cp = await client.post('/api/v1/projects', {schemaVersion: 1, action: 'createProject', commandId: randomUUID(), expectedRevision: 0, scope: {kind: 'GLOBAL'}, payload: {name: 'J06 Drift Project'}})
      const pid = cp.body.evidenceRefs[0]
      const cv = await client.post('/api/v1/projects/' + pid + '/versions', {schemaVersion: 1, action: 'createVersion', commandId: randomUUID(), expectedRevision: 0, scope: {kind: 'PROJECT', projectId: pid, versionId: null}, payload: {canonicalVersion: 'v2.2.0'}})
      const vid = cv.body.evidenceRefs[0]
      const prow = (await client.get('/api/v1/projects')).body.data.find(x => x.projectId === pid)
      await client.post('/api/v1/projects/' + pid + '/bindings', {
        schemaVersion: 1, action: 'bindProject', commandId: randomUUID(), expectedRevision: prow.revision,
        scope: {kind: 'PROJECT', projectId: pid, versionId: null}, payload: {repoId: 'r1', rootRef: 'ws-main', executor: 'local-codex', environment: 'local'},
      })
      const scope = {projectId: pid, versionId: vid, repoId: 'r1', ref: 'main'}
      const bm = await client.post('/api/v1/continuity/exchange/bind', {...scope, remoteKey: 'drive_out', rootKey: 'out-root', direction: 'outbox', pollEnabled: false, requestId: 'j06fk-bind', revision: 0})
      c.ok(bm.status === 200, 'fake GitHub drift env bind outbox 200', bm.raw.slice(0, 200))
      const t04 = await client.post('/api/v1/continuity/exchange/context-preview', {...scope, requestId: 'j06fk-ctx'})
      c.ok(t04.status === 200 && t04.body.commitSha === baseCommit.sha, 'fake GitHub preview pinned to initial head')
      const prep = await client.post('/api/v1/continuity/exchange/prepare', {...scope, contextPreviewId: t04.body.previewId, requestId: 'j06fk-prep'})
      c.ok(prep.status === 200, 'prepare before branch move 200', prep.raw.slice(0, 200))

      // Remote branch HEAD moves AFTER preview/prepare.
      fakeGh.addCommit('j06-branch-moved', {branch: 'main', parentSha: baseCommit.sha})
      const verify = await client.post('/api/v1/continuity/exchange/context-verify', {projectId: pid, versionId: vid, previewId: t04.body.previewId})
      c.ok(verify.status === 409 && verify.body?.error?.code === 'STALE', 'context-verify after remote HEAD move returns 409 STALE', verify.status + ' ' + verify.raw.slice(0, 200))
      const send = await client.post('/api/v1/continuity/exchange/send', {
        projectId: pid, versionId: vid, exportId: prep.body.exportId, approvedDigest: prep.body.approvedDigest,
      })
      c.ok(send.status === 409 && send.body?.error?.code === 'STALE', 'send after remote HEAD move refused 409 STALE', send.status + ' ' + send.raw.slice(0, 200))
      c.ok(putCalls.length === 0 && countFilesInDir(iso.remoteOutDir) === 0, 'branch-drift refusal issued ZERO adapter.put and ZERO remote files')
      void hostRef
      const obs = {
        layer: 'fake-runner', contextVerifyStatus: verify.status, contextVerifyCode: verify.body?.error?.code ?? null,
        sendStatusAfterDrift: send.status, sendErrorCodeAfterDrift: send.body?.error?.code ?? null,
        adapterPutCalls: putCalls.length, remoteFilesAfterDrift: countFilesInDir(iso.remoteOutDir),
      }
      ctx.writeJson(join(ctx.evidenceDir, 'j06-branch-drift-fake.json'), obs)
      return obs
    } finally {
      await new Promise(r => { server.close(() => r()); server.closeAllConnections?.() })
      try { store.close() } catch {}
    }
  }))

  return buildJourneyRow({
    id: 'J06', title: '提交后发件（当前 T07 已推送非 main commit/tree）',
    expected: '真实 GitHub GET-only 核对 T07 commit/tree；未推送、远端移动、跨项目均拒绝；只读准备零上传、用户可取消；fake 与真实 GitHub 分层不互签',
    layers, observed: layers[0]?.observed ?? {},
  })
}
