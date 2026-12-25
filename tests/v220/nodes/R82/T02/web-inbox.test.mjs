import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdirSync, rmSync} from 'node:fs'
import {join, resolve, dirname} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'

import {
  createExchangeInboxClient,
  normalizeInboxScan,
  mergeScanPages,
  toggleInboxSelection,
  formatInboxStatus,
  formatInboxProblem,
  summarizeScanState,
} from '../../../../../apps/tally-web/src/features/v220/continuity/exchange-inbox.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../')
const web = join(root, 'apps', 'tally-web')

async function renderInbox(props) {
  const require = createRequire(join(web, 'package.json'))
  const {buildSync} = require('esbuild')
  const React = require('react')
  const {renderToStaticMarkup} = require('react-dom/server')
  const dir = join(web, 'node_modules', '.cache', 't02-inbox-render')
  const outfile = join(dir, 'inbox-' + Math.random().toString(36).slice(2) + '.mjs')
  mkdirSync(dir, {recursive: true})
  process.on('exit', () => { try { rmSync(dir, {recursive: true, force: true}) } catch {} })
  buildSync({
    entryPoints: [join(web, 'src/features/v220/continuity/ExchangeInbox.tsx')], outfile, bundle: true, format: 'esm',
    platform: 'node', jsx: 'automatic', external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/server'], logLevel: 'silent',
  })
  const mod = await import(pathToFileURL(outfile).href)
  return renderToStaticMarkup(React.createElement(mod.ExchangeInbox, props))
}

