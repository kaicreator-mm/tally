import {waiting,businessDigest,currentProof} from './engineering.ts'
import {ledgerWrite,verificationBarrier} from '../dispatch/verifier-runs.ts'
import {latestProof,type RunProof} from './receipts.ts'
import {dispatcher,CANCELLABLE_STATES} from '../dispatch/index.ts'
import {createPlanner} from '../planning/index.ts'
import {runCli} from '../agent-adapters/index.ts'
import type {Store} from '../storage/index.ts'
import {digestOf,type Attempts} from '../attempts/index.ts'
import type {Checkpoint} from '../conversations/index.ts'
import type {SimulationAdapter,SimNodeOutcome} from '../simulation-project/adapter.ts'
import {proposePhase} from '../../../../packages/tally-engineering-business/v220.ts'
import {digest} from '../../../../packages/tally-engineering-business/v220.ts'
import {Refusal} from '../ports/index.ts'
import type {Id} from '../ports/index.ts'
import {targetKey} from '../../../../packages/tally-contracts/src/teams/index.ts'
import type {Graph,Patch,TaskKey} from '../../../../packages/tally-contracts/src/teams/index.ts'
import {graphDigest} from '../../../../packages/tally-engineering-business/v220.ts'
import {checkInput} from '../../../../packages/tally-engineering-business/v220.ts'
type Flow=Parameters<typeof dispatcher>[1]
type Cli=Parameters<typeof runCli>
type Source=Parameters<typeof createPlanner>
type SimRow={id:string,attempt:string,operation:string,rev:number,state:string,reason:string|null}
type Job={taskId:string,goal:string,instruction:string,actor:string,plan:string,reviewer:string}
export type ProjectExecutor={
 stale:boolean,candidate:string,hasVerifier:boolean,
 handles:(task:string)=>boolean,
 prepare:(job:Job)=>{inputDigest:string,baseInputDigest?:string,correctionUsed?:boolean,
  blocked?:string,execute:(requestId:string)=>Promise<SimNodeOutcome>}
}
type Services={
 project?:ProjectExecutor,
 rules?:()=>Parameters<ReturnType<typeof createPlanner>["draftGraph"]>[1],phase:()=>Parameters<typeof proposePhase>,planner?:[Source[1],Source[2],Source[3]],
 specs?:(change:Patch)=>Graph['nodes'],
 pause?:(command:Readonly<{requestId:string,attempt:string,operation:string,claim:string,revision:number}>,fence:Readonly<{id:string,generation:number}>)=>Promise<{requestId:string,attempt:string,state:'PAUSE_REQUESTED'|'PAUSED'}>
 dispatch?:Omit<Flow,'outbox'|'start'|'observe'> & {observe:Flow['observe'],cliArchive?:true,cli:(id:string)=>[Cli[2],Omit<Cli[3],'archive'>]},
 // Explicit rehearsal uses its own host adapter. Never infer this mode from a project name.
 simulate?:{adapter:SimulationAdapter}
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
  if(draft.graph&&s.project)draft.graph.revision=draft.graph.nodes[0]!.rev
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
 // A draft never grants a new dispatch. An in-flight request retains its own control identity.
 function controlled(key:TaskKey){
  check(key)
  const rows=db.select<{id:string}>(`SELECT o.request AS id FROM chat_thread t
   JOIN chat_outbox o ON o.thread=t.id JOIN dispatch_requests r ON r.id=o.request
   WHERE t.actor=? AND t.target_key=? AND json_extract(r.body,'$.state') IN
    ('RESERVED','UNKNOWN','RUNNING','TIMEOUT_PENDING','START_REQUESTED','UNRESOLVED','PAUSED','CANCEL_REQUESTED')
   ORDER BY o.round DESC LIMIT 2`,[c.actor,targetKey({kind:'TASK',key})],2)
  if(rows.length>1)throw deny()
  return rows[0]?.id??latest(key)
 }
 const pins=new Map<string,{revision:number,graph:string,node:string,observe:boolean,facts?:string}>()
 const inFlight=new Set(['RESERVED','UNKNOWN','RUNNING','TIMEOUT_PENDING','START_REQUESTED','UNRESOLVED','PAUSED','CANCEL_REQUESTED'])
 // Preview has no reservation or write side effects. Dispatch repeats all authorization checks.
 function preview(graph:Graph,reviewed:boolean){
  check(graph)
  pins.clear()
  const pin=graphDigest(graph)
  return Object.fromEntries(graph.nodes.map(node=>{
   const id=controlled(node.key),d=s.dispatch
   const blocked=(reason:string,state='BLOCKED')=>[node.key.taskId,{state,ready:false,reviewed,gaps:[reason]}] as const
   if(waiting(db,node.key,c.actor)&&(!id||!db.select('SELECT id FROM dispatch_requests WHERE id=?',[id],1).length))return blocked('PROJECT_DEPENDENCY')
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
      return [node.key.taskId,{state,ready:false,reviewed,gaps:['OBSERVE_ONLY'],requestId:id,observe:true,canPause:state==='RUNNING'&&!!s.pause,canCancel:CANCELLABLE_STATES.has(state)&&!!(d.cancel||d.cliArchive)}]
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
  if(!d||!cp||!eligible(cp)||target?.kind!=='TASK'||controlled(target.key)!==id)throw deny()
  const seal=pins.get(id)
  if(planner&&!seal)throw deny()
  const checked=(request:string)=>{
   const f=structuredClone(d.facts(request))
   if(!seal)return f
   const current=planner?.read()
   if(!seal.observe&&waiting(db,target.key,c.actor))throw deny()
   if(!seal.observe&&(!eligible(cp)||digest(f)!==seal.facts)||request!==id||controlled(target.key)!==id||f.revision!==seal.revision||f.graphDigest!==seal.graph||
      digest(f.proposal.node)!==seal.node||planner&&(!current?.frozen||!current.review||!current.approval||
      graphDigest(current.graph)!==seal.graph))throw deny()
   return f
  }
  const execute=async(r:Parameters<Flow['start']>[0],f:Parameters<Flow['start']>[1],reconcile=false)=>{
   const [approval,io]=d.cli(r.attempt)
   const read=(attempt:string)=>{
    const permit=io.read(attempt)
    if(seal&&digest(checked(id))!==digest(f))throw deny()
    if(attempt!==r.attempt||permit.claim.subject!==c.actor||permit.claim.requestId!==r.id||
     permit.claim.claimId!==f.claim||permit.operationId!==r.operation||digest(permit.proposal)!==digest(f.proposal))throw deny()
    return permit
   }
   const x=await runCli(r.attempt,f.wire,approval,{...io,read,archive,registerAttempts:d.cliArchive===true},reconcile)
   return {id:x.id,state:x.state}
  }
  const engine=dispatcher(db,{...d,facts:checked,outbox:source,
   observe:d.cliArchive?async r=>execute(r,checked(r.id),true):r=>d.observe(r),start:async(r,f)=>{
    if(seal?.observe)throw deny()
    return execute(r,f)
   }})
  const old=engine.get(id)
  if(seal?.observe&&(!old||!inFlight.has(old.state)))throw deny()
  if(seal&&!seal.observe){
   try{checked(id)}catch{return {id,state:'WAITING',reason:'STALE'}}
  }
  return engine.dispatchOne(id)
 }
 async function cancel(id:string){
  cancelCommand(id)
  const d=s.dispatch!
  const call=async(r:Parameters<NonNullable<typeof d.cancel>>[0],f:ReturnType<typeof d.facts>,mode:boolean|'cancel')=>{
   const [approval,io]=d.cli(r.attempt)
   const read=(attempt:string)=>{
    const permit=io.read(attempt)
    if(attempt!==r.attempt||permit.claim.subject!==c.actor||permit.claim.requestId!==r.id||
     permit.claim.claimId!==f.claim||permit.operationId!==r.operation||digest(permit.proposal)!==digest(f.proposal))throw deny()
    return permit
   }
   const x=await runCli(r.attempt,f.wire,approval,{...io,read,archive,registerAttempts:d.cliArchive===true},mode)
   return {id:x.id,state:x.state}
  }
  const control=d.cliArchive?{observe:async(r:Parameters<Flow['observe']>[0])=>call(r,d.facts(r.id),true),
   cancel:async(r:Parameters<NonNullable<Flow['cancel']>>[0],f:Parameters<NonNullable<Flow['cancel']>>[1])=>call(r,f,'cancel')}:
   {observe:(r:Parameters<Flow['observe']>[0])=>d.observe(r),...(d.cancel?{cancel:d.cancel}:{})}
  const engine=dispatcher(db,{...d,outbox:source,start:()=>{throw deny()},...control})
  return engine.cancelOne(id)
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
 function controlCommand(id:string,cancelling=false){
  const d=s.dispatch,pin=pins.get(id),cp=source(id)
  if(!pin?.observe||!d||cp?.request?.target.kind!=='TASK'||controlled(cp.request.target.key)!==id)throw deny()
  const raw=db.select<{body:string}>('SELECT body FROM dispatch_requests WHERE id=?',[id],1)[0]
  if(!raw)throw deny()
  const row=JSON.parse(raw.body),facts=d.facts(id)
  const validState=cancelling?CANCELLABLE_STATES.has(row.state):row.state==='RUNNING'
  if(!validState||row.source!==digest(cp)||!facts.claim||!facts.live||!facts.lock||
    facts.revision!==pin.revision||facts.graphDigest!==pin.graph||digest(facts.proposal.node)!==pin.node||
    row.binding!==digest({revision:facts.revision,claim:facts.claim,lock:facts.lock,proposal:facts.proposal.digest,candidate:facts.candidate,
     graph:facts.graphDigest,previous:facts.previous}))throw deny()
  return Object.freeze({requestId:id,attempt:String(row.attempt),operation:String(row.operation),claim:facts.claim,revision:pin.revision})
 }
 function pauseCommand(id:string){
  if(!s.pause)throw deny()
  return controlCommand(id)
 }
 function cancelCommand(id:string){
  if(!s.dispatch?.cancel&&!s.dispatch?.cliArchive)throw deny()
  return controlCommand(id,true)
 }
 // Shared reservation and archive path for host-managed execution. Independent of the dispatcher —
 // the CLI path above stays exactly as it is — but the same dispatch_requests ledger holds the
 // reservation, so one request is one external effect: PENDING and RESERVED are written before the
 // adapter runs, and only a real outcome becomes CHANGED/FAILED/UNKNOWN. A terminal row is the
 // final answer (never a second side effect), and a PENDING row from an interrupted run is never
 // auto-replayed. Every node archives its real evidence through Attempts before the state lands.
 function hostExecution(){
  const sim=s.simulate
  const project=s.project
  if(!sim&&!project)return null
  const adapter=sim?.adapter
  const handles=(task:string)=>project?project.handles(task):adapter!.handles(task)
  type Plan=NonNullable<ReturnType<NonNullable<typeof planner>['read']>>
  const rowOf=(id:string):SimRow|null=>{
   const raw=db.select<{body:string}>('SELECT body FROM dispatch_requests WHERE id=?',[id],1)[0]
   return raw?JSON.parse(raw.body) as SimRow:null
  }
  const settled=(state:string)=>['CHANGED','NO_CHANGE','INVALID_TREE','TIMEOUT','FAILED'].includes(state)
  const dependenciesTerminal=(plan:Plan,node:Graph['nodes'][number])=>{
   for(const dep of node.dependsOn){
    if(project||node.key.taskId==='QA'){
     const proof=project?currentProof(db,c.actor,dep):latestProof(db,dep)
     if(proof?.plan!==plan.digest||proof.state!=='CHANGED')return false
     continue
    }
    const depId=latest(dep),depRow=depId?rowOf(depId):null
    if(!depRow||depRow.state!=='CHANGED')return false
   }
   return true
  }
  const jobFor=(node:Graph['nodes'][number],cp:Checkpoint,plan:Plan):Job=>({
   taskId:node.key.taskId,goal:node.goal,instruction:cp.executionText??cp.summary.text,
   actor:c.actor,plan:plan.digest,reviewer:plan.review!.actor})
  function preview(){
   const plan=planner?.read()
   if(!plan)return null
   const frozen=!!plan.review&&!!plan.approval&&plan.frozen,pin=graphDigest(plan.graph)
   return Object.fromEntries(plan.graph.nodes.map(node=>{
    const entry=(state:string,ready:boolean,gaps:string[],requestId?:string,observe?:boolean)=>
     [node.key.taskId,{state,ready,reviewed:frozen,gaps,requestId,...(observe?{observe:true}:{})}] as const
    const blocked=(reason:string,state='BLOCKED')=>entry(state,false,[reason])
    try{
     check(node.key)
     if(!frozen)return blocked(!plan.frozen?'FROZEN':'REVIEW')
     if(!handles(node.key.taskId))return blocked(project?'HOST_AUTHORITY_REQUIRED':'UNSUPPORTED_NODE')
     const id=latest(node.key)
     if(!id){
      const issued=project?latestProof(db,node.key):null
      if(issued?.plan===plan.digest)return entry(issued.state,false,[])
      return blocked('NO_REQUEST')
     }
     const cp=source(id)
     if(!cp||!eligible(cp)||cp.targetRevision!==plan.graph.revision)return blocked('STALE')
     const edit=db.select<{body:string}>('SELECT body FROM dispatch_changes WHERE id=?',[id],1)[0]
     if(edit&&graphDigest(JSON.parse(edit.body).next)!==pin)return blocked('STALE')
     const current=rowOf(id)
     if(current){
      if(settled(current.state))return entry(current.state,false,current.reason?[current.reason]:[],id)
      if(project&&current.state==='UNKNOWN'&&node.executor.mode==='ci'){
       const code=current.reason==='LEDGER_BUSY'||current.reason==='LEDGER_REFUSED'?current.reason:'RECONCILE_REQUIRED'
       return entry('UNKNOWN',false,[code],id,true)
      }
      if(current.state==='PENDING')return entry('PENDING',false,['INTERRUPTED'],id)
      return entry(current.state,false,['OBSERVE_ONLY'],id,true)
     }
     if(project&&node.executor.mode==='ci'){
      const barrier=verificationBarrier({get:(sql,params)=>db.select(sql,params,1)[0]},node.key,id)
      if(barrier)return blocked(barrier)
     }
     if(waiting(db,node.key,c.actor))return blocked('PROJECT_DEPENDENCY')
     if(!dependenciesTerminal(plan,node))return blocked('DEPENDENCIES')
     // prepare is read-only. Never offer a retry that dispatch would decline.
     if(project&&node.executor.mode==='agent'){
      const reason=project.prepare(jobFor(node,cp,plan)).blocked
      if(reason)return blocked(reason)
     }
     return entry('READY',true,[],id)
    }catch{return blocked('UNAVAILABLE')}
   }))
  }
  async function run(id:string){
   const cp=source(id),request=cp?.request,target=request?.target
   if(!cp||!request||target?.kind!=='TASK'||latest(target.key)!==id||!eligible(cp))throw deny()
   check(target.key)
   const plan=planner?.read()
   if(project?.stale||!planner||!plan||!plan.review||!plan.approval||!plan.frozen)throw deny()
   if(cp.targetRevision!==plan.graph.revision)throw deny()
   const pin=graphDigest(plan.graph)
   const edit=db.select<{body:string}>('SELECT body FROM dispatch_changes WHERE id=?',[id],1)[0]
   if(edit&&graphDigest(JSON.parse(edit.body).next)!==pin)throw deny()
   const node=plan.graph.nodes.find(n=>digest(n.key)===digest(target.key))
   if(!node||!handles(node.key.taskId))throw deny()
   const current=rowOf(id)
   // A terminal or in-flight row is the whole answer: no second external effect, no auto replay.
   if(current)return {id,state:current.state,reason:current.reason,attemptId:current.attempt,requestId:id}
   if(waiting(db,node.key,c.actor)||!dependenciesTerminal(plan,node))throw deny()
   const job=jobFor(node,cp,plan)
   const businessPin=project?businessDigest(db,c.actor,node.key):undefined
   if(businessPin===null)throw deny()
   const prepared=project?.prepare(job)
   if(prepared?.blocked)return {id,state:'WAITING',reason:prepared.blocked,requestId:id}
   const kind=project?'engineering':'simulation'
   const attempt=digest({id,target}),operation=digest({attempt,kind:request.kind})
   const binding=digest({kind,revision:plan.graph.revision,graph:pin,node:digest(node)})
   const insert=db.transact(db.snapshot().revision,tx=>{
    if(tx.get('SELECT id FROM dispatch_requests WHERE id=?',[id]))return false
    if(project&&node.executor.mode==='ci'){
     const barrier=verificationBarrier(tx,target.key,id)
     if(barrier)return barrier
    }else if((project||sim)&&tx.get(`SELECT r.id FROM dispatch_requests r JOIN chat_outbox o ON r.id=o.request
      JOIN chat_thread t ON o.thread=t.id WHERE t.target_key=? AND
      json_extract(r.body,'$.state') IN ('PENDING','RESERVED','UNKNOWN') LIMIT 1`,[targetKey(target)]))return false
    tx.run('INSERT INTO dispatch_requests VALUES(?,?,?,?,?)',[id,attempt,operation,1,
     JSON.stringify({id,target,attempt,operation,source:digest(cp),binding,rev:1,state:'PENDING',reason:null})])
    return true
   })
   if(insert.kind==='applied'&&typeof insert.value==='string')return {id,state:'WAITING',reason:insert.value,requestId:id}
   if(insert.kind!=='applied'||!insert.value)return {id,state:rowOf(id)?.state??'UNKNOWN',reason:'CONCURRENT',requestId:id}
   let proof:Omit<RunProof,'state'|'requestId'>|undefined
   const advance=(state:string,reason:string|null,unconfirmedRun?:string|number|boolean)=>{
    const row=rowOf(id)
    if(!row)return false
    const out=ledgerWrite(db,tx=>{
     const rev=tx.get<{rev:number}>('SELECT rev FROM dispatch_requests WHERE id=?',[id])
     if(!rev||rev.rev!==row.rev)return false
     tx.run('UPDATE dispatch_requests SET rev=?,body=? WHERE id=?',[row.rev+1,
      JSON.stringify({...row,rev:row.rev+1,state,reason,proof,
       ...(typeof unconfirmedRun==='string'?{verifierRun:unconfirmedRun}:{})}),id])
     return true
    })
    return out.kind==='applied'&&out.value===true
   }
   if(!advance('RESERVED',null))return {id,state:rowOf(id)?.state??'UNKNOWN',reason:'CONCURRENT',requestId:id}
   // The run is recorded before any external effect. Archive bytes before committing a proof.
   const startedAt=new Date().toISOString()
   const identity={schemaVersion:1,attemptId:attempt as Id,requestId:id as Id,attemptNo:1,
    claim:('sim-'+operation.slice(0,60)) as Id,target,
    executor:project?node.executor:{mode:'ci' as const,adapterId:'simulation' as Id,
     capabilities:['code','unit','integration','startup','staging','cutover','health'] as Id[],writeSet:[] as string[]},
    profileId:kind as Id,profileRevision:node.executor.profileRevision??1,policyRevision:plan.graph.policyRevision,inputDigest:prepared?.inputDigest??digest({node,job}),
    workspace:('sim-'+digest([kind,adapter?.describe().runDir??c.projectId,c.versionId]).slice(0,32)) as Id,
    startedAt,exitCode:null,outputs:[] as unknown[]}
   try{await archive.recordAttempt(c.actor as Id,identity)}
   catch{
    if(!advance('UNKNOWN','ATTEMPT_REFUSED'))return {id,state:rowOf(id)?.state??'UNKNOWN',
     reason:'ATTEMPT_REFUSED',attemptId:attempt,requestId:id}
    return {id,state:'UNKNOWN',reason:'ATTEMPT_REFUSED',attemptId:attempt,requestId:id}
   }
   let outcome:SimNodeOutcome
   try{outcome=prepared?await prepared.execute(id):await adapter!.run(job)}
   catch{outcome={ok:false,state:'FAILED',op:node.key.taskId,reasons:['ADAPTER_ERROR'],evidence:[],detail:{unknown:true}}}
   const outputs:unknown[]=[];let archiveError:string|null=null
   for(const item of outcome.evidence){
    try{
     const body=item.kind==='commit'?undefined:Buffer.from(item.text,'utf8')
     const ref=item.kind==='commit'
      ?{schemaVersion:1,attemptId:attempt as Id,kind:'commit' as const,repoId:item.repoId as Id,commit:item.commit}
      :{schemaVersion:1,attemptId:attempt as Id,kind:item.kind==='log'?'log' as const:'artifact' as const,
       ...(item.kind==='log'?{stream:item.stream as Id,seq:item.seq}:{}),
       ref:{kind:item.kind==='log'?'text' as const:'report' as const,refId:item.refId as Id,label:item.label as Id,
        digest:digestOf(body as Buffer),mediaType:item.mediaType as Id,origin:kind as Id}}
     await archive.appendResource(c.actor as Id,ref,body)
     outputs.push(ref)
    }catch{archiveError='EVIDENCE_REFUSED';break}
   }
   // The run ends only when everything it declares is archived in the content it declares.
   try{await archive.recordAttempt(c.actor as Id,{...identity,endedAt:new Date().toISOString(),
    exitCode:outcome.ok?0:1,outputs})}
   catch{archiveError=archiveError??'ATTEMPT_FINISH_REFUSED'}
   proof={...(businessPin?{businessDigest:businessPin}:{}),task:job.taskId,actor:c.actor,plan:plan.digest,instruction:job.instruction,
    ...(prepared?.baseInputDigest?{baseInputDigest:prepared.baseInputDigest,correctionUsed:!!prepared.correctionUsed}:{}),
    inputDigest:String(outcome.detail.inputDigest??identity.inputDigest),
    output:String(outcome.detail.output??''),candidate:String(outcome.detail.candidate??''),
    report:digest(outputs)}
   const state=archiveError!==null||outcome.detail.unknown===true?'UNKNOWN':!outcome.ok?'FAILED':'CHANGED'
   const reason=state==='CHANGED'?null:String(archiveError??outcome.reasons[0]??'FAILED').slice(0,200)
   // The caller may only hear a terminal answer the ledger actually recorded.
   if(!advance(state,reason,outcome.detail.unconfirmedRun))return {id,state:'UNKNOWN',reason:'LEDGER_REFUSED',attemptId:attempt,requestId:id}
   return {id,state,attemptId:attempt,op:outcome.op,reasons:outcome.reasons,
    ...(state==='CHANGED'?{}:{reason})}
  }
  return {preview,run,report:()=>adapter?.describe()}
 }
 const simulate=hostExecution()
 // Preserve the existing CLI path for externally provisioned workflows.
 const previewOf=simulate
  ?(graph:Graph,reviewed:boolean)=>simulate.preview()??preview(graph,reviewed)
  :preview
 return {propose,planner,run:simulate?((id:string)=>simulate.run(id)):run,cancel,preview:previewOf,
  patch,pauseCommand,simulate}
}
