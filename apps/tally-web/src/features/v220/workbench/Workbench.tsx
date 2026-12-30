import {Overview} from '../shared/Overview.tsx'
import {overview} from '../shared/overview.ts'
import {Pending} from '../shared/Feedback.tsx'
import {useState,useEffect,useLayoutEffect,useRef} from 'react'
import type {Http} from '../../../client/http.ts'
import {messages} from '../../../i18n/v220/W03/index.ts'
import {taskHref,change,initial,loadTasks,countTasks,completedAtFor,taskStatusText} from './index.ts'
import type {Filter,Project,Query,Row} from './index.ts'
import {DataTable} from '../list/index.ts'
import type {Column} from '../list/index.ts'
import {formatLocation} from '../../../shell/route-port.ts'
import {collection} from '../../../elements/r7/ui/collection.mjs'
import './workbench.css'

export type WorkbenchProps={locale?:keyof typeof messages,subject:string,projects:Project[],http:Http,timeZone:string,stage?:string,projectId?:string,versionId?:string,
 branchScope?:{repoId?:string,ref?:string},onScope?:(project:string,version:string)=>void,onNew?:()=>void}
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
  return <Board key={JSON.stringify([props.subject,props.stage,props.projectId,props.versionId])} {...props}/>
}
type ResultsProps={branchScope?:WorkbenchProps['branchScope'],page:Page,query:Query,locale?:keyof typeof messages,timeZone:string,total:number|null,overall?:number|null,
  tableRef?:React.RefObject<HTMLTableElement>,onOpen?:(href:string)=>void,onSwap?:(next:Query)=>void}
