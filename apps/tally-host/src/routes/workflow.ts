import {dispatcher} from '../dispatch/index.ts'
import {createPlanner} from '../planning/index.ts'
import {runCli} from '../agent-adapters/index.ts'
import type {Store} from '../storage/index.ts'
import type {Attempts} from '../attempts/index.ts'
import type {Checkpoint} from '../conversations/index.ts'
import {proposePhase} from '../../../../packages/tally-engineering-business/src/phase-plans/index.ts'
import {digest} from '../../../../packages/tally-engineering-business/src/tasks/index.ts'
import {Refusal} from '../ports/index.ts'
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
 async function run(id:string){
  const d=s.dispatch
  if(!d||!source(id))throw deny()
  const engine=dispatcher(db,{...d,outbox:source,start:async(r,f)=>{
   const [approval,io]=d.cli(r.attempt)
   const read=(attempt:string)=>{
    const permit=io.read(attempt)
    if(attempt!==r.attempt||permit.claim.subject!==c.actor||permit.claim.requestId!==r.id||
     permit.claim.claimId!==f.claim||permit.operationId!==r.operation||digest(permit.proposal)!==digest(f.proposal))throw deny()
    return permit
   }
   const x=await runCli(r.attempt,f.wire,approval,{...io,read,archive})
   return {id:x.id,state:x.state}
  }})
  return engine.dispatchOne(id)
 }
 return {propose,planner,run}
}
