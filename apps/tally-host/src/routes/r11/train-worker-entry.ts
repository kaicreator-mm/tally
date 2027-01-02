// Fixed Host-owned D01 training worker entry. Launch mode starts one detached run process;
// run mode is the only writer of its identity/events/result files and invokes the fixed
// D01 Python entry in the Host-provided work directory. No shell string or client path enters.
import {spawn,spawnSync} from 'node:child_process'
import {appendFileSync,mkdirSync,renameSync,writeFileSync} from 'node:fs'
import {access} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'
import {sha256} from '../../../../../packages/tally-contracts/src/r11/common.ts'

type Request={
 schemaVersion:1,root:string,effect:string,device:string,leaseEpoch:number,runLock:string,planId:string,
 workDir:string,trainEntry:string,python:string,training:unknown,
}
type Identity={schemaVersion:1,effect:string,device:string,leaseEpoch:number,runLock:string,pid:number,birth:string,
 root:{pid:number,birth:string},startedAt:string}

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
 for(const key of ['root','workDir','trainEntry','python','planId','device'] as const)
  if(typeof raw[key]!=='string'||!raw[key]||(raw[key] as string).includes('\0'))throw Error('INVALID_'+key.toUpperCase())
 const effect=digest(raw,'effect'),runLock=digest(raw,'runLock')
 const leaseEpoch=integer(raw.leaseEpoch,'leaseEpoch',1,Number.MAX_SAFE_INTEGER)
 if(!raw.training||typeof raw.training!=='object'||Array.isArray(raw.training))throw Error('INVALID_TRAINING')
 if(typeof (raw.training as Record<string,unknown>).workDir!=='string'||
    (raw.training as Record<string,unknown>).workDir!==raw.workDir)throw Error('INVALID_TRAINING_WORKDIR')
 return {schemaVersion:1,root:raw.root as string,effect,device:raw.device as string,leaseEpoch,runLock,
  planId:raw.planId as string,workDir:raw.workDir as string,trainEntry:raw.trainEntry as string,
  python:raw.python as string,training:raw.training}
}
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
 try{
  atomicWrite(join(request.root,`${request.effect}.launch.json`),JSON.stringify({schemaVersion:1,effect:request.effect,
   leaseEpoch:request.leaseEpoch,pid:child.pid,at:Date.now()}))
 }catch{process.exitCode=12}
}
async function run(request:Request){
 const directory=join(request.root,request.effect)
 mkdirSync(directory,{recursive:true})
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
  runLock:request.runLock,pid:process.pid,birth,root:{pid:process.pid,birth},startedAt:new Date().toISOString()}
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
   leaseEpoch:request.leaseEpoch,state:value.state,receipt}))
 }catch{
  // An unwritten result leaves the Host to reconcile via the real process tree.
 }
}
const mode=process.argv[2],encoded=process.argv[3]
if((mode!=='launch'&&mode!=='run')||!encoded)throw Error('INVALID_MODE')
const request=parseRequest(JSON.parse(Buffer.from(encoded,'base64url').toString('utf8')))
if(mode==='launch')await launch(request)
else await run(request)
