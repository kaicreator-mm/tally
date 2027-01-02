// Physical-device WorkerPort for R11. Host owns the ledger; the fixed worker entry owns its own
// run log, identity, checkpoint and result files. Dispatch goes through the existing R8
// Executor/File elements; no client-selected executable, path or shell string is accepted.
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {isAbsolute} from 'node:path'
import {fileURLToPath} from 'node:url'
import {mkdir} from 'node:fs/promises'
import type {Attempt} from '../../../../../../packages/tally-contracts/src/extensions.ts'
import {canonical} from '../../../../../../packages/tally-contracts/src/extensions.ts'
import {parseRunSpec,runEffect,sha256} from '../../../../../../packages/tally-contracts/src/r11/index.ts'
import type {RunSpec} from '../../../../../../packages/tally-contracts/src/r11/index.ts'
import type {Store} from '../../../storage/store.ts'
import {Refusal} from '../../../ports/index.ts'
import {checkpointBinding,type Observation,type WorkerPort} from '../../../domains/state.ts'
import {
 appendTimeline,appendTimelineTx,checkpointOf,consumptionOf,launchOf,leaseOf,markAttemptFailedWithoutWorker,
 markWorkerComplete,markWorkerFailed,nextWorkerEpoch,persistWorkerIdentity,recordLaunch,recordLeaseEventTx,
 recordLeaseExpired,recordLeaseMissing,workerOf,workerTransaction,
 type CheckpointRow,type ConsumptionRow,type LaunchRow,type LeaseRow,type WorkerRow,
} from '../../../domains/r11/worker.ts'
import {
 birthNumber,birthToleranceMs,killControlledTree,listProcesses,matchesBirth,osBirthMs,processAlive,sleep,
 treeOf,type TreeView,
} from './process-tree.ts'

type FileInfo={name:string,type:'file'|'dir',size:number|null}
type FileEndpoint={
 stat:(path:string)=>Promise<FileInfo|null>
 read:(path:string)=>AsyncIterable<Uint8Array>
}
type ExecutorOutcome={status:string,exitCode:number|null,stdout:string,stderr:string,code?:string}
type LocalExecutor={
 run:(request:{program:string,args?:string[],cwd?:string,stdin?:string|Uint8Array,timeoutMs?:number})=>Promise<ExecutorOutcome>
}
const elementRequire=createRequire(import.meta.url)
const createFileLocal=(elementRequire('../../../elements/r8/file/local.mjs') as {
 local:(root:string,options?:{readOnly?:boolean})=>FileEndpoint
}).local
const createExecutorLocal=(elementRequire('../../../elements/r8/executor/local.mjs') as {
 local:(options?:{maxOutput?:number})=>LocalExecutor
}).local
function conflict():never{throw new Refusal(409,'CONFLICT')}
const sha=(x:unknown)=>createHash('sha256').update(canonical(x)).digest('hex')
const digestPattern=/^[a-f0-9]{64}$/
const identityWaitDefault=5000
// Host process-local guard: a concurrent observer must not reconcile an in-flight submit before
// its launch receipt is durable. A restarted Host starts with an empty set and reconciles.
const inFlightLaunches=new Set<string>()

export type WorkerJob={steps?:number,checkpointAt?:number,holdAfterCheckpoint?:boolean,spawnChild?:boolean,exitBeforeIdentity?:boolean}
export type ExternalProcess={pid:number,birth:string}
export type PersistentWorkerOptions={
 attempt:Attempt
 runLock?:string
 runSpec?:RunSpec
 root:string
 job?:WorkerJob
 inspectExternal?:()=>Promise<ExternalProcess[]>
 authorize?:()=>Promise<unknown>
 now?:()=>number
 leaseMs?:number
 resumeFromEffect?:string
 identityWaitMs?:number
}
export type WorkerTree=TreeView
export type PersistentWorkerPort=WorkerPort&{
 lease:{device:string,expires:number,epoch?:number}
 submit:(effect:string)=>Promise<Observation>
 observe:(effect:string)=>Promise<Observation>
 identity:(effect:string)=>Promise<string|null>
 cancel:(effect:string,identity:string)=>Promise<void>
 checkpoint:(id:string)=>Promise<string|null>
 confirmExit:(effect:string)=>Promise<boolean>
 tree:(effect:string)=>Promise<WorkerTree>
}

