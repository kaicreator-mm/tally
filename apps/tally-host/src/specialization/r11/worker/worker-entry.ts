// Fixed worker entry for the R11 CPU fixture. Host dispatches "launch" through the existing R8
// Executor; the launcher starts one detached "run" process so a Host death cannot take the
// durable worker down. Only this worker writes its run log, identity, checkpoint and result files.
import {spawn} from 'node:child_process'
import {appendFileSync,mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
import {access} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'
import {sha256} from '../../../../../../packages/tally-contracts/src/r11/common.ts'

type Job={steps:number,checkpointAt?:number,holdAfterCheckpoint?:boolean,spawnChild?:boolean,exitBeforeIdentity?:boolean,failLaunchReceipt?:boolean}
type ResumeFrom={effect:string,checkpointId:string,sourceEpoch:number,globalStep:number}
type Request={schemaVersion:1,root:string,effect:string,device:string,leaseEpoch:number,runLock:string,job:Job,resumeFrom?:ResumeFrom,stepBudget?:number}
type Identity={schemaVersion:1,effect:string,device:string,leaseEpoch:number,runLock:string,pid:number,birth:string,
  root:{pid:number,birth:string},startedAt:string}
type CheckpointFile={schemaVersion:1,type:'R11.CpuFixtureCheckpoint',id:string,effect:string,leaseEpoch:number,globalStep:number,runLock:string}

const digest=(value:unknown,path:string):string=>{
 const text=(value as Record<string,unknown>|null)?.[path]
 if(typeof text!=='string'||!/^[a-f0-9]{64}$/.test(text))throw Error('INVALID_'+path.toUpperCase())
 return text
}
const integer=(value:unknown,path:string,min:number,max:number):number=>{
 if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>max)throw Error('INVALID_'+path.toUpperCase())
 return value
}
function parseRequest(value:unknown):Request{
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('INVALID_REQUEST')
 const raw=value as Record<string,unknown>
 if(raw.schemaVersion!==1)throw Error('INVALID_SCHEMA')
 if(typeof raw.root!=='string'||!raw.root||raw.root.includes('\0'))throw Error('INVALID_ROOT')
 const effect=digest(raw,'effect'),runLock=digest(raw,'runLock')
 if(typeof raw.device!=='string'||!raw.device)throw Error('INVALID_DEVICE')
 const leaseEpoch=integer(raw.leaseEpoch,'leaseEpoch',1,Number.MAX_SAFE_INTEGER)
 if(!raw.job||typeof raw.job!=='object'||Array.isArray(raw.job))throw Error('INVALID_JOB')
 const jobRaw=raw.job as Record<string,unknown>
 const steps=integer(jobRaw.steps,'steps',1,1000)
 const stepBudget=raw.stepBudget===undefined?undefined:integer(raw.stepBudget,'stepBudget',1,100000)
 if(stepBudget!==undefined&&steps>stepBudget)throw Error('INVALID_BUDGET')
 const job:Job={steps}
 if(jobRaw.checkpointAt!==undefined)job.checkpointAt=integer(jobRaw.checkpointAt,'checkpointAt',1,steps)
 if(jobRaw.holdAfterCheckpoint!==undefined){
  if(typeof jobRaw.holdAfterCheckpoint!=='boolean')throw Error('INVALID_HOLD')
  job.holdAfterCheckpoint=jobRaw.holdAfterCheckpoint
 }
 if(jobRaw.spawnChild!==undefined){
  if(typeof jobRaw.spawnChild!=='boolean')throw Error('INVALID_CHILD')
  job.spawnChild=jobRaw.spawnChild
 }
 if(jobRaw.exitBeforeIdentity!==undefined){
  if(typeof jobRaw.exitBeforeIdentity!=='boolean')throw Error('INVALID_EXIT_BEFORE_IDENTITY')
  job.exitBeforeIdentity=jobRaw.exitBeforeIdentity
 }
 if(jobRaw.failLaunchReceipt!==undefined){
  if(typeof jobRaw.failLaunchReceipt!=='boolean')throw Error('INVALID_FAIL_LAUNCH_RECEIPT')
  job.failLaunchReceipt=jobRaw.failLaunchReceipt
 }
 const request:Request={schemaVersion:1,root:raw.root,effect,device:raw.device,leaseEpoch,runLock,job}
 if(stepBudget!==undefined)request.stepBudget=stepBudget
 if(raw.resumeFrom!==undefined){
  if(!raw.resumeFrom||typeof raw.resumeFrom!=='object'||Array.isArray(raw.resumeFrom))throw Error('INVALID_RESUME')
  const resumeRaw=raw.resumeFrom as Record<string,unknown>
  const globalStep=integer(resumeRaw.globalStep,'globalStep',1,steps)
  if(stepBudget!==undefined&&globalStep>stepBudget)throw Error('INVALID_BUDGET')
  request.resumeFrom={
   effect:digest(resumeRaw,'effect'),
   checkpointId:digest(resumeRaw,'checkpointId'),
   sourceEpoch:integer(resumeRaw.sourceEpoch,'sourceEpoch',1,Number.MAX_SAFE_INTEGER),
   globalStep,
  }
 }
 return request
}
const checkpointId=(effect:string,leaseEpoch:number,globalStep:number)=>
 sha256({type:'R11.CpuFixtureCheckpoint',effect,leaseEpoch,globalStep})

