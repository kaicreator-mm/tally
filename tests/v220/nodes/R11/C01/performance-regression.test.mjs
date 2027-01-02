import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {existsSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {executeOnce,cancelObserved} from '../../../../../apps/tally-host/src/domains/state.ts'
import {confirmWorkerFailure} from '../../../../../apps/tally-host/src/domains/r11/recovery.ts'
import {workerTimeline} from '../../../../../apps/tally-host/src/domains/r11/worker.ts'
import {createPersistentWorkerPort} from '../../../../../apps/tally-host/src/specialization/r11/worker/index.ts'
import {
 killControlledTree,osBirthMs,parseWindowsProcessOutput,processAlive,processSnapshot,
 setProcessScanProviderForTest,treeOf,
} from '../../../../../apps/tally-host/src/specialization/r11/worker/process-tree.ts'
import {runEffect,sha256} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import {world,attempt,runLock,auth,identity,until,sleep,snapshot} from './helpers.mjs'

const portOptions=(w,a,extra={})=>({attempt:a,runLock,root:w.root,job:{steps:2,checkpointAt:1,holdAfterCheckpoint:true,spawnChild:true},inspectExternal:async()=>[],...extra})
const alive=pid=>processAlive(pid)
const leases=w=>w.store.select('SELECT effect FROM r11_worker_leases',[],10).length
const timelineTypes=(w,effect)=>workerTimeline(w.store,effect).map(item=>item.type)

async function startTreeWorker(w,a,extra={}){
 const port=createPersistentWorkerPort(w.store,portOptions(w,a,extra))
 const started=await executeOnce(w.store,a,port,auth)
 assert.equal(started.state,'running')
 const effect=runEffect(a)
 const id=await until(()=>existsSync(join(w.root,effect,'identity.json'))&&identity(w.root,effect))
 w.pids.add(id.pid)
 const tree=await until(async()=>{
  const view=await port.tree(effect)
  return view.root&&view.members.length>=2?view:null
 })
 const rootPid=tree.root.pid
 const childPid=tree.members.find(member=>member.pid!==rootPid).pid
 w.pids.add(childPid)
 return {port,effect,id,tree,rootPid,childPid}
}

function staleTable(){
 return [{pid:2147483000,ppid:0,pgid:null,sid:null,birth:Date.now()-60000}]
}

// Installs a provider whose first call blocks and resolves to a stale table that misses all real
// workers; later calls delegate to the real OS scan. Proves safety paths start a fresh scan
// instead of joining an older in-flight scan.
async function duringStale(work,releaseDelay=120){
 let calls=0,enterResolve
 const entered=new Promise(resolve=>{enterResolve=resolve})
 let releaseResolve
 const gate=new Promise(resolve=>{releaseResolve=resolve})
 const release=()=>{if(releaseResolve){releaseResolve();releaseResolve=null}}
 setProcessScanProviderForTest(async next=>{
  calls+=1
  if(calls===1){enterResolve();await gate;return staleTable()}
  return next()
 })
 const flight=processSnapshot()
 try{
  await entered
  const pending=work()
  await sleep(releaseDelay)
  release()
  const value=await pending
  await flight
  return {value,calls}
 }finally{
  release()
  setProcessScanProviderForTest(null)
 }
}

function syntheticIdentity(a,effect,pid,birth,epoch=1){
 return {schemaVersion:1,effect,device:a.device,leaseEpoch:epoch,runLock,pid,birth,root:{pid,birth},startedAt:new Date().toISOString()}
}

function insertWorker(w,a,{effect,state='running',identityValue=null,launch=null,epoch=1}){
 assert.equal(w.store.transact(w.store.snapshot().revision,tx=>{
  const request=sha256(a)
  tx.run('INSERT INTO domain_attempts VALUES(?,?,?,?,?,?,?)',[effect,a.key.projectId,a.key.versionId,a.device,request,state==='failed'?'unknown':'running',null])
  tx.run('INSERT INTO r11_device_epochs(device,epoch) VALUES(?,?) ON CONFLICT(device) DO UPDATE SET epoch=excluded.epoch',[a.device,epoch])
  tx.run('INSERT INTO r11_worker_leases(device,effect,epoch,expires,owner) VALUES(?,?,?,?,?)',[a.device,effect,epoch,Date.now()+60000,a.key.projectId])
  tx.run('INSERT INTO r11_workers(effect,device,epoch,request,identity,result,state,cancel_requested) VALUES(?,?,?,?,?,NULL,?,0)',
   [effect,a.device,epoch,request,identityValue===null?null:JSON.stringify(identityValue),state])
  if(launch)tx.run('INSERT INTO r11_worker_launches(effect,pid,birth,at) VALUES(?,?,?,?)',[effect,launch.pid,launch.birth,Date.now()])
  return true
 }).kind,'applied')
}

test('C01-17 stale shared snapshot never confirms exit with live orphan; lease and device stay held',async t=>{
 const w=world(t),a=attempt('stale-a','cpu-stale-a'),effect=runEffect(a)
 const {port,rootPid,childPid}=await startTreeWorker(w,a)
 const token=await port.identity(effect)
 assert.ok(token)
 const stored=JSON.parse(token)
 process.kill(rootPid,'SIGKILL')
 await until(()=>!alive(rootPid))
 assert.equal(alive(childPid),true,'orphan child must remain alive for the race')
 t.after(()=>setProcessScanProviderForTest(null))

 const confirmed=await duringStale(()=>port.confirmExit(effect))
 assert.equal(confirmed.value,false,'stale shared snapshot missing live orphan must not confirm exit')
 assert.ok(confirmed.calls>=2,'confirmExit must start a fresh scan instead of joining an in-flight stale scan')
 assert.ok(!timelineTypes(w,effect).includes('EXIT_CONFIRMED'))
 assert.equal(leases(w),1)
 const failure=await duringStale(()=>confirmWorkerFailure(w.store,a,port))
 assert.equal(failure.value,false,'stale snapshot must not release the lease through confirmWorkerFailure')
 assert.equal(leases(w),1)
 assert.ok(!timelineTypes(w,effect).includes('EXIT_CONFIRMED'))

 const view=await duringStale(()=>treeOf(rootPid,stored.root.birth))
 assert.equal(view.value.root,null)
 assert.ok(view.value.orphans.some(member=>member.pid===childPid),'default treeOf must scan fresh and report the live orphan')
 assert.ok(view.calls>=2,'default treeOf must not reuse an in-flight stale snapshot')

 const b=attempt('stale-b','cpu-stale-a',2)
 const pb=createPersistentWorkerPort(w.store,portOptions(w,b))
 await assert.rejects(executeOnce(w.store,b,pb,auth))
 assert.equal(w.store.select('SELECT effect FROM r11_workers WHERE device=?',[a.device],1).length,1)
 assert.equal(leases(w),1,'same-device second Worker must stay blocked while the orphan lives')

 setProcessScanProviderForTest(null)
 await cancelObserved(w.store,a,port,auth)
 assert.equal(await confirmWorkerFailure(w.store,a,port),true)
 assert.equal(alive(childPid),false)
 assert.equal(leases(w),0)
 snapshot(w,'c01-17-stale-orphan',[effect],{staleInFlightJoined:false,orphanChild:childPid,confirmed:false,secondWorkerBlocked:true})
})

test('C01-18 live PID with mismatched or unverifiable birth fails closed for confirmExit, failed rows and launch checks',async t=>{
 const w=world(t),victim=spawn(process.execPath,['-e','setInterval(()=>{},60000)'],{stdio:'ignore',windowsHide:true})
 assert.ok(victim.pid)
 w.pids.add(victim.pid)
 const actualBirth=await until(async()=>{
  const value=await osBirthMs(victim.pid)
  return typeof value==='number'&&Number.isFinite(value)?value:null
 },10000)
 const fakeBirth=String(actualBirth-120000)
 assert.ok(Math.abs(actualBirth-Number(fakeBirth))>2500)

 const a=attempt('birth-a','cpu-birth-a'),effectA=runEffect(a)
 const identityA=syntheticIdentity(a,effectA,victim.pid,fakeBirth)
 insertWorker(w,a,{effect:effectA,identityValue:identityA})
 const portA=createPersistentWorkerPort(w.store,portOptions(w,a))
 assert.equal(await portA.confirmExit(effectA),false,'root PID present with mismatched birth must not confirm exit')
 assert.equal(alive(victim.pid),true)
 assert.equal(leases(w),1)
 assert.equal(w.store.transact(w.store.snapshot().revision,tx=>tx.run("UPDATE r11_workers SET state='failed' WHERE effect=?",[effectA])).kind,'applied')
 const failedObserve=await portA.observe(effectA)
 assert.equal(failedObserve.state,'unknown','failed row must not short-circuit while the PID has an unverifiable identity')
 assert.equal(await portA.confirmExit(effectA),false)
 assert.equal(leases(w),1,'mismatched birth must never release the lease')

 t.after(()=>setProcessScanProviderForTest(null))
 setProcessScanProviderForTest(async()=>[
  {pid:victim.pid,ppid:0,pgid:null,sid:null,birth:0},
  {pid:process.pid,ppid:0,pgid:null,sid:null,birth:Date.now()},
 ])
 assert.equal(w.store.transact(w.store.snapshot().revision,tx=>tx.run("UPDATE r11_workers SET state='running' WHERE effect=?",[effectA])).kind,'applied')
 assert.equal(await portA.confirmExit(effectA),false,'unverifiable snapshot birth must fail closed')
 assert.equal(w.store.transact(w.store.snapshot().revision,tx=>tx.run("UPDATE r11_workers SET state='failed' WHERE effect=?",[effectA])).kind,'applied')
 assert.equal((await portA.observe(effectA)).state,'unknown')
 assert.equal(leases(w),1)
 setProcessScanProviderForTest(null)

 const b=attempt('birth-b','cpu-birth-b'),effectB=runEffect(b)
 insertWorker(w,b,{effect:effectB,identityValue:null,launch:{pid:victim.pid,birth:fakeBirth}})
 const portB=createPersistentWorkerPort(w.store,portOptions(w,b))
 assert.equal(await portB.confirmExit(effectB),false,'launch PID with mismatched birth must fail closed even without a snapshot argument')
 const launchObserve=await portB.observe(effectB)
 assert.equal(launchObserve.state,'unknown','launch exitStateOf without snapshot must not mark EXITED_BEFORE_IDENTITY on birth mismatch')
 assert.equal(w.store.select('SELECT state FROM r11_workers WHERE effect=?',[effectB],1)[0].state,'running')
 assert.equal(leases(w),2)
 assert.equal(alive(victim.pid),true)
 snapshot(w,'c01-18-birth-mismatch',[effectA,effectB],{victimPid:victim.pid,actualBirth,fakeBirth,unverifiedBirth:0})
})

test('C01-19 cancel re-scans fresh each kill round and never kills an unrelated PID on birth mismatch',async t=>{
 const w=world(t)
 t.after(()=>setProcessScanProviderForTest(null))
 const victimA=spawn(process.execPath,['-e','setInterval(()=>{},60000)'],{stdio:'ignore',windowsHide:true})
 const victimB=spawn(process.execPath,['-e','setInterval(()=>{},60000)'],{stdio:'ignore',windowsHide:true})
 assert.ok(victimA.pid&&victimB.pid)
 w.pids.add(victimA.pid);w.pids.add(victimB.pid)
 const births=await until(async()=>{
  const snap=await processSnapshot()
  const entryA=snap.byPid.get(victimA.pid),entryB=snap.byPid.get(victimB.pid)
  return entryA&&entryB&&entryA.birth>0&&entryB.birth>0?{a:entryA.birth,b:entryB.birth}:null
 },10000)
 const actualA=births.a,actualB=births.b
 const staleBirthA=String(actualA-120000)

 // Scenario A: verification snapshot matches the stored old birth, but the fresh round-0 scan
 // shows the stored PID now belongs to a different birth. The stale snapshot must not be used
 // as the first kill round and the unrelated live process must survive.
 const a=attempt('cancel-p2-a','cpu-p2-a'),effectA=runEffect(a)
 const identityA=syntheticIdentity(a,effectA,victimA.pid,staleBirthA)
 insertWorker(w,a,{effect:effectA,identityValue:identityA})
 const portA=createPersistentWorkerPort(w.store,portOptions(w,a))
 let callsA=0
 setProcessScanProviderForTest(async next=>{
  callsA+=1
  if(callsA===1)return [{pid:victimA.pid,ppid:0,pgid:null,sid:null,birth:Number(staleBirthA)}]
  return next()
 })
 let errorA=null
 try{await portA.cancel(effectA,JSON.stringify(identityA))}catch(error){errorA=error}
 assert.equal(alive(victimA.pid),true,'stale verification snapshot must never kill a PID whose birth changed')
 assert.ok(errorA?.status===409&&errorA?.code==='CONFLICT','cancel must fail closed when the fresh round-0 birth mismatches')
 assert.ok(callsA>=2,'cancel must rescan fresh after the DB transaction instead of using the verification snapshot')
 assert.equal(w.store.select('SELECT state FROM r11_workers WHERE effect=?',[effectA],1)[0].state,'cancelling')
 assert.equal(leases(w),1)

 // Scenario B: round-0 fresh scan still matches, but the pre-kill confirmation scan sees a
 // changed birth (PID reused between scans). The target must not be killed.
 const b=attempt('cancel-p2-b','cpu-p2-b'),effectB=runEffect(b)
 const identityB=syntheticIdentity(b,effectB,victimB.pid,String(actualB))
 insertWorker(w,b,{effect:effectB,identityValue:identityB})
 const portB=createPersistentWorkerPort(w.store,portOptions(w,b))
 let callsB=0
 setProcessScanProviderForTest(async next=>{
  callsB+=1
  if(callsB<=2)return [{pid:victimB.pid,ppid:0,pgid:null,sid:null,birth:actualB}]
  if(callsB===3)return [{pid:victimB.pid,ppid:0,pgid:null,sid:null,birth:actualB+60000}]
  return next()
 })
 let errorB=null
 try{await portB.cancel(effectB,JSON.stringify(identityB))}catch(error){errorB=error}
 assert.equal(alive(victimB.pid),true,'PID birth change between round scan and kill must abort the kill')
 assert.ok(errorB?.status===409&&errorB?.code==='CONFLICT','cancel must fail closed when the pre-kill birth changed')
 assert.ok(callsB>=3,'each kill round must verify a fresh PID+OS birth before sending SIGKILL')
 assert.equal(w.store.select('SELECT state FROM r11_workers WHERE effect=?',[effectB],1)[0].state,'cancelling')
 assert.equal(leases(w),2)
 snapshot(w,'c01-19-cancel-pid-reuse',[effectA,effectB],{victimPids:[victimA.pid,victimB.pid],bothAlive:true})
})

test('C01-20 empty process tables are rejected and helper timeouts stay bounded without one-shot cascade',async t=>{
 for(const bad of ['','   ','[]','null','{}','not-json']){
  assert.throws(()=>parseWindowsProcessOutput(bad),/PROC_SCAN_/)
 }
 assert.deepEqual(parseWindowsProcessOutput(JSON.stringify({ProcessId:4242,ParentProcessId:1,Birth:1700000000000})),
  [{pid:4242,ppid:1,pgid:null,sid:null,birth:1700000000000}])

 t.after(()=>setProcessScanProviderForTest(null))
 setProcessScanProviderForTest(async()=>[])
 await assert.rejects(processSnapshot(),/PROC_SCAN_EMPTY/)
 setProcessScanProviderForTest(null)

 let abort=false
 setProcessScanProviderForTest(async next=>{
  await sleep(500)
  if(abort)throw Error('SLOW_PROVIDER_ABORTED')
  return next()
 })
 const scanStart=Date.now()
 await assert.rejects(processSnapshot({timeoutMs:100}),/PROC_SCAN_TIMEOUT/)
 assert.ok(Date.now()-scanStart<1500,'single scan timeout must be bounded')
 abort=true
 setProcessScanProviderForTest(null)

 let abortKill=false
 setProcessScanProviderForTest(async next=>{
  await sleep(500)
  if(abortKill)throw Error('SLOW_PROVIDER_ABORTED')
  return next()
 })
 const killStart=Date.now()
 await assert.rejects(killControlledTree(424242,'1700000000000',150),/PROC_SCAN_TIMEOUT/)
 const killElapsed=Date.now()-killStart
 assert.ok(killElapsed<1500,`kill must fail closed within its budget (took ${killElapsed}ms)`)
 abortKill=true
 setProcessScanProviderForTest(null)

 if(process.platform==='win32'){
  const warm=await processSnapshot()
  assert.ok(warm.entries.some(entry=>entry.pid===process.pid))
  const started=Date.now()
  const results=await Promise.allSettled([
   processSnapshot({timeoutMs:4000,helperTimeoutMs:40}),
   processSnapshot({timeoutMs:4000,helperTimeoutMs:40}),
  ])
  const elapsed=Date.now()-started
  assert.ok(results.every(result=>result.status==='rejected'),'timed-out helper queries and queued pending must reject')
  assert.ok(elapsed<1500,`helper timeout and pending cleanup must be bounded (took ${elapsed}ms)`)
  for(const result of results)assert.match(String(result.reason?.message??result.reason),/PROC_SCAN_TIMEOUT|PS_HELPER/)
  const recovered=await processSnapshot()
  assert.ok(recovered.entries.some(entry=>entry.pid===process.pid),'fresh scan must recover after helper timeout cleanup')
 }else{
  const recovered=await processSnapshot()
  assert.ok(recovered.entries.some(entry=>entry.pid===process.pid))
 }
})

test('C01-21 failed row with live orphan and stale in-flight snapshot stays unknown and keeps the lease',async t=>{
 const w=world(t),a=attempt('failed-stale','cpu-failed-stale'),effect=runEffect(a)
 const {port,rootPid,childPid}=await startTreeWorker(w,a)
 process.kill(rootPid,'SIGKILL')
 await until(()=>!alive(rootPid))
 assert.equal(alive(childPid),true)
 assert.equal(w.store.transact(w.store.snapshot().revision,tx=>tx.run("UPDATE r11_workers SET state='failed' WHERE effect=?",[effect])).kind,'applied')
 t.after(()=>setProcessScanProviderForTest(null))

 const observed=await duringStale(()=>port.observe(effect))
 assert.equal(observed.value.state,'unknown','failed row with a live orphan must not be exited from a stale snapshot')
 assert.ok(observed.calls>=2)
 assert.equal(w.store.select('SELECT state FROM r11_workers WHERE effect=?',[effect],1)[0].state,'failed')
 assert.equal(leases(w),1)

 const failure=await duringStale(()=>confirmWorkerFailure(w.store,a,port))
 assert.equal(failure.value,false,'failed-row confirmExit/confirmWorkerFailure must not release the lease while the orphan lives')
 assert.ok(failure.calls>=2)
 assert.equal(leases(w),1)
 assert.ok(!timelineTypes(w,effect).includes('EXIT_CONFIRMED'))
 assert.equal(alive(childPid),true)

 assert.equal(w.store.transact(w.store.snapshot().revision,tx=>tx.run("UPDATE r11_workers SET state='running' WHERE effect=?",[effect])).kind,'applied')
 setProcessScanProviderForTest(null)
 await cancelObserved(w.store,a,port,auth)
 assert.equal(await confirmWorkerFailure(w.store,a,port),true)
 assert.equal(alive(childPid),false)
 assert.equal(leases(w),0)
 snapshot(w,'c01-21-failed-row-stale',[effect],{orphanChild:childPid,observeUnknown:true,confirmExitFalse:true,leaseHeld:true})
})

test('C01-22 complete result with live orphan and stale snapshot never marks complete or releases the lease',async t=>{
 const w=world(t),a=attempt('result-orphan','cpu-result-orphan'),effect=runEffect(a)
 const port=createPersistentWorkerPort(w.store,{
  attempt:a,runLock,root:w.root,job:{steps:50,spawnChild:true},inspectExternal:async()=>[],
 })
 const started=await executeOnce(w.store,a,port,auth)
 assert.equal(started.state,'running')
 const id=await until(()=>existsSync(join(w.root,effect,'identity.json'))&&identity(w.root,effect))
 w.pids.add(id.pid)
 const childPid=await until(()=>{
  const path=join(w.root,effect,'events.jsonl')
  if(!existsSync(path))return null
  const events=readFileSync(path,'utf8').split('\n').filter(Boolean).map(line=>JSON.parse(line))
  const child=events.find(event=>event.type==='CHILD_STARTED')
  return typeof child?.childPid==='number'?child.childPid:null
 })
 w.pids.add(childPid)
 await until(()=>existsSync(join(w.root,effect,'result.json'))&&!alive(id.pid))
 assert.equal(alive(childPid),true,'worker exited after result while its child remains alive')
 t.after(()=>setProcessScanProviderForTest(null))

 const observed=await duringStale(()=>port.observe(effect))
 assert.equal(observed.value.state,'unknown','complete result must not mark complete while the orphan lives')
 assert.ok(observed.calls>=2)
 assert.equal(w.store.select('SELECT state FROM r11_workers WHERE effect=?',[effect],1)[0].state,'running')
 assert.equal(leases(w),1,'lease must remain held until the whole tree is gone')
 assert.ok(!timelineTypes(w,effect).includes('COMPLETED'))
 assert.ok(!timelineTypes(w,effect).includes('EXIT_CONFIRMED'))
 assert.equal(alive(childPid),true)

 setProcessScanProviderForTest(null)
 await cancelObserved(w.store,a,port,auth)
 assert.equal(await confirmWorkerFailure(w.store,a,port),true)
 assert.equal(alive(childPid),false)
 assert.equal(leases(w),0)
 snapshot(w,'c01-22-result-orphan',[effect],{orphanChild:childPid,observeUnknown:true,completeBlocked:true})
})
