import {FilterBar} from '../shared/FilterBar.tsx'
import {Pending} from '../shared/Feedback.tsx'
import {useEffect,useId,useRef,useState} from 'react'
import {copy} from '../../../i18n/v220/W07/index.ts'
import {readPage,safeRef,numberAttempts} from './index.ts'
import type {Group,Preview,Row} from './index.ts'
import {TaskHandoff} from './TaskHandoff.tsx'
import type {TaskHandoffOptions} from './TaskHandoff.tsx'
import type {TaskKey} from '../../../../../../packages/tally-contracts/src/index.ts'
type Lang=keyof typeof copy
type Attempt={attemptId:string,status:string,startedAt:string,exitCode:number|null,adapter?:string,
  attemptNo?:number,endedAt?:string|null,executor?:{adapterId?:string}}
export type TaskPageProps={extensions?:React.ReactNode,target:TaskKey,status:string,attempts:Attempt[],lang?:Lang,chat:(key:TaskKey)=>void,edit:(key:TaskKey)=>void,
 load:(id:string,group:Group,cursor:string|null)=>Promise<{rows:Row[],next:string|null}>,open:(row:Row)=>Promise<Preview>,standaloneHandoff?:boolean,handoff?:TaskHandoffOptions}
type Props=TaskPageProps
const groups:Group[]=['logs','commits','context','artifacts']
export function TaskPage(p:Props){
 const t=copy[p.lang??'zh'],k=p.target
 return <article className="ux-task"><h2>{k.projectId} / {k.versionId} / {k.phase} / {k.taskId} · {p.status}</h2>
 <button type="button" onClick={()=>p.chat(k)}>{t[5]}</button><button type="button" onClick={()=>p.edit(k)}>{t[6]}</button>
 {p.extensions}
 <AttemptGroup key={JSON.stringify([k,p.attempts.map(x=>x.attemptId)])} {...p}/>
 {!p.standaloneHandoff&&<TaskHandoff target={k} lang={p.lang??'zh'} {...(p.handoff?{options:p.handoff}:{})}/>}</article>
}
export function AttemptGroup({attempts,lang='zh',load,open}:Props){
 const t=copy[lang]
 const numbered=numberAttempts(attempts)
 const current=numbered.find(x=>x.current)?.attempt.attemptId??attempts[0]?.attemptId
 const [id,select]=useState(current),[group,set]=useState<Group>('logs')
 const base=useId()
 const entry=numbered.find(x=>x.attempt.attemptId===id)??numbered.find(x=>x.current)??numbered[0]
 if(!entry)return <p>{t[9]}</p>
 const a=entry.attempt
 const titleId=base+'-attempts',tabId=(g:Group)=>base+'-tab-'+g,panelId=base+'-panel'
 const label=(x:Attempt,number:number,current:boolean)=>`${t[19]} ${number} · ${current?t[12]:t[13]} · ${x.attemptId} · ${x.status}`
 const tabsKey=(e:React.KeyboardEvent<HTMLDivElement>)=>{
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return
  e.preventDefault()
  const at=groups.indexOf(group)
  const next=e.key==='Home'?0:e.key==='End'?groups.length-1
   :e.key==='ArrowLeft'?(at-1+groups.length)%groups.length:(at+1)%groups.length
  set(groups[next]!)
  e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
 }
 return <section className="attempt-group" aria-labelledby={titleId}>
  <h3 id={titleId}>{t[8]}</h3>
  <div role="group" aria-label={t[8]} className="attempt-switch">{numbered.map(x=>
   <button key={x.attempt.attemptId} type="button" aria-pressed={id===x.attempt.attemptId}
    onClick={()=>select(x.attempt.attemptId)}>{label(x.attempt,x.number,x.current)}</button>)}</div>
  <dl className="attempt-meta">
   <div><dt>{t[14]}</dt><dd>{a.startedAt||'—'}</dd></div>
   <div><dt>{t[15]}</dt><dd>{a.endedAt??'—'}</dd></div>
   <div><dt>{t[16]}</dt><dd>{a.adapter||a.executor?.adapterId||'—'}</dd></div>
   <div><dt>{t[17]}</dt><dd>{a.exitCode??'—'}</dd></div>
  </dl>
  <div role="tablist" aria-label={t[18]} className="resource-tabs" onKeyDown={tabsKey}>{groups.map((g,i)=>
   <button key={g} type="button" role="tab" id={tabId(g)} aria-selected={group===g} aria-controls={panelId}
    tabIndex={group===g?0:-1} onClick={()=>set(g)}>{t[i]}</button>)}</div>
  <div role="tabpanel" id={panelId} aria-labelledby={tabId(group)} className="resource-panel">
   <ResourceViewer key={JSON.stringify([a.attemptId,group])} id={a.attemptId} group={group} lang={lang} load={load} open={open}/>
  </div>
 </section>
}
export function ResourceViewer({id,group,lang,load,open}:{id:string,group:Group,lang:Lang}&Pick<Props,'load'|'open'>){
 const [query,search]=useState('')
 const [failedPage,retry]=useState<string|null|undefined>()
 const [rows,show]=useState<Row[]>([]),[cursor,next]=useState<string|null>(null),[view,preview]=useState<Preview|null>(null)
 const [busy,lock]=useState(true),[error,fail]=useState(false),rev=useRef(0),t=copy[lang]
 async function page(c:string|null){
  const nonce=++rev.current
  lock(true);fail(false);preview(null);retry(undefined)
  try{
   const r=await load(id,group,c)
   if(nonce!==rev.current)return
   if(r.next&&r.next===c)throw Error()
   show(readPage(id,group,r.rows));next(r.next);search('')
  }catch{if(nonce===rev.current){fail(true);retry(c)}}finally{if(nonce===rev.current)lock(false)}
 }
 useEffect(()=>{void page(null);return ()=>{rev.current++}},[id,group])
 useEffect(()=>{if(!view)return;const timer=setTimeout(()=>preview(null),Math.max(0,Math.min(2147483647,view.expires-Date.now())));return ()=>clearTimeout(timer)},[view])
 async function inspect(r:Row){
  const nonce=++rev.current
  lock(true);fail(false);preview(null);retry(undefined)
  try{const p=await open(r);if(!safeRef(r,p))throw Error();if(nonce===rev.current)preview(p)}
  catch{if(nonce===rev.current)fail(true)}finally{if(nonce===rev.current)lock(false)}
 }
 const en=lang==='en',needle=query.trim().toLowerCase()
 const visible=rows.filter(r=>[r.label,r.stream,r.seq,r.commit,r.kind].join(' ').toLowerCase().includes(needle))
 return <section aria-busy={busy}>
 {error?<p role="alert">{t[7]} {failedPage!==undefined&&<button onClick={()=>page(failedPage)}>{en?'Retry page':'重试读取'}</button>}</p>:busy?<Pending label={t[10]}/>:!rows.length?<p>{t[9]}</p>:null}
 {rows.length>0&&<FilterBar en={en} label={en?'Search this page':'搜索本页记录'} hint={en?'Label, stream, sequence or commit':'名称、输出流、序号或提交'}
  query={query} change={q=>{if(!busy){search(q);preview(null)}}} count={visible.length} total={rows.length}/>}
 <ul>{visible.map((r,i)=><li key={i}>{r.stream} {r.seq} {r.commit}
 {r.refId?<button type="button" disabled={busy} onClick={()=>inspect(r)}>{r.label}</button>:r.label}</li>)}</ul>
 {cursor&&failedPage===undefined&&<button type="button" disabled={busy} onClick={()=>page(cursor)}>{t[4]}</button>}
 {view&&view.expires>Date.now()&&(view.kind==='link'?<a href={view.value} target="_blank" rel="noopener noreferrer">{t[11]}</a>:<pre>{view.value}</pre>)}</section>
}
