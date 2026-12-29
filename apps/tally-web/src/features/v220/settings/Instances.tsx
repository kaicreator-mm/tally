import {useEffect,useState} from 'react'
import {mountCollection} from '../../../elements/r7/ui/collection.mjs'
import {Element} from '../../../elements/adapters/Element.tsx'
export type InstanceReport={status:'unavailable'|'observed',rows:{id:string,agent:string,pid:number,start:string}[]}
export function Instances({subject,read,en}:{subject:string,read:()=>Promise<InstanceReport>,en:boolean}){
 const [report,set]=useState<InstanceReport>()
 const [revision,refresh]=useState(0)
 useEffect(()=>{
  let active=true,busy=false
  async function poll(){
   if(document.hidden||busy)return
   busy=true
   try{const value=await read();if(active)set(value)}
   catch{if(active)set({status:'unavailable',rows:[]})}
   finally{busy=false}
  }
  void poll()
  const timer=setInterval(poll,10000)
  document.addEventListener('visibilitychange',poll)
  return ()=>{active=false;clearInterval(timer);document.removeEventListener('visibilitychange',poll)}
 },[read,revision])
 const failure=en?'Unable to inspect local processes':'无法读取本机进程'
 const rows=report?.rows.map(r=>({...r,start:new Date(r.start).toLocaleString(en?'en':'zh-CN'),state:en?'Observed only':'运行中 · 仅检测'}))??[]
 return <section><h4>{en?'Local processes':'本机运行实例'}</h4>
 <button type="button" onClick={()=>refresh(n=>n+1)}>{en?'Detect again':'重新检测'}</button>
 {!report?<p role="status">…</p>:report.status!=='observed'?<p role="alert">{failure}</p>:rows.length?
 <Element identity={subject} mount={mountCollection} failure={failure}
  model={{page:{kind:'cursor',rows,filteredCount:rows.length,authorizedCount:rows.length},columns:['agent','pid','start','state'],
   labels:{agent:'Agent',pid:'PID',start:en?'Started':'启动时间',state:en?'Status':'状态'}}}/>:
 <p>{en?'No native Codex or ZCode processes detected':'未检测到 Codex 或 ZCode 原生进程'}</p>}</section>
}
