// R8.1 C07 project-level conversation "next" service (L2 POST continuity/next).
// Read-only judgement shared by conversation cards and (later) workbench/CLI:
// - Authenticates through existing Host sessions (writer CSRF/origin check on POST) or the C06 service's
//   own write gate; authorizes project/version access before returning version clarification options.
// - Reads C06 confirmed Snapshot via service.state plus optional read-only ports. Never stages previews,
//   never applies/restores, never creates handoffs, never claims/releases leases, never dispatches models,
//   never executes shell commands and never advances source watermarks.
// - Every card is traceable to Scope, Snapshot revision/anchor, basis codes, evidence refs, gaps and a safe
//   internal navigable target link plus the C06 endpoint an explicit human follow-up would call.
import {createHash} from 'node:crypto'
import {Refusal,asId} from '../ports/index.ts'
import type {Id,Context,Projects} from '../ports/index.ts'
import type {SessionService} from '../session/index.ts'
import {parseTaskKey} from '../../../../packages/tally-contracts/src/index.ts'
import type {TaskKey} from '../../../../packages/tally-contracts/src/index.ts'
import {parseScope} from '../../../../packages/tally-contracts/src/continuity/index.ts'
import type {Evidence,Observation,Scope,Snapshot,NextSuggestion} from '../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  PROJECT_INTENT_KINDS,projectIntentLabel,intentUiLang,resolveProjectIntent,clarifyQuestions,
  cleanIntentText,safeExternalPrUrl,isSafeTargetHref,
} from '../../../../packages/tally-engineering-business/src/index.ts'
import type {
  ContinuityTaskSpec,ProjectIntentKind,ProjectIntentLang,ProjectNextCard,ProjectNextResult,
  ProjectNextTarget,ProjectNextClarifyReason,ClarificationOption,RecentPullItem,ProjectNextOk,
} from '../../../../packages/tally-engineering-business/src/index.ts'
import {observationFactsOf} from '../../../../packages/tally-engineering-business/src/continuity/reconcile.ts'
import {
  UNMATCHED_MATERIAL_ACTION,UNMATCHED_GAP_CODE,ALL_CHECKED_LABEL_TEXT,
  candidateTitleFor,contentSummaryFor,externalGithubUrlOf,sourceHrefForScope,
  possibleTaskIdsFromText,materialReasonCodeFor,materialReasonCopy,materialNextStepCopy,
  materialEvidenceFor,classifyMaterialTextEvidence,materialEvidenceReasonCopy,materialEvidenceMissingCopy,
  nextEvidenceOrder,sortNextSuggestionsByEvidence,
} from '../../../../packages/tally-engineering-business/src/continuity/material-brief.ts'
import {
  scheduleCoordination,summarizeSchedule,encodeScheduleBasis,
} from '../../../../packages/tally-engineering-business/src/continuity/schedule.ts'
import type {SchedulePrerequisiteChange,ScheduleTaskDecision} from '../../../../packages/tally-engineering-business/src/continuity/schedule.ts'
import {readContinuityResources} from './resources.ts'
import type {PassiveTaskSpec} from './resources.ts'
import type {Store} from '../storage/store.ts'
import type {Liveness} from '../claims/service.ts'
import type {ContinuityService,ContinuityUninitializedState,SourcePort} from './service.ts'
import type {GithubSourceInput} from './sources/index.ts'

type MaybePromise<T>=T|Promise<T>

export type RecentPullSourceItem={
  number:number,title?:string,state?:string,draft?:boolean,
  headSha?:string|null,updatedAt?:string|null,url?:string|null,repository?:string|null,sourceRef?:string
}

export type ContinuityNextPorts={
  service:ContinuityService
  sessions?:Pick<SessionService,'writer'|'live'>
  projects?:Pick<Projects,'find'|'versions'|'access'>
  resolveTasks?:(subject:Id,scope:Scope)=>MaybePromise<readonly ContinuityTaskSpec[]>
  listEvidence?:(subject:Id,scope:Scope)=>MaybePromise<readonly Evidence[]>
  listRecentPulls?:(subject:Id,scope:Scope)=>MaybePromise<readonly RecentPullSourceItem[]>
  listObservations?:(subject:Id,scope:Scope)=>MaybePromise<readonly Observation[]>
  github?:SourcePort<GithubSourceInput>
  repositorySlug?:(scope:Scope)=>MaybePromise<string|null>
  clock?:()=>string
  // R8.1 C10 optional read-only coordination ports (passive SQL via store or injected read-only ports).
  store?:Pick<Store,'select'>
  liveness?:Pick<Liveness,'probe'>
  listResources?:(subject:Id,scope:Scope)=>MaybePromise<readonly unknown[]>
  listLeases?:(subject:Id,scope:Scope)=>MaybePromise<readonly unknown[]>
  listRuns?:(subject:Id,scope:Scope)=>MaybePromise<readonly unknown[]>
  agentConcurrency?:number|((subject:Id,scope:Scope)=>MaybePromise<number|null|undefined>)
  prerequisiteChanges?:(subject:Id,scope:Scope)=>MaybePromise<readonly SchedulePrerequisiteChange[]>
  resourceTtlMs?:number
  stateTtlMs?:number
}

export type ContinuityNextOptions={
  origin?:string
  maxCards?:number
}

export type ContinuityNextService={
  next:(ctx:Context,input:unknown)=>Promise<ProjectNextResult>
}

export const CONTINUITY_NEXT_ROUTE='/api/v1/continuity/next'
export const CONTINUITY_NEXT_PATHS=[CONTINUITY_NEXT_ROUTE] as const

const PHASE_PAGES=new Set(['requirements','architecture','implementation','testing','operations'])
const OWNER_REPO=/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9_.-]{1,100}$/
const OBJECT_ID=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i
const TOP_KEYS=new Set([
  'projectId','versionId','repoId','ref','taskKey','bindingRevision','scope','revision','expectedRevision',
  'intent','lang','locale','candidateVersions','requestId','entry',
])
const SCOPE_KEYS=new Set(['projectId','versionId','repoId','ref','taskKey','actor','schemaVersion'])

const isObj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const invalid=(path:string)=>new Refusal(422,'INVALID_INPUT',{path})
const clone=<T>(v:T):T=>structuredClone(v)

function canonical(value:unknown):unknown{
  if(Array.isArray(value))return value.map(canonical)
  if(isObj(value)){
    const out:Record<string,unknown>={}
    for(const k of Object.keys(value).sort())out[k]=canonical(value[k])
    return out
  }
  return value===undefined?null:value
}
const cardDigest=(data:unknown)=>createHash('sha256').update(JSON.stringify(canonical(data))).digest('hex').slice(0,24)

function hashHref(page:string,params:Record<string,string|undefined>):string{
  const q:string[]=[]
  for(const k of Object.keys(params)){
    const v=params[k]
    if(typeof v==='string'&&v.length>0)q.push(encodeURIComponent(k)+'='+encodeURIComponent(v))
  }
  return '#/'+page+(q.length?'?'+q.join('&'):'')
}

function taskKeyId(k:TaskKey):string{
  return JSON.stringify([k.projectId,k.versionId,k.phase,k.taskId])
}

function sourceIdFromHrefLoose(href:unknown):string{
  if(typeof href!=='string')return ''
  const at=href.indexOf('?')
  if(at<0)return ''
  try{return new URLSearchParams(href.slice(at+1)).get('sourceId')??''}catch{return ''}
}

function taskPageOf(k:TaskKey):string{
  return PHASE_PAGES.has(k.phase)?k.phase:'implementation'
}

function cleanScopeForC06(scope:Scope):Scope{
  const out:Record<string,unknown>={projectId:String(scope.projectId),versionId:String(scope.versionId),repoId:String(scope.repoId),ref:String(scope.ref)}
  if(scope.taskKey)out.taskKey={projectId:String(scope.taskKey.projectId),versionId:String(scope.taskKey.versionId),phase:String(scope.taskKey.phase),taskId:String(scope.taskKey.taskId)}
  return out as unknown as Scope
}

type VersionHint={versionId:string,label:string}

type ParsedInput={
  projectId?:string
  versionId?:string
  repoId?:string
  ref?:string
  taskKey?:TaskKey
  bindingRevision?:number
  revision:number|null
  intent:unknown
  lang:ProjectIntentLang
  candidateVersions:string[]
  requestId?:string
}

function pickField(scopeObj:Record<string,unknown>,input:Record<string,unknown>,key:string):unknown{
  const a=scopeObj[key],b=input[key]
  if(a!==undefined&&b!==undefined&&JSON.stringify(a)!==JSON.stringify(b))throw invalid(key)
  return a!==undefined?a:b
}

function optionalHandleString(v:unknown,path:string):string|undefined{
  if(v===undefined)return undefined
  if(typeof v!=='string')throw invalid(path)
  const t=v.trim()
  if(!t)return undefined
  if(t.length>200||/[\x00-\x1f\x7f/\\]/.test(t))throw invalid(path)
  return t
}

