// D02B pure-Node React hook-runner bundle (reuses D00 runner helpers; no browser needed for unit seams).
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createRequire} from 'node:module'

export {createRunner, walk, findAll, textOf, resolveResources, installBrowserEnv} from '../D00/d01-harness.mjs'

export async function buildD02BRunnerBundle(webDir) {
  const requireFromWeb = createRequire(join(webDir, 'package.json'))
  const {build} = requireFromWeb('esbuild')
  const cacheParent = join(webDir, 'node_modules', '.cache')
  mkdirSync(cacheParent, {recursive: true})
  const dir = mkdtempSync(join(cacheParent, 'r81-d02b-runner-'))
  process.on('exit', () => { try { rmSync(dir, {recursive: true, force: true}) } catch {} })

  const shimPath = join(dir, 'react-hook-shim.mjs')
  writeFileSync(shimPath, `
let active = null
export function __setActive(inst) { const prev = active; active = inst; return prev }
export function __getActive() { return active }
function assertActive() { if (!active) throw new Error('hook called outside mounted component render'); return active }
export function useState(initial) {
  const inst = assertActive(), i = inst.cursor++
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
  if (prev && deps && prev.deps && prev.deps.length === prev.deps.length && deps.every((d, k) => Object.is(d, prev.deps[k]))) return prev.value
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
export function useId() { const inst = assertActive(), i = inst.cursor++; return 'd02b-id-' + i }
export function useDebugValue() {}
export function useDeferredValue(v) { return v }
export function useTransition() { return [false, cb => cb()] }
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
  const entryPath = join(dir, 'entry.mjs')
  writeFileSync(entryPath, [
    `export * as reactShim from ${JSON.stringify(shimPath.replaceAll('\\', '/'))};`,
    `export {ContinuityPreview} from ${p('src/features/v220/continuity/Preview.tsx')};`,
    `export {ContinuityImport} from ${p('src/features/v220/continuity/Import.tsx')};`,
    `export {RequirementContext} from ${p('src/features/v220/continuity/RequirementContext.tsx')};`,
    `export {registerPages} from ${p('src/shell/registry.ts')};`,
    `export {createShell} from ${p('src/shell/controller.ts')};`,
    `export {parseLocation, formatLocation, createHashRoutePort} from ${p('src/shell/route-port.ts')};`,
  ].join('\n'), 'utf8')

  const outfile = join(dir, 'bundle.mjs')
  await build({
    entryPoints: [entryPath], outfile, bundle: true, write: true,
    format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'silent',
    loader: {'.css': 'empty'},
    external: ['react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom', 'react-dom/server'],
    plugins: [{
      name: 'd02b-react-hook-shim',
      setup(b) { b.onResolve({filter: /^react$/}, () => ({path: shimPath})) },
    }],
    nodePaths: [join(webDir, 'node_modules')],
    absWorkingDir: webDir,
  })
  return import(pathToFileURL(outfile).href)
}
