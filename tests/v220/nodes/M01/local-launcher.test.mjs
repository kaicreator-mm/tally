import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {randomBytes} from 'node:crypto'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const packageDir=fileURLToPath(new URL('../../../../scripts/v220/package/',import.meta.url))
const localHost=join(packageDir,'local-host.mjs')
const psScripts=['start-local.ps1','status-local.ps1','stop-local.ps1','restart-local.ps1'].map(name=>join(packageDir,name))
const pin='a'.repeat(64)
const port='45931'

const delay=ms=>new Promise(r=>setTimeout(r,ms))
function isAlive(pid){
 try{process.kill(pid,0);return true}catch{return false}
}
async function waitFor(predicate,{timeout=8000,interval=50}={}){
 const end=Date.now()+timeout
 while(Date.now()<end){
  const value=predicate()
  if(value)return value
  await delay(interval)
 }
 throw Error('TIMEOUT_WAITING')
}
async function freeLoopbackPort(){
 const server=createServer()
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 const chosen=server.address().port
 await new Promise(resolve=>server.close(resolve))
 return chosen
}

function makeFixture(root,{exitBeforeReady=false,outName='out'}={}){
 const out=join(root,outName)
 const script=join(out,'scripts','v220','package','start.mjs')
 mkdirSync(join(out,'scripts','v220','package'),{recursive:true})
 const marker=join(root,'fixture-stop.marker')
 const body=exitBeforeReady?
  "process.stderr.write('fixture refused startup\\n'); process.exit(3)\n" :
  `import {writeFileSync} from 'node:fs'
const [mode,data,port,pin]=process.argv.slice(2)
let stopping=false
function stop(){if(stopping)return;stopping=true;writeFileSync(${JSON.stringify(marker)},'stdin-end');process.exit(0)}
process.stdin.resume()
process.stdin.on('end',stop)
process.on('SIGINT',()=>{writeFileSync(${JSON.stringify(marker)},'signal');process.exit(1)})
process.on('SIGTERM',()=>{writeFileSync(${JSON.stringify(marker)},'signal');process.exit(1)})
process.stdout.write(JSON.stringify({origin:'http://127.0.0.1:'+port,pin,generation:mode==='init'?1:2})+'\\n')
setInterval(()=>{},1000)
`
 writeFileSync(script,body)
 return {out,script,marker}
}

