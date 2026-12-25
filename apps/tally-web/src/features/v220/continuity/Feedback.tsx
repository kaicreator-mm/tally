// R8.1 C11 experience & Element feedback panel (workbench feedback summary + record + candidates + export).
// - Opens summary from Workbench (via ContinuityResume toggle) and exports reuse / improve / new candidates.
// - Reuses R8 locked 14-element retrieval via elements/find.mjs (client-side instant search, adopted=false).
// - Talks to Host C11 routes over existing http ports or same-origin fetch with CSRF token.
// - Never uses dangerouslySetInnerHTML, never auto-publishes, never upgrades status, never dispatches tasks.

import {useCallback, useEffect, useMemo, useRef, useState} from 'react'
import type {TaskKey} from '../../../../../../packages/tally-contracts/src/index.ts'
import type {
  FeedbackSummary, FeedbackOutcome, FeedbackMatchVerdict, FeedbackElementInfo, FeedbackCandidateKind,
  FeedbackRecord,
} from '../../../../../../packages/tally-engineering-business/src/continuity/feedback.ts'
import type {HttpLike, FetchLike} from '../task-detail/handoff.ts'
import {c08Locale} from '../../../i18n/v220/C08/index.ts'
import * as elementFind from '../../../elements/find.mjs'

type ElementHit = FeedbackElementInfo & {score?: number}
type ElementRetrieveResult = {
  ok: boolean
  error?: string
  query: string
  repository: string
  commit: string
  poolSize: number
  adopted: boolean
  candidates: ElementHit[]
  hitIds: string[]
  noHit: boolean
  emptyQuery?: boolean
}

type ElementFindBridge = {
  findElements: (query: string) => ElementHit[]
  retrieveElements: (query: string, options?: {inputContract?: string, limit?: number}) => ElementRetrieveResult
  elementPool: () => FeedbackElementInfo[]
  elementPoolInfo: () => {repository: string, commit: string, poolSize: number, adopted: boolean}
}

const elementsApi = elementFind as unknown as ElementFindBridge

export type FeedbackScopeInput = {
  projectId?: string
  versionId?: string
  repoId?: string
  ref?: string
}

export type FeedbackClientOptions = {
  http?: HttpLike
  fetchLike?: FetchLike
  baseUrl?: string
  csrfToken?: string
}

export type FeedbackRecordClientInput = FeedbackScopeInput & {
  scope?: FeedbackScopeInput
  outcome?: string
  [key: string]: unknown
}

