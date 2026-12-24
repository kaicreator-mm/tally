import {parse,exact,object,id,ids,instant,revision,choose,requireValue} from './values.ts'
import type {Id,Result} from './values.ts'
export type {Id,Problem,Result} from './values.ts'
type GitIdentity={repoId:Id,ref:Id,commit:string,tree:string}
export type Scope={kind:'GLOBAL'}|{kind:'VISIBLE_SET'}|
  {kind:'PROJECT',projectId:Id,versionId:Id|null}|
  {kind:'OBJECT',projectId:Id,versionId:Id|null,objectKind:Id,id:Id,git?:GitIdentity}
// Scope is a tagged union of mutually exclusive fields. Nothing missing here may be filled in by name.
function scope(x:unknown):Scope{
  const kind=choose(object(x,'scope').kind,['GLOBAL','VISIBLE_SET','PROJECT','OBJECT'],'scope.kind')
  if(kind==='GLOBAL'||kind==='VISIBLE_SET'){exact(x,'kind','scope');return {kind}}
  const o=object(x,'scope')
  const projectId=id(o.projectId,'projectId')
  const versionId=o.versionId===null?null:id(o.versionId,'versionId')
  if(kind==='PROJECT'){
    exact(o,'kind projectId versionId','scope')
    return {kind,projectId,versionId}
  }
  const withGit=Object.hasOwn(o,'git')
  exact(o,'kind projectId versionId objectKind id'+(withGit?' git':''),'scope')
  const objectKind=id(o.objectKind,'objectKind')
  if(['TASK','DAG'].includes(objectKind))requireValue(versionId,'versionId')
  const base={kind,projectId,versionId,objectKind,id:id(o.id,'id')} as const
  if(objectKind==='VERSION')requireValue(base.id===versionId,'versionId')
  if(!withGit)return base
  const g=exact(o.git,'repoId ref commit tree','git')
  const commit=id(g.commit,'git.commit'),tree=id(g.tree,'git.tree')
  for(const hash of [commit,tree])requireValue(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(hash),'git')
  requireValue(commit.length===tree.length,'git')
  return {...base,git:{repoId:id(g.repoId,'git.repoId'),ref:id(g.ref,'git.ref'),commit,tree}}
}
export const parseScope=(x:unknown)=>parse(()=>scope(x))

// The request path a command was sent to. The scope must name exactly the same target.
export type Route=string|null|{projectId?:string|null,versionId?:string|null,objectKind?:string|null,id?:string|null}
type RouteParts={projectId:string|null,versionId:string|null|undefined,objectKind:string|null,id:string|null}
function routeParts(x:Route):RouteParts{
  const r:Record<string,unknown>=typeof x==='string'||x===null?{projectId:x}:object(x,'route')
  for(const key of Object.keys(r))requireValue(['projectId','versionId','objectKind','id'].includes(key),'route')
  const part=(v:unknown)=>v===null||v===undefined?null:id(v,'route')
  return {projectId:part(r.projectId),objectKind:part(r.objectKind),id:part(r.id),
    versionId:r.versionId===undefined?undefined:part(r.versionId)}
}
function binds(target:Scope,r:RouteParts){
  if(r.versionId!==undefined&&(!('versionId' in target)||target.versionId!==r.versionId))return false
  if(target.kind==='GLOBAL')return r.projectId===null&&r.objectKind===null&&r.id===null
  if(target.kind==='VISIBLE_SET')return false
  if(target.projectId!==r.projectId)return false
  if(target.kind==='PROJECT')return r.objectKind===null&&r.id===null
  return r.objectKind===target.objectKind&&r.id===target.id
}

// Every action has one fixed set of allowed scopes. A caller may supply further rules,
// but cannot loosen these: a set is never a write target and a project write is never a global one.
export type ActionRule={scopes:readonly Scope['kind'][],version:'forbidden'|'required'|'any',
  objects?:readonly string[],payload?:(x:unknown)=>Record<string,unknown>}
