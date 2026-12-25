// D01 D00 pure-Node/SSR-style component + shell harness.
// Bundles real TSX modules once with esbuild (react mapped to a synchronous hook shim; JSX runtime real).
// No browser, no network, no fake deep links required by tests: tests drive real handlers and emitted hashes.
import assert from 'node:assert/strict'
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
import {createRequire} from 'node:module'

export async function buildD01Bundle(webDir) {
  const requireFromWeb = createRequire(join(webDir, 'package.json'))
  const {build} = requireFromWeb('esbuild')
  const cacheParent = join(webDir, 'node_modules', '.cache')
  mkdirSync(cacheParent, {recursive: true})
  const dir = mkdtempSync(join(cacheParent, 'r81-d00-d01-'))
  process.on('exit', () => { try { rmSync(dir, {recursive: true, force: true}) } catch {} })

  const shimPath = join(dir, 'react-hook-shim.mjs')
  writeFileSync(shimPath, `
let active = null
export function __setActive(inst) { const prev = active; active = inst; return prev }
export function __getActive() { return active }
function assertActive() { if (!active) throw new Error('hook called outside mounted component render'); return active }

export function useState(initial) {
  const inst = assertActive()
  const i = inst.cursor++
  if (!(i in inst.slots)) inst.slots[i] = {value: typeof initial === 'function' ? initial() : initial}
  const set = next => {
    const cur = inst.slots[i].value
    const val = typeof next === 'function' ? next(cur) : next
    if (!Object.is(val, cur)) { inst.slots[i].value = val; inst.dirty = true }
  }
  return [inst.slots[i].value, set]
}
export function useRef(initial) {
  const inst = assertActive(), i = inst.cursor++
  if (!(i in inst.slots)) inst.slots[i] = {current: initial}
  return inst.slots[i]
}
export function useMemo(fn, deps) {
  const inst = assertActive(), i = inst.cursor++
  const prev = inst.slots[i]
  if (prev && deps && prev.deps && deps.length === prev.deps.length && deps.every((d, k) => Object.is(d, prev.deps[k]))) return prev.value
  const value = fn()
  inst.slots[i] = {value, deps}
  return value
}
export function useCallback(fn, deps) { return useMemo(() => fn, deps) }
export function useEffect(fn, deps) {
  const inst = assertActive(), i = inst.cursor++
  const prev = inst.slots[i]
  const changed = !prev || !deps || !prev.deps || deps.length !== prev.deps.length || deps.some((d, k) => !Object.is(d, prev.deps[k]))
  inst.slots[i] = {deps}
  if (changed) inst.pendingEffects.push([i, fn])
}
export const useLayoutEffect = useEffect
export const useInsertionEffect = useEffect
export function useId() { const inst = assertActive(), i = inst.cursor++; return 'd01-id-' + i }
export function useDebugValue() {}
export function useDeferredValue(v) { useState(v); return v }
export function useTransition() { useState(false); return [false, cb => cb()] }
export function useReducer(reducer, initial, init) {
  const [s, set] = useState(() => (init ? init(initial) : initial))
  return [s, action => set(prev => reducer(prev, action))]
}
export function useContext(ctx) { return ctx && ('_currentValue' in ctx ? ctx._currentValue : undefined) }
export function useSyncExternalStore(subscribe, getSnapshot) { useEffect(() => subscribe(() => {}), [subscribe]); return getSnapshot() }
export function createContext(defaultValue) { return {_currentValue: defaultValue} }
export function isValidElement(el) { return !!el && typeof el === 'object' && !!el.$$typeof }
export function cloneElement(el, props, ...children) {
  return createElement(el.type, {...el.props, ...(props ?? {})}, ...(children.length ? children : [el.props?.children]))
}
export function memo(c) { return c }
export function forwardRef(fn) { return props => fn(props, props?.ref ?? null) }
export const Suspense = Symbol.for('react.suspense')
export const StrictMode = Symbol.for('react.strict_mode')
export function createElement(type, props, ...children) {
  const p = {...(props ?? {})}
  if (children.length === 1) p.children = children[0]
  else if (children.length > 1) p.children = children
  const key = p.key === undefined ? null : String(p.key)
  delete p.key
  return {$$typeof: Symbol.for('react.element'), type, key, props: p}
}
export const Fragment = Symbol.for('react.fragment')
export default {useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback, createElement, Fragment}
`, 'utf8')

  const p = rel => JSON.stringify(join(webDir, rel).replaceAll('\\', '/'))
  const intentAbs = join(webDir, '..', '..', 'packages', 'tally-engineering-business', 'src', 'continuity', 'intent.ts').replaceAll('\\', '/')
  const entryPath = join(dir, 'entry.mjs')
  writeFileSync(entryPath, `
export * as reactShim from ${JSON.stringify(shimPath.replaceAll('\\', '/'))}
export {ContinuityImport} from ${p('src/features/v220/continuity/Import.tsx')}
export {ContinuityResume} from ${p('src/features/v220/continuity/Resume.tsx')}
export {Workbench} from ${p('src/features/v220/workbench/Workbench.tsx')}
export {ProjectList} from ${p('src/features/v220/projects/index.tsx')}
export {ProjectActions} from ${p('src/features/v220/continuity/Actions.tsx')}
export {registerPages} from ${p('src/shell/registry.ts')}
export {AppShell} from ${p('src/shell/views/AppShell.tsx')}
export {createShell} from ${p('src/shell/controller.ts')}
export {createHashRoutePort, formatLocation, parseLocation, PAGES, NAVIGATION, sameRoute} from ${p('src/shell/route-port.ts')}
export {
  initialImportState, selectImportProject, selectImportVersion, updateImportSelection,
  previewImport, confirmImport, cancelImport, validateImportSelection,
} from ${p('src/features/v220/projects/import.ts')}
export {createContinuityClient, parseContinuityHashScope} from ${p('src/features/v220/continuity/client.ts')}
export {taskHref} from ${p('src/features/v220/workbench/index.ts')}
export {projectScopeForCommand} from ${p('src/features/v220/conversations/index.ts')}
export {buildProjectNextRequest} from ${JSON.stringify(intentAbs)}
`, 'utf8')

  const outfile = join(dir, 'bundle.mjs')
  await build({
    entryPoints: [entryPath], outfile, bundle: true, write: true,
    format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'silent',
    loader: {'.css': 'empty'},
    external: ['react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom', 'react-dom/server'],
    plugins: [{
      name: 'd01-react-hook-shim',
      setup(b) {
        b.onResolve({filter: /^react$/}, () => ({path: shimPath}))
      },
    }],
    nodePaths: [join(webDir, 'node_modules')],
    absWorkingDir: webDir,
  })
  return {dir, importBundle: () => import(pathToFileURL(outfile).href)}
}

