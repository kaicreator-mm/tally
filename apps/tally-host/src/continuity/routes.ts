// R8.1 C06 continuity HTTP route bindings onto the formal Host composition (routes/index.ts mount).
// Authentication, session/CSRF, origin, project/version/repo authorization and input whitelists run
// inside service.ts (and C04/C05 services). Handlers never catch Refusal into ad-hoc bodies: entry.ts
// formats every Refusal with existing status, error.code, traceId, retryable, actions and path.
import type {Context,Method,Request} from '../ports/index.ts'
import {Refusal} from '../ports/index.ts'
import type {Step} from '../entry.ts'
import type {Store} from '../storage/store.ts'
import type {SessionService} from '../session/index.ts'
import type {Projects} from '../ports/index.ts'
import type {ContinuityService} from './service.ts'
import {createContinuityNextService} from './next.ts'
import type {ContinuityNextService,ContinuityNextPorts,ContinuityNextOptions} from './next.ts'
import {createContinuityFeedbackService,CONTINUITY_FEEDBACK_ROUTE_PATHS} from './feedback.ts'
import type {ContinuityFeedbackService,ContinuityFeedbackPorts,ContinuityFeedbackOptions} from './feedback.ts'
import {createMaterialIntakeService} from './material-service.ts'
import {materialRoutes} from './material-routes.ts'

export type ContinuityNextHandler=((ctx:Context,input:unknown)=>Promise<unknown>)|Pick<ContinuityNextService,'next'>

export type ContinuityRoutesDeps={
  service:ContinuityService
  // C07 next (model-free, read-only). Production composition passes {service} and the default next
  // service reuses C06 confirmed state; tests/CLI composition may inject nextPorts or a custom next.
  next?:ContinuityNextHandler
  nextPorts?:Omit<ContinuityNextPorts,'service'>
  nextOptions?:ContinuityNextOptions
  // R8.1 C11 experience & Element feedback (optional injection; production {service} shape works too).
  feedback?:ContinuityFeedbackService
  feedbackPorts?:Omit<ContinuityFeedbackPorts,'service'>
  feedbackOptions?:ContinuityFeedbackOptions
  store?:Store
  sessions?:Pick<SessionService,'live'|'writer'>
  projects?:Pick<Projects,'find'|'versions'|'access'>
}

export const CONTINUITY_ROUTE_PATHS=[
  '/api/v1/continuity/preview',
  '/api/v1/continuity/inventory',
  '/api/v1/continuity/apply',
  '/api/v1/continuity/state',
  '/api/v1/continuity/handoff',
  '/api/v1/continuity/receipt',
  '/api/v1/continuity/restore',
  '/api/v1/continuity/next',
] as const

export {CONTINUITY_FEEDBACK_ROUTE_PATHS}

function queryOf(ctx:Context):Record<string,string>{
  const q=(ctx.request as Request&{query?:Record<string,string>}).query
  if(q&&typeof q==='object')return q
  const at=ctx.request.path.indexOf('?')
  if(at<0)return {}
  try{return Object.fromEntries(new URLSearchParams(ctx.request.path.slice(at+1)))}catch{return {}}
}

export function continuityRoutes(deps:ContinuityRoutesDeps):Step[]{
  const {service}=deps
  const customNext=deps.next
  const runNext:((ctx:Context,input:unknown)=>Promise<unknown>)=customNext
    ?(typeof customNext==='function'?customNext:(ctx,input)=>customNext.next(ctx,input))
    :(()=>{
      const svc=createContinuityNextService({service,...(deps.nextPorts??{})},deps.nextOptions??{})
      return (ctx,input)=>svc.next(ctx,input)
    })()
  const feedback:ContinuityFeedbackService=deps.feedback??createContinuityFeedbackService({
    service,
    ...(deps.feedbackPorts??{}),
    ...(deps.store?{store:deps.store}:{}),
    ...(deps.sessions?{sessions:deps.sessions}:{}),
    ...(deps.projects?{projects:deps.projects}:{}),
  },deps.feedbackOptions??{})
  const exact=(method:Method,path:string,run:Step['run']):Step=>({
    method,path,pattern:new RegExp('^'+path.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$'),run,
  })
  const baseSteps:Step[]=[
    exact('POST','/api/v1/continuity/next',async ctx=>({status:200,body:await runNext(ctx,ctx.request.body??{})})),
    exact('POST','/api/v1/continuity/preview',async ctx=>({status:200,body:await service.preview(ctx,ctx.request.body??{})})),
    exact('GET','/api/v1/continuity/preview',async ctx=>{
      if(typeof service.getPreview!=='function')throw new Refusal(503,'PREVIEW_DETAIL_UNAVAILABLE')
      return {status:200,body:await service.getPreview(ctx,queryOf(ctx))}
    }),
    exact('POST','/api/v1/continuity/inventory',async ctx=>{
      if(typeof service.inventory!=='function')throw new Refusal(503,'INVENTORY_PORT_UNAVAILABLE')
      return {status:200,body:await service.inventory(ctx,ctx.request.body??{})}
    }),
    exact('POST','/api/v1/continuity/apply',async ctx=>({status:200,body:await service.apply(ctx,ctx.request.body??{})})),
    exact('GET','/api/v1/continuity/state',async ctx=>({status:200,body:await service.state(ctx,queryOf(ctx))})),
    exact('POST','/api/v1/continuity/handoff',async ctx=>({status:200,body:await service.handoff(ctx,ctx.request.body??{})})),
    exact('GET','/api/v1/continuity/handoff',async ctx=>{
      const found=await service.getHandoff(ctx,queryOf(ctx))
      if(!found)throw new Refusal(404,'NOT_FOUND')
      return {status:200,body:found}
    }),
    exact('POST','/api/v1/continuity/receipt',async ctx=>({status:200,body:await service.receipt(ctx,ctx.request.body??{})})),
    exact('GET','/api/v1/continuity/receipt',async ctx=>({status:200,body:await service.receiptClues(ctx,queryOf(ctx))})),
    exact('POST','/api/v1/continuity/restore',async ctx=>({status:200,body:await service.restore(ctx,ctx.request.body??{})})),
    exact('GET','/api/v1/continuity/apply',async ctx=>({status:200,body:await service.getApplyReceipt(ctx,queryOf(ctx))})),
    exact('POST','/api/v1/continuity/feedback',async ctx=>({status:200,body:await feedback.record(ctx,ctx.request.body??{})})),
    exact('GET','/api/v1/continuity/feedback',async ctx=>({status:200,body:await feedback.summary(ctx,queryOf(ctx))})),
    exact('POST','/api/v1/continuity/feedback/summary',async ctx=>({status:200,body:await feedback.summary(ctx,ctx.request.body??{})})),
    exact('GET','/api/v1/continuity/feedback/export',async ctx=>({status:200,body:await feedback.exportCandidates(ctx,queryOf(ctx))})),
    exact('POST','/api/v1/continuity/feedback/export',async ctx=>({status:200,body:await feedback.exportCandidates(ctx,ctx.request.body??{})})),
  ]
  if(deps.store&&deps.projects){
    const materialService=createMaterialIntakeService({
      store:deps.store,projects:deps.projects,
      ...(deps.sessions?{sessions:deps.sessions}:{}),continuityService:service,
    },{})
    baseSteps.push(...materialRoutes({service:materialService}))
  }
  return baseSteps
}
