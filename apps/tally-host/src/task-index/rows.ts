// The projection, as pure functions over the facts: the run requests and the runs of one task,
// merged by TaskKey into one row. The row shows the current run; a task hits a time filter when the
// actual start or end of any of its runs falls in the half-open interval; rows are ordered by
// updatedAt and then by the full key, so equal times never lose or repeat a row between pages.
import type {Id,Phase,TaskKey} from '../../../../packages/tally-contracts/src/index.ts'
import type {Attempt,RunRequest} from '../../../../packages/tally-contracts/src/teams/index.ts'
import type {Access} from '../ports/index.ts'
import type {Interval} from './interval.ts'

export const TASK_STATUSES=['CANCELLED','FAILED','REQUESTED','RUNNING','SUCCEEDED'] as const
export type TaskStatus=typeof TASK_STATUSES[number]
// A project as the catalog states it to one subject, with the versions that belong to it.
export type CatalogProject={projectId:Id,name:string,access:Access,versions:{versionId:Id,canonicalVersion:string}[]}
export type Facts={requests:RunRequest[],attempts:Attempt[]}
export type TaskFacts={requests:RunRequest[],attempts:Attempt[]}
export type RunRow={attemptId:Id,attemptNo:number,startedAt:string,endedAt:string|null,exitCode:number|null,cancelled?:true}
// One task, one row: what a list shows, and what pages by. The optional columns come from a real
// source when one is connected: the planner's node goal and the current execution preview gap.
export type TaskRow={key:TaskKey,projectName:string,canonicalVersion:string,status:TaskStatus,startedAt:string|null,
  completedAt:string|null,updatedAt:string|null,attempts:number,name?:string,waitingReason?:string}
export type TaskMetadata={name?:string,waitingReason?:string}
// A filter left out, or null, selects everything; the time is judged apart, over the runs.
export type Filters={projectId?:Id|null,versionId?:Id|null,phase?:Phase|null,status?:TaskStatus|null}
export const isStatus=(value:unknown):value is TaskStatus=>typeof value==='string'&&TASK_STATUSES.includes(value as TaskStatus)

// The key of a task, or of a row, as one comparable string: the same task has the same key.
export const rowKey=(task:TaskKey|{key:TaskKey}):string=>{
  const {projectId,versionId,phase,taskId}='key'in task?task.key:task
  return JSON.stringify([projectId,versionId,phase,taskId])
}
const taskOf=(target:RunRequest['target']):TaskKey|null=>target.kind==='TASK'?target.key:null
const later=(left:string,right:string):number=>Date.parse(left)-Date.parse(right)
const newest=(left:string|null,right:string|null):string|null=>left===null?right:right===null||later(left,right)>=0?left:right

