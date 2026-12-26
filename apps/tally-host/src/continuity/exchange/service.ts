import {createHash} from 'node:crypto'
import {Refusal, asId} from '../../ports/index.ts'
import type {Id, Context, Projects} from '../../ports/index.ts'
import type {SessionService} from '../../session/index.ts'
import type {Store} from '../../storage/store.ts'
import {createExchangeMappingStore, ExchangeStoreError} from '../../storage/exchange.ts'
import {
  parseExchangeProbeRequest, parseExchangeBindRequest, parseExchangeMappingDto,
} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import type {ExchangeMappingDto, ExchangeScope} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  normalizeApprovedRoots, rootIsReadOnly, isValidRemoteTargetString, RcloneAdapterError,
} from '../../adapters/rclone/index.ts'
import type {ApprovedRcloneRoot, NormalizedApprovedRoot, RcloneAdapter} from '../../adapters/rclone/index.ts'

// R8.2 T01 Drive configuration & Host wiring service. All I/O and authorization ports are injected;
// actor comes from sessions (or trusted ctx.actor in direct unit tests), never from request fields.

export type ExchangeServicePorts = {
  store: Store
  projects: Pick<Projects, 'find' | 'versions' | 'access'>
  sessions?: Pick<SessionService, 'live' | 'writer'> | undefined
  adapter: RcloneAdapter
  roots?: readonly ApprovedRcloneRoot[] | undefined
  clock?: (() => string) | undefined
}

export type ExchangeServiceOptions = {
  origin?: string | undefined
  trustedOrigins?: readonly string[] | undefined
  enabled?: boolean | undefined
}

export type ExchangeCompositionPorts = {
  store: Store
  projects: Pick<Projects, 'find' | 'versions' | 'access'>
  sessions?: Pick<SessionService, 'live' | 'writer'> | undefined
  adapter?: RcloneAdapter | undefined
  roots?: readonly ApprovedRcloneRoot[] | undefined
  enabled?: boolean | undefined
  origin?: string | undefined
  clock?: (() => string) | undefined
}

type ProblemOpts = {
  retryable?: boolean | undefined
  next?: string | undefined
  message?: string | undefined
  actions?: string[] | undefined
  path?: string | undefined
  reason?: string | undefined
  readOnly?: boolean | undefined
}

export class ExchangeError extends Refusal {
  readonly next: string
  readonly safeMessage: string
  readonly reason?: string | undefined
  readonly readOnly?: boolean | undefined

  constructor(status: number, code: string, options: ProblemOpts = {}) {
    const next = options.next ?? DEFAULT_NEXT
    const actions = (options.actions ?? ['retry']).map(a => asId(a) ?? ('retry' as Id))
    super(status, code, {
      retryable: options.retryable ?? false,
      actions,
      ...(options.path !== undefined ? {path: options.path} : {}),
    })
    this.name = 'ExchangeError'
    this.next = next
    this.safeMessage = options.message ?? next
    if (options.reason !== undefined) this.reason = options.reason
    if (options.readOnly !== undefined) this.readOnly = options.readOnly
  }
}

const DEFAULT_NEXT = 'Review the exchange configuration for this project scope and retry.'
const sha256Hex = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')
const pairKey = (remoteKey: string, rootKey: string) => JSON.stringify([remoteKey, rootKey])

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

function originTrusted(ctx: Context, options: ExchangeServiceOptions, write: boolean): boolean {
  const trusted = [options.origin, ...(options.trustedOrigins ?? [])].filter((x): x is string => typeof x === 'string' && x.length > 0)
  if (!trusted.length) return true
  const sent = ctx.request.origin
  if (sent === undefined) return !write
  return trusted.includes(sent)
}

function invalidInput(path: string): ExchangeError {
  return new ExchangeError(400, 'INVALID_INPUT', {
    path: path && path !== '$' ? path : undefined,
    reason: 'INVALID_INPUT',
    next: 'Send only the documented logical scope and key fields; do not send paths, executables, commands, connection strings or actor claims.',
    message: 'Invalid exchange request fields.',
    actions: ['fix-request-fields'],
  })
}

