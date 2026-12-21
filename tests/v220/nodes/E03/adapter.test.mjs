import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {writeFileSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {fixture} from '../E01/setup.mjs'
import {digest} from '../../../../packages/tally-engineering-business/src/tasks/index.ts'
import {renderInput} from '../../../../packages/tally-engineering-business/src/workflows/index.ts'
import {resolveExecutor,runCli,toolResult} from '../../../../apps/tally-host/src/agent-adapters/index.ts'
async function setup(t,id='codex'){
 const f=await fixture(t),p=f.grant,a=p.proposal
 a.node.executor.adapterId=id
 Object.assign(a.packet,{required:['tests'],criteria:[{forbidden:'write on read'}],excluded:['network'],factsDigest:'f'.repeat(64)})
 a.digest=digest(a.packet)
 const profile={adapter:id,model:'small',profileRevision:1,policyRevision:1,timeoutSec:45,inputLimit:10000}
 p.profile={...profile,digest:digest(profile)}
 const pin={adapter:id,version:'1.2.3',binary:'c'.repeat(64),help:'e'.repeat(64),stdin:true,argv:['exec','--model','{model}','-']}
 const cmd=resolveExecutor(p,pin,pin,renderInput(a))
 p.commandPin=cmd.pin
 const saved=[],io={now:()=>f.now,executor:f.first,archive:{appendResource:async(_,meta,bytes)=>saved.push([meta,bytes])},
    inspect:()=>({baseline:a.packet.baseline,tree:'d'.repeat(40),paths:['src/A/change'],complete:true}),
    read:()=>p,probe:()=>pin,bind:command=>{f.command=command}}
 f.broker.start=scope=>{
   f.sends++
   assert.equal(scope.commandPin,f.command.pin)
   const r=spawnSync(process.execPath,['-e','process.stdin.pipe(process.stdout)'],{input:f.command.stdin,cwd:scope.workspace,env:scope.env,shell:false,timeout:2000})
   writeFileSync(join(scope.workspace,'src/A/change'),r.stdout)
   Object.assign(f.live,{members:[],root:null,exit:{code:r.status,logRef:'a'.repeat(64)}})
 }
 const go=()=>runCli('att1',renderInput(a),pin,io)
 return {f,p,a,pin,cmd,go,io,saved}
}
test('wire tampering or stale help fails before binding or spawning',async t=>{
 const {f,p,a,pin,io}=await setup(t)
 for(const mutate of [x=>x.node.key.versionId='v0',x=>x.criteria[0].forbidden='',x=>x.required=[],x=>x.private='hidden']){
   const b=structuredClone(a);mutate(b.packet)
   await assert.rejects(runCli('att1',renderInput(b),pin,io),/INPUT/)
 }
 await assert.rejects(runCli('att1',renderInput(a),{...pin,help:'b'.repeat(64)},io),/CLI/)
 assert.equal(f.sends,0);assert.equal(f.command,undefined)
})
for(const driver of ['codex','zcode'])test(driver+' controlled transport receives exactly visible bytes once',async t=>{
 const {go,saved,f,a}=await setup(t,driver)
 const r=await go()
 assert.equal(r.state,'CHANGED');assert.equal(r.first,'NOT_OBSERVABLE')
 assert.equal(readFileSync(join(f.workspace,'src/A/change'),'utf8'),renderInput(a))
 assert.equal(saved.length,1);assert.ok(!Buffer.from(saved[0][1]).toString().includes(f.workspace))
 await assert.rejects(go(),/ALREADY_BOUND/);assert.equal(f.sends,1)
})
test('denied authority, command drift, unapproved flags and unsafe models fail closed',async t=>{
 const {p,a,pin,go,f}=await setup(t)
 for(const bad of [{stdin:false},{argv:['exec','--model','{model}',';id']},{version:''}]){
  assert.throws(()=>resolveExecutor(p,{...pin,...bad},{...pin,...bad},renderInput(a)))
 }
 p.qualified=false;await assert.rejects(go())
 p.qualified=true;p.profile.model='--shell; git'
 await assert.rejects(go());assert.equal(f.sends,0)
})
test('no work is not success and out-of-grant writes are rejected',async t=>{
 for(const [paths,state] of [[[],'NO_CHANGE'],[['src/AB'],'INVALID_TREE'],[['src/A/../B'],'INVALID_TREE']]){
  const {go,io,a}=await setup(t)
  io.inspect=()=>({baseline:a.packet.baseline,tree:'2'.repeat(40),paths,complete:true})
  assert.equal((await go()).state,state)
 }
})
test('timeout waits for exit and never relaunches',async t=>{
 const {f,go}=await setup(t)
 f.broker.start=()=>{f.sends++;f.now+=50000}
 assert.equal((await go()).state,'TIMEOUT_PENDING')
 await assert.rejects(go());assert.equal(f.sends,1)
})
test('only bounded approved tool references are projected',()=>{
 assert.deepEqual(toolResult(['forge'],['r1'],{tool:'forge',refs:['r1'],extra:'ignored'}),{tool:'forge',refs:['r1']})
 assert.throws(()=>toolResult(['forge'],[],{tool:'forge',refs:['hidden']}))
})
test('H08 holds one redacted observation even after receipt reconciliation',async t=>{
 const {setup:host,attempt}=await import('../H08/fixtures.mjs')
 const {p,pin,io,a}=await setup(t),s=await host()
 t.after(s.space.remove)
 p.claim.subject='id_owner'
 await s.service.recordAttempt('id_owner',attempt({attemptId:'att1'}))
 io.archive=s.service
 const first=await runCli('att1',renderInput(a),pin,io)
 assert.deepEqual(await runCli('att1',renderInput(a),pin,io,true),first)
 const logs=await s.service.listResources('id_owner','att1','logs')
 assert.equal(logs.data.length,1)
 const item=await s.service.openRef('id_owner',logs.data[0].ref.refId)
 assert.deepEqual(JSON.parse(Buffer.from(item.bytes)),first)
})
