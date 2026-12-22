import {useState,useEffect,useLayoutEffect,useRef} from 'react'
import type {Http} from '../../../client/http.ts'
import {taskHref,change,initial,loadTasks} from './index.ts'
import type {Filter,Project,Query} from './index.ts'
import './workbench.css'

export type WorkbenchProps={locale?:keyof typeof messages,subject:string,projects:Project[],http:Http,timeZone:string}
import {messages} from '../../../i18n/v220/W03/index.ts'
type Page=Awaited<ReturnType<typeof loadTasks>>
type Result={key:string,page?:Page,error?:string}
function restore(subject:string):Query{
  const saved=history.state?.tallyTasks
  if(saved?.subject!==subject)return initial()
  const q=saved.query
  if(!q||!Array.isArray(q.back)||q.back.some((v:unknown)=>typeof v!=='string')||
    Object.entries(initial()).some(([k,v])=>typeof q[k]!==typeof v))return initial()
  return q
}

export function Workbench(props:WorkbenchProps){
  return <Board key={props.subject} {...props}/>
}
function Board({subject,projects,http,timeZone,locale='zh-CN'}:WorkbenchProps){
  const t=messages[locale],{columns,phases,statuses}=t
  const [query,setQuery]=useState(()=>restore(subject))
  const [answer,setAnswer]=useState<Result>()
  const [reload,retry]=useState(0)
  const list=useRef<HTMLTableElement>(null)
  const versions=projects.find(p=>p.projectId===query.projectId)?.versions??[]
  // Clear data on any authorization or filter change, even before the effect runs.
  const key=JSON.stringify([query,subject,projects,reload,locale,timeZone])
  const current=answer?.key===key?answer:undefined
  const page=current?.page
  useEffect(()=>{
    let active=true
    if(query.projectId&&!projects.some(p=>p.projectId===query.projectId)){
      setQuery(initial())
      return
    }
    if(query.versionId&&!versions.some(v=>v.versionId===query.versionId)){
      setQuery(change(query,'versionId',''))
      return
    }
    loadTasks(path=>http.read(path),query,projects,timeZone).then(page=>{
      if(active)setAnswer({key,page})
    },e=>{
      if(active)setAnswer({key,error:e?.message==='OFFLINE'?t.offline:e?.message==='DATES'?t.dates:t.failure})
    })
    return ()=>{active=false}
  },[key,http])
  useLayoutEffect(()=>{
    if(!query.focus||!page)return
    const link=Array.from(list.current?.querySelectorAll('a')??[]).find(a=>a.hash===query.focus)
    link?.focus({preventScroll:true})
    window.scrollTo(0,query.scroll)
  },[page,query])
  const swap=(next:Query)=>{
    history.replaceState({...history.state,tallyTasks:{subject,query:next}},'')
    setQuery(next)
  }
  function select(field:Filter,label:string,options:Record<string,string>){
    return <label>{label}<select value={query[field]} disabled={field==='versionId'&&!query.projectId}
      onChange={e=>swap(change(query,field,e.target.value))}><option value="">{t.all}</option>
      {Object.entries(options).map(([id,name])=><option value={id} key={id}>{name}</option>)}
    </select></label>
  }
  const fmt=new Intl.DateTimeFormat(locale,{timeZone,dateStyle:'short',timeStyle:'medium',hour12:false})
  return <section className="task-board" aria-label={t.title}>
    <div className="task-filters">
      {select('projectId',columns[0]!,Object.fromEntries(projects.map(p=>[p.projectId,p.name])))}
      {select('versionId',columns[1]!,Object.fromEntries(versions.map(v=>[v.versionId,v.canonicalVersion])))}
      {select('phase',columns[2]!,phases)}{select('status',t.status,statuses)}
      <label>{t.from}<input type="date" value={query.from} onChange={e=>swap(change(query,'from',e.target.value))}/></label>
      <label>{t.until}<input type="date" value={query.until} onChange={e=>swap(change(query,'until',e.target.value))}/></label>
      <button onClick={()=>swap(initial())}>{t.reset}</button>
      <button onClick={()=>retry(n=>n+1)}>{t.refresh}</button>
    </div>
    <p>{t.info} {timeZone}</p>
    {!current&&<p role="status">{t.busy}</p>}
    {current?.error&&<p role="alert">{current.error}</p>}
    {page?.completeness.status==='partial'&&<p role="status">{t.partial}</p>}
    {page&&<>
      <div className="task-grid"><table ref={list}><thead><tr>{columns.map(c=><th key={c} scope="col">{c}</th>)}</tr></thead>
        <tbody>{page.data.map(row=>{
          const href=taskHref(row.key)
          return <tr key={href}>
            <td>{row.projectName}</td><td>{row.canonicalVersion}</td>
            <td>{phases[row.key.phase as keyof typeof phases]}</td>
            <td><a href={href} onClick={()=>{
              history.replaceState({...history.state,tallyTasks:{subject,query:{...query,focus:href,scroll:window.scrollY}}},'')
            }}>{row.name?row.key.taskId+' · '+row.name:row.key.taskId}</a></td>
            <td>{statuses[row.status]}{row.waitingReason&&' · '+row.waitingReason}</td>
            <td>{row.startedAt?fmt.format(new Date(row.startedAt)):'—'}</td>
            <td>{row.completedAt?fmt.format(new Date(row.completedAt)):'—'}</td>
          </tr>
        })}</tbody></table></div>
      {page.data.length===0&&page.completeness.status==='complete'&&<p>{t.empty}</p>}
      <nav aria-label={t.pages}>
        <button disabled={!query.back.length} onClick={()=>swap({...query,cursor:query.back.at(-1)??'',back:query.back.slice(0,-1),focus:'',scroll:0})}>{t.prev}</button>
        <span>{t.page(query.back.length+1)}</span>
        <button disabled={!page.nextCursor} onClick={()=>swap({...query,cursor:page.nextCursor??'',back:[...query.back,query.cursor],focus:'',scroll:0})}>{t.next}</button>
      </nav>
    </>}
  </section>
}
