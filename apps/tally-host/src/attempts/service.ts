// The attempts module: what a run produced, archived under its own name and read back verified.
// A run is recorded first, as the contract states it; then its logs, commits, artifacts and the
// context it saw are appended, each to the namespace of its group, where the same key with the same
// content adds nothing and another content is a conflict. Nothing is appended to a run that ended,
// and a run ends only when every output it declares is already archived in the content it declares.
// An object is read back and hashed before it is archived and again before it is shown; a subject's
// permission is read at every call; what a subject may not see is not found.
import {createHash} from 'node:crypto'
import type {Id,Phase,Read,Scope} from '../../../../packages/tally-contracts/src/index.ts'
import {parseTaskKey} from '../../../../packages/tally-contracts/src/index.ts'
import type {ArtifactRef,Attempt,ContextRef,Ref,Target} from '../../../../packages/tally-contracts/src/teams/index.ts'
import {parseArtifactRef,parseAttempt,parseContextRef} from '../../../../packages/tally-contracts/src/teams/index.ts'
import type {Clock,Log,Projects} from '../ports/index.ts'
import {Refusal,need,read} from '../ports/index.ts'
import type {Store} from '../storage/store.ts'
import {decodeCursor,encodeCursor} from './cursor.ts'
import type {ContentCheck} from './media.ts'
import {INLINE_TYPES,ATTACHMENT_TYPES,NotTheType,placed} from './media.ts'
import {digestOf,isDigest} from './objects.ts'
import type {Objects} from './objects.ts'
import {ATTEMPT_BY_ID,ATTEMPT_BY_REQUEST,ATTEMPT_COLUMNS,RESOURCE_BY_NAMESPACE,RESOURCE_COLUMNS,attemptOf,resourceOf,rowOf,rowsOf,writing} from './store.ts'
import type {AttemptRow,ResourceRow,Row} from './store.ts'

export type AttemptDeps={store:Store,clock:Clock,log:Log,projects:Projects,objects:Objects}
export type AttemptOptions={maxInlineBytes?:number}
export type Counts={logs:number,commits:number,artifacts:number,diagnostics:number,context:number}
export type AttemptView={attempt:Attempt,finished:boolean,counts:Counts,recorded:boolean}
export const GROUPS=['logs','commits','artifacts','context'] as const
export type Group=typeof GROUPS[number]
export type Page={limit:number,cursor:unknown}
type Kept={position:number,size:number|null,inline:boolean,createdAt:string}
export type LogView={schemaVersion:1,attemptId:Id,kind:'log',ref:Ref,stream:Id,seq:number}&Kept
export type CommitView={schemaVersion:1,attemptId:Id,kind:'commit',repoId:Id,commit:string,position:number,createdAt:string}
export type ArtifactView={schemaVersion:1,attemptId:Id,kind:'artifact'|'diagnostic',ref:Ref}&Kept
export type ContextView={schemaVersion:1,attemptId:Id,kind:'context',entry:ContextRef}&Kept
export type ResourceView=LogView|CommitView|ArtifactView|ContextView
export type Appended<T>=T&{appended:boolean}
export type OpenedRef={attemptId:Id,kind:'log'|'artifact'|'diagnostic',ref:Ref,mediaType:string,inline:boolean,bytes:Uint8Array}
  |{attemptId:Id,kind:'context',entry:ContextRef,ref:Ref,mediaType:string,inline:boolean}&({url:string}|{bytes:Uint8Array})
export type Attempts={
  recordAttempt(subject:Id,attempt:unknown):Promise<AttemptView>
  // A log, a commit, an artifact or a diagnostic as the contract states it, with its bytes when
  // they are not already an object of the store.
  appendResource(subject:Id,artifact:unknown,bytes?:Uint8Array):Promise<Appended<ResourceView>>
  appendContext(subject:Id,attemptId:unknown,context:unknown,bytes?:Uint8Array):Promise<Appended<ContextView>>
  listAttempts(subject:Id,key:unknown,page?:unknown):Promise<Read<AttemptView>>
  listResources(subject:Id,attemptId:unknown,group:unknown,page?:unknown):Promise<Read<ResourceView>>
  openRef(subject:Id,refId:unknown):Promise<OpenedRef>
}

