// R8.2 T08 replayable acceptance entry for J01–J12.
// Usage:
//   node tests/v220/journeys/r82/run.mjs [--evidence <dir>] [--work <dir>] [--only J01,J07,J08]
// Layered result output: results.json, j-summary.json, experience.jsonl, SHA256SUMS, logs/, screenshots/,
// launch-text.txt, minimal-package.zip, minimal-package/, J08-manual-todo.json, manual-steps.txt.
// Never calls real Google Drive or Gemini unless explicit external approvals exist; never automates Gemini.

import {execFileSync, spawnSync} from 'node:child_process'
import {existsSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, mkdtempSync, realpathSync, lstatSync, statSync} from 'node:fs'
import {join, dirname, resolve, relative, sep, isAbsolute} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'

import {
  REPO_ROOT, NON_MAIN_BRANCH, TALLY_SLUG, resolveRcloneExe, makeStagedModuleLoader,
  createSanitizer, writeJsonSanitized, writeTextSanitized, makeAuditedGithubTransport, resolveGithubToken,
  countFilesInDir, sha256, httpCall, loginHttp, authedClient, freePort, cleanChildEnv, runProcess, parseTapSummary,
  makeIsolatedRclone,
} from './common.mjs'
import {stageProduction} from '../r81/lib/staged-harness.mjs'
import {computeEngineeringGate, computeLayerSummary} from './summary.mjs'
import {runJ01, runJ02, runJ03, runJ04, runJ05, runJ06} from './j01-j06.mjs'
import {runJ07, runJ08} from './j07-j08.mjs'
import {runJ09, runJ10, getSharedBrowserJ10} from './j09-j10.mjs'
import {runJ11, runJ12} from './j11-j12.mjs'

export {computeEngineeringGate, computeLayerSummary}

function defaultEvidenceDir(repoRoot) {
  const parent2 = dirname(dirname(repoRoot))
  return join(parent2, '_tmp', 'TALLY_V220_R82', 'tally', 'T08')
}

function walkDeliverableFiles(dir, workDir) {
  const out = []
  function visit(d) {
    for (const name of readdirSync(d).sort()) {
      const full = join(d, name)
      if (workDir && (full === workDir || full.startsWith(workDir + sep))) continue
      const st = lstatSync(full)
      if (st.isDirectory()) visit(full)
      else if (st.isFile()) out.push(full)
    }
  }
  visit(dir)
  return out.sort()
}

function cleanOldDeliverables(evidenceDir) {
  for (const sub of ['screenshots', 'logs', 'downloads', 'minimal-package']) {
    rmSync(join(evidenceDir, sub), {recursive: true, force: true, maxRetries: 3, retryDelay: 100})
  }
  for (const name of readdirSync(evidenceDir)) {
    if (name === 'red.txt' || name === 'green.txt' || name === 'pure-units.log') continue
    if (/^j\d{2}.*\.json$/i.test(name) || name === 'j10-browser-summary.json' || ['results.json', 'j-summary.json', 'experience.jsonl', 'SHA256SUMS', 'J08-manual-todo.json', 'manual-steps.txt', 'launch-text.txt', 'minimal-package.zip'].includes(name)) {
      rmSync(join(evidenceDir, name), {force: true})
    }
  }
  mkdirSync(join(evidenceDir, 'logs'), {recursive: true})
  mkdirSync(join(evidenceDir, 'screenshots'), {recursive: true})
}

function fallbackLayerForJourney(id) {
  if (id === 'J10') return 'installed-browser'
  if (id === 'J07') return 'real-drive'
  if (id === 'J08') return 'human-gemini-web'
  if (id === 'J06') return 'real-github-get'
  if (id === 'J12') return 'fake-runner'
  return 'real-rclone-local'
}

