// The shell: what happens between the page and the host, in order, with nothing of the host trusted
// further than the contract checks it. Every read is bound to the generation it left under and to the
// scope it was asked for; leaving a scope or a session supersedes what was on its way. Signing in,
// signing out, the catalogue, the selection and the location are kept in step here, so a page only
// ever shows what the host said about what is selected now.
import {parseRead} from '../../../../packages/tally-contracts/src/index.ts'
import type {Read,Scope} from '../../../../packages/tally-contracts/src/index.ts'
import {createCatalog} from '../client/catalog.ts'
import type {ProjectRef} from '../client/catalog.ts'
import type {Failure,Http,HttpResult} from '../client/http.ts'
import {granted,scopeKey,selectionScope} from '../client/keys.ts'
import type {Selection} from '../client/keys.ts'
import {createReads} from '../client/reads.ts'
import type {Reads} from '../client/reads.ts'
import {createSession,entryOf} from '../client/session.ts'
import type {Route} from './route-port.ts'
import type {RoutePort} from './route-port.ts'
import {sameRoute} from './route-port.ts'
import {initial,reduce} from './state.ts'
import type {Action,ShellState} from './state.ts'

export type Shell={
  sessionFailure?(failure:Failure):boolean
  getState():ShellState
  subscribe(listener:()=>void):()=>void
  // Read the session and, with it, the catalogue; follow the location from then on.
  start():void
  login(name:string,password:string,firstRun?:boolean):Promise<void>
  logout():Promise<void>
  // Ask again for what could not be read: the session, the catalogue, or the versions of the project.
  retry():void
  selectProject(projectId:string|null):Promise<void>
  selectVersion(versionId:string|null):Promise<void>
  // Read a page for what is selected now. Applies only if nothing superseded it and the page names
  // the scope it was asked for (or, for a global page, a global scope). Says whether it applied.
  read<T>(key:string,load:(selection:Selection)=>Promise<HttpResult<Read<T>>>,options?:{expect?:'selection'|'global'}):Promise<boolean>
  // Unsubmitted work, kept for its own object.
  setDraft(objectKey:string,value:unknown):void
  clearDraft(objectKey:string):void
  // A confirmation is armed for one object and one action in one scope, and is used once there.
  arm(objectKey:string,action:string):void
  confirm(objectKey:string,action:string):boolean
  // Whether the host allowed the action on the scope that is selected, and the contract keeps it there.
  allowed(action:string):boolean
  // Move to a page, keeping the selection unless the route names another.
  navigate(route:Route):void
}
export type ShellDeps={http:Http,routePort:RoutePort,reads?:Reads}

const VERSIONS='catalog:versions'
type Loader=(selection:Selection)=>Promise<HttpResult<Read<unknown>>>
const BAD_REPLY:Failure={kind:'bad-reply',code:'BAD_REPLY'}
const OFFLINE:Failure={kind:'offline',code:'OFFLINE',retryable:true,actions:['retry']}
// A selection stands for the global scope or for a project with or without a version.
const sameScope=(a:Scope,b:Scope):boolean=>
  a.kind===b.kind&&(a.kind!=='PROJECT'||b.kind!=='PROJECT'||(a.projectId===b.projectId&&a.versionId===b.versionId))
// A client that throws reached nothing.
const caught=():HttpResult<never>=>({ok:false,failure:OFFLINE})

