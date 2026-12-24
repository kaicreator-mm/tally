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
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')

  const sourceIdentity = unwrapped.proposal
    ? unwrapped.proposal.previewId + ':' + unwrapped.proposal.sourceDigest
    : 'none'

  useEffect(() => {
    setLocalDecisions(unwrapped.decisions)
    setSelectedTargets({})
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

  const applyLocal = (sourceId: string, action: PreviewDecision['action'], taskKeys: TaskKey[]) => {
    if (!view.proposal) return
    const decidedBy = String(view.proposal.scope.actor ?? 'local-user')
    const reason = action === 'EXCLUDE' ? (en ? 'Manual exclude' : '人工排除')
      : action === 'REMAP' ? (en ? 'Manual rebind' : '人工改绑')
        : action === 'CLASSIFY' ? (en ? 'Manual classify' : '人工归类') : (en ? 'Manual include' : '人工选取')
    const nextDec: PreviewDecision = {
      decisionId: ('pd-local-' + handoffPlanDigest({
        sourceId, action, taskKeys: taskKeys.map(taskKeyValue),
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

  const runExclude = (item: ReceiptPreviewItem) => {
    applyLocal(item.sourceId, 'EXCLUDE', [])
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
    if (!view.proposal || busy) return
    setBusy(true)
    try {
      const proposal = view.proposal
      const payload: PreviewConfirmPayload = {
        previewId: String(proposal.previewId),
        sourceDigest: proposal.sourceDigest,
        expectedRevision: proposal.expectedRevision,
        scope: proposal.scope,
        decisions: localDecisions,
        excludedSourceIds: view.items.filter(i => i.excluded).map(i => i.sourceId),
        items: view.items.map(i => ({sourceId: i.sourceId, excluded: i.excluded, taskKeys: i.taskKeys})),
      }
      if (props.onConfirm) await props.onConfirm(payload)
      setStatus(en ? 'Decision preview prepared (not applied to project progress).' : '决定已整理（尚未写入项目进度，需走 apply 生效）。')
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
          <button type="button" disabled={item.excluded} onClick={() => runExclude(item)}>{t.exclude}</button>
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

        {item.decision ? <div data-field="decision-source" className="preview-decision-source" style={{fontSize: '12px', marginTop: '4px'}}>
          {t.decisionSource}：<code>{item.decision.decidedBy}</code> · {item.decision.reason} · {item.decision.decidedAt}
        </div> : null}
      </article>
    })}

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
