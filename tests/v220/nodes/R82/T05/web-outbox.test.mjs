import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdirSync, rmSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {join as pathJoin} from 'node:path'

import {
  formatOutboxSummary, formatSizeBytes, formatOutboxState, normalizeOutboxView,
  copyLaunchTextWithFallback, createOutboxClient,
} from '../../../../../apps/tally-web/src/features/v220/continuity/outbox.ts'

test('Web outbox pure helpers: summary shows goal/size/sensitive/replyPath, READY not peer acceptance, clipboard failure fallback', async () => {
  const s = formatOutboxSummary({
    goal: '修复导出失败项', sizeBytes: 1536, replyPath: 'AgentExchange/p/v/inbox/gemini/pkg-1-reply/',
    state: 'WAITING_REPLY', ready: true, readyVerified: true, launchText: '请从 Drive 打开…',
    sensitiveCheck: {checked: true, blocked: false, secretFindingCount: 0, pathFindingCount: 0, summary: '未检出阻断凭据'},
  }, 'zh-CN')
  assert.ok(s.goal.includes('修复导出失败项'))
  assert.ok(s.size.includes('KiB'))
  assert.ok(s.sensitive.includes('敏感'))
  assert.ok(s.replyPath.includes('inbox'))
  assert.ok(s.notice.includes('不代表'), 'READY notice never claims peer read or accepted')
  assert.equal(formatSizeBytes(0), '0 B')
  assert.equal(formatOutboxState('UNKNOWN_REMOTE', 'zh-CN'), formatOutboxState('UNKNOWN_REMOTE', 'zh-CN'))
  assert.match(formatOutboxState('UNKNOWN_REMOTE', 'zh-CN'), /未知|查证/)

  const norm = normalizeOutboxView({state: 'DRAFT', localPath: 'C:\\Users\\x\\a.txt', nested: {rootPath: '/home/a/x', launchText: 'ok'}})
  assert.ok(!JSON.stringify(norm).includes('C:\\Users') && !JSON.stringify(norm).includes('/home/a'))
  assert.equal(norm.nested.launchText, 'ok')

  const okCopy = await copyLaunchTextWithFallback('launch-1', async t => { assert.equal(t, 'launch-1') })
  assert.equal(okCopy.ok, true)
  assert.equal(okCopy.copied, true)

  const failCopy = await copyLaunchTextWithFallback('launch-2', async () => { throw new Error('NotAllowedError: permission denied details') })
  assert.equal(failCopy.ok, false)
  assert.equal(failCopy.copied, false)
  assert.equal(failCopy.code, 'CLIPBOARD_FAILED')
  assert.equal(failCopy.manualText, 'launch-2')
  assert.ok(failCopy.fallback.includes('download') || failCopy.fallback.includes('manual'))
  assert.ok(!JSON.stringify(failCopy).includes('permission denied details'), 'raw browser error text not surfaced')
})

test('Web outbox HTTP client: CSRF from session, strict field whitelists and sanitized error codes', async () => {
  const seen = []
  const fetchLike = async (url, init = {}) => {
    seen.push({url: String(url), method: init.method ?? 'GET', init})
    if (String(url).endsWith('/session')) return new Response(JSON.stringify({session: {csrfToken: 'csrf-t05'}}), {status: 200})
    if (String(url).includes('fail-me')) return new Response(JSON.stringify({error: {code: 'STALE', next: 'regenerate'}}), {status: 409})
    return new Response(JSON.stringify({ok: true, url}), {status: 200})
  }
  const client = createOutboxClient({fetchLike, baseUrl: '/api/v1'})
  await client.prepare({projectId: 'p', versionId: 'v', contextPreviewId: 'xctx-1', attachmentIds: ['stg1'], localPath: '/secret', path: 'C:\\x', actor: 'evil'})
  const prepCall = seen.find(s => s.url.endsWith('/continuity/exchange/prepare'))
  assert.ok(prepCall)
  assert.equal(prepCall.init.headers['x-csrf-token'], 'csrf-t05')
  const body = JSON.parse(prepCall.init.body)
  assert.equal(body.localPath, undefined)
  assert.equal(body.path, undefined)
  assert.equal(body.actor, undefined)
  assert.deepEqual(body.attachmentIds, ['stg1'])

  await client.send({projectId: 'p', versionId: 'v', exportId: 'exp-1', approvedDigest: 'a'.repeat(64), command: 'rm -rf'})
  const sendBody = JSON.parse(seen.find(s => s.url.endsWith('/continuity/exchange/send')).init.body)
  assert.equal(sendBody.command, undefined)

  await client.status({projectId: 'p', versionId: 'v', operationId: 'op-1', localPath: '/bad'})
  const stUrl = seen.find(s => s.url.includes('/continuity/exchange/status')).url
  assert.ok(stUrl.includes('operationId=op-1') && !stUrl.includes('localPath'))

  await client.download({projectId: 'p', versionId: 'v', operationId: 'op-1'})
  await client.recover({projectId: 'p', versionId: 'v', operationId: 'op-1', action: 'retry', path: '/bad'})
  await client.associateReply({projectId: 'p', versionId: 'v', requestId: 'r1', stagingId: 's1', localPath: '/bad'})
  await client.listReplies({projectId: 'p', versionId: 'v', operationId: 'op-1'})
  assert.ok(seen.some(s => s.url.includes('/continuity/exchange/package-download')))
  assert.ok(seen.some(s => s.url.includes('/continuity/exchange/recover')))
  assert.ok(seen.some(s => s.url.includes('/continuity/exchange/reply-associate')))
  assert.ok(seen.some(s => s.url.includes('/continuity/exchange/replies')))
})

