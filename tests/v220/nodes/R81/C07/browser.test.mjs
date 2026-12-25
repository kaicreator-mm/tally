import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {join, dirname} from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..', '..', '..', '..')

test('real Chromium: C07 project command entry, paste isolation, Enter send, draft, retry, clarification and C06 handoff', {timeout: 180000}, () => {
  const r = spawnSync('python', ['-E', '-B', join(here, 'browser.py')], {
    cwd: root, encoding: 'utf8', timeout: 170000, windowsHide: true, maxBuffer: 16 * 1024 * 1024,
  })
  assert.equal(r.error, undefined, r.error ? String(r.error.message ?? r.error) : '')
  assert.equal(r.status, 0, `browser.py exit=${r.status}\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`)
  assert.match(r.stdout, /C07 browser scenarios PASS/)
})
