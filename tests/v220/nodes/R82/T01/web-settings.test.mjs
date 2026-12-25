import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdirSync, rmSync} from 'node:fs'
import {join, resolve, dirname} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'

import {
  validateExchangeDraft,
  buildExchangeProbeBody,
  buildExchangeBindBody,
  normalizeExchangeMappings,
  normalizeExchangeOptions,
  formatExchangeProblem,
  createBrowserExchangePorts,
} from '../../../../../apps/tally-web/src/features/v220/settings/index.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../')
const web = join(root, 'apps', 'tally-web')

async function renderSettings(props) {
  const require = createRequire(join(web, 'package.json'))
  const {buildSync} = require('esbuild')
  const React = require('react')
  const {renderToStaticMarkup} = require('react-dom/server')
  const dir = join(web, 'node_modules', '.cache', 't01-settings-drive')
  const outfile = join(dir, 'settings-' + Math.random().toString(36).slice(2) + '.mjs')
  mkdirSync(dir, {recursive: true})
  process.on('exit', () => { try { rmSync(dir, {recursive: true, force: true}) } catch {} })
  buildSync({
    entryPoints: [join(web, 'src/features/v220/settings/Settings.tsx')], outfile, bundle: true, format: 'esm',
    platform: 'node', jsx: 'automatic', external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/server'], logLevel: 'silent',
  })
  const mod = await import(pathToFileURL(outfile).href)
  return renderToStaticMarkup(React.createElement(mod.Settings, props))
}