export type Actions=Readonly<Record<string,ActionRule>>
const objectKind=(...kinds:string[]):ActionRule=>({scopes:['OBJECT'],version:'required',objects:kinds})
export const ACTIONS={
  createProject:{scopes:['GLOBAL'],version:'any',payload:p=>({name:id(exact(p,'name','payload').name,'name')})},
  createVersion:{scopes:['PROJECT'],version:'forbidden',
    payload:p=>({canonicalVersion:id(exact(p,'canonicalVersion','payload').canonicalVersion,'canonicalVersion').trim()})},
  bindProject:{scopes:['PROJECT'],version:'forbidden'},
  createRequirement:{scopes:['PROJECT'],version:'any'},
  bindPolicy:{scopes:['PROJECT'],version:'forbidden'},
  createDesign:{scopes:['PROJECT'],version:'any'},
  reviseDesign:objectKind('DESIGN'),requestReview:objectKind('DESIGN'),approveDesign:objectKind('DESIGN'),freezeDesign:objectKind('DESIGN'),
  draftGraph:objectKind('VERSION'),freezeGraph:objectKind('VERSION'),publishTask:objectKind('VERSION'),addDependency:objectKind('VERSION'),
  recordDecision:objectKind('REQUIREMENT','DESIGN'),
  claim:objectKind('TASK'),start:objectKind('TASK'),reorder:objectKind('TASK'),
  pause:objectKind('TASK','RUN'),resume:objectKind('TASK','RUN'),retry:objectKind('TASK','RUN'),
  openConversation:objectKind('CONVERSATION'),appendMessage:objectKind('CONVERSATION'),complete:objectKind('CONVERSATION'),
  recheck:objectKind('CANDIDATE'),planTests:objectKind('CANDIDATE'),registerCase:objectKind('CANDIDATE'),
  reportDefect:objectKind('CANDIDATE'),requestAcceptance:objectKind('CANDIDATE'),draftMaintenance:objectKind('CANDIDATE'),
  pushBranch:objectKind('CANDIDATE'),openDraftPR:objectKind('CANDIDATE'),
  freezeMaintenance:objectKind('MAINTENANCE'),publishMaintenanceIssue:objectKind('MAINTENANCE'),publishReviewed:objectKind('MAINTENANCE'),
  prepareDelivery:objectKind('DELIVERY'),approveDelivery:objectKind('DELIVERY'),publishDelivery:objectKind('DELIVERY'),
  saveProfile:{scopes:['GLOBAL'],version:'any'},checkProfile:{scopes:['GLOBAL'],version:'any'},recordGovernanceDecision:{scopes:['GLOBAL'],version:'any'},
  rotatePassword:{scopes:['GLOBAL'],version:'any'},savePreferences:{scopes:['GLOBAL'],version:'any'},beginDeviceAuth:{scopes:['GLOBAL'],version:'any'},
} as const satisfies Actions
const DEFAULT_ACTIONS:Actions=ACTIONS

function within(target:Scope,rule:ActionRule):boolean{
  if(!rule.scopes.includes(target.kind))return false
  const versionId='versionId' in target?target.versionId:null
  if(rule.version==='forbidden'&&versionId!==null)return false
  if(rule.version==='required'&&versionId===null)return false
  if(rule.objects&&!(target.kind==='OBJECT'&&rule.objects.includes(target.objectKind)))return false
  return true
}
// A caller's table may add actions or tighten a built-in one; it can never widen a built-in scope.
export function permits(target:Scope,action:Id,actions:Actions=DEFAULT_ACTIONS):boolean{
  if(!Object.hasOwn(actions,action)||!within(target,actions[action]!))return false
  return !Object.hasOwn(DEFAULT_ACTIONS,action)||within(target,DEFAULT_ACTIONS[action]!)
}
function allowedActions(x:unknown,target:Scope,path:string,actions:Actions){
  const list=ids(x,path)
  for(const action of list)requireValue(permits(target,action,actions),path)
  return list
}

