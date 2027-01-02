import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {cpSync,existsSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {sha256} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import {makeRun,recipe as d01Recipe,fit as d01Fit,dev as d01Dev} from '../D01/fixture.mjs'
import {ORIGIN,PASSWORD,browser,login,createProject,tempDir,r11Client} from './helpers.mjs'
import {terminateWorkers} from './transport-helpers.mjs'
import {isolatedEnv} from '../../../support/isolated-env.mjs'

const repoRoot=join(import.meta.dirname,'../../../../../')
const sdkPresent=existsSync(join(repoRoot,'apps/tally-host/node_modules/@kaicreator/domain-harness'))
const webDepsPresent=sdkPresent&&existsSync(join(repoRoot,'apps/tally-web/node_modules'))
const cleanup=dir=>{try{rmSync(dir,{recursive:true,force:true,maxRetries:50,retryDelay:100})}catch{}}

test('G01-16 production createNew/openKnown/withCutover/registerRoutes migration, old-program refusal and rollback',async t=>{
 if(!sdkPresent){
  // Source-only CI checkout has no Host SDK node_modules; production paths are executed where the
  // pinned SDK is installed. Keep the public migration registration assertions available here.
  const source=readFileSync(join(repoRoot,'apps/tally-host/src/routes/index.ts'),'utf8')
  assert.match(source,/\.\.\.r11WorkerMigrations,\.\.\.R11_MIGRATIONS/)
  const {R11_MIGRATIONS}=await import('../../../../../apps/tally-host/src/routes/r11/index.ts')
  assert.deepEqual(R11_MIGRATIONS.map(m=>m.id),['r11-g01/1','r11-g01/2','r11-g01/3'])
  return
 }
 const storage=await import('../../../../../apps/tally-host/src/storage/index.ts')
 const routes=await import('../../../../../apps/tally-host/src/routes/index.ts')
 const cutover=await import('../../../../../apps/tally-host/src/cutover/index.ts')
 const state=await import('../../../../../apps/tally-host/src/domains/state.ts')
 const catalog=await import('../../../../../apps/tally-host/src/domains/catalog.ts')
 const root=tempDir()
 t.after(()=>cleanup(root))
 const dbDir=join(root,'db'),evDir=join(root,'db.continuity'),rbDb=join(root,'rb-db'),rbEv=join(root,'rb-db.continuity')
 const full=routes.withCutover(cutover.CUTOVER)
 const oldMigrations=full.filter(m=>!m.id.startsWith('r11-'))
 const created=storage.createNew({directory:dbDir,evidenceDirectory:evDir,namespace:'tally',migrations:oldMigrations})
 assert.equal(created.kind,'opened')
 let store=created.store
 t.after(()=>{try{store.close()}catch{}})
 const oldHost=routes.registerRoutes(store,{origin:ORIGIN,projectMode:true,directEnv:{},r11:{devices:['cpu-0'],dataRoot:join(root,'old-r11')}})
 const client=await login(oldHost)
 const scope=await createProject(client,'Legacy')
 const oldPlan=catalog.resolve(catalog.previousRegistry,'model.finetune',[],'9'.repeat(64))
 const wrote=store.transact(store.snapshot().revision,tx=>{
  tx.run('INSERT INTO domain_plans(project,version,revision,actor,plan) VALUES(?,?,?,?,?)',
   [scope.projectId,scope.versionId,1,'legacy',JSON.stringify(oldPlan)])
  tx.run('INSERT INTO engineering_profiles(project,version,revision,domains,links) VALUES(?,?,?,?,?)',
   [scope.projectId,scope.versionId,1,'["engineering","model"]','[]'])
  return true
 })
 assert.equal(wrote.kind,'applied')
 store.close()
 cpSync(dbDir,rbDb,{recursive:true})
 cpSync(evDir,rbEv,{recursive:true})
 // Upgrading through the public registration entry adds r11 migrations and preserves the old lock.
 const upgraded=storage.openKnown({directory:dbDir,evidenceDirectory:evDir,namespace:'tally',migrations:full})
 assert.equal(upgraded.kind,'opened',JSON.stringify(upgraded))
 store=upgraded.store
 const schema=store.snapshot().schema
 for(const id of ['r11-worker/1','r11-worker/2','r11-g01/1','r11-g01/2','r11-g01/3'])assert.ok(schema.includes(id),id)
 const oldRow=store.select('SELECT plan FROM domain_plans WHERE project=? AND version=?',[scope.projectId,scope.versionId],1)[0]
 assert.equal(oldRow.plan,JSON.stringify(oldPlan))
 assert.equal(state.valid(JSON.parse(oldRow.plan)),true)
 const newHost=routes.registerRoutes(store,{origin:ORIGIN,projectMode:true,directEnv:{},
  r11:{devices:['cpu-0'],dataRoot:join(root,'r11')}})
 assert.ok(newHost.routes.some(route=>route.method==='GET'&&route.path==='/api/v1/engineering/r11'))
 assert.ok(newHost.routes.some(route=>route.method==='POST'&&route.path==='/api/v1/engineering/r11'))
 client.setHost(newHost)
 const engineering=await client.send('GET','/api/v1/engineering',undefined,{query:{projectId:scope.projectId,versionId:scope.versionId}})
 assert.equal(engineering.status,200,JSON.stringify(engineering.body))
 assert.equal(engineering.body.extension.plan.digest,oldPlan.planDigest)
 assert.equal(engineering.body.extension.stale,false)
 const r11=await client.send('GET','/api/v1/engineering/r11',undefined,{query:{projectId:scope.projectId,versionId:scope.versionId}})
 assert.equal(r11.status,200,JSON.stringify(r11.body))
 assert.equal(r11.body.revision,0)
 store.close()
 // Old program must refuse the migrated database layout.
 const refused=storage.openKnown({directory:dbDir,evidenceDirectory:evDir,namespace:'tally',migrations:oldMigrations})
 assert.notEqual(refused.kind,'opened')
 assert.equal(refused.reason,'UNREGISTERED_MIGRATION')
 // Paired pre-migration copy still opens with the old migration set and old lock.
 const rolled=storage.openKnown({directory:rbDb,evidenceDirectory:rbEv,namespace:'tally',migrations:oldMigrations})
 assert.equal(rolled.kind,'opened',JSON.stringify(rolled))
 const oldStore=rolled.store
 const oldTables=oldStore.select("SELECT name FROM sqlite_master WHERE type='table'",[],200).map(row=>row.name)
 assert.equal(oldTables.includes('r11_plans'),false)
 assert.equal(oldTables.includes('r11_attempts'),false)
 const rollbackRow=oldStore.select('SELECT plan FROM domain_plans WHERE project=? AND version=?',[scope.projectId,scope.versionId],1)[0]
 assert.equal(rollbackRow.plan,JSON.stringify(oldPlan))
 assert.equal(state.valid(JSON.parse(rollbackRow.plan)),true)
 oldStore.close()
 // Additive r11-g01/1 -> r11-g01/2 upgrade keeps existing G01 rows.
 const root2=tempDir()
 t.after(()=>cleanup(root2))
 const db2=join(root2,'db'),ev2=join(root2,'ev')
 const no2=full.filter(m=>m.id!=='r11-g01/2')
 const v1=storage.createNew({directory:db2,evidenceDirectory:ev2,namespace:'tally',migrations:no2})
 assert.equal(v1.kind,'opened')
 const s1=v1.store
 const seed=s1.transact(s1.snapshot().revision,tx=>{
  tx.run('INSERT INTO r11_plans(id,project,version,kind,digest,run_lock,device,state,task_id,effect,attempt,checkpoint,body,created_at,created_by) '
   +'VALUES(?,?,?,?,?,?,?,?,?,NULL,NULL,NULL,?,?,?)',
   ['legacy-plan','p1','v1','cpu-fixture','a'.repeat(64),'b'.repeat(64),'cpu-0','planned','t',JSON.stringify({kind:'cpu-fixture',runLock:'b'.repeat(64),taskId:'t',steps:1}),1,'u'])
  tx.run('INSERT INTO r11_attempt_plans(effect,plan_id) VALUES(?,?)',['c'.repeat(64),'legacy-plan'])
  return true
 })
 assert.equal(seed.kind,'applied')
 s1.close()
 const v2=storage.openKnown({directory:db2,evidenceDirectory:ev2,namespace:'tally',migrations:full})
 assert.equal(v2.kind,'opened',JSON.stringify(v2))
 const s2=v2.store
 assert.ok(s2.snapshot().schema.includes('r11-g01/2'))
 assert.ok(s2.select("SELECT name FROM sqlite_master WHERE type='table' AND name='r11_attempts'",[],1).length===1)
 assert.equal(s2.select('SELECT id FROM r11_plans WHERE id=?',['legacy-plan'],1)[0].id,'legacy-plan')
 assert.equal(s2.select('SELECT plan_id FROM r11_attempt_plans WHERE effect=?',['c'.repeat(64)],1)[0].plan_id,'legacy-plan')
 s2.close()
})

async function freePort(){
 const server=createServer();server.listen(0,'127.0.0.1');await once(server,'listening')
 const port=String(server.address().port);await new Promise(resolve=>server.close(resolve));return port
}
async function installedHost(t,pkg,data,pin,rootDir){
 const env=isolatedEnv(rootDir)
 mkdirSync(env.APPDATA,{recursive:true});mkdirSync(env.LOCALAPPDATA,{recursive:true})
 const port=await freePort()
 const child=spawn(process.execPath,[join(pkg,'scripts/v220/package/start.mjs'),'init',data,port,pin],{
  cwd:rootDir,env,stdio:['pipe','pipe','pipe']})
 t.after(()=>{try{child.kill('SIGKILL')}catch{}})
 let stderr='';child.stderr.on('data',chunk=>{stderr+=chunk})
 const linesOut=createInterface({input:child.stdout})
 const readyLine=await Promise.race([linesOut[Symbol.asyncIterator]().next(),
  new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('START_TIMEOUT '+stderr.slice(-600))),30000);timer.unref?.()})])
 assert.ok(readyLine.value,stderr)
 const ready=JSON.parse(readyLine.value)
 const origin=ready.origin
 const request=async(method,path,body,headers={})=>{
  const response=await fetch(origin+path,{method,headers:{origin,'content-type':'application/json',connection:'close',...headers},
   body:body===undefined?undefined:JSON.stringify(body)})
  let json=null
  try{json=await response.json()}catch{}
  return {status:response.status,json,headers:response.headers}
 }
 const stop=async()=>{
  const exited=once(child,'exit')
  child.stdin.end()
  const [code]=await Promise.race([exited,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('STOP_TIMEOUT')),15000);timer.unref?.()})])
  try{linesOut.close()}catch{}
  try{child.stdout.destroy()}catch{}
  try{child.stderr.destroy()}catch{}
  assert.equal(code,0)
 }
 return {child,ready,origin,request,stop,stderr:()=>stderr}
}
async function installedSession(request){
 const session=await request('POST','/api/v1/session',{name:'owner',password:PASSWORD,firstRun:true})
 assert.equal(session.status,200,JSON.stringify(session.json))
 const cookie=session.headers.get('set-cookie').split(';')[0]
 const headers={cookie,'x-csrf-token':session.json.session.csrfToken}
 return headers
}
async function installedProject(request,headers,name='Installed'){
 const project=await request('POST','/api/v1/projects',{schemaVersion:1,commandId:'c-'+name,action:'createProject',
  scope:{kind:'GLOBAL'},expectedRevision:0,payload:{name}},headers)
 assert.equal(project.status,202,JSON.stringify(project.json))
 const projectId=project.json.evidenceRefs[0]
 const version=await request('POST','/api/v1/projects/'+projectId+'/versions',{schemaVersion:1,commandId:'v-'+name,
  action:'createVersion',scope:{kind:'PROJECT',projectId,versionId:null},expectedRevision:0,
  payload:{canonicalVersion:'v1'}},headers)
 assert.equal(version.status,202,JSON.stringify(version.json))
 return {projectId,versionId:version.json.evidenceRefs[0]}
}
function installedCounts(data){
 const db=new DatabaseSync(join(data,'tally.sqlite'),{readOnly:true})
 try{
  return {
   attempts:Number(db.prepare('SELECT count(*) AS n FROM domain_attempts').get().n),
   workers:Number(db.prepare('SELECT count(*) AS n FROM r11_workers').get().n),
   leases:Number(db.prepare('SELECT count(*) AS n FROM r11_worker_leases').get().n),
  }
 }finally{db.close()}
}

