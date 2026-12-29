// The task index: a read-only projection of the catalog and of the execution records. Every scan
// recomputes what the subject may see, reads the facts as they are now, and pages them in a stable
// order; nothing is kept between scans, so the index is always the one the facts build. A cursor
// binds the page to the query and the authorization it was issued under; any other, or a cursor
// that is not one, reads from the head. A source that cannot be read is named, and its rows are
// not invented.
import {createHash} from 'node:crypto'
import type {Id,Phase,Read,TaskKey} from '../../../../packages/tally-contracts/src/index.ts'
import {PHASES,parseTaskKey} from '../../../../packages/tally-contracts/src/index.ts'
import type {Attempt,RunRequest} from '../../../../packages/tally-contracts/src/teams/index.ts'
import {canonicalJson} from '../../../../packages/tally-contracts/src/teams/index.ts'
import type {Clock,Log,Projects} from '../ports/index.ts'
import {Refusal,SourceUnavailable,need,opaqueId,read} from '../ports/index.ts'
import type {Store} from '../storage/store.ts'
import {decodeCursor,encodeCursor} from './cursor.ts'
import {intervalOf,knownZone} from './interval.ts'
import {afterPosition,currentRun,positionOf,projectFacts,rowKey,rowOf,runsOf,selectRows,TASK_STATUSES} from './rows.ts'
import type {CatalogProject,Facts,RunRow,TaskFacts,TaskMetadata,TaskRow,TaskStatus} from './rows.ts'

// What the execution modules hand over: the run requests and the runs as the contract states them,
// each list whole or named as a source that could not be read.
export type RunPage<T>={items:T[],gap:Id|null}
export type Runs={requests(subject:Id):Promise<RunPage<RunRequest>>,attempts():Promise<RunPage<Attempt>>}
// The index mints nothing and writes nothing: it needs no identifiers, only the store to read the
// revision from, the clock, the log, the catalog and the runs.
export type TaskIndexDeps={store:Store,clock:Clock,log:Log,projects:Projects,runs:Runs,
  enrich?:(subject:Id,rows:readonly TaskRow[])=>Promise<Map<string,TaskMetadata>>}
export type TaskIndexOptions={timeZone?:string,pageSize?:number}
export type TaskDetail=TaskRow&{current:RunRow|null,runs:RunRow[],gaps:Id[]}
export type TaskQuery={todo:boolean,search:string,projectId:Id|null,versionId:Id|null,phase:Phase|null,status:TaskStatus|null,from:unknown,until:unknown,limit:number,
  cursor:unknown}
export type TaskIndex={
  // The zone local days are judged in: the one the host runs in unless one is given.
  readonly timeZone:string
  scanTasks(subject:Id,query?:unknown,cursor?:unknown):Promise<Read<TaskRow>>
  countTasks(subject:Id,query?:unknown):Promise<{total:number,scope:Read<TaskRow>['scope'],revision:number,observedAt:string,completeness:Read<TaskRow>['completeness']}>
  readTask(subject:Id,key:unknown):Promise<TaskDetail>
}

const DEFAULT_PAGE=50,MAX_PAGE=200
const QUERY_KEYS=['todo','search','projectId','versionId','phase','status','from','until','limit','cursor']
const RETRY='retry' as Id
// The name of a run list that could not be read, as the Runs port names it and a refusal judges it.
const RUNS_ATTEMPTS='runs:attempts' as Id
const invalid=(path:string):Refusal=>new Refusal(422,'INVALID_INPUT',{path})
const notFound=():Refusal=>new Refusal(404,'NOT_FOUND')
const digest=(value:unknown):string=>createHash('sha256').update(canonicalJson(value)).digest('hex')

// A query as the contract would judge one: only the keys of a task query, every identifier opaque,
// the phase and the status among theirs, the limit a whole number in range. A cursor is judged
// when it is read: one that is not a cursor reads from the head, it is not refused.
function parsedQuery(input:unknown,pageSize:number):TaskQuery{
  const result=read(():TaskQuery=>{
    need(input!==null&&typeof input==='object'&&Array.isArray(input)===false,'$')
    const record=input as Record<string,unknown>
    for(const name of Object.keys(record))need(QUERY_KEYS.includes(name),name)
    const stated=(name:string):unknown=>record[name]===undefined||record[name]===null?null:record[name]
    const idOf=(name:string):Id|null=>{const value=stated(name);return value===null?null:opaqueId(value,name)}
    const choice=<T extends string>(name:string,among:readonly T[]):T|null=>{
      const value=stated(name)
      need(value===null||(typeof value==='string'&&among.includes(value as T)),name)
      return value as T|null
    }
    const search=stated('search')??''
    need(typeof search==='string'&&search.length<=200,'search')
    const todo=choice('todo',['1'])==='1'
    const limit=stated('limit')
    need(limit===null||(Number.isSafeInteger(limit)&&Number(limit)>=1&&Number(limit)<=MAX_PAGE),'limit')
    return {todo,search:String(search).trim().toLowerCase(),projectId:idOf('projectId'),versionId:idOf('versionId'),phase:choice('phase',PHASES),status:choice('status',TASK_STATUSES),
      from:stated('from'),until:stated('until'),limit:limit===null?pageSize:Number(limit),cursor:stated('cursor')}
  })
  if(!result.ok)throw invalid(result.error.path)
  return result.value
}

