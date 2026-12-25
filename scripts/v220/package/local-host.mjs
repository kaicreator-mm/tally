import {spawn} from 'node:child_process'
import {appendFileSync,existsSync,mkdirSync,readFileSync,realpathSync,renameSync,statSync,unlinkSync,writeFileSync} from 'node:fs'
import {basename,dirname,join,resolve} from 'node:path'
import {createInterface} from 'node:readline'

// The installed start.mjs exits when its stdin closes. This supervisor owns the
// child's stdin pipe, publishes instance metadata and translates a matching
// control-file request into a graceful stop (stdin EOF, wait, never touch others).

const ALLOWED=new Set(['--start','--out','--data','--port','--pin','--mode','--state-dir','--instance','--ready-timeout','--stop-timeout'])
function parseArguments(argv){
 const flags={}
 for(let i=0;i<argv.length;i+=2){
  const key=argv[i],value=argv[i+1]
  if(!key?.startsWith('--')||value===undefined||Object.hasOwn(flags,key)||!ALLOWED.has(key))throw Error('USAGE')
  flags[key]=value
 }
 for(const key of ALLOWED)if(key!=='--ready-timeout'&&key!=='--stop-timeout'&&!flags[key])throw Error('USAGE')
 return flags
}
function canonicalExisting(path){
 return realpathSync.native(resolve(path))
}
function canonicalPath(path){
 const full=resolve(path)
 return existsSync(full)?realpathSync.native(full):join(realpathSync.native(dirname(full)),basename(full))
}
function parseTimeout(value,fallback){
 if(value===undefined)return fallback
 if(!/^\d+$/.test(value))throw Error('USAGE')
 const ms=Number(value)
 if(ms<1000||ms>300000)throw Error('USAGE')
 return ms
}

let logFile=null
let claimed=false
let child=null
let childExit=null
let childError=null
let controlTimer=null
function log(message){
 if(!claimed||!logFile)return
 try{appendFileSync(logFile,`${new Date().toISOString()} [${process.pid}] ${message}\n`)}catch{}
}

