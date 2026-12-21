// Shared helpers for the W01 tests: where the web app is, how its modules are loaded, a scripted host
// client whose answers can be held back and released, an in-memory route port, and the shapes the host
// answers with. Every value is test input.
import {dirname,join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'

export const root=join(dirname(fileURLToPath(import.meta.url)),'../../../..')
export const web=join(root,'apps/tally-web')
const at=path=>pathToFileURL(path).href
export const shellModule=async()=>await import(at(join(web,'src/shell/index.ts')))
export const clientModule=async name=>await import(at(join(web,'src/client',name+'.ts')))
export const i18nModule=async()=>await import(at(join(web,'src/i18n/v220/W01/index.ts')))

// Let queued promises and their continuations run.
export const settle=async(rounds=8)=>{for(let round=0;round<rounds;round++)await new Promise(resolve=>setImmediate(resolve))}

export const deferred=()=>{
  const held={}
  held.promise=new Promise((resolve,reject)=>{held.resolve=resolve;held.reject=reject})
  return held
}
export const ok=(value,status=200)=>({ok:true,value,status})
export const failed=(status,code,extra={})=>({ok:false,failure:{kind:'http',status,code,traceId:'trace-1',retryable:false,actions:[],...extra}})
export const offline=()=>({ok:false,failure:{kind:'offline',code:'OFFLINE',retryable:true,actions:['retry']}})

// The client as the shell sees it. A route answers with a value, or with a function that returns a
// promise, so a test can hold an answer back and release it after a later one.
export function fakeHttp(){
  const routes=new Map(),calls=[]
  const answer=(method,path)=>{
    const route=routes.get(method+' '+path)
    if(route===undefined)throw Error('no route for '+method+' '+path)
    return typeof route==='function'?route():route
  }
  return {
    calls,
    on(method,path,route){routes.set(method+' '+path,route)},
    has(method,path){return routes.has(method+' '+path)},
    async read(path){calls.push(['GET',path]);return answer('GET',path)},
    async write(path,body,csrf,method='POST'){calls.push([method,path,body,csrf]);return answer(method,path)},
  }
}

export const readOf=(scope,data,allowedActions=[])=>({data,scope,revision:1,observedAt:'2026-12-21T00:00:00.000Z',
  completeness:{status:'complete'},allowedActions})
export const project=(projectId,name=projectId)=>({projectId,name,revision:1,access:'write',binding:null})
export const version=(versionId,canonicalVersion=versionId)=>({versionId,canonicalVersion,revision:1})
export const session=(name='alice',over={})=>({sessionId:'session-1',accountId:'account-1',name,roles:['owner'],
  csrfToken:'csrf-1',expiresAt:'2026-12-22T00:00:00.000Z',...over})
export const projectsRead=(...ids)=>readOf({kind:'VISIBLE_SET'},ids.map(id=>project(id)))
export const versionsRead=(projectId,...ids)=>readOf({kind:'PROJECT',projectId,versionId:null},ids.map(id=>version(id)),
  ['bindProject','createVersion'])
export const P_Q=projectsRead('p','q')

// An in-memory route port: the same shape as the hash port, without a window.
export async function fakeRoutePort(hash=''){
  const {parseLocation,formatLocation}=await shellModule()
  const listeners=new Set()
  const port={
    get hash(){return hash},
    current:()=>parseLocation(hash),
    open(route){hash=formatLocation(route);const next=parseLocation(hash);for(const listener of listeners)listener(next)},
    subscribe(listener){listeners.add(listener);return ()=>listeners.delete(listener)},
  }
  return port
}

// A shell that is signed in with two visible projects, at the workbench. `before` registers routes
// the first reads need, which a link makes the shell ask for as soon as it signs in.
export async function signedIn({hash='',http=fakeHttp(),sessionReply=ok({session:session()}),before}={}){
  http.on('GET','/session',sessionReply)
  http.on('GET','/projects',ok(P_Q))
  if(before)before(http)
  const routePort=await fakeRoutePort(hash)
  const {createShell}=await shellModule()
  const app=createShell({http,routePort})
  app.start()
  await settle()
  return {app,http,routePort}
}
