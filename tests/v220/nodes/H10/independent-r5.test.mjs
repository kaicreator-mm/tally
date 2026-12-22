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
async function example(t){
 const dir=scratchHere();t.after(dir.remove)
 const {store,other}=await openStore(dir.directory,[...CONVERSATIONS,...DISPATCH])
 const chat=createConversations(store,{now:()=>1000,access:()=>({allowedFields:[],revision:4,graphExists:true})})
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
test('an unclaimed request can obtain its first claim once dependencies are clear',async t=>{
 const {id,facts,d,again,log}=await example(t)
 Object.assign(facts,{dependencies:false,live:false,claim:''})
 assert.equal((await d.dispatchOne(id)).state,'WAITING')
 assert.equal(log.length,0)
 Object.assign(facts,{dependencies:true,live:true,claim:'first-claim'})
 assert.equal((await again.dispatchOne(id)).state,'RUNNING')
 await d.dispatchOne(id)
 assert.equal(log.length,1)
})
