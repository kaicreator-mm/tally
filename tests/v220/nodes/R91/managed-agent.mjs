// Opt-in installed-Host managed Agent verification. Real CLI, HTTP, SQLite and process lifecycle.
import assert from 'node:assert/strict'
import {spawn,spawnSync,execFileSync} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {freePort} from '../R81/C06/fixtures.mjs'
import {ready,KEEP} from '../B02/fixtures.mjs'
import {zcodeBuilderEnvironment} from '../../../../packages/tally-provider-zcode/src/index.mjs'

const zcode=process.env.TALLY_TEST_ZCODE_CLI
assert(zcode,'TALLY_TEST_ZCODE_CLI_REQUIRED')
const childMode=process.argv[2]==='--child'
assert(childMode?process.argv.length===7:process.argv.length===2,'Unsupported test option')
const sha=value=>createHash('sha256').update(value).digest('hex')

if(childMode){
 const [,root,dest,location,pin]=process.argv.slice(2)
 const load=path=>import(pathToFileURL(join(dest,path)).href)
 const [{startInstalled},{createExecutor},{resolveExecutor,runCli},{digest,renderInput,graphDigest,proposePhase},
  {resourceKey},{openKnown},{withCutover},{CUTOVER},{scryptHasher}]=await Promise.all([
  load('scripts/v220/package/start.mjs'),load('apps/tally-host/src/executor/index.ts'),
  load('apps/tally-host/src/agent-adapters/index.ts'),load('packages/tally-engineering-business/v220.ts'),
  load('apps/tally-host/src/claims/resources.ts'),load('apps/tally-host/src/storage/index.ts'),
  load('apps/tally-host/src/routes/index.ts'),load('apps/tally-host/src/cutover/index.ts'),load('apps/tally-host/src/session/index.ts')])
 const migrations=withCutover(CUTOVER),open=()=>openKnown({directory:location,evidenceDirectory:location+'.continuity',namespace:'tally',migrations})
 const cliPath=realpathSync.native(zcode),help=spawnSync(process.execPath,[cliPath,'--help'],{encoding:'utf8',shell:false})
 assert.equal(help.status,0)
 const version=spawnSync(process.execPath,[cliPath,'version'],{encoding:'utf8',shell:false})
 assert.equal(version.status,0)
 const approval={adapter:'zcode',version:version.stdout.trim().split(/\r?\n/)[0],binary:sha(readFileSync(cliPath)),help:sha(help.stdout),
  stdin:true,argv:['-p','-','--mode','yolo','--json','--no-color']}
 const commands=new Map(),runs=new Map(),receipt={cliDiscovery:'PASS',providerDirect:'REFERENCE_ONLY',hostDispatch:'NOT_RUN',write:'NOT_RUN',
  pause:'REFERENCE_ONLY_E01',cancel:'NOT_RUN',restart:'NOT_RUN',external:'NOT_RUN',attempts:'NOT_RUN',starts:0}
 const powershell='C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe'
 function processes(){
  const result=spawnSync(powershell,['-NoProfile','-NonInteractive','-Command',
   'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CreationDate | ConvertTo-Json -Compress'],
   {encoding:'utf8',shell:false,windowsHide:true,timeout:15000,maxBuffer:8*1024*1024})
  assert.equal(result.status,0,result.stderr)
  const rows=JSON.parse(result.stdout||'[]')
  return Array.isArray(rows)?rows:[rows]
 }
 function members(record){
  const all=processes(),byParent=new Map()
  for(const row of all){
   const parent=Number(row.ParentProcessId)
   if(!byParent.has(parent))byParent.set(parent,[])
   byParent.get(parent).push(row)
  }
  const out=[],queue=[record.child.pid],seen=new Set()
  while(queue.length){
   const pid=queue.shift()
   if(seen.has(pid))continue
   seen.add(pid)
   const row=all.find(x=>Number(x.ProcessId)===pid)
   if(row)out.push({pid,birth:String(row.CreationDate),paused:record.paused.has(pid)})
   for(const child of byParent.get(pid)??[])queue.push(Number(child.ProcessId))
  }
  return out
 }
 const broker={
  start(scope){
   const command=commands.get(scope.commandPin)
   assert(command,'UNAPPROVED_COMMAND')
   assert.deepEqual(command.argv,approval.argv)
   const env=zcodeBuilderEnvironment({cliPath,nodePath:process.execPath,builderTemp:join(root,'broker-temp')})
   const child=spawn(process.execPath,[cliPath,'-p',command.stdin,'--cwd',scope.workspace,'--mode','yolo','--json','--no-color'],
    {cwd:scope.workspace,env,shell:false,windowsHide:true,stdio:['ignore','pipe','pipe']})
   const record={scope,child,paused:new Set(),stdout:'',stderr:'',exit:null}
   child.stdout.on('data',x=>{record.stdout=(record.stdout+x).slice(-65536)})
   child.stderr.on('data',x=>{record.stderr=(record.stderr+x).slice(-65536)})
   child.once('close',(code,signal)=>{record.exit={code:Number.isSafeInteger(code)?code:1,signal}})
   runs.set(scope.operationId,record);receipt.starts++
  },
  observe(scope){
   const record=runs.get(scope.operationId)
   assert(record,'UNKNOWN_SCOPE')
   const list=members(record),root=list.find(x=>x.pid===record.child.pid)??null
   const exit=record.exit&&!list.length?{code:record.exit.code,logRef:sha(record.stdout+'\n'+record.stderr)}:null
   return {scope:scope.operationId,identity:scope.identity.builder,complete:true,confined:true,members:list,root,exit}
  },
  signal(scope,action,tree){
   const record=runs.get(scope.operationId)
   assert(record&&action==='cancel','UNSUPPORTED_CONTROL')
   const current=members(record)
   assert(tree.root&&current.some(x=>x.pid===tree.root.pid&&x.birth===tree.root.birth),'TREE_DRIFT')
   const kill=spawnSync(process.env.SystemRoot+'/System32/taskkill.exe',['/PID',String(tree.root.pid),'/T','/F'],
    {shell:false,windowsHide:true,encoding:'utf8',timeout:15000})
   assert.equal(kill.status,0,kill.stderr||kill.stdout)
  }
 }
 mkdirSync(join(root,'broker-temp'))
 let app,executorStore,projectId,versionId,owner
 const states=new Map(),permits=new Map()
 const stateKey=(version,phase)=>version+'/'+phase
 const password=randomUUID(),reviewPassword=randomUUID()
 function permitFor(state,id){
  if(permits.has(id))return permits.get(id)
  const node=state.graph.nodes[0],target={kind:'TASK',key:node.key},attempt=digest({id,target}),operation=digest({attempt,kind:'runTask'})
  const packet={baseline:state.baseline,node,required:['check'],criteria:[{forbidden:'write on read'}],excluded:['network'],factsDigest:'f'.repeat(64),diagnostic:null}
  const proposal={node,packet,digest:digest(packet)},wire=renderInput(proposal),now=Date.now()
  const profile={adapter:'zcode',profileId:'zcode-configured',model:'configured',profileRevision:1,policyRevision:1,timeoutSec:300,inputLimit:60000}
  const head={repoId:'repo',ref:'main',commit:state.baseline}
  const permit={claim:{state:'HELD',subject:owner,generation:1,heldByCaller:true,readOnly:false,claimId:'claim-'+attempt,
   requestId:id,attemptNo:1,target:node.key,acquiredAt:new Date(now-1000).toISOString(),expiresAt:new Date(now+3600000).toISOString(),
   head,resources:node.executor.writeSet.map(path=>resourceKey({...head,path}))},proposal,profile:{...profile,digest:digest(profile)},
   operationId:operation,workspace:state.workspace,authorized:true,qualified:true,platform:process.platform,
   identity:{host:'host',builder:'builder',verifier:'verifier'},policyPin:'policy',commandPin:''}
  permit.commandPin=resolveExecutor(permit,approval,approval,wire).pin
  permits.set(id,permit);permits.set(attempt,permit)
  return permit
 }
 function ports(state,id){
  const permit=permitFor(state,id),wire=renderInput(permit.proposal)
  return {read:()=>permit,probe:()=>approval,bind:command=>commands.set(command.pin,command),
   inspect(scope){
    const git=args=>spawnSync('git',['-C',scope.workspace,...args],{encoding:'utf8',shell:false})
    assert.equal(git(['add','--',...scope.writeSet]).status,0)
    const paths=git(['diff','--cached','--name-only',permit.proposal.packet.baseline])
    assert.equal(paths.status,0,paths.stderr)
    const tree=git(['write-tree']);assert.equal(tree.status,0)
    return {complete:true,baseline:permit.proposal.packet.baseline,tree:tree.stdout.trim(),paths:paths.stdout.split(/\r?\n/).filter(Boolean)}
   }}
 }
 function workflow(ctx){
  const state=states.get(stateKey(ctx.versionId,ctx.phase))
  if(!state)return null
  const criteria={...state.criteria,target:{projectId:ctx.projectId,versionId:ctx.versionId}}
  const architectureRef={kind:'report',refId:'ref-architecture',label:'verified architecture',digest:'f'.repeat(64),mediaType:'text/markdown',origin:'host'}
  const outputs=[{kind:'architecture',verified:true,ref:architectureRef}]
  const policy={revision:1,baseline:state.baseline,builder:'builder',reviewer:'reviewer',required:['snapshot'],
   factRefs:[criteria.criteria[0].proofs[0].ref],facts:{options:[KEEP]},readiness:{ready:true,verdict:{kind:'ready',readOnly:false}},
   profiles:[{mode:'agent',adapterId:'zcode',profileRevision:1,capabilities:['code','unit'],writeSet:[state.file]},
    {mode:'ci',adapterId:'ci',capabilities:['integration','startup'],writeSet:[]}]}
  const phase=()=>[{kind:'fix',goal:state.goal,phase:ctx.phase,criteria,modules:[state.file]},policy,outputs]
  const facts=()=>({...ctx,head:state.baseline,repo:'team/orders',repoId:101,rights:['read','draft','review','approve','freeze','revise','requestReview','publish'],policyRevision:1,
   upstream:[architectureRef.digest],unresolved:[],active:[],later:[],qualified:false,mutationApproved:null})
  const source=()=>({documents:[],blueprints:[],proposals:proposePhase(...phase()).actions,outputs})
  const dispatch={
   facts(id){
    const permit=permitFor(state,id),proposal=permit.proposal
    return {revision:state.graph.revision,reviewed:true,claim:permit.claim.claimId,dependencies:true,live:true,
     confirmed:proposal.digest,lock:'lock',active:false,unknown:false,proposal,wire:renderInput(proposal),candidate:'candidate',
     previous:null,graphDigest:graphDigest(state.graph)}
   },
   cli:id=>[approval,ports(state,id)],
   observe:async(run,archive)=>{
    const f=dispatch.facts(run.id),result=await runCli(run.attempt,f.wire,approval,{...ports(state,run.id),archive,registerAttempts:true},true)
    return {id:result.id,state:result.state}
   },
   cancel:()=>{throw Error('bindWorkflow supplies the bound cancel port')},index(){}
  }
  return {phase,rules:()=>({exit:'IT'}),planner:[facts,source,{start(){throw Error('unexpected planner write')}}],dispatch}
 }
 const provide=()=>{
  executorStore?.close()
  const opened=open();assert.equal(opened.kind,'opened');executorStore=opened.store
  return {cli:{zcode:cliPath},workflows:workflow}
 }
 // Each dispatch.cli call binds the executor's permit reader to that exact attempt.
 const originalPorts=ports
 ports=(state,id)=>{
  const permit=permitFor(state,id),io=originalPorts(state,id)
  io.executor=createExecutor(executorStore,broker,attempt=>{assert.equal(attempt,digest({id:permit.claim.requestId,target:{kind:'TASK',key:permit.proposal.node.key}}));return permit})
  return io
 }
 function git(cwd,args){const result=spawnSync('git',['-C',cwd,...args],{encoding:'utf8',shell:false});assert.equal(result.status,0,result.stderr);return result.stdout.trim()}
 function workspace(name){
  const dir=join(root,name);mkdirSync(dir)
  git(dir,['init','--quiet']);git(dir,['config','user.name','Tally R91 Test']);git(dir,['config','user.email','tally-r91@localhost'])
  writeFileSync(join(dir,'README.md'),'disposable managed Host test\n');git(dir,['add','README.md']);git(dir,['commit','--quiet','-m','initial'])
  return {workspace:realpathSync.native(dir),baseline:git(dir,['rev-parse','HEAD'])}
 }
 async function stop(){if(app)await app.stop();app=null;executorStore?.close();executorStore=null}
 async function start(mode){app=await startInstalled({mode,location,pin,port:await freePort()},provide);return app}
 function client(){
  const headers={origin:app.origin,'content-type':'application/json',connection:'close'}
  return {headers,async login(name,secret,firstRun=false){
   headers.origin=app.origin
   const r=await fetch(app.origin+'/api/v1/session',{method:'POST',headers,body:JSON.stringify({name,password:secret,...(firstRun?{firstRun:true}:{})})})
   const text=await r.text();assert.equal(r.status,200,text)
   headers.cookie=r.headers.get('set-cookie').split(';')[0]
   const body=JSON.parse(text);headers['x-csrf-token']=body.session.csrfToken
   return body.session
  },async post(path,body,expected=200){
   const r=await fetch(app.origin+'/api/v1/'+path,{method:'POST',headers,body:JSON.stringify(body)})
   const text=await r.text();assert.equal(r.status,expected,path+' '+text)
   return text?JSON.parse(text):{}
  },async get(path,query){
   const r=await fetch(app.origin+'/api/v1/'+path+'?'+new URLSearchParams(query),{headers})
   const text=await r.text();assert.equal(r.status,200,path+' '+text)
   return JSON.parse(text)
  }}
 }
 const external=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore',shell:false,windowsHide:true})
 try{
  await start('init')
  const ownerClient=client(),session=await ownerClient.login('owner',password,true);owner=session.accountId
  const created=await ownerClient.post('projects',{schemaVersion:1,action:'createProject',commandId:randomUUID(),expectedRevision:0,
   scope:{kind:'GLOBAL'},payload:{name:'R91 managed Host'}},202)
  projectId=created.evidenceRefs[0]
  const version=await ownerClient.post('projects/'+projectId+'/versions',{schemaVersion:1,action:'createVersion',commandId:randomUUID(),expectedRevision:0,
   scope:{kind:'PROJECT',projectId,versionId:null},payload:{canonicalVersion:'2.2.0'}},202)
  versionId=version.evidenceRefs[0]
  const firstVersionId=versionId
  const secondVersion=await ownerClient.post('projects/'+projectId+'/versions',{schemaVersion:1,action:'createVersion',commandId:randomUUID(),expectedRevision:1,
   scope:{kind:'PROJECT',projectId,versionId:null},payload:{canonicalVersion:'2.2.1'}},202)
  const secondVersionId=secondVersion.evidenceRefs[0]
  await stop()
  const seeded=open();assert.equal(seeded.kind,'opened')
  const hash=scryptHasher().hash(reviewPassword)
  const write=seeded.store.transact(seeded.store.snapshot().revision,tx=>{
   for(const id of ['reviewer','approver']){
    tx.run('INSERT INTO accounts VALUES (?,?,?,?,?,?)',[id,id,hash,'[]',0,new Date().toISOString()])
    tx.run('INSERT INTO grants VALUES (?,?,?)',[projectId,id,'write'])
   }
  });assert.equal(write.kind,'applied');seeded.store.close()
  await start('open');await ownerClient.login('owner',password)
  const inventory=await ownerClient.get('cli-status',{}),zcodeInventory=inventory.items.find(item=>item.id==='zcode')
  assert(zcodeInventory?.available&&zcodeInventory.version===approval.version)
  const reviewer=client(),approver=client();await reviewer.login('reviewer',reviewPassword);await approver.login('approver',reviewPassword)
  const criteria=await ready()
  for(const [version,goal,file] of [
   [firstVersionId,'Create exactly src/result.txt containing only HOST_R91_OK. Do not modify or create any other file.','src/result.txt'],
   [secondVersionId,'Do not modify any files. Continue analyzing the disposable repository until cancelled.','src/cancel.txt']]){
   const state={...workspace(version),versionId:version,goal,file,criteria:structuredClone(criteria)}
   states.set(stateKey(version,'implementation'),state)
   const scope={projectId,versionId:version,phase:'implementation'}
   const plan=await ownerClient.post('plan',scope);state.graph=plan.graph
   await reviewer.post('review',{...scope,action:'review',digest:plan.digest,reason:'independent review'})
   await approver.post('review',{...scope,action:'approve',digest:plan.digest,reason:'approved'})
   await approver.post('review',{...scope,action:'freeze',digest:plan.digest,reason:'freeze'})
   const thread=await ownerClient.post('threads',{kind:'TASK',key:state.graph.nodes[0].key})
   await ownerClient.post('threads/'+thread.id+'/messages',{after:0,message:{schemaVersion:1,clientMessageId:randomUUID(),event:{kind:'text',text:goal}}})
   await ownerClient.post('threads/'+thread.id+'/complete',{commandId:randomUUID(),expectedRevision:1,expectedCheckpoint:0,throughSeq:1,formPatch:{},targetRevision:state.graph.revision})
   const stage=await ownerClient.get('stage',scope),taskId=state.graph.nodes[0].key.taskId
   state.requestId=stage.status[taskId].requestId;state.taskId=taskId;state.scope=scope
   assert.equal(stage.status[taskId].state,'READY',JSON.stringify(stage.status[taskId]))
  }
  const first=states.get(stateKey(firstVersionId,'implementation')),second=states.get(stateKey(secondVersionId,'implementation'))
  const run=async state=>{
   await ownerClient.get('stage',state.scope)
   return ownerClient.post('dispatch',{projectId,versionId:state.versionId,phase:'implementation',key:state.graph.nodes[0].key,
    action:'run',revision:state.graph.revision,requestId:state.requestId})
  }
  const observe=async state=>ownerClient.post('dispatch',{projectId,versionId:state.versionId,phase:'implementation',key:state.graph.nodes[0].key,
   action:'observe',revision:state.graph.revision,requestId:state.requestId})
  const started=await run(first);assert.equal(started.state,'RUNNING');receipt.hostDispatch='PASS_REAL_HTTP_DISPATCH'
  let outcome
  for(let i=0;i<240;i++){
   outcome=await observe(first)
   if(['CHANGED','NO_CHANGE','FAILED','INVALID_TREE','TIMEOUT'].includes(outcome.state))break
   await delay(1000)
  }
  assert.equal(outcome.state,'CHANGED',JSON.stringify(outcome))
  assert.equal(readFileSync(join(first.workspace,'src/result.txt'),'utf8').trim(),'HOST_R91_OK')
  receipt.write='PASS_REAL_FILE_AND_DIFF'
  const running=await run(second);assert.equal(running.state,'RUNNING')
  const cancelled=await ownerClient.post('cancel',{projectId,versionId:second.versionId,phase:'implementation',key:second.graph.nodes[0].key,
   action:'cancel',revision:second.graph.revision,requestId:second.requestId})
  assert.equal(cancelled.state,'CANCEL_REQUESTED',JSON.stringify(cancelled))
  receipt.cancel='PASS_REAL_HOST_CANCEL_REQUEST'
  await stop()
  await start('open');await ownerClient.login('owner',password)
  let after
  for(let i=0;i<30;i++){
   const stage=await ownerClient.get('stage',second.scope)
   if(stage.status[second.taskId].state==='CANCELLED'){after=stage.status[second.taskId];break}
   after=await observe(second)
   if(after.state==='CANCELLED')break
   await delay(250)
  }
  assert.equal(after.state,'CANCELLED',JSON.stringify(after))
  receipt.cancel='PASS_REAL_HOST_CANCEL_AND_TREE_EXIT'
  assert.equal(receipt.starts,2)
  assert.equal(process.kill(external.pid,0),true)
  const finalStage=await ownerClient.get('stage',first.scope)
  assert.equal(finalStage.status[first.taskId].state,'CHANGED')
  receipt.restart='PASS_HOST_REOPEN_RECONCILE_NO_RESTART';receipt.external='PASS_EXTERNAL_PROCESS_UNAFFECTED'
  const attempts=executorStore.select('SELECT record FROM attempts',[],10).map(row=>JSON.parse(row.record))
  assert(attempts.length>=2)
  assert(attempts.every(x=>x.target?.kind==='TASK'&&x.requestId&&x.inputDigest))
  assert(executorStore.select('SELECT attempt_id FROM attempts WHERE finished=1',[],10).length>=2)
  receipt.attempts='PASS_ATTEMPT_AND_RESOURCE_LEDGER'
  console.log('R91_INSTALLED_MANAGED_AGENT_PASS',JSON.stringify(receipt))
  if(process.env.TALLY_HOST_EVIDENCE)writeFileSync(process.env.TALLY_HOST_EVIDENCE,JSON.stringify(receipt,null,2)+'\n',{mode:0o600})
 }finally{
  await stop()
  for(const record of runs.values())if(!record.exit)try{spawnSync(process.env.SystemRoot+'/System32/taskkill.exe',['/PID',String(record.child.pid),'/T','/F'],{shell:false,windowsHide:true})}catch{}
  external.kill()
 }
}else{
 const root=mkdtempSync(join(realpathSync(tmpdir()),'r91-managed-'))
 try{
  const dest=join(root,'install'),location=join(root,'db')
  const result=execFileSync(process.execPath,['scripts/v220/package/stage.mjs',dest],{encoding:'utf8'})
  const {pin}=JSON.parse(result.trim().split('\n').at(-1))
  const run=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--child',root,dest,location,pin],{stdio:'inherit',timeout:600000})
  if(run.error)throw run.error
  assert.equal(run.status,0,'installed managed Agent child failed')
 }finally{if(process.env.TALLY_R91_KEEP!=='1')rmSync(root,{recursive:true,force:true,maxRetries:50,retryDelay:100});else console.log('KEEP',root)}
}
