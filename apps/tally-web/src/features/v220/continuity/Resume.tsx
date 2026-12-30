// R8.1 C08 workbench continue/resume panel (continuity/Resume.tsx).
// Wires C06 state/preview/apply/restore and C07 next into one shared-snapshot first screen:
// baseline, external changes, completed (VERIFIED+CURRENT), pending verification, running (real runs),
// blocked, and next item in exact C07 order. Reuses R8 list table (DataTable), taskHref and DAG
// (layout + DagCanvas). Never dispatches execution, never auto-applies preview, never renders raw HTML.
import {useCallback, useEffect, useMemo, useRef, useState} from 'react'
import type {TaskKey} from '../../../../../../packages/tally-contracts/src/index.ts'
import type {Proposal, Scope} from '../../../../../../packages/tally-contracts/src/continuity/index.ts'
import {isSafeTargetHref} from '../../../../../../packages/tally-engineering-business/src/continuity/intent.ts'
import type {ClarificationOption, ProjectNextResult} from '../../../../../../packages/tally-engineering-business/src/continuity/intent.ts'
import {scheduleSummaryOf} from '../../../../../../packages/tally-engineering-business/src/continuity/schedule.ts'
import type {ScheduleSummary} from '../../../../../../packages/tally-engineering-business/src/continuity/schedule.ts'
import type {ReceiptClientPorts} from '../../../../../../packages/tally-engineering-business/src/continuity/report.ts'
import {ContinuityPreview} from './Preview.tsx'
import type {PreviewConfirmPayload} from './Preview.tsx'
import {ContinuityReceipt} from './Receipt.tsx'
import {ProjectActions} from './Actions.tsx'
import {ContinuityFeedback} from './Feedback.tsx'
import type {FeedbackClientPorts} from './Feedback.tsx'
import {DataTable} from '../list/index.ts'
import type {Column} from '../list/index.ts'
import {layout} from '../tasks/index.ts'
import type {NodeSpec, Status} from '../tasks/index.ts'
import {DagCanvas} from '../tasks/StageView.tsx'
import {taskHref} from '../workbench/index.ts'
import type {HandoffClientPorts, HttpLike, FetchLike} from '../task-detail/handoff.ts'
import type {ProjectDraftStore} from '../conversations/index.ts'
import {c08Locale, c08Text} from '../../../i18n/v220/C08/index.ts'
import type {C08Key} from '../../../i18n/v220/C08/index.ts'
import {
  createContinuityClient, buildResumeModel, filterResumeTasks, initialResumeFilter,
  parseResumeFilter, createScopeRequestGuard, isInitializedSnapshot, appendScopeParams, parseContinuityHashScope,
} from './client.ts'
import type {ContinuityClient, ContinuityScopeInput, ContinuityState, ScopeTaskRow, CandidatePreviewDetail} from './client.ts'

export type ResumeProjectOption = {
  projectId: string
  name: string
  repository?: string
  binding?: {repoId: string, rootRef?: string} | null
  versions: readonly {versionId: string, name?: string, canonicalVersion?: string}[]
}

export type StageGraphViewLike = {
  nodes: NodeSpec[]
  status?: Record<string, Status>
  revision?: number
}

export type ContinuityResumePorts = {
  state: ContinuityClient['state']
  next: ContinuityClient['next']
  preview: ContinuityClient['preview']
  apply: ContinuityClient['apply']
  applyPreview: ContinuityClient['applyPreview']
  restore: ContinuityClient['restore']
  readTasks: ContinuityClient['readTasks']
  stage: ContinuityClient['stage']
}

export type ContinuityResumeProps = {
  scope?: ContinuityScopeInput
  projectId?: string
  versionId?: string
  repoId?: string
  ref?: string
  taskKey?: TaskKey
  subject?: string
  projects?: readonly ResumeProjectOption[]
  candidateVersions?: readonly (string | {versionId: string})[]
  lang?: string
  http?: HttpLike
  csrfToken?: string
  fetchLike?: FetchLike
  ports?: Partial<ContinuityResumePorts> & {handoff?: HandoffClientPorts, receipt?: ReceiptClientPorts}
  autoLoad?: boolean
  showActions?: boolean
  compact?: boolean
  className?: string
  draftStore?: ProjectDraftStore
  loadStageGraph?: (input: {projectId: string, versionId: string, phase: string, repoId?: string, ref?: string}) => Promise<StageGraphViewLike | null>
  onOpenTarget?: (href: string) => void
  onScopeChange?: (projectId: string, versionId: string) => void
  initialState?: ContinuityState | null
  initialNext?: ProjectNextResult | null
  initialTasks?: readonly ScopeTaskRow[]
  initialPreview?: Proposal | null
  showFeedback?: boolean
  initialFeedbackOpen?: boolean
  feedbackPorts?: Partial<FeedbackClientPorts>
}

type Bundle = {
  scopeKey: string
  state: ContinuityState | null
  next: ProjectNextResult | null
  tasks: ScopeTaskRow[]
  nextError: string
  tasksError: string
}

const PHASES = ['requirements', 'architecture', 'implementation', 'testing', 'operations'] as const

function codeOf(e: unknown): string {
  return e instanceof Error && e.message ? e.message.slice(0, 120) : 'ERROR'
}

function scopeMatchesInitial(st: ContinuityState | null | undefined, projectId: string, versionId: string): ContinuityState | null {
  if (!st || !projectId || !versionId) return null
  if (!isInitializedSnapshot(st)) return st.projectId === projectId && st.versionId === versionId ? st : null
  for (const t of st.tasks) if (t.taskKey.projectId !== projectId || t.taskKey.versionId !== versionId) return null
  return st
}

function readStoredFilter(key: string): ResumeFilterLike {
  try {
    const g = globalThis as {sessionStorage?: {getItem(k: string): string | null}}
    const raw = g.sessionStorage?.getItem(key)
    return raw === null || raw === undefined ? initialResumeFilter() : parseResumeFilter(raw)
  } catch { return initialResumeFilter() }
}

type ResumeFilterLike = ReturnType<typeof initialResumeFilter>

function writeStoredFilter(key: string, value: ResumeFilterLike): void {
  try {
    const g = globalThis as {sessionStorage?: {setItem(k: string, v: string): void}}
    g.sessionStorage?.setItem(key, JSON.stringify(value))
  } catch {/* best effort */}
}

function safeTaskHref(k: TaskKey, scope?: {repoId?: string, ref?: string}): string {
  try { return taskHref(k, scope) } catch {
    const base = `#/workbench?projectId=${encodeURIComponent(String(k.projectId))}&versionId=${encodeURIComponent(String(k.versionId))}`
    return appendScopeParams(base, scope ?? {})
  }
}

