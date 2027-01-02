import {existsSync,mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createNew,openKnown} from '../../../../../apps/tally-host/src/storage/index.ts'
import {extensionMigration} from '../../../../../apps/tally-host/src/domains/state.ts'
import {r11WorkerMigration,workerTimeline} from '../../../../../apps/tally-host/src/domains/r11/worker.ts'

export const runLock='ab'.repeat(32)
export const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
export const auth=async()=>{}
export function attempt(project='p-one',device='cpu-one',number=1,checkpoint=null){
 return {key:{projectId:project,versionId:'v',phase:'implementation',taskId:'r11-fixture'},graphRevision:1,
  attempt:number,provider:'r11-cpu-fixture',build:'cd'.repeat(32),device,inputs:'ef'.repeat(32),checkpoint}
}
export function open(directory){
 const result=openKnown({directory,namespace:'tally',migrations:[extensionMigration,r11WorkerMigration]})
 if(result.kind!=='opened')throw Error(JSON.stringify(result))
 return result.store
}
export function world(t){
 const directory=mkdtempSync(join(tmpdir(),'r11-c01-')),root=join(directory,'worker')
 mkdirSync(root)
 const made=createNew({directory,namespace:'tally',migrations:[extensionMigration,r11WorkerMigration]})
 if(made.kind!=='opened')throw Error(JSON.stringify(made))
 let store=made.store
 const pids=new Set()
 t.after(async()=>{
  for(const pid of pids){try{process.kill(pid,'SIGKILL')}catch{}}
  try{store.close()}catch{}
  rmSync(directory,{recursive:true,force:true})
 })
 return {directory,root,get store(){return store},set store(value){store=value},pids}
}
export function identity(root,effect){
 return JSON.parse(readFileSync(join(root,effect,'identity.json'),'utf8'))
}
export async function until(fn,timeout=15000){
 const end=Date.now()+timeout
 let last
 while(Date.now()<end){
  try{const value=await fn();if(value)return value}catch(error){last=error}
  await sleep(50)
 }
 throw last??Error('TIMEOUT')
}
export async function settle(store,a,port){
 return until(async()=>{
  try{return await execute(store,a,port)}catch(error){
   if(error?.status===409||error?.code==='CONFLICT')return null
   throw error
  }
 })
}
// Optional evidence dump for the exact acceptance run; normal test runs do not write files.
export function snapshot(w,label,effects,extra={}){
 const directory=process.env.R11_C01_EVIDENCE_DIR
 if(!directory)return
 mkdirSync(directory,{recursive:true})
 const store=w.store
 const workers=store.select('SELECT effect,device,epoch,state,cancel_requested,identity IS NOT NULL AS has_identity,result IS NOT NULL AS has_result FROM r11_workers ORDER BY effect',[],100)
 const leases=store.select('SELECT * FROM r11_worker_leases ORDER BY device',[],100)
 const leaseLog=store.select('SELECT * FROM r11_lease_log ORDER BY device,epoch,at,event',[],1000)
 const checkpoints=store.select('SELECT id,effect,epoch,global_step,binding FROM r11_checkpoints ORDER BY id',[],100)
 const consumption=store.select('SELECT * FROM r11_checkpoint_consumption ORDER BY id',[],100)
 const attempts=store.select('SELECT effect,device,state FROM domain_attempts ORDER BY effect',[],100)
 const timelines={}
 for(const effect of effects)timelines[effect]=workerTimeline(store,effect)
 const identityFiles=effects.filter(effect=>existsSync(join(w.root,effect,'identity.json')))
 writeFileSync(join(directory,`${label}.json`),JSON.stringify({label,workers,leases,leaseLog,checkpoints,consumption,attempts,timelines,identityFiles,extra},null,2))
}
import {executeOnce} from '../../../../../apps/tally-host/src/domains/state.ts'
async function execute(store,a,port){return executeOnce(store,a,port,auth)}
