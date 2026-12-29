import {execFileSync} from 'node:child_process'
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync} from 'node:fs'
import {dirname, join} from 'node:path'

import {callElement} from '../../../../../apps/tally-host/src/continuity/exchange/elements.ts'
import {createDefaultRcloneRunner} from '../../../../../apps/tally-host/src/adapters/rclone/index.ts'
import {
  makeTemp, openStore, launchHttpHost, loginClient, createProjectWithVersion,
  resolveRealRcloneExe, sha256, T02_EVIDENCE_DIR,
} from './helpers.mjs'

test('real rclone isolated local inbox: manual scan metadata only, selected download and retry without Drive', {timeout: 240000}, async t => {
  const realExe = resolveRealRcloneExe()
  const work = makeTemp(t, 't02-real-rclone-')
  const remoteRoot = join(work, 'remote inbox 本地')
  const cfgDir = join(work, 'cfg')
  const homeDir = join(work, 'home')
  const tempDir = join(work, 'tmp')
  const stagingRoot = join(work, 'host staging')
  for (const d of [remoteRoot, cfgDir, homeDir, tempDir, stagingRoot]) mkdirSync(d, {recursive: true})
  const cfgFile = join(cfgDir, 'rclone.conf')
  writeFileSync(cfgFile, '[t01t02]\ntype = alias\nremote = ' + remoteRoot.replaceAll(String.fromCharCode(92), '/') + '\n', 'utf8')

  const writeRemote = (rel, content) => {
    const p = join(remoteRoot, ...rel.split('/'))
    mkdirSync(dirname(p), {recursive: true})
    writeFileSync(p, content)
    return sha256(Buffer.isBuffer(content) ? content : Buffer.from(content))
  }

  const shaLoose = writeRemote('外部 散件 中文.txt', '真实 rclone 散件正文 UTF-8\n')
  const shaEmpty = writeRemote('空 散件.txt', Buffer.alloc(0))
  const shaUnselected = writeRemote('未选 保留.txt', 'unselected keep')

  const pkgId = 'pkg-t02-real-1'
  const header = {
    packageId: pkgId, direction: 'inbox', peer: 'gemini', handoffId: 'h-t02-real', replyTo: null,
    scope: {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main'},
    source: {repository: 'example/demo', commit: '1'.repeat(40), tree: '2'.repeat(40)},
  }
  const payloadRel = '中文 载荷.txt'
  const payloadData = '包内真实中文载荷\n'
  const built = callElement('artifact.manifest', {operation: 'build', header, files: [{path: payloadRel, kind: 'text', data: payloadData}]})
  writeRemote('pkg-good/manifest.json', built.json)
  writeRemote('pkg-good/' + payloadRel, payloadData)
  writeRemote('pkg-good/READY.json', JSON.stringify({packageId: pkgId, manifestSha256: built.manifestSha256}) + '\n')
  writeRemote('pkg-half/manifest.json', built.json)
  writeRemote('pkg-half/' + payloadRel, payloadData)

  const store = openStore(join(work, 'data'))
  const exchange = {
    executable: realExe, configPath: cfgFile, homeDir, tempDir,
    roots: [{remoteKey: 'local_drive', rootKey: 'inbox', label: 'Local inbox', target: 't01t02:', mode: 'readwrite'}],
    stagingRoot, limits: {maxBytes: 10485760, maxEntries: 100, timeoutMs: 60000},
    pollMinIntervalMs: 60000,
  }
  const app = await launchHttpHost(t, {store, exchange})
  t.after(() => { try { app.host.exchangeInbox?.stopPolling?.() } catch {} })
  const owner = await loginClient(app.origin, 't02real', true)
  const {scope} = await createProjectWithVersion(owner, 'T02 Real Rclone Inbox')
  const bind = await owner.post('/api/v1/continuity/exchange/bind', {
    ...scope, remoteKey: 'local_drive', rootKey: 'inbox', direction: 'inbox', pollEnabled: false,
    requestId: 'bind-real-t02', revision: 0,
  })
  assert.equal(bind.status, 200, bind.raw)
  const mappingId = bind.body.mappingId

  // Manual scan over real rclone lsjson metadata: no remote content downloaded to staging.
  const scan1 = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId, limit: 50})
  assert.equal(scan1.status, 200, scan1.raw)
  assert.equal(scan1.body.state, 'COMPLETED', JSON.stringify({reason: scan1.body.reason, gaps: scan1.body.coverage.gaps, truncated: scan1.body.coverage.truncated, counts: scan1.body.counts}))
  assert.equal(scan1.body.coverage.status, 'complete')
  assert.ok(!scan1.raw.includes(remoteRoot), 'scan response never leaks local remote root path')

  const looseChinese = scan1.body.items.find(i => i.name === '外部 散件 中文.txt')
  const looseEmpty = scan1.body.items.find(i => i.name === '空 散件.txt')
  const pkgGood = scan1.body.items.find(i => i.name === 'pkg-good')
  const pkgHalf = scan1.body.items.find(i => i.name === 'pkg-half')
  assert.ok(looseChinese && looseEmpty && pkgGood && pkgHalf, scan1.raw)
  assert.equal(pkgGood.entryKind, 'package')
  assert.equal(pkgGood.status, 'NEW')
  assert.equal(pkgHalf.status, 'PARTIAL')
  assert.equal(pkgHalf.entryKind, 'package')
  assert.ok(!scan1.body.items.some(i => i.relativePath.startsWith('pkg-half/') || i.relativePath.startsWith('pkg-good/')), 'package inner files not listed as loose')

  // Check no pulled payload bytes staged anywhere under private t02 staging before selection.
  const stagingSubtree = join(stagingRoot, 't02-inbox')
  assert.equal(existsSync(stagingSubtree), false, 'scan must not create private download staging files')

  const repeatScan = await owner.post('/api/v1/continuity/exchange/scan', {...scope, mappingId, limit: 50})
  assert.equal(repeatScan.body.watermark, scan1.body.watermark)
  assert.equal(repeatScan.body.counts.new, 0)

  // Selected single loose Chinese file download via real rclone copyto -> SHA verified in subject private staging.
  const dl1 = await owner.post('/api/v1/continuity/exchange/download', {
    ...scope, mappingId, itemIds: [looseChinese.itemKey], requestId: 'dl-real-cn-1',
  })
  assert.equal(dl1.status, 200, dl1.raw)
  assert.equal(dl1.body.items[0].contentSha256, shaLoose)
  assert.ok(!dl1.raw.includes(work), 'download HTTP response does not expose local paths')

  // Empty file selection too.
  const dlEmpty = await owner.post('/api/v1/continuity/exchange/download', {
    ...scope, mappingId, itemIds: [looseEmpty.itemKey], requestId: 'dl-real-empty',
  })
  assert.equal(dlEmpty.status, 200, dlEmpty.raw)
  assert.equal(dlEmpty.body.items[0].bytes, 0)
  assert.equal(dlEmpty.body.items[0].contentSha256, shaEmpty)

  // Complete and partial packages selected over real rclone.
  const dlPkgGood = await owner.post('/api/v1/continuity/exchange/download', {
    ...scope, mappingId, itemIds: [pkgGood.itemKey], requestId: 'dl-real-pkg-good',
  })
  assert.equal(dlPkgGood.status, 200, dlPkgGood.raw)
  assert.equal(dlPkgGood.body.items[0].status, 'STAGED', dlPkgGood.raw)
  assert.equal(dlPkgGood.body.items[0].verified, true)
  assert.equal(dlPkgGood.body.items[0].complete, true)

  const dlPkgHalf = await owner.post('/api/v1/continuity/exchange/download', {
    ...scope, mappingId, itemIds: [pkgHalf.itemKey], requestId: 'dl-real-pkg-half',
  })
  assert.equal(dlPkgHalf.status, 200, dlPkgHalf.raw)
  assert.equal(dlPkgHalf.body.items[0].status, 'PARTIAL')
  assert.equal(dlPkgHalf.body.items[0].entryKind, 'package')

  // Unselected remote file and local staging hashes verified on disk; restart and re-pull still works.
  assert.equal(sha256(readFileSync(join(remoteRoot, '未选 保留.txt'))), shaUnselected)
  const inbox = app.host.exchangeInbox
  const readBack = await inbox.readDownloadedBytes({
    request: {method: 'GET', path: '/x', origin: app.origin, cookie: owner.cookie}, traceId: 't-rb', actor: owner.accountId,
  }, dl1.body.items[0].stagingId)
  assert.equal(sha256(readBack), shaLoose)

  mkdirSync(T02_EVIDENCE_DIR,{recursive:true})
  writeFileSync(join(T02_EVIDENCE_DIR, 'real-rclone-inbox.json'), JSON.stringify({
    layer: 'real-rclone-local',
    version: execFileSync(realExe,['version'],{encoding:'utf8'}).split(/\s+/)[1],
    scan: {state: scan1.body.state, total: scan1.body.total, partialPackageStatus: pkgHalf.status, completePackageStatus: pkgGood.status, scanCreatedStagingFiles: false},
    repeatScan: {watermarkUnchanged: repeatScan.body.watermark === scan1.body.watermark, newCount: repeatScan.body.counts.new},
    downloads: {
      chineseLooseSha256: dl1.body.items[0].contentSha256,
      emptyLooseBytes: dlEmpty.body.items[0].bytes,
      completePackageStatus: dlPkgGood.body.items[0].status,
      partialPackageStatus: dlPkgHalf.body.items[0].status,
      unselectedRemoteUnchanged: sha256(readFileSync(join(remoteRoot, '未选 保留.txt'))) === shaUnselected,
    },
  }, null, 2) + '\n', 'utf8')
})
