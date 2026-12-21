// Whether a task may be claimed, as one pure function over the facts as they are now. The order
// is fixed, and nothing falls back to another target: access, the target, the head, the native
// dependencies, then the leases on the write set. Each verdict carries the refusal the client
// reads, where it is repaired, and the status it is answered with.
import type {Id} from '../../../../packages/tally-contracts/src/index.ts'
import type {Access} from '../ports/index.ts'

// Who holds a lease that overlaps the write set, as the store and the host say now.
export type Holder={claimId:Id,subject:Id,taskId:Id,state:'HELD'|'EXPIRED',ownerState:'alive'|'dead'|'unknown',expiresAt:string,generation:number}
export type Facts={
  // The access the subject holds on the project now. Null when none.
  access?:Access|null
  // The repository the project is bound to, null when it is bound to none.
  boundRepo:Id|null
  // The task's own version is one the project has.
  knownVersion:boolean
  // The issue the task is bound to belongs to another repository than the project's.
  nativeElsewhere?:boolean
  target:{repoId:Id,issue:number|null}
  // The head the request was prepared against, and the head read now.
  head:{expected:string,actual:string|null,unreadable:boolean}
  dependencies:{complete:boolean,open:number[],cycle:number[]|null,gaps:Id[]}
  // The normalized paths of the write set. Empty for a task that writes nothing.
  writeSet:string[]
  holders:Holder[]
  // The revision as the store states it: every generation the resources have seen. Absent, it is
  // added up from the holders alone.
  revision?:number
  // The revision the caller stated as the one they saw. Absent, nothing is stated.
  statedRevision?:number
  now:string
}
export type Stopped={kind:'stopped',code:Id,reason:Id,action:Id|null,status:number,retryable:boolean,
  holders?:Id[],blockers?:number[],gaps?:Id[]}
export type Ready={kind:'ready',readOnly:boolean,revision:number,takingOver:Id[]}
export type Readiness={ready:boolean,verdict:Ready|Stopped,checkedAt:string}

const stop=(reason:Id,action:Id|null,status:number,retryable=false,extra:Partial<Stopped>={}):Stopped=>
  ({kind:'stopped',code:status===404?'NOT_FOUND' as Id:reason,reason,action,status,retryable,...extra})

export function assess(facts:Facts):Readiness{
  const stopped=(verdict:Stopped):Readiness=>({ready:false,verdict,checkedAt:facts.now})
  // No access hides the project; read-only access knows it and may not claim.
  if(facts.access===null)return stopped(stop('ACCESS_REVOKED' as Id,null,404))
  if(facts.access!=='read'&&facts.access!=='write')return stopped(stop('ACCESS_REVOKED' as Id,null,404))
  if(facts.access==='read')return stopped(stop('ACCESS_REVOKED' as Id,'requestAccess' as Id,403))
  // The target is the repository the project is bound to and a version the project has; nothing
  // is completed from a name, an issue with the same number or the newest version.
  if(facts.boundRepo!==facts.target.repoId||!facts.knownVersion||facts.nativeElsewhere===true)
    return stopped(stop('TARGET_MISMATCH' as Id,'bindProject' as Id,422))
  if(facts.head.unreadable)return stopped(stop('HEAD_UNREADABLE' as Id,'retry' as Id,503,true))
  if(facts.head.actual!==facts.head.expected)return stopped(stop('HEAD_MOVED' as Id,'refresh' as Id,409))
  const {dependencies}=facts
  // A task with no native issue has no native dependency to judge.
  if(facts.target.issue!==null){
    if(!dependencies.complete)return stopped(stop('DEPENDENCIES_INCOMPLETE' as Id,'readNativeEdges' as Id,503,true,{gaps:dependencies.gaps}))
    if(dependencies.cycle!==null)return stopped(stop('CYCLE' as Id,null,422))
    if(dependencies.open.length>0)return stopped(stop('BLOCKED' as Id,null,409,false,{blockers:dependencies.open}))
  }
  // A task that writes nothing needs no lease, whoever holds one.
  if(facts.writeSet.length===0)return {ready:true,verdict:{kind:'ready',readOnly:true,revision:0,takingOver:[]},checkedAt:facts.now}
  const live=facts.holders.filter(holder=>holder.state==='HELD')
  if(live.length>0)return stopped(stop('LEASE_HELD' as Id,'retry' as Id,409,false,{holders:live.map(holder=>holder.claimId)}))
  // No lease is in force. A caller whose view is older than the resources cannot take anything
  // over: the claim that ran out already moved the revision, and the caller reads again first.
  if(facts.revision!==undefined&&facts.statedRevision!==undefined&&facts.revision!==facts.statedRevision)
    return stopped(stop('REVISION_CONFLICT' as Id,null,409))
  // A lease that ran out is not free while its holder may still be writing: it is taken over only
  // from a process known to be gone, and never from one that cannot be checked.
  const alive=facts.holders.filter(holder=>holder.state==='EXPIRED'&&holder.ownerState==='alive')
  if(alive.length>0)return stopped(stop('LEASE_OWNER_ALIVE' as Id,null,409,false,{holders:alive.map(holder=>holder.claimId)}))
  const unknown=facts.holders.filter(holder=>holder.state==='EXPIRED'&&holder.ownerState==='unknown')
  if(unknown.length>0)return stopped(stop('LEASE_OWNER_UNKNOWN' as Id,null,409,false,{holders:unknown.map(holder=>holder.claimId)}))
  const gone=facts.holders.filter(holder=>holder.state==='EXPIRED')
  // The revision the claim must state: every generation the resources have seen, added up, so that
  // any change to any of them moves it.
  return {ready:true,verdict:{kind:'ready',readOnly:false,
    revision:facts.revision??gone.reduce((sum,holder)=>sum+holder.generation,0),takingOver:gone.map(holder=>holder.claimId)},checkedAt:facts.now}
}
