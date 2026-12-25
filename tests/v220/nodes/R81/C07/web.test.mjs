import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, mkdirSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, dirname} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {createRequire} from 'node:module'
import * as conv from '../../../../../apps/tally-web/src/features/v220/conversations/index.ts'

const webDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..', 'apps', 'tally-web')
const requireFromWeb = createRequire(join(webDir, 'package.json'))
const continuityClient = () => import('../../../../../apps/tally-web/src/features/v220/conversations/continuity.ts')

async function renderModule(t, entryRel, exportName, props) {
  const {buildSync} = requireFromWeb('esbuild')
  const cacheRoot = join(webDir, 'node_modules', '.cache')
  mkdirSync(cacheRoot, {recursive: true})
  const dir = mkdtempSync(join(cacheRoot, 'c07-ssr-'))
  t.after(() => { try { rmSync(dir, {recursive: true, force: true}) } catch {} })
  const outfile = join(dir, 'view.mjs')
  buildSync({
    entryPoints: [join(webDir, entryRel)], outfile, bundle: true, write: true,
    format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'silent',
    external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/server'],
  })
  const reactHref = pathToFileURL(requireFromWeb.resolve('react')).href
  const serverHref = pathToFileURL(requireFromWeb.resolve('react-dom/server')).href
  const [mod, react, server] = await Promise.all([
    import(pathToFileURL(outfile).href), import(reactHref), import(serverHref),
  ])
  const createElement = react.createElement ?? react.default.createElement
  const renderToStaticMarkup = server.renderToStaticMarkup ?? server.default.renderToStaticMarkup
  return renderToStaticMarkup(createElement(mod[exportName], props))
}

test('project command Enter sends while ordinary chat keeps R8 Ctrl/Cmd+Enter semantics and IME safety', () => {
  assert.equal(typeof conv.shouldSendProjectCommandKey, 'function')
  assert.equal(typeof conv.shouldSendChatKey, 'function')
  assert.equal(conv.shouldSendProjectCommandKey({key: 'Enter'}), true)
  assert.equal(conv.shouldSendProjectCommandKey({key: 'Enter', ctrlKey: true}), true)
  assert.equal(conv.shouldSendProjectCommandKey({key: 'Enter', metaKey: true}), true)
  assert.equal(conv.shouldSendProjectCommandKey({key: 'Enter', shiftKey: true}), false)
  assert.equal(conv.shouldSendProjectCommandKey({key: 'Enter', isComposing: true}), false)
  assert.equal(conv.shouldSendProjectCommandKey({key: 'Enter', repeat: true}), false)
  assert.equal(conv.shouldSendProjectCommandKey({key: 'a'}), false)

  assert.equal(conv.shouldSendChatKey({key: 'Enter'}), false)
  assert.equal(conv.shouldSendChatKey({key: 'Enter', ctrlKey: true}), true)
  assert.equal(conv.shouldSendChatKey({key: 'Enter', metaKey: true}), true)
  assert.equal(conv.shouldSendChatKey({key: 'Enter', ctrlKey: true, isComposing: true}), false)
})

test('project command draft key and scope helper keep command draft separate from normal chat draft', () => {
  const k1 = conv.projectCommandDraftKey('alice', 's1')
  const k2 = JSON.stringify(['alice', 's1'])
  assert.notEqual(k1, k2)
  assert.equal(conv.projectCommandDraftKey('alice', 's1'), k1)
  assert.notEqual(conv.projectCommandDraftKey('bob', 's1'), k1)

  const d = conv.normalizeProjectCommandDraft({text: '  keep ', pending: {requestId: 'r-1', payload: 'p'}, bad: 1})
  assert.equal(d.text, '  keep ')
  assert.equal(d.pending.requestId, 'r-1')
  assert.deepEqual(conv.normalizeProjectCommandDraft(null), {text: ''})

  const scope = conv.projectScopeForCommand({projectId: ' p1 ', versionId: '', repoId: 'r1'}, {versionId: ' v2 '})
  assert.deepEqual(scope, {projectId: 'p1', versionId: 'v2', repoId: 'r1'})
  assert.deepEqual(conv.projectScopeForCommand({projectId: '', versionId: ''}), {})
})

test('explicit router sends normal mode to append and project-command mode to next, never crossing channels', async () => {
  const c = await continuityClient()
  assert.equal(typeof c.routeComposerSubmit, 'function')
  const calls = {append: 0, next: 0}
  const append = async text => { calls.append++; return {channel: 'chat', text} }
  const runNext = async text => { calls.next++; return {channel: 'next', text} }

  const a = await c.routeComposerSubmit({mode: 'chat', text: '继续推进', append, runNext})
  assert.equal(a.channel, 'conversation')
  assert.equal(calls.append, 1)
  assert.equal(calls.next, 0)

  const b = await c.routeComposerSubmit({mode: 'project-command', text: '查看阻塞', append, runNext})
  assert.equal(b.channel, 'project-command')
  assert.equal(calls.append, 1)
  assert.equal(calls.next, 1)

  // Paste events never route to a submission at all.
  assert.equal(c.routeComposerSubmit({mode: 'project-command', text: '继续推进', append, runNext, via: 'paste'}), null)
  assert.equal(calls.next, 1)
  assert.equal(calls.append, 1)
})

