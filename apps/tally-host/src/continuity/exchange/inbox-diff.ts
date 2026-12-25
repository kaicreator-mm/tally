import {createHash} from 'node:crypto'
import {callElement} from './elements.ts'
import {digestOf} from '../delta.ts'
import type {
  ExchangeInboxStatus, ExchangeInboxEntryKind, ExchangeInboxCounts, ExchangeInboxItemView,
} from '../../../../../packages/tally-contracts/src/continuity/index.ts'

// T02 pure inbox candidate classifier. Uses locked E03 `artifact.exchange` via callElement for
// duplicate-name discovery conflicts, package manifest digest conflicts and missing-READY PARTIAL.
// Never fabricates sha256, never treats a package's inner files as loose items and never claims apply.

export type MemberFileMeta = {
  relativePath: string
  name: string
  size: number
  sha256: string | null
  modTime: string | null
  sourceId?: string | null
}

export type InboxCandidateInput = {
  itemKey?: string
  sourceId?: string | null
  weakIdentity?: boolean
  name: string
  relativePath: string
  entryKind: ExchangeInboxEntryKind
  size: number
  modTime?: string | null
  sha256?: string | null
  readyPresent?: boolean | undefined
  manifestPresent?: boolean | undefined
  packageKey?: string | undefined
  manifestSha256?: string | undefined
  memberFiles?: MemberFileMeta[] | undefined
  limitExceeded?: boolean | undefined
  limitations?: string[] | undefined
  exportFormat?: 'txt' | 'md' | 'pdf' | undefined
}

export type ClassifiedInboxItem = ExchangeInboxItemView & {
  packageKey?: string | undefined
  manifestSha256?: string | undefined
  memberFiles?: MemberFileMeta[] | undefined
}

export type ClassifyInboxInput = {
  candidates: readonly InboxCandidateInput[]
  baseline?: readonly ClassifiedInboxItem[] | readonly Record<string, unknown>[]
  importedItemKeys?: Iterable<string>
  isImported?: (item: InboxCandidateInput) => boolean
  maxBytes?: number
  includeUnchanged?: boolean
}

const sha256Hex = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')
const normPath = (p: string) => p.normalize('NFC').toLowerCase()

export function inboxItemKey(sourceId: string | null, relativePath: string): string {
  const seed = sourceId !== null && sourceId !== undefined && sourceId !== '' ? 'id:' + sourceId : 'path:' + normPath(relativePath)
  return 'itm_' + sha256Hex(seed).slice(0, 32)
}

const memberDigest = (files?: MemberFileMeta[]): string | null => {
  if (!files) return null
  const rows = files.map(f => [f.relativePath, f.size, f.sha256 ?? '', f.modTime ?? '']).sort((a, b) => String(a[0]).localeCompare(String(b[0])))
  return digestOf(rows)
}

function revisionOf(c: InboxCandidateInput): string {
  return digestOf({
    entryKind: c.entryKind, size: c.size, modTime: c.modTime ?? null,
    sha256: c.entryKind === 'package' ? null : (c.sha256 ?? null),
    readyPresent: c.readyPresent ?? null, manifestPresent: c.manifestPresent ?? null,
    memberDigest: memberDigest(c.memberFiles), manifestSha256: c.manifestSha256 ?? null,
    packageKey: c.packageKey ?? null,
  })
}

function e03Identity(itemKey: string, scope: {projectId: string, versionId: string, repoId: string, ref: string}) {
  return {
    tenant: 'tally-exchange', principal: 'inbox-classifier', scope, mappingVersion: 't02',
    direction: 'inbox' as const, peer: 'gemini', packageId: 'pkg' + itemKey.replace(/[^A-Za-z0-9]/g, '').slice(0, 24),
  }
}

const DEFAULT_SCOPE = {projectId: 'p', versionId: 'v', repoId: 'r', ref: 'main'}

export function toInboxItemView(item: ClassifiedInboxItem): ExchangeInboxItemView {
  const out: ExchangeInboxItemView = {
    itemKey: item.itemKey, sourceId: item.sourceId, weakIdentity: item.weakIdentity,
    name: item.name, relativePath: item.relativePath, entryKind: item.entryKind,
    size: item.size, modTime: item.modTime, sha256: item.sha256, revision: item.revision,
    status: item.status, limitExceeded: item.limitExceeded, downloadable: item.downloadable,
    conflictReason: item.conflictReason ?? null, reason: item.reason ?? null,
    limitations: [...item.limitations],
  }
  if (item.readyPresent !== undefined) out.readyPresent = item.readyPresent
  if (item.manifestPresent !== undefined) out.manifestPresent = item.manifestPresent
  if (item.entryKind === 'package') out.memberCount = item.memberFiles ? item.memberFiles.length : (item.memberCount ?? 0)
  if (item.exportFormat !== undefined) out.exportFormat = item.exportFormat
  return out
}

