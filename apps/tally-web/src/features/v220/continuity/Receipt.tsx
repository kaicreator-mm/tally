import {useEffect, useMemo, useRef, useState} from 'react'
import type {Scope, Anchor} from '../../../../../../packages/tally-contracts/src/continuity/index.ts'
import {IMPORT_SOURCE_KINDS} from '../../../../../../packages/tally-contracts/src/continuity/index.ts'
import type {PendingClue} from '../../../../../../packages/tally-engineering-business/src/continuity/report.ts'
import {
  createHttpReceiptPorts, unwrapReceiptPreview, previewUiLang,
} from '../../../../../../packages/tally-engineering-business/src/continuity/report.ts'
import type {HttpLike, FetchLike, ReceiptClientPorts} from '../../../../../../packages/tally-engineering-business/src/continuity/report.ts'
import {ContinuityPreview} from './Preview.tsx'
import type {PreviewConfirmPayload, PreviewTaskOption} from './Preview.tsx'

export type {PreviewConfirmPayload}

export type ReceiptProps = {
  scope: Scope
  lang?: string
  revision?: number
  anchor?: Anchor
  handoffId?: string
  repository?: string
  tasks?: readonly PreviewTaskOption[]
  initialText?: string
  initialResult?: unknown
  ports?: ReceiptClientPorts
  http?: HttpLike
  fetchLike?: FetchLike
  baseUrl?: string
  csrfToken?: string
  autoLoadClues?: boolean
  onConfirm?: (payload: PreviewConfirmPayload) => void | Promise<void>
  onPreview?: (result: unknown) => void
  compact?: boolean
}

function newRequestId(): string {
  const c = globalThis.crypto
  if (c && typeof c.randomUUID === 'function') return 'req-c05-' + c.randomUUID().replace(/[^A-Za-z0-9-]/g, '')
  return 'req-c05-' + Math.random().toString(36).slice(2) + '-' + Date.now().toString(36)
}

function extractCluesList(raw: unknown): PendingClue[] {
  if (Array.isArray(raw)) return raw as PendingClue[]
  if (raw !== null && typeof raw === 'object') {
    const o = raw as Record<string, unknown>
    if (Array.isArray(o.clues)) return o.clues as PendingClue[]
    if (o.value && typeof o.value === 'object' && Array.isArray((o.value as Record<string, unknown>).clues)) {
      return (o.value as Record<string, unknown>).clues as PendingClue[]
    }
  }
  return []
}