type WorkerIdentity={schemaVersion:1,effect:string,device:string,leaseEpoch:number,runLock:string,pid:number,birth:string,
 root:{pid:number,birth:string},startedAt:string}
type CheckpointFile={schemaVersion:1,type:'R11.CpuFixtureCheckpoint',id:string,effect:string,leaseEpoch:number,globalStep:number,runLock:string}
type ResumeFrom={effect:string,checkpointId:string,sourceEpoch:number,globalStep:number}
type LaunchFile={schemaVersion:1,effect:string,leaseEpoch:number,pid:number,at:number}
type ResolvedJob={steps:number,checkpointAt?:number,holdAfterCheckpoint?:boolean,spawnChild?:boolean,exitBeforeIdentity?:boolean}
const emptyTree=():TreeView=>({root:null,members:[],orphans:[]})

function resolveOptions(options:PersistentWorkerOptions){
 if(!isAbsolute(options.root)||options.root.includes('\0'))conflict()
 if(options.resumeFromEffect!==undefined&&!digestPattern.test(options.resumeFromEffect))conflict()
 let runLock=options.runLock
 let stepBudget:number|undefined
 let resolved:ResolvedJob|undefined
 if(options.runSpec!==undefined){
  const parsed=parseRunSpec(options.runSpec)
  if(!parsed.ok)conflict()
  const spec=parsed.value
  if(canonical(spec.key)!==canonical(options.attempt.key)||spec.graphRevision!==options.attempt.graphRevision||
     spec.sourceLock!==options.attempt.inputs)conflict()
  if(runLock!==undefined&&runLock!==spec.runLock)conflict()
  runLock=spec.runLock
  stepBudget=spec.stepBudget
 }
 if(runLock===undefined||!digestPattern.test(runLock))conflict()
 const raw=options.job??{}
 const steps=raw.steps??stepBudget
 if(steps===undefined||!Number.isSafeInteger(steps)||steps<1||steps>1000)conflict()
 if(stepBudget!==undefined&&steps>stepBudget)conflict()
 if(raw.checkpointAt!==undefined&&(!Number.isSafeInteger(raw.checkpointAt)||raw.checkpointAt<1||raw.checkpointAt>steps))conflict()
 if(raw.holdAfterCheckpoint!==undefined&&typeof raw.holdAfterCheckpoint!=='boolean')conflict()
 if(raw.spawnChild!==undefined&&typeof raw.spawnChild!=='boolean')conflict()
 if(raw.exitBeforeIdentity!==undefined&&typeof raw.exitBeforeIdentity!=='boolean')conflict()
 resolved={steps}
 if(raw.checkpointAt!==undefined)resolved.checkpointAt=raw.checkpointAt
 if(raw.holdAfterCheckpoint!==undefined)resolved.holdAfterCheckpoint=raw.holdAfterCheckpoint
 if(raw.spawnChild!==undefined)resolved.spawnChild=raw.spawnChild
 if(raw.exitBeforeIdentity!==undefined)resolved.exitBeforeIdentity=raw.exitBeforeIdentity
 return {runLock,stepBudget,job:resolved}
}
async function readText(file:FileEndpoint,path:string):Promise<string|null>{
 try{
  const info=await file.stat(path)
  if(!info||info.type!=='file')return null
  const chunks:Buffer[]=[]
  for await(const chunk of file.read(path))chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks).toString('utf8')
 }catch(error){
  const code=(error as {code?:string}).code
  if(code==='ENOENT')return null
  if(code==='NOT_DIRECTORY'||code==='NOT_FILE')conflict()
  throw error
 }
}

