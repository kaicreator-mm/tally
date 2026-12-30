import {overview} from './overview.ts'
type Metric={id:string,label:string,count:number}
export function Overview({en,label,items,selected,choose}:{en:boolean,label:string,items:Metric[],selected?:string,choose?:(id:string)=>void}){
 const {number}=overview(en)
 return <div className="ux-overview" role="group" aria-label={label}>
  {items.map(({id,label,count})=>{
   const body=<><span>{label}</span><strong>{number(count)}</strong></>
   return choose?<button key={id} type="button" aria-pressed={selected===id} onClick={()=>choose(id)}>{body}</button>:<div key={id}>{body}</div>
  })}
 </div>
}
