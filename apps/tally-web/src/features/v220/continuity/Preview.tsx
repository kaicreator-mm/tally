import {useEffect, useMemo, useState} from 'react'
import type {TaskKey} from '../../../../../../packages/tally-contracts/src/index.ts'
import type {Proposal, Scope} from '../../../../../../packages/tally-contracts/src/continuity/index.ts'
import type {
  PreviewDecision, ReceiptPreviewItem, PreviewItemCategory,
} from '../../../../../../packages/tally-engineering-business/src/continuity/report.ts'
import {
  unwrapReceiptPreview, projectPreviewDecisions, previewUiLang, previewCopy, categoryLabel,
} from '../../../../../../packages/tally-engineering-business/src/continuity/report.ts'
import {handoffPlanDigest} from '../../../../../../packages/tally-engineering-business/src/continuity/handoff.ts'
import {
  CANDIDATE_REASON_MARK, decodeCandidateDecisionReason, encodeCandidateDecisionReason,
  buildCandidateConfirmationDiff, candidateTitleForItem, requirementHrefForSource,
} from '../../../../../../packages/tally-engineering-business/src/continuity/candidate-confirmation.ts'

export type PreviewConfirmPayload = {
  previewId: string
  sourceDigest: string
  expectedRevision: number
  scope: Scope
  decisions: PreviewDecision[]
  excludedSourceIds: string[]
  items: {sourceId: string, excluded: boolean, taskKeys: TaskKey[]}[],
}

export type PreviewTaskOption = {
  taskKey: TaskKey
  title?: string
}

export type ContinuityPreviewProps = {
  value?: unknown
  preview?: unknown
  lang?: string
  tasks?: readonly PreviewTaskOption[]
  onDecisionsChange?: (decisions: PreviewDecision[], view: {proposal: Proposal | null, items: ReceiptPreviewItem[]}) => void
  onConfirm?: (payload: PreviewConfirmPayload) => void | Promise<void>
  onCancel?: () => void
  compact?: boolean
}

function taskKeyValue(k: TaskKey): string {
  return `${k.projectId}/${k.versionId}/${k.phase}/${k.taskId}`
}

function basisLabel(basis: string | null, en: boolean): string {
  if (basis === 'EXPLICIT') return en ? 'EXPLICIT (explicit ID / task key)' : 'EXPLICIT（显式回交 ID / 任务键）'
  if (basis === 'REGISTERED') return en ? 'REGISTERED (registered link)' : 'REGISTERED（已登记关联）'
  if (basis === 'SUGGESTED') return en ? 'SUGGESTED (path/title/text hint)' : 'SUGGESTED（路径/标题/文本建议）'
  return en ? 'NONE (not matched yet)' : '未匹配'
}

function remapOptionsFor(item: ReceiptPreviewItem, scope: Scope, extra?: readonly PreviewTaskOption[]): TaskKey[] {
  const map = new Map<string, TaskKey>()
  const add = (k: TaskKey | undefined) => {
    if (!k || k.projectId !== scope.projectId || k.versionId !== scope.versionId) return
    const key = taskKeyValue(k)
    if (!map.has(key)) map.set(key, {...k})
  }
  for (const t of extra ?? []) add(t.taskKey)
  for (const k of item.candidates) add(k)
  for (const k of item.previousTaskKeys) add(k)
  for (const k of item.taskKeys) add(k)
  return [...map.values()].sort((a, b) => cmpKey(a, b))
}

function cmpKey(a: TaskKey, b: TaskKey): number {
  const x = taskKeyValue(a), y = taskKeyValue(b)
  return x < y ? -1 : x > y ? 1 : 0
}