// A client never states a verdict or an authority fact, at any depth of the payload.
const VERDICTS=['verifier','proof','authorized','passed']
function refuseVerdicts(value:unknown,path:string,seen={count:0}):void{
  requireValue(++seen.count<=10000,path)
  if(Array.isArray(value)){for(const item of value)refuseVerdicts(item,path,seen)}
  else if(value!==null&&typeof value==='object')
    for(const [key,nested] of Object.entries(value)){
      requireValue(!VERDICTS.includes(key),path+'.'+key)
      refuseVerdicts(nested,path+'.'+key,seen)
    }
}

export type Command={schemaVersion:1,commandId:Id,scope:Scope,expectedRevision:number,action:Id,payload:Record<string,unknown>}
export function parseCommand(x:unknown,route:Route,actions:Actions=DEFAULT_ACTIONS):Result<Command>{
  return parse(()=>{
    const o=exact(x,'schemaVersion commandId scope expectedRevision action payload')
    requireValue(o.schemaVersion===1,'schemaVersion')
    const target=scope(o.scope)
    const action=id(o.action,'action')
    requireValue(Object.hasOwn(actions,action),'action')
    requireValue(permits(target,action,actions),'scope')
    requireValue(binds(target,routeParts(route)),'scope')
    const payload=object(o.payload,'payload')
    refuseVerdicts(payload,'payload')
    const rule=actions[action]!
    const required=Object.hasOwn(DEFAULT_ACTIONS,action)?DEFAULT_ACTIONS[action]?.payload:undefined
    const normalized=required?required(payload):payload
    const result=rule.payload&&rule.payload!==required?rule.payload(normalized):normalized
    refuseVerdicts(result,'payload')
    return {schemaVersion:1,commandId:id(o.commandId,'commandId'),scope:target,
      expectedRevision:revision(o.expectedRevision,'expectedRevision'),action,
      payload:required&&rule.payload!==required?required(result):result}
  })
}

export const RECEIPT_STATES=['ACCEPTED','RUNNING','WAITING','SUCCEEDED','FAILED','UNKNOWN','QUARANTINED'] as const
export type ReceiptState=typeof RECEIPT_STATES[number]
export type Receipt={schemaVersion:1,operationId:Id,action:Id,scope:Scope,state:ReceiptState,revision:number,
  evidenceRefs:Id[],nextAllowedActions:Id[]}
// A 202 acknowledgement is a pending state, never a success. Completion is the trusted result alone.
export function receiptOutcome(state:ReceiptState){
  if(state==='SUCCEEDED')return 'succeeded'
  if(state==='FAILED')return 'failed'
  if(state==='UNKNOWN')return 'unknown'
  if(state==='QUARANTINED')return 'quarantined'
  return 'pending'
}
export function parseReceipt(x:unknown,actions:Actions=DEFAULT_ACTIONS):Result<Receipt>{
  return parse(()=>{
    const o=exact(x,'schemaVersion operationId action scope state revision evidenceRefs nextAllowedActions')
    requireValue(o.schemaVersion===1,'schemaVersion')
    const target=scope(o.scope),action=id(o.action,'action')
    requireValue(target.kind!=='VISIBLE_SET','scope')
    requireValue(permits(target,action,actions),'action')
    const state=choose(o.state,RECEIPT_STATES,'state')
    const evidenceRefs=ids(o.evidenceRefs,'evidenceRefs')
    if(state==='SUCCEEDED')requireValue(evidenceRefs.length>0,'evidenceRefs')
    return {schemaVersion:1,operationId:id(o.operationId,'operationId'),action,scope:target,state,
      revision:revision(o.revision,'revision'),evidenceRefs,nextAllowedActions:allowedActions(o.nextAllowedActions,target,'nextAllowedActions',actions)}
  })
}

