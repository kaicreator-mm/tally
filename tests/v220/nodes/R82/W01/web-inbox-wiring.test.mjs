import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdirSync, rmSync, writeFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {scopeKeyOfWorkspace} from '../../../../../apps/tally-web/src/features/v220/continuity/exchange-workspace.ts'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..', '..', '..', '..')
const webDir = join(root, 'apps', 'tally-web')

async function renderDialog() {
  const require = createRequire(join(webDir, 'package.json'))
  const {buildSync} = require('esbuild')
  const React = require('react')
  const {renderToStaticMarkup} = require('react-dom/server')
  const cache = join(webDir, 'node_modules', '.cache', 'r82-w01-render')
  mkdirSync(cache, {recursive: true})
  const entry = join(cache, 'entry-' + Math.random().toString(36).slice(2) + '.tsx')
  const outfile = entry.replace(/\.tsx$/, '.mjs')
  writeFileSync(entry, `export {ExchangeWorkspaceDialog} from ${JSON.stringify(join(webDir, 'src/features/v220/continuity/ExchangeWorkspace.tsx'))}\n`)
  buildSync({entryPoints: [entry], outfile, bundle: true, format: 'esm', platform: 'node', jsx: 'automatic',
    external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/server'], logLevel: 'silent', absWorkingDir: webDir})
  process.on('exit', () => { try { rmSync(cache, {recursive: true, force: true}) } catch {} })
  const mod = await import(pathToFileURL(outfile).href + '?v=' + Math.random())
  const values = new Map()
  globalThis.sessionStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value) },
  }
  const scopeKey = scopeKeyOfWorkspace({projectId: 'p', versionId: 'v', repoId: 'r', ref: 'task/a'})
  values.set('t06-exchange-memory:' + scopeKey, JSON.stringify({stagedIds: ['s-text'], notes: ''}))
  const html = renderToStaticMarkup(React.createElement(mod.ExchangeWorkspaceDialog, {
    open: true, onClose: () => {}, scope: {projectId: 'p', versionId: 'v', repoId: 'r', ref: 'task/a'},
    entryPoint: 'workbench', mode: 'inbox', lang: 'zh-CN',
  }))
  delete globalThis.sessionStorage
  return html
}

test('W01 downloaded staging lists material with an explicit preview/takeover action, not merely an attachment count', async () => {
  const html = await renderDialog()
  assert.ok(html.includes('data-testid="exchange-staged-material"'), 'staged material row is missing')
  assert.ok(html.includes('data-testid="exchange-material-open"'), 'material preview action is not wired into the real dialog')
  assert.ok(html.includes('s-text'))
})