// Every run of the task in the order they were attempted, each once.
export function runsOf(facts:TaskFacts):RunRow[]{
  const seen=new Set<Id>(),runs:RunRow[]=[]
  for(const attempt of [...facts.attempts].sort((a,b)=>a.attemptNo-b.attemptNo)){
    if(seen.has(attempt.attemptId))continue
    seen.add(attempt.attemptId)
    runs.push({attemptId:attempt.attemptId,attemptNo:attempt.attemptNo,startedAt:attempt.startedAt,endedAt:attempt.endedAt??null,
      exitCode:attempt.exitCode,...(attempt.cancelled===true?{cancelled:true as const}:{})})
  }
  return runs
}
// The run in force: the one that started last; a clock that reads the same for two leaves it to
// the higher number.
export function currentRun(runs:readonly RunRow[]):RunRow|null{
  let current:RunRow|null=null
  for(const run of runs){
    if(current===null||later(run.startedAt,current.startedAt)>0
      ||(later(run.startedAt,current.startedAt)===0&&run.attemptNo>current.attemptNo))current=run
  }
  return current
}
export function rowOf(key:TaskKey,project:CatalogProject,facts:TaskFacts):TaskRow{
  const runs=runsOf(facts),current=currentRun(runs)
  const status:TaskStatus=current===null?'REQUESTED':current.endedAt===null?'RUNNING':current.cancelled===true?'CANCELLED':current.exitCode===0?'SUCCEEDED':'FAILED'
  // A completion is the successful end of the run in force; a failed end is no completion, and a
  // task only asked for is not given a time.
  let updatedAt:string|null=null
  for(const run of runs)updatedAt=newest(updatedAt,run.endedAt??run.startedAt)
  return {key,projectName:project.name,canonicalVersion:project.versions.find(version=>version.versionId===key.versionId)?.canonicalVersion??'',
    status,startedAt:current===null?null:current.startedAt,completedAt:current!==null&&status==='SUCCEEDED'?current.endedAt:null,updatedAt,attempts:runs.length}
}
// The order of every page: the most recently updated first, a task without any time last, and
// among equals the full key.
export function compareRows(left:TaskRow,right:TaskRow):number{
  if(left.updatedAt===null||right.updatedAt===null){
    if(left.updatedAt!==right.updatedAt)return left.updatedAt===null?1:-1
    return rowKey(left.key)<rowKey(right.key)?-1:1
  }
  const byTime=later(right.updatedAt,left.updatedAt)
  return byTime!==0?byTime:rowKey(left.key)<rowKey(right.key)?-1:rowKey(left.key)>rowKey(right.key)?1:0
}
// Whether any run of the task has its actual start or its end inside the half-open interval. With
// no bound at all every task hits; a task without an actual time never hits a bound.
export function hitsTime(facts:TaskFacts,interval:Interval):boolean{
  if(interval.from===null&&interval.until===null)return true
  const inside=(instant:string|null):boolean=>{
    if(instant===null)return false
    const at=Date.parse(instant)
    return (interval.from===null||at>=Date.parse(interval.from))&&(interval.until===null||at<Date.parse(interval.until))
  }
  return runsOf(facts).some(run=>inside(run.startedAt)||inside(run.endedAt))
}
// Every task the facts name, as rows in page order. A task of a project outside the catalog is not
// a row and names nothing: the subject may not see it. A task of a version that is not its
// project's cannot be placed; that is a gap, named by the version.
export function projectFacts(facts:Facts,catalog:readonly CatalogProject[]):{rows:TaskRow[],facts:Map<string,TaskFacts>,gaps:Id[]}{
  const merged=new Map<string,{key:TaskKey,facts:TaskFacts}>()
  const entryOf=(key:TaskKey)=>{
    const at=rowKey(key),entry=merged.get(at)??{key,facts:{requests:[] as RunRequest[],attempts:[] as Attempt[]}}
    merged.set(at,entry)
    return entry
  }
  for(const item of facts.requests){const key=taskOf(item.target);if(key!==null)entryOf(key).facts.requests.push(item)}
  for(const item of facts.attempts){const key=taskOf(item.target);if(key!==null)entryOf(key).facts.attempts.push(item)}
  const rows:TaskRow[]=[],gaps=new Set<Id>(),projected=new Map<string,TaskFacts>()
  for(const [at,{key,facts:ofTask}] of merged){
    const project=catalog.find(item=>item.projectId===key.projectId)
    if(project===undefined)continue
    if(!project.versions.some(version=>version.versionId===key.versionId)){gaps.add(`version:${key.versionId}` as Id);continue}
    rows.push(rowOf(key,project,ofTask))
    projected.set(at,ofTask)
  }
  return {rows:rows.sort(compareRows),facts:projected,gaps:[...gaps].sort()}
}
// The rows a query selects, in page order: the project, the version, the phase, the status and the
// time, all of them, then sorted.
export function selectRows(rows:readonly TaskRow[],factsOf:(row:TaskRow)=>TaskFacts,filters:Filters,interval:Interval):TaskRow[]{
  return rows.filter(row=>(filters.projectId==null||row.key.projectId===filters.projectId)
    &&(filters.versionId==null||row.key.versionId===filters.versionId)
    &&(filters.phase==null||row.key.phase===filters.phase)
    &&(filters.status==null||row.status===filters.status)
    &&hitsTime(factsOf(row),interval)).sort(compareRows)
}
// The position of a row in the order of pages: its time and its full key.
export type Position=[string|null,string,string,string,string]
export const positionOf=(row:TaskRow):Position=>[row.updatedAt,row.key.projectId,row.key.versionId,row.key.phase,row.key.taskId]
// Whether a row comes after a position in the order of pages.
export function afterPosition(row:TaskRow,position:Position):boolean{
  const key=rowKey(row.key),at=JSON.stringify([position[1],position[2],position[3],position[4]])
  if(row.updatedAt===null||position[0]===null)return row.updatedAt===position[0]?key>at:row.updatedAt===null
  const byTime=later(position[0],row.updatedAt)
  return byTime!==0?byTime>0:key>at
}
