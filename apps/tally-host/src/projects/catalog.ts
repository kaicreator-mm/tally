// Projects, their bindings and their version catalogs, as the subject may see them right now.
// Visibility is computed from the access held at the moment of the request, never from a snapshot
// taken earlier, and before anything is derived from the set.
import {parseScope} from '../../../../packages/tally-contracts/src/index.ts'
import type {Command,Id,Receipt,Route} from '../../../../packages/tally-contracts/src/index.ts'
import type {Access,ApprovedRoots,Clock,Context,Ids,Log,ProjectRecord,Projects,Repositories,WriteUnit} from '../ports/index.ts'
import type {Binding,Reply,VersionRecord} from '../ports/index.ts'
import {DuplicateProject,DuplicateVersion,Refusal,SourceUnavailable,normalizeProjectName,opaqueId,read} from '../ports/index.ts'
import type {LiveSession,SessionService} from '../session/index.ts'
import {approvedBinding} from './bindings.ts'
import type {BindingInput} from './bindings.ts'
import {accepted,digestOf,parseWrite,replayed,requireWrite} from './commands.ts'

export type ProjectRef={projectId:Id,name:string,revision:number,access:Access,binding:Binding|null}
export type VersionRef={versionId:Id,canonicalVersion:string,revision:number}
export type ProjectService={
  operation(ctx:Context,id:string):Promise<Reply>
  listProjects(ctx:Context):Promise<Reply>
  createProject(ctx:Context):Promise<Reply>
  bindProject(ctx:Context,projectId:string):Promise<Reply>
  createVersion(ctx:Context,projectId:string):Promise<Reply>
  listVersions(ctx:Context,projectId:string):Promise<Reply>
}
type Ports={clock:Clock,ids:Ids,log:Log,projects:Projects,repositories:Repositories,approvedRoots:ApprovedRoots,
  sessions:SessionService}
type Prepared={held:LiveSession,command:Command,digest:string}

const OWNER='owner' as Id,CREATE='createProject' as Id,ADD_VERSION='createVersion' as Id
// What a project page offers an account that holds write access.
const PROJECT_WRITES:readonly Id[]=['bindProject' as Id,ADD_VERSION]
const invalid=(path:string):Refusal=>new Refusal(422,'INVALID_INPUT',{path})

// The identifier in a path is an opaque id, never a name or a route: no slash, no control character.
function pathId(value:string):Id {
  const parsed=read(()=>opaqueId(value,'path'))
  if(!parsed.ok)throw invalid('path')
  return parsed.value
}
function projectScope(value:string):{kind:'PROJECT',projectId:Id,versionId:null} {
  const scope=parseScope({kind:'PROJECT',projectId:pathId(value),versionId:null})
  if(!scope.ok)throw invalid('path')
  return {kind:'PROJECT',projectId:(scope.value as {projectId:Id}).projectId,versionId:null}
}
// A field the contract has already shaped for this action.
function field(payload:Record<string,unknown>,name:string):Id {
  const parsed=read(()=>opaqueId(payload[name],name))
  if(!parsed.ok)throw invalid(parsed.error.path)
  return parsed.value
}

