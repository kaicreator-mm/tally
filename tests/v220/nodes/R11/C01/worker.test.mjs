import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {executeOnce,cancelObserved,nextAttempt} from '../../../../../apps/tally-host/src/domains/state.ts'
import {workerTimeline} from '../../../../../apps/tally-host/src/domains/r11/worker.ts'
import {confirmWorkerFailure} from '../../../../../apps/tally-host/src/domains/r11/recovery.ts'
import {createPersistentWorkerPort} from '../../../../../apps/tally-host/src/specialization/r11/worker/index.ts'
import {runEffect,sha256} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import {world,open,attempt,runLock,auth,identity,until,settle,sleep,snapshot} from './helpers.mjs'

const childEntry=fileURLToPath(new URL('host-child.mjs',import.meta.url))
const options=(w,a,extra={})=>({attempt:a,runLock,root:w.root,job:{steps:1},inspectExternal:async()=>[],...extra})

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
 assert.ok(results.every(x=>x.status==='rejected'))
 const rows=w.store.select('SELECT effect,epoch FROM r11_workers',[],2)
 assert.equal(rows.length,1)
 const winner=rows[0].effect===runEffect(a)?a:b
 const winnerPort=winner===a?pa:pb
 const id=identity(w.root,rows[0].effect);w.pids.add(id.pid)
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
 await assert.rejects(executeOnce(w.store,a,pa,auth))
 const id=await until(()=>existsSync(join(w.root,runEffect(a),'identity.json'))&&identity(w.root,runEffect(a)))
 w.pids.add(id.pid)
 now+=500
 const pb=createPersistentWorkerPort(w.store,options(w,b,{now:()=>now,leaseMs:50}))
 await assert.rejects(executeOnce(w.store,b,pb,auth))
 assert.equal(w.store.select('SELECT effect FROM r11_workers',[],2).length,1)
 await pa.observe(runEffect(a))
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
 await assert.rejects(executeOnce(w.store,a,port,auth))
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

test('C01-05 old fencing token cannot write a terminal receipt',async t=>{
 const w=world(t),a=attempt(),effect=runEffect(a)
 const receipt={sha256:sha256({ok:true}),value:{ok:true}}
 const submitPort={lease:{device:a.device,expires:Date.now()+1000,epoch:2},
  submit:async()=>({state:'unknown',leaseEpoch:2}),observe:async()=>({state:'unknown',leaseEpoch:2}),
  identity:async()=>null,cancel:async()=>{}}
 await assert.rejects(executeOnce(w.store,a,submitPort,auth))
 const stale={...submitPort,observe:async()=>({state:'complete',leaseEpoch:1,receipt})}
 await assert.rejects(executeOnce(w.store,a,stale,auth))
 assert.equal(w.store.select("SELECT state FROM domain_attempts WHERE effect=?",[effect],1)[0].state,'unknown')
 const current={...submitPort,observe:async()=>({state:'complete',leaseEpoch:2,receipt})}
 assert.deepEqual(await executeOnce(w.store,a,current,auth),receipt)
 snapshot(w,'c01-05-fencing-writeback',[effect],{staleEpochRejected:true,currentEpochAccepted:true,
  state:w.store.select('SELECT state FROM domain_attempts WHERE effect=?',[effect],1)[0].state})
})

test('C01-06 checkpoint resumes only after confirmed exit and is consumed once',async t=>{
 const w=world(t),first=attempt('project-a','cpu-resume'),effect=runEffect(first)
 const p1=createPersistentWorkerPort(w.store,options(w,first,{job:{steps:3,checkpointAt:2,holdAfterCheckpoint:true}}))
 await assert.rejects(executeOnce(w.store,first,p1,auth))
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
 assert.ok(started.every(x=>x.status==='rejected'))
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
