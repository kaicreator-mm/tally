import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'

// Explicit allowlisted bindings to the locked Domain Elements R4 snapshot. Never resolve modules
// from catalog strings, HTTP fields, npm installs or sibling repository paths.
// Snapshot .mjs files load lazily on first exchange use so legacy .ts-only controlled compositions
// and feature-disabled Hosts still boot and serve R8.1 routes without touching exchange files.

export const ELEMENT_IDS = [
  'storage.rclone', 'artifact.manifest', 'artifact.exchange', 'agent.handoff.package',
] as const
export type ExchangeElementId = typeof ELEMENT_IDS[number]

type R4RuntimeModule = typeof import('../../elements/r4/index.mjs')
type R4ContractsModule = typeof import('../../elements/r4/contracts.mjs')
type ElementFn = (input: Record<string, unknown>, host?: Record<string, unknown>) => unknown

const localRequire = createRequire(import.meta.url)
let runtimeCache: R4RuntimeModule | null = null
let contractsCache: R4ContractsModule | null = null

export function loadLockedR4(): R4RuntimeModule {
  if (!runtimeCache) runtimeCache = localRequire('../../elements/r4/index.mjs') as R4RuntimeModule
  return runtimeCache
}

function loadContracts(): R4ContractsModule {
  if (!contractsCache) contractsCache = localRequire('../../elements/r4/contracts.mjs') as R4ContractsModule
  return contractsCache
}

export const ELEMENT_BINDINGS: Readonly<Record<ExchangeElementId, ElementFn>> = Object.freeze({
  'storage.rclone': function rclone(input, host) { return loadLockedR4().rclone(input, host) },
  'artifact.manifest': function manifest(input) { return loadLockedR4().manifest(input) },
  'artifact.exchange': function exchange(input) { return loadLockedR4().exchange(input) },
  'agent.handoff.package': function handoffPackage(input) { return loadLockedR4().handoffPackage(input) },
})

export const ELEMENT_CONTRACTS: Readonly<Record<ExchangeElementId, {input: string, output: string}>> = Object.freeze({
  'storage.rclone': Object.freeze({input: 'rclone-request-v1', output: 'rclone-result-v1'}),
  'artifact.manifest': Object.freeze({input: 'manifest-request-v1', output: 'manifest-result-v1'}),
  'artifact.exchange': Object.freeze({input: 'exchange-request-v1', output: 'exchange-result-v1'}),
  'agent.handoff.package': Object.freeze({input: 'handoff-request-v1', output: 'handoff-result-v1'}),
})

export type ElementObservation = {
  id: ExchangeElementId
  inputContract: string
  outputContract: string
  ok: true
}
export type ElementObserver = (observation: ElementObservation) => void

const contractFailure = (code: 'INVALID_REQUEST' | 'PARTIAL'): Error => {
  const message = code === 'INVALID_REQUEST'
    ? 'Element input failed the locked contract schema'
    : 'Element output failed the locked contract schema'
  const next = code === 'INVALID_REQUEST'
    ? 'Fix the request fields to match the documented element input contract.'
    : 'Inspect the Host bindings and runner outcome; do not trust an unverified element result.'
  return Object.assign(new Error(message), {code, retryable: code === 'PARTIAL', next})
}

export function callElement(
  id: string,
  input: Record<string, unknown>,
  host?: Record<string, unknown>,
  onObservation?: ElementObserver,
): unknown {
  if (!Object.hasOwn(ELEMENT_CONTRACTS, id)) {
    throw Object.assign(new Error('UNKNOWN_ELEMENT: unknown exchange element ID'), {code: 'UNKNOWN_ELEMENT'})
  }
  const elementId = id as ExchangeElementId
  const contracts = ELEMENT_CONTRACTS[elementId]
  const assertContract = loadContracts().assertContract
  try {
    assertContract(contracts.input, input, 'input')
  } catch {
    throw contractFailure('INVALID_REQUEST')
  }
  // Explicit wrapper delegates directly to the locked R4 function; extra second arg is ignored by pure bindings.
  const output = ELEMENT_BINDINGS[elementId](input, host) as Record<string, unknown>
  try {
    assertContract(contracts.output, output, 'output')
  } catch {
    throw contractFailure('PARTIAL')
  }
  onObservation?.({id: elementId, inputContract: contracts.input, outputContract: contracts.output, ok: true})
  return output
}

export type R4Pin = {
  schema: string
  commit: string
  tree: string
  package: {name: string, version: string}
  evidence: {commit: string, tree: string, sourceLockSha256: string}
  files: {name: string, sha256: string, bytes: number, sourcePath: string}[]
}

// Verifies local snapshot bytes against pin.json and verbatim source-lock.json. Used by diagnostics/tests;
// never reaches outside the snapshot directory.
export function verifyLocalR4Snapshot(): {ok: true, commit: string, tree: string, version: string, checked: number} {
  const base = new URL('../../elements/r4/', import.meta.url)
  const pin = JSON.parse(readFileSync(new URL('pin.json', base), 'utf8')) as R4Pin
  const sourceLockRaw = readFileSync(new URL('source-lock.json', base))
  const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
  if (sha(sourceLockRaw) !== pin.evidence.sourceLockSha256) throw new Error('R4_SOURCE_LOCK_DRIFT')
  const sourceLock = JSON.parse(sourceLockRaw.toString('utf8'))
  const entries = new Map([...sourceLock.files, ...sourceLock.cliPackage.files].map((f: {path: string}) => [f.path, f]))
  for (const f of pin.files) {
    const bytes = readFileSync(new URL(f.name, base))
    const u = entries.get(f.sourcePath) as {sha256?: string} | undefined
    if (!u || sha(bytes) !== f.sha256 || f.sha256 !== u.sha256 || bytes.byteLength !== f.bytes) {
      throw new Error('R4_SNAPSHOT_DRIFT')
    }
  }
  return {ok: true, commit: pin.commit, tree: pin.tree, version: pin.package.version, checked: pin.files.length}
}