export function createProjects(ports:Ports):ProjectService {
  const {clock,ids,log,projects,sessions}=ports

  // The actor of a write and its command, after the session rules and the contract.
  async function prepare(ctx:Context,route:Route,action:string):Promise<Prepared> {
    const held=await sessions.writer(ctx)
    const command=parseWrite(ctx.request.body,route,action)
    return {held,command,digest:await digestOf(command)}
  }
  // One submission under the actor and command identity, then the record of it.
  async function submit(ctx:Context,{held,command,digest}:Prepared,run:WriteUnit['run'],
    record:()=>Record<string,unknown>):Promise<Reply> {
    const outcome=await projects.submit({actorId:held.account.accountId,commandId:command.commandId,run})
    log.write({traceId:ctx.traceId,event:'command',actor:held.account.accountId,commandId:command.commandId,
      outcome:outcome.replayed?'replayed':'applied',action:command.action,scope:command.scope,...record()})
    return accepted(outcome)
  }
  const receipt=(command:Command,revision:number,evidenceRefs:Id[],nextAllowedActions:Id[]):Receipt=>
    ({schemaVersion:1,operationId:ids.next(),action:command.action,scope:command.scope,state:'SUCCEEDED',revision,
      evidenceRefs,nextAllowedActions})
  const projectIdOf=(command:Command):Id=>(command.scope as {projectId:Id}).projectId

  async function listProjects(ctx:Context):Promise<Reply> {
    const {account}=await sessions.live(ctx)
    const rows:ProjectRecord[]=[],gaps:Id[]=[]
    // A source that cannot be reached is one gap on the page. The others are read as they are.
    for(const source of await projects.sources()) {
      try{rows.push(...await projects.listBySource(source))}
      catch(error){if(error instanceof SourceUnavailable)gaps.push(`source:${error.sourceId}` as Id);else throw error}
    }
    const visible:ProjectRef[]=[]
    for(const row of rows) {
      const access=await projects.access(row.projectId,account.accountId)
      if(access!==null)visible.push({projectId:row.projectId,name:row.name,revision:row.revision,access,binding:row.binding})
    }
    visible.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:a.projectId<b.projectId?-1:a.projectId>b.projectId?1:0)
    return {status:200,body:{data:visible,scope:{kind:'VISIBLE_SET'},
      // The revision belongs to the visible set: a hidden project changes nothing here.
      revision:visible.reduce((top,row)=>Math.max(top,row.revision),0),
      observedAt:clock.now(),completeness:gaps.length?{status:'partial',gaps}:{status:'complete'},allowedActions:[]}}
  }

  async function listVersions(ctx:Context,value:string):Promise<Reply> {
    const {account}=await sessions.live(ctx)
    const scope=projectScope(value)
    const access=await projects.access(scope.projectId,account.accountId)
    if(access===null)throw new Refusal(404,'NOT_FOUND')
    const project=await projects.find(scope.projectId)
    if(project===null)throw new Refusal(404,'NOT_FOUND')
    const data:VersionRef[]=(await projects.versions(scope.projectId))
      .map(row=>({versionId:row.versionId,canonicalVersion:row.canonicalVersion,revision:row.revision}))
    return {status:200,body:{data,scope,revision:project.revision,observedAt:clock.now(),completeness:{status:'complete'},
      allowedActions:access==='write'?[...PROJECT_WRITES]:[]}}
  }

  async function createProject(ctx:Context):Promise<Reply> {
    const prepared=await prepare(ctx,null,'createProject')
    const {command,digest}=prepared,{accountId,roles}=prepared.held.account
    // Creating a project is the one project action without a target, so the role decides.
    if(!roles.includes(OWNER))throw new Refusal(403,'FORBIDDEN')
    const supplied=field(command.payload,'name'),name=normalizeProjectName(supplied)
    if(!name)throw invalid('payload.name')
    return submit(ctx,prepared,async tx=>{
      const prior=await replayed(tx,accountId,command,digest)
      if(prior)return prior
      const projectId=ids.next()
      try{await tx.insertProject({projectId,name,binding:null,revision:0,createdBy:accountId,createdAt:clock.now()})}
      catch(error){if(error instanceof DuplicateProject)throw new Refusal(409,'PROJECT_EXISTS');throw error}
      // Whoever made the project holds write access to it from now on.
      await tx.grant(projectId,accountId,'write')
      const done=receipt(command,0,[projectId],[CREATE])
      await tx.record(accountId,command.commandId,digest,done)
      return {receipt:done,replayed:false}
    },()=>({name}))
  }

  async function bindProject(ctx:Context,value:string):Promise<Reply> {
    const prepared=await prepare(ctx,{projectId:projectScope(value).projectId},'bindProject')
    const {command}=prepared,{accountId}=prepared.held.account,{digest}=prepared
    const projectId=projectIdOf(command)
    let bound:BindingInput|null=null
    return submit(ctx,prepared,async tx=>{
      await requireWrite(tx,projectId,accountId)
      const prior=await replayed(tx,accountId,command,digest)
      if(prior)return prior
      const input=await approvedBinding(ports,command.payload)
      const current=await tx.project(projectId)
      if(current===null)throw new Refusal(404,'NOT_FOUND')
      const bindingRevision=(current.binding?.revision??0)+1,revision=current.revision+1
      // A rebinding is verified like a first one: the access checked above is the access held now.
      const updated=await tx.updateProject(projectId,command.expectedRevision,
        project=>({...project,revision,binding:{...input,revision:bindingRevision,boundBy:accountId,boundAt:clock.now()}}))
      if(!updated)throw new Refusal(409,'REVISION_CONFLICT')
      const done=receipt(command,revision,[`${projectId}@binding:${bindingRevision}` as Id],[...PROJECT_WRITES])
      await tx.record(accountId,command.commandId,digest,done)
      bound=input
      return {receipt:done,replayed:false}
    },()=>({projectId,...(bound===null?{}:{repoId:bound.repoId,rootRef:bound.rootRef})}))
  }

  async function createVersion(ctx:Context,value:string):Promise<Reply> {
    const prepared=await prepare(ctx,{projectId:projectScope(value).projectId},'createVersion')
    const {command}=prepared,{accountId}=prepared.held.account,{digest}=prepared
    const projectId=projectIdOf(command),canonicalVersion=field(command.payload,'canonicalVersion')
    return submit(ctx,prepared,async tx=>{
      await requireWrite(tx,projectId,accountId)
      const prior=await replayed(tx,accountId,command,digest)
      if(prior)return prior
      const current=await tx.project(projectId)
      if(current===null)throw new Refusal(404,'NOT_FOUND')
      // The project revision moves with every version, so a command written against the catalog as
      // it was is refused here.
      const revision=current.revision+1
      const updated=await tx.updateProject(projectId,command.expectedRevision,project=>({...project,revision}))
      if(!updated)throw new Refusal(409,'REVISION_CONFLICT')
      const versionId=ids.next()
      try{await tx.insertVersion({versionId,projectId,canonicalVersion,revision,createdBy:accountId,createdAt:clock.now()})}
      catch(error){if(error instanceof DuplicateVersion)throw new Refusal(409,'VERSION_EXISTS');throw error}
      const done=receipt(command,revision,[versionId],[ADD_VERSION])
      await tx.record(accountId,command.commandId,digest,done)
      return {receipt:done,replayed:false}
    },()=>({projectId,canonicalVersion}))
  }
  // The command was committed before the acknowledgement. Only its actor may read the
  // terminal receipt, and a grant revoked since then must be respected on every read.
  async function operation(ctx:Context,value:string):Promise<Reply>{
    const {account}=await sessions.live(ctx)
    const found=await projects.operation(account.accountId,pathId(value))
    if(!found||found.operationId!==value)throw new Refusal(404,'NOT_FOUND')
    const projectId=found.scope.kind==='PROJECT'?found.scope.projectId:
      found.scope.kind==='GLOBAL'&&found.action===CREATE?found.evidenceRefs[0]:undefined
    if(!projectId)throw new Refusal(404,'NOT_FOUND')
    const access=await projects.access(projectId,account.accountId)
    if(!access)throw new Refusal(404,'NOT_FOUND')
    const permitted=access==='write'&&(found.action!==CREATE||account.roles.includes(OWNER))
    return {status:200,body:permitted?found:{...found,nextAllowedActions:[]}}
  }
  return {operation,listProjects,createProject,bindProject,createVersion,listVersions}
}
