import {copy} from '../../../i18n/v220/W05/index.ts'
type Row={caseId:string,task:string,expected:string,actual:string,state:string,report:string,candidate:string,qa:string}
export function TestEvidence({rows,open,lang='zh'}:{rows:Row[],open:(kind:string,id:string)=>void,lang?:keyof typeof copy}){
 const t=copy[lang]
 return <section><h2>{t[0]}</h2>{!rows.length&&<p>{t[11]}</p>}
 {rows.map((r,i)=><details key={i}><summary>{r.caseId} · {r.candidate} · {r.state}</summary>
 <p>{r.expected} / {r.actual}</p><button onClick={()=>open('task',r.task)}>{t[1]} {r.task}</button>
 <button onClick={()=>open('report',r.report)}>{r.report}</button>
 <button onClick={()=>open('candidate',r.candidate)}>{r.candidate}</button><p>QA · {r.qa}</p></details>)}</section>
}