export function classifyInboxCandidates(input: ClassifyInboxInput): {
  items: ClassifiedInboxItem[]
  baseline: ClassifiedInboxItem[]
  counts: ExchangeInboxCounts
} {
  const maxBytes = input.maxBytes ?? 104857600
  const baseline = input.baseline ?? []
  const baselineByKey = new Map<string, ClassifiedInboxItem>()
  for (const b of baseline) baselineByKey.set(String((b as {itemKey?: string}).itemKey ?? ''), b as ClassifiedInboxItem)
  const importedSet = new Set<string>(input.importedItemKeys ? [...input.importedItemKeys] : [])
  const scope = DEFAULT_SCOPE

  const normalized: (InboxCandidateInput & {itemKey: string, sourceId: string | null, weakIdentity: boolean, modTime: string | null, sha256: string | null, limitations: string[], limitExceeded: boolean, revision: string})[] = []
  const seenItemKeys = new Set<string>()
  for (const raw of input.candidates) {
    const sourceId = raw.sourceId === undefined ? null : raw.sourceId
    const weak = sourceId === null || raw.weakIdentity === true
    const itemKey = raw.itemKey ?? inboxItemKey(sourceId, raw.relativePath)
    if (seenItemKeys.has(itemKey)) continue
    seenItemKeys.add(itemKey)
    const limitations = [...new Set([
      ...(raw.limitations ?? []),
      ...(weak ? ['WEAK_IDENTITY_NO_SOURCE_ID'] : []),
      ...(raw.entryKind !== 'package' && !raw.sha256 ? ['NO_SHA256_METADATA'] : []),
    ])]
    const sha = raw.sha256 === undefined ? null : raw.sha256
    const modTime = raw.modTime === undefined ? null : raw.modTime
    const candidate = {...raw, itemKey, sourceId, weakIdentity: weak, modTime, sha256: sha, limitations}
    const limitExceeded = raw.limitExceeded === true || raw.size > maxBytes
    normalized.push({...candidate, limitExceeded, revision: revisionOf(candidate)})
  }

  // Collision grouping by case-fold NFC relative path and by strong sourceId across different paths.
  const byRelPath = new Map<string, typeof normalized>()
  const bySourceId = new Map<string, typeof normalized>()
  for (const n of normalized) {
    const rk = normPath(n.relativePath)
    const arr = byRelPath.get(rk) ?? []
    arr.push(n)
    byRelPath.set(rk, arr)
    if (n.sourceId !== null) {
      const sa = bySourceId.get(n.sourceId) ?? []
      sa.push(n)
      bySourceId.set(n.sourceId, sa)
    }
  }
  const conflictByKey = new Map<string, string>()

  for (const group of byRelPath.values()) {
    const strongIds = [...new Set(group.map(g => g.sourceId).filter((x): x is string => x !== null))]
    if (group.length > 1 && (strongIds.length > 1 || group.some(g => g.sourceId === null))) {
      // Feed sequential E03 discover events to obtain upstream SAME_NAME_DIFFERENT_ID reason when IDs exist.
      let state: unknown = 'DISCOVERED'
      let reason = 'SAME_NAME_DIFFERENT_ID'
      if (strongIds.length > 1) {
        try {
          const identity = e03Identity(group[0]!.itemKey, scope)
          const d1 = callElement('artifact.exchange', {
            state, identity, attempt: 1,
            event: {type: 'discover', name: group[0]!.relativePath, remoteId: strongIds[0]!},
          }) as {newState: unknown, reason: string}
          const d2 = callElement('artifact.exchange', {
            state: d1.newState, identity, attempt: 2,
            event: {type: 'discover', name: group[1]!.relativePath, remoteId: strongIds[1]!},
          }) as {status: string, reason: string}
          if (d2.status === 'CONFLICT' && d2.reason) reason = d2.reason
        } catch { reason = 'SAME_NAME_DIFFERENT_ID' }
      }
      for (const g of group) conflictByKey.set(g.itemKey, reason)
    }
  }
  for (const group of bySourceId.values()) {
    const paths = new Set(group.map(g => normPath(g.relativePath)))
    if (paths.size > 1) {
      for (const g of group) if (!conflictByKey.has(g.itemKey)) conflictByKey.set(g.itemKey, 'DUPLICATE_SOURCE_ID_CONFLICT')
    }
  }

  const allItems: ClassifiedInboxItem[] = []
  const includeFlags: boolean[] = []
  let unchangedCount = 0
  let limitExceededCount = 0

  for (const n of normalized) {
    if (n.limitExceeded) limitExceededCount++
    const prior = baselineByKey.get(n.itemKey)
    let status: ExchangeInboxStatus = 'NEW'
    let conflictReason: string | null = null
    let reason: string | null = null
    let include = true

    const structuralConflict = conflictByKey.get(n.itemKey)
    if (structuralConflict) {
      status = 'CONFLICT'
      conflictReason = structuralConflict
      reason = structuralConflict
    } else if (n.sourceId !== null && prior && prior.sourceId === n.sourceId && prior.modTime !== null && n.modTime !== null
      && prior.modTime === n.modTime && prior.sha256 && n.sha256 && prior.sha256 !== n.sha256) {
      // Same source ID and same revision timestamp but different content digest: inconsistent metadata.
      status = 'CONFLICT'
      conflictReason = 'SAME_ID_DIGEST_CONFLICT'
      reason = 'SAME_ID_DIGEST_CONFLICT'
    } else if (n.entryKind === 'package' && prior && prior.manifestSha256 && n.manifestSha256 && prior.manifestSha256 !== n.manifestSha256) {
      try {
        const ex = callElement('artifact.exchange', {
          state: {status: 'DISCOVERED', manifestSha256: prior.manifestSha256},
          identity: e03Identity(n.itemKey, scope), attempt: 1,
          event: {type: 'discover', name: n.relativePath, manifestSha256: n.manifestSha256},
        }) as {status: string, reason: string}
        status = 'CONFLICT'
        conflictReason = ex.reason || 'IDEMPOTENT_DIGEST_CONFLICT'
        reason = conflictReason
      } catch {
        status = 'CONFLICT'
        conflictReason = 'IDEMPOTENT_DIGEST_CONFLICT'
        reason = 'IDEMPOTENT_DIGEST_CONFLICT'
      }
    } else if (n.entryKind === 'package' && (n.readyPresent === false || n.manifestPresent === false)) {
      // Incomplete package stays PARTIAL and is NEVER demoted to loose. Missing READY reason via E03.
      status = 'PARTIAL'
      if (n.readyPresent === false) {
        try {
          const ex = callElement('artifact.exchange', {
            state: 'STAGED', identity: e03Identity(n.itemKey, scope), attempt: 1,
            event: {type: 'verified', report: {verified: true}, ready: {present: false}},
          }) as {status: string, reason: string}
          reason = ex.status === 'PARTIAL' && ex.reason ? ex.reason : 'MISSING_READY_PARTIAL'
        } catch { reason = 'MISSING_READY_PARTIAL' }
      } else reason = 'MISSING_MANIFEST_PARTIAL'
    } else if (importedSet.has(n.itemKey) || (input.isImported && input.isImported(n))) {
      status = 'IMPORTED'
      reason = 'ALREADY_IMPORTED'
    } else if (!prior) {
      status = 'NEW'
      reason = 'FIRST_SEEN'
    } else if (prior.revision === n.revision) {
      status = 'NEW'
      reason = 'UNCHANGED_FROM_BASELINE'
      include = input.includeUnchanged === true
      unchangedCount++
    } else {
      status = 'UPDATED'
      reason = prior.sha256 && n.sha256 && prior.sha256 !== n.sha256 ? 'CONTENT_DIGEST_CHANGED' : 'SOURCE_REVISION_CHANGED'
    }

    const item: ClassifiedInboxItem = {
      itemKey: n.itemKey, sourceId: n.sourceId, weakIdentity: n.weakIdentity, name: n.name,
      relativePath: n.relativePath, entryKind: n.entryKind, size: n.size, modTime: n.modTime, sha256: n.sha256,
      revision: n.revision, status, limitExceeded: n.limitExceeded,
      downloadable: !n.limitExceeded && status !== 'CONFLICT',
      conflictReason, reason, limitations: [...n.limitations],
    }
    if (n.readyPresent !== undefined) item.readyPresent = n.readyPresent
    if (n.manifestPresent !== undefined) item.manifestPresent = n.manifestPresent
    if (n.packageKey !== undefined) item.packageKey = n.packageKey
    if (n.manifestSha256 !== undefined) item.manifestSha256 = n.manifestSha256
    if (n.memberFiles !== undefined) item.memberFiles = n.memberFiles.map(m => ({...m}))
    if (n.exportFormat !== undefined) item.exportFormat = n.exportFormat
    allItems.push(item)
    includeFlags.push(include)
  }

  const items: ClassifiedInboxItem[] = []
  const baselineOut: ClassifiedInboxItem[] = []
  for (let i = 0; i < allItems.length; i++) {
    baselineOut.push(allItems[i]!)
    if (includeFlags[i]) items.push(allItems[i]!)
  }
  const countStatus = (s: ExchangeInboxStatus) => items.filter(i => i.status === s && !(s === 'NEW' && i.reason === 'UNCHANGED_FROM_BASELINE')).length
  const counts: ExchangeInboxCounts = {
    new: countStatus('NEW'), updated: countStatus('UPDATED'), imported: countStatus('IMPORTED'),
    conflict: countStatus('CONFLICT'), partial: countStatus('PARTIAL'), unchanged: unchangedCount,
    limitExceeded: limitExceededCount, totalSeen: allItems.length,
  }
  return {items, baseline: baselineOut, counts}
}
