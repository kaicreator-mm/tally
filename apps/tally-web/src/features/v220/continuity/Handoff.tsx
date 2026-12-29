import {useEffect, useMemo, useRef, useState} from 'react'
import type {TaskKey} from '../../../../../../packages/tally-contracts/src/index.ts'
import type {Scope, Handoff} from '../../../../../../packages/tally-contracts/src/continuity/index.ts'
import {parseHandoff} from '../../../../../../packages/tally-contracts/src/continuity/index.ts'
import type {HandoffPackage, HandoffRenderContext, HandoffMode} from '../../../../../../packages/tally-engineering-business/src/continuity/handoff.ts'
import {
  handoffUiLang, handoffCopy, unwrapHandoffValue, copyHandoffText,
  buildHandoffContextDownload, buildHandoffJsonDownload, downloadHandoffFileInBrowser,
  createHttpHandoffPorts, handoffPromptTexts,
} from '../task-detail/handoff.ts'
import type {
  HandoffClientPorts, HandoffClientCreateInput, HandoffDownloadFile, HttpLike,
} from '../task-detail/handoff.ts'

export type HandoffProps = {
  scope: Scope
  taskKey: TaskKey
  lang?: string
  revision?: number
  mode?: HandoffMode
  handoffId?: string
  initialHandoff?: Handoff | null
  initialPackage?: Partial<HandoffPackage> | null
  ports?: HandoffClientPorts
  http?: HttpLike
  csrfToken?: string
  autoLoad?: boolean
  compact?: boolean
}

function validInitial(h?: Handoff | null): Handoff | null {
  if (!h) return null
  const r = parseHandoff(h)
  return r.ok ? r.value : null
}

function newRequestId(): string {
  const c = globalThis.crypto
  if (c && typeof c.randomUUID === 'function') return 'req-' + c.randomUUID().replace(/[^A-Za-z0-9-]/g, '')
  return 'req-' + Math.random().toString(36).slice(2) + '-' + Date.now().toString(36)
}

function cleanScopeOf(scope: Scope, taskKey: TaskKey): Scope {
  return {
    projectId: scope.projectId,
    versionId: scope.versionId,
    repoId: scope.repoId,
    ref: scope.ref,
    taskKey,
  }
}

