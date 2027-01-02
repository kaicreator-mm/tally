import type {SQLiteTransaction} from '@kaicreator/domain-harness'
import {migration} from '../../storage/migrations.ts'
import type {Store} from '../../storage/store.ts'
import {Refusal} from '../../ports/index.ts'

// Host-owned execution metadata. Worker event/result files remain the only worker-written log.
export const r11WorkerMigration=migration('r11-worker/1',tx=>{
 tx.run('CREATE TABLE r11_device_epochs(device TEXT PRIMARY KEY,epoch INTEGER NOT NULL CHECK(epoch>0))',[])
 tx.run('CREATE TABLE r11_worker_leases(device TEXT PRIMARY KEY,effect TEXT UNIQUE NOT NULL,epoch INTEGER NOT NULL,expires INTEGER NOT NULL,owner TEXT NOT NULL)',[])
 tx.run('CREATE TABLE r11_workers(effect TEXT PRIMARY KEY,device TEXT NOT NULL,epoch INTEGER NOT NULL,request TEXT NOT NULL,identity TEXT,result TEXT,state TEXT NOT NULL,cancel_requested INTEGER NOT NULL DEFAULT 0)',[])
 tx.run('CREATE TABLE r11_checkpoints(id TEXT PRIMARY KEY,effect TEXT NOT NULL,epoch INTEGER NOT NULL,global_step INTEGER NOT NULL,binding TEXT NOT NULL)',[])
 tx.run("CREATE UNIQUE INDEX r11_worker_active_device ON r11_workers(device) WHERE state IN ('submitted','running','unknown','cancelling')",[])
 tx.run('CREATE TABLE r11_worker_timeline(effect TEXT NOT NULL,seq INTEGER NOT NULL,at INTEGER NOT NULL,type TEXT NOT NULL,detail TEXT NOT NULL,PRIMARY KEY(effect,seq))',[])
 tx.run('CREATE TABLE r11_checkpoint_consumption(id TEXT PRIMARY KEY,effect TEXT NOT NULL,source_effect TEXT NOT NULL,epoch INTEGER NOT NULL)',[])
 tx.run('CREATE TABLE r11_lease_log(device TEXT NOT NULL,epoch INTEGER NOT NULL,effect TEXT NOT NULL,event TEXT NOT NULL,at INTEGER NOT NULL,expires INTEGER,detail TEXT NOT NULL,PRIMARY KEY(device,epoch,event))',[])
})
// Additive migration after published r11-worker/1: launch receipts live in their own version.
export const r11WorkerLaunchMigration=migration('r11-worker/2',tx=>{
 tx.run('CREATE TABLE IF NOT EXISTS r11_worker_launches(effect TEXT PRIMARY KEY,pid INTEGER NOT NULL,birth TEXT,at INTEGER NOT NULL)',[])
})
export const r11WorkerMigrations=[r11WorkerMigration,r11WorkerLaunchMigration]

export type WorkerRow={effect:string,device:string,epoch:number,request:string,identity:string|null,result:string|null,state:string,cancel_requested:number}
export type LeaseRow={device:string,effect:string,epoch:number,expires:number,owner:string}
export type LaunchRow={effect:string,pid:number,birth:string|null,at:number}
export type CheckpointRow={id:string,effect:string,epoch:number,global_step:number,binding:string}
export type ConsumptionRow={id:string,effect:string,source_effect:string,epoch:number}
export type LeaseLogRow={device:string,epoch:number,effect:string,event:string,at:number,expires:number|null,detail:string}
export type TimelineEvent={seq:number,at:number,type:string,detail:Record<string,unknown>}
function conflict():never{throw new Refusal(409,'CONFLICT')}

