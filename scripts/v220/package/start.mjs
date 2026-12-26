import {fileURLToPath} from 'node:url'
import {join,resolve,sep,isAbsolute} from 'node:path'
import {mkdirSync,realpathSync,openSync,closeSync,unlinkSync,readFileSync,writeFileSync} from 'node:fs'
import {once} from 'node:events'
import {verify} from './integrity.mjs'
const root=realpathSync.native(fileURLToPath(new URL('../../../',import.meta.url)))

// Snapshot the resolved two-module job. No callbacks, accessors or repair
// evidence may enter through the initial context.
function compactPort(value){
 function requirePort(ok){if(!ok)throw Error('INVALID_PORTS')}
 function copy(x,depth=0){
  requirePort(depth<=16)
  if(x===null||typeof x==='boolean'||typeof x==='string'||Number.isFinite(x))return x
  const array=Array.isArray(x)
  requirePort(array||(x&&Object.getPrototypeOf(x)===Object.prototype))
  const keys=Reflect.ownKeys(x)
  if(array)requirePort(keys.length===x.length+1)
  const out=array?[]:{}
  for(const key of keys){
   if(array&&key==='length')continue
   const desc=Object.getOwnPropertyDescriptor(x,key)
   requirePort(typeof key==='string'&&key!=='__proto__'&&desc?.enumerable&&'value' in desc)
   if(array)requirePort(key===String(out.length))
   out[key]=copy(desc.value,depth+1)
  }
  return Object.freeze(out)
 }
 const exact=(x,keys)=>x&&Object.getPrototypeOf(x)===Object.prototype&&
  Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k))
 const text=x=>typeof x==='string'&&x.trim().length>0&&!x.includes('\0')
 const agent=copy(value)
 requirePort(exact(agent,['projectId','versionId','initial',...(agent?.semantic===true?['semantic']:[])])&&text(agent.projectId)&&text(agent.versionId))
 const job=agent.initial
 requirePort(exact(job,['requirement','contract','files','examples'])&&text(job.requirement)&&
  text(job.contract)&&Array.isArray(job.examples))
 const paths=['candidate/src/policy.mjs','candidate/src/service.mjs']
 requirePort(exact(job.files,paths)&&paths.every(k=>text(job.files[k])&&job.files[k].length<=16384))
 return agent
}

// Only the trusted embedding process can supply ports. No dynamic imports, credentials,
// grant objects or service selectors are accepted from argv, files or HTTP.
function services(provide,context){
 if(provide===undefined)return {}
 if(typeof provide!=='function')throw Error('INVALID_PORTS')
 const result=provide(Object.freeze(context))
 if(!result||Object.getPrototypeOf(result)!==Object.prototype)throw Error('INVALID_PORTS')
 const ports={}
 for(const key of Reflect.ownKeys(result)){
  const value=Object.getOwnPropertyDescriptor(result,key)?.value
  if(['verifyEngineering','confirmVerifierNoEffect','workflows','policy','catalog','workspace','deployment','log','evidence','runtime','inspect','specifications','decideSpec','bindRepository','proposePatch','decideEvidence','workspacePath','githubTransport','githubAuthorization','continuityEvidence'].includes(key)){
   if(typeof value!=='function')throw Error('INVALID_PORTS')
  }else if(key==='compactAgent'){
   ports.compactAgent=compactPort(value)
   continue
  }else if(key==='profiles'){
   const fields=['read','probe','save']
   if(!value||Object.getPrototypeOf(value)!==Object.prototype||Reflect.ownKeys(value).length!==fields.length||
    fields.some(k=>typeof Object.getOwnPropertyDescriptor(value,k)?.value!=='function'))throw Error('INVALID_PORTS')
  }else if(key==='gateway'||key==='credentials'){
   if(typeof value?.[key==='gateway'?'probe':'has']!=='function')throw Error('INVALID_PORTS')
  }else if(key==='cli'){
   if(!value||Object.getPrototypeOf(value)!==Object.prototype)throw Error('INVALID_PORTS')
   for(const [tool,path] of Object.entries(value)){
    if(!['git','gh','codex','zcode'].includes(tool)||typeof path!=='string'||!isAbsolute(path))throw Error('INVALID_PORTS')
   }
  }else if(key==='exchange'){
   // Trusted embedding-only exchange bindings. HTTP never supplies executable, roots or runner.
   if(!value||Object.getPrototypeOf(value)!==Object.prototype)throw Error('INVALID_PORTS')
   const allowed=['enabled','executable','executablePath','runner','versionRunner','roots','remotes','staging','stagingRoot','privateStagingRoot','stagingDir','configPath','configDir','homeDir','tempDir','cacheDir','env','limits','onElementCall']
   for(const k of Reflect.ownKeys(value)){
    if(typeof k!=='string'||!allowed.includes(k))throw Error('INVALID_PORTS')
    const v=Object.getOwnPropertyDescriptor(value,k)?.value
    if(['runner','versionRunner','onElementCall'].includes(k)){if(typeof v!=='function')throw Error('INVALID_PORTS')}
    else if(k==='enabled'&&typeof v!=='boolean')throw Error('INVALID_PORTS')
   }
  }else throw Error('INVALID_PORTS')
  ports[key]=value
 }
 if(ports.compactAgent&&(!ports.verifyEngineering||ports.workflows||ports.profiles))throw Error('INVALID_PORTS')
 return ports
}

