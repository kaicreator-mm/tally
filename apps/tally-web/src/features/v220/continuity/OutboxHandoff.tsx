import {useRef, useState} from 'react'
import type {Lang} from '../../../i18n/v220/W02/index.ts'
import {
  formatOutboxSummary, normalizeOutboxView, copyLaunchTextWithFallback,
  createOutboxClient, OUTBOX_STATE_LABELS,
} from './outbox.ts'
import type {OutboxBrowserClient} from './outbox.ts'

// R8.2 T05 Gemini Web outbox send + manual fallback panel. T06 shell composition is out of scope.

export type OutboxHandoffProps = {
  lang: Lang
  initialPreview?: unknown
  initialStatus?: unknown
  ports?: Partial<OutboxBrowserClient>
  scope?: {projectId: string, versionId: string, repoId?: string, ref?: string}
  mappingId?: string
  onSent?: (view: Record<string, unknown>) => void
}

function defaultClient(): OutboxBrowserClient {
  const c = createOutboxClient()
  const clipboardWrite = typeof navigator !== 'undefined' && navigator.clipboard
    ? (text: string) => navigator.clipboard.writeText(text) : undefined
  return {...c, ...(clipboardWrite ? {clipboardWrite} : {})}
}

type ScopeInput = {projectId?: string, versionId?: string, repoId?: string, ref?: string}

