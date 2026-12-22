import {useState} from 'react'
import {copy,followUpCopy} from '../../../i18n/v220/W05/index.ts'
import {FollowUpForm} from '../delivery/index.tsx'
import type {RuntimeHistoryRow,FollowUpInput} from '../delivery/model.ts'
export function Governance({rows,open,followUp,lang='zh'}:{
 rows:RuntimeHistoryRow[],open:(ref:string)=>void,
 followUp?:(row:RuntimeHistoryRow,input:FollowUpInput)=>Promise<void>,
 lang?:keyof typeof copy}){
 const [active,setActive]=useState<number|null>(null),[busy,lock]=useState(false),[failed,fail]=useState(false)
 const t=copy[lang],f=followUpCopy[lang]
 return <section><h2>{t[10]}</h2><ol>{rows.map((r,i)=>{
  const id='runtime-follow-up-'+i
  return <li key={i}><time>{r.time}</time> · {r.actor} · {r.decision}
   <button type="button" onClick={()=>open(r.source)}>{r.source}</button>
   {followUp&&<>
    <button type="button" aria-expanded={active===i} aria-controls={id}
     onClick={()=>{fail(false);setActive(active===i?null:i)}}>{f.create}</button>
    {active===i&&<FollowUpForm row={r} id={id} lang={lang} busy={busy} error={failed}
     onCancel={()=>{fail(false);setActive(null)}}
     onSubmit={async input=>{
      lock(true);fail(false)
      try{await followUp(r,input);setActive(null)}
      catch{fail(true)}
      finally{lock(false)}
     }}/>}
   </>}
  </li>
 })}</ol></section>
}
