import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync, existsSync} from 'node:fs'
import {createHash} from 'node:crypto'

import {
  parseExchangeProbeRequest,
  parseExchangeBindRequest,
  parseExchangeMappingDto,
} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  ELEMENT_IDS,
  ELEMENT_BINDINGS,
  ELEMENT_CONTRACTS,
  callElement,
} from '../../../../../apps/tally-host/src/continuity/exchange/elements.ts'
import {assertContract} from '../../../../../apps/tally-host/src/elements/r4/contracts.mjs'

const R4_DIR = new URL('../../../../../apps/tally-host/src/elements/r4/', import.meta.url)
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const readJson = url => JSON.parse(readFileSync(url, 'utf8'))

test('R4 snapshot matches locked source-lock and consumer pin per file SHA-256 and records provenance/license honestly', () => {
  const pin = readJson(new URL('pin.json', R4_DIR))
  const sourceLock = readJson(new URL('source-lock.json', R4_DIR))
  assert.equal(pin.schema, 'tally-r4-element-snapshot/v1')
  assert.equal(pin.repository, 'kaicreator-mm/domain-elements')
  assert.equal(pin.commit, 'c0b03c7362f665f5b3ec2837173e9ea341631660')
  assert.equal(pin.tree, '4d540012d87e3aa8bc4f06650a5b8ff5c3dd1fcc')
  assert.equal(pin.package.name, '@kaicreator/de-exchange')
  assert.equal(pin.package.version, '0.1.0-alpha.4')
  assert.equal(pin.evidence.commit, 'de32a60b05a3168ea8bf459d733b3fed3ae67672')
  assert.equal(pin.evidence.tree, 'b6bd98e6f0aa62ee4fb3f6ca3f78c63577eff954')
  assert.equal(pin.license.status, 'NOT_DECLARED_UPSTREAM')
  assert.equal(pin.license.spdx, null)
  assert.deepEqual([...pin.elementIds].sort(), [...ELEMENT_IDS].sort())

  const slBytes = readFileSync(new URL('source-lock.json', R4_DIR))
  assert.equal(sha256(slBytes), pin.evidence.sourceLockSha256)
  assert.equal(sourceLock.source.commit, pin.commit)
  assert.equal(sourceLock.source.tree, pin.tree)
  const upstream = new Map([...sourceLock.files, ...sourceLock.cliPackage.files].map(f => [f.path, f]))
  assert.ok(pin.files.length >= 8)
  for (const f of pin.files) {
    const bytes = readFileSync(new URL(f.name, R4_DIR))
    assert.equal(bytes.byteLength, f.bytes, f.name + ' bytes')
    assert.equal(sha256(bytes), f.sha256, f.name + ' sha256')
    const u = upstream.get(f.sourcePath)
    assert.ok(u, 'source path in upstream lock ' + f.sourcePath)
    assert.equal(f.sha256, u.sha256, 'upstream locked sha256 ' + f.name)
    assert.equal(f.gitBlobSha1, u.gitBlobSha1)
    assert.equal(pin.snapshotFiles[f.name], f.sha256)
    assert.ok(!bytes.toString('utf8').includes('de-i1-r4-k3'), 'snapshot must not reference sibling worktree')
  }
  const pkg = readJson(new URL('package.json', R4_DIR))
  assert.equal(pkg.version, pin.package.version)
  assert.equal(pkg.license, undefined)
})

test('all four R4 IDs run offline via explicit bindings with upstream contract checks and observable receipts', () => {
  assert.deepEqual([...ELEMENT_IDS].sort(), [
    'agent.handoff.package', 'artifact.exchange', 'artifact.manifest', 'storage.rclone',
  ])
  assert.equal(Object.isFrozen(ELEMENT_BINDINGS), true)
  const observations = []
  const onObservation = o => observations.push(o)

  const rHost = {executable: 'C:\\approved bin\\rclone.exe', remotes: {exchange: 'drive:AgentExchange'}, staging: {}}
  const rIn = {operation: 'list', remoteKey: 'exchange', relativePath: '收件箱 目录'}
  const rOut = callElement('storage.rclone', rIn, rHost, onObservation)
  assert.equal(rOut.shell, false)
  assert.equal(rOut.argv.at(-1), 'drive:AgentExchange/收件箱 目录')
  assert.ok(rOut.argv.includes('--'))
  assert.equal(ELEMENT_BINDINGS['storage.rclone'].name, 'rclone')

  const header = {
    packageId: 'pkg-t01-contract', direction: 'outbox', peer: 'gemini', handoffId: 'h-t01', replyTo: null,
    scope: {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'feature/a'},
    source: {repository: 'example/demo', commit: '1'.repeat(40), tree: '2'.repeat(40)},
  }
  const mIn = {operation: 'build', header, files: [{path: '中文 文件.txt', kind: 'text', data: 'abc'}, {path: '空.txt', kind: 'text', data: ''}]}
  const mOut = callElement('artifact.manifest', mIn, undefined, onObservation)
  assert.equal(mOut.fileCount, 2)
  assert.match(mOut.manifestSha256, /^[a-f0-9]{64}$/)
  const verifyOut = callElement('artifact.manifest', {
    operation: 'verify', manifest: mOut.json, files: mIn.files, expectedManifestHash: mOut.manifestSha256,
  }, undefined, onObservation)
  assert.equal(verifyOut.verified, true)

  const identity = {
    tenant: 't01', principal: 'actor-1', scope: header.scope, mappingVersion: 'map-r1',
    direction: 'inbox', peer: 'gemini', packageId: header.packageId,
  }
  const eIn = {
    state: 'STAGED', identity, attempt: 1,
    event: {type: 'verified', report: {verified: true}, ready: {present: false}, manifestSha256: mOut.manifestSha256},
  }
  const eOut = callElement('artifact.exchange', eIn, undefined, onObservation)
  assert.equal(eOut.status, 'PARTIAL')
  assert.match(String(eOut.reason), /READY/)

  const hIn = {
    operation: 'render', locale: 'zh-CN', packageId: header.packageId, handoffId: 'h-t01', replyTo: null,
    replyPath: 'AgentExchange/p1/v1/inbox/gemini/pkg-t01-reply/', peer: 'gemini', direction: 'outbox',
    scope: header.scope, source: header.source, context: {goal: '整理中文交接', acceptance: ['逐项列出'], allowedScope: ['README.md']},
  }
  const hOut = callElement('agent.handoff.package', hIn, undefined, onObservation)
  assert.equal(hOut.operation, 'render')
  assert.ok(hOut.launchText.includes(hIn.replyPath))

  assert.deepEqual(observations.map(o => o.id), [
    'storage.rclone', 'artifact.manifest', 'artifact.manifest', 'artifact.exchange', 'agent.handoff.package',
  ])
  for (const o of observations) {
    assert.equal(ELEMENT_CONTRACTS[o.id].input, o.inputContract)
    assert.equal(ELEMENT_CONTRACTS[o.id].output, o.outputContract)
  }
  assert.throws(() => callElement('not.an.element', {}, undefined), /UNKNOWN_ELEMENT|INVALID/)
})