function parseNextInput(input:unknown):ParsedInput{
  if(!isObj(input))throw invalid('$')
  for(const k of Object.keys(input))if(!TOP_KEYS.has(k))throw invalid(k)
  if(input.entry!==undefined){
    if(input.entry==='ordinary-message'||input.entry==='chat')throw new Refusal(422,'ORDINARY_MESSAGE_NOT_COMMAND',{path:'entry'})
    if(input.entry!=='project-operation'&&input.entry!=='project-action')throw invalid('entry')
  }
  let scopeObj:Record<string,unknown>={}
  if(input.scope!==undefined){
    if(!isObj(input.scope))throw invalid('scope')
    for(const k of Object.keys(input.scope))if(!SCOPE_KEYS.has(k))throw invalid('scope.'+k)
    if(input.scope.schemaVersion!==undefined&&input.scope.schemaVersion!==1)throw invalid('scope.schemaVersion')
    scopeObj=input.scope
  }
  const projectId=optionalHandleString(pickField(scopeObj,input,'projectId'),'projectId')
  const versionId=optionalHandleString(pickField(scopeObj,input,'versionId'),'versionId')
  const repoId=optionalHandleString(pickField(scopeObj,input,'repoId'),'repoId')
  const refRaw=pickField(scopeObj,input,'ref')
  let ref:string|undefined
  if(refRaw!==undefined){
    if(typeof refRaw!=='string')throw invalid('ref')
    const r=refRaw.trim()
    if(r){
      if(r.length>255||r.includes('://')||/\s/.test(r)||r.startsWith('/')||r.endsWith('/')||r.includes('..'))throw invalid('ref')
      ref=r
    }
  }
  const rawTk=pickField(scopeObj,input,'taskKey')
  let taskKey:TaskKey|undefined
  if(rawTk!==undefined){
    const tk=parseTaskKey(rawTk)
    if(!tk.ok)throw invalid('taskKey')
    taskKey=tk.value
    if(projectId&&taskKey.projectId!==projectId)throw new Refusal(422,'TASK_OUT_OF_SCOPE',{path:'taskKey'})
    if(versionId&&taskKey.versionId!==versionId)throw new Refusal(422,'TASK_OUT_OF_SCOPE',{path:'taskKey'})
  }
  if(input.bindingRevision!==undefined&&(typeof input.bindingRevision!=='number'||!Number.isSafeInteger(input.bindingRevision)||input.bindingRevision<0))throw invalid('bindingRevision')
  if(input.revision!==undefined&&input.expectedRevision!==undefined&&input.revision!==input.expectedRevision)throw invalid('expectedRevision')
  const revRaw=input.expectedRevision!==undefined?input.expectedRevision:input.revision
  let revision:number|null=null
  if(revRaw!==undefined){
    if(typeof revRaw!=='number'||!Number.isSafeInteger(revRaw)||revRaw<0)throw invalid('revision')
    revision=revRaw
  }
  let requestId:string|undefined
  if(input.requestId!==undefined){
    if(typeof input.requestId!=='string'||!input.requestId.trim()||input.requestId.length>200||/[\x00-\x1f\x7f]/.test(input.requestId))throw invalid('requestId')
    requestId=input.requestId
  }
  const candidateVersions:string[]=[]
  if(input.candidateVersions!==undefined){
    if(!Array.isArray(input.candidateVersions)||input.candidateVersions.length>100)throw invalid('candidateVersions')
    for(const item of input.candidateVersions){
      const v=typeof item==='string'?item:isObj(item)&&typeof item.versionId==='string'?item.versionId:null
      if(v===null)throw invalid('candidateVersions')
      const t=v.trim()
      if(t){
        if(t.length>200||/[\x00-\x1f\x7f]/.test(t))throw invalid('candidateVersions')
        if(!candidateVersions.includes(t))candidateVersions.push(t)
      }
    }
  }
  const lang=intentUiLang(input.lang??input.locale)
  return {
    ...(projectId?{projectId}:{}),...(versionId?{versionId}:{}),...(repoId?{repoId}:{}),...(ref?{ref}:{}),
    ...(taskKey?{taskKey}:{}),...(input.bindingRevision!==undefined?{bindingRevision:input.bindingRevision as number}:{}),
    revision,intent:input.intent,lang,candidateVersions,...(requestId?{requestId}:{}),
  }
}

