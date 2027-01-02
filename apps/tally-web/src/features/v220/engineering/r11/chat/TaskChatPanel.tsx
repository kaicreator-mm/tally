import {useRef,useState,useEffect} from 'react'
import {
  PROPOSAL_TEMPLATES,inspectR14Capability,createChatState,
  submitChatInput,fillProposalFields,confirmProposal,createManualProposal,
  archiveDailySummary,withdrawSummary,continueCrossDay,listDailySummaries,checkScopeAuth,
} from '../../../../../../../../packages/tally-engineering-business/src/r11/index.ts'
import type {
  AuthContext,ChatState,DailySummary,R14Bindings,TaskPort,TemplateId,VisibleTask,
} from '../../../../../../../../packages/tally-engineering-business/src/r11/index.ts'
import {
  capabilityBanner,authBanner,proposalCardViews,manualEntryFields,dailySummaryViews,
  mergeProposalOutcome,mergeAppendOutcome,mergeSummaryOutcome,
} from './view.ts'
import type {Lang} from './view.ts'

export type TaskChatPanelProps = {
  initialState?: ChatState,
  projectId?: string,
  versionId?: string,
  timeZone?: string,
  auth: AuthContext,
  r14?: R14Bindings|null,
  visibleTasks?: VisibleTask[],
  // Real TaskPort interface implementation is required. UI never synthesizes TASK_CREATED / opens tasks without calling it.
  taskPort: TaskPort,
  now?: number,
  lang?: Lang,
  onStateChange?: (next: ChatState) => void,
  onOpenTask?: (taskId: string) => void,
}

function authKeyOf(a: AuthContext): string {
  return `${a.userId}|${a.grantId}|${a.epoch}|${a.versionId}|${a.revoked ? 'revoked' : 'ok'}`
}

