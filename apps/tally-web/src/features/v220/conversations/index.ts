import {reconcileDraft} from '../../../elements/r7/core/index.mjs'
import {parseTaskKey} from '../../../../../../packages/tally-contracts/src/index.ts'
import type {TaskKey} from '../../../../../../packages/tally-contracts/src/index.ts'
export type Thread={id:string,subject:string,projectId:string,versionId:string,phase?:string,taskId:string,updated:number,
 last:number,checkpoint:number,revision:number,targetRevision:number,rounds?:number,hints?:string[],
 projectName?:string,canonicalVersion?:string,taskName?:string}
export type ThreadTitle=Pick<Thread,'projectId'|'versionId'|'phase'|'taskId'|'projectName'|'canonicalVersion'|'taskName'>
// Real project, version and task names when the Host supplied them; identifiers remain the fallback.
export function sessionTitle(t:ThreadTitle){
 const project=t.projectName?.trim()||t.projectId
 const version=t.canonicalVersion?.trim()||t.versionId
 const task=t.taskId?(t.taskName?.trim()?t.taskId+' · '+t.taskName:t.taskId):(t.taskName?.trim()||'DAG')
 return `${project} / ${version} / ${t.phase??'DAG'} / ${task}`
}
export type DraftContext={targetRevision:number,fields:string[]}
export type DraftState={text:string,form:Record<string,string>,context?:DraftContext}
// A reopened thread may carry a new target revision or field schema. Keep the user's values for the
// fields that are still present, prune only the fields that disappeared, and leave text alone.
export function syncDraftContext<D extends DraftState>(draft:D,view:{targetRevision:number,fields:readonly {name:string}[]}):
 {draft:D,updated:boolean,pruned:string[]}{
 const names=view.fields.map(field=>field.name)
 let form:Record<string,string>,pruned:string[]
 try{
  const result=reconcileDraft({text:draft.text,form:draft.form,fields:names,revision:view.targetRevision})
  form=result.form;pruned=result.pruned
 }catch(error){
  // Older hosts can supply larger forms than R3 supports.
  if(!(error instanceof TypeError)||error.message!=='INVALID_DRAFT')throw error
  const allowed=new Set(names)
  pruned=Object.keys(draft.form).filter(key=>!allowed.has(key))
  form=Object.fromEntries(Object.entries(draft.form).filter(([key])=>allowed.has(key)))
 }
 const prior=draft.context,context:DraftContext={targetRevision:view.targetRevision,fields:names}
 const changed=!!prior&&(prior.targetRevision!==context.targetRevision||prior.fields.length!==names.length||
  prior.fields.some((name,at)=>name!==names[at]))
 return {draft:{...draft,form,context} as D,updated:changed||pruned.length>0,pruned}
}
type Filters={projectId?:string,versionId?:string,taskId?:string,from?:number,to?:number}
export type Lang='zh'|'en'
export type SessionFilters={projectId?:string,versionId?:string,taskId?:string,from?:number,to?:number}

const fieldLabels:Record<string,Record<Lang,string>>={
 goal:{zh:'目标',en:'Goal'},
 format:{zh:'格式',en:'Format'},
 reason:{zh:'原因',en:'Reason'},
 notes:{zh:'备注',en:'Notes'},
 action:{zh:'动作',en:'Action'},
 target:{zh:'目标任务',en:'Target task'},
 dependencies:{zh:'前置任务',en:'Dependencies'},
 name:{zh:'名称',en:'Name'},
 check:{zh:'完成标准',en:'Completion criteria'},
 agent:{zh:'执行者',en:'Executor'},
 code:{zh:'代码',en:'Code'}
}
// Structured DAG fields use protocol action names as values; show readable labels without
// changing the value sent through the chat interval.
export const DAG_ACTION_OPTIONS=['reviseGoal','setDependencies','splitTask','remove','reorder','addTask','reviewInputs'] as const
const actionLabels:Record<string,Record<Lang,string>>={
 reviseGoal:{zh:'调整目标',en:'Revise goal'},
 setDependencies:{zh:'调整前置',en:'Set dependencies'},
 splitTask:{zh:'拆分子任务',en:'Split task'},
 remove:{zh:'删除任务',en:'Remove task'},
 reorder:{zh:'调整顺序',en:'Reorder'},
 addTask:{zh:'新增任务',en:'Add task'},
 reviewInputs:{zh:'复核上游输入',en:'Review upstream inputs'}
}
export function actionLabel(value:string,lang:Lang){
 return actionLabels[value]?.[lang]??value
}
export function fieldOptions(field:{name:string,options?:string[]}){
 return field.options&&field.options.length?field.options:field.name==='action'?[...DAG_ACTION_OPTIONS]:undefined
}
// Known form fields arrive from the Host as {name,label:name}; show their bilingual label while
// keeping any Host-supplied label for fields outside the known set.
export function fieldLabel(field:{name:string,label?:string},lang:Lang){
 return fieldLabels[field.name]?.[lang]??field.label??field.name
}