export function createShell(deps:ShellDeps):Shell{
  const http=deps.http,routePort=deps.routePort,reads=deps.reads??createReads()
  const session=createSession(http),catalog=createCatalog(http)
  let state:ShellState=initial(routePort.current())
  const listeners=new Set<()=>void>()
  // The reads on their way, to be superseded when a scope or a session is left.
  const onTheWay=new Set<string>()
  // The latest loader of each read key, so that what failed can be asked for again.
  const loaders=new Map<string,{load:Loader,options:{expect?:'selection'|'global'}}>()
  let loggingIn=false

  const emit=()=>{for(const listener of [...listeners])listener()}
  const dispatch=(action:Action)=>{
    const before=state
    state=reduce(state,action)
    if(state!==before)emit()
  }
  const signedIn=()=>state.session.phase==='signed-in'
  const leave=()=>{reads.invalidate(...onTheWay);onTheWay.clear()}

  // An answer that says the session is gone ends it, with the repair the host names.
  const ended=(failure:Failure):boolean=>{
    if(state.session.phase==='signed-in'&&failure.kind==='http'&&failure.status===401){
      dispatch({type:'SESSION_MISSING',entry:entryOf(failure)??'login'})
      return true
    }
    return false
  }

  const checkSession=async()=>{
    dispatch({type:'SESSION_CHECKING'})
    const result=await session.read().catch(caught)
    if(state.session.phase!=='checking')return
    if(!result.ok){
      if(result.failure.kind==='offline')dispatch({type:'SESSION_OFFLINE'})
      else if(result.failure.kind==='http'&&result.failure.status===401)
        dispatch({type:'SESSION_MISSING',entry:entryOf(result.failure)??'login'})
      else dispatch({type:'SESSION_UNAVAILABLE',failure:result.failure})
      return
    }
    dispatch({type:'SESSION_OPENED',session:result.value})
    await loadCatalog()
  }

  const loadCatalog=async()=>{
    dispatch({type:'CATALOG_LOADING'})
    const result=await catalog.projects().catch(caught)
    if(state.catalog.phase!=='loading')return
    if(!result.ok){
      if(!ended(result.failure))dispatch({type:'CATALOG_FAILED',failure:result.failure})
      return
    }
    dispatch({type:'CATALOG_LOADED',projects:result.value.data})
    await restore(state.route)
  }

  const loadVersions=async(projectId:string)=>{
    const own=reads.begin(VERSIONS)
    onTheWay.add(VERSIONS)
    dispatch({type:'VERSIONS_LOADING',projectId})
    const result=await catalog.versions(projectId).catch(caught)
    if(reads.current(VERSIONS)!==own)return
    if(!result.ok){
      if(!ended(result.failure)){
        dispatch({type:'VERSIONS_FAILED',projectId,failure:result.failure})
        settleLocation()
      }
      return
    }
    dispatch({type:'VERSIONS_LOADED',projectId,versions:result.value.data})
    // The page says what the subject may do on the project: it counts for that scope alone.
    const scope=scopeKey(result.value.scope)
    dispatch({type:'READ_STARTED',key:VERSIONS,generation:own,scope})
    dispatch({type:'READ_APPLIED',key:VERSIONS,generation:own,scope,value:result.value as Read<unknown>})
    // A location that named a version of the project was waiting for these; it is judged now.
    if(state.route.projectId===projectId&&state.route.versionId!==undefined&&state.route.versionId!==state.selection.versionId)
      await selectVersion(holds(state.route.versionId)?state.route.versionId:null)
    settleLocation()
  }

  const visible=(projectId:string):boolean=>state.catalog.projects.some((project:ProjectRef)=>project.projectId===projectId)
  // The versions of the project chosen are in, so a version of it can be judged; while they are on
  // their way, or failed, it is not judged yet.
  const versionsIn=():boolean=>{
    const {projectId}=state.selection
    return projectId!==null&&!state.catalog.loading&&state.catalog.versionsOf===projectId&&state.catalog.failure===null
  }
  // Whether the project chosen holds the version, by what the host has shown of it.
  const holds=(versionId:string):boolean=>
    (state.catalog.versions[state.selection.projectId??'']??[]).some(version=>version.versionId===versionId)

  // The location names what is selected and nothing else. What it names and is not selected, once the
  // host has shown what there is to select, is taken out of it.
  const settleLocation=()=>{
    const {route}=state
    if(!signedIn()||state.catalog.phase!=='ready')return
    const {projectId,versionId}=state.selection
    if(projectId!==null&&!versionsIn())return
    const resource=route.component&&route.projectId===projectId&&route.versionId===versionId?
      {component:route.component,...(route.release?{release:route.release}:{})}:{}
    // Keep continuity repoId/ref only while the location and selection name the same project.
    const contScope=projectId!==null&&route.projectId===projectId?{
      ...(route.repoId?{repoId:route.repoId}:{}),...(route.ref?{ref:route.ref}:{}),
    }:{}
    const named:Route={page:route.page,...resource,...contScope,...(route.taskId&&route.projectId===projectId&&route.versionId===versionId?{taskId:route.taskId}:{}),...(projectId===null?{}:{projectId}),...(versionId===null?{}:{versionId})}
    if(!sameRoute(named,route))routePort.open(named)
    else if(state.returnTo)dispatch({type:'ROUTE_CHANGED',route:named})
  }

  const selectProject=(projectId:string|null):Promise<void>=>{
    if(!signedIn())return Promise.resolve()
    if(projectId!==null&&!visible(projectId))return Promise.resolve()
    if(state.selection.projectId===projectId)return Promise.resolve()
    leave()
    dispatch({type:'SELECT_PROJECT',projectId})
    if((state.route.projectId??null)!==projectId)routePort.open({page:state.route.page,...(projectId===null?{}:{projectId})})
    return projectId===null?Promise.resolve():loadVersions(projectId)
  }

  const selectVersion=(versionId:string|null):Promise<void>=>{
    if(!signedIn())return Promise.resolve()
    const {projectId}=state.selection
    if(projectId===null)return Promise.resolve()
    if(versionId!==null&&!holds(versionId))return Promise.resolve()
    if(state.selection.versionId===versionId)return Promise.resolve()
    leave()
    dispatch({type:'SELECT_VERSION',versionId})
    if((state.route.projectId??null)!==projectId||(state.route.versionId??null)!==versionId)
      routePort.open({page:state.route.page,projectId,...(versionId===null?{}:{versionId}),
        ...(state.route.repoId?{repoId:state.route.repoId}:{}),...(state.route.ref?{ref:state.route.ref}:{})})
    return Promise.resolve()
  }

  // A link names a selection. What it names is selected when the host shows it, and as nothing when it
  // does not: a link never leaves another selection in its place. A version is judged by what the host
  // has shown of the project; while the versions are on their way there is nothing to judge it by.
  // This is the link that names another project, and the location the shell comes back to after signing in.
  const restore=async(route:Route)=>{
    const {projectId}=route
    if(projectId!==undefined){
      if(visible(projectId)){if(state.selection.projectId!==projectId)await selectProject(projectId)}
      else if(state.selection.projectId!==null)await selectProject(null)
      if(!sameRoute(state.route,route))return
      if(route.versionId!==undefined&&state.selection.projectId===projectId)
        await selectVersion(holds(route.versionId)?route.versionId:null)
    }
    settleLocation()
  }

  const follow=(route:Route)=>{
    dispatch({type:'ROUTE_CHANGED',route})
    if(!signedIn())return
    if(route.projectId===undefined){
      if(state.selection.projectId!==null)void selectProject(null)
    }else if(route.projectId!==state.selection.projectId)void restore(route)
    else if(route.versionId===undefined){if(state.selection.versionId!==null)void selectVersion(null)}
    else if(route.versionId!==state.selection.versionId)void selectVersion(holds(route.versionId)?route.versionId:null)
    settleLocation()
  }

  const login=async(name:string,password:string,firstRun?:boolean)=>{
    if(loggingIn||state.session.phase!=='anonymous')return
    loggingIn=true
    dispatch({type:'LOGIN_STARTED',name})
    const result=await session.login(firstRun?{name,password,firstRun:true}:{name,password}).catch(caught)
    loggingIn=false
    if(!result.ok){dispatch({type:'LOGIN_FAILED',failure:result.failure});return}
    dispatch({type:'SESSION_OPENED',session:result.value})
    await loadCatalog()
  }

  const logout=async()=>{
    const token=state.session.phase==='signed-in'?state.session.session.csrfToken:undefined
    if(token===undefined)return
    // Whether or not the host answered, the page forgets the session; the cookie is the host's to end.
    await session.logout(token).catch(caught)
    dispatch({type:'SESSION_CLOSED'})
  }

  const read=async<T>(key:string,load:(selection:Selection)=>Promise<HttpResult<Read<T>>>,
    options:{expect?:'selection'|'global'}={}):Promise<boolean>=>{
    if(!signedIn())return false
    const expect=options.expect??'selection'
    const asked=selectionScope(state.selection)
    const scope=expect==='global'?'GLOBAL':scopeKey(asked)
    const own=reads.begin(key)
    onTheWay.add(key)
    loaders.set(key,{load:load as Loader,options})
    dispatch({type:'READ_STARTED',key,generation:own,scope})
    // A loader may answer at once; it is awaited all the same, and one that throws reached nothing.
    const answer=await (async()=>load(state.selection))().catch(caught)
    // Superseded on the way, or the scope it was asked under was left.
    if(reads.current(key)!==own)return false
    const fail=(failure:Failure)=>{
      if(!ended(failure))dispatch({type:'READ_FAILED',key,generation:own,scope,failure})
      return false
    }
    if(!answer.ok)return fail(answer.failure)
    // The page is read with the contract: its shape, its scope, and what it may allow on that scope.
    const page=parseRead(answer.value,(item:unknown)=>item)
    if(!page.ok)return fail(BAD_REPLY)
    const named=page.value.scope
    const here=expect==='global'
      ?named.kind==='GLOBAL'||named.kind==='VISIBLE_SET'
      :sameScope(named,asked)
    return here?(dispatch({type:'READ_APPLIED',key,generation:own,scope,value:page.value as Read<unknown>}),true)
      :fail({kind:'bad-reply',code:'SCOPE_MISMATCH'})
  }

  let started=false
  return {
    sessionFailure:ended,
    getState:()=>state,
    subscribe(listener){
      listeners.add(listener)
      return ()=>{listeners.delete(listener)}
    },
    start(){
      if(started)return
      started=true
      routePort.subscribe(follow)
      void checkSession()
    },
    login,
    logout,
    retry(){
      if(state.session.phase==='offline'||state.session.phase==='unavailable'){void checkSession();return}
      if(!signedIn())return
      if(state.catalog.phase==='failed'||state.catalog.phase==='idle'){void loadCatalog();return}
      if(state.catalog.failure!==null&&state.selection.projectId!==null)void loadVersions(state.selection.projectId)
      // A page read that failed is asked for again by the loader that asked for it.
      for(const [key,entry] of Object.entries(state.reads)){
        const held=loaders.get(key)
        if(entry.phase==='failed'&&held!==undefined)void read(key,held.load,held.options)
      }
    },
    selectProject,
    selectVersion,
    read,
    setDraft(objectKey,value){dispatch({type:'DRAFT_SET',objectKey,value})},
    clearDraft(objectKey){dispatch({type:'DRAFT_CLEARED',objectKey})},
    arm(objectKey,action){
      if(!signedIn())return
      dispatch({type:'CONFIRM_ARMED',objectKey,action,scope:scopeKey(selectionScope(state.selection))})
    },
    // A confirmation is bound to its object and action, and the state drops it when its scope is left.
    confirm(objectKey,action){
      const held=state.confirmation
      if(held===null||held.objectKey!==objectKey||held.action!==action)return false
      dispatch({type:'CONFIRM_CLEARED'})
      return true
    },
    allowed(action){
      if(!signedIn())return false
      const scope=selectionScope(state.selection)
      return granted(scope,state.allowed[scopeKey(scope)]??[],action)
    },
    navigate(route:Route){
      // The route keeps the selection unless it names another; repoId/ref stay only within the same project.
      const {projectId,versionId}=state.selection
      const next:Route={...route}
      if(next.projectId===undefined&&projectId!==null)next.projectId=projectId
      if(next.versionId===undefined&&versionId!==null&&next.projectId!==undefined)next.versionId=versionId
      const current=routePort.current()
      if(next.projectId!==undefined&&next.projectId!==null&&next.projectId===projectId&&(current.projectId===undefined||current.projectId===next.projectId)){
        if(next.repoId===undefined&&current.repoId!==undefined)next.repoId=current.repoId
        if(next.ref===undefined&&current.ref!==undefined)next.ref=current.ref
      }
      routePort.open(next)
    },
  }
}
