import {existsSync, writeFileSync, readFileSync, mkdirSync} from 'node:fs'
import {join, dirname} from 'node:path'
import {createHash} from 'node:crypto'

import {
  evaluateRealDriveGate, evaluateGeminiManualGate,
} from './gating.mjs'
import {
  runLayer, ensureDir, sha256, createBoundProject, startStagedInProcessRetry,
  seedRepositoriesAndRoots, withStoppedStore, makeAuditedGithubTransport, resolveGithubToken,
  NON_MAIN_BRANCH, TALLY_SLUG, T07_COMMIT, T07_TREE,
} from './common.mjs'

// R8.2 T08 J07 (real Drive, strict explicit approval) and J08 (human Gemini Web, never simulated).

export function buildRealDrivePlanIfApproved(env, opts = {}) {
  const gate = evaluateRealDriveGate(env, {configExists: opts.configExists === true})
  if (!gate.allowed) return {approved: false, code: gate.code, uniqueGap: gate.uniqueGap, missing: gate.missing, roots: []}
  const baseAlias = typeof opts.baseAlias === 'string' && opts.baseAlias.trim() ? opts.baseAlias.trim() : 'approvedExchangeRemote'
  const target = baseAlias.replace(/:$/, '') + ':' + gate.rootPath
  return {
    approved: true,
    code: gate.code,
    remoteKey: gate.remoteKey,
    rootKey: 't08-real-drive-approved',
    rootPath: gate.rootPath,
    roots: [{remoteKey: gate.remoteKey, rootKey: 't08-real-drive-approved', label: 'Operator-approved isolated T08 test subfolder', target, mode: 'readwrite', readOnly: false}],
    stagingRoot: opts.stagingRoot,
    stagingDir: opts.stagingDir,
    cfgFile: opts.cfgFile ?? gate.configPath,
  }
}

