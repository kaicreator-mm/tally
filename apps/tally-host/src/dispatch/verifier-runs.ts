import {digest} from '../../../../packages/tally-engineering-business/v220.ts'
import {targetKey,type TaskKey} from '../../../../packages/tally-contracts/src/teams/index.ts'
import {migration,type Store} from '../storage/index.ts'

// Same expression for migration and lookup. A non-unique index preserves even duplicated
// historical rows. The store obtains the SQLite writer lock before check-and-set.
const runKey=`CASE
 WHEN json_extract(body,'$.verifierRun') IS NOT NULL THEN json_extract(body,'$.verifierRun')
 WHEN json_extract(body,'$.proof.task') IN ('IT','Q2','Q3','O3')
   AND json_valid(json_extract(body,'$.proof.output'))
 THEN trim(json_extract(json_extract(body,'$.proof.output'),'$.run'))
 END`
export const RUN_LOOKUP=`SELECT 1 FROM dispatch_requests INDEXED BY dispatch_verifier_run
 WHERE (${runKey})=? LIMIT 1`

export const VERIFIER_RUNS=migration('verifier-runs/1',tx=>{
 tx.run(`CREATE INDEX dispatch_verifier_run ON dispatch_requests ((${runKey}))`,[])
 tx.run(`CREATE TABLE verifier_no_effect(
  request TEXT PRIMARY KEY,attempt TEXT NOT NULL,reviewer TEXT NOT NULL,
  evidence TEXT NOT NULL UNIQUE,original TEXT NOT NULL,through_row INTEGER NOT NULL,recorded_at TEXT NOT NULL)`,[])
})

// Only retry a revision conflict. No adapter, model or archive operations in this callback.
type Tx=Parameters<Parameters<Store['transact']>[1]>[0]
export function ledgerWrite<T>(store:Store,work:(tx:Tx)=>T){
 for(let attempt=0;attempt<4;attempt++){
  const result=store.transact(store.snapshot().revision,work)
  if(result.kind!=='conflict')return result
 }
 return {kind:'busy'} as const
}

export function reserveVerifierRun(store:Store,requestId:string,run:string){
 const key=run.trim()
 if(!key)return 'INVALID_RECEIPT'
 const result=ledgerWrite(store,tx=>{
  const row=tx.get<{rev:number,body:string}>('SELECT rev,body FROM dispatch_requests WHERE id=?',[requestId])
  if(!row)return 'LEDGER_REFUSED'
  const data=JSON.parse(row.body)
  if(data.state!=='RESERVED'||data.verifierRun!==undefined)return 'LEDGER_REFUSED'
  if(tx.get(RUN_LOOKUP,[key]))return 'VERIFIER_RUN_REUSED'
  const rev=row.rev+1
  tx.run('UPDATE dispatch_requests SET rev=?,body=? WHERE id=?',[rev,JSON.stringify({...data,rev,verifierRun:key}),requestId])
  return null
 })
 return result.kind==='applied'?result.value:result.kind==='busy'?'LEDGER_BUSY':'LEDGER_REFUSED'
}

// Programmatic host capability only. An adapter exception cannot prove absence of effects.
// Require an external check of the exact attestation and the independent frozen-plan reviewer.
type NoEffect=Readonly<{
 requestId:string,attemptId:string,projectId:string,versionId:string,task:string,
 reviewer:string,evidenceDigest:string,outcome:'NO_EFFECT'
}>
export function reconcileVerifierNoEffect(store:Store,input:NoEffect,confirm:(record:NoEffect)=>boolean){
 const denied='RECONCILIATION_REFUSED'
 if(!input||input.outcome!=='NO_EFFECT'||typeof confirm!=='function')return denied
 const {requestId,attemptId,projectId,versionId,task,reviewer,evidenceDigest,outcome}=input
 if(![requestId,attemptId,projectId,versionId,task,reviewer,evidenceDigest].every(x=>typeof x==='string'&&x.trim())||
    !/^[0-9a-f]{64}$/.test(evidenceDigest)||!['IT','Q2','Q3','O3'].includes(task))return denied
 try{
  if(confirm(Object.freeze({requestId,attemptId,projectId,versionId,task,reviewer,evidenceDigest,outcome}))!==true)return denied
  const result=ledgerWrite(store,tx=>{
   const row=tx.get<{body:string,rev:number}>('SELECT body,rev FROM dispatch_requests WHERE id=? AND attempt=?',[requestId,attemptId])
   if(!row)return denied
   const d=JSON.parse(row.body),key=d.target?.key
   const phase=task==='IT'?'implementation':task==='O3'?'operations':'testing'
   if(d.id!==requestId||d.attempt!==attemptId||d.state!=='UNKNOWN'||d.reason!=='ADAPTER_ERROR'||
      d.verifierRun!==undefined||d.target?.kind!=='TASK'||key?.projectId!==projectId||key.versionId!==versionId||
      key.phase!==phase||key.taskId!==task||d.proof?.task!==task||d.proof.output!==''||
      !d.proof.actor||d.proof.actor.trim().toLowerCase()===reviewer.trim().toLowerCase())return denied
   const repoId=parseInt(digest(['project',projectId]).slice(0,10),16)+10000
   const event=tx.get<{record:string}>('SELECT record FROM plan_events WHERE scope=? ORDER BY seq DESC LIMIT 1',
    [digest([repoId,projectId,versionId,phase])])
   const plan=event&&JSON.parse(event.record)
   if(!plan?.frozen||!plan.approval||plan.digest!==d.proof.plan||plan.review?.actor!==reviewer||
      tx.get('SELECT 1 FROM verifier_no_effect WHERE request=? OR evidence=?',[requestId,evidenceDigest]))return denied
   const through=tx.get<{n:number}>('SELECT max(rowid) AS n FROM chat_outbox',[])?.n
   if(!through)return denied
   tx.run('INSERT INTO verifier_no_effect VALUES(?,?,?,?,?,?,?)',
    [requestId,attemptId,reviewer,evidenceDigest,row.body,through,new Date().toISOString()])
   // Retain the original UNKNOWN row verbatim in the audit record. No success is granted.
   const rev=row.rev+1
   tx.run('UPDATE dispatch_requests SET rev=?,body=? WHERE id=?',
    [rev,JSON.stringify({...d,rev,state:'FAILED',reason:'RECONCILED_NO_EFFECT'}),requestId])
   return 'RECONCILED_NO_EFFECT'
  })
  return result.kind==='applied'?result.value:result.kind==='busy'?'LEDGER_BUSY':denied
 }catch{return denied}
}

// A queued checkpoint created before clearance cannot become an implicit retry.
export function verificationBarrier(reader:{get:(sql:string,params:string[])=>unknown},key:TaskKey,id:string){
 const target=targetKey({kind:'TASK',key})
 if(reader.get(`SELECT 1 FROM dispatch_requests r JOIN chat_outbox o ON o.request=r.id
  JOIN chat_thread t ON t.id=o.thread WHERE t.target_key=? AND
  json_extract(r.body,'$.state') IN ('PENDING','RESERVED','UNKNOWN') LIMIT 1`,[target]))return 'RECONCILE_REQUIRED'
 if(reader.get(`SELECT 1 FROM verifier_no_effect v JOIN chat_outbox o ON o.request=v.request
  JOIN chat_thread t ON t.id=o.thread WHERE t.target_key=? AND
  v.through_row >= (SELECT rowid FROM chat_outbox WHERE request=?) LIMIT 1`,[target,id]))return 'NEW_CHECKPOINT_REQUIRED'
 return null
}