export function OutboxHandoff({lang, initialPreview, initialStatus, ports, scope, mappingId, onSent}: OutboxHandoffProps) {
  const zh = lang !== 'en'
  const fallback = useRef<OutboxBrowserClient | null>(null)
  if (!fallback.current) fallback.current = defaultClient()
  const client: OutboxBrowserClient = {
    ...fallback.current,
    ...(ports ?? {}),
  }

  const first = initialStatus !== undefined ? initialStatus : initialPreview
  const [view, setView] = useState<Record<string, unknown>>(() => first !== undefined ? normalizeOutboxView(first) : {})
  const [busy, setBusy] = useState(false)
  const [statusMsg, setStatusMsg] = useState('')
  const [problem, setProblem] = useState('')
  const [manualCopy, setManualCopy] = useState(false)
  const [replyStaging, setReplyStaging] = useState('')
  const [replyInfo, setReplyInfo] = useState('')

  const summary = formatOutboxSummary(view, lang)
  const state = String(view.state ?? view.status ?? 'DRAFT')
  const stateLabel = OUTBOX_STATE_LABELS[state] ? (zh ? OUTBOX_STATE_LABELS[state]![0] : OUTBOX_STATE_LABELS[state]![1]) : state
  const launchText = String(view.launchText ?? '')
  const canSend = Boolean(view.exportId || view.operationId) && Boolean(view.approvedDigest) && state !== 'CANCELLED'
  const isUnknown = state === 'UNKNOWN_REMOTE'

  async function runCopy() {
    if (!launchText || busy) return
    const writer = client.clipboardWrite
    const res = await copyLaunchTextWithFallback(launchText, writer)
    if (res.ok) {
      setManualCopy(false); setProblem('')
      setStatusMsg(zh ? '启动词已复制到剪贴板。' : 'Launch text copied to clipboard.')
    } else {
      setManualCopy(true)
      setStatusMsg(res.message)
    }
  }

  async function runDownload() {
    if (!client.download || busy) return
    setBusy(true); setProblem('')
    try {
      const sc: ScopeInput = scope ?? {}
      const bundle = await client.download({
        ...sc,
        operationId: view.operationId ?? undefined,
        exportId: view.exportId ?? undefined,
      })
      if (client.saveDownload) await client.saveDownload(bundle)
      else setStatusMsg(zh ? '下载包已生成（包含全部文本文件与 zipBase64），请保存后附加到 Gemini。' : 'Download bundle generated; save and attach to Gemini.')
    } catch {
      setProblem(zh ? '下载包读取失败，请检查会话或稍后重试。' : 'Could not fetch download bundle; check session or retry.')
    } finally { setBusy(false) }
  }

  async function runSend() {
    if (!canSend || busy || !client.send) return
    setBusy(true); setProblem(''); setStatusMsg(zh ? '正在单向上传并回读校验…' : 'Uploading and verifying readback…')
    try {
      const sc: ScopeInput = scope ?? {}
      const res = await client.send({
        projectId: sc.projectId ?? viewScopeField(view, 'projectId'),
        versionId: sc.versionId ?? viewScopeField(view, 'versionId'),
        exportId: String(view.exportId ?? view.operationId ?? ''),
        approvedDigest: String(view.approvedDigest ?? ''),
        ...(mappingId !== undefined ? {mappingId} : {}),
      })
      const norm = normalizeOutboxView(res)
      setView(norm)
      const ok = norm.ok === true
      setStatusMsg(ok
        ? (zh ? '包已完成 READY 回读校验；请复制启动词或下载包交给 Gemini（READY 不代表对方已读）。' : 'Package READY verified on readback; copy launch text or attach package to Gemini.')
        : (zh ? `上传后状态：${formatOutboxSummary(norm, lang).status}。` : `State after send: ${String(norm.state ?? '')}.`))
      onSent?.(norm)
    } catch (e) {
      const code = e && typeof e === 'object' && typeof (e as {code?: unknown}).code === 'string' ? String((e as {code: string}).code) : ''
      setStatusMsg('')
      setProblem(zh ? `发送前校验未通过（${code || '请求被拒绝'}），未执行未确认的上传。请核对漂移、映射或敏感字段后重试。` : `Pre-send check refused (${code || 'rejected'}); no unconfirmed upload ran.`)
    } finally { setBusy(false) }
  }

  async function runRecover(action: 'retry' | 'cancel') {
    if (busy || !client.recover) return
    setBusy(true); setProblem('')
    try {
      const sc: ScopeInput = scope ?? {}
      const res = await client.recover({
        projectId: sc.projectId ?? viewScopeField(view, 'projectId'),
        versionId: sc.versionId ?? viewScopeField(view, 'versionId'),
        operationId: String(view.operationId ?? ''),
        action,
      })
      setView(normalizeOutboxView(res))
      setStatusMsg(action === 'cancel'
        ? (zh ? '已取消后续动作；远端已写入文件不做删除。' : 'Cancelled subsequent steps; remote files are not deleted.')
        : (zh ? '已先只读查证远端，再按查证结果处理。' : 'Inspected remote read-only first, then resumed.'))
    } catch {
      setProblem(zh ? '恢复操作未通过，请查询 status 后再试。' : 'Recover refused; check status and retry.')
    } finally { setBusy(false) }
  }

  async function runAssociateReply() {
    if (busy || !client.associateReply || !replyStaging.trim()) return
    setBusy(true); setProblem(''); setReplyInfo('')
    try {
      const sc: ScopeInput = scope ?? {}
      const requestId = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : 'link-' + Date.now()
      const res = await client.associateReply({
        projectId: sc.projectId ?? viewScopeField(view, 'projectId'),
        versionId: sc.versionId ?? viewScopeField(view, 'versionId'),
        requestId, stagingId: replyStaging.trim(),
        ...(view.operationId !== undefined ? {operationId: String(view.operationId)} : {}),
      })
      if (res.linked === false) setReplyInfo(zh ? '未自动匹配到唯一交接：请核对 replyTo 或选择对应发件后再关联。' : 'No unique handoff matched; verify replyTo or select manually.')
      else setReplyInfo(zh ? `已关联第 ${String(res.round ?? '')} 轮回交（未核实材料，未自动写入 Snapshot）。` : `Linked reply round ${String(res.round ?? '')} (unverified).`)
    } catch {
      setReplyInfo(zh ? '回交关联未通过（可能摘要冲突、跨项目或缺 ID）。' : 'Reply association refused (conflict, scope or missing ID).')
    } finally { setBusy(false) }
  }

  return <section aria-label={zh ? 'Gemini 发件与回交关联' : 'Gemini outbox and reply link'}>
    <h3>{zh ? 'Gemini 发件与回交关联' : 'Gemini outbox and reply association'}</h3>
    <p>{summary.notice}</p>
    <dl>
      <dt>{zh ? '目标' : 'Goal'}</dt><dd>{summary.goal}</dd>
      <dt>{zh ? '体积' : 'Size'}</dt><dd>{summary.size}</dd>
      <dt>{zh ? '敏感字段检查' : 'Sensitive field check'}</dt><dd>{summary.sensitive}</dd>
      <dt>{zh ? '回交目录' : 'Reply directory'}</dt><dd>{summary.replyPath}</dd>
      <dt>{zh ? '当前状态' : 'Status'}</dt><dd>{stateLabel}</dd>
    </dl>

    <label>{zh ? '启动词（可复制）' : 'Launch text'}
      <textarea name="launchText" readOnly rows={5} value={launchText} onChange={() => {}} />
    </label>
    <div>
      <button type="button" name="copyLaunch" disabled={!launchText || busy} onClick={() => { void runCopy() }}>{zh ? '复制启动词' : 'Copy launch text'}</button>
      <button type="button" name="downloadPackage" disabled={busy} onClick={() => { void runDownload() }}>{zh ? '下载交接包' : 'Download package'}</button>
    </div>
    {manualCopy ? <p>{zh ? '剪贴板不可用：请直接在上方文本框手动复制，或下载交接包。' : 'Clipboard unavailable: copy manually from the text box above or download the package.'}</p> : null}

    {isUnknown ? <p role="status">{zh ? '远端结果未知：必须先只读查证远端再决定补缺或重试，切勿盲目重复上传。' : 'Remote state unknown: inspect remote read-only before any retry.'}</p> : null}
    <div>
      <button type="button" name="confirmSend" disabled={!canSend || busy} onClick={() => { void runSend() }}>{zh ? '确认并上传' : 'Confirm and upload'}</button>
      {isUnknown ? <button type="button" name="recoverInspect" disabled={busy} onClick={() => { void runRecover('retry') }}>{zh ? '先查证远端再重试' : 'Inspect remote then retry'}</button> : null}
      {state !== 'CANCELLED' ? <button type="button" name="cancelOperation" disabled={busy} onClick={() => { void runRecover('cancel') }}>{zh ? '取消后续动作' : 'Cancel subsequent steps'}</button> : null}
    </div>

    <section aria-label={zh ? '回交关联' : 'Reply association'}>
      <h4>{zh ? '收到回交关联' : 'Associate reply'}</h4>
      <label>{zh ? '暂存 ID（本地已下载散件/包）' : 'Staged ID'}
        <input name="replyStagingId" value={replyStaging} onChange={e => setReplyStaging(e.target.value)} />
      </label>
      <button type="button" name="linkReply" disabled={busy || !replyStaging.trim()} onClick={() => { void runAssociateReply() }}>{zh ? '关联到此交接' : 'Link to this handoff'}</button>
      {replyInfo ? <p>{replyInfo}</p> : null}
    </section>

    <p role="status">{statusMsg}</p>
    {problem ? <p role="alert">{problem}</p> : null}
  </section>
}

function viewScopeField(view: Record<string, unknown>, key: string): string {
  const s = view.scope
  if (s && typeof s === 'object' && typeof (s as Record<string, unknown>)[key] === 'string') return String((s as Record<string, unknown>)[key])
  return ''
}

export default OutboxHandoff
