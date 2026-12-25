// R8.1 C06 continuity takeover, idempotent confirmation and interruption recovery service.
// Orchestrates C01 scope/contract checks, C02 read-only sources, C03 preview/reconcile, C04 handoff and
// C05 external return preview over formal Store tables (continuity/store.ts). All remote/source and
// project-port async reads run BEFORE Store transactions; commit uses one short synchronous
// Store.transact per apply/restore. Never dispatches, claims/releases leases, fabricates Attempts,
// closes Issues, writes Git or resets the database.
import {Refusal,asId,SourceUnavailable} from '../ports/index.ts'
import type {Id,Context,Projects,Repositories,ApprovedRoots} from '../ports/index.ts'
import type {SessionService} from '../session/index.ts'
import type {Store} from '../storage/index.ts'
import type {TaskIndex} from '../task-index/index.ts'
import type {Attempts} from '../attempts/index.ts'
import type {TaskKey} from '../../../../packages/tally-contracts/src/index.ts'
import {parseTaskKey} from '../../../../packages/tally-contracts/src/index.ts'
import type {
  Scope,Anchor,Coverage,Snapshot,SnapshotTask,Handoff,Evidence,ImportSource,NextSuggestion,PendingDecision,Proposal,Ref,Observation,
} from '../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  parseScope,parseAnchor,parseProposal,parseImportSource,parseEvidence,
} from '../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  normalizeDecisionInputs,ExternalInputError,
  projectCandidateConfirmation,localCandidateObservation,materialBriefsFromProposal,
} from '../../../../packages/tally-engineering-business/src/index.ts'
import type {PreviewDecision,ContinuityTaskSpec,TaskIndexTaskEntry,UnmatchedCandidate,ReceiptPreviewItem,MaterialBriefView} from '../../../../packages/tally-engineering-business/src/index.ts'
import {buildContinuityPreview} from './preview.ts'
import {resolveImportScope} from './scope.ts'
import {inventoryDirectory,previewInventory} from '../../../../packages/tally-engineering-business/src/continuity/inventory.ts'
import {ALL_CHECKED_LABEL_TEXT,UNMATCHED_MATERIAL_ACTION} from '../../../../packages/tally-engineering-business/src/continuity/material-brief.ts'
import {createContinuityHandoffPackage,getContinuityHandoffPackage,createAttemptRefGuard} from './handoff.ts'
import type {ContinuityHandoffPorts,HandoffTaskResolution} from './handoff.ts'
import {previewContinuityReceipt,listContinuityReceiptClues} from './receipt.ts'
import type {ContinuityReceiptPorts,HostReceiptPreview} from './receipt.ts'
import type {SourceReadResult,SourceDiagnostic,GithubSourceInput,LocalGitInput,WatermarkCandidate} from './sources/index.ts'
import {digestOf,combineCoverage} from './delta.ts'
import {createContinuityStore,scopeKeyOf,ContinuityStoreError} from './store.ts'
import type {ContinuityStore,StagedContinuityPreview} from './store.ts'

export type MaybePromise<T>=T|Promise<T>
export type SourcePort<I>={read(input:I):Promise<SourceReadResult>}|((input:I)=>Promise<SourceReadResult>)

export type ContinuityFaults={
  beforeCommit?:(op:'apply'|'restore')=>void
  afterCommit?:(op:'apply'|'restore')=>void
}

export type ContinuityServicePorts={
  store:Store
  sessions?:Pick<SessionService,'live'|'writer'>
  projects:Pick<Projects,'find'|'versions'|'access'>
  repositories?:Pick<Repositories,'find'>
  approvedRoots?:Pick<ApprovedRoots,'find'>
  workspacePath?:(repoId:Id,rootRef:string)=>string|null|undefined
  github?:SourcePort<GithubSourceInput>
  local?:SourcePort<LocalGitInput>
  taskIndex?:Pick<TaskIndex,'scanTasks'>&Partial<Pick<TaskIndex,'readTask'>>
  attempts?:Pick<Attempts,'openRef'>
  resolveTasks?:(subject:Id,scope:Scope)=>MaybePromise<readonly ContinuityTaskSpec[]>
  resolveTask?:(subject:Id,scope:Scope,taskKey:TaskKey)=>MaybePromise<HandoffTaskResolution|null>
  readHead?:ContinuityHandoffPorts['readHead']
  listEvidence?:(subject:Id,scope:Scope)=>MaybePromise<readonly Evidence[]>
  canReadRef?:(subject:Id,ref:Ref)=>MaybePromise<boolean>
  anchor?:(subject:Id,scope:Scope)=>MaybePromise<Anchor|null>
  repositorySlug?:(scope:Scope)=>MaybePromise<string|null>
  clock?:()=>string
}

export type ContinuityServiceOptions={
  origin?:string
  trustedOrigins?:readonly string[]
  faults?:ContinuityFaults
}

export type ContinuityUninitializedState={
  schemaVersion:1
  kind:'UNINITIALIZED'
  initialized:false
  projectId:Id
  versionId:Id
  repoId:Id
  ref:string
  bindingRevision:number
  revision:0
  offline:false
  incomplete:true
  reason:'CONTINUITY_UNINITIALIZED'
  coverage:Coverage
  gaps:string[]
  capabilityGaps:string[]
}

export type ApplyReceiptView={
  schemaVersion:1
  kind:'APPLY_RECEIPT'
  requestId:string
  requestDigest:string
  snapshotRevision:number
  createdAt:string
  snapshot:Snapshot
}

export type ContinuityPreviewDetailView={
  schemaVersion:1
  kind:'CONTINUITY_PREVIEW_DETAIL'
  proposal:Proposal
  items:ReceiptPreviewItem[]
  decisions:PreviewDecision[]
  decisionHistory:PreviewDecision[]
  candidates:(UnmatchedCandidate|MaterialBriefView)[]
  tasks:{taskKey:TaskKey,title?:string}[]
  pendingDecisions:PendingDecision[]
  coverage:Coverage
  mappingFrozen:boolean
  readyForConfirmation:boolean
}

export type ContinuityService={
  preview:(ctx:Context,input:unknown)=>Promise<Proposal>
  getPreview?:(ctx:Context,query:unknown)=>Promise<ContinuityPreviewDetailView>
  inventory?:(ctx:Context,input:unknown)=>Promise<unknown>
  apply:(ctx:Context,input:unknown)=>Promise<Snapshot>
  state:(ctx:Context,query:unknown)=>Promise<Snapshot|ContinuityUninitializedState>
  handoff:(ctx:Context,input:unknown)=>Promise<import('../../../../packages/tally-engineering-business/src/index.ts').HandoffPackage>
  getHandoff:(ctx:Context,query:unknown)=>Promise<import('../../../../packages/tally-engineering-business/src/index.ts').HandoffPackage|null>
  receipt:(ctx:Context,input:unknown)=>Promise<HostReceiptPreview>
  receiptClues:(ctx:Context,query:unknown)=>Promise<{schemaVersion:1,clues:import('../../../../packages/tally-engineering-business/src/index.ts').PendingClue[],scope:Scope}>
  restore:(ctx:Context,input:unknown)=>Promise<Snapshot>
  getApplyReceipt:(ctx:Context,query:unknown)=>Promise<ApplyReceiptView>
}

const HANDLE=/^[A-Za-z0-9][A-Za-z0-9._-]*$/
const OWNER_REPO=/^[a-z\d_-][a-z\d._-]*\/[a-z\d_-][a-z\d._-]*$/i
const HASH64=/^[a-f0-9]{64}$/
const GH_KINDS=new Set(['githubRef','commit','pr','issue','comment'])
const clone=<T>(v:T):T=>structuredClone(v)

const isObj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const invalid=(path:string)=>new Refusal(422,'INVALID_INPUT',{path})

function nonNegInt(v:unknown,path:string):number{
  if(typeof v!=='number'||!Number.isSafeInteger(v)||v<0)throw invalid(path)
  return v
}

function requestIdOf(v:unknown):string{
  if(typeof v!=='string'||v.trim().length===0||v.length>200||/[\x00-\x1f\x7f]/.test(v))throw invalid('requestId')
  return v
}

function callReader<I>(port:SourcePort<I>,input:I):Promise<SourceReadResult>{
  return typeof port==='function'?port(input):port.read(input)
}

function mapDomainError(e:unknown):never{
  if(e instanceof Refusal||e instanceof SourceUnavailable)throw e
  if(e instanceof ContinuityStoreError){
    const code=e.code.split(':')[0]??e.code
    throw new Refusal(e.status,code,e.path!==undefined?{path:e.path}:{})
  }
  if(e instanceof ExternalInputError)throw new Refusal(422,e.code,{path:e.path})
  throw e
}

function originTrusted(ctx:Context,options:ContinuityServiceOptions,mode:'read'|'write'):boolean{
  const sent=ctx.request?.origin
  const configured=options.origin
  const extra=options.trustedOrigins??[]
  if(!configured&&extra.length===0)return true
  if(mode==='read'&&sent===undefined)return true
  return typeof sent==='string'&&(sent===configured||extra.includes(sent))
}

