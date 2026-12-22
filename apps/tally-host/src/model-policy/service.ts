// Project model policies: how a request for a project resolves to a profile revision, how a project
// admin binds INHERIT, OFF or a PIN, and what the project's policy page says. Every resolution reads
// the facts as they are now: a grant withdrawn or a revision saved a moment ago counts, and nothing
// is carried over from an earlier call.
import type {Id,Receipt} from '../../../../packages/tally-contracts/src/index.ts'
import {canonicalJson,sha256Hex} from '../../../../packages/tally-contracts/src/teams/index.ts'
import type {Clock,Context,Ids,Log,Reply} from '../ports/index.ts'
import {Refusal,need,opaqueId,read,shape} from '../ports/index.ts'
import type {SessionService} from '../session/index.ts'
import {accepted,digestOf,parseWrite} from '../projects/commands.ts'
import type {Store} from '../storage/store.ts'
import type {Binding,CredentialRefs,ProbeKind,ProfileRevision,Route} from '../models/index.ts'
import {bindingRow,cliModelRow,hasProfile,profileRow,profileRows,validChecks,writing} from '../models/index.ts'
import {configDigest} from '../models/index.ts'
import {accessOf,policyRow} from './store.ts'
import {decide,nominated,requiredProbes} from './decide.ts'
import type {Facts,Line,Needs,PolicyMode,PolicyRecord,Stopped,Unavailable,Verdict} from './decide.ts'

export type PolicyDeps={store:Store,clock:Clock,ids:Ids,log:Log,sessions:SessionService,credentials:CredentialRefs}
// What an attempt starts from: immutable data, references only, and a digest over every field. `via`
// says how the revision was reached: the project pinned it, or it is the inherited default.
export type Snapshot={schemaVersion:1,profileId:Id,profileRevision:number,policyRevision:number|null,via:'PIN'|'INHERIT',
  source:ProfileRevision['source'],adapter:Id,model:string,endpoint:Binding|null,inputLimit:number,timeoutSec:number,credentialRef:Id|null,configDigest:string,checkId:Id,
  digest:string}
export type Resolution={ok:true,value:Snapshot}|{ok:false,error:Unavailable}
export type PolicyService={
  // What the composition root mounts in front of its own table.
  routes:readonly Route[]
  // The profile a subject's request in a project (or outside every project) resolves to right now.
  resolveProfile(subject:Id,projectId:Id|null,needs?:Needs):Promise<Resolution>
}
// What a policy states: INHERIT, OFF, or a PIN of one revision of one profile.
type Request={mode:PolicyMode,pin:PolicyRecord['pin']}
type Use=Extract<Verdict,{kind:'use'}>

const BIND='bindPolicy' as Id,SAVE='saveProfile' as Id
const EVERY:readonly ProbeKind[]=['reach','identity','model','generation','tools','version']
const COMMAND='SELECT digest, receipt FROM commands WHERE actor_id = ? AND command_id = ?'
const ADAPTERS={CODEX_CLI:'codex-cli',LOCAL_COMPAT:'local-compat',OFF:'off'} as const
const invalid=(path:string):Refusal=>new Refusal(422,'INVALID_INPUT',{path})
const conflict=():Refusal=>new Refusal(409,'COMMAND_CONFLICT')
// The verdict's reason without its kind, as the caller reads it.
const errorOf=({code,reason,action,policyRevision,limit}:Stopped):Unavailable=>({code,reason,action,policyRevision,...(limit===undefined?{}:{limit})})

