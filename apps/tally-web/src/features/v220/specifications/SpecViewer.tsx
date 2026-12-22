import {useState} from 'react'
import {labels} from '../../../i18n/v220/W09/index.ts'
import {files,canPublish} from './index.ts'
import type {Spec} from './index.ts'
type Props={scope:string,revision:string,list:Spec[],selected:string[],frozen:boolean,lang?:keyof typeof labels,
 navigate:(kind:'task'|'source'|'architecture',id:string)=>void,
 feedback?:(action:'supplement'|'comment'|'confirm'|'freeze',revision:string,pins:{path:string,hash:string}[],reason:string)=>Promise<void>,
 perform:(action:'review'|'publish'|'bind',revision:string,pins:{path:string,hash:string}[])=>Promise<void>}
export function BlueprintTree({list,open}:{list:Spec[],open:(path:string)=>void}){
 const dirs=new Map<string,Spec[]>()
 for(const f of files(list)){
  const dir=f.path.split('/').slice(0,-1).join('/')||'.'
  dirs.set(dir,[...dirs.get(dir)??[],f])
 }
 return <nav>{[...dirs].map(([k,rows])=><details key={k} open><summary>{k}</summary>
 {rows.map(x=><button key={x.path} onClick={()=>open(x.path)}>{x.path.split('/').at(-1)}</button>)}</details>)}</nav>
}
export function ReviewActions(p:Props&{current?:Spec}){
 const [state,set]=useState(''),t=labels[p.lang??'zh']
 async function send(action:'bind'|'review'|'publish'){
  set('busy')
  const selected=action==='publish'?p.selected:p.current?[p.current.path]:[]
  try{await p.perform(action,p.revision,files(p.list).filter(x=>selected.includes(x.path)).map(({path,hash})=>({path,hash})));set('sent')}
  catch{set('unknown')}
 }
 async function feedback(action:'supplement'|'comment'|'confirm'|'freeze'){
  const reason=window.prompt(p.lang==='en'?'Proposed revision or decision reason':'增补内容或决策依据')?.trim()
  if(!p.feedback||!p.current||!reason)return
  const selection=action==='freeze'?p.selected:[p.current.path]
  set('busy')
  try{await p.feedback(action,p.revision,files(p.list).filter(x=>selection.includes(x.path)).map(({path,hash})=>({path,hash})),reason);set('sent')}
  catch{set('unknown')}
 }
 return <fieldset disabled={!!state}>
 {p.feedback&&p.current&&<>
 <button onClick={()=>feedback('supplement')}>{p.lang==='en'?'Suggest addition':'提出增补'}</button>
 <button onClick={()=>feedback('comment')}>{p.lang==='en'?'Review comment':'审核意见'}</button>
 <button onClick={()=>feedback('confirm')}>{p.lang==='en'?'Request confirmation':'申请确认'}</button>
 <button disabled={p.frozen||!p.selected.length||!canPublish(p.list,p.selected,true)} onClick={()=>feedback('freeze')}>{p.lang==='en'?'Request freeze':'申请冻结'}</button>
 </>}
 {p.current&&<><button onClick={()=>send('review')}>{t[4]}</button><button onClick={()=>send('bind')}>{t[8]}</button></>}
 <button disabled={!canPublish(p.list,p.selected,p.frozen)} onClick={()=>send('publish')}>{t[5]}</button>
 {state==='unknown'&&<p role="alert">{t[10]}</p>}</fieldset>
}
export function SpecViewer(p:Props){
 const t=labels[p.lang??'zh'],[path,pick]=useState(''),f=p.list.find(x=>x.path===path)??p.list[0]
 return <article><h2>{p.scope} · {t[0]}</h2><button onClick={()=>p.navigate('architecture',p.revision)}>{t[6]}</button>
 {!p.selected.length&&<p>{t[9]}</p>}<BlueprintTree list={p.list} open={pick}/>
 {f&&<section><h3>{f.path}</h3><code>{f.hash}</code><p>{p.revision} · {p.frozen?(p.lang==='en'?'Frozen':'已冻结'):(p.lang==='en'?'Open':'未冻结')} · {f.review??'—'}</p>
 {!canPublish(p.list,[f.path],true)&&<p>{t[7]}</p>}<pre>{f.content}</pre>
 <h4>{t[1]}</h4>{f.sources.map(id=><button key={id} onClick={()=>p.navigate('source',id)}>{id}</button>)}
 <h4>{t[2]}</h4>{f.counterexamples.map(x=><p key={x}>{x}</p>)}
 <h4>{t[3]}</h4>{f.tasks.map(id=><button key={id} onClick={()=>p.navigate('task',id)}>{id}</button>)}</section>}
 <ReviewActions {...p} key={p.scope+p.revision} current={f}/></article>
}