export function createTaskIndex(deps:TaskIndexDeps,options:TaskIndexOptions={}):TaskIndex{
  const {store,clock,log,projects,runs,enrich}=deps
  const pageSize=options.pageSize??DEFAULT_PAGE
  if(!Number.isSafeInteger(pageSize)||pageSize<1||pageSize>MAX_PAGE)throw new Error('a page size between 1 and '+MAX_PAGE)
  const timeZone=options.timeZone??new Intl.DateTimeFormat().resolvedOptions().timeZone
  if(!knownZone(timeZone))throw new Error('a time zone the runtime does not know')

  // ---- what is read now ---------------------------------------------------------------------
  // The catalog as one subject sees it: every project of every source the subject holds access to,
  // with the versions that belong to it. A source that cannot be reached is a gap, and only its
  // projects are missing.
  async function catalog(subject:Id):Promise<{projects:CatalogProject[],gaps:Id[]}>{
    const seen:CatalogProject[]=[],gaps:Id[]=[]
    for(const source of await projects.sources()){
      try{
        for(const record of await projects.listBySource(source)){
          const access=await projects.access(record.projectId,subject)
          if(access===null)continue
          const versions=await projects.versions(record.projectId)
          seen.push({projectId:record.projectId,name:record.name,access,versions:versions.map(version=>({versionId:version.versionId,
            canonicalVersion:version.canonicalVersion}))})
        }
      }catch(error){
        if(!(error instanceof SourceUnavailable))throw error
        gaps.push(`source:${error.sourceId}` as Id)
      }
    }
    seen.sort((left,right)=>left.projectId<right.projectId?-1:left.projectId>right.projectId?1:0)
    return {projects:seen,gaps}
  }
  // The facts, both lists read at once; a list that could not be read is named.
  async function facts(subject:Id):Promise<{facts:Facts,gaps:Id[]}>{
    const [requests,attempts]=await Promise.all([runs.requests(subject),runs.attempts()])
    return {facts:{requests:requests.items,attempts:attempts.items},gaps:[attempts.gap,requests.gap].filter((gap):gap is Id=>gap!==null)}
  }
  const taskOf=(target:RunRequest['target']):TaskKey|null=>target.kind==='TASK'?target.key:null
  const same=(left:TaskKey,right:TaskKey):boolean=>rowKey(left)===rowKey(right)

  async function queryTasks(subject:Id,input:unknown,cursor:unknown,metadata:boolean):Promise<{page:Read<TaskRow>,total:number}>{
    const query=parsedQuery(input===undefined?{}:input,pageSize)
    if(cursor!==undefined)query.cursor=cursor
    const interval=intervalOf({from:query.from,until:query.until},timeZone)
    if(!interval.ok)throw invalid(interval.error.path)
    // The set is authorized before anything is counted: what the subject sees now, not when a cursor was issued.
    const seen=await catalog(subject)
    const project=query.projectId===null?null:seen.projects.find(item=>item.projectId===query.projectId)??null
    if(query.projectId!==null&&project===null)throw notFound()
    // A version is a version of one project: the one named, or else the one project that has it.
    let owner:CatalogProject|null=project,version:CatalogProject['versions'][number]|null=null
    if(query.versionId!==null){
      const owners=seen.projects.filter(item=>item.versions.some(item=>item.versionId===query.versionId))
      if(owners.length===0)throw notFound()
      if(owner===null)owner=owners[0]??null
      version=owner?.versions.find(item=>item.versionId===query.versionId)??null
      // Both are visible and the version is not the project's: the query names something that is not.
      if(version===null)throw invalid('versionId')
    }
    const scope=owner===null?{kind:'VISIBLE_SET' as const}
      :{kind:'PROJECT' as const,projectId:owner.projectId,versionId:version?.versionId??null}
    // What a cursor is bound to: the query (its dates as the instants they mean in the zone of this
    // index) and the set of projects the subject sees.
    const snapshot=digest({query:{todo:query.todo,search:query.search,projectId:query.projectId,versionId:query.versionId,phase:query.phase,status:query.status,
      from:interval.value.from,until:interval.value.until,limit:query.limit},seen:seen.projects.map(item=>item.projectId)})
    const issued=query.cursor===null?null:decodeCursor(query.cursor)
    const resume=issued!==null&&issued.snapshot===snapshot?issued.position:null
    const loaded=await facts(subject)
    // Without the runs nothing can be vouched for: a task shown as only asked for may be in its third run.
    const projected=loaded.gaps.includes(RUNS_ATTEMPTS)?{rows:[] as TaskRow[],facts:new Map<string,TaskFacts>(),gaps:[] as Id[]}
      :projectFacts(loaded.facts,seen.projects)
    const gaps=[...seen.gaps,...loaded.gaps,...projected.gaps].sort()
    let selected=selectRows(projected.rows,row=>projected.facts.get(rowKey(row.key))??{requests:[],attempts:[]},
      {projectId:owner?.projectId??null,versionId:version?.versionId??null,phase:query.phase,status:query.status},interval.value)
    async function annotate(rows:TaskRow[]){
      if(!enrich||!rows.length)return rows
      const extra=await enrich(subject,rows)
      return rows.map(row=>{
        const meta=extra.get(rowKey(row.key))
        if(!meta)return row
        const next={...row}
        if(meta.name?.trim())next.name=meta.name
        if(meta.waitingReason?.trim())next.waitingReason=meta.waitingReason
        return next
      })
    }
    // Evaluate membership before slicing. Count and page share this projection.
    const needsMetadata=query.todo||!!query.search
    if(query.todo)selected=selected.filter(r=>r.status==='REQUESTED'||r.status==='FAILED')
    if(needsMetadata){
      selected=await annotate(selected)
      if(query.todo)selected=selected.filter(r=>r.status==='FAILED'||!['DEPENDENCY','NOTES_ONLY','DELETED'].includes(r.waitingReason??''))
      if(query.search)selected=selected.filter(r=>[r.projectName,r.canonicalVersion,r.key.taskId,r.name]
        .some(x=>x?.toLowerCase().includes(query.search)))
    }
    const start=resume===null?0:selected.findIndex(row=>afterPosition(row,resume))
    const from=start<0?selected.length:start
    const page=selected.slice(from,from+query.limit)
    const data=metadata&&!needsMetadata?await annotate(page):page
    const answer:Read<TaskRow>={data,scope,revision:store.snapshot().revision,observedAt:clock.now(),
      completeness:gaps.length===0?{status:'complete'}:{status:'partial',gaps},allowedActions:[]}
    if(from+query.limit<selected.length)answer.nextCursor=encodeCursor({snapshot,position:positionOf(page[page.length-1] as TaskRow)})
    log.write({event:'tasks.scanned',actor:subject,rows:page.length,gaps,zone:timeZone,resumed:resume!==null})
    return {page:answer,total:selected.length}
  }
  async function scanTasks(subject:Id,input:unknown,cursor?:unknown):Promise<Read<TaskRow>>{
    return (await queryTasks(subject,input,cursor,true)).page
  }
  async function countTasks(subject:Id,input:unknown){
    const {page,total}=await queryTasks(subject,input,undefined,false)
    return {total,scope:page.scope,revision:page.revision,observedAt:page.observedAt,completeness:page.completeness}
  }

  async function readTask(subject:Id,input:unknown):Promise<TaskDetail>{
    const parsed=parseTaskKey(input)
    if(!parsed.ok)throw invalid(parsed.error.path)
    const key=parsed.value
    const seen=await catalog(subject)
    const project=seen.projects.find(item=>item.projectId===key.projectId)
    // Not found reads the same for a task the subject may not see and for one that is not there.
    if(project===undefined||!project.versions.some(item=>item.versionId===key.versionId))throw notFound()
    const loaded=await facts(subject)
    // Without the runs the detail would show a task without runs, which may not be true.
    if(loaded.gaps.includes(RUNS_ATTEMPTS))throw new Refusal(503,'SOURCE_UNAVAILABLE',{retryable:true,actions:[RETRY]})
    const ofTask:TaskFacts={requests:loaded.facts.requests.filter(item=>{const own=taskOf(item.target);return own!==null&&same(own,key)&&!item.requestId.startsWith('planned-')}),
      attempts:loaded.facts.attempts.filter(item=>{const own=taskOf(item.target);return own!==null&&same(own,key)})}
    if(ofTask.requests.length===0&&ofTask.attempts.length===0)throw notFound()
    const runsOfTask=runsOf(ofTask)
    log.write({event:'task.read',actor:subject,runs:runsOfTask.length,gaps:loaded.gaps})
    return {...rowOf(key,project,ofTask),current:currentRun(runsOfTask),runs:runsOfTask,gaps:loaded.gaps}
  }

  return {timeZone,scanTasks,countTasks,readTask}
}
