// Opt-in physical Agent checks in disposable local directories. No existing Agent process is controlled.
import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {createZcodeAgentProvider} from '../../packages/tally-provider-zcode/src/index.mjs'
import {observe} from '../../apps/tally-host/src/integrations/agent-discovery/index.ts'

const codex=process.env.TALLY_TEST_CODEX
const zcode=process.env.TALLY_TEST_ZCODE_CLI
assert(codex&&zcode,'TALLY_TEST_CODEX_AND_ZCODE_REQUIRED')
const root=await mkdtemp(join(tmpdir(),'tally-r91-agent-'))
const receipt={codex:'NOT_RUN',zcode:'NOT_RUN',cancel:'NOT_RUN',restart:'NOT_RUN',external:'NOT_RUN'}
const gitPath=process.env.GIT_BIN??'git'
function git(cwd,args){
 const result=spawnSync(gitPath,['-C',cwd,...args],{shell:false,encoding:'utf8',timeout:30000})
 assert.equal(result.status,0,result.stderr)
 return result.stdout.trim()
}
async function repository(name){
 const dir=join(root,name);await mkdir(dir)
 git(dir,['init','--quiet']);git(dir,['config','user.name','Tally R91 Test']);git(dir,['config','user.email','tally-r91@localhost'])
 await writeFile(join(dir,'README.md'),'disposable R9.1 Agent test\n')
 git(dir,['add','README.md']);git(dir,['commit','--quiet','-m','initial'])
 return dir
}
async function runCodex(dir){
 const args=['exec','--ignore-user-config','--model',process.env.TALLY_CODEX_MODEL??'gpt-5.3-codex',
  '-c','sandbox_mode="workspace-write"','-c','sandbox_workspace_write.network_access=false',
  '--cd',dir,'--ephemeral','--ignore-rules','--color','never',
  'Create exactly codex.txt containing only CODEX_R91_OK. Do not modify or create any other file. Do not use git or network tools.']
 const child=spawn(codex,args,{cwd:dir,shell:false,windowsHide:true,stdio:['ignore','pipe','pipe']})
 let stdout='',stderr=''
 child.stdout.on('data',x=>{stdout=(stdout+x).slice(-4000)});child.stderr.on('data',x=>{stderr=(stderr+x).slice(-4000)})
 const timer=setTimeout(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL')},180000)
 const exit=await new Promise(resolve=>{child.once('error',error=>resolve({code:null,error}));child.once('close',(code,signal)=>resolve({code,signal}))})
 clearTimeout(timer)
 assert.equal(exit.code,0,stderr||stdout)
 assert.equal((await readFile(join(dir,'codex.txt'),'utf8')).trim(),'CODEX_R91_OK')
 assert.equal(git(dir,['status','--porcelain']),'?? codex.txt')
 receipt.codex='PASS_REAL_SIMPLE_TASK'
}
try{
 const codexDir=await repository('codex-project')
 try{await runCodex(codexDir)}catch(error){
  receipt.codex=/model_not_found|model_not_in_accessible_catalog/.test(String(error?.message))?'BLOCKED_MODEL_NOT_ACCESSIBLE':'FAIL'
  receipt.codexDetail=receipt.codex==='FAIL'?'TASK_OR_OUTPUT_CHECK_FAILED':'CATALOG_UNAVAILABLE'
 }
 const repo=await repository('zcode-project')
 const config={cliPath:zcode,nodePath:process.execPath,gitPath,repositoryPath:repo,worktreePath:repo,
  builderTemp:join(root,'builder-temp'),timeoutMs:180000,canaryTimeoutMs:180000}
 await mkdir(config.builderTemp)
 const sourceSha=git(repo,['rev-parse','HEAD'])
 const attemptId='r91write'+Date.now()
 const request={taskId:'r91-write',attemptId,sourceSha,worktreePath:repo,timeoutMs:180000,providerId:'zcode',
  prompt:'Create exactly result.txt containing only ZCODE_R91_OK. Do not modify or create any other file.'}
 const provider=createZcodeAgentProvider({config})
 const result=await provider.execute(request)
 assert.equal(result.state,'COMPLETED',JSON.stringify({reason:result.reason,evidence:result.evidence}).slice(0,2000))
 assert.equal((await readFile(join(repo,'result.txt'),'utf8')).trim(),'ZCODE_R91_OK')
 assert.equal(git(repo,['status','--porcelain']),'?? result.txt')
 receipt.zcode='PASS_REAL_SIMPLE_TASK'
 // This is the Host-side finalization boundary: independently inspect the exact diff before committing.
 git(repo,['add','result.txt']);git(repo,['commit','--quiet','-m','R91 disposable result'])
 const candidate=git(repo,['rev-parse','HEAD']);git(repo,['update-ref','refs/tally-zcode-candidates/'+attemptId,candidate])
 const restarted=createZcodeAgentProvider({config})
 const restored=await restarted.reconcile(request)
 assert.equal(restored.state,'COMPLETED');assert.deepEqual(restored.evidence.paths,['result.txt'])
 receipt.restart='PASS_NEW_PROVIDER_RECONCILE'
 const cancelId='r91cancel'+Date.now(),cancelSource=git(repo,['rev-parse','HEAD'])
 const cancelRequest={...request,taskId:'r91-cancel',attemptId:cancelId,sourceSha:cancelSource,
  prompt:'Do not modify any files. Continue analyzing the disposable repository until cancelled.'}
 const cancelling=createZcodeAgentProvider({config})
 const controller=new AbortController()
 const running=cancelling.execute(cancelRequest,{signal:controller.signal})
 let settled=false
 try{
  const deadline=Date.now()+240000
  let observed
  while(Date.now()<deadline){
   observed=await cancelling.reconcile(cancelRequest)
   if(observed.state==='RUNNING')break
   await delay(50)
  }
  assert.equal(observed.state,'RUNNING','managed process did not start')
  const externalBefore=await observe()
  const cancellation=await cancelling.cancel(cancelRequest)
  assert.equal(cancellation.state,'CANCEL_REQUESTED')
  const cancelled=await running
  settled=true
  assert.equal(cancelled.state,'CANCELLED',JSON.stringify(cancelled).slice(0,2000))
  const externalAfter=await observe()
  const witnesses=externalBefore.filter(proc=>proc.pid!==cancelled.evidence.process?.pid)
  for(const before of witnesses){
   assert(externalAfter.some(after=>after.id===before.id),'external process disappeared during managed cancellation: '+before.id)
  }
  assert.equal(git(repo,['status','--porcelain']),'')
  receipt.cancel='PASS_MANAGED_CANCEL_AND_PROCESS_ISOLATION'
  receipt.external=witnesses.length?'PASS_EXTERNAL_UNCHANGED':'NOT_VERIFIED_NO_EXTERNAL_WITNESS'
 }finally{
  if(!settled){
   controller.abort()
   try{await cancelling.cancel(cancelRequest)}catch{}
   await running
  }
 }
 console.log(JSON.stringify(receipt))
 if(Object.values(receipt).some(value=>value==='FAIL'||String(value).startsWith('BLOCKED')))process.exitCode=1
 if(process.env.TALLY_AGENT_EVIDENCE)await writeFile(resolve(process.env.TALLY_AGENT_EVIDENCE),JSON.stringify({...receipt,candidate,attemptId},null,2)+'\n',{mode:0o600})
}finally{
 await rm(root,{recursive:true,force:true})
}
