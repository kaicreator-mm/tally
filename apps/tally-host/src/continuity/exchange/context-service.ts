import {createHash} from 'node:crypto'
import {Buffer} from 'node:buffer'

import {Refusal, asId} from '../../ports/index.ts'
import type {Id, Context, Projects, Repositories} from '../../ports/index.ts'
import type {SessionService} from '../../session/index.ts'
import type {Store} from '../../storage/store.ts'
import {
  parseScope, parseEvidence,
} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import type {Scope, TaskKey, Ref} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  parseExchangeContextPreviewRequest, parseExchangeContextQuery, parseExchangeContextVerifyRequest,
} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import type {
  ExchangeContextPreviewRequest, ExchangeContextQueryRequest, ExchangeContextVerifyRequest,
} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  buildHandoffPackage, handoffPlanDigest, normalizeHandoffWriteSet, normalizeHandoffLang, redactHandoffText,
  renderHandoffPackageFromContext,
} from '../../../../../packages/tally-engineering-business/src/continuity/handoff.ts'
import type {HandoffPackage, HandoffCriterionInput} from '../../../../../packages/tally-engineering-business/src/continuity/handoff.ts'
import {
  evaluateCommitFreshness, selectContextEvidence, historyModeBanner, decorateHandoffPackageForPinnedContext,
  HISTORICAL_COMMIT_GAP,
} from '../../../../../packages/tally-engineering-business/src/continuity/exchange-context.ts'
import type {ContextEvidenceInput, ContextEvidenceSelection} from '../../../../../packages/tally-engineering-business/src/continuity/exchange-context.ts'
import {createFetchTransport} from '../../adapters/github/transport.ts'
import {createGithubCommitContextReader} from '../../adapters/github/commit-context.ts'
import type {GithubCommitContextReader, GithubTreeContext} from '../../adapters/github/commit-context.ts'
import type {GithubReadPort, GithubComparison, Transport} from '../../adapters/github/ports.ts'
import {createContinuityStore, scopeKeyOf} from '../store.ts'
import {ExchangeError} from './service.ts'
import {createExchangeContextStore} from './context-store.ts'
import type {StoredExchangeContextPreview} from './context-store.ts'

// R8.2 T04 GitHub commit-bound handoff & previewable context service.
// Accepts an existing commit/push receipt or explicit manual commit/ref selection; ALWAYS verifies
// repo/ref/head/commit/tree through read-only GitHub GETs before building R8.1 Handoff and context.
// Never pushes, never uploads, never runs material/hooks, never touches local worktree files, and
// never advances Snapshot revisions or dispatches attempts. All remote I/O happens outside Store tx.

type MaybePromise<T> = T | Promise<T>

export type ContextTaskSpec = {
  taskKey: TaskKey
  title?: string
  goal?: string
  writeSet?: readonly string[]
  dependsOn?: readonly TaskKey[]
  criteria?: readonly HandoffCriterionInput[]
  acceptance?: readonly string[]
  commandIds?: readonly string[]
  rev?: number
  planDigest?: string
}

export type GithubReadLike = {
  head?: (repo: string, ref: string) => Promise<unknown>
  commit?: (repo: string, sha: string) => Promise<unknown>
  compare?: (repo: string, base: string, head: string) => Promise<unknown>
  tree?: (repo: string, sha: string) => Promise<unknown>
  readHead?: (repo: string, ref: string) => Promise<unknown>
  readCommit?: (repo: string, sha: string) => Promise<unknown>
  readTree?: (repo: string, sha: string) => Promise<unknown>
  readCompare?: (repo: string, base: string, head: string) => Promise<unknown>
}

export type ExchangeContextPorts = {
  store: Store
  projects: Pick<Projects, 'find' | 'versions' | 'access'>
  repositories?: Pick<Repositories, 'find'> | undefined
  sessions?: Pick<SessionService, 'live' | 'writer'> | undefined
  githubTransport?: Transport | undefined
  githubRead?: GithubReadPort | GithubReadLike | undefined
  reader?: GithubCommitContextReader | GithubReadLike | undefined
  resolveTasks?: ((subject: Id, scope: Scope) => MaybePromise<readonly ContextTaskSpec[]>) | undefined
  resolveTask?: ((subject: Id, scope: Scope, taskKey: TaskKey) => MaybePromise<ContextTaskSpec | null>) | undefined
  listEvidence?: ((subject: Id, scope: Scope, taskKey?: TaskKey) => MaybePromise<readonly ContextEvidenceInput[]>) | undefined
  canReadRef?: ((subject: Id, ref: Ref) => MaybePromise<boolean>) | undefined
  repositorySlug?: ((scope: Scope) => MaybePromise<string | null>) | undefined
  clock?: (() => string) | undefined
}

export type ExchangeContextOptions = {
  origin?: string | undefined
  trustedOrigins?: readonly string[] | undefined
  enabled?: boolean | undefined
  readerOptions?: {timeoutMs?: number | undefined, maxAttempts?: number | undefined} | undefined
}

type ExtraCallOpts = {signal?: AbortSignal | undefined}

type GitReadOk<T> = {ok: true, value: T}
type GitReadFail = {ok: false, reason: string, retryable: boolean, status: number | null}
type GitReadResult<T> = GitReadOk<T> | GitReadFail

type CommitFileMeta = {path: string, status: string, previousPath: string | null, additions: number, deletions: number}
type CommitInfo = {
  sha: string
  treeSha: string
  parentShas: string[]
  messageSummary: string
  messageDigest: string
  committedAt: string | null
  files: CommitFileMeta[]
  filesTruncated: boolean
}
type CompareInfo = {
  status: string
  aheadBy: number
  behindBy: number
  mergeBaseSha: string | null
}

type AuditEntry = {method: 'GET', path: string, status: number | null}

type GitClient = {
  readHead: (slug: string, ref: string) => Promise<GitReadResult<string>>
  readCommit: (slug: string, sha: string) => Promise<GitReadResult<CommitInfo>>
  readTree: (slug: string, treeSha: string) => Promise<GitReadResult<{sha: string, entryCount: number, truncated: boolean}>>
  readCompare: (slug: string, base: string, head: string) => Promise<GitReadResult<CompareInfo>>
}

const OWNER_REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9_.-]+$/
const HEX64 = /^[a-f0-9]{64}$/
const sha256Hex = (b: string) => createHash('sha256').update(b, 'utf8').digest('hex')
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

function canonicalize(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonicalize)
  if (v !== null && typeof v === 'object') {
    const rec = v as Record<string, unknown>, out: Record<string, unknown> = {}
    for (const k of Object.keys(rec).sort()) if (rec[k] !== undefined) out[k] = canonicalize(rec[k])
    return out
  }
  return v === undefined ? null : v
}
const canonicalJson = (v: unknown) => JSON.stringify(canonicalize(v))

function normSlug(v: string): string | null {
  if (!OWNER_REPO.test(v)) return null
  const [owner = '', name = ''] = v.split('/')
  if (name === '.' || name === '..' || name.includes('..')) return null
  return owner.toLowerCase() + '/' + name
}

function cancelledError(): ExchangeError {
  return new ExchangeError(409, 'CANCELLED', {
    reason: 'CONTEXT_PREVIEW_CANCELLED', retryable: true,
    next: '预览已取消；未写入 handoff、预览登记或 Snapshot 记录。准备好后可重新发起预览。',
    actions: ['retry-context-preview'],
  })
}

