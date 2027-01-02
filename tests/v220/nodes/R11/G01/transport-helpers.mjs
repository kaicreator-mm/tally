// Shared helpers for G01 transport/recovery/concurrency regressions (test-only).
import {execFileSync} from 'node:child_process'
import {existsSync,readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {makeRun} from '../D01/fixture.mjs'

export const ok = (reply, status = 200) => {
  if (status === undefined) return reply.body
  if (reply.status !== status) throw new Error(`expected ${status} got ${reply.status}: ${JSON.stringify(reply.body)}`)
  return reply.body
}
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
export async function until(fn, timeout = 30000, interval = 60) {
  const end = Date.now() + timeout
  let last
  while (Date.now() < end) {
    try {
      const value = await fn()
      if (value) return value
    } catch (error) { last = error }
    await sleep(interval)
  }
  throw last ?? Error('TIMEOUT')
}

export function fixedRun(w, overrides = {}, recipeDelta = {}) {
  return makeRun({
    key: {projectId: w.scope.projectId, versionId: w.scope.versionId, phase: 'implementation', taskId: 'r11-fixture'},
    sourceLock: 'ef'.repeat(32), planDigest: 'aa'.repeat(32), graphRevision: 1, ...overrides,
  }, recipeDelta)
}

export const SENTINEL = 'SECRETCORPUS9F3A'
// 52 distinct non-ASCII characters + 12 unique sentinel characters = 64-char alphabet (CPU fixture bound).
const UNICODE = [
  ...'甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥春夏秋冬东南西北天地人和福禄寿喜',
  ...'ကခဂဃငစဆဇဈဉညဋဌဍဎဏတထဒဓနပဖဗဘမယရလဝသဟဠအ',
]
export function corpusTexts() {
  const unicode = [...new Set([...UNICODE])].slice(0, 48)
  const fitText = SENTINEL + unicode.join('')
  const alphabet = [...new Set([...fitText])]
  if (fitText.length !== 64 || alphabet.length > 64) throw Error('bad corpus ' + fitText.length + '/' + alphabet.length)
  const stride = k => Array.from({length: 64}, (_, i) => alphabet[(i * k) % alphabet.length]).join('')
  return {alphabet, fitText, devText: stride(7), retText: stride(13)}
}
// Build a run bound to the actual project/version scope with a >32767-char base64url request.
export function largePlan(w, stepBudget = 8, count = 32) {
  const {fitText: fwd, devText, retText} = corpusTexts()
  const rows = (role, prefix, text) => Array.from({length: count}, (_, i) => ({
    id: `${prefix}-${i}`, group: `${prefix}-fam-${i}`, role, direction: 'zh-my', origin: 'local', source: text, target: text,
  }))
  const fit = rows('FIT', 'fit', fwd)
  const dev = rows('DEV_SELECTION', 'dev', devText)
  const retention = rows('RETENTION', 'ret', retText)
  const recipe = {rank: 2, recovery: true, samplingOrder: fit.map(row => row.id)}
  const run = fixedRun(w, {stepBudget, effectiveBatch: {samples: 1, tokens: 100000}}, recipe)
  return {run, recipe, fit, dev, retention}
}
export const fixedPlanBody = (run, recipe, fit, dev, retention = []) => ({
  kind: 'fixed-train', runSpec: run, recipe, fit, dev, retention, device: 'cpu-0',
})

export function sensitiveHits(lines, sentinel = SENTINEL) {
  const hits = []
  for (const line of lines) {
    if (!line) continue
    if (line.includes(sentinel)) hits.push(line.slice(0, 160))
    for (const token of line.match(/[A-Za-z0-9_-]{80,}/g) ?? []) {
      try {
        const decoded = Buffer.from(token, 'base64url').toString('utf8')
        if (decoded.includes(sentinel)) hits.push('base64url:' + decoded.slice(0, 160))
      } catch {}
    }
  }
  return hits
}
export function sampleCommandLines() {
  try {
    if (process.platform === 'win32') {
      const script = "$items = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'node|python' } | ForEach-Object { [pscustomobject]@{Pid=[int]$_.ProcessId; CommandLine=$_.CommandLine} }); $items | ConvertTo-Json -Compress -Depth 3"
      const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        encoding: 'utf8', timeout: 15000, windowsHide: true, maxBuffer: 16 * 1024 * 1024,
      })
      const parsed = JSON.parse(out.trim() || '[]')
      const list = Array.isArray(parsed) ? parsed : [parsed]
      return list.map(item => String(item.CommandLine ?? '')).filter(Boolean)
    }
    const lines = []
    for (const name of readdirSync('/proc')) {
      if (!/^[1-9][0-9]*$/.test(name)) continue
      try { lines.push(readFileSync(`/proc/${name}/cmdline`, 'utf8').replace(/\0/g, ' ').trim()) } catch {}
    }
    return lines.filter(Boolean)
  } catch { return [] }
}

export function workerPids(dataRoot) {
  const root = join(dataRoot, 'workers')
  if (!existsSync(root)) return []
  const pids = []
  for (const entry of readdirSync(root, {withFileTypes: true})) {
    if (!entry.isDirectory()) continue
    try {
      const identity = JSON.parse(readFileSync(join(root, entry.name, 'identity.json'), 'utf8'))
      if (Number.isSafeInteger(identity.pid) && identity.pid > 0) pids.push(identity.pid)
    } catch {}
  }
  return pids
}
export function terminateWorkers(dataRoot, timeoutMs = 3000) {
  const pids = workerPids(dataRoot)
  for (const pid of pids) {
    try { process.kill(pid, 'SIGKILL') } catch {}
  }
  const end = Date.now() + timeoutMs
  for (const pid of pids) {
    while (Date.now() < end) {
      try { process.kill(pid, 0) } catch { break }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25)
    }
  }
}
export function killWorkers(t, dataRoot) {
  t.after(() => terminateWorkers(dataRoot))
}
export function remainingRequestFiles(dataRoot) {
  const root = join(dataRoot, 'workers')
  if (!existsSync(root)) return []
  const found = []
  const walk = dir => {
    for (const entry of readdirSync(dir, {withFileTypes: true})) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (/\.request\.json$|\.tmp$/.test(entry.name)) found.push(path)
    }
  }
  walk(root)
  return found
}
