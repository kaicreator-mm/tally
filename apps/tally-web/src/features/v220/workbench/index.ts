import {parseRead,parseTaskKey} from '../../../../../../packages/tally-contracts/src/index.ts'
import type {Read} from '../../../../../../packages/tally-contracts/src/index.ts'
import {taskObjectKey} from '../../../client/keys.ts'
import type {Http} from '../../../client/http.ts'
import {formatLocation} from '../../../shell/route-port.ts'

export type Key={projectId:string,versionId:string,phase:string,taskId:string}
export type Project={projectId:string,name:string,versions:{versionId:string,canonicalVersion:string}[]}
export type Row={key:Key,projectName:string,canonicalVersion:string,status:keyof typeof statuses,startedAt:string|null,
  completedAt:string|null,updatedAt:string|null,attempts:number,name?:string,waitingReason?:string}
import {messages} from '../../../i18n/v220/W03/index.ts'
export const {statuses,phases}=messages['zh-CN']

export type Filter='projectId'|'versionId'|'phase'|'status'|'from'|'until'
export const initial=()=>({projectId:'',versionId:'',phase:'',status:'',from:'',until:'',cursor:'',back:[] as string[],focus:'',scroll:0})
export type Query=ReturnType<typeof initial>
export function change(q:Query,field:Filter,value:string):Query{
  const next={...q,[field]:value,cursor:'',back:[],focus:'',scroll:0}
  if(field==='projectId')next.versionId=''
  return next
}
export function requestPath(q:Query,timeZone?:string):string{
  const params=new URLSearchParams()
  for(const k of ['projectId','versionId','status','phase','from','until','cursor'] as const)if(q[k])params.set(k,q[k])
  if(timeZone&&(q.from||q.until))params.set('timeZone',timeZone)
  return '/tasks'+(params.size?'?'+params.toString():'')
}
export function taskHref(key:Key):string{
  const whole=taskObjectKey(key)
  if(!whole.ok)throw new Error('BAD_KEY')
  return formatLocation({page:key.phase,projectId:key.projectId,versionId:key.versionId})+'&taskId='+encodeURIComponent(key.taskId)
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