export function ContinuityPreview(props: ContinuityPreviewProps) {
  const source = props.value !== undefined ? props.value : props.preview
  const uiLang = previewUiLang(props.lang)
  const en = uiLang === 'en'
  const t = previewCopy[uiLang]

  const unwrapped = useMemo(() => unwrapReceiptPreview(source), [source])
  const [localDecisions, setLocalDecisions] = useState<PreviewDecision[]>(() => unwrapped.decisions)
  const [selectedTargets, setSelectedTargets] = useState<Record<string, string>>({})
  const [titleDrafts, setTitleDrafts] = useState<Record<string, string>>({})
  const [notesDrafts, setNotesDrafts] = useState<Record<string, string>>({})
  const [keptIds, setKeptIds] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')

  const sourceIdentity = unwrapped.proposal
    ? unwrapped.proposal.previewId + ':' + unwrapped.proposal.sourceDigest
    : 'none'

  useEffect(() => {
    setLocalDecisions(unwrapped.decisions)
    setSelectedTargets({})
    setTitleDrafts({})
    setNotesDrafts({})
    setKeptIds([])
    // Reset local unsaved edits only when a new base result arrives from the Host.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceIdentity])

  const baseDecIds = [...unwrapped.decisions].map(d => String(d.decisionId)).sort().join('|')
  const curDecIds = [...localDecisions].map(d => String(d.decisionId)).sort().join('|')
  const dirtyLocal = baseDecIds !== curDecIds

  const view = useMemo(() => {
    if (!unwrapped.proposal || !dirtyLocal) return {proposal: unwrapped.proposal, items: unwrapped.items}
    try {
      const projected = projectPreviewDecisions({
        proposal: unwrapped.proposal,
        items: unwrapped.items,
        allClaimConflicts: unwrapped.allClaimConflicts,
        claimConflicts: unwrapped.claimConflicts,
      }, localDecisions, {scope: unwrapped.proposal.scope})
      return {proposal: projected.proposal, items: projected.items}
    } catch {
      return {proposal: unwrapped.proposal, items: unwrapped.items}
    }
  }, [unwrapped, dirtyLocal, localDecisions])

  const applyLocal = (sourceId: string, action: PreviewDecision['action'], taskKeys: TaskKey[], customReason?: string) => {
    if (!view.proposal) return
    const decidedBy = String(view.proposal.scope.actor ?? 'local-user')
    const reason = customReason !== undefined ? customReason
      : action === 'EXCLUDE' ? (en ? 'Manual exclude' : '人工排除')
        : action === 'REMAP' ? (en ? 'Manual rebind' : '人工改绑')
          : action === 'CLASSIFY' ? (en ? 'Manual classify' : '人工归类') : (en ? 'Manual include' : '人工选取')
    const nextDec: PreviewDecision = {
      decisionId: ('pd-local-' + handoffPlanDigest({
        sourceId, action, taskKeys: taskKeys.map(taskKeyValue), reason,
      }).slice(0, 20)) as PreviewDecision['decisionId'],
      sourceId: sourceId as PreviewDecision['sourceId'],
      action,
      taskKeys,
      decidedBy: decidedBy as PreviewDecision['decidedBy'],
      origin: 'HUMAN',
      reason,
      decidedAt: new Date().toISOString(),
    }
    const nextList = [...localDecisions.filter(d => String(d.sourceId) !== sourceId), nextDec]
    setLocalDecisions(nextList)
    setKeptIds(cur => cur.filter(id => id !== sourceId))
    try {
      const projected = projectPreviewDecisions({
        proposal: unwrapped.proposal ?? view.proposal,
        items: unwrapped.items,
        allClaimConflicts: unwrapped.allClaimConflicts,
        claimConflicts: unwrapped.claimConflicts,
      }, nextList, {scope: view.proposal.scope})
      props.onDecisionsChange?.(projected.decisions, {proposal: projected.proposal, items: projected.items})
    } catch {
      props.onDecisionsChange?.(nextList, {proposal: view.proposal, items: view.items})
    }
  }

  const titleDraftFor = (item: ReceiptPreviewItem): string => titleDrafts[item.sourceId] ?? (candidateTitleForItem(item) || '')
  const notesDraftFor = (item: ReceiptPreviewItem): string => notesDrafts[item.sourceId]
    ?? (item.decision && item.decision.reason.startsWith(CANDIDATE_REASON_MARK) ? decodeCandidateDecisionReason(item.decision.reason).notes : '')

  const runExclude = (item: ReceiptPreviewItem) => {
    const encoded = encodeCandidateDecisionReason({title: titleDraftFor(item), notes: notesDraftFor(item)})
    applyLocal(item.sourceId, 'EXCLUDE', [], encoded || undefined)
  }

  const runCandidateLink = (item: ReceiptPreviewItem, wantedKey: string, opts: TaskKey[]) => {
    const target = opts.find(k => taskKeyValue(k) === wantedKey) ?? opts[0]
    if (!target) {
      setStatus(en ? 'No existing task in scope to link; use manual confirmation or requirement flow.' : '当前范围没有可关联的已有任务，可选择人工确认或进入需求流程')
      return
    }
    const reason = encodeCandidateDecisionReason({title: titleDraftFor(item), notes: notesDraftFor(item)}, en ? 'Manual link' : '人工关联')
    applyLocal(item.sourceId, 'CLASSIFY', [target], reason)
  }

  const runCandidateConfirmUnlinked = (item: ReceiptPreviewItem) => {
    const reason = encodeCandidateDecisionReason({title: titleDraftFor(item), notes: notesDraftFor(item)}, en ? 'Manual confirm' : '人工确认')
    applyLocal(item.sourceId, 'CLASSIFY', [], reason)
  }

  const runCandidateKeep = (item: ReceiptPreviewItem) => {
    setLocalDecisions(cur => cur.filter(d => String(d.sourceId) !== item.sourceId))
    setKeptIds(cur => (cur.includes(item.sourceId) ? cur : [...cur, item.sourceId]))
    setStatus(en
      ? 'Marked to keep pending; persisted as unresolved source only on explicit footer confirmation.'
      : '已标记暂不确认保留；点击底部确认后仅持久化来源，不记为已确认归类。')
  }

  const runRebind = (item: ReceiptPreviewItem) => {
    const scope = view.proposal?.scope
    if (!scope) return
    const opts = remapOptionsFor(item, scope, props.tasks)
    const wantedKey = selectedTargets[item.sourceId]
      ?? (item.taskKeys[0] ? taskKeyValue(item.taskKeys[0] as TaskKey) : opts[0] ? taskKeyValue(opts[0]) : '')
    const target = opts.find(k => taskKeyValue(k) === wantedKey) ?? opts[0]
    if (!target) {
      setStatus(en ? 'Select a target task first.' : '请先选择目标任务')
      return
    }
    applyLocal(item.sourceId, 'REMAP', [target])
  }

  const runConfirm = async () => {
    if (!unwrapped.proposal || busy) return
    setBusy(true)
    try {
      // Always bind Host confirmation to the server-staged previewId/sourceDigest (never local projected IDs).
      const baseP = unwrapped.proposal
      const payload: PreviewConfirmPayload = {
        previewId: String(baseP.previewId),
        sourceDigest: baseP.sourceDigest,
        expectedRevision: baseP.expectedRevision,
        scope: baseP.scope,
        decisions: localDecisions,
        excludedSourceIds: view.items
          .filter(i => i.excluded && !localDecisions.some(d => String(d.sourceId) === String(i.sourceId)))
          .map(i => i.sourceId),
        items: view.items.map(i => ({sourceId: i.sourceId, excluded: i.excluded, taskKeys: i.taskKeys})),
      }
      if (props.onConfirm) await props.onConfirm(payload)
      setStatus(props.onConfirm
        ? (en ? 'Submitted to Host confirmation; Snapshot/progress authority stays with Host (no auto-dispatch).' : '已提交确认（持久化与进度以 Host 快照为准；不自动授权或派发）。')
        : (en ? 'Decision preview prepared (not applied to project progress).' : '决定已整理（尚未写入项目进度，需走 apply 生效）。'))
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setStatus((en ? 'Decision confirm failed: ' : '确认失败：') + msg.slice(0, 120))
    } finally {
      setBusy(false)
    }
  }

  const runCancel = () => {
    setLocalDecisions(unwrapped.decisions)
    setSelectedTargets({})
    setTitleDrafts({})
    setNotesDrafts({})
    setKeptIds([])
    setStatus('')
    props.onCancel?.()
  }

  const proposal = view.proposal
  const counts = {
    total: view.items.length,
    excluded: view.items.filter(i => i.excluded).length,
    pending: view.items.filter(i => i.pendingClassification).length,
    conflict: view.items.filter(i => i.conflicted || i.conflicts.length > 0).length,
  }

  const cardStyle = {
    border: '1px solid #ccc', borderRadius: '4px', padding: '10px', marginBottom: '10px',
    maxWidth: '100%', boxSizing: 'border-box' as const, overflowWrap: 'anywhere' as const,
  }
  const btnRowStyle = {display: 'flex', flexWrap: 'wrap' as const, gap: '8px', alignItems: 'center', maxWidth: '100%'}
  const diffView = buildCandidateConfirmationDiff(unwrapped.items, view.items, {
    decisions: localDecisions, keptSourceIds: keptIds, titleBySource: titleDrafts, notesBySource: notesDrafts,
    lang: en ? 'en' : 'zh',
  })
  const linkOptionText = (k: TaskKey): string => {
    const opt = (props.tasks ?? []).find(t => taskKeyValue(t.taskKey) === taskKeyValue(k))
    return opt?.title ? `${k.phase}/${k.taskId} · ${opt.title}` : taskKeyValue(k)
  }

  return <section
    className={props.compact ? 'continuity-preview compact' : 'continuity-preview'}
    aria-label={t.title}
    data-testid="continuity-preview"
    data-preview-id={proposal ? String(proposal.previewId) : ''}
    data-source-digest={proposal ? proposal.sourceDigest : ''}
    style={{maxWidth: '100%', boxSizing: 'border-box', overflowWrap: 'anywhere'}}
  >
    <h3>{t.title}</h3>
    <p className="preview-legend" style={{fontSize: '12px', opacity: 0.85}}>
      {t.basis} · {t.difference} · {t.pending} · {t.exclude} · {t.rebind}
    </p>

    {proposal ? <>
      <p className="preview-meta" style={{fontSize: '12px'}}>
        <code>{String(proposal.previewId)}</code> · <code>{proposal.sourceDigest}</code> · expectedRevision {proposal.expectedRevision}
      </p>
      <p className="preview-counts" style={{fontSize: '12px'}}>
        {t.catMatched}: {view.items.filter(i => i.category === 'MATCHED').length} · {t.pending}: {counts.pending} · {t.conflict}: {counts.conflict} · {t.excluded}: {counts.excluded}
      </p>
    </> : null}
    <p className="preview-notice" style={{fontSize: '12px'}}>{t.notAppliedNotice}</p>

    {view.items.length === 0 ? <p className="preview-empty">{t.noItems}</p> : view.items.map(item => {
      const scope = proposal?.scope ?? unwrapped.proposal?.scope
      const opts = scope ? remapOptionsFor(item, scope, props.tasks) : []
      const defaultSelectVal = selectedTargets[item.sourceId]
        ?? (item.taskKeys[0] ? taskKeyValue(item.taskKeys[0] as TaskKey) : opts[0] ? taskKeyValue(opts[0]) : '')
      const showConflicts = item.conflicted || item.conflicts.length > 0 || item.category === ('CONFLICT' as PreviewItemCategory)
      return <article
        key={item.sourceId}
        className="continuity-preview-item"
        data-source-id={item.sourceId}
        data-source-kind={item.sourceKind}
        data-category={item.category}
        data-rebound={item.rebound ? 'true' : 'false'}
        style={cardStyle}
      >
        <h4 style={{marginTop: 0, fontSize: '14px', overflowWrap: 'anywhere'}}>
          <code>{item.sourceKind}</code> · {categoryLabel(item, uiLang)} · <code>{item.sourceId}</code>
        </h4>

        {showConflicts ? <div role="alert" className="preview-conflict" style={{color: '#b00020', fontWeight: 600}}>
          {t.conflict}：{item.conflicts.length > 0 ? item.conflicts.join(', ') : 'CONFLICT'}
        </div> : null}

        <div data-field="basis" className="preview-basis">
          <strong>{t.basis}</strong>：<code>{basisLabel(item.basis, en)}</code>
          {item.reasons.length > 0 ? <ul>{item.reasons.slice(0, 8).map((r, idx) => <li key={idx}>{r}</li>)}</ul> : null}
        </div>

        <div data-field="difference" className="preview-difference" style={{fontSize: '13px'}}>
          <strong>{t.difference}</strong>（{item.difference.summary || '—'}）
          <div style={{fontSize: '12px'}}>
            sourceSha: <code>{item.difference.sourceSha ?? '-'}</code> · treeSha: <code>{item.difference.treeSha ?? '-'}</code> · HEAD: <code>{item.difference.headSha ?? '-'}</code>
          </div>
          <div>{t.changedPaths}：
            {item.difference.changedPaths.length > 0
              ? <ul>{item.difference.changedPaths.slice(0, 30).map(p => <li key={p}><code>{p}</code></li>)}</ul>
              : '—'}
          </div>
          {item.difference.dirtyPaths.length > 0 ? <div className="preview-dirty-paths">
            {t.dirtyPaths}（{t.dirtyTag}）：<ul>{item.difference.dirtyPaths.slice(0, 30).map(p => <li key={p}><code>{p}</code>（{t.dirtyTag}）</li>)}</ul>
          </div> : null}
        </div>

        {item.pendingClassification ? <div data-field="pending" className="preview-pending">
          <strong>{t.pending}</strong>{item.pendingReason ? ` · ${item.pendingReason}` : ''}
        </div> : null}

        {item.missing.length > 0 ? <div className="preview-missing" style={{fontSize: '12px'}}>
          {t.missing}：<code>{item.missing.join(', ')}</code>
        </div> : null}
        {item.openItems.length > 0 ? <div className="preview-open-items" style={{fontSize: '12px'}}>
          {t.openItems}：{item.openItems.slice(0, 10).map((o, idx) => <span key={idx}>{o} </span>)}
        </div> : null}
        {item.claims.length > 0 ? <div className="preview-claims" style={{fontSize: '12px'}}>
          {t.claims}：{item.claims.slice(0, 6).map((c, idx) => <div key={idx}>{c}</div>)}
        </div> : null}
        {item.excerpt ? <div data-field="excerpt" className="preview-excerpt" style={{fontSize: '12px'}}>
          <span>{t.excerpt}：</span><code>{item.excerpt}</code>
        </div> : null}

        {item.urls.length > 0 ? <div className="preview-links" style={{fontSize: '12px'}}>
          {item.urls.slice(0, 20).map(u => u.startsWith('https://github.com/')
            ? <div key={u}><a href={u} target="_blank" rel="noreferrer noopener">{u}</a></div>
            : <div key={u}><code>{u}</code></div>)}
        </div> : null}

        <div className="preview-decision-actions" style={{marginTop: '8px', ...btnRowStyle}}>
          <button type="button" data-role="candidate-ignore" disabled={item.excluded} onClick={() => runExclude(item)}>{t.exclude}</button>
          {item.excluded ? <span data-field="excluded" className="preview-excluded-state">{t.excluded}</span> : null}
          <select
            data-role="rebind-target"
            aria-label={t.rebindTarget}
            value={defaultSelectVal}
            onChange={e => setSelectedTargets(cur => ({...cur, [item.sourceId]: e.target.value}))}
            style={{maxWidth: '100%', boxSizing: 'border-box'}}
          >
            {opts.length === 0 ? <option value="">{t.rebindPlaceholder}</option> : null}
            {opts.map(k => <option key={taskKeyValue(k)} value={taskKeyValue(k)}>{taskKeyValue(k)}</option>)}
          </select>
          <button type="button" onClick={() => runRebind(item)}>{t.rebind}</button>
          {item.rebound ? <span data-field="rebound" className="preview-rebound-state">{t.rebound}</span> : null}
        </div>

        <div className="candidate-editor" data-role="candidate-editor" data-source-id={item.sourceId} style={{marginTop: '8px', borderTop: '1px dashed #ddd', paddingTop: '8px'}}>
          <div data-field="candidate-locator" style={{fontSize: '12px'}}>
            <strong>{en ? 'Source locator' : '来源位置'}</strong>：<code>{item.locator}</code>
          </div>
          <div data-field="candidate-current-title" style={{fontSize: '13px', marginTop: '4px'}}>
            <strong>{en ? 'Candidate title' : '候选标题'}</strong>：{candidateTitleForItem(item) || '—'}
          </div>
          {item.decision && item.decision.reason.startsWith(CANDIDATE_REASON_MARK) && decodeCandidateDecisionReason(item.decision.reason).notes
            ? <div data-field="candidate-decision-notes" style={{fontSize: '12px'}}>{en ? 'Notes: ' : '说明：'}{decodeCandidateDecisionReason(item.decision.reason).notes}</div>
            : null}
          <label style={{display: 'block', fontSize: '12px', marginTop: '4px'}}>{en ? 'Edit title' : '编辑标题'}
            <input type="text" maxLength={120} data-role="candidate-title-input" aria-label={(en ? 'Candidate title ' : '候选标题 ') + item.sourceId}
              value={titleDrafts[item.sourceId] ?? (candidateTitleForItem(item) || '')}
              onChange={e => setTitleDrafts(cur => ({...cur, [item.sourceId]: e.target.value}))}
              style={{width: '100%', boxSizing: 'border-box'}}/>
          </label>
          <label style={{display: 'block', fontSize: '12px', marginTop: '4px'}}>{en ? 'Notes' : '必要说明'}
            <input type="text" maxLength={320} data-role="candidate-notes-input" aria-label={(en ? 'Candidate notes ' : '候选说明 ') + item.sourceId}
              value={notesDrafts[item.sourceId] ?? (item.decision && item.decision.reason.startsWith(CANDIDATE_REASON_MARK) ? decodeCandidateDecisionReason(item.decision.reason).notes : '')}
              onChange={e => setNotesDrafts(cur => ({...cur, [item.sourceId]: e.target.value}))}
              style={{width: '100%', boxSizing: 'border-box'}}/>
          </label>
          <div style={{marginTop: '6px', ...btnRowStyle}}>
            <button type="button" data-role="candidate-confirm-link" disabled={opts.length === 0}
              onClick={() => runCandidateLink(item, defaultSelectVal, opts)}>{en ? 'Link existing task' : '关联已有任务'}</button>
            <select data-role="candidate-link-select" aria-label={(en ? 'Link target task ' : '关联目标任务 ') + item.sourceId}
              value={defaultSelectVal} onChange={e => setSelectedTargets(cur => ({...cur, [item.sourceId]: e.target.value}))}
              style={{maxWidth: '100%', boxSizing: 'border-box'}}>
              {opts.length === 0 ? <option value="">{en ? 'No existing tasks in scope' : '暂无可关联的已有任务'}</option> : null}
              {opts.map(k => <option key={taskKeyValue(k)} value={taskKeyValue(k)}>{linkOptionText(k)}</option>)}
            </select>
            <button type="button" data-role="candidate-confirm-unlinked" onClick={() => runCandidateConfirmUnlinked(item)}>
              {en ? 'Confirm manually (no task link)' : '人工确认（暂不关联任务）'}
            </button>
            <button type="button" data-role="candidate-keep" onClick={() => runCandidateKeep(item)}>{en ? 'Keep pending' : '暂不确认保留'}</button>
          </div>
          {!item.excluded && !item.pendingClassification && item.decision && item.decision.action !== 'EXCLUDE' && item.taskKeys.length === 0 && scope
            ? <p style={{marginBottom: 0}}><a data-testid="candidate-requirements-link"
                href={requirementHrefForSource({projectId: scope.projectId, versionId: scope.versionId, repoId: scope.repoId, ref: scope.ref}, item.sourceId)}>
                {en ? 'Continue to requirement generation flow' : '进入既有需求生成流程（携带候选上下文）'}
              </a></p>
            : null}
        </div>

        {item.decision ? <div data-field="decision-source" className="preview-decision-source" style={{fontSize: '12px', marginTop: '4px'}}>
          {t.decisionSource}：<code>{item.decision.decidedBy}</code> · {item.decision.reason} · {item.decision.decidedAt}
        </div> : null}
      </article>
    })}

    {proposal ? <section className="candidate-diff-panel" data-testid="candidate-diff" data-changed-count={diffView.changedCount}
      style={{border: '1px solid #d0d7de', borderRadius: '4px', padding: '8px', marginTop: '10px', fontSize: '12px'}}>
      <strong>{en ? 'Confirmation before / after difference' : '确认前后差异（预览，未自动写入进度）'}</strong>
      <div>{en ? 'Changed items' : '变更项数'}: <span data-field="diff-changed-count">{diffView.changedCount}</span>
        {' · '}{en ? 'Before pending' : '确认前待归类'}: {diffView.summary.beforePending} · {en ? 'After pending' : '确认后待归类'}: {diffView.summary.afterPending}
        {' · '}{en ? 'Excluded' : '忽略'}: {diffView.summary.excluded}</div>
      <ul>
        {diffView.rows.slice(0, 100).map(row => <li key={row.sourceId} data-source-id={row.sourceId} data-changed={row.changed ? 'true' : 'false'}>
          <div><code>{row.sourceId}</code>{row.changed ? ' *' : ''}</div>
          <div>{en ? 'Title' : '标题'}：{row.beforeTitle || '—'} → {row.afterTitle || '—'}</div>
          <div>{en ? 'Status' : '状态'}：{row.beforeStatus} → {row.afterStatus}</div>
          {row.beforeNotes || row.afterNotes ? <div>{en ? 'Notes' : '说明'}：{row.beforeNotes || '—'} → {row.afterNotes || '—'}</div> : null}
        </li>)}
      </ul>
    </section> : null}

    {unwrapped.unverifiedLinks.length > 0 ? <div className="preview-unverified-links" style={{fontSize: '12px'}}>
      <strong>{t.unverifiedLinks}</strong>
      <ul>{unwrapped.unverifiedLinks.map((u, idx) => <li key={idx}><code>{u.url}</code> ({u.reason})</li>)}</ul>
    </div> : null}

    {proposal ? <div className="preview-footer" style={{marginTop: '10px', ...btnRowStyle}}>
      <button type="button" data-testid="preview-confirm" disabled={busy} onClick={() => void runConfirm()}>{t.confirm}</button>
      <button type="button" data-testid="preview-cancel" onClick={runCancel}>{t.cancel}</button>
    </div> : null}

    <p role="status">{status}</p>
  </section>
}

export {ContinuityPreview as Preview, ContinuityPreview as ContinuityPreviewPanel}
export default ContinuityPreview
