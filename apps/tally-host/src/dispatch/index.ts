import {migration} from '../storage/index.ts'
import type {Store} from '../storage/index.ts'
import type {Checkpoint} from '../conversations/index.ts'
import {graphDigest} from '../../../../packages/tally-engineering-business/v220.ts'
import {applyRevision} from '../revision-service/index.ts'
import {parseRunRequest} from '../../../../packages/tally-contracts/src/teams/index.ts'
import type {Target,TaskKey} from '../../../../packages/tally-contracts/src/teams/index.ts'
import {checkInput} from '../../../../packages/tally-engineering-business/v220.ts'
import type {ActionProposal} from '../../../../packages/tally-engineering-business/v220.ts'
import {digest,requireFact as check,valid} from '../../../../packages/tally-engineering-business/v220.ts'
export const DISPATCH=[migration('dispatch/1',tx=>{
 tx.run('CREATE TABLE dispatch_requests(id TEXT PRIMARY KEY,attempt TEXT UNIQUE,operation TEXT UNIQUE,rev INTEGER,body TEXT NOT NULL)',[])
 tx.run('CREATE TABLE dispatch_changes(id TEXT PRIMARY KEY,scope TEXT NOT NULL,revision INTEGER NOT NULL,body TEXT NOT NULL,UNIQUE(scope,revision))',[])
})]
type Facts={revision:number,reviewed:boolean,claim:string,dependencies:boolean,live:boolean,confirmed:string,
 lock:string,active:boolean,unknown:boolean,proposal:ActionProposal,wire:string,candidate:string,
 previous:null|{key:TaskKey,verdict:string,factsDigest:string},graphDigest:string}