const taskHints:Record<Lang,string[]>={
 zh:['重构','优化','重新实现'],
 en:['Refactor','Optimize','Reimplement']
}
const phaseHints:Record<string,Record<Lang,string[]>>={
 requirements:{
  zh:['标准产品分析','精简需求','领域蓝图'],
  en:['Standard product analysis','Lean requirements','Domain blueprint']
 },
 architecture:{
  zh:['模块化设计','沿用现有架构','隔离适配层'],
  en:['Modular design','Keep existing architecture','Isolation adapter']
 },
 implementation:{
  zh:['并行开发','串行开发','最小修改'],
  en:['Parallel development','Serial development','Minimal change']
 },
 testing:{
  zh:['完整验证','串行验证','验收已测制品'],
  en:['Full verification','Serial verification','Acceptance of tested artifact']
 },
 operations:{
  zh:['预发布后切换','仅准备脚本','快速发布'],
  en:['Stage then switch','Scripts only','Fast release']
 }
}
// Chips are derived from the real conversation context (or Host-supplied hints); there is no
// fallback demo list for an unknown phase.
export function hintsFor(source:{taskId?:string,phase?:string,hints?:string[]},lang:Lang):string[]{
 if(Array.isArray(source.hints))return source.hints.filter(x=>typeof x==='string'&&x.trim()!=='')
 if(source.taskId)return [...taskHints[lang]]
 const options=source.phase?phaseHints[source.phase]:undefined
 return options?[...options[lang]]:[]
}
// A hint only inserts text into the user-editable draft; it never sends or completes a round.
export function insertHintText(current:string,hint:string){
 return current?(/\s$/.test(current)?current+hint:current+' '+hint):hint
}

export function sessionFilters(f:Record<string,string>):SessionFilters{
 const value=(key:string)=>{const v=f[key]?.trim();return v?v:undefined}
 const from=f.from?Date.parse(f.from):Number.NaN,to=f.to?Date.parse(f.to):Number.NaN
 return {
  ...(value('projectId')?{projectId:value('projectId')}:{}),
  ...(value('versionId')?{versionId:value('versionId')}:{}),
  ...(value('taskId')?{taskId:value('taskId')}:{}),
  ...(Number.isFinite(from)?{from}:{}),
  ...(Number.isFinite(to)?{to}:{})
 }
}
export function sessionProjects(rows:Thread[],subject:string){
 return [...new Set(rows.filter(r=>r.subject===subject).map(r=>r.projectId))].sort()
}
export function sessionVersions(rows:Thread[],subject:string,projectId?:string){
 return [...new Set(rows.filter(r=>r.subject===subject&&(!projectId||r.projectId===projectId)).map(r=>r.versionId))].sort()
}
export function history(rows:Thread[],subject:string,f:Filters){
 const text=f.taskId?.trim().toLowerCase()
 return rows.filter(r=>r.subject===subject&&(!f.projectId||r.projectId===f.projectId)&&(!f.versionId||r.versionId===f.versionId)&&
  (!text||[r.taskId,r.id,r.phase??'',r.taskName??'',r.projectName??'',r.canonicalVersion??''].some(v=>v.toLowerCase().includes(text)))&&
  r.updated>=(f.from??0)&&r.updated<=(f.to??Infinity)).sort((a,b)=>b.updated-a.updated)
}
export function completion(t:Pick<Thread,'last'|'checkpoint'|'revision'|'targetRevision'>,commandId:string){
 if(!commandId||t.last<=t.checkpoint)throw Error('EMPTY')
 return {commandId,expectedRevision:t.revision,expectedCheckpoint:t.checkpoint,throughSeq:t.last,targetRevision:t.targetRevision,formPatch:{}}
}

