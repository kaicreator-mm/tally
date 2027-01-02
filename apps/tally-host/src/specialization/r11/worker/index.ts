// Physical-device WorkerPort for R11. Host owns the ledger; the fixed worker entry owns its own
// run log, identity, checkpoint and result files. Dispatch goes through the existing R8
// Executor/File elements; no client-selected executable, path or shell string is accepted.
import {execFile} from 'node:child_process'
import {mkdir,readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {isAbsolute} from 'node:path'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'
import type {Attempt} from '../../../../../../packages/tally-contracts/src/extensions.ts'
import {runEffect,sha256} from '../../../../../../packages/tally-contracts/src/r11/index.ts'
import type {Store} from '../../../storage/index.ts'
import {Refusal} from '../../../ports/index.ts'
import {sha} from '../../../domains/catalog.ts'
import {checkpointBinding,type Observation,type WorkerPort} from '../../../domains/state.ts'
import {
 appendTimeline,appendTimelineTx,checkpointOf,consumptionOf,leaseOf,markWorkerComplete,markWorkerFailed,
 nextWorkerEpoch,recordLeaseEventTx,recordLeaseExpired,updateWorkerIdentity,workerOf,workerTransaction,
 type CheckpointRow,type ConsumptionRow,type LeaseRow,type WorkerRow,
} from '../../../domains/r11/worker.ts'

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
const execFileAsync=promisify(execFile)
function conflict():never{throw new Refusal(409,'CONFLICT')}
const digestPattern=/^[a-f0-9]{64}$/
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))

export type WorkerJob={steps:number,checkpointAt?:number,holdAfterCheckpoint?:boolean}
export type ExternalProcess={pid:number,birth:string}
export type PersistentWorkerOptions={
 attempt:Attempt
 runLock:string
 root:string
 job:WorkerJob
 inspectExternal?:()=>Promise<ExternalProcess[]>
 now?:()=>number
 leaseMs?:number
 resumeFromEffect?:string
 identityWaitMs?:number
}
export type WorkerTree={root:{pid:number,birth:string}|null,members:{pid:number,birth:string}[],orphans:{pid:number,birth:string}[]}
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
type ResultFile={schemaVersion:1,effect:string,leaseEpoch:number,state:'complete',receipt:{sha256:string,value:unknown}}
type ResumeFrom={effect:string,checkpointId:string,sourceEpoch:number,globalStep:number}
const emptyTree=():WorkerTree=>({root:null,members:[],orphans:[]})
const identityWaitDefault=5000
const birthToleranceMs=2500

function validJob(job:WorkerJob){
 if(!job||typeof job!=='object'||!Number.isSafeInteger(job.steps)||job.steps<1||job.steps>1000)conflict()
 if(job.checkpointAt!==undefined&&(!Number.isSafeInteger(job.checkpointAt)||job.checkpointAt<1||job.checkpointAt>job.steps))conflict()
 if(job.holdAfterCheckpoint!==undefined&&typeof job.holdAfterCheckpoint!=='boolean')conflict()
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
  if(code==='ENOENT'||code==='NOT_FILE')return null
  throw error
 }
}
function processAlive(pid:number):boolean{
 try{process.kill(pid,0);return true}catch(error){return (error as NodeJS.ErrnoException).code==='EPERM'}
}
async function osBirthMs(pid:number):Promise<number|null>{
 if(!Number.isSafeInteger(pid)||pid<=0)return null
 if(process.platform==='win32'){
  try{
   const {stdout}=await execFileAsync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    `$p = Get-Process -Id ${pid} -ErrorAction Stop; [DateTimeOffset]::new($p.StartTime.ToUniversalTime()).ToUnixTimeMilliseconds()`],
    {timeout:8000,windowsHide:true,maxBuffer:4096})
   const ms=Number(String(stdout).trim())
   return Number.isSafeInteger(ms)?ms:null
  }catch{return null}
 }
 if(process.platform==='linux'){
  try{
   const stat=await readFile(`/proc/${pid}/stat`,'utf8')
   const close=stat.lastIndexOf(')')
   if(close<0)return null
   const fields=stat.slice(close+2).trim().split(/\s+/)
   const ticks=Number(fields[19])
   const clock=await readFile('/proc/stat','utf8')
   const match=/^btime\s+(\d+)/m.exec(clock)
   if(!match||!Number.isFinite(ticks))return null
   return Number(match[1])*1000+Math.round(ticks*10)
  }catch{return null}
 }
 return null
}
const birthNumber=(birth:unknown):number|null=>{
 if(typeof birth!=='string'||!/^[0-9]{10,16}$/.test(birth))return null
 const value=Number(birth)
 return Number.isSafeInteger(value)?value:null
}
async function verifyLiveIdentity(identity:WorkerIdentity,requireOs:boolean):Promise<boolean>{
 if(!processAlive(identity.root.pid))return false
 if(!requireOs)return true
 const expected=birthNumber(identity.root.birth)
 if(expected===null)return false
 const actual=await osBirthMs(identity.root.pid)
 return actual!==null&&Math.abs(actual-expected)<=birthToleranceMs
}
async function waitGone(identity:WorkerIdentity,timeoutMs:number):Promise<boolean>{
 const end=Date.now()+timeoutMs
 while(Date.now()<end){
  if(!processAlive(identity.root.pid))return true
  await sleep(20)
 }
 return !processAlive(identity.root.pid)
}

