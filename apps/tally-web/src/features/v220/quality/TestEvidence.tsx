import {useState} from 'react'
import {copy} from '../../../i18n/v220/W05/index.ts'
type Row={caseId:string,task:string,expected:string,actual:string,state:string,report:string,candidate:string,qa:string}
export function TestEvidence({rows,open,decide,lang='zh'}:{decide?:(row:Row,action:'return'|'requestAcceptance',reason:string)=>Promise<void>,rows:Row[],open:(kind:string,id:string)=>void,lang?:keyof typeof copy}){
 const t=copy[lang],[reply,set]=useState('')
 async function submit(row:Row,action:'return'|'requestAcceptance'){
  const reason=window.prompt(lang==='en'?'Reason and evidence':'原因及证据')?.trim()
  if(!reason||!decide)return
  set('…')
  try{await decide(row,action,reason);set(lang==='en'?'Request recorded':'申请已记录')}
  catch{set(lang==='en'?'Unconfirmed. Check the report.':'申请未确认，请核对报告。')}
 }
 return <section><h2>{t[0]}</h2>{!rows.length&&<p>{t[11]}</p>}
 {rows.map((r,i)=><details key={i}><summary>{r.caseId} · {r.candidate} · {r.state}</summary>
 <p>{r.expected} / {r.actual}</p><button onClick={()=>open('task',r.task)}>{t[1]} {r.task}</button>
 <button onClick={()=>open('report',r.report)}>{r.report}</button>
 <button onClick={()=>open('candidate',r.candidate)}>{r.candidate}</button><p>QA · {r.qa}</p>
 {decide&&r.candidate&&r.report&&<fieldset disabled={!!reply}>
 <button onClick={()=>submit(r,'return')}>{lang==='en'?'Return defect':'退回缺陷'}</button>
 <button onClick={()=>submit(r,'requestAcceptance')}>{lang==='en'?'Request acceptance':'申请验收'}</button></fieldset>}
 </details>)}<p role="status">{reply}</p></section>
}
