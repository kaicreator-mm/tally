import {useState} from 'react'
import {labels} from '../../../i18n/v220/W08/index.ts'
import {draftKey,preview} from './index.ts'
import type {FileView} from './index.ts'
type Lang=keyof typeof labels
type Draft={original:FileView,text:string,reason:string,command:string}
type Props={initial:FileView,lang?:Lang,drafts:Map<string,Draft>,read:()=>Promise<FileView>,
 save:(body:ReturnType<typeof preview>&{command:string})=>Promise<{command:string,requestId:string,scope:string}>,chat:(f:FileView)=>void}
export function DiffReview({a,b,lang}:{a:string,b:string,lang:Lang}){
 const t=labels[lang]
 return <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:16}}>
 {[a,b].map((s,i)=><section style={{minWidth:0}} key={i}><h3>{t[i]}</h3>
 <pre style={{overflow:'auto',maxHeight:'40vh'}}>{s}</pre></section>)}</div>
}
export function ReturnToConversation({chat,initial,lang='zh'}:Pick<Props,'chat'|'initial'|'lang'>){
 return <button onClick={()=>chat(initial)}>{labels[lang][5]}</button>
}
export function Editor(p:Props){return <Edit key={draftKey(p.initial)} {...p}/>}
function Edit({initial,read,save,chat,drafts,lang='zh'}:Props){
 const key=draftKey(initial),t=labels[lang]
 const [d,set]=useState<Draft>(()=>drafts.get(key)??{original:initial,text:initial.text,reason:'',command:''})
 const [mode,show]=useState('edit'),[latest,offer]=useState<FileView|null>(null)
 function edit(change:Partial<Draft>){
  const next={...d,...change,command:crypto.randomUUID()}
  drafts.set(key,next);set(next);show('edit');offer(null)
 }
 async function act(step:string){
  show('busy')
  try{
   const f=await read()
   if(draftKey(f)!==key)throw Error()
   if(step==='reload'){offer(f);show('conflict');return}
   const input=preview(d.original,f,d.text,d.reason)
   if(step==='preview'){show('preview');return}
   const r=await save({...input,command:d.command})
   if(!r.requestId||r.command!==d.command||r.scope!==key)throw Error()
   if(drafts.get(key)?.command===d.command)drafts.delete(key)
   show('saved')
  }catch{show('conflict')}
 }
 return <section><h2>{initial.path} · {initial.taskId}</h2>
 <ReturnToConversation {...{initial,chat,lang}}/>
 {mode==='saved'?<p role="status">{t[9]}</p>:<fieldset disabled={mode==='busy'}>
 <textarea aria-label={t[1]} rows={12} value={d.text} onChange={e=>edit({text:e.target.value})}/>
 <label>{t[2]}<input value={d.reason} onChange={e=>edit({reason:e.target.value})}/></label>
 <button disabled={!d.reason.trim()||d.text===d.original.text} onClick={()=>act('preview')}>{t[3]}</button>
 {mode==='conflict'&&<><p role="alert">{t[6]}</p><button onClick={()=>act('reload')}>{t[7]}</button></>}
 {(latest||mode==='preview')&&<DiffReview a={(latest??d.original).text} b={d.text} lang={lang}/>}
 {latest&&<button onClick={()=>edit({original:latest})}>{t[8]}</button>}
 {mode==='preview'&&<button onClick={()=>act('save')}>{t[4]}</button>}
 </fieldset>}</section>
}