test('G01-17 real installed package rejects missing worker-entry.ts and train-worker-entry.ts before any ledger rows',async t=>{
 if(!webDepsPresent){
  const stageSource=readFileSync(join(repoRoot,'scripts/v220/package/stage.mjs'),'utf8')
  assert.match(stageSource,/R11_RUNTIME_MISSING/)
  assert.match(stageSource,/train-worker-entry\.ts/)
  const routeSource=readFileSync(join(repoRoot,'apps/tally-host/src/routes/r11/index.ts'),'utf8')
  const trainSource=readFileSync(join(repoRoot,'apps/tally-host/src/routes/r11/train-worker.ts'),'utf8')
  assert.match(routeSource,/existsSync\(cfg\.workerEntry\)/)
  assert.match(routeSource,/assertRuntimeEntries\(cfg\)/)
  assert.match(trainSource,/train-worker-entry\.ts/)
  return
 }
 const root=tempDir()
 const base=join(root,'case'), pkg=join(base,'pkg')
 mkdirSync(base,{recursive:true})
 t.after(()=>{try{cleanup(root)}catch{}})
 const staged=spawnSync(process.execPath,[join(repoRoot,'scripts/v220/package/stage.mjs'),pkg],{
  cwd:repoRoot,encoding:'utf8',timeout:120000,env:process.env})
 assert.equal(staged.status,0,staged.stderr?.slice(-1200))
 const lines=staged.stdout.trim().split('\n')
 const meta=JSON.parse(lines[lines.length-1])
 assert.match(meta.pin,/^[a-f0-9]{64}$/)
 assert.ok(meta.files>0)
 const integrityBefore=JSON.parse(readFileSync(join(pkg,'integrity.json'),'utf8'))
 const workerRel='apps/tally-host/src/specialization/r11/worker/worker-entry.ts'
 const trainWorkerRel='apps/tally-host/src/routes/r11/train-worker-entry.ts'
 assert.ok(integrityBefore.files.some(([path])=>path===workerRel))
 assert.ok(integrityBefore.files.some(([path])=>path===trainWorkerRel))
 const integrity=await import('../../../../../scripts/v220/package/integrity.mjs')
 const rewritePin=()=>{
  const data=integrity.inventory(pkg)
  const nextPin=integrity.hash(data)
  writeFileSync(join(pkg,'integrity.json'),data)
  return nextPin
 }
 // Scenario 1: installed package manifest rewritten without train-worker-entry.ts.
 rmSync(join(pkg,trainWorkerRel))
 const trainPin=rewritePin()
 // Real start refuses the package whose manifest no longer matches the original pin.
 const refused=spawnSync(process.execPath,[join(pkg,'scripts/v220/package/start.mjs'),'init',join(base,'data-refused'),'19173',meta.pin],{
  cwd:base,encoding:'utf8',timeout:30000})
 assert.notEqual(refused.status,0)
 assert.match(refused.stderr||'',/UNVERIFIED_PACKAGE/)
 const fixedData=join(base,'data-train')
 const fixedHost=await installedHost(t,pkg,fixedData,trainPin,base)
 try{
  assert.equal(fixedHost.ready.pin,trainPin)
  const headers=await installedSession(fixedHost.request)
  const scope=await installedProject(fixedHost.request,headers)
  const run=makeRun({key:{...scope,phase:'implementation',taskId:'r11-fixture'},
   sourceLock:'ef'.repeat(32),planDigest:'aa'.repeat(32),graphRevision:1})
  const plan=await fixedHost.request('POST','/api/v1/engineering/r11',{...scope,action:'plan',revision:0,kind:'fixed-train',
   runSpec:run,recipe:d01Recipe,fit:d01Fit,dev:d01Dev,retention:[],device:'cpu-0'},headers)
  assert.equal(plan.status,200,JSON.stringify(plan.json))
  const preflight=await fixedHost.request('POST','/api/v1/engineering/r11',{...scope,action:'preflight',
   revision:plan.json.revision,planId:plan.json.planId},headers)
  assert.equal(preflight.status,503,JSON.stringify(preflight.json))
  const train=await fixedHost.request('POST','/api/v1/engineering/r11',{...scope,action:'train',
   revision:plan.json.revision,planId:plan.json.planId,confirm:true},headers)
  assert.equal(train.status,503,JSON.stringify(train.json))
  const submit=await fixedHost.request('POST','/api/v1/engineering/r11',{...scope,action:'submit',
   revision:plan.json.revision,planId:plan.json.planId,confirm:true},headers)
  assert.equal(submit.status,503,JSON.stringify(submit.json))
  assert.equal(existsSync(join(pkg,trainWorkerRel)),false)
  assert.equal(existsSync(join(fixedData,'r11','workers')),false,'refusal must not create worker directories')
 }finally{ await fixedHost.stop().catch(()=>{}) }
 assert.deepEqual(installedCounts(fixedData),{attempts:0,workers:0,leases:0},'train-worker-entry')
 // Scenario 2: consistent manifest without worker-entry.ts (restore train-worker-entry, delete worker-entry).
 writeFileSync(join(pkg,trainWorkerRel),readFileSync(join(repoRoot,trainWorkerRel)))
 rmSync(join(pkg,workerRel))
 const workerPin=rewritePin()
 const workerData=join(base,'data-worker')
 const workerHost=await installedHost(t,pkg,workerData,workerPin,base)
 try{
  assert.equal(workerHost.ready.pin,workerPin)
  const headers=await installedSession(workerHost.request)
  const scope=await installedProject(workerHost.request,headers)
  const plan=await workerHost.request('POST','/api/v1/engineering/r11',{...scope,action:'plan',revision:0,kind:'cpu-fixture',
   runLock:'ab'.repeat(32),steps:1,taskId:'cpu-fixture',device:'cpu-0'},headers)
  assert.equal(plan.status,200,JSON.stringify(plan.json))
  const preflight=await workerHost.request('POST','/api/v1/engineering/r11',{...scope,action:'preflight',
   revision:plan.json.revision,planId:plan.json.planId},headers)
  assert.equal(preflight.status,503,JSON.stringify(preflight.json))
  const submit=await workerHost.request('POST','/api/v1/engineering/r11',{...scope,action:'submit',
   revision:plan.json.revision,planId:plan.json.planId,confirm:true},headers)
  assert.equal(submit.status,503,JSON.stringify(submit.json))
  assert.equal(existsSync(join(pkg,workerRel)),false)
  assert.equal(existsSync(join(workerData,'r11','workers')),false,'refusal must not create worker directories')
 }finally{ await workerHost.stop().catch(()=>{}) }
 assert.deepEqual(installedCounts(workerData),{attempts:0,workers:0,leases:0},'worker-entry')
})