function storeFailure(e: ExchangeStoreError): ExchangeError {
  switch (e.code) {
    case 'REQUEST_CONFLICT':
      return new ExchangeError(409, 'CONFLICT', {reason: 'REQUEST_CONFLICT', path: 'requestId', next: 'This requestId was already used with a different request body. Use a fresh requestId for a new change.', actions: ['new-request-id', 'refresh-mappings']})
    case 'REVISION_CONFLICT':
      return new ExchangeError(409, 'CONFLICT', {reason: 'REVISION_CONFLICT', path: 'revision', next: 'Refresh exchange mappings and retry with the latest revision.', actions: ['refresh-mappings']})
    case 'MAPPING_EXISTS':
      return new ExchangeError(409, 'CONFLICT', {reason: 'MAPPING_EXISTS', path: 'mappingId', next: 'A mapping already exists for this scope, direction and root. Pass its mappingId and current revision to update it.', actions: ['refresh-mappings']})
    case 'MAPPING_SCOPE_MISMATCH':
      return new ExchangeError(409, 'OUT_OF_SCOPE', {reason: 'MAPPING_SCOPE_MISMATCH', path: 'mappingId', next: 'This mapping belongs to another project, version or repository. Select a mapping for the current scope or bind a new one.', actions: ['choose-scope-mapping', 'refresh-mappings']})
    case 'MAPPING_NOT_FOUND':
      return new ExchangeError(404, 'NOT_FOUND', {reason: 'MAPPING_NOT_FOUND', path: 'mappingId', next: 'Refresh the mapping list for this project and select an existing mapping.', actions: ['refresh-mappings']})
    default:
      return new ExchangeError(e.status >= 400 && e.status < 600 ? e.status : 503, 'SOURCE_UNAVAILABLE', {
        retryable: true, next: 'Retry the configuration read after the Store becomes available.', actions: ['retry'],
      })
  }
}