// Harmless local child that mirrors the launcher-facing start.mjs contract:
// exact CLI shape and pin, confined data paths, exclusive writer.lock, loopback
// HTTP with the 200 app page and unauthenticated 401 session, graceful stdin stop.
function makeHttpFixture(root){
 const out=join(root,'out')
 const script=join(out,'scripts','v220','package','start.mjs')
 mkdirSync(join(out,'scripts','v220','package'),{recursive:true})
 const trace=join(root,'fixture-requests.jsonl')
 const markerFor=pid=>join(root,'fixture-stop-'+pid+'.marker')
 const body=`import {createServer} from 'node:http'
import {appendFileSync,existsSync,mkdirSync,rmSync,writeFileSync} from 'node:fs'
import {join,resolve,sep} from 'node:path'
const root=${JSON.stringify(root)}
const expectedPin=${JSON.stringify(pin)}
const trace=${JSON.stringify(trace)}
const [mode,data,port,pin]=process.argv.slice(2)
function fail(message){process.stderr.write(message+'\\n');process.exit(1)}
if(process.argv.length!==6)fail('USAGE')
if(mode!=='init'&&mode!=='open')fail('USAGE')
if(!/^[1-9]\\d{3,4}$/.test(port)||Number(port)<1024||Number(port)>65535)fail('USAGE')
if(pin!==expectedPin)fail('UNVERIFIED_PACKAGE')
const dataDir=resolve(data)
if(!dataDir.startsWith(root+sep))fail('DATA_PATH')
if(mode==='init'){
 if(existsSync(dataDir)||existsSync(dataDir+'.continuity'))fail('INIT_REQUIRES_NEW_DATA')
 mkdirSync(dataDir,{mode:0o700})
 mkdirSync(dataDir+'.continuity',{mode:0o700})
}else if(!existsSync(dataDir)||!existsSync(dataDir+'.continuity'))fail('DATA_MISSING')
const lock=join(dataDir,'writer.lock')
try{writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600})}catch{fail('LOCKED')}
let server
let stopped=false
function finish(reason,code){
 if(stopped)return
 stopped=true
 try{writeFileSync(join(root,'fixture-stop-'+process.pid+'.marker'),reason)}catch{}
 try{rmSync(lock,{force:true})}catch{}
 const done=()=>process.exit(code)
 try{
  if(server){
   if(typeof server.closeAllConnections==='function')server.closeAllConnections()
   server.close(done)
  }else done()
 }catch{done()}
 setTimeout(done,1000).unref()
}
server=createServer((req,res)=>{
 const url=req.url??''
 if(req.method==='GET'&&url==='/app/'){
  appendFileSync(trace,JSON.stringify({method:'GET',url,status:200})+'\\n')
  res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'})
  res.end('<!doctype html><title>tally-fixture</title>ok')
  return
 }
 if(req.method==='GET'&&url==='/api/v1/session'){
  appendFileSync(trace,JSON.stringify({method:'GET',url,status:401})+'\\n')
  res.writeHead(401,{'Content-Type':'application/json;charset=utf-8'})
  res.end(JSON.stringify({error:'SESSION_REQUIRED'}))
  return
 }
 res.writeHead(404);res.end()
})
server.on('error',error=>{
 process.stderr.write(String(error?.message??error)+'\\n')
 finish('error',1)
})
server.listen(Number(port),'127.0.0.1',()=>{
 process.stdout.write(JSON.stringify({origin:'http://127.0.0.1:'+port,pin,generation:mode==='init'?1:2})+'\\n')
})
process.stdin.resume()
process.stdin.on('end',()=>finish('stdin-end',0))
process.on('SIGINT',()=>finish('signal',1))
process.on('SIGTERM',()=>finish('signal',1))
process.on('uncaughtException',error=>{process.stderr.write(String(error?.stack??error)+'\\n');finish('error',1)})
`
 writeFileSync(script,body)
 return {out,script,trace,markerFor}
}

function launchArgs(out,data,instanceId,stateDir,{mode='open'}={}){
 return [localHost,'--start',join(out,'scripts','v220','package','start.mjs'),'--out',out,'--data',data,
  '--port',port,'--pin',pin,'--mode',mode,'--state-dir',stateDir,'--instance',instanceId]
}