export async function runR82Acceptance(opts = {}) {
  const repoRoot = realpathSync(opts.repoRoot || REPO_ROOT).replace(/[\\/]+$/, '')
  const evidenceDir = resolve(opts.evidenceDir || process.env.TALLY_R82_T08_EVIDENCE || defaultEvidenceDir(repoRoot))
  mkdirSync(evidenceDir, {recursive: true})
  const workDir = opts.workDir
    ? (mkdirSync(opts.workDir, {recursive: true}), realpathSync(opts.workDir))
    : realpathSync(mkdtempSync(join(realpathSync(tmpdir()), 't08-r82-work-')))
  cleanOldDeliverables(evidenceDir)

  const gitOut = args => execFileSync('git', args, {cwd: repoRoot, encoding: 'utf8', shell: false, windowsHide: true}).trim()
  const headSha = gitOut(['rev-parse', 'HEAD'])
  const sourceTree = gitOut(['rev-parse', 'HEAD^{tree}'])
  const r4PinRaw = JSON.parse(readFileSync(join(repoRoot, 'apps/tally-host/src/elements/r4/pin.json'), 'utf8'))

  const rcloneExe = resolveRcloneExe()
  const githubToken = resolveGithubToken()

  // Real SDK original core tgz digest check (never fabricates a substitute package if missing).
  let sdkRecord = {package: '@kaicreator/domain-harness', version: '0.11.11', expectedCoreSha256: '5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3', present: false, verified: false}
  const coreTgzPath = join(repoRoot, 'apps/tally-host/dist/vendor/kaicreator-domain-harness-0.11.11.tgz')
  try {
    const {checkBytes} = await import(pathToFileURL(join(repoRoot, 'scripts/v220/sdk-digest.mjs')).href)
    const res = checkBytes('core', coreTgzPath)
    sdkRecord = {...sdkRecord, present: true, verified: res.digest === sdkRecord.expectedCoreSha256, coreSha256: res.digest, bytes: res.bytes}
  } catch (e) {
    sdkRecord = {...sdkRecord, present: existsSync(coreTgzPath), error: String(e?.message || e).slice(0, 120)}
  }

  // Real stage.mjs into a fresh OUT inside isolated workDir (outside repo and outside evidenceDir).
  const stageOut = join(workDir, 'stage-out-' + Date.now().toString(36) + '-' + randomUUID().slice(0, 5))
  const stageLogDir = join(evidenceDir, 'logs', 'stage')
  const stageInfo = stageProduction(repoRoot, stageOut, stageLogDir)
  const sanitize = createSanitizer({repoRoot, workDir, evidenceDir, out: stageOut, rcloneExe, githubToken})
  // Re-write stage logs through sanitizer (never leave raw paths in evidence logs).
  for (const lf of ['stage.stdout.log', 'stage.stderr.log']) {
    const p = join(stageLogDir, lf)
    if (existsSync(p)) writeTextSanitized(p, readFileSync(p, 'utf8'), sanitize)
  }
  // Verify integrity pin using unmodified staged integrity.mjs.
  const integrityMod = await import(pathToFileURL(join(stageOut, 'scripts/v220/package/integrity.mjs')).href)
  integrityMod.verify(stageOut, stageInfo.pin)

  const loadStaged = makeStagedModuleLoader(stageOut)
  const {createFetchTransport} = await loadStaged('apps/tally-host/src/adapters/github/transport.ts')
  const {createGithubCommitContextReader} = await loadStaged('apps/tally-host/src/adapters/github/commit-context.ts')

  const prevGhToken = process.env.GH_TOKEN
  if (githubToken) process.env.GH_TOKEN = githubToken

  try {
    const tempAudited = makeAuditedGithubTransport(createFetchTransport, githubToken)
    const liveReader = createGithubCommitContextReader(tempAudited.transport, {timeoutMs: 20000, maxAttempts: 3})
    const headProbe = await liveReader.head(TALLY_SLUG, NON_MAIN_BRANCH)
    if (!headProbe.ok) throw new Error('T08_LIVE_GITHUB_HEAD_UNAVAILABLE: ' + JSON.stringify(headProbe).slice(0, 200))
    const liveBranchHead = headProbe.value

    const ctx = {
      repoRoot, workDir, evidenceDir, out: stageOut, pin: stageInfo.pin, stageInfo, rcloneExe, githubToken,
      liveBranchHead, loadStaged, sanitize,
      githubTransport: undefined, // Let staged Host default context-service use audited process.env.GH_TOKEN GETs unless per-journey override supplied.
      r81: {httpCall, loginHttp, authedClient, freePort, sha256, cleanChildEnv, runProcess, parseTapSummary},
      helpers: {makeIsolatedRclone},
      countFilesInDir,
      writeJson: (absPath, obj) => writeJsonSanitized(absPath, obj, sanitize),
      writeText: (absPath, txt) => writeTextSanitized(absPath, txt, sanitize),
      newAuditedGithub: () => makeAuditedGithubTransport(createFetchTransport, githubToken),
      getBrowserJ10: () => getSharedBrowserJ10(ctx),
    }

    const only = opts.only ? new Set(String(opts.only).split(',').map(s => s.trim().toUpperCase()).filter(Boolean)) : null
    const externalGaps = [], independentGaps = []
    const byFn = {
      J01: async () => ({row: await runJ01(ctx)}),
      J02: async () => ({row: await runJ02(ctx)}),
      J03: async () => ({row: await runJ03(ctx)}),
      J04: async () => ({row: await runJ04(ctx)}),
      J05: async () => runJ05(ctx),
      J06: async () => ({row: await runJ06(ctx)}),
      J07: async () => runJ07(ctx),
      J08: async () => runJ08(ctx),
      J09: async () => ({row: await runJ09(ctx)}),
      J10: async () => ({row: await runJ10(ctx)}),
      J11: async () => ({row: await runJ11(ctx)}),
      J12: async () => ({row: await runJ12(ctx)}),
    }

    const journeys = []
    for (let i = 1; i <= 12; i++) {
      const id = 'J' + String(i).padStart(2, '0')
      if (only && !only.has(id)) continue
      const t0 = Date.now()
      try {
        const out = await byFn[id]()
        journeys.push(out.row)
        if (out.externalGap) externalGaps.push(out.externalGap)
        if (out.independentGap) independentGaps.push(out.independentGap)
      } catch (e) {
        const reason = sanitize.text(String(e?.stack || e?.message || e))
        const layer = fallbackLayerForJourney(id)
        journeys.push({
          id, title: id + ' (journey-level exception)', status: 'FAIL', reasonCode: 'JOURNEY_HARNESS_EXCEPTION',
          uniqueGaps: [], command: 'runR82Acceptance journey ' + id, expected: 'journey completes without harness exception',
          passFailSkip: {pass: 0, fail: 1, skip: 0}, exitCodes: [1], durationMs: Date.now() - t0,
          layers: [{
            layer, status: 'FAIL', command: 'journey harness ' + id, expected: 'no unhandled exception', exitCode: 1,
            passFailSkip: {pass: 0, fail: 1, skip: 0}, observed: {}, reasons: [reason], evidence: [], durationMs: Date.now() - t0,
          }],
          observed: {}, failures: [reason],
        })
      }
      // Persist incremental progress so partial runs are inspectable even if interrupted later.
      writeJsonSanitized(join(evidenceDir, 'j-progress-partial.json'), {completedSoFar: journeys.map(j => ({id: j.id, status: j.status}))}, sanitize)
    }

    // Drop temporary partial progress marker from final deliverables (not part of clean schema).
    try { rmSync(join(evidenceDir, 'j-progress-partial.json'), {force: true}) } catch {}

    journeys.sort((a, b) => a.id.localeCompare(b.id))
    const engineeringGate = computeEngineeringGate(journeys)
    const byLayer = computeLayerSummary(journeys)
    const statusCounts = {PASS: 0, FAIL: 0, NOT_RUN: 0, ENV_BLOCKED: 0}
    for (const j of journeys) statusCounts[j.status] = (statusCounts[j.status] || 0) + 1

    const screenshotsDir = join(evidenceDir, 'screenshots')
    const screenshots = existsSync(screenshotsDir) ? readdirSync(screenshotsDir).filter(n => n.endsWith('.png')).sort() : []

    const jSummary = {
      total: journeys.length,
      statusCounts,
      journeys: journeys.map(j => ({id: j.id, title: j.title, status: j.status, reasonCode: j.reasonCode, pass: j.passFailSkip.pass, fail: j.passFailSkip.fail, skip: j.passFailSkip.skip, uniqueGaps: j.uniqueGaps, exitCodes: j.exitCodes})),
      engineeringGate,
    }

    const results = sanitize.json({
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      environment: {os: process.platform, arch: process.arch, node: process.version},
      headSha, sourceTree, branch: NON_MAIN_BRANCH,
      stage: {pin: stageInfo.pin, files: stageInfo.files, exitCode: stageInfo.exitCode, durationMs: stageInfo.durationMs, command: 'node scripts/v220/package/stage.mjs <fresh OUT>'},
      r4Pin: {commit: r4PinRaw.commit, tree: r4PinRaw.tree, package: r4PinRaw.package, evidence: r4PinRaw.evidence, elementIds: r4PinRaw.elementIds},
      sdk: sdkRecord,
      journeyEntry: {
        testCommand: 'node --test "tests/v220/nodes/R82/T08/*.test.mjs"',
        journeyCommand: 'node tests/v220/journeys/r82/run.mjs --evidence <evidence-dir>',
        moduleExports: 'tests/v220/journeys/r82/run.mjs#runR82Acceptance(opts)',
      },
      journeys, journeySummary: jSummary, byLayer, externalGaps, independentGaps, engineeringGate,
      screenshots,
      preparedArtifacts: {
        launchText: 'launch-text.txt', minimalZip: 'minimal-package.zip', minimalPackageDir: 'minimal-package/',
        manualTodo: 'J08-manual-todo.json', manualSteps: 'manual-steps.txt',
      },
      failureRecords: journeys.filter(j => j.status === 'FAIL').map(j => ({
        id: j.id, reasonCode: j.reasonCode, reasons: j.failures, fixCommit: null,
      })),
    })

    writeJsonSanitized(join(evidenceDir, 'results.json'), results, sanitize)
    writeJsonSanitized(join(evidenceDir, 'j-summary.json'), jSummary, sanitize)

    const experienceLines = []
    for (const j of results.journeys) {
      if (j.status === 'FAIL') {
        experienceLines.push(JSON.stringify({id: j.id, status: 'FAIL', kind: 'failure', reasonCode: j.reasonCode, reasons: j.failures.map(r => String(r).slice(0, 400)), fixCommit: null, commit: headSha, tree: sourceTree}))
      } else if (j.status === 'NOT_RUN') {
        experienceLines.push(JSON.stringify({id: j.id, status: 'NOT_RUN', kind: 'external-not-run', reasonCode: j.reasonCode, uniqueGaps: j.uniqueGaps, next: j.layers[0]?.reasons?.[0] ?? '', commit: headSha, tree: sourceTree}))
      }
    }
    for (const g of results.independentGaps) {
      experienceLines.push(JSON.stringify({id: g.journey, status: g.status, kind: 'independent-gap', gapId: g.gapId, reason: g.reason, commit: headSha, tree: sourceTree}))
    }
    writeTextSanitized(join(evidenceDir, 'experience.jsonl'), experienceLines.map(l => sanitize.text(l)).join('\n') + (experienceLines.length ? '\n' : ''), sanitize)

    // SHA256SUMS over all deliverables in evidenceDir (excluding SHA256SUMS itself and any nested workDir).
    const files = walkDeliverableFiles(evidenceDir, workDir).filter(f => relative(evidenceDir, f) !== 'SHA256SUMS')
    const sums = files.map(f => sha256(readFileSync(f)) + '  ' + relative(evidenceDir, f).split(sep).join('/'))
    writeFileSync(join(evidenceDir, 'SHA256SUMS'), sums.join('\n') + '\n', 'utf8')

    return results
  } finally {
    if (prevGhToken === undefined) delete process.env.GH_TOKEN
    else process.env.GH_TOKEN = prevGhToken
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const get = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null }
  const evidence = get('--evidence') || process.env.TALLY_R82_T08_EVIDENCE || defaultEvidenceDir(realpathSync(REPO_ROOT).replace(/[\\/]+$/, ''))
  const work = get('--work') || null
  const only = get('--only') || null
  const t0 = Date.now()
  const res = await runR82Acceptance({evidenceDir: evidence, workDir: work, only})
  const summaryLine = {
    ok: res.engineeringGate.allExpectedMet,
    headSha: res.headSha, sourceTree: res.sourceTree, stagePin: res.stage.pin,
    journeySummary: res.journeySummary.statusCounts,
    externalStatus: res.engineeringGate.externalStatus,
    durationMs: Date.now() - t0,
    evidenceDirName: 'T08',
  }
  const onlyOk = only ? res.journeys.every(j => j.status === 'PASS' || (j.status === 'NOT_RUN' && ['J07', 'J08'].includes(j.id) && Array.isArray(j.uniqueGaps) && j.uniqueGaps.length === 1)) : res.engineeringGate.allExpectedMet
  console.log(JSON.stringify(summaryLine))
  process.exitCode = onlyOk ? 0 : 1
}