const NEXT = {
  invalid: '仅传 projectId/versionId/repoId/ref、可选 taskKey、已推送 commit 或 pushReceipt、historyMode、revision 与 requestId；不要传路径、命令或验证声明。',
  refresh: '刷新项目绑定仓库与分支信息，确认引用属于当前主体后再重试。',
  notFound: '确认预览 ID 属于当前项目、版本与分支作用域且当前账号有项目访问权限。',
  headMoved: '远端分支 HEAD 已移动：默认不导出漂移结果。请重新按最新提交生成，或显式设置 historyMode:true 固定历史提交。',
  regenOrHistory: ['regenerate-context', 'use-history-mode'],
  retryGh: 'GitHub 只读回读暂时失败；确认网络或凭据可用后重试（不会自动推送或上传）。',
}

function invalidError(path?: string): ExchangeError {
  return new ExchangeError(400, 'INVALID_INPUT', {
    ...(path && path !== '$' ? {path} : {}),
    reason: 'INVALID_INPUT', next: NEXT.invalid, actions: ['fix-request-fields'],
  })
}

function ghFailure(r: {reason: string, retryable: boolean, status: number | null}, signal?: AbortSignal): ExchangeError {
  if (signal?.aborted) return cancelledError()
  if (r.reason === 'UNAUTHORIZED') {
    return new ExchangeError(403, 'DENIED', {reason: 'GITHUB_UNAUTHORIZED', retryable: false, next: 'Host GitHub credential is missing or expired; ask the Host operator to configure read access.', actions: ['configure-github-auth']})
  }
  if (r.reason === 'FORBIDDEN') {
    return new ExchangeError(403, 'DENIED', {reason: 'GITHUB_FORBIDDEN', retryable: false, next: 'Host credential lacks read permission for this repository; check repository access.', actions: ['check-repo-permission']})
  }
  if (r.reason === 'RATE_LIMITED') {
    return new ExchangeError(503, 'SOURCE_UNAVAILABLE', {reason: 'GITHUB_RATE_LIMITED', retryable: true, next: 'GitHub rate limit reached; retry later or configure Host GitHub read credential.', actions: ['retry-later']})
  }
  return new ExchangeError(503, 'SOURCE_UNAVAILABLE', {
    reason: r.reason || 'GITHUB_UNAVAILABLE', retryable: r.retryable, next: NEXT.retryGh, actions: ['retry-context-preview'],
  })
}

