import {useRef,useState} from 'react'
import {labels} from '../../../i18n/v220/W02/index.ts'
import type {Lang} from '../../../i18n/v220/W02/index.ts'
import {kinds,concurrencyRange,saveConfig,validate,checked,validateAgentConcurrency} from './index.ts'
import type {Config,Probe} from './index.ts'
export type Ports={
 probe:(value:Config)=>Promise<Probe>,save:(value:ReturnType<typeof saveConfig>)=>Promise<Config>,
 preferences:(language:Lang,background:string,agentConcurrency:number)=>Promise<void>,rotate:(old:string,next:string)=>Promise<void>,
 expired:()=>void,back:()=>void
}
export function Account({ports,lang,background='system',agentConcurrency=3}:{ports:Ports,lang:Lang,background?:string,agentConcurrency?:number}){
 const t=labels[lang],[status,set]=useState(''),[busy,lock]=useState(false)
 return <section><h2>{t[4]}</h2><form onSubmit={async e=>{
  e.preventDefault();const data=new FormData(e.currentTarget)
  let concurrency:number
  try{concurrency=validateAgentConcurrency(data.get('agentConcurrency'))}catch{set(t[15]);return}
  lock(true)
  try{await ports.preferences(data.get('language') as Lang,String(data.get('background')),concurrency);set(t[14])}catch{set(t[15])}finally{lock(false)}
 }}><label>{t[18]}<select name="language" defaultValue={lang}><option>zh-CN</option><option>en</option></select></label>
 <label>{t[19]}<select name="background" defaultValue={background}><option>system</option><option>dark</option><option>light</option></select></label>
 <label>{lang==='en'?'Max concurrent tasks':'最大并发任务数'}<select name="agentConcurrency" defaultValue={String(agentConcurrency)}>
  {concurrencyRange.map(n=><option key={n} value={n}>{n}</option>)}</select></label>
 <button disabled={busy}>{t[11]}</button></form>
 <form onSubmit={async e=>{
   e.preventDefault();const data=new FormData(e.currentTarget);e.currentTarget.reset();lock(true)
   try{await ports.rotate(String(data.get('old')),String(data.get('next')));set(t[24]);ports.expired()}catch{set(t[15])}finally{lock(false)}
 }}><label>{lang==='en'?'Current password':'原密码'}<input name="old" required type="password" autoComplete="current-password"/></label>
 <label>{lang==='en'?'New password':'新密码'}<input name="next" required minLength={8} type="password" autoComplete="new-password"/></label>
 <button disabled={busy}>{t[16]}</button></form><p role="status">{status}</p></section>
}
type Props={projectId:string,subject:string,lang:Lang,profiles:Config[],ports:Ports,background?:string,agentConcurrency?:number}
export function Settings(p:Props){
 return <Panel key={JSON.stringify([p.subject,p.projectId,p.profiles.map(x=>x.revision)])} {...p}/>
}
function Panel({projectId,lang,profiles,ports,background,agentConcurrency}:Props){
 const t=labels[lang],[kind,choose]=useState<string>('LLM'),[data,update]=useState(profiles)
 const [probe,setProbe]=useState<Probe|null>(null),[status,set]=useState(''),[busy,lock]=useState(false)
 const current=useRef(0)
 const a=data.find(x=>x.kind===kind&&x.projectId===projectId)
 function invalidate(){current.current++;setProbe(null);set('')}
 function edit(change:Partial<Config>){invalidate();update(data.map(x=>x===a?{...x,...change}:x))}
 async function submit(save:boolean){
  if(!a||busy)return
  const rev=++current.current
  lock(true);set('')
  try{
   if(save){
    const r=await ports.save(saveConfig(a,probe))
    if(rev!==current.current)return
    if(validate(r).revision!==a.revision+1||Object.keys(a).some(k=>k!=='revision'&&r[k as keyof Config]!==a[k as keyof Config]))throw Error()
    update(data.map(x=>x===a?r:x));setProbe(null);set(t[14])
   }else{
    const p=await ports.probe({...validate(a)})
    if(rev!==current.current)return
    if(!checked(a,p))throw Error()
    setProbe(p);set(t[13])
   }
  }catch(err){if(rev===current.current){setProbe(null);set(t[15]);if(err instanceof Error&&err.message==='SESSION_EXPIRED')ports.expired()}}
  finally{lock(false)}
 }
 return <section><h2>{t[21]} · {projectId}</h2><nav>{[...kinds,t[4]].map(k=>
  <button key={k} aria-pressed={kind===k} disabled={busy} onClick={()=>{invalidate();choose(k)}}>{k}</button>)}</nav>
 {kind===t[4]?<Account ports={ports} lang={lang} background={background} agentConcurrency={agentConcurrency}/>:!a?<p role="alert">{t[15]}</p>:<fieldset disabled={busy}>
  <legend>{kind} · r{a.revision}</legend>
  <label>{t[5]}<input value={a.alias} onChange={e=>edit({alias:e.target.value})}/></label>
  <label>{t[6]}<input value={a.address} onChange={e=>edit({address:e.target.value})}/></label>
  <label>{t[7]}<input type="number" min={1} max={65535} value={a.port} onChange={e=>edit({port:Number(e.target.value)})}/></label>
  <label>{t[8]}<select value={a.credential} onChange={e=>edit({credential:e.target.value as Config['credential']})}>
    {['device','host','none'].map((v,i)=><option key={v} value={v}>{t[i+31]}</option>)}</select></label>
  <label>{t[9]}<select value={a.policy} onChange={e=>edit({policy:e.target.value as Config['policy']})}>
    {['OFF','INHERIT','PIN'].map((v,i)=><option key={v} value={v}>{t[i+28]}</option>)}</select></label>
  <button disabled={a.policy==='OFF'} onClick={()=>submit(false)}>{t[10]}</button>
  <button disabled={a.policy!=='OFF'&&!checked(a,probe)} onClick={()=>submit(true)}>{t[11]}</button>
  <p role="status">{status||(a.policy==='OFF'?t[28]:t[12])}</p></fieldset>}
 <button disabled={busy} onClick={ports.back}>{t[17]}</button></section>
}
