import {useEffect,useState} from 'react'
import {messages} from '../../../i18n/v220/W10/index.ts'
import {catalog,checkedLock,confirm,locations,preview,samePin} from './index.ts'
import type {Change,Lock,Ports,Preview,Release,Scope,Snapshot} from './index.ts'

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
  return <section><h2>{t.title} · {scope.projectId} / {scope.versionId}</h2>
    {!answer.entries.length?<p>{t.empty}</p>:<table><thead><tr><th>{t.name}</th><th>{t.version}</th><th>{t.current}</th></tr></thead>
    <tbody>{Array.from(new Set(answer.entries.map(e=>e.name)),id=>{
      const available=answer.entries.filter(e=>e.name===id)
      return <tr key={id}><td><a href={locations(scope,id)}>{id}</a></td><td>{available.length}</td>
        <td>{available.find(e=>selected(answer,e))?.version??'—'}</td></tr>
    })}</tbody></table>}
    <button onClick={refresh}>{t.refresh}</button></section>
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
  return <section><a href={locations(scope)}>{t.title}</a><h2>{name}</h2>
    <table><thead><tr><th>{t.version}</th><th>{t.source}</th><th>SHA-256</th><th>{t.deps}</th><th>{t.pick}</th></tr></thead>
    <tbody>{v.entries.filter(e=>e.name===name).map(e=><tr key={e.version}>
      <td>{e.version} {selected(v,e)&&t.current}</td><td>{e.source}</td><td><code>{e.digest}</code></td>
      <td>{e.dependencies.map(d=>d.name+'@'+d.version).join(', ')||t.none}</td>
      <td>{e.compatible?<a href={locations(scope,name,e.version)}>{t.pick} {e.version}</a>:t.no}</td></tr>)}</tbody></table>
    {history===null&&<p role="alert">{t.failure}</p>}
    {history&&<p>#{history.revision} · {history.pins.map(x=>x.name+'@'+x.version+' '+x.digest).join(' · ')}</p>}
    {lock?.previous&&<button onClick={older}>{t.history}</button>}</section>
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