function escapeMd(s: string): string {
  return redactHandoffText(s, 600).replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
function codeSpan(s: string): string {
  const clean = escapeMd(s).replace(/`/g, "'")
  return '`' + clean + '`'
}

export type ExchangeContextService = {
  preview: (ctx: Context, input: unknown, extra?: ExtraCallOpts) => Promise<Record<string, unknown>>
  prepare: (ctx: Context, input: unknown, extra?: ExtraCallOpts) => Promise<Record<string, unknown>>
  getPreview: (ctx: Context, query: unknown, extra?: ExtraCallOpts) => Promise<Record<string, unknown>>
  exportPreview: (ctx: Context, query: unknown, extra?: ExtraCallOpts) => Promise<Record<string, unknown>>
  verifyBeforeSend: (ctx: Context, input: unknown, extra?: ExtraCallOpts) => Promise<Record<string, unknown>>
  recheck: (ctx: Context, input: unknown, extra?: ExtraCallOpts) => Promise<Record<string, unknown>>
  verify: (ctx: Context, input: unknown, extra?: ExtraCallOpts) => Promise<Record<string, unknown>>
}

export function createExchangeContextService(ports: ExchangeContextPorts, options: ExchangeContextOptions = {}): ExchangeContextService {
  const ctxStore = createExchangeContextStore(ports.store)
  const cs = createContinuityStore(ports.store)
  const enabled = options.enabled !== false
  const timeoutMs = options.readerOptions?.timeoutMs ?? 15000
  const maxAttempts = options.readerOptions?.maxAttempts ?? 2
  const nowIso = () => {
    const raw = ports.clock ? ports.clock() : new Date().toISOString()
    return Number.isNaN(Date.parse(raw)) ? new Date().toISOString() : new Date(raw).toISOString()
  }

  const requireEnabled = () => {
    if (!enabled) throw new ExchangeError(503, 'EXCHANGE_DISABLED', {next: 'Enable exchange on this Host or use existing R8.1 continuity handoff.', actions: ['use-continuity-handoff']})
  }

  function originTrusted(ctx: Context, write: boolean): boolean {
    const trusted = [options.origin, ...(options.trustedOrigins ?? [])].filter((x): x is string => typeof x === 'string' && x.length > 0)
    if (!trusted.length) return true
    const sent = ctx.request?.origin
    if (sent === undefined) return !write
    return trusted.includes(sent)
  }

  async function subjectOf(ctx: Context, mode: 'read' | 'write'): Promise<Id> {
    if (ports.sessions) {
      const held = mode === 'write' ? await ports.sessions.writer(ctx) : await ports.sessions.live(ctx)
      const id = asId(held?.account?.accountId)
      if (!id) throw new Refusal(401, 'SESSION_REQUIRED', {actions: ['login' as Id]})
      return id
    }
    const id = asId(ctx.actor)
    if (!id) throw new Refusal(401, 'SESSION_REQUIRED', {actions: ['login' as Id]})
    return id
  }

  async function authorizeProject(actor: Id, projectIdRaw: string, versionIdRaw: string, repoIdRaw?: string) {
    const project = await ports.projects.find(projectIdRaw as Id)
    if (!project) throw new ExchangeError(404, 'NOT_FOUND', {next: NEXT.notFound, actions: ['choose-project']})
    const access = await ports.projects.access(projectIdRaw as Id, actor)
    if (access === null || access === undefined) throw new ExchangeError(404, 'NOT_FOUND', {next: NEXT.notFound, actions: ['request-project-access']})
    const versions = await ports.projects.versions(projectIdRaw as Id)
    if (!versions.some(v => String(v.versionId) === versionIdRaw)) {
      throw new ExchangeError(422, 'VERSION_UNKNOWN', {path: 'versionId', next: 'Select a version belonging to this project.', actions: ['select-project-version']})
    }
    const bindingRepo = project.binding?.repoId ? String(project.binding.repoId) : ''
    if (bindingRepo && repoIdRaw !== undefined && bindingRepo !== repoIdRaw) {
      throw new ExchangeError(409, 'OUT_OF_SCOPE', {
        reason: 'REPOSITORY_OUT_OF_SCOPE', path: 'repoId',
        next: 'Use the repository bound to this project; cross-repository context is refused.',
        actions: ['use-project-repository'],
      })
    }
    const repoId = repoIdRaw ?? bindingRepo
    if (!repoId) throw new ExchangeError(422, 'REPOSITORY_REQUIRED', {path: 'repoId', next: 'Bind a repository to this project first.', actions: ['bind-project-repository']})
    return {project, repoId, bindingRevision: bindingRepo === repoId ? Number(project.binding?.revision ?? 0) : 0}
  }

  async function resolveBoundSlug(scope: Scope, repositoriesFallback?: Pick<Repositories, 'find'>): Promise<string | null> {
    if (ports.repositorySlug) {
      try {
        const s = await ports.repositorySlug(scope)
        if (s) { const n = normSlug(s); if (n) return n }
      } catch { /* fall through to repository ports */ }
    }
    const repoPorts = ports.repositories ?? repositoriesFallback
    if (repoPorts) {
      try {
        const r = await repoPorts.find(scope.repoId)
        if (r && typeof r.name === 'string') { const n = normSlug(r.name); if (n) return n }
      } catch { /* fall through to store query */ }
    }
    try {
      const row = ports.store.select<{name: string}>('SELECT name FROM repositories WHERE repo_id=?', [String(scope.repoId)], 1)[0]
      if (row && typeof row.name === 'string') return normSlug(row.name)
    } catch { /* fall through */ }
    return null
  }

  function repositoriesFromStore(): Pick<Repositories, 'find'> {
    return {
      find: async repoId => {
        try {
          const row = ports.store.select<{repo_id: string, name: string}>('SELECT repo_id,name FROM repositories WHERE repo_id=?', [String(repoId)], 1)[0]
          return row ? {repoId: String(repoId) as Id, name: row.name} : null
        } catch { return null }
      },
    }
  }

  function makeGitClient(audit: AuditEntry[]): GitClient {
    const recLogical = (opPath: string, status: number | null) => { audit.push({method: 'GET', path: opPath, status}) }

    const normCommit = (raw: unknown, fallbackSha?: string): CommitInfo | null => {
      if (!isObj(raw)) return null
      const sha = typeof raw.sha === 'string' ? raw.sha.toLowerCase() : fallbackSha ?? ''
      const treeShaRaw = raw.treeSha ?? (isObj(raw.commit) && isObj(raw.commit.tree) ? raw.commit.tree.sha : undefined)
      if (typeof treeShaRaw !== 'string' || !/^[a-f0-9]{40}$|^[a-f0-9]{64}$/.test(treeShaRaw)) return null
      const parentShas = Array.isArray(raw.parentShas) ? raw.parentShas.filter((x): x is string => typeof x === 'string').map(s => s.toLowerCase()) : []
      const files: CommitFileMeta[] = Array.isArray(raw.files) ? (raw.files as unknown[]).filter(isObj).map(f => ({
        path: String(f.path ?? '').slice(0, 512), status: String(f.status ?? 'modified').slice(0, 32),
        previousPath: typeof f.previousPath === 'string' ? f.previousPath : null,
        additions: typeof f.additions === 'number' && f.additions >= 0 ? f.additions : 0,
        deletions: typeof f.deletions === 'number' && f.deletions >= 0 ? f.deletions : 0,
      })) : []
      const filesTruncated = typeof raw.filesTruncated === 'boolean' ? raw.filesTruncated : !Array.isArray(raw.files)
      return {
        sha, treeSha: treeShaRaw.toLowerCase(), parentShas,
        messageSummary: typeof raw.messageSummary === 'string' ? redactHandoffText(raw.messageSummary, 200) : '',
        messageDigest: typeof raw.messageDigest === 'string' && HEX64.test(raw.messageDigest) ? raw.messageDigest : sha256Hex(String(raw.messageSummary ?? '')),
        committedAt: typeof raw.committedAt === 'string' ? raw.committedAt : null,
        files, filesTruncated,
      }
    }

    const readRawWithAudit = async (op: 'head' | 'commit' | 'compare' | 'tree', args: string[], logicalPath: string): Promise<GitReadResult<Record<string, unknown> | unknown>> => {
      const target = (ports.reader ?? ports.githubRead) as GithubReadLike | undefined
      if (!target) return {ok: false, reason: 'UNCONFIGURED', retryable: false, status: 422}
      const fn = op === 'head' ? (target.head ?? target.readHead)
        : op === 'commit' ? (target.commit ?? target.readCommit)
        : op === 'compare' ? (target.compare ?? target.readCompare)
        : (target.tree ?? target.readTree)
      if (!fn) return {ok: false, reason: 'TREE_PORT_UNAVAILABLE', retryable: false, status: 422}
      let res: unknown
      try {
        res = await (fn as (...a: string[]) => Promise<unknown>)(...args)
      } catch {
        return {ok: false, reason: 'UNREACHABLE', retryable: true, status: null}
      }
      if (!isObj(res) || typeof res.ok !== 'boolean') {
        recLogical(logicalPath, null)
        return {ok: false, reason: 'MALFORMED', retryable: true, status: null}
      }
      if (res.ok === true) {
        recLogical(logicalPath, 200)
        return {ok: true, value: 'value' in res ? res.value : res}
      }
      const status = typeof res.status === 'number' ? res.status : null
      recLogical(logicalPath, status)
      return {ok: false, reason: typeof res.reason === 'string' ? res.reason : 'UNAVAILABLE', retryable: res.retryable === true, status}
    }

    const transport = ports.githubTransport ?? (!ports.reader && !ports.githubRead ? createFetchTransport({
      timeoutMs,
      authorization: async () => {
        const raw = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN
        if (typeof raw !== 'string' || !raw.trim()) return null
        return /^bearer\s/i.test(raw) ? raw.trim() : 'Bearer ' + raw.trim()
      },
    }) : null)

    if (transport) {
      const r = createGithubCommitContextReader(transport, {
        timeoutMs, maxAttempts,
        onRequest: rec => audit.push({method: rec.method, path: rec.path, status: rec.status}),
      })
      return {
        async readHead(slug, ref) {
          const out = await r.head(slug, ref)
          return out.ok ? {ok: true, value: out.value} : {ok: false, reason: String(out.reason), retryable: out.retryable, status: out.status}
        },
        async readCommit(slug, sha) {
          const out = await r.commit(slug, sha)
          return out.ok ? {ok: true, value: out.value as CommitInfo} : {ok: false, reason: String(out.reason), retryable: out.retryable, status: out.status}
        },
        async readTree(slug, treeSha) {
          const out: {ok: true, value: GithubTreeContext} | {ok: false, reason: string, retryable: boolean, status: number | null} = await r.tree(slug, treeSha)
          return out.ok ? {ok: true, value: out.value} : {ok: false, reason: out.reason, retryable: out.retryable, status: out.status}
        },
        async readCompare(slug, base, head) {
          const out = await r.compare(slug, base, head)
          return out.ok ? {ok: true, value: {status: out.value.status, aheadBy: out.value.aheadBy, behindBy: out.value.behindBy, mergeBaseSha: out.value.mergeBaseSha}} : {ok: false, reason: String(out.reason), retryable: out.retryable, status: out.status}
        },
      }
    }

    const refPathFor = (ref: string) => {
      const p = ref.startsWith('refs/') ? ref.slice('refs/'.length) : ref.startsWith('heads/') ? ref : 'heads/' + ref
      return p.split('/').map(encodeURIComponent).join('/')
    }

    return {
      async readHead(slug, ref) {
        const r = await readRawWithAudit('head', [slug, ref], `/repos/${slug}/git/ref/${refPathFor(ref)}`)
        return r.ok && typeof r.value === 'string' ? {ok: true, value: r.value.toLowerCase()} : (r.ok ? {ok: false, reason: 'MALFORMED', retryable: true, status: 200} : r)
      },
      async readCommit(slug, sha) {
        const r = await readRawWithAudit('commit', [slug, sha], `/repos/${slug}/commits/${sha}`)
        if (!r.ok) return r
        const c = normCommit(r.value, sha)
        return c ? {ok: true, value: c} : {ok: false, reason: 'MALFORMED', retryable: true, status: 200}
      },
      async readTree(slug, treeSha) {
        const target = (ports.reader ?? ports.githubRead) as GithubReadLike | undefined
        if (!target || !(target.tree || target.readTree)) {
          // Fail closed: never fabricate entryCount:0/truncated:false when tree port is missing.
          return {ok: false, reason: 'TREE_PORT_UNAVAILABLE', retryable: false, status: 422}
        }
        const r = await readRawWithAudit('tree', [slug, treeSha], `/repos/${slug}/git/trees/${treeSha}`)
        if (!r.ok) return {ok: false, reason: r.reason, retryable: r.retryable, status: r.status}
        if (!isObj(r.value)) return {ok: false, reason: 'MALFORMED', retryable: false, status: 200}
        const v = r.value
        const sha = typeof v.sha === 'string' ? v.sha.toLowerCase() : null
        if (!sha || sha !== treeSha.toLowerCase()) return {ok: false, reason: 'MALFORMED', retryable: false, status: 200}
        let entryCount: number | null = null
        if (typeof v.entryCount === 'number' && Number.isSafeInteger(v.entryCount) && v.entryCount >= 0) entryCount = v.entryCount
        else if (Array.isArray(v.entries)) entryCount = v.entries.length
        else if (Array.isArray(v.tree)) entryCount = v.tree.length
        if (entryCount === null) return {ok: false, reason: 'MALFORMED', retryable: false, status: 200}
        if (v.truncated !== undefined && typeof v.truncated !== 'boolean') return {ok: false, reason: 'MALFORMED', retryable: false, status: 200}
        return {ok: true, value: {sha, entryCount, truncated: v.truncated === true}}
      },
      async readCompare(slug, base, head) {
        const r = await readRawWithAudit('compare', [slug, base, head], `/repos/${slug}/compare/${base}...${head}`)
        if (!r.ok) return r
        const v = r.value
        if (!isObj(v) || typeof v.status !== 'string') return {ok: false, reason: 'MALFORMED', retryable: true, status: 200}
        const cmp = v as unknown as GithubComparison & Record<string, unknown>
        return {
          ok: true,
          value: {
            status: String(cmp.status),
            aheadBy: typeof cmp.aheadBy === 'number' ? cmp.aheadBy : 0,
            behindBy: typeof cmp.behindBy === 'number' ? cmp.behindBy : 0,
            mergeBaseSha: typeof cmp.mergeBaseSha === 'string' ? cmp.mergeBaseSha.toLowerCase() : null,
          },
        }
      },
    }
  }

  async function listStoreEvidence(scope: Scope): Promise<ContextEvidenceInput[]> {
    try {
      const exists = ports.store.select<{name: string}>("SELECT name FROM sqlite_master WHERE type='table' AND name='continuity_evidence'", [], 1).length > 0
      if (!exists) return []
      const rows = ports.store.select<{body: string}>('SELECT body FROM continuity_evidence WHERE scope_key=?', [scopeKeyOf(scope)], 10000)
      const out: ContextEvidenceInput[] = []
      for (const r of rows) {
        try {
          const parsed = JSON.parse(r.body) as unknown
          if (parseEvidence(parsed).ok) out.push(parsed as ContextEvidenceInput)
        } catch { /* skip malformed stored row */ }
      }
      return out
    } catch { return [] }
  }

  async function canReadRefSafe(subject: Id, ref: Ref): Promise<boolean> {
    if (!ports.canReadRef) return true
    try { return (await ports.canReadRef(subject, ref)) === true } catch { return false }
  }

  function buildContextMarkdown(args: {
    contextView: Record<string, unknown>
    pkg: HandoffPackage
    repository: string
    ref: string
    scope: Scope
    taskKey: TaskKey
    source: string
    historyMode: boolean
    banner: string | null
    gaps: readonly string[]
  }): string {
    const {contextView, pkg, repository, ref, scope, taskKey, source, historyMode, banner, gaps} = args
    const changes = contextView.changes as {files: CommitFileMeta[], fileCount: number, filesTruncated: boolean, additions: number, deletions: number}
    const tests = contextView.tests as {
      verifiedReceiptCount: number, passCount: number, failCount: number,
      results: Array<{evidenceId: string, criterionId: string, command: string, result: string, sourceSha: string}>,
      claimsExcluded: number, unpushedOrOtherCommitExcluded: number,
    }
    const out: string[] = []
    if (banner) { out.push(banner, '') }
    out.push('# GitHub 提交交接上下文（T04 · 只读回读生成）', '')
    out.push(`- Repository: ${codeSpan(repository)}`)
    out.push(`- Branch / Ref: ${codeSpan(ref)}`)
    out.push(`- Pinned Commit: ${codeSpan(String(contextView.pinnedCommit && (contextView.pinnedCommit as {sha?: string}).sha || ''))}`)
    const pinned = contextView.pinnedCommit as {treeSha: string, sha: string}
    out.push(`- Tree SHA: ${codeSpan(pinned.treeSha)}`)
    out.push(`- Remote HEAD (observed): ${codeSpan(String(contextView.remoteHeadSha))}`)
    out.push(`- Scope: ${codeSpan(`${scope.projectId}/${scope.versionId}/${scope.repoId}@${scope.ref}`)}`)
    out.push(`- TaskKey: ${codeSpan(`${taskKey.projectId}/${taskKey.versionId}/${taskKey.phase}/${taskKey.taskId}`)}`)
    out.push(`- Source: ${codeSpan(source)} · Mode: ${codeSpan(historyMode ? 'history (HISTORICAL_COMMIT_PINNED)' : 'latest')}`)
    out.push('')
    out.push('> 仅收录 GitHub 只读回读证实存在于远端分支的提交改动，以及绑定到该提交与 Tree 的 RECEIPT 测试证据；本地未提交/未推送改动与 CLAIM 声明不计入。预览与生成不上传、不推送、不执行脚本、不改工作树。', '')
    out.push('## 有证据的改动（GitHub Commit）', '')
    if (changes.files.length) {
      for (const f of changes.files.slice(0, 200)) out.push(`- ${codeSpan(f.path)} · ${codeSpan(f.status)} · +${f.additions}/-${f.deletions}`)
    } else out.push('- （无单文件差异元数据）')
    if (changes.filesTruncated) out.push('- 注意：文件列表被 GitHub 截断，未宣称全量改动（filesTruncated=true）。')
    out.push('')
    out.push('## 已推送提交上的测试证据（仅 RECEIPT，未核实声明不算通过）', '')
    out.push(`- 验证回执 ${tests.verifiedReceiptCount} 条（PASS ${tests.passCount} / FAIL ${tests.failCount}）；排除 CLAIM ${tests.claimsExcluded} 条、非本提交或本地未推送证据 ${tests.unpushedOrOtherCommitExcluded} 条。`)
    for (const r of tests.results.slice(0, 30)) out.push(`- ${codeSpan(r.evidenceId)} · ${codeSpan(r.criterionId)} · ${codeSpan(r.command)} → ${codeSpan(r.result)} @ ${codeSpan(r.sourceSha)}`)
    out.push('')
    if (gaps.length) {
      out.push('## 缺口与标记', '')
      for (const g of gaps) out.push(`- ${codeSpan(g)}`)
      out.push('')
    }
    out.push('---', '', pkg.contextMarkdown)
    return out.join('\n')
  }

  function isAncestorOnRef(cmp: CompareInfo, commitSha: string): boolean {
    const mb = cmp.mergeBaseSha ? cmp.mergeBaseSha.toLowerCase() : null
    return mb === commitSha.toLowerCase() && cmp.behindBy === 0 && (cmp.status === 'ahead' || cmp.status === 'identical')
  }

  async function preview(ctx: Context, input: unknown, extra: ExtraCallOpts = {}): Promise<Record<string, unknown>> {
    requireEnabled()
    if (!originTrusted(ctx, true)) throw new ExchangeError(403, 'ORIGIN_REFUSED', {reason: 'ORIGIN_REFUSED', next: 'Use the Host web origin for context requests.', actions: ['reload-page']})
    const parsed = parseExchangeContextPreviewRequest(input)
    if (!parsed.ok) throw invalidError(parsed.error.path)
    const req: ExchangeContextPreviewRequest = parsed.value
    const actor = await subjectOf(ctx, 'write')
    const signal = extra.signal
    if (signal?.aborted) throw cancelledError()

    const {project, repoId} = await authorizeProject(actor, String(req.projectId), String(req.versionId), req.repoId !== undefined ? String(req.repoId) : undefined)
    void project
    const ref = req.ref
    const taskKey: TaskKey = req.taskKey ?? {projectId: req.projectId, versionId: req.versionId, phase: 'implementation', taskId: 'github-context' as Id}

    const scopeCandidate: Record<string, unknown> = {projectId: String(req.projectId), versionId: String(req.versionId), repoId, ref, taskKey, actor: String(actor)}
    const scopeParsed = parseScope(scopeCandidate)
    if (!scopeParsed.ok) throw invalidError(scopeParsed.error.path)
    const scope = scopeParsed.value

    const scopeForSlug: Scope = {projectId: req.projectId, versionId: req.versionId, repoId: scope.repoId, ref}
    const slug = await resolveBoundSlug(scopeForSlug, repositoriesFromStore())
    if (!slug) {
      throw new ExchangeError(422, 'UNCONFIGURED', {
        reason: 'REPOSITORY_SLUG_UNKNOWN',
        next: 'Bound repository has no owner/repo slug configured on Host; configure repository slug before GitHub context generation.',
        actions: ['configure-repository-slug'],
      })
    }
    if (req.repository && req.repository.toLowerCase() !== slug.toLowerCase()) {
      throw new ExchangeError(409, 'OUT_OF_SCOPE', {
        reason: 'REPOSITORY_OUT_OF_SCOPE', path: 'repository',
        next: 'Use the repository bound to this project; cross-repository context generation is refused.',
        actions: ['use-project-repository'],
      })
    }

    // Cross-field domain checks that map to 409/422 conflicts (never cross-repo GETs).
    if (req.commit && req.pushReceipt && req.commit !== req.pushReceipt.commitSha) {
      throw new ExchangeError(409, 'CONFLICT', {reason: 'COMMIT_TARGET_MISMATCH', next: 'commit and pushReceipt.commitSha disagree; pass a single consistent pushed commit.', actions: ['fix-commit-target']})
    }
    if (req.pushReceipt) {
      const pr = req.pushReceipt
      if (pr.repository && pr.repository.toLowerCase() !== slug.toLowerCase()) {
        throw new ExchangeError(409, 'OUT_OF_SCOPE', {reason: 'REPOSITORY_OUT_OF_SCOPE', path: 'pushReceipt.repository', next: 'Push receipt belongs to another repository; cross-repository context is refused.', actions: ['use-project-repository']})
      }
      if (pr.ref && pr.ref !== ref) {
        throw new ExchangeError(409, 'OUT_OF_SCOPE', {reason: 'REF_MISMATCH', path: 'pushReceipt.ref', next: 'Push receipt branch ref does not match requested scope ref; select matching branch.', actions: ['choose-scope-ref']})
      }
      const failedStatus = typeof pr.status === 'string' && ['FAILED', 'FAILURE', 'ERROR', 'CANCELLED', 'REJECTED', 'ABORTED'].includes(pr.status.toUpperCase())
      if (failedStatus || pr.ok === false || pr.success === false) {
        throw new ExchangeError(409, 'CONFLICT', {
          reason: 'PUSH_RECEIPT_FAILED',
          next: 'Push receipt reports a failed or cancelled push; do not generate handoff from it. Push successfully first or select an already-pushed commit manually.',
          actions: ['push-successfully', 'select-pushed-commit'],
        })
      }
    }

    const requestKey = JSON.stringify([String(actor), String(req.projectId), String(req.versionId), req.requestId])
    const requestDigest = sha256Hex(canonicalJson({
      v: 1, subject: String(actor), projectId: String(req.projectId), versionId: String(req.versionId), repoId, ref,
      taskKey, commit: req.commit ?? null, pushReceipt: req.pushReceipt ?? null, source: req.source,
      historyMode: req.historyMode, revision: req.revision, requestId: req.requestId, lang: req.lang, handoffMode: req.handoffMode,
    }))

    const prior = ctxStore.getByRequest(requestKey)
    if (prior) {
      if (prior.requestDigest !== requestDigest) {
        throw new ExchangeError(409, 'CONFLICT', {reason: 'REQUEST_CONFLICT', path: 'requestId', next: 'requestId already used with a different request body; use a fresh requestId.', actions: ['new-request-id']})
      }
      return {...prior.result, replayed: true, githubGets: [], githubRequestCount: 0}
    }

    // ---- Remote read-only GitHub verification (outside any Store transaction) ----
    const audit: AuditEntry[] = []
    const gh = makeGitClient(audit)
    const headRes = await gh.readHead(slug, ref)
    if (signal?.aborted) throw cancelledError()
    if (!headRes.ok) {
      if (headRes.reason === 'NOT_FOUND') {
        throw new ExchangeError(422, 'UNCONFIGURED', {reason: 'REMOTE_REF_NOT_FOUND', next: 'Remote branch ref was not found on GitHub. Push the branch or choose an existing ref.', actions: ['check-ref', 'select-branch']})
      }
      throw ghFailure(headRes, signal)
    }
    const remoteHeadSha = headRes.value.toLowerCase()
    const targetSha = (req.commit ?? req.pushReceipt?.commitSha ?? remoteHeadSha).toLowerCase()

    const commitRes = await gh.readCommit(slug, targetSha)
    if (signal?.aborted) throw cancelledError()
    if (!commitRes.ok) {
      if (commitRes.reason === 'NOT_FOUND') {
        throw new ExchangeError(422, 'NOT_FOUND', {reason: 'REMOTE_COMMIT_MISSING', next: 'Commit was not found on GitHub (not pushed or missing on remote). Only pushed commits verified on GitHub can generate context.', actions: ['push-first', 'select-pushed-commit']})
      }
      throw ghFailure(commitRes, signal)
    }
    const commit = commitRes.value

    let ancestorOfHead = commit.sha === remoteHeadSha
    if (!ancestorOfHead) {
      const cmp = await gh.readCompare(slug, commit.sha, remoteHeadSha)
      if (signal?.aborted) throw cancelledError()
      if (!cmp.ok) throw ghFailure(cmp, signal)
      ancestorOfHead = isAncestorOnRef(cmp.value, commit.sha)
      if (!ancestorOfHead) {
        throw new ExchangeError(422, 'OUT_OF_SCOPE', {
          reason: 'COMMIT_NOT_ON_REMOTE_REF',
          next: 'Selected commit is not on the requested remote branch (it may be a local-only commit or belong to another branch). Push to this branch or select a commit on this ref.',
          actions: ['select-ref-commit', 'check-branch'],
        })
      }
    }

    const historyMode = req.historyMode === true
    if (!historyMode && commit.sha !== remoteHeadSha) {
      throw new ExchangeError(409, 'STALE', {
        reason: 'HEAD_MOVED', retryable: true,
        next: NEXT.headMoved + `（当前 HEAD ${remoteHeadSha}，请求提交 ${commit.sha}）`,
        actions: [...NEXT.regenOrHistory],
      })
    }

    if (req.pushReceipt?.treeSha && req.pushReceipt.treeSha.toLowerCase() !== commit.treeSha.toLowerCase()) {
      throw new ExchangeError(409, 'CONFLICT', {
        reason: 'TREE_SHA_MISMATCH', next: 'Receipt treeSha does not match GitHub commit tree; re-read the pushed commit receipt before generating.',
        actions: ['verify-push-receipt'],
      })
    }

    const treeRes = await gh.readTree(slug, commit.treeSha)
    if (signal?.aborted) throw cancelledError()
    if (!treeRes.ok) {
      if (treeRes.reason === 'NOT_FOUND') throw new ExchangeError(422, 'INTEGRITY', {reason: 'REMOTE_TREE_MISSING', next: 'Commit tree object was not found on GitHub.', actions: ['check-repo-push']})
      if (treeRes.reason === 'TREE_PORT_UNAVAILABLE' || treeRes.reason === 'UNCONFIGURED') {
        throw new ExchangeError(422, 'UNCONFIGURED', {
          reason: 'TREE_PORT_UNAVAILABLE', retryable: false,
          next: 'Configured GitHub read port lacks tree readback; provide a GithubReadPort with tree() or Host githubTransport. Refusing to fabricate tree completeness.',
          actions: ['configure-github-tree-port', 'use-host-transport'],
        })
      }
      if (treeRes.reason === 'MALFORMED') {
        throw new ExchangeError(422, 'INTEGRITY', {
          reason: 'TREE_METADATA_INVALID', retryable: false,
          next: 'GitHub tree response sha or entry metadata is missing or mismatched with commit treeSha; refusing to fabricate tree verification.',
          actions: ['verify-tree-readback'],
        })
      }
      throw ghFailure(treeRes, signal)
    }

    // ---- Evidence, task spec and pure R8.1 handoff assembly (still outside Store tx) ----
    const rawEvidence = [...await listStoreEvidence(scope), ...(ports.listEvidence ? await ports.listEvidence(actor, scope, taskKey) : [])]
    const dedupEvidence = new Map<string, ContextEvidenceInput>()
    for (const ev of rawEvidence) {
      if (!ev || typeof ev !== 'object' || typeof ev.evidenceId !== 'string') continue
      if (!dedupEvidence.has(ev.evidenceId)) dedupEvidence.set(ev.evidenceId, ev)
    }
    const candidateList = [...dedupEvidence.values()]
    const aclAllowedEvidence: ContextEvidenceInput[] = []
    let aclExcludedEvidence = 0
    for (const ev of candidateList) {
      if (ev.ref && !(await canReadRefSafe(actor, ev.ref))) { aclExcludedEvidence++; continue }
      aclAllowedEvidence.push(ev)
    }

    const selection: ContextEvidenceSelection = selectContextEvidence({
      evidence: aclAllowedEvidence, taskKey, commitSha: commit.sha, treeSha: commit.treeSha,
    })

    let spec: ContextTaskSpec | null = null
    try {
      if (ports.resolveTask) spec = await ports.resolveTask(actor, scope, taskKey)
      else if (ports.resolveTasks) {
        const list = await ports.resolveTasks(actor, scope)
        spec = list.find(t => t && t.taskKey && t.taskKey.phase === taskKey.phase && t.taskKey.taskId === taskKey.taskId) ?? null
      }
    } catch { spec = null }

    const derivedWriteSet = commit.files.map(f => f.path).filter(p => {
      try { normalizeHandoffWriteSet([p]); return true } catch { return false }
    }).slice(0, 100)
    const writeSetRaw = spec?.writeSet !== undefined ? spec.writeSet : derivedWriteSet
    let writeSet: string[] = []
    try { writeSet = normalizeHandoffWriteSet(writeSetRaw).slice(0, 100) } catch { writeSet = [] }

    const taskInput = {
      taskKey,
      title: spec?.title ?? commit.messageSummary ?? 'GitHub commit',
      goal: spec?.goal ?? (spec?.title !== undefined ? String(spec.title) : `基于已推送 GitHub 提交 ${commit.sha}（分支 ${ref}）继续推进任务 ${taskKey.taskId}；提交摘要：${commit.messageSummary || commit.sha}`),
      writeSet,
      ...(spec?.dependsOn ? {dependsOn: spec.dependsOn} : {}),
      ...(spec?.criteria ? {criteria: spec.criteria} : {}),
      ...(spec?.acceptance ? {acceptance: spec.acceptance} : {}),
      ...(spec?.commandIds ? {commandIds: spec.commandIds} : {}),
    }

    const commitRef: Ref = {
      kind: 'link', refId: ('ghc-' + commit.sha.slice(0, 28)) as Id,
      label: ('GitHub commit ' + commit.sha.slice(0, 12)) as Id,
      digest: HEX64.test(commit.messageDigest) ? commit.messageDigest : sha256Hex(commit.sha),
      mediaType: 'text/html' as Id, origin: 'github' as Id,
    }
    const treeRef: Ref = {
      kind: 'link', refId: ('ght-' + commit.treeSha.slice(0, 28)) as Id,
      label: ('GitHub tree ' + commit.treeSha.slice(0, 12)) as Id,
      digest: sha256Hex('tree:' + commit.treeSha),
      mediaType: 'text/html' as Id, origin: 'github' as Id,
    }
    const sourceRefs = [commitRef, treeRef]
    const aclMap = new Map<string, boolean>()
    if (ports.canReadRef) {
      for (const r of sourceRefs) aclMap.set(r.refId, await canReadRefSafe(actor, r))
      for (const ev of selection.included) if (ev.ref && !aclMap.has(ev.ref.refId)) aclMap.set(ev.ref.refId, await canReadRefSafe(actor, ev.ref))
    }

    const extraGaps: string[] = []
    if (historyMode) extraGaps.push(HISTORICAL_COMMIT_GAP)
    if (selection.counts.unpushedOrOtherCommitExcluded > 0) extraGaps.push('UNPUSHED_OR_OTHER_COMMIT_EVIDENCE_EXCLUDED')
    if (selection.counts.claimExcluded > 0) extraGaps.push('CLAIM_EVIDENCE_NOT_VERIFICATION')
    if (!spec) extraGaps.push('TASK_PLAN_NOT_BOUND')
    if (commit.filesTruncated || treeRes.value.truncated) extraGaps.push('GITHUB_FILES_TRUNCATED')
    extraGaps.push('LOCAL_UNCOMMITTED_AND_UNPUSHED_EXCLUDED')

    const planDigest = spec?.planDigest && HEX64.test(spec.planDigest) ? spec.planDigest : handoffPlanDigest({
      taskKey, commitSha: commit.sha, treeSha: commit.treeSha, goal: taskInput.goal, writeSet, criteria: taskInput.criteria ?? [],
    })
    const handoffId = 'ho-' + sha256Hex(requestKey + '\n' + requestDigest).slice(0, 32)
    const previewId = 'xctx-' + sha256Hex('preview:' + requestKey + '\n' + requestDigest).slice(0, 32)
    const lang = normalizeHandoffLang(req.lang)
    const createdAt = nowIso()
    const taskRevision = spec?.rev !== undefined && Number.isSafeInteger(spec.rev) && spec.rev >= 0 ? spec.rev : req.revision

    const rawPkg = buildHandoffPackage({
      scope, task: taskInput, baseSha: commit.sha,
      currentHeadSha: historyMode ? remoteHeadSha : commit.sha,
      planDigest, evidence: selection.included, attempts: [],
      sourceRefs,
      ...(ports.canReadRef ? {canUseRef: (r: Ref) => aclMap.get(r.refId) === true} : {}),
      gaps: extraGaps, handoffId, requestId: req.requestId, mode: req.handoffMode, lang,
    })

    const freshness = evaluateCommitFreshness({commitSha: commit.sha, treeSha: commit.treeSha, remoteHeadSha, historyMode})
    const banner = historyMode ? historyModeBanner({commitSha: commit.sha, treeSha: commit.treeSha, ref, remoteHeadSha, lang}) : null
    const pkg = decorateHandoffPackageForPinnedContext({pkg: rawPkg, banner})

    const contextView: Record<string, unknown> = {
      repository: slug,
      ref,
      pinnedCommit: {
        sha: commit.sha, treeSha: commit.treeSha, parentShas: commit.parentShas,
        messageSummary: commit.messageSummary, committedAt: commit.committedAt,
      },
      tree: {sha: commit.treeSha, entryCount: treeRes.value.entryCount, truncated: treeRes.value.truncated},
      remoteHeadSha, head: remoteHeadSha,
      headMatchesPinned: freshness.headMatchesPinned,
      headDrifted: !freshness.headMatchesPinned,
      historyMode, mode: historyMode ? 'history' : 'latest',
      source: req.source,
      changes: {
        source: 'github', baseSha: commit.parentShas[0] ?? null, commitSha: commit.sha,
        files: commit.files, fileCount: commit.files.length,
        additions: commit.files.reduce((acc, f) => acc + f.additions, 0),
        deletions: commit.files.reduce((acc, f) => acc + f.deletions, 0),
        filesTruncated: commit.filesTruncated,
        commits: [{sha: commit.sha, messageSummary: commit.messageSummary}],
      },
      tests: {
        verifiedReceiptCount: selection.counts.included,
        passCount: selection.counts.verifiedPass,
        failCount: selection.counts.verifiedFail,
        results: selection.included.map(e => ({
          evidenceId: String(e.evidenceId), criterionId: String(e.criterionId),
          command: redactHandoffText(String(e.command), 128), result: e.result,
          kind: 'RECEIPT' as const, sourceSha: String(e.sourceSha).toLowerCase(),
        })),
        claimsExcluded: selection.counts.claimExcluded,
        unpushedOrOtherCommitExcluded: selection.counts.unpushedOrOtherCommitExcluded,
        note: '仅计入绑定到该已推送提交与 Tree 的 RECEIPT 证据；CLAIM 声明与本地未推送提交证据不计入测试通过。',
      },
      excluded: {
        unpushedOrOtherCommitEvidence: selection.counts.unpushedOrOtherCommitExcluded,
        claimEvidence: selection.counts.claimExcluded,
        aclFilteredEvidence: aclExcludedEvidence,
        otherTaskEvidence: selection.counts.otherTaskExcluded,
      },
      localUncommittedExcluded: true, localUnpushedExcluded: true,
      autoPush: false, uploaded: false, worktreeApplied: false,
      banner,
      notice: freshness.notice,
    }

    const contextMarkdown = buildContextMarkdown({
      contextView, pkg, repository: slug, ref, scope, taskKey, source: req.source, historyMode, banner, gaps: pkg.handoff.gaps,
    })
    const sizeBytes = Buffer.byteLength(contextMarkdown + '\n' + pkg.json, 'utf8')
    const snapRevision = cs.getScopeState(scopeKeyOf(scope))?.revision ?? 0
    const scopeDto = {...scope, taskKey}
    const finalScopeParsed = parseScope(scopeDto)
    const finalScope = finalScopeParsed.ok ? finalScopeParsed.value : scope

    const resultBody: Record<string, unknown> = {
      schemaVersion: 1,
      previewId, exportId: previewId, handoffId, replayed: false, requestId: req.requestId,
      scope: finalScope, taskKey, source: req.source, repository: slug, ref,
      commit: commit.sha, commitSha: commit.sha, tree: commit.treeSha, treeSha: commit.treeSha,
      head: remoteHeadSha, remoteHeadSha,
      headMatchesPinned: freshness.headMatchesPinned, headDrifted: !freshness.headMatchesPinned,
      historyMode, mode: historyMode ? 'history' : 'latest', historical: historyMode,
      banner, notice: freshness.notice, warnings: freshness.warnings,
      baseline: pkg.baseline, handoff: pkg.handoff, package: pkg,
      context: contextView, contextMarkdown, sizeBytes,
      summary: {
        goal: pkg.handoff.goal, commit: commit.sha, tree: commit.treeSha, ref,
        fileCount: commit.files.length, verifiedTestCount: selection.counts.included,
        historyMode, sizeBytes, historyFlag: historyMode ? HISTORICAL_COMMIT_GAP : null,
      },
      gaps: pkg.handoff.gaps,
      delivery: {previewOnly: true, uploaded: false, sent: false, pushed: false, dispatched: false, autoPush: false},
      snapshotRevision: snapRevision,
      revision: req.revision,
      createdAt,
    }

    // Final pre-commit cancellation check: any abort up to here performs ZERO Store write transactions.
    if (signal?.aborted) throw cancelledError()

    const record: StoredExchangeContextPreview = {
      previewId, exportId: previewId, handoffId, owner: String(actor),
      scope: finalScope, taskKey, repository: slug, commitSha: commit.sha, treeSha: commit.treeSha,
      remoteHeadSha, historyMode, source: req.source, lang, handoffMode: req.handoffMode,
      revision: req.revision, requestKey, requestId: req.requestId, requestDigest, createdAt,
      result: resultBody,
    }
    const saved = ctxStore.commitNew(record, {
      handoff: pkg.handoff, requestKey, requestDigest, owner: String(actor),
      revision: taskRevision, mode: req.handoffMode, lang, createdAt, context: pkg.renderContext,
    })
    return {...saved.record.result, replayed: !saved.inserted, githubGets: audit, githubRequestCount: audit.length}
  }

  type LoadedPreview = {row: StoredExchangeContextPreview, slug: string}

  async function loadAuthorizedPreview(actor: Id, q: ExchangeContextQueryRequest): Promise<LoadedPreview> {
    let row: StoredExchangeContextPreview | null = null
    const pid = q.previewId ?? q.exportId
    if (pid) row = ctxStore.getById(pid)
    else if (q.handoffId) row = ctxStore.getByHandoffId(q.handoffId)
    if (!row) throw new ExchangeError(404, 'NOT_FOUND', {next: NEXT.notFound, actions: ['refresh-context-previews']})

    if (String(row.scope.projectId) !== String(q.projectId) || String(row.scope.versionId) !== String(q.versionId)) {
      throw new ExchangeError(404, 'NOT_FOUND', {next: NEXT.notFound, actions: ['refresh-context-previews']})
    }
    if (q.repoId !== undefined && String(row.scope.repoId) !== String(q.repoId)) {
      throw new ExchangeError(404, 'NOT_FOUND', {next: NEXT.notFound, actions: ['refresh-context-previews']})
    }
    if (q.ref !== undefined && row.scope.ref !== q.ref) {
      throw new ExchangeError(404, 'NOT_FOUND', {next: NEXT.notFound, actions: ['refresh-context-previews']})
    }

    await authorizeProject(actor, String(q.projectId), String(q.versionId), String(row.scope.repoId))
    const boundSlug = await resolveBoundSlug({projectId: row.scope.projectId, versionId: row.scope.versionId, repoId: row.scope.repoId, ref: row.scope.ref}, repositoriesFromStore())
    if (!boundSlug || boundSlug.toLowerCase() !== row.repository.toLowerCase()) {
      throw new ExchangeError(409, 'OUT_OF_SCOPE', {
        reason: 'REPOSITORY_BINDING_CHANGED',
        next: 'Project repository binding changed since preview; regenerate context for the current binding.',
        actions: ['regenerate-context'],
      })
    }
    return {row, slug: boundSlug}
  }

  // Shared live GitHub re-verification: head, pinned commit tree match, and reachability on ref.
  async function liveRecheck(row: StoredExchangeContextPreview, slug: string, signal?: AbortSignal): Promise<{
    liveHead: string, commit: CommitInfo, headMatchesPinned: boolean, banner: string | null, pkg: HandoffPackage, audit: AuditEntry[],
  }> {
    const audit: AuditEntry[] = []
    const gh = makeGitClient(audit)

    if (signal?.aborted) throw cancelledError()
    const headRes = await gh.readHead(slug, row.scope.ref)
    if (signal?.aborted) throw cancelledError()
    if (!headRes.ok) throw ghFailure(headRes, signal)
    const liveHead = headRes.value.toLowerCase()

    const commitRes = await gh.readCommit(slug, row.commitSha)
    if (signal?.aborted) throw cancelledError()
    if (!commitRes.ok) {
      if (commitRes.reason === 'NOT_FOUND') throw new ExchangeError(409, 'STALE', {reason: 'PINNED_COMMIT_MISSING', retryable: true, next: 'Pinned commit no longer found on GitHub; regenerate context.', actions: ['regenerate-context']})
      throw ghFailure(commitRes, signal)
    }
    const commit = commitRes.value
    if (commit.treeSha.toLowerCase() !== row.treeSha.toLowerCase()) {
      throw new ExchangeError(409, 'CONFLICT', {reason: 'TREE_SHA_MISMATCH', next: 'Pinned commit tree differs from stored preview; regenerate context.', actions: ['regenerate-context']})
    }

    const headMatchesPinned = liveHead === row.commitSha.toLowerCase()
    if (!headMatchesPinned) {
      const cmp = await gh.readCompare(slug, row.commitSha, liveHead)
      if (signal?.aborted) throw cancelledError()
      if (!cmp.ok) throw ghFailure(cmp, signal)
      if (!isAncestorOnRef(cmp.value, row.commitSha)) {
        throw new ExchangeError(409, 'STALE', {
          reason: 'COMMIT_NO_LONGER_ON_REF', retryable: true,
          next: 'Pinned commit is no longer reachable on this branch (branch was reset or force-pushed). Re-generate context before sending.',
          actions: ['regenerate-context'],
        })
      }
    }

    const lang = normalizeHandoffLang(row.lang)
    const banner = row.historyMode ? historyModeBanner({commitSha: row.commitSha, treeSha: row.treeSha, ref: row.scope.ref, remoteHeadSha: liveHead, lang}) : null
    const basePkg = row.result.package as HandoffPackage
    const reRendered = renderHandoffPackageFromContext(basePkg.handoff, {...basePkg.renderContext, currentHeadSha: liveHead}, row.handoffMode)
    const pkg = decorateHandoffPackageForPinnedContext({pkg: reRendered, banner})
    return {liveHead, commit, headMatchesPinned, banner, pkg, audit}
  }

  async function getPreview(ctx: Context, query: unknown, extra: ExtraCallOpts = {}): Promise<Record<string, unknown>> {
    requireEnabled()
    if (!originTrusted(ctx, false)) throw new ExchangeError(403, 'ORIGIN_REFUSED', {reason: 'ORIGIN_REFUSED', next: 'Use the Host web origin.', actions: ['reload-page']})
    const parsed = parseExchangeContextQuery(query)
    if (!parsed.ok) throw invalidError(parsed.error.path)
    const actor = await subjectOf(ctx, 'read')
    if (extra.signal?.aborted) throw cancelledError()
    const {row, slug} = await loadAuthorizedPreview(actor, parsed.value)

    const live = await liveRecheck(row, slug, extra.signal)
    const audit = live.audit

    const freshness = evaluateCommitFreshness({commitSha: row.commitSha, treeSha: row.treeSha, remoteHeadSha: live.liveHead, historyMode: row.historyMode})
    if (!freshness.exportAllowed) {
      throw new ExchangeError(409, 'STALE', {
        reason: 'HEAD_MOVED', retryable: true, next: NEXT.headMoved + `（远端 HEAD ${live.liveHead}，预览固定 ${row.commitSha}）`,
        actions: [...NEXT.regenOrHistory],
      })
    }

    const contextView = {...(row.result.context as Record<string, unknown>), remoteHeadSha: live.liveHead, head: live.liveHead, headDrifted: live.liveHead !== row.commitSha, headMatchesPinned: live.headMatchesPinned}
    const contextMarkdown = buildContextMarkdown({
      contextView, pkg: live.pkg, repository: slug, ref: row.scope.ref, scope: row.scope, taskKey: row.taskKey,
      source: row.source, historyMode: row.historyMode, banner: live.banner, gaps: live.pkg.handoff.gaps,
    })
    const sizeBytes = Buffer.byteLength(contextMarkdown + '\n' + live.pkg.json, 'utf8')
    return {
      ...row.result,
      package: live.pkg, handoff: live.pkg.handoff, context: contextView, contextMarkdown, sizeBytes,
      remoteHeadSha: live.liveHead, head: live.liveHead, headMatchesPinned: live.headMatchesPinned,
      headDrifted: live.liveHead !== row.commitSha, banner: live.banner,
      summary: {...(row.result.summary as Record<string, unknown>), sizeBytes, historyMode: row.historyMode},
      driftCheck: {checkedAt: nowIso(), liveHeadSha: live.liveHead, headMovedSincePreview: live.liveHead !== row.remoteHeadSha, historyMode: row.historyMode},
      replayed: true,
      githubGets: audit, githubRequestCount: audit.length,
      delivery: {previewOnly: true, uploaded: false, sent: false, pushed: false, dispatched: false, autoPush: false},
    }
  }

  async function verifyBeforeSend(ctx: Context, input: unknown, extra: ExtraCallOpts = {}): Promise<Record<string, unknown>> {
    requireEnabled()
    if (!originTrusted(ctx, true)) throw new ExchangeError(403, 'ORIGIN_REFUSED', {reason: 'ORIGIN_REFUSED', next: 'Use the Host web origin.', actions: ['reload-page']})
    const parsed = parseExchangeContextVerifyRequest(input)
    if (!parsed.ok) throw invalidError(parsed.error.path)
    const req: ExchangeContextVerifyRequest = parsed.value
    const actor = await subjectOf(ctx, 'write')
    if (extra.signal?.aborted) throw cancelledError()
    const {row, slug} = await loadAuthorizedPreview(actor, req)

    const live = await liveRecheck(row, slug, extra.signal)
    const audit = live.audit

    if (!row.historyMode && live.liveHead !== row.commitSha.toLowerCase()) {
      throw new ExchangeError(409, 'STALE', {
        reason: 'HEAD_MOVED', retryable: true,
        next: NEXT.headMoved + `（预览固定 ${row.commitSha}，当前远端 HEAD ${live.liveHead}）`,
        actions: [...NEXT.regenOrHistory],
      })
    }

    const contextView = {...(row.result.context as Record<string, unknown>), remoteHeadSha: live.liveHead, head: live.liveHead, headDrifted: live.liveHead !== row.commitSha}
    return {
      schemaVersion: 1,
      ok: true, verified: true, checkedAt: nowIso(),
      previewId: row.previewId, exportId: row.exportId, handoffId: row.handoffId,
      scope: row.scope, taskKey: row.taskKey, repository: slug, ref: row.scope.ref,
      commit: row.commitSha, commitSha: row.commitSha, tree: row.treeSha, treeSha: row.treeSha,
      remoteHeadSha: live.liveHead, head: live.liveHead,
      headDrifted: live.liveHead !== row.commitSha.toLowerCase(),
      historyMode: row.historyMode, requiresHistoryLabel: row.historyMode && live.liveHead !== row.commitSha.toLowerCase(),
      banner: live.banner, package: live.pkg, context: contextView,
      githubGets: audit, githubRequestCount: audit.length,
      delivery: {verifiedOnly: true, uploaded: false, sent: false, pushed: false, dispatched: false, autoPush: false},
    }
  }

  return {
    preview,
    prepare: preview,
    getPreview,
    exportPreview: getPreview,
    verifyBeforeSend,
    recheck: verifyBeforeSend,
    verify: verifyBeforeSend,
  }
}
