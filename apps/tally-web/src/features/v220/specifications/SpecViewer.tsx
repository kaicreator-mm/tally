import {useId,useState} from 'react'
import {labels} from '../../../i18n/v220/W09/index.ts'
import {files,canPublish,pinsFor} from './index.ts'
import type {Spec} from './index.ts'
type Props={scope:string,revision:string,list:Spec[],selected:string[],frozen:boolean,lang?:keyof typeof labels,
 navigate:(kind:'task'|'source'|'architecture',id:string)=>void,
 feedback?:(action:'supplement'|'comment'|'confirm'|'freeze',revision:string,pins:{path:string,hash:string}[],reason:string)=>Promise<void>,
 perform:(action:'review'|'publish'|'bind',revision:string,pins:{path:string,hash:string}[])=>Promise<void>}
type Lang=keyof typeof labels
type FeedbackAction='supplement'|'comment'|'confirm'|'freeze'
const text={
 zh:{optional:(n:number)=>'可选领域蓝图：DKE → SAP → DIS / ECP；可浏览、审核、冻结，或采用/拒绝采用（当前已采用 '+n+' 项）。未选择蓝图不影响发布。',
  adopted:'已采用',unadopted:'未采用（可选，不参与发布）',
  actions:{supplement:'提出增补',comment:'审核意见',confirm:'申请确认',freeze:'申请冻结'} as Record<FeedbackAction,string>,
  submit:{supplement:'提交增补',comment:'提交意见',confirm:'提交确认申请',freeze:'提交冻结申请'} as Record<FeedbackAction,string>,
  reason:'原因及证据',cancel:'取消'},
 en:{optional:(n:number)=>'Optional domain blueprint: DKE → SAP → DIS / ECP; browse, review, freeze, or adopt/reject ('+n+' adopted). Not selecting a blueprint does not block publishing.',
  adopted:'Adopted',unadopted:'Not adopted (optional, not published)',
  actions:{supplement:'Suggest addition',comment:'Review comment',confirm:'Request confirmation',freeze:'Request freeze'} as Record<FeedbackAction,string>,
  submit:{supplement:'Submit addition',comment:'Submit comment',confirm:'Submit confirmation request',freeze:'Submit freeze request'} as Record<FeedbackAction,string>,
  reason:'Reason and evidence',cancel:'Cancel'}
}
export function BlueprintTree({list,open}:{list:Spec[],open:(path:string)=>void}){
 const dirs=new Map<string,Spec[]>()
 for(const f of files(list)){
  const dir=f.path.split('/').slice(0,-1).join('/')||'.'
  dirs.set(dir,[...dirs.get(dir)??[],f])
 }
 return <nav aria-label="Blueprint files / 蓝图文件">{...[...dirs].map(([k,rows])=><details key={k} open><summary>{k}</summary>
 {rows.map(x=><button type="button" key={x.path} onClick={()=>open(x.path)}>{x.path.split('/').at(-1)}</button>)}</details>)}</nav>
}
type FormProps={id?:string,action:FeedbackAction,lang?:Lang,reason:string,onReason:(value:string)=>void,
 onSubmit:()=>void,onCancel:()=>void,busy:boolean,error?:boolean}
