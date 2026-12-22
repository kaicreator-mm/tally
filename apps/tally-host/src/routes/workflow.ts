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
import type {Graph,Patch,TaskKey} from '../../../../packages/tally-contracts/src/teams/index.ts'
import {graphDigest} from '../../../../packages/tally-engineering-business/src/impact/index.ts'
import {checkInput} from '../../../../packages/tally-engineering-business/src/workflows/index.ts'
type Flow=Parameters<typeof dispatcher>[1]
type Cli=Parameters<typeof runCli>
type Source=Parameters<typeof createPlanner>
type Services={
 rules?:()=>Parameters<ReturnType<typeof createPlanner>["draftGraph"]>[1],phase:()=>Parameters<typeof proposePhase>,planner?:[Source[1],Source[2],Source[3]],
 specs?:(change:Patch)=>Graph['nodes'],
 pause?:(command:Readonly<{requestId:string,attempt:string,operation:string,claim:string,revision:number}>,fence:Readonly<{id:string,generation:number}>)=>Promise<{requestId:string,attempt:string,state:'PAUSE_REQUESTED'|'PAUSED'}>
 dispatch?:Omit<Flow,'outbox'|'start'> & {cli:(id:string)=>[Cli[2],Omit<Cli[3],'archive'>]}
}
export type Context={actor:string,projectId:string,versionId:string,phase:string}
export type Workflows=(c:Context)=>Services|null
const deny=()=>new Refusal(403,'FORBIDDEN')
// Ports are provisioned on the host. The browser may name a scope and a request, never a claim,
// a repository credential, a process command, a policy, a verifier result or an approval.
export function bindWorkflow(db:Store,archive:Attempts,c:Context,s:Services,allowed?:(cp:Checkpoint)=>boolean){
 // The checkpoint is immutable. Recheck current authority when a dependency clears.
 function eligible(cp:Checkpoint){
  return cp.state==='REQUESTED'||(cp.state==='WAITING'&&cp.reason==='DEPENDENCY'&&allowed?.(cp)===true)
 }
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
    if(!cp||!eligible(cp))return blocked('STALE')
    const edit=db.select<{body:string}>('SELECT body FROM dispatch_changes WHERE id=?',[id],1)[0]
    if(edit?graphDigest(JSON.parse(edit.body).next)!==pin:cp.targetRevision!==graph.revision)return blocked('STALE')
    const seal={revision:graph.revision,graph:pin,node:digest(node)}
    const row=db.select<{body:string}>('SELECT body FROM dispatch_requests WHERE id=?',[id],1)[0]
    if(row){
     const {state}=JSON.parse(row.body)
     if(inFlight.has(state)){
      pins.set(id,{...seal,observe:true})
      return [node.key.taskId,{state,ready:false,reviewed,gaps:['OBSERVE_ONLY'],requestId:id,observe:true,canPause:state==='RUNNING'&&!!s.pause}]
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
  if(!d||!cp||!eligible(cp)||target?.kind!=='TASK'||latest(target.key)!==id)throw deny()
  const seal=pins.get(id)
  if(planner&&!seal)throw deny()
  const checked=(request:string)=>{
   const f=structuredClone(d.facts(request))
   if(!seal)return f
   const current=planner?.read()
   if(!seal.observe&&(!eligible(cp)||digest(f)!==seal.facts)||request!==id||latest(target.key)!==id||f.revision!==seal.revision||f.graphDigest!==seal.graph||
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
 function patch(plan:NonNullable<ReturnType<NonNullable<typeof planner>['read']>>){
  const {projectId,versionId,phase}=c
  const key=targetKey({kind:'DAG',projectId,versionId,phase} as Parameters<typeof targetKey>[0])
  const row=db.select<{id:string}>(`SELECT o.request AS id FROM chat_thread t JOIN chat_outbox o ON t.id=o.thread AND t.round=o.round
   WHERE t.actor=? AND t.target_key=? AND t.last=t.checkpoint AND NOT EXISTS(SELECT 1 FROM dispatch_requests r WHERE r.id=o.request)`,[c.actor,key],1)[0]
  if(!row)return null
  const id=row.id,cp=source(id),request=cp?.request
  if(!cp||request?.kind!=='applyPatch'||!request.patch||request.target.kind!=='DAG'||cp.targetRevision!==plan.graph.revision)return null
  const change=request.patch,target=request.target
  // A newer proposal replaces only unopened proposals from the same author, thread
  // and revision. Make the exact supersession set part of the displayed decision.
  const prior=db.select<{id:string,body:string}>(
   'SELECT o.request AS id,o.body FROM chat_outbox o JOIN chat_thread t ON t.id=o.thread '+
   'WHERE t.actor=? AND t.target_key=? AND o.round<t.round AND o.thread=? AND NOT EXISTS '+
   '(SELECT 1 FROM dispatch_requests r WHERE r.id=o.request) ORDER BY o.round',
   [c.actor,key,request.conversationId],10000)
  if(prior.length===10000)throw deny()
  const earlier=prior.flatMap(row=>{
   const previous=JSON.parse(row.body) as Checkpoint,r=previous.request
   if(r?.kind!=='applyPatch'||r.conversationId!==request.conversationId||previous.targetRevision!==cp.targetRevision||
     r.requestId!==row.id||digest(r.target)!==digest(target))return []
   return [{id:row.id,source:digest(previous)}]
  })
  const pin=digest({id,source:digest(cp),base:plan.digest,earlier})
  const diff={digest:pin,changes:[JSON.stringify(change),...earlier.map(x=>'SUPERSEDED '+x.id)],approved:cp.state==='REQUESTED'}
  function apply(expected:string){
   if(expected!==pin||!diff.approved||!planner||!s.rules)throw deny()
   const attempt=digest({id,target}),operation=digest({attempt,kind:request!.kind})
   const specs=change.op==='splitTask'||change.op==='addTask'?s.specs?.(change)??[]:[]
   return planner.adjust(plan.digest,change,s.rules(),specs,(tx,impact)=>{
    // The same transaction persists the draft, its impact and exactly one consumed request.
    const live=tx.get<{body:string}>('SELECT o.body FROM chat_outbox o JOIN chat_thread t ON o.thread=t.id AND o.round=t.round WHERE o.request=? AND t.actor=? AND t.last=t.checkpoint',[id,c.actor])
    if(!live||digest(JSON.parse(live.body))!==digest(cp))throw deny()
    for(const old of earlier){
     const previous=tx.get<{body:string}>('SELECT body FROM chat_outbox WHERE request=?',[old.id])
     if(!previous||digest(JSON.parse(previous.body))!==old.source)throw deny()
     const previousAttempt=digest({id:old.id,target})
     const replaced={...old,target,attempt:previousAttempt,operation:digest({attempt:previousAttempt,kind:'applyPatch'}),
      binding:pin,rev:1,state:'SUPERSEDED',reason:id}
     tx.run('INSERT INTO dispatch_requests VALUES(?,?,?,?,?)',[old.id,previousAttempt,replaced.operation,1,JSON.stringify(replaced)])
    }
    const run={id,target,attempt,operation,source:digest(cp),binding:pin,rev:1,state:'REVISED',reason:null}
    tx.run('INSERT INTO dispatch_changes VALUES(?,?,?,?)',[id,digest({projectId,versionId,phase}),impact.next.revision,JSON.stringify(impact)])
    tx.run('INSERT INTO dispatch_requests VALUES(?,?,?,?,?)',[id,attempt,operation,1,JSON.stringify(run)])
   })
  }
  return {diff,apply}
 }
 function pauseCommand(id:string){
  const d=s.dispatch,pin=pins.get(id),cp=source(id)
  if(!pin?.observe||!d||!s.pause||cp?.request?.target.kind!=='TASK'||latest(cp.request.target.key)!==id)throw deny()
  const raw=db.select<{body:string}>('SELECT body FROM dispatch_requests WHERE id=?',[id],1)[0]
  if(!raw)throw deny()
  const row=JSON.parse(raw.body),facts=d.facts(id)
  if(row.state!=='RUNNING'||row.source!==digest(cp)||!facts.claim||!facts.live||!facts.lock||
    facts.revision!==pin.revision||facts.graphDigest!==pin.graph||digest(facts.proposal.node)!==pin.node||
    row.binding!==digest({revision:facts.revision,claim:facts.claim,lock:facts.lock,proposal:facts.proposal.digest,candidate:facts.candidate,
     graph:facts.graphDigest,previous:facts.previous}))throw deny()
  return Object.freeze({requestId:id,attempt:String(row.attempt),operation:String(row.operation),claim:facts.claim,revision:pin.revision})
 }
 return {propose,planner,run,preview,patch,pauseCommand}
}
