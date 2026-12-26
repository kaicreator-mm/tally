import {createHash, randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {basename} from 'node:path'
import {Refusal, asId} from '../ports/index.ts'
import type {Id, Context, Projects} from '../ports/index.ts'
import type {SessionService} from '../session/index.ts'
import type {Store} from '../storage/store.ts'
import {createExchangeInboxStore} from '../storage/exchange-inbox.ts'
import {
  parseAnchor, parseScope, parseProposal,
} from '../../../../packages/tally-contracts/src/continuity/index.ts'
import type {Scope, Anchor, Snapshot, Proposal} from '../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  detectMaterialCategory, summarizeMaterialEvidence, previewDataset, previewCodeDiff, previewSourceFile,
  parseMaterialPreviewRequest, parseMaterialClassifyRequest, parseMaterialConfirmRequest,
  MATERIAL_CATEGORIES,
} from '../../../../packages/tally-engineering-business/src/continuity/material-intake.ts'
import type {MaterialCategory, DataFormat, CodeFormat} from '../../../../packages/tally-engineering-business/src/continuity/material-intake.ts'
import {inspectZipBytes} from '../../../../packages/tally-engineering-business/src/continuity/zip-intake.ts'
import {localCandidateObservation, projectCandidateConfirmation} from '../../../../packages/tally-engineering-business/src/continuity/candidate-confirmation.ts'
import {combineCoverage, digestOf, emptyCoverage} from './delta.ts'
import {buildContinuityPreview} from './preview.ts'
import {createContinuityStore, scopeKeyOf} from './store.ts'
import type {StagedContinuityPreview} from './store.ts'
import type {ContinuityService} from './service.ts'
import {createMaterialStore} from './material-store.ts'
import {ExchangeError} from './exchange/service.ts'

// R8.2 T03 Host material classification, preview and confirmation orchestration on verified T02
// staged bytes. Reuses R8.1 service.receipt + service.apply and candidate-confirmation projections.
// Never executes material, hooks or scripts, never extracts archives to disk, never patches worktree,
// never dispatches tasks and never elevates material self-reports to verifier evidence.

type ScopeLike = {projectId: string, versionId: string, repoId: string, ref: string}

export type MaterialBaselineData = {
  files: Record<string, string>
  commit?: string | null | undefined
  tree?: string | null | undefined
}

export type MaterialIntakePorts = {
  store: Store
  sessions?: Pick<SessionService, 'live' | 'writer'> | undefined
  projects: Pick<Projects, 'find' | 'versions' | 'access'>
  continuityService: Pick<ContinuityService, 'receipt' | 'apply' | 'state'>
  clock?: (() => string) | undefined
}

export type MaterialIntakeOptions = {
  origin?: string | undefined
  trustedOrigins?: readonly string[] | undefined
  baselineProvider?: ((scope: ScopeLike, baselineCommit?: string | undefined) => Promise<MaterialBaselineData | null | undefined> | MaterialBaselineData | null | undefined) | undefined
  hooks?: {afterAnalysis?: () => void | undefined} | undefined
}

const sha256Hex = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex')
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

function cancelledError(): ExchangeError {
  return new ExchangeError(409, 'CANCELLED', {
    next: '操作已取消；未写入预览暂存、分类覆盖或 Snapshot 业务记录，可稍后重新发起预览。', actions: ['retry-material-preview'],
  })
}

const NEXT_BY_CODE: Record<string, string> = {
  INVALID_INPUT: '检查材料请求字段，仅传 stagingId、逻辑 scope 和白名单决策字段，不要传路径、命令或验证声明。',
  NOT_FOUND: '刷新材料暂存或预览列表，确认引用属于当前主体后再重试。',
  PREVIEW_NOT_FOUND: '预览不存在或已不属于当前主体，请重新执行材料预览。',
  SCOPE_MISMATCH: '切换回材料暂存所属的项目和版本后重新操作。',
  OUT_OF_SCOPE: '引用超出当前项目或版本范围，请选择当前范围内的材料。',
  FORBIDDEN: '当前账号权限不足；需要项目写权限的操作请申请权限或由项目成员执行。',
  CONFLICT: '材料状态或请求键冲突；核对现有记录或重新预览后再试。',
  REVISION_CONFLICT: 'Snapshot 修订已变化（他人已确认）。刷新当前状态并基于最新修订重新预览后再确认。',
  SOURCE_CHANGED: '暂存材料内容已变化；请重新预览获取新的来源摘要后再确认。',
  SOURCE_DIGEST_MISMATCH: '来源摘要与预览不一致，请重新预览。',
  REVISION_STALE: '请重新预览材料后再确认。',
  BINDING_REQUIRED: '项目尚未绑定仓库；请先在项目页绑定仓库，再确认写入 Snapshot。',
}