test('G01-35 production SDK Store end-to-end submit/observe/deliver/restart and atomic chat TaskPort receipt',async t=>{
 if(!sdkPresent){
  const source=readFileSync(join(repoRoot,'apps/tally-host/src/routes/r11/index.ts'),'utf8')
  assert.match(source,/chatSaveTx/)
  return
 }
 const root=tempDir()
 const dataRoot=join(root,'r11')
 let store
 t.after(()=>{
  try{store?.close()}catch{}
  terminateWorkers(dataRoot)
  try{rmSync(root,{recursive:true,force:true,maxRetries:10,retryDelay:80})}catch{}
 })
 const storage=await import('../../../../../apps/tally-host/src/storage/index.ts')
 const routes=await import('../../../../../apps/tally-host/src/routes/index.ts')
 const migrations=routes.registerMigrations()
 const created=storage.createNew({directory:join(root,'db'),evidenceDirectory:join(root,'ev'),namespace:'tally',migrations})
 assert.equal(created.kind,'opened')
 store=created.store
 const makeHost=()=>routes.registerRoutes(store,{origin:ORIGIN,projectMode:true,directEnv:{},
  r11:{dataRoot,devices:['cpu-0']}})
 let host=makeHost()
 const client=await login(host)
 const scope=await createProject(client,'Prod')
 let r11=r11Client(host,client)
 const read=(await r11.get(scope)).body
 const plan=(await r11.post(scope,{action:'plan',revision:read.revision,kind:'cpu-fixture',
  runLock:'ab'.repeat(32),steps:1,taskId:'cpu-fixture',device:'cpu-0'})).body
 const pre=(await r11.post(scope,{action:'preflight',revision:plan.revision,planId:plan.planId})).body
 assert.equal(pre.ready,true)
 const sub=(await r11.post(scope,{action:'submit',revision:plan.revision,planId:plan.planId,confirm:true})).body
 let done=null
 for(let i=0;i<300&&!done;i++){
  const reply=await r11.post(scope,{action:'observe',revision:sub.revision,planId:plan.planId})
  assert.equal(reply.status,200,JSON.stringify(reply.body))
  if(reply.body.state==='complete')done=reply.body
  else await new Promise(resolve=>setTimeout(resolve,40))
 }
 assert.equal(done?.state,'complete')
 const delivered=(await r11.post(scope,{action:'deliver',revision:sub.revision,effect:sub.effect,confirm:true})).body
 assert.equal(delivered.value.actualSteps,1)
 // Real production store restart: deliveries/attempts survive and remain idempotent.
 store.close()
 const reopened=storage.openKnown({directory:join(root,'db'),evidenceDirectory:join(root,'ev'),namespace:'tally',migrations})
 assert.equal(reopened.kind,'opened',JSON.stringify(reopened))
 store=reopened.store
 host=makeHost();client.setHost(host);r11=r11Client(host,client)
 const view=(await r11.get(scope)).body
 assert.equal(view.revision,delivered.revision)
 assert.equal(view.deliveries.length,1)
 assert.equal(view.attempts.length,1)
 assert.equal(view.attempts[0].state,'complete')
 const again=(await r11.post(scope,{action:'deliver',revision:view.revision,effect:sub.effect,confirm:true})).body
 assert.equal(again.idempotent,true)
 assert.equal(again.deliveryId,delivered.deliveryId)
 // F01 TaskPort receipt + consumed chat state commit atomically in the production Store.
 const sent=(await r11.post(scope,{action:'chatSend',revision:view.revision,messageId:'m1',
  text:'导入 MM-Dict FIT',timeZone:'Asia/Shanghai',ttlMs:3*24*60*60*1000})).body
 assert.equal(sent.cards.length,1)
 const card=sent.cards[0]
 const candidateTaskId='task_'+sha256({projectId:scope.projectId,proposalId:card.proposalId}).slice(0,24)
 const seeded=store.transact(store.snapshot().revision,tx=>{
  tx.run('INSERT INTO r11_task_receipts(task_id,idempotency_key,user_id,project,version,body,created_at) VALUES(?,?,?,?,?,?,?)',
   [candidateTaskId,'foreign-key',client.accountId,scope.projectId,scope.versionId,'{}',Date.now()])
  return true
 })
 assert.equal(seeded.kind,'applied')
 const collision=await r11.post(scope,{action:'chatConfirm',revision:sent.revision,proposalId:card.proposalId})
 assert.equal(collision.status,409,JSON.stringify(collision.body))
 assert.equal(store.select('SELECT task_id FROM r11_task_receipts',[],10).length,1)
 const afterCollision=(await r11.get(scope)).body
 assert.equal(afterCollision.revision,sent.revision)
 assert.equal(afterCollision.chat.proposals.find(p=>p.proposalId===card.proposalId).status,'pending')
 assert.equal(afterCollision.chat.tasks.length,0)
 store.transact(store.snapshot().revision,tx=>{tx.run('DELETE FROM r11_task_receipts WHERE idempotency_key=?',['foreign-key'])})
 const confirmed=(await r11.post(scope,{action:'chatConfirm',revision:sent.revision,proposalId:card.proposalId})).body
 assert.equal(confirmed.code,'TASK_CREATED')
 assert.equal(confirmed.taskId,candidateTaskId)
 assert.equal(confirmed.autoStart,false)
 assert.equal(confirmed.dispatched,false)
 assert.equal(confirmed.trainingTriggered,false)
 const afterCommit=(await r11.get(scope)).body
 assert.equal(afterCommit.revision,sent.revision+1)
 assert.equal(afterCommit.chat.tasks.length,1)
 assert.equal(afterCommit.chat.proposals.find(p=>p.proposalId===card.proposalId).status,'consumed')
})

