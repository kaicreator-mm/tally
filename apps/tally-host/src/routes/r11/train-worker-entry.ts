// Fixed Host-owned D01 training worker entry. The Host passes only its private worker root
// and effect digest; the full request (bound to attempt/effect/runEffect) is read from the
// Host-owned private request file `<root>/<effect>.request.json`, never from argv. Launch
// mode starts one detached run process; run mode is the only writer of its identity/events/
// result files, removes the request file after a valid read, and invokes the fixed D01 Python
// entry in the Host-provided work directory. No shell string or client path enters.
import {spawn,spawnSync} from 'node:child_process'
import {appendFileSync,lstatSync,mkdirSync,readFileSync,renameSync,unlinkSync,writeFileSync} from 'node:fs'
import {access} from 'node:fs/promises'
import {dirname,isAbsolute,join,relative,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'
import {runEffect,sha256} from '../../../../../packages/tally-contracts/src/r11/index.ts'

type Request={
 schemaVersion:2,root:string,effect:string,device:string,leaseEpoch:number,runLock:string,planId:string,
 attempt:Record<string,unknown>,attemptDigest:string,
 workDir:string,trainEntry:string,python:string,training:Record<string,unknown>,
}
type Identity={schemaVersion:1,effect:string,device:string,leaseEpoch:number,runLock:string,attemptDigest:string,
 pid:number,birth:string,root:{pid:number,birth:string},startedAt:string}
const fixedTrainEntry=fileURLToPath(new URL('../../specialization/r11/train/entry.py',import.meta.url))
const HEX=/^[a-f0-9]{64}$/
const MAX_REQUEST_BYTES=128*1024*1024

const digest=(value:unknown,path:string):string=>{
 const text=(value as Record<string,unknown>|null)?.[path]
 if(typeof text!=='string'||!HEX.test(text))throw Error('INVALID_'+path.toUpperCase())
 return text
}
const integer=(value:unknown,path:string,min:number,max:number):number=>{
 if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>max)throw Error('INVALID_'+path.toUpperCase())
 return value
}
const text=(value:unknown,path:string):string=>{
 if(typeof value!=='string'||!value||value.includes('\0'))throw Error('INVALID_'+path.toUpperCase())
 return value
}
function contains(root:string,target:string){
 const rel=relative(resolve(root),resolve(target))
 return rel!==''&&!rel.startsWith('..')&&!isAbsolute(rel)
}
function parseAttempt(raw:unknown,request:{effect:string,device:string,planId:string}){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('INVALID_ATTEMPT')
 const o=raw as Record<string,unknown>
 const key=o.key as Record<string,unknown>|undefined
 if(!key||typeof key!=='object'||Array.isArray(key)||
    typeof key.projectId!=='string'||!key.projectId||typeof key.versionId!=='string'||!key.versionId||
    typeof key.phase!=='string'||!key.phase||typeof key.taskId!=='string'||!key.taskId)throw Error('INVALID_ATTEMPT_KEY')
 if(typeof o.graphRevision!=='number'||!Number.isSafeInteger(o.graphRevision)||o.graphRevision<0)throw Error('INVALID_ATTEMPT_GRAPH')
 if(typeof o.attempt!=='number'||!Number.isSafeInteger(o.attempt)||o.attempt<1)throw Error('INVALID_ATTEMPT_NUMBER')
 if(o.provider!=='r11-fixed-train')throw Error('INVALID_ATTEMPT_PROVIDER')
 if(o.build!==request.planId)throw Error('INVALID_ATTEMPT_BUILD')
 if(o.device!==request.device)throw Error('INVALID_ATTEMPT_DEVICE')
 if(typeof o.inputs!=='string'||!HEX.test(o.inputs))throw Error('INVALID_ATTEMPT_INPUTS')
 if(o.checkpoint!==null)throw Error('INVALID_ATTEMPT_CHECKPOINT')
 if(runEffect(o as never)!==request.effect)throw Error('INVALID_ATTEMPT_EFFECT')
 return o
}
function parseRequest(value:unknown,rootArg:string,effectArg:string):Request{
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('INVALID_REQUEST')
 const raw=value as Record<string,unknown>
 if(raw.schemaVersion!==2)throw Error('INVALID_SCHEMA')
 const root=text(raw.root,'root'),effect=digest(raw,'effect'),device=text(raw.device,'device'),
  runLock=digest(raw,'runLock'),planId=digest(raw,'planId'),attemptDigest=digest(raw,'attemptDigest'),
  workDir=text(raw.workDir,'workDir'),trainEntry=text(raw.trainEntry,'trainEntry'),python=text(raw.python,'python')
 if(!isAbsolute(root)||resolve(root)!==root||root!==rootArg)throw Error('INVALID_ROOT')
 if(effect!==effectArg)throw Error('INVALID_EFFECT')
 if(!isAbsolute(workDir)||workDir===root||contains(root,workDir)||contains(workDir,root))throw Error('INVALID_WORKDIR')
 if(trainEntry!==fixedTrainEntry||!isAbsolute(trainEntry))throw Error('INVALID_TRAINENTRY')
 const leaseEpoch=integer(raw.leaseEpoch,'leaseEpoch',1,Number.MAX_SAFE_INTEGER)
 if(!raw.training||typeof raw.training!=='object'||Array.isArray(raw.training))throw Error('INVALID_TRAINING')
 const training=raw.training as Record<string,unknown>
 if(training.workDir!==workDir)throw Error('INVALID_TRAINING_WORKDIR')
 const attempt=parseAttempt(raw.attempt,{effect,device,planId})
 if(sha256(attempt)!==attemptDigest)throw Error('INVALID_ATTEMPT_DIGEST')
 // Bind the training payload's RunSpec and inputs to the attempt/effect/plan.
 const run=training.run as Record<string,unknown>|undefined
 const runKey=run?.key as Record<string,unknown>|undefined
 const attemptKey=attempt.key as Record<string,unknown>
 if(!run||typeof run!=='object'||Array.isArray(run)||!runKey||typeof runKey!=='object'||Array.isArray(runKey))
  throw Error('INVALID_TRAINING_RUN')
 if(run.runLock!==runLock)throw Error('INVALID_TRAINING_RUNLOCK')
 if(training.inputs!==attempt.inputs||run.sourceLock!==attempt.inputs)throw Error('INVALID_TRAINING_INPUTS')
 if(run.graphRevision!==attempt.graphRevision||typeof attempt.graphRevision!=='number')throw Error('INVALID_TRAINING_GRAPH')
 for(const field of ['projectId','versionId','phase','taskId'] as const)
  if(runKey[field]!==attemptKey[field])throw Error('INVALID_TRAINING_KEY')
 return {schemaVersion:2,root,effect,device,leaseEpoch,runLock,planId,attempt,attemptDigest,
  workDir,trainEntry,python,training}
}
function atomicWrite(path:string,value:string){
 const temp=`${path}.${process.pid}.${randomUUID()}.tmp`
 writeFileSync(temp,value,{flag:'wx',mode:0o600})
 try{renameSync(temp,path)}catch(error){try{unlinkSync(temp)}catch{};throw error}
}
async function launch(request:Request){
 try{mkdirSync(request.root,{recursive:true,mode:0o700})}catch{process.exitCode=10;return}
 const entry=fileURLToPath(import.meta.url)
 let child:ReturnType<typeof spawn>
 try{
  child=spawn(process.execPath,['--experimental-strip-types',entry,'run',request.root,request.effect],{
   detached:true,stdio:'ignore',windowsHide:true,cwd:request.root,env:process.env,
  })
  if(!child.pid){process.exitCode=10;return}
 }catch{process.exitCode=10;return}
 child.unref()
 try{
  atomicWrite(join(request.root,`${request.effect}.launch.json`),JSON.stringify({schemaVersion:1,effect:request.effect,
   leaseEpoch:request.leaseEpoch,attemptDigest:request.attemptDigest,pid:child.pid,at:Date.now()}))
 }catch{process.exitCode=12}
}
async function run(request:Request){
 const directory=join(request.root,request.effect)
 mkdirSync(directory,{recursive:true,mode:0o700})
 const identityPath=join(directory,'identity.json')
 try{
  await access(identityPath)
  throw Error('IDENTITY_EXISTS')
 }catch(error){
  if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error
 }
 const eventPath=join(directory,'events.jsonl')
 let seq=0
 const event=(type:string,extra:Record<string,unknown>={})=>{
  seq+=1
  appendFileSync(eventPath,JSON.stringify({schemaVersion:1,effect:request.effect,leaseEpoch:request.leaseEpoch,
   seq,type,at:new Date().toISOString(),...extra})+'\n')
 }
 const birth=String(Math.round(Date.now()-process.uptime()*1000))
 const identity:Identity={schemaVersion:1,effect:request.effect,device:request.device,leaseEpoch:request.leaseEpoch,
  runLock:request.runLock,attemptDigest:request.attemptDigest,pid:process.pid,birth,root:{pid:process.pid,birth},
  startedAt:new Date().toISOString()}
 atomicWrite(identityPath,JSON.stringify(identity))
 event('STARTED')
 mkdirSync(request.workDir,{recursive:true})
 let value:Record<string,unknown>
 try{
  const executed=spawnSync(request.python,['-I','-B',request.trainEntry],{
   cwd:request.workDir,input:JSON.stringify(request.training),encoding:'utf8',maxBuffer:64*1024*1024,timeout:120000,
   env:{...process.env,PYTHONIOENCODING:'utf-8',PYTHONDONTWRITEBYTECODE:'1'},
  })
  if(executed.error||executed.status!==0)throw Error('TRAIN_EXIT')
  const result=JSON.parse(executed.stdout) as Record<string,unknown>
  if(result.state!=='complete')throw Error('TRAIN_STATE')
  const resultDigest=sha256(result)
  value={state:'complete',actualSteps:Number(result.actualSteps),resultDigest,planId:request.planId,effect:request.effect,
   checkpoint:result.checkpoint??null,fixedBackend:result.fixedBackend??null}
  event('COMPLETED',{actualSteps:value.actualSteps,resultDigest})
 }catch(error){
  value={state:'failed',code:error instanceof Error?error.message.slice(0,64):'TRAIN_FAILED'}
  event('FAILED',{code:value.code})
 }
 try{
  const receipt={sha256:sha256(value),value}
  atomicWrite(join(directory,'result.json'),JSON.stringify({schemaVersion:1,effect:request.effect,
   leaseEpoch:request.leaseEpoch,attemptDigest:request.attemptDigest,state:value.state,receipt}))
 }catch{
  // An unwritten result leaves the Host to reconcile via the real process tree.
 }
}
const mode=process.argv[2],rootArg=process.argv[3],effectArg=process.argv[4]
if((mode!=='launch'&&mode!=='run')||typeof rootArg!=='string'||typeof effectArg!=='string'||
   !isAbsolute(rootArg)||!HEX.test(effectArg))throw Error('INVALID_MODE')
const root=resolve(rootArg)
const requestPath=resolve(root,`${effectArg}.request.json`)
if(dirname(requestPath)!==root)throw Error('INVALID_REQUEST_PATH')
const stat=lstatSync(requestPath)
if(stat.isSymbolicLink()||!stat.isFile()||stat.size>MAX_REQUEST_BYTES)throw Error('INVALID_REQUEST_FILE')
const request=parseRequest(JSON.parse(readFileSync(requestPath,'utf8')),root,effectArg)
if(mode==='launch')await launch(request)
else{
 try{unlinkSync(requestPath)}catch{}
 await run(request)
}
