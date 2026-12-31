import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn, execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {mkdirSync, writeFileSync, readFileSync, existsSync, realpathSync} from 'node:fs'
import {dirname, join, delimiter, isAbsolute} from 'node:path'
import {fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'

import {createNew} from '../../../../../apps/tally-host/src/storage/index.ts'
import {registerRoutes, registerMigrations} from '../../../../../apps/tally-host/src/routes/index.ts'
import {serveWeb} from '../../../../../apps/tally-host/src/routes/http.ts'
import {createDefaultRcloneRunner} from '../../../../../apps/tally-host/src/adapters/rclone/index.ts'
import {buildWeb} from '../../../../../scripts/v220/package/build.mjs'
import {freePort} from '../../../journeys/r81/lib/common.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..', '..', '..', '..')
const EVIDENCE_DIR = process.env.T06_EVIDENCE_DIR || (process.platform==='win32'
  ? 'D:/xDev/_tmp/TALLY_V220_R82/tally/T06'
  : join(root,'apps','tally-web','node_modules','.cache','t06-evidence-'+randomUUID()))
const CHROME = process.env.CHROMIUM_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const REF = 'task/tally-v220-r82-exchange'
const SLUG = 'kaicreator-mm/tally'

function resolveRcloneExe() {
  if (process.env.RCLONE_BIN && isAbsolute(process.env.RCLONE_BIN) && existsSync(process.env.RCLONE_BIN)) return process.env.RCLONE_BIN
  const name = process.platform === 'win32' ? 'rclone.exe' : 'rclone'
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!dir) continue
    const candidate = join(dir, name)
    if (existsSync(candidate)) return candidate
  }
  if (process.platform === 'win32') {
    const out = execFileSync('where.exe', ['rclone'], {encoding: 'utf8', windowsHide: true}).split(/\r?\n/).filter(Boolean)
    if (out[0]) return out[0].trim()
  }
  throw new Error('rclone executable not found')
}

async function api(origin, method, path, body, session) {
  const headers = {origin, 'content-type': 'application/json'}
  if (session) { headers.cookie = session.cookie; headers['x-csrf-token'] = session.csrf }
  const r = await fetch(origin + path, {method, headers, ...(body !== undefined ? {body: JSON.stringify(body)} : {})})
  const parsed = await r.json().catch(() => null)
  return {status: r.status, body: parsed, headers: r.headers}
}

