// R8.1 C01 Host import scope boundary.
// Accepts references only: project, version, stable repo, branch ref and approved rootRef alias.
// Never accepts a client filesystem path, never scans disk to discover workspaces, and never creates
// or changes a binding. Only trusted HTTP origin + live subject + registered local workspace roots
// (via injected workspacePath mapping and approvedRoots port) may be resolved for read-only inventory.
import {realpathSync,statSync,existsSync} from 'node:fs'
import {isAbsolute,resolve,parse,sep} from 'node:path'
import type {Id,Context,Binding,Projects,Repositories,ApprovedRoots} from '../ports/index.ts'
import {Refusal,asId} from '../ports/index.ts'
import type {SessionService} from '../session/index.ts'
import {parseContinuityScope} from '../../../../packages/tally-contracts/src/continuity/index.ts'
import type {Scope,TaskKey} from '../../../../packages/tally-contracts/src/continuity/index.ts'

const PATH_LIKE=/[\\/]|\b[A-Za-z]:|^\.{1,2}$/
const REGISTER='registerRepository' as Id,APPROVE='approveRoot' as Id,BIND='bindProject' as Id

export type ScopeHostPorts={
  projects:Pick<Projects,'find'|'versions'|'access'>
  repositories:Repositories
  approvedRoots:ApprovedRoots
  // Maps an approved (repoId, rootRef) pair to its registered local directory. Client input is never passed here.
  workspacePath?:(repoId:Id,rootRef:Id)=>string|null|undefined|Promise<string|null|undefined>
  sessions?:Pick<SessionService,'live'|'writer'>
}

export type ScopeHostOptions={
  origin:string
  trustedOrigins?:readonly string[]
}

export type ImportGuidance={
  kind:'USE_EXISTING_BINDING'|'NEW_BINDING_SCOPE'|'BIND_REQUIRED'
  actions:Id[]
  message:string
}

export type ResolvedImportScope={
  scope:Scope
  actor:Id
  bindingState:'BOUND'|'UNBOUND'
  binding:Binding|null
  bindingRevision:number
  bindingChanged:boolean
  rootRef:Id|null
  workspace:{rootRef:Id|null,label:string}
  // Internal-only verified local path for Host read-only inventory; omitted by importScopeView.
  workspaceRoot:string|null
  guidance:ImportGuidance
}

export type ScopeResolutionView={
  scope:Scope
  bindingState:'BOUND'|'UNBOUND'
  binding:Binding|null
  bindingChanged:boolean
  rootRef:Id|null
  workspace:{rootRef:Id|null,label:string}
  guidance:ImportGuidance
}

function insideRoot(root:string,full:string):boolean{
  const r=process.platform==='win32'?root.toLowerCase():root
  const f=process.platform==='win32'?full.toLowerCase():full
  return f===r||f.startsWith(r+sep)
}

function originTrusted(ctx:Context,options:ScopeHostOptions,mode:'preview'|'read'):boolean{
  const sent=ctx.request.origin
  if(mode==='read'&&sent===undefined)return true
  if(typeof sent!=='string')return false
  return sent===options.origin||options.trustedOrigins?.includes(sent)===true
}

