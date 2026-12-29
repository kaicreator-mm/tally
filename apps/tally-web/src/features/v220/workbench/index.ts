import {parseRead,parseTaskKey} from '../../../../../../packages/tally-contracts/src/index.ts'
import type {Read} from '../../../../../../packages/tally-contracts/src/index.ts'
import {taskObjectKey} from '../../../client/keys.ts'
import type {Http} from '../../../client/http.ts'
import {formatLocation} from '../../../shell/route-port.ts'
import {messages} from '../../../i18n/v220/W03/index.ts'

export type Key={projectId:string,versionId:string,phase:string,taskId:string}
export type Project={projectId:string,name:string,versions:{versionId:string,canonicalVersion:string}[]}
export type Row={key:Key,projectName:string,canonicalVersion:string,status:keyof typeof statuses,startedAt:string|null,
  completedAt:string|null,updatedAt:string|null,attempts:number,name?:string,waitingReason?:string}
export const {statuses,phases}=messages['zh-CN']
type Locale=keyof typeof messages

// The waiting reason is a Host-supplied taxonomy; known codes are localized, unknown ones stay
// visible as delivered instead of being guessed away.
export function taskStatusText(row:Pick<Row,'status'|'waitingReason'>,locale:Locale='zh-CN'){
  const t=messages[locale],base=t.statuses[row.status],reason=row.waitingReason?.trim()
  if(!reason)return base
  const table=t.waitingReasons as Record<string,string>
  return base+' · '+(Object.hasOwn(table,reason)?table[reason]:reason)
}
// A failed or running row has no completion, even if an old value is present in the payload.
export function completedAtFor(row:Pick<Row,'status'|'completedAt'>):string|null{
  return row.status==='SUCCEEDED'?row.completedAt:null
}

export type Filter='search'|'projectId'|'versionId'|'phase'|'status'|'from'|'until'
export const initial=()=>({todo:'',search:'',projectId:'',versionId:'',phase:'',status:'',from:'',until:'',cursor:'',back:[] as string[],focus:'',scroll:0})
export type Query=ReturnType<typeof initial>
export function change(q:Query,field:Filter,value:string):Query{
  const next={...q,[field]:value,cursor:'',back:[],focus:'',scroll:0}
  if(field==='projectId')next.versionId=''
  return next
}
export function requestPath(q:Query,timeZone?:string):string{
  const params=new URLSearchParams()
  for(const k of ['todo','search','projectId','versionId','status','phase','from','until','cursor'] as const)if(q[k])params.set(k,q[k])
  if(timeZone&&(q.from||q.until))params.set('timeZone',timeZone)
  return '/tasks'+(params.size?'?'+params.toString():'')
}
export function taskHref(key:Key,scope?:{repoId?:string,ref?:string}):string{
  const whole=taskObjectKey(key)
  if(!whole.ok)throw new Error('BAD_KEY')
  const base=formatLocation({page:key.phase,projectId:key.projectId,versionId:key.versionId})+'&taskId='+encodeURIComponent(key.taskId)
  if(!scope)return base
  const params=new URLSearchParams()
  if(scope.repoId)params.set('repoId',scope.repoId)
  if(scope.ref)params.set('ref',scope.ref)
  const extra=params.toString()
  return extra?base+'&'+extra:base
}
export async function loadTasks(read:Http['read'],q:Query,catalog:Project[],timeZone?:string):Promise<Read<Row>>{
  if(q.from&&q.until&&q.from>q.until)throw new Error('DATES')
  const result=await read(requestPath(q,timeZone))
  if(!result.ok)throw new Error(result.failure.kind==='offline'?'OFFLINE':'UNAVAILABLE')
  const page=parseRead<Row>(result.value,v=>v as Row)
  if(!page.ok)throw new Error('BAD_PAGE')
  const {data,scope}=page.value
  if(q.projectId?scope.kind!=='PROJECT'||scope.projectId!==q.projectId||scope.versionId!==(q.versionId||null)
    :scope.kind!=='VISIBLE_SET')throw new Error('BAD_SCOPE')
  const seen=new Set<string>()
  for(const row of data){
    const key=row?.key
    const project=catalog.find(p=>p.projectId===key?.projectId)
    const version=project?.versions.find(v=>v.versionId===key?.versionId)
    if(!parseTaskKey(key).ok||!project||!version||row.projectName!==project.name||row.canonicalVersion!==version.canonicalVersion||
      (q.projectId&&key.projectId!==q.projectId)||(q.versionId&&key.versionId!==q.versionId)||
      (q.phase&&key.phase!==q.phase)||(q.status&&row.status!==q.status)||!Object.hasOwn(statuses,row.status)||
      !Number.isSafeInteger(row.attempts)||row.attempts<0||
      [row.startedAt,row.completedAt,row.updatedAt].some(x=>x!==null&&(typeof x!=='string'||!Number.isFinite(Date.parse(x))))||
      (row.name!==undefined&&typeof row.name!=='string')||(row.waitingReason!==undefined&&typeof row.waitingReason!=='string'))
      throw new Error('BAD_ROW')
    const id=taskHref(row.key)
    if(seen.has(id))throw new Error('DUPLICATE')
    seen.add(id)
  }
  return page.value
}
// Exact result count for the current filters, computed by the same authorized Host projection as the
// visible rows. No cursor walk or per-page DAG metadata enrichment is needed just to show a total.
export async function countTasks(read:Http['read'],q:Query,_catalog:Project[],timeZone?:string):Promise<number>{
 const path=requestPath(q,timeZone).replace(/^\/tasks(?=\?|$)/,'/task-count')
 const result=await read(path)
 if(!result.ok)throw new Error(result.failure.kind==='offline'?'OFFLINE':'UNAVAILABLE')
 const value=result.value as {total?:number,scope?:{kind:string,projectId?:string,versionId?:string|null}}
 const scope=value.scope
 if(!Number.isSafeInteger(value.total)||(value.total as number)<0||!scope)throw new Error('BAD_PAGE')
 if(q.projectId?scope.kind!=='PROJECT'||scope.projectId!==q.projectId||scope.versionId!==(q.versionId||null)
   :scope.kind!=='VISIBLE_SET')throw new Error('BAD_SCOPE')
 return value.total as number
}
