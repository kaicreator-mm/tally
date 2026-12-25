import {useState,useEffect,useLayoutEffect,useRef} from 'react'
import type {Http} from '../../../client/http.ts'
import {messages} from '../../../i18n/v220/W03/index.ts'
import {taskHref,change,initial,loadTasks,countTasks,completedAtFor,taskStatusText} from './index.ts'
import type {Filter,Project,Query,Row} from './index.ts'
import {DataTable} from '../list/index.ts'
import type {Column} from '../list/index.ts'
import {ContinuityResume} from '../continuity/Resume.tsx'
import type {ContinuityResumeProps} from '../continuity/Resume.tsx'
import './workbench.css'

export type WorkbenchProps={locale?:keyof typeof messages,subject:string,projects:Project[],http:Http,timeZone:string,continuity?:ContinuityResumeProps|null}
type Page=Awaited<ReturnType<typeof loadTasks>>
type Result={key:string,page?:Page,error?:string,total?:number,overall?:number}
function restore(subject:string):Query{
  const saved=history.state?.tallyTasks
  if(saved?.subject!==subject)return initial()
  const q=saved.query
  if(!q||!Array.isArray(q.back)||q.back.some((v:unknown)=>typeof v!=='string')||
    Object.entries(initial()).some(([k,v])=>typeof q[k]!==typeof v))return initial()
  return q
}

export function Workbench(props:WorkbenchProps){
  if(!props.continuity)return <Board key={props.subject} {...props}/>
  const c=props.continuity
  const key=JSON.stringify([c.scope?.projectId??c.projectId??'',c.scope?.versionId??c.versionId??''])
  return <><ContinuityResume key={key} {...c} lang={c.lang??props.locale??'zh-CN'}/><Board key={props.subject} {...props}/></>
}
type ResultsProps={page:Page,query:Query,locale?:keyof typeof messages,timeZone:string,total:number|null,overall?:number|null,
  tableRef?:React.RefObject<HTMLTableElement>,onOpen?:(href:string)=>void,onSwap?:(next:Query)=>void}