test('supervisor publishes ownership metadata and stops only on a matching control-file request',{timeout:30000},async t=>{
 const root=realpathSync.native(mkdtempSync(join(tmpdir(),'tally-local-host-')))
 let supervisor
 t.after(()=>{
  if(supervisor&&supervisor.exitCode===null){try{supervisor.kill()}catch{}}
  rmSync(root,{recursive:true,force:true})
 })
 assert.equal(existsSync(localHost),true)
 const {out,marker}=makeFixture(root)
 const data=join(root,'data')
 const stateDir=data+'.local-host'
 const statePath=join(stateDir,'state.json')
 const controlPath=join(stateDir,'stop.request.json')
 const logPath=join(stateDir,'host.log')
 const instanceId=randomBytes(16).toString('hex')
 supervisor=spawn(process.execPath,launchArgs(out,data,instanceId,stateDir),{cwd:root,stdio:['ignore','pipe','pipe']})
 let stderr=''
 supervisor.stderr.on('data',chunk=>{stderr+=chunk})
 const state=await waitFor(()=>{
  if(supervisor.exitCode!==null)throw Error('supervisor exited early: '+stderr)
  if(!existsSync(statePath))return null
  try{
   const parsed=JSON.parse(readFileSync(statePath,'utf8'))
   return parsed.state==='ready'?parsed:null
  }catch{return null}
 })
 assert.equal(state.schemaVersion,1)
 assert.equal(state.instanceId,instanceId)
 assert.equal(state.state,'ready')
 assert.equal(state.mode,'open')
 assert.equal(state.out,out)
 assert.equal(state.data,data)
 assert.equal(state.outInput,out)
 assert.equal(state.dataInput,data)
 assert.equal(state.port,port)
 assert.equal(state.pin,pin)
 assert.equal(state.origin,'http://127.0.0.1:'+port)
 assert.equal(state.generation,2)
 assert.equal(state.supervisorPid,supervisor.pid)
 assert.ok(Number.isInteger(state.childPid)&&state.childPid>0)
 assert.notEqual(state.childPid,state.supervisorPid)
 assert.equal(isAlive(state.supervisorPid),true)
 assert.equal(isAlive(state.childPid),true)
 assert.match(readFileSync(logPath,'utf8'),/ready origin=/)
 assert.equal(state.stateDir,stateDir)
 assert.equal(state.stateDirInput,stateDir)
 assert.equal(state.stateFile,statePath)
 assert.equal(state.controlFile,controlPath)
 assert.equal(state.logFile,logPath)

 writeFileSync(controlPath,JSON.stringify({action:'stop',instanceId:'f'.repeat(32),supervisorPid:state.supervisorPid,timeoutMs:5000}))
 await delay(450)
 assert.equal(existsSync(statePath),true)
 assert.equal(supervisor.exitCode,null)
 assert.equal(isAlive(state.childPid),true)
 assert.equal(existsSync(marker),false)

 writeFileSync(controlPath,JSON.stringify({action:'stop',instanceId,supervisorPid:state.supervisorPid,timeoutMs:5000}))
 const [code,signal]=await once(supervisor,'exit')
 assert.equal(code,0,stderr)
 assert.equal(signal,null)
 assert.equal(existsSync(statePath),false)
 assert.equal(existsSync(controlPath),false)
 assert.equal(readFileSync(marker,'utf8'),'stdin-end')
 await waitFor(()=>!isAlive(state.childPid),{timeout:3000})
})

test('supervisor refuses an existing state file without touching it or spawning a child',{timeout:15000},()=>{
 const root=realpathSync.native(mkdtempSync(join(tmpdir(),'tally-local-host-dup-')))
 try{
  const {out}=makeFixture(root,{exitBeforeReady:true})
  const data=join(root,'data')
  const stateDir=data+'.local-host'
  mkdirSync(stateDir)
  const statePath=join(stateDir,'state.json')
  const sentinel=JSON.stringify({schemaVersion:1,instanceId:'1'.repeat(32),state:'ready',marker:'keep-me'},null,2)+'\n'
  writeFileSync(statePath,sentinel)
  const result=spawnSync(process.execPath,launchArgs(out,data,randomBytes(16).toString('hex'),stateDir),{cwd:root,encoding:'utf8',timeout:10000})
  assert.equal(result.status,2)
  assert.match(result.stderr,/STATE_EXISTS/)
  assert.equal(readFileSync(statePath,'utf8'),sentinel)
  assert.equal(existsSync(join(stateDir,'host.log')),false)
  assert.equal(existsSync(join(stateDir,'stop.request.json')),false)
 }finally{rmSync(root,{recursive:true,force:true})}
})

