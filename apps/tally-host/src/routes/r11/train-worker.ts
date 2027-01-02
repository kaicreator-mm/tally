// Durable R11 fixed-train worker port. It shares C01's SQLite ledger helpers/tables
// (r11_device_epochs/r11_worker_leases/r11_workers/timeline/lease log) and is consumed by the
// existing executeOnce attempt state machine; the fixed train entry is Host-owned.
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {mkdirSync,readFileSync} from 'node:fs'
import {isAbsolute,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import type {SQLiteTransaction} from '@kaicreator/domain-harness'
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
 birthNumber,killControlledTree,matchesBirth,osBirthMs,processAlive,sleep,treeOf,type TreeView,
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
type TrainIdentity={schemaVersion:1,effect:string,device:string,leaseEpoch:number,runLock:string,pid:number,birth:string,
 root:{pid:number,birth:string},startedAt:string}
type LaunchFile={schemaVersion:1,effect:string,leaseEpoch:number,pid:number,at:number}
type Receipt={sha256:string,value:unknown}
type ParsedResult={state:'complete',receipt:Receipt}|{state:'failed'}

function optionsOf(options:TrainWorkerOptions){
 if(!isAbsolute(options.root)||options.root.includes('\0'))conflict()
 if(!isAbsolute(options.workDir)||options.workDir.includes('\0'))conflict()
 const parsed=parseRunSpec(options.runSpec)
 if(!parsed.ok)conflict()
 const spec=parsed.value
 if(canonical(spec.key)!==canonical(options.attempt.key)||spec.graphRevision!==options.attempt.graphRevision||
    spec.sourceLock!==options.attempt.inputs)conflict()
 if(options.attempt.checkpoint!==null)conflict()
 if(typeof options.planId!=='string'||!digestPattern.test(shaCanonical(options.planId)))conflict()
 const leaseMs=options.leaseMs??30000
 if(!Number.isSafeInteger(leaseMs)||leaseMs<1)conflict()
 return {spec,runLock:spec.runLock,root:options.root,leaseMs,now:options.now??Date.now,identityWaitMs:options.identityWaitMs??identityWaitDefault,
  trainEntry:options.trainEntry,python:options.python,workDir:options.workDir}
}
function readText(path:string):string|null{
 try{return readFileSync(path,'utf8')}catch(error){
  if((error as NodeJS.ErrnoException).code==='ENOENT')return null
  throw error
 }
}
function parseIdentity(raw:string,expected:{effect:string,epoch:number,device:string,runLock:string}):TrainIdentity{
 let value:unknown
 try{value=JSON.parse(raw)}catch{conflict()}
 const o=value as Record<string,unknown>|null
 if(!o||typeof o!=='object'||Array.isArray(o))conflict()
 const root=o.root as Record<string,unknown>|undefined
 if(o.schemaVersion!==1||o.effect!==expected.effect||o.leaseEpoch!==expected.epoch||o.device!==expected.device||
    o.runLock!==expected.runLock)conflict()
 if(typeof o.pid!=='number'||!Number.isSafeInteger(o.pid)||o.pid<=0)conflict()
 if(typeof o.birth!=='string'||birthNumber(o.birth)===null)conflict()
 if(!root||root.pid!==o.pid||root.birth!==o.birth)conflict()
 return {schemaVersion:1,effect:expected.effect,device:expected.device,leaseEpoch:expected.epoch,runLock:expected.runLock,
  pid:o.pid,birth:o.birth,root:{pid:o.pid,birth:o.birth},
  startedAt:typeof o.startedAt==='string'?o.startedAt:''}
}
function parseResult(raw:string,row:WorkerRow):ParsedResult|null{
 let value:unknown
 try{value=JSON.parse(raw)}catch{return null}
 const o=value as Record<string,unknown>|null
 if(!o||typeof o!=='object'||Array.isArray(o))return null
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

export function createTrainWorkerPort(db:Store,options:TrainWorkerOptions):TrainWorkerPort{
 const attempt=options.attempt
 const resolved=optionsOf(options)
 const {runLock,root,leaseMs,now,identityWaitMs}=resolved
 const effect=runEffect(attempt)
 const executor=createExecutorLocal({maxOutput:65536})
 const entry=fileURLToPath(new URL('./train-worker-entry.ts',import.meta.url))
 const authorize=async()=>{if(options.authorize)await options.authorize()}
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
  try{return parseIdentity(row.identity,{effect:row.effect,epoch:row.epoch,device:row.device,runLock})}catch{return null}
 }
 const readIdentityText=(effectValue:string)=>readText(join(root,effectValue,'identity.json'))
 const launchPath=(effectValue:string)=>join(root,`${effectValue}.launch.json`)
 const readLaunchFile=(effectValue:string):LaunchFile|null=>{
  const text=readText(launchPath(effectValue))
  if(!text)return null
  try{
   const raw=JSON.parse(text) as Partial<LaunchFile>
   if(raw.schemaVersion!==1||raw.effect!==effectValue||typeof raw.pid!=='number'||!Number.isSafeInteger(raw.pid)||
      raw.pid<=0||typeof raw.leaseEpoch!=='number'||!Number.isSafeInteger(raw.leaseEpoch)||raw.leaseEpoch<1||
      typeof raw.at!=='number'||!Number.isSafeInteger(raw.at))return null
   return {schemaVersion:1,effect:effectValue,leaseEpoch:raw.leaseEpoch,pid:raw.pid,at:raw.at}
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
  if(!file||file.leaseEpoch!==row.epoch)return null
  return recordLaunch(db,effectValue,file.pid,await liveBirth(file.pid),file.at)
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
   const launch=await resolveLaunch(effectValue,row)
   if(launch){
    const birth=launch.birth??await liveBirth(launch.pid)
    const state=await probe(launch.pid,birth)
    if(state)return state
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
 const captureIdentity=async(row:WorkerRow,text:string):Promise<TrainIdentity|null>=>{
  let identity:TrainIdentity
  try{identity=parseIdentity(text,{effect:row.effect,epoch:row.epoch,device:row.device,runLock})}catch{return null}
  const launch=await resolveLaunch(row.effect,row)
  if(launch&&launch.pid!==identity.pid)return null
  if(launch?.birth&&!matchesBirth(birthNumber(identity.root.birth)??-1,launch.birth))return null
  const persisted=persistWorkerIdentity(db,row.effect,text,now())
  if(!persisted.unchanged)return null
  try{return parseIdentity(persisted.identity,{effect:row.effect,epoch:row.epoch,device:row.device,runLock})}catch{return null}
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
   db.transact(db.snapshot().revision,tx=>appendTimelineTx(tx,effect,now(),'EXTERNAL_OCCUPIED',{count:found.length,pids}))
   conflict()
  }
 }

 async function submit(effectValue:string):Promise<Observation>{
  await authorize()
  if(effectValue!==effect)conflict()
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
   mkdirSync(root,{recursive:true})
   const body={schemaVersion:1,root:root,effect:effectValue,device:attempt.device,leaseEpoch:epoch,runLock,
    planId:options.planId,workDir:resolved.workDir,trainEntry:resolved.trainEntry,python:resolved.python,training:options.training}
   const encoded=Buffer.from(JSON.stringify(body),'utf8').toString('base64url')
   const launched=await executor.run({program:process.execPath,args:['--experimental-strip-types',entry,'launch',encoded],
    cwd:root,stdin:'',timeoutMs:15000})
   const launchFile=readLaunchFile(effectValue)
   const receiptValid=!!launchFile&&launchFile.leaseEpoch===epoch
   let launch:ReturnType<typeof recordLaunch>|null=null
   if(receiptValid&&launchFile)launch=recordLaunch(db,effectValue,launchFile.pid,await liveBirth(launchFile.pid),launchFile.at)
   const launchOk=launched.status==='completed'&&launched.exitCode===0&&receiptValid
   const noSpawnConfirmed=launched.status==='failed'&&launched.exitCode===10
   const end=Date.now()+identityWaitMs
   let identity:TrainIdentity|null=null
   while(Date.now()<end){
    const row=workerOf(db,effectValue)
    if(!row)break
    if(row.identity!==null){identity=storedIdentity(row);break}
    const text=readIdentityText(effectValue)
    if(text){
     if(!launch)launch=await resolveLaunch(effectValue,row)
     if(launch)identity=await captureIdentity(row,text)
     if(identity)break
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
    if(processAlive(identity.root.pid))return launchOk?{state:'running',leaseEpoch:epoch}:{state:'unknown',leaseEpoch:epoch}
    return await observe(effectValue)
   }
   if(launch){
    const state=await exitStateOf(launch.pid,launch.birth)
    if(state==='alive')return {state:launchOk?'waiting':'unknown',leaseEpoch:epoch}
    if(state==='unknown')return {state:'unknown',leaseEpoch:epoch}
    markWorkerFailed(db,effectValue,now(),{reason:'EXITED_BEFORE_IDENTITY',pid:launch.pid})
    return {state:'failed',leaseEpoch:epoch}
   }
   if(noSpawnConfirmed){
    markWorkerFailed(db,effectValue,now(),{reason:'NOT_STARTED',status:launched.status,exitCode:launched.exitCode})
    return {state:'failed',leaseEpoch:epoch}
   }
   if(!hasDispatch(effectValue)){
    markWorkerFailed(db,effectValue,now(),{reason:'NOT_STARTED'})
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
    return {state:'failed',leaseEpoch:leaseValue().epoch}
   }
   return {state:'unknown',leaseEpoch:leaseValue().epoch}
  }
  if(row.state==='complete'&&row.result){
   try{return {state:'complete',leaseEpoch:row.epoch,receipt:JSON.parse(row.result) as Receipt}}catch{return {state:'unknown',leaseEpoch:row.epoch}}
  }
  if(row.state==='failed'){
   const state=await rowExitState(effectValue,row)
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
   const diskText=readIdentityText(effectValue)
   if(diskText){
    const launch=await resolveLaunch(effectValue,row)
    if(launch)identity=await captureIdentity(row,diskText)
   }
   if(!identity){
    if(inFlightLaunches.has(effectValue))return {state:'waiting',leaseEpoch:row.epoch}
    const launch=await resolveLaunch(effectValue,row)
    if(!launch){
     if(hasDispatch(effectValue))return {state:'unknown',leaseEpoch:row.epoch}
     markWorkerFailed(db,effectValue,now(),{reason:'NOT_STARTED'})
     return {state:'failed',leaseEpoch:row.epoch}
    }
    const state=await exitStateOf(launch.pid,launch.birth)
    if(state==='alive')return {state:'waiting',leaseEpoch:row.epoch}
    if(state==='unknown')return {state:'unknown',leaseEpoch:row.epoch}
    markWorkerFailed(db,effectValue,now(),{reason:'EXITED_BEFORE_IDENTITY',pid:launch.pid})
    return {state:'failed',leaseEpoch:row.epoch}
   }
  }
  if(!observedOnce.has(effectValue)){
   observedOnce.add(effectValue)
   db.transact(db.snapshot().revision,tx=>appendTimelineTx(tx,effectValue,now(),'OBSERVE',{epoch:row.epoch,pid:identity.root.pid,state:row.state}))
  }
  const resultText=readText(join(root,effectValue,'result.json'))
  if(resultText){
   const parsed=parseResult(resultText,row)
   if(parsed){
    await authorize()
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
  const o=tokenValue as Record<string,unknown>|null,root=o?.root as Record<string,unknown>|undefined
  if(!o||o.schemaVersion!==1||o.effect!==row.effect||o.leaseEpoch!==row.epoch||o.device!==stored.device||
     o.runLock!==stored.runLock||o.pid!==stored.pid||o.birth!==stored.birth||
     !root||root.pid!==stored.root.pid||root.birth!==stored.root.birth)conflict()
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
  if(row.state==='failed')return await rowExitState(effectValue,row)==='exited'
  const stored=storedIdentity(row)
  if(stored){
   try{
    const view=await treeOf(stored.root.pid,stored.root.birth)
    return view.root===null&&view.orphans.length===0
   }catch{return false}
  }
  if(row.identity!==null)return false
  if(inFlightLaunches.has(effectValue))return false
  let launch:ReturnType<typeof recordLaunch>|null=null
  try{launch=await resolveLaunch(effectValue,row)}catch{return false}
  if(!launch)return !hasDispatch(effectValue)
  return await exitStateOf(launch.pid,launch.birth)==='exited'
 }

 async function checkpoint(id:string):Promise<string|null>{
  await authorize()
  if(typeof id!=='string'||!digestPattern.test(id))return null
  return null
 }

 return {get lease(){return leaseValue()},preflight,submit,run:submit,observe,identity,cancel,checkpoint,confirmExit,tree}
}