export function TaskResults({branchScope,page,query,locale='zh-CN',timeZone,total,overall,tableRef,onOpen,onSwap}:ResultsProps){
  const t=messages[locale],{text}=overview(locale==='en')
  const fmt=new Intl.DateTimeFormat(locale,{timeZone,dateStyle:'short',timeStyle:'medium',hour12:false})
  const columns:Column<Row>[]=[
    {key:'project',header:t.columns[0]!,cell:row=>row.projectName},
    {key:'version',header:t.columns[1]!,cell:row=>row.canonicalVersion},
    {key:'phase',header:t.columns[2]!,cell:row=>t.phases[row.key.phase as keyof typeof t.phases]},
    {key:'task',header:t.columns[3]!,wrap:true,cell:row=>{
      const href=taskHref(row.key,branchScope)
      return <a href={href} onClick={()=>onOpen?.(href)}>{row.name?row.key.taskId+' · '+row.name:row.key.taskId}</a>}},
    {key:'status',header:t.columns[4]!,cell:row=>
      <span className={'task-status task-status-'+row.status.toLowerCase()}>{taskStatusText(row,locale)}</span>},
    {key:'started',header:t.columns[5]!,cell:row=>row.startedAt?fmt.format(new Date(row.startedAt)):'—'},
    {key:'completed',header:t.columns[6]!,cell:row=>{const done=completedAtFor(row);return done?fmt.format(new Date(done)):'—'}},
  ]
  return <>
    {query.todo&&page.data.length>0&&<Overview en={locale==='en'} label={text('page')} items={[
     {id:'page',label:text('page'),count:page.data.length},
     {id:'waiting',label:text('waiting'),count:page.data.filter(r=>r.status==='REQUESTED').length},
     {id:'failed',label:text('failed'),count:page.data.filter(r=>r.status==='FAILED').length}
    ]}/>}
    <p className="task-count" role="status">{t.count(total,overall===undefined?total:overall)}</p>
    <DataTable rows={page.data} columns={query.todo?columns.slice(0,5):columns} rowKey={row=>taskHref(row.key)} className="task-grid" tableRef={tableRef}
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
function Board({subject,projects,http,timeZone,stage,projectId='',versionId='',onScope,onNew,branchScope,locale='zh-CN'}:WorkbenchProps){
  const t=messages[locale],{columns,phases,statuses}=t
  const identity=JSON.stringify([subject,stage,projectId,versionId])
  const defaults=()=>({...initial(),phase:stage??'',projectId:stage?projectId:'',versionId:stage?versionId:'',todo:stage?'':'1'})
  const [query,setQuery]=useState(()=>{
    const saved=restore(identity)
    return {...saved,phase:stage??saved.phase,projectId:stage?projectId:saved.projectId,versionId:stage?versionId:saved.versionId,todo:stage?'':'1'}
  })
  const [text,edit]=useState(query.search)
  const [requests]=useState(collection)
  const [answer,setAnswer]=useState<Result>()
  const [reload,retry]=useState(0)
  const search=useRef<HTMLInputElement>(null)
  const dates=useRef<HTMLDetailsElement>(null)
  const list=useRef<HTMLTableElement>(null)
  const totals=useRef(new Map<string,number>())
  const versions=projects.find(p=>p.projectId===query.projectId)?.versions??[]
  // Clear data on any authorization or filter change, even before the effect runs.
  const key=JSON.stringify([query,subject,projects,reload,locale,timeZone])
  const filterKey=JSON.stringify([query.search,query.projectId,query.versionId,query.phase,query.status,query.from,query.until,
    subject,projects,reload,locale,timeZone])
  const overallKey=JSON.stringify([subject,projects,reload,locale,timeZone])
  const current=answer?.key===key?answer:undefined
  const page=current?.page
  useEffect(()=>{
    requests.reset({scope:'tasks',authEpoch:subject,filter:key,sort:'host',timeZone,size:200,snapshot:null})
    const token=requests.request()
    let active=true
    if(query.projectId&&!projects.some(p=>p.projectId===query.projectId)){
      setQuery(defaults())
      return
    }
    if(query.versionId&&!versions.some(v=>v.versionId===query.versionId)){
      setQuery(change(query,'versionId',''))
      return
    }
    const read=(path:string)=>http.read(path)
    loadTasks(read,query,projects,timeZone).then(page=>{
      if(!active)return
      if(!requests.accept(token,{kind:'cursor',snapshot:null,next:page.nextCursor??null,
        rows:page.data.map((row,i)=>({id:String(i),row}))}))return
      const filtered=requests.request('filteredCount'),authorized=requests.request('authorizedCount')
      let total=totals.current.get(filterKey)
      if(total===undefined&&!page.nextCursor&&query.back.length===0&&!query.cursor){
        total=page.data.length
        totals.current.set(filterKey,total)
      }
      if(total!==undefined&&!totals.current.has(overallKey)&&
        ![query.search,query.projectId,query.versionId,query.phase,query.status,query.from,query.until].some(Boolean))totals.current.set(overallKey,total)
      setAnswer({key,page,total,overall:totals.current.get(overallKey)})
      if(total===undefined){
        countTasks(read,{...query,cursor:'',back:[],focus:'',scroll:0},projects,timeZone).then(count=>{
          if(!active||!requests.accept(filtered,count))return
          totals.current.set(filterKey,count)
          setAnswer(a=>a?.key===key?{...a,total:count}:a)
        },()=>{/* total stays unknown; the count shows an ellipsis rather than a guessed value */})
      }
      if(!totals.current.has(overallKey)){
        countTasks(read,defaults(),projects,timeZone).then(count=>{
          if(!active||!requests.accept(authorized,count))return
          totals.current.set(overallKey,count)
          setAnswer(a=>a?.key===key?{...a,overall:count}:a)
        },()=>{/* an unknown denominator is never replaced with the current page size */})
      }
    }).catch(e=>{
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
    history.replaceState({...history.state,tallyTasks:{subject:identity,query:next}},'')
    setQuery(next)
  }
  function select(field:Filter,label:string,options:Record<string,string>){
    return <label>{label}<select value={query[field]} disabled={field==='versionId'&&!query.projectId}
      onChange={e=>{
        const next=change(query,field,e.target.value)
        if(stage&&onScope&&(field==='projectId'||field==='versionId'))onScope(next.projectId,next.versionId)
        else swap(next)
      }}><option value="">{t.all}</option>
      {Object.entries(options).map(([id,name])=><option value={id} key={id}>{name}</option>)}
    </select></label>
  }
  const openRow=(href:string)=>{
    history.replaceState({...history.state,tallyTasks:{subject:identity,query:{...query,focus:href,scroll:window.scrollY}}},'')
  }
  const link={projectId,versionId,...branchScope}
  const en=locale==='en'
  return <section className="task-board" aria-label={stage?t.phases[stage as keyof typeof t.phases]:t.title}>
    <form className="task-filters r9-tools" onSubmit={e=>{e.preventDefault();swap(change(query,'search',text.trim()))}}>
      {select('projectId',columns[0]!,Object.fromEntries(projects.map(p=>[p.projectId,p.name])))}
      {select('versionId',columns[1]!,Object.fromEntries(versions.map(v=>[v.versionId,v.canonicalVersion])))}
      {!stage&&select('phase',columns[2]!,phases)}{select('status',t.status,stage?statuses:{REQUESTED:statuses.REQUESTED,FAILED:statuses.FAILED})}
      <details className="r9-dates" ref={dates} onKeyDown={e=>{
       if(e.key==='Escape'&&dates.current?.open){
        e.preventDefault();e.stopPropagation();dates.current.open=false;dates.current.querySelector('summary')?.focus()
       }
      }}>
       <summary>{en?'Dates':'日期'}{query.from||query.until?' •':''}</summary>
       <div><label>{t.from}<input type="date" value={query.from} onChange={e=>swap(change(query,'from',e.target.value))}/></label>
      <label>{t.until}<input type="date" value={query.until} onChange={e=>swap(change(query,'until',e.target.value))}/></label>
      </div></details>
      <div className="task-tools">
        <button type="button" onClick={()=>{edit('');if(dates.current)dates.current.open=false;swap(defaults());search.current?.focus()}}>{t.reset}</button>
        <button type="button" onClick={()=>retry(n=>n+1)}>{t.refresh}</button>
      </div>
      {stage&&<div className="r9-actions">
        {stage==='implementation'&&versionId&&onNew&&<button type="button" onClick={onNew}>{en?'Plan task':'新建任务'}</button>}
        {stage==='implementation'&&<a className="r9-action" href={formatLocation({page:'handoff',...link})}>{en?'Task handoff':'任务交接'}</a>}
        {projectId&&versionId&&<a className="r9-action" href={formatLocation({page:stage,...link})+'&view=dag'}>{en?'Task DAG':'任务 DAG'}</a>}
      </div>}
      <div className="r9-search">
       <input ref={search} type="search" maxLength={200} aria-label={locale==='en'?'Find tasks':'搜索任务'} value={text} onChange={e=>edit(e.target.value)} placeholder={locale==='en'?'Task or project':'任务或项目'}/>
       <button type="submit">{locale==='en'?'Search':'搜索'}</button>
      </div>
    </form>
    {(query.from||query.until)&&<p className="list-hint">{overview(en).text('date')} · {query.from||'…'} – {query.until||'…'} · {timeZone}</p>}
    {!current&&<Pending label={t.busy}/>}
    {current?.error&&<p role="alert">{current.error} {current.error!==t.dates&&<button type="button" onClick={()=>retry(n=>n+1)}>{overview(en).text('retry')}</button>}</p>}
    {page?.completeness.status==='partial'&&<p role="status">{t.partial}</p>}
    {page&&<TaskResults branchScope={stage&&projectId&&versionId?branchScope:undefined} page={page} query={query} locale={locale} timeZone={timeZone}
      total={current?.total??null} overall={current?.overall??null} tableRef={list} onOpen={openRow} onSwap={swap}/>}
  </section>
}
