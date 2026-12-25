import {createHash} from 'node:crypto'
import {callElement} from './elements.ts'
import type {ElementObserver} from './elements.ts'

// T01 read-only package completeness/integrity check over pulled Host bytes.
// Uses locked artifact.manifest, agent.handoff.package and artifact.exchange via explicit bindings;
// never executes material, never elevates trust above unverified and treats missing READY as PARTIAL.

export type PackageFileInput = {
  path: string
  kind?: string
  data?: string | Uint8Array
  bytes?: number
  sha256?: string
}

export type InspectPackageInput = {
  manifest: unknown
  files: readonly PackageFileInput[]
  ready?: unknown
  expectedManifestHash?: string
  onElementCall?: ElementObserver
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const sha256Hex = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

function normalizeReady(raw: unknown): string | Record<string, string> | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw === 'string') return raw
  if (!isObj(raw)) return null
  const out: Record<string, string> = {}
  if (typeof raw.packageId === 'string') out.packageId = raw.packageId
  if (typeof raw.manifestSha256 === 'string') out.manifestSha256 = raw.manifestSha256
  return out
}

export function inspectExchangePackage(input: InspectPackageInput) {
  const obs = input.onElementCall
  const elementFiles: Record<string, unknown>[] = input.files.map(f => {
    if (f.data !== undefined && typeof f.data === 'string') {
      return {path: f.path, ...(f.kind !== undefined ? {kind: f.kind} : {}), data: f.data}
    }
    const buf = f.data !== undefined ? Buffer.from(f.data) : null
    const bytes = buf ? buf.byteLength : f.bytes ?? 0
    const sha256 = buf ? sha256Hex(buf) : (f.sha256 ?? '').toLowerCase()
    return {path: f.path, ...(f.kind !== undefined ? {kind: f.kind} : {}), bytes, sha256}
  })

  const manifestInput: Record<string, unknown> = {
    operation: 'verify', manifest: input.manifest, files: elementFiles,
    ...(input.expectedManifestHash !== undefined ? {expectedManifestHash: input.expectedManifestHash} : {}),
  }
  const manifestReport = callElement('artifact.manifest', manifestInput, undefined, obs) as unknown as {
    verified: boolean, missing: unknown[], unexpected: unknown[], mismatch: Record<string, unknown>[], manifestSha256: string,
  }

  const ready = normalizeReady(input.ready)
  const inspectInput: Record<string, unknown> = {
    operation: 'inspect', manifest: input.manifest, files: elementFiles, ready,
    ...(input.expectedManifestHash !== undefined ? {expectedManifestHash: input.expectedManifestHash} : {}),
  }
  const inspected = callElement('agent.handoff.package', inspectInput, undefined, obs) as unknown as {
    verified: boolean, readyPresent: boolean, readyMatched: boolean | null, warnings: string[], manifestSha256: string,
    bindings: {scope: {projectId: string, versionId: string, repoId: string, ref: string} | null, direction: 'outbox' | 'inbox', peer: string, packageId: string},
  }

  const scope = inspected.bindings.scope ?? {projectId: 'p', versionId: 'v', repoId: 'r', ref: 'main'}
  const identity = {
    tenant: 'tally', principal: 'host-exchange', scope,
    mappingVersion: 't01-host-wiring', direction: inspected.bindings.direction,
    peer: inspected.bindings.peer || 'gemini', packageId: inspected.bindings.packageId || 'pkg-inspect',
  }
  const readyObj = isObj(ready) ? ready : null
  const event: Record<string, unknown> = {
    type: 'verified',
    report: {
      verified: Boolean(manifestReport.verified), missing: manifestReport.missing,
      unexpected: manifestReport.unexpected, mismatch: manifestReport.mismatch,
    },
    ready: {
      present: Boolean(inspected.readyPresent),
      ...(typeof readyObj?.manifestSha256 === 'string' ? {manifestSha256: readyObj.manifestSha256} : {}),
    },
    manifestSha256: inspected.manifestSha256,
  }
  const reduced = callElement('artifact.exchange', {state: 'STAGED', event, identity, attempt: 1}, undefined, obs) as unknown as {
    status: string, reason: string, retryable: boolean,
  }

  const readyMatched = inspected.readyMatched === true
  const complete = reduced.status === 'CHECKED' && inspected.verified === true && inspected.readyPresent === true && readyMatched
  const status = complete ? 'CHECKED' : (reduced.status === 'CHECKED' ? 'CONFLICT' : reduced.status)
  const reason = complete ? (reduced.reason || 'CHECKED_PREVIEW')
    : !inspected.readyPresent ? 'MISSING_READY_PARTIAL'
      : (reduced.status === 'CHECKED' ? 'READY_MISMATCH' : reduced.reason)

  return {
    verified: Boolean(inspected.verified),
    readyPresent: Boolean(inspected.readyPresent),
    readyMatched: inspected.readyMatched,
    complete,
    status,
    reason: String(reason ?? ''),
    retryable: complete ? false : Boolean(reduced.retryable),
    warnings: Array.isArray(inspected.warnings) ? inspected.warnings.map(String) : [],
    trust: 'unverified' as const,
  }
}
