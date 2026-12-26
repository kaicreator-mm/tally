import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync} from 'node:fs'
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
const evidence = 'D:/xDev/_tmp/TALLY_V220_R82_WEB_DELTA/w02-browser'
const CHROME = process.env.CHROMIUM_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const REF = 'task/tally-v220-r82-exchange'

function filesUnder(dir) {
  return readdirSync(dir, {withFileTypes: true}).flatMap(e => e.isDirectory() ? filesUnder(join(dir, e.name)) : [join(dir, e.name)])
}

test('W02 real GUI outbox selection, stale-preview refusal and local rclone package contents', {timeout: 420000}, async t => {
  assert.ok(existsSync(CHROME))
  mkdirSync(evidence, {recursive: true})
  const cache = join(root, 'apps', 'tally-web', 'node_modules', '.cache')
  const base = realpathSync(mkdirSync(join(cache, 'w02-browser-' + randomUUID().slice(0, 8)), {recursive: true})).replace(/^\\\\\?\\/, '')
  const buildDir = join(base, 'dist')
  await buildWeb(buildDir, false)
  const remoteIn = join(base, 'remote-in'), remoteOut = join(base, 'remote-out'), stagingRoot = join(base, 'private-staging'), outbox = join(base, 'outbox')
  const homeDir = join(base, 'home'), tempDir = join(base, 'tmp'), cfgDir = join(base, 'cfg')
  for (const d of [remoteIn, remoteOut, stagingRoot, outbox, homeDir, tempDir, cfgDir]) mkdirSync(d, {recursive: true})
  const configPath = join(cfgDir, 'rclone.conf')
  writeFileSync(configPath, '[localin]\ntype = alias\nremote = ' + remoteIn.replaceAll('\\', '/') + '\n\n[localout]\ntype = alias\nremote = ' + remoteOut.replaceAll('\\', '/') + '\n', 'utf8')
  const executable = resolveRcloneExecutable()
  assert.ok(executable)
  const runner = createDefaultRcloneRunner({configPath, homeDir, tempDir})
  const exchange = {executable, runner, roots: [
    {remoteKey: 'drive', rootKey: 'inbox', label: 'W02 inbox', target: 'localin:', mode: 'readwrite'},
    {remoteKey: 'drive', rootKey: 'outbox', label: 'W02 outbox', target: 'localout:', mode: 'readwrite'},
  ], staging: {outbox}, stagingRoot, configPath, homeDir, tempDir, limits: {maxBytes: 10485760, maxEntries: 500, timeoutMs: 60000}}
  let plan
  try {
    plan = createRcloneAdapter(exchange).plan({operation: 'put', remoteKey: 'drive', rootKey: 'outbox', relativePath: 'w02-probe', stagingKey: 'outbox'})
  } catch (error) {
    throw new Error('W02 adapter plan failed for base ' + base + ': ' + String(error))
  }
  assert.ok(plan?.stagingRoot)
  const store = createNew({directory: join(base, 'db'), namespace: 'tally', migrations: registerMigrations()}).store
  seedRegistry(store)
  store.transact(store.snapshot().revision, tx => {
    tx.run('UPDATE repositories SET name=? WHERE repo_id=?', ['kaicreator-mm/tally', 'r1'])
    return true
  })
  const port = await freePort(), origin = 'http://127.0.0.1:' + port
  const host = registerRoutes(store, {origin, exchange, workspacePath: () => null})
  const server = serveWeb(host, buildDir)
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections?.() })
    store.close()
  })
  const client = await loginClient(origin, 'w02owner', true)
  const project = await createProjectWithVersion(client, 'W02 发件确认')
  await bindProject(client, project.projectId)
  const scope = {projectId: project.projectId, versionId: project.versionId, repoId: 'r1', ref: REF}
  for (const [rootKey, direction] of [['inbox', 'inbox'], ['outbox', 'outbox']]) {
    const bound = await client.post('/api/v1/continuity/exchange/bind', {...scope, remoteKey: 'drive', rootKey, direction, pollEnabled: false, requestId: 'w02-bind-' + direction, revision: 0})
    assert.equal(bound.status, 200, bound.raw)
  }
  writeFileSync(join(remoteIn, 'notes.txt'), '只下载不代表选择发件。\n', 'utf8')
  const outJson = join(evidence, 'summary.json')
  const args = ['-E', '-B', join(here, 'browser_w02.py'), '--origin', origin, '--project', project.projectId,
    '--version', project.versionId, '--ref', REF, '--evidence', evidence, '--out', outJson]
  const result = await new Promise(resolve => {
    const child = spawn('python', args, {cwd: root, windowsHide: true, env: {...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', CHROMIUM_PATH: CHROME}, stdio: ['ignore', 'pipe', 'pipe']})
    let out = '', err = ''
    child.stdout.on('data', d => { out += d })
    child.stderr.on('data', d => { err += d })
    child.on('close', code => resolve({code, out, err}))
  })
  writeFileSync(join(evidence, 'browser.log'), `exit=${result.code}\n${result.out}\n${result.err}`, 'utf8')
  writeFileSync(join(evidence, 'remote-files.json'), JSON.stringify(filesUnder(remoteOut).map(f => f.slice(base.length + 1)), null, 2), 'utf8')
  assert.equal(result.code, 0, result.out + '\n' + result.err)
  const summary = JSON.parse(readFileSync(outJson, 'utf8'))
  assert.equal(summary.ok, true)
  assert.equal(summary.autoAttachment, '')
  assert.equal(summary.sendEnabledAfterChanges, false)
  assert.equal(summary.emptyPackageReady, true)
  assert.equal(summary.selectedPackageReady, true)
  const manifests = filesUnder(remoteOut).filter(f => f.endsWith('manifest.json')).map(f => JSON.parse(readFileSync(f, 'utf8')))
  assert.ok(manifests.length >= 2, 'expected two real outbox manifests')
  const names = manifests.map(m => (m.files ?? []).map(f => String(f.path ?? f.name ?? '')))
  assert.ok(names.some(list => !list.some(n => n.includes('notes.txt'))), 'empty-selection package contains removed inbox file')
  assert.ok(names.some(list => list.some(n => n.includes('notes.txt'))), 'explicit-selection package missing selected inbox file')
})
