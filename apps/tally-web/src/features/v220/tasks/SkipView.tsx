import {useId,useState} from 'react'
import type {FormEvent} from 'react'
import {REF_KINDS,reconfirmPayload,skipCopy,skipStateOf} from './skip.ts'
import type {ReconfirmInput,SkipLang,SkipStageModel} from './skip.ts'

type StageProps={skip:SkipStageModel,lang?:SkipLang,chat:()=>void,review:()=>void,
 reconfirm?:(input:ReconfirmInput)=>Promise<void>}
type ReviewProps={skip:SkipStageModel,lang?:SkipLang,submit:(action:'review'|'approve',reason:string)=>Promise<void>,back:()=>void}

function EvidenceLine({skip}:{skip:SkipStageModel}){
 const e=skip.evidence
 return <dd>{e.kind} · {e.label} · <code>{e.refId}</code><br/><code>{e.digest}</code>
  <br/><small>{e.mediaType} · {e.origin}</small></dd>
}
function Decision({value,label}:{value:{actor:string,reason:string}|null,label:string}){
 return <>{value?<><dt>{label}</dt><dd>{value.actor} · {value.reason}</dd></>:null}</>
}

export function SkipStageView({skip,lang='zh',chat,review,reconfirm}:StageProps){
 const t=skipCopy[lang],id=useId(),[busy,lock]=useState(false),[error,fail]=useState(false)
 const state=skipStateOf(skip),action=state==='DRAFT'?t.reviewAction:t.approveAction
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault()
  if(!reconfirm||busy)return
  const data=new FormData(event.currentTarget)
  try{
   const input=reconfirmPayload({reason:String(data.get('reason')??''),
    evidence:Object.fromEntries(['kind','refId','label','digest','mediaType','origin'].map(key=>[key,String(data.get(key)??'')]))})
   lock(true);fail(false)
   await reconfirm(input)
  }catch{fail(true)}finally{lock(false)}
 }
 return <section className="skip-stage" aria-labelledby={id}>
  <h2 id={id}>{t.title} · {skip.phase}</h2>
  <p role="status">{t.state} · {t.states[state]}</p>
  <p>{t.note}</p>
  <button type="button" onClick={chat}>{t.chat}</button>
  {state!=='APPROVED'&&<button type="button" onClick={review}>{action}</button>}
  <dl>
   <dt>{t.digest}</dt><dd><code>{skip.digest}</code></dd>
   <dt>{t.reason}</dt><dd>{skip.reason}</dd>
   <dt>{t.evidence}</dt><EvidenceLine skip={skip}/>
   <dt>{t.author}</dt><dd>{skip.author}</dd>
   <Decision value={skip.review} label={t.review}/>
   <Decision value={skip.approval} label={t.approval}/>
   {skip.previous&&<><dt>{t.previous}</dt><dd><code>{skip.previous}</code></dd></>}
   <dt>{t.context}</dt><dd><code>{skip.context}</code></dd>
  </dl>
  {state==='APPROVED'&&<p>{t.approved}</p>}
  {reconfirm&&<details>
   <summary>{t.reconfirm}</summary>
   <p>{t.reconfirmHint}</p>
   <form onSubmit={e=>void submit(e)} aria-label={t.reconfirm}>
    <label htmlFor={id+'-reason'}>{t.reconfirmReason}</label>
    <textarea id={id+'-reason'} name="reason" rows={3} required maxLength={4096} disabled={busy}
     defaultValue={skip.reason}/>
    <fieldset disabled={busy}>
     <legend>{t.evidenceLegend}</legend>
     <label>{t.evidenceKind}<select name="kind" defaultValue={skip.evidence.kind} required>
      {REF_KINDS.map(kind=><option key={kind} value={kind}>{kind}</option>)}
     </select></label>
     <label>{t.evidenceRefId}<input name="refId" required maxLength={4096} defaultValue={skip.evidence.refId}/></label>
     <label>{t.evidenceLabel}<input name="label" required maxLength={4096} defaultValue={skip.evidence.label}/></label>
     <label>{t.evidenceDigest}<input name="digest" required pattern="[a-f0-9]{64}" maxLength={64} defaultValue={skip.evidence.digest}/></label>
     <label>{t.evidenceMediaType}<input name="mediaType" required maxLength={4096} defaultValue={skip.evidence.mediaType}/></label>
     <label>{t.evidenceOrigin}<input name="origin" required maxLength={4096} defaultValue={skip.evidence.origin}/></label>
    </fieldset>
    <button type="submit" disabled={busy}>{t.reconfirmSubmit}</button>
   </form>
  </details>}
  {error&&<p role="alert">{t.reconfirmError}</p>}
  {busy&&<p role="status">{t.busy}</p>}
 </section>
}

export function SkipReviewForm({skip,lang='zh',submit,back}:ReviewProps){
 const t=skipCopy[lang],id=useId(),[busy,lock]=useState(false),[error,fail]=useState(false)
 const state=skipStateOf(skip),action=state==='DRAFT'?'review':'approve'
 async function send(event:FormEvent<HTMLFormElement>){
  event.preventDefault()
  if(busy||state==='APPROVED')return
  const reason=String(new FormData(event.currentTarget).get('reason')??'').trim()
  if(!reason)return
  lock(true);fail(false)
  try{await submit(action,reason)}catch{fail(true)}finally{lock(false)}
 }
 return <section className="skip-review" aria-labelledby={id}>
  <h2 id={id}>{t.reviewTitle} · {skip.phase}</h2>
  <p role="status">{t.state} · {t.states[state]}</p>
  <dl>
   <dt>{t.digest}</dt><dd><code>{skip.digest}</code></dd>
   <dt>{t.reason}</dt><dd>{skip.reason}</dd>
   <dt>{t.evidence}</dt><EvidenceLine skip={skip}/>
  </dl>
  {state==='APPROVED'?<p>{t.approved}</p>:<form onSubmit={e=>void send(e)} aria-label={t.reviewTitle}>
   <label htmlFor={id+'-reason'}>{t.reviewReason}</label>
   <textarea id={id+'-reason'} name="reason" rows={3} required maxLength={4096} disabled={busy}/>
   <button type="submit" disabled={busy||!action}>{action==='review'?t.reviewSubmit:t.approveSubmit}</button>
  </form>}
  {error&&<p role="alert">{t.reviewError}</p>}
  <button type="button" onClick={back}>{t.back}</button>
  {busy&&<p role="status">{t.busy}</p>}
 </section>
}
