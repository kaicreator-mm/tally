import {extensionMigration} from '../../../../apps/tally-host/src/domains/state.ts'
import {engineeringMigration} from '../../../../apps/tally-host/src/routes/engineering.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import {openStore,scratchHere} from '../H04/fixtures.mjs'
import {createConversations,CONVERSATIONS} from '../../../../apps/tally-host/src/conversations/index.ts'
import {DISPATCH,dispatcher} from '../../../../apps/tally-host/src/dispatch/index.ts'
import {applyRevision} from '../../../../apps/tally-host/src/revision-service/index.ts'
import {digest} from '../../../../packages/tally-engineering-business/src/tasks/index.ts'
import {renderInput} from '../../../../packages/tally-engineering-business/src/workflows/index.ts'
import {graphDigest} from '../../../../packages/tally-engineering-business/src/impact/index.ts'
const context={projectId:'Atlas',versionId:'2.2',phase:'implementation'}
const k=taskId=>({...context,taskId})
const n=(id,...parents)=>({key:k(id),goal:id,rev:1,dependsOn:parents.map(k),inputs:[],criteria:['snapshot'],expected:['artifact-'+id],
 executor:{mode:'agent',adapterId:'codex',profileRevision:1,capabilities:['edit'],writeSet:['src/'+id]}})
const graph={...context,revision:4,policyRevision:3,upstreamDigests:['a'.repeat(64)],nodes:[
 n('D2'),n('D3'),n('D4'),n('D5','D2'),n('IT','D5','D3','D4')]}