export function ContinuityReceipt(props: ReceiptProps) {
  const uiLang = previewUiLang(props.lang)
  const en = uiLang === 'en'
  const copy = {
    title: en ? 'External return & unified preview' : '外部回交与统一预览',
    inputLabel: en ? 'Return links / report / JSON receipt' : '回交内容',
    inputPlaceholder: en
      ? 'Paste branch / Commit / PR / Issue / comment URL, natural-language report, or JSON Receipt...'
      : '粘贴分支、Commit、PR、Issue、评论 URL、自然语言报告或 JSON 回执…',
    handoffLabel: en ? 'Handoff ID (optional)' : '交接 ID（可选）',
    localLegend: en ? 'Local changes' : '本地变更',
    localAlias: en ? 'Workspace alias' : '工作区别名',
    localDirty: en ? 'Dirty (uncommitted)' : '未提交（dirty）',
    localPaths: en ? 'Changed paths (comma/newline separated)' : '变更路径（逗号或换行分隔）',
    submit: en ? 'Preview return' : '送入统一预览',
    pendingClues: en ? 'Pending clues' : '待核实线索',
    savedClues: en ? 'Saved pending clues (persisted)' : '已保存待核实线索（重启/刷新可查）',
    errorPrefix: en ? 'Refused or failed' : '已拒绝或失败',
    emptyFormError: en ? 'Provide return content, link or local change first.' : '请先填写回交内容、链接或本地变更',
  }

  const [text, setText] = useState(props.initialText ?? '')
  const [hid, setHid] = useState(props.handoffId ?? '')
  const [localAlias, setLocalAlias] = useState('')
  const [localDirty, setLocalDirty] = useState(false)
  const [localPaths, setLocalPaths] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<unknown>(props.initialResult ?? null)
  const [savedClues, setSavedClues] = useState<PendingClue[]>([])
  const [cluesLoaded, setCluesLoaded] = useState(false)

  const fallbackPorts = useMemo(
    () => createHttpReceiptPorts({
      ...(props.http ? {http: props.http} : {}),
      ...(props.fetchLike ? {fetchLike: props.fetchLike} : {}),
      ...(props.baseUrl ? {baseUrl: props.baseUrl} : {}),
      ...(props.csrfToken !== undefined ? {csrfToken: props.csrfToken} : {}),
    }),
    [props.http, props.fetchLike, props.baseUrl, props.csrfToken],
  )
  const ports = props.ports ?? fallbackPorts

  const cluesQuery = useMemo(() => ({
    projectId: props.scope.projectId,
    versionId: props.scope.versionId,
    ...(props.scope.repoId ? {repoId: props.scope.repoId} : {}),
  }), [props.scope.projectId, props.scope.versionId, props.scope.repoId])

  const loadSavedClues = async () => {
    if (!ports.listClues) {
      setCluesLoaded(true)
      return
    }
    try {
      const raw = await ports.listClues(cluesQuery)
      setSavedClues(extractCluesList(raw))
      setCluesLoaded(true)
    } catch {
      setCluesLoaded(true)
    }
  }

  const autoLoad = props.autoLoadClues !== false
  useEffect(() => {
    if (!autoLoad) return
    let alive = true
    if (!ports.listClues) {
      setCluesLoaded(true)
      return
    }
    void Promise.resolve(ports.listClues(cluesQuery)).then(raw => {
      if (!alive) return
      setSavedClues(extractCluesList(raw))
      setCluesLoaded(true)
    }).catch(() => {
      if (alive) setCluesLoaded(true)
    })
    return () => { alive = false }
  }, [autoLoad, ports, JSON.stringify(cluesQuery)])

  // Keep requestId stable for identical resubmission (idempotency); new payload gets fresh requestId.
  const reqRef = useRef<{payloadKey: string, requestId: string} | null>(null)

  const buildInput = (requestId: string): Record<string, unknown> => {
    const scopeBody: Record<string, unknown> = {
      projectId: props.scope.projectId,
      versionId: props.scope.versionId,
      repoId: props.scope.repoId,
      ref: props.scope.ref,
    }
    const revision = Number.isSafeInteger(props.revision) ? (props.revision as number) : (props.anchor?.revision ?? 0)
    const out: Record<string, unknown> = {
      scope: scopeBody,
      revision,
      requestId,
    }
    if (hid.trim()) out.handoffId = hid.trim()
    if (props.repository) out.repository = props.repository
    if (props.anchor) out.anchor = props.anchor

    if (localAlias.trim()) {
      const paths = localPaths.split(/[\n,]+/).map(s => s.trim()).filter(Boolean)
      const localObj: Record<string, unknown> = {alias: localAlias.trim(), dirty: localDirty}
      if (paths.length > 0) localObj.changedPaths = paths
      out.local = localObj
    }

    const trimmed = text.trim()
    if (trimmed) {
      if (trimmed.startsWith('{')) {
        try {
          const parsed: unknown = JSON.parse(trimmed)
          if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
            const po = parsed as Record<string, unknown>
            if (typeof po.kind === 'string' && (IMPORT_SOURCE_KINDS as readonly string[]).includes(po.kind)) {
              out.source = po
            } else {
              out.receipt = po
            }
          } else out.text = trimmed
        } catch {
          // Broken JSON is treated as plain report text data, never executed.
          out.text = trimmed
        }
      } else if (/^https?:\/\/\S+$/i.test(trimmed)) {
        out.source = trimmed
      } else {
        out.text = trimmed
      }
    }
    return out
  }

  const runSubmit = async () => {
    if (busy) return
    const trimmed = text.trim()
    if (!trimmed && !localAlias.trim()) {
      setError(copy.emptyFormError)
      return
    }
    setError(null)
    setBusy(true)
    try {
      // Compute payload key without requestId to decide requestId reuse.
      const keyObj = buildInput('')
      const payloadKey = JSON.stringify(keyObj)
      let requestId: string
      if (reqRef.current && reqRef.current.payloadKey === payloadKey) {
        requestId = reqRef.current.requestId
      } else {
        requestId = newRequestId()
        reqRef.current = {payloadKey, requestId}
      }
      const input = buildInput(requestId)
      const raw = await ports.submit(input)
      setResult(raw)
      props.onPreview?.(raw)
      void loadSavedClues()
    } catch (e) {
      const code = e instanceof Error && e.message ? e.message : String(e)
      setError(code.slice(0, 160))
    } finally {
      setBusy(false)
    }
  }

  const pvUnwrapped = unwrapReceiptPreview(result)

  const listStyle = {margin: '4px 0', paddingLeft: '18px', fontSize: '12px'}
  const inputStyle = {width: '100%', maxWidth: '100%', boxSizing: 'border-box' as const}

  return <section
    className={props.compact ? 'continuity-receipt compact' : 'continuity-receipt'}
    aria-label={copy.title}
    data-testid="continuity-receipt"
    style={{maxWidth: '100%', boxSizing: 'border-box', overflowWrap: 'anywhere'}}
  >
    <h3>{copy.title}</h3>

    <div style={{marginBottom: '8px'}}>
      <label htmlFor="c05-return-text">{copy.inputLabel}</label>
      <textarea
        id="c05-return-text"
        name="returnText"
        data-testid="receipt-text"
        rows={7}
        value={text}
        onChange={e => setText(e.target.value)}
        placeholder={copy.inputPlaceholder}
        style={inputStyle}
      />
    </div>

    <div style={{marginBottom: '8px'}}>
      <label htmlFor="c05-handoff-id">{copy.handoffLabel}</label>
      <input
        id="c05-handoff-id"
        data-testid="handoff-id"
        value={hid}
        onChange={e => setHid(e.target.value)}
        placeholder={en ? 'ho-...' : '可选交接 handoffId'}
        style={inputStyle}
      />
    </div>

    <fieldset style={{marginBottom: '8px', minWidth: 0, boxSizing: 'border-box'}}>
      <legend>{copy.localLegend}</legend>
      <div style={{marginBottom: '4px'}}>
        <label>{copy.localAlias}
          <input
            data-testid="local-alias"
            value={localAlias}
            onChange={e => setLocalAlias(e.target.value)}
            placeholder="ws-local"
            style={inputStyle}
          />
        </label>
      </div>
      <label style={{display: 'block', marginBottom: '4px'}}>
        <input
          type="checkbox"
          data-testid="local-dirty"
          checked={localDirty}
          onChange={e => setLocalDirty(e.target.checked)}
        />{copy.localDirty}
      </label>
      <label>
        {copy.localPaths}
        <input
          data-testid="local-paths"
          value={localPaths}
          onChange={e => setLocalPaths(e.target.value)}
          placeholder="src/example.ts"
          style={inputStyle}
        />
      </label>
    </fieldset>

    <div style={{marginBottom: '8px'}}>
      <button type="button" data-testid="receipt-submit" disabled={busy} onClick={() => void runSubmit()}>{copy.submit}</button>
    </div>

    {error ? <div role="alert" data-testid="receipt-error" style={{color: '#b00020', marginBottom: '8px'}}>
      {copy.errorPrefix}：{error}
    </div> : null}

    <section className="receipt-pending-clues" data-testid="pending-clue-list" aria-label={copy.pendingClues}>
      <h4>{copy.pendingClues} ({pvUnwrapped.pendingClues.length})</h4>
      <ul style={listStyle}>
        {pvUnwrapped.pendingClues.map((c, idx) => <li key={c.clueId || idx} data-clue-id={c.clueId}>
          <code>{c.status}</code> {Array.isArray(c.reasonCodes) ? c.reasonCodes.join(', ') : ''} — <span>{c.excerpt || c.title}</span>
        </li>)}
      </ul>
    </section>

    <section className="receipt-saved-clues" data-testid="saved-clues" data-loaded={cluesLoaded ? 'true' : 'false'} data-clue-count={savedClues.length} aria-label={copy.savedClues}>
      <h4>{copy.savedClues} ({savedClues.length})</h4>
      <ul style={listStyle}>
        {savedClues.map((c, idx) => <li key={c.clueId || idx} data-clue-id={c.clueId}>
          <code>{c.status}</code> — <span>{c.excerpt || c.title}</span>
        </li>)}
      </ul>
    </section>

    <ContinuityPreview
      value={result}
      lang={uiLang}
      {...(props.tasks ? {tasks: props.tasks} : {})}
      {...(props.onConfirm ? {onConfirm: props.onConfirm} : {})}
    />
  </section>
}

export {ContinuityReceipt as Receipt}
export {createHttpReceiptPorts}
export default ContinuityReceipt
