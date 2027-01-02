import {useMemo,useState} from 'react'
import {
  PROPOSAL_TEMPLATES,inspectR14Capability,createChatState,
  submitChatInput,fillProposalFields,confirmProposal,createManualProposal,
  archiveDailySummary,withdrawSummary,continueCrossDay,listDailySummaries,
} from '../../../../../../../../packages/tally-engineering-business/src/r11/index.ts'
import type {
  AuthContext,ChatState,ProposalCard,R14Bindings,TemplateId,VisibleTask,
} from '../../../../../../../../packages/tally-engineering-business/src/r11/index.ts'
import {capabilityBanner,proposalCardViews,manualEntryFields,dailySummaryViews} from './view.ts'
import type {Lang} from './view.ts'

export type TaskChatPanelProps = {
  initialState?: ChatState,
  projectId?: string,
  versionId?: string,
  timeZone?: string,
  auth: AuthContext,
  r14?: R14Bindings|null,
  visibleTasks?: VisibleTask[],
  now?: number,
  lang?: Lang,
  onStateChange?: (next: ChatState) => void,
  onOpenTask?: (taskId: string) => void,
}

// R11-F01 Task Chat panel. Renders into the project conversation surface (or standalone detail tab).
// - Intent input -> independent pending confirmation cards (never dispatches or trains).
// - Per-card field completion and explicit confirmation -> opens original Task or idempotently creates one.
// - Manual structured entry is always rendered and never auto-confirms.
// - Daily summaries are source-attributed clues with withdraw support and auth re-check on retrieval.
export function TaskChatPanel(props: TaskChatPanelProps) {
  const lang: Lang = props.lang ?? 'zh'
  const en = lang === 'en'
  const t = (zh: string, english: string) => en ? english : zh
  const projectId = props.projectId ?? 'default-project'
  const versionId = props.versionId ?? 'v1'

  const [state, setState] = useState<ChatState>(() => props.initialState ?? createChatState({
    projectId,versionId,timeZone: props.timeZone ?? 'UTC',
  }))
  const [clock, setClock] = useState<number>(() => props.now ?? Date.now())
  const now = props.now ?? clock
  const [draftText, setDraftText] = useState('')
  const [fieldDrafts, setFieldDrafts] = useState<Record<string,Record<string,string>>>({})
  const [manualTemplate, setManualTemplate] = useState<TemplateId>('train')
  const [manualDraft, setManualDraft] = useState<Record<string,string>>({})
  const [notice, setNotice] = useState('')
  const [failed, setFailed] = useState(false)

  const commit = (next: ChatState) => {
    setState(next)
    setClock(Date.now())
    props.onStateChange?.(next)
  }

  const capability = useMemo(() => inspectR14Capability(props.r14), [props.r14])
  const banner = capabilityBanner(capability,lang)
  const cards = proposalCardViews(state,{auth: props.auth,now},lang)
  const manualFields = manualEntryFields(manualTemplate,manualDraft,lang)
  const todaySummaries = listDailySummaries(state,{now,auth: props.auth,r14: props.r14})
  const summaryRows = dailySummaryViews({summaries: todaySummaries.summaries},lang)

  function report(ok: boolean, code: string) {
    setFailed(!ok)
    setNotice(ok
      ? t(`已完成操作（${code}）。确认只打开任务，绝不直接发起训练。`,`Action completed (${code}). Confirming only opens a Task and never starts training.`)
      : t(`操作未完成（${code}）。提议未派发，未启动训练。`,`Action not completed (${code}). Nothing was dispatched and no training started.`))
  }

  function sendChat() {
    if (!draftText.trim()) return
    const res = submitChatInput(state,{
      messageId: 'ui-' + now.toString(36) + '-' + draftText.length.toString(36),
      text: draftText.trim(),now,auth: props.auth,r14: props.r14,visibleTasks: props.visibleTasks,
    })
    if (res.ok) {
      commit(res.state)
      setDraftText('')
      setNotice(res.r14Connected
        ? t(`已生成 ${res.cards.length} 张独立待确认卡（R14_1），请逐张核对确认。`,`Generated ${res.cards.length} independent pending cards (R14_1); review and confirm each one.`)
        : t(`未接上已核验 R14（PARTIAL_NO_R14，部分完成）：已生成 ${res.cards.length} 张待确认卡（手动回退）。`,`Verified R14 is not connected (PARTIAL_NO_R14, partial completion): generated ${res.cards.length} pending cards via manual fallback.`))
      setFailed(false)
    } else report(false,res.code)
  }

  function cardDraft(card: ProposalCard): Record<string,string> {
    const saved = fieldDrafts[card.proposalId]
    const out: Record<string,string> = {}
    const view = cards.find(v => v.proposalId === card.proposalId)
    for (const f of view?.fields ?? []) out[f.name] = saved?.[f.name] ?? f.value
    return out
  }

  function applyFields(card: ProposalCard) {
    const draft = cardDraft(card)
    const patch: Record<string,unknown> = {}
    for (const f of PROPOSAL_TEMPLATES[card.templateId].fields) {
      const raw = draft[f.name]
      if (raw === undefined || raw === '') continue
      patch[f.name] = f.schema.type === 'integer' ? Number(raw) : raw
    }
    const res = fillProposalFields(state,{
      proposalId: card.proposalId,patch,now,auth: props.auth,r14: props.r14,
    })
    if (res.ok) {
      commit(res.state)
      setFieldDrafts(prev => ({...prev,[card.proposalId]:{}}))
      report(true,res.missingFields.length ? t('字段已补全，仍缺：'+res.missingFields.join(', '),'Fields saved; still missing: '+res.missingFields.join(', ')) : 'FIELDS_READY')
    } else report(false,res.code)
  }

  function confirmCard(card: ProposalCard) {
    const res = confirmProposal(state,{
      proposalId: card.proposalId,now,auth: props.auth,r14: props.r14,
      visibleTasks: props.visibleTasks,
    })
    if (res.ok && res.taskId) {
      commit(res.state)
      report(true,res.duplicate ? t('已幂等打开原 Task（未重复创建）','Idempotently opened existing Task (not duplicated)') : 'TASK_OPENED')
      props.onOpenTask?.(res.taskId)
    } else report(false,res.code)
  }

  function submitManual(e: {preventDefault:()=>void}) {
    e.preventDefault()
    const fields: Record<string,unknown> = {}
    for (const f of manualFields) {
      const raw = manualDraft[f.name]
      if (raw === undefined || raw === '') continue
      fields[f.name] = f.type === 'integer' ? Number(raw) : raw
    }
    const res = createManualProposal(state,{
      entryId: 'manual-form-' + now.toString(36) + '-' + JSON.stringify(fields).length,
      templateId: manualTemplate,fields,now,auth: props.auth,r14: props.r14,
    })
    if (res.ok) {
      commit(res.state)
      setManualDraft({})
      report(true,t('已创建手动待确认提议，仍需确认才打开 Task','Manual pending proposal created; still requires confirmation to open a Task'))
    } else report(false,res.code)
  }

  return (
    <section data-r11-chat="true" data-r14-completion={capability.completion} style={{display:'grid',gap:16}}>
      <div role="status" data-tone={banner.tone} data-badge={banner.badge}
        style={{padding:'8px 12px',borderRadius:6,background:banner.tone==='ok'?'#ecfdf3':'#fff8e6',border:'1px solid '+(banner.tone==='ok'?'#86efac':'#facc15')}}>
        <strong>{banner.badge}</strong>
        <div>{banner.text}</div>
        <small>{t('组件版本：','Component version: ')}{capability.componentVersion} · pin {capability.pin.commit.slice(0,12)}</small>
      </div>

      <div className="chat-composer" style={{display:'flex',gap:8}}>
        <textarea
          aria-label={t('项目对话输入','Project chat input')}
          rows={2}
          value={draftText}
          placeholder={t('例如：用中缅语料训练 8 步；导入 MM-Dict 作为 FIT','e.g. Train 8 steps on zh-my data; import MM-Dict as FIT')}
          onChange={e => setDraftText(e.target.value)}
          style={{flex:1}}
        />
        <button type="button" onClick={sendChat} disabled={!draftText.trim()}>
          {t('生成待确认提议','Propose tasks')}
        </button>
      </div>

      <div className="r11-proposals" data-count={cards.length} style={{display:'grid',gap:12}}>
        {cards.map(c => {
          const draft = cardDraft(state.proposals.find(p => p.proposalId === c.proposalId) ?? ({
            proposalId:c.proposalId,templateId:c.templateId,
          } as ProposalCard))
          return (
            <article key={c.proposalId} data-proposal-id={c.proposalId} data-status={c.effectiveStatus}
              style={{border:'1px solid #d1d5db',borderRadius:8,padding:12}}>
              <header style={{display:'flex',justifyContent:'space-between',gap:8}}>
                <strong>{c.title}</strong>
                <span>{c.effectiveStatus} · {c.r14Badge}</span>
              </header>
              <p style={{margin:'6px 0'}}>{c.fragment}</p>
              {c.openedTaskId && (
                <p data-opened-task={c.openedTaskId}>
                  {t('已打开 Task：','Opened Task: ')}
                  <button type="button" onClick={() => props.onOpenTask?.(c.openedTaskId!)}>{c.openedTaskId}</button>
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
                          value={draft[f.name] ?? ''}
                          onChange={e => setFieldDrafts(prev => ({...prev,[c.proposalId]:{...(prev[c.proposalId]??{}),[f.name]:e.target.value}}))}
                        >
                          <option value="">{t('请选择','Select')}</option>
                          {f.options.map(opt => <option key={opt} value={opt}>{opt}</option>)}
                        </select>
                      ) : (
                        <input
                          name={c.proposalId+':'+f.name}
                          type={PROPOSAL_TEMPLATES[c.templateId].fields.find(x=>x.name===f.name)?.schema.type === 'integer' ? 'number' : 'text'}
                          value={draft[f.name] ?? ''}
                          onChange={e => setFieldDrafts(prev => ({...prev,[c.proposalId]:{...(prev[c.proposalId]??{}),[f.name]:e.target.value}}))}
                        />
                      )}
                    </label>
                  ))}
                </div>
              )}
              <div style={{display:'flex',gap:8,marginTop:8,alignItems:'center'}}>
                {c.effectiveStatus === 'pending' && c.action === 'CREATE' && (
                  <button type="button" onClick={() => {
                    const real = state.proposals.find(p => p.proposalId === c.proposalId)
                    if (real) applyFields(real)
                  }}>{t('补全字段','Save fields')}</button>
                )}
                <button
                  type="button"
                  disabled={c.confirmDisabled}
                  onClick={() => {
                    const real = state.proposals.find(p => p.proposalId === c.proposalId)
                    if (real) confirmCard(real)
                  }}
                >{t('确认并打开 Task','Confirm & open Task')}</button>
                {c.confirmReason && <small>{c.confirmReason}</small>}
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
            <select value={manualTemplate} onChange={e => {setManualTemplate(e.target.value as TemplateId);setManualDraft({})}}>
              <option value="train">{PROPOSAL_TEMPLATES.train.label[lang]}</option>
              <option value="intake">{PROPOSAL_TEMPLATES.intake.label[lang]}</option>
              <option value="general">{PROPOSAL_TEMPLATES.general.label[lang]}</option>
            </select>
          </label>
          {manualFields.map(f => (
            <label key={f.name}>
              {f.label}{f.required ? ' *' : ''}
              {f.options ? (
                <select name={'manual-'+f.name} value={manualDraft[f.name] ?? ''} onChange={e => setManualDraft(prev => ({...prev,[f.name]:e.target.value}))}>
                  <option value="">{t('请选择','Select')}</option>
                  {f.options.map(o => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : (
                <input name={'manual-'+f.name} value={manualDraft[f.name] ?? ''} onChange={e => setManualDraft(prev => ({...prev,[f.name]:e.target.value}))} />
              )}
            </label>
          ))}
          <button type="submit">{t('创建手动待确认卡','Create manual pending card')}</button>
        </form>
      </section>

      <section data-daily-memory="true">
        <h4>{t('按日来源摘要与跨日线索','Daily source-attributed summaries & cross-day clues')}</h4>
        <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
          <button type="button" onClick={() => {
            const res = archiveDailySummary(state,{now,auth:props.auth,r14:props.r14})
            if (res.ok) { commit(res.state); report(true,'SUMMARY_ARCHIVED') } else report(false,res.code)
          }}>{t('归档今日摘要','Archive today summary')}</button>
          <button type="button" onClick={() => {
            const res = continueCrossDay(state,{now,auth:props.auth,r14:props.r14})
            if (res.ok) {
              setNotice(t(`跨日线索 ${res.summaries.length} 条，未完成待确认卡 ${res.pendingCards.length} 张（已重新核对授权）。`,`Cross-day clues: ${res.summaries.length}, unfinished pending cards: ${res.pendingCards.length} (authorization re-checked).`))
              setFailed(false)
            } else report(false,res.code)
          }}>{t('读取跨日线索','Load cross-day clues')}</button>
        </div>
        <ul>
          {summaryRows.map(s => (
            <li key={s.summaryId} data-summary-id={s.summaryId}>
              <strong>{s.title}</strong>
              <div>{t('来源：','Sources: ')}{s.sourceText || '—'}</div>
              <small>{s.clueNotice}</small>
              <pre style={{whiteSpace:'pre-wrap',fontSize:12}}>{s.text}</pre>
              {s.canWithdraw && (
                <button type="button" onClick={() => {
                  const res = withdrawSummary(state,{summaryId:s.summaryId,now,auth:props.auth})
                  if (res.ok) { commit(res.state); report(true,'SUMMARY_WITHDRAWN') } else report(false,res.code)
                }}>{t('撤回摘要','Withdraw summary')}</button>
              )}
            </li>
          ))}
        </ul>
      </section>

      {notice && <p role="status" data-failed={failed ? 'true' : 'false'}>{notice}</p>}
    </section>
  )
}