export function workerTransaction<T>(db:Store,work:(tx:SQLiteTransaction)=>T):T{
 for(let retry=0;retry<16;retry++){
  const outcome=db.transact(db.snapshot().revision,work)
  if(outcome.kind==='applied')return outcome.value
  if(outcome.kind==='refused')conflict()
 }
 return conflict()
}
export function workerOf(db:Store,effect:string){
 return db.select<WorkerRow>('SELECT * FROM r11_workers WHERE effect=?',[effect],1)[0]??null
}
export function leaseOf(db:Store,device:string){
 return db.select<LeaseRow>('SELECT * FROM r11_worker_leases WHERE device=?',[device],1)[0]??null
}
export function launchOf(db:Store,effect:string){
 return db.select<LaunchRow>('SELECT * FROM r11_worker_launches WHERE effect=?',[effect],1)[0]??null
}
export function checkpointOf(db:Store,id:string){
 return db.select<CheckpointRow>('SELECT * FROM r11_checkpoints WHERE id=?',[id],1)[0]??null
}
export function consumptionOf(db:Store,id:string){
 return db.select<ConsumptionRow>('SELECT * FROM r11_checkpoint_consumption WHERE id=?',[id],1)[0]??null
}
export function leaseLog(db:Store,device:string){
 return db.select<LeaseLogRow>('SELECT * FROM r11_lease_log WHERE device=? ORDER BY at,epoch,event',[device],1000)
}
export function nextWorkerEpoch(db:Store,effect:string,device:string){
 const existing=workerOf(db,effect)
 if(existing)return existing.epoch
 const row=db.select<{epoch:number}>('SELECT epoch FROM r11_device_epochs WHERE device=?',[device],1)[0]
 return (row?.epoch??0)+1
}
export function appendTimelineTx(tx:SQLiteTransaction,effect:string,at:number,type:string,detail:Record<string,unknown>={}){
 if(!Number.isSafeInteger(at)||!type)conflict()
 const row=tx.get<{seq:number}>('SELECT COALESCE(MAX(seq),0)+1 AS seq FROM r11_worker_timeline WHERE effect=?',[effect])
 tx.run('INSERT INTO r11_worker_timeline VALUES(?,?,?,?,?)',[effect,Number(row?.seq??1),at,type,JSON.stringify(detail)])
}
export function appendTimeline(db:Store,effect:string,at:number,type:string,detail:Record<string,unknown>={}){
 workerTransaction(db,tx=>appendTimelineTx(tx,effect,at,type,detail))
}
export function workerTimeline(db:Store,effect:string):TimelineEvent[]{
 return db.select<{seq:number,at:number,type:string,detail:string}>(
  'SELECT seq,at,type,detail FROM r11_worker_timeline WHERE effect=? ORDER BY seq',[effect],10000)
  .map(row=>({seq:row.seq,at:row.at,type:row.type,detail:JSON.parse(row.detail) as Record<string,unknown>}))
}
export function recordLeaseEventTx(tx:SQLiteTransaction,device:string,epoch:number,effect:string,event:string,at:number,expires:number|null,detail:Record<string,unknown>={}){
 tx.run('INSERT OR IGNORE INTO r11_lease_log(device,epoch,effect,event,at,expires,detail) VALUES(?,?,?,?,?,?,?)',
  [device,epoch,effect,event,at,expires,JSON.stringify(detail)])
}
export function recordLeaseExpired(db:Store,worker:WorkerRow,lease:LeaseRow,at:number){
 return workerTransaction(db,tx=>{
  const existed=tx.get<{event:string}>('SELECT event FROM r11_lease_log WHERE device=? AND epoch=? AND event=?',[worker.device,worker.epoch,'EXPIRE'])
  if(existed)return false
  recordLeaseEventTx(tx,worker.device,worker.epoch,worker.effect,'EXPIRE',at,lease.expires,{effect:worker.effect})
  appendTimelineTx(tx,worker.effect,at,'LEASE_EXPIRED',{epoch:worker.epoch,expires:lease.expires})
  return true
 })
}
export function recordLeaseMissing(db:Store,worker:WorkerRow,at:number){
 return workerTransaction(db,tx=>{
  const existed=tx.get<{event:string}>('SELECT event FROM r11_lease_log WHERE device=? AND epoch=? AND event=?',[worker.device,worker.epoch,'MISSING'])
  if(existed)return false
  recordLeaseEventTx(tx,worker.device,worker.epoch,worker.effect,'MISSING',at,null,{effect:worker.effect})
  appendTimelineTx(tx,worker.effect,at,'LEASE_MISSING',{epoch:worker.epoch})
  return true
 })
}
export function recordLaunch(db:Store,effect:string,pid:number,birth:string|null,at:number){
 if(!Number.isSafeInteger(pid)||pid<=0)conflict()
 return workerTransaction(db,tx=>{
  const existing=tx.get<LaunchRow>('SELECT * FROM r11_worker_launches WHERE effect=?',[effect])
  if(existing){
   if(existing.birth===null&&birth!==null){
    tx.run('UPDATE r11_worker_launches SET birth=? WHERE effect=?',[birth,effect])
    return {...existing,birth}
   }
   return existing
  }
  const worker=tx.get<WorkerRow>('SELECT * FROM r11_workers WHERE effect=?',[effect])
  if(!worker)conflict()
  tx.run('INSERT INTO r11_worker_launches(effect,pid,birth,at) VALUES(?,?,?,?)',[effect,pid,birth,at])
  appendTimelineTx(tx,effect,at,'LAUNCHED',{epoch:worker.epoch,pid,birth})
  return {effect,pid,birth,at}
 })
}
export function persistWorkerIdentity(db:Store,effect:string,identity:string,at:number){
 return workerTransaction(db,tx=>{
  const worker=tx.get<WorkerRow>('SELECT * FROM r11_workers WHERE effect=?',[effect])
  if(!worker||['complete','failed'].includes(worker.state))conflict()
  if(worker.identity!==null){
   if(worker.identity!==identity)return {stored:false,unchanged:false,identity:worker.identity}
   return {stored:false,unchanged:true,identity:worker.identity}
  }
  tx.run("UPDATE r11_workers SET identity=?,state=CASE WHEN state='submitted' THEN 'running' ELSE state END WHERE effect=?",[identity,effect])
  const parsed=JSON.parse(identity) as {pid?:unknown}
  appendTimelineTx(tx,effect,at,'STARTED',{epoch:worker.epoch,pid:typeof parsed.pid==='number'?parsed.pid:null})
  return {stored:true,unchanged:true,identity}
 })
}
export function markAttemptFailedWithoutWorker(db:Store,effect:string,at:number,detail:Record<string,unknown>={}){
 return workerTransaction(db,tx=>{
  const worker=tx.get<WorkerRow>('SELECT * FROM r11_workers WHERE effect=?',[effect])
  if(worker)return false
  const attempt=tx.get<{state:string}>('SELECT state FROM domain_attempts WHERE effect=?',[effect])
  if(!attempt||['complete','failed'].includes(attempt.state))return false
  tx.run("UPDATE domain_attempts SET state='failed' WHERE effect=? AND state IN ('running','unknown')",[effect])
  appendTimelineTx(tx,effect,at,'RECONCILE_NOT_STARTED',detail)
  return true
 })
}
export function markWorkerComplete(db:Store,effect:string,receipt:string,at:number){
 return workerTransaction(db,tx=>{
  const worker=tx.get<WorkerRow>('SELECT * FROM r11_workers WHERE effect=?',[effect])
  if(!worker||worker.state==='failed')return false
  if(worker.state==='complete')return true
  tx.run("UPDATE r11_workers SET state='complete',result=? WHERE effect=?",[receipt,effect])
  tx.run('DELETE FROM r11_worker_leases WHERE device=? AND effect=? AND epoch=?',[worker.device,effect,worker.epoch])
  recordLeaseEventTx(tx,worker.device,worker.epoch,effect,'RELEASE',at,null,{outcome:'complete'})
  appendTimelineTx(tx,effect,at,'COMPLETED',{epoch:worker.epoch,receipt:JSON.parse(receipt).sha256})
  appendTimelineTx(tx,effect,at,'EXIT_CONFIRMED',{epoch:worker.epoch,terminal:'complete'})
  return true
 })
}
export function markWorkerFailed(db:Store,effect:string,at:number,detail:Record<string,unknown>={}){
 return workerTransaction(db,tx=>{
  const worker=tx.get<WorkerRow>('SELECT * FROM r11_workers WHERE effect=?',[effect])
  if(!worker||['complete','failed'].includes(worker.state))return worker?.state==='failed'
  tx.run("UPDATE domain_attempts SET state='failed' WHERE effect=? AND state IN ('running','unknown')",[effect])
  tx.run("UPDATE r11_workers SET state='failed' WHERE effect=?",[effect])
  tx.run('DELETE FROM r11_worker_leases WHERE device=? AND effect=? AND epoch=?',[worker.device,effect,worker.epoch])
  recordLeaseEventTx(tx,worker.device,worker.epoch,effect,'RELEASE',at,null,{outcome:'failed'})
  appendTimelineTx(tx,effect,at,'EXIT_CONFIRMED',{epoch:worker.epoch,...detail})
  return true
 })
}
