// R8.1 C07 project-level action entry and traceable suggestion cards (Actions.tsx).
// Explicitly separate from ordinary chat:
// - Preset buttons submit explicit {kind} project intents through continuity/next (C07 next), never append chat.
// - Command textarea supports model-free zh/en commands, Enter to send (Shift+Enter newline), paste-into-draft
//   ONLY (paste never dispatches), persistent draftStore, and retry of the exact last request with same requestId.
// - Cards render basis, reasons, gaps, evidence refs and safe internal target links. Handoff cards open the
//   existing C04/C06 ContinuityHandoff with autoLoad=false so only an explicit human click calls C06 handoff.
//   Nothing here renders raw HTML, executes shell, claims leases or dispatches models/external tasks.
import {useEffect,useMemo,useRef,useState} from 'react'
import {ContinuityHandoff} from './Handoff.tsx'
import {
  PROJECT_INTENT_KINDS,projectIntentLabel,intentUiLang,projectIntentUiCopy,buildProjectNextRequest,
} from '../../../../../../packages/tally-engineering-business/src/continuity/intent.ts'
import type {
  ProjectIntentKind,ProjectNextRequest,ProjectNextResult,ClarificationOption,
} from '../../../../../../packages/tally-engineering-business/src/continuity/intent.ts'
import type {HandoffClientPorts,HttpLike,FetchLike} from '../task-detail/handoff.ts'
import {
  createHttpProjectActionPorts,runProjectNextRequest,
} from '../conversations/continuity.ts'
import type {ProjectActionClientPorts} from '../conversations/continuity.ts'
import {
  shouldSendProjectCommandKey,insertTextAt,projectScopeForCommand,normalizeProjectCommandDraft,
} from '../conversations/index.ts'
import type {CommandScopeInput,ProjectCommandDraft,ProjectDraftStore} from '../conversations/index.ts'

export type ProjectActionsProps={
  scope:CommandScopeInput
  taskKey?:import('../../../../../../packages/tally-contracts/src/index.ts').TaskKey
  revision?:number
  lang?:string
  ports?:ProjectActionClientPorts
  http?:HttpLike
  fetchLike?:FetchLike
  csrfToken?:string
  candidateVersions?:readonly (string|{versionId:string,label?:string,canonicalVersion?:string})[]
  draftStore?:ProjectDraftStore
  draftKey?:string
  onOpenTarget?:(href:string)=>void
  className?:string
}

export type {ProjectActionClientPorts} from '../conversations/continuity.ts'

function newRequestId():string{
  const c=globalThis.crypto
  if(c&&typeof c.randomUUID==='function')return 'rq-c07-'+c.randomUUID()
  return 'rq-c07-'+Math.random().toString(36).slice(2)+'-'+Date.now().toString(36)
}

