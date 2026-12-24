// The composition root of the host. Every dependency enters here as a port: the host itself opens
// no socket, reads no environment variable and calls no network, so a first start without a model
// can log in. I01 maps HTTP onto `handle` and takes this file over for the production wiring.
import type {Accounts,ApprovedRoots,Clock,Context,Failure,Id,Ids,Log,Method,Projects,Repositories,Reply,Request,
  Sessions} from './ports/index.ts'
import {Invalid,Refusal,SourceUnavailable,need,opaqueId,read} from './ports/index.ts'
import {createProjects} from './projects/index.ts'
import type {ProjectService} from './projects/index.ts'
import {createSessions,originOf,scryptHasher} from './session/index.ts'
import type {Hasher,SessionService} from './session/index.ts'

export type Ports={clock:Clock,ids:Ids,log:Log,accounts:Accounts,sessions:Sessions,projects:Projects,
  repositories:Repositories,approvedRoots:ApprovedRoots}
export type HostOptions={origin:string,sessionTtlSeconds?:number,hasher?:Hasher,mount?:(sessions:SessionService)=>readonly Step[]}
export type Host={
  // What I01 registers: one entry per method and path.
  routes:readonly {method:Method,path:string}[]
  handle(request:Request):Promise<Reply>
}

const SESSION_TTL=12*60*60
const RETRY='retry' as Id
export type Step={method:Method,path:string,pattern:RegExp,run:(ctx:Context,arg:string)=>Promise<Reply>}

function steps(projects:ProjectService,sessions:SessionService):Step[] {
  const part='([^/]+)',project=`^/api/v1/projects/${part}`
  return [
    {method:'GET',path:'/api/v1/session',pattern:/^\/api\/v1\/session$/,run:ctx=>sessions.read(ctx)},
    {method:'POST',path:'/api/v1/session',pattern:/^\/api\/v1\/session$/,run:ctx=>sessions.open(ctx)},
    {method:'DELETE',path:'/api/v1/session',pattern:/^\/api\/v1\/session$/,run:ctx=>sessions.close(ctx)},
    {method:'GET',path:'/api/v1/operations/{operationId}',pattern:new RegExp(`^/api/v1/operations/${part}$`),
      run:(ctx,id)=>projects.operation(ctx,id)},
    {method:'GET',path:'/api/v1/projects',pattern:/^\/api\/v1\/projects$/,run:ctx=>projects.listProjects(ctx)},
    {method:'POST',path:'/api/v1/projects',pattern:/^\/api\/v1\/projects$/,run:ctx=>projects.createProject(ctx)},
    {method:'GET',path:'/api/v1/projects/{projectId}/versions',pattern:new RegExp(`${project}/versions$`),
      run:(ctx,projectId)=>projects.listVersions(ctx,projectId)},
    {method:'POST',path:'/api/v1/projects/{projectId}/versions',pattern:new RegExp(`${project}/versions$`),
      run:(ctx,projectId)=>projects.createVersion(ctx,projectId)},
    {method:'POST',path:'/api/v1/projects/{projectId}/bindings',pattern:new RegExp(`${project}/bindings$`),
      run:(ctx,projectId)=>projects.bindProject(ctx,projectId)},
  ]
}

export function createHost(ports:Ports,options:HostOptions):Host {
  const origin=originOf(options.origin)
  const sessions=createSessions(ports,{origin,ttlSeconds:options.sessionTtlSeconds??SESSION_TTL,
    hasher:options.hasher??scryptHasher()})
  const projects=createProjects({clock:ports.clock,ids:ports.ids,log:ports.log,projects:ports.projects,
    repositories:ports.repositories,approvedRoots:ports.approvedRoots,sessions})
  const table=[...steps(projects,sessions),...options.mount?.(sessions)??[]]
  if(new Set(table.map(x=>x.method+' '+x.path)).size!==table.length)throw Error('DUPLICATE_ROUTE')

  // The identifier a path carried, judged as the contract judges an id. A segment that decodes to
  // a slash is a route, not an identifier.
  function pathId(value:string):Id {
    const parsed=read(()=>{
      let text=''
      try{text=decodeURIComponent(value)}catch{throw new Invalid('path')}
      const id=opaqueId(text,'path')
      need(!text.includes('/'),'path')
      return id
    })
    if(!parsed.ok)throw new Refusal(422,'INVALID_INPUT',{path:'path'})
    return parsed.value
  }
  async function dispatch(ctx:Context):Promise<Reply> {
    for(const step of table) {
      if(step.method!==ctx.request.method)continue
      const matched=step.pattern.exec(ctx.request.path)
      if(!matched)continue
      // A path segment is percent-decoded once, then judged; an id never contains a slash.
      const arg=matched[1]===undefined?'':pathId(matched[1])
      return step.run(ctx,arg)
    }
    // An unknown route and an unknown object read the same.
    throw new Refusal(404,'NOT_FOUND')
  }
  function refused(error:unknown):Refusal {
    if(error instanceof Refusal)return error
    // A source that cannot be reached is the one failure the caller may retry. Anything else is
    // the host's own and is not described to the caller.
    if(error instanceof SourceUnavailable)return new Refusal(503,'SOURCE_UNAVAILABLE',{retryable:true,actions:[RETRY]})
    return new Refusal(500,'INTERNAL')
  }

  return {
    routes:table.map(({method,path})=>({method,path})),
    async handle(request:Request):Promise<Reply> {
      const traceId=ports.ids.next()
      const ctx:Context={request,traceId}
      let status=0,code:string|undefined,cause:string|undefined
      try{
        const reply=await dispatch(ctx)
        status=reply.status
        return reply
      }catch(error){
        const refusal=refused(error)
        status=refusal.status
        code=refusal.code
        if(!(error instanceof Refusal)&&!(error instanceof SourceUnavailable))
          cause=error instanceof Error?error.name:'unknown'
        const body:Failure={error:{code:refusal.code,traceId,retryable:refusal.retryable,actions:refusal.actions}}
        if(refusal.path!==undefined)body.error.path=refusal.path
        return {status,body}
      }finally{
        // The record of a request: what was asked, who asked and how it was answered. A header, a
        // cookie, a token or a body never reaches it; an unexpected failure leaves its kind only.
        ports.log.write({traceId,method:request.method,path:request.path,status,
          ...(code===undefined?{}:{code}),...(ctx.actor===undefined?{}:{actor:ctx.actor}),
          ...(cause===undefined?{}:{cause})})
      }
    },
  }
}