async function productionWorld(t,label){
 const root=tempDir('r11-prod-'+label+'-')
 const dataRoot=join(root,'r11')
 let store
 t.after(()=>{
  try{store?.close()}catch{}
  terminateWorkers(dataRoot)
  try{rmSync(root,{recursive:true,force:true,maxRetries:10,retryDelay:80})}catch{}
 })
 const storage=await import('../../../../../apps/tally-host/src/storage/index.ts')
 const routes=await import('../../../../../apps/tally-host/src/routes/index.ts')
 const created=storage.createNew({directory:join(root,'db'),evidenceDirectory:join(root,'ev'),namespace:'tally',
  migrations:routes.registerMigrations()})
 assert.equal(created.kind,'opened')
 store=created.store
 const host=routes.registerRoutes(store,{origin:ORIGIN,projectMode:true,directEnv:{},
  r11:{dataRoot,devices:['cpu-0']}})
 const client=await login(host)
 const scope=await createProject(client,'Prod-'+label)
 const r11=r11Client(host,client)
 return {root,dataRoot,store,host,client,scope,r11}
}

test('G01-36 production SDK Store concurrent same-plan submit is idempotent and never 500/duplicate',async t=>{
 if(!sdkPresent)return
 const {store,scope,r11,dataRoot}=await productionWorld(t,'same')
 const read=(await r11.get(scope)).body
 const plan=(await r11.post(scope,{action:'plan',revision:read.revision,kind:'cpu-fixture',runLock:'ab'.repeat(32),
  steps:2,checkpointAt:1,holdAfterCheckpoint:true,taskId:'p1',device:'cpu-0'})).body
 const [a,b]=await Promise.all([
  r11.post(scope,{action:'submit',revision:plan.revision,planId:plan.planId,confirm:true}),
  r11.post(scope,{action:'submit',revision:plan.revision,planId:plan.planId,confirm:true}),
 ])
 assert.notEqual(a.status,500,JSON.stringify(a.body))
 assert.notEqual(b.status,500,JSON.stringify(b.body))
 assert.deepEqual([a.status,b.status].sort((x,y)=>x-y),[200,200],JSON.stringify([a.body,b.body]))
 assert.equal(a.body.effect,b.body.effect)
 assert.equal(a.body.attempt,1)
 assert.equal(b.body.attempt,1)
 assert.ok(['running','waiting','complete'].includes(a.body.state),JSON.stringify(a.body))
 const count=sql=>store.select(sql,[],10)
 assert.equal(count('SELECT effect FROM domain_attempts').length,1)
 assert.equal(count('SELECT effect FROM r11_workers').length,1)
 assert.equal(count('SELECT device FROM r11_worker_leases').length,1)
 assert.equal(count('SELECT effect FROM r11_worker_leases')[0].effect,a.body.effect)
 assert.equal(store.select('SELECT revision FROM r11_state WHERE project=? AND version=?',[scope.projectId,scope.versionId],1)[0].revision,2)
 terminateWorkers(dataRoot)
})

