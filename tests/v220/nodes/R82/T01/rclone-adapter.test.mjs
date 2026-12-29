import test from 'node:test'
import assert from 'node:assert/strict'
import {writeFileSync, mkdirSync, readdirSync, existsSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'

import {
  createRcloneAdapter,
  createDefaultRcloneRunner,
  buildIsolatedRcloneEnv,
  RcloneAdapterError,
} from '../../../../../apps/tally-host/src/adapters/rclone/index.ts'
import {makeTemp, makeFakeRemoteRunner} from './helpers.mjs'

const sha256 = b => createHash('sha256').update(b).digest('hex')

function setupAdapter(t, extra = {}) {
  const dir = makeTemp(t, 't01-adapter-')
  const stagingRoot = join(dir, 'staging 中文')
  const readOnlyRoot = join(dir, '只读暂存')
  const privateRoot = join(dir, 'private staging')
  mkdirSync(stagingRoot, {recursive: true})
  mkdirSync(readOnlyRoot, {recursive: true})
  const fake = makeFakeRemoteRunner({files: extra.files, dirs: new Set(['drive:AgentExchange', 'drive:MTPruning', ...(extra.dirs ?? [])])})
  const roots = [
    {remoteKey: 'drive_main', rootKey: 'exchange', label: 'Approved Drive Exchange', target: 'drive:AgentExchange', mode: 'readwrite'},
    {remoteKey: 'external_data', rootKey: 'mt-readonly', label: 'External read-only dataset', target: 'drive:MTPruning', mode: 'readonly', readOnly: true, external: true},
  ]
  const adapter = createRcloneAdapter({
    executable: process.platform==='win32'?'C:\\Program Files\\rclone\\rclone.exe':'/opt/Host Approved/rclone',
    runner: extra.runner ?? fake.runner,
    roots: extra.roots ?? roots,
    staging: {
      work: {root: stagingRoot, readOnly: false},
      readonly: {root: readOnlyRoot, readOnly: true},
    },
    stagingRoot: privateRoot,
    limits: {maxBytes: 1024 * 1024, maxEntries: 50, timeoutMs: 500},
    ...(extra.adapterOptions ?? {}),
  })
  return {dir, stagingRoot, readOnlyRoot, privateRoot, fake, roots, adapter}
}

test('probe is read-only, uses E01 argv plans with shell:false, reports version/policy and never returns paths or argv', async t => {
  const {adapter, fake, stagingRoot} = setupAdapter(t)
  const before = readdirSync(stagingRoot)
  const p = await adapter.probe({remoteKey: 'drive_main', rootKey: 'exchange'})
  assert.equal(p.ok, true)
  assert.match(String(p.version), /1\.75\.1/)
  assert.equal(p.readOnly, false)
  assert.equal(p.accessMode, 'readwrite')
  assert.equal(p.policy.readOnly, false)
  assert.equal(p.policy.canWrite, true)
  assert.ok(Array.isArray(p.capabilities) && p.capabilities.length > 0)
  assert.equal('argv' in p, false)
  assert.equal('executable' in p, false)
  assert.equal('remote' in p, false)
  const s = JSON.stringify(p)
  assert.ok(!s.includes('drive:AgentExchange'), 'probe DTO must not leak remote target binding: ' + s)
  assert.ok(!s.includes(stagingRoot), 'probe DTO must not leak staging path')

  for (const c of fake.calls) {
    assert.ok(['version', 'lsjson'].includes(c.argv[0]), 'probe must not run mutating rclone command: ' + c.argv[0])
    assert.equal(c.options.shell, false)
  }
  assert.deepEqual(readdirSync(stagingRoot), before, 'probe must not write test files to staging')

  const ro = await adapter.probe({remoteKey: 'external_data', rootKey: 'mt-readonly'})
  assert.equal(ro.readOnly, true)
  assert.equal(ro.accessMode, 'readonly')
  assert.equal(ro.policy.canWrite, false)

  await assert.rejects(() => adapter.probe({remoteKey: 'drive_main', rootKey: 'unknown-root'}), e => {
    assert.equal(e.code, 'UNCONFIGURED')
    assert.equal(typeof e.next, 'string')
    assert.ok(e.next.length > 0)
    return true
  })
  // Arbitrary flags or commands are rejected by storage.rclone plan validation before runner invocation.
  const callsBefore = fake.calls.length
  await assert.rejects(() => adapter.execute({operation: 'sync', remoteKey: 'drive_main', relativePath: ''}), e => {
    assert.ok(['OUT_OF_SCOPE', 'INVALID_REQUEST', 'INVALID_INPUT'].includes(e.code), e.code)
    return true
  })
  await assert.rejects(() => adapter.execute({operation: 'list', remoteKey: 'drive_main', argv: ['delete']}), e => {
    assert.ok(['OUT_OF_SCOPE', 'INVALID_REQUEST', 'INVALID_INPUT'].includes(e.code), e.code)
    return true
  })
  assert.equal(fake.calls.length, callsBefore)
})

test('list parses lsjson entries without fabricating missing SHA-256 hashes and reports weak identity', async t => {
  const {adapter, fake, stagingRoot} = setupAdapter(t, {adapterOptions: {}})
  fake.files.set('drive:AgentExchange/中文 报告.txt', Buffer.from('hello'))
  fake.files.set('drive:AgentExchange/sub/deep.txt', Buffer.from('sub'))
  fake.runner = null
  const l = await adapter.list({remoteKey: 'drive_main', rootKey: 'exchange', relativePath: ''})
  assert.equal(l.entries.length, 2)
  const file = l.entries.find(e => e.name === '中文 报告.txt')
  assert.equal(file.size, 5)
  assert.equal(file.hashes.sha256, sha256(Buffer.from('hello')))
  assert.equal(file.hashes.md5, 'd41d8cd98f00b204e9800998ecf8427e')
  assert.ok(!Object.values(l.entries).some(e => 'sha256' in e && typeof e.sha256 === 'string' && e.sha256.length !== 64))

  const noHash = makeFakeRemoteRunner({noHashes: true, withIds: false, files: fake.files, dirs: fake.dirs})
  const adapter2 = createRcloneAdapter({
    executable: process.platform==='win32'?'C:\\rclone\\rclone.exe':'/opt/Host Approved/rclone', runner: noHash.runner,
    roots: [{remoteKey: 'r', rootKey: 'k', target: 'drive:AgentExchange'}],
    staging: {work: stagingRoot}, stagingRoot: join(stagingRoot, 'priv'),
  })
  const l2 = await adapter2.list({remoteKey: 'r', rootKey: 'k'})
  const f2 = l2.entries.find(e => e.name === '中文 报告.txt')
  assert.deepEqual(f2.hashes, {})
  assert.equal(f2.weakIdentity, true)
})

test('pull/put verify real local SHA-256 readback, enforce read-only, refuse overwrite and reject bad digest/limits', async t => {
  const {adapter, fake, stagingRoot, readOnlyRoot} = setupAdapter(t)
  const rel = '中文 目录/交付 样本.txt'
  mkdirSync(join(stagingRoot, '中文 目录'), {recursive: true})
  const content = Buffer.from('Tally R8.2 中文交接内容\n', 'utf8')
  writeFileSync(join(stagingRoot, rel), content)

  const putRes = await adapter.put({remoteKey: 'drive_main', rootKey: 'exchange', stagingKey: 'work', relativePath: rel})
  assert.equal(putRes.sha256, sha256(content))
  assert.equal(putRes.bytes, content.byteLength)
  assert.equal(putRes.readbackVerified, true)
  assert.equal(fake.files.get('drive:AgentExchange/' + rel).toString('utf8'), content.toString('utf8'))

  // Same content put is idempotent; different content put never overwrites remote object.
  const again = await adapter.put({remoteKey: 'drive_main', rootKey: 'exchange', stagingKey: 'work', relativePath: rel})
  assert.equal(again.deduplicated, true)
  assert.equal(fake.files.get('drive:AgentExchange/' + rel).toString('utf8'), content.toString('utf8'))

  writeFileSync(join(stagingRoot, rel), 'different bytes that must never overwrite')
  await assert.rejects(() => adapter.put({remoteKey: 'drive_main', rootKey: 'exchange', stagingKey: 'work', relativePath: rel}), e => {
    assert.equal(e.code, 'CONFLICT')
    assert.equal(typeof e.next, 'string')
    assert.ok(!JSON.stringify({m: e.message, n: e.next}).includes(stagingRoot))
    return true
  })
  assert.equal(fake.files.get('drive:AgentExchange/' + rel).toString('utf8'), content.toString('utf8'))

  // Pull into a fresh private staging location (omit stagingKey) and verify SHA-256 from bytes.
  writeFileSync(join(stagingRoot, rel), content)
  const pullRes = await adapter.pull({remoteKey: 'drive_main', rootKey: 'exchange', relativePath: rel, expectedSha256: sha256(content)})
  assert.equal(pullRes.sha256, sha256(content))
  assert.ok(existsSync(pullRes.localPath))
  assert.ok(readFileSync(pullRes.localPath).equals(content))

  // Wrong expected digest fails INTEGRITY with actionable next step.
  await assert.rejects(() => adapter.pull({remoteKey: 'drive_main', rootKey: 'exchange', relativePath: rel, expectedSha256: '0'.repeat(64)}), e => {
    assert.equal(e.code, 'INTEGRITY')
    assert.equal(typeof e.next, 'string')
    return true
  })

  // Corrupted transfer readback is caught even with exit code 0 from copyto.
  const corruptFake = makeFakeRemoteRunner({behavior: 'corrupt-readback'})
  const corruptAdapter = createRcloneAdapter({
    executable: process.platform==='win32'?'C:\\rclone\\rclone.exe':'/opt/Host Approved/rclone', runner: corruptFake.runner,
    roots: [{remoteKey: 'drive_main', rootKey: 'exchange', target: 'drive:AgentExchange'}],
    staging: {work: stagingRoot}, stagingRoot: join(stagingRoot, 'corrupt-private'),
  })
  corruptFake.files.set('drive:AgentExchange/remote.bin', Buffer.from('expected bytes'))
  await assert.rejects(() => corruptAdapter.pull({remoteKey: 'drive_main', rootKey: 'exchange', relativePath: 'remote.bin', expectedSha256: sha256(Buffer.from('expected bytes'))}), e => e.code === 'INTEGRITY' || e.code === 'CONFLICT')

  // Read-only staging rejects pull before invoking runner; read-only/external root rejects put before invoking runner.
  const beforeCalls = fake.calls.length
  await assert.rejects(() => adapter.pull({remoteKey: 'drive_main', rootKey: 'exchange', stagingKey: 'readonly', relativePath: rel}), e => {
    assert.equal(e.code, 'DENIED')
    assert.ok(e.readOnly === true || e.reason === 'READ_ONLY')
    return true
  })
  await assert.rejects(() => adapter.put({remoteKey: 'external_data', rootKey: 'mt-readonly', stagingKey: 'work', relativePath: rel}), e => {
    assert.equal(e.code, 'DENIED')
    assert.ok(e.readOnly === true || e.reason === 'READ_ONLY')
    return true
  })
  assert.equal(fake.calls.length, beforeCalls, 'read-only refusals happen before runner calls')

  // Traversal, drive letters, backslashes and reserved names rejected.
  for (const bad of ['../x.txt', 'a/../../b', '/abs.txt', 'C:/x.txt', 'C:foo', 'a\\b.txt', 'CON.txt', 'a//b']) {
    await assert.rejects(() => adapter.pull({remoteKey: 'drive_main', rootKey: 'exchange', relativePath: bad}), e => {
      assert.ok(['OUT_OF_SCOPE', 'INVALID_REQUEST', 'INVALID_INPUT'].includes(e.code), bad + ' -> ' + e.code)
      return true
    })
  }

  // Size limit refuses oversized transfer and leaves pre-existing unrelated files alone.
  const big = Buffer.alloc(2048, 7)
  mkdirSync(join(stagingRoot, 'limit'), {recursive: true})
  writeFileSync(join(stagingRoot, 'limit/big.bin'), big)
  await assert.rejects(() => adapter.put({remoteKey: 'drive_main', rootKey: 'exchange', stagingKey: 'work', relativePath: 'limit/big.bin', limits: {maxBytes: 128}}), e => e.code === 'LIMIT')
  assert.ok(!fake.files.has('drive:AgentExchange/limit/big.bin'))
  assert.equal(readFileSync(join(stagingRoot, 'limit/big.bin')).length, 2048)
})

test('error classification and timeout/cancellation are bounded, actionable and never leak stderr, paths or secrets', async t => {

  const denied = setupAdapter(t, {adapterOptions: {behavior: undefined, runner: makeFakeRemoteRunner({behavior: 'denied'}).runner}})
  await assert.rejects(() => denied.adapter.list({remoteKey: 'drive_main', rootKey: 'exchange'}), e => {
    assert.equal(e.code, 'DENIED')
    assert.equal(typeof e.next, 'string')
    const s = JSON.stringify({m: e.message, n: e.next})
    assert.ok(!s.includes('private') && !s.includes('abc123') && !s.includes('C:\\'), 'stderr secret leaked: ' + s)
    return true
  })

  const enoent = setupAdapter(t, {runner: makeFakeRemoteRunner({behavior: 'spawn-enoent'}).runner})
  await assert.rejects(() => enoent.adapter.probe({remoteKey: 'drive_main', rootKey: 'exchange'}), e => {
    assert.equal(e.code, 'UNCONFIGURED')
    assert.equal(typeof e.next, 'string')
    assert.ok(!JSON.stringify({m: e.message, n: e.next}).includes(enoent.stagingRoot))
    return true
  })

  // Uncooperative runner that never resolves must still time out via outer bound.
  const hang = setupAdapter(t, {runner: makeFakeRemoteRunner({behavior: 'hang'}).runner})
  const t0 = Date.now()
  await assert.rejects(() => hang.adapter.list({remoteKey: 'drive_main', rootKey: 'exchange', timeoutMs: 80}), e => {
    assert.equal(e.code, 'TIMEOUT')
    assert.equal(e.retryable, true)
    assert.equal(typeof e.next, 'string')
    return true
  })
  assert.ok(Date.now() - t0 < 1500, 'timeout race must not wait for hung runner')

  // Pre-cancelled signal does not call runner; mid-flight abort resolves promptly as CANCELLED.
  let called = 0
  const countingRunner = async (...args) => { called++; return {exitCode: 0, stdout: '[]', stderr: ''} }
  const cancelAdapter = createRcloneAdapter({
    executable: process.platform==='win32'?'C:\\rclone\\rclone.exe':'/opt/Host Approved/rclone', runner: countingRunner,
    roots: [{remoteKey: 'r', rootKey: 'k', target: 'drive:AgentExchange'}],
  })
  const ac1 = new AbortController()
  ac1.abort()
  await assert.rejects(() => cancelAdapter.list({remoteKey: 'r', rootKey: 'k'}, {signal: ac1.signal}), e => {
    assert.equal(e.code, 'CANCELLED')
    assert.equal(typeof e.next, 'string')
    return true
  })
  assert.equal(called, 0)

  let markStarted
  const started = new Promise(r => { markStarted = r })
  const slowRunner = (exe, argv, opts) => new Promise(() => { opts.signal.addEventListener('abort', () => {}, {once: true}); markStarted() })
  const cancelAdapter2 = createRcloneAdapter({
    executable: process.platform==='win32'?'C:\\rclone\\rclone.exe':'/opt/Host Approved/rclone', runner: slowRunner,
    roots: [{remoteKey: 'r', rootKey: 'k', target: 'drive:AgentExchange'}],
  })
  const ac2 = new AbortController()
  const pending = cancelAdapter2.list({remoteKey: 'r', rootKey: 'k'}, {signal: ac2.signal})
  await started
  ac2.abort()
  await assert.rejects(() => pending, e => e.code === 'CANCELLED')

  // Default runner against nonexistent executable classifies ENOENT as UNCONFIGURED and never throws raw spawn error.
  const defaultAdapter = createRcloneAdapter({
    executable: join(makeTemp(t, 'no-exe-'), 'missing-rclone.exe'),
    roots: [{remoteKey: 'r', rootKey: 'k', target: 'drive:AgentExchange'}],
    runner: createDefaultRcloneRunner({configPath: join(makeTemp(t, 'no-cfg-'), 'isolated-rclone.conf')}),
  })
  await assert.rejects(() => defaultAdapter.list({remoteKey: 'r', rootKey: 'k'}), e => e.code === 'UNCONFIGURED' && typeof e.next === 'string')

  // Sanitized environment excludes host secrets and points only at isolated config/home.
  const env = buildIsolatedRcloneEnv({
    configPath: 'D:\\isolated\\rclone.conf', homeDir: 'D:\\isolated\\home', tempDir: 'D:\\isolated\\tmp',
    baseEnv: {PATH: 'C:\\Windows\\System32', SystemRoot: 'C:\\Windows', GH_TOKEN: 'ghp_secret', GITHUB_TOKEN: 'ghp_secret2', DEEPSEEK_API_KEY: 'sk-secret', RCLONE_CONFIG: 'C:\\Users\\real\\rclone.conf'},
  })
  assert.equal(env.RCLONE_CONFIG, 'D:\\isolated\\rclone.conf')
  assert.equal(env.GH_TOKEN, undefined)
  assert.equal(env.GITHUB_TOKEN, undefined)
  assert.equal(env.DEEPSEEK_API_KEY, undefined)
  assert.equal(env.HOME, 'D:\\isolated\\home')
  assert.equal(env.USERPROFILE, 'D:\\isolated\\home')

  assert.ok(RcloneAdapterError.prototype instanceof Error)
})