function overlapPath(a:string,b:string):boolean{
  const norm=(s:string)=>s.replace(/\\/g,'/').replace(/^\.\//,'').replace(/\/+$/,'')
  const x=norm(a),y=norm(b)
  if(!x||!y)return false
  return x===y||x.startsWith(y+'/')||y.startsWith(x+'/')
}

function writeSetOverlap(specA:ContinuityTaskSpec|undefined,specB:ContinuityTaskSpec|undefined):string|null{
  if(!specA?.writeSet?.length||!specB?.writeSet?.length)return null
  for(const a of specA.writeSet)for(const b of specB.writeSet)if(overlapPath(String(a),String(b)))return String(a)
  return null
}

export function createContinuityNextService(ports:ContinuityNextPorts,options:ContinuityNextOptions={}):ContinuityNextService{
  const maxCards=options.maxCards&&options.maxCards>0?Math.min(Math.floor(options.maxCards),200):120

  async function subjectFor(ctx:Context):Promise<Id>{
    if(options.origin&&ctx.request.origin&&ctx.request.origin!==options.origin)throw new Refusal(403,'ORIGIN_REFUSED')
    if(ports.sessions){
      const held=await ports.sessions.writer(ctx)
      const id=asId(held?.account?.accountId)
      if(!id)throw new Refusal(401,'SESSION_REQUIRED')
      return id
    }
    // Default production shape continuityRoutes({service}): reuse C06's own write gate (session + origin
    // + CSRF via sessions.writer inside service.apply). Empty {} fails validation at extractScopeInput
    // BEFORE any project lookup, remote read, Store read/write or side effect.
    if(typeof ports.service.apply==='function'){
      try{await ports.service.apply(ctx,{})}
      catch(e){
        if(e instanceof Refusal&&e.status===422&&e.code==='INVALID_INPUT'){
          return asId(ctx.actor)??('authenticated' as Id)
        }
        throw e
      }
      return asId(ctx.actor)??('authenticated' as Id)
    }
    const id=asId(ctx.actor)
    if(!id)throw new Refusal(401,'SESSION_REQUIRED')
    return id
  }

  function makeClarify(args:{
    reason:ProjectNextClarifyReason
    lang:ProjectIntentLang
    scopeInput:{projectId?:string,versionId?:string,repoId?:string,ref?:string}
    intentKind?:ProjectIntentKind
    questions?:string[]
    options?:ClarificationOption[]
    href:string
    target:ProjectNextTarget
    traceId:string
    requestId?:string
    gaps?:string[]
  }):ProjectNextResult{
    const questions=args.questions??clarifyQuestions(args.reason,args.lang)
    const options=args.options??[]
    return {
      schemaVersion:1,kind:'NEXT_CLARIFICATION',status:'clarify',reason:args.reason,questions,options,
      scopeInput:args.scopeInput,...(args.intentKind?{intentKind:args.intentKind}:{}),
      cards:[],suggestions:[],next:[],gaps:args.gaps??[args.reason],href:args.href,target:args.target,
      clarification:{reason:args.reason,questions,options},traceId:args.traceId,
      ...(args.requestId?{requestId:args.requestId}:{}),
      readOnly:true,dispatched:false,executed:false,
    }
  }

  async function verifiedVersionsFor(projectId:string,ctx:Context,input:ParsedInput):Promise<string[]>{
    const out:string[]=[]
    const candidates=input.candidateVersions.length?input.candidateVersions:[...(input.versionId?[input.versionId]:[])]
    if(ports.projects){
      const versions=await ports.projects.versions(projectId as Id)
      const known=new Set((versions??[]).map(v=>String(v.versionId)))
      const source=candidates.length?candidates:[...known]
      for(const v of source)if(known.has(v)&&!out.includes(v))out.push(v)
      return out
    }
    // Default {service} route: verify each candidate through C06 state (loadProject access + version membership).
    for(const v of candidates.slice(0,50)){
      try{
        await ports.service.state(ctx,{projectId,versionId:v,...(input.repoId?{repoId:input.repoId}:{}),...(input.ref?{ref:input.ref}:{})})
        if(!out.includes(v))out.push(v)
      }catch(e){
        if(e instanceof Refusal&&e.status===404)throw e
        if(e instanceof Refusal&&(e.status===401||e.status===403))throw e
      }
    }
    return out
  }

  async function stateAccessProbe(ctx:Context,input:ParsedInput,versionId:string):Promise<void>{
    try{
      await ports.service.state(ctx,{projectId:input.projectId as string,versionId,...(input.repoId?{repoId:input.repoId}:{}),...(input.ref?{ref:input.ref}:{})})
    }catch(e){
      if(e instanceof Refusal){
        if(e.code==='VERSION_UNKNOWN')return // loadProject passed and caller has access; version probe simply absent.
        throw e
      }
      throw e
    }
  }

  return {
    async next(ctx,input){
      // 1. Session + origin + CSRF gate FIRST (anonymous always 401/403, never 200 clarification).
      const subject=await subjectFor(ctx)
      if(ctx.actor===undefined)ctx.actor=subject
      const traceId=typeof ctx.traceId==='string'&&ctx.traceId?String(ctx.traceId):'trace'
      const p=parseNextInput(input)

      const scopeInputBase:{projectId?:string,versionId?:string,repoId?:string,ref?:string}={}
      if(p.projectId)scopeInputBase.projectId=p.projectId
      if(p.versionId)scopeInputBase.versionId=p.versionId
      if(p.repoId)scopeInputBase.repoId=p.repoId
      if(p.ref)scopeInputBase.ref=p.ref

      // 2. Project presence and project access before version options can be listed.
      if(!p.projectId){
        return makeClarify({
          reason:'PROJECT_REQUIRED',lang:p.lang,scopeInput:scopeInputBase,href:'#/projects',
          target:{kind:'projects',href:'#/projects'},traceId,...(p.requestId?{requestId:p.requestId}:{}),
          ...(isObj(p.intent)&&isProjectIntentKindName(p.intent.kind)?{intentKind:p.intent.kind as ProjectIntentKind}:{}),
        })
      }
      if(ports.projects){
        const project=await ports.projects.find(p.projectId as Id)
        if(!project)throw new Refusal(404,'NOT_FOUND')
        const access=await ports.projects.access(p.projectId as Id,subject)
        if(access===null||access===undefined)throw new Refusal(404,'NOT_FOUND')
      }else if(!p.versionId){
        // Without projects port, C06 service.state loadProject is the access authority.
        await stateAccessProbe(ctx,p,p.candidateVersions[0]??'__c07_access_probe__')
      }

      // 3. Version presence / multi-version clarification (never silently pick a version).
      if(!p.versionId){
        const labelMap=new Map<string,string>()
        let verified:string[]=[]
        if(ports.projects){
          const versions=await ports.projects.versions(p.projectId as Id)
          for(const v of versions??[]){
            const vid=String(v.versionId)
            labelMap.set(vid,vid)
          }
          verified=await verifiedVersionsFor(p.projectId,ctx,p)
        }else{
          verified=await verifiedVersionsFor(p.projectId,ctx,p)
        }
        const reason:ProjectNextClarifyReason=verified.length>1?'MULTIPLE_VERSIONS':'VERSION_REQUIRED'
        const options:ClarificationOption[]=verified.map(v=>({id:'version:'+v,label:labelMap.get(v)??v,projectId:p.projectId as string,versionId:v}))
        return makeClarify({
          reason,lang:p.lang,scopeInput:scopeInputBase,questions:clarifyQuestions(reason,p.lang),options,
          href:hashHref('projects',{projectId:p.projectId}),
          target:{kind:'versions',href:hashHref('projects',{projectId:p.projectId}),projectId:p.projectId},
          traceId,...(p.requestId?{requestId:p.requestId}:{}),gaps:[reason],
          ...(resolveMatchedKindOrUndefined(p.intent,p.lang)?{intentKind:resolveMatchedKindOrUndefined(p.intent,p.lang) as ProjectIntentKind}:{}),
        })
      }

      // 4. Intent rules (explicit kinds or model-free bilingual short commands). Unclear semantics clarify.
      const intentRes=resolveProjectIntent(p.intent,{lang:p.lang})
      if(intentRes.status==='clarify'){
        const allIntents:ClarificationOption[]=PROJECT_INTENT_KINDS.map(k=>({id:'intent:'+k,label:projectIntentLabel(k,p.lang),intent:k}))
        const candidates:ClarificationOption[]=intentRes.reason==='AMBIGUOUS_INTENT'
          ?intentRes.candidates.map(k=>({id:'intent:'+k,label:projectIntentLabel(k,p.lang),intent:k}))
          :allIntents
        const href=hashHref('workbench',{projectId:p.projectId,versionId:p.versionId})
        return makeClarify({
          reason:intentRes.reason,lang:p.lang,scopeInput:scopeInputBase,questions:clarifyQuestions(intentRes.reason,p.lang),
          options:candidates,href,target:{kind:'workbench',href,projectId:p.projectId,versionId:p.versionId},
          traceId,...(p.requestId?{requestId:p.requestId}:{}),gaps:[intentRes.reason],
        })
      }
      const intentKind=intentRes.kind

      // 5. Authorize + load C06 confirmed state (C06 state enforces loadProject access and version membership).
      const stateQuery:Record<string,unknown>={projectId:p.projectId,versionId:p.versionId}
      if(p.repoId)stateQuery.repoId=p.repoId
      if(p.ref)stateQuery.ref=p.ref
      if(p.bindingRevision!==undefined)stateQuery.bindingRevision=p.bindingRevision
      const st=await ports.service.state(ctx,stateQuery)
      const initialized=(st as {kind?:string}).kind!=='UNINITIALIZED'
      const snapshot=initialized?st as Snapshot:null
      const uninit=initialized?null:st as ContinuityUninitializedState

      // Project lookup (also resolves binding repoId when projects port wired).
      let projectRepoId:string|undefined
      if(ports.projects){
        try{
          const proj=await ports.projects.find(p.projectId as Id)
          const br=proj?.binding&&typeof proj.binding.repoId==='string'?proj.binding.repoId:undefined
          if(br)projectRepoId=br
          const versions=await ports.projects.versions(p.projectId as Id)
          const found=(versions??[]).some(v=>String(v.versionId)===p.versionId)
          if(!found)throw new Refusal(422,'VERSION_UNKNOWN',{path:'versionId'})
        }catch(e){if(e instanceof Refusal)throw e}
      }
      let repoId=p.repoId??projectRepoId??uninit?.repoId??snapshot?.activeHandoffs?.find(h=>h?.scope?.repoId)?.scope.repoId
      if(!repoId&&!initialized){
        repoId=uninit?.repoId??'unbound'
      }
      if(!repoId&&initialized&&ports.service.receiptClues){
        try{
          const rc=await ports.service.receiptClues(ctx,{projectId:p.projectId,versionId:p.versionId})
          const r=rc?.clues?.find(c=>c?.scope?.repoId)?.scope?.repoId
          if(r)repoId=String(r)
        }catch{/* read-only hint only */}
      }
      const refResolved=p.ref??'main'
      const scopeParsed=parseScope({
        projectId:p.projectId,versionId:p.versionId,repoId:repoId??'unbound',ref:refResolved,
        ...(p.taskKey?{taskKey:p.taskKey}:{}),actor:subject,
      })
      if(!scopeParsed.ok)throw invalid('scope')
      const scope=scopeParsed.value
      const scopeC06=cleanScopeForC06(scope)

      // Optional read-only plan/evidence ports (never Store writes, failures become explicit gaps).
      const runtimeGaps:string[]=[]
      let specs:readonly ContinuityTaskSpec[]=[]
      if(ports.resolveTasks){
        try{
          const raw=await ports.resolveTasks(subject,scope)
          specs=(raw??[]).filter(s=>s&&s.taskKey&&String(s.taskKey.projectId)===String(scope.projectId)&&String(s.taskKey.versionId)===String(scope.versionId))
        }catch(e){
          if(e instanceof Refusal&&(e.status===401||e.status===403))throw e
          runtimeGaps.push('TASK_SPEC_READ_FAILED')
        }
      }
      let evidenceRows:readonly Evidence[]|null=null
      if(ports.listEvidence){
        try{
          const raw=await ports.listEvidence(subject,scope)
          evidenceRows=(raw??[]).filter(e=>e&&e.taskKey&&String(e.taskKey.projectId)===String(scope.projectId)&&String(e.taskKey.versionId)===String(scope.versionId))
        }catch{
          runtimeGaps.push('EVIDENCE_PORT_READ_FAILED')
        }
      }

      const rev=initialized&&snapshot?snapshot.revision:(uninit?uninit.revision:0)
      const anchor=initialized&&snapshot?snapshot.anchor:null
      const requestedRevision=p.revision
      const lang=p.lang
      const en=lang==='en'

      const cards:ProjectNextCard[]=[]
      const recentPrItems:RecentPullItem[]=[]

      type CardArgs={
        action:string,kind:string,title:string,summary:string,priority:number,ready:boolean,
        basis:string[],reasons:string[],evidenceRefs?:string[],gaps:string[],href:string,target:ProjectNextTarget,
        c06Method:'GET'|'POST',c06Path:string,taskKey?:TaskKey,links?:ProjectNextCard['links'],externalUrl?:string,nextLabel?:string,nextSuggestionOverride?:NextSuggestion
      }
      const buildCard=(a:CardArgs):ProjectNextCard=>{
        const cleanLabel=cleanIntentText(a.nextLabel??a.title,200)
        const ns:NextSuggestion={action:a.action as Id,label:cleanLabel}
        if(a.taskKey)ns.taskKey={...a.taskKey}
        if(isSafeTargetHref(a.href))ns.href=a.href
        const payload={
          intent:intentKind,action:a.action,scope:{projectId:scope.projectId,versionId:scope.versionId,repoId:scope.repoId,ref:scope.ref},
          taskKey:a.taskKey?{projectId:a.taskKey.projectId,versionId:a.taskKey.versionId,phase:a.taskKey.phase,taskId:a.taskKey.taskId}:null,
          href:a.href,basis:a.basis,gaps:a.gaps,kind:a.kind,
        }
        const card:ProjectNextCard={
          cardId:'c07-'+cardDigest(payload).slice(0,24),
          kind:a.kind,intent:intentKind,action:a.action,title:cleanIntentText(a.title,200),summary:cleanIntentText(a.summary,300),
          scope:clone(scope),...(a.taskKey?{taskKey:{...a.taskKey}}:{}),
          priority:a.priority,ready:a.ready,basis:a.basis.map(b=>b.slice(0,300)),reasons:a.reasons.map(r=>cleanIntentText(r,300)),
          evidenceRefs:(a.evidenceRefs??[]).slice(0,50).map(e=>String(e).slice(0,200)),gaps:[...new Set(a.gaps.map(String))],
          href:a.href,target:a.target,links:a.links??[],
          ...(a.externalUrl?{externalUrl:a.externalUrl}:{}),
          c06:{method:a.c06Method,path:a.c06Path,scope:clone(scopeC06),revision:rev,intent:intentKind,...(a.taskKey?{taskKey:{...a.taskKey}}:{})},
          nextSuggestion:a.nextSuggestionOverride??ns,executable:false,autoApplicable:false,executionRoute:'existing-claim-dispatch',
        }
        return card
      }
      const pushCard=(a:CardArgs)=>{cards.push(buildCard(a))}

      // Shared snapshot lookups.
      const snapTasks=snapshot?[...snapshot.tasks].sort((a,b)=>{
        const ka=String(a.taskKey.phase)+'/'+String(a.taskKey.taskId),kb=String(b.taskKey.phase)+'/'+String(b.taskKey.taskId)
        return ka<kb?-1:ka>kb?1:0
      }):[]
      const taskById=new Map<string,(typeof snapTasks)[number]>()
      for(const t of snapTasks)taskById.set(taskKeyId(t.taskKey),t)
      const specById=new Map<string,ContinuityTaskSpec>()
      for(const s of specs)if(!specById.has(taskKeyId(s.taskKey)))specById.set(taskKeyId(s.taskKey),s)
      const handoffCounts=new Map<string,number>()
      for(const h of snapshot?.activeHandoffs??[]){
        const k=taskKeyId(h.taskKey)
        handoffCounts.set(k,(handoffCounts.get(k)??0)+1)
      }
      const workbenchHref=hashHref('workbench',{projectId:scope.projectId,versionId:scope.versionId})
      const sourcesHref=hashHref('projects',{projectId:scope.projectId,versionId:scope.versionId})
      const taskHref=(k:TaskKey)=>hashHref(taskPageOf(k),{projectId:String(k.projectId),versionId:String(k.versionId),taskId:String(k.taskId)})
      const nextTaskInfoFor=(s:NextSuggestion)=>{
        const tk=s.taskKey
        if(!tk)return undefined
        const t=taskById.get(taskKeyId(tk))
        return t?{progress:String(t.progress),reconciliation:String(t.reconciliation)}:undefined
      }

      const uninitGaps=():string[]=>['CONTINUITY_UNINITIALIZED',...(uninit?.coverage.gaps??[]).map(String),...(uninit?.capabilityGaps??[]).map(String)]
      const specDepsUnverified=(spec:ContinuityTaskSpec|undefined):{unverified:TaskKey[],crossScope:TaskKey[]}=>{
        const unverified:TaskKey[]=[],crossScope:TaskKey[]=[]
        for(const d of spec?.dependsOn??[]){
          if(d.projectId!==scope.projectId||d.versionId!==scope.versionId){crossScope.push(d);continue}
          const dep=taskById.get(taskKeyId(d))
          if(!dep||dep.progress!=='VERIFIED'||dep.reconciliation!=='CURRENT')unverified.push(d)
        }
        return {unverified,crossScope}
      }
      const taskProgressGaps=(t:NonNullable<typeof snapTasks>[number]):string[]=>{
        const gaps:string[]=[]
        if(t.reconciliation==='CONFLICT')gaps.push('MAPPING_CONFLICT')
        if(t.reconciliation==='INCOMPLETE')gaps.push('RECONCILIATION_INCOMPLETE')
        if(t.reconciliation==='STALE')gaps.push('RECONCILIATION_STALE')
        if(t.progress==='UNKNOWN')gaps.push('PROGRESS_UNKNOWN')
        if(t.progress==='CLAIMED_ONLY')gaps.push('CLAIM_ONLY_NO_INDEPENDENT_EVIDENCE')
        if(t.progress==='PARTIAL')gaps.push('PARTIAL_PROGRESS_OPEN')
        return gaps
      }

      // R8.1 C10 pure multi-executor / passive resource coordination over already-read facts.
      // Read-only: never claims/releases leases, never hits GitHub network, never dispatches.
      let scheduleResult:import('../../../../packages/tally-engineering-business/src/continuity/schedule.ts').ScheduleResult|null=null
      const scheduleByKey=new Map<string,ScheduleTaskDecision>()
      const coordExtraGaps:string[]=[]
      if(initialized&&snapshot&&(intentKind==='continue_next'||intentKind==='view_blockers')){
        try{
          const nowIso=ports.clock?ports.clock():new Date().toISOString()
          const facts=await readContinuityResources({
            ...(ports.store?{store:ports.store}:{}),
            ...(ports.liveness?{liveness:ports.liveness}:{}),
            ...(ports.listResources?{listResources:ports.listResources}:{}),
            ...(ports.listLeases?{listLeases:ports.listLeases}:{}),
            ...(ports.listRuns?{listRuns:ports.listRuns}:{}),
            ...(ports.agentConcurrency!==undefined?{agentConcurrency:ports.agentConcurrency}:{}),
            ...(ports.clock?{clock:ports.clock}:{}),
          },{subject,scope,now:nowIso,snapshot})
          for(const g of facts.gaps)coordExtraGaps.push(g)
          const storeSpecById=new Map<string,PassiveTaskSpec>()
          for(const ss of facts.storeSpecs)if(!storeSpecById.has(taskKeyId(ss.taskKey)))storeSpecById.set(taskKeyId(ss.taskKey),ss)
          const schedTasks=snapTasks.map(t=>{
            const kId=taskKeyId(t.taskKey)
            const spec=specById.get(kId) as PassiveTaskSpec|undefined
            const sSpec=storeSpecById.get(kId)
            const writeSet=spec?.writeSet?.length?spec.writeSet:(sSpec?.writeSet??spec?.writeSet)
            const dependsOn=spec?.dependsOn!==undefined?spec.dependsOn:sSpec?.dependsOn
            const capabilities=spec?.capabilities??sSpec?.capabilities
            const resources=spec?.resources??sSpec?.resources
            const requiresGpu=spec?.requiresGpu??sSpec?.requiresGpu
            const revSpec=spec?.rev??sSpec?.rev
            return {
              taskKey:t.taskKey,progress:t.progress,reconciliation:t.reconciliation,
              ...(writeSet!==undefined?{writeSet}:{}),
              ...(dependsOn!==undefined?{dependsOn}:{}),
              ...(capabilities!==undefined?{capabilities}:{}),
              ...(resources!==undefined?{resources}:{}),
              ...(requiresGpu!==undefined?{requiresGpu}:{}),
              ...(revSpec!==undefined?{rev:revSpec}:{}),
            }
          })
          let prereqChanges:readonly SchedulePrerequisiteChange[]=[]
          if(ports.prerequisiteChanges){
            try{prereqChanges=await ports.prerequisiteChanges(subject,scope)??[]}
            catch(e){
              if(e instanceof Refusal&&(e.status===401||e.status===403))throw e
              runtimeGaps.push('PREREQUISITE_SOURCE_READ_FAILED')
            }
          }
          scheduleResult=scheduleCoordination({
            scope:{projectId:String(scope.projectId),versionId:String(scope.versionId),repoId:String(scope.repoId),ref:String(scope.ref)},
            now:nowIso,lang:en?'en':'zh',agentConcurrency:facts.agentConcurrency,
            tasks:schedTasks,
            leases:facts.leases,leaseStateKnown:facts.leaseStateKnown,leaseRefs:facts.leaseRefs,
            runs:facts.runs,handoffs:facts.handoffs,resourceStates:facts.resourceStates,
            prerequisiteChanges:prereqChanges,
            ...(ports.resourceTtlMs!==undefined?{resourceTtlMs:ports.resourceTtlMs}:{}),
            ...(ports.stateTtlMs!==undefined?{stateTtlMs:ports.stateTtlMs}:{}),
          })
          for(const d of [...scheduleResult.parallel,...scheduleResult.restricted])scheduleByKey.set(taskKeyId(d.taskKey),d)
        }catch(e){
          if(e instanceof Refusal&&(e.status===401||e.status===403))throw e
          scheduleResult=null
          scheduleByKey.clear()
          runtimeGaps.push('SCHEDULE_COORDINATION_UNAVAILABLE')
        }
      }
      for(const g of coordExtraGaps)runtimeGaps.push(g)

      // Optional read-only enrichment from persisted observations (never required for correctness:
      // Snapshot.suggestions alone always yields non-ready, non-all-checked material cards).
      const materialObsById=new Map<string,Observation>()
      const wantsMaterialObs=(intentKind==='continue_next'||intentKind==='view_blockers')&&initialized&&snapshot
        &&snapshot.suggestions.some(s=>String(s.action)===UNMATCHED_MATERIAL_ACTION)
      if(wantsMaterialObs&&ports.listObservations){
        try{
          const listed=await ports.listObservations(subject,scope)
          const rows=(listed??[]).filter((o):o is Observation=>!!o&&typeof o.stableId==='string'&&!!o.scope)
            .slice().sort((a,b)=>{
              const sa=String(a.stableId),sb=String(b.stableId)
              if(sa!==sb)return sa<sb?-1:1
              const ra=String(a.sourceRevision),rb=String(b.sourceRevision)
              if(ra!==rb)return ra<rb?-1:1
              const da=String(a.digest),db=String(b.digest)
              return da<db?-1:da>db?1:0
            })
          for(const o of rows){
            if(String(o.scope.projectId)!==String(scope.projectId)||String(o.scope.versionId)!==String(scope.versionId)||String(o.scope.repoId)!==String(scope.repoId))continue
            if(String(o.scope.ref)!==String(scope.ref))continue
            materialObsById.set(String(o.stableId),o)
          }
        }catch{runtimeGaps.push('SOURCE_OBSERVATIONS_READ_FAILED')}
      }

      const pushMaterialCard=(s:NextSuggestion)=>{if(!snapshot)return
        const sourceId=sourceIdFromHrefLoose(s.href)
        const o=sourceId?materialObsById.get(sourceId):undefined
        const f=o?observationFactsOf(o):null
        let titleCore=s.label
        const lm=/^待核对材料 · (.*) · 需人工归类$/.exec(s.label)
        if(lm&&lm[1])titleCore=lm[1]
        else if(o)titleCore=candidateTitleFor(o,f)
        const titleText=(en?'Review unmatched source material · ':'核对未匹配材料 · ')+cleanIntentText(titleCore,140)
        const summaryText=o?contentSummaryFor(o,f,220):(titleCore||s.label).slice(0,220)
        const sHref=s.href&&isSafeTargetHref(s.href)&&s.href.includes('sourceId=')?s.href:sourceHrefForScope(scope,sourceId||s.label)
        const externalUrl=o?externalGithubUrlOf({sourceKind:o.sourceKind,locator:o.locator,stableId:String(o.stableId),facts:f}):externalGithubUrlOf({stableId:sourceId})
        const allTaskIds=[...new Set([
          ...snapTasks.map(t=>String(t.taskKey.taskId)),
          ...specs.map(sp=>String(sp.taskKey.taskId)),
        ])].sort()
        let possibleTaskIds:string[]=[]
        if(o){
          const prose=[f?.title,f?.messageSummary,f?.excerpt,f?.text,f?.body]
            .filter((x):x is string=>typeof x==='string').join('\n')
          const set=new Set(possibleTaskIdsFromText(prose,allTaskIds))
          const issueN=f&&typeof f.issueNumber==='number'&&Number.isSafeInteger(f.issueNumber)?f.issueNumber:null
          if(issueN!==null&&o.sourceKind==='comment'){
            for(const sp of specs)if((sp.issue??sp.issueNumber)===issueN)set.add(String(sp.taskKey.taskId))
          }
          possibleTaskIds=[...set].sort()
        }else{
          possibleTaskIds=possibleTaskIdsFromText(String(s.label),allTaskIds)
        }
        const reasonCode=materialReasonCodeFor(possibleTaskIds.length,allTaskIds.length)
        const reasonText=materialReasonCopy(reasonCode,en,possibleTaskIds)
        const nextStepText=materialNextStepCopy(en)
        const evCls=o?materialEvidenceFor(o,f,120).evidenceClass:classifyMaterialTextEvidence(s.label+' '+summaryText)
        const reasons=[
          reasonText,
          (en?'Evidence priority reason: ':'证据优先级原因：')+materialEvidenceReasonCopy(evCls,en),
          (en?'Missing evidence condition: ':'缺证条件：')+materialEvidenceMissingCopy(evCls,en),
          (en?'Next step: ':'下一步操作：')+nextStepText,
          (en?'Source link: ':'来源链接：')+(externalUrl??(o?o.locator:sHref)),
          en?'Execution allowed: no (read-only recommendation; existing claim/dispatch authorization, dependency, resource and write-set gates still apply).':'是否允许执行：否（只读推荐，不自动执行或派发；执行仍须满足既有 claim/dispatch 授权、依赖、资源与写集门控）。',
        ]
        const basis=[
          'snapshot.suggestions','snapshot.revision='+snapshot.revision,
          'sourceId='+sourceId.slice(0,240),'reasonCode='+reasonCode,
          'possibleTasks='+possibleTaskIds.slice(0,20).join(',').slice(0,180),
          ...(o?['locator='+o.locator.slice(0,240)]:[]),
          ...(externalUrl?['sourceUrl='+externalUrl]:[]),
        ]
        pushCard({
          action:UNMATCHED_MATERIAL_ACTION,kind:'unmatched-material',title:titleText,summary:summaryText,
          priority:nextEvidenceOrder(s).tier,ready:false,basis,reasons,evidenceRefs:sourceId?[sourceId]:[],gaps:[UNMATCHED_GAP_CODE],
          href:sHref,target:{kind:'workbench',href:sHref,projectId:scope.projectId,versionId:scope.versionId},
          c06Method:'POST',c06Path:'/api/v1/continuity/preview',
          links:[{kind:'internal',label:en?'Open source and classify preview':'打开来源与归类预览',href:sHref}],
          nextLabel:s.label,nextSuggestionOverride:{...s,...(s.taskKey?{taskKey:{...s.taskKey}}:{})},
        })
      }

      if(intentKind==='continue_next'){
        if(!initialized||!snapshot){
          const baseG=uninitGaps()
          pushCard({
            action:'reconcile-sources',kind:'reconcile',title:en?'Read and preview project sources first':'先读取并预览项目来源',
            summary:en?'No confirmed continuity snapshot exists yet; preview is read-only and confirmation stays manual.':'当前尚无已确认的接管快照；预览只读，确认仍需人工在既有入口完成。',
            priority:0,ready:false,basis:['state.kind=UNINITIALIZED','expectedRevision=0',...baseG.slice(0,4).map(g=>'gap='+g)],
            reasons:[en?'Continue-next starts from a confirmed baseline; uninitialized state cannot prove next task state.':'继续推进需要以已确认基线为起点，未初始化状态不能证明下一项状态。'],
            gaps:baseG,href:sourcesHref,target:{kind:'preview',href:sourcesHref,projectId:scope.projectId,versionId:scope.versionId},
            c06Method:'POST',c06Path:'/api/v1/continuity/preview',
          })
          pushCard({
            action:'open-workbench',kind:'navigate',title:en?'Open workbench to inspect scope and progress':'打开工作台查看范围与进度',
            summary:en?'Inspect project/version state and existing tasks without dispatching.':'查看项目版本状态与已有任务（不自动派发）。',
            priority:3,ready:true,basis:['state.kind=UNINITIALIZED','target=workbench'],reasons:[en?'Navigation only; existing task entry owns execution.':'仅导航，执行仍走既有任务入口。'],
            gaps:['CONTINUITY_UNINITIALIZED'],href:workbenchHref,target:{kind:'workbench',href:workbenchHref,projectId:scope.projectId,versionId:scope.versionId},
            c06Method:'GET',c06Path:'/api/v1/continuity/state',
          })
        }else{
          const snapshotHasUnresolvedSignals=snapshot.coverage.status!=='complete'||snapshot.coverage.truncated
            ||snapshot.coverage.gaps.length>0||snapshot.coverage.invisible.length>0
            ||snapshot.suggestions.some(x=>[UNMATCHED_MATERIAL_ACTION,'review-evidence','review-conflict','reconcile-sources','candidate-requirements'].includes(String(x.action)))
            ||snapshot.pendingDecisions.length>0
          // Shared C03/Snapshot suggestions ordered by the same pure evidence-priority comparator used
          // by reconcile, so restore/restart or legacy stored suggestion order never changes priority.
          for(const s of sortNextSuggestionsByEvidence(snapshot.suggestions,nextTaskInfoFor)){
            const act=String(s.action)
            if(act===UNMATCHED_MATERIAL_ACTION){pushMaterialCard(s);continue}
            if(act==='open-workbench'&&snapshotHasUnresolvedSignals&&s.label.includes(ALL_CHECKED_LABEL_TEXT))continue
            const tk=s.taskKey
            const genericHref=!s.href||s.href==='#/workbench'||s.href===workbenchHref
            // Legacy generic-href evidence review suggestions navigate directly to the task route;
            // specific non-generic hrefs (taskId= / sourceId=) are preserved verbatim, never rewritten.
            const locTk=act==='review-evidence'&&tk&&genericHref?tk:null
            const locId=locTk?String(locTk.taskId):''
            const sHref=locTk?taskHref(locTk):(s.href&&isSafeTargetHref(s.href)?s.href:workbenchHref)
            const evOrder=nextEvidenceOrder(s,nextTaskInfoFor(s))
            const priority=act==='open-workbench'?3:evOrder.tier
            const sGaps=act==='reconcile-sources'
              ?['COVERAGE_OR_SOURCE_RECONCILE',...(snapshot.coverage.status!=='complete'?['COVERAGE_PARTIAL']:[])]
              :act==='review-conflict'?['MAPPING_CONFLICT']
              :act==='review-evidence'?['EVIDENCE_REVIEW_REQUIRED']:[] as string[]
            const t=tk?snapTasks.find(x=>taskKeyId(x.taskKey)===taskKeyId(tk as TaskKey)):undefined
            const citedSourceId=sourceIdFromHrefLoose(sHref)
            const reasons=[en?`From confirmed snapshot suggestions: ${cleanIntentText(s.label,120)}`:`来自已确认快照建议：${cleanIntentText(s.label,120)}`]
            if(act==='reconcile-sources')reasons.push(en?'External state may be partial or frozen; reconcile before starting work.':'外部状态可能不完整或已冻结，先核对来源再推进。')
            if(act==='review-evidence')reasons.push(en?'Evidence review precedes new execution; work progress is not authorization.':'证据核对优先于新执行；工作进度不等于授权或可运行。')
            if(act==='review-evidence'||act==='review-conflict'||act==='review-pending'){
              reasons.push(en?'Missing evidence condition: independent current verification and source mapping confirmation are absent.':'缺证条件：缺当前独立验证通过证据或正式关联人工确认，需先补齐核对。')
              reasons.push(en?'Execution allowed: no (read-only recommendation; existing claim/dispatch and dependency/resource gates remain required).':'是否允许执行：否（只读推荐；执行仍须走既有 claim/dispatch 授权及依赖/资源/写集门控）。')
            }
            const titleText=locTk?(en?'Review evidence check for ':'核对检查证据 · ')+locId:s.label
            const cardReady=act==='open-workbench'&&!snapshotHasUnresolvedSignals
            const targetIsTask=act==='review-evidence'&&tk&&(locTk!==null||sHref.includes('taskId='))
            const summaryText=act==='review-evidence'||act==='review-conflict'
              ?cleanIntentText(s.label,240)
              :(en?'Shared suggestion from the confirmed C06 snapshot.':'来自已确认 C06 快照的共用建议。')
            pushCard({
              action:act,kind:'snapshot-suggestion',title:titleText,summary:summaryText,
              priority,ready:cardReady,basis:['snapshot.suggestions','snapshot.revision='+snapshot.revision,...(tk?['taskKey='+taskKeyId(tk)]:[])],
              reasons,evidenceRefs:[...new Set([...(t?t.evidenceIds.map(String):[]),...(citedSourceId?[citedSourceId]:[])])],gaps:sGaps,href:sHref,
              target:{kind:targetIsTask?'task':'workbench',href:sHref,projectId:scope.projectId,versionId:scope.versionId,...(targetIsTask&&tk?{taskKey:{...tk}}:{})},
              links:sHref?[{kind:'internal',label:en?'Open suggested review target':'打开建议核对入口',href:sHref}]:[],
              c06Method:act==='reconcile-sources'?'POST':'GET',c06Path:act==='reconcile-sources'?'/api/v1/continuity/preview':'/api/v1/continuity/state',
              ...(tk?{taskKey:{...tk}}:{}),nextLabel:s.label,
              nextSuggestionOverride:locTk?{...s,href:sHref,taskKey:{...locTk}}:{...s,...(tk?{taskKey:{...tk}}:{})},
            })
          }

          // Then per-task next candidates with dependency and write-set checks (L2 rule 5).
          const openTasks=snapTasks.filter(t=>!(t.progress==='VERIFIED'&&t.reconciliation==='CURRENT'))
          const candidateRows=openTasks.map(t=>{
            const spec=specById.get(taskKeyId(t.taskKey))
            const handoffCount=handoffCounts.get(taskKeyId(t.taskKey))??0
            const sItem=scheduleByKey.get(taskKeyId(t.taskKey))
            if(sItem){
              const blockers=[...sItem.blockers]
              const basis=[`progress=${t.progress}`,`reconciliation=${t.reconciliation}`,`handoffs=${handoffCount}`,`snapshot.revision=${snapshot.revision}`,...sItem.basis.filter(b=>!b.startsWith('progress=')&&!b.startsWith('reconciliation='))]
              const reasons=sItem.reasons.length?sItem.reasons:[en?`Task progress ${t.progress}, reconciliation ${t.reconciliation}.`:`任务进度 ${t.progress}，核对状态 ${t.reconciliation}。`]
              return {t,blockers:[...new Set(blockers)],ready:blockers.length===0,basis:[...new Set(basis)].slice(0,50),reasons}
            }
            // Fallback C07 candidate judgement when coordination summary is unavailable.
            const dep=specDepsUnverified(spec)
            const tGaps=taskProgressGaps(t)
            const blockers=[...new Set([...tGaps,...(dep.unverified.length?['DEPENDENCY_UNVERIFIED']:[]),...(handoffCount>0?['ACTIVE_HANDOFF_CHECK_REQUIRED']:[])])]
            const overlapNotes:string[]=[]
            for(const other of openTasks){
              if(taskKeyId(other.taskKey)===taskKeyId(t.taskKey))continue
              const ov=writeSetOverlap(spec,specById.get(taskKeyId(other.taskKey)))
              if(ov)overlapNotes.push(ov)
            }
            if(overlapNotes.length)blockers.push('PARALLEL_WRITE_SET_OVERLAP')
            const basis=[`progress=${t.progress}`,`reconciliation=${t.reconciliation}`,`handoffs=${handoffCount}`,`snapshot.revision=${snapshot.revision}`,...dep.unverified.slice(0,8).map(d=>`dependsOnUnverified=${d.phase}/${d.taskId}`),...overlapNotes.slice(0,5).map(p=>'writeSetOverlap='+p)]
            if(!dep.unverified.length&&spec?.dependsOn?.length)basis.push('dependsOn=verified')
            const reasons=[en?`Task progress ${t.progress}, reconciliation ${t.reconciliation} (separate dimensions).`:`任务进度 ${t.progress}，核对状态 ${t.reconciliation}（两个维度分开判断）。`]
            if(dep.unverified.length)reasons.push(en?'Blocked by unverified dependencies: '+dep.unverified.map(d=>d.taskId).join(', '):'前置依赖尚未核实通过：'+dep.unverified.map(d=>d.taskId).join('、'))
            if(handoffCount>0)reasons.push(en?`${handoffCount} recorded handoff(s): reconcile possible external execution before any new dispatch.`:`存在 ${handoffCount} 个已记录交接：新派发前先核对是否有外部执行，禁止盲目重发。`)
            if(overlapNotes.length)reasons.push(en?'Write set overlaps another open task; do not run concurrently without coordination.':'写集与其他未完成任务重叠，不宜无协调并行。')
            return {t,blockers,ready:blockers.length===0,basis,reasons}
          })
          candidateRows.sort((a,b)=>Number(b.ready)-Number(a.ready)||a.blockers.length-b.blockers.length||(String(a.t.taskKey.phase)+a.t.taskKey.taskId).localeCompare(String(b.t.taskKey.phase)+b.t.taskKey.taskId))
          for(const row of candidateRows.slice(0,30)){
            const th=taskHref(row.t.taskKey)
            pushCard({
              action:'open-task',kind:row.ready?'next-candidate':'blocked-task',
              title:(en?'Inspect next task ':'查看任务 ')+row.t.taskKey.taskId,
              summary:row.ready?(en?'No recorded dependency/reconciliation blockers; open existing task entry.':'未记录依赖/核对阻塞，打开既有任务入口继续。'):(en?'Has open verification/dependency items; inspect before running.':'存在待核对或依赖项，先查看原因再推进。'),
              priority:row.ready?3:4,ready:row.ready,basis:row.basis,reasons:row.reasons,evidenceRefs:row.t.evidenceIds.map(String),
              gaps:row.blockers,href:th,target:{kind:'task',href:th,projectId:scope.projectId,versionId:scope.versionId,taskKey:{...row.t.taskKey}},
              c06Method:'GET',c06Path:'/api/v1/continuity/state',taskKey:{...row.t.taskKey},
            })
          }
        }
      }else if(intentKind==='inspect_local_agent'){
        if(!initialized||!snapshot){
          const baseG=uninitGaps()
          pushCard({
            action:'preview-local-sources',kind:'local-preview',title:en?'Preview local Agent changes before judging results':'先预览本地 Agent 变更再判断成果',
            summary:en?'Local Agent work is unconfirmed until C06 preview/import reads the bound worktree and human confirms.':'本地 Agent 成果需先经 C06 预览读取绑定工作区并由人工确认。',
            priority:0,ready:false,basis:['state.kind=UNINITIALIZED'],reasons:[en?'Unconfirmed local files are not verified delivery.':'未确认的本地文件不等于已交付或已验收。'],
            gaps:baseG,href:sourcesHref,target:{kind:'preview',href:sourcesHref,projectId:scope.projectId,versionId:scope.versionId},
            c06Method:'POST',c06Path:'/api/v1/continuity/preview',
          })
          pushCard({
            action:'import-agent-receipt',kind:'receipt-import',title:en?'Submit local Agent receipt or report for preview':'提交本地 Agent 回执或报告进行预览',
            summary:en?'Branches, commits, PR links or a plain report enter unified receipt preview (never auto-applied).':'分支、提交、PR 链接或文字报告进入统一回执预览（不自动应用）。',
            priority:1,ready:false,basis:['state.kind=UNINITIALIZED','endpoint=/api/v1/continuity/receipt'],reasons:[en?'External reports are claims until independently verified.':'外部报告属于声明，需独立证据核实。'],
            gaps:baseG,href:sourcesHref,target:{kind:'preview',href:sourcesHref,projectId:scope.projectId,versionId:scope.versionId},
            c06Method:'POST',c06Path:'/api/v1/continuity/receipt',
          })
        }else{
          const rows=snapTasks.slice(0,40)
          for(const t of rows){
            const kId=taskKeyId(t.taskKey)
            const hCount=handoffCounts.get(kId)??0
            const gaps:string[]=[]
            if(t.progress!=='VERIFIED')gaps.push('INDEPENDENT_VERIFICATION_MISSING')
            if(t.evidenceIds.length===0)gaps.push('EVIDENCE_REFS_EMPTY')
            if(t.reconciliation!=='CURRENT')gaps.push('RECONCILIATION_'+t.reconciliation)
            if(t.reconciliation==='CONFLICT')gaps.push('MAPPING_CONFLICT')
            if(hCount>0)gaps.push('HANDOFFS_RECORDED_FOR_TASK')
            const evForTask=evidenceRows?evidenceRows.filter(e=>e.taskKey.phase===t.taskKey.phase&&e.taskKey.taskId===t.taskKey.taskId):[]
            const basis=[`progress=${t.progress}`,`reconciliation=${t.reconciliation}`,`evidenceIds=${t.evidenceIds.length}`,`handoffs=${hCount}`,`snapshot.revision=${snapshot.revision}`]
            if(evForTask.length)basis.push('evidenceKinds='+[...new Set(evForTask.map(e=>e.kind))].join(','))
            const reasons=[
              en?`Local progress ${t.progress} is separate from reconciliation ${t.reconciliation} and independent verification.`:`本地进度 ${t.progress} 与核对状态 ${t.reconciliation}、独立验证结果分开判断。`,
              t.progress==='VERIFIED'
                ?(en?'Snapshot records VERIFIED with listed evidence; still check cited evidence items.':'快照记录 VERIFIED 且附证据引用，仍可逐项回查证据。')
                :(en?'Local Agent output/claim alone does not prove verified completion.':'本地 Agent 产出或完成声明本身不等于独立验收通过。'),
            ]
            if(hCount>0)reasons.push(en?`${hCount} handoff(s) recorded; export never means an external agent accepted or finished.`:`记录有 ${hCount} 个交接；导出交接不代表外部 Agent 已接单或完成。`)
            const href=taskHref(t.taskKey)
            pushCard({
              action:'inspect-task-evidence',kind:'local-agent-task',title:(en?'Local result for ':'本地成果核对 · ')+t.taskKey.taskId,
              summary:en?`Progress ${t.progress} / ${t.reconciliation}, ${t.evidenceIds.length} evidence ref(s).`:`进度 ${t.progress} / ${t.reconciliation}，${t.evidenceIds.length} 条证据引用。`,
              priority:t.progress==='VERIFIED'?4:2,ready:false,basis,reasons,
              evidenceRefs:[...t.evidenceIds.map(String),...evForTask.map(e=>String(e.evidenceId))],gaps,href,
              target:{kind:'task',href,projectId:scope.projectId,versionId:scope.versionId,taskKey:{...t.taskKey}},
              c06Method:'GET',c06Path:'/api/v1/continuity/state',taskKey:{...t.taskKey},
            })
          }
          if(!rows.length){
            pushCard({
              action:'open-workbench',kind:'local-agent-empty',title:en?'No tasks recorded in confirmed snapshot':'已确认快照中暂无任务记录',
              summary:en?'Import tasks or reconcile sources before evaluating local Agent output.':'请先导入任务或核对来源，再评估本地 Agent 成果。',
              priority:2,ready:false,basis:[`snapshot.revision=${snapshot.revision}`,'tasks=0'],reasons:[en?'Absence of tasks is a scope/plan gap, not completion.':'没有任务记录属于范围或计划缺口，不代表完成。'],
              gaps:['NO_TASKS_IN_SNAPSHOT'],href:workbenchHref,target:{kind:'workbench',href:workbenchHref,projectId:scope.projectId,versionId:scope.versionId},
              c06Method:'GET',c06Path:'/api/v1/continuity/state',
            })
          }
        }
      }else if(intentKind==='view_blockers'){
        if(!initialized||!snapshot){
          const baseG=uninitGaps()
          pushCard({
            action:'reconcile-sources',kind:'blockers-unconfirmed',title:en?'Confirm sources before trusting blocker list':'先确认来源状态再核对阻塞清单',
            summary:en?'Blockers depend on a confirmed snapshot and complete source coverage.':'阻塞判断依赖已确认快照与完整来源覆盖。',
            priority:0,ready:false,basis:['state.kind=UNINITIALIZED'],reasons:[en?'External state is not confirmed yet; blockers cannot be treated as complete.':'外部状态尚未确认，不能把当前阻塞列表当作完整结论。'],
            gaps:baseG,href:sourcesHref,target:{kind:'preview',href:sourcesHref,projectId:scope.projectId,versionId:scope.versionId},
            c06Method:'POST',c06Path:'/api/v1/continuity/preview',
          })
        }else{
          if(snapshot.coverage.status!=='complete'||snapshot.coverage.truncated||snapshot.coverage.invisible.length>0){
            pushCard({
              action:'reconcile-sources',kind:'external-blocker',title:en?'External source coverage is incomplete':'外部来源覆盖不完整',
              summary:en?'Truncated pages, invisible resources or partial coverage hide possible external changes.':'分页截断、资源不可见或部分覆盖可能隐藏外部变化。',
              priority:0,ready:false,basis:[`coverage.status=${snapshot.coverage.status}`,`truncated=${snapshot.coverage.truncated}`,`invisible=${snapshot.coverage.invisible.length}`,`coverage.gaps=${snapshot.coverage.gaps.map(String).join(',')}`],
              reasons:[en?'Per L2 rule 5, external unknown state comes before task execution suggestions.':'按 L2 规则 5，外部状态未知优先于任何任务执行建议。'],
              evidenceRefs:snapshot.coverage.invisible.map(String).slice(0,20),gaps:['EXTERNAL_COVERAGE_INCOMPLETE',...snapshot.coverage.gaps.map(String)],
              href:workbenchHref,target:{kind:'workbench',href:workbenchHref,projectId:scope.projectId,versionId:scope.versionId},
              c06Method:'POST',c06Path:'/api/v1/continuity/preview',
            })
          }
          for(const d of snapshot.pendingDecisions.slice(0,20)){
            const candText=d.candidates.map(k=>k.taskId).join(',')
            const tk=d.candidates[0]
            pushCard({
              action:'review-conflict',kind:'decision-blocker',title:en?'Human mapping decision pending':'存在待人工决定的映射',
              summary:en?`Candidates: ${candText}`:`候选目标：${candText}`,
              priority:1,ready:false,basis:[`decisionId=${d.decisionId}`,`decisionKind=${d.kind}`,`candidateCount=${d.candidates.length}`,`candidates=${candText}`],
              reasons:[en?'Ambiguous or conflicting targets block automatic mapping and execution.':'多解或冲突目标阻塞自动映射与执行，需人工确认。'],
              evidenceRefs:d.sourceIds.map(String),gaps:['MAPPING_CONFLICT'],href:workbenchHref,
              target:{kind:'workbench',href:workbenchHref,projectId:scope.projectId,versionId:scope.versionId,...(tk?{taskKey:{...tk}}:{})},
              c06Method:'GET',c06Path:'/api/v1/continuity/state',...(tk?{taskKey:{...tk}}:{}),
            })
          }
          for(const t of snapTasks){
            const kId=taskKeyId(t.taskKey)
            const spec=specById.get(kId)
            const dep=specDepsUnverified(spec)
            const sItem=scheduleByKey.get(kId)
            const gaps=new Set<string>(taskProgressGaps(t))
            if(dep.unverified.length)gaps.add('DEPENDENCY_UNVERIFIED')
            if(dep.crossScope.length)gaps.add('CROSS_SCOPE_DEPENDENCY')
            if((handoffCounts.get(kId)??0)>0)gaps.add('EXTERNAL_HANDOFF_OPEN_CHECK_REQUIRED')
            if(t.evidenceIds.length===0&&t.progress!=='VERIFIED')gaps.add('EVIDENCE_REFS_EMPTY')
            if(sItem)for(const b of sItem.blockers)gaps.add(b)
            if(!gaps.size)continue
            const basis=[`progress=${t.progress}`,`reconciliation=${t.reconciliation}`,`snapshot.revision=${snapshot.revision}`,...dep.unverified.map(d=>`dependsOnUnverified=${d.phase}/${d.taskId}`)]
            if(sItem)for(const b of sItem.basis)if(!basis.includes(b))basis.push(b)
            const reasons=[en?`Blockers recorded for ${t.taskKey.taskId} in confirmed snapshot.`:`已确认快照中 ${t.taskKey.taskId} 记录的阻塞原因如下。`]
            if(dep.unverified.length)reasons.push(en?'Unverified dependencies: '+dep.unverified.map(d=>`${d.phase}/${d.taskId}`).join(', '):'未通过核实的前置依赖：'+dep.unverified.map(d=>`${d.phase}/${d.taskId}`).join('、'))
            if((handoffCounts.get(kId)??0)>0)reasons.push(en?'Open handoff exists: reconcile external execution before any new dispatch (never redispatch blindly).':'存在已记录的交接：派发前先核对是否有外部执行，禁止盲目重发。')
            if(sItem)for(const r of sItem.reasons)if(!reasons.includes(r))reasons.push(r)
            const href=taskHref(t.taskKey)
            pushCard({
              action:'inspect-task-blockers',kind:'task-blocker',title:(en?'Blockers for ':'阻塞详情 · ')+t.taskKey.taskId,
              summary:[...gaps].slice(0,8).join(' · '),priority:2,ready:false,basis:basis.slice(0,50),reasons:reasons.slice(0,12),evidenceRefs:t.evidenceIds.map(String),gaps:[...gaps],href,
              target:{kind:'task',href,projectId:scope.projectId,versionId:scope.versionId,taskKey:{...t.taskKey}},
              c06Method:'GET',c06Path:'/api/v1/continuity/state',taskKey:{...t.taskKey},
            })
          }
          for(const s of sortNextSuggestionsByEvidence(snapshot.suggestions.filter(s=>String(s.action)===UNMATCHED_MATERIAL_ACTION)))pushMaterialCard(s)
          if(snapshot.leaseRefs.length>0){
            pushCard({
              action:'review-active-leases',kind:'lease-blocker',title:en?'Active execution leases exist':'存在有效执行租约',
              summary:en?`${snapshot.leaseRefs.length} live lease reference(s) in scope store.`:`范围内存在 ${snapshot.leaseRefs.length} 个有效租约引用。`,
              priority:2,ready:false,basis:[`leaseRefs=${snapshot.leaseRefs.length}`,`snapshot.revision=${snapshot.revision}`],
              reasons:[en?'Active leases may indicate running external work; do not steal leases or redispatch unknown work.':'活跃租约可能对应正在执行的外部工作；不得抢占租约或重发未知执行。'],
              evidenceRefs:snapshot.leaseRefs.map(String).slice(0,20),gaps:['ACTIVE_LEASES_PRESENT'],href:workbenchHref,
              target:{kind:'workbench',href:workbenchHref,projectId:scope.projectId,versionId:scope.versionId},
              c06Method:'GET',c06Path:'/api/v1/continuity/state',
            })
          }
          if(!cards.length){
            pushCard({
              action:'open-workbench',kind:'no-blockers',title:en?'No blockers recorded in confirmed snapshot':'已确认快照未记录阻塞项',
              summary:en?'External coverage is complete and open tasks have no recorded blockers; execution still uses existing claim/dispatch.':'来源覆盖完整且未完成任务无记录阻塞；执行仍走既有 claim/dispatch 入口。',
              priority:4,ready:true,basis:[`snapshot.revision=${snapshot.revision}`,`coverage.status=${snapshot.coverage.status}`,'pendingDecisions=0','blockersDetected=0'],
              reasons:[en?'Absence of recorded blockers is not an execution authorization.':'未记录阻塞不等于自动授权执行。'],
              gaps:[],href:workbenchHref,target:{kind:'workbench',href:workbenchHref,projectId:scope.projectId,versionId:scope.versionId},
              c06Method:'GET',c06Path:'/api/v1/continuity/state',
            })
          }
        }
      }else if(intentKind==='generate_handoff'){
        const rawMode=isObj(p.intent)&&p.intent.mode==='review'?'review':'execute'
        const mode:'execute'|'review'=rawMode
        const handoffCard=(k:TaskKey,extraGaps:string[])=>{
          const t=taskById.get(taskKeyId(k))
          const spec=specById.get(taskKeyId(k))
          const gaps=[...extraGaps]
          if(t&&t.reconciliation==='STALE')gaps.push('BASELINE_STALE')
          if(t&&t.reconciliation!=='CURRENT')gaps.push('RECONCILIATION_'+t.reconciliation)
          if(spec&&!(spec.writeSet&&spec.writeSet.length))gaps.push('WRITE_SET_UNSPECIFIED')
          if(spec&&!((spec.criteria&&spec.criteria.length)||(spec.acceptance&&spec.acceptance.length)))gaps.push('ACCEPTANCE_UNSPECIFIED')
          const basis=[`taskKey=${k.phase}/${k.taskId}`,`revision=${rev}`,...(anchor?[`planDigest=${anchor.planDigest}`,`headSha=${anchor.headSha}`]:['state.kind=UNINITIALIZED']),...(t?[`progress=${t.progress}`,`reconciliation=${t.reconciliation}`]:['snapshotTask=absent'])]
          const href=taskHref(k)
          pushCard({
            action:'generate-handoff',kind:'handoff-target',
            title:(en?'Generate handoff for ':'生成交接 · ')+k.taskId,
            summary:en?'Export execution/review package via C06. Export never sends, claims a lease or starts an external agent.':'通过 C06 导出执行/复核交接包；导出不代表已发送、领取租约或启动外部 Agent。',
            priority:2,ready:true,basis,reasons:[
              en?'Handoff generation is an explicit separate human action on this card (POST continuity/handoff).':'在此卡片上显式点击生成后，才会调用 C06 continuity/handoff 导出。',
              en?'Tally dispatches no external task from this command.':'该指令不会派发任何外部任务。',
            ],
            gaps:[...new Set(gaps)],href,target:{kind:'handoff',href,projectId:scope.projectId,versionId:scope.versionId,taskKey:{...k}},
            c06Method:'POST',c06Path:'/api/v1/continuity/handoff',taskKey:{...k},
            links:[{kind:'internal',label:en?'Open task detail':'打开任务详情',href}],
          })
        }
        const baseG=initialized?[]:uninitGaps()
        if(scope.taskKey){
          handoffCard(scope.taskKey,baseG)
        }else{
          // Candidate pool = snapshot tasks union plan specs (domain-filtered).
          const poolMap=new Map<string,TaskKey>()
          for(const t of snapTasks)if(!poolMap.has(taskKeyId(t.taskKey)))poolMap.set(taskKeyId(t.taskKey),t.taskKey)
          for(const s of specs)if(!poolMap.has(taskKeyId(s.taskKey)))poolMap.set(taskKeyId(s.taskKey),s.taskKey)
          const pool=[...poolMap.values()]
          pool.sort((a,b)=>{
            const ta=taskById.get(taskKeyId(a)),tb=taskById.get(taskKeyId(b))
            const sa=(ta&&ta.progress==='VERIFIED'&&ta.reconciliation==='CURRENT')?1:0
            const sb=(tb&&tb.progress==='VERIFIED'&&tb.reconciliation==='CURRENT')?1:0
            return sa-sb||(a.phase+a.taskId).localeCompare(b.phase+b.taskId)
          })
          for(const k of pool.slice(0,8))handoffCard(k,baseG)
          if(!pool.length){
            return makeClarify({
              reason:'TASK_REQUIRED',lang,scopeInput:scopeInputBase,questions:clarifyQuestions('TASK_REQUIRED',lang),options:[],
              href:workbenchHref,target:{kind:'workbench',href:workbenchHref,projectId:scope.projectId,versionId:scope.versionId},
              traceId,...(p.requestId?{requestId:p.requestId}:{}),intentKind,gaps:['TASK_REQUIRED',...baseG],
            })
          }
        }
      }else if(intentKind==='recent_prs'){
        // Read-only PR sources (ports only; default {service} route performs zero remote fetch / zero Store writes).
        const rawItems:{item:RecentPullSourceItem,sourceRef:string}[]=[]
        let prSourceQueried=false,prReadFailed=false,repoSlug:string|null=null
        if(ports.repositorySlug){
          try{const s=await ports.repositorySlug(scope);repoSlug=s&&OWNER_REPO.test(s)?s:null}catch{repoSlug=null}
        }
        const pushSource=(arr:readonly {item:RecentPullSourceItem,sourceRef:string}[])=>{for(const x of arr)rawItems.push(x)}
        if(ports.listRecentPulls){
          try{
            const list=await ports.listRecentPulls(subject,scope)
            prSourceQueried=true
            pushSource((list??[]).filter(x=>x&&typeof x.number==='number').map(x=>({item:x,sourceRef:x.sourceRef??('pr-port:'+x.number)})))
          }catch(e){
            if(e instanceof Refusal&&(e.status===401||e.status===403))throw e
            prReadFailed=true
          }
        }else if(ports.listObservations){
          try{
            const obs=await ports.listObservations(subject,scope)
            prSourceQueried=true
            pushSource((obs??[]).filter(o=>o&&o.sourceKind==='pr').map(o=>({item:itemFromPrObservation(o),sourceRef:String(o.stableId)})))
          }catch(e){
            if(e instanceof Refusal&&(e.status===401||e.status===403))throw e
            prReadFailed=true
          }
        }else if(ports.github&&repoSlug){
          try{
            const reader=ports.github
            const res=typeof reader==='function'?await reader({scope,repository:repoSlug,includeLists:true,includeDependencies:false}):await reader.read({scope,repository:repoSlug,includeLists:true,includeDependencies:false})
            prSourceQueried=true
            pushSource((res.observations??[]).filter(o=>o.sourceKind==='pr').map(o=>({item:itemFromPrObservation(o,repoSlug as string),sourceRef:String(o.stableId)})))
            if(res.coverage.status!=='complete')runtimeGaps.push('PR_SOURCE_COVERAGE_PARTIAL')
          }catch(e){
            if(e instanceof Refusal&&(e.status===401||e.status===403))throw e
            prReadFailed=true
          }
        }

        // Supplement from saved handoff sourceRefs only (no network fetch from arbitrary text).
        for(const h of snapshot?.activeHandoffs??[]){
          for(const r of h.sourceRefs??[]){
            const text=(typeof r.label==='string'?r.label:'')+' '+(typeof r.origin==='string'?r.origin:'')+' '+(typeof r.refId==='string'?r.refId:'')
            const m=/\/pull\/(\d{1,9})/.exec(text)
            if(m&&m[1]){
              const num=Number(m[1])
              if(Number.isSafeInteger(num)&&num>0)rawItems.push({item:{number:num,title:`PR #${num} (from handoff ref)`,state:'unknown',draft:false,sourceRef:`handoff:${h.handoffId}`},sourceRef:`handoff:${h.handoffId}`})
            }
          }
        }

        const byNum=new Map<number,RecentPullItem>()
        for(const {item,sourceRef} of rawItems){
          const num=item.number
          if(!Number.isSafeInteger(num)||num<=0||num>999999999)continue
          const repoCand=typeof item.repository==='string'&&OWNER_REPO.test(item.repository)?item.repository:(repoSlug&&OWNER_REPO.test(repoSlug)?repoSlug:null)
          const urlFromInput=item.url?safeExternalPrUrl(item.url):null
          const url=urlFromInput??(repoCand?safeExternalPrUrl(`https://github.com/${repoCand}/pull/${num}`):null)
          const headSha=item.headSha&&OBJECT_ID.test(item.headSha)?item.headSha.toLowerCase():null
          const updatedAt=item.updatedAt&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(item.updatedAt)?item.updatedAt:null
          byNum.set(num,{
            number:num,title:cleanIntentText(item.title??(`PR #${num}`),160),
            state:cleanIntentText(item.state??'unknown',40).toLowerCase(),draft:item.draft===true,
            headSha,updatedAt,repository:repoCand,externalUrl:url,sourceRef:String(sourceRef).slice(0,200),
          })
        }
        const prList=[...byNum.values()].sort((a,b)=>{
          const ta=a.updatedAt??'',tb=b.updatedAt??''
          return tb.localeCompare(ta)||b.number-a.number
        }).slice(0,5)
        recentPrItems.push(...prList)
        if(prReadFailed)runtimeGaps.push('PR_SOURCE_READ_FAILED')

        for(const pr of prList){
          const linkedSpec=specs.find(s=>(s.prNumbers??[]).some(n=>Number(n)===pr.number))
          const tk=linkedSpec?.taskKey
          const href=tk?taskHref(tk):workbenchHref
          const gaps:string[]=[]
          if(pr.draft)gaps.push('DRAFT_PR')
          if(!initialized)gaps.push('CONTINUITY_UNINITIALIZED')
          if(prSourceQueried&&prReadFailed)gaps.push('PR_SOURCE_PARTIAL')
          if(!tk)gaps.push('PR_TASK_LINK_UNCONFIRMED')
          const basis=[`pr.number=${pr.number}`,`state=${pr.state}`,`draft=${pr.draft}`,`sourceRef=${pr.sourceRef}`,...(pr.headSha?[`headSha=${pr.headSha}`]:[]),...(pr.updatedAt?[`updatedAt=${pr.updatedAt}`]:[]),...(tk?[`linkedTask=${tk.phase}/${tk.taskId}`]:[])]
          const reasons=[
            en?`PR #${pr.number} (${pr.state}${pr.draft?', draft':''}) is a navigation lead, not task verification.`:`PR #${pr.number}（${pr.state}${pr.draft?'，草稿':''}）只是导航线索，不是任务验收证据。`,
            en?'PR merge or title alone never proves a task VERIFIED under L2 rule 3.':'按 L2 规则 3，PR 合并或标题本身不能单独证明任务已 VERIFIED。',
          ]
          const links:ProjectNextCard['links']=[{kind:'internal',label:en?'Open workbench':'打开工作台',href:workbenchHref}]
          if(pr.externalUrl)links.push({kind:'external-pr',label:'GitHub PR #'+pr.number,href:pr.externalUrl})
          pushCard({
            action:'open-pr',kind:'recent-pr',title:`PR #${pr.number}${pr.title?` · ${pr.title}`:''}`,
            summary:en?`${pr.state}${pr.draft?' · draft':''}${pr.updatedAt?` · updated ${pr.updatedAt}`:''}`:`${pr.state}${pr.draft?' · 草稿':''}${pr.updatedAt?` · 更新 ${pr.updatedAt}`:''}`,
            priority:3,ready:true,basis,reasons,evidenceRefs:[pr.sourceRef,...(pr.headSha?[pr.headSha]:[])],gaps,href,
            target:{kind:'prs',href,projectId:scope.projectId,versionId:scope.versionId,...(tk?{taskKey:{...tk}}:{})},
            c06Method:'GET',c06Path:'/api/v1/continuity/state',
            links,...(pr.externalUrl?{externalUrl:pr.externalUrl}:{}),...(tk?{taskKey:{...tk}}:{}),
          })
        }
        if(!prList.length){
          const code=!prSourceQueried?'PR_LIST_PORT_UNAVAILABLE':prReadFailed?'PR_SOURCE_READ_FAILED':'NO_RECENT_PRS_IN_SOURCE'
          pushCard({
            action:'open-pr-list',kind:'recent-pr-fallback',title:en?'Open source/work view to review recent PRs':'打开来源/工作视图核对最近 PR',
            summary:!prSourceQueried
              ?(en?'PR list port is not attached to this read-only next service and Snapshot does not embed PR rows.':'当前只读 next 未接入 PR 列表端口，且 Snapshot 不内嵌 PR 行；不编造 PR 编号。')
              :(prReadFailed?(en?'Recent PR source read failed; retry later or open source preview manually.':'最近 PR 来源读取失败；可稍后重试或手动打开来源预览。'):(en?'Source was queried and returned no recent PRs in scope.':'已查询来源，当前范围内未返回最近 PR。')),
            priority:3,ready:true,basis:[`pr.source=${code}`,`snapshot.revision=${rev}`],
            reasons:[en?'Never fabricate PR identifiers when source data is unavailable; use explicit preview to refresh.':'来源数据不可用时不编造 PR 标识；需要最新列表请显式运行来源预览。'],
            gaps:[...new Set([code,...(initialized?[]:uninitGaps())])],href:sourcesHref,target:{kind:'prs',href:sourcesHref,projectId:scope.projectId,versionId:scope.versionId},
            c06Method:'POST',c06Path:'/api/v1/continuity/preview',
          })
        }
      }

      // Deduplicate by cardId while preserving deterministic priority/suggestion order.
      const seen=new Set<string>(),uniqueCards:ProjectNextCard[]=[]
      for(const c of cards){
        if(seen.has(c.cardId))continue
        seen.add(c.cardId);uniqueCards.push(c)
        if(uniqueCards.length>=maxCards&&intentKind!=='continue_next')break
      }
      const suggestions:NextSuggestion[]=uniqueCards.map(c=>({...c.nextSuggestion,...(c.nextSuggestion.taskKey?{taskKey:{...c.nextSuggestion.taskKey}}:{})}))
      const overallGaps=new Set<string>(runtimeGaps)
      if(!initialized){
        for(const g of uninitGaps())overallGaps.add(g)
      }else if(snapshot){
        if(snapshot.coverage.status!=='complete'||snapshot.coverage.truncated||snapshot.coverage.gaps.length)overallGaps.add('COVERAGE_PARTIAL')
        for(const g of snapshot.coverage.gaps)overallGaps.add(String(g))
        if(snapshot.pendingDecisions.length)overallGaps.add('MAPPING_CONFLICT')
        if(uniqueCards.some(c=>c.action===UNMATCHED_MATERIAL_ACTION))overallGaps.add(UNMATCHED_GAP_CODE)
        if(snapshot.leaseRefs.length)overallGaps.add('ACTIVE_LEASES_PRESENT')
      }
      if(requestedRevision!==null&&requestedRevision!==rev)overallGaps.add('REVISION_CHANGED')

      const basis=[`scope=${scope.projectId}/${scope.versionId}`,`repo=${scope.repoId}@${scope.ref}`,`revision=${rev}`,`intent=${intentKind}`]
      if(anchor){
        basis.push(`headSha=${anchor.headSha}`,`treeSha=${anchor.treeSha}`,`planDigest=${anchor.planDigest}`)
      }
      if(requestedRevision!==null)basis.push(`requestedRevision=${requestedRevision}`)

      const first=uniqueCards[0]
      const resultHref=first?first.href:workbenchHref
      const resultTarget:ProjectNextTarget=first?first.target:{kind:'workbench',href:workbenchHref,projectId:scope.projectId,versionId:scope.versionId}
      let handoffSummary:ProjectNextOk['handoff']=null
      if(intentKind==='generate_handoff'&&first?.taskKey){
        const hoMode=isObj(p.intent)&&p.intent.mode==='review'?'review':'execute'
        handoffSummary={taskKey:{...first.taskKey},mode:hoMode,href:first.href}
      }
      const prsOut:RecentPullItem[]=intentKind==='recent_prs'?recentPrItems.map(x=>({...x})):[]

      for(const g of coordExtraGaps)overallGaps.add(g)
      const baseResult:ProjectNextOk={
        schemaVersion:1,kind:'NEXT_RECOMMENDATION',status:'ok',intent:intentKind,intentLabel:projectIntentLabel(intentKind,lang),
        scope:clone(scope),revision:rev,requestedRevision,initialized,anchor:anchor?clone(anchor):null,
        suggestions,next:suggestions.map(s=>({...s,...(s.taskKey?{taskKey:{...s.taskKey}}:{})})),cards:uniqueCards,
        basis:[...basis],gaps:[...overallGaps].sort(),href:resultHref,target:resultTarget,prs:prsOut,handoff:handoffSummary,clarification:null,
        traceId,...(p.requestId?{requestId:p.requestId}:{}),
        readOnly:true,dispatched:false,executed:false,
      }
      if(scheduleResult){
        const schedSummary=summarizeSchedule(scheduleResult)
        baseResult.basis.push(encodeScheduleBasis(schedSummary))
        baseResult.basis.push('c10.agentConcurrency='+schedSummary.agentConcurrency,'c10.parallel='+(schedSummary.parallelTaskIds.join(',')||'none'),'c10.restricted='+schedSummary.restrictedTaskIds.length)
        return Object.assign({},baseResult,{schedule:schedSummary})
      }
      return baseResult
    },
  }
}

function isProjectIntentKindName(v:unknown):boolean{
  return typeof v==='string'&&(PROJECT_INTENT_KINDS as readonly string[]).includes(v)
}
function resolveMatchedKindOrUndefined(input:unknown,lang:ProjectIntentLang):ProjectIntentKind|undefined{
  const r=resolveProjectIntent(input,{lang})
  return r.status==='matched'?r.kind:undefined
}

function itemFromPrObservation(o:Observation,repoSlug?:string):RecentPullSourceItem{
  const f=observationFactsOf(o)??{}
  let num=typeof f.number==='number'&&Number.isSafeInteger(f.number)?f.number:0
  if(!num){
    const m=/pulls\/(\d+)/.exec(o.locator)||/\/(\d+)$/.exec(o.stableId)
    if(m&&m[1])num=Number(m[1])
  }
  const repoFromLoc=/repos\/([^/]+\/[^/]+)\/pulls\//.exec(o.locator)
  return {
    number:num,title:typeof f.title==='string'?f.title:`PR #${num}`,
    state:typeof f.state==='string'?f.state:'unknown',draft:f.draft===true,
    headSha:typeof f.headSha==='string'?f.headSha:null,
    updatedAt:typeof f.updatedAt==='string'?f.updatedAt:null,
    repository:repoSlug??(repoFromLoc&&repoFromLoc[1]?repoFromLoc[1]:null),
    sourceRef:String(o.stableId),
  }
}