export async function runJ07(ctx) {
  const t0 = Date.now()
  const env = ctx.env ?? process.env
  const cfgPath = typeof env.TALLY_R82_DRIVE_APPROVED_CONFIG === 'string' ? env.TALLY_R82_DRIVE_APPROVED_CONFIG.trim() : ''
  const configExists = cfgPath ? existsSync(cfgPath) : false
  const gate = evaluateRealDriveGate(env, {configExists})
  const plan = gate.allowed
    ? buildRealDrivePlanIfApproved(env, {configExists, baseAlias: env.TALLY_R82_DRIVE_APPROVED_RCLONE_ALIAS, stagingRoot: join(ctx.workDir, 'j07-real-drive-stg'), stagingDir: join(ctx.workDir, 'j07-real-drive-up'), cfgFile: cfgPath})
    : {approved: false, code: gate.code, uniqueGap: gate.uniqueGap, missing: gate.missing, roots: []}
  const approved = Boolean(plan.approved)

  if (!approved) {
    const code = gate.allowed ? 'REAL_DRIVE_EXPLICIT_APPROVAL_MISSING' : gate.code
    const uniqueGap = code === 'REAL_DRIVE_EXPLICIT_APPROVAL_MISSING' ? 'REAL_DRIVE_EXPLICIT_APPROVAL_MISSING' : code
    const row = {
      id: 'J07',
      title: '真实 Drive（仅显式获准专用测试根）',
      status: 'NOT_RUN',
      reasonCode: code,
      uniqueGaps: [uniqueGap],
      command: 'pure gate evaluateRealDriveGate + buildRealDrivePlanIfApproved (no real Drive command executed)',
      expected: '仅在操作者显式给出 4 项许可且根为非裸子目录时执行上传/远端回读/列举/重启再拉取/逐字节校验；否则 NOT_RUN 单列唯一外因缺口，绝不推断许可',
      passFailSkip: {pass: 0, fail: 0, skip: 0},
      exitCodes: [],
      durationMs: Date.now() - t0,
      layers: [{
        layer: 'real-drive',
        status: 'NOT_RUN',
        command: 'real-drive layer NOT_RUN (zero real Drive API/rclone calls made)',
        exitCode: null,
        exitCodeReason: 'NOT_RUN_EXTERNAL_PREREQUISITE',
        expected: 'real Drive upload + readback SHA-256 + list + Store reopen pull + non-overwrite proof on approved subfolder',
        observed: {
          gateAllowed: false, gateCode: code, missing: plan.missing ?? gate.missing ?? [],
          realDriveCallsMade: 0, uploadedBytes: 0, userDrivePermissionInferred: false, userRcloneConfigRead: false,
        },
        passFailSkip: {pass: 0, fail: 0, skip: 0},
        evidence: [],
        reasons: ['Explicit operator-approved real Drive test root and 4-part permission are not provided in this environment; recorded NOT_RUN with single external gap code ' + code + '.'],
        durationMs: 0,
      }],
      observed: {
        gateAllowed: false, gateCode: code, gateMissing: plan.missing ?? gate.missing ?? [],
        realDriveCallsMade: 0, uploadedBytes: 0, userDrivePermissionInferred: false, userRcloneConfigRead: false,
        uniqueGap: uniqueGap,
        nextForOperator: [
          'Prepare a dedicated isolated rclone config containing ONLY an operator-owned test remote alias (never shared from personal config).',
          'Choose a dedicated non-root subfolder (e.g. a dedicated T08 synthetic test directory).',
          'Set TALLY_R82_ALLOW_REAL_DRIVE=1, TALLY_R82_DRIVE_APPROVED_CONFIG, TALLY_R82_DRIVE_APPROVED_REMOTE (logical key), TALLY_R82_DRIVE_APPROVED_ROOT (subfolder path), TALLY_R82_DRIVE_APPROVED_RCLONE_ALIAS (config alias) and re-run tests/v220/journeys/r82/run.mjs.',
          'Never grant broader root access; uploaded test files are never deleted by Tally.',
        ],
      },
      failures: [],
    }
    return {row, externalGap: {journey: 'J07', gapId: uniqueGap, layer: 'real-drive', status: 'NOT_RUN', externalCause: true, reason: row.layers[0].reasons[0]}}
  }

  // Only reachable if operator explicitly supplied all 4 approvals + config alias in a future replay.
  const layer = await runLayer({layer: 'real-drive', command: 'real Drive adapter synthetic upload/readback/list/reopen/pull byte-verify (explicit approval)', expected: 'all real Drive roundtrip and non-overwrite checks pass', evidence: ['j07-real-drive.json'], sanitize: ctx.sanitize}, async c => {
    const loadStaged = ctx.loadStaged
    const {createRcloneAdapter} = await loadStaged('apps/tally-host/src/adapters/rclone/index.ts')
    const {createNew, openKnown} = await loadStaged('apps/tally-host/src/storage/index.ts')
    const {registerMigrations} = await loadStaged('apps/tally-host/src/routes/index.ts')
    const rDir = join(ctx.workDir, 'j07-real-drive-runtime')
    mkdirSync(rDir, {recursive: true})
    const roots = plan.roots
    const adapterOpts = {
      executable: ctx.rcloneExe, configPath: plan.cfgFile, homeDir: join(rDir, 'home'), tempDir: join(rDir, 'tmp'),
      roots, staging: {'t08-real-drive-approved': {root: plan.stagingDir, readOnly: false}}, stagingRoot: plan.stagingRoot,
      limits: {maxBytes: 1048576, maxEntries: 50, timeoutMs: 60000},
    }
    for (const d of [adapterOpts.homeDir, adapterOpts.tempDir]) mkdirSync(d, {recursive: true})
    const adapter = createRcloneAdapter(adapterOpts)
    const aliasName = plan.roots[0].target.split(':')[0]
    const aliasDigest = createHash('sha256').update(aliasName).digest('hex')
    const rootPath = plan.rootPath
    const tag = sha256(String(Date.now())).slice(0, 10)
    const relA = rootPath + '/t08 synth 中文 ' + tag + '.txt'
    const contentA = Buffer.from('R8.2 J07 synthetic Drive roundtrip ' + tag + ' UTF-8 中文\n', 'utf8')
    const shaA = sha256(contentA)
    mkdirSync(join(plan.stagingDir, rootPath), {recursive: true})
    writeFileSync(join(plan.stagingDir, relA), contentA)
    const put1 = await adapter.put({remoteKey: plan.remoteKey, rootKey: plan.rootKey, stagingKey: plan.rootKey, relativePath: relA})
    c.ok(put1.sha256 === shaA, 'real Drive put sha256 matches', JSON.stringify(put1).slice(0, 200))
    const pull1 = await adapter.pull({remoteKey: plan.remoteKey, rootKey: plan.rootKey, relativePath: relA, expectedSha256: shaA})
    c.ok(readFileSync(pull1.localPath).equals(contentA), 'real Drive readback bytes equal local bytes')
    const listed = await adapter.list({remoteKey: plan.remoteKey, rootKey: plan.rootKey, relativePath: rootPath})
    c.ok(listed.entries.some(e => e.name.endsWith(tag + '.txt')), 'real Drive list sees uploaded synthetic file')

    const migrations = registerMigrations()
    const s1 = createNew({directory: join(rDir, 'store1'), namespace: 'tally', migrations})
    c.ok(s1.kind === 'opened', 'Store create for restart-pull check')
    s1.store.close()
    const s2 = openKnown({directory: join(rDir, 'store1'), namespace: 'tally', migrations})
    c.ok(s2.kind === 'opened', 'real Store openKnown reopen for pull-after-restart')
    const pull2 = await adapter.pull({remoteKey: plan.remoteKey, rootKey: plan.rootKey, relativePath: relA, expectedSha256: shaA})
    c.ok(readFileSync(pull2.localPath).equals(contentA), 'pull after real Store reopen is byte-identical')
    s2.store.close()

    writeFileSync(join(plan.stagingDir, relA), 'DIFFERENT-SECOND-WRITE')
    let overwriteRefused = false
    try { await adapter.put({remoteKey: plan.remoteKey, rootKey: plan.rootKey, stagingKey: plan.rootKey, relativePath: relA}) } catch (e) { overwriteRefused = e && e.code === 'CONFLICT' }
    c.ok(overwriteRefused, 'different content put to existing remote path refused with CONFLICT (no overwrite)')
    const pull3 = await adapter.pull({remoteKey: plan.remoteKey, rootKey: plan.rootKey, relativePath: relA})
    c.ok(readFileSync(pull3.localPath).equals(contentA), 'original remote bytes unchanged after overwrite attempt')
    writeJsonSanitizedLocal(ctx, 'j07-real-drive.json', {aliasSha256: aliasDigest, rootKey: plan.rootKey, relativeFileName: relA.slice(rootPath.length + 1), contentSha256: shaA, remotePathDigest: sha256(relA)})
    return {aliasSha256: aliasDigest, rootKey: plan.rootKey, contentSha256: shaA, nonOverwriteRefused: overwriteRefused, storeReopenPullVerified: true, remoteDeleted: false}
  })
  const row = {
    id: 'J07', title: '真实 Drive（显式获准专用测试根）', status: layer.status === 'PASS' ? 'PASS' : 'FAIL',
    reasonCode: layer.status === 'PASS' ? null : 'REAL_DRIVE_LAYER_FAILED', uniqueGaps: [],
    command: layer.command, expected: layer.expected, passFailSkip: layer.passFailSkip, exitCodes: [layer.exitCode],
    durationMs: Date.now() - t0, layers: [layer], observed: layer.observed, failures: layer.reasons,
  }
  return {row, externalGap: row.status === 'PASS' ? null : {journey: 'J07', gapId: 'J07_REAL_DRIVE_FAILED', layer: 'real-drive', status: 'FAIL', externalCause: false, reason: layer.reasons.join('; ')}}
}

