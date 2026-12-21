import {useState} from 'react'
import {labels} from '../../../i18n/v220/W09/index.ts'
import {files,canPublish} from './index.ts'
import type {Spec} from './index.ts'
type Props={scope:string,revision:string,list:Spec[],selected:string[],frozen:boolean,lang?:keyof typeof labels,
 navigate:(kind:'task'|'source'|'architecture',id:string)=>void,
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
 return <fieldset disabled={!!state}>
 {p.current&&<><button onClick={()=>send('review')}>{t[4]}</button><button onClick={()=>send('bind')}>{t[8]}</button></>}
 <button disabled={!canPublish(p.list,p.selected,p.frozen)} onClick={()=>send('publish')}>{t[5]}</button>
 {state==='unknown'&&<p role="alert">{t[10]}</p>}</fieldset>
}
export function SpecViewer(p:Props){
 const t=labels[p.lang??'zh'],[path,pick]=useState(''),f=p.list.find(x=>x.path===path)??p.list[0]
 return <article><h2>{p.scope} · {t[0]}</h2><button onClick={()=>p.navigate('architecture',p.revision)}>{t[6]}</button>
 {!p.selected.length&&<p>{t[9]}</p>}<BlueprintTree list={p.list} open={pick}/>
 {f&&<section><h3>{f.path}</h3><code>{f.hash}</code>
 {!canPublish(p.list,[f.path],true)&&<p>{t[7]}</p>}<pre>{f.content}</pre>
 <h4>{t[1]}</h4>{f.sources.map(id=><button key={id} onClick={()=>p.navigate('source',id)}>{id}</button>)}
 <h4>{t[2]}</h4>{f.counterexamples.map(x=><p key={x}>{x}</p>)}
 <h4>{t[3]}</h4>{f.tasks.map(id=><button key={id} onClick={()=>p.navigate('task',id)}>{id}</button>)}</section>}
 <ReviewActions {...p} key={p.scope+p.revision} current={f}/></article>
}
