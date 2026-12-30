import {Pending} from '../shared/Feedback.tsx'
import {useCallback, useEffect, useRef, useState} from 'react'
import type {KeyboardEvent as ReactKeyboardEvent, RefObject} from 'react'
import {formatOutboxSummary, copyLaunchTextWithFallback} from './outbox.ts'
import {summarizeScanState, formatInboxStatus} from './exchange-inbox.ts'
import type {InboxUiScan} from './exchange-inbox.ts'
import {StageView} from '../tasks/StageView.tsx'
import {MaterialPreview} from './MaterialPreview.tsx'
import {createMaterialPreviewClient} from './material-preview.ts'
import type {MaterialPreviewBrowserClient} from './material-preview.ts'
import {
  createExchangeWorkspaceClient, loadWorkspaceMemory, saveWorkspaceMemory,
  scopeKeyOfWorkspace, buildWorkspaceEntrySummary, buildWorkbenchBuckets,
  formatWorkspaceClientProblem, outboxPreviewFingerprint, normalizeWorkspaceRef,
} from './exchange-workspace.ts'
import type {
  ExchangeWorkspaceClient, ExchangeEntryPoint, ExchangeDialogMode, ExchangeWorkspaceMemory, WorkspaceScope,
} from './exchange-workspace.ts'
import {resolveExchangeInstruction} from '../../../../../../packages/tally-engineering-business/src/continuity/intent.ts'
import type {TaskKey} from '../../../../../../packages/tally-contracts/src/index.ts'

// R8.2 T06 ONE shared dialog and entry panels for Workbench, Task/DAG and Chat.
// Read-only triggers only open this dialog; uploads, confirmation and reply linking require explicit clicks inside.

export type ExchangeDialogProps = {
  open: boolean
  onClose: () => void
  scope: WorkspaceScope
  entryPoint: ExchangeEntryPoint
  mode: ExchangeDialogMode
  lang?: string
  taskKey?: TaskKey
  client?: ExchangeWorkspaceClient
  materialClient?: MaterialPreviewBrowserClient
  returnFocusRef?: RefObject<HTMLElement | null>
  onMemoryChange?: (memory: ExchangeWorkspaceMemory) => void
}

function makeRequestId(): string {
  const c = globalThis.crypto
  if (c && typeof c.randomUUID === 'function') return c.randomUUID()
  return 'req-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
}

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex="0"]'

