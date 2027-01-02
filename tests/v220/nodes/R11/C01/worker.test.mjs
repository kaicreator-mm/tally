import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {existsSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {executeOnce,cancelObserved,nextAttempt} from '../../../../../apps/tally-host/src/domains/state.ts'
import {r11WorkerLaunchMigration,r11WorkerMigration,r11WorkerMigrations,workerTimeline} from '../../../../../apps/tally-host/src/domains/r11/worker.ts'
import {confirmWorkerFailure} from '../../../../../apps/tally-host/src/domains/r11/recovery.ts'
import {createPersistentWorkerPort} from '../../../../../apps/tally-host/src/specialization/r11/worker/index.ts'
import {osBirthMs} from '../../../../../apps/tally-host/src/specialization/r11/worker/process-tree.ts'
import {createRunSpec,runEffect,sha256,sampleRunSpecInput} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import {world,open,attempt,runLock,auth,identity,until,settle,sleep,snapshot} from './helpers.mjs'

const childEntry=fileURLToPath(new URL('host-child.mjs',import.meta.url))
const options=(w,a,extra={})=>({attempt:a,runLock,root:w.root,job:{steps:1},inspectExternal:async()=>[],...extra})
const alive=pid=>{
 if(process.platform==='linux'){
  try{
   const stat=readFileSync(`/proc/${pid}/stat`,'utf8')
   const state=stat.slice(stat.lastIndexOf(')')+2,stat.lastIndexOf(')')+3)
   return state!=='Z'&&state!=='X'
  }catch{return false}
 }
 try{process.kill(pid,0);return true}catch{return false}
}
const accepted=value=>value&&typeof value==='object'&&(value.state==='running'||value.state==='waiting'||typeof value.sha256==='string')
const rows=(w,sql,params)=>w.store.select(sql,params,100)

test('C01-01 killed Host reconnects to one durable Worker and preserves timeline/exit checks',async t=>{
 const w=world(t),a=attempt(),effect=runEffect(a)
 w.store.close()
 const child=spawn(process.execPath,['--experimental-strip-types',childEntry,w.directory,w.root,JSON.stringify(a)],{stdio:['ignore','pipe','pipe']})
 let stderr='',stdout='';child.stderr.on('data',x=>{stderr+=x});child.stdout.on('data',x=>{stdout+=x})
 t.after(()=>{try{child.kill('SIGKILL')}catch{}})
 await until(()=>existsSync(join(w.root,effect,'identity.json'))&&stdout.includes('SUBMIT_DURABLE'))
 const before=identity(w.root,effect);w.pids.add(before.pid)
 child.kill('SIGKILL')
 await new Promise(resolve=>child.once('close',resolve))
 assert.equal(stderr,'')
 w.store=open(w.directory)
 const port=createPersistentWorkerPort(w.store,options(w,a))
 const receipt=await settle(w.store,a,port)
 assert.equal(receipt.value.steps,1)
 const after=identity(w.root,effect)
 assert.deepEqual({pid:after.pid,birth:after.birth},{pid:before.pid,birth:before.birth})
 assert.equal(workerTimeline(w.store,effect).filter(x=>x.type==='SUBMIT').length,1)
 assert.ok(workerTimeline(w.store,effect).some(x=>x.type==='DISCONNECTED'||x.type==='OBSERVE'))
 const tree=await port.tree(effect)
 assert.deepEqual(tree,{root:null,members:[],orphans:[]})
 snapshot(w,'c01-01-reconnect',[effect],{hostKilled:true,submitCount:workerTimeline(w.store,effect).filter(x=>x.type==='SUBMIT').length,
  before:{pid:before.pid,birth:before.birth},after:{pid:after.pid,birth:after.birth},tree})
})

test('C01-02 two projects contending for one physical device submit only once',async t=>{
 const w=world(t),a=attempt('project-a','gpu-shared'),b=attempt('project-b','gpu-shared')
 const pa=createPersistentWorkerPort(w.store,options(w,a,{job:{steps:2,holdAfterCheckpoint:true,checkpointAt:1}}))
 const pb=createPersistentWorkerPort(w.store,options(w,b,{job:{steps:2,holdAfterCheckpoint:true,checkpointAt:1}}))
 const results=await Promise.allSettled([executeOnce(w.store,a,pa,auth),executeOnce(w.store,b,pb,auth)])
 const fulfilled=results.filter(x=>x.status==='fulfilled'),rejected=results.filter(x=>x.status==='rejected')
 assert.equal(fulfilled.length,1)
 assert.equal(rejected.length,1)
 assert.equal(fulfilled[0].value.state,'running')
 const workerRows=w.store.select('SELECT effect,epoch FROM r11_workers',[],2)
 assert.equal(workerRows.length,1)
 assert.equal(fulfilled[0].value.effect,workerRows[0].effect)
 assert.equal(w.store.select('SELECT state FROM domain_attempts WHERE effect=?',[workerRows[0].effect],1)[0].state,'running')
 const winner=workerRows[0].effect===runEffect(a)?a:b
 const winnerPort=winner===a?pa:pb
 const id=identity(w.root,workerRows[0].effect);w.pids.add(id.pid)
 await cancelObserved(w.store,winner,winnerPort,auth)
 assert.equal(await confirmWorkerFailure(w.store,winner,winnerPort),true)
 assert.equal(w.store.select('SELECT effect FROM r11_workers',[],2).length,1)
 snapshot(w,'c01-02-contention',[runEffect(a),runEffect(b)],{winnerProject:winner.key.projectId,rows:1,
  identityFiles:[runEffect(a),runEffect(b)].filter(effect=>existsSync(join(w.root,effect,'identity.json'))).length})
})

test('C01-03 lost lease/expiry and external occupancy never authorize preemption',async t=>{
 const w=world(t);let now=Date.now()
 const a=attempt('project-a','gpu-expiry'),b=attempt('project-b','gpu-expiry',2)
 const pa=createPersistentWorkerPort(w.store,options(w,a,{now:()=>now,leaseMs:50,job:{steps:2,checkpointAt:1,holdAfterCheckpoint:true}}))
 const started=await executeOnce(w.store,a,pa,auth)
 assert.equal(started.state,'running')
 assert.equal(w.store.select('SELECT state FROM domain_attempts WHERE effect=?',[runEffect(a)],1)[0].state,'running')
 const id=await until(()=>existsSync(join(w.root,runEffect(a),'identity.json'))&&identity(w.root,runEffect(a)))
 w.pids.add(id.pid)
 now+=500
 const pb=createPersistentWorkerPort(w.store,options(w,b,{now:()=>now,leaseMs:50}))
 await assert.rejects(executeOnce(w.store,b,pb,auth))
 assert.equal(w.store.select('SELECT effect FROM r11_workers',[],2).length,1)
 const observed=await pa.observe(runEffect(a))
 assert.equal(observed.state,'running')
 assert.ok(workerTimeline(w.store,runEffect(a)).some(x=>x.type==='LEASE_EXPIRED'))
 const liveTree=await pa.tree(runEffect(a))
 assert.ok(liveTree.root)
 const external=attempt('project-c','cpu-external')
 const pc=createPersistentWorkerPort(w.store,options(w,external,{inspectExternal:async()=>[{pid:424242,birth:'outside'}]}))
 await assert.rejects(executeOnce(w.store,external,pc,auth))
 assert.equal(existsSync(join(w.root,runEffect(external),'identity.json')),false)
 assert.ok(workerTimeline(w.store,runEffect(external)).some(x=>x.type==='EXTERNAL_OCCUPIED'))
 await cancelObserved(w.store,a,pa,auth)
 await confirmWorkerFailure(w.store,a,pa)
 snapshot(w,'c01-03-expiry-external',[runEffect(a),runEffect(b),runEffect(external)],{leaseExpired:true,
  externalIdentityExists:existsSync(join(w.root,runEffect(external),'identity.json')),liveTree})
})

test('C01-04 wrong PID, process birth and fencing token cannot cancel; exact identity can',async t=>{
 const w=world(t),a=attempt(),effect=runEffect(a)
 const port=createPersistentWorkerPort(w.store,options(w,a,{job:{steps:3,checkpointAt:1,holdAfterCheckpoint:true}}))
 const started=await executeOnce(w.store,a,port,auth)
 assert.equal(started.state,'running')
 assert.equal(w.store.select('SELECT state FROM domain_attempts WHERE effect=?',[effect],1)[0].state,'running')
 const token=await until(()=>port.identity(effect))
 const decoded=JSON.parse(token);w.pids.add(decoded.root.pid)
 const wrong=[JSON.stringify({...decoded,root:{...decoded.root,pid:decoded.root.pid+1}}),
  JSON.stringify({...decoded,root:{...decoded.root,birth:'0'}}),JSON.stringify({...decoded,leaseEpoch:decoded.leaseEpoch-1})]
 for(const stale of wrong){
  await assert.rejects(port.cancel(effect,stale))
  assert.equal(await port.identity(effect),token)
 }
 await assert.rejects(cancelObserved(w.store,a,{...port,identity:async()=>wrong[0]},auth))
 await cancelObserved(w.store,a,port,auth)
 assert.equal(await confirmWorkerFailure(w.store,a,port),true)
 await assert.rejects(port.cancel(effect,token))
 snapshot(w,'c01-04-identity-fencing',[effect],{rejectedTokens:['wrong-pid','wrong-birth','stale-epoch'],
  stalePortIdentityRejected:true,treeAfter:await port.tree(effect)})
})

test('C01-05 old fencing token cannot write a terminal receipt; epoch is mandatory',async t=>{
 const w=world(t),a=attempt(),effect=runEffect(a)
 const receipt={sha256:sha256({ok:true}),value:{ok:true}}
 const submitPort={lease:{device:a.device,expires:Date.now()+1000,epoch:2},
  submit:async()=>({state:'unknown',leaseEpoch:2}),observe:async()=>({state:'unknown',leaseEpoch:2}),
  identity:async()=>null,cancel:async()=>{}}
 await assert.rejects(executeOnce(w.store,a,submitPort,auth))
 const stale={...submitPort,observe:async()=>({state:'complete',leaseEpoch:1,receipt})}
 await assert.rejects(executeOnce(w.store,a,stale,auth))
 const missing={...submitPort,observe:async()=>({state:'complete',receipt})}
 await assert.rejects(executeOnce(w.store,a,missing,auth))
 assert.equal(w.store.select("SELECT state FROM domain_attempts WHERE effect=?",[effect],1)[0].state,'unknown')
 const current={...submitPort,observe:async()=>({state:'complete',leaseEpoch:2,receipt})}
 assert.deepEqual(await executeOnce(w.store,a,current,auth),receipt)
 const b=attempt('project-epoch','cpu-epoch')
 const p2={lease:{device:b.device,expires:Date.now()+1000,epoch:3},
  submit:async()=>({state:'unknown'}),observe:async()=>({state:'unknown'}),identity:async()=>null,cancel:async()=>{}}
 await assert.rejects(executeOnce(w.store,b,p2,auth))
 assert.equal(w.store.select('SELECT state FROM domain_attempts WHERE effect=?',[runEffect(b)],1)[0].state,'running')
 snapshot(w,'c01-05-fencing-writeback',[effect,runEffect(b)],{staleEpochRejected:true,missingEpochRejected:true,currentEpochAccepted:true,
  state:w.store.select('SELECT state FROM domain_attempts WHERE effect=?',[effect],1)[0].state})
})

test('C01-06 checkpoint resumes only after confirmed exit and is consumed once',async t=>{
 const w=world(t),first=attempt('project-a','cpu-resume'),effect=runEffect(first)
 const p1=createPersistentWorkerPort(w.store,options(w,first,{job:{steps:3,checkpointAt:2,holdAfterCheckpoint:true}}))
 const started=await executeOnce(w.store,first,p1,auth)
 assert.equal(started.state,'running')
 const checkpoint=sha256({type:'R11.CpuFixtureCheckpoint',effect,leaseEpoch:1,globalStep:2})
 await until(()=>p1.checkpoint(checkpoint))
 const token=await p1.identity(effect),pid=JSON.parse(token).root.pid;w.pids.add(pid)
 assert.equal(nextAttempt(w.store,first.key,first.graphRevision),1)
 await cancelObserved(w.store,first,p1,auth)
 assert.equal(await confirmWorkerFailure(w.store,first,p1),true)
 assert.equal(nextAttempt(w.store,first.key,first.graphRevision),2)
 const second={...first,attempt:2,checkpoint}
 const p2=createPersistentWorkerPort(w.store,options(w,second,{resumeFromEffect:effect,job:{steps:3}}))
 const result=await settle(w.store,second,p2)
 assert.equal(result.value.startStep,2)
 assert.equal(result.value.steps,3)
 assert.equal(workerTimeline(w.store,effect).filter(x=>x.type==='SUBMIT').length,1)
 assert.equal(workerTimeline(w.store,runEffect(second)).filter(x=>x.type==='SUBMIT').length,1)
 const third={...first,attempt:3,checkpoint}
 const p3=createPersistentWorkerPort(w.store,options(w,third,{resumeFromEffect:effect,job:{steps:3}}))
 await assert.rejects(executeOnce(w.store,third,p3,auth))
 assert.equal(existsSync(join(w.root,runEffect(third),'identity.json')),false)
 snapshot(w,'c01-06-checkpoint-resume',[effect,runEffect(second),runEffect(third)],{checkpointId:checkpoint,
  firstSubmitCount:workerTimeline(w.store,effect).filter(x=>x.type==='SUBMIT').length,
  secondSubmitCount:workerTimeline(w.store,runEffect(second)).filter(x=>x.type==='SUBMIT').length,
  thirdIdentityExists:existsSync(join(w.root,runEffect(third),'identity.json')),
  result:{startStep:result.value.startStep,steps:result.value.steps}})
})

test('C01-07 independent CPU devices run in parallel with distinct processes',async t=>{
 const w=world(t),a=attempt('project-a','cpu-a'),b=attempt('project-b','cpu-b')
 const pa=createPersistentWorkerPort(w.store,options(w,a,{job:{steps:3}}))
 const pb=createPersistentWorkerPort(w.store,options(w,b,{job:{steps:3}}))
 const started=await Promise.allSettled([executeOnce(w.store,a,pa,auth),executeOnce(w.store,b,pb,auth)])
 assert.ok(started.every(x=>x.status==='fulfilled'&&accepted(x.value)))
 const [ia,ib]=await Promise.all([until(()=>existsSync(join(w.root,runEffect(a),'identity.json'))&&identity(w.root,runEffect(a))),
  until(()=>existsSync(join(w.root,runEffect(b),'identity.json'))&&identity(w.root,runEffect(b)))])
 w.pids.add(ia.pid);w.pids.add(ib.pid)
 assert.notEqual(ia.pid,ib.pid)
 const [ra,rb]=await Promise.all([settle(w.store,a,pa),settle(w.store,b,pb)])
 assert.deepEqual([ra.value.steps,rb.value.steps],[3,3])
 await sleep(20)
 snapshot(w,'c01-07-cpu-parallel',[runEffect(a),runEffect(b)],{pids:[ia.pid,ib.pid],distinctPids:ia.pid!==ib.pid,
  steps:[ra.value.steps,rb.value.steps],trees:await Promise.all([pa.tree(runEffect(a)),pb.tree(runEffect(b))])})
})

test('C01-08 SQLite identity is authoritative and disk identity cannot redirect cancel',async t=>{
 const w=world(t),a=attempt('project-a','cpu-tamper'),effect=runEffect(a)
 const port=createPersistentWorkerPort(w.store,options(w,a,{job:{steps:3,checkpointAt:1,holdAfterCheckpoint:true}}))
 const started=await executeOnce(w.store,a,port,auth)
 assert.equal(started.state,'running')
 const token=await port.identity(effect)
 const decoded=JSON.parse(token),rootPid=decoded.root.pid
 w.pids.add(rootPid)
 const victim=spawn(process.execPath,['-e','setInterval(()=>{},60000)'],{stdio:'ignore',windowsHide:true})
 assert.ok(victim.pid);w.pids.add(victim.pid)
 await sleep(30)
 const fake={...decoded,pid:victim.pid,birth:'1700000000000',root:{pid:victim.pid,birth:'1700000000000'}}
 writeFileSync(join(w.root,effect,'identity.json'),JSON.stringify(fake))
 assert.equal(await port.identity(effect),token)
 assert.equal((await port.observe(effect)).state,'running')
 await assert.rejects(port.cancel(effect,JSON.stringify(fake)))
 assert.equal((await port.tree(effect)).root?.pid,rootPid)
 await cancelObserved(w.store,a,port,auth)
 assert.equal(alive(victim.pid),true,'tampered disk PID must not be killed')
 assert.equal(await confirmWorkerFailure(w.store,a,port),true)
 assert.equal(alive(rootPid),false)
 const row=rows(w,'SELECT identity FROM r11_workers WHERE effect=?',[effect])[0]
 assert.equal(JSON.parse(row.identity).pid,rootPid)
 assert.ok(workerTimeline(w.store,effect).some(x=>x.type==='IDENTITY_DRIFT'))
 snapshot(w,'c01-08-identity-authority',[effect],{tamperedPid:victim.pid,dbPid:rootPid,victimAlive:alive(victim.pid)})
})

test('C01-09 crash windows and exit-before-identity reconcile to failed and free the device',async t=>{
 const w=world(t)
 const a=attempt('crash-a','cpu-crash-a'),effectA=runEffect(a)
 assert.equal(w.store.transact(w.store.snapshot().revision,tx=>tx.run('INSERT INTO domain_attempts VALUES(?,?,?,?,?,?,?)',
  [effectA,a.key.projectId,a.key.versionId,a.device,sha256(a),'running',null])).kind,'applied')
 const pa=createPersistentWorkerPort(w.store,options(w,a))
 await assert.rejects(executeOnce(w.store,a,pa,auth))
 assert.equal(w.store.select('SELECT state FROM domain_attempts WHERE effect=?',[effectA],1)[0].state,'failed')
 assert.equal(nextAttempt(w.store,a.key,a.graphRevision),2)
 assert.ok(workerTimeline(w.store,effectA).some(x=>x.type==='RECONCILE_NOT_STARTED'))

 const b=attempt('crash-b','cpu-crash-b'),effectB=runEffect(b)
 assert.equal(w.store.transact(w.store.snapshot().revision,tx=>{
  tx.run('INSERT INTO domain_attempts VALUES(?,?,?,?,?,?,?)',[effectB,b.key.projectId,b.key.versionId,b.device,sha256(b),'running',null])
  tx.run('INSERT INTO r11_device_epochs(device,epoch) VALUES(?,?)',[b.device,1])
  tx.run('INSERT INTO r11_worker_leases(device,effect,epoch,expires,owner) VALUES(?,?,?,?,?)',[b.device,effectB,1,Date.now()+60000,b.key.projectId])
  tx.run('INSERT INTO r11_workers(effect,device,epoch,request,identity,result,state,cancel_requested) VALUES(?,?,?,?,NULL,NULL,?,0)',[effectB,b.device,1,sha256(b),'submitted'])
  return true
 }).kind,'applied')
 const pb=createPersistentWorkerPort(w.store,options(w,b))
 await assert.rejects(executeOnce(w.store,b,pb,auth))
 assert.equal(w.store.select('SELECT state FROM r11_workers WHERE effect=?',[effectB],1)[0].state,'failed')
 assert.equal(w.store.select('SELECT effect FROM r11_worker_leases WHERE device=?',[b.device],1).length,0)
 assert.equal(nextAttempt(w.store,b.key,b.graphRevision),2)
 assert.ok(workerTimeline(w.store,effectB).some(x=>x.type==='EXIT_CONFIRMED'))

 const d=attempt('crash-d','cpu-crash-d'),effectD=runEffect(d)
 assert.equal(w.store.transact(w.store.snapshot().revision,tx=>tx.run('INSERT INTO domain_attempts VALUES(?,?,?,?,?,?,?)',
  [effectD,d.key.projectId,d.key.versionId,d.device,sha256(d),'running',null])).kind,'applied')
 const pd=createPersistentWorkerPort(w.store,options(w,d))
 assert.equal(await confirmWorkerFailure(w.store,d,pd,auth),true)
 assert.equal(w.store.select('SELECT state FROM domain_attempts WHERE effect=?',[effectD],1)[0].state,'failed')
 assert.equal(nextAttempt(w.store,d.key,d.graphRevision),2)

 const c=attempt('crash-c','cpu-crash-c'),effectC=runEffect(c)
 const pc=createPersistentWorkerPort(w.store,options(w,c,{job:{steps:1,exitBeforeIdentity:true}}))
 await assert.rejects(executeOnce(w.store,c,pc,auth))
 assert.equal(existsSync(join(w.root,effectC,'identity.json')),false)
 assert.equal(w.store.select('SELECT state FROM r11_workers WHERE effect=?',[effectC],1)[0].state,'failed')
 assert.equal(w.store.select('SELECT effect FROM r11_worker_leases WHERE device=?',[c.device],1).length,0)
 assert.equal(nextAttempt(w.store,c.key,c.graphRevision),2)
 assert.ok(workerTimeline(w.store,effectC).some(x=>x.type==='EXIT_CONFIRMED'&&x.detail.reason==='EXITED_BEFORE_IDENTITY'))
 snapshot(w,'c01-09-reconcile',[effectA,effectB,effectC,effectD],{nextAttempts:[2,2,2,2],exitBeforeIdentity:true})
})

test('C01-10 authorization hook and missing lease fail closed',async t=>{
 const w=world(t),a=attempt('project-auth','cpu-auth'),effect=runEffect(a)
 let allow=true,calls=0
 const authorize=async()=>{calls+=1;if(!allow)throw Error('DENIED')}
 const port=createPersistentWorkerPort(w.store,options(w,a,{authorize,job:{steps:2,checkpointAt:1,holdAfterCheckpoint:true}}))
 const started=await executeOnce(w.store,a,port,auth)
 assert.equal(started.state,'running')
 const token=await port.identity(effect),pid=JSON.parse(token).root.pid;w.pids.add(pid)
 assert.ok(calls>0)
 allow=false
 await assert.rejects(port.identity(effect),/DENIED/)
 await assert.rejects(port.tree(effect),/DENIED/)
 await assert.rejects(port.cancel(effect,token),/DENIED/)
 await assert.rejects(confirmWorkerFailure(w.store,a,port,authorize),/DENIED/)
 allow=true
 assert.equal(w.store.transact(w.store.snapshot().revision,tx=>tx.run('DELETE FROM r11_worker_leases WHERE device=?',[a.device])).kind,'applied')
 const observed=await port.observe(effect)
 assert.equal(observed.state,'unknown')
 assert.equal(observed.leaseEpoch,1)
 assert.equal(await port.identity(effect),null)
 await assert.rejects(port.cancel(effect,token))
 assert.ok(workerTimeline(w.store,effect).some(x=>x.type==='LEASE_MISSING'))
 process.kill(pid,'SIGKILL')
 await until(()=>!alive(pid))
 assert.equal(await confirmWorkerFailure(w.store,a,port,authorize),true)
 assert.equal(nextAttempt(w.store,a.key,a.graphRevision),2)
 const g=attempt('auth-window','cpu-auth-window'),effectG=runEffect(g)
 let deny=true
 const pg=createPersistentWorkerPort(w.store,options(w,g,{authorize:async()=>{if(deny)throw Error('DENIED')}}))
 await assert.rejects(pg.submit(effectG),/DENIED/)
 deny=false
 assert.equal((await pg.observe(effectG)).state,'unknown')
 snapshot(w,'c01-10-authorize-lease',[effect,effectG],{authorizeDenied:true,leaseMissing:true,nextAttempt:2,inFlightLeak:false})
})

test('C01-11 File NOT_DIRECTORY is a 409 and missing outcome epoch is rejected',async t=>{
 const w=world(t)
 const f=attempt('file-proj','cpu-file'),effectF=runEffect(f)
 writeFileSync(join(w.root,effectF),'not-a-directory')
 assert.equal(w.store.transact(w.store.snapshot().revision,tx=>{
  tx.run('INSERT INTO domain_attempts VALUES(?,?,?,?,?,?,?)',[effectF,f.key.projectId,f.key.versionId,f.device,sha256(f),'running',null])
  tx.run('INSERT INTO r11_device_epochs(device,epoch) VALUES(?,?)',[f.device,1])
  tx.run('INSERT INTO r11_worker_leases(device,effect,epoch,expires,owner) VALUES(?,?,?,?,?)',[f.device,effectF,1,Date.now()+60000,f.key.projectId])
  tx.run('INSERT INTO r11_workers(effect,device,epoch,request,identity,result,state,cancel_requested) VALUES(?,?,?,?,NULL,NULL,?,0)',[effectF,f.device,1,sha256(f),'submitted'])
  return true
 }).kind,'applied')
 const pf=createPersistentWorkerPort(w.store,options(w,f))
 await assert.rejects(pf.observe(effectF),error=>error?.status===409&&error?.code==='CONFLICT')
 const g=attempt('epoch-proj','cpu-epoch-missing'),effectG=runEffect(g)
 const pg={lease:{device:g.device,expires:Date.now()+1000,epoch:4},
  submit:async()=>({state:'unknown'}),observe:async()=>({state:'unknown'}),identity:async()=>null,cancel:async()=>{}}
 await assert.rejects(executeOnce(w.store,g,pg,auth))
 assert.equal(w.store.select('SELECT state FROM domain_attempts WHERE effect=?',[effectG],1)[0].state,'running')
 const h=attempt('no-lease','cpu-no-lease')
 const noLease={submit:async()=>({state:'running'}),observe:async()=>({state:'unknown'}),identity:async()=>null,cancel:async()=>{}}
 await assert.rejects(executeOnce(w.store,h,noLease,auth),error=>error?.status===409&&error?.code==='CONFLICT')
 snapshot(w,'c01-11-file-epoch',[effectF,effectG,runEffect(h)],{fileNotDirectoryStatus:409,missingEpochRejected:true,missingLeaseRejected:true})
})

test('C01-12 real RunSpec binds runLock, inputs, key and step budget',async t=>{
 const w=world(t),a=attempt('run-spec-proj','cpu-budget')
 const spec=createRunSpec({...sampleRunSpecInput,key:a.key,graphRevision:a.graphRevision,sourceLock:a.inputs,stepBudget:3})
 const port=createPersistentWorkerPort(w.store,{attempt:a,runSpec:spec,root:w.root,job:{steps:3},inspectExternal:async()=>[]})
 const started=await executeOnce(w.store,a,port,auth)
 assert.ok(accepted(started))
 const receipt=await settle(w.store,a,port)
 assert.equal(receipt.value.steps,3)
 assert.equal(receipt.value.stepBudget,3)
 for(const bad of [
  ()=>createPersistentWorkerPort(w.store,{attempt:a,runSpec:spec,root:w.root,job:{steps:4},inspectExternal:async()=>[]}),
  ()=>createPersistentWorkerPort(w.store,{attempt:a,runSpec:spec,runLock:'ab'.repeat(32),root:w.root,job:{steps:1},inspectExternal:async()=>[]}),
  ()=>createPersistentWorkerPort(w.store,{attempt:{...a,device:'cpu-budget-2',inputs:sha256('other')},runSpec:spec,root:w.root,job:{steps:1},inspectExternal:async()=>[]}),
  ()=>createPersistentWorkerPort(w.store,{attempt:{...a,device:'cpu-budget-3',key:{...a.key,projectId:'other'}},runSpec:spec,root:w.root,job:{steps:1},inspectExternal:async()=>[]}),
 ])assert.throws(bad,error=>error?.status===409&&error?.code==='CONFLICT')
 snapshot(w,'c01-12-runspec-budget',[runEffect(a)],{runLock:spec.runLock,stepBudget:spec.stepBudget,overBudgetRejected:true})
})

test('C01-13 real OS tree, orphan detection, kill tree and confirmExit',async t=>{
 const w=world(t),a=attempt('tree-a','cpu-tree-a'),effectA=runEffect(a)
 const pa=createPersistentWorkerPort(w.store,options(w,a,{job:{steps:2,checkpointAt:1,holdAfterCheckpoint:true,spawnChild:true}}))
 const started=await executeOnce(w.store,a,pa,auth)
 assert.equal(started.state,'running')
 const treeA=await until(async()=>{
  const view=await pa.tree(effectA)
  return view.root&&view.members.length>=2?view:null
 })
 const rootPid=treeA.root.pid,childPid=treeA.members.find(member=>member.pid!==rootPid).pid
 w.pids.add(rootPid);w.pids.add(childPid)
 assert.deepEqual(treeA.orphans,[])
 await cancelObserved(w.store,a,pa,auth)
 assert.equal(await confirmWorkerFailure(w.store,a,pa),true)
 assert.equal(alive(rootPid),false)
 assert.equal(alive(childPid),false)
 assert.deepEqual(await pa.tree(effectA),{root:null,members:[],orphans:[]})

 const b=attempt('tree-b','cpu-tree-b'),effectB=runEffect(b)
 const pb=createPersistentWorkerPort(w.store,options(w,b,{job:{steps:2,checkpointAt:1,holdAfterCheckpoint:true,spawnChild:true}}))
 const startedB=await executeOnce(w.store,b,pb,auth)
 assert.equal(startedB.state,'running')
 const tokenB=await pb.identity(effectB)
 const treeB=await until(async()=>{
  const view=await pb.tree(effectB)
  return view.root&&view.members.length>=2?view:null
 })
 const rootB=treeB.root.pid,childB=treeB.members.find(member=>member.pid!==rootB).pid
 w.pids.add(rootB);w.pids.add(childB)
 process.kill(rootB,'SIGKILL')
 await until(()=>!alive(rootB))
 const orphanTree=await until(async()=>{
  const view=await pb.tree(effectB)
  return view.root===null&&view.orphans.some(member=>member.pid===childB)?view:null
 })
 assert.deepEqual(orphanTree.members,[])
 assert.equal(await pb.confirmExit(effectB),false)
 await cancelObserved(w.store,b,pb,auth)
 assert.equal(await confirmWorkerFailure(w.store,b,pb),true)
 assert.equal(alive(childB),false)
 assert.deepEqual(await pb.tree(effectB),{root:null,members:[],orphans:[]})
 snapshot(w,'c01-13-tree-orphans',[effectA,effectB],{treeMembers:treeA.members.length,orphanChild:childB,
  orphanConfirmExit:false,tokenLength:tokenB.length})
})

test('C01-14 launch receipt failure keeps lease and blocks a second project on the same device',async t=>{
 const w=world(t),a=attempt('launch-fault-a','gpu-launch-fault'),effectA=runEffect(a)
 const pa=createPersistentWorkerPort(w.store,options(w,a,{job:{steps:2,checkpointAt:1,holdAfterCheckpoint:true,failLaunchReceipt:true}}))
 await assert.rejects(executeOnce(w.store,a,pa,auth))
 assert.equal(existsSync(join(w.root,effectA,'identity.json')),true)
 assert.equal(existsSync(join(w.root,`${effectA}.launch.json`)),false)
 const row=w.store.select('SELECT effect,state,identity FROM r11_workers WHERE effect=?',[effectA],1)[0]
 assert.equal(row.state,'running')
 assert.ok(row.identity)
 assert.equal(w.store.select('SELECT state FROM domain_attempts WHERE effect=?',[effectA],1)[0].state,'unknown')
 assert.equal(w.store.select('SELECT effect FROM r11_worker_leases WHERE device=?',[a.device],1).length,1)
 const launchRow=w.store.select('SELECT pid,birth FROM r11_worker_launches WHERE effect=?',[effectA],1)[0]
 assert.ok(launchRow.pid>0)
 assert.ok(typeof launchRow.birth==='string'&&/^[0-9]{10,16}$/.test(launchRow.birth))
 const observedIdentity=identity(w.root,effectA)
 const actualBirth=await osBirthMs(observedIdentity.pid)
 assert.ok(Number.isFinite(actualBirth))
 assert.ok(Math.abs(Number(launchRow.birth)-actualBirth)<=2500)
 w.pids.add(observedIdentity.pid)
 assert.equal((await pa.tree(effectA)).root?.pid,observedIdentity.pid)
 assert.ok(workerTimeline(w.store,effectA).some(x=>x.type==='DISPATCH'))
 assert.ok(!workerTimeline(w.store,effectA).some(x=>x.type==='EXIT_CONFIRMED'))

 const b=attempt('launch-fault-b','gpu-launch-fault'),effectB=runEffect(b)
 const pb=createPersistentWorkerPort(w.store,options(w,b,{job:{steps:1}}))
 await assert.rejects(executeOnce(w.store,b,pb,auth))
 assert.equal(w.store.select('SELECT effect FROM r11_workers',[],2).length,1)
 assert.equal(w.store.select('SELECT effect FROM r11_worker_leases WHERE device=?',[a.device],1).length,1)
 assert.equal(existsSync(join(w.root,effectB,'identity.json')),false)
 assert.equal(await pa.confirmExit(effectA),false)
 await cancelObserved(w.store,a,pa,auth)
 assert.equal(await confirmWorkerFailure(w.store,a,pa),true)
 assert.equal(nextAttempt(w.store,a.key,a.graphRevision),2)
 assert.equal(alive(observedIdentity.pid),false)
 snapshot(w,'c01-14-launch-receipt-failure',[effectA,effectB],{launchPid:launchRow.pid,launchBirth:launchRow.birth,
  osBirth:actualBirth,sameDeviceSecondBlocked:true,leaseHeld:true})
})

test('C01-15 failed row does not short-circuit confirmExit or observe',async t=>{
 const w=world(t),a=attempt('failed-row','cpu-failed-short'),effect=runEffect(a)
 const port=createPersistentWorkerPort(w.store,options(w,a,{job:{steps:2,checkpointAt:1,holdAfterCheckpoint:true}}))
 const started=await executeOnce(w.store,a,port,auth)
 assert.equal(started.state,'running')
 const token=await port.identity(effect),decoded=JSON.parse(token);w.pids.add(decoded.root.pid)
 assert.equal(w.store.transact(w.store.snapshot().revision,tx=>tx.run("UPDATE r11_workers SET state='failed' WHERE effect=?",[effect])).kind,'applied')
 assert.equal(await port.confirmExit(effect),false)
 assert.equal((await port.observe(effect)).state,'unknown')
 assert.equal((await port.tree(effect)).root?.pid,decoded.root.pid)
 process.kill(decoded.root.pid,'SIGKILL')
 await until(()=>!alive(decoded.root.pid))
 assert.equal(await port.confirmExit(effect),true)
 assert.equal((await port.observe(effect)).state,'failed')
 snapshot(w,'c01-15-failed-row',[effect],{liveFailedConfirmExit:false,exitedFailedConfirmExit:true})
})

test('C01-16 launch table is additive r11-worker/2 and r11-worker/1 stays unchanged',()=>{
 assert.equal(r11WorkerMigration.id,'r11-worker/1')
 assert.equal(r11WorkerLaunchMigration.id,'r11-worker/2')
 assert.deepEqual(r11WorkerMigrations.map(item=>item.id),['r11-worker/1','r11-worker/2'])
 const first=[],second=[]
 const txOf=list=>({run:(sql)=>{list.push(String(sql))}})
 r11WorkerMigration.apply(txOf(first))
 r11WorkerLaunchMigration.apply(txOf(second))
 assert.ok(!first.some(sql=>sql.includes('r11_worker_launches')))
 assert.ok(second.some(sql=>sql.includes('r11_worker_launches')))
 assert.ok(second.some(sql=>/CREATE TABLE IF NOT EXISTS r11_worker_launches/.test(sql)))
})