export function ContinuityResume(props: ContinuityResumeProps) {
  const locale = c08Locale(props.lang)
  const t = useCallback((key: C08Key, params?: Record<string, string | number>) => c08Text(locale, key, params), [locale])
  const intentLang = locale === 'en' ? 'en' : 'zh'

  const httpClient = useMemo(() => createContinuityClient({
    ...(props.http ? {http: props.http} : {}),
    ...(props.fetchLike ? {fetchLike: props.fetchLike} : {}),
    ...(props.csrfToken !== undefined ? {csrfToken: props.csrfToken} : {}),
  }), [props.http, props.fetchLike, props.csrfToken])

  const ops = useMemo<ContinuityResumePorts>(() => ({
    state: props.ports?.state ?? httpClient.state,
    next: props.ports?.next ?? httpClient.next,
    preview: props.ports?.preview ?? httpClient.preview,
    apply: props.ports?.apply ?? httpClient.apply,
    applyPreview: props.ports?.applyPreview ?? httpClient.applyPreview,
    restore: props.ports?.restore ?? httpClient.restore,
    readTasks: props.ports?.readTasks ?? httpClient.readTasks,
    stage: props.ports?.stage ?? httpClient.stage,
  }), [httpClient, props.ports])

  const baseProjectId = props.projectId ?? props.scope?.projectId ?? ''
  const baseVersionId = props.versionId ?? props.scope?.versionId ?? ''
  const baseRepoId = props.repoId ?? props.scope?.repoId ?? ''
  const baseRef = props.ref ?? props.scope?.ref ?? 'main'
  const baseScopeKey = JSON.stringify([baseProjectId, baseVersionId, baseRepoId, baseRef])

  const [overrides, setOverrides] = useState<Record<string, string>>({})
  useEffect(() => { setOverrides({}) }, [baseScopeKey])

  const mergedScope = {...(baseProjectId ? {projectId: baseProjectId} : {}), ...(baseVersionId ? {versionId: baseVersionId} : {}),
    ...(baseRepoId ? {repoId: baseRepoId} : {}), ref: baseRef, ...overrides}
  const effProjectId = (mergedScope.projectId ?? '').trim()
  const effVersionId = (mergedScope.versionId ?? '').trim()
  const projOption = (props.projects ?? []).find(p => p.projectId === effProjectId)
  const effRepoId = projOption?.binding?.repoId || (mergedScope.repoId ?? '').trim() || ''
  const effRef = (mergedScope.ref ?? '').trim() || 'main'

  const scopeKey = JSON.stringify([effProjectId, effVersionId, effRepoId, effRef])
  const scopeKeyRef = useRef(scopeKey)
  scopeKeyRef.current = scopeKey

  const nonDefaultRef = Boolean(effRef && effRef !== 'main')
  const linkScope = {...(effRepoId ? {repoId: effRepoId} : {}), ...(effRef ? {ref: effRef} : {})}
  const nextScope = useMemo(() => ({
    ...(effProjectId ? {projectId: effProjectId} : {}),
    ...(effVersionId ? {versionId: effVersionId} : {}),
    ...(nonDefaultRef ? {...(effRepoId ? {repoId: effRepoId} : {}), ref: effRef} : {}),
  }), [effProjectId, effVersionId, effRepoId, effRef, nonDefaultRef])
  const stateScope = useMemo(() => ({projectId: effProjectId, versionId: effVersionId, ...(effRepoId ? {repoId: effRepoId} : {}), ref: effRef}), [effProjectId, effVersionId, effRepoId, effRef])

  const candidateVersionStrings = useMemo(() => {
    const out: string[] = []
    const push = (v: unknown) => { if (typeof v === 'string' && v.trim() && !out.includes(v.trim())) out.push(v.trim()) }
    if (props.candidateVersions) {
      for (const item of props.candidateVersions) push(typeof item === 'string' ? item : item?.versionId)
    } else {
      for (const v of projOption?.versions ?? []) push(v.versionId)
    }
    return out
  }, [props.candidateVersions, projOption])

  const filterStorageKey = `tally.c08.resume.filter:${props.subject ?? ''}:${effProjectId}:${effVersionId}`
  const [filterBox, setFilterBox] = useState<{scopeKey: string, filter: ResumeFilterLike}>(() => ({scopeKey, filter: readStoredFilter(filterStorageKey)}))
  const filter = filterBox.scopeKey === scopeKey ? filterBox.filter : readStoredFilter(filterStorageKey)

  const initState = scopeMatchesInitial(props.initialState, baseProjectId, baseVersionId)
  const [bundle, setBundle] = useState<Bundle>(() => ({
    scopeKey,
    state: initState,
    next: props.initialNext ?? null,
    tasks: props.initialTasks ? [...props.initialTasks] : [],
    nextError: '', tasksError: '',
  }))
  const current = bundle.scopeKey === scopeKey ? bundle : null
  const [previewBox, setPreviewBox] = useState<{scopeKey: string, proposal: Proposal, detail?: CandidatePreviewDetail | null} | null>(
    props.initialPreview ? {scopeKey, proposal: props.initialPreview} : null)
  const previewProposal = previewBox && previewBox.scopeKey === scopeKey ? previewBox.proposal : null
  const previewDetail = previewBox && previewBox.scopeKey === scopeKey ? (previewBox.detail ?? null) : null

  const [loadBusy, setLoadBusy] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [previewBusy, setPreviewBusy] = useState(false)
  const [previewError, setPreviewError] = useState('')
  const [applyBusy, setApplyBusy] = useState(false)
  const [applyError, setApplyError] = useState('')
  const [applyNotice, setApplyNotice] = useState('')
  const [restoreBusy, setRestoreBusy] = useState(false)
  const [restoreError, setRestoreError] = useState('')
  const [targetInput, setTargetInput] = useState<string | null>(null)
  const [receiptOpen, setReceiptOpen] = useState(false)
  const [feedbackOpen, setFeedbackOpen] = useState(Boolean(props.initialFeedbackOpen))
  const [view, setView] = useState<'list' | 'dag'>('list')
  const [dagPhase, setDagPhase] = useState('implementation')
  const [dagState, setDagState] = useState<{scopeKey: string, phase: string, graph: StageGraphViewLike | null, loaded: boolean}>({scopeKey: '', phase: '', graph: null, loaded: false})

  const guardRef = useRef<ReturnType<typeof createScopeRequestGuard> | null>(null)
  if (!guardRef.current) guardRef.current = createScopeRequestGuard()
  const previewSeq = useRef(0)
  const applySeq = useRef(0)
  const restoreSeq = useRef(0)
  const retryRef = useRef<(() => void) | null>(null)

  useEffect(() => () => {
    guardRef.current?.invalidate()
    previewSeq.current++
    applySeq.current++
    restoreSeq.current++
  }, [])

  useEffect(() => {
    previewSeq.current++
    applySeq.current++
    restoreSeq.current++
    setPreviewError('')
    setApplyError('')
    setRestoreError('')
    setApplyNotice('')
    setTargetInput(null)
  }, [scopeKey])

  const loadDashboard = useCallback(async () => {
    const reqKey = scopeKey
    const guard = guardRef.current!
    const token = guard.begin(reqKey)
    if (!effProjectId) {
      setLoadError('')
      return
    }
    setLoadBusy(true)
    setLoadError('')
    try {
      if (!effVersionId) {
        const result = await ops.next({
          scope: {projectId: effProjectId}, revision: undefined,
          intent: {kind: 'continue_next', origin: 'button'}, lang: intentLang,
          ...(candidateVersionStrings.length ? {candidateVersions: candidateVersionStrings} : {}),
        })
        if (!guard.isCurrent(token)) return
        setBundle({scopeKey: reqKey, state: null, next: result, tasks: [], nextError: '', tasksError: ''})
        return
      }
      let st: ContinuityState
      try {
        st = await ops.state(stateScope)
      } catch (e) {
        if (!guard.isCurrent(token)) return
        setLoadError(codeOf(e))
        retryRef.current = () => { void loadDashboardRef.current() }
        return
      }
      if (!guard.isCurrent(token)) return
      const prevForScope = bundle.scopeKey === reqKey ? bundle : null
      // Publish confirmed baseline immediately, then fill next and task-index rows in parallel.
      setBundle({scopeKey: reqKey, state: st, next: prevForScope?.next ?? null, tasks: prevForScope?.tasks ?? [], nextError: '', tasksError: ''})
      const snapRev = isInitializedSnapshot(st) ? st.revision : 0
      const [nextSettled, tasksSettled] = await Promise.allSettled([
        ops.next({
          scope: nextScope, revision: snapRev,
          intent: {kind: 'continue_next', origin: 'button'}, lang: intentLang,
          ...(candidateVersionStrings.length ? {candidateVersions: candidateVersionStrings} : {}),
        }),
        ops.readTasks({projectId: effProjectId, versionId: effVersionId}),
      ])
      if (!guard.isCurrent(token)) return
      const nextOk = nextSettled.status === 'fulfilled'
      const tasksOk = tasksSettled.status === 'fulfilled'
      const nextVal = nextOk ? nextSettled.value : null
      const nextErr = nextSettled.status === 'rejected' ? codeOf(nextSettled.reason) : ''
      setBundle(cur => {
        const base: Bundle = cur.scopeKey === reqKey ? cur : {scopeKey: reqKey, state: st, next: null, tasks: [], nextError: '', tasksError: ''}
        return {
          scopeKey: reqKey,
          state: base.state,
          next: nextOk ? nextVal : base.next,
          tasks: tasksOk ? tasksSettled.value : base.tasks,
          nextError: nextErr,
          tasksError: tasksSettled.status === 'rejected' ? codeOf(tasksSettled.reason) : '',
        }
      })
      if (!nextOk && nextErr) {
        setLoadError(nextErr)
        retryRef.current = () => { void loadDashboardRef.current() }
      }
    } finally {
      if (guard.isCurrent(token)) setLoadBusy(false)
    }
  }, [scopeKey, effProjectId, effVersionId, stateScope, nextScope, ops, candidateVersionStrings, intentLang, bundle])

  const loadDashboardRef = useRef(loadDashboard)
  loadDashboardRef.current = loadDashboard

  // Auto-load keyed only by logical scope and autoLoad flag so parent re-renders never loop requests.
  useEffect(() => {
    if (props.autoLoad === false) return
    void loadDashboardRef.current()
  }, [scopeKey, props.autoLoad])

  // Keep a manual load available even with autoLoad=false (never blocks explicit user action).

  async function runPreview() {
    if (previewBusy) return
    if (!effProjectId || !effVersionId) {
      setPreviewError(t('selectScopeFirst'))
      return
    }
    const reqKey = scopeKey
    const seq = ++previewSeq.current
    setPreviewBusy(true)
    setPreviewError('')
    try {
      // Default Host-backed client uses D02B candidate preview (source briefs, prior decisions, local README
      // candidates, existing task options); injected custom preview stubs keep legacy Proposal-only behavior.
      const useRich = !props.ports?.preview
      const p = await ops.preview({scope: stateScope, ...(useRich ? {includeCandidates: true} : {})})
      let detail: CandidatePreviewDetail | null = null
      if (useRich && httpClient.getPreview) {
        try { detail = await httpClient.getPreview({previewId: String(p.previewId), scope: stateScope}) } catch { detail = null }
      }
      if (seq !== previewSeq.current || scopeKeyRef.current !== reqKey) return
      setPreviewBox({scopeKey: reqKey, proposal: detail?.proposal ?? p, detail})
    } catch (e) {
      if (seq !== previewSeq.current || scopeKeyRef.current !== reqKey) return
      setPreviewError(codeOf(e))
    } finally {
      if (seq === previewSeq.current && scopeKeyRef.current === reqKey) setPreviewBusy(false)
    }
  }

  async function refreshNextAndTasksFor(snapRevision: number, reqKey: string) {
    const [nSet, tSet] = await Promise.allSettled([
      ops.next({
        scope: nextScope, revision: snapRevision,
        intent: {kind: 'continue_next', origin: 'button'}, lang: intentLang,
        ...(candidateVersionStrings.length ? {candidateVersions: candidateVersionStrings} : {}),
      }),
      effProjectId && effVersionId ? ops.readTasks({projectId: effProjectId, versionId: effVersionId}) : Promise.resolve([]),
    ])
    if (scopeKeyRef.current !== reqKey) return
    setBundle(cur => {
      if (cur.scopeKey !== reqKey) return cur
      return {
        ...cur,
        next: nSet.status === 'fulfilled' ? nSet.value : cur.next,
        nextError: nSet.status === 'rejected' ? codeOf(nSet.reason) : '',
        tasks: tSet.status === 'fulfilled' ? tSet.value : cur.tasks,
        tasksError: tSet.status === 'rejected' ? codeOf(tSet.reason) : '',
      }
    })
  }

  async function handlePreviewConfirm(payload: PreviewConfirmPayload): Promise<void> {
    if (applyBusy) throw new Error('APPLY_BUSY')
    const reqKey = scopeKey
    const seq = ++applySeq.current
    setApplyBusy(true)
    setApplyError('')
    try {
      const snap = await ops.applyPreview({
        previewId: payload.previewId, sourceDigest: payload.sourceDigest,
        expectedRevision: payload.expectedRevision, scope: payload.scope,
        decisions: payload.decisions as unknown as Record<string, unknown>[],
        excludedSourceIds: payload.excludedSourceIds,
      })
      if (seq !== applySeq.current || scopeKeyRef.current !== reqKey) return
      setPreviewBox(cur => (cur && cur.scopeKey === reqKey ? null : cur))
      setApplyNotice(t('applySuccess', {rev: snap.revision}))
      setBundle(cur => ({
        scopeKey: reqKey,
        state: snap,
        next: cur && cur.scopeKey === reqKey ? cur.next : null,
        tasks: cur && cur.scopeKey === reqKey ? cur.tasks : [],
        nextError: '', tasksError: '',
      }))
      await refreshNextAndTasksFor(snap.revision, reqKey)
    } catch (e) {
      if (seq === applySeq.current && scopeKeyRef.current === reqKey) setApplyError(codeOf(e))
      throw e
    } finally {
      if (seq === applySeq.current) setApplyBusy(false)
    }
  }

  async function runRestore() {
    if (restoreBusy) return
    setRestoreError('')
    const reqKey = scopeKey
    const target = Number(targetValue)
    const expected = model?.baseline?.revision ?? -1
    if (!effProjectId || !effVersionId || !Number.isSafeInteger(target) || target < 1 || !Number.isSafeInteger(expected) || expected < 0) {
      setRestoreError('REVISION_INVALID')
      return
    }
    const seq = ++restoreSeq.current
    setRestoreBusy(true)
    try {
      const snap = await ops.restore({scope: stateScope, targetRevision: target, expectedRevision: expected})
      if (seq !== restoreSeq.current || scopeKeyRef.current !== reqKey) return
      setPreviewBox(cur => (cur && cur.scopeKey === reqKey ? null : cur))
      setApplyNotice(t('restoreSuccess', {rev: snap.revision}))
      setTargetInput(null)
      setBundle(cur => ({
        scopeKey: reqKey, state: snap,
        next: cur && cur.scopeKey === reqKey ? cur.next : null,
        tasks: cur && cur.scopeKey === reqKey ? cur.tasks : [],
        nextError: '', tasksError: '',
      }))
      await refreshNextAndTasksFor(snap.revision, reqKey)
    } catch (e) {
      if (seq === restoreSeq.current && scopeKeyRef.current === reqKey) setRestoreError(codeOf(e))
    } finally {
      if (seq === restoreSeq.current) setRestoreBusy(false)
    }
  }

  function chooseClarifyOption(opt: ClarificationOption) {
    if (opt.intent) {
      void ops.next({
        scope: nextScope, intent: {kind: opt.intent, origin: 'button'}, lang: intentLang,
        ...(candidateVersionStrings.length ? {candidateVersions: candidateVersionStrings} : {}),
      }).then(res => {
        if (scopeKeyRef.current === scopeKey) setBundle(cur => ({...(cur.scopeKey === scopeKey ? cur : {scopeKey, state: null, next: null, tasks: [], nextError: '', tasksError: ''}), next: res}))
      }).catch(e => setLoadError(codeOf(e)))
      return
    }
    const nextPid = opt.projectId ?? effProjectId
    const nextVid = opt.versionId ?? ''
    if (nextPid !== effProjectId) {
      const targetOpt = (props.projects ?? []).find(p => p.projectId === nextPid)
      setOverrides({projectId: nextPid, versionId: nextVid, repoId: targetOpt?.binding?.repoId ?? '', ref: 'main'})
    } else {
      setOverrides(cur => ({...cur, projectId: nextPid, versionId: nextVid}))
    }
    props.onScopeChange?.(nextPid, nextVid)
  }

  const model = useMemo(() => current?.state
    ? buildResumeModel({state: current.state, nextResult: current.next, previewProposal, tasks: current.tasks, lang: locale})
    : null,
    [current, previewProposal, locale])

  // DAG graph lazy read when user opens DAG view; guarded by scopeKey and live flag.
  useEffect(() => {
    if (view !== 'dag' || !effProjectId || !effVersionId) return
    let live = true
    const loadDag = props.loadStageGraph ?? (async (q: {projectId: string, versionId: string, phase: string, repoId?: string, ref?: string}) => ops.stage(q))
    Promise.resolve(loadDag({projectId: effProjectId, versionId: effVersionId, phase: dagPhase, ...(effRepoId ? {repoId: effRepoId} : {}), ref: effRef}))
      .then(g => { if (live && scopeKeyRef.current === scopeKey) setDagState({scopeKey, phase: dagPhase, graph: g, loaded: true}) })
      .catch(() => { if (live && scopeKeyRef.current === scopeKey) setDagState({scopeKey, phase: dagPhase, graph: null, loaded: true}) })
    return () => { live = false }
  }, [view, scopeKey, dagPhase, effProjectId, effVersionId, effRepoId, effRef, ops, props.loadStageGraph])

  const updateFilter = (patch: Partial<ResumeFilterLike>) => {
    const next: ResumeFilterLike = {...filter, ...patch}
    setFilterBox({scopeKey, filter: next})
    writeStoredFilter(filterStorageKey, next)
  }

  const openLink = (e: React.MouseEvent<HTMLAnchorElement>, href: string) => {
    if (props.onOpenTarget) {
      e.preventDefault()
      props.onOpenTarget(href)
    }
  }
  const safeHref = (href: string | undefined, fallback: string) => (href && isSafeTargetHref(href) ? href : fallback)
  // Keep explicit repoId/ref already carried by a specific card/material link; otherwise fill from current scope.
  const scopedHref = (href: string | undefined, fallback: string) => {
    const base = safeHref(href, fallback)
    if (!base.startsWith('#/')) return base
    let targetPid = ''
    try { targetPid = new URLSearchParams(base.split('?')[1] ?? '').get('projectId') ?? '' } catch { targetPid = '' }
    if (targetPid && targetPid !== effProjectId) return base
    const explicit = parseContinuityHashScope(base)
    const scopedRepoId = explicit.repoId || linkScope.repoId
    const scopedRef = explicit.ref || linkScope.ref
    return appendScopeParams(base, {
      ...(scopedRepoId ? {repoId: scopedRepoId} : {}),
      ...(scopedRef ? {ref: scopedRef} : {}),
    })
  }
  const workbenchHref = scopedHref(`#/workbench${effProjectId ? '?projectId=' + encodeURIComponent(effProjectId) + (effVersionId ? '&versionId=' + encodeURIComponent(effVersionId) : '') : ''}`, '#/workbench')

  const completedTasks = filterResumeTasks(model?.completed ?? [], {...filter, group: 'all'})
  const pendingTasks = filterResumeTasks(model?.pendingVerification ?? [], {...filter, group: 'all'})
  const showCompletedSection = filter.group !== 'pending'
  const showPendingSection = filter.group !== 'completed'

  const taskColumns: Column<typeof completedTasks[number]>[] = [
    {key: 'task', header: t('colTask'), wrap: true, cell: trow => {
      const href = safeTaskHref(trow.taskKey, linkScope)
      return <a href={href} onClick={e => openLink(e, href)}>{trow.taskKey.phase}/{trow.taskKey.taskId}</a>
    }},
    {key: 'progress', header: t('colProgress'), cell: r => <code>{r.progress}</code>},
    {key: 'reconciliation', header: t('colReconciliation'), cell: r => <code>{r.reconciliation}</code>},
    {key: 'evidence', header: t('colEvidence'), cell: r => r.evidenceIds.length},
  ]
  const runningColumns: Column<ScopeTaskRow>[] = [
    {key: 'task', header: t('colTask'), wrap: true, cell: r => {
      const href = safeTaskHref(r.key, linkScope)
      return <a href={href} onClick={e => openLink(e, href)}>{r.key.phase}/{r.key.taskId}</a>
    }},
    {key: 'status', header: t('colStatus'), cell: r => <code>{r.status}</code>},
    {key: 'started', header: t('colStarted'), cell: r => r.startedAt ?? '—'},
  ]

  // Build full DAG node list including snapshot tasks without graph edges; non-main branch never mixes foreign tasks.
  const dagLayout = useMemo(() => {
    const curGraph = dagState.scopeKey === scopeKey && dagState.phase === dagPhase ? dagState.graph : null
    const snap = current?.state && isInitializedSnapshot(current.state) ? current.state : null
    const branchTaskIds = nonDefaultRef && snap ? new Set(snap.tasks.map(t => t.taskKey.taskId)) : null
    const byTaskId = new Map<string, NodeSpec>()
    for (const n of curGraph?.nodes ?? []) {
      if (n?.key?.projectId !== effProjectId || n?.key?.versionId !== effVersionId || n.key.phase !== dagPhase) continue
      if (branchTaskIds && !branchTaskIds.has(n.key.taskId)) continue
      if (!byTaskId.has(n.key.taskId)) byTaskId.set(n.key.taskId, {key: {...n.key}, goal: n.goal ?? n.key.taskId, dependsOn: (n.dependsOn ?? []).map(d => ({...d}))})
    }
    for (const st of [...(model?.completed ?? []), ...(model?.pendingVerification ?? [])]) {
      const k = st.taskKey
      if (k.phase !== dagPhase || k.projectId !== effProjectId || k.versionId !== effVersionId) continue
      if (!byTaskId.has(k.taskId)) byTaskId.set(k.taskId, {key: {...k}, goal: k.taskId, dependsOn: []})
    }
    const all = [...byTaskId.values()]
    const present = new Set(all.map(n => n.key.taskId))
    for (const n of all) n.dependsOn = n.dependsOn.filter(d => present.has(d.taskId) && d.taskId !== n.key.taskId)
    if (!all.length) return {nodes: all, view: null as null | {rows: NodeSpec[][]}}
    try { return {nodes: all, view: layout(all)} } catch { return {nodes: all, view: null as null | {rows: NodeSpec[][]}} }
  }, [dagState, scopeKey, dagPhase, effProjectId, effVersionId, model, nonDefaultRef, current])

  const targetValue = targetInput !== null ? targetInput : String(model?.baseline?.previousRevision ?? '')
  const actionDraftKey = props.taskKey
    ? JSON.stringify(['c08-actions', effProjectId, effVersionId, props.taskKey.phase, props.taskKey.taskId])
    : JSON.stringify(['c08-actions', effProjectId, effVersionId])
  const receiptScope = stateScope as unknown as Scope
  const showActions = props.showActions !== false

  const renderNextCardBody = (c: NonNullable<typeof model>['nextCards'][number]) => <>
    <strong>{c.title}</strong>
    {c.taskKey && <div><code>{c.taskKey.phase}/{c.taskKey.taskId}</code></div>}
    {c.summary && <p className="c08-card-summary">{c.summary}</p>}
    {c.reasons.length > 0 && <ul className="c08-reasons">{c.reasons.slice(0, 4).map((r, i) => <li key={i}>{r}</li>)}</ul>}
    {c.gaps.length > 0 && <p className="c08-card-gaps"><code>{c.gaps.join(' · ')}</code></p>}
  </>
  const nextView = current?.next ?? null
  const nextCardsView = nextView && nextView.status === 'ok' ? nextView.cards : []
  const primaryNextView = nextCardsView[0] ?? null
  // R8.1 C10 coordination summary (raw schedule field or lossless c10.schedule= basis entry).
  const coordination: ScheduleSummary | null = nextView && nextView.status === 'ok' ? scheduleSummaryOf(nextView) : null
  const enC10 = intentLang === 'en'
  const itemKey = (k: TaskKey, prefix: string) => `${prefix}:${k.projectId}/${k.versionId}/${k.phase}/${k.taskId}`

  return <section
    className={'c08-resume continuity-resume' + (props.compact ? ' compact' : '') + (props.className ? ' ' + props.className : '')}
    aria-label={t('title')}
    data-testid="continuity-resume"
    data-project-id={effProjectId}
    data-version-id={effVersionId}
    data-initialized={current?.state ? (isInitializedSnapshot(current.state) ? 'true' : 'false') : 'false'}
  >
    <header className="c08-head">
      <h2 className="c08-title">{t('title')}</h2>
      <p className="c08-scope-summary">
        <code>{effProjectId || t('unselected')}</code> / <code>{effVersionId || t('unselected')}</code>
        {effRepoId ? <> · <code>{effRepoId}</code></> : null} @ <code>{effRef}</code>
      </p>
    </header>

    {props.projects && props.projects.length > 0 && <div className="c08-scope-fields">
      <label className="c08-field">{t('scopeProject')}
        <select aria-label={t('scopeProject')} data-testid="resume-project-select" value={effProjectId} disabled={loadBusy || previewBusy}
          onChange={e => {
            const pid = e.target.value
            const targetOpt = (props.projects ?? []).find(p => p.projectId === pid)
            const firstVer = targetOpt?.versions[0]?.versionId ?? ''
            setOverrides({projectId: pid, versionId: firstVer, repoId: targetOpt?.binding?.repoId ?? '', ref: 'main'})
            props.onScopeChange?.(pid, firstVer)
          }}>
          <option value="">{t('unselected')}</option>
          {props.projects.map(p => <option key={p.projectId} value={p.projectId}>{p.name}</option>)}
        </select>
      </label>
      <label className="c08-field">{t('scopeVersion')}
        <select aria-label={t('scopeVersion')} data-testid="resume-version-select" value={effVersionId} disabled={!effProjectId || loadBusy || previewBusy}
          onChange={e => {
            const vid = e.target.value
            setOverrides(cur => ({...cur, versionId: vid}))
            props.onScopeChange?.(effProjectId, vid)
          }}>
          <option value="">{t('unselected')}</option>
          {(projOption?.versions ?? []).map(v => <option key={v.versionId} value={v.versionId}>{v.canonicalVersion ?? v.name ?? v.versionId}</option>)}
        </select>
      </label>
    </div>}

    <div className="c08-toolbar">
      <button type="button" data-testid="resume-refresh" disabled={loadBusy} onClick={() => { void loadDashboard() }}>
        {current ? t('refresh') : t('loadOverview')}
      </button>
      <button type="button" data-testid="resume-preview-open" disabled={previewBusy || !effProjectId || !effVersionId} onClick={() => { void runPreview() }}>
        {previewBusy ? t('previewing') : t('previewOpen')}
      </button>
      <span className="c08-restore-group">
        <label className="c08-restore-label">{t('restoreTargetLabel')}
          <input type="number" min={1} step={1} data-testid="resume-target-revision" aria-label={t('restoreTargetLabel')}
            value={targetValue} disabled={restoreBusy || !model?.baseline} onChange={e => setTargetInput(e.target.value)}/>
        </label>
        <button type="button" data-testid="resume-restore" disabled={restoreBusy || !model?.baseline || !targetValue} onClick={() => { void runRestore() }}>{t('restore')}</button>
      </span>
      <button type="button" data-testid="resume-receipt-toggle" aria-expanded={receiptOpen}
        disabled={!effProjectId || !effVersionId} onClick={() => setReceiptOpen(v => !v)}>{t('receiptToggle')}</button>
    </div>

    {loadBusy && <p role="status" data-testid="resume-status" className="c08-status">{t('loading')}</p>}
    {applyNotice && <p role="status" data-testid="resume-apply-status" className="c08-status">{applyNotice}</p>}
    <p className="c08-hint">{t('restoreHint')}</p>

    {loadError && <div className="c08-error" data-testid="resume-error-box">
      <p role="alert" data-testid="resume-error">{loadError}</p>
      <button type="button" data-testid="resume-retry" disabled={loadBusy} onClick={() => { retryRef.current ? retryRef.current() : void loadDashboard() }}>{t('retry')}</button>
    </div>}
    {previewError && <div className="c08-error">
      <p role="alert" data-testid="resume-preview-error">{previewError}</p>
      <button type="button" data-testid="resume-preview-retry" disabled={previewBusy} onClick={() => { void runPreview() }}>{t('retry')}</button>
    </div>}
    {applyError && <p role="alert" data-testid="resume-apply-error">{applyError}</p>}
    {restoreError && <p role="alert" data-testid="resume-restore-error">{restoreError}</p>}

    {receiptOpen && effProjectId && effVersionId && <div className="c08-receipt-box c08-section">
      <ContinuityReceipt scope={receiptScope} revision={model?.baseline?.revision ?? 0} lang={locale}
        {...(props.http ? {http: props.http} : {})}
        {...(props.csrfToken !== undefined ? {csrfToken: props.csrfToken} : {})}
        {...(props.ports?.receipt ? {ports: props.ports.receipt} : {})}
        autoLoadClues={false} compact onConfirm={handlePreviewConfirm}/>
    </div>}

    <section className="c08-section" data-testid="resume-baseline" aria-label={t('baseline')} data-revision={model?.baseline?.revision ?? 0}>
      <h3>{t('baseline')}</h3>
      {model?.baseline ? <dl className="c08-meta-grid">
        <div><dt>{t('baseShaLabel')}</dt><dd><code>{model.baseline.baseSha ?? '—'}</code></dd></div>
        <div><dt>{t('headShaLabel')}</dt><dd><code>{model.baseline.headSha}</code></dd></div>
        <div><dt>{t('treeShaLabel')}</dt><dd><code>{model.baseline.treeSha}</code></dd></div>
        <div><dt>{t('confirmedAtLabel')}</dt><dd>{model.baseline.confirmedAt}</dd></div>
        <div><dt>{t('bindingRevisionLabel')}</dt><dd>{model.baseline.bindingRevision}</dd></div>
        <div><dt>{t('previousRevisionLabel')}</dt><dd>{model.baseline.previousRevision ?? '—'}</dd></div>
        <div><dt>{t('coverageLabel')}</dt><dd><code>{model.baseline.coverageStatus}</code>{model.baseline.coverageGaps.length ? ' · ' + model.baseline.coverageGaps.join(', ') : ''}</dd></div>
      </dl> : <div>
        {current?.state && <p><code>CONTINUITY_UNINITIALIZED</code></p>}
        <p>{effProjectId && effVersionId ? t('uninitializedTitle') : t('selectScopeFirst')}</p>
        {model && model.uninitializedGaps.length > 0 && <p className="c08-gaps-line"><code>{model.uninitializedGaps.join(' · ')}</code></p>}
      </div>}
      <div className="c08-confirm-meta"><code>r{model?.baseline?.revision ?? 0}</code></div>
    </section>

    <section className="c08-section" data-testid="resume-external" aria-label={t('external')}>
      <h3>{t('external')}</h3>
      {model?.external.previewLoaded ? <>
        <p>
          {t('previewMatched')}: <strong>{model.external.matched}</strong> · {t('previewUnmatched')}: <strong>{model.external.unmatched}</strong> · {t('previewConflicts')}: <strong>{model.external.conflicts}</strong>
          {model.external.baseSha && model.external.headSha && model.baseline && model.external.headSha !== model.baseline.headSha
            ? <> · <code>{t('headMoved')}</code></> : null}
        </p>
        {model.external.gaps.length > 0 && <p className="c08-gaps-line"><code>{model.external.gaps.join(' · ')}</code></p>}
      </> : <div>
        <p>{t('externalIdle')}</p>
        <p>{t('pendingDecisionsLabel')}: {model?.external.pendingDecisions ?? 0} · {t('activeHandoffsLabel')}: {model?.external.activeHandoffs ?? 0} · {t('coverageLabel')}: <code>{model?.external.coverageGaps.join(', ') || '—'}</code></p>
      </div>}
      {previewProposal && <div className="c08-preview-wrap" data-testid="resume-preview-panel">
        <ContinuityPreview value={previewDetail ?? previewProposal} lang={locale} compact
          tasks={previewDetail ? previewDetail.tasks : (current?.tasks ?? []).map(r => ({taskKey: r.key}))}
          onConfirm={handlePreviewConfirm}
          onCancel={() => { setPreviewBox(cur => (cur && cur.scopeKey === scopeKey ? null : cur)); setPreviewError('') }}/>
      </div>}
    </section>

    <section
      className="c08-section c08-unmatched-materials"
      data-testid="resume-unmatched-materials"
      data-count={model?.unmatchedMaterials.length ?? 0}
      aria-label={enC10 ? 'Unmatched source materials' : '未匹配材料与待归类来源'}
    >
      <h3>{enC10 ? 'Unmatched source materials' : '未匹配材料与待归类来源'} ({model?.unmatchedMaterials.length ?? 0})</h3>
      <p className="c08-hint">{enC10
        ? 'Unmatched materials are listed for manual review only. Evidence, work progress and execution authorization stay separate; nothing auto-freezes, upgrades progress or dispatches.'
        : '未匹配材料仅供人工核对归类：证据、工作进度与执行授权相互独立，不会自动冻结、升级进度或派发执行。'}</p>
      {(model?.unmatchedMaterials.length ?? 0) > 0 ? <ul className="c08-unmatched-list">
        {model!.unmatchedMaterials.map(m => <li key={m.sourceId} data-testid="unmatched-material-item" data-source-id={m.sourceId}>
          <div><strong>{m.title}</strong> · <code>{m.sourceId}</code></div>
          <p data-testid="material-summary">{enC10 ? 'Content summary: ' : '内容摘要：'}{m.summary}</p>
          <p data-testid="material-related-work">{enC10 ? 'Possible related work: ' : '可能关联工作：'}
            {m.possibleTaskIds.length ? m.possibleTaskIds.join(', ') : (enC10 ? 'none reliably identified' : '未识别到可靠候选任务')}</p>
          <p data-testid="material-reason">{enC10 ? 'Why association is unconfirmed: ' : '无法确认原因：'}{m.reason}</p>
          <p data-testid="material-next-action">{enC10 ? 'Next user action: ' : '用户下一步操作：'}{m.nextStep}</p>
          <p>
            <a data-testid="material-source-link" href={scopedHref(m.sourceHref, workbenchHref)} onClick={e => openLink(e, scopedHref(m.sourceHref, workbenchHref))}>
              {enC10 ? 'Open source and classify entry' : '打开来源与归类入口'}
            </a>
            {m.externalUrl ? <> · <a data-testid="material-external-link" href={m.externalUrl} target="_blank" rel="noreferrer">{m.externalUrl}</a></> : null}
            {m.locator ? <> · <code>{m.locator}</code></> : null}
          </p>
        </li>)}
      </ul> : <p className="list-empty" data-testid="unmatched-material-empty">
        {enC10 ? 'No unmatched materials in current confirmed snapshot suggestions.' : '当前已确认快照建议中无未匹配材料。'}
      </p>}
      {previewProposal && (model?.previewUnmatchedMaterials.length ?? 0) > 0 ? <div className="c08-preview-unmatched" data-testid="preview-unmatched-materials">
        <h4>{enC10 ? 'Unmatched materials in unconfirmed preview' : '当前预览中的未匹配材料（未确认）'} ({model!.previewUnmatchedMaterials.length})</h4>
        <ul>
          {model!.previewUnmatchedMaterials.map(m => <li key={'pv:' + m.sourceId} data-testid="preview-unmatched-item" data-source-id={m.sourceId}>
            <div><strong>{m.title}</strong> · <code>{m.sourceId}</code></div>
            <p>{enC10 ? 'Summary: ' : '内容摘要：'}{m.summary}</p>
            <p>{enC10 ? 'Possible related work: ' : '可能关联工作：'}{m.possibleTaskIds.length ? m.possibleTaskIds.join(', ') : (enC10 ? 'check preview candidates' : '请在预览候选中核对')}</p>
            <p>{enC10 ? 'Why association is unconfirmed: ' : '无法确认原因：'}{m.reason}</p>
            <p>{enC10 ? 'Next user action: ' : '用户下一步操作：'}{m.nextStep}</p>
            <p>
              <a href={scopedHref(m.sourceHref, workbenchHref)} onClick={e => openLink(e, scopedHref(m.sourceHref, workbenchHref))}>{enC10 ? 'Source target' : '来源定位链接'}</a>
              {m.externalUrl ? <> · <a href={m.externalUrl} target="_blank" rel="noreferrer">{m.externalUrl}</a></> : null}
            </p>
          </li>)}
        </ul>
      </div> : null}
      <p><button type="button" data-testid="material-preview-classify" disabled={previewBusy || !effProjectId || !effVersionId}
        onClick={() => { void runPreview() }}>{enC10 ? 'Preview sources to classify manually' : '预览来源并人工归类'}</button></p>
    </section>

    <div className="c08-filter-panel">
      <div className="c08-filters" data-testid="resume-filters">
        <label className="c08-field">{t('searchLabel')}
          <input type="search" aria-label={t('searchLabel')} data-testid="resume-filter-query" maxLength={200}
            value={filter.query} onChange={e => updateFilter({query: e.target.value})}/>
        </label>
        <label className="c08-field">{t('groupLabel')}
          <select aria-label={t('groupLabel')} data-testid="resume-filter-group" value={filter.group}
            onChange={e => updateFilter({group: e.target.value === 'completed' || e.target.value === 'pending' ? e.target.value : 'all'})}>
            <option value="all">{t('groupAll')}</option>
            <option value="completed">{t('groupCompleted')}</option>
            <option value="pending">{t('groupPending')}</option>
          </select>
        </label>
        <label className="c08-field">{t('phaseLabel')}
          <select aria-label={t('phaseLabel')} data-testid="resume-filter-phase" value={filter.phase}
            onChange={e => updateFilter({phase: e.target.value})}>
            <option value="">{t('all')}</option>
            {PHASES.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        <span className="c08-view-switch" role="group" aria-label={t('viewList') + ' / DAG'}>
          <button type="button" data-testid="resume-view-list" aria-pressed={view === 'list'} onClick={() => setView('list')}>{t('viewList')}</button>
          <button type="button" data-testid="resume-view-dag" aria-pressed={view === 'dag'} onClick={() => setView('dag')}>{t('viewDag')}</button>
        </span>
        <button type="button" data-testid="resume-clear-filters" onClick={() => updateFilter(initialResumeFilter())}>{t('clearFilters')}</button>
      </div>
      <p className="c08-hint">{t('progressRunning')}</p>
    </div>

    {view === 'dag' && <section className="c08-section c08-dag-section" aria-label={t('viewDag')}>
      <div className="c08-dag-head">
        <h3>{t('viewDag')}</h3>
        <label className="c08-field">{t('phaseLabel')}
          <select aria-label={t('phaseLabel')} data-testid="resume-dag-phase" value={dagPhase} onChange={e => setDagPhase(e.target.value)}>
            {PHASES.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
      </div>
      <div data-testid="resume-dag" className="c08-dag">
        {dagLayout.nodes.length === 0 ? <p className="list-empty">{t('noTasks')}</p>
          : dagLayout.view ? <DagCanvas key={scopeKey + ':' + dagPhase} en={locale === 'en'} rows={dagLayout.view.rows} label={n => `${n.key.phase}/${n.key.taskId}`} item={n => {
            const href = safeTaskHref(n.key, linkScope)
            const st = [...(model?.completed ?? []), ...(model?.pendingVerification ?? [])].find(x => x.taskKey.taskId === n.key.taskId
              && x.taskKey.projectId === n.key.projectId && x.taskKey.versionId === n.key.versionId && x.taskKey.phase === n.key.phase)
            return <div className="c08-dag-node">
              <a href={href} onClick={e => openLink(e, href)}>{n.key.phase}/{n.key.taskId}</a>
              {st && <small><code>{st.progress}</code> · <code>{st.reconciliation}</code></small>}
            </div>
          }}/>
          : <div><p role="status">{t('dagUnavailable')}</p><ul>{dagLayout.nodes.map(n => {
            const href = safeTaskHref(n.key, linkScope)
            return <li key={n.key.taskId}><a href={href} onClick={e => openLink(e, href)}>{n.key.phase}/{n.key.taskId}</a></li>
          })}</ul></div>}
      </div>
    </section>}

    {view === 'list' && <>
      {showCompletedSection && <section className="c08-section" data-testid="resume-completed" aria-label={t('completed')}>
        <h3>{t('completed')} ({completedTasks.length})</h3>
        <DataTable rows={completedTasks} columns={taskColumns} rowKey={r => safeTaskHref(r.taskKey, linkScope)} empty={t('emptyCompleted')}/>
      </section>}
      {showPendingSection && <section className="c08-section" data-testid="resume-pending" aria-label={t('pending')}>
        <h3>{t('pending')} ({pendingTasks.length})</h3>
        <DataTable rows={pendingTasks} columns={taskColumns} rowKey={r => safeTaskHref(r.taskKey, linkScope)} empty={t('emptyPending')}/>
        {model && model.external.pendingDecisions > 0 && <p className="c08-hint">{t('pendingDecisionsLabel')}: {model.external.pendingDecisions}</p>}
      </section>}
      <section className="c08-section" data-testid="resume-running" aria-label={t('running')}>
        <h3>{t('running')} ({model?.running.length ?? 0})</h3>
        {current?.tasksError && <p role="alert">{current.tasksError}</p>}
        <DataTable rows={model?.running ?? []} columns={runningColumns} rowKey={r => safeTaskHref(r.key, linkScope)} empty={t('emptyRunning')}/>
        <p className="c08-hint">{t('queuedLabel')}: {model?.queuedCount ?? 0} · {t('leasesLabel')}: {model?.leaseRefs.length ?? 0}</p>
        <p className="c08-hint">{t('handoffNotice', {n: model?.activeHandoffs.length ?? 0})}</p>
      </section>
    </>}

    <section className="c08-section" data-testid="resume-blocked" aria-label={t('blocked')}>
      <h3>{t('blocked')} ({(model?.blockedCards.length ?? 0) + (model?.blockedTasks.length ?? 0)})</h3>
      {model && (model.blockedCards.length > 0 || model.blockedTasks.length > 0 || model.external.pendingDecisions > 0) ? <ul className="c08-blocked-list">
        {model.blockedCards.map(c => <li key={c.cardId}>
          <strong>{c.title}</strong>{c.gaps.length > 0 && <> · <code>{c.gaps.join(', ')}</code></>}
          {c.reasons[0] && <div className="c08-hint">{c.reasons[0]}</div>}
        </li>)}
        {model.blockedTasks.map(tk => <li key={'bt:' + safeTaskHref(tk.taskKey, linkScope)}>
          <a href={safeTaskHref(tk.taskKey, linkScope)} onClick={e => openLink(e, safeTaskHref(tk.taskKey, linkScope))}>{tk.taskKey.phase}/{tk.taskKey.taskId}</a>
          {' '}<code>{tk.reconciliation}</code> / <code>{tk.progress}</code>
        </li>)}
      </ul> : <p className="list-empty">{t('emptyBlocked')}</p>}
    </section>

    <section
      className="c08-section c10-coordination"
      data-testid="resume-coordination"
      data-summary-state={coordination ? 'ready' : 'unavailable'}
      data-stale-state={coordination?.staleState ? 'true' : 'false'}
      data-agent-concurrency={coordination ? String(coordination.agentConcurrency) : ''}
      aria-label={enC10 ? 'Multi-executor and resource coordination' : '多执行者与资源协调'}
    >
      <h3>{enC10 ? 'Multi-executor and resource coordination' : '多执行者与资源协调'}</h3>
      <p className="c08-hint">
        {enC10
          ? 'Read-only coordination view: never auto-dispatches, never releases leases, never starts computation. Actual execution re-checks through existing claim/dispatch.'
          : '只读协调视图：不自动派发、不释放租约、不启动计算；实际执行仍经既有 claim/dispatch 重新检查。'}
      </p>

      {coordination ? <>
        {coordination.staleState && <p role="status" data-testid="resume-coordination-stale" className="c08-status">
          {enC10 ? 'Coordination state is stale; refresh and reconcile before running.' : '协调状态已过期，请先刷新核对再执行。'}
        </p>}

        <p className="c08-hint" data-testid="resume-agent-concurrency">
          {enC10 ? 'agentConcurrency' : '并发上限 agentConcurrency'}: <code>{coordination.agentConcurrency}</code>
          {' · '}{enC10 ? 'active executors' : '活跃执行者'}: <code>{coordination.activeExecutorCount}</code>
          {' · '}{enC10 ? 'available slots' : '可用槽位'}: <code>{coordination.availableSlots}</code>
          {' · '}{enC10 ? 'active leases' : '活跃租约'}: <code>{coordination.leases.active}</code>
        </p>

        <div className="c08-hint" data-testid="resume-resource-states">
          {enC10 ? 'Passive resources: ' : '被动资源状态：'}
          {coordination.resources.map((r, idx) => <span key={r.resource}>
            {idx > 0 ? ' · ' : ''}<code data-resource={r.resource} data-status={r.status}>{r.resource}:{r.status}</code>
            {r.holder ? ' (' + r.holder + ')' : ''}
          </span>)}
        </div>

        <p className="c08-hint" data-testid="resume-handoff-recheck">
          {enC10
            ? `Handoff state is separate from execution: ${coordination.handoffs.open} open handoff(s). Handoff only changes handoff state; actual execution must still be re-checked (execution assumed: false).`
            : `交接状态与执行分开：当前 ${coordination.handoffs.open} 个开放交接。转交只改变交接状态，实际执行仍需重新检查（不假定外部执行已开始或完成）。`}
        </p>

        <h4>{enC10 ? 'Parallel independent tasks' : '可并行的独立任务'} ({coordination.parallel.length})</h4>
        <p className="c08-hint">
          {enC10 ? 'Recommended work (does not depend on restricted items): ' : '推荐先做（不依赖受限项）：'}
          <code data-testid="resume-recommended-ids">{coordination.recommendedTaskIds.length ? coordination.recommendedTaskIds.join(', ') : '—'}</code>
        </p>
        <ul className="c08-blocked-list" data-testid="resume-parallel-tasks" style={{margin: '4px 0', paddingLeft: 18, maxWidth: '100%'}}>
          {coordination.parallel.map(item => <li key={itemKey(item.taskKey, 'par')} data-testid="resume-parallel-task" data-task-id={item.taskId} data-task-label={item.label}>
            <a href={safeTaskHref(item.taskKey, linkScope)} onClick={e => openLink(e, safeTaskHref(item.taskKey, linkScope))}>{item.label}</a>
            <div className="c08-hint"><code>{item.resources.join(', ')}</code>{' · '}<code>{item.executionStatus}</code></div>
          </li>)}
        </ul>
        {coordination.parallel.length === 0 && <p className="list-empty">
          {enC10 ? 'No parallel-safe task in this snapshot (see restricted blockers below).' : '当前快照无可直接并行任务（受限原因见下方阻塞依据）。'}
        </p>}

        <h4>{enC10 ? 'Restricted tasks (with blocking basis)' : '受限任务（含阻塞依据）'} ({coordination.restricted.length})</h4>
        <ul className="c08-blocked-list" data-testid="resume-restricted-tasks" style={{margin: '4px 0', paddingLeft: 18, maxWidth: '100%'}}>
          {coordination.restricted.map(item => <li key={itemKey(item.taskKey, 'res')} data-testid="resume-restricted-task" data-task-id={item.taskId} data-blockers={item.blockers.join(',')} data-handoff-id={item.handoffId ?? ''}>
            <strong>{item.label}</strong>{item.handoffId ? <> · <code>{item.handoffId}</code></> : null}
            {item.blockers.length > 0 && <div><code>{item.blockers.join(' · ')}</code></div>}
            {item.reasons.slice(0, 3).map((r, i) => <div key={i} className="c08-hint">{r}</div>)}
            {item.basis.length > 0 && <p className="c08-card-gaps"><code>{item.basis.slice(0, 5).join(' · ')}</code></p>}
          </li>)}
        </ul>
        {coordination.restricted.length === 0 && <p className="list-empty">
          {enC10 ? 'No restricted open tasks recorded.' : '当前未记录受限未完成任务。'}
        </p>}
      </> : <>
        <p className="c08-hint" data-testid="resume-coordination-unavailable">
          {enC10
            ? 'Coordination summary not present in next result; refresh next to read leases, resources and parallel suggestions (never inferred from snapshot alone).'
            : '当前下一项结果未携带协调摘要，刷新后可读取租约、资源与可并行建议（不从快照臆测并行任务）。'}
        </p>
        <ul className="c08-blocked-list" data-testid="resume-parallel-tasks"/>
        <ul className="c08-blocked-list" data-testid="resume-restricted-tasks"/>
      </>}
    </section>

    <section className="c08-section" data-testid="resume-next" aria-label={t('next')}>
      <h3>{t('next')}</h3>
      <p className="c08-hint">{t('readOnlyNotice')}</p>
      {nextView?.status === 'clarify' ? <div className="c08-clarify" data-testid="resume-clarification" role="region" aria-label={t('clarifyTitle')}>
        <strong>{t('clarifyTitle')} · <code>{nextView.reason}</code></strong>
        {nextView.questions.map((q, i) => <p key={i}>{q}</p>)}
        {nextView.options.length > 0 && <div className="c08-options">
          {nextView.options.map(opt => <button key={opt.id} type="button" data-option-id={opt.id}
            {...(opt.versionId ? {'data-version-id': opt.versionId} : {})}
            onClick={() => chooseClarifyOption(opt)}>{opt.label}</button>)}
        </div>}
      </div> : nextCardsView.length > 0 ? <>
        {primaryNextView && <div className="c08-primary-next" data-testid="resume-primary-next" data-card-id={primaryNextView.cardId} data-action={primaryNextView.action}>
          {renderNextCardBody(primaryNextView)}
          <p><a href={scopedHref(primaryNextView.href, workbenchHref)} onClick={e => openLink(e, scopedHref(primaryNextView.href, workbenchHref))}>{t('openTarget')}</a></p>
        </div>}
        <ol className="c08-next-list">
          {nextCardsView.map(card => <li key={card.cardId} data-testid="resume-next-card" data-card-id={card.cardId} data-action={card.action}>
            {renderNextCardBody(card)}
            <p><a href={scopedHref(card.href, workbenchHref)} onClick={e => openLink(e, scopedHref(card.href, workbenchHref))}>{t('openTarget')}</a></p>
          </li>)}
        </ol>
      </> : <p className="c08-hint">{t('nextIdle')}</p>}
    </section>

    {props.showFeedback !== false && <div className="c08-section c11-feedback-entry" data-testid="resume-feedback" data-open={feedbackOpen ? 'true' : 'false'}>
      <div style={{display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8}}>
        <strong>{locale === 'en' ? 'Experience & Element feedback' : '经验与 Element 回流'}</strong>
        <button type="button" data-testid="resume-feedback-toggle" aria-expanded={feedbackOpen} aria-controls="resume-feedback-panel"
          onClick={() => setFeedbackOpen(v => !v)}>{locale === 'en' ? (feedbackOpen ? 'Collapse feedback' : 'Open feedback summary') : (feedbackOpen ? '收起回流汇总' : '打开回流汇总')}</button>
        <a href={`#/workbench?projectId=${encodeURIComponent(effProjectId)}&versionId=${encodeURIComponent(effVersionId)}&feedback=1`} data-testid="resume-feedback-link"
          onClick={e => { e.preventDefault(); setFeedbackOpen(true) }}>{locale === 'en' ? 'Open summary' : '打开汇总'}</a>
      </div>
      {!feedbackOpen && <p className="c08-hint">{locale === 'en' ? 'Review archived success/failure/unconfirmed/retry/correction experience and export reuse/improve/new candidates (never auto-published, never training material).' : '查看成功、失败、未确认、重试与人工纠正归档及复用/改进/新增候选，并导出候选（不自动发布、不升级状态、不用于训练）。'}</p>}
      {feedbackOpen && <div id="resume-feedback-panel" data-testid="resume-feedback-panel" style={{marginTop: 8, minWidth: 0, maxWidth: '100%'}}>
        <ContinuityFeedback key={scopeKey} scope={stateScope} {...(props.taskKey ? {taskKey: props.taskKey} : {})}
          lang={props.lang ?? locale} autoLoad={Boolean(effProjectId && effVersionId)}
          {...(props.http ? {http: props.http} : {})}
          {...(props.fetchLike ? {fetchLike: props.fetchLike} : {})}
          {...(props.csrfToken !== undefined ? {csrfToken: props.csrfToken} : {})}
          {...(props.feedbackPorts ? {ports: props.feedbackPorts} : {})}
          onClose={() => setFeedbackOpen(false)}/>
      </div>}
    </div>}

    {showActions && <div className="c08-project-actions">
      <ProjectActions scope={nextScope} {...(props.taskKey ? {taskKey: props.taskKey} : {})}
        revision={model?.baseline?.revision} lang={props.lang ?? locale}
        ports={{next: ops.next, ...(props.ports?.handoff ? {handoff: props.ports.handoff} : {})}}
        {...(props.http ? {http: props.http} : {})}
        {...(props.csrfToken !== undefined ? {csrfToken: props.csrfToken} : {})}
        candidateVersions={candidateVersionStrings}
        {...(props.draftStore ? {draftStore: props.draftStore, draftKey: actionDraftKey} : {})}
        {...(props.onOpenTarget ? {onOpenTarget: props.onOpenTarget} : {})}/>
    </div>}
  </section>
}

export {ContinuityResume as Resume}
export default ContinuityResume