export type FeedbackClient = {
  summary: (query: FeedbackScopeInput & {lang?: string}) => Promise<FeedbackSummary>
  record: (input: FeedbackRecordClientInput) => Promise<Record<string, unknown>>
  exportCandidates: (input: FeedbackScopeInput & {format?: string, lang?: string, scope?: FeedbackScopeInput}) => Promise<Record<string, unknown>>
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

function unwrapTransport(res: unknown): unknown {
  if (isObj(res)) {
    if (res.ok === false) {
      const f = isObj(res.failure) ? res.failure : isObj(res.error) ? res.error : {}
      throw new Error(typeof f.code === 'string' && f.code ? f.code : 'CONTINUITY_FEEDBACK_HTTP_FAILED')
    }
    if (res.ok === true && 'value' in res) return res.value
  }
  return res
}

function cleanScopeParts(scope: FeedbackScopeInput): {projectId: string, versionId: string, repoId?: string, ref: string} {
  const projectId = (scope.projectId ?? '').trim()
  const versionId = (scope.versionId ?? '').trim()
  const repoId = (scope.repoId ?? '').trim()
  const ref = (scope.ref ?? '').trim() || 'main'
  return {projectId, versionId, ...(repoId ? {repoId} : {}), ref}
}

export function createFeedbackClient(options: FeedbackClientOptions = {}): FeedbackClient {
  const baseUrl = (options.baseUrl ?? '/api/v1').replace(/\/+$/, '')
  const fetchFn: FetchLike = options.fetchLike ?? (async (url, init) => {
    if (typeof globalThis.fetch !== 'function') throw new Error('FETCH_UNAVAILABLE')
    const r = await globalThis.fetch(url, init)
    return {status: r.status, text: () => r.text()}
  })

  async function send(method: 'GET' | 'POST', apiPath: string, body?: unknown): Promise<unknown> {
    if (options.http) {
      const raw = method === 'GET'
        ? await options.http.read(apiPath)
        : await options.http.write(apiPath, body, options.csrfToken, 'POST')
      return unwrapTransport(raw)
    }
    const headers: Record<string, string> = {}
    if (method === 'POST') {
      headers['content-type'] = 'application/json'
      if (options.csrfToken !== undefined) headers['x-csrf-token'] = options.csrfToken
    }
    const res = await fetchFn(baseUrl + apiPath, {
      method, headers, credentials: 'same-origin',
      ...(body !== undefined ? {body: JSON.stringify(body)} : {}),
    })
    const text = await res.text()
    let parsed: unknown = undefined
    try { parsed = text ? JSON.parse(text) : undefined } catch { parsed = undefined }
    if (res.status < 200 || res.status >= 300) {
      const code = isObj(parsed) && isObj(parsed.error) && typeof parsed.error.code === 'string'
        ? parsed.error.code
        : (res.status === 401 ? 'SESSION_REQUIRED' : 'FEEDBACK_HTTP_' + res.status)
      throw new Error(code)
    }
    return parsed
  }

  return {
    async summary(query) {
      const s = cleanScopeParts(query)
      const params = new URLSearchParams()
      params.set('projectId', s.projectId)
      params.set('versionId', s.versionId)
      if (s.repoId) params.set('repoId', s.repoId)
      params.set('ref', s.ref)
      if (query.lang) params.set('lang', query.lang)
      const raw = await send('GET', '/continuity/feedback?' + params.toString())
      if (!isObj(raw) || raw.kind !== 'FEEDBACK_SUMMARY') throw new Error('INVALID_FEEDBACK_SUMMARY')
      return raw as unknown as FeedbackSummary
    },
    async record(input) {
      const {scope: scopeIn, ...rest} = input
      const s = cleanScopeParts(scopeIn ?? input)
      const body = {...rest, scope: s}
      const raw = await send('POST', '/continuity/feedback', body)
      if (!isObj(raw)) throw new Error('INVALID_FEEDBACK_RECORD_REPLY')
      return raw
    },
    async exportCandidates(input) {
      const {scope: scopeIn, ...rest} = input
      const s = cleanScopeParts(scopeIn ?? input)
      const body = {...rest, scope: s, projectId: s.projectId, versionId: s.versionId}
      const raw = await send('POST', '/continuity/feedback/export', body)
      if (!isObj(raw)) throw new Error('INVALID_FEEDBACK_EXPORT_REPLY')
      return raw
    },
  }
}

export type FeedbackClientPorts = {
  record: FeedbackClient['record']
  summary: FeedbackClient['summary']
  exportCandidates: FeedbackClient['exportCandidates']
}

export type FeedbackProps = {
  scope?: FeedbackScopeInput
  projectId?: string
  versionId?: string
  repoId?: string
  ref?: string
  taskKey?: TaskKey
  lang?: string
  http?: HttpLike
  csrfToken?: string
  fetchLike?: FetchLike
  baseUrl?: string
  ports?: Partial<FeedbackClientPorts>
  autoLoad?: boolean
  initialSummary?: FeedbackSummary | null
  onClose?: () => void
  className?: string
  compact?: boolean
}

const OUTCOME_ORDER: readonly FeedbackOutcome[] = ['success', 'failure', 'unconfirmed', 'retry', 'correction']
const VERIFICATION_STATUSES = ['PASS', 'FAIL', 'NOT_RUN', 'ENV_BLOCKED', 'UNKNOWN'] as const

const COPY = {
  zh: {
    title: '经验与 Element 回流',
    boundary: '经验与 Element 回流仅归档并生成候选：不自动发布到 Domain Elements（adopted=false）、不自动升级任务状态、不用于训练、不派发真实任务。',
    outcomes: {success: '成功', failure: '失败', unconfirmed: '未确认', retry: '重试', correction: '人工纠正'} as Record<FeedbackOutcome, string>,
    correctedCount: '已纠正失败',
    unresolvedCount: '未闭环失败',
    openFeedback: '打开回流汇总',
    summaryTitle: '回流汇总',
    refresh: '刷新',
    retry: '重试',
    loading: '正在读取回流汇总…',
    scopeRequired: '请先选择项目和版本后查看经验回流汇总。',
    empty: '当前范围尚无经验回流记录。可在下方记录成功、失败、未确认、重试或人工纠正经验。',
    recordTitle: '记录经验',
    elementQuery: '元件检索词（复用 R8 锁定 14 项检索）',
    retrieve: '检索元件',
    retrievalMeta: '锁定检索池 14 项，adopted=false（未采用）',
    noRetrievalHit: '14 项检索无命中',
    matchVerdict: '匹配判定',
    verdicts: {hit: '命中', 'no-hit': '无命中', 'false-match': '误匹配', unverified: '未核对'} as Record<FeedbackMatchVerdict, string>,
    evidenceId: '证据 ID',
    sourceSha: '来源提交 SHA',
    commandId: '验证命令标识',
    verificationStatus: '验证状态',
    applicability: '适用范围',
    rollback: '回退摘要',
    reason: '原因 / 摘要',
    corrects: '人工纠正目标（可选）',
    correctsPlaceholder: '选择要纠正的失败记录（不选则按同证据自动匹配）',
    submit: '记录回流经验',
    submitting: '正在记录…',
    recordedOk: '经验已归档（未发布、未升级状态、未派发）。',
    deduplicatedOk: '相同证据已去重，未重复计数。',
    candidatesTitle: '复用 / 改进 / 新增候选',
    allKinds: '全部候选类型',
    candidateKinds: {reuse: '复用候选', improve: '改进候选', new: '新增候选'} as Record<FeedbackCandidateKind, string>,
    facets: {source: '来源', applicability: '适用范围', reason: '原因', verification: '验证', rollback: '回退摘要'},
    noCandidates: '暂无可导出的候选。',
    exportTitle: '导出候选',
    formatLabel: '导出格式',
    exportBtn: '导出候选',
    exportBusy: '正在导出…',
    download: '下载导出文件',
    exported: (n: number) => `已导出 ${n} 个候选（仅本地文件导出，未发布、未自动采用）。`,
    reviewOnly: '仅供人工评审（PENDING_HUMAN_REVIEW）',
    close: '收起',
  },
  en: {
    title: 'Experience & Element feedback',
    boundary: 'Experience & Element feedback archives and proposes candidates only: not auto-published to Domain Elements (adopted=false), no auto task status upgrade, not for training, no real tasks dispatched.',
    outcomes: {success: 'Success', failure: 'Failure', unconfirmed: 'Unconfirmed', retry: 'Retry', correction: 'Manual correction'} as Record<FeedbackOutcome, string>,
    correctedCount: 'Corrected failures',
    unresolvedCount: 'Open failures',
    openFeedback: 'Open feedback summary',
    summaryTitle: 'Feedback summary',
    refresh: 'Refresh',
    retry: 'Retry',
    loading: 'Loading feedback summary…',
    scopeRequired: 'Select a project and version to view feedback summary.',
    empty: 'No feedback recorded in this scope yet. Record success, failure, unconfirmed, retry or correction below.',
    recordTitle: 'Record experience',
    elementQuery: 'Element query (reuses locked R8 14 capabilities)',
    retrieve: 'Retrieve elements',
    retrievalMeta: 'Locked pool of 14 items, adopted=false (not adopted)',
    noRetrievalHit: 'No hits in locked 14 elements',
    matchVerdict: 'Match verdict',
    verdicts: {hit: 'Hit', 'no-hit': 'No hit', 'false-match': 'False match', unverified: 'Unverified'} as Record<FeedbackMatchVerdict, string>,
    evidenceId: 'Evidence ID',
    sourceSha: 'Source commit SHA',
    commandId: 'Verification command ID',
    verificationStatus: 'Verification status',
    applicability: 'Applicable scope',
    rollback: 'Rollback summary',
    reason: 'Reason / summary',
    corrects: 'Correct failure (optional)',
    correctsPlaceholder: 'Select a failure record to correct (auto-matches same evidence if empty)',
    submit: 'Record feedback',
    submitting: 'Recording…',
    recordedOk: 'Feedback archived (not published, no status upgrade, not dispatched).',
    deduplicatedOk: 'Duplicate evidence deduplicated; not counted again.',
    candidatesTitle: 'Reuse / Improve / New candidates',
    allKinds: 'All candidate kinds',
    candidateKinds: {reuse: 'Reuse candidate', improve: 'Improve candidate', new: 'New candidate'} as Record<FeedbackCandidateKind, string>,
    facets: {source: 'Source', applicability: 'Applicable scope', reason: 'Reason', verification: 'Verification', rollback: 'Rollback summary'},
    noCandidates: 'No candidates to export yet.',
    exportTitle: 'Export candidates',
    formatLabel: 'Export format',
    exportBtn: 'Export candidates',
    exportBusy: 'Exporting…',
    download: 'Download export file',
    exported: (n: number) => `Exported ${n} candidates (local export only; nothing published or auto-adopted).`,
    reviewOnly: 'Human review only (PENDING_HUMAN_REVIEW)',
    close: 'Collapse',
  },
}

function codeOf(e: unknown): string {
  return e instanceof Error && e.message ? e.message.slice(0, 160) : 'ERROR'
}

function makeUiRequestId(): string {
  return 'fbui-' + Math.random().toString(36).slice(2, 12) + '-' + Date.now().toString(36)
}

type ExportBox = {
  content: string
  filename: string
  candidateCount: number
  format: 'json' | 'markdown'
  url: string | null
}

const fieldStyle = {width: '100%', maxWidth: '100%', minWidth: 0, boxSizing: 'border-box' as const}
const wrapRowStyle = {display: 'flex', flexWrap: 'wrap' as const, gap: 8, alignItems: 'flex-end', minWidth: 0, maxWidth: '100%'}
const labelStyle = {display: 'flex', flexDirection: 'column' as const, gap: 3, flex: '1 1 180px', minWidth: 0, maxWidth: '100%', fontSize: 12}

export function ContinuityFeedback(props: FeedbackProps) {
  const locale = c08Locale(props.lang)
  const t = locale === 'en' ? COPY.en : COPY.zh

  const client = useMemo(() => createFeedbackClient({
    ...(props.http ? {http: props.http} : {}),
    ...(props.fetchLike ? {fetchLike: props.fetchLike} : {}),
    ...(props.baseUrl ? {baseUrl: props.baseUrl} : {}),
    ...(props.csrfToken !== undefined ? {csrfToken: props.csrfToken} : {}),
  }), [props.http, props.fetchLike, props.baseUrl, props.csrfToken])

  const ops = useMemo<FeedbackClientPorts>(() => ({
    record: props.ports?.record ?? client.record,
    summary: props.ports?.summary ?? client.summary,
    exportCandidates: props.ports?.exportCandidates ?? client.exportCandidates,
  }), [props.ports, client])

  const pId = (props.projectId ?? props.scope?.projectId ?? '').trim()
  const vId = (props.versionId ?? props.scope?.versionId ?? '').trim()
  const rId = (props.repoId ?? props.scope?.repoId ?? '').trim()
  const refVal = (props.ref ?? props.scope?.ref ?? '').trim() || 'main'
  const scopeReady = Boolean(pId && vId)
  const scopeKey = JSON.stringify([pId, vId, rId, refVal])
  const scopeKeyRef = useRef(scopeKey)
  scopeKeyRef.current = scopeKey

  const [summary, setSummary] = useState<FeedbackSummary | null>(props.initialSummary ?? null)
  const [loadBusy, setLoadBusy] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')

  const [outcome, setOutcome] = useState<FeedbackOutcome>('success')
  const [elementQuery, setElementQuery] = useState('')
  const [hits, setHits] = useState<ElementHit[]>([])
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [matchVerdict, setMatchVerdict] = useState<FeedbackMatchVerdict>('unverified')
  const [retrievalMeta, setRetrievalMeta] = useState<{commit: string, poolSize: number, adopted: boolean}>(() => {
    try { return elementsApi.elementPoolInfo() } catch { return {commit: '', poolSize: 14, adopted: false} }
  })
  const [retrievedOnce, setRetrievedOnce] = useState(false)
  const [evidenceId, setEvidenceId] = useState('')
  const [sourceSha, setSourceSha] = useState('')
  const [commandId, setCommandId] = useState('')
  const [verificationStatus, setVerificationStatus] = useState<string>('NOT_RUN')
  const [applicability, setApplicability] = useState('')
  const [rollback, setRollback] = useState('')
  const [reason, setReason] = useState('')
  const [correctsEventId, setCorrectsEventId] = useState('')
  const [formRequestId, setFormRequestId] = useState(makeUiRequestId)
  const [submitBusy, setSubmitBusy] = useState(false)
  const [recordNotice, setRecordNotice] = useState<{deduplicated: boolean, text: string} | null>(null)
  const [kindFilter, setKindFilter] = useState<'all' | FeedbackCandidateKind>('all')

  const [exportFormat, setExportFormat] = useState<'json' | 'markdown'>('json')
  const [exportBusy, setExportBusy] = useState(false)
  const [exportResult, setExportResult] = useState<ExportBox | null>(null)
  const exportUrlRef = useRef<string | null>(null)
  const exportSeqRef = useRef(0)

  const loadSeq = useRef(0)
  useEffect(() => () => {
    loadSeq.current++
    exportSeqRef.current++
    if (exportUrlRef.current) {
      try { URL.revokeObjectURL(exportUrlRef.current) } catch { /* ignore */ }
    }
  }, [])

  const scopeBody = useMemo(() => ({
    projectId: pId, versionId: vId, ...(rId ? {repoId: rId} : {}), ref: refVal,
  }), [pId, vId, rId, refVal])

  const loadSummary = useCallback(async () => {
    if (!scopeReady) { setLoadError(''); return }
    const reqScope = scopeKey
    const seq = ++loadSeq.current
    setLoadBusy(true)
    setLoadError('')
    try {
      const res = await ops.summary({...scopeBody, lang: locale})
      if (loadSeq.current !== seq || scopeKeyRef.current !== reqScope) return
      setSummary(res)
    } catch (e) {
      if (loadSeq.current !== seq || scopeKeyRef.current !== reqScope) return
      setLoadError(codeOf(e))
    } finally {
      if (loadSeq.current === seq) setLoadBusy(false)
    }
  }, [ops, scopeBody, scopeKey, scopeReady, locale])

  const loadRef = useRef(loadSummary)
  loadRef.current = loadSummary

  useEffect(() => {
    exportSeqRef.current++
    setSummary(props.initialSummary ?? null)
    setExportResult(null)
    setExportBusy(false)
    setRecordNotice(null)
    setLoadError('')
    setActionError('')
    setCorrectsEventId('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey])

  useEffect(() => {
    if (props.autoLoad === false || !scopeReady) return
    void loadRef.current()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey, props.autoLoad])

  function runRetrieve(): void {
    setActionError('')
    const res = elementsApi.retrieveElements(elementQuery)
    setRetrievedOnce(true)
    if (!res.ok) {
      setHits([])
      setSelectedIds([])
      if (res.error !== 'QUERY_REQUIRED') setMatchVerdict('no-hit')
      return
    }
    setHits(res.candidates)
    setRetrievalMeta({commit: res.commit, poolSize: res.poolSize, adopted: res.adopted})
    setSelectedIds(res.hitIds.slice(0, 1))
    setMatchVerdict(res.noHit ? 'no-hit' : 'hit')
  }

  function toggleElement(id: string, checked: boolean): void {
    setSelectedIds(prev => checked ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter(x => x !== id))
  }

  async function submitFeedback(): Promise<void> {
    if (submitBusy || !scopeReady) return
    setSubmitBusy(true)
    setActionError('')
    setRecordNotice(null)
    const reqScope = scopeKey
    try {
      const body: Record<string, unknown> = {
        scope: scopeBody,
        outcome,
        elementQuery,
        elementIds: matchVerdict === 'no-hit' ? [] : selectedIds,
        matchVerdict: selectedIds.length === 0 && matchVerdict === 'hit' ? (elementQuery.trim() ? 'no-hit' : 'unverified') : matchVerdict,
        evidenceId: evidenceId.trim() || undefined,
        sourceSha: sourceSha.trim() || undefined,
        commandId: commandId.trim() || undefined,
        verification: {status: verificationStatus, ...(commandId.trim() ? {commandId: commandId.trim()} : {})},
        applicability: applicability.trim() || undefined,
        rollback: rollback.trim() || undefined,
        reason,
        requestId: formRequestId,
      }
      if (correctsEventId) body.correctsEventId = correctsEventId
      if (props.taskKey) body.taskKey = props.taskKey
      if (locale === 'en') body.lang = 'en'
      const res = await ops.record(body)
      if (scopeKeyRef.current !== reqScope) return
      const dedup = res.deduplicated === true
      setRecordNotice({deduplicated: dedup, text: dedup ? t.deduplicatedOk : t.recordedOk})
      setFormRequestId(makeUiRequestId())
      setCorrectsEventId('')
      await loadSummary()
    } catch (e) {
      if (scopeKeyRef.current !== reqScope) return
      setActionError(codeOf(e))
    } finally {
      setSubmitBusy(false)
    }
  }

  function clearExportResult(): void {
    exportSeqRef.current++
    if (exportUrlRef.current) {
      try { URL.revokeObjectURL(exportUrlRef.current) } catch { /* ignore */ }
      exportUrlRef.current = null
    }
    setExportResult(null)
  }

  function onFormatChange(next: 'json' | 'markdown'): void {
    // Format change invalidates any prior/in-flight result so stale JSON is never shown under Markdown.
    clearExportResult()
    setExportFormat(next)
  }

  async function runExport(explicitFormat?: 'json' | 'markdown'): Promise<void> {
    if (exportBusy || !scopeReady) return
    const fmt: 'json' | 'markdown' = explicitFormat ?? exportFormat
    if (explicitFormat && explicitFormat !== exportFormat) setExportFormat(explicitFormat)
    const reqScope = scopeKey
    if (exportUrlRef.current) {
      try { URL.revokeObjectURL(exportUrlRef.current) } catch { /* ignore */ }
      exportUrlRef.current = null
    }
    setExportResult(null)
    const seq = ++exportSeqRef.current
    setExportBusy(true)
    setActionError('')
    try {
      const res = await ops.exportCandidates({scope: scopeBody, projectId: pId, versionId: vId, ...(rId ? {repoId: rId} : {}), ref: refVal, format: fmt, lang: locale})
      if (exportSeqRef.current !== seq || scopeKeyRef.current !== reqScope) return
      const resFormat = res.format === 'markdown' ? 'markdown' : res.format === 'json' ? 'json' : null
      if (resFormat !== fmt) throw new Error('EXPORT_FORMAT_MISMATCH')
      if (typeof res.content !== 'string') throw new Error('INVALID_EXPORT_CONTENT')
      const content = res.content
      const filename = typeof res.filename === 'string' && res.filename ? res.filename : (fmt === 'markdown' ? 'feedback.md' : 'feedback.json')
      const mimeType = typeof res.mimeType === 'string' && res.mimeType ? res.mimeType : (fmt === 'markdown' ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8')
      let url: string | null = null
      try {
        if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof Blob !== 'undefined') {
          url = URL.createObjectURL(new Blob([content], {type: mimeType}))
          exportUrlRef.current = url
        }
      } catch { url = null }
      setExportResult({
        content, filename,
        candidateCount: typeof res.candidateCount === 'number' ? res.candidateCount : 0,
        format: fmt,
        url,
      })
    } catch (e) {
      if (exportSeqRef.current !== seq || scopeKeyRef.current !== reqScope) return
      setActionError(codeOf(e))
    } finally {
      if (exportSeqRef.current === seq) setExportBusy(false)
    }
  }

  const correctedIds = useMemo(() => new Set(summary?.corrections.correctedFailureIds ?? []), [summary])
  const openFailureOptions = useMemo(() => {
    const recs: readonly FeedbackRecord[] = summary?.records ?? []
    return recs.filter(r => r.outcome === 'failure' && !correctedIds.has(r.feedbackId))
  }, [summary, correctedIds])

  function onCorrectsChange(value: string): void {
    setCorrectsEventId(value)
    if (!value) return
    const target = (summary?.records ?? []).find(r => r.feedbackId === value)
    if (target) {
      if (target.evidenceId) setEvidenceId(target.evidenceId)
      else setEvidenceId('')
      if (!commandId && target.verification.commandId) setCommandId(target.verification.commandId)
    }
  }

  const visibleCandidates = (summary?.candidates ?? []).filter(c => kindFilter === 'all' || c.kind === kindFilter)
  const cls = 'c11-feedback' + (props.className ? ' ' + props.className : '')

  return <section className={cls} data-testid="feedback-panel" data-scope-key={scopeKey} style={{minWidth: 0, maxWidth: '100%'}}>
    <div style={{display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8}}>
      <h4 style={{margin: 0, fontSize: '0.95rem'}}>{t.title}</h4>
      <div style={{display: 'flex', flexWrap: 'wrap', gap: 6}}>
        <button type="button" data-testid="feedback-refresh" disabled={loadBusy || !scopeReady} onClick={() => { void loadSummary() }}>{t.refresh}</button>
        {props.onClose && <button type="button" data-testid="feedback-close" onClick={props.onClose}>{t.close}</button>}
      </div>
    </div>
    <p className="c08-hint" data-testid="feedback-boundary-notice">{t.boundary}</p>

    {(loadError || actionError) && <div className="c08-error" data-testid="feedback-error-box">
      <p role="alert" data-testid="feedback-error">{loadError || actionError}</p>
      <button type="button" data-testid="feedback-retry" disabled={loadBusy} onClick={() => { setActionError(''); void loadSummary() }}>{t.retry}</button>
    </div>}

    <section className="c08-section" data-testid="feedback-summary"
      data-total={summary?.total ?? 0} data-loaded={summary ? 'true' : 'false'}
      style={{marginTop: 8, minWidth: 0, maxWidth: '100%'}} aria-label={t.summaryTitle}>
      <h5 style={{margin: '0 0 6px'}}>{t.summaryTitle}</h5>
      {!scopeReady && <p className="c08-hint" data-testid="feedback-scope-required">{t.scopeRequired}</p>}
      {scopeReady && loadBusy && !summary && <p role="status" data-testid="feedback-loading" className="c08-status">{t.loading}</p>}
      {summary && <>
        <div style={{display: 'flex', flexWrap: 'wrap', gap: 6, margin: '4px 0'}} data-testid="feedback-outcome-counts">
          {OUTCOME_ORDER.map(o => <span key={o} data-testid={'feedback-count-' + o} data-count={summary.outcomes[o] ?? 0}
            style={{padding: '2px 8px', borderRadius: 4, background: 'var(--t-panel-2, transparent)', border: '1px solid var(--t-line, transparent)'}}>
            {t.outcomes[o]}: {summary.outcomes[o] ?? 0}
          </span>)}
          <span data-testid="feedback-corrected-count" data-count={summary.corrections.correctedFailureCount} style={{padding: '2px 8px'}}>
            {t.correctedCount}: {summary.corrections.correctedFailureCount}
          </span>
          <span data-testid="feedback-unresolved-count" data-count={summary.corrections.unresolvedFailureCount} style={{padding: '2px 8px'}}>
            {t.unresolvedCount}: {summary.corrections.unresolvedFailureCount}
          </span>
        </div>
        {summary.chains.length > 0 && <p className="c08-hint" data-testid="feedback-chain-summary">
          {summary.chains.map(ch => ch.outcomes.join('→')).join(' | ')}
        </p>}
        {summary.total === 0 && <p className="c08-hint" data-testid="feedback-empty">{t.empty}</p>}
      </>}
    </section>

    {scopeReady && <section className="c08-section" data-testid="feedback-record-section" style={{marginTop: 8, minWidth: 0, maxWidth: '100%'}}>
      <h5 style={{margin: '0 0 6px'}}>{t.recordTitle}</h5>
      <form data-testid="feedback-record-form" onSubmit={e => { e.preventDefault(); void submitFeedback() }} style={{display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0, maxWidth: '100%'}}>
        <div style={wrapRowStyle}>
          <label style={labelStyle}>{locale === 'en' ? 'Outcome' : '结果类型'}
            <select data-testid="feedback-outcome" value={outcome} onChange={e => setOutcome(e.target.value as FeedbackOutcome)} style={fieldStyle}>
              {OUTCOME_ORDER.map(o => <option key={o} value={o}>{t.outcomes[o]}</option>)}
            </select>
          </label>
          <label style={labelStyle}>{t.verificationStatus}
            <select data-testid="feedback-verification-status" value={verificationStatus} onChange={e => setVerificationStatus(e.target.value)} style={fieldStyle}>
              {VERIFICATION_STATUSES.map(v => <option key={v} value={v}>{v}</option>)}
            </select>
          </label>
        </div>

        <div style={wrapRowStyle}>
          <label style={{...labelStyle, flex: '2 1 260px'}}>{t.elementQuery}
            <input data-testid="feedback-element-query" value={elementQuery} maxLength={500} onChange={e => setElementQuery(e.target.value)} style={fieldStyle}/>
          </label>
          <button type="button" data-testid="feedback-retrieve" onClick={runRetrieve}>{t.retrieve}</button>
        </div>
        {retrievedOnce && <div data-testid="feedback-retrieval-box" style={{minWidth: 0, maxWidth: '100%'}}>
          <p className="c08-hint" data-testid="feedback-retrieval-meta" data-adopted={String(retrievalMeta.adopted)}>
            {t.retrievalMeta} · commit {retrievalMeta.commit}
          </p>
          {hits.length === 0 && <p className="c08-hint" data-testid="feedback-element-nohit">{t.noRetrievalHit}</p>}
          <div style={{display: 'flex', flexDirection: 'column', gap: 4, maxWidth: '100%', minWidth: 0}}>
            {hits.map(h => <div key={h.id} data-testid="feedback-element-hit" data-element-id={h.id} style={{overflowWrap: 'anywhere', wordBreak: 'break-word'}}>
              <label style={{display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 12}}>
                <input type="checkbox" value={h.id} checked={selectedIds.includes(h.id)} onChange={e => toggleElement(h.id, e.target.checked)} style={{marginTop: 2}}/>
                <span><strong>{h.id}</strong>{h.symbol ? ` · ${h.symbol}` : ''}{h.summary ? ` · ${h.summary}` : ''}</span>
              </label>
              <div className="c08-hint" style={{paddingLeft: 20}}>{h.inputContract ?? ''} → {h.outputContract ?? ''} · avoid: {h.avoid ?? ''}</div>
            </div>)}
          </div>
        </div>}

        <div style={wrapRowStyle}>
          <label style={labelStyle}>{t.matchVerdict}
            <select data-testid="feedback-match-verdict" value={matchVerdict} onChange={e => setMatchVerdict(e.target.value as FeedbackMatchVerdict)} style={fieldStyle}>
              {(['hit', 'no-hit', 'false-match', 'unverified'] as const).map(v => <option key={v} value={v}>{t.verdicts[v]}</option>)}
            </select>
          </label>
          <label style={labelStyle}>{t.evidenceId}
            <input data-testid="feedback-evidence-id" value={evidenceId} onChange={e => setEvidenceId(e.target.value)} style={fieldStyle}/>
          </label>
          <label style={labelStyle}>{t.sourceSha}
            <input data-testid="feedback-source-sha" value={sourceSha} onChange={e => setSourceSha(e.target.value)} style={fieldStyle}/>
          </label>
        </div>

        <div style={wrapRowStyle}>
          <label style={labelStyle}>{t.commandId}
            <input data-testid="feedback-command-id" value={commandId} onChange={e => setCommandId(e.target.value)} style={fieldStyle}/>
          </label>
          <label style={labelStyle}>{t.applicability}
            <input data-testid="feedback-applicability" value={applicability} onChange={e => setApplicability(e.target.value)} style={fieldStyle}/>
          </label>
          <label style={labelStyle}>{t.rollback}
            <input data-testid="feedback-rollback" value={rollback} onChange={e => setRollback(e.target.value)} style={fieldStyle}/>
          </label>
        </div>

        {openFailureOptions.length > 0 && <label style={{...labelStyle, maxWidth: '100%'}}>{t.corrects}
          <select data-testid="feedback-corrects" value={correctsEventId} onChange={e => onCorrectsChange(e.target.value)} style={fieldStyle}>
            <option value="">{t.correctsPlaceholder}</option>
            {openFailureOptions.map(r => <option key={r.feedbackId} value={r.feedbackId}>{r.feedbackId} · {r.evidenceId ?? ''} · {r.reason.slice(0, 40)}</option>)}
          </select>
        </label>}

        <label style={{...labelStyle, maxWidth: '100%'}}>{t.reason}
          <textarea data-testid="feedback-reason" value={reason} rows={3} onChange={e => setReason(e.target.value)} style={fieldStyle}/>
        </label>

        <div style={{display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center'}}>
          <button type="submit" data-testid="feedback-submit" disabled={submitBusy}>{submitBusy ? t.submitting : t.submit}</button>
          {recordNotice && <p role="status" className="c08-status" data-testid="feedback-record-status" data-deduplicated={recordNotice.deduplicated ? 'true' : 'false'} style={{margin: 0, flex: '1 1 200px'}}>{recordNotice.text}</p>}
        </div>
      </form>
    </section>}

    <section className="c08-section" data-testid="feedback-candidates" style={{marginTop: 8, minWidth: 0, maxWidth: '100%'}}>
      <div style={{display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8}}>
        <h5 style={{margin: 0}}>{t.candidatesTitle}</h5>
        <label style={{fontSize: 12, display: 'flex', alignItems: 'center', gap: 6, minWidth: 0}}>
          <select data-testid="feedback-kind-filter" value={kindFilter} onChange={e => setKindFilter(e.target.value as 'all' | FeedbackCandidateKind)}>
            <option value="all">{t.allKinds}</option>
            {(['reuse', 'improve', 'new'] as const).map(k => <option key={k} value={k}>{t.candidateKinds[k]}</option>)}
          </select>
        </label>
      </div>
      <p className="c08-hint" data-testid="feedback-candidate-counts" data-total-candidates={summary?.candidateCounts.total ?? 0}>
        {t.candidateKinds.reuse}={summary?.candidateCounts.reuse ?? 0} · {t.candidateKinds.improve}={summary?.candidateCounts.improve ?? 0} · {t.candidateKinds.new}={summary?.candidateCounts.new ?? 0}
      </p>
      {visibleCandidates.length === 0 && <p className="c08-hint" data-testid="feedback-no-candidates">{t.noCandidates}</p>}
      <ul data-testid="feedback-candidate-list" style={{listStyle: 'none', padding: 0, margin: '6px 0', display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0, maxWidth: '100%'}}>
        {visibleCandidates.map(c => <li key={c.candidateId} data-testid="feedback-candidate" data-candidate-id={c.candidateId} data-kind={c.kind} data-element-id={c.targetElementId ?? ''}
          style={{border: '1px solid var(--t-line, transparent)', borderRadius: 4, padding: '8px 10px', minWidth: 0, maxWidth: '100%', overflowWrap: 'anywhere', background: 'var(--t-panel-2, transparent)'}}>
          <div style={{display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between', fontSize: 12, marginBottom: 4}}>
            <strong data-testid="feedback-candidate-kind">{t.candidateKinds[c.kind]}{c.targetElementId ? ' · ' + c.targetElementId : ''}</strong>
            <span className="c08-hint" data-testid="feedback-candidate-state">adopted={String(c.adopted)} · {t.reviewOnly}</span>
          </div>
          <p className="c08-hint" data-testid="feedback-candidate-source" style={{margin: '3px 0'}}>
            <strong>{t.facets.source}</strong>: {c.source.projectId}/{c.source.versionId}@{c.source.repoId}:{c.source.ref} · sha={c.source.sourceSha ?? '—'} · evidence={c.source.evidenceIds.join(', ') || '—'} · refs={c.source.sourceRefs.join(', ') || '—'} · commit={c.source.commit}
          </p>
          <p data-testid="feedback-candidate-applicability" style={{margin: '3px 0', fontSize: 12, overflowWrap: 'anywhere'}}>
            <strong>{t.facets.applicability}</strong>: {c.applicability}
          </p>
          <p data-testid="feedback-candidate-reason" style={{margin: '3px 0', fontSize: 12, overflowWrap: 'anywhere'}}>
            <strong>{t.facets.reason}</strong>: {c.reason}
          </p>
          <p data-testid="feedback-candidate-verification" style={{margin: '3px 0', fontSize: 12, overflowWrap: 'anywhere'}}>
            <strong>{t.facets.verification}</strong>: [{c.verification.status}] {c.verification.summary}
          </p>
          <p className="c08-hint" data-testid="feedback-candidate-rollback" style={{margin: '3px 0'}}>
            <strong>{t.facets.rollback}</strong>: {c.rollback}
          </p>
        </li>)}
      </ul>
    </section>

    <section className="c08-section" data-testid="feedback-export" style={{marginTop: 8, minWidth: 0, maxWidth: '100%'}}>
      <h5 style={{margin: '0 0 6px'}}>{t.exportTitle}</h5>
      <div style={{display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8}}>
        <label style={{fontSize: 12, display: 'flex', alignItems: 'center', gap: 6}}>{t.formatLabel}
          <select data-testid="feedback-export-format" value={exportFormat} onChange={e => onFormatChange(e.target.value === 'markdown' ? 'markdown' : 'json')}>
            <option value="json">JSON</option>
            <option value="markdown">Markdown</option>
          </select>
        </label>
        <button type="button" data-testid="feedback-export-btn" disabled={exportBusy || !scopeReady} onClick={() => { void runExport() }}>
          {exportBusy ? t.exportBusy : t.exportBtn}
        </button>
        <button type="button" data-testid="feedback-export-json-btn" disabled={exportBusy || !scopeReady} onClick={() => { void runExport('json') }}>
          {locale === 'en' ? 'Export JSON' : '导出 JSON'}
        </button>
        <button type="button" data-testid="feedback-export-markdown-btn" disabled={exportBusy || !scopeReady} onClick={() => { void runExport('markdown') }}>
          {locale === 'en' ? 'Export Markdown' : '导出 Markdown'}
        </button>
      </div>
      {exportBusy && <p role="status" className="c08-hint" data-testid="feedback-export-busy">{t.exportBusy}</p>}
      {exportResult && <div style={{marginTop: 6, minWidth: 0, maxWidth: '100%'}}>
        <p role="status" className="c08-status" data-testid="feedback-export-status" data-format={exportResult.format} data-state="done" data-candidate-count={exportResult.candidateCount}>{t.exported(exportResult.candidateCount)}</p>
        {exportResult.url && <p style={{margin: '4px 0'}}>
          <a data-testid="feedback-download-link" href={exportResult.url} download={exportResult.filename}>{t.download} ({exportResult.filename})</a>
        </p>}
        <textarea readOnly data-testid="feedback-export-preview" data-format={exportResult.format} value={exportResult.content} rows={8} aria-label={t.exportTitle} style={{...fieldStyle, fontFamily: 'var(--t-mono, monospace)', fontSize: 11}}/>
      </div>}
    </section>
  </section>
}

export {ContinuityFeedback as Feedback, ContinuityFeedback as FeedbackPanel}
export default ContinuityFeedback
