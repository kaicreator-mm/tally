import {existsSync,mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {extensionMigration} from '../../../../../apps/tally-host/src/domains/state.ts'
import {r11WorkerMigrations,workerTimeline} from '../../../../../apps/tally-host/src/domains/r11/worker.ts'
import {createTestStore,openTestStore} from './test-store.mjs'
import {executeOnce} from '../../../../../apps/tally-host/src/domains/state.ts'

// Prefer the real Host store when its pinned SDK is installed. Source-only CI checkouts run the
// same SQLite contract through test-store.mjs instead of failing module resolution before tests.
let storage=null
try{
 storage=await import('../../../../../apps/tally-host/src/storage/index.ts')
}catch(error){
 const missingSdk=error?.code==='ERR_MODULE_NOT_FOUND'&&String(error?.message).includes('@kaicreator/domain-harness')
 if(!missingSdk)throw error
}
export const storageBackend=storage?'domain-harness-sqlite':'node-sqlite-fallback'
const migrations=[extensionMigration,...r11WorkerMigrations]

export const runLock='ab'.repeat(32)
export const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
export const auth=async()=>{}
export function attempt(project='p-one',device='cpu-one',number=1,checkpoint=null){
 return {key:{projectId:project,versionId:'v',phase:'implementation',taskId:'r11-fixture'},graphRevision:1,
  attempt:number,provider:'r11-cpu-fixture',build:'cd'.repeat(32),device,inputs:'ef'.repeat(32),checkpoint}
}
export function open(directory){
 const options={directory,namespace:'tally',migrations}
 const result=storage?storage.openKnown(options):openTestStore(options)
 if(result.kind!=='opened')throw Error(JSON.stringify(result))
 return result.store
}
export function world(t){
 const directory=mkdtempSync(join(tmpdir(),'r11-c01-')),root=join(directory,'worker')
 mkdirSync(root)
 const options={directory,namespace:'tally',migrations}
 const made=storage?storage.createNew(options):createTestStore(options)
 if(made.kind!=='opened')throw Error(JSON.stringify(made))
 let store=made.store
 const pids=new Set()
 t.after(async()=>{
  for(const pid of pids){try{process.kill(pid,'SIGKILL')}catch{}}
  const end=Date.now()+1500
  while(Date.now()<end){
   let alive=false
   for(const pid of pids){try{process.kill(pid,0);alive=true}catch{}}
   if(!alive)break
   await new Promise(resolve=>setTimeout(resolve,20))
  }
  try{store.close()}catch{}
  rmSync(directory,{recursive:true,force:true,maxRetries:10,retryDelay:50})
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
  try{
   const value=await executeOnce(store,a,port,auth)
   if(value&&typeof value==='object'&&(value.state==='running'||value.state==='waiting'))return null
   return value
  }catch(error){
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
 const launches=store.select('SELECT effect,pid,birth,at FROM r11_worker_launches ORDER BY effect',[],100)
 const timelines={}
 for(const effect of effects)timelines[effect]=workerTimeline(store,effect)
 const identityFiles=effects.filter(effect=>existsSync(join(w.root,effect,'identity.json')))
 writeFileSync(join(directory,`${label}.json`),JSON.stringify({label,storageBackend,workers,leases,leaseLog,checkpoints,consumption,attempts,launches,timelines,identityFiles,extra},null,2))
}
