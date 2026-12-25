import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync, mkdirSync, writeFileSync, readFileSync, statSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {delimiter, join, dirname, isAbsolute} from 'node:path'
import {createHash} from 'node:crypto'

import {createRcloneAdapter, createDefaultRcloneRunner} from '../../../../../apps/tally-host/src/adapters/rclone/index.ts'
import {inspectExchangePackage} from '../../../../../apps/tally-host/src/continuity/exchange/package-check.ts'
import {callElement} from '../../../../../apps/tally-host/src/continuity/exchange/elements.ts'
import {makeTemp, EVIDENCE_DIR} from './helpers.mjs'

const sha256 = b => createHash('sha256').update(b).digest('hex')
const EMPTY_SHA = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

function resolveRealRclone() {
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
  throw new Error('rclone executable not found on PATH')
}

test('real rclone v1.75.1 isolated local backend: Chinese/space/empty roundtrip, isolation, no-overwrite, bad digest, limit, read-only external and missing READY (no Drive)', {timeout: 240000}, async t => {
  const exe = resolveRealRclone()
  const versionOut = execFileSync(exe, ['version'], {encoding: 'utf8', windowsHide: true})
  assert.match(versionOut, /rclone v1\.75\.1\b/, 'expected real rclone v1.75.1, got ' + versionOut.slice(0, 120))

  const work = makeTemp(t, 't01-real-rclone-')
  const remoteRoot = join(work, 'remote root 本地')
  const upDir = join(work, 'staging 上传')
  const pkgStage = join(work, 'package staging')
  const privateStaging = join(work, 'private 暂存')
  const cfgDir = join(work, 'isolated config')
  const homeDir = join(work, 'isolated home')
  const tempDir = join(work, 'isolated temp')
  for (const d of [remoteRoot, upDir, pkgStage, privateStaging, cfgDir, homeDir, tempDir]) mkdirSync(d, {recursive: true})
  const cfgFile = join(cfgDir, 'rclone.conf')
  // Alias name is unique to this test and exists ONLY in our isolated config file.
  const ini = '[t01iso]\ntype = alias\nremote = ' + remoteRoot.replaceAll('\\', '/') + '\n'
  writeFileSync(cfgFile, ini, 'utf8')

  // Decoy HOME user config defines decoyremote; if Host runner leaked HOME/default config lookup, decoyremote would resolve.
  const decoyDir = join(work, 'decoy user remote')
  mkdirSync(join(homeDir, '.config', 'rclone'), {recursive: true})
  mkdirSync(join(homeDir, 'AppData', 'Roaming', 'rclone'), {recursive: true})
  const decoyIni = '[decoyremote]\ntype = alias\nremote = ' + decoyDir.replaceAll('\\', '/') + '\n'
  writeFileSync(join(homeDir, '.config', 'rclone', 'rclone.conf'), decoyIni, 'utf8')
  writeFileSync(join(homeDir, 'AppData', 'Roaming', 'rclone', 'rclone.conf'), decoyIni, 'utf8')
  mkdirSync(decoyDir, {recursive: true})

  const roots = [
    {remoteKey: 'drive_local', rootKey: 'exchange-root', label: 'Isolated local exchange', target: 't01iso:', mode: 'readwrite'},
    {remoteKey: 'drive_pkg', rootKey: 'packages', label: 'Isolated package root', target: 't01iso:packages', mode: 'readwrite'},
    {remoteKey: 'ro_ext', rootKey: 'external-ro', label: 'Read-only external sample', target: 't01iso:ro-source', mode: 'readonly', readOnly: true, external: true},
    {remoteKey: 'decoy', rootKey: 'user-cfg-decoy', label: 'Must never resolve from HOME config', target: 'decoyremote:', mode: 'readonly', readOnly: true},
  ]
  const defaultRunner = createDefaultRcloneRunner({configPath: cfgFile, homeDir, tempDir})
  const childEnvs = []
  const childArgvs = []
  const runner = (executable, argv, runOptions, context) => {
    childEnvs.push(runOptions.env)
    childArgvs.push([...argv])
    return defaultRunner(executable, argv, runOptions, context)
  }
  const adapter = createRcloneAdapter({
    executable: exe, runner, roots,
    staging: {up: {root: upDir, readOnly: false}, pkg: {root: pkgStage, readOnly: false}},
    stagingRoot: privateStaging, configPath: cfgFile, homeDir, tempDir,
    limits: {maxBytes: 1048576, maxEntries: 100, timeoutMs: 60000},
  })

  process.env.TALLY_T01_CANARY_TOKEN = 'canary-must-not-reach-rclone-child'
  t.after(() => { delete process.env.TALLY_T01_CANARY_TOKEN })

  // 1. Probe is read-only and reports real version/policy.
  const probe = await adapter.probe({remoteKey: 'drive_local', rootKey: 'exchange-root'})
  assert.equal(probe.ok, true)
  assert.match(String(probe.version), /1\.75\.1/)
  assert.equal(probe.policy.canWrite, true)
  assert.equal(probe.policy.readOnly, false)

  // 2. Decoy remote from HOME config must NOT exist (proves --config/RCLONE_CONFIG isolation from user config).
  await assert.rejects(() => adapter.probe({remoteKey: 'decoy', rootKey: 'user-cfg-decoy'}), e => {
    assert.equal(e.code, 'UNCONFIGURED', 'expected UNCONFIGURED for decoy remote outside isolated config, got ' + e.code)
    assert.equal(typeof e.next, 'string')
    return true
  })

  // 3. Chinese + space roundtrip with SHA-256 readback, plus list SHA-256 check.
  const rel1 = '中文 往返目录/交付 样本 文件.txt'
  const content1 = Buffer.from('R8.2 T01 真实 rclone 本地后端往返：中文、空格与 UTF-8 摘要核对。\n', 'utf8')
  mkdirSync(join(upDir, '中文 往返目录'), {recursive: true})
  writeFileSync(join(upDir, rel1), content1)
  const put1 = await adapter.put({remoteKey: 'drive_local', rootKey: 'exchange-root', stagingKey: 'up', relativePath: rel1})
  const sha1 = sha256(content1)
  assert.equal(put1.sha256, sha1)
  assert.equal(put1.readbackVerified, true)
  const remoteDiskFile1 = join(remoteRoot, ...rel1.split('/'))
  assert.ok(existsSync(remoteDiskFile1), 'real rclone must write local alias backend file')
  assert.equal(sha256(readFileSync(remoteDiskFile1)), sha1)

  const pull1 = await adapter.pull({remoteKey: 'drive_local', rootKey: 'exchange-root', relativePath: rel1, expectedSha256: sha1})
  assert.equal(pull1.sha256, sha1)
  assert.ok(readFileSync(pull1.localPath).equals(content1))

  const listed = await adapter.list({remoteKey: 'drive_local', rootKey: 'exchange-root', relativePath: '中文 往返目录'})
  const listedFile = listed.entries.find(e => e.name === '交付 样本 文件.txt')
  assert.ok(listedFile, 'lsjson must list Chinese filename: ' + JSON.stringify(listed))
  assert.equal(listedFile.size, content1.byteLength)
  assert.equal(listedFile.weakIdentity, true, 'local backend without stable object ID must report weakIdentity')
  if (listedFile.hashes.sha256) assert.equal(listedFile.hashes.sha256, sha1)

  // 4. Empty file roundtrip (0 bytes, known empty SHA-256).
  const rel0 = '空 文件目录/empty 文件.txt'
  mkdirSync(join(upDir, '空 文件目录'), {recursive: true})
  writeFileSync(join(upDir, rel0), Buffer.alloc(0))
  const put0 = await adapter.put({remoteKey: 'drive_local', rootKey: 'exchange-root', stagingKey: 'up', relativePath: rel0})
  assert.equal(put0.bytes, 0)
  assert.equal(put0.sha256, EMPTY_SHA)
  const pull0 = await adapter.pull({remoteKey: 'drive_local', rootKey: 'exchange-root', relativePath: rel0, expectedSha256: EMPTY_SHA})
  assert.equal(pull0.bytes, 0)
  assert.equal(readFileSync(pull0.localPath).byteLength, 0)

  // 5. Overwrite refusal: pre-existing target with A and unrelated sentinel file remain untouched by different B.
  const relOw = '不可覆盖/既有 文件.txt'
  mkdirSync(join(upDir, '不可覆盖'), {recursive: true})
  writeFileSync(join(upDir, relOw), 'first-A')
  await adapter.put({remoteKey: 'drive_local', rootKey: 'exchange-root', stagingKey: 'up', relativePath: relOw})
  const keepPath = join(remoteRoot, 'unrelated', 'keep.txt')
  mkdirSync(join(remoteRoot, 'unrelated'), {recursive: true})
  writeFileSync(keepPath, 'unrelated-must-stay')
  writeFileSync(join(upDir, relOw), 'second-B-must-not-overwrite')
  await assert.rejects(() => adapter.put({remoteKey: 'drive_local', rootKey: 'exchange-root', stagingKey: 'up', relativePath: relOw}), e => {
    assert.equal(e.code, 'CONFLICT')
    assert.equal(typeof e.next, 'string')
    return true
  })
  assert.equal(readFileSync(join(remoteRoot, ...relOw.split('/')), 'utf8'), 'first-A')
  assert.equal(readFileSync(keepPath, 'utf8'), 'unrelated-must-stay')

  // 6. Wrong digest and over-limit transfers fail with stable codes and do not create remote target on rejected put.
  await assert.rejects(() => adapter.pull({remoteKey: 'drive_local', rootKey: 'exchange-root', relativePath: rel1, expectedSha256: 'f'.repeat(64)}), e => e.code === 'INTEGRITY')
  writeFileSync(join(upDir, 'too-big.txt'), Buffer.alloc(4096, 1))
  await assert.rejects(() => adapter.put({remoteKey: 'drive_local', rootKey: 'exchange-root', stagingKey: 'up', relativePath: 'too-big.txt', limits: {maxBytes: 100}}), e => e.code === 'LIMIT')
  assert.equal(existsSync(join(remoteRoot, 'too-big.txt')), false)

  // 7. Read-only external directory is listable/probeable but never writable.
  mkdirSync(join(remoteRoot, 'ro-source'), {recursive: true})
  writeFileSync(join(remoteRoot, 'ro-source', '外部 只读样本.txt'), 'external read-only content')
  const roProbe = await adapter.probe({remoteKey: 'ro_ext', rootKey: 'external-ro'})
  assert.equal(roProbe.readOnly, true)
  assert.equal(roProbe.policy.canWrite, false)
  const roList = await adapter.list({remoteKey: 'ro_ext', rootKey: 'external-ro'})
  assert.ok(roList.entries.some(e => e.name === '外部 只读样本.txt'))
  mkdirSync(join(upDir, 'ro-write'), {recursive: true})
  writeFileSync(join(upDir, 'ro-write', '外部 只读样本.txt'), 'attempted overwrite')
  await assert.rejects(() => adapter.put({remoteKey: 'ro_ext', rootKey: 'external-ro', stagingKey: 'up', relativePath: 'ro-write/外部 只读样本.txt'}), e => e.code === 'DENIED' || e.code === 'OUT_OF_SCOPE')
  await assert.rejects(() => adapter.put({remoteKey: 'ro_ext', rootKey: 'external-ro', stagingKey: 'up', relativePath: '外部 只读样本.txt'}), e => e.code === 'DENIED')
  assert.equal(readFileSync(join(remoteRoot, 'ro-source', '外部 只读样本.txt'), 'utf8'), 'external read-only content')

  // 8. Package transfer over real rclone: payload + manifest uploaded, READY last. Missing READY -> PARTIAL; READY -> CHECKED.
  const pkgId = 'pkg-t01-real-1'
  const header = {
    packageId: pkgId, direction: 'inbox', peer: 'gemini', handoffId: 'h-t01-real', replyTo: null,
    scope: {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'feature/t01'},
    source: {repository: 'example/demo', commit: '1'.repeat(40), tree: '2'.repeat(40)},
  }
  const payloadInputs = [
    {path: '中文 结果.txt', kind: 'text', data: '交付结果：171/171，通过。\n'},
    {path: 'notes 说明.md', kind: 'text', data: '# 说明\n仅作未核实材料。\n'},
  ]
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
  const manifestRel = pkgDirRel + 'manifest.json'
  writeFileSync(join(pkgStage, ...manifestRel.split('/')), Buffer.from(built.json, 'utf8'))
  await adapter.put({remoteKey: 'drive_pkg', rootKey: 'packages', stagingKey: 'pkg', relativePath: manifestRel})
  putOrder.push('manifest.json')

  // Pull back only uploaded payload + manifest (no READY yet) into fresh private staging paths.
  const pulledPayloads = []
  for (const f of payloadInputs) {
    const r = await adapter.pull({remoteKey: 'drive_pkg', rootKey: 'packages', relativePath: pkgDirRel + f.path})
    pulledPayloads.push({path: f.path, kind: f.kind, data: readFileSync(r.localPath, 'utf8')})
  }
  const pulledManifestRes = await adapter.pull({remoteKey: 'drive_pkg', rootKey: 'packages', relativePath: manifestRel})
  const manifestText = readFileSync(pulledManifestRes.localPath, 'utf8')
  const withoutReady = inspectExchangePackage({
    manifest: manifestText, files: pulledPayloads, ready: null, expectedManifestHash: built.manifestSha256,
  })
  assert.equal(withoutReady.complete, false)
  assert.equal(withoutReady.status, 'PARTIAL')
  assert.equal(withoutReady.readyPresent, false)
  assert.match(String(withoutReady.reason) + ' ' + withoutReady.warnings.join(' '), /READY/)

  // Write and upload READY.json last, pull it and verify package becomes complete/verified.
  const readyObj = {packageId: pkgId, manifestSha256: built.manifestSha256}
  const readyRel = pkgDirRel + 'READY.json'
  writeFileSync(join(pkgStage, ...readyRel.split('/')), Buffer.from(JSON.stringify(readyObj) + '\n', 'utf8'))
  await adapter.put({remoteKey: 'drive_pkg', rootKey: 'packages', stagingKey: 'pkg', relativePath: readyRel})
  putOrder.push('READY.json')
  assert.equal(putOrder.at(-1), 'READY.json')

  const pulledReadyRes = await adapter.pull({remoteKey: 'drive_pkg', rootKey: 'packages', relativePath: readyRel})
  const pulledReady = JSON.parse(readFileSync(pulledReadyRes.localPath, 'utf8'))
  const withReady = inspectExchangePackage({
    manifest: manifestText, files: pulledPayloads, ready: pulledReady, expectedManifestHash: built.manifestSha256,
  })
  assert.equal(withReady.complete, true)
  assert.equal(withReady.status, 'CHECKED')
  assert.equal(withReady.verified, true)
  assert.equal(withReady.readyMatched, true)

  // Verify child env never leaked canary or user RCLONE_CONFIG and always used shell:false / isolated config.
  for (const env of childEnvs) {
    if (!env) continue
    assert.equal(env.TALLY_T01_CANARY_TOKEN, undefined)
    assert.equal(env.RCLONE_CONFIG, cfgFile)
    assert.equal(env.GH_TOKEN, undefined)
    assert.equal(env.GITHUB_TOKEN, undefined)
  }
  assert.ok(childArgvs.some(a => a[0] === 'copyto'), 'real rclone copyto transfers executed')
  assert.ok(statSync(remoteDiskFile1).isFile())

  // Save redacted structured evidence outside the repo (no user home or absolute temp paths).
  const redact = s => String(s).split(work).join('<ISOLATED_TMP>').split(exe).join('<RCLONE_EXE>')
  const summary = {
    layer: 'real-rclone-local',
    rcloneVersion: versionOut.split(/\r?\n/)[0],
    roundtrip: {relativePath: rel1, bytes: content1.byteLength, sha256: sha1, emptySha256: EMPTY_SHA},
    checks: {
      isolatedConfigDecoyRejected: true, noOverwriteConflict: true, unrelatedUnchanged: true,
      badDigestRejected: true, limitRejected: true, readOnlyExternalProtected: true,
      missingReadyStatus: withoutReady.status, missingReadyReason: withoutReady.reason,
      readyLastOrder: putOrder, readyStatus: withReady.status,
      canaryEnvLeaked: false,
    },
  }
  mkdirSync(EVIDENCE_DIR, {recursive: true})
  writeFileSync(join(EVIDENCE_DIR, 'real-rclone-local.json'), redact(JSON.stringify(summary, null, 2)) + '\n', 'utf8')
})