test('supervisor records a failed startup and exits without leaving a ready instance',{timeout:15000},async t=>{
 const root=realpathSync.native(mkdtempSync(join(tmpdir(),'tally-local-host-fail-')))
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 const {out}=makeFixture(root,{exitBeforeReady:true})
 const data=join(root,'data')
 const stateDir=data+'.local-host'
 const statePath=join(stateDir,'state.json')
 const instanceId=randomBytes(16).toString('hex')
 const supervisor=spawn(process.execPath,launchArgs(out,data,instanceId,stateDir),{cwd:root,stdio:['ignore','pipe','pipe']})
 const [code]=await once(supervisor,'exit')
 assert.equal(code,1)
 const state=JSON.parse(readFileSync(statePath,'utf8'))
 assert.equal(state.instanceId,instanceId)
 assert.equal(state.state,'failed')
 assert.match(state.error,/CHILD_EXITED_BEFORE_READY code=3/)
 assert.match(state.error,/fixture refused startup/)
 assert.equal(existsSync(join(stateDir,'host.log')),true)
 assert.equal(existsSync(join(stateDir,'stop.request.json')),false)
})

function findPowerShell(){
 const candidates=process.platform==='win32'?['powershell.exe','pwsh.exe','pwsh']:['pwsh','powershell']
 for(const name of candidates){
  const probe=spawnSync(name,['-NoProfile','-NonInteractive','-Command','exit 0'],{encoding:'utf8',timeout:10000})
  if(probe.status===0)return name
 }
 return null
}

test('supervisor records raw input paths beside canonical paths for aliased callers',{timeout:15000,skip:process.platform!=='win32'?'requires Windows case-insensitive paths':false},async t=>{
 const root=realpathSync.native(mkdtempSync(join(tmpdir(),'tally-local-host-raw-')))
 let supervisor
 t.after(()=>{
  if(supervisor&&supervisor.exitCode===null){try{supervisor.kill()}catch{}}
  rmSync(root,{recursive:true,force:true})
 })
 const outActual=join(root,'OutDir')
 const fixture=makeFixture(root,{outName:'OutDir'})
 assert.equal(fixture.out,outActual)
 const dataActual=join(root,'DataDir')
 mkdirSync(dataActual)
 const stateDirActual=dataActual+'.local-host'
 mkdirSync(stateDirActual)
 const statePath=join(stateDirActual,'state.json')
 const outAlias=outActual.toLowerCase()
 const dataAlias=dataActual.toLowerCase()
 const stateDirAlias=stateDirActual.toLowerCase()
 const instanceId=randomBytes(16).toString('hex')
 supervisor=spawn(process.execPath,[localHost,
  '--start',join(outAlias,'scripts','v220','package','start.mjs'),
  '--out',outAlias,'--data',dataAlias,'--port',port,'--pin',pin,'--mode','open',
  '--state-dir',stateDirAlias,'--instance',instanceId],{cwd:root,stdio:['ignore','pipe','pipe']})
 let stderr=''
 supervisor.stderr.on('data',chunk=>{stderr+=chunk})
 const state=await waitFor(()=>{
  if(supervisor.exitCode!==null)throw Error('supervisor exited early: '+stderr)
  if(!existsSync(statePath))return null
  try{
   const parsed=JSON.parse(readFileSync(statePath,'utf8'))
   return parsed.state==='ready'?parsed:null
  }catch{return null}
 })
 assert.equal(state.out,outActual)
 assert.equal(state.outInput.toLowerCase(),outAlias)
 assert.notEqual(state.out,state.outInput)
 assert.equal(state.data,dataActual)
 assert.equal(state.dataInput.toLowerCase(),dataAlias)
 assert.notEqual(state.data,state.dataInput)
 assert.equal(state.stateDir,stateDirActual)
 assert.equal(state.stateDirInput.toLowerCase(),stateDirAlias)
 assert.notEqual(state.stateDir,state.stateDirInput)
 writeFileSync(join(stateDirActual,'stop.request.json'),JSON.stringify({action:'stop',instanceId,supervisorPid:state.supervisorPid,timeoutMs:5000}))
 const [code,signal]=await once(supervisor,'exit')
 assert.equal(code,0,stderr)
 assert.equal(signal,null)
 assert.equal(existsSync(statePath),false)
 assert.equal(readFileSync(fixture.marker,'utf8'),'stdin-end')
})

