import {lstatSync,realpathSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {migration} from '../storage/migrations.ts'
import type {Store} from '../storage/store.ts'
import type {Snapshot} from '../model-policy/index.ts'
import type {ClaimRef} from '../claims/index.ts'
import {normalizePath,resourceKey} from '../claims/resources.ts'
import type {ActionProposal} from '../../../../packages/tally-engineering-business/v220.ts'
import {digest,requireFact as check} from '../../../../packages/tally-engineering-business/v220.ts'
import {parseNodeSpec} from '../../../../packages/tally-contracts/src/teams/index.ts'

export const EXECUTOR=[migration('executor/1',tx=>{
  tx.run('CREATE TABLE executor_runs(id TEXT PRIMARY KEY, scope TEXT UNIQUE NOT NULL, workspace TEXT NOT NULL, seq INTEGER NOT NULL, record TEXT NOT NULL)',[])
  tx.run("CREATE UNIQUE INDEX executor_busy ON executor_runs(workspace) WHERE workspace <> ''",[])
})]
type Identity={host:string,builder:string,verifier:string}
export type Permit={
  claim:ClaimRef,proposal:ActionProposal,profile:Snapshot,operationId:string,workspace:string,
  authorized:boolean,qualified:boolean,platform:NodeJS.Platform,identity:Identity,policyPin:string,commandPin:string
}
export type Scope={attempt:string,workspace:string,device:string,writeSet:string[],identity:Identity,adapter:string,
  platform:NodeJS.Platform,operationId:string,policyPin:string,commandPin:string,network:'deny',env:Record<string,string>}
type Member={pid:number,birth:string,paused:boolean}
export type Tree={scope:string,identity:string,complete:boolean,confined:boolean,members:Member[],root:Member|null,
  exit:null|{code:number,logRef:string}}
export type Broker={
  // Only the trusted native service may translate a pre-approved command pin to an argv.
  // It has to own descendants, recheck inode/ACLs on open, scrub inherited handles and deny egress.
  start:(scope:Scope)=>void,observe:(scope:Scope)=>Tree,
  signal:(scope:Scope,action:'pause'|'resume'|'cancel',tree:Tree)=>void
}
type State='START_REQUESTED'|'RUNNING'|'PAUSE_REQUESTED'|'PAUSED'|'RESUME_REQUESTED'|'CANCEL_REQUESTED'|'CANCELLED'|'UNRESOLVED'|'EXITED'
export type ProcessReceipt={id:string,seq:number,state:State,scope:Scope,pin:string,claim:string,generation:number,profile:string,
  proposal:string,startedAt:number,endedAt:number|null,tree:Tree|null}
function valid(v:unknown):v is string{return typeof v==='string'&&!!v.trim()}
const same=(a:Member,b:Member)=>a.pid===b.pid&&a.birth===b.birth
function directory(path:string){
  const meta=lstatSync(path,{bigint:true})
  check(meta.isDirectory()&&realpathSync.native(path)===path&&resolve(path)===path,'WORKSPACE')
  return meta.dev+'-'+meta.ino
}
export const driverOf=(p:Snapshot)=>p.source==='CODEX_CLI'&&p.adapter==='codex-cli'?'codex':p.adapter
export function envelope(id:string,p:Permit,now:number){
  const {claim:c,profile,proposal,identity,workspace}=p
  const {node,packet}=proposal
  check(valid(id)&&p.qualified===true&&p.authorized===true&&p.platform===process.platform&&
    ['linux','win32'].includes(p.platform)&&[p.operationId,p.commandPin,p.policyPin].every(valid),'ISOLATED')
  const actors=[identity.host,identity.builder,identity.verifier]
  check(actors.every(valid)&&new Set(actors.map(x=>x.trim().toLowerCase())).size===3,'IDENTITY')
  check(Number.isSafeInteger(now)&&valid(c.claimId)&&c.state==='HELD'&&c.heldByCaller===true&&c.readOnly===false&&
    c.generation>0&&Date.parse(c.acquiredAt)<=now&&Date.parse(c.expiresAt)>now&&digest(c.target)===digest(node.key)&&
    c.head.commit===packet.baseline,'CLAIM')
  const {digest:seal,...body}=profile
  check(digest(body)===seal&&node.executor.profileRevision===profile.profileRevision&&
    (node.executor.mode==='agent'||node.executor.mode==='agent_with_mcp')&&driverOf(profile)===node.executor.adapterId,'PROFILE')
  check(parseNodeSpec(node).ok&&digest(packet)===proposal.digest&&digest(node)===digest(packet.node),'PACKET')
  const device=directory(workspace)
  for(const path of node.executor.writeSet){
    const n=normalizePath(path)
    check(n.ok&&n.value===path&&c.resources.includes(resourceKey({...c.head,path})),'WRITE_SET')
    const parts=path.split('/')
    check(parts.every(part=>!/[:. ]$|:|^\.git$/i.test(part)),'PROTECTED')
    let current=workspace
    for(const part of parts){
      current=join(current,part)
      try{
        const st=lstatSync(current)
        check(!st.isSymbolicLink()&&realpathSync.native(current)===current&&(st.isDirectory()||st.isFile()&&st.nlink===1),'PATH_ALIAS')
      }catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')break;throw e}
    }
  }
  const scope:Scope={attempt:id,workspace,device,writeSet:node.executor.writeSet,identity,adapter:driverOf(profile),
    platform:p.platform,operationId:p.operationId,policyPin:p.policyPin,commandPin:p.commandPin,network:'deny',env:{}}
  return {scope,claim:c.claimId,generation:c.generation,profile:seal,proposal:proposal.digest,
    pin:digest({scope,subject:c.subject,head:c.head,claim:c.claimId,generation:c.generation,profile:seal,proposal:proposal.digest})}
}
// Called from a single durable H05 operation. An unconfirmed effect only permits observation.
export function createExecutor(store:Store,broker:Broker,read:(id:string)=>Permit,now:()=>number=Date.now){
  function get(id:string){
    const row=store.select<{record:string}>('SELECT record FROM executor_runs WHERE id=?',[id],1)[0]
    return row?JSON.parse(String(row.record)) as ProcessReceipt:null
  }
  function save(r:ProcessReceipt,first=false){
    const result=store.transact(store.snapshot().revision,tx=>{
      const old=tx.get<{seq:number}>('SELECT seq FROM executor_runs WHERE id=?',[r.id])
      if(first){
        const active=tx.get('SELECT id FROM executor_runs WHERE scope=? OR workspace=?',[r.scope.operationId,r.scope.device])
        if(active||old)return false
        tx.run('INSERT INTO executor_runs VALUES(?,?,?,?,?)',[r.id,r.scope.operationId,r.scope.device,r.seq,JSON.stringify(r)])
      }else{
        if(!old||Number(old.seq)!==r.seq-1)return false
        tx.run('UPDATE executor_runs SET seq=?,record=?,workspace=? WHERE id=?',[r.seq,JSON.stringify(r),
          r.state==='EXITED'||r.state==='CANCELLED'?'':r.scope.device,r.id])
      }
      return true
    })
    check(result.kind==='applied'&&result.value,first?'ALREADY_BOUND':'STALE')
    return structuredClone(r)
  }
  const permit=(id:string)=>envelope(id,structuredClone(read(id)),now())
  const active=(r:ProcessReceipt)=>check(permit(r.id).pin===r.pin,'STALE_AUTHORITY')
  function observeTree(id:string){return observe(id,false)}
  function observe(id:string,forControl:boolean){
    const r=get(id)
    check(r,'UNKNOWN_ATTEMPT')
    if(r.state==='EXITED'||r.state==='CANCELLED')return r
    let state:State='UNRESOLVED',tree=r.tree
    try{
      const seen=structuredClone(broker.observe(structuredClone(r.scope)))
      check(seen.scope===r.scope.operationId&&seen.identity===r.scope.identity.builder&&seen.complete===true&&seen.confined===true,'INCOMPLETE')
      const m=seen.members
      check(new Set(m.map(x=>x.pid)).size===m.length&&m.every(x=>Number.isSafeInteger(x.pid)&&x.pid>0&&valid(x.birth)&&typeof x.paused==='boolean'),'PID')
      if(seen.exit){
        check(!m.length&&!seen.root&&Number.isSafeInteger(seen.exit.code)&&/^[a-f0-9]{64}$/.test(seen.exit.logRef),'ORPHAN')
        state=r.state==='CANCEL_REQUESTED'?'CANCELLED':'EXITED'
      }else{
       const root=seen.root
       check(root&&m.some(x=>same(x,root))&&(!r.tree?.root||same(r.tree.root,root)),'TREE_CHANGED')
       if(r.state==='CANCEL_REQUESTED')state='CANCEL_REQUESTED'
       else if(m.every(x=>x.paused))state=r.state==='RESUME_REQUESTED'?'RESUME_REQUESTED':'PAUSED'
       else if(r.state==='PAUSE_REQUESTED')state='PAUSE_REQUESTED'
       else if(m.every(x=>!x.paused))state='RUNNING'
      }
      tree=seen
    }catch{
     // A pending cancellation retains its last tree for reconciliation only.
     // Do not authorize another signal from a failed observation.
     check(!forControl||r.state!=='CANCEL_REQUESTED','NOT_CONFIRMED')
     // Keep the last known root. A lost broker is never evidence of termination.
     state=r.state==='CANCEL_REQUESTED'?'CANCEL_REQUESTED':'UNRESOLVED'
    }
    return save({...r,state,tree,seq:r.seq+1,endedAt:state==='EXITED'||state==='CANCELLED'?now():null})
  }
  function spawnScoped(id:string){
    check(!get(id),'ALREADY_BOUND')
    const r=save({id,...permit(id),seq:1,state:'START_REQUESTED',tree:null,startedAt:now(),endedAt:null},true)
    active(r)
    try{broker.start(structuredClone(r.scope))}catch{return r}
    return observeTree(id)
  }
  function control(id:string,action:'pause'|'resume'|'cancel'){
   const before=observe(id,true)
   if(action==='cancel'&&before.state==='CANCELLED')return before
   check(before.tree&&(action==='cancel'?['RUNNING','PAUSED','CANCEL_REQUESTED'].includes(before.state):before.state===(action==='pause'?'RUNNING':'PAUSED')),'NOT_CONFIRMED')
   active(before)
   const state=action==='pause'?'PAUSE_REQUESTED':action==='resume'?'RESUME_REQUESTED':'CANCEL_REQUESTED'
   const r=save({...before,seq:before.seq+1,state})
   active(r)
   try{broker.signal(structuredClone(r.scope),action,structuredClone(before.tree))}catch(e){
    if(action==='cancel')throw e
    return r
   }
   return observeTree(id)
  }
  return {spawnScoped,observeTree,reconcile:observeTree,pause:(id:string)=>control(id,'pause'),resume:(id:string)=>control(id,'resume'),cancel:(id:string)=>control(id,'cancel')}
}
