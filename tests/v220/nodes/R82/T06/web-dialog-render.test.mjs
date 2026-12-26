import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdirSync, rmSync, writeFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {join as pathJoin, dirname} from 'node:path'
import {fileURLToPath} from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = pathJoin(here, '..', '..', '..', '..', '..')
const webDir = pathJoin(root, 'apps', 'tally-web')

async function loadBundleModule(entryRel, namedExports) {
  const require = createRequire(pathJoin(webDir, 'package.json'))
  const {buildSync} = require('esbuild')
  const React = require('react')
  const {renderToStaticMarkup} = require('react-dom/server')
  const cache = pathJoin(webDir, 'node_modules', '.cache', 't06-static-render')
  mkdirSync(cache, {recursive: true})
  const entry = pathJoin(cache, 'entry-' + Math.random().toString(36).slice(2) + '.tsx')
  const outfile = entry.replace(/\.tsx$/, '.mjs')
  const exportsList = namedExports.join(', ')
  writeFileSync(entry, `export {${exportsList}} from ${JSON.stringify(pathJoin(webDir, entryRel))}\n`)
  buildSync({
    entryPoints: [entry], outfile, bundle: true, format: 'esm', platform: 'node',
    jsx: 'automatic', external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/server'],
    logLevel: 'silent', absWorkingDir: webDir, nodePaths: [pathJoin(webDir, 'node_modules')],
  })
  process.on('exit', () => { try { rmSync(cache, {recursive: true, force: true}) } catch {} })
  const mod = await import(pathToFileURL(outfile).href + '?v=' + Math.random())
  return {mod, React, renderToStaticMarkup}
}

test('ExchangeWorkspaceDialog static render: closed renders nothing, open renders package/ref/next & no local paths, chat entry has three read-only buttons', async () => {
  const {mod, React, renderToStaticMarkup} = await loadBundleModule('src/features/v220/continuity/ExchangeWorkspace.tsx',
    ['ExchangeWorkspaceDialog', 'ExchangeWorkspacePanel', 'ExchangeChatEntry', 'ExchangeWorkspacePanelWithTask'])

  const closed = renderToStaticMarkup(React.createElement(mod.ExchangeWorkspaceDialog, {
    open: false, onClose: () => {}, scope: {projectId: 'p', versionId: 'v'}, entryPoint: 'chat', mode: 'reply', lang: 'zh-CN',
  }))
  assert.equal(closed, '')

  const open = renderToStaticMarkup(React.createElement(mod.ExchangeWorkspaceDialog, {
    open: true, onClose: () => {}, scope: {projectId: 'p', versionId: 'v', repoId: 'r1', ref: 'task/feat-x'},
    entryPoint: 'workbench', mode: 'outbox', lang: 'zh-CN',
  }))
  assert.match(open, /role="dialog"/)
  assert.match(open, /aria-modal="true"/)
  assert.ok(open.includes('data-testid="exchange-dialog-package-id"'))
  assert.ok(open.includes('data-testid="exchange-dialog-ref"'))
  assert.ok(open.includes('task/feat-x'))
  assert.ok(open.includes('data-testid="exchange-dialog-next-step"'))
  assert.ok(open.includes('data-testid="exchange-notes-input"'))
  assert.ok(open.includes('复制') && open.includes('下载'))
  assert.ok(!open.includes('name="localPath"'))

  const chat = renderToStaticMarkup(React.createElement(mod.ExchangeChatEntry, {
    scope: {projectId: 'p', versionId: 'v', ref: 'task/feat-x'}, lang: 'zh-CN',
  }))
  assert.ok(chat.includes('data-testid="chat-check-updates"'))
  assert.ok(chat.includes('data-testid="chat-prepare-handoff"'))
  assert.ok(chat.includes('data-testid="chat-check-reply"'))
  assert.ok(chat.includes('检查更新') && chat.includes('准备交接') && chat.includes('核对回报'))
})

test('Task and DAG node-level triggers render shared entry labels (交给 Gemini / 检查回交) within write-set components', async () => {
  const {mod, React, renderToStaticMarkup} = await loadBundleModule('src/features/v220/continuity/ExchangeWorkspace.tsx',
    ['ExchangeWorkspacePanel', 'ExchangeDagSection'])
  const taskHtml = renderToStaticMarkup(React.createElement(mod.ExchangeWorkspacePanel, {
    entryPoint: 'task', scope: {projectId: 'p', versionId: 'v', repoId: 'r1', ref: 'task/feat-x'}, lang: 'zh-CN',
  }))
  assert.ok(taskHtml.includes('data-testid="task-gemini-prepare"') && taskHtml.includes('data-testid="task-gemini-reply"'))
  assert.ok(taskHtml.includes('交给 Gemini') && taskHtml.includes('检查回交'))
  assert.ok(taskHtml.includes('task/feat-x'))

  const key = {projectId: 'p', versionId: 'v', phase: 'implementation', taskId: 'T01'}
  const dagHtml = renderToStaticMarkup(React.createElement(mod.ExchangeDagSection, {
    scope: {projectId: 'p', versionId: 'v', ref: 'task/feat-x'}, lang: 'zh-CN',
    stageProps: {
      graph: {projectId: 'p', versionId: 'v', phase: 'implementation', revision: 1, nodes: [{key, goal: '任务一', dependsOn: [], writeSet: [], criteria: [], expected: []}]},
      status: {}, gaps: [], reviewed: false,
      open: () => {}, chat: () => {}, review: () => {}, action: async () => {}, reload: async () => {},
    },
  }))
  assert.ok(dagHtml.includes('data-testid="dag-node-gemini-prepare"') && dagHtml.includes('data-testid="dag-node-gemini-reply"'))
  assert.ok(dagHtml.includes('dag-node-gemini-prepare'))
})
