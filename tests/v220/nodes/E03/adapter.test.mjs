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
 const pin={adapter:id,version:'1.2.3',binary:'c'.repeat(64),help:'e'.repeat(64),stdin:true,
   argv:id==='zcode'?['-p','-','--mode','yolo','--json','--no-color']:['exec','--model','{model}','-']}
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
 const go=(mode=false)=>runCli('att1',renderInput(a),pin,io,mode)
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
test('ZCode pins its configured model without inventing an unsupported CLI model flag',async t=>{
 const {p,a,pin}=await setup(t,'zcode')
 assert.doesNotThrow(()=>resolveExecutor(p,pin,pin,renderInput(a)))
 assert.throws(()=>resolveExecutor(p,{...pin,argv:[...pin.argv,'{model}']},{...pin,argv:[...pin.argv,'{model}']},renderInput(a)),/PROFILE/)
 const codex=await setup(t,'codex')
 assert.throws(()=>resolveExecutor(codex.p,{...codex.pin,argv:['exec','-']},{...codex.pin,argv:['exec','-']},renderInput(codex.a)),/PROFILE/)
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
test('reconciliation cannot copy a previous receipt to a different claim, generation or subject',async t=>{
 const {p,pin,io,a,go,saved}=await setup(t)
 assert.equal((await go()).state,'CHANGED')
 const original=structuredClone(p.claim)
 let inspections=0
 io.inspect=()=>{inspections++;throw Error('unexpected inspection')}
 for(const patch of [{generation:3},{claimId:'c2'},{subject:'someone-else'},{state:'EXPIRED'}]){
  p.claim={...original,...patch}
  await assert.rejects(runCli('att1',renderInput(a),pin,io,true),/RECEIPT|CLAIM|AUTHORITY/)
 }
 assert.equal(inspections,0)
 assert.equal(saved.length,1)
})
test('a permit revoked during inspection cannot archive a result',async t=>{
 const {io,p,go,saved}=await setup(t),inspect=io.inspect
 io.inspect=scope=>{p.authorized=false;return inspect(scope)}
 await assert.rejects(go(),/AUTHORITY|ISOLATED/)
 assert.equal(saved.length,0)
})
test('prerelease and build tags are pinned literally',async t=>{
 const {p,a,pin}=await setup(t)
 const tag={...pin,version:'0.172.0-alpha.2+build.7'}
 assert.equal(resolveExecutor(p,tag,tag,renderInput(a)).version,tag.version)
 assert.throws(()=>resolveExecutor(p,tag,{...tag,version:'0.172.0'},renderInput(a)),/CLI/)
})
test('cancellation remains terminal after the timeout budget and preserves cancelled projection metadata',async t=>{
 const {f,go,io}=await setup(t),attempts=[]
 io.registerAttempts=true;io.archive.recordAttempt=async(_,record)=>attempts.push(structuredClone(record))
 f.broker.start=()=>{f.sends++}
 assert.equal((await go()).state,'RUNNING')
 assert.equal((await go('cancel')).state,'CANCEL_REQUESTED')
 f.now+=50000;f.live.members=[];f.live.root=null;f.live.exit={code:0,logRef:'d'.repeat(64)}
 assert.equal((await go(true)).state,'CANCELLED')
 assert.equal(attempts.at(-1).cancelled,true)
 assert.equal(attempts.at(-1).exitCode,0)
})
test('reconciliation backfills an old unfinished Attempt before archiving its result',async t=>{
 const {go,io}=await setup(t),events=[]
 io.archive.recordAttempt=async(_,record)=>events.push(['attempt',structuredClone(record)])
 io.archive.appendResource=async(...args)=>events.push(['resource',args])
 await go()
 events.length=0;io.registerAttempts=true
 await go(true)
 assert.deepEqual(events.map(x=>x[0]),['attempt','resource','attempt'])
 assert.equal(events[0][1].endedAt,undefined)
 assert.ok(events.at(-1)[1].endedAt)
})
test('OS-specific exit codes are normalized to the Attempt contract without hiding failure',async t=>{
 const {f,go,io}=await setup(t),attempts=[]
 io.registerAttempts=true;io.archive.recordAttempt=async(_,record)=>attempts.push(structuredClone(record))
 f.broker.start=()=>{f.sends++;f.live.members=[];f.live.root=null;f.live.exit={code:0xC0000005,logRef:'a'.repeat(64)}}
 const result=await go()
 assert.equal(result.state,'FAILED');assert.equal(result.code,0xC0000005)
 assert.equal(attempts.at(-1).exitCode,1)
})
test('repeated reconciliation of a finished Attempt is read-only',async t=>{
 const {go,io}=await setup(t)
 await go()
 io.registerAttempts=true
 let pages=0
 io.archive.listAttempts=async()=>++pages===1?{data:[],nextCursor:'next'}:{data:[{attempt:{attemptId:'att1'},finished:true}]}
 io.archive.recordAttempt=async()=>{throw Error('ATTEMPT_FINISHED')}
 io.archive.appendResource=async()=>{throw Error('ATTEMPT_FINISHED')}
 assert.equal((await go(true)).state,'CHANGED')
 assert.equal(pages,2)
})
test('a concurrent finished transition during backfill is idempotent',async t=>{
 const {go,io}=await setup(t)
 await go()
 io.registerAttempts=true
 io.archive.listAttempts=async()=>({data:[]})
 let writes=0
 io.archive.recordAttempt=async()=>{writes++;throw {code:'ATTEMPT_FINISHED'}}
 io.archive.appendResource=async()=>{throw Error('unexpected archive write')}
 assert.equal((await go(true)).state,'CHANGED')
 assert.equal(writes,1)
})
test('a finished cancellation never blocks the terminal cancel observation',async t=>{
 const {f,go,io}=await setup(t)
 f.broker.start=()=>{f.sends++}
 assert.equal((await go()).state,'RUNNING')
 assert.equal((await go('cancel')).state,'CANCEL_REQUESTED')
 f.live.members=[];f.live.root=null;f.live.exit={code:1,logRef:'e'.repeat(64)}
 assert.equal((await go(true)).state,'CANCELLED')
 io.registerAttempts=true
 io.archive.listAttempts=async()=>({data:[{attempt:{attemptId:'att1'},finished:true}]})
 io.archive.recordAttempt=async()=>{throw Error('ATTEMPT_FINISHED')}
 assert.equal((await go('cancel')).state,'CANCELLED')
})
import {setup as h03,candidate,checkCommand,saveCommand} from '../H03/fixtures.mjs'
test('H03 Codex profile passes through E03 and E01 unmodified',async t=>{
 const s=await h03();t.after(()=>s.space.remove())
 const {endpoint,...rest}=candidate()
 const cli={...rest,source:'CODEX_CLI',model:'gpt-cli'}
 const check=(await checkCommand(s.owner,{candidate:cli},'check-2')).body.check
 await saveCommand(s.owner,{candidate:cli,checkId:check.checkId},'save-1')
 const resolution=await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)
 assert.ok(resolution.ok)
 const {p,pin,go,a}=await setup(t)
 p.profile=resolution.value
 p.commandPin=resolveExecutor(p,pin,pin,renderInput(a)).pin
 assert.equal((await go()).state,'CHANGED')
})
import {openStore,scratchHere} from '../H04/fixtures.mjs'
import {createConversations,CONVERSATIONS} from '../../../../apps/tally-host/src/conversations/index.ts'
import {DISPATCH} from '../../../../apps/tally-host/src/dispatch/index.ts'
import {bindWorkflow} from '../../../../apps/tally-host/src/routes/workflow.ts'
for(const bad of ['request','claim','operation','mutated','none'])test('I01 workflow permit binding '+bad,async t=>{
 const {f,p,a,pin,io,saved}=await setup(t)
 const dir=scratchHere();t.after(dir.remove)
 const {store}=await openStore(dir.directory,[...CONVERSATIONS,...DISPATCH])
 const chat=createConversations(store,{now:()=>1000,access:()=>({allowedFields:[],revision:4,graphExists:true})})
 const actor='operator'
 const target={kind:'TASK',key:a.node.key},x=chat.getOrCreate(actor,target)
 chat.append(actor,x.id,0,{schemaVersion:1,clientMessageId:'line',event:{kind:'text',text:'restore'}})
 const c=chat.complete(actor,x.id,{commandId:'done',expectedRevision:1,expectedCheckpoint:0,throughSeq:1,formPatch:{},targetRevision:4})
 const id=c.request.requestId
 const attempt=digest({id,target});
 p.operationId=bad==='operation'?'op':digest({attempt,kind:c.request.kind});f.live.scope=p.operationId;p.commandPin=resolveExecutor(p,pin,pin,renderInput(a)).pin;Object.assign(p.claim,{requestId:bad==='request'?'old':id,attemptNo:1});let count=0;io.read=()=>{if(++count>1&&bad==='mutated')p.claim.requestId='old';return p}
 const facts={revision:4,reviewed:true,claim:bad==='claim'?'other':'c1',dependencies:true,live:true,confirmed:a.digest,lock:'pin',
  active:false,unknown:false,proposal:a,wire:renderInput(a),candidate:'c1',previous:null,graphDigest:'g'}
 const dispatch={facts:()=>structuredClone(facts),cli:()=>[pin,io],observe:()=>null,index:()=>{}}
 const w=bindWorkflow(store,io.archive,{actor,...target.key},{dispatch})
 await w.run(id)
 assert.equal(f.sends,bad==='none'?1:0);assert.equal(saved.length,bad==='none'?1:0)
})
