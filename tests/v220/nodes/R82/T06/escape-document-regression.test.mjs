import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {existsSync, mkdirSync, readFileSync, mkdtempSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'

const here = new URL('.', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const root = join(here, '..', '..', '..', '..', '..')
const webDir = join(root, 'apps', 'tally-web')
const CHROME = process.env.CHROMIUM_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'

const PY_SCRIPT = `
import json, os, sys
from playwright.sync_api import sync_playwright, expect

url = sys.argv[1]
chrome = os.environ.get('CHROMIUM_PATH') or 'C:/Program Files/Google/Chrome/Application/chrome.exe'

out = {}
with sync_playwright() as api:
    b = api.chromium.launch(executable_path=chrome, headless=True) if os.path.isfile(chrome) else api.chromium.launch(headless=True)
    try:
        p = b.new_page(viewport={'width': 1280, 'height': 900})
        p.goto(url)
        expect(p.get_by_test_id('exchange-recover-btn')).to_be_visible(timeout=20000)
        expect(p.get_by_test_id('gemini-exchange-dialog')).to_be_visible()
        # Click recover -> recover button unmounts on success, sendState becomes WAITING_REPLY.
        p.get_by_test_id('exchange-recover-btn').click()
        expect(p.get_by_test_id('exchange-recover-btn')).to_have_count(0, timeout=10000)
        expect(p.get_by_test_id('exchange-send-state')).to_contain_text('WAITING_REPLY', timeout=10000)
        # Simulate exact post-unmount focus drop onto document.body (if browser did not already do so).
        p.evaluate("() => { if (document.activeElement !== document.body && document.activeElement && document.activeElement.blur) document.activeElement.blur() }")
        out['activeIsBodyBeforeEscape'] = p.evaluate("() => document.activeElement === document.body")

        # 1. Escape while focus is on document.body must close dialog and call onClose exactly once.
        p.keyboard.press('Escape')
        expect(p.get_by_test_id('gemini-exchange-dialog')).to_have_count(0, timeout=8000)
        out['closeCountAfterBodyEscape'] = int(p.locator('#close-count').inner_text())
        out['bodyEscapeDialogClosed'] = True

        # Pressing Escape again after close must NOT invoke onClose (listener cleaned on close).
        p.keyboard.press('Escape')
        out['closeCountAfterExtraEscapeWhileClosed'] = int(p.locator('#close-count').inner_text())

        # 2. Reopen, focus inside panel and press Escape -> closes and calls onClose ONCE more (no double onClose from both panel and document).
        p.locator('#reopen-btn').click()
        expect(p.get_by_test_id('gemini-exchange-dialog')).to_be_visible(timeout=8000)
        p.get_by_test_id('gemini-exchange-close').focus()
        out['activeInsidePanelBeforeSecondEscape'] = p.evaluate("() => document.querySelector('[data-testid=\\"gemini-exchange-panel\\"]').contains(document.activeElement)")
        p.keyboard.press('Escape')
        expect(p.get_by_test_id('gemini-exchange-dialog')).to_have_count(0, timeout=8000)
        out['closeCountAfterInnerEscape'] = int(p.locator('#close-count').inner_text())
        out['innerEscapeDialogClosed'] = True

        # 3. Reopen and verify Tab trap stays active forward and backward.
        p.locator('#reopen-btn').click()
        expect(p.get_by_test_id('gemini-exchange-dialog')).to_be_visible(timeout=8000)
        p.evaluate("""() => {
          const sel = 'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex="0"]';
          const panel = document.querySelector('[data-testid="gemini-exchange-panel"]');
          const nodes = Array.from(panel.querySelectorAll(sel)).filter(el => el.offsetParent !== null || el === document.activeElement);
          window.__nodesCount = nodes.length;
          if (nodes.length) nodes[nodes.length - 1].focus();
        }""")
        p.keyboard.press('Tab')
        out['tabForwardStaysInsidePanel'] = p.evaluate("() => document.querySelector('[data-testid=\\"gemini-exchange-panel\\"]').contains(document.activeElement)")
        p.evaluate("""() => {
          const sel = 'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex="0"]';
          const panel = document.querySelector('[data-testid="gemini-exchange-panel"]');
          const nodes = Array.from(panel.querySelectorAll(sel)).filter(el => el.offsetParent !== null || el === document.activeElement);
          if (nodes.length) nodes[0].focus();
        }""")
        p.keyboard.press('Shift+Tab')
        out['tabBackwardStaysInsidePanel'] = p.evaluate("() => document.querySelector('[data-testid=\\"gemini-exchange-panel\\"]').contains(document.activeElement)")

        p.keyboard.press('Escape')
        expect(p.get_by_test_id('gemini-exchange-dialog')).to_have_count(0, timeout=8000)
        out['closeCountAfterThirdEscape'] = int(p.locator('#close-count').inner_text())
        print('JSON_RESULT=' + json.dumps(out), flush=True)
    finally:
        b.close()
`

test('ExchangeWorkspace.tsx uses document-level Escape on open/cleanup, keeps Tab trap and never double-fires onClose', () => {
  const src = readFileSync(join(webDir, 'src/features/v220/continuity/ExchangeWorkspace.tsx'), 'utf8')
  assert.ok(/document\.addEventListener\('keydown'/.test(src) && /document\.removeEventListener\('keydown'/.test(src),
    'document-level keydown listener must be registered and removed in effect cleanup')
  const fnStart = src.indexOf('function onKeyDown(')
  assert.ok(fnStart > 0, 'panel onKeyDown handler exists')
  const fnSlice = src.slice(fnStart, fnStart + 600)
  assert.ok(!fnSlice.includes("e.key === 'Escape'"), 'panel onKeyDown must NOT also handle Escape (prevents double onClose with document listener)')
})

test('real Chrome component regression: after recover button unmounts with focus on body, Escape closes dialog once; Escape inside panel calls onClose once; listener cleaned after close; Tab trap intact', {timeout: 180000}, async t => {
  assert.ok(existsSync(CHROME), 'Chrome executable present at ' + CHROME)
  const work = mkdtempSync(join(tmpdir(), 't06-escape-reg-'))
  t.after(() => { /* temp bundle kept tiny; OS tmp */ })

  const req = createRequire(join(webDir, 'package.json'))
  const {buildSync} = req('esbuild')
  const compPath = join(webDir, 'src/features/v220/continuity/ExchangeWorkspace.tsx')
  const memPath = join(webDir, 'src/features/v220/continuity/exchange-workspace.ts')
  const entryPath = join(work, 'entry.tsx')
  const outPath = join(work, 'bundle.js')

  writeFileSync(entryPath, [
    "import React, {useState} from 'react'",
    "import {createRoot} from 'react-dom/client'",
    "import {ExchangeWorkspaceDialog} from " + JSON.stringify(compPath.replaceAll('\\', '/')),
    "import {saveWorkspaceMemory, scopeKeyOfWorkspace} from " + JSON.stringify(memPath.replaceAll('\\', '/')),
    "const scope = {projectId: 'p-esc', versionId: 'v-esc', repoId: 'r1', ref: 'task/feat-esc'}",
    "saveWorkspaceMemory(null, scopeKeyOfWorkspace(scope), {outboxState: 'UNKNOWN_REMOTE', operationId: 'op-esc', exportId: 'exp-esc', approvedDigest: 'a'.repeat(64), packageId: 'pkg-esc'})",
    "const stubClient = {listMappings: async () => [], recoverOutbox: async () => ({state: 'WAITING_REPLY', launchText: 'recover launch', ok: true})}",
    "let closeCount = 0",
    "function App() {",
    "  const [open, setOpen] = useState(true)",
    "  return React.createElement('div', null,",
    "    React.createElement('button', {id: 'reopen-btn', onClick: () => setOpen(true)}, 'reopen'),",
    "    React.createElement('span', {id: 'close-count'}, '0'),",
    "    React.createElement(ExchangeWorkspaceDialog, {open, onClose: () => { closeCount++; setOpen(false); document.getElementById('close-count').textContent = String(closeCount) }, scope, entryPoint: 'workbench', mode: 'outbox', lang: 'zh-CN', client: stubClient})",
    "  )",
    "}",
    "createRoot(document.getElementById('root')).render(React.createElement(App))",
    '',
  ].join('\n'), 'utf8')

  buildSync({
    entryPoints: [entryPath], outfile: outPath, bundle: true, format: 'iife', platform: 'browser',
    jsx: 'automatic', absWorkingDir: webDir, nodePaths: [join(webDir, 'node_modules')], logLevel: 'silent',
  })
  const bundleJs = readFileSync(outPath)
  const pyPath = join(work, 'check.py')
  writeFileSync(pyPath, PY_SCRIPT, 'utf8')

  const server = createServer((req, res) => {
    if (req.url === '/bundle.js') {
      res.writeHead(200, {'content-type': 'application/javascript; charset=utf-8'})
      res.end(bundleJs)
      return
    }
    res.writeHead(200, {'content-type': 'text/html; charset=utf-8'})
    res.end('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>')
  })
  server.listen(0, '127.0.0.1')
  await new Promise(r => server.once('listening', r))
  t.after(() => { try { server.closeAllConnections?.(); server.close() } catch {} })
  const url = 'http://127.0.0.1:' + server.address().port + '/'

  const result = await new Promise(resolve => {
    const child = spawn('python', ['-B', pyPath, url], {
      cwd: work, shell: false, windowsHide: true,
      env: {...process.env, CHROMIUM_PATH: CHROME, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1'},
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = '', err = ''
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8')
    child.stdout.on('data', d => { out += d.toString() })
    child.stderr.on('data', d => { err += d.toString() })
    const timer = setTimeout(() => { try { child.kill('SIGKILL') } catch {}; resolve({code: -1, out, err: err + '\nPY_TIMEOUT'}) }, 150000)
    child.on('close', code => { clearTimeout(timer); resolve({code, out, err}) })
  })

  assert.equal(result.code, 0, 'python playwright failed exit=' + result.code + '\n' + result.out.slice(-1500) + '\n' + result.err.slice(-2000))
  const line = result.out.split(/\r?\n/).filter(l => l.startsWith('JSON_RESULT=')).pop()
  assert.ok(line, 'missing JSON_RESULT line in python output: ' + result.out)
  const data = JSON.parse(line.slice('JSON_RESULT='.length))

  assert.equal(data.activeIsBodyBeforeEscape, true, 'focus really on document.body before body Escape')
  assert.equal(data.bodyEscapeDialogClosed, true)
  assert.equal(data.closeCountAfterBodyEscape, 1, 'body Escape calls onClose exactly once')
  assert.equal(data.closeCountAfterExtraEscapeWhileClosed, 1, 'after close, listener removed -> extra Escape does NOT call onClose')
  assert.equal(data.activeInsidePanelBeforeSecondEscape, true)
  assert.equal(data.innerEscapeDialogClosed, true)
  assert.equal(data.closeCountAfterInnerEscape, 2, 'Escape with focus inside panel calls onClose once more (total 2, not 3)')
  assert.equal(data.tabForwardStaysInsidePanel, true, 'Tab forward trap still keeps focus inside panel')
  assert.equal(data.tabBackwardStaysInsidePanel, true, 'Shift+Tab trap still keeps focus inside panel')
  assert.equal(data.closeCountAfterThirdEscape, 3)
  void pathToFileURL
})