const guard={expectedRevision:4,baseDigest:graphDigest(graph),exit:'IT',unresolvedEffects:[],later:['testing','operations']}
const patch={op:'reviseGoal',key:k('D2'),goal:'restore'}
async function example(t,blocked=false){
 const dir=scratchHere();t.after(dir.remove)
 const {store,other}=await openStore(dir.directory,[...CONVERSATIONS,...DISPATCH,engineeringMigration,extensionMigration])
 const chat=createConversations(store,{now:()=>1000,access:()=>({allowedFields:[],revision:4,graphExists:true,blocked})})
 const target={kind:'TASK',key:k('D2')},x=chat.getOrCreate('alice',target)
 chat.append('alice',x.id,0,{schemaVersion:1,clientMessageId:'line',event:{kind:'text',text:'restore'}})
 const c=chat.complete('alice',x.id,{commandId:'done',expectedRevision:1,expectedCheckpoint:0,throughSeq:1,formPatch:{},targetRevision:4})
 const id=c.request.requestId
 const node=n('D2'),packet={node,required:['check'],excluded:['legacy'],factsDigest:'fresh',diagnostic:null}
 const proposal={node,packet,digest:digest(packet)}
 const facts={revision:4,reviewed:true,claim:'held',dependencies:true,live:true,confirmed:proposal.digest,lock:'pin',
  active:false,unknown:false,proposal,wire:renderInput(proposal),candidate:'c1',previous:null,graphDigest:guard.baseDigest}
 const log=[],io={outbox:()=>chat.pending('alice')[0],facts:()=>structuredClone(facts),start:r=>{log.push(r);return {id:r.attempt,state:'RUNNING'}},
  observe:()=>null,index:()=>{}}
 const make=db=>dispatcher(db,io)
 return {store,chat,c,id,facts,log,io,d:make(store),again:make(other)}
}
test('one H09 completion admits only D2, with durable idempotency after restart',async t=>{
 const {id,log,d,again}=await example(t)
 const saved=d.consumeCompletion(id)
 assert.deepEqual(again.consumeCompletion(id),saved)
 const r=await again.dispatchOne(id)
 assert.equal(r.state,'RUNNING');assert.equal(log.length,1)
 await d.dispatchOne(id)
 assert.equal(log.length,1);assert.deepEqual(log[0].target.key,k('D2'))
 assert.equal(log[0].operation,saved.operation)
})
test('last-moment revocation, drift, lost restrictions, busy and stale confirmation launch nothing',async t=>{
 for(const change of [{reviewed:false},{live:false},{claim:''},{unknown:true},{active:true},{dependencies:false},{lock:'other'},
 {revision:5},{confirmed:'stale'},{wire:'{}'},{candidate:'c0'},{graphDigest:'different'}]){
  const {id,d,facts,log}=await example(t)
  d.consumeCompletion(id);Object.assign(facts,change)
  assert.equal((await d.dispatchOne(id)).state,'WAITING');assert.equal(log.length,0)
 }
})
test('crash after reserved operation triggers observations only',async t=>{
 const {id,d,again,io,log}=await example(t)
 const r=d.consumeCompletion(id)
 io.start=x=>{log.push(x);throw Error('lost')}
 assert.equal((await d.dispatchOne(id)).state,'UNKNOWN')
 await again.dispatchOne(id);assert.equal(log.length,1)
 io.observe=()=>({id:r.attempt,state:'CHANGED'})
 assert.equal((await again.dispatchOne(id)).state,'CHANGED')
 assert.equal(log.length,1)
})
test('no retry without a new fact and a same-target diagnosis',async t=>{
 for(const key of [k('D3'),k('D2')]){
  const {id,d,facts,log}=await example(t)
  facts.previous={key,verdict:'bad',factsDigest:'fresh'}
  d.consumeCompletion(id);await d.dispatchOne(id);assert.equal(log.length,0)
 }
})
test('revision CAS retains siblings, production pointer and original downstream evidence',async t=>{
 const {c}=await example(t)
 const r=applyRevision(c,graph,patch,guard)
 assert.deepEqual(r.rerun,['D2','D5','IT']);assert.deepEqual(r.retained,['D3','D4'])
 assert.ok(r.review.every(x=>!x.dispatch));assert.equal(graph.revision,4)
 assert.throws(()=>applyRevision(c,graph,{...patch,key:k('D3')},guard))
})
test('graph effects and operation are created once and queried by the original request',async t=>{
 const {id,d,io,again,log}=await example(t)
 io.revision=()=>({graph,guard,patch})
 const record=d.consumeCompletion(id)
 assert.equal(record.id,id)
 assert.deepEqual(again.changes(id).retained,['D3','D4'])
 assert.equal(again.changes(id).review.length,2)
 assert.deepEqual(again.consumeCompletion(id),record)
 assert.equal(log.length,0)
})
test('revocation after reservation is checked at the final boundary',async t=>{
 const {id,d,io,facts,log}=await example(t)
 d.consumeCompletion(id)
 let reads=0
 io.facts=()=>({...facts,live:++reads<2})
 assert.equal((await d.dispatchOne(id)).state,'WAITING')
 assert.equal(log.length,0)
})
test('only a fresh full-node proposal may start after a graph change',async t=>{
 const {id,d,io,log,facts,again}=await example(t)
 io.revision=()=>({graph,guard,patch})
 assert.equal((await d.dispatchOne(id)).state,'WAITING')
 const next=d.changes(id).next
 Object.assign(facts,{revision:next.revision,graphDigest:graphDigest(next)})
 assert.equal((await again.dispatchOne(id)).state,'WAITING')
 assert.equal(log.length,0)
 const node=next.nodes.find(n=>n.key.taskId==='D2'),packet={...facts.proposal.packet,node}
 const proposal={node,packet,digest:digest(packet)}
 Object.assign(facts,{proposal,wire:renderInput(proposal),confirmed:proposal.digest})
 assert.equal((await again.dispatchOne(id)).state,'RUNNING')
 assert.equal(log.length,1)
})
test('authorization drift during start or observation never certifies an old effect',async t=>{
 for(const duringStart of [true,false]){
  const {id,d,io,log,facts}=await example(t)
  const stale=r=>{facts.live=false;facts.claim='other';return {id:r.attempt,state:'CHANGED'}}
  if(duringStart)io.start=r=>{log.push(r);return stale(r)}
  else {await d.dispatchOne(id);io.observe=stale}
  assert.equal((await d.dispatchOne(id)).state,'UNKNOWN')
  await d.dispatchOne(id)
  assert.equal(log.length,1)
 }
})
test('stage read binds only a completed, current, actor-owned request without reserving',async t=>{
 const {bindWorkflow}=await import('../../../../apps/tally-host/src/routes/workflow.ts')
 const {store,chat,c,id,facts,io,d,log}=await example(t)
 const bind=actor=>bindWorkflow(store,null,{actor,...context},{dispatch:io})
 const w=bind('alice'),read=()=>w.preview(graph,true).D2
 assert.equal(read().requestId,id)
 assert.equal(read().ready,true)
 assert.equal(d.get(id),null)
 assert.equal(bind('bob').preview(graph,true).D2.ready,false)
 assert.equal(w.preview(graph,false).D2.ready,false)
 assert.equal(w.preview(graph,true).D3.ready,false)
 facts.live=false
 assert.equal(read().ready,false)
 facts.live=true
 assert.equal(w.preview({...graph,revision:5},true).D2.ready,false)
 chat.append('alice',c.request.conversationId,1,{schemaVersion:1,clientMessageId:'later',event:{kind:'text',text:'wait'}})
 assert.equal(read().ready,false)
 await assert.rejects(w.run(id))
 assert.equal(d.get(id),null)
 assert.equal(log.length,0)
})
test('the stage rejects graph, task and authority drift between preview and start',async t=>{
 const {bindWorkflow}=await import('../../../../apps/tally-host/src/routes/workflow.ts')
 for(const drift of ['graph','node','claim']){
  const {store,id,io,facts,log,d}=await example(t)
  const w=bindWorkflow(store,null,{actor:'alice',...context},{dispatch:io})
  assert.equal(w.preview(graph,true).D2.requestId,id)
  if(drift==='graph')facts.graphDigest='changed'
  if(drift==='claim')facts.claim='new'
  if(drift==='node'){
   facts.proposal.node.goal='new goal'
   facts.proposal.digest=digest(facts.proposal.packet)
   facts.wire=renderInput(facts.proposal)
   facts.confirmed=facts.proposal.digest
  }
  assert.equal((await w.run(id)).state,'WAITING')
  assert.equal(d.get(id),null)
  assert.equal(log.length,0)
 }
})
test('the stage follows a revised task, then reconciles without starting a second time',async t=>{
 const {bindWorkflow}=await import('../../../../apps/tally-host/src/routes/workflow.ts')
 const {store,id,d,io,facts,log}=await example(t)
 io.revision=()=>({graph,guard,patch})
 const w=bindWorkflow(store,null,{actor:'alice',...context},{dispatch:io})
 assert.equal(w.preview(graph,true).D2.requestId,id)
 assert.equal((await w.run(id)).state,'WAITING')
 const next=d.changes(id).next,node=next.nodes.find(n=>n.key.taskId==='D2')
 const packet={...facts.proposal.packet,node},proposal={node,packet,digest:digest(packet)}
 Object.assign(facts,{revision:next.revision,graphDigest:graphDigest(next),proposal,wire:renderInput(proposal),confirmed:proposal.digest})
 assert.equal(w.preview(graph,true).D2.ready,false)
 assert.equal(w.preview(next,true).D2.requestId,id)
 await d.dispatchOne(id)
 const status=w.preview(next,true).D2
 assert.equal(status.observe,true)
 assert.equal(status.ready,false)
 io.observe=r=>({id:r.attempt,state:'CHANGED'})
 assert.equal((await w.run(id)).state,'CHANGED')
 assert.equal(log.length,1)
})
test('a pagination cursor is transport metadata but a changed summary invalidates the same request',async t=>{
 const {d,id,io,c}=await example(t)
 const row=d.consumeCompletion(id)
 io.outbox=()=>({...c,ordinal:999})
 assert.deepEqual(d.consumeCompletion(id),row)
 io.outbox=()=>({...c,summary:{...c.summary,text:'changed'}})
 assert.throws(()=>d.consumeCompletion(id),/REUSED_REQUEST/)
})