function acquireWriterLock(lock){
 for(let attempt=0;attempt<2;attempt++){
  try{
   const fd=openSync(lock,'wx',0o600)
   try{writeFileSync(fd,String(process.pid),'utf8');return fd}catch(e){closeSync(fd);throw e}
  }catch(e){
   if(e?.code!=='EEXIST')throw e
   let text
   try{text=readFileSync(lock,'utf8').trim()}catch{throw e}
   if(!/^[1-9]\d{0,9}$/.test(text))throw e
   const pid=Number(text)
   try{process.kill(pid,0)}catch(err){
    if(err?.code==='ESRCH'){
     try{unlinkSync(lock)}catch(unlinkErr){if(unlinkErr?.code!=='ENOENT')throw unlinkErr}
     continue
    }
    throw e
   }
   throw e
  }
 }
 throw Object.assign(new Error('EEXIST'),{code:'EEXIST'})
}

export const separateContinuity=true
export async function startInstalled({mode,location,port,pin,rehearsal=false},provide){
 if(process.versions.node.split('.')[0]!=='24'||!['init','open'].includes(mode)||typeof location!=='string'||!location||
    typeof port!=='string'||!/^[1-9]\d{3,4}$/.test(port)||+port<1024||+port>65535||typeof pin!=='string')throw Error('USAGE')
 verify(root,pin)
 const directory=resolve(location)
 if(directory===root||directory.startsWith(root+sep)||root.startsWith(directory+sep))throw Error('DATA_PATH')
 if(mode==='init'){
  if(realpathSync.native(resolve(directory,'..'))!==resolve(directory,'..'))throw Error('ALIAS')
  mkdirSync(directory,{mode:0o700})
 }
 if(realpathSync.native(directory)!==directory)throw Error('ALIAS')
 const {registerRoutes,withCutover,serveWeb}=await import('../../../apps/tally-host/src/routes/index.ts')
 const {CUTOVER,initialize,writer,readState}=await import('../../../apps/tally-host/src/cutover/index.ts')
 const {createNew,openKnown}=await import('../../../apps/tally-host/src/storage/index.ts')
 // A restored data directory must not restore its own last-known-good revision.
 const evidenceDirectory=directory+'.continuity'
 if(mode==='init')mkdirSync(evidenceDirectory,{mode:0o700})
 if(realpathSync.native(evidenceDirectory)!==evidenceDirectory)throw Error('ALIAS')
 const lock=join(directory,'writer.lock')
 const fd=acquireWriterLock(lock)
 let store,closed=false
 function finish(){
  if(closed)return
  closed=true
  try{store?.close()}finally{closeSync(fd);unlinkSync(lock)}
 }
 try{
  const migrations=withCutover(CUTOVER)
  // A stale installed build must not upgrade a database before the active pin is checked.
  if(mode==='open'){
   const upgrade=migrations.find(m=>m.id==='verifier-runs/1')
   const guarded={...upgrade,apply(tx){
    const last=tx.get('SELECT body FROM generation_history ORDER BY seq DESC LIMIT 1',[])
    const state=last&&JSON.parse(last.body)
    if(state?.mode!=='ACTIVE'||state.build!==pin)throw Error('FENCED')
    upgrade.apply(tx)
   }}
   migrations[migrations.indexOf(upgrade)]=guarded
  }
  const result=(mode==='init'?createNew:openKnown)({directory,evidenceDirectory,namespace:'tally',migrations})
  if(result.kind!=='opened')throw Error(result.reason==='UNREGISTERED_MIGRATION'?'FENCED':result.reason)
  store=result.store
  const generation=mode==='init'?initialize(store,pin):readState(store)
  if(generation.mode!=='ACTIVE'||generation.build!==pin)throw Error('FENCED')
  const origin='http://127.0.0.1:'+port
  const info={origin,pin,generation:generation.generation}
  const ports=services(provide,{...info})
  const writable=writer(store,generation)
  const recovery={}
  if(ports.verifyEngineering&&ports.confirmVerifierNoEffect&&!ports.workflows){
   const {reconcileVerifierNoEffect}=await import('../../../apps/tally-host/src/dispatch/verifier-runs.ts')
   recovery.reconcileVerifierNoEffect=input=>reconcileVerifierNoEffect(writable,input,ports.confirmVerifierNoEffect)
  }
  const host=registerRoutes(writable,{...ports,origin,installedGeneration:generation.generation,
   ...(provide===undefined&&rehearsal===true?{simulateProject:true}:
     provide===undefined||ports.verifyEngineering?{projectMode:true}:{})})
  const server=serveWeb(host,join(root,'web'))
  server.listen(Number(port),'127.0.0.1')
  await once(server,'listening')
  let closing
  const stop=()=>closing??=(async()=>{
   let failure
   try{await host.simulation?.stop()}catch(e){failure=e}
   try{await new Promise((resolve,reject)=>server.close(err=>{
    try{finish()}catch(e){reject(e);return}
    if(err)reject(err)
    else resolve()
   }))}catch(e){failure??=e}
   if(failure)throw failure
  })()
  return Object.freeze({...info,...recovery,stop,directLlm:host.directLlm,simulation:host.simulation})
 }catch(e){finish();throw e}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.length!==6)throw Error('USAGE')
 const [mode,location,port,pin]=process.argv.slice(2)
 const {stop,...ready}=await startInstalled({mode,location,port,pin})
 const close=()=>{stop().catch(e=>{console.error(e.code);process.exitCode=1})}
 process.once('SIGINT',close)
 process.once('SIGTERM',close)
 if(!process.stdin.isTTY){process.stdin.on('end',close);process.stdin.resume()}
 console.log(JSON.stringify(ready))
}
