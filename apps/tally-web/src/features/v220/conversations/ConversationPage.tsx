import {useState,useRef} from 'react'
import type {Thread} from './index.ts'
import {history,completion} from './index.ts'
import {copy} from '../../../i18n/v220/W06/index.ts'
type Lang=keyof typeof copy
type Field={name:string,label:string,options?:string[]}
type View=Thread&{messages:{seq:number,text:string}[],fields:Field[],rounds:{requestId:string,fromExclusive:number,toInclusive:number,text:string,reason?:string}[]}
type Message={schemaVersion:1,clientMessageId:string,event:{kind:'text',text:string}|{kind:'form',formPatch:Record<string,string>}}
type Ports={append:(id:string,rev:number,message:Message)=>Promise<View>,finish:(id:string,command:ReturnType<typeof completion>)=>Promise<View>}
export function HistorySearch({rows,subject,open,lang='zh'}:{rows:Thread[],subject:string,open:(id:string)=>void,lang?:Lang}){
 const [f,filter]=useState<Record<string,string>>({}),t=copy[lang]
 const found=history(rows,subject,{...f,from:f.from?Date.parse(f.from):0,to:f.to?Date.parse(f.to):Infinity})
 return <section><h2>{t[2]}</h2>{['projectId','versionId','taskId','from','to'].map((k,i)=><label key={k}>{t[3+i]}
  <input type={i<3?'text':'datetime-local'} value={f[k]??''} onChange={e=>filter({...f,[k]:e.target.value})}/></label>)}
 <ul>{found.map(r=><li key={r.id}><button onClick={()=>open(r.id)}>{r.projectId} / {r.versionId} / {r.taskId}</button> · {new Date(r.updated).toLocaleString()}</li>)}</ul></section>
}
export function DynamicForm({fields,busy,submit,lang}:{fields:Field[],busy:boolean,submit:(v:Record<string,string>)=>void,lang:Lang}){
 if(!fields.length)return null
 return <form onSubmit={e=>{e.preventDefault();const data=new FormData(e.currentTarget)
  submit(Object.fromEntries(fields.map(f=>[f.name,String(data.get(f.name))])))}}>
  {fields.map(f=><label key={f.name}>{f.label}{f.options?<select disabled={busy} name={f.name}>{f.options.map(x=><option key={x}>{x}</option>)}</select>:
   <input disabled={busy} required maxLength={4000} name={f.name}/>}</label>)}
 <button disabled={busy}>{copy[lang][11]}</button></form>
}
type Props={initial:View,ports:Ports,lang?:Lang}
export function ConversationPage(p:Props){return <Chat key={JSON.stringify([p.initial.subject,p.initial.id])} {...p}/>}
function Chat({initial,ports,lang='zh'}:Props){
 const [v,show]=useState(initial),[text,edit]=useState(''),[busy,lock]=useState(false),[error,fail]=useState(false)
 const pending=useRef<{payload:string,id:string}|null>(null),active=useRef(false),t=copy[lang]
 async function send(event:Message['event']|null){
  if(active.current||(!event&&(text||v.last<=v.checkpoint)))return
  const payload=JSON.stringify([v.revision,event])
  if(pending.current?.payload!==payload)pending.current={payload,id:crypto.randomUUID()}
  const id=pending.current.id
  active.current=true;lock(true);fail(false)
  try{
   const next=event?await ports.append(v.id,v.revision,{schemaVersion:1,clientMessageId:id,event}):await ports.finish(v.id,completion(v,id))
   if(['id','subject','taskId','versionId','projectId'].some(k=>next[k as keyof View]!==v[k as keyof View])||
    next.revision<=v.revision||(event?next.last<=v.last:next.checkpoint!==v.last))throw Error()
   show(next);pending.current=null
   if(event?.kind==='text')edit('')
  }catch{fail(true)}finally{active.current=false;lock(false)}
 }
 return <section><header style={{display:'flex',justifyContent:'space-between'}}><h2>{v.projectId} / {v.versionId} / {v.taskId}</h2>
  <button disabled={busy||!!text||v.last<=v.checkpoint} onClick={()=>send(null)}>{t[0]}</button></header>
 <ol>{v.messages.map(m=><li key={m.seq}>{m.text}</li>)}</ol>
 {v.rounds.map(r=><details key={r.requestId}><summary>{t[12]} {r.fromExclusive+1}–{r.toInclusive} · {r.reason==='NOTES_ONLY'?(lang==='en'?'Notes saved · no execution':'摘要已保存 · 未执行'):r.reason??r.requestId}</summary>{r.text}</details>)}
 <DynamicForm key={v.last} fields={v.fields} busy={busy} lang={lang} submit={formPatch=>send({kind:'form',formPatch})}/>
 <textarea aria-label={t[10]} value={text} disabled={busy} maxLength={8000} onChange={e=>edit(e.target.value)}/>
 <button disabled={busy||!text.trim()} onClick={()=>send({kind:'text',text})}>{t[1]}</button>
 <p role="status">{busy?t[9]:error?t[8]:''}</p></section>
}
