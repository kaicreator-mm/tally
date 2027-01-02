import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {migration} from '../storage/migrations.ts'
import type {Store} from '../storage/store.ts'
import type {Scope} from '../../../../packages/tally-engineering-business/src/domains.ts'
import type {Attempt,Card,Resolution} from '../../../../packages/tally-contracts/src/extensions.ts'
import {canonical} from '../../../../packages/tally-contracts/src/extensions.ts'
import {PHASES} from '../../../../packages/tally-contracts/src/index.ts'
import {Refusal} from '../ports/index.ts'

const sha=(x:unknown)=>createHash('sha256').update(canonical(x)).digest('hex')
type CatalogModule=typeof import('./catalog.ts')
let catalogCache:CatalogModule|null=null
// Catalog pulls the selected Domain Harness/business packages. Keep it lazy so pure state/worker
// source tests do not require a Host dependency install; production still uses the real catalog.
function catalog():CatalogModule{
  if(!catalogCache)catalogCache=createRequire(import.meta.url)('./catalog.ts') as CatalogModule
  return catalogCache
}

export const extensionMigration=migration('extensions/1',tx=>{
  tx.run('CREATE TABLE domain_plans(project TEXT,version TEXT,revision INTEGER,actor TEXT,plan TEXT,PRIMARY KEY(project,version,revision))',[])
  tx.run('CREATE TABLE domain_lessons(project TEXT,version TEXT,id TEXT PRIMARY KEY,domain TEXT,author TEXT,note TEXT,limitation TEXT,reviewer TEXT)',[])
  tx.run('CREATE TABLE domain_attempts(effect TEXT PRIMARY KEY,project TEXT,version TEXT,device TEXT,request TEXT,state TEXT,receipt TEXT)',[])
  tx.run("CREATE UNIQUE INDEX domain_device ON domain_attempts(device) WHERE state IN ('running','unknown')",[])
})
export function locked(db:Store,s:Scope){
  const row=db.select<{plan:string}>('SELECT plan FROM domain_plans WHERE project=? AND version=? ORDER BY revision DESC LIMIT 1',[s.project,s.version],1)[0]
  return row?JSON.parse(row.plan) as Resolution|null:null
}
export function valid(plan:Resolution){
  const {planDigest,...body}=plan
  const {registry,modelRegistry,dataRegistry,foundationRegistry,previousRegistry}=catalog()
  const pinned=[registry,modelRegistry,dataRegistry,foundationRegistry,previousRegistry].find(r=>r.digest===plan.catalog)
  return !!pinned&&planDigest===sha(body)&&plan.locks.every(l=>pinned.locks.some(x=>x.id===l.id&&x.digest===l.digest&&x.version===l.version))
}
export function lessons(db:Store,s:Scope):Card[]{
  return db.select<{id:string,domain:string,note:string,limitation:string}>(
    'SELECT id,domain,note,limitation FROM domain_lessons WHERE project=? AND reviewer IS NOT NULL ORDER BY rowid DESC LIMIT 8',[s.project],8)
    .map(r=>({key:r.domain+'.experience.'+r.id,topic:'reviewed experience',procedure:r.note,limit:r.limitation,sources:[r.id]}))
}
export function dispatchActive(db:Store,s:Scope){
  return db.select(`SELECT id FROM dispatch_requests
    WHERE json_extract(body,'$.target.key.projectId')=? AND json_extract(body,'$.target.key.versionId')=?
    AND json_extract(body,'$.state') IN ('RESERVED','UNKNOWN','RUNNING','TIMEOUT_PENDING','START_REQUESTED','UNRESOLVED','PAUSED','CANCEL_REQUESTED') LIMIT 1`,
    [s.project,s.version],1).length>0
}
export function active(db:Store,s:Scope){
  return db.select("SELECT effect FROM domain_attempts WHERE project=? AND version=? AND state IN ('running','unknown') LIMIT 1",[s.project,s.version],1).length>0
}
function conflict():never{throw new Refusal(409,'CONFLICT')}
export function checkpointBinding(a:Attempt){
  return sha({key:a.key,graphRevision:a.graphRevision,inputs:a.inputs,provider:a.provider,build:a.build})
}
type Receipt={sha256:string,value:unknown}
// WAITING/RUNNING are normal accepted states; UNKNOWN means observation is lost or unverified.
export type Observation=
  |{state:'complete',receipt:Receipt,leaseEpoch?:number}
  |{state:'failed'|'unknown'|'waiting'|'running',leaseEpoch?:number}