test('G01-37 production SDK Store concurrent different-plan submit on one device returns 409, not 500',async t=>{
 if(!sdkPresent)return
 const {store,scope,r11,dataRoot}=await productionWorld(t,'diff')
 const read=(await r11.get(scope)).body
 const p1=(await r11.post(scope,{action:'plan',revision:read.revision,kind:'cpu-fixture',runLock:'ab'.repeat(32),
  steps:2,checkpointAt:1,holdAfterCheckpoint:true,taskId:'p1',device:'cpu-0'})).body
 const p2=(await r11.post(scope,{action:'plan',revision:p1.revision,kind:'cpu-fixture',runLock:'cd'.repeat(32),
  steps:2,checkpointAt:1,holdAfterCheckpoint:true,taskId:'p2',device:'cpu-0'})).body
 const [a,b]=await Promise.all([
  r11.post(scope,{action:'submit',revision:p2.revision,planId:p1.planId,confirm:true}),
  r11.post(scope,{action:'submit',revision:p2.revision,planId:p2.planId,confirm:true}),
 ])
 assert.notEqual(a.status,500,JSON.stringify(a.body))
 assert.notEqual(b.status,500,JSON.stringify(b.body))
 assert.deepEqual([a.status,b.status].sort((x,y)=>x-y),[200,409],JSON.stringify([a.body,b.body]))
 const conflict=a.status===409?a:b
 assert.equal(conflict.body.error?.code,'CONFLICT')
 assert.equal(store.select('SELECT effect FROM domain_attempts',[],10).length,1)
 assert.equal(store.select('SELECT effect FROM r11_workers',[],10).length,1)
 assert.equal(store.select('SELECT device FROM r11_worker_leases',[],10).length,1)
 const plans=store.select('SELECT state,effect FROM r11_plans',[],10)
 assert.equal(plans.filter(row=>row.state==='submitted').length,1)
 assert.equal(plans.filter(row=>row.state==='planned'&&row.effect===null).length,1)
 terminateWorkers(dataRoot)
})