test('real production Vite entry + real Host HTTP + real Chrome pure GUI journey (390/1280, zh/en, keyboard/focus, reload/back, switch project, draft preserved)', {timeout: 420000}, async t => {
  assert.ok(existsSync(CHROME), 'real Chrome available at ' + CHROME)
  mkdirSync(EVIDENCE_DIR, {recursive: true})
  const webCacheBase = join(root, 'apps', 'tally-web', 'node_modules', '.cache')
  mkdirSync(webCacheBase, {recursive: true})
  const buildDir = realpathSync(mkdirSync(join(webCacheBase, 't06-prod-dist-' + randomUUID().slice(0, 8)), {recursive: true}))
  await buildWeb(buildDir, false)

  // Isolated real rclone local backend config (synthetic local dirs only; no real Drive).
  const isoBase = join(webCacheBase, 't06-rclone-iso-' + randomUUID().slice(0, 8))
  const remoteOutDir = join(isoBase, 'outbox-remote'), remoteInDir = join(isoBase, 'inbox-remote')
  const stagingDir = join(isoBase, 'staging-outbox'), privateStaging = join(isoBase, 'private-readback')
  const cfgDir = join(isoBase, 'cfg'), homeDir = join(isoBase, 'home'), tempDir = join(isoBase, 'tmp')
  for (const d of [remoteOutDir, remoteInDir, stagingDir, privateStaging, cfgDir, homeDir, tempDir]) mkdirSync(d, {recursive: true})
  const cfgFile = join(cfgDir, 'rclone.conf')
  const ini = ['[t06out]', 'type = alias', 'remote = ' + remoteOutDir.replaceAll('\\', '/'), '', '[t06in]', 'type = alias', 'remote = ' + remoteInDir.replaceAll('\\', '/'), ''].join('\n')
  writeFileSync(cfgFile, ini, 'utf8')
  const exe = resolveRcloneExe()
  const runner = createDefaultRcloneRunner({configPath: cfgFile, homeDir, tempDir})
  const roots = [
    {remoteKey: 'drive_out', rootKey: 'out-root', label: 'T06 Outbox', target: 't06out:', mode: 'readwrite'},
    {remoteKey: 'drive_in', rootKey: 'in-root', label: 'T06 Inbox', target: 't06in:', mode: 'readwrite'},
  ]
  const exchange = {
    executable: exe, runner, roots, staging: {outbox: stagingDir}, stagingRoot: privateStaging,
    configPath: cfgFile, homeDir, tempDir, limits: {maxBytes: 10485760, maxEntries: 500, timeoutMs: 60000},
  }

  const migrations = registerMigrations()
  const created = createNew({directory: join(isoBase, 'db'), namespace: 'tally', migrations})
  assert.equal(created.kind, 'opened')
  const store = created.store
  store.transact(store.snapshot().revision, tx => {
    tx.run('INSERT INTO repositories(repo_id,name) VALUES(?,?) ON CONFLICT(repo_id) DO UPDATE SET name=excluded.name', ['r1', SLUG])
    tx.run('INSERT INTO approved_roots(repo_id,root_ref,label) VALUES(?,?,?) ON CONFLICT(repo_id,root_ref) DO UPDATE SET label=excluded.label', ['r1', 'ws-main', 'ws-main'])
    return true
  })

  const port = await freePort()
  const origin = 'http://127.0.0.1:' + port
  const host = registerRoutes(store, {origin, exchange, workspacePath: () => null})
  const server = serveWeb(host, buildDir)
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')

  t.after(async () => {
    try { await new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }) } catch {}
    try { store.close() } catch {}
  })

  // Seed owner session and two projects via real Host HTTP from the Node test driver (pre-browser setup).
  const loginR = await api(origin, 'POST', '/api/v1/session', {name: 't06owner', password: 'password-123', firstRun: true})
  assert.equal(loginR.status, 200, JSON.stringify(loginR.body))
  const setCookies = loginR.headers.getSetCookie ? loginR.headers.getSetCookie() : [loginR.headers.get('set-cookie')]
  const session = {cookie: String(setCookies[0]).split(';')[0], csrf: loginR.body.session.csrfToken}

  async function makeProject(name) {
    const p = await api(origin, 'POST', '/api/v1/projects', {schemaVersion: 1, action: 'createProject', commandId: randomUUID(), expectedRevision: 0, scope: {kind: 'GLOBAL'}, payload: {name}}, session)
    assert.equal(p.status, 202, JSON.stringify(p.body))
    const projectId = p.body.evidenceRefs[0]
    const v = await api(origin, 'POST', '/api/v1/projects/' + encodeURIComponent(projectId) + '/versions', {schemaVersion: 1, action: 'createVersion', commandId: randomUUID(), expectedRevision: 0, scope: {kind: 'PROJECT', projectId, versionId: null}, payload: {canonicalVersion: 'v2.2.0'}}, session)
    assert.equal(v.status, 202, JSON.stringify(v.body))
    const versionId = v.body.evidenceRefs[0]
    const list = await api(origin, 'GET', '/api/v1/projects', undefined, session)
    const row = list.body.data.find(x => x.projectId === projectId)
    const bind = await api(origin, 'POST', '/api/v1/projects/' + encodeURIComponent(projectId) + '/bindings', {
      schemaVersion: 1, action: 'bindProject', commandId: randomUUID(), expectedRevision: row.revision,
      scope: {kind: 'PROJECT', projectId, versionId: null},
      payload: {repoId: 'r1', rootRef: 'ws-main', executor: 'local-codex', environment: 'local'},
    }, session)
    assert.equal(bind.status, 202, JSON.stringify(bind.body))
    return {projectId, versionId}
  }
  const A = await makeProject('T06 项目甲')
  const B = await makeProject('T06 项目乙')

  for (const [direction, remoteKey, rootKey] of [['outbox', 'drive_out', 'out-root'], ['inbox', 'drive_in', 'in-root']]) {
    const b = await api(origin, 'POST', '/api/v1/continuity/exchange/bind', {
      projectId: A.projectId, versionId: A.versionId, repoId: 'r1', ref: REF,
      remoteKey, rootKey, direction, pollEnabled: false, requestId: 't06-bind-' + direction, revision: 0,
    }, session)
    assert.equal(b.status, 200, direction + ': ' + JSON.stringify(b.body))
  }
  // B intentionally has NO exchange mappings (无配置/空态 scenario).
  writeFileSync(join(remoteInDir, '外部更新说明.md'), '外部 Gemini 提示词更新：请核对 T06_INBOX_MARKER 与普通中文内容。\n', 'utf8')

  const outJson = join(EVIDENCE_DIR, 'browser-summary.json')
  const pyArgs = [
    '-E', '-B', join(here, 'browser.py'),
    '--origin', origin, '--ref', REF,
    '--project-a', A.projectId, '--version-a', A.versionId,
    '--project-b', B.projectId, '--version-b', B.versionId,
    '--evidence-dir', EVIDENCE_DIR, '--out-json', outJson,
  ]
  const result = await new Promise(resolve => {
    const child = spawn('python', pyArgs, {
      cwd: root, windowsHide: true,
      env: {...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', CHROMIUM_PATH: CHROME},
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = '', err = ''
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8')
    child.stdout.on('data', d => { out += d.toString() })
    child.stderr.on('data', d => { err += d.toString() })
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL') } catch {}
      resolve({code: -1, out, err: err + '\nTIMED_OUT_AFTER_360S'})
    }, 360000)
    child.on('close', code => { clearTimeout(timer); resolve({code, out, err}) })
  })

  writeFileSync(join(EVIDENCE_DIR, 'browser-run.log'), `exit=${result.code}\n--- STDOUT ---\n${result.out}\n--- STDERR ---\n${result.err}\n`, 'utf8')
  assert.equal(result.code, 0, `browser.py failed exit=${result.code}\nstdout:\n${result.out.slice(-3000)}\nstderr:\n${result.err.slice(-5000)}`)

  const summary = JSON.parse(readFileSync(outJson, 'utf8'))
  assert.equal(summary.ok, true)
  assert.ok(summary.packageId.startsWith('pkg-'))
  for (const [k, v] of Object.entries(summary.checks)) assert.ok(v, `check failed: ${k}`)
  assert.ok(summary.chatReadonlyRequestCount > 0)
  assert.ok(summary.chatReadonlyRequests.every(x => x.startsWith('GET ')), 'chat read-only segment must contain ONLY GET requests: ' + JSON.stringify(summary.chatReadonlyRequests))
  assert.ok(summary.screenshots.length >= 10)
  for (const name of summary.screenshots) {
    const p = join(EVIDENCE_DIR, 'screenshots', name)
    assert.ok(existsSync(p) && readFileSync(p).byteLength > 2000, 'screenshot missing/too small: ' + name)
  }

  writeFileSync(join(EVIDENCE_DIR, 'request-summary.json'), JSON.stringify({
    apiRequestMethodTotals: summary.apiRequestMethodTotals,
    apiRequestTotalsByEndpoint: summary.apiRequestTotalsByEndpoint,
    chatReadonlyRequests: summary.chatReadonlyRequests,
  }, null, 2), 'utf8')
  writeFileSync(join(EVIDENCE_DIR, 'click-path.json'), JSON.stringify({
    firstInboxClickPath: summary.firstInboxClickPath,
    firstOutboxClickPath: summary.firstOutboxClickPath,
    steps: summary.steps,
  }, null, 2), 'utf8')
})
