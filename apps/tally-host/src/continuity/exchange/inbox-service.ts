import {createHash, randomUUID} from 'node:crypto'
import {mkdirSync, renameSync, copyFileSync, readFileSync, writeFileSync, rmSync} from 'node:fs'
import {dirname, join, resolve, sep} from 'node:path'
import {Refusal, asId} from '../../ports/index.ts'
import type {Id, Context, Projects} from '../../ports/index.ts'
import type {SessionService} from '../../session/index.ts'
import type {Store} from '../../storage/store.ts'
import {createExchangeMappingStore} from '../../storage/exchange.ts'
import {createExchangeInboxStore} from '../../storage/exchange-inbox.ts'
import {
  parseExchangeScanRequest, parseExchangeDownloadRequest, parseExchangePollRequest,
} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import type {
  ExchangeScope, ExchangeMappingDto, ExchangeScanView, ExchangeInboxItemView, ExchangeInboxRunState,
  ExchangeDownloadItemView, ExchangeDownloadBatchView,
} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  normalizeApprovedRoots, RcloneAdapterError,
} from '../../adapters/rclone/index.ts'
import type {ApprovedRcloneRoot, NormalizedApprovedRoot, RcloneAdapter} from '../../adapters/rclone/index.ts'
import {combineCoverage, digestOf, emptyCoverage} from '../delta.ts'
import {ExchangeError} from './service.ts'
import {
  classifyInboxCandidates, toInboxItemView, inboxItemKey,
} from './inbox-diff.ts'
import type {ClassifiedInboxItem, InboxCandidateInput, MemberFileMeta} from './inbox-diff.ts'
import {inspectExchangePackage} from './package-check.ts'
import {callElement} from './elements.ts'
import {createExchangePoller} from './poller.ts'
import type {ExchangePoller} from './poller.ts'

// R8.2 T02 inbox scan, throttled shared polling and selected private-staging downloads.
// Metadata listing only during scans (zero pull). Committed baseline/watermark advances ONLY on a
// complete, non-cancelled, conflict-free, limit-clean scan with changed baseline. Partial/cancelled
// runs return visible items from memory without advancing or mutating committed baseline/watermark.

export type DocsExportInput = {
  remoteKey: string
  rootKey: string
  relativePath: string
  sourceId: string | null
  exportFormat: 'txt' | 'md' | 'pdf'
  signal?: AbortSignal | undefined
}
export type DocsExportResult = {
  bytes: Uint8Array | string
  driveId?: string | null | undefined
  modifiedVersion?: string | null | undefined
}
export type DocsExporterPort = (input: DocsExportInput) => Promise<DocsExportResult> | DocsExportResult
export type IsItemImportedPort = (info: {
  itemKey: string, sourceId: string | null, relativePath: string, sha256: string | null,
  entryKind: string, scope: ExchangeScope, mappingId: string,
}) => boolean | Promise<boolean>

export type ExchangeInboxPorts = {
  store: Store
  projects: Pick<Projects, 'find' | 'versions' | 'access'>
  sessions?: Pick<SessionService, 'live' | 'writer'> | undefined
  adapter: RcloneAdapter
  roots?: readonly ApprovedRcloneRoot[] | undefined
  mappingsStore?: ReturnType<typeof createExchangeMappingStore> | undefined
  docsExporter?: DocsExporterPort | undefined
  getDocsExporter?: (() => DocsExporterPort | undefined) | undefined
  isItemImported?: IsItemImportedPort | undefined
  getIsItemImported?: (() => IsItemImportedPort | undefined) | undefined
  clock?: (() => string) | undefined
}

export type ExchangeInboxOptions = {
  origin?: string | undefined
  trustedOrigins?: readonly string[] | undefined
  enabled?: boolean | undefined
  pollMinIntervalMs?: number | undefined
  pollNow?: (() => number) | undefined
  docsExportFormat?: 'txt' | 'md' | 'pdf' | undefined
  inboxRelativePath?: string | undefined
  maxDirectories?: number | undefined
  maxDepth?: number | undefined
  maxItems?: number | undefined
  maxPackageFiles?: number | undefined
  maxBytes?: number | undefined
  stagingBaseDir?: string | undefined
  onScanEvent?: ((ev: {type: string, rel?: string, name?: string}) => void) | undefined
}

type RawListEntry = {
  id: string | null
  name: string
  type: 'file' | 'dir'
  size: number
  modTime: string | null
  hashes: {md5?: string, sha1?: string, sha256?: string}
  weakIdentity: boolean
}

type ListResultLike = {entries: RawListEntry[], total: number, truncated: boolean}

type InternalCandidate = ClassifiedInboxItem

type InternalDownloadRecord = {
  stagingId: string
  owner: string
  scopeKey: string
  itemId: string
  status: 'STAGED' | 'PARTIAL'
  contentSha256: string
  localPath: string
  looseEntry?: Record<string, unknown> | undefined
  view: ExchangeDownloadItemView
  stagedAt: string
}

type ScanRunSnapshot = {
  scanId: string
  mappingId: string
  scope: ExchangeScope
  views: ExchangeInboxItemView[]
  template: Omit<ExchangeScanView, 'items' | 'total' | 'nextCursor' | 'page'>
  expiresAt: number
}

type CollectedScan = {
  candidates: InboxCandidateInput[]
  complete: boolean
  truncated: boolean
  offline: boolean
  cancelled: boolean
  gaps: string[]
  reason: string
  next: string
  actions: string[]
}

const sha256Hex = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex')
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const normRel = (p: string) => p.replaceAll('\\', '/').replace(/^\/+|\/+$/g, '')
const joinRel = (base: string, name: string) => base ? base + '/' + name : name
const relUnderBase = (base: string, full: string) => base ? (full === base ? '' : full.slice(base.length + 1)) : full

const NEXT_MESSAGES = {
  manualRefresh: 'Refresh manually when needed, or explicitly enable polling for automatic bounded scans.',
  retryScan: 'Retry the inbox scan; partial results above were not committed as the new scan position.',
  freshPage: 'Run a fresh scan to obtain a new page cursor for this scope.',
  cancelledScan: 'Scan was cancelled before completion. No baseline, watermark or business rows were written; run a fresh scan when ready.',
  resolveConflict: 'Resolve duplicate names, conflicting source IDs or conflicting digests in the source directory, then scan again.',
  limitItem: 'Reduce file size or ask the Host operator to adjust limits; oversize items are listed as metadata only.',
  selectCurrent: 'Refresh the inbox scan and select current itemIds from the result.',
  docsFixed: 'Use the Host fixed Docs export format or omit exportFormat to use the default.',
}

const NEXT_BY_REASON: Record<string, string> = {
  UNCONFIGURED: 'Check the Host rclone executable and approved remote root configuration, then retry scan.',
  DENIED: 'Check remote read permissions for this approved root, then retry scan.',
  NOT_FOUND: 'Remote path no longer exists (removed or renamed during scan); retry scan to read current state.',
  MISSING_PAGE: 'A directory page failed to read; retry the scan to fetch all pages.',
  SOURCE_CHANGED_DURING_SCAN: 'Remote contents changed while scanning; run a fresh scan now that sources settled.',
  ITEM_LIMIT_EXCEEDED: NEXT_MESSAGES.limitItem,
  INBOX_CONFLICT: NEXT_MESSAGES.resolveConflict,
  REMOTE_CONFLICT: NEXT_MESSAGES.resolveConflict,
  SCAN_COMPLETE: NEXT_MESSAGES.manualRefresh,
  BASELINE_CONFLICT: 'Another scan committed a newer baseline concurrently; run a fresh scan to align.',
}

function buildNext(reason: string, fallback?: string): string {
  return NEXT_BY_REASON[reason] ?? fallback ?? NEXT_MESSAGES.retryScan
}