export function createContinuityService(ports:ContinuityServicePorts,options:ContinuityServiceOptions={}):ContinuityService{
  const cs:ContinuityStore=createContinuityStore(ports.store)
  const nowIso=():string=>{
    const raw=ports.clock?ports.clock():new Date().toISOString()
    const t=Date.parse(raw)
    return Number.isNaN(t)?new Date().toISOString():new Date(t).toISOString()
  }

  async function subjectOf(ctx:Context,mode:'read'|'write'):Promise<Id>{
    if(!originTrusted(ctx,options,mode))throw new Refusal(403,'ORIGIN_REFUSED')
    if(ports.sessions){
      const held=mode==='write'?await ports.sessions.writer(ctx):await ports.sessions.live(ctx)
      const id=asId(held?.account?.accountId)
      if(!id)throw new Refusal(401,'SESSION_REQUIRED')
      return id
    }
    const id=asId(ctx.actor)
    if(!id)throw new Refusal(401,'SESSION_REQUIRED')
    return id
  }

  async function loadProject(projectIdRaw:unknown,subject:Id,needWrite:boolean){
    const pid=asId(projectIdRaw)
    if(!pid)throw invalid('projectId')
    const project=await ports.projects.find(pid)
    if(!project)throw new Refusal(404,'NOT_FOUND')
    const access=await ports.projects.access(pid,subject)
    if(access===null||access===undefined)throw new Refusal(404,'NOT_FOUND')
    if(needWrite&&access!=='write')throw new Refusal(403,'FORBIDDEN')
    const versions=await ports.projects.versions(pid)
    return {project,access,versions}
  }

  function extractScopeInput(input:Record<string,unknown>):{
    projectId:string,versionId:string,repoId?:string,ref?:string,taskKey?:TaskKey,bindingRevision?:number
  }{
    const allowedScopeKeys=['projectId','versionId','repoId','ref','taskKey','actor']
    const scopeObj=input.scope===undefined?{}:(isObj(input.scope)?input.scope:(()=>{throw invalid('scope')})())
    for(const k of Object.keys(scopeObj))if(!allowedScopeKeys.includes(k))throw invalid('scope.'+k)
    const pick=(k:string):unknown=>{
      const a=scopeObj[k],b=input[k]
      if(a!==undefined&&b!==undefined&&JSON.stringify(a)!==JSON.stringify(b))throw invalid(k)
      return a!==undefined?a:b
    }
    const projectId=pick('projectId'),versionId=pick('versionId')
    if(typeof projectId!=='string'||!projectId.trim())throw invalid('projectId')
    if(typeof versionId!=='string'||!versionId.trim())throw invalid('versionId')
    const out:{projectId:string,versionId:string,repoId?:string,ref?:string,taskKey?:TaskKey,bindingRevision?:number}={projectId,versionId}
    const repoId=pick('repoId'),ref=pick('ref'),rawTk=pick('taskKey')
    if(repoId!==undefined){if(typeof repoId!=='string'||!repoId)throw invalid('repoId');out.repoId=repoId}
    if(ref!==undefined){if(typeof ref!=='string'||!ref)throw invalid('ref');out.ref=ref}
    if(rawTk!==undefined){
      const tk=parseTaskKey(rawTk)
      if(!tk.ok||tk.value.projectId!==projectId||tk.value.versionId!==versionId)throw invalid('taskKey')
      out.taskKey=tk.value
    }
    if(input.bindingRevision!==undefined)out.bindingRevision=nonNegInt(input.bindingRevision,'bindingRevision')
    return out
  }

  async function authorizeScope(
    subject:Id,
    raw:{projectId:string,versionId:string,repoId?:string,ref?:string,taskKey?:TaskKey,bindingRevision?:number},
    mode:'read'|'preview'|'write',
  ):Promise<{scope:Scope,scopeKey:string,project:NonNullable<Awaited<ReturnType<Projects['find']>>>,binding:NonNullable<Awaited<ReturnType<Projects['find']>>>['binding']|null,bindingRevision:number}>{
    const {project,versions}=await loadProject(raw.projectId,subject,mode==='write')
    if(!versions.some(v=>v.versionId===raw.versionId))throw new Refusal(422,'VERSION_UNKNOWN',{path:'versionId'})
    const binding=project.binding??null
    const bindingRepoId=binding&&typeof binding.repoId==='string'?String(binding.repoId):''
    const reqRepoId=raw.repoId??''
    if(mode!=='read'&&bindingRepoId&&reqRepoId&&bindingRepoId!==reqRepoId)
      throw new Refusal(422,'REPOSITORY_OUT_OF_SCOPE',{path:'repoId'})
    const repoId=reqRepoId||bindingRepoId
    if(!repoId)throw new Refusal(422,'REPOSITORY_REQUIRED',{path:'repoId'})
    if(ports.repositories){
      const repo=await ports.repositories.find(repoId as Id)
      if(!repo)throw new Refusal(422,'REPOSITORY_UNKNOWN',{path:'repoId'})
    }
    const ref=raw.ref||'main'
    const scopeCandidate:Record<string,unknown>={projectId:raw.projectId,versionId:raw.versionId,repoId,ref,actor:subject}
    if(raw.taskKey)scopeCandidate.taskKey=raw.taskKey
    const sp=parseScope(scopeCandidate)
    if(!sp.ok)throw invalid(sp.error.path==='$'?'scope':sp.error.path)
    const scope=sp.value
    const bindingRevision=binding&&binding.repoId===scope.repoId?(binding.revision??0):0
    return {scope,scopeKey:scopeKeyOf(scope),project,binding,bindingRevision}
  }

  async function trustedSlug(scope:Scope):Promise<string|null>{
    if(ports.repositorySlug){
      const s=await ports.repositorySlug(scope)
      return s&&OWNER_REPO.test(s)?s:null
    }
    if(ports.repositories){
      const r=await ports.repositories.find(scope.repoId)
      if(r&&typeof r.name==='string'&&OWNER_REPO.test(r.name))return r.name
    }
    return null
  }

  function planDigestOfTasks(tasks:readonly ContinuityTaskSpec[]):string{
    return digestOf(tasks.map(t=>({
      taskKey:{projectId:t.taskKey.projectId,versionId:t.taskKey.versionId,phase:t.taskKey.phase,taskId:t.taskKey.taskId},
      rev:t.rev??0,writeSet:[...(t.writeSet??[])].map(String).sort(),
      criteria:(t.criteria??[]).map(c=>typeof c==='string'?c:c.id).sort(),
      dependsOn:(t.dependsOn??[]).map(k=>[k.projectId,k.versionId,k.phase,k.taskId]),
    })))
  }

  async function loadTaskSpecs(subject:Id,scope:Scope):Promise<ContinuityTaskSpec[]>{
    if(!ports.resolveTasks)return []
    const raw=await ports.resolveTasks(subject,scope)
    return (raw??[]).filter(t=>t&&t.taskKey&&t.taskKey.projectId===scope.projectId&&t.taskKey.versionId===scope.versionId)
  }

  async function loadTaskIndexRows(subject:Id,scope:Scope,extraGaps:string[]):Promise<TaskIndexTaskEntry[]>{
    if(!ports.taskIndex)return []
    const out:TaskIndexTaskEntry[]=[]
    const seenKeys=new Set<string>(),seenCursors=new Set<string>()
    let cursor:string|null=null
    for(let pageNum=1;pageNum<=50;pageNum++){
      try{
        const query:Record<string,unknown>={projectId:scope.projectId,versionId:scope.versionId,limit:200,cursor}
        const page=await ports.taskIndex.scanTasks(subject,query as Parameters<TaskIndex['scanTasks']>[1])
        for(const row of page.data??[]){
          const entry=row as unknown as TaskIndexTaskEntry
          if(!entry||!entry.key)continue
          const k=JSON.stringify([entry.key.projectId,entry.key.versionId,entry.key.phase,entry.key.taskId])
          if(!seenKeys.has(k)){seenKeys.add(k);out.push(entry)}
        }
        if(page.completeness?.status==='partial'&&!extraGaps.includes('TASK_INDEX_PARTIAL'))extraGaps.push('TASK_INDEX_PARTIAL')
        const next=page.nextCursor===undefined||page.nextCursor===null?null:String(page.nextCursor)
        if(!next)break
        if(seenCursors.has(next)||next===cursor){if(!extraGaps.includes('TASK_INDEX_CURSOR_LOOP'))extraGaps.push('TASK_INDEX_CURSOR_LOOP');break}
        seenCursors.add(next);cursor=next
      }catch{
        if(!extraGaps.includes('TASK_INDEX_UNAVAILABLE'))extraGaps.push('TASK_INDEX_UNAVAILABLE')
        break
      }
    }
    return out
  }

  function capabilityGaps():string[]{
    const gaps:string[]=[]
    if(!ports.github)gaps.push('GITHUB_SOURCE_PORT_UNAVAILABLE')
    if(!ports.local)gaps.push('LOCAL_SOURCE_PORT_UNAVAILABLE')
    if(!ports.taskIndex)gaps.push('TASK_INDEX_UNAVAILABLE')
    if(!ports.resolveTasks)gaps.push('PLAN_TASK_SOURCE_UNAVAILABLE')
    if(!ports.listEvidence)gaps.push('INDEPENDENT_EVIDENCE_PORT_UNAVAILABLE')
    return gaps
  }

  function liveLeaseRefs(now:string):Id[]{
    try{
      const rows=ports.store.select<{claim_id:string}>(
        'SELECT l.claim_id AS claim_id FROM claim_leases l JOIN claims c ON c.claim_id=l.claim_id WHERE l.claim_id IS NOT NULL AND c.expires_at > ? LIMIT 10000',
        [now],10000)
      return rows.map(r=>r.claim_id).filter(s=>typeof s==='string'&&s.length>0).map(s=>s as Id)
    }catch{return []}
  }

  function normalizeImportSources(raw:unknown,trustedRepo:string|null):ImportSource[]{
    if(raw===undefined)return []
    if(!Array.isArray(raw))throw invalid('sources')
    const out:ImportSource[]=[]
    for(const item of raw){
      let candidate:unknown=item
      if(typeof item==='string'){
        let u:URL
        try{u=new URL(item)}catch{throw invalid('sources')}
        if(u.hostname!=='github.com')throw invalid('sources')
        const parts=u.pathname.split('/').filter(Boolean)
        const repository=(parts[0]&&parts[1])?parts[0]+'/'+parts[1]:''
        if(parts.length>=4&&parts[2]==='issues'&&/^\d+$/.test(parts[3]??''))candidate={kind:'issue',number:Number(parts[3]),repository}
        else if(parts.length>=4&&parts[2]==='pull'&&/^\d+$/.test(parts[3]??''))candidate={kind:'pr',number:Number(parts[3]),repository}
        else if(parts.length>=4&&parts[2]==='commit'&&/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i.test(parts[3]??''))candidate={kind:'commit',sha:(parts[3]??'').toLowerCase(),repository}
        else if(parts.length>=4&&parts[2]==='tree')candidate={kind:'githubRef',repository,ref:parts.slice(3).join('/')}
        else throw invalid('sources')
      }
      const parsed=parseImportSource(candidate)
      if(!parsed.ok)throw invalid('sources')
      const s=parsed.value
      if('repository' in s&&typeof s.repository==='string'&&s.repository){
        if(!trustedRepo||s.repository.toLowerCase()!==trustedRepo.toLowerCase())
          throw new Refusal(422,'REPOSITORY_OUT_OF_SCOPE',{path:'sources'})
      }
      out.push(s)
    }
    return out
  }

  function toScopeKeyParts(scope:Scope){return scopeKeyOf(scope)}

  // Pure decision projection over staged proposal: SELECT/INCLUDE, EXCLUDE, REMAP/CLASSIFY only on
  // existing staged sourceIds. Never replaces preview anchor/sourceDigest or invents new sources.
  function projectDecisions(base:Proposal,merged:readonly PreviewDecision[],knownSourceIds:ReadonlySet<string>):{
    proposal:Proposal,conflictsRemaining:Proposal['conflicts']
  }{
    const bySource=new Map<string,PreviewDecision>()
    for(const d of merged)bySource.set(String(d.sourceId),d)
    for(const sid of bySource.keys())if(!knownSourceIds.has(sid))throw new Refusal(422,'DECISION_SOURCE_UNKNOWN',{path:'decisions'})

    const matches:Proposal['matches']=[]
    const matchSeen=new Set<string>()
    const pushMatch=(sourceId:string,taskKey:TaskKey,basis:Proposal['matches'][number]['basis'])=>{
      const k=sourceId+'\u0000'+taskKey.projectId+'\u0000'+taskKey.versionId+'\u0000'+taskKey.phase+'\u0000'+taskKey.taskId
      if(matchSeen.has(k))return
      matchSeen.add(k)
      matches.push({sourceId:sourceId as Id,taskKey:{...taskKey},basis})
    }
    const presentInBase=new Set<string>()
    for(const m of base.matches){
      const sid=String(m.sourceId)
      presentInBase.add(sid)
      const d=bySource.get(sid)
      if(!d){pushMatch(sid,m.taskKey,m.basis);continue}
      if(d.action==='EXCLUDE')continue
      for(const tk of d.taskKeys)pushMatch(sid,tk,'EXPLICIT')
    }
    for(const [sid,d] of bySource){
      if(presentInBase.has(sid)||d.action==='EXCLUDE')continue
      for(const tk of d.taskKeys)pushMatch(sid,tk,'EXPLICIT')
    }
    matches.sort((a,b)=>String(a.sourceId).localeCompare(String(b.sourceId))||a.taskKey.taskId.localeCompare(b.taskKey.taskId))
    const matchedSourceIds=new Set(matches.map(m=>String(m.sourceId)))
    const excludedSourceIds=new Set<string>()
    for(const [sid,d] of bySource)if(d.action==='EXCLUDE')excludedSourceIds.add(sid)

    const unmatched=base.unmatched.filter(u=>!matchedSourceIds.has(String(u))&&!excludedSourceIds.has(String(u)))
    const unmatchedSet=new Set(unmatched.map(String))
    const conflicts=base.conflicts.filter(c=>!bySource.has(String(c.sourceId)))
    // Drop stale suggestions for decided/excluded sources so confirmed/excluded candidates cannot
    // reappear via Snapshot.suggestions -> next cards; surviving items keep order, label and href.
    const sourceIdOfHref=(href?:string):string=>{
      if(!href)return ''
      const at=href.indexOf('?')
      if(at<0)return ''
      try{return new URLSearchParams(href.slice(at+1)).get('sourceId')??''}catch{return ''}
    }
    const next=base.next.filter(s=>{
      const sid=sourceIdOfHref(s.href)
      if(String(s.action)===UNMATCHED_MATERIAL_ACTION&&sid)return unmatchedSet.has(sid)&&!bySource.has(sid)
      if(sid&&bySource.has(sid))return false
      if(String(s.action)==='open-workbench'&&s.label.includes(ALL_CHECKED_LABEL_TEXT)&&(unmatched.length>0||conflicts.length>0))return false
      return true
    })
    const sourceDigest=digestOf({v:1,kind:'project-decisions',baseSourceDigest:base.sourceDigest,expectedRevision:base.expectedRevision,
      anchor:{baseSha:base.anchor.baseSha,headSha:base.anchor.headSha,treeSha:base.anchor.treeSha,planDigest:base.anchor.planDigest,bindingRevision:base.anchor.bindingRevision,revision:base.anchor.revision},
      matches,unmatched,conflicts,next,
      decisions:[...bySource.values()].map(d=>({sourceId:String(d.sourceId),action:d.action,taskKeys:d.taskKeys,reason:String(d.reason)}))})
    const previewId=('pv-'+digestOf({sourceDigest,policyVersion:base.policyVersion,matches,unmatched,conflicts}).slice(0,24)) as Proposal['previewId']
    const candidate={...base,previewId,sourceDigest,matches,unmatched,conflicts,next}
    const parsed=parseProposal(candidate)
    if(!parsed.ok)throw new Refusal(422,'INVALID_PROPOSAL',{path:parsed.error.path})
    return {proposal:parsed.value,conflictsRemaining:parsed.value.conflicts}
  }

  function pendingFromConflicts(conflicts:Proposal['conflicts']):PendingDecision[]{
    return conflicts.map(c=>({
      decisionId:('pd-'+digestOf({sourceId:c.sourceId,reason:c.reason,candidates:c.candidates}).slice(0,24)) as Id,
      kind:c.reason as Id,candidates:c.candidates.map(k=>({...k})),sourceIds:[c.sourceId],
    }))
  }

  function snapshotTasksWithMatches(stagedTasks:readonly SnapshotTask[],proposal:Proposal):SnapshotTask[]{
    const map=new Map<string,SnapshotTask>()
    for(const t of stagedTasks)map.set(JSON.stringify([t.taskKey.projectId,t.taskKey.versionId,t.taskKey.phase,t.taskKey.taskId]),{
      taskKey:{...t.taskKey},evidenceIds:[...t.evidenceIds],progress:t.progress,reconciliation:t.reconciliation,
    })
    for(const m of proposal.matches){
      const k=JSON.stringify([m.taskKey.projectId,m.taskKey.versionId,m.taskKey.phase,m.taskKey.taskId])
      if(!map.has(k))map.set(k,{taskKey:{...m.taskKey},evidenceIds:[],progress:'UNKNOWN',reconciliation:'INCOMPLETE'})
    }
    return [...map.values()].sort((a,b)=>{
      const ka=JSON.stringify([a.taskKey.phase,a.taskKey.taskId]),kb=JSON.stringify([b.taskKey.phase,b.taskKey.taskId])
      return ka<kb?-1:ka>kb?1:0
    })
  }

  async function activeHandoffsForScope(scope:Scope):Promise<Handoff[]>{
    if(!cs.handoffs.listByScope)return []
    const rows=await cs.handoffs.listByScope(scope)
    const byId=new Map<string,Handoff>()
    for(const r of rows){
      const h=r?.handoff
      if(h&&h.scope.projectId===scope.projectId&&h.scope.versionId===scope.versionId)byId.set(h.handoffId,h)
    }
    return [...byId.values()].sort((a,b)=>a.handoffId<b.handoffId?-1:a.handoffId>b.handoffId?1:0).slice(0,500)
  }

  const scopeKeyRequestOf=(subject:Id,projectId:string,versionId:string,requestId:string)=>
    JSON.stringify([String(subject),projectId,versionId,requestId])

  // ---- C04 / C05 port adapters backed by formal Store tables and real sessions ----
  const defaultCanReadRef=ports.canReadRef??(ports.attempts?createAttemptRefGuard(ports.attempts):undefined)

  const defaultReadHead:NonNullable<ContinuityHandoffPorts['readHead']>=async(scope)=>{
    const project=await ports.projects.find(scope.projectId)
    const binding=project?.binding??null
    const active=cs.getActiveSnapshot(scopeKeyOf(scope))
    const planSpecs=await loadTaskSpecsSafe(scope)
    const planDigest=planSpecs.length?planDigestOfTasks(planSpecs):(active?.anchor.planDigest??digestOf([]))
    if(ports.local&&binding?.rootRef){
      const rootRef=String(binding.rootRef)
      if(await aliasApproved(scope.repoId,rootRef)){
        try{
          const lr=await callReader(ports.local,{scope,alias:rootRef})
          if(lr.headSha)return {headSha:lr.headSha,baseSha:active?.anchor.baseSha??lr.headSha,planDigest}
        }catch{/* fall through to github or last confirmed anchor */}
      }
    }
    const slug=await trustedSlug(scope)
    if(ports.github&&slug){
      try{
        const gr=await callReader(ports.github,{scope,repository:slug,includeLists:false,includeDependencies:false})
        if(gr.headSha)return {headSha:gr.headSha,baseSha:active?.anchor.baseSha??gr.headSha,planDigest}
      }catch{/* fall through */}
    }
    return {headSha:active?.anchor.headSha??null,baseSha:active?.anchor.baseSha??null,planDigest}
  }

  async function loadTaskSpecsSafe(scope:Scope):Promise<ContinuityTaskSpec[]>{
    // Subject is injected from scope.actor when present; safe fallback for internal readHead/anchor helpers.
    try{
      if(!ports.resolveTasks)return []
      return await loadTaskSpecs((scope.actor??'') as Id,scope)
    }catch{return []}
  }

  async function aliasApproved(repoId:Scope['repoId'],alias:string):Promise<boolean>{
    if(!HANDLE.test(alias))return false
    if(!ports.approvedRoots)return true
    const found=await ports.approvedRoots.find(repoId,alias as Id)
    return found!==null&&found!==undefined
  }

  const defaultResolveTask:NonNullable<ContinuityServicePorts['resolveTask']>=async(subject,scope,taskKey)=>{
    const specs=await loadTaskSpecs(subject,scope)
    const spec=specs.find(t=>t.taskKey.projectId===taskKey.projectId&&t.taskKey.versionId===taskKey.versionId
      &&t.taskKey.phase===taskKey.phase&&t.taskKey.taskId===taskKey.taskId)
    let row:Record<string,unknown>|undefined
    if(ports.taskIndex?.readTask){
      try{
        const d=await ports.taskIndex.readTask(subject,taskKey) as unknown as Record<string,unknown>
        const inner=isObj(d?.row)?d.row as Record<string,unknown>:d
        row=inner
      }catch(e){if(!(e instanceof Refusal&&e.status===404))throw e}
    }
    if(!spec&&!row)return null
    const planDigest=spec?planDigestOfTasks([spec]):undefined
    const title=spec?.title??(typeof row?.name==='string'?row.name:undefined)
    const out:Record<string,unknown>={}
    if(title!==undefined)out.title=title
    if(spec?.goal!==undefined)out.goal=spec.goal
    else if(title!==undefined)out.goal=title
    if(spec?.writeSet!==undefined)out.writeSet=spec.writeSet
    if(spec?.dependsOn!==undefined)out.dependsOn=spec.dependsOn
    if(spec?.criteria!==undefined)out.criteria=spec.criteria
    if(spec?.acceptance!==undefined)out.acceptance=spec.acceptance.map(a=>typeof a==='string'?a:a.id)
    if(spec?.rev!==undefined)out.revision=spec.rev
    if(planDigest!==undefined)out.planDigest=planDigest
    if(out.goal===undefined)out.goal=String(taskKey.taskId)
    return out as HandoffTaskResolution
  }

  function handoffPorts():ContinuityHandoffPorts{
    const base:ContinuityHandoffPorts={
      storage:cs.handoffs,
      projects:ports.projects,
      ...(ports.repositories?{repositories:ports.repositories}:{}),
      ...(ports.sessions?{sessions:ports.sessions}:{}),
      resolveTask:ports.resolveTask??defaultResolveTask,
      readHead:ports.readHead??defaultReadHead,
      ...(defaultCanReadRef?{canReadRef:defaultCanReadRef}:{}),
      clock:nowIso,
    }
    if(ports.listEvidence){
      base.listEvidence=async(subject,taskKey)=>{
        const project=await ports.projects.find(taskKey.projectId)
        const scope:Scope={projectId:taskKey.projectId,versionId:taskKey.versionId,repoId:project?.binding?.repoId??('r' as Id),ref:'main'}
        const list=await ports.listEvidence!(subject,scope)
        return list.filter(e=>e.taskKey.phase===taskKey.phase&&e.taskKey.taskId===taskKey.taskId)
      }
    }
    return base
  }

  function receiptPorts():ContinuityReceiptPorts{
    const defaultAnchor=ports.anchor??(async(subject:Id,scope:Scope):Promise<Anchor|null>=>{
      const currentRev=cs.getScopeState(scopeKeyOf(scope))?.revision??0
      const project=await ports.projects.find(scope.projectId)
      const binding=project?.binding??null
      const active=cs.getActiveSnapshot(scopeKeyOf(scope))
      const specs=await loadTaskSpecs(subject,scope)
      const planDigest=specs.length?planDigestOfTasks(specs):(active?.anchor.planDigest??digestOf([]))
      const bindingRevision=binding&&binding.repoId===scope.repoId?(binding.revision??0):0
      const baseSha=active?.anchor.baseSha??null
      const finish=(headSha:string,treeSha:string):Anchor|null=>{
        const p=parseAnchor({baseSha,headSha,treeSha,observedAt:nowIso(),bindingRevision,planDigest,revision:currentRev})
        return p.ok?p.value:null
      }
      if(ports.local&&binding?.rootRef){
        const rootRef=String(binding.rootRef)
        if(await aliasApproved(scope.repoId,rootRef)){
          try{
            const lr=await callReader(ports.local,{scope,alias:rootRef})
            if(lr.headSha&&lr.treeSha){const a=finish(lr.headSha,lr.treeSha);if(a)return a}
          }catch{/* try github / previous snapshot */}
        }
      }
      const slug=await trustedSlug(scope)
      if(ports.github&&slug){
        try{
          const gr=await callReader(ports.github,{scope,repository:slug,includeLists:false,includeDependencies:false})
          if(gr.headSha&&gr.treeSha){const a=finish(gr.headSha,gr.treeSha);if(a)return a}
        }catch{/* fallback below */}
      }
      if(active?.anchor){
        const p=parseAnchor({...active.anchor,observedAt:nowIso(),bindingRevision,planDigest,revision:currentRev})
        if(p.ok)return p.value
      }
      return null
    })
    const base:ContinuityReceiptPorts={
      storage:cs.receiptPreviews,
      handoffs:cs.handoffs,
      projects:ports.projects,
      ...(ports.repositories?{repositories:ports.repositories}:{}),
      ...(ports.sessions?{sessions:ports.sessions}:{}),
      ...(ports.taskIndex?{taskIndex:ports.taskIndex}:{}),
      ...(ports.github?{github:ports.github as NonNullable<ContinuityReceiptPorts['github']>}:{}),
      ...(ports.local?{local:ports.local as NonNullable<ContinuityReceiptPorts['local']>}:{ }),
      ...(ports.resolveTasks?{resolveTasks:ports.resolveTasks}:{}),
      ...(ports.listEvidence?{listEvidence:ports.listEvidence}:{}),
      anchor:defaultAnchor,
      ...(defaultCanReadRef?{canReadRef:defaultCanReadRef}:{}),
      clock:nowIso,
    }
    return base
  }

  const hostOpts=()=>({...(options.origin!==undefined?{origin:options.origin}:{}),...(options.trustedOrigins!==undefined?{trustedOrigins:options.trustedOrigins}:{})})

  return {
    async preview(ctx,input){
      try{
        const subject=await subjectOf(ctx,'write')
        if(!isObj(input))throw invalid('$')
        const allowed=['projectId','versionId','repoId','ref','taskKey','scope','rootRef','sources','github','local','revision','expectedRevision','decisions','repository','includeCandidates']
        for(const k of Object.keys(input))if(!allowed.includes(k))throw invalid(k)
        if(input.includeCandidates!==undefined&&typeof input.includeCandidates!=='boolean')throw invalid('includeCandidates')
        const candidateMode=input.includeCandidates===true
        const rawScope=extractScopeInput(input)
        const auth=await authorizeScope(subject,rawScope,'preview')
        const {scope,scopeKey,binding,bindingRevision}=auth
        const scopeWithActor:Scope={...scope,actor:subject}

        if(input.expectedRevision!==undefined&&input.revision!==undefined&&input.expectedRevision!==input.revision)throw invalid('expectedRevision')
        const expectedRevision=input.expectedRevision!==undefined?nonNegInt(input.expectedRevision,'expectedRevision')
          :input.revision!==undefined?nonNegInt(input.revision,'revision')
          :(cs.getScopeState(scopeKey)?.revision??0)

        const slug=await trustedSlug(scope)
        const importSources=normalizeImportSources(input.sources,slug)
        const explicitGhObj=isObj(input.github)?input.github:null
        if(input.github!==undefined&&input.github!==null&&input.github!==false&&!explicitGhObj)throw invalid('github')
        if(input.local!==undefined&&input.local!==null&&input.local!==false&&!isObj(input.local))throw invalid('local')
        const localObj=isObj(input.local)?input.local:null
        if(localObj){
          for(const k of Object.keys(localObj))if(!['alias','read'].includes(k))throw invalid('local.'+k)
          if(localObj.read!==undefined&&typeof localObj.read!=='boolean')throw invalid('local.read')
        }

        const hasGhSources=importSources.some(s=>GH_KINDS.has(s.kind))
        const hasWorktreeSource=importSources.some(s=>s.kind==='worktree')
        const wantGithub=input.github===false||input.github===null?false:
          Boolean(explicitGhObj)||hasGhSources||(!input.sources&&!input.local)
        const wantLocal=localObj?localObj.read!==false:
          (input.local===false?false:(hasWorktreeSource||(!input.sources&&!input.github&&Boolean(binding?.rootRef))))

        if(wantGithub&&input.repository!==undefined){
          if(typeof input.repository!=='string'||!OWNER_REPO.test(input.repository))throw invalid('repository')
          if(!slug||input.repository.toLowerCase()!==slug.toLowerCase())throw new Refusal(422,'REPOSITORY_OUT_OF_SCOPE',{path:'repository'})
        }

        // Local alias is approved in the Host registry before any workspace path resolution.
        let localAlias:string|null=null
        if(wantLocal){
          const worktreeSrc=importSources.find(s=>s.kind==='worktree') as Extract<ImportSource,{kind:'worktree'}>|undefined
          localAlias=typeof localObj?.alias==='string'?localObj.alias
            :typeof input.rootRef==='string'?input.rootRef
            :worktreeSrc?.alias??(binding?.rootRef?String(binding.rootRef):null)
          if(input.rootRef!==undefined&&(typeof input.rootRef!=='string'||!HANDLE.test(input.rootRef)))throw invalid('rootRef')
          if(!localAlias||!HANDLE.test(localAlias))throw new Refusal(422,'INVALID_LOCAL_ALIAS',{path:'local.alias'})
          if(!await aliasApproved(scope.repoId,localAlias))throw new Refusal(422,'ROOT_NOT_APPROVED',{path:'local.alias'})
        }

        // Server-derived watermarks for incremental C02 reads (never advanced by preview).
        const prevGhWm=cs.getWatermark(scopeKey,'github')
        const prevLocalWm=cs.getWatermark(scopeKey,'local')
        const prevGh=prevGhWm?{headSha:prevGhWm.headSha,treeSha:prevGhWm.treeSha,cursor:prevGhWm.cursor}:null
        const prevLocal=prevLocalWm?{headSha:prevLocalWm.headSha,treeSha:prevLocalWm.treeSha}:null

        const sourceReads:SourceReadResult[]=[]
        const diagnostics:SourceDiagnostic[]=[]
        const extraGaps:string[]=[]
        const capabilityNotes:string[]=[]
        if(!ports.resolveTasks)capabilityNotes.push('PLAN_TASK_SOURCE_UNAVAILABLE')
        if(!ports.listEvidence)capabilityNotes.push('INDEPENDENT_EVIDENCE_PORT_UNAVAILABLE')

        let githubResult:SourceReadResult|null=null,localResult:SourceReadResult|null=null
        let githubRecheckInput:GithubSourceInput|null=null,localRecheckInput:LocalGitInput|null=null

        // Remote reads run strictly outside Store transactions.
        if(wantGithub){
          if(!slug)throw new Refusal(422,'REPOSITORY_SLUG_UNKNOWN',{path:'repoId'})
          if(ports.github){
            const ghSources=importSources.filter(s=>GH_KINDS.has(s.kind))
            const ghInput:GithubSourceInput={
              scope:scopeWithActor,repository:slug,
              ...(ghSources.length?{sources:ghSources}:{}),
              includeLists:explicitGhObj&&typeof explicitGhObj.includeLists==='boolean'?explicitGhObj.includeLists:true,
              includeDependencies:explicitGhObj&&typeof explicitGhObj.includeDependencies==='boolean'?explicitGhObj.includeDependencies:true,
              previous:prevGh,
            }
            githubRecheckInput=ghInput
            try{
              githubResult=await callReader(ports.github,ghInput)
              sourceReads.push(githubResult)
              diagnostics.push(...githubResult.diagnostics)
            }catch{
              extraGaps.push('GITHUB_SOURCE_READ_FAILED')
              diagnostics.push({code:'GITHUB_SOURCE_READ_FAILED',retryable:true,status:null,resource:'repos/'+slug,message:'github source read failed'})
            }
          }else{
            extraGaps.push('GITHUB_SOURCE_PORT_UNAVAILABLE')
          }
        }
        if(wantLocal&&localAlias){
          if(ports.local){
            const localInput:LocalGitInput={scope:scopeWithActor,alias:localAlias,previous:prevLocal}
            localRecheckInput=localInput
            try{
              localResult=await callReader(ports.local,localInput)
              sourceReads.push(localResult)
              diagnostics.push(...localResult.diagnostics)
            }catch{
              extraGaps.push('LOCAL_SOURCE_READ_FAILED')
              diagnostics.push({code:'LOCAL_SOURCE_READ_FAILED',retryable:true,status:null,resource:'worktrees/'+localAlias,message:'local source read failed'})
            }
          }else{
            extraGaps.push('LOCAL_SOURCE_PORT_UNAVAILABLE')
          }
        }

        const pickHead=():{headSha:string,treeSha:string}|null=>{
          for(const r of [githubResult,localResult]){
            if(r&&r.headSha&&r.treeSha&&r.headSha.length===r.treeSha.length)return {headSha:r.headSha,treeSha:r.treeSha}
          }
          return null
        }
        const liveHead=pickHead()
        const activeSnap=cs.getActiveSnapshot(scopeKey)
        const fallbackAnchor=activeSnap?.anchor??null
        const headPair=liveHead??(fallbackAnchor?{headSha:fallbackAnchor.headSha,treeSha:fallbackAnchor.treeSha}:null)
        if(!headPair)throw new Refusal(422,'ANCHOR_UNAVAILABLE',{path:'anchor'})
        if(!liveHead&&!extraGaps.includes('SOURCE_HEAD_UNAVAILABLE'))extraGaps.push('SOURCE_HEAD_UNAVAILABLE')
        const taskSpecs=await loadTaskSpecs(subject,scopeWithActor)
        const planDigest=planDigestOfTasks(taskSpecs)
        const taskIndexRows=await loadTaskIndexRows(subject,scopeWithActor,extraGaps)
        const extraOnlyCoverage:Coverage|undefined=extraGaps.length>0
          ?{status:'partial',truncated:false,invisible:[],deleted:[],drafts:[],gaps:extraGaps as Id[]}
          :undefined

        let evidence:Evidence[]=[]
        if(ports.listEvidence){
          try{
            const rawEv=await ports.listEvidence(subject,scopeWithActor)
            for(const e of rawEv??[]){
              const ep=parseEvidence(e)
              if(ep.ok&&ep.value.taskKey.projectId===scope.projectId&&ep.value.taskKey.versionId===scope.versionId)evidence.push(ep.value)
            }
          }catch{evidence=[]}
        }

        const baseSha=fallbackAnchor?fallbackAnchor.baseSha:null
        const anchorParsed=parseAnchor({
          baseSha,headSha:headPair.headSha,treeSha:headPair.treeSha,observedAt:nowIso(),
          bindingRevision,planDigest,revision:expectedRevision,
        })
        if(!anchorParsed.ok)throw invalid('anchor')
        const anchor=anchorParsed.value

        const nativeIssues=taskSpecs.flatMap(t=>{
          const n=t.issue??t.issueNumber
          return typeof n==='number'&&Number.isSafeInteger(n)?[{taskKey:t.taskKey,issue:n,...(slug?{repository:slug}:{})}]:[]
        })

        const freshObsIds=new Set(sourceReads.flatMap(r=>r.observations).map(o=>String(o.stableId)))
        const carriedObservations:Observation[]=[]
        if(!candidateMode&&cs.listObservations){
          const decidedSourceIds=new Set<string>()
          if(cs.listAppliedDecisions)for(const d of cs.listAppliedDecisions(scopeKey))decidedSourceIds.add(String(d.sourceId))
          for(const o of cs.listObservations(scopeKey)){
            const sid=String(o.stableId)
            if(freshObsIds.has(sid)||decidedSourceIds.has(sid))continue
            if(o.scope.projectId!==scope.projectId||o.scope.versionId!==scope.versionId||o.scope.repoId!==scope.repoId)continue
            carriedObservations.push(o)
          }
        }

        // Candidate confirmation mode (D02B opt-in via includeCandidates=true):
        // - derives server-side local workspace candidates (README unfinished items, task docs) from the
        //   approved bound workspacePath alias — never from client-supplied observations;
        // - carries all prior stored observations in this exact scope (including decided ones so users can
        //   review/correct them) deduped against fresh source reads and local candidates by stableId;
        // - projects prior applied PreviewDecisions from Store plus current preview input decisions.
        let candidateInputObs:Observation[]=[]
        let localCandidateObs:Observation[]=[]
        let priorAppliedDecisions:PreviewDecision[]=[]
        if(candidateMode){
          const candAlias=localAlias??(typeof input.rootRef==='string'&&HANDLE.test(input.rootRef)?input.rootRef:(binding?.rootRef?String(binding.rootRef):null))
          const localReadDisabled=input.local===false||(localObj!==null&&localObj.read===false)
          if(candAlias&&!localReadDisabled&&ports.workspacePath&&await aliasApproved(scope.repoId,candAlias)){
            const wsRoot=ports.workspacePath(scope.repoId,candAlias)
            if(typeof wsRoot==='string'&&wsRoot){
              try{
                const inv=inventoryDirectory(wsRoot,{repoId:String(scope.repoId),rootAlias:candAlias,ref:scope.ref})
                for(const c of inv.candidates.slice(0,200))localCandidateObs.push(localCandidateObservation(scope,{...c}, {observedAt:nowIso()}))
              }catch{localCandidateObs=[]}
            }
          }
          const localIds=new Set(localCandidateObs.map(o=>String(o.stableId)))
          const obsMap=new Map<string,Observation>()
          if(cs.listObservations){
            for(const o of cs.listObservations(scopeKey)){
              const sid=String(o.stableId)
              if(freshObsIds.has(sid)||localIds.has(sid))continue
              if(o.scope.projectId!==scope.projectId||o.scope.versionId!==scope.versionId||o.scope.repoId!==scope.repoId)continue
              obsMap.set(sid,o)
            }
          }
          for(const o of localCandidateObs)obsMap.set(String(o.stableId),o)
          candidateInputObs=[...obsMap.values()]
          priorAppliedDecisions=cs.listAppliedDecisions?cs.listAppliedDecisions(scopeKey):[]
        }

        const built=buildContinuityPreview({
          scope:scopeWithActor,anchor,
          observations:candidateMode?candidateInputObs:carriedObservations,
          sourceReads,taskIndex:taskIndexRows,tasks:taskSpecs,evidence,
          handoffs:(await activeHandoffsForScope(scopeWithActor)),
          nativeIssues,
          ...(activeSnap?{previousSnapshot:activeSnap}:{}),
          ...(extraOnlyCoverage?{coverage:extraOnlyCoverage}:{}),
          diagnostics,
          ttlMs:15*60*1000,
        })
        // Ensure explicit missing-port/gap codes also appear on Proposal.gaps (validated below).
        const proposalBase=built.proposal
        const mergedGaps=[...new Set([...proposalBase.gaps.map(String),...extraGaps])] as Proposal['gaps']
        const baseDecisionsRaw=input.decisions??[]
        const allowedTaskKeys=allowedTaskKeyList(taskSpecs,taskIndexRows,scope)
        const normDec=normalizeDecisionInputs(baseDecisionsRaw,{scope:scopeWithActor,actor:subject,allowedTaskKeys,now:nowIso()})
        if(!normDec.ok)throw new Refusal(422,normDec.error.code,{path:normDec.error.path})

        const withGaps=parseProposal({...proposalBase,gaps:mergedGaps})
        if(!withGaps.ok)throw new Refusal(422,'INVALID_PROPOSAL',{path:withGaps.error.path})
        let proposal=withGaps.value
        let stagedDecisions=normDec.decisions
        let stagedItems:ReceiptPreviewItem[]=[]
        let stagedObservations=sourceReads.flatMap(r=>r.observations)
        let stagedPending=built.pendingDecisions
        let candidateBriefs:import('../../../../packages/tally-engineering-business/src/index.ts').UnmatchedCandidate[]|undefined
        let taskOptions:{taskKey:TaskKey,title?:string}[]|undefined

        if(candidateMode){
          const obsAllMap=new Map<string,Observation>()
          for(const o of candidateInputObs)obsAllMap.set(String(o.stableId),o)
          for(const r of sourceReads)for(const o of r.observations)obsAllMap.set(String(o.stableId),o)
          const allObsForPreview=[...obsAllMap.values()]
          const known=new Set<string>([
            ...allObsForPreview.map(o=>String(o.stableId)),
            ...proposal.matches.map(m=>String(m.sourceId)),...proposal.unmatched.map(String),
            ...proposal.conflicts.map(c=>String(c.sourceId)),
          ])
          for(const d of normDec.decisions)if(!known.has(String(d.sourceId)))throw new Refusal(422,'DECISION_SOURCE_UNKNOWN',{path:'decisions'})
          const priorForScope=priorAppliedDecisions.filter(d=>known.has(String(d.sourceId)))
          const titleOfKey=(k:TaskKey):string=>
            taskSpecs.find(t=>t.taskKey.phase===k.phase&&t.taskKey.taskId===k.taskId)?.title
            ??taskIndexRows.find(r=>r.key.phase===k.phase&&r.key.taskId===k.taskId)?.name
            ??String(k.taskId)
          const taskMap=new Map<string,TaskKey>()
          for(const k of allowedTaskKeys){
            if(k.projectId!==scope.projectId||k.versionId!==scope.versionId)continue
            const key=JSON.stringify([k.projectId,k.versionId,k.phase,k.taskId])
            if(!taskMap.has(key))taskMap.set(key,k)
          }
          taskOptions=[...taskMap.values()]
            .sort((a,b)=>String(a.phase+'/'+a.taskId).localeCompare(String(b.phase+'/'+b.taskId)))
            .map(k=>({taskKey:{...k},title:titleOfKey(k)}))
          const proj=projectCandidateConfirmation({
            proposal:withGaps.value,observations:allObsForPreview,briefs:built.candidates,
            decisions:[...priorForScope,...normDec.decisions],priorDecisions:priorForScope,
            scope:scopeWithActor,tasks:taskOptions,
          })
          proposal=proj.proposal
          stagedDecisions=proj.decisions
          stagedItems=proj.items
          stagedObservations=allObsForPreview
          stagedPending=pendingFromConflicts(proposal.conflicts)
          candidateBriefs=built.candidates
        }else if(normDec.decisions.length>0){
          const known=new Set<string>([
            ...proposal.matches.map(m=>String(m.sourceId)),...proposal.unmatched.map(String),
            ...proposal.conflicts.map(c=>String(c.sourceId)),...sourceReads.flatMap(r=>r.observations.map(o=>String(o.stableId))),
            ...carriedObservations.map(o=>String(o.stableId)),
            ...(cs.listAppliedDecisions?cs.listAppliedDecisions(scopeKey).map(d=>String(d.sourceId)):[]),
          ])
          proposal=projectDecisions(proposal,normDec.decisions,known).proposal
        }

        const staged:StagedContinuityPreview={
          kind:'preview',previewId:String(proposal.previewId),scopeKey,owner:String(subject),
          scope:scopeWithActor,anchor:proposal.anchor,proposal,sourceDigest:proposal.sourceDigest,
          expectedRevision, bindingRevision, rootRef:localAlias,
          planDigest,hasPlanSource:Boolean(ports.resolveTasks),
          coverage:built.coverage,mappingFrozen:built.mappingFrozen,
          readyForConfirmation:built.readyForConfirmation,
          snapshotTasks:built.snapshotTasks,
          observations:stagedObservations,evidence,
          decisions:stagedDecisions,pendingDecisions:stagedPending,
          items:stagedItems,claimConflicts:[],allClaimConflicts:[],
          ...(candidateMode?{candidateMode:true,candidateBriefs:candidateBriefs??[],taskOptions:taskOptions??[]}:{}),
          sourceReads,githubRecheckInput,localRecheckInput,
          githubHeadSha:githubResult?.headSha??null,githubSourceDigest:githubResult?.sourceDigest??null,
          localHeadSha:localResult?.headSha??null,localSourceDigest:localResult?.sourceDigest??null,
          createdAt:nowIso(),
        }
        const saved=cs.putPreviewIfAbsent(staged)
        return saved.proposal
      }catch(e){mapDomainError(e)}
    },

    // C12 (#780) read-only directory inventory over C01 resolveImportScope + bounded inventoryDirectory.
    // Requires an approved rootRef alias mapped by trusted Host workspacePath; never accepts paths,
    // never binds, never writes Store, never executes discovered commands and never leaks local paths.
    async inventory(ctx,input){
      try{
        if(!isObj(input))throw invalid('$')
        const repositories=ports.repositories,approvedRoots=ports.approvedRoots,sessions=ports.sessions
        if(!repositories||!approvedRoots||!sessions)throw new Refusal(503,'INVENTORY_CAPABILITY_UNAVAILABLE')
        const resolved=await resolveImportScope(
          {projects:ports.projects,repositories,approvedRoots,sessions,
           ...(ports.workspacePath?{workspacePath:ports.workspacePath}:{})},
          {origin:options.origin??'',...(options.trustedOrigins?{trustedOrigins:options.trustedOrigins}:{})},
          ctx,input,'preview',
        )
        if(!resolved.workspaceRoot)throw new Refusal(422,'ROOT_REF_REQUIRED',{path:'rootRef'})
        let inv
        try{
          inv=inventoryDirectory(resolved.workspaceRoot,{
            repoId:String(resolved.scope.repoId),rootAlias:resolved.workspace.label||String(resolved.rootRef??''),ref:resolved.scope.ref,
          })
        }catch(e){
          throw new Refusal(422,String(e&&typeof e==='object'&&'message' in e?e.message:'')==='WORKSPACE_ROOT_REFUSED'?'WORKSPACE_ROOT_REFUSED':'INVENTORY_ROOT_UNAVAILABLE',{path:'rootRef'})
        }
        const pv=previewInventory({scope:resolved.scope,inventory:inv})
        if(!pv.ok)throw new Refusal(422,pv.error.code,{path:pv.error.path})
        return {...pv.value,bindingState:resolved.bindingState,rootRef:resolved.rootRef,guidance:resolved.guidance}
      }catch(e){mapDomainError(e)}
    },

    async apply(ctx,input){
      try{
        const subject=await subjectOf(ctx,'write')
        if(!isObj(input))throw invalid('$')
        const allowed=['projectId','versionId','repoId','ref','taskKey','scope','bindingRevision','previewId','sourceDigest','expectedRevision','requestId','decisions']
        for(const k of Object.keys(input))if(!allowed.includes(k))throw invalid(k)
        const rawScope=extractScopeInput(input)
        const previewId=typeof input.previewId==='string'&&input.previewId.trim()&&input.previewId.length<=200?input.previewId:(()=>{throw invalid('previewId')})()
        if(typeof input.sourceDigest!=='string'||!HASH64.test(input.sourceDigest))throw invalid('sourceDigest')
        const sourceDigest=input.sourceDigest
        const expectedRevision=nonNegInt(input.expectedRevision,'expectedRevision')
        const requestId=requestIdOf(input.requestId)
        const rawDecisions=input.decisions===undefined?[]:input.decisions
        if(!Array.isArray(rawDecisions))throw invalid('decisions')

        // Authorize project write access and scope membership (read-only ports, outside tx).
        const auth=await authorizeScope(subject,rawScope,'write')
        const {scope,binding}=auth
        const requestKey=scopeKeyRequestOf(subject,rawScope.projectId,rawScope.versionId,requestId)
        const requestDigest=digestOf({
          v:1,kind:'apply',subject:String(subject),scope:{projectId:scope.projectId,versionId:scope.versionId,repoId:scope.repoId,ref:scope.ref},
          previewId,sourceDigest,expectedRevision,decisions:rawDecisions,
        })

        // Fast-path durable receipt replay (after auth, before binding/expiry/source rechecks).
        const priorReceipt=cs.getReceipt(requestKey)
        if(priorReceipt){
          if(priorReceipt.requestDigest!==requestDigest)throw new Refusal(409,'REQUEST_CONFLICT',{path:'requestId'})
          return priorReceipt.snapshot
        }

        // L2: new binding goes through existing project service, then re-preview before apply.
        if(!binding)throw new Refusal(409,'BINDING_REQUIRED',{path:'binding'})
        if(rawScope.bindingRevision!==undefined&&rawScope.bindingRevision!==binding.revision)
          throw new Refusal(409,'BINDING_CHANGED',{path:'bindingRevision'})

        const staged=cs.getPreview(previewId)
        if(!staged)throw new Refusal(404,'PREVIEW_NOT_FOUND',{path:'previewId'})
        if(staged.scope.projectId!==scope.projectId||staged.scope.versionId!==scope.versionId)
          throw new Refusal(422,'SCOPE_MISMATCH',{path:'scope'})
        if(staged.scope.repoId!==scope.repoId)throw new Refusal(422,'REPOSITORY_OUT_OF_SCOPE',{path:'repoId'})
        if(staged.scope.ref!==scope.ref)throw new Refusal(409,'SCOPE_MISMATCH',{path:'ref'})
        if(staged.bindingRevision!==binding.revision||(staged.anchor.bindingRevision!==binding.revision))
          throw new Refusal(409,'BINDING_CHANGED',{path:'bindingRevision'})
        if(staged.rootRef!==null&&binding.rootRef&&staged.rootRef!==String(binding.rootRef))
          throw new Refusal(409,'BINDING_CHANGED',{path:'binding'})
        if(staged.sourceDigest!==sourceDigest||staged.proposal.sourceDigest!==sourceDigest)
          throw new Refusal(409,'SOURCE_DIGEST_MISMATCH',{path:'sourceDigest'})
        if(staged.expectedRevision!==expectedRevision||staged.proposal.expectedRevision!==expectedRevision)
          throw new Refusal(409,'REVISION_CONFLICT',{path:'expectedRevision'})

        const now=nowIso()
        if(Date.parse(now)>=Date.parse(staged.proposal.expiresAt))
          throw new Refusal(409,'PREVIEW_EXPIRED',{path:'previewId'})

        // Recheck live source heads/digests outside any Store transaction.
        let liveCoverageItems:Coverage[]=[staged.coverage]
        let liveFrozen=staged.mappingFrozen
        const verifiedWatermarks:{kind:string,watermark:WatermarkCandidate}[]=[]
        if(staged.kind==='preview'){
          if(staged.githubRecheckInput){
            if(!ports.github)throw new Refusal(503,'SOURCE_UNAVAILABLE',{retryable:true})
            let liveGh:SourceReadResult
            try{liveGh=await callReader(ports.github,staged.githubRecheckInput)}
            catch{throw new Refusal(503,'SOURCE_UNAVAILABLE',{retryable:true})}
            if(!liveGh.headSha)throw new Refusal(503,'SOURCE_UNAVAILABLE',{retryable:true})
            if(staged.githubHeadSha!==null&&liveGh.headSha!==staged.githubHeadSha)
              throw new Refusal(409,'HEAD_MOVED',{path:'sourceDigest'})
            if(liveGh.mappingFrozen)throw new Refusal(409,'MAPPING_FROZEN',{path:'source'})
            if(staged.githubSourceDigest!==null&&liveGh.sourceDigest!==staged.githubSourceDigest)
              throw new Refusal(409,'SOURCE_CHANGED',{path:'sourceDigest'})
            liveCoverageItems.push(liveGh.coverage)
            liveFrozen=liveFrozen||liveGh.mappingFrozen
            const stagedGhComplete=staged.sourceReads.some(r=>r.sourceDigest===staged.githubSourceDigest&&r.canAdvanceWatermark&&r.coverage.status==='complete')
            if(stagedGhComplete&&liveGh.canAdvanceWatermark&&liveGh.watermarkCandidate&&liveGh.coverage.status==='complete'&&!liveGh.mappingFrozen)
              verifiedWatermarks.push({kind:'github',watermark:liveGh.watermarkCandidate})
          }
          if(staged.localRecheckInput){
            if(!ports.local)throw new Refusal(503,'SOURCE_UNAVAILABLE',{retryable:true})
            let liveLocal:SourceReadResult
            try{liveLocal=await callReader(ports.local,staged.localRecheckInput)}
            catch{throw new Refusal(503,'SOURCE_UNAVAILABLE',{retryable:true})}
            if(!liveLocal.headSha)throw new Refusal(503,'SOURCE_UNAVAILABLE',{retryable:true})
            if(staged.localHeadSha!==null&&liveLocal.headSha!==staged.localHeadSha)
              throw new Refusal(409,'HEAD_MOVED',{path:'sourceDigest'})
            if(liveLocal.mappingFrozen)throw new Refusal(409,'MAPPING_FROZEN',{path:'source'})
            if(staged.localSourceDigest!==null&&liveLocal.sourceDigest!==staged.localSourceDigest)
              throw new Refusal(409,'SOURCE_CHANGED',{path:'sourceDigest'})
            liveCoverageItems.push(liveLocal.coverage)
            liveFrozen=liveFrozen||liveLocal.mappingFrozen
            const stagedLocalComplete=staged.sourceReads.some(r=>r.sourceDigest===staged.localSourceDigest&&r.canAdvanceWatermark&&r.coverage.status==='complete')
            if(stagedLocalComplete&&liveLocal.canAdvanceWatermark&&liveLocal.watermarkCandidate&&liveLocal.coverage.status==='complete'&&!liveLocal.mappingFrozen)
              verifiedWatermarks.push({kind:'local',watermark:liveLocal.watermarkCandidate})
          }
        }

        if(liveFrozen)throw new Refusal(409,'MAPPING_FROZEN',{path:'source'})

        // Recheck plan drift when authoritative task specs are wired.
        const liveTaskSpecs=await loadTaskSpecs(subject,scope)
        const hasLivePlanSource=Boolean(ports.resolveTasks)
        if(staged.hasPlanSource&&hasLivePlanSource&&planDigestOfTasks(liveTaskSpecs)!==staged.planDigest)
          throw new Refusal(409,'PLAN_DRIFT',{path:'planDigest'})

        // Live allowed decision targets from authoritative server sources.
        const liveTaskIndexRows=await loadTaskIndexRows(subject,scope,[])
        const allowedTaskKeys=allowedTaskKeyList(
          ports.resolveTasks?liveTaskSpecs:[],
          liveTaskIndexRows,scope,staged,
        )
        const scopeWithActor:Scope={...staged.scope,actor:subject}
        const normD=normalizeDecisionInputs(rawDecisions,{scope:scopeWithActor,actor:subject,allowedTaskKeys,now})
        if(!normD.ok)throw new Refusal(422,normD.error.code,{path:normD.error.path})

        const mergedBySource=new Map<string,PreviewDecision>()
        for(const d of staged.decisions)mergedBySource.set(String(d.sourceId),d)
        for(const d of normD.decisions)mergedBySource.set(String(d.sourceId),d)
        const merged=[...mergedBySource.values()]

        const knownSources=new Set<string>([
          ...staged.proposal.matches.map(m=>String(m.sourceId)),
          ...staged.proposal.unmatched.map(String),
          ...staged.proposal.conflicts.map(c=>String(c.sourceId)),
          ...staged.items.map(i=>String(i.sourceId)),
          ...staged.observations.map(o=>String(o.stableId)),
          ...staged.decisions.map(d=>String(d.sourceId)),
          ...(cs.listAppliedDecisions?cs.listAppliedDecisions(staged.scopeKey).map(d=>String(d.sourceId)):[]),
        ])
        // Decisions on sources that had prior human decisions (from earlier previews of same material) are
        // also restricted to staged known sources.
        let projected:{proposal:Proposal,conflictsRemaining:Proposal['conflicts']}
        const candidateDecisionProjection=staged.candidateMode===true||(staged.kind==='receipt'&&merged.length>0)
        if(candidateDecisionProjection){
          for(const d of normD.decisions)if(!knownSources.has(String(d.sourceId)))throw new Refusal(422,'DECISION_SOURCE_UNKNOWN',{path:'decisions'})
          const proj=projectCandidateConfirmation({
            proposal:staged.proposal,observations:staged.observations,briefs:staged.candidateBriefs??[],
            decisions:merged,priorDecisions:staged.decisions,scope:scopeWithActor,tasks:staged.taskOptions??[],
          })
          projected={proposal:proj.proposal,conflictsRemaining:proj.proposal.conflicts}
        }else{
          projected=projectDecisions(staged.proposal,merged,knownSources)
        }
        if(projected.conflictsRemaining.length>0)
          throw new Refusal(409,'CONFLICT_UNRESOLVED',{path:'decisions'})

        const coverage=combineCoverage(liveCoverageItems)
        const finalAnchor:Anchor={...projected.proposal.anchor,revision:expectedRevision+1}
        const finalTasks=snapshotTasksWithMatches(staged.snapshotTasks,projected.proposal)
        const activeHandoffs=await activeHandoffsForScope(scopeWithActor)
        const pendingDecisions=pendingFromConflicts(projected.proposal.conflicts)
        const suggestions:NextSuggestion[]=projected.proposal.next

        const faults=options.faults
        const committed=cs.applyCommit({
          scopeKey:staged.scopeKey,scope:scopeWithActor,bindingRevision:binding.revision,
          requestKey,requestDigest,actor:String(subject),requestId,expectedRevision,nowIso:now,
          anchor:finalAnchor,coverage,tasks:finalTasks,activeHandoffs,leaseRefs:liveLeaseRefs(now),
          pendingDecisions,suggestions,
          observations:staged.kind==='preview'?staged.observations:[],
          evidence:staged.evidence,decisions:merged,
          watermarks:staged.kind==='preview'?verifiedWatermarks:[],
          ...(faults?.beforeCommit?{beforeCommit:()=>{faults.beforeCommit?.('apply')}}:{}),
        })
        if(!committed.replayed)faults?.afterCommit?.('apply')
        return committed.snapshot
      }catch(e){mapDomainError(e)}
    },

    async state(ctx,query){
      try{
        const subject=await subjectOf(ctx,'read')
        if(!isObj(query))throw invalid('$')
        for(const k of Object.keys(query))if(!['projectId','versionId','repoId','ref','bindingRevision'].includes(k))throw invalid(k)
        if(typeof query.projectId!=='string'||typeof query.versionId!=='string')throw invalid('projectId')
        if(query.repoId!==undefined&&typeof query.repoId!=='string')throw invalid('repoId')
        if(query.ref!==undefined&&typeof query.ref!=='string')throw invalid('ref')
        if(query.bindingRevision!==undefined){
          const br=typeof query.bindingRevision==='string'&&/^\d+$/.test(query.bindingRevision)?Number(query.bindingRevision):NaN
          if(!Number.isSafeInteger(br)||br<0)throw invalid('bindingRevision')
        }
        const {project,versions}=await loadProject(query.projectId,subject,false)
        if(!versions.some(v=>v.versionId===query.versionId))throw new Refusal(422,'VERSION_UNKNOWN',{path:'versionId'})
        const binding=project.binding??null
        const repoId=(query.repoId as string|undefined)??(binding?.repoId?String(binding.repoId):'')
        const ref=(query.ref as string|undefined)||'main'
        const mkUninit=(rid:Id,refVal:string,bRev:number):ContinuityUninitializedState=>({
          schemaVersion:1,kind:'UNINITIALIZED',initialized:false,
          projectId:query.projectId as Id,versionId:query.versionId as Id,repoId:rid,ref:refVal,
          bindingRevision:bRev,revision:0,offline:false,incomplete:true,reason:'CONTINUITY_UNINITIALIZED',
          coverage:{status:'partial',truncated:false,invisible:[],deleted:[],drafts:[],gaps:['CONTINUITY_UNINITIALIZED' as Id]},
          gaps:['CONTINUITY_UNINITIALIZED'],capabilityGaps:capabilityGaps(),
        })
        if(!repoId){
          const refP=parseScope({projectId:query.projectId,versionId:query.versionId,repoId:'unbound',ref})
          if(!refP.ok)throw invalid('ref')
          return mkUninit('unbound' as Id,refP.value.ref,binding?.revision??0)
        }
        const scopeP=parseScope({projectId:query.projectId,versionId:query.versionId,repoId,ref,actor:subject})
        if(!scopeP.ok)throw invalid(scopeP.error.path==='$'?'scope':scopeP.error.path)
        const scopeKey=scopeKeyOf(scopeP.value)
        const active=cs.getActiveSnapshot(scopeKey)
        if(active)return active
        const bRev=binding&&binding.repoId===scopeP.value.repoId?(binding.revision??0):0
        return mkUninit(scopeP.value.repoId,scopeP.value.ref,bRev)
      }catch(e){mapDomainError(e)}
    },

    async getPreview(ctx,query){
      try{
        const subject=await subjectOf(ctx,'read')
        if(!isObj(query))throw invalid('$')
        for(const k of Object.keys(query))if(!['projectId','versionId','repoId','ref','previewId'].includes(k))throw invalid(k)
        if(typeof query.projectId!=='string'||!query.projectId.trim())throw invalid('projectId')
        if(typeof query.versionId!=='string'||!query.versionId.trim())throw invalid('versionId')
        if(typeof query.previewId!=='string'||!query.previewId.trim()||query.previewId.length>200)throw invalid('previewId')
        if(query.repoId!==undefined&&typeof query.repoId!=='string')throw invalid('repoId')
        if(query.ref!==undefined&&typeof query.ref!=='string')throw invalid('ref')
        const {versions}=await loadProject(query.projectId,subject,false)
        if(!versions.some(v=>v.versionId===query.versionId))throw new Refusal(422,'VERSION_UNKNOWN',{path:'versionId'})
        const staged=cs.getPreview(query.previewId)
        if(!staged)throw new Refusal(404,'PREVIEW_NOT_FOUND',{path:'previewId'})
        if(staged.scope.projectId!==query.projectId||staged.scope.versionId!==query.versionId)
          throw new Refusal(422,'SCOPE_MISMATCH',{path:'scope'})
        if(query.repoId!==undefined&&staged.scope.repoId!==query.repoId)
          throw new Refusal(422,'SCOPE_MISMATCH',{path:'repoId'})
        if(query.ref!==undefined&&staged.scope.ref!==query.ref)
          throw new Refusal(422,'SCOPE_MISMATCH',{path:'ref'})
        const proposal=staged.proposal
        const unmatchedSet=new Set(proposal.unmatched.map(String))
        const candidates=staged.candidateBriefs
          ?staged.candidateBriefs.filter(b=>unmatchedSet.has(b.sourceId))
          :materialBriefsFromProposal(proposal)
        const decisionHistory=cs.listAppliedDecisions?cs.listAppliedDecisions(staged.scopeKey):[]
        return {
          schemaVersion:1,kind:'CONTINUITY_PREVIEW_DETAIL',
          proposal,items:staged.items,decisions:staged.decisions,decisionHistory,
          candidates,tasks:staged.taskOptions??[],
          pendingDecisions:staged.pendingDecisions,coverage:staged.coverage,
          mappingFrozen:staged.mappingFrozen,readyForConfirmation:staged.readyForConfirmation,
        }
      }catch(e){mapDomainError(e)}
    },

    async handoff(ctx,input){
      try{return await createContinuityHandoffPackage(handoffPorts(),ctx,input,hostOpts())}
      catch(e){mapDomainError(e)}
    },

    async getHandoff(ctx,query){
      try{return await getContinuityHandoffPackage(handoffPorts(),ctx,query,hostOpts())}
      catch(e){mapDomainError(e)}
    },

    async receipt(ctx,input){
      try{
        const result=await previewContinuityReceipt(receiptPorts(),ctx,input,hostOpts())
        // Stage the C05 preview into C06 preview table so apply() can confirm it transactionally.
        // C05 already completed all remote reads outside transactions and never advanced watermarks.
        const scope=result.proposal.scope
        const scopeKey=toScopeKeyParts(scope)
        const project=await ports.projects.find(scope.projectId)
        const binding=project?.binding??null
        const specs=ports.resolveTasks?await loadTaskSpecs(String(scope.actor??'') as Id,scope):[]
        const planDigest=specs.length?planDigestOfTasks(specs):result.proposal.anchor.planDigest
        const staged:StagedContinuityPreview={
          kind:'receipt',previewId:String(result.proposal.previewId),scopeKey,owner:String(scope.actor??''),
          scope,anchor:result.proposal.anchor,proposal:result.proposal,
          sourceDigest:result.proposal.sourceDigest,expectedRevision:result.proposal.expectedRevision,
          bindingRevision:result.proposal.anchor.bindingRevision,rootRef:binding?.rootRef?String(binding.rootRef):null,
          planDigest,hasPlanSource:Boolean(ports.resolveTasks),
          coverage:result.coverage,mappingFrozen:result.mappingFrozen,readyForConfirmation:result.readyForConfirmation,
          snapshotTasks:result.snapshotTasks,observations:[],evidence:[],
          decisions:result.decisions,pendingDecisions:result.pendingDecisions,
          items:result.items,claimConflicts:result.claimConflicts,allClaimConflicts:result.allClaimConflicts??result.claimConflicts,
          sourceReads:[],githubRecheckInput:null,localRecheckInput:null,
          githubHeadSha:null,githubSourceDigest:null,localHeadSha:null,localSourceDigest:null,
          createdAt:nowIso(),
        }
        cs.putPreviewIfAbsent(staged)
        return result
      }catch(e){mapDomainError(e)}
    },

    async receiptClues(ctx,query){
      try{return await listContinuityReceiptClues(receiptPorts(),ctx,query,hostOpts())}
      catch(e){mapDomainError(e)}
    },

    async restore(ctx,input){
      try{
        const subject=await subjectOf(ctx,'write')
        if(!isObj(input))throw invalid('$')
        const allowed=['projectId','versionId','repoId','ref','taskKey','scope','bindingRevision','targetRevision','expectedRevision','requestId']
        for(const k of Object.keys(input))if(!allowed.includes(k))throw invalid(k)
        const rawScope=extractScopeInput(input)
        const targetRevision=nonNegInt(input.targetRevision,'targetRevision')
        if(targetRevision<1)throw invalid('targetRevision')
        const expectedRevision=nonNegInt(input.expectedRevision,'expectedRevision')
        const requestId=requestIdOf(input.requestId)
        const auth=await authorizeScope(subject,rawScope,'write')
        const {scope,binding}=auth
        if(!binding)throw new Refusal(409,'BINDING_REQUIRED',{path:'binding'})
        const requestKey=scopeKeyRequestOf(subject,rawScope.projectId,rawScope.versionId,requestId)
        const requestDigest=digestOf({
          v:1,kind:'restore',subject:String(subject),scope:{projectId:scope.projectId,versionId:scope.versionId,repoId:scope.repoId,ref:scope.ref},
          targetRevision,expectedRevision,requestId,
        })
        const prior=cs.getReceipt(requestKey)
        if(prior){
          if(prior.requestDigest!==requestDigest)throw new Refusal(409,'REQUEST_CONFLICT',{path:'requestId'})
          return prior.snapshot
        }
        const now=nowIso()
        const faults=options.faults
        const committed=cs.restoreCommit({
          scopeKey:scopeKeyOf(scope),scope,bindingRevision:binding.revision,
          requestKey,requestDigest,actor:String(subject),requestId,expectedRevision,targetRevision,nowIso:now,
          leaseRefs:liveLeaseRefs(now),
          ...(faults?.beforeCommit?{beforeCommit:()=>{faults.beforeCommit?.('restore')}}:{}),
        })
        if(!committed.replayed)faults?.afterCommit?.('restore')
        return committed.snapshot
      }catch(e){mapDomainError(e)}
    },

    async getApplyReceipt(ctx,query){
      try{
        const subject=await subjectOf(ctx,'read')
        if(!isObj(query))throw invalid('$')
        for(const k of Object.keys(query))if(!['projectId','versionId','requestId'].includes(k))throw invalid(k)
        if(typeof query.projectId!=='string'||typeof query.versionId!=='string'||typeof query.requestId!=='string')throw invalid('$')
        await loadProject(query.projectId,subject,false)
        const requestKey=scopeKeyRequestOf(subject,query.projectId,query.versionId,query.requestId)
        const receipt=cs.getReceipt(requestKey)
        if(!receipt||receipt.actor!==String(subject)||receipt.requestId!==query.requestId)
          throw new Refusal(404,'RECEIPT_NOT_FOUND')
        return {
          schemaVersion:1,kind:'APPLY_RECEIPT',requestId:receipt.requestId,requestDigest:receipt.requestDigest,
          snapshotRevision:receipt.snapshotRevision,createdAt:receipt.createdAt,snapshot:receipt.snapshot,
        }
      }catch(e){mapDomainError(e)}
    },
  }
}

function allowedTaskKeyList(
  specs:readonly ContinuityTaskSpec[],
  rows:readonly TaskIndexTaskEntry[],
  scope:Scope,
  staged?:StagedContinuityPreview,
):TaskKey[]{
  const map=new Map<string,TaskKey>()
  const add=(k:TaskKey|undefined)=>{
    if(!k||k.projectId!==scope.projectId||k.versionId!==scope.versionId)return
    const key=JSON.stringify([k.projectId,k.versionId,k.phase,k.taskId])
    if(!map.has(key))map.set(key,{...k})
  }
  for(const s of specs)add(s.taskKey)
  for(const r of rows)add(r.key)
  if(scope.taskKey)add(scope.taskKey)
  // When neither live planner specs nor live taskIndex rows are available, fall back to the staged
  // server-validated target set (never to client-supplied keys).
  if(map.size===0&&staged){
    for(const d of staged.decisions)for(const k of d.taskKeys)add(k)
    for(const m of staged.proposal.matches)add(m.taskKey)
    for(const c of staged.proposal.conflicts)for(const k of c.candidates)add(k)
  }
  return [...map.values()]
}

export type {StagedContinuityPreview}
