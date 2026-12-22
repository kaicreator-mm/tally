import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {randomBytes} from 'node:crypto'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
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

function makeFixture(root,{exitBeforeReady=false}={}){
 const out=join(root,'out')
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