function writeJsonSanitizedLocal(ctx, name, obj) {
  ctx.writeJson(join(ctx.evidenceDir, name), obj)
}

export async function runJ08(ctx) {
  const t0 = Date.now()
  const env = ctx.env ?? process.env
  const receiptPath = typeof env.TALLY_R82_GEMINI_HUMAN_RECEIPT === 'string' ? env.TALLY_R82_GEMINI_HUMAN_RECEIPT.trim() : ''
  const receiptExists = receiptPath ? existsSync(receiptPath) : false
  const gate = evaluateGeminiManualGate(env, {receiptExists})

  // Prepare genuine Host-generated minimal package + launch text (read-only prepare, ZERO upload anywhere).
  // Runs on staged Host with real local rclone outbox root configured (never sent) and real GitHub GET context.
  const r = makeIsolatedLocalForJ08(ctx)
  const provide = makeJ08Provide(ctx, r)
  const location = join(ctx.workDir, 'j08-staged-data')
  let h = await startStagedInProcessRetry({out: ctx.out, pin: ctx.pin, mode: 'init', location, provide})
  await h.stop()
  await withStoppedStore(ctx.out, location, store => {
    seedRepositoriesAndRoots(store, [{repoId: 'r1', name: TALLY_SLUG, roots: [{rootRef: 'ws-main', label: 'ws-main'}]}])
  })
  h = await startStagedInProcessRetry({out: ctx.out, pin: ctx.pin, mode: 'open', location, provide})

  let pkg = null, prepErr = null
  try {
    const {loginHttp} = ctx.r81
    const login = await loginHttp(h.origin, 't08j08owner', 'password-123', true)
    if (login.status !== 200) throw new Error('J08 login failed')
    const session = {cookie: login.cookie, csrf: login.csrf}
    const client = ctx.r81.authedClient({origin: h.origin, ...session})
    const proj = await createBoundProject(client, 'T08 J08 Minimal Material Project', {repoId: 'r1', rootRef: 'ws-main'})
    const scope = {projectId: proj.projectId, versionId: proj.versionId, repoId: 'r1', ref: NON_MAIN_BRANCH}
    const b = await client.post('/api/v1/continuity/exchange/bind', {
      ...scope, remoteKey: 'drive_out', rootKey: 'out-root', direction: 'outbox', pollEnabled: false,
      requestId: 'j08-bind-' + Date.now(), revision: 0,
    })
    if (b.status !== 200) throw new Error('J08 bind outbox failed ' + b.status + ' ' + b.raw)
    // Local rclone alias binding above only stores mapping metadata; no remote upload occurs on prepare.

    const t07Commit = ctx.readerCommitInfo ? (await ctx.readerCommitInfo(T07_COMMIT)) : null
    void t07Commit
    const cp = await client.post('/api/v1/continuity/exchange/context-preview', {
      ...scope, commit: T07_COMMIT, historyMode: ctx.liveBranchHead !== T07_COMMIT, requestId: 'j08-ctx-' + Date.now(),
    })
    if (cp.status !== 200) throw new Error('J08 context-preview failed ' + cp.status + ' ' + cp.raw.slice(0, 300))
    const pr = await client.post('/api/v1/continuity/exchange/prepare', {
      ...scope, contextPreviewId: cp.body.previewId, title: 'T08 最小人工交接验证包',
      notes: '合成最小材料，仅用于操作者手动打开 Gemini Web 的验收步骤，不含项目私有资料。',
      requestId: 'j08-prep-' + Date.now(),
    })
    if (pr.status !== 200) throw new Error('J08 prepare failed ' + pr.status + ' ' + pr.raw.slice(0, 300))
    const dl = await client.get('/api/v1/continuity/exchange/package-download?projectId=' + encodeURIComponent(proj.projectId)
      + '&versionId=' + encodeURIComponent(proj.versionId) + '&operationId=' + encodeURIComponent(pr.body.operationId))
    if (dl.status !== 200) throw new Error('J08 package-download failed ' + dl.status)
    pkg = {pr: pr.body, dl: dl.body}
    void resolve
  } catch (e) {
    prepErr = e
  } finally {
    await h.stop()
  }

  if (!pkg) {
    throw new Error('J08 minimal package preparation failed: ' + String(prepErr?.message || prepErr))
  }

  const {dl, pr} = pkg
  const zipBuf = Buffer.from(dl.zipBase64, 'base64')
  const manifestEntry = dl.files.find(f => f.path === 'manifest.json')
  const manifestObj = JSON.parse(manifestEntry.content)
  const manifestShaActual = sha256(Buffer.from(manifestEntry.content, 'utf8'))
  const launchText = String(dl.launchText || pr.launchText || '').trim()

  // Save launch text, minimal zip and unpacked files directly into T08 evidence root.
  writeFileSync(join(ctx.evidenceDir, 'launch-text.txt'), launchText + '\n', 'utf8')
  writeFileSync(join(ctx.evidenceDir, 'minimal-package.zip'), zipBuf)
  const pkgDir = ensureDir(join(ctx.evidenceDir, 'minimal-package'))
  for (const f of dl.files) {
    if (f.path.includes('..') || f.path.startsWith('/') || f.path.includes('\\')) throw new Error('Unsafe package file path: ' + f.path)
    const target = join(pkgDir, ...f.path.split('/'))
    mkdirSync(dirname(target), {recursive: true})
    writeFileSync(target, Buffer.from(f.content, 'utf8'))
  }

  const {readZipEntries} = await import('./zip.mjs')
  const zipEntries = readZipEntries(zipBuf)
  const names = zipEntries.map(e => e.name)
  const prepChecks = {
    zipMagic: zipBuf.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])),
    hasStartHere: names.includes('START-HERE.md') && dl.files.some(f => f.path === 'START-HERE.md'),
    hasPromptMd: names.includes('prompt.md') && dl.files.some(f => f.path === 'prompt.md'),
    hasTaskJson: names.includes('task.json') && dl.files.some(f => f.path === 'task.json'),
    hasManifestJson: names.includes('manifest.json') && Boolean(manifestObj.packageId),
    manifestShaMatchesRow: manifestShaActual === String(dl.manifestSha256).toLowerCase(),
    packageIdConsistent: manifestObj.packageId === pr.packageId && j08PackageIdFromManifest(manifestObj) === manifestObj.packageId,
    launchTextExactL2: launchText.includes('START-HERE.md') && launchText.includes(String(dl.handoffId || pr.handoffId)) && launchText.includes(String(dl.replyPath || pr.replyPath)),
    localOutboxDirEmptyZeroUpload: ctx.countFilesInDir(r.remoteOutDir) === 0,
    commitIsT07: String(dl.files.length > 0 && pr.commitSha || cpCommit(pr, manifestObj) || '').toLowerCase() === T07_COMMIT || String(pr.commitSha || '').toLowerCase() === T07_COMMIT,
  }
  const todo = {
    schemaVersion: 1,
    journey: 'J08',
    status: 'AWAITING_HUMAN_GEMINI_WEB_SESSION',
    externalPrerequisiteCode: 'GEMINI_HUMAN_SESSION_NOT_STARTED',
    humanSessionStarted: gate.started,
    simulatedReplyCreated: false,
    humanSimulationPerformed: false,
    geminiBrowserAutomationUsed: false,
    modelApiCalled: false,
    preparedMaterial: {
      launchTextFile: 'launch-text.txt',
      minimalZipFile: 'minimal-package.zip',
      unpackedDir: 'minimal-package/',
      packageId: pr.packageId,
      handoffId: dl.handoffId || pr.handoffId,
      replyPath: dl.replyPath || pr.replyPath,
      manifestSha256: manifestShaActual,
      zipSha256: sha256(zipBuf),
      zipBytes: zipBuf.byteLength,
      commitSha: String(pr.commitSha || manifestObj?.source?.commit || '').toLowerCase(),
      files: dl.files.map(f => f.path).sort(),
    },
    manualSteps: [
      '1. 操作者在本地查看 launch-text.txt 与 minimal-package.zip（或 minimal-package/ 展开目录）。',
      '2. 由操作者本人登录已授权的 Gemini Web 账号；自行将 minimal-package.zip（或其中的 START-HERE.md 等材料）通过 Gemini 附件或本人获准的 Drive 目录提供给 Gemini。Tally 不会自动上传、不会自动登录 Gemini、不会推断 Drive 许可。',
      '3. 在 Gemini Web 对话中粘贴 launch-text.txt 全文并发送（模板含 START-HERE.md、prompt.md 目标、基线 commit、replyPath 与 handoffId）。',
      '4. 等待 Gemini 输出一个真实回复文档或文件（含结果与未完成项）。人工导出的 Gemini Docs/文本/文件保存到本地后，使用 Tally 既有收件目录（inbox scan + 明确选择 download）或 R8.1 回交文本入口导入本人暂存；本步骤必须真人操作。',
      '5. 在 Tally 回交预览中核对来源、差异、缺 READY/冲突与待确认项（POST /api/v1/continuity/exchange/material-preview 或 /continuity/receipt）。预览不会执行材料、不会改工作树。',
      '6. 操作者显式点击确认后，走既有 material-confirm / /continuity/apply 提交一次 Snapshot；回复关联可调用 POST /api/v1/continuity/exchange/reply-associate 指定原 handoffId=' + String(dl.handoffId || pr.handoffId) + '（只有真实回复到达后才可关联）。',
      '7. 将人工会话说明、返回文件 SHA-256 与操作者确认写入由操作者指定的回执 JSON（字段 humanConfirmed/openedDriveMaterials/geminiReturnedArtifact/returnedFileSha256/operatorNote），在 TALLY_R82_GEMINI_HUMAN_RECEIPT 中给出路径后重放，由人工核对结果更新 J08 层级状态；绝不以人工仿造回复充当 Gemini 端到端通过。',
    ],
    requiredHumanReceiptFields: ['humanConfirmed', 'openedDriveMaterials', 'geminiReturnedArtifact', 'returnedFileSha256', 'operatorNote'],
    statusForThisRun: 'NOT_RUN',
  }
  ctx.writeJson(join(ctx.evidenceDir, 'J08-manual-todo.json'), todo)
  ctx.writeText(join(ctx.evidenceDir, 'manual-steps.txt'), [
    'R8.2 J08 真实 Gemini Web 人工交接步骤（本次状态：NOT_RUN — 人工会话尚未启动）',
    '==============================================',
    '',
    ...todo.manualSteps,
    '',
    '最小包 packageId: ' + pr.packageId,
    'handoffId: ' + todo.preparedMaterial.handoffId,
    'replyPath: ' + todo.preparedMaterial.replyPath,
    'manifestSha256: ' + manifestShaActual,
    'minimal-package.zip SHA-256: ' + sha256(zipBuf),
    '',
    '短启动词全文（亦保存在 launch-text.txt）：',
    launchText,
  ].join('\n') + '\n')

  const externalCode = 'GEMINI_HUMAN_SESSION_NOT_STARTED'
  const row = {
    id: 'J08',
    title: '真实 Gemini Web（人工打开最小材料并交回文件）',
    status: 'NOT_RUN',
    reasonCode: externalCode,
    uniqueGaps: [externalCode],
    command: 'real staged Host T04 context-preview + T05 prepare + package-download (read-only prepare; zero upload) + evaluateGeminiManualGate',
    expected: '未启动真实 Gemini 人工会话时 J08 为 NOT_RUN（外因唯一缺口），保留短启动词与最小包与具体待办；绝不人工仿冒回交、绝不使用模型 API 或浏览器自动化登录 Gemini',
    passFailSkip: {pass: 0, fail: 0, skip: 0},
    exitCodes: [],
    durationMs: Date.now() - t0,
    layers: [{
      layer: 'human-gemini-web',
      status: 'NOT_RUN',
      command: 'human-gemini-web manual session NOT_RUN (no Gemini session started by operator)',
      exitCode: null,
      exitCodeReason: 'NOT_RUN_EXTERNAL_PREREQUISITE',
      expected: 'human opens authorized minimal Drive material in Gemini Web and returns a document/file, then human confirms diff in Tally',
      observed: {
        started: false, humanSimulationPerformed: false, geminiBrowserAutomationUsed: false, modelApiCalled: false,
        launchTextPreparedAndVerified: Object.values(prepChecks).every(Boolean), prepChecks,
      },
      passFailSkip: {pass: 0, fail: 0, skip: 0},
      evidence: ['launch-text.txt', 'minimal-package.zip', 'J08-manual-todo.json', 'manual-steps.txt'],
      reasons: ['Real Gemini Web human session has not been started in this environment; recorded NOT_RUN under human-gemini-web layer only, never substituted by pure or fake-runner layers.'],
      durationMs: 0,
    }],
    observed: {
      humanSimulationPerformed: false, geminiBrowserAutomationUsed: false, modelApiCalled: false,
      packageId: pr.packageId, handoffId: todo.preparedMaterial.handoffId, replyPath: todo.preparedMaterial.replyPath,
      commitSha: todo.preparedMaterial.commitSha, manifestSha256: manifestShaActual, zipSha256: sha256(zipBuf),
      zipBytes: zipBuf.byteLength, launchTextChars: launchText.length, launchTextSha256: sha256(Buffer.from(launchText + '\n', 'utf8')),
      preparedFiles: todo.preparedMaterial.files, prepChecks,
      todoRelativePath: 'J08-manual-todo.json', launchTextRelativePath: 'launch-text.txt', minimalZipRelativePath: 'minimal-package.zip',
      localOutboxUploadedFiles: r.remoteOutDir ? ctx.countFilesInDir(r.remoteOutDir) : 0,
      noteOnRepoImport: ctxNonRepo(r),
    },
    failures: [],
  }
  return {
    row,
    externalGap: {
      journey: 'J08', gapId: externalCode, layer: 'human-gemini-web', status: 'NOT_RUN', externalCause: true,
      reason: row.layers[0].reasons[0], todoRelativePath: 'J08-manual-todo.json', launchTextRelativePath: 'launch-text.txt', minimalZipRelativePath: 'minimal-package.zip',
    },
  }
}

function j08PackageIdFromManifest(m) { return m && m.packageId }
function cpCommit(pr, m) { return pr && pr.commitSha ? pr.commitSha : (m && m.source && m.source.commit) }
function ctxNonRepo(r) { return r && r.aliasLabel ? r.aliasLabel : 'local-alias' }

function makeIsolatedLocalForJ08(ctx) {
  const {makeIsolatedRclone} = ctx.helpers
  return makeIsolatedRclone(join(ctx.workDir, 'j08-rclone'), 'j08iso')
}

function makeJ08Provide(ctx, r) {
  return () => ({exchange: r.exchange, ...(typeof ctx.githubTransport === 'function' ? {githubTransport: ctx.githubTransport} : {})})
}
