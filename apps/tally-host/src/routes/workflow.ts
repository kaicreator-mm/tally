import {dispatcher} from '../dispatch/index.ts'
import {createPlanner} from '../planning/index.ts'
import {runCli} from '../agent-adapters/index.ts'
import type {Store} from '../storage/index.ts'
import type {Attempts} from '../attempts/index.ts'
import type {Checkpoint} from '../conversations/index.ts'
import {proposePhase} from '../../../../packages/tally-engineering-business/src/phase-plans/index.ts'
import {digest} from '../../../../packages/tally-engineering-business/src/tasks/index.ts'
import {Refusal} from '../ports/index.ts'
import {targetKey} from '../../../../packages/tally-contracts/src/teams/index.ts'
import type {Graph,TaskKey} from '../../../../packages/tally-contracts/src/teams/index.ts'
import {graphDigest} from '../../../../packages/tally-engineering-business/src/impact/index.ts'
import {checkInput} from '../../../../packages/tally-engineering-business/src/workflows/index.ts'
type Flow=Parameters<typeof dispatcher>[1]
type Cli=Parameters<typeof runCli>
type Source=Parameters<typeof createPlanner>
type Services={
 rules?:()=>Parameters<ReturnType<typeof createPlanner>["draftGraph"]>[1],phase:()=>Parameters<typeof proposePhase>,planner?:[Source[1],Source[2],Source[3]],
 dispatch?:Omit<Flow,'outbox'|'start'> & {cli:(id:string)=>[Cli[2],Omit<Cli[3],'archive'>]}
}
export type Context={actor:string,projectId:string,versionId:string,phase:string}
export type Workflows=(c:Context)=>Services|null
const deny=()=>new Refusal(403,'FORBIDDEN')
// Ports are provisioned on the host. The browser may name a scope and a request, never a claim,
// a repository credential, a process command, a policy, a verifier result or an approval.
export function bindWorkflow(db:Store,archive:Attempts,c:Context,s:Services){
 const check=(k:Omit<Context,'actor'>)=>{
  if(k.projectId!==c.projectId||k.versionId!==c.versionId||k.phase!==c.phase)throw deny()
 }
 function propose(){
  const draft=proposePhase(...s.phase())
  if(draft.graph)check(draft.graph)
  return draft
 }
 const [facts,sources,port]=s.planner??[]
 const planner=facts&&sources&&port?createPlanner(db,()=>{
  const f=facts()
  check(f)
  if(f.actor!==c.actor)throw deny()
  return f
 },sources,port):null
 function source(id:string){
  const row=db.select<{body:string}>('SELECT o.body FROM chat_outbox o JOIN chat_thread t ON o.thread=t.id WHERE o.request=? AND t.actor=?',[id,c.actor],1)[0]
  if(!row)return null
  const cp=JSON.parse(row.body) as Checkpoint,t=cp.request?.target
  if(!t)return null
  check(t.kind==='TASK'?t.key:t)
  return cp
 }
 function latest(key:TaskKey){
  check(key)
  return db.select<{id:string}>('SELECT o.request AS id FROM chat_thread t JOIN chat_outbox o ON o.thread=t.id AND o.round=t.round WHERE t.actor=? AND t.target_key=? AND t.last=t.checkpoint',
   [c.actor,targetKey({kind:'TASK',key})],1)[0]?.id
 }
 const pins=new Map<string,{revision:number,graph:string,node:string,observe:boolean,facts?:string}>()
 const inFlight=new Set(['RESERVED','UNKNOWN','RUNNING','TIMEOUT_PENDING','START_REQUESTED','UNRESOLVED','PAUSED'])
 // Preview has no reservation or write side effects. Dispatch repeats all authorization checks.
 function preview(graph:Graph,reviewed:boolean){
  check(graph)
  pins.clear()
  const pin=graphDigest(graph)
  return Object.fromEntries(graph.nodes.map(node=>{
   const id=latest(node.key),d=s.dispatch
   const blocked=(reason:string,state='BLOCKED')=>[node.key.taskId,{state,ready:false,reviewed,gaps:[reason]}] as const
   if(!id||!d||!reviewed)return blocked(!reviewed?'REVIEW':!d?'RUN_AUTHORITY':'NO_REQUEST')
   try{
    const cp=source(id)
    if(!cp||cp.state!=='REQUESTED')return blocked('STALE')
    const edit=db.select<{body:string}>('SELECT body FROM dispatch_changes WHERE id=?',[id],1)[0]
    if(edit?graphDigest(JSON.parse(edit.body).next)!==pin:cp.targetRevision!==graph.revision)return blocked('STALE')
    const seal={revision:graph.revision,graph:pin,node:digest(node)}
    const row=db.select<{body:string}>('SELECT body FROM dispatch_requests WHERE id=?',[id],1)[0]
    if(row){
     const {state}=JSON.parse(row.body)
     if(inFlight.has(state)){
      pins.set(id,{...seal,observe:true})
      return [node.key.taskId,{state,ready:false,reviewed,gaps:['OBSERVE_ONLY'],requestId:id,observe:true}]
     }
     if(!['WAITING','PENDING'].includes(state))return blocked('ALREADY_DISPATCHED',state)
    }
    const f=d.facts(id)
    if(f.revision!==graph.revision||f.graphDigest!==pin||digest(f.proposal.node)!==seal.node||
      !checkInput(f.proposal,f.wire))return blocked('STALE')
    if(!f.reviewed||!f.live||!f.claim||!f.lock||!f.candidate||f.active||f.unknown||!f.dependencies||
      f.confirmed!==f.proposal.digest)return blocked('RUN_AUTHORITY')
    pins.set(id,{...seal,observe:false,facts:digest(f)})
    return [node.key.taskId,{state:'READY',ready:true,reviewed,gaps:[],requestId:id}]
   }catch{return blocked('UNAVAILABLE')}
  }))
 }
 async function run(id:string){
  const d=s.dispatch
  const cp=source(id),target=cp?.request?.target
  if(!d||!cp||cp.state!=='REQUESTED'||target?.kind!=='TASK'||latest(target.key)!==id)throw deny()
  const seal=pins.get(id)
  if(planner&&!seal)throw deny()
  const checked=(request:string)=>{
   const f=structuredClone(d.facts(request))
   if(!seal)return f
   const current=planner?.read()
   if(!seal.observe&&digest(f)!==seal.facts||request!==id||latest(target.key)!==id||f.revision!==seal.revision||f.graphDigest!==seal.graph||
      digest(f.proposal.node)!==seal.node||planner&&(!current?.frozen||!current.review||!current.approval||
      graphDigest(current.graph)!==seal.graph))throw deny()
   return f
  }
  const engine=dispatcher(db,{...d,facts:checked,outbox:source,start:async(r,f)=>{
   if(seal?.observe)throw deny()
   const [approval,io]=d.cli(r.attempt)
   const read=(attempt:string)=>{
    const permit=io.read(attempt)
    if(seal&&digest(checked(id))!==digest(f))throw deny()
    if(attempt!==r.attempt||permit.claim.subject!==c.actor||permit.claim.requestId!==r.id||
     permit.claim.claimId!==f.claim||permit.operationId!==r.operation||digest(permit.proposal)!==digest(f.proposal))throw deny()
    return permit
   }
   const x=await runCli(r.attempt,f.wire,approval,{...io,read,archive})
   return {id:x.id,state:x.state}
  }})
  const old=engine.get(id)
  if(seal?.observe&&(!old||!inFlight.has(old.state)))throw deny()
  if(seal&&!seal.observe){
   try{checked(id)}catch{return {id,state:'WAITING',reason:'STALE'}}
  }
  return engine.dispatchOne(id)
 }
 return {propose,planner,run,preview}
}
