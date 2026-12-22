import {useState} from 'react'
import {gate} from '../quality/index.ts'
import type {Release} from '../quality/index.ts'
import {copy,followUpCopy} from '../../../i18n/v220/W05/index.ts'
import type {RuntimeHistoryRow,FollowUpInput} from './model.ts'
type Lang=keyof typeof copy
export function ReleaseGate({value:r,request,lang='zh'}:{value:Release,request:(snapshot:Release)=>Promise<void>,lang?:Lang}){
 const [failed,fail]=useState(false)
 const [sent,mark]=useState(false),t=copy[lang],state=sent?'RECONCILE':gate(r)
 const index={BASELINE:2,PERMIT:3,EVIDENCE:4,RECONCILE:5,READY:6}[state]
 return <section><h2>{r.target} · {r.candidate??r.baseline}</h2>
 {r.candidate&&<><code>{r.tree} / {r.artifact}</code><p>{t[12]} · {r.staged?'✓':'—'}</p></>}
 {state!=='READY'&&<p role="status">{t[index]}</p>}
 <button disabled={state!=='READY'} onClick={()=>{mark(true);if(gate(r)==='READY')void request(structuredClone(r)).catch(()=>fail(true))}}>{t[6]}</button>
 {failed&&<p role="alert">{lang==='en'?'Unconfirmed. Reload to check the original operation.':'未确认，请刷新并核对原操作。'}</p>}
 <h3>{t[13]}</h3><ul>{r.effects.map(x=><li key={x}>{x}</li>)}</ul></section>
}
export function Runtime({live,checks,inspect,lang='zh'}:{live:string,checks:{id:string,healthy:boolean}[],inspect:(operation:string)=>void,lang?:Lang}){
 const t=copy[lang]
 return <section><h2>{t[7]} · {live}</h2>{checks.map(c=><p key={c.id}>{c.id} {c.healthy?'✓':'×'}</p>)}
 {(!checks.length||checks.some(c=>!c.healthy))&&<><button onClick={()=>inspect('recover')}>{t[8]}</button>
 <button onClick={()=>inspect('rollback')}>{t[9]}</button></>}</section>
}

export function FollowUpForm({row,id,busy,error,onSubmit,onCancel,lang='zh'}:{
 row:RuntimeHistoryRow,id:string,busy:boolean,error?:boolean,
 onSubmit:(input:FollowUpInput)=>void,onCancel?:()=>void,lang?:Lang}){
 const t=followUpCopy[lang]
 return <form id={id} className="runtime-followup" aria-label={t.legend}
  onSubmit={e=>{e.preventDefault();const data=new FormData(e.currentTarget)
   onSubmit({canonicalVersion:String(data.get('canonicalVersion')??''),goal:String(data.get('goal')??''),
    acceptance:String(data.get('acceptance')??'')})}}>
  <fieldset disabled={busy}><legend>{t.legend}</legend>
   <p>{t.reference} · <code>source={row.source}</code> · <code>decision={row.decision}</code> · {row.actor} · <time>{row.time}</time></p>
   <label>{t.version}<input name="canonicalVersion" required maxLength={200} autoComplete="off"/></label>
   <label>{t.goal}<textarea name="goal" required maxLength={4096}/></label>
   <label>{t.acceptance}<textarea name="acceptance" required maxLength={4096}/></label>
   <button type="submit" disabled={busy}>{t.submit}</button>
   {onCancel&&<button type="button" disabled={busy} onClick={onCancel}>{t.cancel}</button>}
   {error&&<p role="alert">{t.error}</p>}
  </fieldset>
 </form>
}