const scope = {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main'}
const sampleItems = [
  {itemKey: 'itm_a', sourceId: 's1', weakIdentity: false, name: '新增.txt', relativePath: '新增.txt', entryKind: 'loose', size: 3, modTime: null, sha256: null, status: 'NEW', limitExceeded: false, downloadable: true, limitations: []},
  {itemKey: 'itm_b', sourceId: 's2', weakIdentity: false, name: '更新.txt', relativePath: '更新.txt', entryKind: 'loose', size: 4, modTime: null, sha256: null, status: 'UPDATED', limitExceeded: false, downloadable: true, limitations: []},
  {itemKey: 'itm_c', sourceId: 's3', weakIdentity: false, name: '已导入.txt', relativePath: '已导入.txt', entryKind: 'loose', size: 5, modTime: null, sha256: null, status: 'IMPORTED', limitExceeded: false, downloadable: true, limitations: []},
  {itemKey: 'itm_d', sourceId: 's4', weakIdentity: false, name: '冲突.txt', relativePath: '冲突.txt', entryKind: 'loose', size: 6, modTime: null, sha256: null, status: 'CONFLICT', limitExceeded: false, downloadable: false, limitations: [], conflictReason: 'SAME_NAME_DIFFERENT_ID'},
  {itemKey: 'itm_e', sourceId: null, weakIdentity: true, name: 'pkg-half', relativePath: 'pkg-half', entryKind: 'package', size: 10, modTime: null, sha256: null, status: 'PARTIAL', limitExceeded: false, downloadable: true, readyPresent: false, limitations: ['WEAK_IDENTITY_NO_SOURCE_ID']},
]

test('Web exchange-inbox pure model normalizes paths out, merges pages without duplicates and formats statuses honestly', () => {
  const scan = normalizeInboxScan({
    schemaVersion: 1, scanId: 'scn1', mappingId: 'm1', scope, state: 'PARTIAL', complete: false, partial: true, cancelled: false,
    cursorAdvanced: false, watermark: 'wm-1', coverage: {status: 'partial', truncated: true, invisible: [], deleted: [], drafts: [], gaps: ['LISTING_TRUNCATED']},
    items: sampleItems.map(i => ({...i, localPath: 'C:\\secret\\file.txt'})), total: 5, nextCursor: 'cursor-2',
    counts: {new: 1, updated: 1, imported: 1, conflict: 1, partial: 1, unchanged: 0, limitExceeded: 0, totalSeen: 5},
  })
  assert.equal(scan.items.length, 5)
  assert.ok(!JSON.stringify(scan).includes('C:\\secret'), 'normalized scan drops local paths')

  const page2 = normalizeInboxScan({...scan, items: sampleItems.slice(3), nextCursor: null})
  const page1Overlap = normalizeInboxScan({...scan, items: sampleItems.slice(0, 3)})
  const merged = mergeScanPages([page1Overlap, page2])
  assert.equal(merged.length, 5, 'client page merge dedupes by itemKey')

  assert.deepEqual(toggleInboxSelection([], 'itm_a'), ['itm_a'])
  assert.deepEqual(toggleInboxSelection(['itm_a'], 'itm_a', false), [])
  assert.deepEqual(toggleInboxSelection(['itm_a'], 'itm_a', true), ['itm_a'])

  const labelsZh = sampleItems.map(i => formatInboxStatus(i.status, 'zh-CN'))
  assert.deepEqual(labelsZh, ['新增', '更新', '已导入', '冲突', '未完成'])
  const labelsEn = sampleItems.map(i => formatInboxStatus(i.status, 'en'))
  assert.deepEqual(labelsEn, ['New', 'Updated', 'Imported', 'Conflict', 'Incomplete'])

  const partialText = summarizeScanState(scan, 'zh-CN')
  assert.match(partialText, /部分|未推进|水位/)
  assert.ok(!partialText.includes('C:\\'))
  assert.match(summarizeScanState({...scan, state: 'CANCELLED', cancelled: true}, 'zh-CN'), /取消/)
  const problemText = formatInboxProblem({code: 'LIMIT', message: 'C:\\raw\\path token=secret'}, 'zh-CN')
  assert.ok(problemText.length > 5 && !problemText.includes('C:\\') && !problemText.includes('token='))
})

test('browser exchange-inbox client sends logical scope/mapping/itemIds and CSRF, never extra raw fields', async () => {
  const seen = []
  const fetchLike = async (url, init = {}) => {
    seen.push({url, init})
    if (url.endsWith('/session')) return new Response(JSON.stringify({session: {csrfToken: 'csrf-t02'}}), {status: 200})
    if (url.includes('/download')) {
      const b = JSON.parse(init.body)
      assert.deepEqual(b.itemIds, ['itm_a'])
      assert.equal(b.localPath, undefined)
      return new Response(JSON.stringify({schemaVersion: 1, state: 'STAGED', cancelled: false, replayed: false, items: [{stagingId: 'stg-1'}], count: 1}), {status: 200})
    }
    if (url.includes('/poll')) return new Response(JSON.stringify({enabled: true}), {status: 200})
    const b = JSON.parse(init.body)
    assert.equal(b.path, undefined)
    return new Response(JSON.stringify({scanId: 's1', items: []}), {status: 200})
  }
  const client = createExchangeInboxClient({fetchLike})
  const s = await client.scan({...scope, mappingId: 'm1', path: '/bad'})
  assert.equal(s.scanId, 's1')
  const d = await client.download({...scope, mappingId: 'm1', itemIds: ['itm_a'], requestId: 'r1', path: 'C:\\bad'})
  assert.equal(d.items[0].stagingId, 'stg-1')
  await client.poll({...scope, mappingId: 'm1', action: 'start'})
  const scanCall = seen.find(x => x.url.includes('/scan'))
  assert.equal(scanCall.init.headers['x-csrf-token'], 'csrf-t02')
  assert.equal(scanCall.init.credentials, 'same-origin')
})

test('ExchangeInbox renders five status buckets, selection checkboxes, default-off poll, disabled download until selected, bilingual and no path inputs', {timeout: 60000}, async () => {
  const initialScan = {
    schemaVersion: 1, scanId: 'scn1', mappingId: 'm1', scope, state: 'PARTIAL', complete: false, partial: true, cancelled: false,
    cursorAdvanced: false, watermark: 'wm-1', coverage: {status: 'partial', truncated: true, invisible: [], deleted: [], drafts: [], gaps: ['LISTING_TRUNCATED']},
    items: sampleItems, total: 5, nextCursor: null,
    counts: {new: 1, updated: 1, imported: 1, conflict: 1, partial: 1, unchanged: 0, limitExceeded: 0, totalSeen: 5},
  }
  const base = {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main', mappingId: 'm1', initialScan}
  const zh = await renderInbox({...base, lang: 'zh-CN'})
  assert.match(zh, /收件箱|外部变化/)
  for (const label of ['新增', '更新', '已导入', '冲突', '未完成']) assert.ok(zh.includes(label), 'missing label ' + label)
  assert.match(zh, /手动刷新/)
  assert.match(zh, /轮询/)
  assert.match(zh, /type="checkbox"/)
  assert.match(zh, /name="selectedItem"/)
  assert.ok(zh.includes('disabled=""'), 'download selected or action control honestly disabled without selection/mapping readiness')
  assert.ok(!zh.includes('name="path"') && !zh.includes('name="localPath"') && !zh.includes('name="command"'))
  assert.ok(!zh.includes('C:\\'))

  const en = await renderInbox({...base, lang: 'en'})
  for (const label of ['New', 'Updated', 'Imported', 'Conflict', 'Incomplete']) assert.ok(en.includes(label), 'missing en label ' + label)
  assert.match(en, /Refresh/)
  assert.match(en, /polling/i)
})