export function TaskResults({page,query,locale='zh-CN',timeZone,total,overall,tableRef,onOpen,onSwap}:ResultsProps){
  const t=messages[locale]
  const fmt=new Intl.DateTimeFormat(locale,{timeZone,dateStyle:'short',timeStyle:'medium',hour12:false})
  const columns:Column<Row>[]=[
    {key:'project',header:t.columns[0]!,cell:row=>row.projectName},
    {key:'version',header:t.columns[1]!,cell:row=>row.canonicalVersion},
    {key:'phase',header:t.columns[2]!,cell:row=>t.phases[row.key.phase as keyof typeof t.phases]},
    {key:'task',header:t.columns[3]!,wrap:true,cell:row=>{
      const href=taskHref(row.key)
      return <a href={href} onClick={()=>onOpen?.(href)}>{row.name?row.key.taskId+' · '+row.name:row.key.taskId}</a>}},
    {key:'status',header:t.columns[4]!,cell:row=>
      <span className={'task-status task-status-'+row.status.toLowerCase()}>{taskStatusText(row,locale)}</span>},
    {key:'started',header:t.columns[5]!,cell:row=>row.startedAt?fmt.format(new Date(row.startedAt)):'—'},
    {key:'completed',header:t.columns[6]!,cell:row=>{const done=completedAtFor(row);return done?fmt.format(new Date(done)):'—'}},
  ]
  return <>
    <p className="task-count" role="status">{t.count(total,overall===undefined?total:overall)}</p>
    <DataTable rows={page.data} columns={columns} rowKey={row=>taskHref(row.key)} className="task-grid" tableRef={tableRef}
      empty={page.completeness.status==='complete'?t.empty:undefined}/>
    <nav aria-label={t.pages}>
      <button type="button" disabled={!query.back.length} onClick={()=>onSwap?.({
        ...query,cursor:query.back.at(-1)??'',back:query.back.slice(0,-1),focus:'',scroll:0
      })}>{t.prev}</button>
      <span>{t.page(query.back.length+1)}</span>
      <button type="button" disabled={!page.nextCursor} onClick={()=>onSwap?.({
        ...query,cursor:page.nextCursor??'',back:[...query.back,query.cursor],focus:'',scroll:0
      })}>{t.next}</button>
    </nav>
  </>
}
function Board({subject,projects,http,timeZone,locale='zh-CN'}:WorkbenchProps){
  const t=messages[locale],{columns,phases,statuses}=t
  const [query,setQuery]=useState(()=>restore(subject))
  const [answer,setAnswer]=useState<Result>()
  const [reload,retry]=useState(0)
  const list=useRef<HTMLTableElement>(null)
  const totals=useRef(new Map<string,number>())
  const versions=projects.find(p=>p.projectId===query.projectId)?.versions??[]
  // Clear data on any authorization or filter change, even before the effect runs.
  const key=JSON.stringify([query,subject,projects,reload,locale,timeZone])
  const filterKey=JSON.stringify([query.projectId,query.versionId,query.phase,query.status,query.from,query.until,
    subject,projects,reload,locale,timeZone])
  const overallKey=JSON.stringify([subject,projects,reload,locale,timeZone])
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
    const read=(path:string)=>http.read(path)
    loadTasks(read,query,projects,timeZone).then(page=>{
      if(!active)return
      let total=totals.current.get(filterKey)
      if(total===undefined&&!page.nextCursor&&query.back.length===0&&!query.cursor){
        total=page.data.length
        totals.current.set(filterKey,total)
      }
      if(total!==undefined&&!totals.current.has(overallKey)&&
        ![query.projectId,query.versionId,query.phase,query.status,query.from,query.until].some(Boolean))totals.current.set(overallKey,total)
      setAnswer({key,page,total,overall:totals.current.get(overallKey)})
      if(total===undefined){
        countTasks(read,{...query,cursor:'',back:[],focus:'',scroll:0},projects,timeZone).then(count=>{
          if(!active)return
          totals.current.set(filterKey,count)
          setAnswer(a=>a?.key===key?{...a,total:count}:a)
        },()=>{/* total stays unknown; the count shows an ellipsis rather than a guessed value */})
      }
      if(!totals.current.has(overallKey)){
        countTasks(read,initial(),projects,timeZone).then(count=>{
          if(!active)return
          totals.current.set(overallKey,count)
          setAnswer(a=>a?.key===key?{...a,overall:count}:a)
        },()=>{/* an unknown denominator is never replaced with the current page size */})
      }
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
  const openRow=(href:string)=>{
    history.replaceState({...history.state,tallyTasks:{subject,query:{...query,focus:href,scroll:window.scrollY}}},'')
  }
  return <section className="task-board" aria-label={t.title}>
    <div className="task-filters">
      {select('projectId',columns[0]!,Object.fromEntries(projects.map(p=>[p.projectId,p.name])))}
      {select('versionId',columns[1]!,Object.fromEntries(versions.map(v=>[v.versionId,v.canonicalVersion])))}
      {select('phase',columns[2]!,phases)}{select('status',t.status,statuses)}
      <label>{t.from}<input type="date" value={query.from} onChange={e=>swap(change(query,'from',e.target.value))}/></label>
      <label>{t.until}<input type="date" value={query.until} onChange={e=>swap(change(query,'until',e.target.value))}/></label>
      <div className="task-tools">
        <button type="button" onClick={()=>swap(initial())}>{t.reset}</button>
        <button type="button" onClick={()=>retry(n=>n+1)}>{t.refresh}</button>
      </div>
    </div>
    <p>{t.info} {timeZone}</p>
    {!current&&<p role="status">{t.busy}</p>}
    {current?.error&&<p role="alert">{current.error}</p>}
    {page?.completeness.status==='partial'&&<p role="status">{t.partial}</p>}
    {page&&<TaskResults page={page} query={query} locale={locale} timeZone={timeZone}
      total={current?.total??null} overall={current?.overall??null} tableRef={list} onOpen={openRow} onSwap={swap}/>}
  </section>
}
