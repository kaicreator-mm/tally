import {ElementFinder} from './ElementFinder.tsx'
import {useEffect,useState} from 'react'
import {messages} from '../../../i18n/v220/W10/index.ts'
import {catalog,checkedLock,confirm,locations,preview,samePin} from './index.ts'
import type {Change,Lock,Ports,Preview,Release,Scope,Snapshot} from './index.ts'
import {ListPage,DataTable} from '../list/index.ts'
import type {Column} from '../list/index.ts'

type Props={subject:string,scope:Scope,ports:Ports,locale?:keyof typeof messages}
type Page=Props&{name:string,version:string,v:Snapshot,t:typeof messages[keyof typeof messages],refresh:()=>void}
function selected(v:Snapshot,e:Release){
  return e.compatible&&v.lock?.pins.some(x=>samePin(x,e))
}
export function Catalog(props:Props){
  const [route,setRoute]=useState(location.hash)
  useEffect(()=>{
    const changed=()=>setRoute(location.hash)
    changed()
    window.addEventListener('hashchange',changed)
    return ()=>window.removeEventListener('hashchange',changed)
  },[])
  return <Loader key={JSON.stringify([props.subject,props.scope,route])} {...props} route={route}/>
}

function Loader(props:Props&{route:string}){
  const {scope,ports,locale='zh-CN',route}=props,t=messages[locale]
  const [attempt,setAttempt]=useState(0),[answer,show]=useState<Snapshot|null>()
  const refresh=()=>{show(undefined);setAttempt(i=>i+1)}
  const params=new URLSearchParams(route.split('?')[1])
  const name=params.get('component')??'',version=params.get('release')??''
  useEffect(()=>{
    let active=true
    Promise.resolve().then(()=>ports.load(scope)).then(v=>{
      if(active)show(catalog(scope,v))
    }).catch(()=>{if(active)show(null)})
    return ()=>{active=false}
  },[attempt,ports])
  if(answer===undefined)return <p role="status">{t.busy}</p>
  if(!answer||(params.has('projectId')&&params.get('projectId')!==scope.projectId)||
    (params.has('versionId')&&params.get('versionId')!==scope.versionId)||
    (name&&!answer.entries.some(r=>r.name===name&&(!version||r.version===version)))){
    return <section role="alert">{t.failure} <button onClick={refresh}>{t.refresh}</button></section>
  }
  const p={...props,v:answer,t,name,version,refresh}
  if(version&&name)return <VersionPicker {...p}/>
  if(name)return <ComponentDetail {...p}/>
  const rows=Array.from(new Set(answer.entries.map(e=>e.name)),id=>{
    const available=answer.entries.filter(e=>e.name===id)
    return {id,available,current:available.find(e=>selected(answer,e))?.version??'—'}
  })
  const columns:Column<typeof rows[number]>[]=[
    {key:'name',header:t.name,cell:row=><a href={locations(scope,row.id)}>{row.id}</a>},
    {key:'releases',header:t.version,cell:row=>row.available.length},
    {key:'current',header:t.current,cell:row=>row.current},
  ]
  return <ListPage title={<>{t.title} · {scope.projectId} / {scope.versionId}</>}
    actions={<button onClick={refresh}>{t.refresh}</button>}>
    <DataTable rows={rows} columns={columns} rowKey={row=>row.id} empty={t.empty}/>
    <ElementFinder en={locale==='en'}/>
  </ListPage>
}

export function ComponentDetail({scope,ports,v,t,name}:Page){
  const [history,show]=useState<Lock|null>()
  const lock=history??v.lock
  const older=async()=>{
    if(!lock||!lock.previous)return
    try{
      const prev=checkedLock(scope,await ports.readLock(scope,lock.revision-1),lock.revision-1)
      if(prev.digest!==lock.previous)throw Error()
      show(prev)
    }catch{show(null)}
  }
  const rows=v.entries.filter(e=>e.name===name)
  const columns:Column<typeof rows[number]>[]=[
    {key:'version',header:t.version,cell:e=><>{e.version} {selected(v,e)&&t.current}</>},
    {key:'source',header:t.source,cell:e=>e.source},
    {key:'digest',header:'SHA-256',cell:e=><code>{e.digest}</code>},
    {key:'deps',header:t.deps,wrap:true,cell:e=>e.dependencies.map(d=>d.name+'@'+d.version).join(', ')||t.none},
    {key:'pick',header:t.pick,cell:e=>e.compatible?<a href={locations(scope,name,e.version)}>{t.pick} {e.version}</a>:t.no},
  ]
  return <ListPage title={name} actions={<a href={locations(scope)}>{t.title}</a>}>
    <DataTable rows={rows} columns={columns} rowKey={e=>e.version}/>
    {history===null&&<p role="alert">{t.failure}</p>}
    {history&&<p>#{history.revision} · {history.pins.map(x=>x.name+'@'+x.version+' '+x.digest).join(' · ')}</p>}
    {lock?.previous&&<button onClick={older}>{t.history}</button>}
  </ListPage>
}

export function VersionPicker({scope,v,t,ports,name,version,refresh}:Page){
  const [plan,setPlan]=useState<Preview>(),[saved,show]=useState<Snapshot>()
  const [busy,loading]=useState(false),[failed,fail]=useState(false)
  const change:Change={...scope,name,version,expectedRevision:v.lock?.revision??0}
  const release=v.entries.find(x=>x.name===name&&x.version===version)!
  async function run(){
    if(busy||failed||saved||!release.compatible)return
    loading(true)
    try{
      if(!plan)setPlan(preview(v,change,await ports.previewPin(change)))
      else{
        const receipt=await ports.lockComponent(change,plan.digest)
        const read=await ports.load(scope)
        show(confirm(v,change,plan,receipt,read))
      }
    }catch{fail(true);setPlan(undefined)}finally{loading(false)}
  }
  return <section><a href={locations(scope,name)}>{name}</a><h2>{t.pick} · {version}</h2>
    <p>{t.source} · {release.source} · <code>{release.digest}</code></p>
    {failed?<div role="alert">{t.failure} <button onClick={refresh}>{t.refresh}</button></div>:
     saved?<p role="status">{t.saved} #{saved.lock!.revision} · {version}</p>:
     !release.compatible?<p role="alert">{t.no}</p>:<>
      {plan&&<><ul>{Array.from(new Set([...(v.lock?.pins??[]),...plan.pins].map(p=>p.name)),id=>
        <li key={id}>{id} · {v.lock?.pins.find(x=>x.name===id)?.version??'—'} → {plan.pins.find(x=>x.name===id)?.version??'—'}</li>)}</ul>
        <h3>{t.preview}</h3><p>{plan.affected.map(k=>k.phase+' / '+k.taskId).join(', ')||t.none}</p>
        <button disabled={busy} onClick={()=>setPlan(undefined)}>{t.cancel}</button></>}
      <button disabled={busy} onClick={run}>{plan?t.confirm:t.diff}</button>
    </>}
  </section>
}
