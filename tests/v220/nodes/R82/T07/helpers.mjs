import assert from 'node:assert/strict'
import {readdirSync, statSync, existsSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

import {createNew, openKnown, sqlitePorts} from '../../../../../apps/tally-host/src/storage/index.ts'
import {registerRoutes, registerMigrations} from '../../../../../apps/tally-host/src/routes/index.ts'
import {serveWeb} from '../../../../../apps/tally-host/src/routes/http.ts'
import {createRcloneAdapter} from '../../../../../apps/tally-host/src/adapters/rclone/index.ts'
import {RcloneAdapterError} from '../../../../../apps/tally-host/src/adapters/rclone/index.ts'
import {freePort} from '../../../journeys/r81/lib/common.mjs'

export {
  makeTemp, openStore, sha256, sha40, fwd, countTable, makeFakeGithub,
  loginClient, createProjectWithVersion, bindProjectRepo, upsertRepoSlug,
  makeIsolatedRclone, SLUG,
} from '../T05/helpers.mjs'
import {makeIsolatedRclone, makeFakeGithub, upsertRepoSlug, loginClient, createProjectWithVersion, bindProjectRepo, sha256, SLUG} from '../T05/helpers.mjs'

export const T07_EVIDENCE_DIR = 'D:/xDev/_tmp/TALLY_V220_R82/tally/T07'

export function openRealStore(directory, mode = 'create') {
  const migrations = registerMigrations()
  const res = mode === 'create' ? createNew({directory, namespace: 'tally', migrations}) : openKnown({directory, namespace: 'tally', migrations})
  assert.equal(res.kind, 'opened', JSON.stringify(res))
  return res.store
}

export function reopenRealStore(directory) {
  const migrations = registerMigrations()
  const res = openKnown({directory, namespace: 'tally', migrations})
  assert.equal(res.kind, 'opened', JSON.stringify(res))
  return res.store
}

export function trackStore(store, tracker) {
  return new Proxy(store, {
    get(target, prop, receiver) {
      if (prop === 'transact') {
        return (rev, work) => {
          tracker.inTxDepth = (tracker.inTxDepth ?? 0) + 1
          try { return target.transact(rev, work) } finally { tracker.inTxDepth-- }
        }
      }
      const v = Reflect.get(target, prop, receiver)
      return typeof v === 'function' ? v.bind(target) : v
    },
  })
}

export function makeTracker() {
  return {inTxDepth: 0, txViolations: 0, runnerEvents: []}
}

export function wrapFaultAdapter(realAdapter, opts = {}) {
  const state = {
    calls: [],
    faults: opts.faults ?? [],
    afterPutCallbacks: opts.afterPutCallbacks ?? [],
    beforePullHooks: opts.beforePullHooks ?? [],
    runnerEvents: opts.runnerEvents ?? null,
  }
  const runWithFaults = async (method, input, fn) => {
    if (opts.runnerEvents) opts.runnerEvents.push({kind: 'adapter-call', method, relativePath: input.relativePath ?? ''})
    const rec = {method, input: structuredClone(input), ok: null, at: Date.now()}
    state.calls.push(rec)
    if (method === 'pull') for (const h of state.beforePullHooks) await h(input, state)
    for (const f of state.faults) {
      if (f.times <= 0 || f.method !== method) continue
      if (f.match && !f.match(input)) continue
      f.times--
      if (f.mode === 'after-real') {
        const realOut = await fn()
        rec.ok = true
        rec.fault = f.code ?? 'AFTER_REAL_FAULT'
        if (f.hook) await f.hook(input, realOut)
        throw f.errorFactory ? f.errorFactory() : new RcloneAdapterError(f.code ?? 'TIMEOUT')
      }
      if (f.hook) await f.hook(input)
      rec.ok = false
      rec.fault = f.code ?? 'BEFORE_FAULT'
      throw f.errorFactory ? f.errorFactory() : new RcloneAdapterError(f.code ?? 'TIMEOUT')
    }
    const out = await fn()
    rec.ok = true
    if (method === 'put') for (const cb of state.afterPutCallbacks) await cb(input, out)
    return out
  }
  return {
    adapter: {
      roots: realAdapter.roots,
      plan: (input, ...rest) => realAdapter.plan(input, ...rest),
      probe: (input, ...rest) => runWithFaults('probe', input, () => realAdapter.probe(input, ...rest)),
      list: (input, ...rest) => runWithFaults('list', input, () => realAdapter.list(input, ...rest)),
      pull: (input, ...rest) => runWithFaults('pull', input, () => realAdapter.pull(input, ...rest)),
      put: (input, ...rest) => runWithFaults('put', input, () => realAdapter.put(input, ...rest)),
      execute: (input, ...rest) => realAdapter.execute(input, ...rest),
      runRclone: (input, ...rest) => realAdapter.runRclone(input, ...rest),
    },
    state,
  }
}

export function listFilesRecursive(root) {
  if (!existsSync(root)) return []
  const out = []
  const walk = d => {
    for (const name of readdirSync(d)) {
      const full = join(d, name)
      const st = statSync(full)
      if (st.isDirectory()) walk(full)
      else if (st.isFile()) out.push(full)
    }
  }
  walk(root)
  return out.sort()
}

export function makeCtx(actor, origin, method = 'POST', path = '/api/v1/continuity/exchange/recovery-operation') {
  return {request: {method, path, origin}, actor, traceId: 'tr-' + randomUUID().slice(0, 10)}
}

export async function seedOutboxFixture(t, opts = {}) {
  const r = makeIsolatedRclone(t, 't07-iso-')
  const ref = opts.ref ?? 'main'
  const slug = opts.slug ?? SLUG
  const storeDir = join(r.work, 'store-db')
  const store = openRealStore(storeDir, 'create')
  upsertRepoSlug(store, 'r1', slug)
  const fakeGh = makeFakeGithub(slug)
  const port = await freePort()
  const origin = 'http://127.0.0.1:' + port
  const seedHost = registerRoutes(store, {origin, exchange: r.adapterOptions, githubTransport: fakeGh.transport})
  const server = serveWeb(seedHost)
  server.listen(port, '127.0.0.1')
  const {once} = await import('node:events')
  await once(server, 'listening')
  const owner = await loginClient(origin, 't07owner-' + randomUUID().slice(0, 6), true)
  const pa = await createProjectWithVersion(owner, 'T07 项目甲 ' + randomUUID().slice(0, 4))
  await bindProjectRepo(owner, pa.projectId, 'r1')
  const pb = await createProjectWithVersion(owner, 'T07 项目乙 ' + randomUUID().slice(0, 4))
  await bindProjectRepo(owner, pb.projectId, 'r1')
  upsertRepoSlug(store, 'r1', slug)

  async function bindFor(projectId, versionId, direction, remoteKey, rootKey) {
    const b = await owner.post('/api/v1/continuity/exchange/bind', {
      projectId, versionId, repoId: 'r1', ref, remoteKey, rootKey, direction, pollEnabled: false,
      requestId: 't07-bind-' + direction + '-' + randomUUID().slice(0, 6), revision: 0,
    })
    assert.equal(b.status, 200, b.raw)
    return b.body
  }
  const outboxMapping = await bindFor(pa.projectId, pa.versionId, 'outbox', 'drive_out', 'out-root')
  const inboxMapping = await bindFor(pa.projectId, pa.versionId, 'inbox', 'drive_in', 'in-root')
  await new Promise(res => { server.close(() => res()); server.closeAllConnections?.() })
  t.after(() => { try { store.close() } catch {} })

  const scopeA = {projectId: pa.projectId, versionId: pa.versionId, repoId: 'r1', ref}
  const scopeB = {projectId: pb.projectId, versionId: pb.versionId, repoId: 'r1', ref}
  return {
    r, storeDir, store, origin, owner, scopeA, scopeB,
    projA: pa, projB: pb, fakeGh, outboxMapping, inboxMapping, slug,
  }
}

export function scopeKeyFor(s) {
  return JSON.stringify([String(s.projectId), String(s.versionId), String(s.repoId), String(s.ref)])
}

export function makeObservedRunner(baseRunner, tracker, faultController) {
  return async (executable, argv, runOptions, context) => {
    const cmd = Array.isArray(argv) ? String(argv[0] ?? '') : ''
    tracker.runnerEvents.push({cmd, operation: context?.operation ?? '', relativePath: context?.relativePath ?? '', inTx: (tracker.inTxDepth ?? 0) > 0})
    if (tracker.inTxDepth > 0) tracker.txViolations++
    if (faultController && faultController.beforeCall) {
      const decision = await faultController.beforeCall({cmd, argv, context, runOptions})
      if (decision === 'skip-real-timeout') return {exitCode: null, timedOut: true, stdout: '', stderr: ''}
      if (decision === 'after-real-timeout') {
        const out = await baseRunner(executable, argv, runOptions, context)
        return {...out, exitCode: null, timedOut: true}
      }
    }
    return baseRunner(executable, argv, runOptions, context)
  }
}
