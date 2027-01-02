// Durable R11 fixed-train worker port. It shares C01's SQLite ledger helpers/tables
// (r11_device_epochs/r11_worker_leases/r11_workers/timeline/lease log) and is consumed by the
// existing executeOnce attempt state machine; the fixed train entry is Host-owned. The request
// (including training corpus) is written to a private Host-owned file and only its root/effect
// short reference enters process argv.
import {createHash,randomUUID} from 'node:crypto'
import {createRequire} from 'node:module'
import {lstatSync,mkdirSync,readFileSync,renameSync,unlinkSync,writeFileSync} from 'node:fs'
import {isAbsolute,join,relative,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import type {Attempt} from '../../../../../packages/tally-contracts/src/extensions.ts'
import {canonical} from '../../../../../packages/tally-contracts/src/extensions.ts'
import {parseRunSpec,runEffect,sha256} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import type {RunSpec} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import type {Store} from '../../storage/store.ts'
import {Refusal} from '../../ports/index.ts'
import type {Observation,WorkerPort} from '../../domains/state.ts'
import {
 appendTimelineTx,leaseOf,markAttemptFailedWithoutWorker,markWorkerComplete,markWorkerFailed,
 nextWorkerEpoch,persistWorkerIdentity,recordLaunch,recordLeaseEventTx,recordLeaseExpired,recordLeaseMissing,
 workerOf,workerTransaction,type WorkerRow,
} from '../../domains/r11/worker.ts'
import {
 birthNumber,birthToleranceMs,killControlledTree,matchesBirth,osBirthMs,processAlive,sleep,treeOf,type TreeView,
} from '../../specialization/r11/worker/process-tree.ts'

type ExecutorOutcome={status:string,exitCode:number|null,stdout:string,stderr:string,code?:string}
type LocalExecutor={run:(request:{program:string,args?:string[],cwd?:string,stdin?:string|Uint8Array,timeoutMs?:number})=>Promise<ExecutorOutcome>}
const elementRequire=createRequire(import.meta.url)
const createExecutorLocal=(elementRequire('../../elements/r8/executor/local.mjs') as {
 local:(options?:{maxOutput?:number})=>LocalExecutor
}).local
function conflict():never{throw new Refusal(409,'CONFLICT')}
const shaCanonical=(x:unknown)=>createHash('sha256').update(canonical(x)).digest('hex')
const digestPattern=/^[a-f0-9]{64}$/
const identityWaitDefault=5000
const inFlightLaunches=new Set<string>()
export const TRAIN_WORKER_ENTRY=fileURLToPath(new URL('./train-worker-entry.ts',import.meta.url))

export type TrainWorkerOptions={
 attempt:Attempt
 runSpec:RunSpec
 planId:string
 root:string
 workDir:string
 trainEntry:string
 python:string
 training:unknown
 leaseMs?:number
 now?:()=>number
 authorize?:()=>Promise<unknown>
 checkRuntime?:()=>void
 inspectExternal?:()=>Promise<Array<{pid:number,birth:string}>>
 identityWaitMs?:number
}
export type TrainWorkerPort=WorkerPort&{
 lease:{device:string,expires:number,epoch?:number}
 submit:(effect:string)=>Promise<Observation>
 observe:(effect:string)=>Promise<Observation>
 identity:(effect:string)=>Promise<string|null>
 cancel:(effect:string,identity:string)=>Promise<void>
 checkpoint:(id:string)=>Promise<string|null>
 confirmExit:(effect:string)=>Promise<boolean>
 tree:(effect:string)=>Promise<TreeView>
}
type TrainIdentity={schemaVersion:1,effect:string,device:string,leaseEpoch:number,runLock:string,attemptDigest:string,
 pid:number,birth:string,root:{pid:number,birth:string},startedAt:string}
type LaunchFile={schemaVersion:1,effect:string,leaseEpoch:number,attemptDigest:string,pid:number,at:number}
type Receipt={sha256:string,value:unknown}
type ParsedResult={state:'complete',receipt:Receipt}|{state:'failed'}

function optionsOf(options:TrainWorkerOptions){
 if(!isAbsolute(options.root)||options.root.includes('\0'))conflict()
 if(!isAbsolute(options.workDir)||options.workDir.includes('\0'))conflict()
 const root=resolve(options.root),workDir=resolve(options.workDir)
 const workRel=relative(root,workDir)
 if(workRel===''||(!workRel.startsWith('..')&&!isAbsolute(workRel)))conflict()
 const parsed=parseRunSpec(options.runSpec)
 if(!parsed.ok)conflict()
 const spec=parsed.value
 if(canonical(spec.key)!==canonical(options.attempt.key)||spec.graphRevision!==options.attempt.graphRevision||
    spec.sourceLock!==options.attempt.inputs)conflict()
 if(options.attempt.checkpoint!==null)conflict()
 if(options.attempt.provider!=='r11-fixed-train'||options.attempt.build!==options.planId)conflict()
 if(typeof options.planId!=='string'||!digestPattern.test(shaCanonical(options.planId)))conflict()
 const leaseMs=options.leaseMs??30000
 if(!Number.isSafeInteger(leaseMs)||leaseMs<1)conflict()
 return {spec,runLock:spec.runLock,root,workDir,leaseMs,now:options.now??Date.now,
  identityWaitMs:options.identityWaitMs??identityWaitDefault,trainEntry:options.trainEntry,python:options.python}
}
// Filesystem reads are Host-owned worker artefacts. A directory/symlink/unreadable file is a
// controlled absence (null), never an exception that turns reconciliation into a 500.
function readText(path:string):string|null{
 try{
  const stat=lstatSync(path)
  if(stat.isSymbolicLink()||!stat.isFile())return null
  return readFileSync(path,'utf8')
 }catch{return null}
}
function writeRequestFile(root:string,effect:string,request:unknown){
 const folder=resolve(root)
 if(!isAbsolute(folder)||folder.includes('\0'))conflict()
 try{mkdirSync(folder,{recursive:true,mode:0o700})}catch{conflict()}
 const path=resolve(folder,`${effect}.request.json`)
 const rel=relative(folder,path)
 if(rel!==`${effect}.request.json`||rel.startsWith('..')||isAbsolute(rel))conflict()
 try{lstatSync(path);conflict()}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')conflict()}
 const temp=`${path}.${process.pid}.${randomUUID()}.tmp`
 try{
  writeFileSync(temp,JSON.stringify(request),{flag:'wx',mode:0o600})
  renameSync(temp,path)
 }catch{try{unlinkSync(temp)}catch{};conflict()}
 return path
}
function cleanupRequest(root:string,effect:string){
 const path=resolve(root,`${effect}.request.json`)
 try{
  const stat=lstatSync(path)
  if(!stat.isSymbolicLink()&&stat.isFile())unlinkSync(path)
 }catch{}
}
function parseIdentity(raw:string,expected:{effect:string,epoch:number,device:string,runLock:string,attemptDigest:string}):TrainIdentity{
 let value:unknown
 try{value=JSON.parse(raw)}catch{conflict()}
 const o=value as Record<string,unknown>|null
 if(!o||typeof o!=='object'||Array.isArray(o))conflict()
 const root=o.root as Record<string,unknown>|undefined
 if(o.schemaVersion!==1||o.effect!==expected.effect||o.leaseEpoch!==expected.epoch||o.device!==expected.device||
    o.runLock!==expected.runLock||o.attemptDigest!==expected.attemptDigest)conflict()
 if(typeof o.pid!=='number'||!Number.isSafeInteger(o.pid)||o.pid<=0)conflict()
 if(typeof o.birth!=='string'||birthNumber(o.birth)===null)conflict()
 if(!root||root.pid!==o.pid||root.birth!==o.birth)conflict()
 return {schemaVersion:1,effect:expected.effect,device:expected.device,leaseEpoch:expected.epoch,runLock:expected.runLock,
  attemptDigest:expected.attemptDigest,pid:o.pid,birth:o.birth,root:{pid:o.pid,birth:o.birth},
  startedAt:typeof o.startedAt==='string'?o.startedAt:''}
}
function parseResult(raw:string,row:WorkerRow,attemptDigest:string):ParsedResult|null{
 let value:unknown
 try{value=JSON.parse(raw)}catch{return null}
 const o=value as Record<string,unknown>|null
 if(!o||typeof o!=='object'||Array.isArray(o))return null
 if(o.schemaVersion!==1||o.effect!==row.effect||o.leaseEpoch!==row.epoch||o.attemptDigest!==attemptDigest)return null
 if(o.state==='failed')return {state:'failed'}
 if(o.state!=='complete')return null
 const receipt=o.receipt as Record<string,unknown>|undefined
 if(!receipt||typeof receipt.sha256!=='string'||!digestPattern.test(receipt.sha256)||!('value' in receipt))return null
 let recomputed:string
 try{recomputed=sha256(receipt.value)}catch{return null}
 if(recomputed!==receipt.sha256)return null
 return {state:'complete',receipt:{sha256:receipt.sha256,value:receipt.value}}
}

export function createTrainWorkerPort(db:Store,options:TrainWorkerOptions):TrainWorkerPort{
 const attempt=options.attempt
 const resolved=optionsOf(options)
 const {runLock,root,workDir,leaseMs,now,identityWaitMs}=resolved
 const effect=runEffect(attempt)
 const attemptDigest=sha256(attempt)
 const executor=createExecutorLocal({maxOutput:65536})
 const entry=TRAIN_WORKER_ENTRY
 const authorize=async()=>{if(options.authorize)await options.authorize()}
 const required=()=>{if(options.checkRuntime)options.checkRuntime()}
 const observedOnce=new Set<string>()
 const leaseValue=()=>{
  const row=workerOf(db,effect)
  if(row){
   const lease=leaseOf(db,attempt.device)
   if(!lease||lease.effect!==effect||lease.epoch!==row.epoch)return {device:attempt.device,expires:0,epoch:row.epoch}
   return {device:attempt.device,expires:lease.expires,epoch:row.epoch}
  }
  return {device:attempt.device,expires:now()+leaseMs,epoch:nextWorkerEpoch(db,effect,attempt.device)}
 }
 const storedIdentity=(row:WorkerRow):TrainIdentity|null=>{
  if(row.identity===null)return null
  try{return parseIdentity(row.identity,{effect:row.effect,epoch:row.epoch,device:row.device,runLock,attemptDigest})}catch{return null}
 }
 const readIdentityText=(effectValue:string)=>readText(join(root,effectValue,'identity.json'))
 const diskIdentity=(effectValue:string,row:WorkerRow):TrainIdentity|null=>{
  const text=readIdentityText(effectValue)
  if(!text)return null
  try{return parseIdentity(text,{effect:effectValue,epoch:row.epoch,device:row.device,runLock,attemptDigest})}catch{return null}
 }
 const launchPath=(effectValue:string)=>join(root,`${effectValue}.launch.json`)
 const readLaunchFile=(effectValue:string):LaunchFile|null=>{
  const text=readText(launchPath(effectValue))
  if(!text)return null
  try{
   const raw=JSON.parse(text) as Partial<LaunchFile>
   if(raw.schemaVersion!==1||raw.effect!==effectValue||raw.attemptDigest!==attemptDigest||
      typeof raw.pid!=='number'||!Number.isSafeInteger(raw.pid)||raw.pid<=0||
      typeof raw.leaseEpoch!=='number'||!Number.isSafeInteger(raw.leaseEpoch)||raw.leaseEpoch<1||
      typeof raw.at!=='number'||!Number.isSafeInteger(raw.at))return null
   return {schemaVersion:1,effect:effectValue,leaseEpoch:raw.leaseEpoch,attemptDigest:raw.attemptDigest,pid:raw.pid,at:raw.at}
  }catch{return null}
 }
 const liveBirth=async(pid:number):Promise<string|null>=>{
  if(!processAlive(pid))return null
  for(let i=0;i<2;i++){
   const value=await osBirthMs(pid)
   if(value!==null)return String(value)
   if(!processAlive(pid))return null
  }
  return null
 }
 const exitStateOf=async(pid:number,birth:string|null|undefined):Promise<'alive'|'exited'|'unknown'>=>{
  try{
   const view=await treeOf(pid,birth)
   return view.root!==null||view.orphans.length>0?'alive':'exited'
  }catch{return 'unknown'}
 }
 const hasDispatch=(effectValue:string)=>
  db.select<{type:string}>("SELECT type FROM r11_worker_timeline WHERE effect=? AND type='DISPATCH' LIMIT 1",[effectValue],1).length>0
 const resolveLaunch=async(effectValue:string,row:WorkerRow)=>{
  const stored=db.select<{effect:string,pid:number,birth:string|null,at:number}>('SELECT * FROM r11_worker_launches WHERE effect=?',[effectValue],1)[0]
  if(stored)return stored
  const file=readLaunchFile(effectValue)
  if(file&&file.leaseEpoch===row.epoch)return recordLaunch(db,effectValue,file.pid,await liveBirth(file.pid),file.at)
  // Launch receipt lost/exit 12: an alive, OS-birth-verified disk identity stays discoverable.
  const disk=diskIdentity(effectValue,row)
  if(disk&&processAlive(disk.root.pid)){
   const actual=await osBirthMs(disk.root.pid)
   const expected=birthNumber(disk.root.birth)
   if(actual===null){
    if(processAlive(disk.root.pid))return null
   }else if(expected===null||Math.abs(actual-expected)>birthToleranceMs)return null
   else return recordLaunch(db,effectValue,disk.root.pid,String(actual),now())
  }
  return null
 }
 const rowExitState=async(effectValue:string,row:WorkerRow):Promise<'alive'|'exited'|'unknown'>=>{
  try{
   let candidates=0,unknown=false
   const probe=async(pid:number,birth:string|null|undefined)=>{
    candidates+=1
    const state=await exitStateOf(pid,birth)
    if(state==='alive')return 'alive'
    if(state==='unknown')unknown=true
    return null
   }
   const stored=storedIdentity(row)
   if(stored){
    const state=await probe(stored.root.pid,stored.root.birth)
    if(state)return state
   }else if(row.identity!==null)return 'unknown'
   let launch=db.select<{effect:string,pid:number,birth:string|null,at:number}>('SELECT * FROM r11_worker_launches WHERE effect=?',[effectValue],1)[0]??null
   if(!launch){
    const file=readLaunchFile(effectValue)
    if(file&&file.leaseEpoch===row.epoch)launch={effect:effectValue,pid:file.pid,birth:null,at:file.at}
   }
   if(launch){
    const birth=launch.birth??await liveBirth(launch.pid)
    const state=await probe(launch.pid,birth)
    if(state)return state
   }
   if(row.identity===null){
    const disk=diskIdentity(effectValue,row)
    if(disk){
     if(processAlive(disk.root.pid)){
      const actual=await osBirthMs(disk.root.pid)
      const expected=birthNumber(disk.root.birth)
      if(actual===null||expected===null||Math.abs(actual-expected)>birthToleranceMs)return 'unknown'
      const state=await probe(disk.root.pid,String(actual))
      if(state)return state
     }else{
      const state=await probe(disk.root.pid,disk.root.birth)
      if(state)return state
     }
    }
   }
   if(unknown)return 'unknown'
   if(candidates>0)return 'exited'
   return hasDispatch(effectValue)?'unknown':'exited'
  }catch{return 'unknown'}
 }
 const waitExitConfirmed=async(identity:TrainIdentity,timeoutMs:number):Promise<boolean>=>{
  const end=Date.now()+timeoutMs
  while(Date.now()<end){
   if(!processAlive(identity.root.pid)){
    try{
     const view=await treeOf(identity.root.pid,identity.root.birth)
     return view.root===null&&view.orphans.length===0
    }catch{return false}
   }
   await sleep(20)
  }
  return false
 }
 const captureIdentity=async(row:WorkerRow,text:string,launch:{pid:number,birth:string|null}|null):Promise<TrainIdentity|null>=>{
  let identity:TrainIdentity
  try{identity=parseIdentity(text,{effect:row.effect,epoch:row.epoch,device:row.device,runLock,attemptDigest})}catch{return null}
  if(launch&&launch.pid!==identity.pid)return null
  if(launch?.birth&&!matchesBirth(birthNumber(identity.root.birth)??-1,launch.birth))return null
  if(!launch&&processAlive(identity.root.pid)){
   const actual=await osBirthMs(identity.root.pid)
   const expected=birthNumber(identity.root.birth)
   if(actual===null){
    if(processAlive(identity.root.pid))return null
   }else if(expected===null||Math.abs(actual-expected)>birthToleranceMs)return null
  }
  const persisted=persistWorkerIdentity(db,row.effect,text,now())
  if(!persisted.unchanged)return null
  try{return parseIdentity(persisted.identity,{effect:row.effect,epoch:row.epoch,device:row.device,runLock,attemptDigest})}catch{return null}
 }

 async function preflight(effectValue:string){
  await authorize()
  if(effectValue!==effect)conflict()
  required()
  if(!options.inspectExternal)return
  let found:unknown
  try{found=await options.inspectExternal()}catch{conflict()}
  if(!Array.isArray(found))conflict()
  if(found.length){
   const pids=found.map(item=>item&&typeof item==='object'?(item as {pid?:unknown}).pid:undefined)
    .filter((pid):pid is number=>typeof pid==='number'&&Number.isSafeInteger(pid)).slice(0,8)
   db.transact(db.snapshot().revision,tx=>appendTimelineTx(tx,effect,now(),'EXTERNAL_OCCUPIED',{count:found.length,pids}))
   conflict()
  }
 }

 async function submit(effectValue:string):Promise<Observation>{
  await authorize()
  if(effectValue!==effect)conflict()
  required()
  let epoch=0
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
    tx.run('INSERT INTO r11_workers(effect,device,epoch,request,identity,result,state,cancel_requested) VALUES(?,?,?,?,NULL,NULL,?,0)',
     [effectValue,attempt.device,epoch,shaCanonical(attempt),'submitted'])
    recordLeaseEventTx(tx,attempt.device,epoch,effectValue,'ACQUIRE',now(),expires,{projectId:attempt.key.projectId})
    appendTimelineTx(tx,effectValue,now(),'SUBMIT',{device:attempt.device,epoch})
    appendTimelineTx(tx,effectValue,now(),'DISPATCH',{device:attempt.device,epoch})
   })
   const body={schemaVersion:2,root,effect:effectValue,device:attempt.device,leaseEpoch:epoch,runLock,
    planId:options.planId,attempt,attemptDigest,workDir,trainEntry:resolved.trainEntry,python:resolved.python,
    training:options.training}
   writeRequestFile(root,effectValue,body)
   const launched=await executor.run({program:process.execPath,args:['--experimental-strip-types',entry,'launch',root,effectValue],
    cwd:root,stdin:'',timeoutMs:15000})
   const launchFile=readLaunchFile(effectValue)
   const receiptValid=!!launchFile&&launchFile.leaseEpoch===epoch
   let launch:ReturnType<typeof recordLaunch>|null=db.select<{effect:string,pid:number,birth:string|null,at:number}>('SELECT * FROM r11_worker_launches WHERE effect=?',[effectValue],1)[0]??null
   if(receiptValid&&launchFile)launch=recordLaunch(db,effectValue,launchFile.pid,await liveBirth(launchFile.pid),launchFile.at)
   const launchOk=launched.status==='completed'&&launched.exitCode===0&&receiptValid
   const noSpawnConfirmed=launched.status==='failed'&&launched.exitCode===10
   const spawnMayExist=(launched.status==='completed'&&launched.exitCode===0)||launched.exitCode===12
   if(!spawnMayExist)cleanupRequest(root,effectValue)
   const end=Date.now()+identityWaitMs
   let identity:TrainIdentity|null=null
   let diskDead=false
   while(Date.now()<end){
    const row=workerOf(db,effectValue)
    if(!row)break
    if(row.identity!==null){identity=storedIdentity(row);break}
    const text=readIdentityText(effectValue)
    if(text){
     if(!launch)launch=await resolveLaunch(effectValue,row)
     if(launch)identity=await captureIdentity(row,text,launch)
     if(identity)break
     if(!launch){
      const disk=diskIdentity(effectValue,row)
      if(disk&&!processAlive(disk.root.pid)){diskDead=true;break}
     }
    }
    if(launch&&!processAlive(launch.pid))break
    if(noSpawnConfirmed&&!launch)break
    await sleep(20)
   }
   if(!identity){
    const row=workerOf(db,effectValue)
    if(row&&row.identity!==null)identity=storedIdentity(row)
   }
   if(identity){
    cleanupRequest(root,effectValue)
    if(processAlive(identity.root.pid))return launchOk?{state:'running',leaseEpoch:epoch}:{state:'unknown',leaseEpoch:epoch}
    return await observe(effectValue)
   }
   if(launch){
    const state=await exitStateOf(launch.pid,launch.birth)
    if(state==='alive')return {state:launchOk?'waiting':'unknown',leaseEpoch:epoch}
    if(state==='unknown')return {state:'unknown',leaseEpoch:epoch}
    markWorkerFailed(db,effectValue,now(),{reason:'EXITED_BEFORE_IDENTITY',pid:launch.pid})
    cleanupRequest(root,effectValue)
    return {state:'failed',leaseEpoch:epoch}
   }
   if(noSpawnConfirmed){
    markWorkerFailed(db,effectValue,now(),{reason:'NOT_STARTED',status:launched.status,exitCode:launched.exitCode})
    cleanupRequest(root,effectValue)
    return {state:'failed',leaseEpoch:epoch}
   }
   if(diskDead)return await observe(effectValue)
   if(!hasDispatch(effectValue)){
    markWorkerFailed(db,effectValue,now(),{reason:'NOT_STARTED'})
    cleanupRequest(root,effectValue)
    return {state:'failed',leaseEpoch:epoch}
   }
   return {state:'unknown',leaseEpoch:epoch}
  }finally{inFlightLaunches.delete(effectValue)}
 }

 async function observe(effectValue:string):Promise<Observation>{
  await authorize()
  if(typeof effectValue!=='string'||!digestPattern.test(effectValue))conflict()
  const row=workerOf(db,effectValue)
  if(!row){
   if(inFlightLaunches.has(effectValue))return {state:'waiting',leaseEpoch:leaseValue().epoch}
   const attemptRow=db.select<{state:string}>('SELECT state FROM domain_attempts WHERE effect=?',[effectValue],1)[0]
   if(attemptRow&&!['complete','failed'].includes(attemptRow.state)&&markAttemptFailedWithoutWorker(db,effectValue,now(),{reason:'NO_WORKER_ROW'})){
    cleanupRequest(root,effectValue)
    return {state:'failed',leaseEpoch:leaseValue().epoch}
   }
   return {state:'unknown',leaseEpoch:leaseValue().epoch}
  }
  if(row.state==='complete'&&row.result){
   cleanupRequest(root,effectValue)
   try{return {state:'complete',leaseEpoch:row.epoch,receipt:JSON.parse(row.result) as Receipt}}catch{return {state:'unknown',leaseEpoch:row.epoch}}
  }
  if(row.state==='failed'){
   const state=await rowExitState(effectValue,row)
   if(state==='exited')cleanupRequest(root,effectValue)
   return state==='exited'?{state:'failed',leaseEpoch:row.epoch}:{state:'unknown',leaseEpoch:row.epoch}
  }
  const lease=leaseOf(db,row.device)
  if(!lease||lease.effect!==effectValue||lease.epoch!==row.epoch){
   recordLeaseMissing(db,row,now())
   return {state:'unknown',leaseEpoch:row.epoch}
  }
  if(lease.expires<=now())recordLeaseExpired(db,row,lease,now())
  let identity=storedIdentity(row)
  if(row.identity!==null){
   if(!identity)return {state:'unknown',leaseEpoch:row.epoch}
  }else{
   let launch=await resolveLaunch(effectValue,row)
   const diskText=readIdentityText(effectValue)
   const disk=diskText?diskIdentity(effectValue,row):null
   if(launch&&diskText&&disk){
    identity=await captureIdentity(row,diskText,launch)
   }else if(!launch&&diskText&&disk){
    // Launch receipt lost/exit 12: adopt a bound disk identity once it is either alive with
    // OS-verified birth or its real process tree has exited (result still needs binding).
    let admissible=true
    if(processAlive(disk.root.pid)){
     const actual=await osBirthMs(disk.root.pid)
     const expected=birthNumber(disk.root.birth)
     if(actual===null){admissible=!processAlive(disk.root.pid)}
     else if(expected===null||Math.abs(actual-expected)>birthToleranceMs)admissible=false
    }
    if(admissible)identity=await captureIdentity(row,diskText,null)
   }
   if(!identity){
    if(inFlightLaunches.has(effectValue))return {state:'waiting',leaseEpoch:row.epoch}
    if(!launch){
     if(hasDispatch(effectValue))return {state:'unknown',leaseEpoch:row.epoch}
     markWorkerFailed(db,effectValue,now(),{reason:'NOT_STARTED'})
     cleanupRequest(root,effectValue)
     return {state:'failed',leaseEpoch:row.epoch}
    }
    const state=await exitStateOf(launch.pid,launch.birth)
    if(state==='alive')return {state:'waiting',leaseEpoch:row.epoch}
    if(state==='unknown')return {state:'unknown',leaseEpoch:row.epoch}
    markWorkerFailed(db,effectValue,now(),{reason:'EXITED_BEFORE_IDENTITY',pid:launch.pid})
    cleanupRequest(root,effectValue)
    return {state:'failed',leaseEpoch:row.epoch}
   }
  }
  if(!observedOnce.has(effectValue)){
   observedOnce.add(effectValue)
   db.transact(db.snapshot().revision,tx=>appendTimelineTx(tx,effectValue,now(),'OBSERVE',{epoch:row.epoch,pid:identity.root.pid,state:row.state}))
  }
  const resultText=readText(join(root,effectValue,'result.json'))
  if(resultText){
   const parsed=parseResult(resultText,row,attemptDigest)
   if(parsed){
    await authorize()
    if(!await waitExitConfirmed(identity,5000))return {state:'unknown',leaseEpoch:row.epoch}
    if(parsed.state==='complete'){
     const receipt=JSON.stringify(parsed.receipt)
     if(!markWorkerComplete(db,effectValue,receipt,now()))return {state:'unknown',leaseEpoch:row.epoch}
     cleanupRequest(root,effectValue)
     return {state:'complete',leaseEpoch:row.epoch,receipt:parsed.receipt}
    }
    markWorkerFailed(db,effectValue,now(),{reason:'RESULT_FAILED'})
    cleanupRequest(root,effectValue)
    return {state:'failed',leaseEpoch:row.epoch}
   }
  }
  if(processAlive(identity.root.pid))return {state:'running',leaseEpoch:row.epoch}
  if(row.state==='cancelling')return {state:'unknown',leaseEpoch:row.epoch}
  let view:TreeView
  try{view=await treeOf(identity.root.pid,identity.root.birth)}catch{return {state:'unknown',leaseEpoch:row.epoch}}
  if(view.root===null&&view.orphans.length>0)return {state:'unknown',leaseEpoch:row.epoch}
  markWorkerFailed(db,effectValue,now(),{reason:'EXITED_WITHOUT_RESULT'})
  cleanupRequest(root,effectValue)
  return {state:'failed',leaseEpoch:row.epoch}
 }

 async function identity(effectValue:string):Promise<string|null>{
  await authorize()
  if(typeof effectValue!=='string'||!digestPattern.test(effectValue))return null
  const row=workerOf(db,effectValue)
  if(!row||['complete','failed'].includes(row.state))return null
  const lease=leaseOf(db,row.device)
  if(!lease||lease.effect!==effectValue||lease.epoch!==row.epoch)return null
  if(!storedIdentity(row))return null
  return row.identity?.trim()??null
 }

 async function tree(effectValue:string):Promise<TreeView>{
  await authorize()
  if(typeof effectValue!=='string'||!digestPattern.test(effectValue))return {root:null,members:[],orphans:[]}
  const row=workerOf(db,effectValue)
  if(!row)return {root:null,members:[],orphans:[]}
  const stored=storedIdentity(row)
  if(!stored)return {root:null,members:[],orphans:[]}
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
  if(!stored||typeof token!=='string')conflict()
  let tokenValue:unknown
  try{tokenValue=JSON.parse(token)}catch{conflict()}
  const o=tokenValue as Record<string,unknown>|null,rootRef=o?.root as Record<string,unknown>|undefined
  if(!o||o.schemaVersion!==1||o.effect!==row.effect||o.leaseEpoch!==row.epoch||o.device!==stored.device||
     o.runLock!==stored.runLock||o.pid!==stored.pid||o.birth!==stored.birth||
     !rootRef||rootRef.pid!==stored.root.pid||rootRef.birth!==stored.root.birth)conflict()
  let view:TreeView
  try{view=await treeOf(stored.root.pid,stored.root.birth)}catch{conflict()}
  if(view.root===null&&view.orphans.length===0)conflict()
  workerTransaction(db,tx=>{
   const current=tx.get<WorkerRow>('SELECT * FROM r11_workers WHERE effect=?',[effectValue])
   if(!current||current.epoch!==row.epoch||!['submitted','running','unknown','cancelling'].includes(current.state))conflict()
   tx.run("UPDATE r11_workers SET state='cancelling',cancel_requested=1 WHERE effect=?",[effectValue])
   appendTimelineTx(tx,effectValue,now(),'CANCEL_REQUESTED',{epoch:row.epoch,pid:stored.root.pid})
  })
  let killed:{killed:number[],remaining:number[]}
  try{killed=await killControlledTree(stored.root.pid,stored.root.birth,5000)}catch{conflict()}
  if(killed.remaining.length>0)conflict()
  db.transact(db.snapshot().revision,tx=>appendTimelineTx(tx,effectValue,now(),'CANCEL_SIGNALED',{epoch:row.epoch,pid:stored.root.pid,killed:killed.killed}))
 }

 async function confirmExit(effectValue:string):Promise<boolean>{
  await authorize()
  if(typeof effectValue!=='string'||!digestPattern.test(effectValue))return false
  const row=workerOf(db,effectValue)
  if(!row)return false
  if(row.state==='failed'){
   const exited=await rowExitState(effectValue,row)==='exited'
   if(exited)cleanupRequest(root,effectValue)
   return exited
  }
  const stored=storedIdentity(row)
  if(stored){
   try{
    const view=await treeOf(stored.root.pid,stored.root.birth)
    const exited=view.root===null&&view.orphans.length===0
    if(exited)cleanupRequest(root,effectValue)
    return exited
   }catch{return false}
  }
  if(row.identity!==null)return false
  if(inFlightLaunches.has(effectValue))return false
  let launch:ReturnType<typeof recordLaunch>|null=null
  try{launch=await resolveLaunch(effectValue,row)}catch{return false}
  if(!launch){
   const disk=diskIdentity(effectValue,row)
   if(disk){
    try{
     const view=await treeOf(disk.root.pid,disk.root.birth)
     const exited=view.root===null&&view.orphans.length===0
     if(exited)cleanupRequest(root,effectValue)
     return exited
    }catch{return false}
   }
   return !hasDispatch(effectValue)
  }
  const exited=await exitStateOf(launch.pid,launch.birth)==='exited'
  if(exited)cleanupRequest(root,effectValue)
  return exited
 }

 async function checkpoint(id:string):Promise<string|null>{
  await authorize()
  if(typeof id!=='string'||!digestPattern.test(id))return null
  return null
 }

 return {get lease(){return leaseValue()},preflight,submit,run:submit,observe,identity,cancel,checkpoint,confirmExit,tree}
}