export async function resolveImportScope(
  ports:ScopeHostPorts,
  options:ScopeHostOptions,
  ctx:Context,
  input:unknown,
  mode:'preview'|'read'='preview',
):Promise<ResolvedImportScope>{
  // 1. Trusted origin first: an untrusted caller never reaches project, workspace or filesystem ports.
  if(!originTrusted(ctx,options,mode))throw new Refusal(403,'ORIGIN_REFUSED')

  // 2. Subject identity comes from Host session/middleware, never from body.
  let actor:Id|null=null
  if(ports.sessions)actor=(mode==='read'?await ports.sessions.live(ctx):await ports.sessions.writer(ctx)).account.accountId
  else actor=asId(ctx.actor)
  if(!actor)throw new Refusal(401,'SESSION_REQUIRED')

  // 3. References-only input whitelist. Rejects path / workspaceRoot / actor injection by field name.
  if(input===null||typeof input!=='object'||Array.isArray(input))
    throw new Refusal(422,'INVALID_INPUT',{path:'$'})
  const record=input as Record<string,unknown>
  const allowed=['projectId','versionId','repoId','ref','rootRef','taskKey']
  for(const key of Object.keys(record))if(!allowed.includes(key))throw new Refusal(422,'INVALID_INPUT',{path:key})
  for(const key of ['projectId','versionId','repoId','ref'])if(!Object.hasOwn(record,key))
    throw new Refusal(422,'INVALID_INPUT',{path:key})

  const rootRefInput:Id|undefined=record.rootRef===undefined?undefined:asId(record.rootRef)??undefined
  if(Object.hasOwn(record,'rootRef')&&(rootRefInput===undefined||PATH_LIKE.test(rootRefInput)))
    throw new Refusal(422,'INVALID_INPUT',{path:'rootRef'})

  const scopeBase=parseContinuityScope({
    projectId:record.projectId,versionId:record.versionId,repoId:record.repoId,ref:record.ref,
    ...(record.taskKey!==undefined?{taskKey:record.taskKey}:{}),
  })
  if(!scopeBase.ok)throw new Refusal(422,'INVALID_INPUT',{path:scopeBase.error.path==='$'?'scope':scopeBase.error.path})
  const base=scopeBase.value

  // 4. Project visibility, version membership and access at request time.
  const project=await ports.projects.find(base.projectId)
  if(project===null)throw new Refusal(404,'NOT_FOUND')
  const access=await ports.projects.access(project.projectId,actor)
  if(access===null)throw new Refusal(404,'NOT_FOUND')
  const versions=await ports.projects.versions(project.projectId)
  if(!versions.some(v=>v.versionId===base.versionId))
    throw new Refusal(422,'VERSION_UNKNOWN',{path:'versionId'})

  // 5. Repository and binding rules: rebinding goes through the existing project service, never preview.
  const repository=await ports.repositories.find(base.repoId)
  if(repository===null)throw new Refusal(422,'REPOSITORY_UNKNOWN',{path:'repoId',actions:[REGISTER]})
  const binding=project.binding
  if(binding!==null&&binding.repoId!==base.repoId)
    throw new Refusal(422,'REPOSITORY_OUT_OF_SCOPE',{path:'repoId',actions:[BIND]})

  const effectiveRootRef:Id|undefined=rootRefInput??(binding?binding.rootRef:undefined)
  let workspaceRoot:string|null=null,label=repository.name
  if(effectiveRootRef!==undefined){
    const approved=await ports.approvedRoots.find(base.repoId,effectiveRootRef)
    if(approved===null)throw new Refusal(422,'ROOT_NOT_APPROVED',{path:'rootRef',actions:[APPROVE]})
    const raw=ports.workspacePath?await ports.workspacePath(base.repoId,effectiveRootRef):null
    if(!raw||typeof raw!=='string'||!isAbsolute(raw))
      throw new Refusal(422,'WORKSPACE_NOT_REGISTERED',{path:'rootRef'})
    let real:string,isDir:boolean
    try{
      real=realpathSync.native(raw)
      isDir=statSync(real).isDirectory()
    }catch{
      throw new Refusal(422,'WORKSPACE_NOT_REGISTERED',{path:'rootRef'})
    }
    if(!isDir)throw new Refusal(422,'WORKSPACE_NOT_REGISTERED',{path:'rootRef'})
    // Never allow drive root or filesystem root (blocks whole-disk scanning even via misregistered roots).
    if(parse(real).root===real)
      throw new Refusal(422,'WORKSPACE_ROOT_REFUSED',{path:'rootRef'})
    workspaceRoot=real
    label=approved.label
  }

  const scopeCandidate:Scope={
    projectId:base.projectId,versionId:base.versionId,repoId:base.repoId,ref:base.ref,
    ...(base.taskKey?{taskKey:base.taskKey as TaskKey}:{}),actor,
  }
  const scopeParsed=parseContinuityScope(scopeCandidate)
  if(!scopeParsed.ok)throw new Refusal(422,'INVALID_INPUT',{path:scopeParsed.error.path})

  const bindingChanged=binding!==null&&effectiveRootRef!==binding.rootRef
  const guidance:ImportGuidance=binding===null
    ?{kind:'BIND_REQUIRED',actions:access==='write'?[BIND]:[],
      message:'Project is not bound to a repository yet. Preview is read-only and temporary; binding runs only through the existing project service after confirmation.'}
    :bindingChanged
      ?{kind:'NEW_BINDING_SCOPE',actions:access==='write'?[BIND]:[],
        message:'Preview uses another approved workspace root. The existing binding is unchanged; applying a binding change opens a new scope.'}
      :{kind:'USE_EXISTING_BINDING',actions:[],message:'Using the existing project binding.'}

  return {
    scope:scopeParsed.value,actor,bindingState:binding===null?'UNBOUND':'BOUND',binding,
    bindingRevision:binding?.revision??0,bindingChanged,rootRef:effectiveRootRef??null,
    workspace:{rootRef:effectiveRootRef??null,label},workspaceRoot,guidance,
  }
}

// Client-safe view: strips the internal local filesystem path so only aliases/references cross the wire.
export function importScopeView(res:ResolvedImportScope):ScopeResolutionView{
  return {
    scope:res.scope,bindingState:res.bindingState,binding:res.binding,bindingChanged:res.bindingChanged,
    rootRef:res.rootRef,workspace:{rootRef:res.workspace.rootRef,label:res.workspace.label},guidance:res.guidance,
  }
}

// Cancellation is pure: it never calls a port and leaves the project binding exactly as it was.
export function cancelImportScope(res:ResolvedImportScope):{cancelled:true,binding:Binding|null,scope:Scope}{
  return {cancelled:true,binding:res.binding,scope:res.scope}
}

// Confine a relative read path inside an already verified workspace root (lexical + realpath when present).
export function assertWorkspaceContainment(workspaceRoot:string,relativePath:string):string{
  try{
    const real=realpathSync.native(workspaceRoot)
    if(typeof relativePath!=='string')throw new Error('bad path')
    // Canonical relative convention uses '/': backslashes are separators, never literal POSIX filename chars.
    const rel=relativePath.replace(/\\/g,'/')
    if(!rel||isAbsolute(rel)||rel.startsWith('/')||/^[A-Za-z]:/.test(rel)
      ||rel.includes('://')||/[\x00-\x1f]/.test(rel))throw new Error('bad path')
    const target=resolve(real,rel)
    if(!insideRoot(real,target))throw new Error('escape')
    if(existsSync(target)&&!insideRoot(real,realpathSync.native(target)))throw new Error('symlink escape')
    return target
  }catch{
    throw new Refusal(422,'PATH_OUT_OF_SCOPE',{path:'path'})
  }
}