export function createPersistentWorkerPort(db:Store,options:PersistentWorkerOptions):PersistentWorkerPort{
 const attempt=options.attempt
 if(!isAbsolute(options.root)||options.root.includes('\0'))conflict()
 if(!digestPattern.test(options.runLock))conflict()
 validJob(options.job)
 if(options.resumeFromEffect!==undefined&&!digestPattern.test(options.resumeFromEffect))conflict()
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

 const parseIdentity=(text:string,expected:{effect:string,epoch:number}):WorkerIdentity=>{
  let raw:unknown
  try{raw=JSON.parse(text)}catch{conflict()}
  if(!raw||typeof raw!=='object'||Array.isArray(raw))conflict()
  const o=raw as Record<string,unknown>,root=o.root as Record<string,unknown>|undefined
  if(o.schemaVersion!==1||o.effect!==expected.effect||o.leaseEpoch!==expected.epoch||
     o.device!==attempt.device||o.runLock!==options.runLock)conflict()
  if(typeof o.pid!=='number'||!Number.isSafeInteger(o.pid)||o.pid<=0)conflict()
  if(typeof o.birth!=='string'||birthNumber(o.birth)===null)conflict()
  if(!root||root.pid!==o.pid||root.birth!==o.birth)conflict()
  return {schemaVersion:1,effect:expected.effect,device:attempt.device,leaseEpoch:expected.epoch,
   runLock:options.runLock,pid:o.pid,birth:o.birth,root:{pid:o.pid,birth:o.birth},
   startedAt:typeof o.startedAt==='string'?o.startedAt:''}
 }
 const readIdentity=async(effectValue:string,row:WorkerRow)=>{
  const text=await readText(file,`${effectValue}/identity.json`)
  if(!text)return null
  try{return {identity:parseIdentity(text,{effect:effectValue,epoch:row.epoch}),text}}catch{return null}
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
 const leaseValue=()=>{
  const row=workerOf(db,effect)
  if(row){
   const lease=leaseOf(db,attempt.device)
   return {device:attempt.device,expires:lease&&lease.effect===effect?lease.expires:now()+leaseMs,epoch:row.epoch}
  }
  return {device:attempt.device,expires:now()+leaseMs,epoch:nextWorkerEpoch(db,effect,attempt.device)}
 }

 async function preflight(effectValue:string){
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
  if(effectValue!==effect)conflict()
  const job:WorkerJob={steps:options.job.steps}
  if(options.job.checkpointAt!==undefined)job.checkpointAt=options.job.checkpointAt
  if(options.job.holdAfterCheckpoint!==undefined)job.holdAfterCheckpoint=options.job.holdAfterCheckpoint
  let epoch=0
  let resume:ResumeFrom|undefined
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
   ?{schemaVersion:1,root:options.root,effect:effectValue,device:attempt.device,leaseEpoch:epoch,runLock:options.runLock,job,resumeFrom:resume}
   :{schemaVersion:1,root:options.root,effect:effectValue,device:attempt.device,leaseEpoch:epoch,runLock:options.runLock,job}
  const encoded=Buffer.from(JSON.stringify(body),'utf8').toString('base64url')
  const launched=await executor.run({program:process.execPath,args:['--experimental-strip-types',entry,'launch',encoded],
   cwd:options.root,stdin:'',timeoutMs:15000})
  if(launched.status!=='completed'||launched.exitCode!==0){
   appendTimeline(db,effectValue,now(),'LAUNCH_FAILED',{status:launched.status,exitCode:launched.exitCode,code:launched.code??null})
   conflict()
  }
  const row=workerOf(db,effectValue)
  if(!row)conflict()
  const end=Date.now()+identityWaitMs
  let identityText:string|null=null,parsed:WorkerIdentity|null=null
  while(Date.now()<end){
   const text=await readText(file,`${effectValue}/identity.json`)
   if(text){
    try{parsed=parseIdentity(text,{effect:effectValue,epoch});identityText=text;break}catch{parsed=null}
   }
   await sleep(20)
  }
  if(!identityText||!parsed){
   appendTimeline(db,effectValue,now(),'LAUNCH_UNCONFIRMED',{epoch})
   conflict()
  }
  updateWorkerIdentity(db,effectValue,identityText,now())
  return {state:'unknown',leaseEpoch:epoch}
 }

 async function checkpoint(id:string):Promise<string|null>{
  if(typeof id!=='string'||!digestPattern.test(id))return null
  const binding=checkpointBinding(attempt)
  const found=checkpointOf(db,id)
  if(found){
   if(found.binding!==binding)return null
   const source=workerOf(db,found.effect)
   if(!source)return null
   const text=await readText(file,`${found.effect}/checkpoint.json`)
   if(!text)return null
   let cp:Partial<CheckpointFile>
   try{cp=JSON.parse(text) as Partial<CheckpointFile>}catch{return null}
   if(cp.schemaVersion!==1||cp.type!=='R11.CpuFixtureCheckpoint'||cp.id!==id||
      cp.effect!==found.effect||cp.leaseEpoch!==found.epoch||cp.globalStep!==found.global_step||
      cp.runLock!==options.runLock)return null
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
  const text=await readText(file,`${effect}/checkpoint.json`)
  if(!text)return null
  let cp:Partial<CheckpointFile>
  try{cp=JSON.parse(text) as Partial<CheckpointFile>}catch{return null}
  if(cp.schemaVersion!==1||cp.type!=='R11.CpuFixtureCheckpoint'||cp.id!==id||cp.effect!==effect||
     cp.leaseEpoch!==row.epoch||cp.runLock!==options.runLock||typeof cp.globalStep!=='number'||
     !Number.isSafeInteger(cp.globalStep)||cp.globalStep<1)return null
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
  if(typeof effectValue!=='string'||!digestPattern.test(effectValue))conflict()
  const row=workerOf(db,effectValue)
  if(!row)return {state:'unknown'}
  if(row.state==='complete'&&row.result){
   try{return {state:'complete',leaseEpoch:row.epoch,receipt:JSON.parse(row.result) as {sha256:string,value:unknown}}}catch{return {state:'unknown',leaseEpoch:row.epoch}}
  }
  if(row.state==='failed')return {state:'failed',leaseEpoch:row.epoch}
  const lease=leaseOf(db,row.device)
  if(lease&&lease.effect===effectValue&&lease.expires<=now())recordLeaseExpired(db,row,lease,now())
  const found=await readIdentity(effectValue,row)
  if(found&&found.text!==row.identity)updateWorkerIdentity(db,effectValue,found.text,now())
  if(!observedOnce.has(effectValue)){
   observedOnce.add(effectValue)
   appendTimeline(db,effectValue,now(),'OBSERVE',{epoch:row.epoch,pid:found?.identity.pid??null,state:row.state})
  }
  const resultText=await readText(file,`${effectValue}/result.json`)
  if(resultText){
   const parsed=parseResult(resultText,row)
   if(parsed){
    if(found&&processAlive(found.identity.root.pid)){
     if(!await waitGone(found.identity,5000))return {state:'unknown',leaseEpoch:row.epoch}
    }
    if(parsed.state==='complete'){
     const receipt=JSON.stringify(parsed.receipt)
     if(!markWorkerComplete(db,effectValue,receipt,now()))return {state:'unknown',leaseEpoch:row.epoch}
     return {state:'complete',leaseEpoch:row.epoch,receipt:parsed.receipt}
    }
    markWorkerFailed(db,effectValue,now())
    return {state:'failed',leaseEpoch:row.epoch}
   }
  }
  return {state:'unknown',leaseEpoch:row.epoch}
 }

 async function identity(effectValue:string):Promise<string|null>{
  if(typeof effectValue!=='string'||!digestPattern.test(effectValue))return null
  const row=workerOf(db,effectValue)
  if(!row||['complete','failed'].includes(row.state))return null
  const found=await readIdentity(effectValue,row)
  if(!found)return null
  if(!processAlive(found.identity.root.pid))return null
  return found.text.trim()
 }

 async function tree(effectValue:string):Promise<WorkerTree>{
  if(typeof effectValue!=='string'||!digestPattern.test(effectValue))return emptyTree()
  const row=workerOf(db,effectValue)
  if(!row)return emptyTree()
  const found=await readIdentity(effectValue,row)
  if(!found)return emptyTree()
  if(!await verifyLiveIdentity(found.identity,true))return emptyTree()
  const root={pid:found.identity.root.pid,birth:found.identity.root.birth}
  return {root,members:[root],orphans:[]}
 }

 async function cancel(effectValue:string,token:string):Promise<void>{
  if(typeof effectValue!=='string'||!digestPattern.test(effectValue))conflict()
  const row=workerOf(db,effectValue)
  if(!row||!['submitted','running','unknown','cancelling'].includes(row.state))conflict()
  const found=await readIdentity(effectValue,row)
  if(!found)conflict()
  const stored=found.identity
  if(typeof token!=='string')conflict()
  parseToken(token,stored,row)
  if(!await verifyLiveIdentity(stored,true))conflict()
  if(!processAlive(stored.root.pid))conflict()
  workerTransaction(db,tx=>{
   const current=tx.get<WorkerRow>('SELECT * FROM r11_workers WHERE effect=?',[effectValue])
   if(!current||current.epoch!==row.epoch||!['submitted','running','unknown','cancelling'].includes(current.state))conflict()
   tx.run("UPDATE r11_workers SET state='cancelling',cancel_requested=1 WHERE effect=?",[effectValue])
   appendTimelineTx(tx,effectValue,now(),'CANCEL_REQUESTED',{epoch:row.epoch,pid:stored.root.pid})
  })
  try{process.kill(stored.root.pid,'SIGKILL')}catch(error){
   if((error as NodeJS.ErrnoException).code!=='ESRCH')conflict()
  }
  const end=Date.now()+5000
  while(Date.now()<end&&processAlive(stored.root.pid))await sleep(20)
  if(processAlive(stored.root.pid))conflict()
  appendTimeline(db,effectValue,now(),'CANCEL_SIGNALED',{epoch:row.epoch,pid:stored.root.pid})
 }

 async function confirmExit(effectValue:string):Promise<boolean>{
  if(typeof effectValue!=='string'||!digestPattern.test(effectValue))return false
  const row=workerOf(db,effectValue)
  if(!row)return false
  if(row.state==='failed')return true
  const found=await readIdentity(effectValue,row)
  if(!found)return false
  if(!processAlive(found.identity.root.pid))return true
  const expected=birthNumber(found.identity.root.birth)
  if(expected===null)return false
  const actual=await osBirthMs(found.identity.root.pid)
  if(actual===null)return false
  return Math.abs(actual-expected)>birthToleranceMs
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