const DEFAULT_PAGE=50,MAX_PAGE=200,DEFAULT_INLINE=32*1024*1024
const HANDLE=/^[A-Za-z0-9][A-Za-z0-9._-]*$/
const INLINE=new Set<string>(INLINE_TYPES),ATTACHMENT=new Set<string>(ATTACHMENT_TYPES)
const empty=():Counts=>({logs:0,commits:0,artifacts:0,diagnostics:0,context:0})
const invalid=(path:string):Refusal=>new Refusal(422,'INVALID_INPUT',{path})
const notFound=():Refusal=>new Refusal(404,'NOT_FOUND')
const forbidden=():Refusal=>new Refusal(403,'FORBIDDEN')
const conflict=(code:string,path?:string):Refusal=>new Refusal(409,code,path===undefined?{}:{path})
const handleOf=(value:unknown,path:string):Id=>{
  if(typeof value!=='string'||!HANDLE.test(value)||value.length>128)throw invalid(path)
  return value as Id
}
const same=(left:unknown,right:unknown):boolean=>JSON.stringify(left)===JSON.stringify(right)
// The place of a target: a task has a key, a DAG a project, a version and a phase.
const placeOf=(target:Target):{projectId:Id,versionId:Id,phase:Phase,taskId:Id|null}=>target.kind==='TASK'
  ?{projectId:target.key.projectId,versionId:target.key.versionId,phase:target.key.phase,taskId:target.key.taskId}
  :{projectId:target.projectId,versionId:target.versionId,phase:target.phase,taskId:null}
// What makes a run the run it is: everything but its end and its outputs.
const identityOf=(attempt:Attempt):string=>JSON.stringify({attemptId:attempt.attemptId,requestId:attempt.requestId,attemptNo:attempt.attemptNo,
  claim:attempt.claim,target:attempt.target,executor:attempt.executor,profileId:attempt.profileId,profileRevision:attempt.profileRevision,
  policyRevision:attempt.policyRevision,inputDigest:attempt.inputDigest,workspace:attempt.workspace,startedAt:attempt.startedAt})
const entryOf=(row:ResourceRow):ContextRef=>{
  const entry:ContextRef={schemaVersion:1,ref:row.ref as Ref,historic:row.extra.historic===true}
  if(row.extra.path!==undefined)entry.path=String(row.extra.path)
  if(row.extra.url!==undefined)entry.url=String(row.extra.url)
  if(row.extra.locator!==undefined)entry.locator=String(row.extra.locator) as Id
  return entry
}

// The namespace of a resource: the key it is deduplicated by within its run.
export function namespaceOf(item:{kind:string;stream?:Id;seq?:number;repoId?:Id;commit?:string;ref?:Ref}):string{
  if(item.kind==='log')return `log:${item.stream}:${item.seq}`
  if(item.kind==='commit')return `commit:${item.repoId}:${item.commit}`
  return `${item.kind}:${item.ref?.refId??''}`
}
const viewOf=(row:ResourceRow):ResourceView=>{
  const kept:Kept={position:row.position,size:row.size,inline:row.extra.inline===true,createdAt:row.createdAt}
  if(row.kind==='log')return {schemaVersion:1,attemptId:row.attemptId as Id,kind:'log',ref:row.ref as Ref,stream:row.stream as Id,seq:row.seq as number,...kept}
  if(row.kind==='commit')return {schemaVersion:1,attemptId:row.attemptId as Id,kind:'commit',repoId:row.extra.repoId as Id,commit:String(row.extra.commit),
    position:row.position,createdAt:row.createdAt}
  if(row.kind==='context')return {schemaVersion:1,attemptId:row.attemptId as Id,kind:'context',entry:entryOf(row),...kept}
  return {schemaVersion:1,attemptId:row.attemptId as Id,kind:row.kind,ref:row.ref as Ref,...kept}
}
// Whether an archived row is the output a run declares: the same slot, the same content.
const sameResource=(row:ResourceRow,output:ArtifactRef):boolean=>{
  if(row.kind!==output.kind)return false
  if(output.kind==='commit')return row.extra.repoId===output.repoId&&row.extra.commit===output.commit
  return row.ref!==null&&row.ref.digest===output.ref.digest
}
const concat=(chunks:Uint8Array[]):Uint8Array=>{
  const whole=new Uint8Array(chunks.reduce((sum,chunk)=>sum+chunk.byteLength,0))
  let at=0
  for(const chunk of chunks){whole.set(chunk,at);at+=chunk.byteLength}
  return whole
}

