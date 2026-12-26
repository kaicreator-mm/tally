// R8.2 J09 staged Host child worker for REAL OS-process SIGKILL and cross-process Store openKnown reopen.
// Uses staged installation modules (registerMigrations, createNew/openKnown, registerRoutes, serveWeb)
// serving the staged OUT/web production bundle with isolated local rclone roots and real GitHub context
// (GH_TOKEN via child env only; stripped from rclone subprocess env by Host's default rclone runner).
//
// Why not scripts/v220/package/start.mjs for the SIGKILL child: start.mjs uses an exclusive `wx` writer.lock
// file and unlinks it only in graceful finish()/catch paths, so an OS SIGKILL leaves writer.lock behind
// and blocks start.mjs reopen (reported separately as a production observation). This worker tests the
// underlying fenced Store createNew/openKnown + sidecar evidence crash-reconciliation contract directly.

import {existsSync, readFileSync, unlinkSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'

function argOf(name) {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : null
}

async function main() {
  const out = argOf('--out')
  const location = argOf('--location')
  const port = Number(argOf('--port'))
  const mode = argOf('--mode')
  const rcloneCfgPath = argOf('--rclone-config')
  const faultFile = argOf('--fault-file')
  if (!out || !location || !port || !['init', 'open'].includes(mode) || !rcloneCfgPath) throw new Error('STAGED_CRASH_HOST_USAGE')

  const load = rel => import(pathToFileURL(join(out, ...rel.split('/'))).href)
  const [{createNew, openKnown}, {registerRoutes, registerMigrations}, {serveWeb}, {createDefaultRcloneRunner}] = await Promise.all([
    load('apps/tally-host/src/storage/index.ts'),
    load('apps/tally-host/src/routes/index.ts'),
    load('apps/tally-host/src/routes/http.ts'),
    load('apps/tally-host/src/adapters/rclone/index.ts'),
  ])

  const migrations = registerMigrations()
  const opened = mode === 'init'
    ? createNew({directory: location, namespace: 'tally', migrations})
    : openKnown({directory: location, namespace: 'tally', migrations})
  if (opened.kind !== 'opened') throw new Error('STORE_OPEN_REFUSED ' + JSON.stringify(opened))
  const store = opened.store
  const origin = 'http://127.0.0.1:' + port

  const cfg = JSON.parse(readFileSync(rcloneCfgPath, 'utf8'))
  const defaultRunner = createDefaultRcloneRunner({configPath: cfg.exchange.configPath, homeDir: cfg.exchange.homeDir, tempDir: cfg.exchange.tempDir})
  const runner = async (executable, argv, runOptions, context) => {
    if (faultFile && existsSync(faultFile)) {
      const spec = JSON.parse(readFileSync(faultFile, 'utf8'))
      const argsNorm = (argv || []).map(a => String(a).replaceAll('\\', '/'))
      const suffix = String(spec.suffix || '')
      if (spec.kind === 'kill-before-matching-argv' && (!spec.command || argsNorm[0] === spec.command) && argsNorm.some(a => a.endsWith(suffix))) {
        try { unlinkSync(faultFile) } catch {}
        process.kill(process.pid, 'SIGKILL')
        return new Promise(() => {})
      }
      if (spec.kind === 'kill-after-matching-argv' && (!spec.command || argsNorm[0] === spec.command) && argsNorm.some(a => a.endsWith(suffix))) {
        writeFileSync(faultFile + '.match.json', JSON.stringify({kind: spec.kind, suffix, argv: argsNorm, context: context && typeof context === 'object' ? {operation: context.operation ?? null, relativePath: context.relativePath ?? null} : null}), 'utf8')
        const real = await defaultRunner(executable, argv, runOptions, context)
        try { unlinkSync(faultFile) } catch {}
        process.kill(process.pid, 'SIGKILL')
        return real
      }
    }
    return defaultRunner(executable, argv, runOptions, context)
  }

  const exchange = {...cfg.exchange, runner}
  const host = registerRoutes(store, {origin, exchange})
  const server = serveWeb(host, join(out, 'web'))
  server.listen(port, '127.0.0.1')
  await new Promise(res => server.once('listening', res))

  let closing = null
  const close = () => {
    if (closing) return closing
    closing = (async () => {
      try { await new Promise(r => { server.close(() => r()); server.closeAllConnections?.() }) } catch {}
      try { store.close() } catch {}
      process.exit(0)
    })()
    return closing
  }
  process.once('SIGINT', () => { void close() })
  process.once('SIGTERM', () => { void close() })
  if (!process.stdin.isTTY) { process.stdin.on('end', close); process.stdin.resume() }
  process.stdout.write(JSON.stringify({ok: true, origin, storeRevision: store.snapshot().revision, mode, pid: process.pid, servedWebDir: 'staged-out-web'}) + '\n')
}

main().catch(e => {
  process.stderr.write('STAGED_CRASH_HOST_FATAL ' + String(e?.stack || e?.message || e).slice(0, 2000) + '\n')
  process.exit(2)
})