export function ExchangeWorkspaceDialog({open, onClose, scope, entryPoint, mode, lang = 'zh-CN', taskKey, client: injectedClient, materialClient: injectedMaterialClient, returnFocusRef, onMemoryChange}: ExchangeDialogProps) {
  const zh = lang !== 'en'
  const langNorm: 'zh-CN' | 'en' = zh ? 'zh-CN' : 'en'
  const clientRef = useRef<ExchangeWorkspaceClient | null>(null)
  if (!injectedClient && !clientRef.current) clientRef.current = createExchangeWorkspaceClient()
  const client = injectedClient ?? clientRef.current!
  const materialClientRef = useRef<MaterialPreviewBrowserClient | null>(null)
  if (!injectedMaterialClient && !materialClientRef.current) materialClientRef.current = createMaterialPreviewClient()
  const materialClient = injectedMaterialClient ?? materialClientRef.current!

  const scopeKey = scopeKeyOfWorkspace(scope)
  const [memory, setMemory] = useState<ExchangeWorkspaceMemory>(() => loadWorkspaceMemory(null, scopeKey))
  const [activeMode, setActiveMode] = useState<ExchangeDialogMode>(mode === 'overview' ? 'outbox' : mode)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [statusMsg, setStatusMsg] = useState('')

  const [inboxMappingId, setInboxMappingId] = useState('')
  const [outboxMappingId, setOutboxMappingId] = useState('')
  const [scan, setScan] = useState<InboxUiScan | null>(null)
  const [selectedKeys, setSelectedKeys] = useState<string[]>([])
  const [stagedIds, setStagedIds] = useState<string[]>(() => memory.stagedIds)
  const [contextPreviewId, setContextPreviewId] = useState('')
  const [notes, setNotes] = useState('')
  const [attachmentText, setAttachmentText] = useState('')
  const [launchText, setLaunchText] = useState('')
  const [preparedSummary, setPreparedSummary] = useState<Record<string, unknown> | null>(null)
  const [sendState, setSendState] = useState('')
  const [replyStagingId, setReplyStagingId] = useState('')
  const [replyTo, setReplyTo] = useState('')
  const [replyListCount, setReplyListCount] = useState<number | null>(null)
  const [materialPreview, setMaterialPreview] = useState<Record<string, unknown> | null>(null)
  const [materialStagingId, setMaterialStagingId] = useState('')

  const panelRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const prevFocusRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const previewGenerationRef = useRef(0)
  const currentFingerprintRef = useRef('')
  const currentScopeKeyRef = useRef(scopeKey)
  currentScopeKeyRef.current = scopeKey

  // Sync form state from session-persisted memory each time dialog opens or scope changes.
  useEffect(() => {
    if (!open) return
    previewGenerationRef.current += 1
    const m = loadWorkspaceMemory(null, scopeKey)
    setMemory(m)
    setActiveMode(mode === 'overview' ? 'outbox' : mode)
    setInboxMappingId(m.mappingInboxId)
    setOutboxMappingId(m.mappingOutboxId)
    setStagedIds(m.stagedIds)
    setContextPreviewId(m.contextPreviewId)
    setNotes(m.notes)
    setAttachmentText(m.attachmentIds.join(', '))
    setLaunchText(m.launchText)
    setPreparedSummary(null)
    setSendState(m.outboxState)
    setProblem('')
    setStatusMsg('')
    setMaterialPreview(null)
    setMaterialStagingId('')
  }, [open, scopeKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // Focus entry, focus restoration, Escape and Tab trap are managed on the dialog container.
  useEffect(() => {
    if (!open) return
    const activeBefore = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null
    prevFocusRef.current = activeBefore
    const t = setTimeout(() => { closeRef.current?.focus() }, 0)
    return () => {
      clearTimeout(t)
      const target = returnFocusRef?.current ?? prevFocusRef.current
      try { target?.focus?.({preventScroll: true}) } catch { /* detached node */ }
    }
  }, [open, returnFocusRef])

  // Escape is document-level so recovery buttons unmounting does not strand focus or the dialog.
  useEffect(() => {
    if (!open || typeof document === 'undefined') return
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onCloseRef.current()
    }
    document.addEventListener('keydown', onEscape)
    return () => { document.removeEventListener('keydown', onEscape) }
  }, [open])

  // Read-only GET /mappings on open to pre-fill logical mapping IDs (never POST, never scan/upload).
  useEffect(() => {
    if (!open || !scope.projectId || !scope.versionId) return
    let live = true
    client.listMappings({projectId: scope.projectId, versionId: scope.versionId}).then(rows => {
      if (!live) return
      const cur = loadWorkspaceMemory(null, scopeKey)
      const sameScope = (row: Record<string, unknown>) => {
        const rowScope = row.scope && typeof row.scope === 'object' ? row.scope as Record<string, unknown> : {}
        return String(rowScope.repoId ?? '') === String(scope.repoId ?? '') && normalizeWorkspaceRef(rowScope.ref) === normalizeWorkspaceRef(scope.ref)
      }
      const inMap = rows.find(r => String(r.direction) === 'inbox' && sameScope(r))
      const outMap = rows.find(r => String(r.direction) === 'outbox' && sameScope(r))
      const nextIn = cur.mappingInboxId || (inMap ? String(inMap.mappingId ?? '') : '')
      const nextOut = cur.mappingOutboxId || (outMap ? String(outMap.mappingId ?? '') : '')
      setInboxMappingId(nextIn)
      setOutboxMappingId(nextOut)
      if (nextIn !== cur.mappingInboxId || nextOut !== cur.mappingOutboxId) {
        const updated = saveWorkspaceMemory(null, scopeKey, {mappingInboxId: nextIn, mappingOutboxId: nextOut})
        setMemory(updated)
      }
    }).catch(() => { /* mapping list failure is non-fatal; user can type mappingId or retry */ })
    return () => { live = false }
  }, [open, scopeKey, scope.projectId, scope.versionId, client])

  if (!open) return null

  const scopeBase: Record<string, unknown> = {
    ...(scope.projectId ? {projectId: scope.projectId} : {}),
    ...(scope.versionId ? {versionId: scope.versionId} : {}),
    ...(scope.repoId ? {repoId: scope.repoId} : {}),
  }
  const currentBranch = normalizeWorkspaceRef(scope.ref)
  const attachmentIdsNow = attachmentText.split(',').map(s => s.trim()).filter(Boolean)
  const currentPreviewFingerprint = outboxPreviewFingerprint({
    scope: {...scope, ref: currentBranch}, contextPreviewId, attachmentIds: attachmentIdsNow, notes, mappingId: outboxMappingId,
  })
  currentFingerprintRef.current = currentPreviewFingerprint
  const previewCurrent = Boolean(memory.approvedDigest && memory.exportId && memory.previewFingerprint === currentPreviewFingerprint)

  function commitMemory(patch: Partial<ExchangeWorkspaceMemory>): ExchangeWorkspaceMemory {
    const next = saveWorkspaceMemory(null, scopeKey, patch)
    setMemory(next)
    onMemoryChange?.(next)
    return next
  }

  function invalidatePreview() {
    previewGenerationRef.current += 1
    setPreparedSummary(null)
    setLaunchText('')
    setSendState('STALE')
    commitMemory({exportId: '', operationId: '', approvedDigest: '', previewFingerprint: '', packageId: '', launchText: '', outboxState: 'STALE'})
  }

  function updateAttachmentIds(ids: string[]) {
    const unique = [...new Set(ids.map(s => s.trim()).filter(Boolean))]
    setAttachmentText(unique.join(', '))
    invalidatePreview()
    commitMemory({attachmentIds: unique})
  }

  function handleClose() {
    if (busy) { onCloseRef.current(); return }
    onCloseRef.current()
  }

  function onKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (!panelRef.current) return
    const target=e.target
    if(target instanceof HTMLElement && target.getAttribute('role')==='tab'){
      const tabs=Array.from(panelRef.current.querySelectorAll<HTMLButtonElement>('[role=tablist] > [role=tab]'))
      const pos=tabs.findIndex(tab=>tab===target)
      const next=e.key==='Home'?0:e.key==='End'?tabs.length-1:
        e.key==='ArrowLeft'?(pos+tabs.length-1)%tabs.length:e.key==='ArrowRight'?(pos+1)%tabs.length:-1
      if(pos>=0&&next>=0){
        e.preventDefault()
        tabs[next]!.focus()
        tabs[next]!.click()
        return
      }
    }
    if(e.key!=='Tab')return
    const nodes = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(el => el.tabIndex >= 0 && (el.offsetParent !== null || el === document.activeElement))
    if (!nodes.length) return
    const first = nodes[0]!, last = nodes[nodes.length - 1]!
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
  }

  async function runAction(work: () => Promise<void>) {
    if (busy) return
    setBusy(true); setProblem(''); setStatusMsg('')
    try { await work() } catch (e) { setProblem(formatWorkspaceClientProblem(e, langNorm)) } finally { setBusy(false) }
  }

  async function loadMaterialPreview(stagingId: string) {
    const requestScopeKey = scopeKey, requestGeneration = previewGenerationRef.current
    const res = await materialClient.preview({...scopeBase, ref: currentBranch, stagingId})
    if (requestScopeKey !== currentScopeKeyRef.current || requestGeneration !== previewGenerationRef.current) {
      setStatusMsg(zh ? '已丢弃其他范围的迟到材料预览。' : 'Discarded a late material preview from another scope.')
      return
    }
    setMaterialStagingId(stagingId)
    setMaterialPreview(res)
  }

  const summaryEntry = buildWorkspaceEntrySummary({scope: {...scope, ref: currentBranch}, memory, entryPoint, mode: activeMode, lang: langNorm})
  const displayPackage = memory.packageId || summaryEntry.packageText || (zh ? '尚未生成包' : 'No package yet')
  const summaryFmt = preparedSummary ? formatOutboxSummary(preparedSummary, langNorm) : null
  const stagedRows = stagedIds.map(stagingId => memory.stagedMaterials.find(m => m.stagingId === stagingId) ?? {
    stagingId, name: stagingId, source: inboxMappingId ? `inbox:${inboxMappingId}` : 'inbox', size: 0,
  })

  function downloadBlob(filename: string, bytes: Uint8Array | string, mime: string) {
    const data = typeof bytes === 'string' ? new Blob([bytes], {type: mime}) : new Blob([new Uint8Array(bytes)], {type: mime})
    const url = URL.createObjectURL(data)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.style.display = 'none'
    document.body.appendChild(a)
    a.click()
    setTimeout(() => { try { document.body.removeChild(a); URL.revokeObjectURL(url) } catch { /* cleaned */ } }, 1000)
  }

  const tabBtn = (m: ExchangeDialogMode, label: string, testId: string) =>
    <button key={m} type="button" role="tab" id={'exchange-tab-'+m} aria-controls={activeMode===m?'exchange-pane-'+m:undefined}
      tabIndex={activeMode===m?0:-1} aria-selected={activeMode === m} data-testid={testId}
      onClick={() => setActiveMode(m)}>{label}</button>

  return <div role="dialog" aria-modal="true" aria-labelledby="gemini-exchange-title"
    className="ux-dialog" data-testid="gemini-exchange-dialog" data-entry={entryPoint} data-mode={activeMode}
    onKeyDown={onKeyDown}
    >
    <div ref={panelRef} className="ux-dialog-panel" data-testid="gemini-exchange-panel">
      <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px', flexWrap: 'wrap'}}>
        <h2 id="gemini-exchange-title" style={{margin: '0 0 8px', fontSize: '1.15rem'}}>{zh ? 'Gemini 交接工作台（共用对话框）' : 'Gemini handoff workspace (shared dialog)'}</h2>
        <button ref={closeRef} type="button" data-testid="gemini-exchange-close" onClick={handleClose}>{zh ? '关闭预览' : 'Close preview'}</button>
      </div>

      <section aria-label={zh ? '包与分支绑定' : 'Package and branch binding'} style={{border: '1px solid var(--t-line)', borderRadius: '6px', padding: '8px', marginBottom: '8px'}}>
        <div>{zh ? '当前包：' : 'Package: '}<code data-testid="exchange-dialog-package-id">{displayPackage}</code></div>
        <div>{zh ? '分支 ref：' : 'Branch ref: '}<span data-testid="exchange-dialog-ref">{summaryEntry.branchText}</span></div>
        <p data-testid="exchange-dialog-next-step" style={{margin: '6px 0 0'}}>{summaryEntry.nextStepText}</p>
        <p data-testid="exchange-readonly-notice" role="note" style={{margin: '6px 0 0', fontSize: '0.9em'}}>
          {zh ? '只读指令只打开预览：打开对话框本身不上传、不确认、不派发；上传与回交关联需在本对话框内人工点击。'
            : 'Read-only instructions only open this preview: opening never uploads, confirms or dispatches; uploads and reply links require explicit clicks inside.'}
        </p>
      </section>

      <div role="tablist" aria-label={zh ? '交接视图' : 'Exchange views'} style={{display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '10px'}}>
        {tabBtn('inbox', zh ? '收件与更新' : 'Inbox & updates', 'exchange-tab-inbox')}
        {tabBtn('outbox', zh ? '发件预览与发送' : 'Outbox preview & send', 'exchange-tab-outbox')}
        {tabBtn('reply', zh ? '核对回报 / 回交' : 'Check reply / returns', 'exchange-tab-reply')}
      </div>

      {busy&&<Pending label={zh?'正在处理…':'Working…'}/>}
      {activeMode === 'inbox' ? <section role="tabpanel" id="exchange-pane-inbox" aria-labelledby="exchange-tab-inbox" aria-label={zh ? '收件箱预览' : 'Inbox preview'}>
        <p style={{fontSize: '0.9em'}}>{zh ? '手动扫描只读远端元数据；选中文件后才下载到本人私有暂存。轮询默认关闭。' : 'Manual scan reads remote metadata only; selected files download to subject-private staging. Polling is off by default.'}</p>
        <label>{zh ? '收件映射 ID' : 'Inbox mapping ID'}
          <input data-testid="exchange-mapping-id-input" name="exchangeMappingInbox" value={inboxMappingId}
            onChange={e => { setInboxMappingId(e.target.value); commitMemory({mappingInboxId: e.target.value}) }} style={{width: '100%', maxWidth: '420px'}} />
        </label>
        <div style={{display: 'flex', flexWrap: 'wrap', gap: '6px', margin: '8px 0'}}>
          <button type="button" data-testid="exchange-scan-btn" disabled={busy} onClick={() => { void runAction(async () => {
            if (!scope.projectId || !scope.versionId) throw Object.assign(new Error('SCOPE'), {code: 'SCOPE_REQUIRED'})
            const res = await client.scanInbox({...scopeBase, ref: currentBranch, mappingId: inboxMappingId, limit: 50})
            setScan(res)
            setSelectedKeys(cur => cur.filter(k => res.items.some(i => i.itemKey === k)))
            const summary = res.items.filter(i => i.status !== 'CONFLICT' && i.status !== 'PARTIAL').map(i => ({id: i.itemKey, label: i.name, detail: i.status}))
            const issues = res.items.filter(i => i.status === 'CONFLICT' || i.status === 'PARTIAL' || i.limitExceeded).map(i => ({id: i.itemKey, label: i.name, detail: i.status}))
            commitMemory({inboxSummary: summary, inboxIssues: issues})
            setStatusMsg(zh ? `扫描完成：${res.items.length} 项可见。` : `Scan complete: ${res.items.length} items visible.`)
          }) }}>{zh ? '扫描收件预览' : 'Scan inbox preview'}</button>
          <button type="button" data-testid="exchange-download-btn" disabled={busy || !selectedKeys.length || !inboxMappingId} onClick={() => { void runAction(async () => {
            const requestScopeKey = scopeKey, requestGeneration = previewGenerationRef.current
            const res = await client.downloadInbox({...scopeBase, ref: currentBranch, mappingId: inboxMappingId, itemIds: selectedKeys, requestId: makeRequestId()}) as {items?: Array<{stagingId?: string, itemId?: string, bytes?: number}>, count?: number}
            if (requestScopeKey !== currentScopeKeyRef.current || requestGeneration !== previewGenerationRef.current) {
              setStatusMsg(zh ? '已丢弃其他范围的迟到下载回执；未把材料并入当前分支。' : 'Discarded a late download receipt from another scope; materials not merged into this branch.')
              return
            }
            const downloaded = (res.items ?? []).filter(i => String(i.stagingId ?? '')).map(i => {
              const stagingId = String(i.stagingId)
              const scanned = scan?.items.find(item => item.itemKey === String(i.itemId ?? ''))
              return {stagingId, name: scanned?.name ?? stagingId, source: `inbox:${inboxMappingId}`, size: Number(i.bytes ?? scanned?.size ?? 0)}
            })
            const ids = downloaded.map(i => i.stagingId)
            const merged = [...new Set([...stagedIds, ...ids])]
            const mergedMaterials = [...memory.stagedMaterials.filter(m => !downloaded.some(d => d.stagingId === m.stagingId)), ...downloaded]
            setStagedIds(merged)
            commitMemory({stagedIds: merged, stagedMaterials: mergedMaterials})
            setSelectedKeys([])
            setStatusMsg(zh ? `已下载 ${ids.length} 项到私有暂存（未核实，未应用到任务）。` : `Downloaded ${ids.length} item(s) to private staging (unverified).`)
          }) }}>{zh ? '下载选中到私有暂存' : 'Download selected to staging'}</button>
        </div>
        <div data-testid="exchange-staged-info">{zh ? `已暂存 ${stagedIds.length} 项未核实材料` : `Staged unverified materials: ${stagedIds.length}`}</div>
        {stagedRows.length ? <ul aria-label={zh ? '私有暂存材料' : 'Private staged materials'}>
          {stagedRows.map(item => {
            const confirmation = memory.materialConfirmations.find(c => c.stagingId === item.stagingId)
            return <li key={item.stagingId} data-testid="exchange-staged-material" data-staging-id={item.stagingId}>
              <span>{item.name} · {zh ? '来源' : 'Source'} {item.source} · {item.size} B</span>
              <button type="button" data-testid="exchange-material-open" disabled={busy || !scope.projectId || !scope.versionId}
                onClick={() => { void runAction(async () => {
                  await loadMaterialPreview(item.stagingId)
                  setStatusMsg(zh ? '已打开未核实材料预览；未执行内容、未写 Snapshot。' : 'Unverified material preview opened; nothing executed or written to Snapshot.')
                }) }}>{zh ? '预览 / 接管' : 'Preview / take over'}</button>
              {confirmation ? <span data-testid="exchange-material-snapshot">Snapshot r{confirmation.snapshotRevision} · {zh ? '下一步：到需求/进度流程核对；分支未改。' : 'Next: review in requirements/progress; branch unchanged.'}</span> : null}
            </li>
          })}
        </ul> : null}
        {materialPreview && materialStagingId && scope.projectId && scope.versionId ? <div data-testid="exchange-material-takeover">
          <MaterialPreview key={materialStagingId + ':' + String(materialPreview.previewId ?? '')} lang={langNorm} initialPreview={materialPreview}
            ports={materialClient} scope={{projectId: scope.projectId, versionId: scope.versionId, ...(scope.repoId ? {repoId: scope.repoId} : {}), ref: currentBranch}}
            confirmedRevision={memory.materialConfirmations.find(c => c.stagingId === materialStagingId)?.snapshotRevision}
            onCancel={() => { setMaterialPreview(null); setMaterialStagingId(''); setStatusMsg(zh ? '已取消材料预览，Snapshot 与工作树均未修改。' : 'Material preview cancelled; Snapshot and worktree unchanged.') }}
            onConfirmed={(_snapshot, result) => {
              const confirmation = {stagingId: materialStagingId, previewId: String(result.previewId ?? materialPreview.previewId ?? ''), snapshotRevision: Number(result.snapshotRevision ?? result.revision ?? 0)}
              const confirmations = [...memory.materialConfirmations.filter(c => c.stagingId !== materialStagingId), confirmation]
              commitMemory({materialConfirmations: confirmations})
              setStatusMsg(zh ? `已确认到 Snapshot r${confirmation.snapshotRevision}；下一步到需求/进度流程核对，分支 ${currentBranch} 未改。` : `Confirmed into Snapshot r${confirmation.snapshotRevision}; review requirements/progress next; branch ${currentBranch} unchanged.`)
            }} />
        </div> : null}
        {scan ? <>
          <p role="status">{summarizeScanState(scan, langNorm)}</p>
          <ul>{scan.items.map(item => <li key={item.itemKey} data-testid="exchange-inbox-item" data-item-key={item.itemKey}>
            <label><input type="checkbox" checked={selectedKeys.includes(item.itemKey)} disabled={busy || !item.downloadable || item.status === 'IMPORTED'}
              onChange={e => setSelectedKeys(cur => e.target.checked ? [...cur, item.itemKey] : cur.filter(k => k !== item.itemKey))} />
              {item.name} · {formatInboxStatus(item.status, langNorm)} · {item.entryKind}</label>
          </li>)}</ul>
        </> : <p>{zh ? '尚未扫描：可点击“扫描收件预览”读取当前目录元数据。' : 'Not scanned yet: click Scan inbox preview to read current metadata.'}</p>}
      </section> : null}

      {activeMode === 'outbox' ? <section role="tabpanel" id="exchange-pane-outbox" aria-labelledby="exchange-tab-outbox" aria-label={zh ? '发件预览' : 'Outbox preview'}>
        <label>{zh ? '上下文预览 ID（可由当前分支生成或粘贴）' : 'Context preview ID'}
          <input data-testid="exchange-context-preview-input" name="contextPreviewId" value={contextPreviewId}
            onChange={e => { setContextPreviewId(e.target.value); invalidatePreview(); commitMemory({contextPreviewId: e.target.value}) }} style={{width: '100%', maxWidth: '420px'}} />
        </label>
        <div style={{display: 'flex', flexWrap: 'wrap', gap: '6px', margin: '8px 0'}}>
          <button type="button" data-testid="exchange-gen-context-btn" disabled={busy || !scope.projectId || !scope.versionId} onClick={() => { void runAction(async () => {
            const requestScopeKey = scopeKey, requestGeneration = previewGenerationRef.current
            const res = await client.contextPreview({
              ...scopeBase, ref: currentBranch, ...(taskKey ? {taskKey} : {}), revision: 0,
              requestId: makeRequestId(), lang: langNorm,
            })
            if (requestScopeKey !== currentScopeKeyRef.current || requestGeneration !== previewGenerationRef.current) {
              setStatusMsg(zh ? '已丢弃其他分支的迟到上下文预览。' : 'Discarded a late context preview from another branch.')
              return
            }
            const pid = String(res.previewId ?? '')
            const md = typeof res.contextMarkdown === 'string' ? res.contextMarkdown : ''
            commitMemory({
              contextPreviewId: pid, handoffId: String(res.handoffId ?? ''), commitSha: String(res.commitSha ?? ''),
              treeSha: String(res.treeSha ?? ''), packageRef: currentBranch, lastRef: currentBranch, contextMarkdown: md,
            })
            setContextPreviewId(pid)
            setStatusMsg(zh ? '已从 GitHub 只读回读生成上下文预览（未上传）。' : 'Generated context preview via GitHub read-only (nothing uploaded).')
          }) }}>{zh ? '从当前分支生成上下文预览' : 'Generate context preview from branch'}</button>
        </div>
        <div data-testid="exchange-context-preview-info">{memory.contextPreviewId ? (zh ? `已绑定上下文预览 ${memory.contextPreviewId}${memory.commitSha ? ' · commit ' + memory.commitSha.slice(0, 12) : ''}` : `Bound context ${memory.contextPreviewId}`) : (zh ? '尚未生成上下文预览' : 'No context preview yet')}</div>

        <label>{zh ? '发件目标映射 ID' : 'Outbox target mapping ID'}
          <input data-testid="exchange-outbox-mapping-input" name="exchangeMappingOutbox" value={outboxMappingId}
            onChange={e => { setOutboxMappingId(e.target.value); invalidatePreview(); commitMemory({mappingOutboxId: e.target.value}) }} style={{width: '100%', maxWidth: '420px'}} />
        </label>
        <p>{zh ? '收件暂存与发件选择已分离；只有此处显式包含的项才进入包。' : 'Inbox staging is separate from outbox selection; only explicitly included items enter the package.'}</p>
        {stagedRows.length ? <ul aria-label={zh ? '发件附件包含与排除' : 'Outbox attachment inclusion and exclusion'}>
          {stagedRows.map(item => {
            const included = attachmentIdsNow.includes(item.stagingId)
            return <li key={item.stagingId} data-testid="exchange-outbox-attachment-row" data-staging-id={item.stagingId}>
              <label><input type="checkbox" checked={included} onChange={e => updateAttachmentIds(e.target.checked
                ? [...attachmentIdsNow, item.stagingId] : attachmentIdsNow.filter(id => id !== item.stagingId))} />
                {included ? (zh ? '包含' : 'Included') : (zh ? '排除' : 'Excluded')} · {item.name} · {zh ? '来源' : 'Source'} {item.source} · {item.size} B · {zh ? '去向' : 'Destination'} {outboxMappingId || (zh ? '未配置' : 'unconfigured')}</label>
            </li>
          })}
        </ul> : <p>{zh ? '暂存材料为 0；发件附件默认为空。' : 'No staged materials; outbox attachments default to empty.'}</p>}

        <label>{zh ? '附件暂存 ID（逗号分隔，仅显式选择）' : 'Attachment staging IDs (comma separated)'}
          <input data-testid="exchange-attachment-ids-input" name="attachmentIdsText" value={attachmentText}
            onChange={e => updateAttachmentIds(e.target.value.split(','))} style={{width: '100%', maxWidth: '420px'}} />
        </label>
        <label>{zh ? '发件备注草稿（自动保留）' : 'Outbox notes draft (auto-saved)'}
          <input data-testid="exchange-notes-input" name="exchangeNotes" value={notes}
            onChange={e => { setNotes(e.target.value); invalidatePreview(); commitMemory({notes: e.target.value}) }} style={{width: '100%', maxWidth: '420px'}} />
        </label>
        <div style={{margin: '8px 0'}}>
          <button type="button" data-testid="exchange-prepare-btn" disabled={busy || !contextPreviewId} onClick={() => { void runAction(async () => {
            const attachmentIds = [...attachmentIdsNow]
            const requestFingerprint = currentPreviewFingerprint
            const requestScopeKey = scopeKey
            const requestGeneration = previewGenerationRef.current
            const res = await client.prepareOutbox({
              ...scopeBase, ref: currentBranch, contextPreviewId, attachmentIds, notes,
              ...(outboxMappingId ? {mappingId: outboxMappingId} : {}), lang: langNorm, locale: langNorm,
            })
            if (requestScopeKey !== currentScopeKeyRef.current || requestGeneration !== previewGenerationRef.current || requestFingerprint !== currentFingerprintRef.current) {
              setPreparedSummary(null)
              setStatusMsg(zh ? '已丢弃迟到预览：附件、备注或目标已改变，未恢复旧发送授权。' : 'Late preview discarded: attachments, notes or target changed; old send authorization not restored.')
              return
            }
            const pkgId = String(res.packageId ?? '')
            const lt = String(res.launchText ?? '')
            const nextOpId = String(res.operationId ?? '')
            const mergedKnown = [...memory.knownOperations.filter(k => k.operationId !== nextOpId), {operationId: nextOpId, packageId: pkgId}]
            setLaunchText(lt)
            setPreparedSummary(res)
            setSendState('DRAFT')
            commitMemory({
              exportId: String(res.exportId ?? ''), operationId: nextOpId, approvedDigest: String(res.approvedDigest ?? ''), previewFingerprint: requestFingerprint,
              packageId: pkgId, launchText: lt, packageRef: String((res.scope as {ref?: string} | undefined)?.ref ?? currentBranch),
              outboxState: 'DRAFT', knownOperations: mergedKnown, attachmentIds,
            })
            setStatusMsg(zh ? '已生成发件预览（未上传）。' : 'Outbox preview generated (not uploaded).')
          }) }}>{zh ? '生成发件预览（不上传）' : 'Build outbox preview (no upload)'}</button>
        </div>

        {summaryFmt ? <div style={{fontSize: '0.92em', borderTop: '1px solid var(--t-line)', paddingTop: '6px'}}>
          <p>{zh ? '目标' : 'Goal'}：{summaryFmt.goal}</p>
          <p>{zh ? '体积' : 'Size'}：{summaryFmt.size} · {zh ? '敏感字段' : 'Sensitive'}：{summaryFmt.sensitive}</p>
          <p>{zh ? '回交目录' : 'Reply dir'}：{summaryFmt.replyPath}</p>
        </div> : null}
        <label>{zh ? '启动词' : 'Launch text'}
          <textarea data-testid="exchange-launch-text" name="launchText" readOnly rows={4} value={launchText} onChange={() => {}} style={{width: '100%', boxSizing: 'border-box'}} />
        </label>
        {sendState === 'STALE' ? <p role="alert" data-testid="exchange-preview-stale">{zh ? '附件、备注或目标已变化：旧预览已失效，必须重新生成并核对。' : 'Attachments, notes or target changed: the old preview is stale; rebuild and review it.'}</p> : null}
        <p data-testid="exchange-send-state">{zh ? '状态：' : 'State: '}{sendState || (zh ? '待确认上传' : 'Awaiting confirmation')}</p>
        <div style={{display: 'flex', flexWrap: 'wrap', gap: '6px', margin: '6px 0'}}>
          <button type="button" data-testid="exchange-send-btn" disabled={busy || !previewCurrent} onClick={() => { void runAction(async () => {
            if (!previewCurrent) return
            const requestScopeKey = scopeKey, requestGeneration = previewGenerationRef.current
            const res = await client.sendOutbox({
              ...scopeBase, ref: currentBranch, exportId: memory.exportId, operationId: memory.operationId,
              approvedDigest: memory.approvedDigest, ...(outboxMappingId ? {mappingId: outboxMappingId} : {}),
            })
            if (requestScopeKey !== currentScopeKeyRef.current || requestGeneration !== previewGenerationRef.current) {
              setStatusMsg(zh ? '已丢弃其他范围的迟到发送回执；请读取当前状态后再操作。' : 'Discarded a late send receipt from another scope; refresh current status before acting.')
              return
            }
            const st = String(res.state ?? '')
            const opId = String(res.operationId ?? memory.operationId)
            const pkgId = String(res.packageId ?? memory.packageId)
            setSendState(st)
            if (res.launchText) setLaunchText(String(res.launchText))
            const known = [...memory.knownOperations.filter(k => k.operationId !== opId), {operationId: opId, packageId: pkgId}]
            commitMemory({outboxState: st, knownOperations: known, operationId: opId, packageId: pkgId})
            setStatusMsg(st === 'READY' || st === 'WAITING_REPLY'
              ? (zh ? '已完成载荷与清单回读校验并写入 READY（不代表 Gemini 已读或接单）。' : 'Readback verified and READY written (not peer acceptance).')
              : (zh ? '上传后状态：' + st : 'State after send: ' + st))
          }) }}>{zh ? '确认并上传（仅本点击上传）' : 'Confirm and upload (only this click uploads)'}</button>
        </div>
        {sendState === 'UNKNOWN_REMOTE' ? <button type="button" data-testid="exchange-recover-btn" disabled={busy} onClick={() => { void runAction(async () => {
          const res = await client.recoverOutbox({...scopeBase, ref: currentBranch, operationId: memory.operationId, action: 'retry'})
          const st = String(res.state ?? '')
          setSendState(st)
          commitMemory({outboxState: st})
        }) }}>{zh ? '先查证远端再重试' : 'Inspect remote then retry'}</button> : null}
      </section> : null}

      {activeMode === 'reply' ? <section role="tabpanel" id="exchange-pane-reply" aria-labelledby="exchange-tab-reply" aria-label={zh ? '核对回报与回交关联' : 'Reply check and link'}>
        <p style={{fontSize: '0.9em'}}>{zh ? '关联回交只登记未核实材料链接，不直接改 Snapshot；需确认时再走既有回执预览。支持同任务多轮部分回交。' : 'Linking a reply only records unverified material links (never writes Snapshot directly). Multi-round partial replies supported.'}</p>
        <label>{zh ? '回交暂存 ID' : 'Reply staged ID'}
          <input data-testid="exchange-reply-staging-input" name="replyStagingId" value={replyStagingId} onChange={e => setReplyStagingId(e.target.value)} />
        </label>
        <label>{zh ? 'replyTo（可空，包内 replyTo 优先）' : 'replyTo (optional)'}
          <input data-testid="exchange-reply-to-input" name="replyTo" value={replyTo} onChange={e => setReplyTo(e.target.value)} />
        </label>
        <div style={{display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '8px'}}>
          <button type="button" data-testid="exchange-list-replies-btn" disabled={busy || !memory.operationId} onClick={() => { void runAction(async () => {
            const res = await client.listReplies({...scopeBase, operationId: memory.operationId})
            setReplyListCount(Number(res.count ?? 0))
          }) }}>{zh ? '读取已关联回交（只读）' : 'Load linked replies (read-only)'}</button>
          <button type="button" data-testid="exchange-associate-btn" disabled={busy || !replyStagingId.trim()} onClick={() => { void runAction(async () => {
            const stagingId = replyStagingId.trim()
            const res = await client.associateReply({
              ...scopeBase, requestId: makeRequestId(), stagingId,
              ...(memory.handoffId ? {handoffId: memory.handoffId} : {}),
              ...(replyTo.trim() ? {replyTo: replyTo.trim()} : {}), partial: true,
            })
            setStatusMsg(res.linked === false
              ? (zh ? '回交缺少可匹配 ID：请补手选交接或正确 replyTo 后重试。' : 'Reply lacks a matching ID; choose target manually.')
              : (zh ? `已关联第 ${String(res.round ?? '')} 轮回交（未核实材料，未写 Snapshot）。` : `Linked reply round ${String(res.round ?? '')}.`))
            if (res.linked !== false) {
              setActiveMode('inbox')
              await loadMaterialPreview(stagingId)
            }
          }) }}>{zh ? '关联回交（人工点击）' : 'Link reply (explicit click)'}</button>
        </div>
        {replyListCount !== null ? <p data-testid="exchange-replies-count">{zh ? `已关联 ${replyListCount} 轮` : `${replyListCount} linked rounds`}</p> : null}
      </section> : null}

      {problem ? <p role="alert" data-testid="exchange-dialog-error">{problem}</p> : null}
      {statusMsg ? <p role="status" data-testid="exchange-dialog-status">{statusMsg}</p> : null}

      <footer style={{display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '10px', borderTop: '1px solid var(--t-line)', paddingTop: '8px', paddingBottom: '4px', background: 'var(--t-panel)'}}>
        <button type="button" data-testid="exchange-copy-launch" disabled={busy || !launchText} onClick={() => { void runAction(async () => {
          const nav = typeof navigator !== 'undefined' ? navigator.clipboard : undefined
          const writer = nav ? (t: string) => nav.writeText(t) : undefined
          const r = await copyLaunchTextWithFallback(launchText, writer)
          setStatusMsg(r.ok ? (zh ? '启动词已复制到剪贴板。' : 'Launch text copied to clipboard.') : r.message)
        }) }}>{zh ? '复制启动词' : 'Copy launch text'}</button>
        <button type="button" data-testid="exchange-download-package" disabled={busy || !memory.operationId} onClick={() => { void runAction(async () => {
          const bundle = await client.downloadOutbox({...scopeBase, operationId: memory.operationId})
          const b64 = String(bundle.zipBase64 ?? '')
          const bin = atob(b64)
          const u8 = new Uint8Array(bin.length)
          for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i)
          downloadBlob(String(bundle.filename ?? ('handoff-' + memory.packageId + '.zip')), u8, 'application/zip')
          setStatusMsg(zh ? '已触发交接包 ZIP 下载。' : 'Package ZIP download triggered.')
        }) }}>{zh ? '下载交接包' : 'Download package'}</button>
        <button type="button" data-testid="exchange-export-md" disabled={busy || (!memory.contextMarkdown && !notes)} onClick={() => {
          const text = memory.contextMarkdown || notes
          downloadBlob('exchange-context.md', text, 'text/markdown;charset=utf-8')
          setStatusMsg(zh ? '已导出上下文 Markdown 文件。' : 'Context Markdown exported.')
        }}>{zh ? '导出上下文文件' : 'Export context file'}</button>
      </footer>
    </div>
  </div>
}