// ---- R8.1 C07 explicit project command channel (kept separate from ordinary chat text/form) ----
export type ComposerMode='chat'|'project-command'
export type ComposerKeyLike={key:string,ctrlKey?:boolean,metaKey?:boolean,shiftKey?:boolean,repeat?:boolean,isComposing?:boolean}

// Ordinary chat keeps R8 keyboard semantics: Ctrl/Cmd+Enter sends, plain Enter is a newline.
export function shouldSendChatKey(e:ComposerKeyLike):boolean{
 return e.key==='Enter'&&(!!e.ctrlKey||!!e.metaKey)&&!e.isComposing&&!e.repeat
}
// Explicit project operation composer: Enter (or Ctrl/Cmd+Enter) sends the project command;
// Shift+Enter is a newline and IME composition/repeat never submit.
export function shouldSendProjectCommandKey(e:ComposerKeyLike):boolean{
 return e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&!e.repeat
}

export type ProjectCommandDraft={text:string,pending?:{requestId:string,payload:string}}
// Structural method view so Map<string, Draft> and Map<string, ProjectCommandDraft> both work as stores.
export type ProjectDraftStore={
 get(key:string):unknown
 set(key:string,value:unknown):unknown
 delete(key:string):boolean
}

export function projectCommandDraftKey(subject:string,id:string):string{
 return JSON.stringify([subject,id,'project-command'])
}

export function normalizeProjectCommandDraft(raw:unknown):ProjectCommandDraft{
 if(!raw||typeof raw!=='object')return {text:''}
 const o=raw as Record<string,unknown>
 const text=typeof o.text==='string'?o.text.slice(0,8000):''
 const p=o.pending
 if(p&&typeof p==='object'){
  const po=p as Record<string,unknown>
  if(typeof po.requestId==='string'&&po.requestId.length>0&&typeof po.payload==='string')return {text,pending:{requestId:po.requestId,payload:po.payload}}
 }
 return {text}
}

// Pure cursor text insertion used by onPaste: inserts text into the draft and never dispatches.
export function insertTextAt(value:string,insert:string,start?:number,end?:number):string{
 const len=value.length
 const s=Math.max(0,Math.min(len,Number.isFinite(start)?Math.trunc(start as number):len))
 const e=Math.max(s,Math.min(len,Number.isFinite(end)?Math.trunc(end as number):s))
 return value.slice(0,s)+insert+value.slice(e)
}

export type CommandScopeInput={projectId?:string,versionId?:string,repoId?:string,ref?:string}

export function projectScopeForCommand(source:CommandScopeInput,overrides?:Record<string,string|undefined>):CommandScopeInput{
 const pick=(key:keyof CommandScopeInput):string|undefined=>{
  const v=overrides&&Object.prototype.hasOwnProperty.call(overrides,key)?overrides[key]:source[key]
  return typeof v==='string'&&v.trim()?v.trim():undefined
 }
 const out:CommandScopeInput={}
 const p= pick('projectId'),v=pick('versionId'),r=pick('repoId'),f=pick('ref')
 if(p)out.projectId=p
 if(v)out.versionId=v
 if(r)out.repoId=r
 if(f)out.ref=f
 return out
}

export function taskKeyForThread(t:{projectId:string,versionId:string,phase?:string,taskId?:string}):TaskKey|undefined{
 if(!t.taskId||!t.phase)return undefined
 const r=parseTaskKey({projectId:t.projectId,versionId:t.versionId,phase:t.phase,taskId:t.taskId})
 return r.ok?r.value:undefined
}