export function createExchangeService(ports: ExchangeServicePorts, options: ExchangeServiceOptions = {}) {
  const mappingStore = createExchangeMappingStore(ports.store)
  const roots: NormalizedApprovedRoot[] = ports.roots
    ? normalizeApprovedRoots({roots: ports.roots})
    : normalizeApprovedRoots({roots: ports.adapter.roots})
  const rootMap = new Map<string, NormalizedApprovedRoot>()
  for (const r of roots) rootMap.set(pairKey(r.remoteKey, r.rootKey), r)
  const enabled = options.enabled !== false
  const nowIso = () => {
    const raw = ports.clock ? ports.clock() : new Date().toISOString()
    return Number.isNaN(Date.parse(raw)) ? new Date().toISOString() : raw
  }

  async function subjectOf(ctx: Context, mode: 'read' | 'write'): Promise<Id> {
    if (ports.sessions) {
      const held = mode === 'write' ? await ports.sessions.writer(ctx) : await ports.sessions.live(ctx)
      const id = asId(held?.account?.accountId)
      if (!id) throw new Refusal(401, 'SESSION_REQUIRED', {actions: ['login' as Id]})
      return id
    }
    if (!originTrusted(ctx, options, mode === 'write')) {
      throw new ExchangeError(403, 'FORBIDDEN', {reason: 'ORIGIN_REFUSED', next: 'Use the Host web origin for exchange requests.', actions: ['reload-page']})
    }
    const id = asId(ctx.actor)
    if (!id) throw new Refusal(401, 'SESSION_REQUIRED', {actions: ['login' as Id]})
    return id
  }

  function requireEnabled(): void {
    if (!enabled) {
      throw new ExchangeError(503, 'EXCHANGE_DISABLED', {
        next: 'The exchange feature is disabled on this Host. Existing continuity import and handoff copy/paste remain available.',
        message: 'Exchange feature is disabled.', actions: ['use-continuity-handoff'],
      })
    }
  }

  async function authorizeScope(actor: Id, raw: {projectId: string, versionId: string, repoId?: string, ref?: string}, needWrite: boolean) {
    const project = await ports.projects.find(raw.projectId as Id)
    if (!project) throw new ExchangeError(404, 'NOT_FOUND', {path: 'projectId', next: 'Select an existing project you can access.', actions: ['choose-project']})
    const access = await ports.projects.access(raw.projectId as Id, actor)
    if (access === null || access === undefined) {
      throw new ExchangeError(404, 'NOT_FOUND', {path: 'projectId', next: 'You do not have access to this project. Ask a project owner for access.', actions: ['request-project-access']})
    }
    if (needWrite && access !== 'write') {
      throw new ExchangeError(403, 'FORBIDDEN', {
        reason: 'PROJECT_WRITE_REQUIRED', path: 'projectId',
        next: 'Project write permission is required to save an exchange mapping. Read-only members can run test connection.',
        actions: ['request-write-access', 'probe-only'],
      })
    }
    const versions = await ports.projects.versions(raw.projectId as Id)
    if (!versions.some(v => String(v.versionId) === raw.versionId)) {
      throw new ExchangeError(422, 'VERSION_UNKNOWN', {path: 'versionId', reason: 'VERSION_UNKNOWN', next: 'Select a version that belongs to this project, then retry.', actions: ['select-project-version']})
    }
    const binding = project.binding ?? null
    const bindingRepoId = binding && binding.repoId ? String(binding.repoId) : ''
    const reqRepoId = raw.repoId !== undefined ? String(raw.repoId) : ''
    if (bindingRepoId && reqRepoId && bindingRepoId !== reqRepoId) {
      throw new ExchangeError(422, 'OUT_OF_SCOPE', {reason: 'REPOSITORY_OUT_OF_SCOPE', path: 'repoId', next: 'Use the repository bound to this project or unbind the repository first through project settings.', actions: ['use-project-repository']})
    }
    const repoId = reqRepoId || bindingRepoId
    if (!repoId) throw invalidInput('repoId')
    const ref = raw.ref ?? 'main'
    const scope: ExchangeScope = {projectId: raw.projectId as Id, versionId: raw.versionId as Id, repoId: repoId as Id, ref}
    return {scope, project, access}
  }

  function rootAllowedFor(root: NormalizedApprovedRoot, scope: ExchangeScope): boolean {
    if (root.allowedProjectIds !== undefined && !root.allowedProjectIds.includes(String(scope.projectId))) return false
    if (root.allowedVersionIds !== undefined && !root.allowedVersionIds.includes(String(scope.versionId))) return false
    return true
  }

  function rootOrThrow(remoteKey: string, rootKey: string): NormalizedApprovedRoot {
    const root = rootMap.get(pairKey(remoteKey, rootKey))
    if (!root || !isValidRemoteTargetString(root.target)) {
      throw new ExchangeError(422, 'UNCONFIGURED', {
        reason: 'ROOT_NOT_APPROVED', path: 'rootKey',
        next: 'Choose an approved remoteKey and rootKey from the Host exchange options, or ask the Host operator to approve this root.',
        actions: ['refresh-options', 'approve-host-root'],
      })
    }
    return root
  }

  function viewOf(dto: ExchangeMappingDto): ExchangeMappingDto {
    const root = rootMap.get(pairKey(dto.remoteKey, dto.rootKey))
    const ro = root ? rootIsReadOnly(root) : true
    const candidate = {
      ...dto,
      readOnly: ro,
      accessMode: ro ? 'readonly' as const : 'readwrite' as const,
      label: root ? root.label : dto.label,
      external: root ? root.external : dto.external,
    }
    const parsed = parseExchangeMappingDto(candidate)
    if (!parsed.ok) throw new ExchangeError(500, 'INTERNAL', {next: DEFAULT_NEXT, actions: ['retry']})
    return parsed.value
  }

  async function probe(ctx: Context, input: unknown, extra: {signal?: AbortSignal, timeoutMs?: number} = {}) {
    const parsed = parseExchangeProbeRequest(input)
    if (!parsed.ok) throw invalidInput(parsed.error.path)
    const actor = await subjectOf(ctx, 'write')
    requireEnabled()
    const {scope} = await authorizeScope(actor, parsed.value, false)

    let remoteKey = parsed.value.remoteKey
    let rootKey = parsed.value.rootKey
    if (parsed.value.mappingId !== undefined) {
      const stored = mappingStore.getById(parsed.value.mappingId)
      if (!stored) throw new ExchangeError(404, 'NOT_FOUND', {path: 'mappingId', next: 'Refresh exchange mappings and select an existing mapping.', actions: ['refresh-mappings']})
      const mapAccess = await ports.projects.access(stored.scope.projectId, actor)
      if (mapAccess === null || mapAccess === undefined) throw new ExchangeError(404, 'NOT_FOUND', {next: 'Select a mapping from a project you can access.', actions: ['refresh-mappings']})
      if (String(stored.scope.projectId) !== String(scope.projectId) || String(stored.scope.versionId) !== String(scope.versionId)
        || String(stored.scope.repoId) !== String(scope.repoId)) {
        throw new ExchangeError(409, 'OUT_OF_SCOPE', {
          reason: 'MAPPING_SCOPE_MISMATCH', path: 'mappingId',
          next: 'This mapping belongs to another project, version or repository. Use a mapping bound to the current project and version.',
          actions: ['choose-scope-mapping'],
        })
      }
      if (remoteKey !== undefined && (remoteKey !== stored.remoteKey || rootKey !== stored.rootKey)) {
        throw new ExchangeError(409, 'CONFLICT', {reason: 'MAPPING_REFERENCE_MISMATCH', path: 'mappingId', next: 'remoteKey/rootKey do not match the referenced mapping. Omit keys to use the saved mapping reference or correct them.', actions: ['use-saved-reference']})
      }
      remoteKey = stored.remoteKey
      rootKey = stored.rootKey
    }
    if (!remoteKey || !rootKey) throw invalidInput('remoteKey')
    const root = rootOrThrow(remoteKey, rootKey)
    if (!rootAllowedFor(root, scope)) {
      throw new ExchangeError(422, 'OUT_OF_SCOPE', {reason: 'ROOT_NOT_APPROVED', path: 'rootKey', next: 'This approved root is not enabled for the selected project or version.', actions: ['choose-approved-root']})
    }

    try {
      const res = await ports.adapter.probe({
        remoteKey: root.remoteKey, rootKey: root.rootKey,
        ...(extra.timeoutMs !== undefined ? {timeoutMs: extra.timeoutMs} : {}),
      }, {...(extra.signal !== undefined ? {signal: extra.signal} : {}), ...(extra.timeoutMs !== undefined ? {timeoutMs: extra.timeoutMs} : {})})
      // Explicit field projection: never serialize adapter plan, argv, executable, remote target or local paths.
      return {
        schemaVersion: 1 as const,
        ok: true as const,
        remoteKey: root.remoteKey,
        rootKey: root.rootKey,
        version: res.version,
        capabilities: [...res.capabilities],
        policy: {accessMode: res.policy.accessMode, readOnly: res.policy.readOnly, canRead: res.policy.canRead, canWrite: res.policy.canWrite},
        readOnly: res.readOnly,
        accessMode: res.accessMode,
      }
    } catch (e) {
      if (e instanceof ExchangeError || e instanceof Refusal) throw e
      if (e instanceof RcloneAdapterError) {
        throw new ExchangeError(e.status, e.code, {
          retryable: e.retryable, next: e.next, message: e.message, actions: e.actions,
          ...(e.reason !== undefined ? {reason: e.reason} : {}),
          ...(e.readOnly !== undefined ? {readOnly: e.readOnly} : {}),
        })
      }
      throw new ExchangeError(503, 'UNKNOWN_REMOTE', {retryable: true, next: 'Run read-only probe again to check remote connectivity and remote state.', actions: ['probe-remote', 'retry']})
    }
  }

  async function bind(ctx: Context, input: unknown) {
    const parsed = parseExchangeBindRequest(input)
    if (!parsed.ok) throw invalidInput(parsed.error.path)
    const actor = await subjectOf(ctx, 'write')
    requireEnabled()
    const b = parsed.value
    const {scope} = await authorizeScope(actor, b, true)
    const root = rootOrThrow(b.remoteKey, b.rootKey)
    if (!rootAllowedFor(root, scope)) {
      throw new ExchangeError(422, 'OUT_OF_SCOPE', {reason: 'ROOT_NOT_APPROVED', path: 'rootKey', next: 'This approved root is restricted to other projects or versions. Choose a root approved for this scope.', actions: ['choose-approved-root']})
    }
    const readOnly = rootIsReadOnly(root)
    if (readOnly && b.direction === 'outbox') {
      throw new ExchangeError(422, 'DENIED', {
        reason: 'READ_ONLY', readOnly: true, path: 'direction',
        next: 'This root is a read-only external directory. Bind it with direction inbox for reading, or choose a read/write root for outbox.',
        actions: ['use-inbox-direction', 'choose-writable-root'],
      })
    }

    const safeSeg = (s: string) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(s) && !s.endsWith('.') && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s)
    const configuredPk = root.projectKeys?.[String(scope.projectId)]
    const pk = configuredPk && safeSeg(configuredPk) ? configuredPk : 'p-' + sha256Hex(String(scope.projectId)).slice(0, 16)
    const vk = 'v-' + sha256Hex(String(scope.versionId)).slice(0, 16)
    const relativeRoot = `AgentExchange/${pk}/${vk}/${b.direction}`

    const requestDigest = sha256Hex(JSON.stringify({
      direction: b.direction, mappingId: b.mappingId ?? null, pollEnabled: b.pollEnabled,
      remoteKey: b.remoteKey, rootKey: b.rootKey, revision: b.revision, scope: {
        projectId: String(scope.projectId), versionId: String(scope.versionId), repoId: String(scope.repoId), ref: scope.ref,
      },
    }))
    const requestKey = JSON.stringify([String(actor), b.requestId])
    try {
      const committed = mappingStore.commitBind({
        owner: String(actor), requestKey, requestDigest, requestId: b.requestId,
        expectedRevision: b.revision,
        ...(b.mappingId !== undefined ? {mappingId: b.mappingId} : {}),
        scope, direction: b.direction, remoteKey: root.remoteKey, rootKey: root.rootKey, nowIso: nowIso(),
        build: (current, mappingId, now) => ({
          schemaVersion: 1, mappingId, scope,
          remoteKey: root.remoteKey, rootKey: root.rootKey, direction: b.direction, pollEnabled: b.pollEnabled,
          accessMode: readOnly ? 'readonly' : 'readwrite', readOnly, external: root.external,
          label: root.label, relativeRoot,
          revision: current ? current.revision + 1 : 1,
          createdAt: current ? current.createdAt : now, updatedAt: now,
        }),
      })
      return viewOf(committed.mapping)
    } catch (e) {
      if (e instanceof ExchangeStoreError) throw storeFailure(e)
      throw e
    }
  }

  async function listMappings(ctx: Context, query: unknown) {
    if (!isObj(query)) throw invalidInput('query')
    for (const k of Object.keys(query)) if (!['projectId', 'versionId', 'mappingId'].includes(k)) throw invalidInput(k)
    const actor = await subjectOf(ctx, 'read')
    const projectId = query.projectId === undefined ? undefined : String(query.projectId)
    const versionId = query.versionId === undefined ? undefined : String(query.versionId)
    const mappingId = query.mappingId === undefined ? undefined : String(query.mappingId)
    if (projectId !== undefined) {
      const project = await ports.projects.find(projectId as Id)
      if (!project) throw new ExchangeError(404, 'NOT_FOUND', {next: 'Select a project you can access.', actions: ['choose-project']})
      const access = await ports.projects.access(projectId as Id, actor)
      if (access === null || access === undefined) throw new ExchangeError(404, 'NOT_FOUND', {next: 'You do not have access to this project.', actions: ['request-project-access']})
      if (versionId !== undefined) {
        const versions = await ports.projects.versions(projectId as Id)
        if (!versions.some(v => String(v.versionId) === versionId)) {
          throw new ExchangeError(422, 'VERSION_UNKNOWN', {path: 'versionId', next: 'Select a version belonging to this project.', actions: ['select-project-version']})
        }
      }
    }

    const rows = mappingStore.list({
      ...(projectId !== undefined ? {projectId} : {}),
      ...(versionId !== undefined ? {versionId} : {}),
      ...(mappingId !== undefined ? {mappingId} : {}),
    })
    const items: ExchangeMappingDto[] = []
    const checkedProjects = new Map<string, boolean>()
    for (const row of rows) {
      const pid = String(row.scope.projectId)
      let visible = checkedProjects.get(pid)
      if (visible === undefined) {
        const p = await ports.projects.find(row.scope.projectId)
        const a = p ? await ports.projects.access(row.scope.projectId, actor) : null
        visible = Boolean(p && a !== null && a !== undefined)
        checkedProjects.set(pid, visible)
      }
      if (!visible) continue
      const versions = await ports.projects.versions(row.scope.projectId)
      if (!versions.some(v => String(v.versionId) === String(row.scope.versionId))) continue
      items.push(viewOf(row))
    }
    return {items}
  }

  async function listOptions(ctx: Context, query: unknown) {
    if (!isObj(query)) throw invalidInput('query')
    for (const k of Object.keys(query)) if (!['projectId', 'versionId'].includes(k)) throw invalidInput(k)
    const actor = await subjectOf(ctx, 'read')
    let scope: ExchangeScope | null = null
    if (query.projectId !== undefined) {
      const projectId = String(query.projectId)
      const project = await ports.projects.find(projectId as Id)
      if (!project) throw new ExchangeError(404, 'NOT_FOUND', {next: 'Select a project you can access.', actions: ['choose-project']})
      const access = await ports.projects.access(projectId as Id, actor)
      if (access === null || access === undefined) throw new ExchangeError(404, 'NOT_FOUND', {next: 'You do not have access to this project.', actions: ['request-project-access']})
      const versionId = query.versionId !== undefined ? String(query.versionId) : String((await ports.projects.versions(projectId as Id))[0]?.versionId ?? '')
      const versions = await ports.projects.versions(projectId as Id)
      if (versionId && !versions.some(v => String(v.versionId) === versionId)) {
        throw new ExchangeError(422, 'VERSION_UNKNOWN', {path: 'versionId', next: 'Select a version belonging to this project.', actions: ['select-project-version']})
      }
      const bindingRepo = project.binding?.repoId ? String(project.binding.repoId) : 'repo'
      scope = {projectId: projectId as Id, versionId: (versionId || 'version') as Id, repoId: bindingRepo as Id, ref: 'main'}
    }
    const items = roots
      .filter(r => !scope || rootAllowedFor(r, scope))
      .map(r => ({
        remoteKey: r.remoteKey, rootKey: r.rootKey, label: r.label,
        readOnly: rootIsReadOnly(r), accessMode: rootIsReadOnly(r) ? 'readonly' as const : 'readwrite' as const,
        external: r.external,
      }))
    return {enabled, items}
  }

  const api: {
    probe: typeof probe
    bind: typeof bind
    listMappings: typeof listMappings
    listOptions: typeof listOptions
    compositionPorts?: ExchangeCompositionPorts | undefined
  } = {probe, bind, listMappings, listOptions}
  // Non-enumerable trusted composition ports let exchangeRoutes mount T04 context endpoints inside
  // registerRoutes without editing routes/index.ts. Client JSON serialization never sees this.
  Object.defineProperty(api, 'compositionPorts', {
    enumerable: false,
    value: {
      store: ports.store, projects: ports.projects,
      ...(ports.sessions ? {sessions: ports.sessions} : {}),
      adapter: ports.adapter, roots,
      enabled,
      ...(options.origin !== undefined ? {origin: options.origin} : {}),
      ...(ports.clock ? {clock: ports.clock} : {}),
    } satisfies ExchangeCompositionPorts,
  })
  return api
}

export type ExchangeService = ReturnType<typeof createExchangeService>