function atomicWrite(path:string,value:string){
 const temp=`${path}.${process.pid}.${randomUUID()}.tmp`
 writeFileSync(temp,value,{flag:'wx'})
 renameSync(temp,path)
}
async function launch(request:Request){
 try{mkdirSync(request.root,{recursive:true})}catch{process.exitCode=10;return}
 const entry=fileURLToPath(import.meta.url)
 const encoded=Buffer.from(JSON.stringify(request),'utf8').toString('base64url')
 let child:ReturnType<typeof spawn>
 try{
  child=spawn(process.execPath,['--experimental-strip-types',entry,'run',encoded],{
   detached:true,stdio:'ignore',windowsHide:true,cwd:request.root,env:process.env,
  })
  if(!child.pid){process.exitCode=10;return}
 }catch{process.exitCode=10;return}
 child.unref()
 // Exit code 12 means the worker process was spawned but its Host receipt could not be published.
 if(request.job.failLaunchReceipt){process.exitCode=12;return}
 try{
  atomicWrite(join(request.root,`${request.effect}.launch.json`),JSON.stringify({schemaVersion:1,effect:request.effect,
   leaseEpoch:request.leaseEpoch,pid:child.pid,at:Date.now()}))
 }catch{process.exitCode=12}
}
async function run(request:Request){
 if(request.job.exitBeforeIdentity)return
 const directory=join(request.root,request.effect)
 mkdirSync(directory,{recursive:true})
 const identityPath=join(directory,'identity.json')
 try{
  await access(identityPath)
  throw Error('IDENTITY_EXISTS')
 }catch(error){
  if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error
 }
 let seq=0,actualSteps=0
 const eventPath=join(directory,'events.jsonl')
 const event=(type:string,extra:Record<string,unknown>={})=>{
  seq+=1
  appendFileSync(eventPath,JSON.stringify({schemaVersion:1,effect:request.effect,leaseEpoch:request.leaseEpoch,
   seq,type,actualSteps,at:new Date().toISOString(),...extra})+'\n')
 }
 const birth=String(Math.round(Date.now()-process.uptime()*1000))
 const identity:Identity={schemaVersion:1,effect:request.effect,device:request.device,leaseEpoch:request.leaseEpoch,
  runLock:request.runLock,pid:process.pid,birth,root:{pid:process.pid,birth},startedAt:new Date().toISOString()}
 atomicWrite(identityPath,JSON.stringify(identity))
 event('STARTED')
 if(request.job.spawnChild){
  const child=spawn(process.execPath,['-e','setInterval(()=>{},60000)'],{stdio:'ignore',windowsHide:true,
   detached:process.platform==='win32'})
  child.on('error',()=>{})
  child.unref()
  event('CHILD_STARTED',{childPid:child.pid??null})
 }
 let startStep=0
 if(request.resumeFrom){
  const resume=request.resumeFrom
  const source=JSON.parse(readFileSync(join(request.root,resume.effect,'checkpoint.json'),'utf8')) as Partial<CheckpointFile>
  if(source.schemaVersion!==1||source.type!=='R11.CpuFixtureCheckpoint'||source.effect!==resume.effect||
     source.leaseEpoch!==resume.sourceEpoch||source.globalStep!==resume.globalStep||source.runLock!==request.runLock)
   throw Error('CHECKPOINT_MISMATCH')
  const expected=checkpointId(resume.effect,resume.sourceEpoch,resume.globalStep)
  if(source.id!==expected||resume.checkpointId!==expected)throw Error('CHECKPOINT_DIGEST')
  startStep=resume.globalStep
  actualSteps=startStep
  event('RESUMED',{fromStep:startStep,sourceEffect:resume.effect})
 }
 for(let step=startStep;step<request.job.steps;step++){
  await new Promise(resolve=>setTimeout(resolve,15))
  actualSteps=step+1
  event('PROGRESS')
  if(request.job.checkpointAt===actualSteps){
   const id=checkpointId(request.effect,request.leaseEpoch,actualSteps)
   const checkpoint:CheckpointFile={schemaVersion:1,type:'R11.CpuFixtureCheckpoint',id,effect:request.effect,
    leaseEpoch:request.leaseEpoch,globalStep:actualSteps,runLock:request.runLock}
   atomicWrite(join(directory,'checkpoint.json'),JSON.stringify(checkpoint))
   event('CHECKPOINT',{checkpoint:id,globalStep:actualSteps})
   if(request.job.holdAfterCheckpoint)await new Promise<void>(()=>{setInterval(()=>{},60000)})
  }
 }
 const value={startStep,steps:request.job.steps,actualSteps,...(request.stepBudget!==undefined?{stepBudget:request.stepBudget}:{})}
 const receipt={sha256:sha256(value),value}
 atomicWrite(join(directory,'result.json'),JSON.stringify({schemaVersion:1,effect:request.effect,
  leaseEpoch:request.leaseEpoch,state:'complete',receipt}))
 event('COMPLETED')
}

const mode=process.argv[2]
const encoded=process.argv[3]
if((mode!=='launch'&&mode!=='run')||!encoded)throw Error('INVALID_MODE')
const request=parseRequest(JSON.parse(Buffer.from(encoded,'base64url').toString('utf8')))
if(mode==='launch')await launch(request)
else await run(request)