export function createModelPolicy(deps:PolicyDeps):PolicyService{
  const {store,clock,ids,log,sessions,credentials}=deps

  // The identifier in a path is an opaque id, never a name or a route.
  function pathId(value:string):Id{
    const parsed=read(()=>opaqueId(value,'path'))
    if(!parsed.ok)throw invalid('path')
    return parsed.value
  }
  // A payload judged field by field, reported the way the contract reports one.
  function payloadOf<T>(fn:()=>T):T{
    const parsed=read(fn)
    if(!parsed.ok)throw invalid(parsed.error.path==='$'?'payload':parsed.error.path)
    return parsed.value
  }
  function requestOf(payload:Record<string,unknown>):Request{
    return payloadOf(()=>{
      const o=shape(payload,payload.mode==='PIN'?['mode','profileId','revision']:['mode'],'payload'),{mode}=o
      need(mode==='INHERIT'||mode==='OFF'||mode==='PIN','payload.mode')
      if(mode!=='PIN')return {mode,pin:null}
      need(typeof o.revision==='number'&&Number.isSafeInteger(o.revision)&&o.revision>=1,'payload.revision')
      return {mode,pin:{profileId:opaqueId(o.profileId,'payload.profileId'),revision:o.revision}}
    })
  }
  // The profile line as stored.
  const lineOf=():Line|null=>{
    const revisions=profileRows(store),first=revisions[0],last=revisions.at(-1)
    return first===undefined||last===undefined?null:{profileId:first.profileId,latest:last.revision,
      revisions:Object.fromEntries(revisions.map(revision=>[revision.revision,revision]))}
  }
  // Whether the service a profile connects to is approved now: a local endpoint by its binding, a
  // CLI model by the host's list.
  const approvedNow=(profile:ProfileRevision):boolean=>profile.source==='LOCAL_COMPAT'
    ?(profile.endpoint!==undefined&&bindingRow(store,profile.endpoint.host,profile.endpoint.port)!==null)
    :profile.source==='CODEX_CLI'?cliModelRow(store,profile.model)!==null:true
  // The checks of a revision that hold now, the one that lasts longest first. A check that covers
  // what the request needs is preferred; otherwise the newest one is handed to the table, which
  // names the capability it lacks. Null only when no check holds at all.
  const holding=(profile:ProfileRevision,required:readonly ProbeKind[],now:string)=>{
    const verifiedOf=(check:{probes:readonly {ok:boolean,kind:ProbeKind}[]})=>check.probes.filter(line=>line.ok).map(line=>line.kind)
    const checks=validChecks(store,profile.configDigest,now)
    const first=checks[0]
    if(first===undefined)return null
    const covering=checks.find(check=>required.every(kind=>verifiedOf(check).includes(kind)))??first
    return {checkId:covering.checkId,probes:verifiedOf(covering)}
  }
  const snapshotOf=async({profile,source:via,policyRevision,checkId}:Use,driver?:string):Promise<Snapshot>=>{
    const facts={schemaVersion:1 as const,profileId:profile.profileId,profileRevision:profile.revision,policyRevision,via,
      source:profile.source,adapter:(driver==='zcode'?'zcode':ADAPTERS[profile.source]) as Id,model:profile.model,endpoint:profile.endpoint?Object.freeze({...profile.endpoint}):null,
      inputLimit:profile.inputLimit,timeoutSec:profile.timeoutSec,credentialRef:profile.credentialRef??null,
      configDigest:profile.configDigest,checkId}
    return Object.freeze({...facts,digest:await sha256Hex(canonicalJson(facts))})
  }

  async function resolveProfile(subject:Id,projectId:Id|null,needs:Needs={}):Promise<Resolution>{
    // The facts as they are now. The first pass learns which revision the policy leads to; the
    // credential and the check are then read for that revision, and the whole table decides.
    const revision=store.snapshot().revision
    const base:Facts={policy:null,line:lineOf(),credential:true,approved:true,check:{checkId:'-' as Id,probes:EVERY},needs}
    if(projectId!==null){base.access=accessOf(store,projectId,subject);base.policy=policyRow(store,projectId)}
    const found=nominated(base)
    if('verdict' in found)return {ok:false,error:errorOf(found.verdict)}
    const {profile}=found
    const credential=profile.credentialRef===undefined||(await credentials.has(profile.credentialRef))
    const driver=profile.source==='CODEX_CLI'?cliModelRow(store,profile.model)?.executable:undefined
    const unchanged=profile.source!=='CODEX_CLI'||(!!driver&&['codex','zcode'].includes(driver)&&
      await configDigest(profile,driver)===profile.configDigest&&driver===cliModelRow(store,profile.model)?.executable)
    const verdict=decide({...base,credential,approved:unchanged&&approvedNow(profile),
      check:holding(profile,requiredProbes(profile.source,needs),clock.now())})
    if(verdict.kind==='unavailable')return {ok:false,error:errorOf(verdict)}
    const value=await snapshotOf(verdict,driver)
    // Credential and digest checks yield. A revoked permission or changed policy must win.
    const revoked=projectId!==null&&accessOf(store,projectId,subject)===null
    if(revoked||store.snapshot().revision!==revision||
      holding(profile,requiredProbes(profile.source,needs),clock.now())?.checkId!==value.checkId)
      return {ok:false,error:{code:'MODEL_UNAVAILABLE',reason:(revoked?'ACCESS_REVOKED':'STALE_PROFILE') as Id,
       action:null,policyRevision:value.policyRevision}}
    return {ok:true,value}
  }

  // A project admin binds a policy. The path is H01's for every project write: current permission,
  // then the command identity, then the revision the write is written against.
  async function bindPolicy(ctx:Context,value:string):Promise<Reply>{
    const projectId=pathId(value)
    const held=await sessions.writer(ctx),{accountId}=held.account
    const command=parseWrite(ctx.request.body,{projectId},'bindPolicy'),digest=await digestOf(command)
    const request=requestOf(command.payload)
    if(request.pin!==null){
      // A pin names a revision the host saved: an approved profile, and nothing else.
      const known=hasProfile(store,request.pin.profileId)
      if(!known||profileRow(store,request.pin.profileId,request.pin.revision)===null)
        throw new Refusal(422,'PROFILE_UNKNOWN',{actions:[SAVE],path:known?'payload.revision':'payload.profileId'})
    }
    const outcome=writing(store,see=>{
      const access=see('SELECT access FROM grants WHERE project_id = ? AND account_id = ?',[projectId,accountId])
      // No access is a 404, the same as a missing project; read-only access is a 403.
      if(access===undefined||access.access===null)throw new Refusal(404,'NOT_FOUND')
      if(access.access!=='write')throw new Refusal(403,'FORBIDDEN')
      const again=see(COMMAND,[accountId,command.commandId])
      if(again!==undefined){
        if(String(again.digest)!==digest)throw conflict()
        return {value:{receipt:JSON.parse(String(again.receipt)) as Receipt,replayed:true},apply:()=>{}}
      }
      const current=see('SELECT revision FROM model_policies WHERE project_id = ?',[projectId])
      const revision=current===undefined?0:Number(current.revision)
      if(command.expectedRevision!==revision)throw new Refusal(409,'REVISION_CONFLICT')
      const record:PolicyRecord={projectId,revision:revision+1,mode:request.mode,pin:request.pin,boundBy:accountId,boundAt:clock.now()}
      const receipt:Receipt={schemaVersion:1,operationId:ids.next(),action:BIND,scope:command.scope,state:'SUCCEEDED',
        revision:record.revision,evidenceRefs:[`POLICY:${projectId}@${record.revision}` as Id],nextAllowedActions:[BIND]}
      return {value:{receipt,replayed:false},apply:tx=>{
        tx.run('INSERT INTO model_policies(project_id, revision, record) VALUES (?,?,?) ON CONFLICT(project_id) DO UPDATE'
          +' SET revision = excluded.revision, record = excluded.record',[projectId,record.revision,JSON.stringify(record)])
        tx.run('INSERT INTO commands(actor_id, command_id, digest, receipt) VALUES (?,?,?,?)',
          [accountId,command.commandId,digest,JSON.stringify(receipt)])
      }}
    })
    log.write({traceId:ctx.traceId,event:'command',actor:accountId,commandId:command.commandId,
      outcome:outcome.replayed?'replayed':'applied',action:BIND,scope:command.scope,projectId,mode:request.mode,pin:request.pin})
    return accepted(outcome)
  }

  // The project's policy page: what is bound, and what it resolves to right now.
  async function readPolicy(ctx:Context,value:string):Promise<Reply>{
    const projectId=pathId(value)
    const {account}=await sessions.live(ctx)
    const access=accessOf(store,projectId,account.accountId)
    if(access===null)throw new Refusal(404,'NOT_FOUND')
    const record=policyRow(store,projectId)
    const resolved=await resolveProfile(account.accountId,projectId)
    const effective=resolved.ok?{status:'AVAILABLE',source:resolved.value.via,profileId:resolved.value.profileId,
      profileRevision:resolved.value.profileRevision}
      :{status:'MODEL_UNAVAILABLE',reason:resolved.error.reason,action:resolved.error.action}
    const view={projectId,revision:record?.revision??0,mode:record?.mode??'INHERIT',pin:record?.pin??null,effective}
    return {status:200,body:{data:[view],scope:{kind:'PROJECT',projectId,versionId:null},revision:record?.revision??0,
      observedAt:clock.now(),completeness:{status:'complete'},allowedActions:access==='write'?[BIND]:[]}}
  }

  const part='([^/]+)',project=`^/api/v1/projects/${part}/model-policy$`
  const routes:readonly Route[]=[
    {method:'GET',path:'/api/v1/projects/{projectId}/model-policy',pattern:new RegExp(project),run:readPolicy},
    {method:'POST',path:'/api/v1/projects/{projectId}/model-policy',pattern:new RegExp(project),run:bindPolicy},
  ]
  return {routes,resolveProfile}
}