export function ProjectActions(props:ProjectActionsProps){
  const uiLang=intentUiLang(props.lang)
  const en=uiLang==='en'
  const copy=projectIntentUiCopy(uiLang)

  const [overrides,setOverrides]=useState<Record<string,string|undefined>>({})
  const baseScopeKey=JSON.stringify([props.scope.projectId??'',props.scope.versionId??'',props.scope.repoId??'',props.scope.ref??''])
  useEffect(()=>{setOverrides({})},[baseScopeKey])

  const effectiveScope=useMemo(()=>projectScopeForCommand(props.scope,overrides),[props.scope,overrides])

  const candidateVersionStrings=useMemo(()=>{
    const out:string[]=[]
    for(const item of props.candidateVersions??[]){
      const v=typeof item==='string'?item:item.versionId
      const t=v.trim()
      if(t&&!out.includes(t))out.push(t)
    }
    return out
  },[props.candidateVersions])

  const fallbackDraftKey=props.draftKey??JSON.stringify(['project-actions',props.scope.projectId??'',props.scope.versionId??'',props.scope.repoId??'',props.scope.ref??'main'])
  const storeRef=useRef(props.draftStore)
  storeRef.current=props.draftStore
  const draftKeyRef=useRef(fallbackDraftKey)
  draftKeyRef.current=fallbackDraftKey

  const [draft,setDraftState]=useState<ProjectCommandDraft>(()=>normalizeProjectCommandDraft(props.draftStore?.get(fallbackDraftKey)))
  const draftRef=useRef(draft)
  draftRef.current=draft

  function commitDraft(next:ProjectCommandDraft){
    draftRef.current=next
    setDraftState(next)
    const store=storeRef.current
    if(store){
      if(!next.text&&!next.pending)store.delete(draftKeyRef.current)
      else store.set(draftKeyRef.current,structuredClone(next))
    }
  }

  useEffect(()=>{
    const saved=storeRef.current?.get(fallbackDraftKey)
    if(saved){const d=normalizeProjectCommandDraft(saved);draftRef.current=d;setDraftState(d)}
    // Re-sync only when logical draft key changes.
  },[fallbackDraftKey])

  const text=draft.text
  const [busy,lock]=useState(false)
  const [error,setError]=useState('')
  const [result,setResult]=useState<ProjectNextResult|null>(null)
  const [expandedHandoffCard,setExpandedHandoffCard]=useState<string|null>(null)

  const httpPorts=useMemo(
    ()=>createHttpProjectActionPorts({
      ...(props.http?{http:props.http}:{}),
      ...(props.fetchLike?{fetchLike:props.fetchLike}:{}),
      ...(props.csrfToken!==undefined?{csrfToken:props.csrfToken}:{}),
    }),
    [props.http,props.fetchLike,props.csrfToken],
  )
  const handoffPorts:HandoffClientPorts=props.ports?.handoff??httpPorts.handoff

  const activeRef=useRef(false)
  const seqRef=useRef(0)
  const lastRequestRef=useRef<ProjectNextRequest|null>(null)
  useEffect(()=>()=>{seqRef.current++},[])

  function baseRequestFields(){
    return {
      scope:effectiveScope,
      ...(props.taskKey?{taskKey:props.taskKey}:{}),
      ...(props.revision!==undefined?{revision:props.revision}:{}),
      ...(candidateVersionStrings.length?{candidateVersions:candidateVersionStrings}:{}),
      lang:props.lang??uiLang,
    }
  }

  async function executeRequest(req:ProjectNextRequest,clearTextOnSuccess:boolean){
    if(activeRef.current)return
    activeRef.current=true
    lock(true)
    setError('')
    const nonce=++seqRef.current
    try{
      const parsed=await runProjectNextRequest(props.ports,{next:httpPorts.next},req)
      if(nonce!==seqRef.current)return
      setResult(parsed)
      setExpandedHandoffCard(null)
      setError('')
      commitDraft({text:clearTextOnSuccess?'':draftRef.current.text})
    }catch(e){
      if(nonce!==seqRef.current)return
      const msg=e instanceof Error&&e.message?e.message.slice(0,80):'ERROR'
      setError(msg)
      commitDraft({...draftRef.current})
    }finally{
      if(nonce===seqRef.current){
        activeRef.current=false
        lock(false)
      }
    }
  }

  function submitText(){
    if(busy||activeRef.current)return
    const value=draftRef.current.text
    if(!value.trim())return
    const req=buildProjectNextRequest({...baseRequestFields(),text:value,origin:'typed',requestId:newRequestId()})
    lastRequestRef.current=req
    void executeRequest(req,true)
  }

  function runKind(kind:ProjectIntentKind){
    if(busy||activeRef.current)return
    const req=buildProjectNextRequest({...baseRequestFields(),kind,origin:'button',requestId:newRequestId()})
    lastRequestRef.current=req
    void executeRequest(req,false)
  }

  function retryLast(){
    const last=lastRequestRef.current
    if(!last||busy||activeRef.current)return
    void executeRequest(last,'text' in last.intent)
  }

  function chooseOption(opt:ClarificationOption){
    if(busy||activeRef.current)return
    if(opt.intent){runKind(opt.intent);return}
    if(opt.projectId||opt.versionId){
      const next:Record<string,string|undefined>={...overrides}
      if(opt.projectId){
        next.projectId=opt.projectId
        if(opt.versionId)next.versionId=opt.versionId
        else delete next.versionId
        // A different project must not inherit the previous project's repoId/ref through source scope.
        if(opt.projectId!==(props.scope.projectId??'')){next.repoId=undefined;next.ref=undefined}
      }else if(opt.versionId){
        next.versionId=opt.versionId
      }
      setOverrides(next)
      const nextScope=projectScopeForCommand(props.scope,next)
      const last=lastRequestRef.current
      const intentPart=last&&'kind' in last.intent
        ?{kind:last.intent.kind,origin:'button',...(last.intent.mode?{mode:last.intent.mode}:{})}
        :{text:last&&'text' in last.intent?last.intent.text:'',origin:'typed'}
      const req=buildProjectNextRequest({
        scope:nextScope,
        ...(props.revision!==undefined?{revision:props.revision}:{}),
        ...intentPart,
        requestId:last?.requestId??newRequestId(),
        ...(candidateVersionStrings.length?{candidateVersions:candidateVersionStrings}:{}),
        lang:props.lang??uiLang,
      })
      lastRequestRef.current=req
      void executeRequest(req,'text' in req.intent)
    }
  }

  const inputStyle={padding:'4px 6px',minWidth:0,maxWidth:'100%',boxSizing:'border-box' as const}
  const btnStyle={padding:'5px 10px',cursor:'pointer',maxWidth:'100%'}

  return <section className={'project-actions'+(props.className?' '+props.className:'')} aria-label={en?'Project operations':'项目操作'} style={{minWidth:0,maxWidth:'100%',boxSizing:'border-box'}}>
    <p className="project-scope-summary" style={{margin:'4px 0',overflowWrap:'anywhere'}}>
      {copy.scopePrefix}：{effectiveScope.projectId??copy.unselected} / {effectiveScope.versionId??copy.unselected}{effectiveScope.repoId?' @ '+effectiveScope.repoId:''}
    </p>
    <p style={{fontSize:'0.85em',margin:'2px 0 6px'}}>{copy.readOnlyNotice}</p>

    <div className="project-scope-fields" style={{display:'flex',flexWrap:'wrap',gap:'8px',marginBottom:'6px'}}>
      <label style={{display:'inline-flex',alignItems:'center',gap:'4px',flexWrap:'wrap',minWidth:0}}>
        <span>{copy.projectIdLabel}</span>
        <input type="text" aria-label={copy.projectIdLabel} value={Object.prototype.hasOwnProperty.call(overrides,'projectId')?overrides.projectId??'':props.scope.projectId??''}
          disabled={busy} maxLength={200} style={{...inputStyle,width:'11rem'}}
          onChange={e=>{const value=e.target.value;setOverrides(o=>({...o,projectId:value,...(value!==(props.scope.projectId??'')?{repoId:undefined,ref:undefined}:{})}))}}/>
      </label>
      <label style={{display:'inline-flex',alignItems:'center',gap:'4px',flexWrap:'wrap',minWidth:0}}>
        <span>{copy.versionIdLabel}</span>
        <input type="text" aria-label={copy.versionIdLabel} value={Object.prototype.hasOwnProperty.call(overrides,'versionId')?overrides.versionId??'':props.scope.versionId??''}
          disabled={busy} maxLength={200} style={{...inputStyle,width:'11rem'}}
          onChange={e=>setOverrides(o=>({...o,versionId:e.target.value}))}/>
      </label>
    </div>

    <div className="project-intent-buttons" role="group" aria-label={copy.intentGroupLabel} style={{display:'flex',flexWrap:'wrap',gap:'6px',margin:'6px 0'}}>
      {PROJECT_INTENT_KINDS.map(k=>
        <button key={k} type="button" data-intent={k} style={btnStyle} disabled={busy} onClick={()=>runKind(k)}>{projectIntentLabel(k,uiLang)}</button>)}
    </div>

    <div className="project-command-compose" style={{display:'flex',flexDirection:'column',gap:'4px',minWidth:0}}>
      <label style={{fontWeight:600}}>{copy.commandLabel}
        <textarea aria-label={copy.commandLabel} placeholder={copy.commandPlaceholder} value={text} disabled={busy} maxLength={8000} rows={2}
          style={{display:'block',width:'100%',maxWidth:'100%',boxSizing:'border-box',marginTop:'4px'}}
          onPaste={e=>{
            e.preventDefault()
            if(busy)return
            const pasted=e.clipboardData?.getData('text')??''
            if(!pasted)return
            const el=e.currentTarget
            const next=insertTextAt(draftRef.current.text,pasted,el.selectionStart,el.selectionEnd).slice(0,8000)
            commitDraft({text:next})
          }}
          onKeyDown={e=>{
            if(shouldSendProjectCommandKey({key:e.key,ctrlKey:e.ctrlKey,metaKey:e.metaKey,shiftKey:e.shiftKey,repeat:e.repeat,isComposing:e.nativeEvent.isComposing})){
              e.preventDefault()
              submitText()
            }
          }}
          onChange={e=>commitDraft({text:e.target.value})}/>
      </label>
      <div style={{display:'flex',flexWrap:'wrap',alignItems:'center',gap:'8px'}}>
        <button type="button" data-testid="project-command-send" disabled={busy||!text.trim()} onClick={submitText} style={btnStyle}>{copy.sendCommand}</button>
        <span style={{fontSize:'0.85em'}}>{copy.commandHelp} · {text.length} / 8000</span>
      </div>
    </div>

    {busy&&<p role="status" style={{margin:'6px 0'}}>{copy.checking}</p>}
    {error&&!busy&&<div className="project-action-error-row" style={{margin:'6px 0'}}>
      <p role="alert" data-testid="project-action-error" style={{margin:'4px 0',overflowWrap:'anywhere'}}>{copy.errorPrefix} ({error})</p>
      <button type="button" data-testid="project-action-retry" disabled={busy} onClick={retryLast} style={btnStyle}>{copy.retry}</button>
    </div>}

    {result?.status==='clarify'&&<div className="project-clarification" data-testid="project-clarification" role="region" aria-label={copy.clarifyTitle} style={{marginTop:'8px',minWidth:0}}>
      <strong>{copy.clarifyTitle}（{result.reason}）</strong>
      {result.questions.map((q,i)=><p key={i} style={{margin:'4px 0'}}>{q}</p>)}
      {result.options.length>0&&<div style={{display:'flex',flexWrap:'wrap',gap:'6px'}}>
        {result.options.map(opt=><button key={opt.id} type="button" data-option-id={opt.id}
          {...(opt.versionId?{'data-version-id':opt.versionId}:{})}
          {...(opt.intent?{'data-option-intent':opt.intent}:{})}
          disabled={busy} style={btnStyle} onClick={()=>chooseOption(opt)}>{opt.label}</button>)}
      </div>}
    </div>}

    {result?.status==='ok'&&<div className="project-next-result" style={{marginTop:'8px',minWidth:0}}>
      {result.gaps.length>0&&<p className="project-next-overall-gaps" style={{margin:'4px 0',fontSize:'0.88em',overflowWrap:'anywhere'}}>
        <strong>{copy.gapsTitle}：</strong>{result.gaps.join(' · ')}
      </p>}
      <div className="project-next-cards" style={{display:'flex',flexDirection:'column',gap:'8px',minWidth:0}}>
        {result.cards.map(card=>{
          const isHandoffCard=card.c06.path==='/api/v1/continuity/handoff'&&!!card.taskKey
          const handoffOpen=expandedHandoffCard===card.cardId
          return <article key={card.cardId} data-testid="project-next-card" data-card-id={card.cardId} data-action={card.action} className="project-next-card"
            style={{border:'1px solid rgba(128,128,128,0.35)',borderRadius:'6px',padding:'8px',minWidth:0,maxWidth:'100%',boxSizing:'border-box',overflowWrap:'anywhere'}}>
            <h4 style={{margin:'0 0 4px',fontSize:'1em'}}>{card.title}</h4>
            {card.taskKey&&<div style={{fontSize:'0.85em'}}><code>{card.taskKey.phase}/{card.taskKey.taskId}</code></div>}
            {card.summary&&<p style={{margin:'4px 0'}}>{card.summary}</p>}
            <div className="card-basis" style={{margin:'4px 0'}}>
              <strong>{copy.basisTitle}</strong>
              {card.reasons.length>0&&<ul style={{margin:'4px 0',paddingLeft:'1.2em'}}>{card.reasons.map((r,i)=><li key={i}>{r}</li>)}</ul>}
              {card.basis.length>0&&<div><code style={{fontSize:'0.78em',wordBreak:'break-word'}}>{card.basis.join(' · ')}</code></div>}
            </div>
            <div className="card-gaps" style={{margin:'4px 0'}}>
              <strong>{copy.gapsTitle}</strong>
              {card.gaps.length>0
                ?<ul style={{margin:'4px 0',paddingLeft:'1.2em'}}>{card.gaps.map((g,i)=><li key={i}><code>{g}</code></li>)}</ul>
                :<span>：{copy.noGaps}</span>}
            </div>
            <div style={{display:'flex',flexWrap:'wrap',gap:'12px',marginTop:'6px',alignItems:'center'}}>
              <a href={card.href} onClick={e=>{if(props.onOpenTarget){e.preventDefault();props.onOpenTarget(card.href)}}}>{copy.openTarget}</a>
              {card.externalUrl&&<a href={card.externalUrl} target="_blank" rel="noreferrer noopener">GitHub PR</a>}
              {isHandoffCard&&<button type="button" data-testid="open-handoff" style={btnStyle} disabled={busy}
                onClick={()=>setExpandedHandoffCard(cur=>cur===card.cardId?null:card.cardId)}>{handoffOpen?copy.hideHandoff:copy.openHandoff}</button>}
            </div>
            {isHandoffCard&&handoffOpen&&card.taskKey&&<div style={{marginTop:'8px',minWidth:0}}>
              <ContinuityHandoff scope={card.scope} taskKey={card.taskKey} revision={result.revision} mode={result.handoff?.mode??'execute'}
                lang={en?'en':'zh-CN'} ports={handoffPorts} autoLoad={false} compact/>
            </div>}
          </article>
        })}
      </div>
    </div>}
  </section>
}

export const ContinuityActions=ProjectActions
export default ProjectActions
