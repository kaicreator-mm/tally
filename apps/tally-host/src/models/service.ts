// Profiles and checks as the host answers them: list, check, save. A check is a network action and
// needs the host's own authorization; its receipt binds who ran it, the digest of the configuration,
// the connection and how long it holds. A save verifies all of that again, or needs none of it when
// the profile is disabled. Nothing here opens a connection: the gateway does, and only for probes.
import type {Id,Receipt} from '../../../../packages/tally-contracts/src/index.ts'
import type {Clock,Context,Ids,Log,Reply} from '../ports/index.ts'
import {Invalid,Refusal,need,opaqueId,read,shape} from '../ports/index.ts'
import type {SessionService} from '../session/index.ts'
import {digestOf,parseWrite} from '../projects/commands.ts'
import type {Store} from '../storage/store.ts'
import type {CredentialRefs,Gateway,Probe,ProbeKind,Route} from './ports.ts'
import {bindingRow,checkRow,cliModelRow,commandRow,newestCheck,priorOf,profileRow,profileRows,writing} from './store.ts'
import {configDigest,configOf,configOfRevision,judged} from './values.ts'
import type {CheckReceipt,Config,ProbeLine,ProfileRevision} from './values.ts'

export type ModelDeps={store:Store,clock:Clock,ids:Ids,log:Log,sessions:SessionService,gateway:Gateway,credentials:CredentialRefs}
export type ModelOptions={checkTtlMs?:number}
export type ModelService={
  // What the composition root mounts in front of its own table.
  routes:readonly Route[]
  // The newest revision of the profile line, or null when nothing was ever saved.
  current():ProfileRevision|null
  // One stored revision, exactly as it was saved.
  revision(profileId:Id,revision:number):ProfileRevision|null
}
// What a check is asked about: a candidate configuration, or a revision as it was saved. Generation
// and tools are asked for by name or not at all.
type Ask={extra:readonly ProbeKind[]}&({config:Config,profileId:null,profileRevision:number|null}
  |{config:null,profileId:Id,profileRevision:number})

// How long a check holds.
export const CHECK_TTL_MS=24*60*60*1000
const OWNER='owner' as Id,CHECK='checkProfile' as Id,SAVE='saveProfile' as Id
const APPROVE_BINDING='approveBinding' as Id,APPROVE_MODEL='approveModel' as Id
const EXTRA:readonly ProbeKind[]=['generation','tools']
const GLOBAL={kind:'GLOBAL'} as const
const COMMAND='SELECT digest, receipt FROM commands WHERE actor_id = ? AND command_id = ?'
const invalid=(path:string):Refusal=>new Refusal(422,'INVALID_INPUT',{path})
const notFound=():Refusal=>new Refusal(404,'NOT_FOUND')
// An enabled profile of a source that can serve; anything else is off.
const live=(config:Config):boolean=>config.enabled&&config.source!=='OFF'
// The reference a command receipt names: the check or the revision it produced.
const refOf=(receipt:Receipt):Id=>receipt.evidenceRefs[0] as Id
const conflict=():Refusal=>new Refusal(409,'COMMAND_CONFLICT')