export type AttemptStatus={state:'waiting'|'running',effect:string,leaseEpoch?:number}
type Submit=(effect:string)=>Promise<Observation>
export type WorkerPort={
  lease:{device:string,expires:number,epoch?:number}
  checkpoint?:(id:string)=>Promise<string|null>
  observe:(effect:string)=>Promise<Observation>
  identity:(effect:string)=>Promise<string|null>
  cancel:(effect:string,identity:string)=>Promise<void>
  confirmExit?:(effect:string)=>Promise<boolean>
  // Host-owned preflight runs before a new attempt is recorded (external occupancy, durable launch).
  preflight?:(effect:string)=>Promise<void>
}&({submit:Submit,run?:Submit}|{submit?:Submit,run:Submit})
// Host-owned ports only. A timeout or a lost child handle cannot establish terminal status.
// Reuse inflight/completed attempts. Only a confirmed failure permits a new request.
export function nextAttempt(db:Store,key:Attempt['key'],graphRevision:number){
  for(let attempt=1;attempt<=32;attempt++){
    const effect=sha({key,graphRevision,attempt})
    const row=db.select<{state:string}>('SELECT state FROM domain_attempts WHERE effect=?',[effect],1)[0]
    if(row?.state!=='failed')return attempt
  }
  return conflict()
}
export async function executeOnce(db:Store,a:Attempt,port:WorkerPort,authorize:()=>Promise<unknown>):Promise<Receipt|AttemptStatus>{
  if(!PHASES.includes(a.key.phase)||!Number.isSafeInteger(a.attempt)||a.attempt<1||
     !Number.isSafeInteger(a.graphRevision)||a.graphRevision<0||!a.inputs||!a.device||!a.build||!a.provider)return conflict()
  await authorize()
  const lease=port.lease
  if(!lease||typeof lease!=='object'||lease.device!==a.device||
     (lease.epoch!==undefined&&(!Number.isSafeInteger(lease.epoch)||lease.epoch<1)))return conflict()
  if(a.checkpoint!==null){
    if(!port.checkpoint||await port.checkpoint(a.checkpoint)!==checkpointBinding(a))return conflict()
    await authorize()
  }
  const effect=sha({key:a.key,graphRevision:a.graphRevision,attempt:a.attempt})
  const old=db.select<{state:string,request:string,receipt:string}>('SELECT * FROM domain_attempts WHERE effect=?',[effect],1)[0]
  if(old&&old.request!==sha(a))return conflict()
  if(old?.state==='complete')return JSON.parse(old.receipt) as Receipt
  if(old?.state==='failed')return conflict()
  if(!old){
    if(!Number.isSafeInteger(lease.expires)||lease.expires<=Date.now())return conflict()
    if(db.select("SELECT effect FROM domain_attempts WHERE device=? AND state IN ('running','unknown')",[a.device],1).length)return conflict()
    if(port.preflight)await port.preflight(effect)
    const op=db.transact(db.snapshot().revision,tx=>tx.run('INSERT INTO domain_attempts VALUES(?,?,?,?,?,?,?)',
      [effect,a.key.projectId,a.key.versionId,a.device,sha(a),'running',null]))
    if(op.kind!=='applied')return conflict()
  }
  const submit=port.submit??port.run
  if(!old&&!submit)return conflict()
  const outcome:Observation=await Promise.resolve().then(()=>old?port.observe(effect):submit!(effect)).catch(()=>({state:'unknown' as const}))
  // A port that has a fencing epoch must return that exact epoch on every observation.
  if(lease.epoch!==undefined){
    if(outcome.leaseEpoch===undefined||!Number.isSafeInteger(outcome.leaseEpoch)||outcome.leaseEpoch!==lease.epoch)return conflict()
  }else if(outcome.leaseEpoch!==undefined)return conflict()
  if(outcome.state==='waiting'||outcome.state==='running'){
    const touched=db.transact(db.snapshot().revision,tx=>tx.run("UPDATE domain_attempts SET state='running' WHERE effect=? AND state IN ('running','unknown')",[effect]))
    if(touched.kind!=='applied')return conflict()
    await authorize()
    return outcome.leaseEpoch===undefined?{state:outcome.state,effect}:{state:outcome.state,effect,leaseEpoch:outcome.leaseEpoch}
  }
  if(outcome.state==='complete'&&!/^[a-f0-9]{64}$/.test(outcome.receipt.sha256))return conflict()
  const receipt=outcome.state==='complete'?JSON.stringify(outcome.receipt):null
  const changed=db.transact(db.snapshot().revision,tx=>tx.run("UPDATE domain_attempts SET state=?,receipt=? WHERE effect=? AND state IN ('running','unknown')",[outcome.state,receipt,effect]))
  if(changed.kind!=='applied'||outcome.state!=='complete')return conflict()
  await authorize()
  const saved=db.select<{receipt:string}>("SELECT receipt FROM domain_attempts WHERE effect=? AND state='complete'",[effect],1)[0]
  if(saved?.receipt!==receipt)return conflict()
  return outcome.receipt
}
export async function cancelObserved(db:Store,a:Attempt,port:WorkerPort,authorize:()=>Promise<unknown>){
  const effect=sha({key:a.key,graphRevision:a.graphRevision,attempt:a.attempt})
  await authorize()
  const identity=await port.identity(effect)
  await authorize()
  if(!identity||!db.select("SELECT effect FROM domain_attempts WHERE effect=? AND request=? AND state IN ('running','unknown')",[effect,sha(a)],1).length)return conflict()
  await port.cancel(effect,identity)
}

export const generalMigration=migration('extensions/2',tx=>{
 tx.run('CREATE TABLE general_history(project TEXT,version TEXT,pin TEXT,revision INTEGER,journal TEXT,PRIMARY KEY(project,version,pin,revision))',[])
})
