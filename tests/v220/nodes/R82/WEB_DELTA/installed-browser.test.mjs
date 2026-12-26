import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync, spawn} from 'node:child_process'
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'

import {
  startStagedInProcessRetry, withStoppedStore, seedRepositoriesAndRoots, createBoundProject,
  loginHttp, authedClient, freePort, CHROME, resolveGithubToken,
} from '../../../journeys/r82/common.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..', '..', '..', '..')
const work = join('D:/xDev/_tmp/TALLY_V220_R82_WEB_DELTA', 'installed-work-' + randomUUID().slice(0, 8))
const evidence = 'D:/xDev/_tmp/TALLY_V220_R82_WEB_DELTA/installed-browser'
const REF_A = 'task/tally-v220-r82-exchange', REF_B = 'main'
const fwd = p => p.replaceAll('\\', '/')
const filesUnder = dir => readdirSync(dir, {withFileTypes: true}).flatMap(e => e.isDirectory() ? filesUnder(join(dir, e.name)) : [join(dir, e.name)])

function exchangeFixture(base, definitions) {
  mkdirSync(base, {recursive: true})
  const dirs = {}
  for (const [key] of definitions) { dirs[key] = join(base, key); mkdirSync(dirs[key], {recursive: true}) }
  for (const key of ['outbox', 'private', 'home', 'tmp', 'cfg']) { dirs[key] = join(base, key); mkdirSync(dirs[key], {recursive: true}) }
  const configPath = join(dirs.cfg, 'rclone.conf')
  const ini = definitions.flatMap(([key, alias]) => ['[' + alias + ']', 'type = alias', 'remote = ' + fwd(dirs[key]), ''])
  writeFileSync(configPath, ini.join('\n'), 'utf8')
  const roots = definitions.map(([rootKey, alias]) => ({remoteKey: 'drive', rootKey, label: 'Web Delta ' + rootKey, target: alias + ':', mode: 'readwrite'}))
  const exchange = {roots, staging: {outbox: dirs.outbox}, stagingRoot: dirs.private, configPath, homeDir: dirs.home, tempDir: dirs.tmp,
    limits: {maxBytes: 10485760, maxEntries: 500, timeoutMs: 60000}}
  return {exchange, dirs}
}

