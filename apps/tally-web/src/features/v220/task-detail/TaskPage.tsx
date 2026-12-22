import {useEffect,useRef,useState} from 'react'
import {copy} from '../../../i18n/v220/W07/index.ts'
import {readPage,safeRef} from './index.ts'
import type {Group,Preview,Row} from './index.ts'
import type {TaskKey} from '../../../../../../packages/tally-contracts/src/index.ts'
type Lang=keyof typeof copy
type Attempt={attemptId:string,status:string,startedAt:string,exitCode:number|null,adapter:string}
type Props={extensions?:React.ReactNode,target:TaskKey,status:string,attempts:Attempt[],lang?:Lang,chat:(key:TaskKey)=>void,edit:(key:TaskKey)=>void,
 load:(id:string,group:Group,cursor:string|null)=>Promise<{rows:Row[],next:string|null}>,open:(row:Row)=>Promise<Preview>}
const groups:Group[]=['logs','commits','context','artifacts']
export function TaskPage(p:Props){
 const t=copy[p.lang??'zh'],k=p.target
 return <article><h2>{k.projectId} / {k.versionId} / {k.phase} / {k.taskId} · {p.status}</h2>
 <button onClick={()=>p.chat(k)}>{t[5]}</button><button onClick={()=>p.edit(k)}>{t[6]}</button>
 {p.extensions}
 <AttemptGroup key={JSON.stringify([k,p.attempts.map(x=>x.attemptId)])} {...p}/></article>
}
export function AttemptGroup({attempts,lang='zh',load,open}:Props){
 const t=copy[lang],[id,select]=useState(attempts[0]?.attemptId),[group,set]=useState<Group>('logs')
 const a=attempts.find(x=>x.attemptId===id)
 if(!a)return <p>{t[9]}</p>
 return <section><h3>{t[8]}</h3>{attempts.map(x=><button key={x.attemptId} aria-pressed={id===x.attemptId}
 onClick={()=>select(x.attemptId)}>{x.attemptId} · {x.status}</button>)}
 <p>{a.startedAt} · {a.adapter} · {a.exitCode??'—'}</p>
 {groups.map((g,i)=><button key={g} aria-pressed={group===g} onClick={()=>set(g)}>{t[i]}</button>)}
 <ResourceViewer key={JSON.stringify([id,group])} id={a.attemptId} group={group} lang={lang} load={load} open={open}/></section>
}
export function ResourceViewer({id,group,lang,load,open}:{id:string,group:Group,lang:Lang}&Pick<Props,'load'|'open'>){
 const [rows,show]=useState<Row[]>([]),[cursor,next]=useState<string|null>(null),[view,preview]=useState<Preview|null>(null)
 const [busy,lock]=useState(true),[error,fail]=useState(false),rev=useRef(0),t=copy[lang]
 async function page(c:string|null){
  const nonce=++rev.current
  lock(true);fail(false);preview(null)
  try{
   const r=await load(id,group,c)
   if(nonce!==rev.current)return
   if(r.next&&r.next===c)throw Error()
   show(readPage(id,group,r.rows));next(r.next)
  }catch{if(nonce===rev.current){fail(true);show([])}}finally{if(nonce===rev.current)lock(false)}
 }
 useEffect(()=>{void page(null);return ()=>{rev.current++}},[id,group])
 useEffect(()=>{if(!view)return;const timer=setTimeout(()=>preview(null),Math.max(0,Math.min(2147483647,view.expires-Date.now())));return ()=>clearTimeout(timer)},[view])
 async function inspect(r:Row){
  const nonce=++rev.current
  fail(false);preview(null)
  try{const p=await open(r);if(!safeRef(r,p))throw Error();if(nonce===rev.current)preview(p)}
  catch{if(nonce===rev.current)fail(true)}
 }
 return <section aria-busy={busy}>{error?<p role="alert">{t[7]}</p>:busy?<p>{t[10]}</p>:!rows.length?<p>{t[9]}</p>:null}
 <ul>{rows.map((r,i)=><li key={i}>{r.stream} {r.seq} {r.commit}
 {r.refId?<button disabled={busy} onClick={()=>inspect(r)}>{r.label}</button>:r.label}</li>)}</ul>
 {cursor&&<button disabled={busy} onClick={()=>page(cursor)}>{t[4]}</button>}
 {view&&view.expires>Date.now()&&(view.kind==='link'?<a href={view.value} target="_blank" rel="noopener noreferrer">{t[11]}</a>:<pre>{view.value}</pre>)}</section>
}