export function createModels(deps:ModelDeps,options:ModelOptions={}):ModelService{
  const {store,clock,ids,log,sessions,gateway,credentials}=deps
  const ttl=options.checkTtlMs??CHECK_TTL_MS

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
  // A candidate configuration, judged by the contract and reported where it is wrong.
  function configIn(value:unknown):Config{
    const parsed=configOf(value)
    if(!parsed.ok)throw new Invalid(parsed.error.path==='$'?'payload.candidate':`payload.candidate.${parsed.error.path}`)
    return parsed.value
  }
  // The actor of a write: a live session, the same origin, the anti-forgery token, and the role that
  // may change the host's model configuration. A network check needs that authorization.
  async function owner(ctx:Context):Promise<Id>{
    const held=await sessions.writer(ctx)
    if(!held.account.roles.includes(OWNER))throw new Refusal(403,'FORBIDDEN')
    return held.account.accountId
  }

  const extraOf=(o:Record<string,unknown>,withProbes:boolean):ProbeKind[]=>{
    if(!withProbes)return []
    const probes=o.probes
    need(Array.isArray(probes)&&probes.length<=EXTRA.length&&new Set(probes).size===probes.length
      &&probes.every(kind=>EXTRA.includes(kind as ProbeKind)),'payload.probes')
    return probes as ProbeKind[]
  }
  function askOf(payload:Record<string,unknown>):Ask{
    return payloadOf(()=>{
      const withProbes=Object.hasOwn(payload,'probes')
      if(Object.hasOwn(payload,'candidate')){
        const o=shape(payload,withProbes?['candidate','probes']:['candidate'],'payload')
        return {config:configIn(o.candidate),profileId:null,profileRevision:null,extra:extraOf(o,withProbes)}
      }
      const o=shape(payload,withProbes?['profileId','revision','probes']:['profileId','revision'],'payload')
      need(typeof o.revision==='number'&&Number.isSafeInteger(o.revision)&&o.revision>=1,'payload.revision')
      return {config:null,profileId:opaqueId(o.profileId,'payload.profileId'),profileRevision:o.revision,extra:extraOf(o,withProbes)}
    })
  }

  // A profile is approved by what it connects to: a local endpoint on a binding the host approved, a
  // CLI model from the host's list. And the credential it names must be one the host holds.
  async function approved(config:Config,at:string):Promise<void>{
    const {endpoint}=config
    if(config.source==='LOCAL_COMPAT'&&endpoint!==undefined&&bindingRow(store,endpoint.host,endpoint.port)===null)
      throw new Refusal(422,'BINDING_NOT_APPROVED',{actions:[APPROVE_BINDING],path:`${at}.endpoint.port`})
    if(config.source==='CODEX_CLI'&&!['codex','zcode'].includes(cliModelRow(store,config.model)?.executable??''))
      throw new Refusal(422,'MODEL_NOT_APPROVED',{actions:[APPROVE_MODEL],path:`${at}.model`})
    if(config.credentialRef!==undefined&&!(await credentials.has(config.credentialRef)))
      throw new Refusal(422,'CREDENTIAL_UNKNOWN',{actions:[SAVE],path:`${at}.credentialRef`})
  }
  // The probes a check sends: the fixed ones for the source, and generation or tools only when asked.
  const plan=(config:Config,extra:readonly ProbeKind[]):ProbeKind[]=>
    [...(config.source==='CODEX_CLI'?['version' as const]:['reach' as const,'identity' as const,'model' as const]),...extra]
  const probeFor=(config:Config,kind:ProbeKind):Probe=>({kind,binding:config.endpoint??null,
    cli:config.source==='CODEX_CLI'?cliModelRow(store,config.model):null,model:config.model,credentialRef:config.credentialRef??null})

  // One check: the probes, then the receipt they add up to.
  async function runCheck(ask:Ask,actor:Id,at:string):Promise<CheckReceipt>{
    let config:Config,profileId:Id|null,profileRevision:number|null
    if(ask.config===null){
      const saved=profileRow(store,ask.profileId,ask.profileRevision)
      if(saved===null)throw notFound()
      config=configOfRevision(saved)
      profileId=saved.profileId
      profileRevision=saved.revision
    }else{
      config=ask.config
      profileId=null
      profileRevision=null
    }
    await approved(config,at)
    // A disabled profile has nothing to check: it is saved without a check, and no probe is sent.
    if(!live(config))throw invalid(`${at}.enabled`)
    const executable=probeFor(config,'version').cli?.executable
    const lines:ProbeLine[]=[]
    for(const kind of plan(config,ask.extra))lines.push(judged(kind,await gateway.probe(probeFor(config,kind))))
    if(executable!==probeFor(config,'version').cli?.executable)throw new Refusal(409,'CHECK_MISMATCH')
    const checkedAt=clock.now()
    return {schemaVersion:1,checkId:ids.next(),subject:actor,profileId,profileRevision,configDigest:await configDigest(config,executable),
      binding:config.endpoint??null,checkedAt,expiresAt:new Date(Date.parse(checkedAt)+ttl).toISOString(),probes:lines,
      passed:lines.every(line=>line.ok)}
  }

  async function checkProfile(ctx:Context):Promise<Reply>{
    const actor=await owner(ctx)
    const command=parseWrite(ctx.request.body,null,CHECK),digest=await digestOf(command)
    // The same command reads its original answer and probes nothing.
    const prior=commandRow(store,actor,command.commandId)
    if(prior!==null){
      if(prior.digest!==digest)throw conflict()
      return {status:200,body:{check:checkRow(store,refOf(prior.receipt))}}
    }
    const ask=askOf(command.payload),at=ask.config===null?'payload.revision':'payload.candidate'
    const receipt=await runCheck(ask,actor,at)
    const done:Receipt={schemaVersion:1,operationId:ids.next(),action:CHECK,scope:GLOBAL,state:'SUCCEEDED',
      revision:receipt.profileRevision??0,evidenceRefs:[receipt.checkId],nextAllowedActions:[SAVE]}
    // The probes ran outside any transaction. The command is recorded with its receipt, unless the
    // same command landed meanwhile: then the answer already given is the answer.
    const checkId=writing(store,see=>{
      const again=priorOf(see(COMMAND,[actor,command.commandId]))
      if(again!==null){
        if(again.digest!==digest)throw conflict()
        return {value:refOf(again.receipt),apply:()=>{}}
      }
      return {value:receipt.checkId,apply:tx=>{
        tx.run('INSERT INTO model_checks(check_id, subject, config_digest, passed, checked_at, expires_at, record) VALUES (?,?,?,?,?,?,?)',
          [receipt.checkId,actor,receipt.configDigest,receipt.passed?1:0,receipt.checkedAt,receipt.expiresAt,JSON.stringify(receipt)])
        tx.run('INSERT INTO commands(actor_id, command_id, digest, receipt) VALUES (?,?,?,?)',
          [actor,command.commandId,digest,JSON.stringify(done)])
      }}
    })
    log.write({traceId:ctx.traceId,event:'model.check',actor,checkId,passed:receipt.passed,requestCount:receipt.probes.length,
      probes:receipt.probes.map(({kind,status,latencyMs,hint})=>({kind,status,latencyMs,hint}))})
    return {status:200,body:{check:checkRow(store,checkId)}}
  }

  // What a save comes to: the revision it wrote, or the one the command had already written.
  type Written={replayed:Receipt}|{replayed:null,revision:ProfileRevision}
  // The revision a command receipt names: `profileId@revision`.
  function revisionFromRef(receipt:Receipt):ProfileRevision{
    const text=String(refOf(receipt)),at=text.indexOf('@')
    const saved=profileRow(store,text.slice(0,at) as Id,Number(text.slice(at+1)))
    if(saved===null)throw notFound()
    return saved
  }
  // The check a save is saved on, verified again for this save.
  function verified(payload:Record<string,unknown>,actor:Id,configHash:string):CheckReceipt{
    const check=checkRow(store,payloadOf(()=>opaqueId(payload.checkId,'payload.checkId')))
    // A check of another subject reads the same as none.
    if(check===null||check.subject!==actor)throw notFound()
    if(!check.passed)throw new Refusal(422,'CHECK_FAILED',{actions:[CHECK]})
    if(check.configDigest!==configHash)throw new Refusal(422,'CHECK_MISMATCH',{actions:[CHECK]})
    if(Date.parse(clock.now())>=Date.parse(check.expiresAt))throw new Refusal(409,'CHECK_EXPIRED',{actions:[CHECK]})
    return check
  }

  async function saveProfile(ctx:Context):Promise<Reply>{
    const actor=await owner(ctx)
    const command=parseWrite(ctx.request.body,null,SAVE),digest=await digestOf(command),{payload}=command
    const prior=commandRow(store,actor,command.commandId)
    if(prior!==null){
      if(prior.digest!==digest)throw conflict()
      return {status:200,body:{profile:revisionFromRef(prior.receipt)}}
    }
    const config=payloadOf(()=>{
      const o=shape(payload,Object.hasOwn(payload,'checkId')?['candidate','checkId']:['candidate'],'payload')
      return configIn(o.candidate)
    })
    await approved(config,'payload.candidate')
    const configHash=await configDigest(config,probeFor(config,'version').cli?.executable)
    // An enabled profile is saved on a check only. A disabled one needs none, so nothing is asked of
    // the network for it.
    const check=live(config)?verified(payload,actor,configHash):null
    const assigned=ids.next()
    // Everything the decision reads, it reads through the transaction: the connection is busy, and a
    // read around it is refused. The revision a replay names is read after the transaction.
    const written=writing<Written>(store,see=>{
      const again=priorOf(see(COMMAND,[actor,command.commandId]))
      if(again!==null){
        if(again.digest!==digest)throw conflict()
        return {value:{replayed:again.receipt},apply:()=>{}}
      }
      // The line is one: a save is written against the revision that is newest now.
      const newest=see('SELECT profile_id, MAX(revision) AS revision FROM model_profiles')
      const first=newest!==undefined&&newest.profile_id!==null?newest:undefined
      const current=first===undefined?0:Number(first.revision)
      if(command.expectedRevision!==current)throw new Refusal(409,'REVISION_CONFLICT')
      const profileId=first===undefined?assigned:String(first.profile_id) as Id
      const revision:ProfileRevision={...config,profileId,revision:current+1,configDigest:configHash,
        checkId:check===null?null:check.checkId,savedBy:actor,savedAt:clock.now()}
      const done:Receipt={schemaVersion:1,operationId:ids.next(),action:SAVE,scope:GLOBAL,state:'SUCCEEDED',revision:revision.revision,
        evidenceRefs:[`${profileId}@${revision.revision}` as Id],nextAllowedActions:[CHECK,SAVE]}
      return {value:{replayed:null,revision},apply:tx=>{
        tx.run('INSERT INTO model_profiles(profile_id, revision, config_digest, check_id, record, created_by, created_at) VALUES (?,?,?,?,?,?,?)',
          [profileId,revision.revision,configHash,revision.checkId,JSON.stringify(revision),actor,revision.savedAt])
        tx.run('INSERT INTO commands(actor_id, command_id, digest, receipt) VALUES (?,?,?,?)',
          [actor,command.commandId,digest,JSON.stringify(done)])
      }}
    })
    const saved=written.replayed===null?written.revision:revisionFromRef(written.replayed)
    log.write({traceId:ctx.traceId,event:'command',actor,commandId:command.commandId,outcome:written.replayed===null?'applied':'replayed',
      action:SAVE,scope:GLOBAL,profileId:saved.profileId,profileRevision:saved.revision})
    return {status:200,body:{profile:saved}}
  }

  // The state of a revision's check: the newest passing one, and whether it still holds.
  const checkState=(revision:ProfileRevision,now:string)=>{
    const check=newestCheck(store,revision.configDigest)
    return check===null?null:{checkId:check.checkId,checkedAt:check.checkedAt,expiresAt:check.expiresAt,valid:check.expiresAt>now}
  }
  async function listModels(ctx:Context):Promise<Reply>{
    const {account}=await sessions.live(ctx)
    const revisions=profileRows(store),now=clock.now()
    return {status:200,body:{data:revisions.map(revision=>({...revision,check:checkState(revision,now)})),scope:GLOBAL,
      revision:revisions.reduce((top,revision)=>Math.max(top,revision.revision),0),observedAt:now,completeness:{status:'complete'},
      allowedActions:account.roles.includes(OWNER)?[CHECK,SAVE]:[]}}
  }
  // Another subject's check reads the same as none: its digest is not theirs to learn.
  async function readCheck(ctx:Context,value:string):Promise<Reply>{
    const {account}=await sessions.live(ctx)
    const check=checkRow(store,pathId(value))
    if(check===null||check.subject!==account.accountId)throw notFound()
    return {status:200,body:{check}}
  }

  const part='([^/]+)'
  const routes:readonly Route[]=[
    {method:'GET',path:'/api/v1/models',pattern:/^\/api\/v1\/models$/,run:listModels},
    {method:'POST',path:'/api/v1/models',pattern:/^\/api\/v1\/models$/,run:saveProfile},
    {method:'POST',path:'/api/v1/models/check',pattern:/^\/api\/v1\/models\/check$/,run:checkProfile},
    {method:'GET',path:'/api/v1/models/checks/{checkId}',pattern:new RegExp(`^/api/v1/models/checks/${part}$`),run:readCheck},
  ]
  const line=():ProfileRevision|null=>{
    const revisions=profileRows(store)
    return revisions.length===0?null:(revisions.at(-1)??null)
  }
  return {
    routes,
    current:line,
    revision:(profileId,revision)=>profileRow(store,profileId,revision),
  }
}