// Handoff export card: copy execute / copy review / download context / JSON + manual fallback.
// Export NEVER means sent, accepted or executed and never dispatches an external agent.
export function ContinuityHandoff(props: HandoffProps) {
  const uiLang = handoffUiLang(props.lang)
  const t = handoffCopy[uiLang]

  const [handoff, setHandoff] = useState<Handoff | null>(() =>
    validInitial(props.initialPackage?.handoff ?? props.initialHandoff ?? null))
  const [renderContext, setRenderContext] = useState<HandoffRenderContext>(() => ({
    ...(props.initialPackage?.renderContext ?? {}),
    lang: uiLang,
  }))
  const [question,ask]=useState('')
  const [notes,append]=useState<string[]>([])
  const [busy, lock] = useState(false)
  const [status, setStatus] = useState('')
  const [previewMode, setPreviewMode] = useState<'execute' | 'review'>(props.mode === 'review' ? 'review' : 'execute')
  const [manual, setManual] = useState<{kind: 'execute' | 'review' | 'download', text: string} | null>(null)

  const manualRef = useRef<HTMLTextAreaElement | null>(null)
  const requestIdRef = useRef<string>('')
  const seqRef = useRef(0)

  const fallbackHttpPorts = useMemo(
    () => createHttpHandoffPorts({
      ...(props.http ? {http: props.http} : {}),
      ...(props.csrfToken !== undefined ? {csrfToken: props.csrfToken} : {}),
    }),
    [props.http, props.csrfToken],
  )
  const ports = props.ports ?? fallbackHttpPorts
  const portsRef = useRef<HandoffClientPorts>(ports)
  portsRef.current = ports
  const scopeRef = useRef(props.scope)
  scopeRef.current = props.scope
  const taskKeyRef = useRef(props.taskKey)
  taskKeyRef.current = props.taskKey
  const langRef = useRef(uiLang)
  langRef.current = uiLang

  useEffect(() => {
    if (manual && manualRef.current) {
      try {
        manualRef.current.focus()
        manualRef.current.select()
      } catch { /* focus is best effort */ }
    }
  }, [manual])

  const loadKey = JSON.stringify([
    props.scope.projectId, props.scope.versionId, props.scope.repoId, props.scope.ref,
    props.taskKey.phase, props.taskKey.taskId, props.handoffId ?? '',
  ])
  const autoLoad = props.autoLoad !== false

  const loadFailedText = t.loadFailed
  useEffect(() => {
    if (!autoLoad || !portsRef.current.read) return
    let alive = true
    const nonce = ++seqRef.current
    const read = portsRef.current.read
    const query = props.handoffId
      ? {handoffId: props.handoffId}
      : {scope: scopeRef.current, taskKey: taskKeyRef.current}
    void read(query).then(value => {
      if (!alive || nonce !== seqRef.current) return
      const u = unwrapHandoffValue(value)
      if (u.handoff) {
        append([]);ask('')
        setHandoff(u.handoff)
        setRenderContext(cur => ({...(u.pkg?.renderContext ?? cur), lang: langRef.current}))
      }
    }).catch(() => {
      if (alive && nonce === seqRef.current) setStatus(loadFailedText)
    })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadKey, autoLoad, loadFailedText])

  const applyIncoming = (value: unknown): boolean => {
    const u = unwrapHandoffValue(value)
    if (!u.handoff) return false
    append([]);ask('')
    setHandoff(u.handoff)
    if (u.pkg?.renderContext) setRenderContext({...u.pkg.renderContext, lang: handoffUiLang(props.lang)})
    else setRenderContext(cur => ({...cur, lang: handoffUiLang(props.lang)}))
    setManual(null)
    return true
  }

  const runGenerate = async () => {
    if (busy) return
    lock(true)
    setStatus('')
    try {
      if (handoff || !requestIdRef.current) requestIdRef.current = newRequestId()
      const input: HandoffClientCreateInput = {
        scope: cleanScopeOf(props.scope, props.taskKey),
        taskKey: props.taskKey,
        revision: Number.isSafeInteger(props.revision) && (props.revision as number) >= 0 ? (props.revision as number) : 0,
        requestId: requestIdRef.current,
        mode: props.mode === 'review' ? 'review' : 'execute',
        lang: uiLang,
      }
      const res = await ports.create(input)
      if (applyIncoming(res)) setStatus(t.generated)
      else setStatus(t.createFailed)
    } catch (e) {
      const code = e instanceof Error && e.message ? ' (' + e.message.slice(0, 64) + ')' : ''
      setStatus(t.createFailed + code)
    } finally {
      lock(false)
    }
  }

  const runLoad = async () => {
    if (busy || !ports.read) return
    lock(true)
    try {
      const value = await ports.read(props.handoffId ? {handoffId: props.handoffId} : {scope: props.scope, taskKey: props.taskKey})
      if (applyIncoming(value)) setStatus(t.loaded)
      else setStatus(t.loadFailed)
    } catch {
      setStatus(t.loadFailed)
    } finally {
      lock(false)
    }
  }

  const prompts = handoff ? handoffPromptTexts(handoff, renderContext, uiLang) : null
  const enriched=(body:string)=>[body,...notes].join('\n\n')
  const previewText = prompts ? enriched(previewMode === 'review' ? prompts.review : prompts.execute) : ''
  const en=uiLang.startsWith('en')
  async function revise(){
    if(!handoff||!props.http||busy||!question.trim())return
    lock(true);setStatus('')
    try{
      const response=await props.http.write('/handoff/revise',{handoffId:handoff.handoffId,question},props.csrfToken) as {ok:boolean,value?:{answer:string}}
      if(!response.ok||!response.value?.answer)throw Error()
      const title=en?'Clarification draft · verify before use':'澄清草稿 · 使用前请核对'
      const note=title+'\n'+JSON.stringify({question,answer:response.value.answer},null,2)
      append(prev=>[...prev,note]);ask('');setManual(null)
      setStatus(en?'Updated the prompt preview. Check before copying.':'已更新完整提示词，请核对后复制。')
    }catch{setStatus(en?'Check baseline and model connection.':'请核对最新基线和模型连接。')}
    finally{lock(false)}
  }

  const runCopy = async (kind: 'execute' | 'review') => {
    if (!handoff || !prompts) return
    setPreviewMode(kind)
    const text = enriched(kind === 'execute' ? prompts.execute : prompts.review)
    const customCopy = ports.copy
    const res = await copyHandoffText(text, customCopy ? (value => Promise.resolve(customCopy(value))) : undefined)
    if (res.ok) {
      setManual(null)
      setStatus(kind === 'execute' ? t.copiedExecute : t.copiedReview)
    } else {
      setManual({kind, text: res.text})
      setStatus(t.manualCopyHint)
    }
  }

  const runDownload = async (kind: 'context' | 'json') => {
    if (!handoff) return
    const file: HandoffDownloadFile = kind === 'context'
      ? buildHandoffContextDownload(handoff, renderContext, uiLang)
      : buildHandoffJsonDownload(handoff)
    try {
      if (ports.download) await ports.download(file)
      else downloadHandoffFileInBrowser(file)
      setManual(null)
      setStatus(kind === 'context' ? t.downloaded : t.downloadedJson)
    } catch {
      setManual({kind: 'download', text: file.content})
      setStatus(t.manualDownloadHint)
    }
  }

  const stale = handoff !== null && (
    handoff.gaps.some(g => g === 'BASELINE_STALE' || g === 'PLAN_STALE') || renderContext.baselineStatus === 'STALE'
  )
  const refsFiltered = handoff !== null && (
    handoff.gaps.some(g => g === 'REFS_FILTERED') || (renderContext.refsFiltered ?? 0) > 0
  )
  const warningDetail = renderContext.baselineWarning && renderContext.baselineWarning.trim()
    ? renderContext.baselineWarning
    : ''

  return <section
    className={props.compact ? 'continuity-handoff compact' : 'continuity-handoff'}
    aria-label={t.title}
    data-testid="continuity-handoff"
    data-handoff-id={handoff ? handoff.handoffId : ''}
  >
    <h3>{t.title}</h3>
    <p className="handoff-task-ref">
      <code>{props.taskKey.projectId}/{props.taskKey.versionId}/{props.taskKey.phase}/{props.taskKey.taskId}</code>
    </p>

    <div className="handoff-actions">
      <button type="button" disabled={busy} onClick={() => void runGenerate()}>{t.generate}</button>
      {ports.read ? <button type="button" disabled={busy} onClick={() => void runLoad()}>{t.reload}</button> : null}
    </div>

    {stale && handoff ? <p role="alert" className="handoff-baseline-warning">
      {t.staleLabel} · baseSha <code>{handoff.baseSha}</code>
      {renderContext.currentHeadSha ? <> · HEAD <code>{renderContext.currentHeadSha}</code></> : null}
      {warningDetail ? ' — ' + warningDetail : ''}
    </p> : null}

    {!handoff ? <p className="handoff-empty">{t.noHandoffYet}</p> : <>
      <p className="handoff-delivery-notice">{t.exportedNotice}</p>
      {refsFiltered ? <p className="handoff-refs-filtered">{t.refsFilteredNotice}</p> : null}

      <div className="handoff-actions">
        <button type="button" disabled={busy} onClick={() => void runCopy('execute')}>{t.copyExecute}</button>
        <button type="button" disabled={busy} onClick={() => void runCopy('review')}>{t.copyReview}</button>
        <button type="button" disabled={busy} onClick={() => void runDownload('context')}>{t.downloadContext}</button>
        <button type="button" disabled={busy} onClick={() => void runDownload('json')}>{t.downloadJson}</button>
      </div>

      {manual ? <div className="handoff-manual-copy">
        <h4>{t.manualTitle}</h4>
        <textarea
          ref={manualRef}
          aria-label={t.manualAriaLabel}
          readOnly
          rows={12}
          value={manual.text}
          onFocus={e => e.currentTarget.select()}
        />
      </div> : null}

      <pre className="handoff-preview" aria-label={t.promptPreview}>{previewText}</pre>
      {props.http&&!stale&&<form onSubmit={event=>{event.preventDefault();void revise()}}>
        <textarea value={question} rows={4} maxLength={6000} disabled={busy} onChange={e=>ask(e.target.value)}
          aria-label={en?'External questions':'外部疑问'} placeholder={en?'Paste the receiving model’s questions':'粘贴接收方返回的疑问提示词'}/>
        <button disabled={busy||!question.trim()}>{en?'Clarify and regenerate':'核对疑问并重新生成'}</button>
      </form>}
      <details className="handoff-json">
        <summary>{t.jsonLabel}</summary>
        <pre>{JSON.stringify(handoff, null, 2)}</pre>
      </details>
    </>}

    <p role="status">{status}</p>
  </section>
}

export {ContinuityHandoff as Handoff, ContinuityHandoff as HandoffPanel}
export default ContinuityHandoff