async function main(){
 if(process.versions.node.split('.')[0]!=='24')throw Error('NODE_24_REQUIRED')
 const flags=parseArguments(process.argv.slice(2))
 const startPath=canonicalExisting(flags['--start'])
 const out=canonicalExisting(flags['--out'])
 const data=canonicalPath(flags['--data'])
 const port=flags['--port']
 if(!/^[1-9]\d{3,4}$/.test(port)||Number(port)<1024||Number(port)>65535)throw Error('USAGE')
 const pin=flags['--pin']
 if(!/^[a-f0-9]{64}$/.test(pin))throw Error('USAGE')
 const mode=flags['--mode']
 if(mode!=='init'&&mode!=='open')throw Error('USAGE')
 const instanceId=flags['--instance']
 if(!/^[a-f0-9]{32}$/.test(instanceId))throw Error('USAGE')
 const stateDir=canonicalPath(flags['--state-dir'])
 const readyTimeoutMs=parseTimeout(flags['--ready-timeout'],60000)
 let stopTimeoutMs=parseTimeout(flags['--stop-timeout'],20000)
 if(!existsSync(out)||!statSync(out).isDirectory())throw Error('OUT_MISSING')

 const stateFile=join(stateDir,'state.json')
 const controlFile=join(stateDir,'stop.request.json')
 logFile=join(stateDir,'host.log')
 if(existsSync(stateFile)){
  process.stderr.write('STATE_EXISTS\n')
  process.exit(2)
 }
 mkdirSync(stateDir,{recursive:true,mode:0o700})
 const state={schemaVersion:1,instanceId,state:'starting',mode,out,data,port,pin,stateDir,stateFile,controlFile,logFile,
  outInput:resolve(flags['--out']),dataInput:resolve(flags['--data']),stateDirInput:resolve(flags['--state-dir']),
  supervisorPid:process.pid,childPid:null,startedAt:new Date().toISOString()}
 try{
  writeFileSync(stateFile,JSON.stringify(state,null,2)+'\n',{flag:'wx',mode:0o600})
 }catch(e){
  if(e&&e.code==='EEXIST'){
   process.stderr.write('STATE_EXISTS\n')
   process.exit(2)
  }
  throw e
 }
 claimed=true

 let saveSeq=0
 const sleepCell=new Int32Array(new SharedArrayBuffer(4))
 const TRANSIENT_SAVE_CODES=new Set(['EPERM','EBUSY','EACCES'])
 function saveState(patch){
  const deadline=Date.now()+4000
  for(let attempt=0;;attempt++){
   const previous={...state}
   Object.assign(state,patch)
   const temporary=stateFile+'.tmp-'+process.pid+'-'+String(++saveSeq)
   try{
    writeFileSync(temporary,JSON.stringify(state,null,2)+'\n',{mode:0o600})
    renameSync(temporary,stateFile)
    return
   }catch(e){
    try{unlinkSync(temporary)}catch{}
    if(!TRANSIENT_SAVE_CODES.has(String(e?.code??''))||Date.now()>=deadline)throw e
    Atomics.wait(sleepCell,0,0,50)
   }
  }
 }
 function delay(ms){return new Promise(r=>setTimeout(r,ms))}

 log(`starting instance=${instanceId} mode=${mode} out=${out} data=${data} port=${port}`)
 child=spawn(process.execPath,[startPath,mode,data,port,pin],{
  cwd:out,stdio:['pipe','pipe','pipe'],windowsHide:true
 })
 child.stdin.on('error',()=>{})
 saveState({childPid:child.pid??null})

 let resolveReady
 const readyPromise=new Promise(r=>{resolveReady=r})
 let readySeen=false
 const stdoutLines=createInterface({input:child.stdout})
 stdoutLines.on('line',line=>{
  log('[stdout] '+line)
  if(readySeen)return
  let parsed
  try{parsed=JSON.parse(line)}catch{return}
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))return
  if(!['origin','pin','generation'].every(key=>Object.hasOwn(parsed,key)))return
  readySeen=true
  resolveReady(parsed)
 })
 let stderrTail=''
 const stderrLines=createInterface({input:child.stderr})
 stderrLines.on('line',line=>{
  log('[stderr] '+line)
  stderrTail=(stderrTail+line+'\n').slice(-4000)
 })

 const exitPromise=new Promise(resolve=>{
  let settled=false
  const finish=value=>{
   if(settled)return
   settled=true
   childExit=value
   resolve(value)
  }
  child.once('exit',(code,signal)=>{
   log(`child exited code=${code} signal=${signal}`)
   finish({code,signal})
  })
  child.once('error',error=>{
   childError=error
   log('child process error: '+(error?.message??String(error)))
   finish({code:null,signal:null,error:error?.code??error?.message??'CHILD_ERROR'})
  })
 })

 let stopRequested=false,stopReason=null,stopPromise=null
 let resolveStopSignal
 const stopSignal=new Promise(r=>{resolveStopSignal=r})
 async function stopOwnedChild(timeoutMs){
  if(childExit)return childExit
  try{child.stdin.end()}catch{}
  const result=await Promise.race([exitPromise,delay(timeoutMs).then(()=>({timeout:true}))])
  if(result&&result.timeout){
   log('graceful stop timed out; terminating owned child pid='+child.pid)
   try{child.kill()}catch{}
   return await Promise.race([exitPromise,delay(3000).then(()=>({timeout:true}))])
  }
  return result
 }
 function beginStop(){
  if(stopPromise)return stopPromise
  stopPromise=(async()=>{
   try{saveState({state:'stopping',stopReason,stoppingAt:new Date().toISOString()})}catch{}
   const result=await stopOwnedChild(stopTimeoutMs)
   log(`stop finished code=${result?.code} signal=${result?.signal??result?.error??''}`)
   return result
  })()
  return stopPromise
 }
 function requestStop(reason){
  if(stopRequested)return
  stopRequested=true
  stopReason=reason
  log('stop requested: '+reason)
  if(child&&!childExit)beginStop()
  resolveStopSignal()
 }
 let lastControlRaw=null
 function readControl(){
  let raw
  try{raw=readFileSync(controlFile,'utf8')}catch{return}
  if(raw===lastControlRaw)return
  lastControlRaw=raw
  let request
  try{request=JSON.parse(raw)}catch{log('ignored malformed control request');return}
  if(!request||request.action!=='stop'||request.instanceId!==instanceId||request.supervisorPid!==process.pid){
   log('ignored control request for another instance')
   return
  }
  const requested=Number(request.timeoutMs)
  if(Number.isFinite(requested)&&requested>=1000&&requested<=120000)stopTimeoutMs=requested
  try{unlinkSync(controlFile)}catch{}
  requestStop('control')
 }
 controlTimer=setInterval(readControl,100)
 process.on('SIGINT',()=>requestStop('SIGINT'))
 process.on('SIGTERM',()=>requestStop('SIGTERM'))

 function removeRuntimeFiles(){
  try{unlinkSync(stateFile)}catch{}
  try{unlinkSync(controlFile)}catch{}
 }
 function shutdown(code){
  if(controlTimer)clearInterval(controlTimer)
  try{stdoutLines.close()}catch{}
  try{stderrLines.close()}catch{}
  process.removeAllListeners('SIGINT')
  process.removeAllListeners('SIGTERM')
  process.exit(code)
 }

 let startupTimer=null
 const startup=await Promise.race([
  readyPromise.then(value=>({kind:'ready',value})),
  exitPromise.then(value=>({kind:'exit',value})),
  stopSignal.then(()=>({kind:'stop'})),
  new Promise(r=>{startupTimer=setTimeout(()=>r({kind:'timeout'}),readyTimeoutMs)})
 ])
 clearTimeout(startupTimer)

 if(stopRequested&&startup.kind!=='ready'){
  const result=stopPromise?await stopPromise:await stopOwnedChild(stopTimeoutMs)
  if(result?.timeout){
   try{saveState({state:'stopping',error:'STOP_INCOMPLETE',failedAt:new Date().toISOString()})}catch{}
   log('stop incomplete; retaining ownership metadata')
   shutdown(1)
  }
  removeRuntimeFiles()
  log('stopped during startup')
  shutdown(0)
 }
 if(startup.kind==='stop'){
  const result=stopPromise?await stopPromise:await stopOwnedChild(stopTimeoutMs)
  if(result?.timeout){
   try{saveState({state:'stopping',error:'STOP_INCOMPLETE',failedAt:new Date().toISOString()})}catch{}
   log('stop incomplete; retaining ownership metadata')
   shutdown(1)
  }
  removeRuntimeFiles()
  log('stopped during startup')
  shutdown(0)
 }
 if(startup.kind==='timeout'){
  const error='READY_TIMEOUT'
  log('startup failed: '+error)
  try{saveState({state:'failed',error,failedAt:new Date().toISOString()})}catch{}
  await stopOwnedChild(5000)
  try{unlinkSync(controlFile)}catch{}
  shutdown(1)
 }
 if(startup.kind==='exit'){
  const detail=stderrTail.trim().slice(-1000)
  const error='CHILD_EXITED_BEFORE_READY code='+startup.value?.code+' signal='+startup.value?.signal+
   (childError?' error='+String(childError.message??childError):'')+(detail?' stderr='+detail:'')
  log('startup failed: '+error)
  try{saveState({state:'failed',error,failedAt:new Date().toISOString()})}catch{}
  try{unlinkSync(controlFile)}catch{}
  shutdown(1)
 }
 const ready=startup.value
 const expectedOrigin='http://127.0.0.1:'+port
 if(ready.origin!==expectedOrigin||ready.pin!==pin||!Number.isInteger(ready.generation)||ready.generation<1){
  const error='UNEXPECTED_READY origin='+String(ready.origin)+' pin='+(ready.pin===pin?'match':'mismatch')+' generation='+String(ready.generation)
  log('startup failed: '+error)
  try{saveState({state:'failed',error,failedAt:new Date().toISOString()})}catch{}
  await stopOwnedChild(5000)
  try{unlinkSync(controlFile)}catch{}
  shutdown(1)
 }
 saveState({state:'ready',readyAt:new Date().toISOString(),origin:ready.origin,generation:ready.generation})
 log(`ready origin=${ready.origin} generation=${ready.generation}`)

 const running=await Promise.race([
  exitPromise.then(value=>({kind:'exit',value})),
  stopSignal.then(()=>({kind:'stop'}))
 ])
 if(stopRequested||running.kind==='stop'){
  const result=stopPromise?await stopPromise:null
  if(result?.timeout){
   try{saveState({state:'stopping',error:'STOP_INCOMPLETE',failedAt:new Date().toISOString()})}catch{}
   log('stop incomplete; retaining ownership metadata')
   shutdown(1)
  }
  removeRuntimeFiles()
  log('stopped gracefully')
  shutdown(0)
 }
 const exited=running.value
 const detail=stderrTail.trim().slice(-1000)
 const error='CHILD_EXITED code='+(exited?.code??'')+' signal='+(exited?.signal??'')+(detail?' stderr='+detail:'')
 try{
  saveState({state:'exited',error,exitedAt:new Date().toISOString(),exitCode:exited?.code??null,exitSignal:exited?.signal??null})
 }catch{}
 log(error)
 shutdown(1)
}

main().catch(error=>{
 const message=String(error?.message??error)
 if(claimed){
  try{log('fatal: '+message)}catch{}
  try{
   // Best effort record; never overwrite another instance's state.
   if(child&&!childExit){try{child.kill()}catch{}}
   if(state.state==='starting')saveState({state:'failed',error:'SUPERVISOR_FATAL '+message.slice(0,500),failedAt:new Date().toISOString()})
  }catch{}
 }
 process.stderr.write(message+'\n')
 if(controlTimer)clearInterval(controlTimer)
 process.exit(1)
})
