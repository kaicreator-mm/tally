// R8.1 C03 Host continuity preview orchestration (read-only).
// Reuses existing TaskIndex (paginated, subject-bound visibility), C02 read-only GitHub / local Git
// source ports and business C03 reconcileContinuity. Never writes Store, never binds or rebinds a
// project, never executes repository text, never mutates active views or advances sync watermarks.
// actor is injected from the Host subject argument, never trusted from request.scope.actor.
import type {Id,Phase} from '../../../../packages/tally-contracts/src/index.ts'
import type {Scope,Coverage,Observation} from '../../../../packages/tally-contracts/src/continuity/index.ts'
import {parseScope,parseAnchor} from '../../../../packages/tally-contracts/src/continuity/index.ts'
import {reconcileContinuity} from '../../../../packages/tally-engineering-business/src/index.ts'
import type {
  ReconcileInput,ReconcileResult,TaskIndexTaskEntry,
} from '../../../../packages/tally-engineering-business/src/index.ts'
import type {TaskIndex} from '../task-index/index.ts'
import {combineCoverage,digestOf} from './delta.ts'
import type {SourceReadResult,SourceDiagnostic,GithubSourceInput,LocalGitInput} from './sources/index.ts'

export type SourceReader<I>={read(input:I):Promise<SourceReadResult>}

export type ContinuityPreviewPorts={
  taskIndex?:Pick<TaskIndex,'scanTasks'>
  github?:SourceReader<GithubSourceInput>
  local?:SourceReader<LocalGitInput>
}

export type BuildContinuityPreviewInput=ReconcileInput&{
  sourceReads?:readonly SourceReadResult[]
  diagnostics?:readonly SourceDiagnostic[]
}

export type HostContinuityPreview=ReconcileResult&{
  sourceDigests:string[]
  diagnostics:SourceDiagnostic[]
}

export type ReadContinuityPreviewRequest=Omit<BuildContinuityPreviewInput,'scope'> & {
  scope:Scope
  github?:Omit<GithubSourceInput,'scope'>|null
  local?:Omit<LocalGitInput,'scope'>|null
  taskIndexPhase?:Phase|null
  maxTaskIndexPages?:number
}

const cmpStr=(a:string,b:string)=>a<b?-1:a>b?1:0
const sortedUnique=(xs:readonly string[])=>[...new Set(xs)].sort(cmpStr)

function mergePreviewCoverage(items:readonly Coverage[]):Coverage{
  return combineCoverage(items)
}

function diagnosticsOf(sourceReads:readonly SourceReadResult[],extra:readonly SourceDiagnostic[]):SourceDiagnostic[]{
  const map=new Map<string,SourceDiagnostic>()
  for(const d of [...sourceReads.flatMap(r=>r.diagnostics),...extra]){
    const key=d.code+'|'+d.resource+'|'+String(d.status)
    if(!map.has(key))map.set(key,{...d})
  }
  return [...map.values()].sort((a,b)=>cmpStr(a.code,b.code)||cmpStr(a.resource,b.resource)||(a.status??-1)-(b.status??-1))
}

// Pure synchronous assembly over already-read C02 results and existing TaskIndex rows/plan/evidence.
export function buildContinuityPreview(input:BuildContinuityPreviewInput):HostContinuityPreview{
  const scopeParsed=parseScope(input.scope)
  if(!scopeParsed.ok)throw new Error('INVALID_SCOPE:'+scopeParsed.error.path)
  const anchorParsed=parseAnchor(input.anchor)
  if(!anchorParsed.ok)throw new Error('INVALID_ANCHOR:'+anchorParsed.error.path)

  const sourceReads=input.sourceReads??[]
  const sourceDigests=sortedUnique(sourceReads.map(r=>r.sourceDigest))
  const observations:Observation[]=[
    ...(input.observations??[]),
    ...sourceReads.flatMap(r=>r.observations),
  ]
  const coverage=mergePreviewCoverage([
    ...sourceReads.map(r=>r.coverage),
    ...(input.coverage?[input.coverage]:[]),
  ])
  const mappingFrozen=input.mappingFrozen===true||sourceReads.some(r=>r.mappingFrozen)

  const firstNonNull=(pick:(r:SourceReadResult)=>string|null):string|null=>{
    for(const r of sourceReads){const v=pick(r);if(v!==null&&v!==undefined)return v}
    return null
  }
  const sourceReadSummary=input.sourceRead??(sourceReads.length>0?{
    coverage,mappingFrozen,
    headSha:firstNonNull(r=>r.headSha),
    treeSha:firstNonNull(r=>r.treeSha),
    baseSha:firstNonNull(r=>r.baseSha),
  }:null)

  // Content-bound sourceDigest from C02 state digests: independent of observation wall-clock observedAt.
  const combinedSourceDigest=input.sourceDigest
    ??(sourceDigests.length>0?digestOf({policyVersion:'r8.1-c03',sources:sourceDigests}):undefined)

  const bizInput:ReconcileInput={
    ...input,
    scope:scopeParsed.value,
    anchor:anchorParsed.value,
    observations,
    coverage,
    mappingFrozen,
    ...(sourceReadSummary?{sourceRead:sourceReadSummary}:{}),
    ...(combinedSourceDigest?{sourceDigest:combinedSourceDigest}:{}),
  }
  const result=reconcileContinuity(bizInput)
  return {
    ...result,
    sourceDigests,
    diagnostics:diagnosticsOf(sourceReads,input.diagnostics??[]),
  }
}