// R11-F01 Task Chat panel (mounted in project conversation / workspace surfaces).
// Concurrency model:
// - Every state mutation commits via functional setState(prev => merge(prev)) using pure idempotent merges,
//   never replacing the whole tree from a pre-await snapshot.
// - confirmCard rebases each confirm result by proposalId onto latest stateRef.current / latest React state,
//   so two concurrent confirms resolving out of order BOTH stay consumed with BOTH receipts retained and
//   per-proposal create called exactly once. Same-proposal in-flight calls share the same in-flight Promise.
export function TaskChatPanel(props: TaskChatPanelProps) {
  const lang: Lang = props.lang ?? 'zh'
  const en = lang === 'en'
  const t = (zh: string, english: string) => en ? english : zh
  const projectId = props.projectId ?? 'default-project'
  const versionId = props.versionId ?? 'v1'

  const [state, setState] = useState<ChatState>(() => props.initialState ?? createChatState({
    projectId,versionId,timeZone: props.timeZone ?? 'UTC',
  }))
  const stateRef = useRef(state)
  stateRef.current = state
  const authRef = useRef(props.auth)
  authRef.current = props.auth

  // Never freeze the clock at mount: handlers read propsNowRef.current ?? Date.now() at execution instant,
  // and the view uses a ticking clock when props.now is omitted so expiry status refreshes over time.
  const propsNowRef = useRef(props.now)
  propsNowRef.current = props.now
  const [tickNow, setTickNow] = useState<number>(() => Date.now())
  const now = props.now ?? tickNow

  const [draftText, setDraftText] = useState('')
  const [fieldDrafts, setFieldDrafts] = useState<Record<string,Record<string,string>>>({})
  const [manualTemplate, setManualTemplate] = useState<TemplateId>('train')
  const [manualDraft, setManualDraft] = useState<Record<string,string>>({})
  const [notice, setNotice] = useState('')
  const [noticeCode, setNoticeCode] = useState('')
  const [failed, setFailed] = useState(false)
  const [busyIds, setBusyIds] = useState<Record<string,boolean>>({})
  const busyRef = useRef<Record<string,boolean>>({})
  const inflightRef = useRef<Map<string,Promise<void>>>(new Map())
  const [crossDaySummaries, setCrossDaySummaries] = useState<DailySummary[]>([])
  const [crossDayNotice, setCrossDayNotice] = useState('')

  // Deliver committed React state to observers (never a pre-merge stale outcome object).
  useEffect(() => {
    props.onStateChange?.(state)
  }, [state, props.onStateChange])

  useEffect(() => {
    if (props.now !== undefined) return
    const update = () => setTickNow(Date.now())
    update()
    const id = setInterval(update, 50)
    return () => clearInterval(id)
  }, [props.now])

  const authKey = authKeyOf(props.auth)
  useEffect(() => {
    setCrossDaySummaries([])
    setCrossDayNotice('')
    setNotice('')
    setNoticeCode('')
    setFailed(false)
    if (props.auth.revoked) {
      setFieldDrafts({})
    }
  }, [authKey, props.auth.revoked])

  const commitMerged = (producer: (latest: ChatState) => ChatState) => {
    setState(prev => {
      const next = producer(prev)
      stateRef.current = next
      return next
    })
    if (propsNowRef.current === undefined) setTickNow(Date.now())
  }

  function checkHandlerAuth(ts: number): {ok:boolean,code?:string} {
    const c = checkScopeAuth(authRef.current,stateRef.current.projectId,stateRef.current.versionId,ts)
    return c.ok ? {ok:true} : {ok:false,code:c.code}
  }

  function setBusyFlag(key: string, value: boolean) {
    if (value) busyRef.current[key] = true
    else delete busyRef.current[key]
    setBusyIds({...busyRef.current})
  }

  const capability = inspectR14Capability(props.r14)
  const banner = capabilityBanner(capability,lang)
  const scopeAuthView = checkScopeAuth(props.auth,state.projectId,state.versionId,now)
  const authBlocked = !scopeAuthView.ok
  const aBanner = authBanner(props.auth,lang,now)
  const authBlockedText = aBanner.revoked
    ? aBanner.text
    : `授权已撤销、已过期或已失效（${!scopeAuthView.ok ? scopeAuthView.code : 'AUTH_DENIED'}）：所有写操作与记忆检索均已停用。`
  const cards = proposalCardViews(state,{auth: props.auth,now},lang)
  const manualFields = manualEntryFields(manualTemplate,manualDraft,lang)
  const todayList = listDailySummaries(state,{now,auth: props.auth,r14: props.r14})
  const mergedSummaries: DailySummary[] = []
  const seenSum = new Set<string>()
  for (const s of [...(todayList.ok ? todayList.summaries : []),...crossDaySummaries]) {
    const notExpired = s.expiresAt === undefined || (Number.isSafeInteger(s.expiresAt) && now < s.expiresAt)
    if (!seenSum.has(s.summaryId) && s.status === 'active' && notExpired) {
      seenSum.add(s.summaryId); mergedSummaries.push(s)
    }
  }
  const summaryRows = dailySummaryViews({summaries: mergedSummaries,auth: props.auth,now},lang)

  function report(ok: boolean, code: string, customText?: string) {
    setFailed(!ok)
    setNoticeCode(code)
    setNotice(customText ?? (ok
      ? t(`已完成操作（${code}）。确认通过配置的 TaskPort 打开任务，绝不直接发起训练。`,`Action completed (${code}). Confirmation opened a Task through the configured TaskPort and never starts training.`)
      : t(`操作未完成（${code}）。提议未被消费，未派发，未启动训练。`,`Action not completed (${code}). Proposal was not consumed; nothing dispatched and no training started.`)))
  }

  function sendChat() {
    const ts = propsNowRef.current ?? Date.now()
    const authChk = checkHandlerAuth(ts)
    if (!authChk.ok) { report(false,authChk.code ?? 'AUTH_REVOKED'); return }
    if (!draftText.trim()) return
    const base = stateRef.current
    const auditFrom = base.audit.length
    const msgId = 'ui-' + ts.toString(36) + '-' + draftText.length.toString(36) + '-' + Math.abs(hashText(draftText)).toString(36)
    const res = submitChatInput(base,{
      messageId: msgId,
      text: draftText.trim(),now:ts,auth: authRef.current,r14: props.r14,visibleTasks: props.visibleTasks,
    })
    if (res.ok) {
      if (res.code === 'ALREADY_RECORDED') {
        // Idempotent replay: never claim new cards were generated.
        report(true,'ALREADY_RECORDED',t('相同消息已提交，幂等去重（未新增待确认卡，也不重复执行）。','Same message already submitted (idempotent dedupe: no new cards added).'))
        return
      }
      commitMerged(latest => mergeAppendOutcome(latest,res.state,auditFrom))
      setDraftText('')
      report(true,res.r14Connected ? 'CARDS_PROPOSED_R14' : 'CARDS_PROPOSED_PARTIAL_NO_R14',
        res.r14Connected
          ? t(`已生成 ${res.cards.length} 张独立待确认卡（R14_1），请逐张核对确认。`,`Generated ${res.cards.length} independent pending cards (R14_1); review and confirm each one.`)
          : t(`未接上已核验 R14（PARTIAL_NO_R14，部分完成）：已生成 ${res.cards.length} 张待确认卡（手动回退）。`,`Verified R14 is not connected (PARTIAL_NO_R14, partial completion): generated ${res.cards.length} pending cards via manual fallback.`))
    } else report(false,res.code)
  }

  function cardDraft(proposalId: string, templateId: TemplateId): Record<string,string> {
    const saved = fieldDrafts[proposalId]
    const out: Record<string,string> = {}
    const real = stateRef.current.proposals.find(p => p.proposalId === proposalId)
    for (const f of PROPOSAL_TEMPLATES[templateId].fields) {
      const fallback = real && real.values[f.name] !== undefined ? String(real.values[f.name]) : ''
      out[f.name] = saved && saved[f.name] !== undefined ? saved[f.name] : fallback
    }
    return out
  }

  function applyFields(proposalId: string, templateId: TemplateId) {
    const bKey = 'fill:'+proposalId
    if (busyRef.current[bKey]) return
    const ts = propsNowRef.current ?? Date.now()
    const authChk = checkHandlerAuth(ts)
    if (!authChk.ok) { report(false,authChk.code ?? 'AUTH_REVOKED'); return }
    setBusyFlag(bKey,true)
    try {
      const base = stateRef.current
      const auditFrom = base.audit.length
      const draft = cardDraft(proposalId,templateId)
      const patch: Record<string,unknown> = {}
      for (const f of PROPOSAL_TEMPLATES[templateId].fields) {
        const raw = draft[f.name]
        if (raw === undefined || raw === '') continue
        patch[f.name] = f.schema.type === 'integer' ? Number(raw) : raw
      }
      const res = fillProposalFields(base,{
        proposalId,patch,now:ts,auth: authRef.current,r14: props.r14,
      })
      if (res.ok) {
        commitMerged(latest => mergeProposalOutcome(latest,res.state,proposalId,auditFrom))
        setFieldDrafts(prev => {const next = {...prev};delete next[proposalId];return next})
        report(true,res.missingFields.length ? 'FIELDS_MISSING' : 'FIELDS_READY',
          res.missingFields.length
            ? t('字段已保存，仍缺：','Fields saved; still missing: ')+res.missingFields.join(', ')
            : t('字段已补全，可以确认。','Fields completed; ready to confirm.'))
      } else report(false,res.code)
    } finally {
      setBusyFlag(bKey,false)
    }
  }

  function confirmCard(proposalId: string): Promise<void> {
    const inflight = inflightRef.current.get(proposalId)
    if (inflight) return inflight // share in-flight Promise for same proposal: port called at most once

    const run = (async () => {
      const bKey = 'confirm:'+proposalId
      const ts = propsNowRef.current ?? Date.now()
      const authChk = checkHandlerAuth(ts)
      if (!authChk.ok) { report(false,authChk.code ?? 'AUTH_REVOKED'); return }
      if (!props.taskPort) { report(false,'TASK_PORT_REQUIRED'); return }
      setBusyFlag(bKey,true)
      const authKeyAtStart = authKeyOf(authRef.current)
      try {
        const base = stateRef.current
        const auditFrom = base.audit.length
        const res = await confirmProposal(base,{
          proposalId,now:ts,auth: authRef.current,r14: props.r14,
          visibleTasks: props.visibleTasks,taskPort: props.taskPort,
        })
        // Rebase onto latest stateRef.current / functional setState by proposalId.
        // If auth/grant was revoked or rotated while awaiting, never overwrite newer authorization state.
        if (authRef.current.revoked || authKeyOf(authRef.current) !== authKeyAtStart) {
          report(false,'AUTH_GRANT_CHANGED',t('操作完成前授权已变化，已忽略过期结果。','Authorization changed before operation settled; stale result ignored.'))
          return
        }
        commitMerged(latest => mergeProposalOutcome(latest,res.state,proposalId,auditFrom))
        if (res.ok && res.taskId && !authRef.current.revoked) {
          report(true,res.duplicate ? 'ALREADY_OPENED' : 'TASK_OPENED_OK',
            res.duplicate
              ? t('已幂等打开原 Task（未重复创建）。','Idempotently opened original Task (not duplicated).')
              : t(`已通过 TaskPort 打开 Task：${res.taskId}（未启动训练）`,`Opened Task via TaskPort: ${res.taskId} (training not started)`))
          props.onOpenTask?.(res.taskId)
        } else if (!res.ok) {
          report(false,res.code)
        }
      } catch {
        report(false,'TASK_PORT_FAILED')
      } finally {
        setBusyFlag(bKey,false)
      }
    })()

    inflightRef.current.set(proposalId,run)
    try {
      return run.finally(() => {
        if (inflightRef.current.get(proposalId) === run) inflightRef.current.delete(proposalId)
      })
    } catch (e) {
      inflightRef.current.delete(proposalId)
      throw e
    }
  }

  function submitManual(e: {preventDefault:()=>void}) {
    e.preventDefault()
    const ts = propsNowRef.current ?? Date.now()
    const authChk = checkHandlerAuth(ts)
    if (!authChk.ok) { report(false,authChk.code ?? 'AUTH_REVOKED'); return }
    const base = stateRef.current
    const auditFrom = base.audit.length
    const fields: Record<string,unknown> = {}
    for (const f of manualFields) {
      const raw = manualDraft[f.name]
      if (raw === undefined || raw === '') continue
      fields[f.name] = f.type === 'integer' ? Number(raw) : raw
    }
    const res = createManualProposal(base,{
      entryId: 'manual-form-' + ts.toString(36) + '-' + Math.abs(hashText(JSON.stringify(fields))).toString(36),
      templateId: manualTemplate,fields,now:ts,auth: authRef.current,r14: props.r14,
    })
    if (res.ok) {
      commitMerged(latest => mergeAppendOutcome(latest,res.state,auditFrom))
      setManualDraft({})
      report(true,'MANUAL_PROPOSAL_CREATED',t('已创建手动待确认提议，仍需确认才通过 TaskPort 打开 Task','Manual pending proposal created; still requires confirmation through TaskPort'))
    } else report(false,res.code)
  }

  function archiveToday() {
    const ts = propsNowRef.current ?? Date.now()
    const authChk = checkHandlerAuth(ts)
    if (!authChk.ok) { report(false,authChk.code ?? 'AUTH_REVOKED'); return }
    const base = stateRef.current
    const auditFrom = base.audit.length
    const res = archiveDailySummary(base,{now:ts,auth:authRef.current,r14:props.r14})
    if (res.ok) { commitMerged(latest => mergeSummaryOutcome(latest,res.state,auditFrom)); report(true,'SUMMARY_ARCHIVED') }
    else report(false,res.code)
  }

  function loadCrossDay() {
    const ts = propsNowRef.current ?? Date.now()
    const authChk = checkHandlerAuth(ts)
    if (!authChk.ok) { report(false,authChk.code ?? 'AUTH_REVOKED'); return }
    const res = continueCrossDay(stateRef.current,{now:ts,auth:authRef.current,r14:props.r14})
    if (res.ok) {
      setCrossDaySummaries(res.summaries)
      setCrossDayNotice(t(`跨日线索 ${res.summaries.length} 条（已重新核对授权）`,`Cross-day clues: ${res.summaries.length} (authorization re-checked)`))
    } else {
      setCrossDaySummaries([])
      setCrossDayNotice('')
      report(false,res.code)
    }
  }

  function withdraw(summaryId: string) {
    const ts = propsNowRef.current ?? Date.now()
    const authChk = checkHandlerAuth(ts)
    if (!authChk.ok) { report(false,authChk.code ?? 'AUTH_REVOKED'); return }
    const base = stateRef.current
    const auditFrom = base.audit.length
    const res = withdrawSummary(base,{summaryId,now:ts,auth:authRef.current})
    if (res.ok) { commitMerged(latest => mergeSummaryOutcome(latest,res.state,auditFrom)); report(true,'SUMMARY_WITHDRAWN') }
    else report(false,res.code)
  }

  return (
    <section data-r11-chat="true" data-r14-completion={capability.completion}
      data-auth-revoked={props.auth.revoked ? 'true' : 'false'} data-auth-blocked={authBlocked ? 'true' : 'false'} style={{display:'grid',gap:14,padding:12,fontFamily:'sans-serif'}}>
      <div role="status" data-tone={banner.tone} data-badge={banner.badge} data-capability-banner="true"
        style={{padding:'8px 12px',borderRadius:6,background:banner.tone==='ok'?'#ecfdf3':'#fff8e6',border:'1px solid '+(banner.tone==='ok'?'#86efac':'#facc15')}}>
        <strong>{banner.badge}</strong>
        <div>{banner.text}</div>
        <small>{t('组件版本：','Component version: ')}{capability.componentVersion} · pin {capability.pin.commit.slice(0,12)}</small>
      </div>

      {authBlocked && (
        <div role="alert" data-revoked-banner="true"
          style={{padding:'8px 12px',borderRadius:6,background:'#fef2f2',border:'1px solid #f87171',color:'#991b1b'}}>
          {authBlockedText}
        </div>
      )}

      <div className="chat-composer" style={{display:'flex',gap:8}}>
        <textarea
          data-chat-input="true"
          aria-label={t('项目对话输入','Project chat input')}
          rows={2}
          value={draftText}
          placeholder={t('例如：用中缅语料训练 8 步，导入 MM-Dict 作为 FIT','e.g. Train 8 steps on zh-my data and import MM-Dict as FIT')}
          onChange={e => setDraftText(e.target.value)}
          disabled={authBlocked}
          style={{flex:1}}
        />
        <button type="button" data-action="propose" onClick={sendChat} disabled={authBlocked || !draftText.trim()}>
          {t('生成待确认提议','Propose tasks')}
        </button>
      </div>

      <div className="r11-proposals" data-count={cards.length} style={{display:'grid',gap:12}}>
        {cards.map(c => {
          const draft = cardDraft(c.proposalId,c.templateId)
          const busy = !!busyIds['confirm:'+c.proposalId] || !!busyIds['fill:'+c.proposalId]
          return (
            <article key={c.proposalId} data-proposal-id={c.proposalId} data-origin={c.origin} data-status={c.effectiveStatus}
              data-task-id={c.openedTaskId}
              data-busy={busy ? 'true' : 'false'} style={{border:'1px solid #d1d5db',borderRadius:8,padding:12,background:'#fff'}}>
              <header style={{display:'flex',justifyContent:'space-between',gap:8}}>
                <strong>{c.title}</strong>
                <span data-card-status>{c.effectiveStatus} · {c.r14Badge}</span>
              </header>
              <p style={{margin:'6px 0'}}>{c.fragment}</p>
              {c.openedTaskId && (
                <p data-opened-task={c.openedTaskId} data-task-id={c.openedTaskId} style={{color:'#166534'}}>
                  {t('已打开 Task：','Opened Task: ')}
                  <button type="button" data-action="open-task-link" onClick={() => props.onOpenTask?.(c.openedTaskId!)}>{c.openedTaskId}</button>
                </p>
              )}
              {c.effectiveStatus === 'pending' && c.action === 'CREATE' && (
                <div className="proposal-fields" style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:8}}>
                  {c.fields.map(f => (
                    <label key={f.name}>
                      {f.label}{f.required ? ' *' : ''}
                      {f.options ? (
                        <select
                          name={c.proposalId+':'+f.name}
                          data-field={f.name}
                          value={draft[f.name] ?? ''}
                          disabled={!c.fieldsEditable || busy || authBlocked}
                          onChange={e => setFieldDrafts(prev => ({...prev,[c.proposalId]:{...(prev[c.proposalId]??{}),[f.name]:e.target.value}}))}
                        >
                          <option value="">{t('请选择','Select')}</option>
                          {f.options.map(opt => <option key={opt} value={opt}>{opt}</option>)}
                        </select>
                      ) : (
                        <input
                          name={c.proposalId+':'+f.name}
                          data-field={f.name}
                          type={PROPOSAL_TEMPLATES[c.templateId].fields.find(x=>x.name===f.name)?.schema.type === 'integer' ? 'number' : 'text'}
                          value={draft[f.name] ?? ''}
                          disabled={!c.fieldsEditable || busy || authBlocked}
                          onChange={e => setFieldDrafts(prev => ({...prev,[c.proposalId]:{...(prev[c.proposalId]??{}),[f.name]:e.target.value}}))}
                        />
                      )}
                    </label>
                  ))}
                </div>
              )}
              <div style={{display:'flex',gap:8,marginTop:8,alignItems:'center',flexWrap:'wrap'}}>
                {c.effectiveStatus === 'pending' && c.action === 'CREATE' && (
                  <button type="button" data-action="fill" disabled={busy || authBlocked} onClick={() => applyFields(c.proposalId,c.templateId)}>
                    {t('补全字段','Save fields')}
                  </button>
                )}
                <button
                  type="button"
                  data-action="confirm"
                  disabled={c.confirmDisabled || busy || authBlocked}
                  onClick={() => { void confirmCard(c.proposalId) }}
                >{busy ? t('处理中…','Working…') : t('确认并打开 Task','Confirm & open Task')}</button>
                {c.confirmReason && <small data-confirm-reason>{c.confirmReason}</small>}
              </div>
            </article>
          )
        })}
      </div>

      <section data-manual-entry="always" aria-label={t('手动入口（始终可用）','Manual entry (always available)')} style={{border:'1px dashed #9ca3af',borderRadius:8,padding:12}}>
        <h4 style={{marginTop:0}}>{t('确定性手动入口（始终可用，仍需确认）','Deterministic manual entry (always available, still confirmation-gated)')}</h4>
        <form onSubmit={submitManual} style={{display:'grid',gap:8}}>
          <label>
            {t('模板','Template')}
            <select data-manual-template="true" value={manualTemplate} disabled={authBlocked}
              onChange={e => {setManualTemplate(e.target.value as TemplateId);setManualDraft({})}}>
              <option value="train">{PROPOSAL_TEMPLATES.train.label[lang]}</option>
              <option value="intake">{PROPOSAL_TEMPLATES.intake.label[lang]}</option>
              <option value="general">{PROPOSAL_TEMPLATES.general.label[lang]}</option>
            </select>
          </label>
          {manualFields.map(f => (
            <label key={f.name}>
              {f.label}{f.required ? ' *' : ''}
              {f.options ? (
                <select data-manual-field={f.name} name={'manual-'+f.name} value={manualDraft[f.name] ?? ''} disabled={authBlocked}
                  onChange={e => setManualDraft(prev => ({...prev,[f.name]:e.target.value}))}>
                  <option value="">{t('请选择','Select')}</option>
                  {f.options.map(o => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : (
                <input data-manual-field={f.name} name={'manual-'+f.name} value={manualDraft[f.name] ?? ''} disabled={authBlocked}
                  onChange={e => setManualDraft(prev => ({...prev,[f.name]:e.target.value}))} />
              )}
            </label>
          ))}
          <button type="submit" data-action="manual-submit" disabled={authBlocked}>{t('创建手动待确认卡','Create manual pending card')}</button>
        </form>
      </section>

      <section data-daily-memory="true">
        <h4>{t('按日来源摘要与跨日线索','Daily source-attributed summaries & cross-day clues')}</h4>
        <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
          <button type="button" data-action="archive-summary" disabled={authBlocked} onClick={archiveToday}>
            {t('归档今日摘要','Archive today summary')}
          </button>
          <button type="button" data-action="load-cross-day" disabled={authBlocked} onClick={loadCrossDay}>
            {t('读取跨日线索','Load cross-day clues')}
          </button>
          {crossDayNotice && <small data-cross-day-notice="true">{crossDayNotice}</small>}
        </div>
        <ul data-summary-list="true">
          {summaryRows.map(s => (
            <li key={s.rowKey} data-summary-id={s.summaryId}>
              <strong>{s.title}</strong>
              <div data-summary-sources={s.sourceText}>{t('来源：','Sources: ')}{s.sourceText || '—'}</div>
              <small>{s.clueNotice}</small>
              <pre style={{whiteSpace:'pre-wrap',fontSize:12}}>{s.text}</pre>
              {s.canWithdraw && (
                <button type="button" data-action="withdraw-summary" disabled={authBlocked} onClick={() => withdraw(s.summaryId)}>
                  {t('撤回摘要','Withdraw summary')}
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      {notice && <p role="status" data-failed={failed ? 'true' : 'false'} data-code={noticeCode}>{notice}</p>}
    </section>
  )
}

function hashText(input: string): number {
  let h = 2166136261
  for (let i=0;i<input.length;i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h,16777619)
  }
  return h
}