function refusalToNext(code: string): string {
  return NEXT_BY_CODE[code] ?? '核对错误码和当前项目、版本、修订后重试；详细原因见 actions。'
}

export function createMaterialIntakeService(ports: MaterialIntakePorts, options: MaterialIntakeOptions = {}) {
  const materialStore = createMaterialStore(ports.store)
  const cs = createContinuityStore(ports.store)
  const inboxStore = createExchangeInboxStore(ports.store)
  const nowIso = () => {
    const raw = ports.clock ? ports.clock() : new Date().toISOString()
    return Number.isNaN(Date.parse(raw)) ? new Date().toISOString() : raw
  }

  function originTrusted(ctx: Context, write: boolean): boolean {
    const trusted = [options.origin, ...(options.trustedOrigins ?? [])].filter((x): x is string => typeof x === 'string' && x.length > 0)
    if (!trusted.length) return true
    const sent = ctx.request.origin
    if (sent === undefined) return !write
    return trusted.includes(sent)
  }

  async function subjectOf(ctx: Context, mode: 'read' | 'write'): Promise<Id> {
    if (ports.sessions) {
      const held = mode === 'write' ? await ports.sessions.writer(ctx) : await ports.sessions.live(ctx)
      const id = asId(held?.account?.accountId)
      if (!id) throw new Refusal(401, 'SESSION_REQUIRED')
      return id
    }
    if (!originTrusted(ctx, mode === 'write')) throw new ExchangeError(403, 'FORBIDDEN', {reason: 'ORIGIN_REFUSED', next: 'Use the Host web origin.'})
    const id = asId(ctx.actor)
    if (!id) throw new Refusal(401, 'SESSION_REQUIRED')
    return id
  }

  async function authorizeProject(actor: Id, projectIdRaw: string, versionIdRaw: string, needWrite: boolean) {
    const project = await ports.projects.find(projectIdRaw as Id)
    if (!project) throw new ExchangeError(404, 'NOT_FOUND', {next: refusalToNext('NOT_FOUND'), actions: ['choose-project']})
    const access = await ports.projects.access(projectIdRaw as Id, actor)
    if (access === null || access === undefined) throw new ExchangeError(404, 'NOT_FOUND', {next: '你没有该项目的访问权限。', actions: ['request-project-access']})
    if (needWrite && access !== 'write') {
      throw new ExchangeError(403, 'FORBIDDEN', {reason: 'PROJECT_WRITE_REQUIRED', next: refusalToNext('FORBIDDEN'), actions: ['request-write-access']})
    }
    const versions = await ports.projects.versions(projectIdRaw as Id)
    if (!versions.some(v => String(v.versionId) === versionIdRaw)) {
      throw new ExchangeError(422, 'VERSION_UNKNOWN', {path: 'versionId', next: '选择属于该项目下的版本后重试。', actions: ['select-version']})
    }
    return {project, access}
  }

  type StagedDownloadRow = {
    owner: string, scopeKey: string, localPath: string, contentSha256: string,
    view?: {entryKind?: string, sourceId?: string | null, weakIdentity?: boolean},
  }

  function loadVerifiedStaged(stagingId: string, actor: Id, expectedScope: {projectId: string, versionId: string, repoId: string, ref: string}) {
    const rec = inboxStore.getDownload<StagedDownloadRow>(stagingId)
    if (!rec) throw new ExchangeError(404, 'NOT_FOUND', {path: 'stagingId', next: '未找到该私有暂存材料；请先在收件箱选中下载。', actions: ['select-staging']})
    if (String(rec.owner) !== String(actor)) {
      throw new ExchangeError(404, 'NOT_FOUND', {path: 'stagingId', next: '该私有暂存引用不属于当前主体；请使用本人下载的材料。', actions: ['select-own-staging']})
    }
    let parts: unknown[] = []
    try { parts = JSON.parse(rec.scopeKey) as unknown[] } catch { parts = [] }
    const normalizeRef = (value: unknown) => String(value ?? '').replace(/^refs\/heads\//, '').replace(/^heads\//, '')
    if (!Array.isArray(parts) || parts.length < 5 || String(parts[1]) !== expectedScope.projectId || String(parts[2]) !== expectedScope.versionId
      || String(parts[3]) !== expectedScope.repoId || !normalizeRef(parts[4]) || normalizeRef(parts[4]) !== normalizeRef(expectedScope.ref)) {
      throw new ExchangeError(409, 'OUT_OF_SCOPE', {
        reason: 'STAGING_SCOPE_MISMATCH', path: 'stagingId',
        next: '该暂存材料绑定在其他项目、版本、仓库或分支范围下；请在原范围操作或为当前范围单独下载。', actions: ['switch-scope'],
      })
    }
    let bytes: Buffer
    try { bytes = readFileSync(rec.localPath) } catch {
      throw new ExchangeError(409, 'STALE', {reason: 'STAGED_FILE_MISSING', next: '本机私有暂存文件已不存在，请重新下载后再预览。', actions: ['redownload-staging']})
    }
    const actualSha = sha256Hex(bytes)
    if (actualSha !== String(rec.contentSha256).toLowerCase()) {
      throw new ExchangeError(409, 'CONFLICT', {
        reason: 'STAGED_DIGEST_MISMATCH', path: 'stagingId',
        next: '私有暂存内容摘要与下载回执不符，禁止预览；请删除后重新下载。', actions: ['redownload-staging'],
      })
    }
    const repoIdPart = String(parts[3] ?? ''), refPart = String(parts[4] ?? '')
    const fileName = basename(rec.localPath) || 'material.txt'
    return {
      rec, bytes, materialSha256: actualSha, fileName,
      stagedRepoId: repoIdPart, stagedRef: refPart,
      weakIdentity: rec.view?.weakIdentity === true, sourceId: rec.view?.sourceId ?? null,
    }
  }

  function buildAnchor(scope: Scope, expectedRevision: number, bindingRevision: number, materialSha256: string): Anchor {
    const candidate = {
      baseSha: null,
      headSha: sha256Hex('t03-material-head:' + materialSha256),
      treeSha: sha256Hex('t03-material-tree:' + materialSha256),
      observedAt: nowIso(), bindingRevision,
      planDigest: digestOf([]),
      revision: expectedRevision,
    }
    const parsed = parseAnchor(candidate)
    if (!parsed.ok) throw new ExchangeError(500, 'INTERNAL', {next: 'Anchor construction failed.'})
    return parsed.value
  }

  const bad = (path: string): ExchangeError => new ExchangeError(400, 'INVALID_INPUT', {
    path, next: refusalToNext('INVALID_INPUT'), actions: ['fix-request'],
  })

  type OverrideInfo = {category: string, reason: string, revision: number} | null

  async function previewInternal(ctx: Context, rawInput: unknown, extra: {signal?: AbortSignal, overrideInfo?: OverrideInfo, forceCategory?: MaterialCategory, categorySource?: 'auto' | 'manual'}) {
    const parsed = parseMaterialPreviewRequest(rawInput)
    if (!parsed.ok) throw bad(parsed.error.path)
    const p = parsed.value
    const actor = await subjectOf(ctx, 'write')

    const inputScope: ScopeLike = {
      projectId: String(p.projectId), versionId: String(p.versionId),
      repoId: p.repoId !== undefined ? String(p.repoId) : 'pending-repo', ref: p.ref ?? 'main',
    }
    const {project, access} = await authorizeProject(actor, inputScope.projectId, inputScope.versionId, false)
    // Resolve staged record metadata first for owner/scope provenance; file hash read next.
    const stagedMeta = inboxStore.getDownload<StagedDownloadRow>(p.stagingId)
    if (!stagedMeta) throw new ExchangeError(404, 'NOT_FOUND', {path: 'stagingId', next: '未找到该私有暂存材料；请先在收件箱选中下载。', actions: ['select-staging']})
    if (String(stagedMeta.owner) !== String(actor)) throw new ExchangeError(404, 'NOT_FOUND', {path: 'stagingId', next: '私有暂存引用不属于当前主体。', actions: ['select-own-staging']})
    let scopeKeyParts: unknown[] = []
    try { scopeKeyParts = JSON.parse(stagedMeta.scopeKey) as unknown[] } catch { scopeKeyParts = [] }
    const stagedRepoId = Array.isArray(scopeKeyParts) && scopeKeyParts.length >= 5 ? String(scopeKeyParts[3]) : ''
    const stagedRef = Array.isArray(scopeKeyParts) && scopeKeyParts.length >= 5 ? String(scopeKeyParts[4]) : ''
    const repoId = p.repoId !== undefined ? String(p.repoId) : (stagedRepoId || (project.binding?.repoId ? String(project.binding.repoId) : '') || 'repo-exchange')
    const ref = p.ref ?? stagedRef
    const scope: ScopeLike = {projectId: String(p.projectId), versionId: String(p.versionId), repoId, ref}

    const loaded = loadVerifiedStaged(p.stagingId, actor, scope)
    if (project.binding?.repoId && String(project.binding.repoId) !== scope.repoId) {
      throw new ExchangeError(422, 'OUT_OF_SCOPE', {path: 'repoId', reason: 'REPOSITORY_OUT_OF_SCOPE', next: '使用项目绑定的仓库标识。', actions: ['use-bound-repo']})
    }
    const scopeParsed = parseScope(scope)
    if (!scopeParsed.ok) throw bad(scopeParsed.error.path)
    const typedScope: Scope = scopeParsed.value

    if (extra.signal?.aborted) throw cancelledError()

    const bytes = loaded.bytes
    let isBinary = false
    let text = ''
    try {
      text = new TextDecoder('utf-8', {fatal: true}).decode(bytes)
    } catch { isBinary = true }

    const storedOverride = materialStore.getOverride(String(actor), p.stagingId)
    const manualCat = extra.forceCategory ?? p.category ?? (storedOverride ? storedOverride.category as MaterialCategory : undefined)
    const det = detectMaterialCategory({
      fileName: loaded.fileName, text: isBinary ? undefined : text, bytes,
      ...(manualCat !== undefined ? {manualCategory: manualCat} : {}),
    })
    const category: MaterialCategory = det.category
    const categorySource: 'auto' | 'manual' = manualCat !== undefined ? 'manual' : (extra.categorySource ?? 'auto')
    const overrideRevision = extra.overrideInfo ? extra.overrideInfo.revision : (storedOverride ? storedOverride.revision : undefined)

    const failureSummary = !isBinary && text.trim() ? summarizeMaterialEvidence(text) : null
    const dataSection = category === 'data'
      ? previewDataset({format: (det.dataFormat ?? 'json') as DataFormat, text})
      : null

    let codeSection: Record<string, unknown> | null = null
    if (category === 'code') {
      const cf: CodeFormat = (det.codeFormat ?? 'source') as CodeFormat
      if (cf === 'zip') {
        let bp: MaterialBaselineData | null = null
        if (options.baselineProvider) bp = await options.baselineProvider(scope, p.baselineCommit) ?? null
        codeSection = inspectZipBytes(bytes, {
          ...(bp?.files ? {baselineFiles: bp.files} : {}),
          ...(p.baselineCommit ? {baselineCommit: p.baselineCommit} : bp?.commit ? {baselineCommit: bp.commit} : {}),
        }) as unknown as Record<string, unknown>
      } else if (cf === 'diff') {
        let bp: MaterialBaselineData | null = null
        if (options.baselineProvider) bp = await options.baselineProvider(scope, p.baselineCommit) ?? null
        codeSection = previewCodeDiff({
          text,
          ...(bp?.files ? {baselineFiles: bp.files} : {baselineFiles: null}),
          ...(p.baselineCommit || bp?.commit ? {baselineCommit: p.baselineCommit ?? bp?.commit ?? null} : {}),
          ...(p.baselineCommit ? {expectedBaselineCommit: p.baselineCommit} : {}),
        }) as unknown as Record<string, unknown>
      } else {
        let baselineText: string | null = null
        if (options.baselineProvider) {
          const bp = await options.baselineProvider(scope, p.baselineCommit) ?? null
          if (bp?.files && typeof bp.files[loaded.fileName] === 'string') baselineText = bp.files[loaded.fileName]!
        }
        codeSection = previewSourceFile({fileName: loaded.fileName, text, ...(baselineText !== null ? {baselineText} : {})}) as unknown as Record<string, unknown>
      }
    }

    options.hooks?.afterAnalysis?.()
    if (extra.signal?.aborted) throw cancelledError()

    const scopeKey = scopeKeyOf(typedScope)
    const expectedRevision = cs.getScopeState(scopeKey)?.revision ?? 0
    const bindingRevision = project.binding?.revision ?? 0
    const activeSnap: Snapshot | null = cs.getActiveSnapshot(scopeKey)
    const baseGaps = ['TRUST_UNVERIFIED_MATERIAL', ...(categorySource === 'manual' ? ['MANUALLY_CLASSIFIED_UNVERIFIED'] : [])]
    if (category === 'binary' || (category === 'report' && isBinary)) baseGaps.push('EVIDENCE_REQUIRES_ORIGINAL_VERIFIER_PATH')

    const sourceDto = {
      stagingId: p.stagingId,
      sourceId: loaded.sourceId ?? (p.stagingId),
      name: loaded.fileName, bytes: bytes.byteLength, sha256: loaded.materialSha256, contentSha256: loaded.materialSha256,
      weakIdentity: loaded.weakIdentity || loaded.rec.view?.weakIdentity === true, trust: 'unverified' as const,
      accessMode: access === 'write' ? 'write' : 'read',
    }
    void access

    if (category === 'text') {
      // Pre-commit cancel check BEFORE entering receipt staging writes. Once receipt is entered and
      // commits, never throw CANCELLED afterwards: complete registry write and return committed result.
      if (extra.signal?.aborted) throw cancelledError()
      const anchor = buildAnchor(typedScope, expectedRevision, bindingRevision, loaded.materialSha256)
      const receiptRequestId = 'matrcpt-' + randomUUID().replace(/-/g, '')
      const receipt = await ports.continuityService.receipt(ctx, {
        projectId: scope.projectId, versionId: scope.versionId, repoId: scope.repoId, ref: scope.ref,
        text, requestId: receiptRequestId, anchor, expectedRevision,
      })
      const proposal = receipt.proposal as Proposal
      const previewId = String(proposal.previewId)
      materialStore.putPreviewRecord({
        previewId, owner: String(actor), scopeKey, stagingId: p.stagingId, materialSha256: loaded.materialSha256,
        category, createdAt: nowIso(), previewKind: 'receipt', sourceDigest: proposal.sourceDigest, expectedRevision: proposal.expectedRevision,
      })
      return {
        schemaVersion: 1 as const, kind: 'material-preview' as const,
        category, categorySource, ...(overrideRevision !== undefined ? {overrideRevision} : {}),
        previewKind: 'receipt' as const, previewId, sourceDigest: proposal.sourceDigest, expectedRevision: proposal.expectedRevision,
        staged: true as const, confirmable: true, proposal, items: receipt.items,
        receipt: {
          readyForConfirmation: receipt.readyForConfirmation, claimConflicts: receipt.claimConflicts,
          pendingClues: receipt.pendingClues, canAdvanceWatermark: receipt.canAdvanceWatermark, verifierProof: false,
        },
        candidates: [], editable: null,
        suggestedDecisions: proposal.conflicts.map(c => ({sourceId: String(c.sourceId), action: 'EXCLUDE', taskKeys: []})),
        failureSummary, data: null, code: null, binary: null,
        source: sourceDto, gaps: [...new Set([...baseGaps, ...proposal.gaps.map(String)])],
        trust: 'unverified' as const, verifierProof: false as const, pendingVerification: true as const,
        executed: false as const, appliedToWorktree: false as const,
        confirmEndpoint: '/api/v1/continuity/exchange/material-confirm' as const,
      }
    }

    // Candidate-based preview categories: document, prompt, data, code, report, binary, unknown.
    const excerptSource = category === 'data' && dataSection
      ? `数据集 ${(dataSection as {rowCount?: number}).rowCount ?? 0} 行`
      : category === 'code' && codeSection
        ? `代码/包静态预览（文件 ${Array.isArray((codeSection as {files?: unknown[]}).files) ? (codeSection as {files: unknown[]}).files.length : 0} 个）`
        : (text || loaded.fileName).replace(/\s+/g, ' ').trim().slice(0, 220) || loaded.fileName
    const candidateTitle = loaded.fileName.slice(0, 120)
    const candSeedId = 'matcand-' + sha256Hex(`${p.stagingId}:${category}:${loaded.materialSha256}`).slice(0, 24)
    const logicalSourcePath = 'materials/' + category + '/' + candSeedId + '-' + loaded.fileName.replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 80)

    const obs = localCandidateObservation({...typedScope}, {
      candidateId: candSeedId, title: candidateTitle, sourcePath: logicalSourcePath,
      kind: 'report', excerpt: excerptSource.slice(0, 300), line: null,
    }, {observedAt: nowIso()})

    const contentDigest = digestOf({
      materialSha256: loaded.materialSha256, scope: typedScope, category, expectedRevision,
      dataSummary: dataSection ? {rowCount: (dataSection as {rowCount?: number}).rowCount, parseErrorCount: (dataSection as {parseErrorCount?: number}).parseErrorCount} : null,
      codeSummary: codeSection ? {baselineMatch: (codeSection as {baselineMatch?: boolean | null}).baselineMatch} : null,
    })
    const anchor = buildAnchor(typedScope, expectedRevision, bindingRevision, loaded.materialSha256)
    const built = buildContinuityPreview({
      scope: {...typedScope, actor}, anchor, observations: [obs], sourceReads: [],
      tasks: [], taskIndex: [], evidence: [], handoffs: [], previousSnapshot: activeSnap,
      sourceDigest: contentDigest, coverage: obs.coverage, ttlMs: 15 * 60 * 1000,
    })
    const proj = projectCandidateConfirmation({
      proposal: built.proposal, observations: [obs], briefs: built.candidates, decisions: [], priorDecisions: [],
      scope: {...typedScope, actor}, tasks: [],
    })
    const proposal = proj.proposal
    const parsedProposal = parseProposal(proposal)
    if (!parsedProposal.ok) {
      throw new ExchangeError(500, 'INTERNAL', {next: 'Material candidate proposal failed contract validation: ' + parsedProposal.error.path})
    }
    const validatedProposal = parsedProposal.value
    const cov = combineCoverage([built.coverage])

    const staged: StagedContinuityPreview = {
      kind: 'preview', previewId: String(validatedProposal.previewId), scopeKey, owner: String(actor),
      scope: {...typedScope, actor}, anchor: validatedProposal.anchor, proposal: validatedProposal,
      sourceDigest: validatedProposal.sourceDigest, expectedRevision: validatedProposal.expectedRevision,
      bindingRevision, rootRef: project.binding?.rootRef ? String(project.binding.rootRef) : null,
      planDigest: validatedProposal.anchor.planDigest, hasPlanSource: false,
      coverage: cov, mappingFrozen: false, readyForConfirmation: validatedProposal.conflicts.length === 0,
      snapshotTasks: activeSnap ? activeSnap.tasks : [], observations: [obs], evidence: [],
      decisions: proj.decisions, pendingDecisions: built.pendingDecisions, items: proj.items,
      claimConflicts: [], allClaimConflicts: [],
      candidateMode: true, candidateBriefs: built.candidates, taskOptions: [],
      sourceReads: [], githubRecheckInput: null, localRecheckInput: null,
      githubHeadSha: null, githubSourceDigest: null, localHeadSha: null, localSourceDigest: null,
      createdAt: nowIso(),
    }
    // Pre-commit cancel check BEFORE staging transaction; after commit never throw CANCELLED.
    if (extra.signal?.aborted) throw cancelledError()
    cs.putPreviewIfAbsent(staged)
    materialStore.putPreviewRecord({
      previewId: String(validatedProposal.previewId), owner: String(actor), scopeKey, stagingId: p.stagingId,
      materialSha256: loaded.materialSha256, category, createdAt: nowIso(), previewKind: 'candidate',
      sourceDigest: validatedProposal.sourceDigest, expectedRevision: validatedProposal.expectedRevision,
    })

    const codeGaps = codeSection && Array.isArray((codeSection as {gaps?: unknown}).gaps)
      ? ((codeSection as {gaps: string[]}).gaps ?? []).map(String) : []
    const dataGaps = dataSection ? dataSection.gaps.map(String) : []
    const gaps = [...new Set([
      ...baseGaps, ...codeGaps, ...dataGaps,
      ...(category === 'unknown' ? ['UNRECOGNIZED_MATERIAL_TYPE'] : []),
      ...validatedProposal.gaps.map(String),
    ])]

    return {
      schemaVersion: 1 as const, kind: 'material-preview' as const,
      category, categorySource, ...(overrideRevision !== undefined ? {overrideRevision} : {}),
      previewKind: 'candidate' as const,
      previewId: String(validatedProposal.previewId), sourceDigest: validatedProposal.sourceDigest,
      expectedRevision: validatedProposal.expectedRevision,
      staged: true as const, confirmable: validatedProposal.conflicts.length === 0,
      proposal: validatedProposal, items: proj.items,
      receipt: {readyForConfirmation: validatedProposal.conflicts.length === 0, claimConflicts: [], pendingClues: [], canAdvanceWatermark: false, verifierProof: false},
      candidates: [{
        candidateId: candSeedId, sourceId: obs.stableId, title: candidateTitle, excerpt: excerptSource.slice(0, 300),
        editable: true, executable: false, taskKey: null,
      }],
      editable: {sourceId: obs.stableId, fields: ['title', 'notes'], action: 'CLASSIFY'},
      suggestedDecisions: validatedProposal.conflicts.map(c => ({sourceId: String(c.sourceId), action: 'EXCLUDE', taskKeys: []})),
      failureSummary, data: dataSection, code: codeSection,
      binary: category === 'binary' || (category === 'report' && isBinary)
        ? {bytes: bytes.byteLength, sha256: loaded.materialSha256, previewable: false, textPreview: null, note: '二进制/图片材料仅登记为待核对附件，不内联执行。'}
        : null,
      source: sourceDto, gaps,
      trust: 'unverified' as const, verifierProof: false as const, pendingVerification: true as const,
      executed: false as const, appliedToWorktree: false as const,
      confirmEndpoint: '/api/v1/continuity/exchange/material-confirm' as const,
    }
  }

  async function preview(ctx: Context, input: unknown, extra: {signal?: AbortSignal} = {}) {
    return previewInternal(ctx, input, extra.signal ? {signal: extra.signal} : {})
  }

  async function manualClassify(ctx: Context, input: unknown, extra: {signal?: AbortSignal} = {}) {
    const parsed = parseMaterialClassifyRequest(input)
    if (!parsed.ok) throw bad(parsed.error.path)
    const actor = await subjectOf(ctx, 'write')
    const req = parsed.value
    await authorizeProject(actor, String(req.projectId), String(req.versionId), true)
    const stagedMeta = inboxStore.getDownload<StagedDownloadRow>(req.stagingId)
    if (!stagedMeta || String(stagedMeta.owner) !== String(actor)) {
      throw new ExchangeError(404, 'NOT_FOUND', {path: 'stagingId', next: '私有暂存引用不存在或不属于当前主体。', actions: ['select-staging']})
    }
    if (extra.signal?.aborted) throw cancelledError()
    const cur = materialStore.getOverride(String(actor), req.stagingId)
    // Build/stage preview FIRST. If preview cancels or fails before its commit, override is untouched.
    // Once preview has committed, always persist its matching override and return the committed result.
    const previewed = await previewInternal(ctx, {
      projectId: req.projectId, versionId: req.versionId, stagingId: req.stagingId,
      ...(req.repoId !== undefined ? {repoId: req.repoId} : {}), ...(req.ref !== undefined ? {ref: req.ref} : {}),
    }, {
      ...(extra.signal ? {signal: extra.signal} : {}),
      forceCategory: req.category, categorySource: 'manual',
    })
    const saved = materialStore.upsertOverride({
      owner: String(actor), stagingId: req.stagingId, projectId: String(req.projectId),
      category: req.category, reason: req.reason ?? '人工归类',
      expectedRevision: req.expectedRevision ?? (cur ? cur.revision : 0), nowIso: nowIso(),
    })
    return {...previewed, overrideRevision: saved.revision, categorySource: 'manual' as const}
  }

  async function confirm(ctx: Context, input: unknown, extra: {signal?: AbortSignal} = {}) {
    const parsed = parseMaterialConfirmRequest(input)
    if (!parsed.ok) throw bad(parsed.error.path)
    const actor = await subjectOf(ctx, 'write')
    if (extra.signal?.aborted) throw cancelledError()
    const req = parsed.value

    const mrec = materialStore.getPreviewRecord(req.previewId)
    if (!mrec) throw new ExchangeError(404, 'NOT_FOUND', {path: 'previewId', next: refusalToNext('PREVIEW_NOT_FOUND'), actions: ['repreview-material']})
    if (String(mrec.owner) !== String(actor)) {
      throw new ExchangeError(404, 'NOT_FOUND', {path: 'previewId', next: '该预览不属于当前主体，禁止代为确认。', actions: ['own-preview-only']})
    }
    const staged = cs.getPreview(req.previewId)
    if (!staged || String(staged.owner) !== String(actor)) {
      throw new ExchangeError(404, 'NOT_FOUND', {path: 'previewId', next: '预览暂存不存在或不属于当前主体。', actions: ['repreview-material']})
    }

    const pProject = String(req.projectId), pVersion = String(req.versionId)
    if (String(staged.scope.projectId) !== pProject || String(staged.scope.versionId) !== pVersion) {
      throw new ExchangeError(409, 'OUT_OF_SCOPE', {
        reason: 'SCOPE_MISMATCH', path: 'projectId',
        next: '预览属于其他项目或版本范围，禁止跨范围确认。', actions: ['switch-scope'],
      })
    }
    await authorizeProject(actor, pProject, pVersion, true)
    const repoId = req.repoId !== undefined ? String(req.repoId) : String(staged.scope.repoId)
    const ref = req.ref ?? String(staged.scope.ref)
    const scopeForHash = {projectId: String(staged.scope.projectId), versionId: String(staged.scope.versionId), repoId, ref}
    const expectedScopeKey = JSON.stringify([scopeForHash.projectId, scopeForHash.versionId, scopeForHash.repoId, scopeForHash.ref])
    if (String(mrec.scopeKey) !== expectedScopeKey) {
      throw new ExchangeError(409, 'OUT_OF_SCOPE', {reason: 'PREVIEW_SCOPE_MISMATCH', path: 'previewId', next: '材料预览属于其他仓库或分支，禁止跨范围确认。', actions: ['switch-scope']})
    }
    const nowStaged = loadVerifiedStaged(mrec.stagingId, actor, scopeForHash)
    if (mrec.materialSha256 !== nowStaged.materialSha256) {
      throw new ExchangeError(409, 'SOURCE_CHANGED', {path: 'stagingId', next: '暂存材料摘要已变化，请重新预览后再确认。', actions: ['repreview-material']})
    }
    if (extra.signal?.aborted) throw cancelledError()

    const snapshot: Snapshot = await ports.continuityService.apply(ctx, {
      projectId: pProject, versionId: pVersion, repoId, ref,
      previewId: req.previewId, sourceDigest: req.sourceDigest, expectedRevision: req.expectedRevision,
      requestId: req.requestId, decisions: req.decisions,
    })

    const cat = mrec.category
    const registeredAs = cat === 'data' ? 'candidate-dataset'
      : cat === 'document' || cat === 'prompt' ? 'candidate-requirement'
        : cat === 'binary' || cat === 'report' ? 'pending-evidence-material'
          : cat === 'code' ? 'static-code-review-candidate'
            : cat === 'text' ? 'receipt-snapshot' : 'candidate-material'
    return {
      schemaVersion: 1 as const,
      previewId: req.previewId, requestId: req.requestId,
      revision: snapshot.revision, snapshotRevision: snapshot.revision, previousRevision: snapshot.previousRevision,
      snapshot,
      registration: {
        category: cat, registeredAs, trust: 'unverified' as const,
        trainable: false as const, trained: false as const,
        appliedToWorktree: false as const, verifierUpgraded: false as const, dispatched: false as const,
      },
    }
  }

  return {preview, manualClassify, confirm}
}

export type MaterialIntakeService = ReturnType<typeof createMaterialIntakeService>
export {MATERIAL_CATEGORIES as MATERIAL_SERVICE_CATEGORIES, refusalToNext as materialNextForCode}