async function runPython(args, restart) {
  return new Promise((resolve, reject) => {
    const child = spawn('python', ['-E', '-B', ...args], {cwd: root, windowsHide: true,
      env: {...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', CHROMIUM_PATH: CHROME}, stdio: ['ignore', 'pipe', 'pipe']})
    let out = '', err = '', busy = false, finished = false
    child.stdout.on('data', d => { out += d })
    child.stderr.on('data', d => { err += d })
    const timer = setInterval(() => {
      if (!restart || busy || finished || !existsSync(restart.request)) return
      busy = true
      restart.run().then(() => { writeFileSync(restart.done, 'done', 'utf8') }).catch(reject).finally(() => { busy = false })
    }, 100)
    child.on('close', code => { finished = true; clearInterval(timer); resolve({code, out, err}) })
  })
}

test('Web Delta real staged installation: trusted provider, GUI W01/W02/W03, W01 Host restart, Chrome 390/1280 and local rclone', {timeout: 600000}, async t => {
  mkdirSync(work, {recursive: true})
  mkdirSync(evidence, {recursive: true})
  const out = join(work, 'stage')
  const stageLog = execFileSync(process.execPath, [join(root, 'scripts/v220/package/stage.mjs'), out], {cwd: root, encoding: 'utf8', timeout: 240000})
  const pinLine = stageLog.trim().split(/\r?\n/).filter(Boolean).at(-1)
  const stageResult = JSON.parse(pinLine)
  assert.ok(stageResult.pin && stageResult.files > 0)
  const githubToken = resolveGithubToken()
  const cases = []

  async function runCase(name, definitions, setup) {
    const base = join(work, name), location = join(base, 'data')
    const {exchange, dirs} = exchangeFixture(base, definitions)
    const port = await freePort()
    let h = await startStagedInProcessRetry({out, pin: stageResult.pin, mode: 'init', location, port, provide: () => ({exchange, ...(githubToken ? {githubAuthorization: async () => 'Bearer ' + githubToken} : {})})})
    await h.stop()
    await withStoppedStore(out, location, store => {
      seedRepositoriesAndRoots(store, [{repoId: 'r1', name: 'kaicreator-mm/tally', roots: [{rootRef: 'ws-main', label: 'ws-main'}]}])
    })
    const open = () => startStagedInProcessRetry({out, pin: stageResult.pin, mode: 'open', location, port, provide: () => ({exchange, ...(githubToken ? {githubAuthorization: async () => 'Bearer ' + githubToken} : {})})})
    h = await open()
    let restarted = false
    try {
      const lg = await loginHttp(h.origin, name + 'owner', 'password-123', true)
      assert.equal(lg.status, 200)
      const client = authedClient({origin: h.origin, cookie: lg.cookie, csrf: lg.csrf})
      const project = await createBoundProject(client, 'Web Delta ' + name, {repoId: 'r1', rootRef: 'ws-main'})
      const cfg = await setup({client, project, dirs, origin: h.origin})
      const ev = join(evidence, name)
      mkdirSync(ev, {recursive: true})
      const args = cfg.args({origin: h.origin, project: project.projectId, version: project.versionId, evidence: ev, out: join(ev, 'summary.json')})
      const restartDir = join(base, 'restart-barrier')
      let restart = null
      if (name === 'w01') {
        mkdirSync(restartDir, {recursive: true})
        args.push('--restart-dir', restartDir)
        restart = {request: join(restartDir, 'restart-request'), done: join(restartDir, 'restart-done'), run: async () => {
          const beforeOrigin = h.origin
          await h.stop()
          h = await open()
          const health = await fetch(h.origin + '/api/v1/session', {method: 'GET'})
          const healthBody = await health.text()
          writeFileSync(join(base, 'restart-result.json'), JSON.stringify({beforeOrigin, afterOrigin: h.origin, healthStatus: health.status, healthBody: healthBody.slice(0, 200)}), 'utf8')
          assert.equal(health.status, 401, 'restarted installed Host preserves anonymous session gate')
          assert.match(healthBody, /SESSION_REQUIRED/)
          restarted = true
        }}
      }
      const result = await runPython(args, restart)
      writeFileSync(join(ev, 'browser.log'), `exit=${result.code}\n${result.out}\n${result.err}`, 'utf8')
      if (result.code !== 0) {
        try {
          const failureHealth = await fetch(h.origin + '/api/v1/session')
          writeFileSync(join(ev, 'failure-health.json'), JSON.stringify({origin: h.origin, status: failureHealth.status, body: (await failureHealth.text()).slice(0, 300)}), 'utf8')
        } catch (error) {
          writeFileSync(join(ev, 'failure-health.json'), JSON.stringify({origin: h.origin, error: String(error)}), 'utf8')
        }
      }
      assert.equal(result.code, 0, name + ': ' + result.out + '\n' + result.err)
      const summary = JSON.parse(readFileSync(join(ev, 'summary.json'), 'utf8'))
      assert.equal(summary.ok, true)
      if (name === 'w02') {
        const manifests = filesUnder(dirs.outbox).filter(f => f.endsWith('manifest.json')).map(f => JSON.parse(readFileSync(f, 'utf8')))
        const packageAudit = manifests.map(m => ({packageId: String(m.packageId ?? m.package?.packageId ?? ''), files: (m.files ?? []).map(f => String(f.path ?? f.name ?? ''))}))
        assert.ok(packageAudit.length >= 2)
        assert.ok(packageAudit.some(m => !m.files.some(f => f.includes('notes.txt'))))
        assert.ok(packageAudit.some(m => m.files.some(f => f.includes('notes.txt'))))
        summary.packageAudit = packageAudit
        writeFileSync(join(ev, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8')
      }
      cases.push({name, ok: true, hostRestarted: restarted, stagePin: stageResult.pin, summary})
    } finally {
      await h.stop()
    }
  }

  await runCase('w01', [['inbox', 'installedw01in']], async ({client, project, dirs}) => {
    const scope = {projectId: project.projectId, versionId: project.versionId, repoId: 'r1', ref: REF_A}
    const bound = await client.post('/api/v1/continuity/exchange/bind', {...scope, remoteKey: 'drive', rootKey: 'inbox', direction: 'inbox', pollEnabled: false, requestId: 'installed-w01-bind', revision: 0})
    assert.equal(bound.status, 200, bound.raw)
    writeFileSync(join(dirs.inbox, 'notes.txt'), '安装版文本材料。\n', 'utf8')
    writeFileSync(join(dirs.inbox, 'sample.csv'), 'id,value\n1,alpha\n2,beta\n', 'utf8')
    writeFileSync(join(dirs.inbox, 'change.diff'), 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-export const a = 1\n+export const a = 2\n', 'utf8')
    return {args: o => [join(root, 'tests/v220/nodes/R82/W01/browser_w01.py'), '--origin', o.origin, '--project', o.project, '--version', o.version, '--ref', REF_A, '--evidence', o.evidence, '--out', o.out]}
  })

  await runCase('w02', [['inbox', 'installedw02in'], ['outbox', 'installedw02out']], async ({client, project, dirs}) => {
    const scope = {projectId: project.projectId, versionId: project.versionId, repoId: 'r1', ref: REF_A}
    for (const direction of ['inbox', 'outbox']) {
      const bound = await client.post('/api/v1/continuity/exchange/bind', {...scope, remoteKey: 'drive', rootKey: direction, direction, pollEnabled: false, requestId: 'installed-w02-' + direction, revision: 0})
      assert.equal(bound.status, 200, bound.raw)
    }
    writeFileSync(join(dirs.inbox, 'notes.txt'), '安装版仅下载不自动附送。\n', 'utf8')
    return {args: o => [join(root, 'tests/v220/nodes/R82/W02/browser_w02.py'), '--origin', o.origin, '--project', o.project, '--version', o.version, '--ref', REF_A, '--evidence', o.evidence, '--out', o.out]}
  })

  await runCase('w03', [['inbox-a', 'installedw03in'], ['outbox-a', 'installedw03a'], ['outbox-b', 'installedw03b']], async ({client, project, dirs}) => {
    const scope = {projectId: project.projectId, versionId: project.versionId, repoId: 'r1'}
    for (const [rootKey, direction, ref] of [['inbox-a', 'inbox', REF_A], ['outbox-a', 'outbox', REF_A], ['outbox-b', 'outbox', REF_B]]) {
      const bound = await client.post('/api/v1/continuity/exchange/bind', {...scope, ref, remoteKey: 'drive', rootKey, direction, pollEnabled: false, requestId: 'installed-w03-' + rootKey, revision: 0})
      assert.equal(bound.status, 200, bound.raw)
    }
    writeFileSync(join(dirs['inbox-a'], 'branch-a.txt'), '安装版分支 A 材料。\n', 'utf8')
    return {args: o => [join(root, 'tests/v220/nodes/R82/W03/browser_w03.py'), '--origin', o.origin, '--project', o.project, '--version', o.version, '--ref-a', REF_A, '--ref-b', REF_B, '--evidence', o.evidence, '--out', o.out]}
  })

  assert.equal(cases.length, 3)
  assert.equal(cases[0].hostRestarted, true)
  assert.equal(cases[0].summary.hostRestarted, true)
  assert.equal(cases[0].summary.confirmedAfterReload, 3)
  assert.equal(cases[1].summary.autoAttachment, '')
  assert.equal(cases[2].summary.lateResponseDiscarded, true)
  writeFileSync(join(evidence, 'installed-summary.json'), JSON.stringify({ok: true, stage: stageResult,
    trustedProvider: 'startInstalled provide()=>({exchange, githubAuthorization}); HTTP/Web receive logical mapping IDs only',
    realDriveCalls: 0, geminiCalls: 0, cases: cases.map(c => ({name: c.name, ok: c.ok, hostRestarted: c.hostRestarted, summary: c.summary}))}, null, 2), 'utf8')
  writeFileSync(join(evidence, 'provider-boundaries.json'), JSON.stringify({
    operator: 'Trusted installer/embedding supplies exchange through startInstalled provider on init and every open.',
    hostOnlyFields: ['executable', 'configPath', 'homeDir', 'tempDir', 'staging', 'stagingRoot', 'runner', 'githubAuthorization'],
    webFields: ['mappingId', 'remoteKey', 'rootKey', 'ref'],
    roots: ['inbox/outbox logical aliases mapped to isolated local rclone backends'],
    hostPathsExposedToWeb: false, realDrive: false, externalNetworkWrites: false,
  }, null, 2), 'utf8')
})