export function createPersistentWorkerPort(db:Store,options:PersistentWorkerOptions):PersistentWorkerPort{
 const attempt=options.attempt
 const {runLock,stepBudget,job}=resolveOptions(options)
 const now=options.now??Date.now
 const leaseMs=options.leaseMs??30000
 if(!Number.isSafeInteger(leaseMs)||leaseMs<1)conflict()
 const identityWaitMs=options.identityWaitMs??identityWaitDefault
 if(!Number.isSafeInteger(identityWaitMs)||identityWaitMs<1)conflict()
 const effect=runEffect(attempt)
 const file=createFileLocal(options.root)
 const executor=createExecutorLocal({maxOutput:65536})
 const entry=fileURLToPath(new URL('./worker-entry.ts',import.meta.url))
 const observedOnce=new Set<string>()
 const driftLogged=new Set<string>()
 const authorize=async()=>{ if(options.authorize)await options.authorize() }

 const parseIdentity=(text:string,expected:{effect:string,epoch:number}):WorkerIdentity=>{
  let raw:unknown
  try{raw=JSON.parse(text)}catch{conflict()}
  if(!raw||typeof raw!=='object'||Array.isArray(raw))conflict()
  const o=raw as Record<string,unknown>,root=o.root as Record<string,unknown>|undefined
  if(o.schemaVersion!==1||o.effect!==expected.effect||o.leaseEpoch!==expected.epoch||
     o.device!==attempt.device||o.runLock!==runLock)conflict()
  if(typeof o.pid!=='number'||!Number.isSafeInteger(o.pid)||o.pid<=0)conflict()
  if(typeof o.birth!=='string'||birthNumber(o.birth)===null)conflict()
  if(!root||root.pid!==o.pid||root.birth!==o.birth)conflict()
  return {schemaVersion:1,effect:expected.effect,device:attempt.device,leaseEpoch:expected.epoch,
   runLock,pid:o.pid,birth:o.birth,root:{pid:o.pid,birth:o.birth},
   startedAt:typeof o.startedAt==='string'?o.startedAt:''}
 }
 const storedIdentity=(row:WorkerRow):WorkerIdentity|null=>{
  if(row.identity===null)return null
  try{return parseIdentity(row.identity,{effect:row.effect,epoch:row.epoch})}catch{return null}
 }
 const readDiskIdentityText=(effectValue:string)=>readText(file,`${effectValue}/identity.json`)
 const logDrift=async(effectValue:string,detail:Record<string,unknown>)=>{
  if(driftLogged.has(effectValue))return
  driftLogged.add(effectValue)
  appendTimeline(db,effectValue,now(),'IDENTITY_DRIFT',detail)
 }
 const parseToken=(token:string,stored:WorkerIdentity,row:WorkerRow)=>{
  let raw:unknown
  try{raw=JSON.parse(token)}catch{conflict()}
  if(!raw||typeof raw!=='object'||Array.isArray(raw))conflict()
  const o=raw as Record<string,unknown>,root=o.root as Record<string,unknown>|undefined
  if(o.schemaVersion!==1||o.effect!==row.effect||o.leaseEpoch!==row.epoch||o.device!==stored.device||
     o.runLock!==stored.runLock||o.pid!==stored.pid||o.birth!==stored.birth||
     !root||root.pid!==stored.root.pid||root.birth!==stored.root.birth)conflict()
 }
 const parseResult=(text:string,row:WorkerRow):{state:'complete',receipt:{sha256:string,value:unknown}}|{state:'failed'}|null=>{
  let raw:unknown
  try{raw=JSON.parse(text)}catch{return null}
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return null
  const o=raw as Record<string,unknown>
  if(o.schemaVersion!==1||o.effect!==row.effect||o.leaseEpoch!==row.epoch)return null
  if(o.state==='failed')return {state:'failed'}
  if(o.state!=='complete')return null
  const receipt=o.receipt as Record<string,unknown>|undefined
  if(!receipt||typeof receipt.sha256!=='string'||!digestPattern.test(receipt.sha256)||!('value' in receipt))return null
  let recomputed:string
  try{recomputed=sha256(receipt.value)}catch{return null}
  if(recomputed!==receipt.sha256)return null
  return {state:'complete',receipt:{sha256:receipt.sha256,value:receipt.value}}
 }
 const launchPath=(effectValue:string)=>`${effectValue}.launch.json`
 const readLaunchFile=async(effectValue:string):Promise<LaunchFile|null>=>{
  const text=await readText(file,launchPath(effectValue))
  if(!text)return null
  try{
   const raw=JSON.parse(text) as Partial<LaunchFile>
   if(raw.schemaVersion!==1||raw.effect!==effectValue||typeof raw.pid!=='number'||!Number.isSafeInteger(raw.pid)||
      raw.pid<=0||typeof raw.leaseEpoch!=='number'||!Number.isSafeInteger(raw.leaseEpoch)||raw.leaseEpoch<1||
      typeof raw.at!=='number'||!Number.isSafeInteger(raw.at))return null
   return {schemaVersion:1,effect:effectValue,leaseEpoch:raw.leaseEpoch,pid:raw.pid,at:raw.at}
  }catch{return null}
 }
 const launchAlive=async(launch:LaunchRow|LaunchFile):Promise<boolean>=>{
  if(!processAlive(launch.pid))return false
  const birth='birth' in launch?launch.birth:null
  if(birth){
   const actual=await osBirthMs(launch.pid)
   if(actual===null)return false
   const expected=birthNumber(birth)
   if(expected!==null&&Math.abs(actual-expected)>birthToleranceMs)return false
  }
  return true
 }
 const resolveLaunch=async(effectValue:string,row:WorkerRow):Promise<LaunchRow|null>=>{
  const stored=launchOf(db,effectValue)
  if(stored)return stored
  const fromFile=await readLaunchFile(effectValue)
  if(!fromFile||fromFile.leaseEpoch!==row.epoch)return null
  let birth:string|null=null
  if(processAlive(fromFile.pid)){
   const value=await osBirthMs(fromFile.pid)
   if(value!==null)birth=String(value)
  }
  const recorded=recordLaunch(db,effectValue,fromFile.pid,birth,fromFile.at)
  return recorded
 }
 const leaseValue=()=>{
  const row=workerOf(db,effect)
  if(row){
   const lease=leaseOf(db,attempt.device)
   if(!lease||lease.effect!==effect||lease.epoch!==row.epoch)return {device:attempt.device,expires:0,epoch:row.epoch}
   return {device:attempt.device,expires:lease.expires,epoch:row.epoch}
  }
  return {device:attempt.device,expires:now()+leaseMs,epoch:nextWorkerEpoch(db,effect,attempt.device)}
 }
 const captureIdentity=async(row:WorkerRow,text:string,launch:LaunchRow|null):Promise<WorkerIdentity|null>=>{
  let identity:WorkerIdentity
  try{identity=parseIdentity(text,{effect:row.effect,epoch:row.epoch})}catch{return null}
  if(launch&&launch.pid!==identity.pid)return null
  if(launch&&launch.birth&&!matchesBirth(birthNumber(identity.root.birth)??-1,launch.birth))return null
  if(processAlive(identity.root.pid)){
   const expected=birthNumber(identity.root.birth)
   const actual=await osBirthMs(identity.root.pid)
   if(actual===null){
    // The process may have exited while the OS query ran; a dead process cannot be redirected.
    if(processAlive(identity.root.pid))return null
   }else if(expected===null||Math.abs(actual-expected)>birthToleranceMs)return null
  }
  const persisted=persistWorkerIdentity(db,row.effect,text,now())
  if(!persisted.unchanged)return null
  try{return parseIdentity(persisted.identity,{effect:row.effect,epoch:row.epoch})}catch{return null}
 }
 const exitConfirmed=async(identity:WorkerIdentity):Promise<boolean>=>{
  try{
   const view=await treeOf(identity.root.pid,identity.root.birth)
   return view.root===null&&view.orphans.length===0
  }catch{return false}
 }
 const waitExitConfirmed=async(identity:WorkerIdentity,timeoutMs:number):Promise<boolean>=>{
  const end=Date.now()+timeoutMs
  while(Date.now()<end){
   if(!processAlive(identity.root.pid))return exitConfirmed(identity)
   await sleep(20)
  }
  return false
 }

 async function preflight(effectValue:string){
  await authorize()
  if(effectValue!==effect)conflict()
  if(!options.inspectExternal)return
  let found:unknown
  try{found=await options.inspectExternal()}catch{conflict()}
  if(!Array.isArray(found))conflict()
  if(found.length){
   const pids=found.map(item=>item&&typeof item==='object'?(item as {pid?:unknown}).pid:undefined)
    .filter((pid):pid is number=>typeof pid==='number'&&Number.isSafeInteger(pid)).slice(0,8)
   appendTimeline(db,effect,now(),'EXTERNAL_OCCUPIED',{count:found.length,pids})
   conflict()
  }
 }

 async function submit(effectValue:string):Promise<Observation>{
  await authorize()
  if(effectValue!==effect)conflict()
  const bodyJob:ResolvedJob={steps:job.steps}
  if(job.checkpointAt!==undefined)bodyJob.checkpointAt=job.checkpointAt
  if(job.holdAfterCheckpoint!==undefined)bodyJob.holdAfterCheckpoint=job.holdAfterCheckpoint
  if(job.spawnChild!==undefined)bodyJob.spawnChild=job.spawnChild
  if(job.exitBeforeIdentity!==undefined)bodyJob.exitBeforeIdentity=job.exitBeforeIdentity
  let epoch=0
  let resume:ResumeFrom|undefined
  inFlightLaunches.add(effectValue)
  try{
   workerTransaction(db,tx=>{
    if(tx.get('SELECT effect FROM r11_workers WHERE effect=?',[effectValue]))conflict()
    if(tx.get("SELECT effect FROM r11_workers WHERE device=? AND state IN ('submitted','running','unknown','cancelling')",[attempt.device]))conflict()
    if(tx.get('SELECT effect FROM r11_worker_leases WHERE device=?',[attempt.device]))conflict()
    const previous=tx.get<{epoch:number}>('SELECT epoch FROM r11_device_epochs WHERE device=?',[attempt.device])
    epoch=(previous?.epoch??0)+1
    const expires=now()+leaseMs
    tx.run('INSERT INTO r11_device_epochs(device,epoch) VALUES(?,?) ON CONFLICT(device) DO UPDATE SET epoch=excluded.epoch',[attempt.device,epoch])
    tx.run('INSERT INTO r11_worker_leases(device,effect,epoch,expires,owner) VALUES(?,?,?,?,?)',[attempt.device,effectValue,epoch,expires,attempt.key.projectId])
    tx.run('INSERT INTO r11_workers(effect,device,epoch,request,identity,result,state,cancel_requested) VALUES(?,?,?,?,NULL,NULL,?,0)',[effectValue,attempt.device,epoch,sha(attempt),'submitted'])
    recordLeaseEventTx(tx,attempt.device,epoch,effectValue,'ACQUIRE',now(),expires,{projectId:attempt.key.projectId})
    appendTimelineTx(tx,effectValue,now(),'SUBMIT',{device:attempt.device,epoch})
    if(attempt.checkpoint!==null){
     const cp=tx.get<CheckpointRow>('SELECT * FROM r11_checkpoints WHERE id=?',[attempt.checkpoint])
     if(!cp||cp.binding!==checkpointBinding(attempt))conflict()
     if(stepBudget!==undefined&&cp.global_step>stepBudget)conflict()
     if(options.resumeFromEffect!==undefined&&options.resumeFromEffect!==cp.effect)conflict()
     const used=tx.get<ConsumptionRow>('SELECT * FROM r11_checkpoint_consumption WHERE id=?',[attempt.checkpoint])
     if(used){
      if(used.effect!==effectValue)conflict()
     }else{
      tx.run('INSERT INTO r11_checkpoint_consumption(id,effect,source_effect,epoch) VALUES(?,?,?,?)',[attempt.checkpoint,effectValue,cp.effect,cp.epoch])
      appendTimelineTx(tx,cp.effect,now(),'CHECKPOINT_CONSUMED',{id:attempt.checkpoint,by:effectValue,epoch:cp.epoch})
     }
     resume={effect:cp.effect,checkpointId:cp.id,sourceEpoch:cp.epoch,globalStep:cp.global_step}
    }
   })
   await mkdir(options.root,{recursive:true})
   const body=resume
    ?{schemaVersion:1,root:options.root,effect:effectValue,device:attempt.device,leaseEpoch:epoch,runLock,job:bodyJob,resumeFrom:resume,stepBudget}
    :{schemaVersion:1,root:options.root,effect:effectValue,device:attempt.device,leaseEpoch:epoch,runLock,job:bodyJob,stepBudget}
   const encoded=Buffer.from(JSON.stringify(body),'utf8').toString('base64url')
   const launched=await executor.run({program:process.execPath,args:['--experimental-strip-types',entry,'launch',encoded],
    cwd:options.root,stdin:'',timeoutMs:15000})
   if(launched.status!=='completed'||launched.exitCode!==0){
    markWorkerFailed(db,effectValue,now(),{reason:'LAUNCH_FAILED',status:launched.status})
    return {state:'failed',leaseEpoch:epoch}
   }
   const launchFile=await readLaunchFile(effectValue)
   if(!launchFile||launchFile.leaseEpoch!==epoch){
    markWorkerFailed(db,effectValue,now(),{reason:'LAUNCH_RECEIPT_MISSING'})
    return {state:'failed',leaseEpoch:epoch}
   }
   // Birth is verified from the live process if identity appears; the launch receipt is the
   // durable "spawn was attempted" marker for the exit-before-identity reconciliation path.
   const launch=recordLaunch(db,effectValue,launchFile.pid,null,now())
   const end=Date.now()+identityWaitMs
   let identity:WorkerIdentity|null=null
   let identityText:string|null=null
   while(Date.now()<end){
    const row=workerOf(db,effectValue)
    if(!row)break
    if(row.identity!==null){
     identity=storedIdentity(row);identityText=row.identity;break
    }
    const text=await readDiskIdentityText(effectValue)
    if(text){
     const captured=await captureIdentity(row,text,launch)
     if(captured){identity=captured;identityText=text;break}
    }
    if(!processAlive(launch.pid))break
    await sleep(20)
   }
   if(!identity||identityText===null){
    const alive=await launchAlive(launch)
    if(alive)return {state:'waiting',leaseEpoch:epoch}
    markWorkerFailed(db,effectValue,now(),{reason:'EXITED_BEFORE_IDENTITY',pid:launch.pid})
    return {state:'failed',leaseEpoch:epoch}
   }
   if(!processAlive(identity.root.pid))return observe(effectValue)
   return {state:'running',leaseEpoch:epoch}
  }finally{inFlightLaunches.delete(effectValue)}
 }

 async function checkpoint(id:string):Promise<string|null>{
  await authorize()
  if(typeof id!=='string'||!digestPattern.test(id))return null
  const binding=checkpointBinding(attempt)
  const found=checkpointOf(db,id)
  if(found){
   if(found.binding!==binding)return null
   const source=workerOf(db,found.effect)
   if(!source)return null
   if(stepBudget!==undefined&&found.global_step>stepBudget)return null
   const text=await readText(file,`${found.effect}/checkpoint.json`)
   if(!text)return null
   let cp:Partial<CheckpointFile>
   try{cp=JSON.parse(text) as Partial<CheckpointFile>}catch{return null}
   if(cp.schemaVersion!==1||cp.type!=='R11.CpuFixtureCheckpoint'||cp.id!==id||
      cp.effect!==found.effect||cp.leaseEpoch!==found.epoch||cp.globalStep!==found.global_step||
      cp.runLock!==runLock)return null
   if(sha256({type:'R11.CpuFixtureCheckpoint',effect:cp.effect,leaseEpoch:cp.leaseEpoch,globalStep:cp.globalStep})!==id)return null
   if(found.effect===effect)return binding
   if(source.state!=='failed')return null
   const used=consumptionOf(db,id)
   if(used&&used.effect!==effect)return null
   if(options.resumeFromEffect!==undefined&&options.resumeFromEffect!==found.effect)return null
   return binding
  }
  const row=workerOf(db,effect)
  if(!row||['complete','failed','cancelling'].includes(row.state))return null
  const lease=leaseOf(db,row.device)
  if(!lease||lease.effect!==effect||lease.epoch!==row.epoch)return null
  const text=await readText(file,`${effect}/checkpoint.json`)
  if(!text)return null
  let cp:Partial<CheckpointFile>
  try{cp=JSON.parse(text) as Partial<CheckpointFile>}catch{return null}
  if(cp.schemaVersion!==1||cp.type!=='R11.CpuFixtureCheckpoint'||cp.id!==id||cp.effect!==effect||
     cp.leaseEpoch!==row.epoch||cp.runLock!==runLock||typeof cp.globalStep!=='number'||
     !Number.isSafeInteger(cp.globalStep)||cp.globalStep<1)return null
  if(stepBudget!==undefined&&cp.globalStep>stepBudget)return null
  const globalStep=cp.globalStep
  if(sha256({type:'R11.CpuFixtureCheckpoint',effect,leaseEpoch:row.epoch,globalStep})!==id)return null
  workerTransaction(db,tx=>{
   const prior=tx.get<CheckpointRow>('SELECT * FROM r11_checkpoints WHERE id=?',[id])
   if(prior){
    if(prior.binding!==binding||prior.effect!==effect||prior.epoch!==row.epoch||prior.global_step!==globalStep)conflict()
    return
   }
   tx.run('INSERT INTO r11_checkpoints(id,effect,epoch,global_step,binding) VALUES(?,?,?,?,?)',[id,effect,row.epoch,globalStep,binding])
   appendTimelineTx(tx,effect,now(),'CHECKPOINT',{id,globalStep,epoch:row.epoch})
  })
  return binding
 }

 async function observe(effectValue:string):Promise<Observation>{
  await authorize()
  if(typeof effectValue!=='string'||!digestPattern.test(effectValue))conflict()
  const row=workerOf(db,effectValue)
  if(!row){
   if(inFlightLaunches.has(effectValue))return {state:'waiting',leaseEpoch:leaseValue().epoch}
   const attemptRow=db.select<{state:string}>('SELECT state FROM domain_attempts WHERE effect=?',[effectValue],1)[0]
   if(attemptRow&&!['complete','failed'].includes(attemptRow.state)&&markAttemptFailedWithoutWorker(db,effectValue,now(),{reason:'NO_WORKER_ROW'})){
    return {state:'failed',leaseEpoch:leaseValue().epoch}
   }
   return {state:'unknown',leaseEpoch:leaseValue().epoch}
  }
  if(row.state==='complete'&&row.result){
   try{return {state:'complete',leaseEpoch:row.epoch,receipt:JSON.parse(row.result) as {sha256:string,value:unknown}}}catch{return {state:'unknown',leaseEpoch:row.epoch}}
  }
  if(row.state==='failed')return {state:'failed',leaseEpoch:row.epoch}
  const lease=leaseOf(db,row.device)
  if(!lease||lease.effect!==effectValue||lease.epoch!==row.epoch){
   recordLeaseMissing(db,row,now())
   return {state:'unknown',leaseEpoch:row.epoch}
  }
  if(lease.expires<=now())recordLeaseExpired(db,row,lease,now())
  let identity=storedIdentity(row)
  if(row.identity!==null){
   if(!identity)return {state:'unknown',leaseEpoch:row.epoch}
   const diskText=await readDiskIdentityText(effectValue)
   if(diskText!==null&&diskText!==row.identity){
    let same=false
    try{
     const disk=JSON.parse(diskText) as Partial<WorkerIdentity>
     same=disk.pid===identity.pid&&disk.birth===identity.birth&&disk.leaseEpoch===identity.leaseEpoch&&disk.effect===identity.effect
    }catch{same=false}
    if(!same)await logDrift(effectValue,{epoch:row.epoch,disk:!same})
   }
  }else{
   const launch=await resolveLaunch(effectValue,row)
   const diskText=await readDiskIdentityText(effectValue)
   if(launch&&diskText){
    identity=await captureIdentity(row,diskText,launch)
    if(!identity)await logDrift(effectValue,{epoch:row.epoch,reason:'DISK_IDENTITY_REJECTED'})
   }
   if(!identity){
    if(inFlightLaunches.has(effectValue))return {state:'waiting',leaseEpoch:row.epoch}
    if(!launch){
     markWorkerFailed(db,effectValue,now(),{reason:'NOT_STARTED'})
     return {state:'failed',leaseEpoch:row.epoch}
    }
    if(await launchAlive(launch))return {state:'waiting',leaseEpoch:row.epoch}
    markWorkerFailed(db,effectValue,now(),{reason:'EXITED_BEFORE_IDENTITY',pid:launch.pid})
    return {state:'failed',leaseEpoch:row.epoch}
   }
  }
  if(!observedOnce.has(effectValue)){
   observedOnce.add(effectValue)
   appendTimeline(db,effectValue,now(),'OBSERVE',{epoch:row.epoch,pid:identity.pid,state:row.state})
  }
  const resultText=await readText(file,`${effectValue}/result.json`)
  if(resultText){
   const parsed=parseResult(resultText,row)
   if(parsed){
    if(!await waitExitConfirmed(identity,5000))return {state:'unknown',leaseEpoch:row.epoch}
    if(parsed.state==='complete'){
     const receipt=JSON.stringify(parsed.receipt)
     if(!markWorkerComplete(db,effectValue,receipt,now()))return {state:'unknown',leaseEpoch:row.epoch}
     return {state:'complete',leaseEpoch:row.epoch,receipt:parsed.receipt}
    }
    markWorkerFailed(db,effectValue,now(),{reason:'RESULT_FAILED'})
    return {state:'failed',leaseEpoch:row.epoch}
   }
  }
  if(processAlive(identity.root.pid))return {state:'running',leaseEpoch:row.epoch}
  if(row.state==='cancelling')return {state:'unknown',leaseEpoch:row.epoch}
  let view:TreeView
  try{view=await treeOf(identity.root.pid,identity.root.birth)}catch{return {state:'unknown',leaseEpoch:row.epoch}}
  if(view.root===null&&view.orphans.length>0)return {state:'unknown',leaseEpoch:row.epoch}
  markWorkerFailed(db,effectValue,now(),{reason:'EXITED_WITHOUT_RESULT'})
  return {state:'failed',leaseEpoch:row.epoch}
 }

 async function identity(effectValue:string):Promise<string|null>{
  await authorize()
  if(typeof effectValue!=='string'||!digestPattern.test(effectValue))return null
  const row=workerOf(db,effectValue)
  if(!row||['complete','failed'].includes(row.state))return null
  const lease=leaseOf(db,row.device)
  if(!lease||lease.effect!==effectValue||lease.epoch!==row.epoch)return null
  const stored=storedIdentity(row)
  if(!stored)return null
  return row.identity?.trim()??null
 }

 async function tree(effectValue:string):Promise<WorkerTree>{
  await authorize()
  if(typeof effectValue!=='string'||!digestPattern.test(effectValue))return emptyTree()
  const row=workerOf(db,effectValue)
  if(!row)return emptyTree()
  const stored=storedIdentity(row)
  if(!stored)return emptyTree()
  try{return await treeOf(stored.root.pid,stored.root.birth)}catch{conflict()}
 }

 async function cancel(effectValue:string,token:string):Promise<void>{
  await authorize()
  if(typeof effectValue!=='string'||!digestPattern.test(effectValue))conflict()
  const row=workerOf(db,effectValue)
  if(!row||!['submitted','running','unknown','cancelling'].includes(row.state))conflict()
  const lease=leaseOf(db,row.device)
  if(!lease||lease.effect!==effectValue||lease.epoch!==row.epoch)conflict()
  const stored=storedIdentity(row)
  if(!stored)conflict()
  if(typeof token!=='string')conflict()
  parseToken(token,stored,row)
  let view:TreeView
  try{view=await treeOf(stored.root.pid,stored.root.birth)}catch{conflict()}
  if(view.root===null&&view.orphans.length===0)conflict()
  if(view.root===null&&view.orphans.length>0){
   // The DB-bound root already exited; only verified controlled descendants of that root may be killed.
  }
  workerTransaction(db,tx=>{
   const current=tx.get<WorkerRow>('SELECT * FROM r11_workers WHERE effect=?',[effectValue])
   if(!current||current.epoch!==row.epoch||!['submitted','running','unknown','cancelling'].includes(current.state))conflict()
   tx.run("UPDATE r11_workers SET state='cancelling',cancel_requested=1 WHERE effect=?",[effectValue])
   appendTimelineTx(tx,effectValue,now(),'CANCEL_REQUESTED',{epoch:row.epoch,pid:stored.root.pid})
  })
  let killed:{killed:number[],remaining:number[]}
  try{killed=await killControlledTree(stored.root.pid,stored.root.birth,5000)}catch{conflict()}
  if(killed.remaining.length>0)conflict()
  let after:TreeView
  try{after=await treeOf(stored.root.pid,stored.root.birth)}catch{conflict()}
  if(after.root!==null||after.orphans.length>0)conflict()
  appendTimeline(db,effectValue,now(),'CANCEL_SIGNALED',{epoch:row.epoch,pid:stored.root.pid,killed:killed.killed})
 }

 async function confirmExit(effectValue:string):Promise<boolean>{
  await authorize()
  if(typeof effectValue!=='string'||!digestPattern.test(effectValue))return false
  const row=workerOf(db,effectValue)
  if(!row)return false
  if(row.state==='failed')return true
  const stored=storedIdentity(row)
  if(stored){
   try{
    const view=await treeOf(stored.root.pid,stored.root.birth)
    return view.root===null&&view.orphans.length===0
   }catch{return false}
  }
  if(row.identity!==null)return false
  if(inFlightLaunches.has(effectValue))return false
  const launch=await resolveLaunch(effectValue,row)
  if(!launch)return true
  try{
   const view=await treeOf(launch.pid,launch.birth)
   return view.root===null&&view.orphans.length===0
  }catch{return false}
 }

 return {
  get lease(){return leaseValue()},
  preflight,
  submit,
  run:submit,
  observe,
  identity,
  cancel,
  checkpoint,
  confirmExit,
  tree,
 }
}
