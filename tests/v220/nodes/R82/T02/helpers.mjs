import assert from 'node:assert/strict'
import {existsSync, mkdirSync, writeFileSync, lstatSync, readdirSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {createHash} from 'node:crypto'

export {
  makeTemp, openStore, launchHttpHost, loginClient, createProjectWithVersion,
  makeFakeRemoteRunner, resolveRealRcloneExe, sha256Hex,
} from '../T01/helpers.mjs'

export const T02_EVIDENCE_DIR = 'D:/xDev/_tmp/TALLY_V220_R82/tally/T02'
export const sha256 = b => createHash('sha256').update(b).digest('hex')

const DEFAULT_TIME = '2026-12-26T01:00:00Z'

// Deterministic remote simulator for lsjson (read-only metadata) and copyto pull into local staging.
// Never fabricates sha256 when noSha is set. Supports fault injection and mid-scan mutation/abort hooks.
export function makeInboxSim(baseRemote = 'drive:Inbox', options = {}) {
  const files = new Map()
  const dirs = new Set([baseRemote])
  const modTimes = new Map([[baseRemote, DEFAULT_TIME]])
  const lsjsonCalls = []
  const copytoCalls = []
  const versionCalls = []

  const full = rel => rel ? baseRemote + '/' + rel.replace(/^\/+/, '') : baseRemote
  const relOf = target => target === baseRemote ? '' : target.slice(baseRemote.length + 1)

  function addDir(rel, modTime = DEFAULT_TIME) {
    const d = full(rel)
    dirs.add(d)
    if (!modTimes.has(d) || modTime !== DEFAULT_TIME) modTimes.set(d, modTime)
    if (rel) {
      const parts = rel.split('/')
      let acc = ''
      for (let i = 0; i < parts.length - 1; i++) {
        acc = acc ? acc + '/' + parts[i] : parts[i]
        dirs.add(full(acc))
      }
    }
  }

  function addFile(rel, content, meta = {}) {
    const data = typeof content === 'string' || content instanceof Uint8Array ? Buffer.from(content) : Buffer.from(content)
    const parent = dirname(rel).replaceAll('\\', '/')
    addDir(parent === '.' ? '' : parent, meta.dirModTime ?? DEFAULT_TIME)
    const rec = {
      data,
      id: meta.id === undefined ? 'src-' + rel.replace(/[^A-Za-z0-9]/g, '-').slice(0, 30) : meta.id,
      modTime: meta.modTime ?? DEFAULT_TIME,
      noSha: meta.noSha === true,
    }
    files.set(full(rel), rec)
    if (meta.dirModTime) modTimes.set(full(parent === '.' ? '' : parent), meta.dirModTime)
    return rec
  }

  function entryJson(target, rel, isFile) {
    if (isFile) {
      const f = files.get(target)
      const out = {
        IsDir: false, Name: fName(rel), Path: fName(rel), Size: f.data.byteLength, ModTime: f.modTime,
        ...(f.noSha ? {} : {Hashes: {sha256: sha256(f.data)}}),
      }
      if (f.id !== null && f.id !== undefined) out.ID = f.id
      return out
    }
    return {IsDir: true, Name: isRootTarget(target) ? '' : fName(rel), Path: isRootTarget(target) ? '' : fName(rel), Size: 0, ModTime: modTimes.get(target) ?? DEFAULT_TIME, Hashes: {}}
  }
  const isRootTarget = t => t === baseRemote
  const fName = rel => rel.slice(rel.lastIndexOf('/') + 1)

  function listChildren(target) {
    const prefix = target.endsWith(':') ? target : target + '/'
    const map = new Map()
    for (const [k, f] of files) {
      if (!k.startsWith(prefix)) continue
      const rest = k.slice(prefix.length)
      const seg = rest.split('/')[0]
      if (!rest.includes('/')) map.set(seg, entryJson(k, rest, true))
      else if (!map.has(seg)) {
        const childTarget = prefix + seg
        const d = entryJson(childTarget, seg, false)
        map.set(seg, {...d, IsDir: true, Name: seg, Path: seg, Size: 0})
      }
    }
    for (const d of dirs) {
      if (d === target || !d.startsWith(prefix)) continue
      const seg = d.slice(prefix.length).split('/')[0]
      if (!seg || map.has(seg)) continue
      const childTarget = prefix + seg
      map.set(seg, {...entryJson(childTarget, seg, false), IsDir: true, Name: seg, Path: seg, Size: 0})
    }
    const arr = [...map.values()]
    const extra = options.extraRaw ? options.extraRaw(target) : undefined
    if (Array.isArray(extra)) arr.push(...extra)
    return arr
  }

  const runner = async (executable, argv, runOptions, context) => {
    assert.equal(runOptions.shell, false, 'shell must be false')
    if (argv[0] === 'version') {
      versionCalls.push(argv)
      return {exitCode: 0, stdout: 'rclone v1.75.1\n', stderr: ''}
    }
    if (argv[0] === 'lsjson') {
      const target = argv[argv.indexOf('--') + 1]
      const isStat = argv.includes('--stat')
      lsjsonCalls.push({target, isStat, rel: relOf(target)})
      const mode = options.failRule ? options.failRule(target, isStat) : null
      if (mode === 'network') return {exitCode: 5, stdout: '', stderr: 'dial tcp 192.0.2.1:443: connectex: connection refused'}
      if (mode === 'timeout') return {exitCode: null, timedOut: true, stdout: '', stderr: ''}
      if (mode === 'denied') return {exitCode: 1, stdout: '', stderr: 'permission denied token=secret' }
      if (isStat) {
        if (files.has(target)) return {exitCode: 0, stdout: JSON.stringify(entryJson(target, relOf(target), true)), stderr: ''}
        if (dirs.has(target) || target === baseRemote) return {exitCode: 0, stdout: JSON.stringify(entryJson(target, '', false)), stderr: ''}
        return {exitCode: 3, stdout: '', stderr: 'directory not found' }
      }
      const arr = listChildren(target)
      options.onEvent?.({type: 'lsjson', target, rel: relOf(target), entries: arr, context})
      return {exitCode: 0, stdout: JSON.stringify(arr), stderr: ''}
    }
    if (argv[0] === 'copyto') {
      const dash = argv.indexOf('--')
      const src = argv[dash + 1], dst = argv[dash + 2]
      copytoCalls.push({src, dst, rel: relOf(src)})
      options.onEvent?.({type: 'copyto', target: src, rel: relOf(src), dst, context})
      if (context.operation !== 'pull') return {exitCode: 1, stdout: '', stderr: 'unexpected non-pull copyto'}
      const f = files.get(src)
      if (!f) return {exitCode: 3, stdout: '', stderr: 'source not found'}
      if (existsSync(dst)) return {exitCode: 0, stdout: '', stderr: ''}
      mkdirSync(dirname(dst), {recursive: true})
      writeFileSync(dst, f.data)
      return {exitCode: 0, stdout: '', stderr: ''}
    }
    return {exitCode: 1, stdout: '', stderr: 'unexpected command' }
  }

  return {
    baseRemote, files, dirs, lsjsonCalls, copytoCalls, versionCalls, runner,
    addFile, addDir, remove: rel => files.delete(full(rel)),
    relOf, full,
    clearCalls() { lsjsonCalls.length = 0; copytoCalls.length = 0; versionCalls.length = 0 },
  }
}

export function countFilesDeep(dir) {
  if (!existsSync(dir)) return 0
  let n = 0
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = lstatSync(p)
    n += st.isDirectory() ? countFilesDeep(p) : 1
  }
  return n
}