test('exchange DTO contracts accept logical keys and reject raw paths, connection strings, commands, actor/verifier injection', () => {
  const scope = {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'feature/x'}
  const probe = parseExchangeProbeRequest({...scope, remoteKey: 'drive_main', rootKey: 'root-1'})
  assert.equal(probe.ok, true, JSON.stringify(probe))
  assert.deepEqual(probe.value, {...scope, remoteKey: 'drive_main', rootKey: 'root-1'})

  const badProbeFields = [
    {path: 'D:/secret'}, {localPath: '/tmp/x'}, {rootPath: 'C:\\x'}, {executable: 'C:\\rclone.exe'},
    {command: 'rclone sync'}, {argv: ['sync']}, {args: ['--delete']}, {remote: 'drive:Secret'},
    {url: 'https://drive.example'}, {connectionString: 'token=abc'}, {cwd: '/tmp'},
    {actor: 'other'}, {verifier: 'me'}, {shell: true}, {remoteKey: 'drive:base'}, {rootKey: '../escape'},
    {rootKey: 'C:\\root'}, {remoteKey: 'a/b'}, {token: 'secret'}, {password: 'x'}, {staging: '/tmp/s'},
  ]
  for (const extra of badProbeFields) {
    const r = parseExchangeProbeRequest({...scope, remoteKey: 'drive_main', rootKey: 'root-1', ...extra})
    assert.equal(r.ok, false, 'probe must reject ' + JSON.stringify(extra))
  }

  const bindBody = {...scope, remoteKey: 'drive_main', rootKey: 'root-1', direction: 'outbox', pollEnabled: false, requestId: 'req-bind-1', revision: 0}
  const bind = parseExchangeBindRequest(bindBody)
  assert.equal(bind.ok, true, JSON.stringify(bind))
  assert.equal(bind.value.mappingId, undefined)
  for (const bad of [
    {...bindBody, mappingId: 7}, {...bindBody, revision: -1}, {...bindBody, direction: 'both'},
    {...bindBody, pollEnabled: 'yes'}, {...bindBody, requestId: ''}, {...bindBody, remoteKey: 'http://x'},
    {...bindBody, target: 'drive:x'}, {...bindBody, verifier: 'x'}, {...bindBody, status: 'READY'}, {...bindBody, path: '/x'},
  ]) {
    assert.equal(parseExchangeBindRequest(bad).ok, false, 'bind must reject ' + JSON.stringify(bad))
  }
  assert.equal(parseExchangeBindRequest({...bindBody, pollEnabled: false}).ok, true)
  const noPoll = {...bindBody}; delete noPoll.pollEnabled
  const np = parseExchangeBindRequest(noPoll)
  assert.equal(np.ok, true)
  assert.equal(np.value.pollEnabled, false)

  const dto = {
    schemaVersion: 1, mappingId: 'exm-1', scope, remoteKey: 'drive_main', rootKey: 'root-1',
    direction: 'outbox', pollEnabled: false, accessMode: 'readwrite', readOnly: false, external: false,
    label: 'Exchange', relativeRoot: 'AgentExchange/pk/vk/outbox', revision: 1,
    createdAt: '2026-12-26T00:00:00.000Z', updatedAt: '2026-12-26T00:00:00.000Z',
  }
  const parsed = parseExchangeMappingDto(dto)
  assert.equal(parsed.ok, true, JSON.stringify(parsed))
  assert.equal(parseExchangeMappingDto({...dto, target: 'drive:secret'}).ok, false)
  assert.equal(parseExchangeMappingDto({...dto, rootPath: '/abs'}).ok, false)
  assert.equal(assertContract('rclone-request-v1', {operation: 'probe', remoteKey: 'ok'}, 'input').remoteKey, 'ok')
  assert.ok(existsSync(new URL('source-lock.json', R4_DIR)))
})