export function createAttempts(deps:AttemptDeps,options:AttemptOptions={}):Attempts{
  const {store,clock,log,projects,objects}=deps
  const maxInlineBytes=options.maxInlineBytes??DEFAULT_INLINE
  if(!Number.isSafeInteger(maxInlineBytes)||maxInlineBytes<1)throw new Error('an inline limit of at least one byte')

  // ---- access, read now ----------------------------------------------------------------------------------
  async function accessOf(subject:Id,projectId:Id,write:boolean):Promise<void>{
    const access=await projects.access(projectId,subject)
    if(access===null)throw notFound()
    if(write&&access!=='write')throw forbidden()
  }
  async function runOf(subject:Id,attemptId:unknown,write:boolean):Promise<AttemptRow>{
    const row=rowOf(store,ATTEMPT_BY_ID,[handleOf(attemptId,'attemptId')])
    if(row===undefined)throw notFound()
    const run=attemptOf(row)
    await accessOf(subject,run.projectId as Id,write)
    return run
  }
  // The counts of a run, one per group, from the rows of that run alone: a commit is a commit row,
  // never a log that says so.
  const GROUP_OF:Record<string,keyof Counts>={log:'logs',commit:'commits',artifact:'artifacts',diagnostic:'diagnostics',context:'context'}
  const countsOf=(attemptIds:Id[]):Map<Id,Counts>=>{
    const counts=new Map<Id,Counts>(attemptIds.map(id=>[id,empty()]))
    if(attemptIds.length===0)return counts
    const rows=rowsOf(store,'SELECT attempt_id, kind, COUNT(*) AS n FROM attempt_resources WHERE attempt_id IN ('
      +attemptIds.map(()=>'?').join(',')+') GROUP BY attempt_id, kind',attemptIds)
    for(const row of rows){const count=counts.get(String(row.attempt_id) as Id),group=GROUP_OF[String(row.kind)];if(count!==undefined&&group!==undefined)count[group]=Number(row.n)}
    return counts
  }

  // ---- objects: archived and shown only as read back and verified ------------------------------------------
  // The object as stored, hashed and judged while it is read. `damage` names a digest that does not
  // match, as it is named where it is found. For the opening the bytes are handed back, whole.
  async function verified(ref:Ref,damage:{code:string,status:number},forOpening:boolean):Promise<{size:number,inline:boolean,bytes?:Uint8Array}>{
    const where=placed(ref.mediaType)
    if(where===null)throw new Refusal(415,'MEDIA_TYPE_REFUSED',{path:'ref.mediaType'})
    const known=await objects.stat(ref.digest)
    if(known===null)throw new Refusal(410,'REF_GONE',{path:'ref.digest'})
    if(forOpening&&known.size>maxInlineBytes)throw new Refusal(413,'REF_TOO_LARGE',{path:'ref.digest'})
    const stream=await objects.read(ref.digest)
    if(stream===null)throw new Refusal(410,'REF_GONE',{path:'ref.digest'})
    const hash=createHash('sha256'),check:ContentCheck=where.check()
    let size=0
    const chunks:Uint8Array[]=[]
    for await(const part of stream){
      hash.update(part);size+=part.byteLength
      try{check.push(part)}catch(error){if(error instanceof NotTheType)throw invalid('bytes');throw error}
      if(forOpening&&size>maxInlineBytes)throw new Refusal(413,'REF_TOO_LARGE',{path:'ref.digest'})
      if(forOpening)chunks.push(part)
    }
    try{check.end()}catch(error){if(error instanceof NotTheType)throw invalid('bytes');throw error}
    if(hash.digest('hex')!==ref.digest)throw new Refusal(damage.status,damage.code,{path:'ref.digest'})
    return forOpening?{size,inline:where.inline,bytes:concat(chunks)}:{size,inline:where.inline}
  }
  // What is archived: the bytes given, which must be the digest declared, or an object the executor
  // put before; either way it is read back from the store before a row says it exists.
  async function archive(ref:Ref,bytes:Uint8Array|undefined):Promise<{size:number,inline:boolean}>{
    if(placed(ref.mediaType)===null)throw new Refusal(415,'MEDIA_TYPE_REFUSED',{path:'ref.mediaType'})
    if(bytes!==undefined){
      if(digestOf(bytes)!==ref.digest)throw invalid('ref.digest')
      await objects.put(bytes)
    } else if(!isDigest(ref.digest)||await objects.stat(ref.digest)===null)throw conflict('OBJECT_MISSING','ref.digest')
    return verified(ref,{code:'OBJECT_DAMAGED',status:409},false)
  }

  // ---- recording a run -----------------------------------------------------------------------------------
  async function recordAttempt(subject:Id,input:unknown):Promise<AttemptView>{
    const parsed=parseAttempt(input)
    if(!parsed.ok&&parsed.error.path==='outputs'&&input&&typeof input==='object'){
      const a=input as {attemptId?:string,outputs?:{attemptId?:string}[]}
      if(Array.isArray(a.outputs)){
        const at=a.outputs.findIndex(o=>o&&o.attemptId!==a.attemptId)
        if(at!==-1)throw new Refusal(422,'OUTPUT_UNKNOWN',{path:`outputs[${at}]`})
      }
    }
    if(!parsed.ok)throw invalid(parsed.error.path)
    const attempt=parsed.value
    const place=placeOf(attempt.target)
    // A run is written by a writer of its project, and its version is the project's.
    await accessOf(subject,place.projectId,true)
    if(!(await projects.versions(place.projectId)).some(version=>version.versionId===place.versionId))throw new Refusal(422,'TARGET_MISMATCH',{path:'target.versionId'})
    const recorded=writing(store,read=>{
      const storedRow=read(ATTEMPT_BY_ID,[attempt.attemptId])
      if(storedRow!==undefined){
        const stored=attemptOf(storedRow)
        if(identityOf(stored.record)!==identityOf(attempt))throw conflict('ATTEMPT_CONFLICT','attemptId')
        if(stored.finished){
          if(attempt.endedAt===undefined)throw conflict('ATTEMPT_FINISHED')
          if(!same(stored.record,attempt))throw conflict('ATTEMPT_CONFLICT','endedAt')
          return {value:false,apply:()=>{}}
        }
        if(attempt.endedAt===undefined)return {value:false,apply:()=>{}}
        // The run ends: every output it declares is already archived, in the content it declares.
        attempt.outputs.forEach((output,at)=>{
          const row=read(RESOURCE_BY_NAMESPACE,[attempt.attemptId,namespaceOf(output)])
          if(row===undefined||!sameResource(resourceOf(row),output))throw new Refusal(422,'OUTPUT_UNKNOWN',{path:`outputs[${at}]`})
        })
        return {value:false,apply:tx=>{
          tx.run('UPDATE attempts SET finished = 1, record = ? WHERE attempt_id = ?',[JSON.stringify(attempt),attempt.attemptId])
          log.write({event:'attempt.finished',actor:subject,attemptId:attempt.attemptId,exitCode:attempt.exitCode})
        }}
      }
      if(read(ATTEMPT_BY_REQUEST,[attempt.requestId,attempt.attemptNo])!==undefined)throw conflict('ATTEMPT_CONFLICT','attemptId')
      if(attempt.outputs.length>0)throw new Refusal(422,'OUTPUT_UNKNOWN',{path:'outputs[0]'})
      return {value:true,apply:tx=>{
        // A run may be stated whole, with its end; then it is recorded as ended.
        tx.run('INSERT INTO attempts(attempt_id, request_id, attempt_no, subject, project_id, version_id, phase, task_id, finished, record, created_at)'
          +' VALUES (?,?,?,?,?,?,?,?,?,?,?)',[attempt.attemptId,attempt.requestId,attempt.attemptNo,subject,place.projectId,place.versionId,place.phase,
          place.taskId,attempt.endedAt===undefined?0:1,JSON.stringify(attempt),clock.now()])
        log.write({event:'attempt.recorded',actor:subject,attemptId:attempt.attemptId})
      }}
    })
    const run=attemptOf(rowOf(store,ATTEMPT_BY_ID,[attempt.attemptId]) as Row)
    return {attempt:run.record,finished:run.finished,counts:countsOf([attempt.attemptId]).get(attempt.attemptId)??empty(),recorded}
  }

  // ---- appending -----------------------------------------------------------------------------------------
  // One append: the resource is judged and its object archived outside the transaction; inside it
  // the run is read again, and the row is written unless its namespace already holds other content.
  function append(attemptId:Id,namespace:string,columns:{kind:string;ref:Ref|null;stream:Id|null;seq:number|null;extra:Record<string,unknown>},
    size:number|null,inline:boolean,differs:(existing:ResourceRow)=>string|undefined):Appended<ResourceView>{
    const out:{row:ResourceRow|null,appended:boolean}={row:null,appended:true}
    writing(store,read=>{
      const current=read(ATTEMPT_BY_ID,[attemptId])
      if(current===undefined)throw notFound()
      if(attemptOf(current).finished)throw conflict('ATTEMPT_FINISHED')
      const existing=read(RESOURCE_BY_NAMESPACE,[attemptId,namespace])
      if(existing!==undefined){
        const row=resourceOf(existing)
        const path=row.kind===columns.kind?differs(row):'ref.digest'
        if(path!==undefined)throw conflict('RESOURCE_CONFLICT',path)
        out.row=row;out.appended=false
        return {value:undefined,apply:()=>{}}
      }
      return {value:undefined,apply:tx=>{
        tx.run('INSERT INTO attempt_resources(attempt_id, namespace, kind, ref_id, ref, stream, seq, extra, size, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
          [attemptId,namespace,columns.kind,columns.ref?.refId??null,columns.ref===null?null:JSON.stringify(columns.ref),columns.stream,columns.seq,
            JSON.stringify({...columns.extra,inline}),size,clock.now()])
        out.row=resourceOf(read(RESOURCE_BY_NAMESPACE,[attemptId,namespace]) as Row)
      }}
    })
    return {...(viewOf(out.row as ResourceRow)),appended:out.appended}
  }
  async function appendResource(subject:Id,input:unknown,bytes?:Uint8Array):Promise<Appended<ResourceView>>{
    const parsed=parseArtifactRef(input)
    if(!parsed.ok)throw invalid(parsed.error.path)
    const artifact=parsed.value
    await runOf(subject,artifact.attemptId,true)
    if(artifact.kind==='commit')return append(artifact.attemptId,namespaceOf(artifact),{kind:'commit',ref:null,stream:null,seq:null,
      extra:{repoId:artifact.repoId,commit:artifact.commit}},null,false,
      existing=>existing.extra.repoId===artifact.repoId&&existing.extra.commit===artifact.commit?undefined:'commit')
    // The type is judged before anything is read; the object is archived only as read back.
    const object=await archive(artifact.ref,bytes)
    const appended=append(artifact.attemptId,namespaceOf(artifact),artifact.kind==='log'
      ?{kind:'log',ref:artifact.ref,stream:artifact.stream,seq:artifact.seq,extra:{}}
      :{kind:artifact.kind,ref:artifact.ref,stream:null,seq:null,extra:{}},object.size,object.inline,
      existing=>existing.ref?.digest===artifact.ref.digest?undefined:'ref.digest')
    if(appended.appended)log.write({event:'resource.appended',actor:subject,attemptId:artifact.attemptId,kind:artifact.kind,size:object.size})
    return appended
  }
  async function appendContext(subject:Id,attemptId:unknown,input:unknown,bytes?:Uint8Array):Promise<Appended<ContextView>>{
    const parsed=parseContextRef(input)
    if(!parsed.ok)throw invalid(parsed.error.path)
    const context=parsed.value,id=handleOf(attemptId,'attemptId')
    await runOf(subject,id,true)
    // A link is an address and has no object; everything else of the context is archived as read back.
    const link=context.ref.kind==='link'
    const object=link?{size:null,inline:false}:await archive(context.ref,bytes as Uint8Array)
    const extra:Record<string,unknown>={historic:context.historic,...(context.path===undefined?{}:{path:context.path}),
      ...(context.url===undefined?{}:{url:context.url}),...(context.locator===undefined?{}:{locator:context.locator})}
    const appended=append(id,`context:${context.ref.refId}`,{kind:'context',ref:context.ref,stream:null,seq:null,extra},object.size,object.inline,
      existing=>{
        if(existing.ref?.digest!==context.ref.digest)return 'ref.digest'
        for(const field of ['url','path','locator','historic'] as const)
          if(!same(existing.extra[field],extra[field]))return field==='historic'?'historic':field
        return undefined
      })
    if(appended.appended)log.write({event:'resource.appended',actor:subject,attemptId:id,kind:'context',size:object.size})
    return appended as Appended<ContextView>
  }

  // ---- lists ---------------------------------------------------------------------------------------------
  function pageOf(input:unknown):Page{
    const result=read(():Page=>{
      need(input===undefined||input===null||(input!==null&&typeof input==='object'&&Array.isArray(input)===false),'$')
      if(input===undefined||input===null)return {limit:DEFAULT_PAGE,cursor:null}
      const record=input as Record<string,unknown>
      for(const name of Object.keys(record))need(name==='limit'||name==='cursor',name)
      const limit=record.limit
      need(limit===undefined||limit===null||(Number.isSafeInteger(limit)&&Number(limit)>=1&&Number(limit)<=MAX_PAGE),'limit')
      return {limit:limit===undefined||limit===null?DEFAULT_PAGE:Number(limit),cursor:record.cursor===undefined?null:record.cursor}
    })
    if(!result.ok)throw invalid(result.error.path)
    return result.value
  }
  const answerOf=<T>(data:T[],scope:Scope):Read<T>=>({data,scope,revision:store.snapshot().revision,observedAt:clock.now(),completeness:{status:'complete'},allowedActions:[]})
  async function listAttempts(subject:Id,input:unknown,pageInput:unknown):Promise<Read<AttemptView>>{
    const parsed=parseTaskKey(input)
    if(!parsed.ok)throw invalid(parsed.error.path)
    const key=parsed.value,page=pageOf(pageInput)
    await accessOf(subject,key.projectId,false)
    if(!(await projects.versions(key.projectId)).some(version=>version.versionId===key.versionId))throw notFound()
    // Bound the opaque cursor independently of identifier lengths and UTF-8 expansion.
    const scopeKey=JSON.stringify([key.projectId,key.versionId,key.phase,key.taskId])
    const list='runs:'+createHash('sha256').update(scopeKey).digest('hex')
    const after=decodeCursor(page.cursor,list)??decodeCursor(page.cursor,'runs:'+scopeKey)
    const cursor=Array.isArray(after)&&Number.isSafeInteger(after[1])?after:null
    const rows=rowsOf(store,'SELECT '+ATTEMPT_COLUMNS+' FROM attempts WHERE project_id = ? AND version_id = ? AND phase = ? AND task_id = ?'
      +(cursor?' AND (attempt_no,attempt_id) < (?,?)':'')+' ORDER BY attempt_no DESC,attempt_id DESC LIMIT ?',
      [key.projectId,key.versionId,key.phase,key.taskId,...(cursor?[cursor[1],cursor[0]]:[]),page.limit+1],page.limit+1)
    const more=rows.length>page.limit,runs=rows.slice(0,page.limit).map(attemptOf),counts=countsOf(runs.map(run=>run.attemptId as Id))
    const scope:Scope={kind:'OBJECT',projectId:key.projectId,versionId:key.versionId,objectKind:'TASK' as Id,id:key.taskId}
    const answer=answerOf(runs.map(run=>({attempt:run.record,finished:run.finished,counts:counts.get(run.attemptId as Id)??empty(),recorded:false})),scope)
    if(more&&runs.length>0)answer.nextCursor=encodeCursor({list,after:[runs.at(-1)!.attemptId,runs.at(-1)!.attemptNo]}) as Id
    return answer
  }
  async function listResources(subject:Id,attemptId:unknown,groupInput:unknown,pageInput:unknown):Promise<Read<ResourceView>>{
    const id=handleOf(attemptId,'attemptId'),page=pageOf(pageInput)
    const group=handleOf(groupInput,'group') as Group
    if(!GROUPS.includes(group))throw invalid('group')
    const run=await runOf(subject,id,false)
    const list=`${group}:${id}`,after=decodeCursor(page.cursor,list)
    // Logs go by stream and number; the other groups in the order they were appended.
    const byLog=group==='logs'&&Array.isArray(after)&&after.length===2
    const byPosition=!byLog&&after!==null&&typeof after==='number'
    const filter=group==='logs'?'kind = ?':group==='artifacts'?'kind IN (?, ?)':'kind = ?'
    const kinds=group==='artifacts'?['artifact','diagnostic']:[group==='logs'?'log':group==='commits'?'commit':'context']
    const sql='SELECT '+RESOURCE_COLUMNS+' FROM attempt_resources WHERE attempt_id = ? AND '+filter
      +(byLog?' AND (stream > ? OR (stream = ? AND seq > ?))':byPosition?' AND position > ?':'')
      +(group==='logs'?' ORDER BY stream, seq LIMIT ?':' ORDER BY position LIMIT ?')
    const rows=rowsOf(store,sql,[id,...kinds,...(byLog?[after[0],after[0],after[1]]:byPosition?[after]:[]),page.limit+1],page.limit+1)
    const more=rows.length>page.limit,data=rows.slice(0,page.limit).map(resourceOf)
    const scope:Scope={kind:'OBJECT',projectId:run.projectId as Id,versionId:run.versionId as Id,objectKind:'ATTEMPT' as Id,id}
    const answer=answerOf(data.map(viewOf),scope)
    if(more&&data.length>0){
      const last=data[data.length-1] as ResourceRow
      answer.nextCursor=encodeCursor({list,after:group==='logs'?[String(last.stream),Number(last.seq)]:last.position}) as Id
    }
    return answer
  }

  // ---- opening a ref -------------------------------------------------------------------------------------
  async function openRef(subject:Id,refId:unknown):Promise<OpenedRef>{
    const id=handleOf(refId,'refId')
    // A ref names one resource; when it would name more, it is refused, never guessed.
    const found=rowsOf(store,'SELECT '+RESOURCE_COLUMNS+' FROM attempt_resources WHERE ref_id = ?',[id],2)
    if(found.length===0)throw notFound()
    if(found.length>1)throw conflict('REF_AMBIGUOUS','refId')
    const row=resourceOf(found[0] as Row)
    await runOf(subject,row.attemptId,false)
    if(row.ref===null)throw notFound()
    const base={attemptId:row.attemptId as Id,ref:row.ref,mediaType:row.ref.mediaType}
    if(row.kind==='context'){
      const entry=entryOf(row)
      if(row.ref.kind==='link'){
        if(typeof row.extra.url!=='string')throw notFound()
        log.write({event:'ref.opened',actor:subject,attemptId:row.attemptId,kind:'context',size:null})
        return {...base,kind:'context',entry,inline:false,url:row.extra.url}
      }
      const checked=await verified(row.ref,{code:'REF_DAMAGED',status:409},true)
      log.write({event:'ref.opened',actor:subject,attemptId:row.attemptId,kind:'context',size:checked.size})
      return {...base,kind:'context',entry,inline:checked.inline,bytes:checked.bytes as Uint8Array}
    }
    const checked=await verified(row.ref,{code:'REF_DAMAGED',status:409},true)
    log.write({event:'ref.opened',actor:subject,attemptId:row.attemptId,kind:row.kind,size:checked.size})
    return {...base,kind:row.kind as 'log'|'artifact'|'diagnostic',inline:checked.inline,bytes:checked.bytes as Uint8Array}
  }

  return {recordAttempt,appendResource,appendContext,listAttempts,listResources,openRef}
}
