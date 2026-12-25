// R8.1 C07 web transport adapters and explicit channel router (plain .ts, no JSX, browser-safe).
// Commands and ordinary conversation are explicitly separated:
// - routeComposerSubmit(mode:'chat') calls the original conversation append and never continuity/next.
// - routeComposerSubmit(mode:'project-command') calls continuity/next and never appends chat text.
// - Paste is data: routeComposerSubmit with via:'paste' returns null without calling either transport.
import {buildProjectNextRequest,parseProjectNextResult} from '../../../../../../packages/tally-engineering-business/src/continuity/intent.ts'
import type {ProjectNextRequest,ProjectNextResult} from '../../../../../../packages/tally-engineering-business/src/continuity/intent.ts'
import {createHttpHandoffPorts} from '../task-detail/handoff.ts'
import type {HttpLike,FetchLike,HandoffClientPorts} from '../task-detail/handoff.ts'

export type ProjectActionClientPorts={
  next?:((input:ProjectNextRequest)=>Promise<unknown>)|((input:Record<string,unknown>)=>Promise<unknown>)
  handoff?:HandoffClientPorts
}

export type ProjectActionHttpOptions={
  http?:HttpLike
  fetchLike?:FetchLike
  baseUrl?:string
  csrfToken?:string
}

const isObj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!(Array.isArray(v))

function unwrapShellHttpResult(res:unknown):unknown{
  if(isObj(res)&&res.ok===false){
    const failure=isObj(res.failure)?res.failure:{}
    const code=typeof failure.code==='string'?failure.code:'NEXT_HTTP_FAILED'
    throw new Error(code)
  }
  if(isObj(res)&&res.ok===true&&'value' in res)return res.value
  return res
}

function extractCsrf(body:unknown):string|undefined{
  if(!isObj(body))return undefined
  if(typeof body.csrfToken==='string'&&body.csrfToken)return body.csrfToken
  if(isObj(body.session)&&typeof body.session.csrfToken==='string'&&body.session.csrfToken)return body.session.csrfToken
  if(isObj(body.data))return extractCsrf(body.data)
  return undefined
}

function apiRelative(path:string):string{
  return path.startsWith('/api/v1')?path.slice('/api/v1'.length):path
}

export function createHttpProjectActionPorts(options:ProjectActionHttpOptions={}):{next:(input:ProjectNextRequest)=>Promise<ProjectNextResult>,handoff:HandoffClientPorts}{
  const baseUrl=(options.baseUrl??'/api/v1').replace(/\/+$/,'')
  const nextUrl=baseUrl+'/continuity/next'
  let cachedCsrf:string|undefined=options.csrfToken
  let csrfPromise:Promise<string|undefined>|null=null

  const fetchFn:FetchLike=options.fetchLike??(async(url,init)=>{
    if(typeof globalThis.fetch!=='function')throw new Error('FETCH_UNAVAILABLE')
    const r=await globalThis.fetch(url,init)
    return {status:r.status,text:()=>r.text()}
  })

  async function loadCsrf():Promise<string|undefined>{
    if(cachedCsrf)return cachedCsrf
    if(csrfPromise)return csrfPromise
    csrfPromise=(async()=>{
      try{
        if(options.http){
          const raw=unwrapShellHttpResult(await options.http.read('/session'))
          const t=extractCsrf(raw)
          if(t){cachedCsrf=t;return t}
          return undefined
        }
        const r=await fetchFn(baseUrl+'/session',{method:'GET',headers:{},credentials:'same-origin'})
        if(r.status<200||r.status>=300)return undefined
        const text=await r.text()
        const t=extractCsrf(text?JSON.parse(text):undefined)
        if(t)cachedCsrf=t
        return t
      }catch{
        return undefined
      }finally{
        csrfPromise=null
      }
    })()
    return csrfPromise
  }

  const next=async(input:ProjectNextRequest):Promise<ProjectNextResult>=>{
    const token=await loadCsrf()
    if(options.http){
      const raw=await options.http.write(apiRelative(nextUrl),input,token)
      return parseProjectNextResult(unwrapShellHttpResult(raw))
    }
    const headers:Record<string,string>={'content-type':'application/json'}
    if(token!==undefined)headers['x-csrf-token']=token
    const res=await fetchFn(nextUrl,{
      method:'POST',headers,body:JSON.stringify(input),credentials:'same-origin',
    })
    const text=await res.text()
    let parsed:unknown=null
    try{parsed=text?JSON.parse(text):null}catch{parsed=null}
    if(res.status<200||res.status>=300){
      const code=isObj(parsed)&&isObj(parsed.error)&&typeof parsed.error.code==='string'?parsed.error.code:'NEXT_HTTP_'+res.status
      throw new Error(code)
    }
    return parseProjectNextResult(parsed)
  }

  async function resolvedHandoffPorts():Promise<HandoffClientPorts>{
    const token=await loadCsrf()
    return createHttpHandoffPorts({
      ...(options.http?{http:options.http}:{}),
      ...(options.fetchLike?{fetchLike:options.fetchLike}:{}),
      baseUrl,
      ...(token!==undefined?{csrfToken:token}:{}),
    })
  }

  const handoff:HandoffClientPorts={
    create:async input=>(await resolvedHandoffPorts()).create(input),
    read:async query=>(await resolvedHandoffPorts()).read!(query),
  }

  return {next,handoff}
}

// Run a next request through either injected ports or default HTTP ports and validate the envelope.
export async function runProjectNextRequest(ports:ProjectActionClientPorts|undefined,fallback:{next:(input:ProjectNextRequest)=>Promise<ProjectNextResult>},request:ProjectNextRequest):Promise<ProjectNextResult>{
  const custom=ports?.next
  if(custom){
    const raw=await (custom as (input:ProjectNextRequest)=>Promise<unknown>)(request)
    return parseProjectNextResult(raw)
  }
  return fallback.next(request)
}

export type ComposerSubmitRouteOptions<T=unknown>={
  mode:'chat'|'project-command'
  text:string
  via?:'typed'|'key'|'button'|'paste'
  append:(text:string)=>Promise<T>|T
  runNext:(text:string)=>Promise<unknown>|unknown
}

// Explicit separation boundary (pure decision, unit-testable in Node):
// - paste NEVER submits anything and returns null.
// - 'chat' always invokes original conversation append (even if text equals "继续推进").
// - 'project-command' always invokes project next and never appends ordinary chat.
export function routeComposerSubmit<T>(opts:ComposerSubmitRouteOptions<T>):
  null|Promise<{channel:'conversation'|'project-command',value:T|unknown}>{
  if(opts.via==='paste')return null
  if(opts.mode==='chat')return Promise.resolve(opts.append(opts.text)).then(value=>({channel:'conversation',value}))
  return Promise.resolve(opts.runNext(opts.text)).then(value=>({channel:'project-command',value}))
}

export {buildProjectNextRequest}