test('Web exchange draft helpers accept only logical keys and never emit raw paths or connection fields', () => {
  const base = {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main', remoteKey: 'drive_main', rootKey: 'exchange', direction: 'outbox', pollEnabled: false, revision: 0}
  const clean = validateExchangeDraft(base)
  assert.equal(clean.remoteKey, 'drive_main')
  assert.deepEqual(buildExchangeProbeBody(base), {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main', remoteKey: 'drive_main', rootKey: 'exchange'})
  const bind = buildExchangeBindBody({...base, requestId: 'req-1'})
  assert.deepEqual(Object.keys(bind).sort(), ['direction', 'pollEnabled', 'projectId', 'ref', 'remoteKey', 'repoId', 'requestId', 'revision', 'rootKey', 'versionId'].sort())
  const upd = buildExchangeBindBody({...base, requestId: 'req-2', revision: 1, mappingId: 'exm-1'})
  assert.equal(upd.mappingId, 'exm-1')

  for (const bad of [
    {...base, remoteKey: 'drive:path'}, {...base, rootKey: 'C:\\root'}, {...base, rootKey: '../x'},
    {...base, path: '/tmp/x'}, {...base, executable: 'rclone'}, {...base, command: 'sync'},
    {...base, url: 'https://x'}, {...base, token: 't'}, {...base, direction: 'delete'}, {...base, pollEnabled: 'true'},
    {...base, revision: -1}, {...base, ref: 'a b'}, {...base, versionId: ''},
  ]) {
    assert.throws(() => buildExchangeBindBody({...bad, requestId: 'r'}), undefined, JSON.stringify(bad))
  }
  assert.throws(() => buildExchangeProbeBody({...base, argv: ['ls']}))
})

test('Web normalization strips any accidental path fields and formats safe actionable bilingual errors', () => {
  const rows = normalizeExchangeMappings([{
    mappingId: 'm1', scope: {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main'}, projectId: 'p1', versionId: 'v1',
    remoteKey: 'r', rootKey: 'k', direction: 'inbox', pollEnabled: false, accessMode: 'readonly', readOnly: true,
    external: true, revision: 1, label: 'L', path: 'C:\\secret\\path', target: 'drive:secret', executable: '/bin/rclone',
  }])
  assert.equal(rows.length, 1)
  assert.ok(!JSON.stringify(rows).includes('secret'), JSON.stringify(rows))
  assert.ok(!JSON.stringify(rows).includes('/bin/rclone'))
  const opts = normalizeExchangeOptions({items: [{remoteKey: 'r', rootKey: 'k', label: 'Root', readOnly: true, accessMode: 'readonly', path: '/abs'}]})
  assert.ok(!JSON.stringify(opts).includes('/abs'))

  for (const lang of ['zh-CN', 'en']) {
    for (const code of ['UNCONFIGURED', 'DENIED', 'OUT_OF_SCOPE', 'LIMIT', 'TIMEOUT', 'CANCELLED', 'CONFLICT', 'INTEGRITY', 'UNKNOWN_REMOTE', 'PARTIAL', 'EXCHANGE_DISABLED']) {
      const text = formatExchangeProblem({code, message: 'raw error at C:\\Users\\someone\\secret token=abc', next: 'cat C:\\secret'}, lang)
      assert.equal(typeof text, 'string')
      assert.ok(text.length >= 8, lang + ' ' + code)
      assert.ok(!text.includes('C:\\') && !text.includes('token='), 'must not render raw server message/next: ' + text)
    }
  }
  const roZh = formatExchangeProblem({code: 'DENIED', reason: 'READ_ONLY'}, 'zh-CN')
  assert.match(roZh, /只读/)
  const wrongProjEn = formatExchangeProblem({code: 'OUT_OF_SCOPE', reason: 'MAPPING_SCOPE_MISMATCH'}, 'en')
  assert.match(wrongProjEn, /project|mapping/i)
})

test('browser exchange ports fetch CSRF from live session and never forward extra client fields', async () => {
  const seen = []
  const fetchLike = async (url, init = {}) => {
    seen.push({url, init})
    if (url.endsWith('/session')) {
      return new Response(JSON.stringify({session: {csrfToken: 'csrf-live-123', accountId: 'a1'}}), {status: 200})
    }
    if (url.includes('/probe')) {
      const body = JSON.parse(init.body)
      assert.equal(body.path, undefined)
      assert.equal(body.executable, undefined)
      return new Response(JSON.stringify({ok: true, remoteKey: body.remoteKey, rootKey: body.rootKey, version: 'v1.75.1', capabilities: ['probe'], policy: {readOnly: false, canWrite: true, accessMode: 'readwrite'}}), {status: 200})
    }
    if (url.includes('/mappings')) return new Response(JSON.stringify({items: []}), {status: 200})
    return new Response(JSON.stringify({error: {code: 'UNCONFIGURED', traceId: 't-1', retryable: false, actions: ['configure-rclone'], next: 'raw C:\\secret'}}), {status: 422})
  }
  const ports = createBrowserExchangePorts({fetchLike})
  const p = await ports.probe({projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main', remoteKey: 'r', rootKey: 'k', path: 'D:\\bad'})
  assert.equal(p.version, 'v1.75.1')
  const probeCall = seen.find(s => s.url.includes('/probe'))
  assert.equal(probeCall.init.headers['x-csrf-token'], 'csrf-live-123')
  assert.equal(probeCall.init.credentials, 'same-origin')

  await assert.rejects(() => ports.bind({projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main', remoteKey: 'r', rootKey: 'k', direction: 'inbox', pollEnabled: false, requestId: 'r1', revision: 0}), e => {
    assert.equal(e.code, 'UNCONFIGURED')
    assert.equal(e.status, 422)
    assert.ok(!String(e.message).includes('C:\\'))
    return true
  })
})

test('Settings Drive section renders bilingual logical-key form with no raw path/command inputs and keeps System intact', {timeout: 60000}, async () => {
  const ports = {probe: async x => x, save: async x => x}
  const base = {projectId: 'p1', subject: 'a1', profiles: [], ports, project: {name: 'P1', repository: 'r1', access: 'write'}}
  const zh = await renderSettings({...base, lang: 'zh-CN', initialKind: 'Drive'})
  assert.match(zh, /Drive/)
  assert.match(zh, /文件交换|rclone/)
  assert.match(zh, /name="remoteKey"/)
  assert.match(zh, /name="rootKey"/)
  assert.match(zh, /name="direction"/)
  assert.match(zh, /name="pollEnabled"/)
  assert.match(zh, /测试连接/)
  assert.match(zh, /保存映射/)
  assert.ok(!zh.includes('name="path"'))
  assert.ok(!zh.includes('name="executable"'))
  assert.ok(!zh.includes('name="command"'))
  assert.ok(!zh.includes('name="url"'))
  assert.ok(!zh.includes('name="old"'), 'System password form must not render inside Drive tab')

  const en = await renderSettings({...base, lang: 'en', initialKind: 'Drive'})
  assert.match(en, /Test connection/)
  assert.match(en, /Save mapping/)
  assert.match(en, /Logical remote key|Remote key/)

  const system = await renderSettings({...base, lang: 'zh-CN', initialKind: 'System'})
  assert.match(system, /系统账户/)
  assert.match(system, /name="old"/)
})
