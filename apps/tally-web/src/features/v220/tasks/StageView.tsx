import {useState} from 'react'
import {parseTaskKey} from '../../../../../../packages/tally-contracts/src/index.ts'
import type {Graph,NodeSpec} from './index.ts'
import type {TaskKey} from '../../../../../../packages/tally-contracts/src/index.ts'
import {canRun,layout} from './index.ts'
import type {Status} from './index.ts'
import {labels} from '../../../i18n/v220/W04/index.ts'
type Props={graph:Graph,status:Record<string,Status>,gaps:string[],reviewed:boolean,
 diff?:{digest:string,changes:string[],approved:boolean},lang?:keyof typeof labels,
 open:(k:TaskKey)=>void,chat:()=>void,review:()=>void,
 action:(name:'patch'|'run'|'pause'|'observe',revision:number,key?:TaskKey,pin?:string)=>Promise<void>,reload:()=>Promise<void>}
type Nodes={rows:NodeSpec[][],item:(n:NodeSpec)=>React.ReactNode}
export function SerialList({rows,item}:Nodes){return <ol>{rows.flat().map(n=><li key={n.key.taskId}>{item(n)}</li>)}</ol>}
export function DagCanvas({rows,item}:Nodes){
 const points=new Map<string,{x:number,y:number}>()
 const height=Math.max(...rows.map(r=>r.length))*125
 rows.forEach((row,i)=>row.forEach((n,j)=>points.set(n.key.taskId,{x:10+i*264,y:height*(j+.5)/row.length-52})))
 return <div style={{overflow:'auto'}}><div style={{width:rows.length*264,height,position:'relative'}}>
 <svg aria-hidden="true" width="100%" height={height}>{rows.flat().map(n=>{
  const b=points.get(n.key.taskId)!
  return n.dependsOn.map(k=>{const a=points.get(k.taskId)!
   return <path key={JSON.stringify([k.taskId,n.key.taskId])} d={'M'+(a.x+202)+' '+(a.y+50)+' H'+(b.x-26)+' V'+(b.y+50)+' H'+b.x+' l-7 -4 m7 4 l-7 4'} stroke="currentColor" fill="none"/>})
 })}</svg>{rows.flat().map(n=>{const a=points.get(n.key.taskId)!
 return <article key={n.key.taskId} style={{position:'absolute',left:a.x,top:a.y,border:'1px solid currentColor',padding:8,width:202,height:104,overflow:'auto',boxSizing:'border-box'}}>{item(n)}</article>})}
 </div></div>
}
export function GraphDiff({changes}:{changes:string[]}){return <ul>{changes.map((c,i)=><li key={i}>{c}</li>)}</ul>}
export function StageView(p:Props){
 const [busy,set]=useState(false),[error,fail]=useState(false),t=labels[p.lang??'zh']
 const g=p.graph,ready=p.reviewed&&!p.gaps.length
 const valid=(k:TaskKey)=>parseTaskKey(k).ok&&k.projectId===g.projectId&&k.versionId===g.versionId&&k.phase===g.phase
 if(!g.nodes.every(n=>valid(n.key)&&n.dependsOn.every(valid)))return <p role="alert">{t[8]}</p>
 let view:ReturnType<typeof layout>
 try{view=layout(g.nodes)}catch{return <p role="alert">{t[9]}</p>}
 const {rows,mode}=view
 async function send(name:'patch'|'run'|'pause'|'observe',key?:TaskKey){
  if(busy||error)return
  set(true)
  try{await p.action(name,g.revision,key,name==='patch'?p.diff?.digest:undefined);await p.reload()}catch{fail(true)}finally{set(false)}
 }
 const item=(n:NodeSpec)=>{
  const s=p.status[n.key.taskId]
  return <><button onClick={()=>p.open(n.key)}>{n.key.taskId} · {n.goal}</button>
   <div>{s?.state==='PAUSE_REQUESTED'?t[7]:s?.state??'—'}</div>
   <small>{n.dependsOn.map(k=>k.taskId).join(' + ')} {s?.gaps.join(', ')}</small>
   {s?.observe&&<button disabled={busy||error} onClick={()=>send('observe',n.key)}>{p.lang==='en'?'Check status':'核对状态'}</button>}
   {s?.state==='RUNNING'&&(!s.observe||s.canPause)?<button disabled={busy||error} onClick={()=>send('pause',n.key)}>{t[6]}</button>:
    !s?.observe&&<button disabled={busy||error||!ready||!s||!canRun(s)} onClick={()=>send('run',n.key)}>{t[5]}</button>}</>
 }
 return <section><h2>{g.phase} · r{g.revision}</h2><button onClick={p.chat}>{t[mode==='empty'?0:1]}</button>
 {!p.reviewed&&<button onClick={p.review}>{t[3]}</button>}
 {!!p.gaps.length&&<p role="alert">{t[9]} · {p.gaps.join(', ')}</p>}
 {p.diff&&<details><summary>{t[2]}</summary><GraphDiff changes={p.diff.changes}/>
 <button disabled={!p.diff.approved||!p.diff.digest||busy||error} onClick={()=>send('patch')}>{t[4]}</button></details>}
 {error&&<p role="alert">{t[10]}</p>}
 {mode==='dag'?<DagCanvas rows={rows} item={item}/>:<SerialList rows={rows} item={item}/>}</section>
}
