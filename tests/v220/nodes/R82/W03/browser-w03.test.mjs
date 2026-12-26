import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'

import {createNew} from '../../../../../apps/tally-host/src/storage/index.ts'
import {registerRoutes, registerMigrations} from '../../../../../apps/tally-host/src/routes/index.ts'
import {serveWeb} from '../../../../../apps/tally-host/src/routes/http.ts'
import {createDefaultRcloneRunner, createRcloneAdapter, resolveRcloneExecutable} from '../../../../../apps/tally-host/src/adapters/rclone/index.ts'
import {buildWeb} from '../../../../../scripts/v220/package/build.mjs'
import {freePort} from '../../../journeys/r81/lib/common.mjs'
import {loginClient, createProjectWithVersion, bindProject, seedRegistry} from '../T03/helpers.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..', '..', '..', '..')
const evidence = 'D:/xDev/_tmp/TALLY_V220_R82_WEB_DELTA/w03-browser'
const CHROME = process.env.CHROMIUM_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const REF_A = 'task/tally-v220-r82-exchange', REF_B = 'main'

test('W03 real GUI A→B→A, reload, shared entries, late responses and Host scope-safe local sends', {timeout: 420000}, async t => {
  assert.ok(existsSync(CHROME))
  mkdirSync(evidence, {recursive: true})
  const cache = join(root, 'apps', 'tally-web', 'node_modules', '.cache')
  const base = realpathSync(mkdirSync(join(cache, 'w03-browser-' + randomUUID().slice(0, 8)), {recursive: true})).replace(/^\\\\\?\\/, '')
  const buildDir = join(base, 'dist')
  await buildWeb(buildDir, false)
  const dirs = Object.fromEntries(['in-a', 'out-a', 'out-b', 'private', 'outbox', 'home', 'tmp', 'cfg'].map(k => [k, join(base, k)]))
  for (const d of Object.values(dirs)) mkdirSync(d, {recursive: true})
  const configPath = join(dirs.cfg, 'rclone.conf')
  writeFileSync(configPath, ['[localina]', 'type = alias', 'remote = ' + dirs['in-a'].replaceAll('\\', '/'), '',
    '[localouta]', 'type = alias', 'remote = ' + dirs['out-a'].replaceAll('\\', '/'), '',
    '[localoutb]', 'type = alias', 'remote = ' + dirs['out-b'].replaceAll('\\', '/'), ''].join('\n'), 'utf8')
  const executable = resolveRcloneExecutable()
  assert.ok(executable)
  const runner = createDefaultRcloneRunner({configPath, homeDir: dirs.home, tempDir: dirs.tmp})
  const exchange = {executable, runner, roots: [
    {remoteKey: 'drive', rootKey: 'inbox-a', target: 'localina:', mode: 'readwrite'},
    {remoteKey: 'drive', rootKey: 'outbox-a', target: 'localouta:', mode: 'readwrite'},
    {remoteKey: 'drive', rootKey: 'outbox-b', target: 'localoutb:', mode: 'readwrite'},
  ], staging: {outbox: dirs.outbox}, stagingRoot: dirs.private, configPath, homeDir: dirs.home, tempDir: dirs.tmp,
    limits: {maxBytes: 10485760, maxEntries: 500, timeoutMs: 60000}}
  for (const rootKey of ['outbox-a', 'outbox-b']) {
    const remoteKey = 'drive'
    const plan = createRcloneAdapter(exchange).plan({operation: 'put', remoteKey, rootKey, relativePath: 'probe.txt', stagingKey: 'outbox'})
    assert.ok(plan?.stagingRoot)
  }
  const store = createNew({directory: join(base, 'db'), namespace: 'tally', migrations: registerMigrations()}).store
  seedRegistry(store)
  store.transact(store.snapshot().revision, tx => { tx.run('UPDATE repositories SET name=? WHERE repo_id=?', ['kaicreator-mm/tally', 'r1']); return true })
  const port = await freePort(), origin = 'http://127.0.0.1:' + port
  const host = registerRoutes(store, {origin, exchange, workspacePath: () => null})
  const server = serveWeb(host, buildDir)
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => { await new Promise(resolve => { server.close(resolve); server.closeAllConnections?.() }); store.close() })
  const client = await loginClient(origin, 'w03owner', true)
  const project = await createProjectWithVersion(client, 'W03 分支隔离')
  await bindProject(client, project.projectId)
  const baseScope = {projectId: project.projectId, versionId: project.versionId, repoId: 'r1'}
  for (const [rootKey, direction, ref] of [['inbox-a', 'inbox', REF_A], ['outbox-a', 'outbox', REF_A], ['outbox-b', 'outbox', REF_B]]) {
    const bound = await client.post('/api/v1/continuity/exchange/bind', {...baseScope, ref, remoteKey: 'drive', rootKey, direction, pollEnabled: false, requestId: 'w03-' + rootKey, revision: 0})
    assert.equal(bound.status, 200, bound.raw)
  }
  writeFileSync(join(dirs['in-a'], 'branch-a.txt'), '只属于分支 A 的暂存材料。\n', 'utf8')
  const outJson = join(evidence, 'summary.json')
  const args = ['-E', '-B', join(here, 'browser_w03.py'), '--origin', origin, '--project', project.projectId,
    '--version', project.versionId, '--ref-a', REF_A, '--ref-b', REF_B, '--evidence', evidence, '--out', outJson]
  const result = await new Promise(resolve => {
    const child = spawn('python', args, {cwd: root, windowsHide: true, env: {...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', CHROMIUM_PATH: CHROME}, stdio: ['ignore', 'pipe', 'pipe']})
    let out = '', err = ''
    child.stdout.on('data', d => { out += d })
    child.stderr.on('data', d => { err += d })
    child.on('close', code => resolve({code, out, err}))
  })
  writeFileSync(join(evidence, 'browser.log'), `exit=${result.code}\n${result.out}\n${result.err}`, 'utf8')
  assert.equal(result.code, 0, result.out + '\n' + result.err)
  const summary = JSON.parse(readFileSync(outJson, 'utf8'))
  assert.equal(summary.ok, true)
  assert.notEqual(summary.packageA, summary.packageB)
  assert.equal(summary.bSawPackageA, false)
  assert.equal(summary.bSawStagingA, false)
  assert.equal(summary.aRestored, true)
  assert.equal(summary.bReloadRestored, true)
  assert.equal(summary.dagSharedA, true)
  assert.equal(summary.lateResponseDiscarded, true)
  assert.equal(summary.aReady, true)
  assert.equal(summary.bReady, true)
  assert.ok(summary.sendRefs.includes(REF_A) && summary.sendRefs.includes(REF_B))
})