// A page bound to the current subject and query snapshot. A partial page names its gaps
// and carries no field from which a hidden object's name or count could be read.
export type Read<T>={data:T[],scope:Scope,revision:number,observedAt:string,
  completeness:{status:'complete'}|{status:'partial',gaps:Id[]},allowedActions:Id[],nextCursor?:Id}
export function parseRead<T>(x:unknown,item:(v:unknown,path:string)=>T=(v,path)=>object(v,path) as T,
  actions:Actions=DEFAULT_ACTIONS):Result<Read<T>>{
  return parse(()=>{
    const o=object(x,'$'),withCursor=Object.hasOwn(o,'nextCursor')
    exact(o,'data scope revision observedAt completeness allowedActions'+(withCursor?' nextCursor':''))
    requireValue(Array.isArray(o.data),'data')
    const target=scope(o.scope)
    const c=object(o.completeness,'completeness'),status=choose(c.status,['complete','partial'],'completeness.status')
    const completeness:Read<T>['completeness']=status==='complete'
      ?(exact(c,'status','completeness'),{status})
      :(exact(c,'status gaps','completeness'),{status,gaps:ids(c.gaps,'completeness.gaps')})
    if(completeness.status==='partial')requireValue(completeness.gaps.length>0,'completeness.gaps')
    const page:Read<T>={data:o.data.map((v:unknown,i:number)=>item(v,'data['+i+']')),scope:target,revision:revision(o.revision,'revision'),
      observedAt:instant(o.observedAt,'observedAt'),completeness,allowedActions:allowedActions(o.allowedActions,target,'allowedActions',actions)}
    if(withCursor)page.nextCursor=id(o.nextCursor,'nextCursor')
    return page
  })
}

// Evidence is grouped by exactly these seven facts; short or mixed object IDs are refused.
export type EvidenceKey={schemaVersion:1,subject:Id,commit:string,tree:string,contractRevision:Id,obligation:Id,target:Id,environment:Id,run:Id}
export function parseEvidenceKey(x:unknown):Result<EvidenceKey>{
  return parse(()=>{
    const o=exact(x,'schemaVersion subject commit tree contractRevision obligation target environment run')
    requireValue(o.schemaVersion===1,'schemaVersion')
    const commit=id(o.commit,'commit'),tree=id(o.tree,'tree')
    for(const hash of [commit,tree])requireValue(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(hash),'commit')
    requireValue(commit.length===tree.length,'tree')
    return {schemaVersion:1,subject:id(o.subject,'subject'),commit,tree,contractRevision:id(o.contractRevision,'contractRevision'),
      obligation:id(o.obligation,'obligation'),target:id(o.target,'target'),environment:id(o.environment,'environment'),run:id(o.run,'run')}
  })
}

export const PHASES=['requirements','architecture','implementation','testing','operations'] as const
export type Phase=typeof PHASES[number]
export type TaskKey={projectId:Id,versionId:Id,phase:Phase,taskId:Id}
export const parsePhase=(x:unknown)=>parse(()=>choose(x,PHASES,'phase'))
// An intent becomes an executable Task only after it is bound to a version.
export const parseTaskKey=(x:unknown)=>parse(()=>{
  const o=exact(x,'projectId versionId phase taskId')
  return {projectId:id(o.projectId,'projectId'),versionId:id(o.versionId,'versionId'),phase:choose(o.phase,PHASES,'phase'),taskId:id(o.taskId,'taskId')}
})

// The client and the project keep only an opaque credential reference, never the credential itself.
const SECRET=/(?:gh[pousr]_[A-Za-z0-9]{10,}|github_pat_|sk-[A-Za-z0-9]{8,}|xox[baprs]-|-----BEGIN|Bearer\s)/i
export const INPUT_LIMITS=[4096,8192,16384,32768] as const
export type Profile={schemaVersion:1,profileId:Id,revision:number,source:'OFF'|'CODEX_CLI'|'LOCAL_COMPAT',model:string,
  parameters:Record<string,string|number|boolean>,inputLimit:number,timeoutSec:number,credentialRef?:Id,enabled:boolean,
  endpoint?:{host:'127.0.0.1',port:number,path:'/v1'}}
