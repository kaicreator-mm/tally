import {copy} from '../../../i18n/v220/W05/index.ts'
export function Governance({rows,open,lang='zh'}:{rows:{source:string,decision:string,actor:string,time:string}[],open:(ref:string)=>void,lang?:keyof typeof copy}){
 return <section><h2>{copy[lang][10]}</h2><ol>{rows.map((r,i)=><li key={i}><time>{r.time}</time> · {r.actor} · {r.decision}
 <button onClick={()=>open(r.source)}>{r.source}</button></li>)}</ol></section>
}
