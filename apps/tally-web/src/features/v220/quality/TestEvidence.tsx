import {useId,useState} from 'react'
import {copy} from '../../../i18n/v220/W05/index.ts'
type Row={caseId:string,task:string,expected:string,actual:string,state:string,report:string,candidate:string,qa:string}
export type DecisionAction='return'|'requestAcceptance'
type Lang=keyof typeof copy
type DecisionFormProps={id?:string,action:DecisionAction,lang?:Lang,reason:string,onReason:(value:string)=>void,
  onSubmit:()=>void,onCancel:()=>void,busy:boolean}
export function DecisionForm({id,action,lang='zh',reason,onReason,onSubmit,onCancel,busy}:DecisionFormProps){
 const t=copy[lang],generated=useId(),fieldId=id??generated
 const actionLabel=action==='return'?t[18]:t[19]
 return <form className="decision-form" onSubmit={e=>{e.preventDefault();onSubmit()}}>
  <label htmlFor={fieldId}>{actionLabel+' · '+t[14]}</label>
  <textarea id={fieldId} name="reason" rows={3} required maxLength={4096} value={reason} disabled={busy}
   onChange={e=>onReason(e.target.value)}/>
  <div className="form-actions">
   <button type="submit" disabled={busy||!reason.trim()}>{action==='return'?t[15]:t[16]}</button>
   <button type="button" disabled={busy} onClick={onCancel}>{t[17]}</button>
  </div>
 </form>
}
type Reply={index:number,text:string,ok:boolean}
export function TestEvidence({rows,open,decide,lang='zh'}:{decide?:(row:Row,action:DecisionAction,reason:string)=>Promise<void>,rows:Row[],open:(kind:string,id:string)=>void,lang?:Lang}){
 const t=copy[lang],base=useId()
 const [selected,setSelected]=useState<{index:number,action:DecisionAction}|null>(null)
 const [reason,setReason]=useState(''),[reply,setReply]=useState<Reply|null>(null),[busy,setBusy]=useState(false)
 function choose(index:number,action:DecisionAction){
  if(busy)return
  setSelected({index,action});setReason('');setReply(null)
 }
 async function submit(row:Row,index:number,action:DecisionAction){
  const clean=reason.trim()
  if(!clean||!decide||busy)return
  setBusy(true);setReply(null)
  try{
   await decide(row,action,clean)
   setSelected(null);setReason('')
   setReply({index,text:t[20],ok:true})
  }catch{setReply({index,text:t[21],ok:false})}finally{setBusy(false)}
 }
 return <section className="test-evidence"><h2>{t[0]}</h2>{!rows.length&&<p>{t[11]}</p>}
 {rows.map((r,i)=><details key={i} className="evidence-row"><summary>{r.caseId+' · '+r.candidate+' · '+r.state}</summary>
 <p>{r.expected+' / '+r.actual}</p><button type="button" onClick={()=>open('task',r.task)}>{t[1]+' '+r.task}</button>
 <button type="button" onClick={()=>open('report',r.report)}>{r.report}</button>
 <button type="button" onClick={()=>open('candidate',r.candidate)}>{r.candidate}</button><p>{'QA · '+r.qa}</p>
 {decide&&r.candidate&&r.report&&<>
  <div className="qa-actions" role="group" aria-label={r.caseId}>
   <button type="button" disabled={busy} aria-expanded={selected?.index===i&&selected.action==='return'} aria-controls={base+'-'+i+'-reason'}
    onClick={()=>choose(i,'return')}>{t[18]}</button>
   <button type="button" disabled={busy} aria-expanded={selected?.index===i&&selected.action==='requestAcceptance'} aria-controls={base+'-'+i+'-reason'}
    onClick={()=>choose(i,'requestAcceptance')}>{t[19]}</button>
  </div>
  {selected?.index===i&&<DecisionForm id={base+'-'+i+'-reason'} action={selected.action} lang={lang}
   reason={reason} onReason={setReason} busy={busy} onSubmit={()=>void submit(r,i,selected.action)} onCancel={()=>{setSelected(null);setReason('')}}/>}
 </>}
 </details>)}<p role="status" aria-live="polite">{reply?.text??''}</p></section>
}