test('PowerShell lifecycle scripts parse without syntax errors',t=>{
 const shell=findPowerShell()
 if(!shell){t.skip('no PowerShell executable available');return}
 const literalList=psScripts.map(path=>"'"+path.replace(/'/g,"''")+"'").join(',')
 const command=`$failed=$false; foreach($file in @(${literalList})){ $tokens=$null; $errors=$null; `+
  `[System.Management.Automation.Language.Parser]::ParseFile($file,[ref]$tokens,[ref]$errors) | Out-Null; `+
  `if($errors -and $errors.Count -gt 0){ $failed=$true; Write-Output "PARSE_ERROR $file"; `+
  `$errors | ForEach-Object { Write-Output ("  " + $_.Message) } } else { Write-Output "PARSE_OK $file" } }; `+
  `if($failed){ exit 1 }`
 const result=spawnSync(shell,['-NoProfile','-NonInteractive','-Command',command],{encoding:'utf8',timeout:30000})
 assert.equal(result.status,0,`${result.stdout}\n${result.stderr}`)
 const parsed=(result.stdout.match(/^PARSE_OK /gm)||[]).length
 assert.equal(parsed,psScripts.length,result.stdout)
})

test('PowerShell lifecycle scripts manage a harmless HTTP fixture from another cwd',{timeout:120000},async t=>{
 if(process.platform!=='win32'){t.skip('Windows PowerShell lifecycle test');return}
 const shell=findPowerShell()
 if(!shell){t.skip('no PowerShell executable available');return}
 const root=realpathSync.native(mkdtempSync(join(tmpdir(),'tally-launcher-ps-')))
 const workDir=join(root,'work')
 mkdirSync(workDir)
 const fixture=makeHttpFixture(root)
 const chosenPort=await freeLoopbackPort()
 const data=join(root,'data')
 const data2=join(root,'data2')
 const stateDir=data+'.local-host'
 const statePath=join(stateDir,'state.json')
 const controlPath=join(stateDir,'stop.request.json')
 const lockPath=join(data,'writer.lock')
 const wrongPin='e'.repeat(64)
 const tracked=new Set()
 t.after(async()=>{
  try{
   if(existsSync(statePath)){
    try{
     const state=JSON.parse(readFileSync(statePath,'utf8'))
     if(Number.isInteger(state.supervisorPid)&&state.supervisorPid>0)tracked.add(state.supervisorPid)
     if(Number.isInteger(state.childPid)&&state.childPid>0)tracked.add(state.childPid)
     if(isAlive(state.supervisorPid)){
      writeFileSync(controlPath,JSON.stringify({action:'stop',instanceId:state.instanceId,supervisorPid:state.supervisorPid,timeoutMs:3000}))
      await waitFor(()=>!isAlive(state.supervisorPid),{timeout:6000}).catch(()=>{})
     }
    }catch{}
   }
   for(const name of readdirSync(root)){
    const match=/^fixture-stop-(\d+)\.marker$/.exec(name)
    if(match)tracked.add(Number(match[1]))
   }
   for(const pid of tracked){if(isAlive(pid)){try{process.kill(pid)}catch{}}}
  }finally{
   await delay(250)
   rmSync(root,{recursive:true,force:true})
  }
 })
 const outRel='..\\out'
 const dataRel='..\\data'
 const data2Rel='..\\data2'
 const psArgs=(dataArg,portValue,pinValue=pin,extra=[])=>['-Out',outRel,'-Data',dataArg,'-Port',String(portValue),'-Pin',pinValue,...extra]
 const run=(script,args,expected)=>{
  const result=spawnSync(shell,['-NoProfile','-ExecutionPolicy','Bypass','-File',join(packageDir,script),...args],{cwd:workDir,encoding:'utf8',timeout:30000})
  assert.equal(result.status,expected,`${script} ${args.join(' ')} expected ${expected} got ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`)
  return result.stdout
 }
 const readState=()=>{
  assert.equal(existsSync(statePath),true)
  const state=JSON.parse(readFileSync(statePath,'utf8'))
  if(Number.isInteger(state.supervisorPid)&&state.supervisorPid>0)tracked.add(state.supervisorPid)
  if(Number.isInteger(state.childPid)&&state.childPid>0)tracked.add(state.childPid)
  return state
 }
 const readTrace=()=>existsSync(fixture.trace)?readFileSync(fixture.trace,'utf8').trim().split('\n').filter(Boolean).map(line=>JSON.parse(line)):[]
 const liveProof=async()=>{
  const app=await fetch(`http://127.0.0.1:${chosenPort}/app/`)
  assert.equal(app.status,200)
  await app.text()
  const session=await fetch(`http://127.0.0.1:${chosenPort}/api/v1/session`)
  assert.equal(session.status,401)
  await session.text()
 }

 assert.match(run('status-local.ps1',psArgs(dataRel,chosenPort),1),/STATUS not-running/)
 assert.equal(existsSync(statePath),false)
 assert.equal(existsSync(fixture.trace),false)

 const startOutput=run('start-local.ps1',psArgs(dataRel,chosenPort,pin,['-Init']),0)
 for(const match of startOutput.matchAll(/(?:supervisorPid|childPid)=(\d+)/g))tracked.add(Number(match[1]))
 const first=readState()
 assert.equal(first.state,'ready')
 assert.equal(first.mode,'init')
 assert.equal(first.generation,1)
 assert.equal(first.origin,`http://127.0.0.1:${chosenPort}`)
 assert.equal(first.port,String(chosenPort))
 assert.equal(first.pin,pin)
 assert.equal(first.out.toLowerCase(),fixture.out.toLowerCase())
 assert.equal(first.data.toLowerCase(),data.toLowerCase())
 assert.equal(first.outInput.toLowerCase(),fixture.out.toLowerCase())
 assert.equal(first.dataInput.toLowerCase(),data.toLowerCase())
 assert.equal(isAlive(first.supervisorPid),true)
 assert.equal(isAlive(first.childPid),true)
 assert.equal(existsSync(data),true)
 assert.equal(existsSync(data+'.continuity'),true)
 assert.equal(existsSync(lockPath),true)
 assert.equal(readFileSync(lockPath,'utf8'),String(first.childPid))

 assert.match(run('status-local.ps1',psArgs(dataRel,chosenPort),0),/STATUS running verified/)
 const statusTrace=readTrace()
 assert.ok(statusTrace.some(entry=>entry.method==='GET'&&entry.url==='/app/'&&entry.status===200))
 assert.ok(statusTrace.some(entry=>entry.method==='GET'&&entry.url==='/api/v1/session'&&entry.status===401))

 const firstRaw=readFileSync(statePath,'utf8')
 run('start-local.ps1',psArgs(dataRel,chosenPort),2)
 assert.equal(readFileSync(statePath,'utf8'),firstRaw)
 assert.equal(isAlive(first.supervisorPid),true)
 assert.equal(isAlive(first.childPid),true)
 await liveProof()

 const wrongArgs=psArgs(dataRel,chosenPort,wrongPin)
 assert.match(run('status-local.ps1',wrongArgs,2),/pin mismatch/)
 assert.match(run('stop-local.ps1',wrongArgs,2),/no signal sent/)
 assert.equal(existsSync(controlPath),false)
 assert.equal(existsSync(statePath),true)
 assert.equal(isAlive(first.supervisorPid),true)
 assert.equal(isAlive(first.childPid),true)
 assert.equal(existsSync(fixture.markerFor(first.childPid)),false)
 await liveProof()

 assert.match(run('start-local.ps1',psArgs(data2Rel,chosenPort,pin,['-Init']),2),/REFUSED_PORT_OCCUPIED/)
 assert.equal(existsSync(data2),false)
 assert.equal(existsSync(data2+'.continuity'),false)
 assert.equal(existsSync(data2+'.local-host'),false)
 assert.equal(readFileSync(statePath,'utf8'),firstRaw)
 assert.equal(isAlive(first.supervisorPid),true)
 assert.equal(isAlive(first.childPid),true)
 await liveProof()
 run('status-local.ps1',psArgs(dataRel,chosenPort),0)

 run('restart-local.ps1',psArgs(dataRel,chosenPort),0)
 await waitFor(()=>!isAlive(first.supervisorPid)&&!isAlive(first.childPid),{timeout:5000})
 assert.equal(readFileSync(fixture.markerFor(first.childPid),'utf8'),'stdin-end')
 assert.equal(existsSync(controlPath),false)
 const second=readState()
 assert.notEqual(second.instanceId,first.instanceId)
 assert.notEqual(second.supervisorPid,first.supervisorPid)
 assert.notEqual(second.childPid,first.childPid)
 assert.equal(second.state,'ready')
 assert.equal(second.mode,'open')
 assert.equal(second.generation,2)
 assert.equal(isAlive(second.supervisorPid),true)
 assert.equal(isAlive(second.childPid),true)
 assert.equal(existsSync(lockPath),true)
 assert.equal(readFileSync(lockPath,'utf8'),String(second.childPid))
 assert.equal(existsSync(data+'.continuity'),true)
 run('status-local.ps1',psArgs(dataRel,chosenPort),0)

 run('stop-local.ps1',psArgs(dataRel,chosenPort),0)
 await waitFor(()=>!isAlive(second.supervisorPid)&&!isAlive(second.childPid),{timeout:5000})
 assert.equal(existsSync(statePath),false)
 assert.equal(existsSync(controlPath),false)
 assert.equal(readFileSync(fixture.markerFor(second.childPid),'utf8'),'stdin-end')
 assert.equal(existsSync(lockPath),false)
 assert.equal(existsSync(data),true)
 assert.equal(existsSync(data+'.continuity'),true)

 assert.match(run('status-local.ps1',psArgs(dataRel,chosenPort),1),/STATUS not-running/)
 assert.match(run('stop-local.ps1',psArgs(dataRel,chosenPort),1),/STOP not-running/)
 assert.equal(existsSync(statePath),false)
 assert.equal(isAlive(second.supervisorPid),false)
 assert.equal(isAlive(second.childPid),false)

 assert.match(run('start-local.ps1',psArgs(dataRel,chosenPort,pin,['-Init']),2),/REFUSED_INIT_REQUIRES_BRAND_NEW_DATA/)
 assert.equal(existsSync(statePath),false)
 assert.equal(existsSync(data),true)
 assert.equal(existsSync(data+'.continuity'),true)
 assert.equal(existsSync(lockPath),false)

 run('restart-local.ps1',psArgs(dataRel,chosenPort),0)
 const finalState=readState()
 assert.equal(finalState.state,'ready')
 assert.equal(finalState.mode,'open')
 assert.equal(finalState.generation,2)
 assert.equal(isAlive(finalState.supervisorPid),true)
 assert.equal(isAlive(finalState.childPid),true)
 assert.equal(existsSync(lockPath),true)
 assert.equal(readFileSync(lockPath,'utf8'),String(finalState.childPid))
 run('status-local.ps1',psArgs(dataRel,chosenPort),0)

 run('stop-local.ps1',psArgs(dataRel,chosenPort),0)
 await waitFor(()=>!isAlive(finalState.supervisorPid)&&!isAlive(finalState.childPid),{timeout:5000})
 assert.equal(existsSync(statePath),false)
 assert.equal(existsSync(controlPath),false)
 assert.equal(readFileSync(fixture.markerFor(finalState.childPid),'utf8'),'stdin-end')
 assert.equal(existsSync(lockPath),false)
 assert.equal(existsSync(data),true)
 assert.equal(existsSync(data+'.continuity'),true)
})