// Single-component hook instance runner (child custom components stay as element nodes unless explicitly mounted).
export function createRunner(reactShim) {
  function mount(Component, props) {
    const inst = {slots: [], cursor: 0, pendingEffects: [], cleanups: new Map(), dirty: false}
    let currentProps = props
    let tree
    const runRender = () => {
      inst.cursor = 0
      inst.pendingEffects = []
      const prev = reactShim.__setActive(inst)
      try { tree = Component(currentProps) } finally { reactShim.__setActive(prev) }
    }
    const flush = () => {
      const q = inst.pendingEffects
      inst.pendingEffects = []
      for (const [i, cb] of q) {
        const prevC = inst.cleanups.get(i)
        if (prevC) { try { prevC() } catch {} }
        const c = cb()
        if (typeof c === 'function') inst.cleanups.set(i, c)
      }
    }
    const syncLoop = () => {
      let guard = 0
      do {
        inst.dirty = false
        runRender()
        flush()
        if (++guard > 60) throw new Error('sync render loop did not converge for ' + (Component.name || 'component'))
      } while (inst.dirty)
    }
    syncLoop()

    const tick = async (ms = 5) => {
      await new Promise(r => setTimeout(r, ms))
      syncLoop()
    }
    const settle = async () => {
      for (let i = 0; i < 30; i++) {
        syncLoop()
        await tick(5)
        inst.dirty = false
        await new Promise(r => setTimeout(r, 5))
        if (!inst.dirty) { syncLoop(); return tree }
      }
      syncLoop()
      return tree
    }
    return {
      get tree() { return tree },
      inst,
      props: () => currentProps,
      setProps(next) { currentProps = next },
      sync: () => { syncLoop(); return tree },
      tick,
      settle,
      async waitFor(pred, timeoutMs = 3000, label = 'condition') {
        const deadline = Date.now() + timeoutMs
        for (;;) {
          syncLoop()
          if (pred(tree)) return tree
          if (Date.now() > deadline) throw new Error('timeout waiting for ' + label)
          await tick(10)
        }
      },
      unmount() {
        for (const c of inst.cleanups.values()) { try { c() } catch {} }
        inst.cleanups.clear()
      },
    }
  }
  return {mount}
}

