import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {cpSync,existsSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {ORIGIN,PASSWORD,browser,login,createProject,tempDir} from './helpers.mjs'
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
  assert.deepEqual(R11_MIGRATIONS.map(m=>m.id),['r11-g01/1','r11-g01/2'])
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
 for(const id of ['r11-worker/1','r11-worker/2','r11-g01/1','r11-g01/2'])assert.ok(schema.includes(id),id)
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

test('G01-17 real installed stage/start rejects a package missing worker-entry before ledger rows',async t=>{
 if(!webDepsPresent){
  const stageSource=readFileSync(join(repoRoot,'scripts/v220/package/stage.mjs'),'utf8')
  assert.match(stageSource,/R11_RUNTIME_MISSING/)
  assert.match(stageSource,/train-worker-entry\.ts/)
  const routeSource=readFileSync(join(repoRoot,'apps/tally-host/src/routes/r11/index.ts'),'utf8')
  assert.match(routeSource,/existsSync\(cfg\.workerEntry\)/)
  return
 }
 const root=tempDir()
 t.after(()=>cleanup(root))
 const out=join(root,'out'),data=join(root,'data')
 const staged=spawnSync(process.execPath,[join(repoRoot,'scripts/v220/package/stage.mjs'),out],{
  cwd:repoRoot,encoding:'utf8',timeout:120000,env:process.env})
 assert.equal(staged.status,0,staged.stderr?.slice(-1200))
 const lines=staged.stdout.trim().split('\n')
 const meta=JSON.parse(lines[lines.length-1])
 assert.match(meta.pin,/^[a-f0-9]{64}$/)
 assert.ok(meta.files>0)
 const integrityBefore=JSON.parse(readFileSync(join(out,'integrity.json'),'utf8'))
 const workerRel='apps/tally-host/src/specialization/r11/worker/worker-entry.ts'
 const trainWorkerRel='apps/tally-host/src/routes/r11/train-worker-entry.ts'
 assert.ok(integrityBefore.files.some(([path])=>path===workerRel))
 assert.ok(integrityBefore.files.some(([path])=>path===trainWorkerRel))
 const workerPath=join(out,workerRel)
 rmSync(workerPath)
 // Real start refuses the package whose manifest no longer matches.
 const refused=spawnSync(process.execPath,[join(out,'scripts/v220/package/start.mjs'),'init',data,'19173',meta.pin],{
  cwd:root,encoding:'utf8',timeout:30000})
 assert.notEqual(refused.status,0)
 assert.match(refused.stderr||'',/UNVERIFIED_PACKAGE/)
 // Rewrite a consistent manifest/pin without worker-entry, so the installed Host starts and must
 // refuse at preflight/submit before recording domain_attempts/r11_workers.
 const integrity=await import('../../../../../scripts/v220/package/integrity.mjs')
 const newData=integrity.inventory(out)
 const newPin=integrity.hash(newData)
 writeFileSync(join(out,'integrity.json'),newData)
 const server=createServer();server.listen(0,'127.0.0.1');await once(server,'listening')
 const port=String(server.address().port);await new Promise(resolve=>server.close(resolve))
 const env=isolatedEnv(root)
 mkdirSync(env.APPDATA,{recursive:true});mkdirSync(env.LOCALAPPDATA,{recursive:true})
 const child=spawn(process.execPath,[join(out,'scripts/v220/package/start.mjs'),'init',data,port,newPin],{
  cwd:root,env,stdio:['pipe','pipe','pipe']})
 t.after(()=>{try{child.kill('SIGKILL')}catch{}})
 let stderr='';child.stderr.on('data',chunk=>{stderr+=chunk})
 const linesOut=createInterface({input:child.stdout})
 const readyLine=await Promise.race([linesOut[Symbol.asyncIterator]().next(),
  new Promise((_,reject)=>setTimeout(()=>reject(Error('START_TIMEOUT '+stderr.slice(-600))),30000))])
 assert.ok(readyLine.value,stderr)
 const ready=JSON.parse(readyLine.value)
 assert.equal(ready.pin,newPin)
 const origin=ready.origin
 const request=async(method,path,body,headers={})=>{
  const response=await fetch(origin+path,{method,headers:{origin,'content-type':'application/json',...headers},
   body:body===undefined?undefined:JSON.stringify(body)})
  let json=null
  try{json=await response.json()}catch{}
  return {status:response.status,json,headers:response.headers}
 }
 const session=await request('POST','/api/v1/session',{name:'owner',password:PASSWORD,firstRun:true})
 assert.equal(session.status,200,JSON.stringify(session.json))
 const cookie=session.headers.get('set-cookie').split(';')[0]
 const headers={cookie,'x-csrf-token':session.json.session.csrfToken}
 const project=await request('POST','/api/v1/projects',{schemaVersion:1,commandId:'c1',action:'createProject',
  scope:{kind:'GLOBAL'},expectedRevision:0,payload:{name:'Installed'}},headers)
 assert.equal(project.status,202,JSON.stringify(project.json))
 const projectId=project.json.evidenceRefs[0]
 const version=await request('POST','/api/v1/projects/'+projectId+'/versions',{schemaVersion:1,commandId:'v1',
  action:'createVersion',scope:{kind:'PROJECT',projectId,versionId:null},expectedRevision:0,
  payload:{canonicalVersion:'v1'}},headers)
 assert.equal(version.status,202,JSON.stringify(version.json))
 const versionId=version.json.evidenceRefs[0]
 const scope={projectId,versionId}
 const plan=await request('POST','/api/v1/engineering/r11',{...scope,action:'plan',revision:0,kind:'cpu-fixture',
  runLock:'ab'.repeat(32),steps:1,taskId:'cpu-fixture',device:'cpu-0'},headers)
 assert.equal(plan.status,200,JSON.stringify(plan.json))
 const preflight=await request('POST','/api/v1/engineering/r11',{...scope,action:'preflight',
  revision:plan.json.revision,planId:plan.json.planId},headers)
 assert.equal(preflight.status,503,JSON.stringify(preflight.json))
 const submit=await request('POST','/api/v1/engineering/r11',{...scope,action:'submit',
  revision:plan.json.revision,planId:plan.json.planId,confirm:true},headers)
 assert.equal(submit.status,503,JSON.stringify(submit.json))
 const exited=once(child,'exit')
 child.stdin.end()
 const [code]=await Promise.race([exited,new Promise((_,reject)=>setTimeout(()=>reject(Error('STOP_TIMEOUT')),15000))])
 assert.equal(code,0)
 assert.equal(existsSync(workerPath),false)
 const db=new DatabaseSync(join(data,'tally.sqlite'),{readOnly:true})
 try{
  const attempts=db.prepare('SELECT count(*) AS n FROM domain_attempts').get()
  const workers=db.prepare('SELECT count(*) AS n FROM r11_workers').get()
  const leases=db.prepare('SELECT count(*) AS n FROM r11_worker_leases').get()
  assert.equal(Number(attempts.n),0)
  assert.equal(Number(workers.n),0)
  assert.equal(Number(leases.n),0)
 }finally{db.close()}
})