async function renderOutbox(props) {
  const require = createRequire(pathJoin(process.cwd(), 'apps/tally-web/package.json'))
  const {buildSync} = require('esbuild')
  const React = require('react')
  const {renderToStaticMarkup} = require('react-dom/server')
  const webDir = pathJoin(process.cwd(), 'apps', 'tally-web')
  const cache = pathJoin(webDir, 'node_modules', '.cache', 't05-outbox-panel')
  const outfile = pathJoin(cache, 'panel-' + Math.random().toString(36).slice(2) + '.mjs')
  mkdirSync(cache, {recursive: true})
  process.on('exit', () => { try { rmSync(cache, {recursive: true, force: true}) } catch {} })
  buildSync({
    entryPoints: [pathJoin(webDir, 'src/features/v220/continuity/OutboxHandoff.tsx')], outfile, bundle: true, format: 'esm',
    platform: 'node', jsx: 'automatic', external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/server'], logLevel: 'silent',
  })
  const mod = await import(pathToFileURL(outfile).href)
  return renderToStaticMarkup(React.createElement(mod.OutboxHandoff, props))
}

test('OutboxHandoff React component renders goal/size/sensitive/reply/launch/copy/download/send and UNKNOWN_REMOTE verify hint', {timeout: 60000}, async () => {
  const base = {
    goal: '完成报告导出并核对失败项', sizeBytes: 2048, replyPath: 'AgentExchange/p/v/inbox/gemini/pkg-xyz-reply/',
    launchText: '请从 Drive 打开《报告 · pkg-xyz》并回交。', state: 'DRAFT', status: 'DRAFT',
    exportId: 'exp-1', operationId: 'op-1', approvedDigest: 'a'.repeat(64),
    sensitiveCheck: {checked: true, blocked: false, secretFindingCount: 0, summary: '敏感检查未检出阻断凭据'},
    attachmentManifest: {included: [{path: 'references/01-a.md'}], excluded: [], summary: {includedCount: 1}},
  }
  const html = await renderOutbox({lang: 'zh-CN', initialPreview: base, scope: {projectId: 'p', versionId: 'v'}})
  assert.ok(html.includes('完成报告导出并核对失败项'))
  assert.ok(html.includes('KiB'))
  assert.ok(html.includes('敏感字段'))
  assert.ok(html.includes('AgentExchange/p/v/inbox/gemini/pkg-xyz-reply/'))
  assert.ok(html.includes('复制'))
  assert.ok(html.includes('下载'))
  assert.ok(html.includes('确认') && html.includes('上传'))
  assert.ok(html.includes('不代表'), 'renders READY-not-accepted safety notice')
  assert.ok(!html.includes('name="localPath"') && !html.includes('name="path"'))

  const unknownHtml = await renderOutbox({lang: 'zh-CN', initialStatus: {operationId: 'op-1', state: 'UNKNOWN_REMOTE', status: 'UNKNOWN_REMOTE', goal: 'g', sizeBytes: 100, replyPath: 'r/'}})
  assert.ok(/查证/.test(unknownHtml), 'UNKNOWN_REMOTE renders inspect-first action label')
  assert.ok(!unknownHtml.includes('已发送并被读取'))
})