test('cancel persists its request and reconciles to a distinct terminal state without a second start',async t=>{
 const {id,d,io,log}=await example(t)
 await d.dispatchOne(id)
 let calls=0
 io.cancel=r=>({id:r.attempt,state:++calls===1?'CANCEL_REQUESTED':'CANCELLED'})
 assert.equal((await d.cancelOne(id)).state,'CANCEL_REQUESTED')
 assert.equal(log.length,1)
 assert.equal((await d.cancelOne(id)).state,'CANCELLED')
 assert.equal((await d.cancelOne(id)).state,'CANCELLED')
 assert.equal(calls,2)
 assert.equal(log.length,1)
})

test('timeout and unresolved in-flight states retain a real cancel path',async t=>{
 const {bindWorkflow}=await import('../../../../apps/tally-host/src/routes/workflow.ts')
 for(const state of ['TIMEOUT_PENDING','UNKNOWN','UNRESOLVED']){
  const {store,id,d,io}=await example(t)
  await d.dispatchOne(id)
  const row=d.get(id),changed={...row,rev:row.rev+1,state}
  const saved=store.transact(store.snapshot().revision,tx=>tx.run('UPDATE dispatch_requests SET rev=?,body=? WHERE id=?',[changed.rev,JSON.stringify(changed),id]))
  assert.equal(saved.kind,'applied')
  io.cancel=r=>({id:r.attempt,state:'CANCELLED'})
  const w=bindWorkflow(store,null,{actor:'alice',...context},{dispatch:io})
  assert.equal(w.preview(graph,true).D2.canCancel,true)
  assert.equal((await d.cancelOne(id)).state,'CANCELLED')
 }
})