export type WorkspacePanelProps = {
  entryPoint: ExchangeEntryPoint
  scope: WorkspaceScope
  taskKey?: TaskKey
  lang?: string
  subject?: string
  client?: ExchangeWorkspaceClient
}

export function ExchangeWorkspacePanel({entryPoint, scope, taskKey, lang = 'zh-CN', client: injectedClient}: WorkspacePanelProps) {
  const zh = lang !== 'en'
  const scopeKey = scopeKeyOfWorkspace(scope)
  const [memory, setMemory] = useState<ExchangeWorkspaceMemory>(() => loadWorkspaceMemory(null, scopeKey))
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<ExchangeDialogMode>('outbox')
  const [opsStatuses, setOpsStatuses] = useState<Array<Record<string, unknown>>>([])
  const clientRef = useRef<ExchangeWorkspaceClient | null>(null)
  if (!injectedClient && !clientRef.current) clientRef.current = createExchangeWorkspaceClient()
  const client = injectedClient ?? clientRef.current!

  useEffect(() => {
    setMemory(loadWorkspaceMemory(null, scopeKey))
    const handler = () => { setMemory(loadWorkspaceMemory(null, scopeKey)) }
    if (typeof window !== 'undefined') {
      window.addEventListener('tally:exchange-memory', handler)
      window.addEventListener('hashchange', handler)
      return () => {
        window.removeEventListener('tally:exchange-memory', handler)
        window.removeEventListener('hashchange', handler)
      }
    }
    return undefined
  }, [scopeKey])

  // Read-only status refresh for known outbox operations so 等回交/异常 survive reload and cross-page navigation.
  useEffect(() => {
    let live = true
    const ops = memory.knownOperations.slice(0, 10)
    if (!ops.length || !scope.projectId || !scope.versionId) { setOpsStatuses([]); return undefined }
    Promise.all(ops.map(o => client.outboxStatus({projectId: scope.projectId, versionId: scope.versionId, operationId: o.operationId}).catch(() => null)))
      .then(rows => { if (live) setOpsStatuses(rows.filter((r): r is Record<string, unknown> => Boolean(r))) })
    return () => { live = false }
  }, [memory.knownOperations, scope.projectId, scope.versionId, client])

  function openPreview(nextMode: ExchangeDialogMode) {
    setMode(nextMode)
    setOpen(true)
  }

  const testPrefix = entryPoint === 'task' ? 'task' : 'dag'
  const summaryEntry = buildWorkspaceEntrySummary({scope, memory, entryPoint, mode, lang: zh ? 'zh-CN' : 'en'})
  const buckets = buildWorkbenchBuckets({opsStatuses})
  const waitingFromMemory = memory.knownOperations
    .filter(o => o.operationId === memory.operationId && (memory.outboxState === 'READY' || memory.outboxState === 'WAITING_REPLY'))
    .map(o => ({id: o.operationId, label: o.packageId || o.operationId, detail: memory.outboxState, source: 'outbox' as const}))
  const waitingItems = [...buckets.waitingReply]
  for (const w of waitingFromMemory) if (!waitingItems.some(x => x.id === w.id)) waitingItems.unshift(w)

  if (entryPoint === 'workbench') {
    return <section data-testid="exchange-workbench-panel" aria-label={zh ? 'Gemini 交接工作台' : 'Gemini handoff workbench'}
      style={{border: '1px solid var(--t-line)', borderRadius: '8px', padding: '10px', margin: '8px 0', overflowWrap: 'anywhere'}}>
      <h2 style={{fontSize: '1.05rem', margin: '0 0 6px'}}>{zh ? 'Gemini 交换与交接' : 'Gemini exchange & handoff'}</h2>
      <p style={{fontSize: '0.9em', margin: '4px 0'}}>{zh ? '当前包：' : 'Package: '}<span data-testid="exchange-bar-package">{summaryEntry.packageText || (zh ? '尚无包' : 'No package')}</span> · {zh ? '分支：' : 'Branch: '}<span data-testid="exchange-bar-ref">{summaryEntry.branchText}</span></p>
      <p data-testid="exchange-bar-next" style={{fontSize: '0.88em', margin: '4px 0'}}>{summaryEntry.nextStepText}</p>
      <div style={{display: 'flex', flexWrap: 'wrap', gap: '6px', margin: '6px 0'}}>
        <button type="button" data-testid="wb-open-inbox" onClick={() => openPreview('inbox')}>{zh ? '检查更新（只读预览）' : 'Check updates (read-only preview)'}</button>
        <button type="button" data-testid="wb-open-outbox" onClick={() => openPreview('outbox')}>{zh ? '准备交接 / 等回交' : 'Prepare / outbox'}</button>
        <button type="button" data-testid="wb-open-issues" onClick={() => openPreview('inbox')}>{zh ? '查看异常' : 'View issues'}</button>
      </div>
      <div style={{display: 'grid', gap: '8px'}}>
        <div data-testid="exchange-wb-inbox" aria-label={zh ? '收件' : 'Inbox'}>
          <strong>{zh ? '收件' : 'Inbox'}（{memory.inboxSummary.length}）</strong>
          {memory.inboxSummary.length ? <ul>{memory.inboxSummary.map(i => <li key={i.id}>{i.label} · {i.detail}</li>)}</ul> : <p style={{margin: '4px 0', fontSize: '0.9em'}}>{zh ? '暂无收件扫描结果（点击“检查更新”只打开预览）。' : 'No inbox scan results yet (Check updates only opens preview).'}</p>}
        </div>
        <div data-testid="exchange-wb-waiting" aria-label={zh ? '等回交' : 'Waiting for reply'}>
          <strong>{zh ? '等回交' : 'Waiting for reply'}（{waitingItems.length}）</strong>
          {waitingItems.length ? <ul>{waitingItems.map(i => <li key={i.id}>{i.label} · {i.detail}</li>)}</ul> : <p style={{margin: '4px 0', fontSize: '0.9em'}}>{zh ? '暂无等回交包。' : 'No packages waiting for reply.'}</p>}
        </div>
        <div data-testid="exchange-wb-issues" aria-label={zh ? '异常' : 'Issues'}>
          <strong>{zh ? '异常' : 'Issues'}（{memory.inboxIssues.length + buckets.issues.length}）</strong>
          {(memory.inboxIssues.length || buckets.issues.length)
            ? <ul>{[...memory.inboxIssues.map(i => ({id: i.id, label: i.label, detail: i.detail})), ...buckets.issues].map((i, idx) => <li key={i.id + ':' + idx}>{i.label} · {i.detail}</li>)}</ul>
            : <p style={{margin: '4px 0', fontSize: '0.9em'}}>{zh ? '暂无异常。' : 'No issues.'}</p>}
        </div>
      </div>
      <ExchangeWorkspaceDialog open={open} onClose={() => setOpen(false)} scope={scope} entryPoint={entryPoint}
        mode={mode} lang={langNorm(lang)} taskKey={taskKey} client={client} onMemoryChange={setMemory} />
    </section>
  }

  const tidPrepare = entryPoint === 'task' ? 'task-gemini-prepare' : `${testPrefix}-gemini-prepare`
  const tidReply = entryPoint === 'task' ? 'task-gemini-reply' : `${testPrefix}-gemini-reply`
  return <section data-testid={entryPoint === 'task' ? 'exchange-task-panel' : 'exchange-dag-panel'} aria-label={zh ? '交接 Gemini' : 'Gemini handoff'} style={{margin: '8px 0', padding: '8px', border: '1px dashed var(--t-line-strong)', borderRadius: '6px', overflowWrap: 'anywhere'}}>
    <div>{zh ? '交给 Gemini 共用操作' : 'Shared Gemini handoff actions'} · <span>{summaryEntry.branchText}</span></div>
    <div style={{display: 'flex', flexWrap: 'wrap', gap: '6px', margin: '6px 0'}}>
      <button type="button" data-testid={tidPrepare} onClick={() => openPreview('outbox')}>{zh ? '交给 Gemini' : 'Hand to Gemini'}</button>
      <button type="button" data-testid={tidReply} onClick={() => openPreview('reply')}>{zh ? '检查回交' : 'Check reply'}</button>
    </div>
    <p style={{fontSize: '0.86em', margin: 0}}><span data-testid="exchange-bar-package">{summaryEntry.packageText || (zh ? '尚无包' : 'No package')}</span> · {summaryEntry.nextStepText}</p>
    <ExchangeWorkspaceDialog open={open} onClose={() => setOpen(false)} scope={scope} entryPoint={entryPoint}
      mode={mode} lang={langNorm(lang)} taskKey={taskKey} client={client} onMemoryChange={setMemory} />
  </section>
}

