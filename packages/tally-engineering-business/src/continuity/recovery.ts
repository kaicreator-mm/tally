// R8.2 T07 pure concurrency/recovery/revoke decision rules. Browser-safe, zero Node imports.

export const T07_FAULT_POINTS = Object.freeze([
  'after-intent-before-lease',
  'after-lease-before-upload',
  'during-upload-before-write',
  'during-upload-after-write',
  'between-upload-and-readback',
  'after-readback-before-ready',
  'after-ready-before-ready-readback',
  'after-apply-commit-before-response',
  'during-poll-scan-before-watermark',
  'during-download-before-batch-commit',
])

export type DedupeKeyInput = {
  tenant?: string
  subject: string
  projectId: string
  versionId: string
  repoId: string
  ref: string
  mappingVersion: string | number
  direction: 'outbox' | 'inbox'
  peer: string
  packageId: string
  manifestSha256?: string | null
}

// WIRE section 32: tenant/subject, full scope, mapping version, direction, peer, packageId + manifestSha256.
export function buildDedupeKey(input: DedupeKeyInput): string {
  return JSON.stringify([
    String(input.tenant ?? 'tally'),
    String(input.subject),
    String(input.projectId),
    String(input.versionId),
    String(input.repoId),
    String(input.ref),
    String(input.mappingVersion),
    String(input.direction),
    String(input.peer),
    String(input.packageId),
    input.manifestSha256 !== undefined && input.manifestSha256 !== null ? String(input.manifestSha256).toLowerCase() : null,
  ])
}

export function buildEffectDedupeKey(dedupeKey: string, effectType: string, attempt: number): string {
  return `${dedupeKey}::effect=${effectType}::attempt=${Math.max(0, Math.floor(attempt))}`
}

export type ResumeDecision = {
  action: 'readback-first' | 'start-draft' | 'none' | 'replay-ready'
  needsRemoteInspectFirst: boolean
  reason: string
}

export function decideResumeAction(input: {status: string, pending?: string | null}): ResumeDecision {
  const s = String(input.status ?? '')
  const p = input.pending ?? null
  if (s === 'CANCELLED' || s === 'REVOKED' || s === 'CONFLICT' || s === 'REJECTED') {
    return {action: 'none', needsRemoteInspectFirst: false, reason: 'TERMINAL_STATE_' + s}
  }
  if (s === 'READY' || s === 'WAITING_REPLY') {
    if (p !== null) return {action: 'readback-first', needsRemoteInspectFirst: true, reason: 'READY_PENDING_EFFECT_' + p}
    return {action: 'replay-ready', needsRemoteInspectFirst: false, reason: 'ALREADY_READY_OR_WAITING'}
  }
  if (s === 'DRAFT') return {action: 'start-draft', needsRemoteInspectFirst: false, reason: 'DRAFT_NOT_STARTED'}
  return {action: 'readback-first', needsRemoteInspectFirst: true, reason: 'IN_FLIGHT_OR_RECOVERABLE_INSPECT_FIRST:' + s}
}

export type RevokeDecision = {
  allowed: boolean
  targetState: 'REVOKED' | 'CANCELLED' | 'UNCHANGED'
  code: string
  reason: string
  remoteCleanupRequired: false
}

export function decideRevokeUnsent(input: {localState: string, remoteFileCount: number, remoteReadyPresent: boolean}): RevokeDecision {
  const st = String(input.localState ?? '')
  const remoteHasContent = Number(input.remoteFileCount) > 0 || input.remoteReadyPresent === true
  if (st === 'CANCELLED') return {allowed: true, targetState: 'CANCELLED', code: 'ALREADY_CANCELLED', reason: 'Already cancelled locally; remote untouched.', remoteCleanupRequired: false}
  if (st === 'REVOKED') return {allowed: true, targetState: 'REVOKED', code: 'ALREADY_REVOKED', reason: 'Already revoked unsent.', remoteCleanupRequired: false}
  if (remoteHasContent) {
    return {
      allowed: false, targetState: 'UNCHANGED', code: 'REMOTE_ALREADY_WRITTEN_CANNOT_REVOKE_UNSENT',
      reason: 'Remote already holds files for this package; cannot claim unsent and remote files are never deleted by revoke.',
      remoteCleanupRequired: false,
    }
  }
  return {allowed: true, targetState: 'REVOKED', code: 'REVOKED_UNSENT', reason: 'Verified unsent; operation marked REVOKED locally and remote untouched.', remoteCleanupRequired: false}
}

export function evaluateFencingWrite(input: {expectedEpoch: number, currentEpoch: number}): {ok: true} | {ok: false, code: string} {
  return input.expectedEpoch === input.currentEpoch ? {ok: true} : {ok: false, code: 'STALE_FENCING_EPOCH'}
}
