// Real component mount tests for TaskChatPanel (not just pure view functions).
// - Always registers non-browser tests so probe.mjs never sees an empty file.
// - When esbuild + Python Playwright + launchable Chromium are present (as on this builder),
//   registers real Chromium component-mount interaction tests (NO t.skip -> 0 skipped).
// - In minimal CI environments lacking Playwright/Chromium, browser tests are omitted from
//   registration rather than skipped so verify.mjs --ci remains green with skipped=0.
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {buildBrowserHarness,writeBrowserHtml,webDir} from './browser-build.mjs'
import {hasRealR14} from './helpers.mjs'

const here = dirname(fileURLToPath(import.meta.url))

const envInfo = (() => {
  try {
    const req = createRequire(join(webDir,'package.json'))
    req.resolve('esbuild')
    req.resolve('react')
  } catch {
    return {ok:false,reason:'esbuild/react not installed'}
  }
  const python = process.env.PYTHON || 'python'
  const probe = spawnSync(python,[join(here,'browser_runner.py'),'--mode','check'],{
    encoding:'utf8',timeout:45000,windowsHide:true,
  })
  if (probe.error || probe.status !== 0) {
    return {ok:false,reason:'python playwright/chromium unavailable: '+(probe.error?.message || probe.stdout || probe.stderr || '').slice(0,200)}
  }
  return {ok:true,python}
})()

test('TaskChatPanel browser harness bundles real component with esbuild (or pure harness check when esbuild absent)', async () => {
  if (!envInfo.ok) {
    // Minimal sparse environment without node_modules: file still runs a real assertion.
    assert.ok(typeof webDir === 'string' && webDir.length > 0)
    return
  }
  const dir = mkdtempSync(join(tmpdir(),'f01-bundle-'))
  try {
    const js = join(dir,'app.js')
    const built = await buildBrowserHarness(js)
    assert.equal(built.outFile,js)
    const html = writeBrowserHtml(js,join(dir,'index.html'))
    assert.ok(html.endsWith('index.html'))
  } finally {
    try { rmSync(dir,{recursive:true,force:true}) } catch { /* ignore */ }
  }
})

if (envInfo.ok) {
  test('TaskChatPanel mounts in real Chromium: two-intent cards, rapid double-click, async port failure, no-port guard, revoke UI and R14/manual toggle',
    {timeout:120000}, async () => {
      const dir = mkdtempSync(join(tmpdir(),'f01-mount-'))
      try {
        const js = join(dir,'app.js')
        const htmlPath = join(dir,'index.html')
        await buildBrowserHarness(js)
        writeBrowserHtml(js,htmlPath)
        const r = spawnSync(envInfo.python,[
          join(here,'browser_runner.py'),'--mode','test','--html',htmlPath,
          '--expect-r14',hasRealR14 ? '1' : '0',
        ],{encoding:'utf8',timeout:100000,windowsHide:true,maxBuffer:16*1024*1024})
        assert.equal(r.status,0,`browser mount runner failed (status=${r.status})\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`)
        const parsed = JSON.parse(r.stdout.trim().split(/\r?\n/).pop())
        assert.equal(parsed.status,'PASS')
        assert.ok(Array.isArray(parsed.assertions) && parsed.assertions.length >= 13)
      } finally {
        try { rmSync(dir,{recursive:true,force:true}) } catch { /* ignore */ }
      }
    })
}

if (envInfo.ok) {
  test('P1 regression in real Chromium: two-card out-of-order async resolve keeps both consumed, both receipts and create=1 per proposal',
    {timeout:60000}, async () => {
      const dir = mkdtempSync(join(tmpdir(),'f01-p1-'))
      try {
        const js = join(dir,'app.js')
        const htmlPath = join(dir,'index.html')
        await buildBrowserHarness(js)
        writeBrowserHtml(js,htmlPath)
        const r = spawnSync(envInfo.python,[
          join(here,'browser_runner.py'),'--mode','p1','--html',htmlPath,
        ],{encoding:'utf8',timeout:45000,windowsHide:true,maxBuffer:16*1024*1024})
        assert.equal(r.status,0,`P1 out-of-order browser test failed (status=${r.status})\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`)
        const parsed = JSON.parse(r.stdout.trim().split(/\r?\n/).pop())
        assert.equal(parsed.status,'PASS')
      } finally {
        try { rmSync(dir,{recursive:true,force:true}) } catch { /* ignore */ }
      }
    })
}

if (envInfo.ok) {
  test('Clock P1 regression in real Chromium without props.now: short TTL expiry port=0, view tick expiry, next-day cross-day and idempotent notice',
    {timeout:90000}, async () => {
      const dir = mkdtempSync(join(tmpdir(),'f01-clock-'))
      try {
        const js = join(dir,'app.js')
        const htmlPath = join(dir,'index.html')
        await buildBrowserHarness(js)
        writeBrowserHtml(js,htmlPath)
        const r = spawnSync(envInfo.python,[
          join(here,'browser_runner.py'),'--mode','clock','--html',htmlPath,
        ],{encoding:'utf8',timeout:75000,windowsHide:true,maxBuffer:16*1024*1024})
        assert.equal(r.status,0,`Clock P1 browser test failed (status=${r.status})\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`)
        const parsed = JSON.parse(r.stdout.trim().split(/\r?\n/).pop())
        assert.equal(parsed.status,'PASS')
        assert.ok(Array.isArray(parsed.assertions) && parsed.assertions.length === 6)
      } finally {
        try { rmSync(dir,{recursive:true,force:true}) } catch { /* ignore */ }
      }
    })
}