function langNorm(lang: string): 'zh-CN' | 'en' {
  return lang === 'en' ? 'en' : 'zh-CN'
}

export const ExchangeWorkspacePanelWithTask = ExchangeWorkspacePanel

export type ChatEntryProps = {
  scope: WorkspaceScope
  taskKey?: TaskKey
  lang?: string
  client?: ExchangeWorkspaceClient
}

export function ExchangeChatEntry({scope, taskKey, lang = 'zh-CN', client: injectedClient}: ChatEntryProps) {
  const zh = lang !== 'en'
  const scopeKey = scopeKeyOfWorkspace(scope)
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<ExchangeDialogMode>('inbox')
  const [instruction, setInstruction] = useState('')
  const [hint, setHint] = useState('')
  const [memory, setMemory] = useState<ExchangeWorkspaceMemory>(() => loadWorkspaceMemory(null, scopeKey))
  const clientRef = useRef<ExchangeWorkspaceClient | null>(null)
  if (!injectedClient && !clientRef.current) clientRef.current = createExchangeWorkspaceClient()

  function openReadOnly(m: ExchangeDialogMode) {
    setMode(m)
    setOpen(true)
  }

  function runInstruction(text: string) {
    const r = resolveExchangeInstruction(text, {lang: langNorm(lang)})
    if (r.matched && r.openPreview && r.dialogMode) {
      setHint(zh ? '只读指令已打开预览：未上传、未确认、未派发。' : 'Read-only instruction opened preview: nothing uploaded, confirmed or dispatched.')
      setMode(r.dialogMode)
      setOpen(true)
      setInstruction('')
    } else {
      setHint(zh ? '未识别为只读交接指令（可输入“检查更新 / 准备交接 / 核对回报”）；不会自动上传、确认或派发。'
        : 'Not recognized as a read-only handoff instruction ("check updates" / "prepare handoff" / "check reply"); nothing was uploaded or dispatched.')
    }
  }

  return <section data-testid="chat-exchange-entry" aria-label={zh ? 'Chat 交接操作' : 'Chat handoff actions'}
    style={{margin: '8px 0', padding: '8px', border: '1px solid var(--t-line)', borderRadius: '6px', overflowWrap: 'anywhere'}}>
    <strong>{zh ? 'Gemini 交接（只读指令只开预览）' : 'Gemini handoff (read-only instructions open preview only)'}</strong>
    <div style={{display: 'flex', flexWrap: 'wrap', gap: '6px', margin: '6px 0'}}>
      <button type="button" data-testid="chat-check-updates" onClick={() => openReadOnly('inbox')}>{zh ? '检查更新' : 'Check updates'}</button>
      <button type="button" data-testid="chat-prepare-handoff" onClick={() => openReadOnly('outbox')}>{zh ? '准备交接' : 'Prepare handoff'}</button>
      <button type="button" data-testid="chat-check-reply" onClick={() => openReadOnly('reply')}>{zh ? '核对回报' : 'Check reply'}</button>
    </div>
    <div style={{display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center'}}>
      <label style={{flex: '1 1 240px'}}>{zh ? '交接指令' : 'Handoff instruction'}
        <input data-testid="chat-exchange-instruction-input" name="chatExchangeInstruction" value={instruction}
          placeholder={zh ? '输入：检查更新 / 准备交接 / 核对回报' : 'Type: check updates / prepare handoff / check reply'}
          onChange={e => setInstruction(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); runInstruction(instruction) } }}
          style={{width: '100%', boxSizing: 'border-box'}} />
      </label>
      <button type="button" data-testid="chat-exchange-instruction-run" disabled={!instruction.trim()} onClick={() => runInstruction(instruction)}>
        {zh ? '执行指令（仅预览）' : 'Run instruction (preview only)'}</button>
    </div>
    {hint ? <p role="status" style={{fontSize: '0.88em', margin: '6px 0 0'}}>{hint}</p> : null}
    <p style={{fontSize: '0.84em', margin: '4px 0 0'}}>
      {zh ? '同一包' : 'Package'}：<span>{memory.packageId || (zh ? '尚无包' : 'No package')}</span> · {summaryBranch(scope, memory)} · {buildWorkspaceEntrySummary({scope, memory, entryPoint: 'chat', lang: langNorm(lang)}).nextStepText}
    </p>
    <ExchangeWorkspaceDialog open={open} onClose={() => setOpen(false)} scope={scope} entryPoint="chat" mode={mode}
      lang={langNorm(lang)} taskKey={taskKey} client={injectedClient ?? clientRef.current!} onMemoryChange={setMemory} />
  </section>
}

