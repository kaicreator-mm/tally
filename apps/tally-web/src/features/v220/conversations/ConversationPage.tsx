import {matching} from '../../../elements/views.ts'
import {useList} from '../list/useList.tsx'
import {useEffect,useState,useRef,useMemo} from 'react'
import type {Thread} from './index.ts'
import {history,completion,fieldLabel,fieldOptions,actionLabel,hintsFor,insertHintText,sessionFilters,sessionProjects,sessionVersions,sessionTitle,syncDraftContext} from './index.ts'
import type {DraftContext} from './index.ts'
import {shouldSendChatKey,projectScopeForCommand,taskKeyForThread,projectCommandDraftKey} from './index.ts'
import type {ComposerMode} from './index.ts'
import {ProjectActions} from '../continuity/Actions.tsx'
import type {ProjectActionClientPorts} from './continuity.ts'
import type {HttpLike,FetchLike} from '../task-detail/handoff.ts'
import {projectIntentUiCopy} from '../../../../../../packages/tally-engineering-business/src/continuity/intent.ts'
import {copy} from '../../../i18n/v220/W06/index.ts'
import {ListPage,DataTable} from '../list/index.ts'
import type {Column} from '../list/index.ts'
type Lang=keyof typeof copy
type Field={name:string,label:string,options?:string[]}
type View=Omit<Thread,'rounds'>&{messages:{seq:number,text:string,clientMessageId?:string}[],fields:Field[],rounds:{requestId:string,fromExclusive:number,toInclusive:number,text:string,reason?:string}[]}
type Message={schemaVersion:1,clientMessageId:string,event:{kind:'text',text:string}|{kind:'form',formPatch:Record<string,string>}}
type Ports={append:(id:string,rev:number,message:Message)=>Promise<View>,finish:(id:string,command:ReturnType<typeof completion>)=>Promise<View>}
export function HistorySearch({rows,subject,open,lang='zh'}:{rows:Thread[],subject:string,open:(id:string)=>void,lang?:Lang}){
 const [f,filter]=useState<Record<string,string>>({}),t=copy[lang]
 const projects=sessionProjects(rows,subject),versions=sessionVersions(rows,subject,f.projectId||undefined)
 const projectNames=new Map<string,string>(),versionNames=new Map<string,string>()
 for(const row of rows)if(row.subject===subject){
  if(row.projectName&&!projectNames.has(row.projectId))projectNames.set(row.projectId,row.projectName)
  if(row.canonicalVersion&&!versionNames.has(row.versionId))versionNames.set(row.versionId,row.canonicalVersion)
 }
 const all=history(rows,subject,{}),found=history(rows,subject,sessionFilters(f))
 const list=useList(found,{en:lang==='en',scope:JSON.stringify([subject,f]),
  sorts:{session:t[2],updated:t[23],rounds:t[18]},
  project:r=>({session:sessionTitle(r),updated:r.updated,rounds:r.rounds??0})})
 const columns:Column<Thread>[]=[
  {key:'session',header:t[2],wrap:true,cell:r=><button type="button" onClick={()=>open(r.id)}>{sessionTitle(r)}</button>},
  {key:'rounds',header:t[18],cell:r=>typeof r.rounds==='number'&&r.rounds>=0?r.rounds+' '+t[18]:'—'},
  {key:'updated',header:t[23],cell:r=>new Date(r.updated).toLocaleString()},
 ]
 function update(field:string,value:string){
  filter(prev=>{
   if(field==='projectId'){
    const next:Record<string,string>={...prev,projectId:value}
    if(next.versionId&&!sessionVersions(rows,subject,value).includes(next.versionId))next.versionId=''
    return next
   }
   return {...prev,[field]:value}
  })
 }
 return <ListPage title={t[2]}>
  <div className="session-filters">
   <label>{t[3]}<select value={f.projectId??''} onChange={e=>update('projectId',e.target.value)}>
    <option value="">{t[21]}</option>{projects.map(p=><option key={p} value={p}>{projectNames.get(p)??p}</option>)}</select></label>
   <label>{t[4]}<select value={f.versionId??''} disabled={!f.projectId} onChange={e=>update('versionId',e.target.value)}>
    <option value="">{t[21]}</option>{versions.map(v=><option key={v} value={v}>{versionNames.get(v)??v}</option>)}</select></label>
   <label>{t[5]}<input type="text" placeholder={t[20]} value={f.taskId??''} onChange={e=>update('taskId',e.target.value)}/></label>
   <label>{t[6]}<input type="datetime-local" value={f.from??''} onChange={e=>update('from',e.target.value)}/></label>
   <label>{t[7]}<input type="datetime-local" value={f.to??''} onChange={e=>update('to',e.target.value)}/></label>
   <button type="button" onClick={()=>filter({})}>{t[15]}</button>
  </div>
  <p role="status">{found.length+' / '+all.length+' '+t[14]}</p>
  {list.toolbar}
  <DataTable rows={list.items} columns={columns} rowKey={r=>r.id} empty={t[16]}/>
 </ListPage>
}
export function DynamicForm({fields,busy,submit,lang,values,update}:{values?:Record<string,string>,update?:(k:string,v:string)=>void,fields:Field[],busy:boolean,submit:(v:Record<string,string>)=>void,lang:Lang}){
 if(!fields.length)return null
 return <form className="chat-form" onSubmit={e=>{e.preventDefault();const data=new FormData(e.currentTarget)
  submit(Object.fromEntries(fields.map(f=>[f.name,String(data.get(f.name))])))}}>
  {fields.map(f=>{const options=fieldOptions(f)
   return <label key={f.name}>{fieldLabel(f,lang)}{options?<select defaultValue={values?.[f.name]} onChange={e=>update?.(f.name,e.target.value)} disabled={busy} name={f.name}>{options.map(x=><option key={x} value={x}>{f.name==='action'?actionLabel(x,lang):x}</option>)}</select>:
   <input defaultValue={values?.[f.name]} onChange={e=>update?.(f.name,e.target.value)} disabled={busy} required maxLength={4000} name={f.name}/>}</label>})}
 <button type="submit" disabled={busy}>{copy[lang][11]}</button></form>
}
type Pending={payload:string,id:string,kind:'text'|'form'|'complete'}
type Draft={text:string,form:Record<string,string>,pending?:Pending,context?:DraftContext}
type Props={drafts?:Map<string,Draft>,initial:View,ports:Ports,lang?:Lang,continuity?:ProjectActionClientPorts,
 continuityPorts?:ProjectActionClientPorts,projectActions?:ProjectActionClientPorts,continuityHttp?:HttpLike,
 continuityCsrf?:string,continuityFetchLike?:FetchLike,
 candidateVersions?:readonly (string|{versionId:string,label?:string,canonicalVersion?:string})[],
 initialComposerMode?:ComposerMode,onOpenTarget?:(href:string)=>void,
 scope?:{projectId?:string,versionId?:string,repoId?:string,ref?:string}}
