import {useRef, useState} from 'react'
import type {Lang} from '../../../i18n/v220/W02/index.ts'
import {
  formatMaterialCategory, formatFailureSummary, formatDatasetSummary, formatCodeSummary,
  buildMaterialConfirmDecision, createMaterialPreviewClient, normalizeMaterialPreview, MATERIAL_CATEGORIES,
} from './material-preview.ts'
import type {MaterialPreviewBrowserClient} from './material-preview.ts'

// R8.2 T03 material preview / manual classify / human confirmation panel. Confirm calls the T03
// material-confirm endpoint (which reuses R8.1 service.apply). Preview never applies to worktree.

export type MaterialPreviewProps = {
  lang: Lang
  initialPreview?: unknown
  ports?: MaterialPreviewBrowserClient
  scope?: {projectId: string, versionId: string, repoId?: string, ref?: string}
  onConfirmed?: (snapshot: unknown, result: Record<string, unknown>) => void
  onCancel?: () => void
  confirmedRevision?: number
}

type PreviewObj = Record<string, unknown>

export function MaterialPreview({lang, initialPreview, ports, scope, onConfirmed, onCancel, confirmedRevision: initialConfirmedRevision}: MaterialPreviewProps) {
  const zh = lang !== 'en'
  const fallback = useRef<MaterialPreviewBrowserClient | null>(null)
  if (!fallback.current) fallback.current = createMaterialPreviewClient()
  const client = ports ?? fallback.current

  const [view, setView] = useState<PreviewObj | null>(() => initialPreview !== undefined ? normalizeMaterialPreview(initialPreview) : null)
  const [title, setTitle] = useState(() => {
    const p = initialPreview !== undefined ? normalizeMaterialPreview(initialPreview) : {}
    const c = Array.isArray(p.candidates) && p.candidates[0] && typeof p.candidates[0] === 'object' ? p.candidates[0] as Record<string, unknown> : null
    return c && typeof c.title === 'string' ? c.title : ''
  })
  const [pickCat, setPickCat] = useState('document')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [problem, setProblem] = useState('')
  const [confirmedRevision, setConfirmedRevision] = useState<number | null>(initialConfirmedRevision ?? null)

  async function runConfirm() {
    if (!view || busy || confirmedRevision !== null) return
    setBusy(true); setProblem(''); setStatus(zh ? '正在确认…' : 'Confirming…')
    try {
      const candidates = Array.isArray(view.candidates) ? view.candidates as Record<string, unknown>[] : []
      const decisions = candidates.length
        ? [buildMaterialConfirmDecision({sourceId: String(candidates[0].sourceId ?? ''), action: 'CLASSIFY', title: title || String(candidates[0].title ?? '')})]
        : (Array.isArray(view.suggestedDecisions) ? view.suggestedDecisions : [])
      const sc = scope ?? (view.source && typeof view.source === 'object' ? {} : {})
      const body = {
        ...(sc as Record<string, unknown>),
        previewId: String(view.previewId ?? ''), sourceDigest: String(view.sourceDigest ?? ''),
        expectedRevision: Number(view.expectedRevision ?? 0),
        requestId: (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : 'mc-' + Date.now(),
        decisions,
      }
      const res = await client.confirm(body)
      setConfirmedRevision(Number(res.snapshotRevision ?? res.revision ?? 0))
      setStatus(zh ? `已写入 Snapshot 修订 r${String(res.revision ?? '')}（未派发、未改工作树）。` : `Wrote Snapshot revision r${String(res.revision ?? '')} (no dispatch, worktree untouched).`)
      onConfirmed?.(res.snapshot, res)
    } catch (e) {
      setProblem(zh ? '确认未通过（可能修订过期、冲突或权限不足），请重新预览后重试。' : 'Confirm refused (stale revision, conflict or permission); re-preview and retry.')
    } finally { setBusy(false) }
  }

  async function runManualCategory() {
    if (!view || busy) return
    const src = view.source && typeof view.source === 'object' ? view.source as Record<string, unknown> : {}
    const sc = scope ?? {}
    setBusy(true); setProblem('')
    try {
      const next = await client.manualClassify({...(sc as Record<string, unknown>), stagingId: String(src.stagingId ?? ''), category: pickCat})
      const norm = normalizeMaterialPreview(next)
      setView(norm)
      setStatus(zh ? '已按手工类别重新生成预览（保留来源与缺证）。' : 'Re-previewed under manual category (provenance and gaps preserved).')
    } catch { setProblem(zh ? '手工归类失败。' : 'Manual classification failed.') }
    finally { setBusy(false) }
  }

  const category = view ? String(view.category ?? 'unknown') : ''
  const failureSummary = view?.failureSummary ?? null
  const data = view?.data ?? null
  const code = view?.code as Record<string, unknown> | null | undefined
  const candidates = Array.isArray(view?.candidates) ? view.candidates as Record<string, unknown>[] : []
  const codeFiles = code && Array.isArray(code.files) ? code.files as Record<string, unknown>[] : []

  return <section aria-label={zh ? '材料分类预览与接管' : 'Material classification preview'} data-testid="exchange-material-preview">
    <h3>{zh ? '材料分类、预览与接管' : 'Material classification, preview and takeover'}</h3>
    <p>{zh ? '所有材料内容均视为未核实数据：预览不执行脚本或钩子、不安装依赖、不修改工作树；只有人工确认才通过既有 Snapshot 流程登记。' : 'All material is treated as unverified data: preview never executes scripts/hooks, installs dependencies or modifies worktree; only human confirmation records via Snapshot.'}</p>
    {view ? <div>
      <p><strong>{zh ? '材料类别：' : 'Category: '}</strong>{formatMaterialCategory(category, lang)}</p>
      {failureSummary ? <section aria-label={zh ? '证据与失败优先' : 'Evidence and failure priority'}>
        <h4>{zh ? '证据与失败优先（未核实）' : 'Evidence and failure priority (unverified)'}</h4>
        <p>{formatFailureSummary(failureSummary, lang)}</p>
      </section> : null}
      {data ? <section><h4>{zh ? '数据概览' : 'Dataset overview'}</h4><p>{formatDatasetSummary(data, lang)}</p></section> : null}
      {code ? <section>
        <h4>{zh ? '代码 / 补丁 / 压缩包静态预览' : 'Static code / diff / archive preview'}</h4>
        <p>{formatCodeSummary(code, lang)}</p>
        <ul>{codeFiles.map((f, i) => <li key={String(f.path ?? i)}>{String(f.path ?? '')}</li>)}</ul>
        {Array.isArray(code.conflicts) && code.conflicts.length > 0 ? <p role="alert">{zh ? '存在基线/路径冲突：' : 'Baseline or path conflicts: '}{JSON.stringify(code.conflicts).slice(0, 600)}</p> : null}
        {Array.isArray(code.testSuggestions) ? <ul>{(code.testSuggestions as string[]).map((s, i) => <li key={i}>{String(s)}</li>)}</ul> : null}
      </section> : null}
      {candidates.length > 0 ? <section>
        <h4>{zh ? '可编辑候选（确认后进入需求流程，不自动建任务）' : 'Editable candidate (enters requirements flow, never creates tasks automatically)'}</h4>
        <label>{zh ? '候选标题' : 'Candidate title'}<input data-testid="material-candidate-title" name="candidateTitle" value={title} disabled={confirmedRevision !== null} onChange={e => setTitle(e.target.value)}/></label>
      </section> : null}
      <label>{zh ? '手工归类' : 'Manual category'}
        <select data-testid="material-category-select" value={pickCat} disabled={confirmedRevision !== null} onChange={e => setPickCat(e.target.value)}>
          {MATERIAL_CATEGORIES.map(c => <option key={c} value={c}>{formatMaterialCategory(c, lang)}</option>)}
        </select>
      </label>
      <button type="button" data-testid="material-repreview-btn" disabled={busy || confirmedRevision !== null} onClick={() => { void runManualCategory() }}>{zh ? '按此类别重新预览' : 'Re-preview as category'}</button>
      <div>
        <button type="button" data-testid="material-confirm-btn" disabled={busy || confirmedRevision !== null} onClick={() => { void runConfirm() }}>{confirmedRevision !== null ? (zh ? '已确认' : 'Confirmed') : (zh ? '确认并写入 Snapshot' : 'Confirm into Snapshot')}</button>
        <button type="button" data-testid="material-cancel-btn" disabled={busy} onClick={() => { setStatus(zh ? '已取消本次预览，未产生业务写入。' : 'Cancelled preview; no business write made.'); onCancel?.() }}>{zh ? '取消' : 'Cancel'}</button>
      </div>
    </div> : <p>{zh ? '尚无预览材料。' : 'No material preview loaded.'}</p>}
    <p role="status" data-testid="material-status">{status}</p>
    {problem ? <p role="alert" data-testid="material-error">{problem}</p> : null}
  </section>
}

export default MaterialPreview