function summaryBranch(scope: WorkspaceScope, memory: ExchangeWorkspaceMemory): string {
  return memory.packageRef || scope.ref || memory.lastRef || 'main'
}

export type ExchangeDagSectionProps = {
  stageProps: Parameters<typeof StageView>[0]
  scope: WorkspaceScope
  lang?: string
  client?: ExchangeWorkspaceClient
}

// Stage/DAG node trigger host: per-node buttons open ONE shared dialog instance.
export function ExchangeDagSection({stageProps, scope, lang = 'zh-CN', client}: ExchangeDagSectionProps) {
  const zh = lang !== 'en'
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<ExchangeDialogMode>('outbox')
  const [nodeTaskKey, setNodeTaskKey] = useState<TaskKey | undefined>(undefined)
  const openWith = useCallback((m: ExchangeDialogMode, key?: TaskKey) => {
    setNodeTaskKey(key); setMode(m); setOpen(true)
  }, [])
  const renderGeminiNodeActions = useCallback((key: TaskKey) =>
    <div style={{display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '4px'}}>
      <button type="button" data-testid="dag-node-gemini-prepare" data-task-id={key.taskId}
        onClick={e => { e.stopPropagation(); openWith('outbox', key) }}>{zh ? '交给 Gemini' : 'Hand to Gemini'}</button>
      <button type="button" data-testid="dag-node-gemini-reply" data-task-id={key.taskId}
        onClick={e => { e.stopPropagation(); openWith('reply', key) }}>{zh ? '检查回交' : 'Check reply'}</button>
    </div>, [openWith, zh])
  return <div data-testid="exchange-dag-nodes-host">
    <StageView {...stageProps} renderGeminiNodeActions={renderGeminiNodeActions} />
    <ExchangeWorkspaceDialog open={open} mode={mode} onClose={() => setOpen(false)} scope={scope} entryPoint="dag"
      lang={langNorm(lang)} taskKey={nodeTaskKey} client={client} onMemoryChange={() => {}} />
  </div>
}