export function previewContinuity(input:BuildContinuityPreviewInput):HostContinuityPreview{
  return buildContinuityPreview(input)
}

export function tryBuildContinuityPreview(input:BuildContinuityPreviewInput):
  {ok:true,value:HostContinuityPreview}|{ok:false,error:{code:string,path:string}}{
  try{
    return {ok:true,value:buildContinuityPreview(input)}
  }catch(e){
    const msg=e instanceof Error?e.message:String(e)
    const idx=msg.indexOf(':')
    return {ok:false,error:{code:idx>0?msg.slice(0,idx):'PREVIEW_FAILED',path:idx>0?msg.slice(idx+1):'$'}}
  }
}

// Read-only async orchestration for Host routes/CLI/MCP. Remote source reads run outside any Store
// transaction; TaskIndex scans enforce per-subject visibility inside the existing TaskIndex service.
export async function readContinuityPreview(
  ports:ContinuityPreviewPorts,
  subject:Id,
  request:ReadContinuityPreviewRequest,
):Promise<HostContinuityPreview>{
  if(typeof subject!=='string'||subject.trim().length===0)throw new Error('INVALID_SUBJECT:subject')
  const scopeParsed=parseScope(request.scope)
  if(!scopeParsed.ok)throw new Error('INVALID_SCOPE:'+scopeParsed.error.path)
  const scoped=parseScope({...scopeParsed.value,actor:subject})
  if(!scoped.ok)throw new Error('INVALID_SCOPE:'+scoped.error.path)
  const scope:Scope=scoped.value

  const portGaps:string[]=[]
  const rowMap=new Map<string,TaskIndexTaskEntry>()
  const rowKeyOf=(r:TaskIndexTaskEntry)=>JSON.stringify([r.key.projectId,r.key.versionId,r.key.phase,r.key.taskId])
  for(const r of request.taskIndex??[]){
    const k=rowKeyOf(r)
    if(!rowMap.has(k))rowMap.set(k,r)
  }

  if(ports.taskIndex){
    let cursor:string|null=null
    const seenCursors=new Set<string>()
    const maxPages=request.maxTaskIndexPages??100
    for(let pageNum=1;pageNum<=maxPages;pageNum++){
      const query:Record<string,unknown>={
        projectId:scope.projectId,versionId:scope.versionId,limit:200,cursor,
        ...(request.taskIndexPhase!==undefined&&request.taskIndexPhase!==null?{phase:request.taskIndexPhase}:{}),
      }
      const page=await ports.taskIndex.scanTasks(subject,query)
      for(const row of page.data){
        const k=rowKeyOf(row)
        if(!rowMap.has(k))rowMap.set(k,row)
      }
      if(page.completeness.status==='partial'){
        portGaps.push('TASK_INDEX_PARTIAL')
        for(const g of page.completeness.gaps)portGaps.push('TASK_INDEX_GAP:'+String(g))
      }
      const next=page.nextCursor===undefined?null:String(page.nextCursor)
      if(next===null)break
      if(seenCursors.has(next)||next===cursor){
        portGaps.push('TASK_INDEX_CURSOR_LOOP')
        break
      }
      seenCursors.add(next)
      cursor=next
      if(pageNum===maxPages)portGaps.push('TASK_INDEX_PAGE_LIMIT')
    }
  }else if(request.taskIndex===undefined){
    portGaps.push('TASK_INDEX_UNAVAILABLE')
  }

  const sourceReads:SourceReadResult[]=[...(request.sourceReads??[])]
  if(request.github){
    if(ports.github){
      const ghInput:GithubSourceInput={...request.github,scope}
      sourceReads.push(await ports.github.read(ghInput))
    }else portGaps.push('GITHUB_SOURCE_PORT_UNAVAILABLE')
  }
  if(request.local){
    if(ports.local){
      const localInput:LocalGitInput={...request.local,scope}
      sourceReads.push(await ports.local.read(localInput))
    }else portGaps.push('LOCAL_SOURCE_PORT_UNAVAILABLE')
  }

  const coverage=mergePreviewCoverage([
    ...sourceReads.map(r=>r.coverage),
    ...(request.coverage?[request.coverage]:[]),
    ...(portGaps.length>0?[{
      status:'partial' as const,truncated:false,invisible:[] as Id[],deleted:[] as Id[],drafts:[] as Id[],
      gaps:sortedUnique(portGaps) as Id[],
    }]:[]),
  ])

  const {
    github:_gh,local:_local,taskIndexPhase:_phase,maxTaskIndexPages:_maxPages,
    ...bizFields
  }=request
  void _gh;void _local;void _phase;void _maxPages

  return buildContinuityPreview({
    ...bizFields,
    scope,
    taskIndex:[...rowMap.values()],
    sourceReads,
    coverage,
  })
}