export function FeedbackForm({id,action,lang='zh',reason,onReason,onSubmit,onCancel,busy,error}:FormProps){
 const generated=useId(),fieldId=id??generated,t=labels[lang],c=text[lang]
 return <form className="feedback-form" onSubmit={e=>{e.preventDefault();onSubmit()}}>
  <label htmlFor={fieldId}>{c.actions[action]+' · '+c.reason}</label>
  <textarea id={fieldId} name="reason" rows={3} required maxLength={4096} value={reason} disabled={busy} onChange={e=>onReason(e.target.value)}/>
  <div className="form-actions">
   <button type="submit" disabled={busy||!reason.trim()}>{c.submit[action]}</button>
   <button type="button" disabled={busy} onClick={onCancel}>{c.cancel}</button>
  </div>
  {error&&<p role="alert">{t[10]}</p>}
 </form>
}
export function ReviewActions(p:Props&{current?:Spec}){
 const [editing,setEditing]=useState<FeedbackAction|null>(null),[reason,setReason]=useState('')
 const [busy,setBusy]=useState(false),[sent,setSent]=useState(false),[error,setError]=useState(false)
 const base=useId(),lang:Lang=p.lang??'zh',t=labels[lang],c=text[lang]
 function open(action:FeedbackAction){
  if(busy||sent)return
  setEditing(action);setReason('');setError(false)
 }
 async function send(action:'bind'|'review'|'publish'){
  if(busy||sent)return
  setBusy(true);setError(false)
  try{await p.perform(action,p.revision,pinsFor(action,p.list,p.selected,p.current?.path??''));setSent(true)}
  catch{setError(true)}finally{setBusy(false)}
 }
 async function submit(){
  const action=editing,clean=reason.trim()
  if(!action||!clean||busy||sent||!p.feedback||!p.current)return
  setBusy(true);setError(false)
  try{await p.feedback(action,p.revision,pinsFor(action,p.list,p.selected,p.current.path),clean);setEditing(null);setReason('');setSent(true)}
  catch{setError(true)}finally{setBusy(false)}
 }
 return <fieldset disabled={busy||sent}>
 {p.feedback&&p.current&&<>
 {(['supplement','comment','confirm'] as const).map(action=>
  <button key={action} type="button" aria-expanded={editing===action} onClick={()=>open(action)}>{c.actions[action]}</button>)}
 <button type="button" disabled={p.frozen||!p.selected.length||!canPublish(p.list,p.selected,true)} aria-expanded={editing==='freeze'} onClick={()=>open('freeze')}>{c.actions.freeze}</button>
 </>}
 {editing&&p.feedback&&p.current&&<FeedbackForm id={base+'-feedback-reason'} action={editing} lang={lang} reason={reason} onReason={setReason} busy={busy}
  error={error} onSubmit={()=>void submit()} onCancel={()=>{if(busy)return;setEditing(null);setReason('');setError(false)}}/>}
 {p.current&&<><button type="button" onClick={()=>send('review')}>{t[4]}</button><button type="button" onClick={()=>send('bind')}>{t[8]}</button></>}
 <button type="button" disabled={!canPublish(p.list,p.selected,p.frozen)} onClick={()=>send('publish')}>{t[5]}</button>
 {error&&!editing&&<p role="alert">{t[10]}</p>}</fieldset>
}
export function SpecViewer(p:Props){
 const lang:Lang=p.lang??'zh',t=labels[lang],c=text[lang]
 const [path,pick]=useState(''),f=p.list.find(x=>x.path===path)??p.list[0]
 return <article><h2>{p.scope} · {t[0]}</h2><button onClick={()=>p.navigate('architecture',p.revision)}>{t[6]}</button>
 {!p.selected.length&&<p>{t[9]}</p>}<p>{c.optional(p.selected.length)}</p><BlueprintTree list={p.list} open={pick}/>
 {f&&<section><h3>{f.path}</h3><code>{f.hash}</code>
 <p>{p.revision} · {p.frozen?(lang==='en'?'Frozen':'已冻结'):(lang==='en'?'Open':'未冻结')} · {f.review??'—'}</p>
 <p>{p.selected.includes(f.path)?c.adopted:c.unadopted}</p>
 {!canPublish(p.list,[f.path],true)&&<p>{t[7]}</p>}<pre>{f.content}</pre>
 <h4>{t[1]}</h4>{f.sources.map(id=><button key={id} onClick={()=>p.navigate('source',id)}>{id}</button>)}
 <h4>{t[2]}</h4>{f.counterexamples.map(x=><p key={x}>{x}</p>)}
 <h4>{t[3]}</h4>{f.tasks.map(id=><button key={id} onClick={()=>p.navigate('task',id)}>{id}</button>)}</section>}
 <ReviewActions {...p} key={p.scope+p.revision} current={f}/></article>
}