type Run={id:string,target:Target,attempt:string,operation:string,source:string,binding:string,state:string,rev:number,reason:string|null}
type Receipt={id:string,state:string}
export const CANCELLABLE_STATES=new Set(['RESERVED','UNKNOWN','RUNNING','TIMEOUT_PENDING','START_REQUESTED','UNRESOLVED','PAUSED','CANCEL_REQUESTED'])
type Revision=Parameters<typeof applyRevision>
type Ports={
 outbox:(id:string)=>Checkpoint|null,facts:(id:string)=>Facts,
 start:(r:Run,f:Facts)=>Promise<Receipt>|Receipt,observe:(r:Run)=>Promise<Receipt|null>|Receipt|null,
 cancel?:(r:Run,f:Facts)=>Promise<Receipt>|Receipt,index:(r:Run)=>void,revision?:(id:string)=>{graph:Revision[1],patch:Revision[2],guard:Revision[3]}|null
}
function binding(f:Facts){
 return digest({revision:f.revision,claim:f.claim,lock:f.lock,proposal:f.proposal.digest,candidate:f.candidate,
  graph:f.graphDigest,previous:f.previous})
}
function reason(r:Run,c:Checkpoint,f:Facts,change:ReturnType<typeof applyRevision>|null,settling=false){
 const target=r.target
 if(change){
  const graph=change.next,node=target.kind==='TASK'?graph.nodes.find(n=>digest(n.key)===digest(target.key)):null
  if(!node||f.graphDigest!==graphDigest(graph)||digest(f.proposal.node)!==digest(node))return 'STALE'
 }
 if(!c.request||c.request.requestId!==r.id||digest(c)!==r.source||f.revision!==(change?.next.revision??c.targetRevision)||binding(f)!==r.binding)return 'STALE'
 if(!f.live||!f.reviewed||!valid(f.claim)||!valid(f.lock)||!valid(f.candidate)||(!settling&&(f.active!==false||f.unknown!==false))||
    f.dependencies!==true||f.confirmed!==f.proposal.digest)return 'AUTHORITY'
 if(r.target.kind!=='TASK'||digest(r.target.key)!==digest(f.proposal.node.key)||!checkInput(f.proposal,f.wire))return 'INPUT'
 const previous=f.previous,p=f.proposal.packet
 if(previous&&(digest(previous.key)!==digest(r.target.key)||previous.verdict!==p.diagnostic?.verdict||
   previous.factsDigest===p.factsDigest||!p.diagnostic?.rejected.length||!valid(p.diagnostic.next)))return 'NO_PROGRESS'
 return null
}
export function dispatcher(db:Store,io:Ports){
 function get(id:string){
  const x=db.select<{body:string}>('SELECT body FROM dispatch_requests WHERE id=?',[id],1)[0]
  return x?JSON.parse(x.body) as Run:null
 }
 function source(id:string){
  const c=io.outbox(id)
  check(c&&c.request?.requestId===id&&parseRunRequest(c.request).ok&&c.summary.requestId===id,'OUTBOX')
  // pending() adds a pagination cursor. Only the immutable checkpoint identifies the work.
  const {ordinal,...record}=c as Checkpoint&{ordinal?:number}
  return record
 }
 function consumeCompletion(id:string){
  const revision=db.snapshot().revision,c=source(id),old=get(id)
  if(old){check(digest(c)===old.source,'REUSED_REQUEST');return old}
  const request=c.request!,target=request.target,f=io.facts(id)
  const attempt=digest({id,target}),operation=digest({attempt,kind:request.kind})
  const edit=io.revision?.(id)
  const change=edit?applyRevision(c,edit.graph,edit.patch,edit.guard):null
  if(edit)check(f.graphDigest===edit.guard.baseDigest&&f.revision===c.targetRevision&&f.reviewed===true&&
    f.unknown===false&&f.active===false&&f.live===true&&valid(f.claim)&&f.confirmed===f.proposal.digest,'REVISION_AUTHORITY')
  const r:Run={id,target,attempt,operation,source:digest(c),binding:binding(f),rev:1,
    state:target.kind==='TASK'?'PENDING':change?'REVISED':'PLANNING',reason:null}
  const saved=db.transact(revision,tx=>{
   if(change){
    const {projectId,versionId,phase,revision:next}=change.next
    tx.run('INSERT INTO dispatch_changes VALUES(?,?,?,?)',[id,digest({projectId,versionId,phase}),next,JSON.stringify(change)])
   }
   tx.run('INSERT INTO dispatch_requests VALUES(?,?,?,?,?)',[id,attempt,operation,1,JSON.stringify(r)])
  })
  check(saved.kind==='applied','CONFLICT')
  return r
 }
 function transition(old:Run,state:string,detail:string|null=null){
  const r={...old,rev:old.rev+1,state,reason:detail}
  const x=db.transact(db.snapshot().revision,tx=>{
   const row=tx.get<{rev:number}>('SELECT rev FROM dispatch_requests WHERE id=?',[r.id])
   if(row?.rev!==old.rev)return false
   tx.run('UPDATE dispatch_requests SET rev=?,body=? WHERE id=?',[r.rev,JSON.stringify(r),r.id])
   return true
  })
  check(x.kind==='applied'&&x.value,'CONFLICT')
  return r
 }
 async function dispatchOne(id:string){
  let r=consumeCompletion(id),send=false
  const finish=(row:Run)=>{io.index(structuredClone(row));return row}
  if(r.state==='PENDING'||r.state==='WAITING'){
   const facts=io.facts(id),change=changes(id)
   // The original authorization covered the edit only. Bind the new one at reservation.
   const initialClaim=!change&&valid(facts.claim)&&r.binding===binding({...facts,claim:''})
   const next=change||initialClaim?{...r,binding:binding(facts)}:r
   const why=reason(next,source(id),facts,change)
   if(why)return finish(transition(r,'WAITING',why))
   r=transition(next,'RESERVED');send=true
  }
  if(!['RESERVED','UNKNOWN','RUNNING','TIMEOUT_PENDING','START_REQUESTED','UNRESOLVED','PAUSED','CANCEL_REQUESTED'].includes(r.state))return finish(r)
  let result:Receipt|null
  try{
   if(send){
    const c=source(id),facts=io.facts(id),why=reason(r,c,facts,changes(id))
    if(why)return finish(transition(r,'WAITING',why))
    result=await io.start(structuredClone(r),facts)
   }else result=await io.observe(structuredClone(r))
   if(reason(r,source(id),io.facts(id),changes(id),true))result=null
  }catch{result=null}
  if(r.state==='CANCEL_REQUESTED'&&result?.state==='RUNNING')result={...result,state:'CANCEL_REQUESTED'}
  if(!result||result.id!==r.attempt||!['RUNNING','TIMEOUT_PENDING','START_REQUESTED','UNRESOLVED','PAUSED','CANCEL_REQUESTED','CANCELLED','CHANGED','NO_CHANGE','INVALID_TREE','TIMEOUT','FAILED'].includes(result.state))
    return finish(transition(r,'UNKNOWN','RECONCILE'))
  return finish(transition(r,result.state))
 }
 async function cancelOne(id:string){
  let r=consumeCompletion(id)
  const finish=(row:Run)=>{io.index(structuredClone(row));return row}
  if(r.state==='CANCELLED')return finish(r)
  check(io.cancel&&CANCELLABLE_STATES.has(r.state),'NOT_CANCELLABLE')
  const facts=io.facts(id),why=reason(r,source(id),facts,changes(id),true)
  if(why)throw Error(why)
  if(r.state!=='CANCEL_REQUESTED')r=transition(r,'CANCEL_REQUESTED')
  let result:Receipt|null
  try{result=await io.cancel!(structuredClone(r),facts)}catch{result=null}
  if(reason(r,source(id),io.facts(id),changes(id),true))result=null
  if(!result||result.id!==r.attempt||!['CANCEL_REQUESTED','CANCELLED'].includes(result.state))
   return finish(transition(r,'UNKNOWN','RECONCILE'))
  return finish(transition(r,result.state))
 }
 function changes(id:string):ReturnType<typeof applyRevision>|null{
  source(id)
  const row=db.select<{body:string}>("SELECT body FROM dispatch_changes WHERE id=?",[id],1)[0]
  return row?JSON.parse(row.body):null
 }
 return {consumeCompletion,dispatchOne,cancelOne,get,changes}
}