export function createExchangeInboxService(ports: ExchangeInboxPorts, options: ExchangeInboxOptions = {}) {
  const mappingStore = ports.mappingsStore ?? createExchangeMappingStore(ports.store)
  const inboxStore = createExchangeInboxStore(ports.store)
  const roots: NormalizedApprovedRoot[] = ports.roots
    ? normalizeApprovedRoots({roots: ports.roots})
    : normalizeApprovedRoots({roots: ports.adapter.roots})
  const rootMap = new Map<string, NormalizedApprovedRoot>()
  for (const r of roots) rootMap.set(JSON.stringify([r.remoteKey, r.rootKey]), r)

  const enabled = options.enabled !== false
  const maxBytes = options.maxBytes ?? 104857600
  const maxDirectories = Math.min(200, Math.max(1, options.maxDirectories ?? 50))
  const maxDepth = Math.max(1, Math.min(4, options.maxDepth ?? 2))
  const maxItems = Math.max(10, Math.min(10000, options.maxItems ?? 2000))
  const maxPackageFiles = Math.max(1, Math.min(1000, options.maxPackageFiles ?? 100))
  const docsExportFormat = options.docsExportFormat ?? 'txt'
  const relBase = options.inboxRelativePath !== undefined ? normRel(options.inboxRelativePath) : ''
  const stagingBase = options.stagingBaseDir ?? join(dirname(ports.store.path), 'exchange-staging', 't02-inbox')
  const nowIso = () => {
    const raw = ports.clock ? ports.clock() : new Date().toISOString()
    return Number.isNaN(Date.parse(raw)) ? new Date().toISOString() : raw
  }

  const inFlight = new Map<string, Promise<ExchangeScanView>>()
  const runSnapshots = new Map<string, ScanRunSnapshot>()
  const latestItemsByScope = new Map<string, Map<string, ClassifiedInboxItem>>()

  const poller: ExchangePoller = createExchangePoller({
    minIntervalMs: options.pollMinIntervalMs ?? 30000,
    ...(options.pollNow ? {now: options.pollNow} : {}),
  })
  const pollAborts = new Map<string, AbortController>()

  const requireEnabled = () => {
    if (!enabled) {
      throw new ExchangeError(503, 'EXCHANGE_DISABLED', {
        next: 'Enable exchange on this Host to use inbox scan. Existing R8.1 import and handoff remain available.',
        actions: ['use-continuity-handoff'],
      })
    }
  }

  function originTrusted(ctx: Context, write: boolean): boolean {
    const trusted = [options.origin, ...(options.trustedOrigins ?? [])].filter((x): x is string => typeof x === 'string' && x.length > 0)
    if (!trusted.length) return true
    const sent = ctx.request.origin
    if (sent === undefined) return !write
    return trusted.includes(sent)
  }

  async function subjectOf(ctx: Context, mode: 'read' | 'write', extra?: {trustedActorId?: string}): Promise<Id> {
    if (extra?.trustedActorId) {
      const id = asId(extra.trustedActorId)
      if (id) return id
    }
    if (ports.sessions) {
      const held = mode === 'write' ? await ports.sessions.writer(ctx) : await ports.sessions.live(ctx)
      const id = asId(held?.account?.accountId)
      if (!id) throw new Refusal(401, 'SESSION_REQUIRED', {actions: ['login' as Id]})
      return id
    }
    if (!originTrusted(ctx, mode === 'write')) {
      throw new ExchangeError(403, 'FORBIDDEN', {reason: 'ORIGIN_REFUSED', next: 'Use the Host web origin for exchange requests.', actions: ['reload-page']})
    }
    const id = asId(ctx.actor)
    if (!id) throw new Refusal(401, 'SESSION_REQUIRED', {actions: ['login' as Id]})
    return id
  }

  async function authorizeProject(actor: Id, projectIdRaw: string, versionIdRaw: string, repoIdRaw?: string) {
    const project = await ports.projects.find(projectIdRaw as Id)
    if (!project) throw new ExchangeError(404, 'NOT_FOUND', {next: 'Select an existing project you can access.', actions: ['choose-project']})
    const access = await ports.projects.access(projectIdRaw as Id, actor)
    if (access === null || access === undefined) {
      throw new ExchangeError(404, 'NOT_FOUND', {next: 'You do not have access to this project.', actions: ['request-project-access']})
    }
    const versions = await ports.projects.versions(projectIdRaw as Id)
    if (!versions.some(v => String(v.versionId) === versionIdRaw)) {
      throw new ExchangeError(422, 'VERSION_UNKNOWN', {path: 'versionId', next: 'Select a version belonging to this project.', actions: ['select-project-version']})
    }
    const bindingRepo = project.binding?.repoId ? String(project.binding.repoId) : ''
    if (bindingRepo && repoIdRaw !== undefined && bindingRepo !== repoIdRaw) {
      throw new ExchangeError(422, 'OUT_OF_SCOPE', {reason: 'REPOSITORY_OUT_OF_SCOPE', path: 'repoId', next: 'Use the repository bound to this project.', actions: ['use-project-repository']})
    }
    return project
  }

  async function resolveMapping(actor: Id, input: {mappingId?: string | undefined, remoteKey?: string | undefined, rootKey?: string | undefined, projectId?: string | undefined, versionId?: string | undefined, repoId?: string | undefined, ref?: string | undefined}) {
    let mapping: ExchangeMappingDto | null = null
    if (input.mappingId !== undefined) {
      mapping = mappingStore.getById(input.mappingId)
      if (!mapping) throw new ExchangeError(404, 'NOT_FOUND', {path: 'mappingId', next: 'Refresh mappings and select an existing mappingId.', actions: ['refresh-mappings']})
    } else if (input.remoteKey !== undefined && input.rootKey !== undefined) {
      const candidates = mappingStore.list({...(input.projectId !== undefined ? {projectId: input.projectId} : {})}).filter(m =>
        m.remoteKey === input.remoteKey && m.rootKey === input.rootKey)
      if (candidates.length !== 1) {
        throw new ExchangeError(422, 'UNCONFIGURED', {reason: 'MAPPING_REQUIRED', next: 'Bind exactly one mapping for this remoteKey/rootKey and scope, or pass mappingId explicitly.', actions: ['bind-mapping', 'select-mapping']})
      }
      mapping = candidates[0]!
    }
    if (!mapping) throw new ExchangeError(422, 'UNCONFIGURED', {reason: 'MAPPING_REQUIRED', next: 'Provide a bound mappingId before scanning or downloading.', actions: ['bind-mapping']})

    await authorizeProject(actor, String(mapping.scope.projectId), String(mapping.scope.versionId), input.repoId)
    if (input.projectId !== undefined && String(mapping.scope.projectId) !== input.projectId
      || input.versionId !== undefined && String(mapping.scope.versionId) !== input.versionId
      || input.repoId !== undefined && String(mapping.scope.repoId) !== input.repoId) {
      throw new ExchangeError(409, 'OUT_OF_SCOPE', {
        reason: 'MAPPING_SCOPE_MISMATCH', path: 'mappingId',
        next: 'This mapping belongs to another project, version or repository. Use a mapping bound to the current scope.',
        actions: ['choose-scope-mapping'],
      })
    }
    if (input.ref !== undefined && mapping.scope.ref !== input.ref) {
      throw new ExchangeError(409, 'OUT_OF_SCOPE', {
        reason: 'MAPPING_REF_MISMATCH', path: 'ref',
        next: 'This mapping is bound to a different branch ref. Bind or select a mapping for that ref.',
        actions: ['choose-scope-mapping'],
      })
    }
    const scope = mapping.scope
    await authorizeProject(actor, String(scope.projectId), String(scope.versionId), String(scope.repoId))
    const root = rootMap.get(JSON.stringify([mapping.remoteKey, mapping.rootKey]))
    if (!root) {
      throw new ExchangeError(422, 'UNCONFIGURED', {
        reason: 'ROOT_NOT_APPROVED', path: 'rootKey',
        next: 'This mapping references a remote root no longer approved on Host. Rebind to an approved root.',
        actions: ['rebind-mapping', 'refresh-options'],
      })
    }
    return {mapping, scope, root}
  }

  function scopeKeyFor(mappingId: string, scope: ExchangeScope): string {
    return JSON.stringify([mappingId, String(scope.projectId), String(scope.versionId), String(scope.repoId), scope.ref])
  }

  function pollingKeyFor(scope: {projectId?: string, versionId?: string, repoId?: string, ref?: string}, mappingId: string): string {
    return JSON.stringify([String(mappingId), String(scope.projectId), String(scope.versionId), String(scope.repoId ?? ''), String(scope.ref ?? 'main')])
  }

  function flightKeyFor(mappingId: string, scope: ExchangeScope): string {
    return JSON.stringify([mappingId, String(scope.projectId), String(scope.versionId), String(scope.repoId), scope.ref])
  }

  const adapterError = (e: unknown): RcloneAdapterError => e instanceof RcloneAdapterError
    ? e
    : new RcloneAdapterError(isObj(e) && typeof e.code === 'string' ? e.code : 'UNKNOWN_REMOTE')

  // Directory mtimes on local backends can change when listing subdirectories (OS/rclone behavior);
  // content/name/size/hash identity excludes directory mtime so consistency checks and diffs are stable.
  const listDigest = (entries: readonly RawListEntry[]): string => digestOf(
    [...entries]
      .map(e => e.type === 'file'
        ? {id: e.id, name: e.name, type: e.type, size: e.size, modTime: e.modTime, sha256: e.hashes.sha256 ?? null}
        : {id: e.id, name: e.name, type: e.type})
      .sort((a, b) => a.name.localeCompare(b.name)),
  )

  function fileCandidate(e: RawListEntry, baseRel: string): InboxCandidateInput {
    const relativePath = joinRel(baseRel, e.name)
    const isDocs = e.name.toLowerCase().endsWith('.gdoc')
    return {
      sourceId: e.id, weakIdentity: e.id === null, name: e.name, relativePath,
      entryKind: isDocs ? 'docs' : 'loose', size: e.size >= 0 ? e.size : 0,
      modTime: e.modTime, sha256: e.hashes.sha256 ?? null,
      ...(isDocs ? {exportFormat: docsExportFormat} : {}),
    }
  }

  async function collectRemote(root: NormalizedApprovedRoot, signal?: AbortSignal): Promise<CollectedScan> {
    const candidates: InboxCandidateInput[] = []
    const gaps: string[] = []
    let complete = true, truncated = false, offline = false, cancelled = false
    let reason = 'SCAN_COMPLETE', next = NEXT_MESSAGES.manualRefresh, actions = ['refresh-inbox']

    const listDir = async (relativePath: string): Promise<ListResultLike> => {
      return await ports.adapter.list(
        {remoteKey: root.remoteKey, rootKey: root.rootKey, relativePath},
        signal ? {signal} : {},
      ) as unknown as ListResultLike
    }

    if (signal?.aborted) {
      return {candidates, complete: false, truncated: false, offline: false, cancelled: true, gaps: ['SCAN_CANCELLED'], reason: 'SCAN_CANCELLED', next: NEXT_MESSAGES.cancelledScan, actions: ['start-new-scan']}
    }

    let rootList: ListResultLike
    try {
      rootList = await listDir(relBase)
    } catch (e) {
      const ae = adapterError(e)
      if (ae.code === 'CANCELLED' || signal?.aborted) {
        return {candidates, complete: false, truncated: false, offline: false, cancelled: true, gaps: ['SCAN_CANCELLED'], reason: 'SCAN_CANCELLED', next: NEXT_MESSAGES.cancelledScan, actions: ['start-new-scan']}
      }
      if (ae.code === 'UNKNOWN_REMOTE' || ae.code === 'TIMEOUT') {
        return {candidates, complete: false, truncated: false, offline: true, cancelled: false, gaps: [ae.code], reason: ae.code, next: ae.next, actions: [...ae.actions]}
      }
      if (ae.code === 'CONFLICT') {
        return {candidates, complete: false, truncated: false, offline: false, cancelled: false, gaps: ['REMOTE_CONFLICT'], reason: 'REMOTE_CONFLICT', next: NEXT_MESSAGES.resolveConflict, actions: ['resolve-remote-conflict', 'retry-scan']}
      }
      throw new ExchangeError(ae.status, ae.code, {retryable: ae.retryable, next: ae.next, message: ae.message, actions: ae.actions})
    }

    // Save digest of EVERY successful directory listing (root and each successfully listed child).
    // Before treating the scan as complete, re-list and compare all of them (detects nested changes).
    const listedDigests = new Map<string, string>()
    listedDigests.set(relBase, listDigest(rootList.entries))
    if (rootList.truncated) {
      complete = false; truncated = true; gaps.push('LISTING_TRUNCATED')
    }

    for (const e of rootList.entries) if (e.type === 'file') candidates.push(fileCandidate(e, relBase))

    type QueueDir = {rel: string, name: string, depth: number, sourceId: string | null, modTime: string | null}
    const queue: QueueDir[] = rootList.entries
      .filter(e => e.type === 'dir')
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(e => ({rel: joinRel(relBase, e.name), name: e.name, depth: 1, sourceId: e.id, modTime: e.modTime}))

    let processedDirs = 0
    let idx = 0
    while (idx < queue.length) {
      if (signal?.aborted) { cancelled = true; break }
      if (processedDirs >= maxDirectories) {
        complete = false
        if (!gaps.includes('DIRECTORY_SCAN_LIMIT')) gaps.push('DIRECTORY_SCAN_LIMIT')
        break
      }
      const q = queue[idx++]!
      processedDirs++
      let child: ListResultLike
      try {
        child = await listDir(q.rel)
      } catch (e) {
        const ae = adapterError(e)
        if (ae.code === 'CANCELLED' || signal?.aborted) { cancelled = true; break }
        complete = false
        offline = ae.code === 'UNKNOWN_REMOTE' || ae.code === 'TIMEOUT'
        if (ae.code === 'CONFLICT') {
          reason = 'REMOTE_CONFLICT'
          next = NEXT_MESSAGES.resolveConflict
          gaps.push('REMOTE_CONFLICT')
          actions = ['resolve-remote-conflict', 'retry-scan']
        } else if (ae.code === 'NOT_FOUND') {
          reason = 'SOURCE_CHANGED_DURING_SCAN'
          next = (NEXT_BY_REASON.SOURCE_CHANGED_DURING_SCAN!)
          gaps.push('MISSING_PAGE', 'SOURCE_CHANGED_DURING_SCAN')
        } else if (offline) {
          reason = ae.code
          next = ae.next
          gaps.push(ae.code, 'MISSING_PAGE')
          actions = [...ae.actions]
        } else {
          reason = ae.code
          next = ae.next
          gaps.push(ae.code, 'MISSING_PAGE')
          actions = [...ae.actions]
        }
        break
      }
      if (child.truncated) {
        complete = false; truncated = true
        if (!gaps.includes('LISTING_TRUNCATED')) gaps.push('LISTING_TRUNCATED')
      }
      listedDigests.set(q.rel, listDigest(child.entries))
      options.onScanEvent?.({type: 'directory-listed', rel: relUnderBase(relBase, q.rel), name: q.name})
      if (signal?.aborted) cancelled = true

      const namesLower = new Set(child.entries.map(en => en.name.toLowerCase()))
      const manifestPresent = namesLower.has('manifest.json')
      const readyPresent = namesLower.has('ready.json')
      const looksPackage = manifestPresent || readyPresent || (namesLower.has('task.json') && namesLower.has('prompt.md'))

      if (looksPackage) {
        const memberFiles: MemberFileMeta[] = child.entries
          .filter(en => en.type === 'file')
          .map(f => ({
            relativePath: joinRel(q.rel, f.name), name: f.name, size: f.size,
            sha256: f.hashes.sha256 ?? null, modTime: f.modTime, sourceId: f.id,
          }))
        const memberModTimes = memberFiles.map(m => m.modTime).filter((x): x is string => typeof x === 'string').sort()
        const memberLatestMod = memberModTimes.length ? memberModTimes[memberModTimes.length - 1]! : null
        candidates.push({
          sourceId: q.sourceId, weakIdentity: q.sourceId === null, name: q.name, relativePath: q.rel,
          entryKind: 'package', size: memberFiles.reduce((s, m) => s + (m.size >= 0 ? m.size : 0), 0),
          modTime: memberLatestMod, sha256: null, readyPresent, manifestPresent, memberFiles,
        })
      } else {
        for (const f of child.entries) {
          if (f.type === 'file') candidates.push(fileCandidate(f, q.rel))
        }
        const subDirs = child.entries.filter(en => en.type === 'dir').sort((a, b) => a.name.localeCompare(b.name))
        if (subDirs.length > 0 && q.depth >= maxDepth) {
          complete = false
          if (!gaps.includes('SCAN_DEPTH_LIMIT')) gaps.push('SCAN_DEPTH_LIMIT')
        } else {
          for (const sd of subDirs) {
            queue.push({rel: joinRel(q.rel, sd.name), name: sd.name, depth: q.depth + 1, sourceId: sd.id, modTime: sd.modTime})
          }
        }
      }
      if (cancelled) break
    }

    if (!cancelled && signal?.aborted) cancelled = true

    // Full-directory consistency recheck before committing/advancing watermark: every directory whose
    // listing contributed to this scan (root + all successfully listed children) must be unchanged.
    if (!cancelled && complete) {
      for (const [dirRel, expectedDigest] of listedDigests) {
        try {
          const again = await listDir(dirRel)
          if (again.truncated || listDigest(again.entries) !== expectedDigest) {
            complete = false
            if (!gaps.includes('SOURCE_CHANGED_DURING_SCAN')) gaps.push('SOURCE_CHANGED_DURING_SCAN')
            reason = 'SOURCE_CHANGED_DURING_SCAN'
            next = (NEXT_BY_REASON.SOURCE_CHANGED_DURING_SCAN!)
            actions = ['retry-scan']
            break
          }
        } catch (e) {
          const ae = adapterError(e)
          if (ae.code === 'CANCELLED' || signal?.aborted) { cancelled = true; break }
          complete = false
          gaps.push(ae.code)
          reason = ae.code
          next = ae.next
          actions = [...ae.actions]
          offline = ae.code === 'UNKNOWN_REMOTE' || ae.code === 'TIMEOUT'
          break
        }
      }
    }

    if (candidates.length > maxItems) {
      complete = false
      if (!gaps.includes('ITEM_SCAN_LIMIT')) gaps.push('ITEM_SCAN_LIMIT')
    }
    const capped = candidates.length > maxItems ? candidates.slice(0, maxItems) : candidates
    if (cancelled) {
      return {
        candidates: capped, complete: false, truncated, offline: false, cancelled: true,
        gaps: [...new Set([...gaps, 'SCAN_CANCELLED'])], reason: 'SCAN_CANCELLED',
        next: NEXT_MESSAGES.cancelledScan, actions: ['start-new-scan'],
      }
    }
    return {candidates: capped, complete, truncated, offline, cancelled: false, gaps, reason: complete ? 'SCAN_COMPLETE' : (reason === 'SCAN_COMPLETE' ? 'PARTIAL_SCAN' : reason), next: complete ? NEXT_MESSAGES.manualRefresh : (next === NEXT_MESSAGES.manualRefresh ? NEXT_MESSAGES.retryScan : next), actions}
  }

  function baselineDigest(items: readonly InternalCandidate[]): string {
    const rows = [...items].sort((a, b) => a.itemKey.localeCompare(b.itemKey)).map(i => ({
      itemKey: i.itemKey, sourceId: i.sourceId, relativePath: i.relativePath, entryKind: i.entryKind,
      size: i.size, modTime: i.modTime, sha256: i.sha256, revision: i.revision,
      readyPresent: i.readyPresent ?? null, manifestPresent: i.manifestPresent ?? null, manifestSha256: i.manifestSha256 ?? null,
    }))
    return digestOf(rows)
  }

  function encodeCursor(scanId: string, offset: number, limit: number): string {
    return Buffer.from(JSON.stringify({v: 1, scanId, offset, limit})).toString('base64url')
  }

  function decodeCursor(raw: string): {scanId: string, offset: number, limit: number} {
    try {
      const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as unknown
      if (!isObj(parsed) || parsed.v !== 1 || typeof parsed.scanId !== 'string'
        || typeof parsed.offset !== 'number' || !Number.isSafeInteger(parsed.offset) || parsed.offset < 0
        || typeof parsed.limit !== 'number' || !Number.isSafeInteger(parsed.limit) || parsed.limit < 1 || parsed.limit > 200) {
        throw new Error('bad cursor')
      }
      return {scanId: parsed.scanId, offset: parsed.offset, limit: parsed.limit}
    } catch {
      throw new ExchangeError(400, 'INVALID_INPUT', {path: 'cursor', next: NEXT_MESSAGES.freshPage, actions: ['start-new-scan']})
    }
  }

  function rememberSnapshot(snap: ScanRunSnapshot): void {
    for (const [k, v] of runSnapshots) if (v.expiresAt <= Date.now()) runSnapshots.delete(k)
    while (runSnapshots.size >= 64) {
      const first = runSnapshots.keys().next().value as string | undefined
      if (first === undefined) break
      runSnapshots.delete(first)
    }
    runSnapshots.set(snap.scanId, snap)
  }

  function rememberLatestItems(scopeKey: string, baseline: ClassifiedInboxItem[]): void {
    while (latestItemsByScope.size >= 128) {
      const first = latestItemsByScope.keys().next().value as string | undefined
      if (first === undefined) break
      latestItemsByScope.delete(first)
    }
    latestItemsByScope.set(scopeKey, new Map(baseline.map(i => [i.itemKey, i])))
  }

  async function buildScan(ctx: Context, parsed: ReturnType<typeof parseExchangeScanRequest> & {ok: true}, extra: {signal?: AbortSignal, internalTrigger?: 'manual' | 'poll', trustedActorId?: string}): Promise<ExchangeScanView> {
    const actor = await subjectOf(ctx, 'write', extra.trustedActorId ? {trustedActorId: extra.trustedActorId} : undefined)
    requireEnabled()
    const {mapping, scope, root} = await resolveMapping(actor, parsed.value as {mappingId?: string, remoteKey?: string, rootKey?: string, projectId?: string, versionId?: string, repoId?: string, ref?: string})
    const scopeKey = scopeKeyFor(mapping.mappingId, scope)
    const priorState = inboxStore.getState<ClassifiedInboxItem>(scopeKey)
    const priorWm = priorState?.watermark ?? null
    const priorRev = priorState?.committedRevision ?? 0
    const trigger: 'manual' | 'poll' = extra.internalTrigger === 'poll' ? 'poll' : 'manual'
    const limit = parsed.value.limit

    const collected = await collectRemote(root, extra.signal)
    const isImported = ports.getIsItemImported ? ports.getIsItemImported() : ports.isItemImported
    const importedItemKeys: string[] = []
    if (typeof isImported === 'function' && !collected.cancelled) {
      for (const c of collected.candidates) {
        const itemKey = c.itemKey ?? inboxItemKey(c.sourceId ?? null, c.relativePath)
        const yes = await isImported({
          itemKey, sourceId: c.sourceId ?? null, relativePath: c.relativePath,
          sha256: c.sha256 ?? null, entryKind: c.entryKind, scope, mappingId: mapping.mappingId,
        })
        if (yes) importedItemKeys.push(itemKey)
      }
    }
    const classified = classifyInboxCandidates({
      candidates: collected.candidates,
      baseline: (priorState?.items ?? []) as ClassifiedInboxItem[],
      importedItemKeys, maxBytes, includeUnchanged: !collected.complete,
    })

    const views = classified.items.map(toInboxItemView)
    const hasConflict = classified.counts.conflict > 0
    const hasLimit = classified.counts.limitExceeded > 0
    const blockAdvance = !collected.complete || collected.cancelled || hasConflict || hasLimit

    let state: ExchangeInboxRunState = 'COMPLETED'
    let cursorAdvanced = false
    let watermark: string | null = priorWm
    let committedRevision = priorRev
    let reason = 'SCAN_COMPLETE'
    let next = NEXT_MESSAGES.manualRefresh
    let actions: string[] = ['refresh-inbox']

    const coverageGaps: string[] = []
    if (collected.cancelled) {
      state = 'CANCELLED'
      reason = 'SCAN_CANCELLED'
      next = NEXT_MESSAGES.cancelledScan
      actions = ['start-new-scan']
      coverageGaps.push('SCAN_CANCELLED')
    } else if (blockAdvance) {
      state = 'PARTIAL'
      if (hasConflict) {
        reason = 'INBOX_CONFLICT'
        next = NEXT_MESSAGES.resolveConflict
        actions = ['resolve-remote-conflict', 'retry-scan']
        coverageGaps.push('INBOX_CONFLICT')
      } else if (hasLimit && collected.complete) {
        reason = 'ITEM_LIMIT_EXCEEDED'
        next = NEXT_MESSAGES.limitItem
        actions = ['narrow-scope', 'review-limits']
        coverageGaps.push('ITEM_LIMIT_EXCEEDED')
      } else {
        reason = collected.reason
        next = collected.next || buildNext(reason)
        actions = collected.actions.length ? collected.actions : ['retry-scan']
        for (const g of collected.gaps) if (!coverageGaps.includes(g)) coverageGaps.push(g)
        if (coverageGaps.length === 0) coverageGaps.push('INCOMPLETE_SCAN')
      }
    } else {
      const committedDigest = baselineDigest(classified.baseline)
      if (priorState && priorRev > 0 && priorState.committedDigest === committedDigest) {
        state = 'COMPLETED'
        cursorAdvanced = false
        watermark = priorState.watermark
        committedRevision = priorState.committedRevision
      } else {
        const nextWm = 'wm-' + (priorRev + 1) + '-' + committedDigest.slice(0, 16)
        const res = inboxStore.commitCompleteScan({
          scopeKey, mappingId: mapping.mappingId, projectId: String(scope.projectId), versionId: String(scope.versionId),
          expectedCommittedRevision: priorRev, watermark: nextWm, committedDigest,
          items: classified.baseline, nowIso: nowIso(),
        })
        if (res.committed) {
          cursorAdvanced = true
          watermark = res.watermark
          committedRevision = res.committedRevision
        } else {
          state = 'PARTIAL'
          reason = 'BASELINE_CONFLICT'
          next = (NEXT_BY_REASON.BASELINE_CONFLICT!)
          actions = ['retry-scan']
          coverageGaps.push('BASELINE_CAS_CONFLICT')
        }
      }
    }

    const coverage = state === 'COMPLETED'
      ? combineCoverage([emptyCoverage()])
      : combineCoverage([emptyCoverage(), {
          status: 'partial', truncated: collected.truncated && state !== 'CANCELLED',
          invisible: [], deleted: [], drafts: [], gaps: (coverageGaps.length ? coverageGaps : ['INCOMPLETE_SCAN']) as Id[],
        }])

    const scanId = 'scn_' + randomUUID().replace(/-/g, '').slice(0, 28)
    const template = {
      schemaVersion: 1 as const, scanId, mappingId: mapping.mappingId, scope, trigger, state,
      complete: state === 'COMPLETED', partial: state !== 'COMPLETED', cancelled: state === 'CANCELLED',
      cursorAdvanced, watermark, previousWatermark: priorWm, committedRevision, coverage,
      counts: classified.counts, offline: collected.offline, reason, next, actions, mappingRevision: mapping.revision,
    }
    const pageItems = views.slice(0, limit)
    const hasMore = views.length > limit
    const nextCursor = hasMore ? encodeCursor(scanId, limit, limit) : null

    rememberSnapshot({scanId, mappingId: mapping.mappingId, scope, views, template, expiresAt: Date.now() + 10 * 60 * 1000})
    rememberLatestItems(scopeKey, classified.baseline)

    return {
      ...template, items: pageItems, total: views.length, nextCursor,
      page: {offset: 0, limit, total: views.length, hasMore},
    }
  }

  async function pageFromCursor(ctx: Context, cursorRaw: string, requestLimit: number | undefined, scopeHint: {projectId?: string, versionId?: string, mappingId?: string}): Promise<ExchangeScanView> {
    const decoded = decodeCursor(cursorRaw)
    const snap = runSnapshots.get(decoded.scanId)
    if (!snap || snap.expiresAt <= Date.now()) {
      throw new ExchangeError(409, 'STALE', {reason: 'SCAN_CURSOR_EXPIRED', path: 'cursor', next: NEXT_MESSAGES.freshPage, actions: ['start-new-scan']})
    }
    const actor = await subjectOf(ctx, 'write')
    await authorizeProject(actor, String(snap.scope.projectId), String(snap.scope.versionId), String(snap.scope.repoId))
    if ((scopeHint.mappingId !== undefined && scopeHint.mappingId !== snap.mappingId)
      || (scopeHint.projectId !== undefined && scopeHint.projectId !== String(snap.scope.projectId))
      || (scopeHint.versionId !== undefined && scopeHint.versionId !== String(snap.scope.versionId))) {
      throw new ExchangeError(409, 'OUT_OF_SCOPE', {reason: 'CURSOR_SCOPE_MISMATCH', path: 'cursor', next: NEXT_MESSAGES.freshPage, actions: ['start-new-scan']})
    }
    const limit = requestLimit ?? decoded.limit
    const offset = decoded.offset
    const slice = snap.views.slice(offset, offset + limit)
    const hasMore = offset + limit < snap.views.length
    const nextCursor = hasMore ? encodeCursor(snap.scanId, offset + limit, limit) : null
    return {
      ...snap.template, items: slice, total: snap.views.length, nextCursor,
      page: {offset, limit, total: snap.views.length, hasMore},
    }
  }

  async function scan(ctx: Context, input: unknown, extra: {signal?: AbortSignal, internalTrigger?: 'manual' | 'poll', trustedActorId?: string} = {}): Promise<ExchangeScanView> {
    const parsed = parseExchangeScanRequest(input)
    if (!parsed.ok) {
      throw new ExchangeError(400, 'INVALID_INPUT', {
        path: parsed.error.path, next: 'Use logical scope/mappingId, optional cursor and limit 1..200 only; never send paths or poll overrides.',
        actions: ['fix-request-fields'],
      })
    }
    if (parsed.value.cursor !== undefined) {
      return pageFromCursor(ctx, parsed.value.cursor, parsed.value.limit, {
        ...(parsed.value.projectId !== undefined ? {projectId: String(parsed.value.projectId)} : {}),
        ...(parsed.value.versionId !== undefined ? {versionId: String(parsed.value.versionId)} : {}),
        ...(parsed.value.mappingId !== undefined ? {mappingId: parsed.value.mappingId} : {}),
      })
    }
    requireEnabled()
    const actor = await subjectOf(ctx, 'write', extra.trustedActorId ? {trustedActorId: extra.trustedActorId} : undefined)
    const {mapping, scope} = await resolveMapping(actor, {
      ...(parsed.value.mappingId !== undefined ? {mappingId: parsed.value.mappingId} : {}),
      ...(parsed.value.remoteKey !== undefined ? {remoteKey: parsed.value.remoteKey} : {}),
      ...(parsed.value.rootKey !== undefined ? {rootKey: parsed.value.rootKey} : {}),
      ...(parsed.value.projectId !== undefined ? {projectId: String(parsed.value.projectId)} : {}),
      ...(parsed.value.versionId !== undefined ? {versionId: String(parsed.value.versionId)} : {}),
      ...(parsed.value.repoId !== undefined ? {repoId: String(parsed.value.repoId)} : {}),
      ...(parsed.value.ref !== undefined ? {ref: parsed.value.ref} : {}),
    })
    const key = flightKeyFor(mapping.mappingId, scope)
    const existing = inFlight.get(key)
    if (existing) {
      const shared = await existing
      return {...shared, coalesced: true}
    }
    const promise = buildScan(ctx, parsed, {...extra, trustedActorId: String(actor)})
    inFlight.set(key, promise)
    try {
      return await promise
    } finally {
      if (inFlight.get(key) === promise) inFlight.delete(key)
    }
  }

  // ---- Selected private staging downloads ----

  function viewOfRecord(r: InternalDownloadRecord): ExchangeDownloadItemView {
    // Never return internal record directly; return the sanitized precomputed view.
    return structuredClone(r.view)
  }

  function safeRelInside(parentRel: string, fullRel: string): string | null {
    const p = normRel(parentRel), f = normRel(fullRel)
    const prefix = p ? p + '/' : ''
    if (!f.startsWith(prefix) || f.length <= prefix.length) return null
    const rel = f.slice(prefix.length)
    if (rel.includes('\\') || rel.startsWith('/') || /^[A-Za-z]:/.test(rel) || rel.includes(':')) return null
    const parts = rel.split('/')
    if (!parts.every(seg => seg && seg !== '.' && seg !== '..' && !seg.endsWith('.'))) return null
    return parts.join('/')
  }

  function assertContained(rootDir: string, target: string): void {
    const r = resolve(rootDir), t = resolve(target)
    const rf = process.platform === 'win32' ? r.toLowerCase() : r
    const tf = process.platform === 'win32' ? t.toLowerCase() : t
    if (tf === rf || !tf.startsWith(rf.endsWith(sep) ? rf : rf + sep)) throw new ExchangeError(422, 'OUT_OF_SCOPE', {next: 'Staging target escaped subject directory.'})
  }

  function moveVerified(src: string, dst: string): void {
    mkdirSync(dirname(dst), {recursive: true})
    try { renameSync(src, dst) } catch {
      copyFileSync(src, dst)
      try { rmSync(src, {force: true}) } catch { /* source temp removed best-effort */ }
    }
  }

  function subjectStagingRoot(actor: Id): string {
    return join(stagingBase, 'subjects', sha256Hex(String(actor)).slice(0, 32))
  }

  async function pullToPrivate(root: NormalizedApprovedRoot, relativePath: string, signal?: AbortSignal) {
    try {
      return await ports.adapter.pull(
        {remoteKey: root.remoteKey, rootKey: root.rootKey, relativePath},
        signal ? {signal} : {},
      )
    } catch (e) {
      const ae = adapterError(e)
      throw new ExchangeError(ae.status, ae.code, {
        retryable: ae.retryable, next: ae.next, message: ae.message, actions: ae.actions,
        ...(ae.reason !== undefined ? {reason: ae.reason} : {}),
        ...(ae.readOnly !== undefined ? {readOnly: ae.readOnly} : {}),
      })
    }
  }

  function findItemForDownload(itemKey: string, scopeKey: string): ClassifiedInboxItem | undefined {
    const live = latestItemsByScope.get(scopeKey)?.get(itemKey)
    if (live) return live
    const state = inboxStore.getState<ClassifiedInboxItem>(scopeKey)
    return state?.items.find(i => i.itemKey === itemKey)
  }

  function cancelledBatch(requestId: string): ExchangeDownloadBatchView {
    return {
      schemaVersion: 1, state: 'CANCELLED', cancelled: true, replayed: false, requestId,
      items: [], count: 0,
      next: 'Download cancelled before commit. No staging receipts or business state were written.',
      actions: ['start-new-download'],
    }
  }

  async function download(ctx: Context, input: unknown, extra: {signal?: AbortSignal} = {}): Promise<ExchangeDownloadBatchView> {
    const parsed = parseExchangeDownloadRequest(input)
    if (!parsed.ok) {
      throw new ExchangeError(400, 'INVALID_INPUT', {
        path: parsed.error.path,
        next: 'Select explicit itemIds from a current scan (1..20 unique items) with requestId and fixed exportFormat only.',
        actions: ['select-explicit-items'],
      })
    }
    const actor = await subjectOf(ctx, 'write')
    requireEnabled()
    const req = parsed.value
    const {mapping, scope, root} = await resolveMapping(actor, {
      ...(req.mappingId !== undefined ? {mappingId: req.mappingId} : {}),
      ...(req.remoteKey !== undefined ? {remoteKey: req.remoteKey} : {}),
      ...(req.rootKey !== undefined ? {rootKey: req.rootKey} : {}),
      projectId: String(req.projectId), versionId: String(req.versionId),
      ...(req.repoId !== undefined ? {repoId: String(req.repoId)} : {}),
      ...(req.ref !== undefined ? {ref: req.ref} : {}),
    })
    const fixedFormat = options.docsExportFormat ?? 'txt'
    if (req.exportFormat !== undefined && req.exportFormat !== fixedFormat) {
      throw new ExchangeError(422, 'OUT_OF_SCOPE', {reason: 'DOCS_EXPORT_FORMAT_FIXED', path: 'exportFormat', next: NEXT_MESSAGES.docsFixed, actions: ['use-fixed-export-format']})
    }

    const scopeKey = scopeKeyFor(mapping.mappingId, scope)
    const requestKey = JSON.stringify([String(actor), req.requestId])
    const requestDigest = sha256Hex(JSON.stringify({
      itemIds: [...req.itemIds].sort(), mappingId: mapping.mappingId, exportFormat: req.exportFormat ?? null,
      scope: {projectId: String(scope.projectId), versionId: String(scope.versionId), repoId: String(scope.repoId), ref: scope.ref},
    }))

    if (extra.signal?.aborted) return cancelledBatch(req.requestId)

    // Fast-path idempotent request replay BEFORE any remote transfer. Scope/access already re-checked above.
    const priorBatch = inboxStore.getDownloadBatch<InternalDownloadRecord>(requestKey)
    if (priorBatch) {
      if (priorBatch.requestDigest !== requestDigest) {
        throw new ExchangeError(409, 'CONFLICT', {
          reason: 'REQUEST_CONFLICT', path: 'requestId',
          next: 'This download requestId was already used with different itemIds or format. Use a fresh requestId for a new selection.',
          actions: ['new-request-id'],
        })
      }
      const items = priorBatch.records.map(r => viewOfRecord(r))
      return {
        schemaVersion: 1, state: 'STAGED', cancelled: false, replayed: true,
        requestId: req.requestId, items, count: items.length,
      }
    }

    // Resolve and pre-check every selected item before any download or Store write.
    const selected: ClassifiedInboxItem[] = []
    for (const id of req.itemIds) {
      const item = findItemForDownload(id, scopeKey)
      if (!item) {
        throw new ExchangeError(404, 'NOT_FOUND', {path: 'itemIds', reason: 'ITEM_NOT_IN_SCAN', next: NEXT_MESSAGES.selectCurrent, actions: ['refresh-inbox']})
      }
      if (item.limitExceeded || item.size > maxBytes) {
        throw new ExchangeError(422, 'LIMIT', {path: 'itemIds', next: NEXT_MESSAGES.limitItem, actions: ['narrow-scope', 'review-limits']})
      }
      if (item.status === 'CONFLICT' || item.downloadable === false) {
        throw new ExchangeError(409, 'CONFLICT', {path: 'itemIds', next: 'Resolve the item conflict or refresh scan before downloading. Existing files are never overwritten.', actions: ['refresh-inbox']})
      }
      selected.push(item)
    }
    const hasDocs = selected.some(i => i.entryKind === 'docs')
    const exporter = ports.getDocsExporter ? ports.getDocsExporter() : ports.docsExporter
    if (hasDocs && typeof exporter !== 'function') {
      throw new ExchangeError(422, 'UNCONFIGURED', {
        reason: 'DOCS_EXPORTER_UNCONFIGURED', path: 'itemIds',
        next: 'Configure a Host Docs fixed-format export provider before downloading Docs items; no bytes were fabricated or fetched.',
        actions: ['configure-docs-export', 'select-non-docs'],
      })
    }
    // Package total member preflight before pulling.
    for (const item of selected) {
      if (item.entryKind === 'package') {
        const members = item.memberFiles ?? []
        if (members.length === 0 || members.length > maxPackageFiles) {
          throw new ExchangeError(422, 'LIMIT', {next: 'Package has unsupported member count; narrow the package before downloading.', actions: ['narrow-scope']})
        }
        const totalBytes = members.reduce((s, m) => s + (m.size > 0 ? m.size : 0), 0)
        // WIRE: per-package total is capped at maxBytes (100 MiB default), never a multiplier of it.
        if (totalBytes > maxBytes) {
          throw new ExchangeError(422, 'LIMIT', {next: NEXT_MESSAGES.limitItem, actions: ['narrow-scope']})
        }
      }
    }

    // Prior E03 loose ledger from committed download records for this subject+scope.
    const priorRecords = inboxStore.listDownloads<InternalDownloadRecord>(String(actor), scopeKey)
    const ledgerById = new Map<string, Record<string, unknown>>()
    for (const r of priorRecords) if (r.looseEntry) ledgerById.set(String(r.looseEntry.itemId ?? ''), r.looseEntry)
    const looseLedger: Record<string, unknown>[] = [...ledgerById.values()]
    const looseIdentity = {
      tenant: 'tally-exchange', principal: String(actor), scope: {
        projectId: String(scope.projectId), versionId: String(scope.versionId), repoId: String(scope.repoId), ref: scope.ref,
      }, mappingVersion: String(mapping.revision), direction: 'inbox' as const, peer: 'gemini', packageId: 'pkgloose' + scopeKey.replace(/[^A-Za-z0-9]/g, '').slice(0, 16),
    }

    const subjRoot = subjectStagingRoot(actor)
    const attemptDir = join(subjRoot, 'batches', 'batch-' + randomUUID())
    const tempFiles: string[] = []
    const builtRecords: InternalDownloadRecord[] = []
    const rollbackLocal = () => {
      try { rmSync(attemptDir, {recursive: true, force: true}) } catch { /* best effort private cleanup */ }
      for (const p of tempFiles) {
        try { rmSync(p, {force: true}) } catch { /* already moved/removed */ }
      }
    }

    try {
      for (const item of selected) {
        if (extra.signal?.aborted) {
          rollbackLocal()
          return cancelledBatch(req.requestId)
        }

        if (item.entryKind === 'loose') {
          const pulled = await pullToPrivate(root, item.relativePath, extra.signal)
          tempFiles.push(pulled.localPath)
          if (extra.signal?.aborted) {
            rollbackLocal()
            return cancelledBatch(req.requestId)
          }
          if (item.sha256 && pulled.sha256 !== item.sha256.toLowerCase()) {
            throw new ExchangeError(409, 'STALE', {
              retryable: true, reason: 'REMOTE_CHANGED_SINCE_SCAN',
              next: 'Remote file content changed since scan; refresh scan and reselect the item.',
              actions: ['refresh-inbox'],
            })
          }
          if (pulled.bytes > maxBytes) throw new ExchangeError(422, 'LIMIT', {next: NEXT_MESSAGES.limitItem})

          const red = callElement('artifact.exchange', {
            state: {status: 'DISCOVERED', ledger: looseLedger},
            identity: {...looseIdentity, packageId: 'pkgl' + sha256Hex(item.itemKey).slice(0, 20)},
            attempt: looseLedger.length + 1,
            event: {
              type: 'loose-item', explicitSelection: true, relativePath: item.relativePath, name: item.name,
              contentSha256: pulled.sha256, revision: item.revision,
              ...(item.sourceId !== null ? {sourceId: item.sourceId} : {}),
            },
          }) as {receipt?: {kind?: string, itemId?: string, disposition?: 'reused' | 'new-revision' | 'created'}, newState: {ledger: Record<string, unknown>[]}}

          const disposition = red.receipt?.disposition ?? 'created'
          const looseEntry = red.newState.ledger.find(e => e.itemId === red.receipt?.itemId && e.kind === 'loose')
          if (looseEntry) looseLedger.push(looseEntry)

          const stagingId = 'stg_' + randomUUID().replace(/-/g, '').slice(0, 28)
          let localPath = pulled.localPath
          const priorMatch = disposition === 'reused' && red.receipt?.itemId
            ? priorRecords.find(r => r.looseEntry && r.looseEntry.itemId === red.receipt?.itemId)
            : undefined
          const reused = Boolean(priorMatch)
          if (priorMatch) {
            localPath = priorMatch.localPath
            try { rmSync(pulled.localPath, {force: true}) } catch { /* temp removed */ }
          } else {
            localPath = join(attemptDir, stagingId, item.name)
            moveVerified(pulled.localPath, localPath)
            assertContained(subjRoot, localPath)
          }
          const finalBytes = readFileSync(localPath)
          const finalSha = sha256Hex(finalBytes)
          if (finalSha !== pulled.sha256) throw new ExchangeError(422, 'INTEGRITY', {next: 'Local staging readback hash mismatch after move; do not trust staging.'})
          const view: ExchangeDownloadItemView = {
            stagingId, itemId: item.itemKey, entryKind: 'loose', status: 'STAGED',
            complete: true, verified: true, contentSha256: finalSha, sha256: finalSha, bytes: finalBytes.byteLength,
            trust: 'unverified', weakIdentity: item.weakIdentity, sourceId: item.sourceId,
            deduplicated: reused, ...(looseEntry || disposition ? {disposition} : {}), stagedAt: nowIso(),
          }
          builtRecords.push({stagingId, owner: String(actor), scopeKey, itemId: item.itemKey, status: 'STAGED', contentSha256: finalSha, localPath, ...(looseEntry ? {looseEntry} : {}), view, stagedAt: view.stagedAt})
          continue
        }

        if (item.entryKind === 'docs') {
          const exResult = await exporter!( {
            remoteKey: root.remoteKey, rootKey: root.rootKey, relativePath: item.relativePath,
            sourceId: item.sourceId, exportFormat: fixedFormat,
            ...(extra.signal ? {signal: extra.signal} : {}),
          })
          if (extra.signal?.aborted) { rollbackLocal(); return cancelledBatch(req.requestId) }
          const bytesBuf = typeof exResult.bytes === 'string' ? Buffer.from(exResult.bytes, 'utf8') : Buffer.from(exResult.bytes)
          if (bytesBuf.byteLength > maxBytes) throw new ExchangeError(422, 'LIMIT', {next: NEXT_MESSAGES.limitItem})
          const stagingId = 'stg_' + randomUUID().replace(/-/g, '').slice(0, 28)
          const localPath = join(attemptDir, stagingId, 'export.' + fixedFormat)
          assertContained(subjRoot, localPath)
          mkdirSync(dirname(localPath), {recursive: true})
          writeFileSync(localPath, bytesBuf)
          const onDisk = readFileSync(localPath)
          const digest = sha256Hex(onDisk)
          if (!onDisk.equals(bytesBuf)) throw new ExchangeError(422, 'INTEGRITY', {next: 'Exported Docs bytes changed during staging write.'})
          const driveId = exResult.driveId !== undefined ? exResult.driveId : item.sourceId
          const modifiedVersion = exResult.modifiedVersion !== undefined ? exResult.modifiedVersion : (item.modTime ?? null)
          const exportMeta = {
            exportFormat: fixedFormat, driveId: driveId ?? null, modifiedVersion: modifiedVersion ?? null,
            sourceRevision: item.modTime ?? null, contentSha256: digest, bytes: onDisk.byteLength,
          }
          const view: ExchangeDownloadItemView = {
            stagingId, itemId: item.itemKey, entryKind: 'docs-export', status: 'STAGED',
            complete: true, verified: true, contentSha256: digest, sha256: digest, bytes: onDisk.byteLength,
            trust: 'unverified', weakIdentity: item.weakIdentity, sourceId: item.sourceId, deduplicated: false,
            export: exportMeta, stagedAt: nowIso(),
          }
          builtRecords.push({stagingId, owner: String(actor), scopeKey, itemId: item.itemKey, status: 'STAGED', contentSha256: digest, localPath, view, stagedAt: view.stagedAt})
          continue
        }

        // Package selected: download only its member files into subject staging and verify manifest + READY.
        const members = (item.memberFiles ?? []).map(m => ({
          ...m, relInPkg: safeRelInside(item.relativePath, m.relativePath),
        }))
        if (members.some(m => m.relInPkg === null)) throw new ExchangeError(422, 'OUT_OF_SCOPE', {next: 'Package member path outside selected package directory.'})
        const stagingId = 'stg_' + randomUUID().replace(/-/g, '').slice(0, 28)
        const pkgRoot = join(attemptDir, stagingId, 'package')
        const stagedMembers: {relInPkg: string, localPath: string, bytes: number, sha256: string}[] = []
        let manifestText: string | null = null
        let readyValue: unknown = null
        let totalBytes = 0

        for (const m of members) {
          if (extra.signal?.aborted) { rollbackLocal(); return cancelledBatch(req.requestId) }
          const pulled = await pullToPrivate(root, m.relativePath, extra.signal)
          tempFiles.push(pulled.localPath)
          if (m.sha256 && pulled.sha256 !== m.sha256.toLowerCase()) {
            throw new ExchangeError(409, 'STALE', {retryable: true, next: 'Package member changed since scan; refresh scan and retry.', actions: ['refresh-inbox']})
          }
          totalBytes += pulled.bytes
          // Enforce WIRE per-package total cap on real cumulative pulled bytes as well.
          if (totalBytes > maxBytes) throw new ExchangeError(422, 'LIMIT', {next: NEXT_MESSAGES.limitItem, actions: ['narrow-scope']})
          const localPath = join(pkgRoot, ...String(m.relInPkg).split('/'))
          assertContained(pkgRoot, localPath)
          moveVerified(pulled.localPath, localPath)
          const disk = readFileSync(localPath)
          const diskSha = sha256Hex(disk)
          if (diskSha !== pulled.sha256) throw new ExchangeError(422, 'INTEGRITY', {next: 'Package member staging hash mismatch.'})
          stagedMembers.push({relInPkg: String(m.relInPkg), localPath, bytes: disk.byteLength, sha256: diskSha})
          if (m.relInPkg!.toLowerCase() === 'manifest.json') manifestText = disk.toString('utf8')
          if (m.relInPkg!.toLowerCase() === 'ready.json') {
            try { readyValue = JSON.parse(disk.toString('utf8')) } catch { readyValue = null }
          }
        }

        let check: {complete: boolean, verified: boolean, readyPresent: boolean, reason: string}
        if (!manifestText) {
          check = {complete: false, verified: false, readyPresent: readyValue !== null, reason: 'MISSING_MANIFEST_PARTIAL'}
        } else {
          try {
            const payload = stagedMembers
              .filter(m => m.relInPkg.toLowerCase() !== 'manifest.json' && m.relInPkg.toLowerCase() !== 'ready.json')
              .map(m => ({path: m.relInPkg, bytes: m.bytes, sha256: m.sha256}))
            const c = inspectExchangePackage({manifest: manifestText, files: payload, ready: readyValue})
            check = {complete: c.complete, verified: c.verified, readyPresent: c.readyPresent, reason: c.reason}
          } catch {
            check = {complete: false, verified: false, readyPresent: readyValue !== null, reason: 'MANIFEST_INVALID_PARTIAL'}
          }
        }
        const status: 'STAGED' | 'PARTIAL' = check.complete ? 'STAGED' : 'PARTIAL'
        const manifestHashPrefix = manifestText ? sha256Hex(Buffer.from(manifestText, 'utf8')) : sha256Hex(Buffer.from(stagedMembers.map(m => m.sha256).join(',')))
        const localPath = manifestText ? join(pkgRoot, 'manifest.json') : pkgRoot
        const view: ExchangeDownloadItemView = {
          stagingId, itemId: item.itemKey, entryKind: 'package', status,
          complete: check.complete, verified: check.complete && check.verified,
          readyPresent: check.readyPresent, contentSha256: manifestHashPrefix, sha256: manifestHashPrefix,
          bytes: totalBytes, trust: 'unverified', weakIdentity: item.weakIdentity, sourceId: item.sourceId,
          deduplicated: false, reason: check.reason, stagedAt: nowIso(),
        }
        builtRecords.push({stagingId, owner: String(actor), scopeKey, itemId: item.itemKey, status, contentSha256: manifestHashPrefix, localPath, view, stagedAt: view.stagedAt})
      }
    } catch (err) {
      rollbackLocal()
      const code = isObj(err) && typeof err.code === 'string' ? err.code : ''
      if (extra.signal?.aborted || code === 'CANCELLED') return cancelledBatch(req.requestId)
      throw err
    }

    if (extra.signal?.aborted) {
      rollbackLocal()
      return cancelledBatch(req.requestId)
    }

    try {
      const committed = inboxStore.commitDownloadBatch({
        requestKey, requestDigest, requestId: req.requestId, owner: String(actor), scopeKey,
        nowIso: nowIso(), records: builtRecords,
      })
      const items = committed.records.map(r => viewOfRecord(r as InternalDownloadRecord))
      return {
        schemaVersion: 1, state: 'STAGED', cancelled: false, replayed: committed.replayed,
        requestId: req.requestId, items, count: items.length,
      }
    } catch (e) {
      rollbackLocal()
      if (isObj(e) && e.code === 'REQUEST_CONFLICT') {
        throw new ExchangeError(409, 'CONFLICT', {reason: 'REQUEST_CONFLICT', path: 'requestId', next: 'This download requestId was used with different itemIds. Use a fresh requestId.', actions: ['new-request-id']})
      }
      throw e
    }
  }

  async function readDownloadedBytes(ctx: Context, stagingId: string, extra: {trustedActorId?: string} = {}): Promise<Buffer> {
    const actor = await subjectOf(ctx, 'read', extra.trustedActorId ? {trustedActorId: extra.trustedActorId} : undefined)
    const rec = inboxStore.getDownload<InternalDownloadRecord>(stagingId) as InternalDownloadRecord | null
    if (!rec || String(rec.owner) !== String(actor)) {
      throw new ExchangeError(404, 'NOT_FOUND', {next: 'Staging record was not found for this subject.', actions: ['list-own-downloads']})
    }
    try {
      const bytes = readFileSync(rec.localPath)
      if (sha256Hex(bytes) !== rec.contentSha256 && rec.view.entryKind !== 'package') {
        throw new ExchangeError(422, 'INTEGRITY', {next: 'Staged file hash changed since download; re-download from source.'})
      }
      return bytes
    } catch (e) {
      if (e instanceof ExchangeError) throw e
      throw new ExchangeError(404, 'NOT_FOUND', {next: 'Staged file no longer exists on Host; download again if still needed.', actions: ['retry-download']})
    }
  }

  async function pollControl(ctx: Context, input: unknown) {
    const parsed = parseExchangePollRequest(input)
    if (!parsed.ok) {
      throw new ExchangeError(400, 'INVALID_INPUT', {
        path: parsed.error.path, next: 'Use action start, stop or status with scope and mappingId; poll intervals are Host-governed.',
        actions: ['fix-request-fields'],
      })
    }
    const actor = await subjectOf(ctx, 'write')
    const action = parsed.value.action

    if (action === 'status') {
      const mappingId = parsed.value.mappingId ?? ''
      const key = pollingKeyFor({
        projectId: String(parsed.value.projectId ?? ''), versionId: String(parsed.value.versionId ?? ''),
        ...(parsed.value.repoId !== undefined ? {repoId: String(parsed.value.repoId)} : {}),
        ...(parsed.value.ref !== undefined ? {ref: parsed.value.ref} : {}),
      }, mappingId)
      // If mappingId was omitted, resolve from mapping table best-effort for status lookup.
      if (!mappingId && parsed.value.remoteKey && parsed.value.rootKey) {
        const list = mappingStore.list({projectId: parsed.value.projectId}).filter(m => m.remoteKey === parsed.value.remoteKey && m.rootKey === parsed.value.rootKey)
        if (list[0]) return statusViewFor(pollingKeyFor(list[0].scope, list[0].mappingId))
      }
      return statusViewFor(key)
    }

    requireEnabled()
    const {mapping, scope} = await resolveMapping(actor, {
      ...(parsed.value.mappingId !== undefined ? {mappingId: parsed.value.mappingId} : {}),
      ...(parsed.value.remoteKey !== undefined ? {remoteKey: parsed.value.remoteKey} : {}),
      ...(parsed.value.rootKey !== undefined ? {rootKey: parsed.value.rootKey} : {}),
      projectId: String(parsed.value.projectId), versionId: String(parsed.value.versionId),
      ...(parsed.value.repoId !== undefined ? {repoId: String(parsed.value.repoId)} : {}),
      ...(parsed.value.ref !== undefined ? {ref: parsed.value.ref} : {}),
    })
    const key = pollingKeyFor(scope, mapping.mappingId)
    if (action === 'stop') {
      poller.stop(key)
      const ac = pollAborts.get(key)
      pollAborts.delete(key)
      ac?.abort()
      return statusViewFor(key)
    }

    // Explicit user start: capture ONLY actor id and mapping reference (never cookie/CSRF). Each tick
    // re-verifies project access and mapping scope through scan -> authorizeProject before any I/O.
    const actorId = String(actor)
    const mappingId = mapping.mappingId
    const baseScope = {...scope}
    pollAborts.get(key)?.abort()
    const ac = new AbortController()
    pollAborts.set(key, ac)
    poller.start(key, () => scan({
      request: {method: 'POST', path: '/api/v1/continuity/exchange/scan', ...(options.origin ? {origin: options.origin} : {})},
      traceId: asId('poll-' + randomUUID()) ?? ('poll' as Id),
      actor: actorId as Id,
    }, {
      projectId: baseScope.projectId, versionId: baseScope.versionId, repoId: baseScope.repoId, ref: baseScope.ref,
      mappingId,
    }, {internalTrigger: 'poll', trustedActorId: actorId, signal: ac.signal}), options.pollMinIntervalMs)
    return statusViewFor(key)
  }

  function statusViewFor(key: string) {
    const st = poller.status(key)
    return {
      schemaVersion: 1 as const,
      enabled: st.enabled, running: st.running, lastStartedAt: st.lastStartedAt,
      minIntervalMs: st.minIntervalMs,
    }
  }

  function stopPolling(): void {
    for (const ac of pollAborts.values()) ac.abort()
    pollAborts.clear()
    poller.stopAll()
  }

  function pollingKey(scope: {projectId?: string, versionId?: string, repoId?: string, ref?: string}, mappingId: string): string {
    return pollingKeyFor(scope, mappingId)
  }

  return {scan, download, readDownloadedBytes, pollControl, poller, stopPolling, pollingKey}
}

export type ExchangeInboxService = ReturnType<typeof createExchangeInboxService>