test('a running request exposes a pause command only to the current bound claim',async t=>{
 const {bindWorkflow}=await import('../../../../apps/tally-host/src/routes/workflow.ts')
 const {store,id,io,d,facts}=await example(t)
 const w=bindWorkflow(store,null,{actor:'alice',...context},{dispatch:io,pause:async()=>{throw Error()}})
 await d.dispatchOne(id)
 const item=w.preview(graph,true).D2
 assert.equal(item.observe,true)
 assert.equal(item.canPause,true)
 assert.equal(w.pauseCommand(id).attempt,d.get(id).attempt)
 facts.claim='replacement'
 assert.throws(()=>w.pauseCommand(id))
})
test('dependency wait clears only with live policy, facts and the same request',async t=>{
 const {bindWorkflow}=await import('../../../../apps/tally-host/src/routes/workflow.ts')
 const {store,c,id,io,facts,d}=await example(t,true)
 assert.equal(c.reason,'DEPENDENCY')
 let allowed=false
 const w=bindWorkflow(store,null,{actor:'alice',...context},{dispatch:io},()=>allowed)
 const read=()=>w.preview(graph,true).D2
 assert.equal(read().ready,false)
 allowed=true
 facts.dependencies=false
 assert.equal(read().ready,false)
 facts.dependencies=true
 assert.equal(read().requestId,id)
 allowed=false
 await assert.rejects(w.run(id))
 assert.equal(d.get(id),null)
})

test('new draft does not revoke management of an existing in-flight attempt',async t=>{
 const {bindWorkflow}=await import('../../../../apps/tally-host/src/routes/workflow.ts')
 const {store,chat,c,id,facts,io,d}=await example(t)
 const w=bindWorkflow(store,null,{actor:'alice',...context},{dispatch:io,pause:()=>{}})
 await d.dispatchOne(id)
 chat.append('alice',c.request.conversationId,1,{schemaVersion:1,clientMessageId:'draft',event:{kind:'text',text:'draft'}})
 assert.equal(w.preview(graph,true).D2.canPause,true)
 assert.equal(w.pauseCommand(id).requestId,id)
 facts.live=false
 assert.throws(()=>w.pauseCommand(id))
})