export function ConversationPage(p:Props){return <Chat key={JSON.stringify([p.initial.subject,p.initial.id])} {...p}/>}
function Chat(props:Props){
 const {initial,ports,lang='zh',drafts}=props
 const [composerMode,setComposerMode]=useState<ComposerMode>(props.initialComposerMode??'chat')
 const key=JSON.stringify([initial.subject,initial.id])
 // Own the mounted copy. A late receipt must never mutate a newer visit's draft. When the thread
 // is reopened on a new context, the schema is synchronized and only removed fields are pruned.
 const [{draft,updated:startedUpdated}]=useState(()=>{
  const d=structuredClone(drafts?.get(key)??{text:'',form:{}} as Draft)
  if(d.pending&&initial.messages.some(m=>m.clientMessageId===d.pending?.id)){
   if(d.pending.kind==='text')d.text=''
   if(d.pending.kind==='form')d.form={}
   delete d.pending
  }
  const synced=syncDraftContext(d,initial)
  return {draft:synced.draft,updated:synced.updated}
 })
 const [updated,setUpdated]=useState(startedUpdated)
 function remember(){
  if(!draft.pending&&!draft.text&&!Object.keys(draft.form).length&&!draft.context)drafts?.delete(key)
  else drafts?.set(key,draft)
 }
 useEffect(()=>{remember()},[])
 const [v,show]=useState(initial),[text,edit]=useState(draft.text),[busy,lock]=useState(false),[error,fail]=useState(false)
 const pending=useRef<Pending|null>(draft.pending??null),active=useRef(false),box=useRef<HTMLTextAreaElement>(null),t=copy[lang]
 const contextKey=JSON.stringify([initial.targetRevision,initial.fields.map(field=>field.name)])
 const seenContext=useRef(contextKey)
 useEffect(()=>{
  if(seenContext.current===contextKey)return
  seenContext.current=contextKey
  const synced=syncDraftContext(draft,initial)
  draft.form=synced.draft.form;draft.context=synced.draft.context
  if(synced.updated)setUpdated(true)
  show(prev=>({...prev,fields:initial.fields,targetRevision:initial.targetRevision}))
  remember()
 },[contextKey])
 const [query,search]=useState('')
 const log=useRef<HTMLOListElement>(null)
 const en=lang==='en',needle=query.trim()
 const messages=useMemo(()=>matching(v.messages,needle),[v.messages,needle])
 const rounds=useMemo(()=>matching(v.rounds,needle),[v.rounds,needle])
 const checkpoints=useMemo(()=>{
  const byEnd=new Map<number,View['rounds']>()
  for(const round of v.rounds){
   const group=byEnd.get(round.toInclusive)??[]
   group.push(round);byEnd.set(round.toInclusive,group)
  }
  return byEnd
 },[v.rounds])
 useEffect(()=>{
  if(log.current)log.current.scrollTop=needle?0:log.current.scrollHeight
 },[needle,v.last])
 const hints=hintsFor(v,lang)
 const modeCopy=projectIntentUiCopy(lang),threadTaskKey=taskKeyForThread(initial)
 const actionPorts=props.continuity??props.continuityPorts??props.projectActions
 // Non-main branch commands keep repoId/ref; default main keeps {projectId,versionId} next parity.
 const commandRef=props.scope?.ref?.trim()??'',commandRepo=props.scope?.repoId?.trim()??''
 const commandScope=projectScopeForCommand({projectId:initial.projectId,versionId:initial.versionId,
  ...(commandRef&&commandRef!=='main'?{...(commandRepo?{repoId:commandRepo}:{}),ref:commandRef}:{})})
 function addHint(hint:string){
  if(busy)return
  if(draft.pending?.kind==='text')delete draft.pending
  const next=insertHintText(text,hint)
  draft.text=next;remember();edit(next);box.current?.focus()
 }
 async function send(event:Message['event']|null){
  if(active.current||(!event&&(text||Object.keys(draft.form).length||v.last<=v.checkpoint)))return
  const payload=JSON.stringify([v.revision,event])
  if(pending.current?.payload!==payload)pending.current={payload,id:crypto.randomUUID(),kind:event?.kind??'complete'}
  draft.pending=pending.current;remember()
  const id=pending.current.id
  active.current=true;lock(true);fail(false)
  try{
   const next=event?await ports.append(v.id,v.revision,{schemaVersion:1,clientMessageId:id,event}):await ports.finish(v.id,completion(v,id))
   if(['id','subject','phase','taskId','versionId','projectId'].some(k=>next[k as keyof View]!==v[k as keyof View])||
    next.revision<=v.revision||(event?next.last<=v.last:next.checkpoint!==v.last))throw Error()
   if(drafts&&drafts.get(key)!==draft)return
   search('');show(next);pending.current=null;delete draft.pending
   if(event?.kind==='text'){draft.text='';edit('')}
   if(event?.kind==='form')draft.form={}
   remember()
  }catch{fail(true)}finally{active.current=false;lock(false)}
 }
 return <section className="conversation"><header className="chat-header"><h2>{sessionTitle(v)}</h2>
  <button type="button" disabled={busy||!!text||!!Object.keys(draft.form).length||v.last<=v.checkpoint} onClick={()=>send(null)}>{t[0]}</button></header>
 {updated&&<p role="status">{t[22]}</p>}
 <div className="element-tools">
  <input type="search" aria-label={en?'Search messages and summaries':'搜索消息和摘要'}
   placeholder={en?'Search messages and summaries':'搜索消息和摘要'} value={query} onChange={e=>search(e.target.value)}/>
  <span role="status">{en?messages.length+' messages · '+rounds.length+' summaries':messages.length+' 条消息 · '+rounds.length+' 个摘要'}</span>
  {query&&<button type="button" onClick={()=>search('')}>{en?'Clear search':'清除搜索'}</button>}
 </div>
 {!messages.length&&!rounds.length&&<p className="list-hint">{needle?(en?'No matches':'没有匹配的内容'):(en?'Write a message or use a suggestion below.':'输入消息或选择下方提示，开始对话。')}</p>}
 <ol className="chat-messages" ref={log}>{messages.map(m=>{
  const points=checkpoints.get(m.seq)??[]
  return <li key={m.seq}>{m.text}{points.map(r=><span key={r.requestId} className="chat-checkpoint">{' · '+t[17]+' '+(r.fromExclusive+1)+'–'+r.toInclusive}</span>)}</li>
 })}</ol>
 {rounds.map(r=><details key={r.requestId} open={needle?true:undefined}><summary>{t[12]} {r.fromExclusive+1}–{r.toInclusive} · {r.reason==='NOTES_ONLY'?(lang==='en'?'Notes saved · no execution':'摘要已保存 · 未执行'):r.reason??r.requestId}</summary>{r.text}</details>)}
 <div className="project-mode-switch" role="group" aria-label={modeCopy.modeGroupLabel} style={{display:'flex',flexWrap:'wrap',gap:'6px',margin:'6px 0'}}>
  <button type="button" aria-pressed={composerMode==='chat'} onClick={()=>setComposerMode('chat')}>{modeCopy.conversationMode}</button>
  <button type="button" aria-pressed={composerMode==='project-command'} onClick={()=>setComposerMode('project-command')}>{modeCopy.projectMode}</button>
 </div>
 {composerMode==='chat'?<>
 <DynamicForm values={draft.form} update={(k,value)=>{if(draft.pending?.kind==='form')delete draft.pending;draft.form={...draft.form,[k]:value};if(!value)delete draft.form[k];remember();show({...v})}} key={v.last} fields={v.fields} busy={busy} lang={lang} submit={formPatch=>send({kind:'form',formPatch})}/>
 {hints.length>0&&<div className="chat-hints" role="group" aria-label={t[19]}>{hints.map((hint,i)=>
  <button key={i} type="button" disabled={busy||insertHintText(text,hint).length>8000} onClick={()=>addHint(hint)}>{hint}</button>)}</div>}
 <div className="compose-help"><span>{en?'Ctrl / ⌘ + Enter to send · Enter for a new line':'Ctrl / ⌘ + Enter 发送 · Enter 换行'}</span><span>{text.length} / 8000</span></div>
 <textarea ref={box} onKeyDown={e=>{
  if(shouldSendChatKey({key:e.key,ctrlKey:e.ctrlKey,metaKey:e.metaKey,shiftKey:e.shiftKey,repeat:e.repeat,isComposing:e.nativeEvent.isComposing})){
   e.preventDefault()
   if(text.trim()&&!busy)void send({kind:'text',text})
  }
 }} aria-label={t[10]} value={text} disabled={busy} maxLength={8000} onChange={e=>{if(draft.pending?.kind==='text')delete draft.pending;draft.text=e.target.value;remember();edit(draft.text)}}/>
 <button type="button" disabled={busy||!text.trim()} onClick={()=>send({kind:'text',text})}>{t[1]}</button>
 </>:<ProjectActions scope={commandScope}
  taskKey={threadTaskKey} revision={v.revision} lang={lang} ports={actionPorts} http={props.continuityHttp}
  csrfToken={props.continuityCsrf} fetchLike={props.continuityFetchLike} candidateVersions={props.candidateVersions}
  draftStore={drafts} draftKey={projectCommandDraftKey(initial.subject,initial.id)} onOpenTarget={props.onOpenTarget}/>}
 <p role="status">{busy?t[9]:error?t[8]:''}</p></section>
}