// Resolve only registry <Resource> nodes by mounting Resource itself; leave child business components as elements.
export async function resolveResources(reactShim, runner, node) {
  if (node === null || node === undefined || typeof node !== 'object') return node
  if (Array.isArray(node)) {
    const out = []
    for (const item of node) {
      const r = await resolveResources(reactShim, runner, item)
      if (Array.isArray(r)) out.push(...r)
      else if (r !== null && r !== undefined && r !== false) out.push(r)
    }
    return out
  }
  if (typeof node.type === 'function' && node.type.name === 'Resource' && typeof node.props?.load === 'function') {
    const r = runner.mount(node.type, node.props)
    await r.settle()
    r.unmount()
    return resolveResources(reactShim, runner, r.tree)
  }
  if (node.props && 'children' in node.props) {
    const children = await resolveResources(reactShim, runner, node.props.children)
    return {...node, props: {...node.props, children}}
  }
  return node
}

export function walk(node, visit) {
  if (node === null || node === undefined || typeof node !== 'object') return
  visit(node)
  if (Array.isArray(node)) { for (const c of node) walk(c, visit); return }
  const ch = node.props?.children
  if (ch !== undefined) walk(ch, visit)
}

export function findAll(node, pred) {
  const out = []
  walk(node, el => { if (pred(el)) out.push(el) })
  return out
}

export function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node === 'object') return textOf(node.props?.children)
  return ''
}

// Minimal browser-like hash + DOM globals for real createShell / createHashRoutePort / registerPages.
export function installBrowserEnv(initialHash) {
  const winListeners = new Map()
  const doc = {
    documentElement: {lang: '', style: {}, dataset: {}},
    getElementById: () => null,
  }
  const storage = new Map()
  const localStorage = {getItem: k => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => { storage.set(k, String(v)) }, removeItem: k => { storage.delete(k) }}
  let hash = initialHash
  let scheduled = false
  const hashHistory = [hash]

  const dispatchHashChange = () => {
    const list = [...(winListeners.get('hashchange') ?? [])]
    for (const fn of list) { try { fn({type: 'hashchange'}) } catch {} }
  }
  const locationObj = {
    get hash() { return hash },
    set hash(v) {
      const next = String(v)
      if (next === hash) return
      hash = next.startsWith('#') || next === '' ? next : '#' + next
      hashHistory.push(hash)
      if (!scheduled) {
        scheduled = true
        setTimeout(() => { scheduled = false; dispatchHashChange() }, 0)
      }
    },
    reload() {},
    get href() { return 'http://127.0.0.1:4317/' + hash },
  }
  const win = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set())
      winListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) { winListeners.get(type)?.delete(fn) },
    localStorage,
    document: doc,
    location: locationObj,
  }
  const prev = {
    location: globalThis.location, window: globalThis.window,
    document: globalThis.document, history: globalThis.history,
  }
  globalThis.location = locationObj
  globalThis.window = win
  globalThis.document = doc
  globalThis.history = {state: null, back() {}, pushState() {}, replaceState() {}}

  // HashSource consumed by real createHashRoutePort: shares location.hash and window hashchange listeners.
  const hashSource = {
    getHash: () => locationObj.hash,
    setHash: h => { locationObj.hash = h },
    addEventListener: (type, fn) => win.addEventListener(type, fn),
    removeEventListener: (type, fn) => win.removeEventListener(type, fn),
  }
  return {
    location: locationObj, hashSource, hashHistory, window: win,
    async flushHash() { for (let i = 0; i < 6; i++) await new Promise(r => setTimeout(r, 5)) },
    restore() {
      if (prev.location === undefined) delete globalThis.location; else globalThis.location = prev.location
      if (prev.window === undefined) delete globalThis.window; else globalThis.window = prev.window
      if (prev.document === undefined) delete globalThis.document; else globalThis.document = prev.document
      if (prev.history === undefined) delete globalThis.history; else globalThis.history = prev.history
    },
  }
}

export {assert}