export function parseProfile(x:unknown):Result<Profile>{
  return parse(()=>{
    const o=object(x,'$'),withCredential=Object.hasOwn(o,'credentialRef'),withEndpoint=Object.hasOwn(o,'endpoint')
    exact(o,'schemaVersion profileId revision source model parameters inputLimit timeoutSec enabled'
      +(withCredential?' credentialRef':'')+(withEndpoint?' endpoint':''))
    requireValue(o.schemaVersion===1,'schemaVersion')
    const source=choose(o.source,['OFF','CODEX_CLI','LOCAL_COMPAT'],'source')
    requireValue((source==='LOCAL_COMPAT')===withEndpoint,'endpoint')
    const credentialRef=withCredential?id(o.credentialRef,'credentialRef'):undefined
    requireValue(credentialRef===undefined||(credentialRef.length<=128&&!SECRET.test(credentialRef)),'credentialRef')
    const parameters=object(o.parameters,'parameters'),entries=Object.entries(parameters)
    requireValue(entries.length<=16,'parameters')
    const flat:Record<string,string|number|boolean>={}
    for(const [key,value] of entries){
      requireValue(/^[\w.-]{1,32}$/.test(key)&&!key.split('.').some(k=>['__proto__','constructor','prototype'].includes(k))&&
        !/(?:apikey|accesskey|password|passwd|secret|token|authorization|privatekey|credential)$/i.test(key.replace(/[._-]/g,'')),'parameters.'+key)
      requireValue(typeof value==='number'&&Number.isFinite(value)||typeof value==='boolean'
        ||(typeof value==='string'&&value.length<=256&&!SECRET.test(value)),'parameters.'+key)
      flat[key]=value
    }
    const inputLimit=o.inputLimit
    requireValue(typeof inputLimit==='number'&&(INPUT_LIMITS as readonly number[]).includes(inputLimit),'inputLimit')
    const profile:Profile={schemaVersion:1,profileId:id(o.profileId,'profileId'),revision:revision(o.revision,'revision'),source,
      model:id(o.model,'model'),parameters:flat,inputLimit:inputLimit as typeof INPUT_LIMITS[number],timeoutSec:o.timeoutSec as number,
      enabled:o.enabled as boolean}
    requireValue(/^[A-Za-z0-9][\w./-]{0,47}$/.test(profile.model),'model')
    requireValue(typeof o.timeoutSec==='number'&&Number.isInteger(o.timeoutSec)&&o.timeoutSec>=10&&o.timeoutSec<=600,'timeoutSec')
    requireValue(typeof o.enabled==='boolean','enabled')
    if(credentialRef!==undefined)profile.credentialRef=credentialRef
    if(withEndpoint){
      const e=exact(o.endpoint,'host port path','endpoint')
      requireValue(e.host==='127.0.0.1'&&e.path==='/v1','endpoint')
      requireValue(typeof e.port==='number'&&Number.isInteger(e.port)&&e.port>=1&&e.port<=65535,'endpoint.port')
      profile.endpoint={host:'127.0.0.1',port:e.port,path:'/v1'}
    }
    return profile
  })
}

// R8.1 C01 continuity v1 contract types. A02 locks the root runtime surface to the existing 14 keys
// (see tests/v220/nodes/A02/package.test.mjs), so root re-exports types only; parsers and shared samples
// are exported at runtime from ./continuity/index.ts (and relative continuity modules).
export type {
  Scope as ContinuityScope,Receipt as ContinuityReceipt,Anchor,ImportSource,ImportSourceKind,Coverage,Observation,
  MatchBasis,Proposal,ProposalMatch,ProposalConflict,NextSuggestion,Evidence,EvidenceKind,EvidenceResult,Handoff,
  ReceiptCheck,Snapshot,SnapshotTask,PendingDecision,WorkProgress,ReconciliationStatus,Ref,RefKind,
} from './continuity/index.ts'