test('HTTP project action ports post to continuity/next with CSRF and surface refusal codes for retry', async () => {
  const c = await continuityClient()
  const m = await import('../../../../../packages/tally-engineering-business/src/continuity/intent.ts')
  const calls = []
  const okBody = {
    schemaVersion: 1, kind: 'NEXT_RECOMMENDATION', status: 'ok', intent: 'continue_next', intentLabel: '继续推进',
    scope: {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main'}, revision: 1, requestedRevision: null, initialized: true,
    anchor: null, suggestions: [], next: [], cards: [], basis: [], gaps: [], href: '#/workbench?projectId=p1&versionId=v1',
    target: {kind: 'workbench', href: '#/workbench?projectId=p1&versionId=v1'}, prs: [], handoff: null, clarification: null,
    traceId: 't1', readOnly: true, dispatched: false, executed: false,
  }
  const fetchLike = async (url, init) => {
    calls.push({url: String(url), init})
    if (String(url).endsWith('/session')) return {status: 200, text: async () => JSON.stringify({session: {csrfToken: 'session-csrf'}})}
    return {status: 200, text: async () => JSON.stringify(okBody)}
  }
  const ports = c.createHttpProjectActionPorts({fetchLike})
  const res = await ports.next({scope: {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main'}, intent: {kind: 'continue_next'}})
  assert.equal(res.status, 'ok')
  assert.ok(m.parseProjectNextResult(res))
  const postCall = calls.find(x => x.url.endsWith('/continuity/next'))
  assert.ok(postCall, 'posted to /api/v1/continuity/next')
  assert.equal(postCall.init.method, 'POST')
  assert.equal(postCall.init.headers['x-csrf-token'], 'session-csrf')
  assert.equal(postCall.init.headers['content-type'], 'application/json')
  assert.equal(postCall.init.credentials, 'same-origin')

  const failFetch = async () => ({status: 401, text: async () => JSON.stringify({error: {code: 'SESSION_REQUIRED'}})})
  const anonPorts = c.createHttpProjectActionPorts({fetchLike: failFetch, csrfToken: 'x'})
  await assert.rejects(anonPorts.next({scope: {projectId: 'p1'}, intent: '继续推进'}), /SESSION_REQUIRED/)

  const csrfFailFetch = async () => ({status: 403, text: async () => JSON.stringify({error: {code: 'CSRF_REFUSED'}})})
  const csrfPorts = c.createHttpProjectActionPorts({fetchLike: csrfFailFetch, csrfToken: 'bad'})
  await assert.rejects(csrfPorts.next({scope: {projectId: 'p1'}, intent: '继续推进'}), /CSRF_REFUSED/)

  // Shell Http adapter unwraps {ok:true,value} and throws failure.code without rendering raw HTML.
  const shellWrites = []
  const http = {
    read: async () => ({ok: true, value: {session: {csrfToken: 'shell-csrf'}}}),
    write: async (path, body, csrf) => { shellWrites.push({path, body, csrf}); return {ok: true, value: okBody} },
  }
  const shellPorts = c.createHttpProjectActionPorts({http})
  const shellRes = await shellPorts.next({scope: {projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'main'}, intent: 'continue_next'})
  assert.equal(shellRes.status, 'ok')
  assert.equal(shellWrites[0].path, '/continuity/next')
  const deniedHttp = {...http, write: async () => ({ok: false, failure: {code: 'FORBIDDEN'}})}
  const deniedPorts = c.createHttpProjectActionPorts({http: deniedHttp, csrfToken: 'c'})
  await assert.rejects(deniedPorts.next({scope: {projectId: 'p1'}, intent: '继续推进'}), /FORBIDDEN/)
})

test('ConversationPage default keeps chat UI and explicit project mode renders separate bilingual composer', async t => {
  const thread = {
    id: 'session-1', subject: 'alice', projectId: 'p1', versionId: 'v1', phase: 'implementation', taskId: 'D2',
    updated: 1000, last: 0, checkpoint: 0, revision: 1, targetRevision: 1,
    messages: [], fields: [], rounds: [],
  }
  const basePorts = {append: async () => thread, finish: async () => thread}
  const zhDefault = await renderModule(t, 'src/features/v220/conversations/ConversationPage.tsx', 'ConversationPage', {initial: thread, ports: basePorts, lang: 'zh'})
  assert.match(zhDefault, /普通对话/)
  assert.match(zhDefault, /项目操作/)
  assert.match(zhDefault, /继续输入/)
  assert.equal(zhDefault.includes('项目操作指令'), false, 'command composer hidden in default chat mode')

  const zhCommand = await renderModule(t, 'src/features/v220/conversations/ConversationPage.tsx', 'ConversationPage', {
    initial: thread, ports: basePorts, lang: 'zh', initialComposerMode: 'project-command',
  })
  assert.match(zhCommand, /项目操作指令/)
  assert.equal(zhCommand.includes('aria-label="继续输入"'), false, 'normal chat textarea not mixed into command mode')
  for (const label of ['继续推进', '检查本地 Agent 成果', '查看阻塞', '生成交接', '查看最近 PR']) assert.ok(zhCommand.includes(label), 'missing ' + label)
  assert.match(zhCommand, /Enter 发送项目指令/)

  const enCommand = await renderModule(t, 'src/features/v220/conversations/ConversationPage.tsx', 'ConversationPage', {
    initial: thread, ports: basePorts, lang: 'en', initialComposerMode: 'project-command',
  })
  assert.match(enCommand, /Project operation command/)
  for (const label of ['Continue', 'Check local agent results', 'View blockers', 'Generate handoff', 'Recent PRs']) assert.ok(enCommand.includes(label), 'missing ' + label)
})
