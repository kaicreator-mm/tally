import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {registerMigrations,registerRoutes} from '../../../../apps/tally-host/src/routes/index.ts'
import {createNew} from '../../../../apps/tally-host/src/storage/index.ts'
import {proposePhase} from '../../../../packages/tally-engineering-business/src/phase-plans/index.ts'
import {digest} from '../../../../packages/tally-engineering-business/src/tasks/index.ts'
import {browser,ORIGIN,PASSWORD} from '../H01/fixtures.mjs'
import {ready,KEEP} from '../B02/fixtures.mjs'

function setup(t,services={}){
 const directory=mkdtempSync(join(tmpdir(),'tally-prototype-regression-'))
 const {store}=createNew({directory,namespace:'tally',migrations:registerMigrations()})
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true,maxRetries:50,retryDelay:50})})
 const host=registerRoutes(store,{origin:ORIGIN,...services}),client=browser(host)
 const post=(path,body)=>client.send('POST','/api/v1/'+path,body)
 const get=(path,query)=>host.handle({method:'GET',path:'/api/v1/'+path,cookie:client.cookie,query})
 return {host,client,post,get}
}
async function scope(client){
 await client.send('POST','/api/v1/session',{name:'alice',password:PASSWORD,firstRun:true})
 const projectId=(await client.command('/api/v1/projects',{commandId:'p',scope:{kind:'GLOBAL'},action:'createProject',payload:{name:'Orders'}})).body.evidenceRefs[0]
 const versionId=(await client.command('/api/v1/projects/'+projectId+'/versions',{commandId:'v',scope:{kind:'PROJECT',projectId,versionId:null},action:'createVersion',payload:{canonicalVersion:'2.2'}})).body.evidenceRefs[0]
 return {projectId,versionId}
}

test('installed DAG completion applies a trusted patch instead of degrading to notes',async t=>{
 const criteria=await ready(),baseline='b'.repeat(40)
 let projectId,versionId,proposals=0,graph,goal='restore snapshot'
 const {post,get,client}=setup(t,{
  installedGeneration:1,
  workflows:ctx=>{
   if(ctx.phase!=='requirements')return null
   const facts={...ctx,head:baseline,repo:'team/orders',repoId:101,rights:['read','draft'],policyRevision:1,
    upstream:[],unresolved:[],active:[],later:[],qualified:false,mutationApproved:null}
   const policy={revision:1,baseline,builder:'builder',reviewer:'reviewer',required:['snapshot'],
    factRefs:[criteria.criteria[0].proofs[0].ref],facts:{options:[KEEP]},readiness:{ready:true,verdict:{kind:'ready',readOnly:false}},
    profiles:[{mode:'agent',adapterId:'codex',profileRevision:1,capabilities:['document'],writeSet:[]}]}
   const phase=()=>[{kind:'fix',goal,phase:ctx.phase,criteria:{...criteria,target:{projectId,versionId}}},policy,[]]
   const source=()=>{
    const actions=proposePhase(...phase()).actions
    if(goal==='updated goal')for(const action of actions)if(action.node.key.taskId===graph.graph.nodes[0].key.taskId){
     action.node.rev++
     action.packet.node=structuredClone(action.node)
     action.digest=digest(action.packet)
    }
    return {documents:[],blueprints:[],proposals:actions}
   }
   return {phase,rules:()=>({exit:'PRD'}),planner:[()=>facts,source,{start(){throw Error('unexpected external write')}}]}
  },
  proposePatch:(signed,window)=>{
   proposals++
   assert.equal(signed.intervalDigest,window.intervalDigest)
   // The trusted host chooses the node from its current plan, never from HTTP input.
   goal='updated goal'
   return {revision:signed.revision,intervalDigest:window.intervalDigest,patch:{op:'reviseGoal',key:graph.graph.nodes[0].key,goal:'记录行为、禁止行为与验收标准 · '+goal}}
  }
 })
 const scoped=await scope(client)
 projectId=scoped.projectId;versionId=scoped.versionId
 const phase='requirements',target={projectId,versionId,phase}
 const planned=await post('plan',target)
 assert.equal(planned.status,200)
 graph=planned.body
 const thread=(await post('threads',{kind:'DAG',...target})).body
 const path='threads/'+thread.id
 const message=(await post(path+'/messages',{after:0,message:{schemaVersion:1,clientMessageId:'edit',event:{kind:'text',text:'revise'}}})).body
 const completed=await post(path+'/complete',{commandId:'revise',expectedRevision:message.revision,expectedCheckpoint:0,
  throughSeq:message.last,formPatch:{},targetRevision:thread.targetRevision})
 assert.equal(completed.status,200)
 assert.equal(completed.body.rounds[0].reason,'REQUESTED')
 assert.equal(proposals,1)
 const stage=(await get('stage',target)).body
 assert.ok(stage.diff?.approved)
 const applied=await post('patches',{...target,action:'patch',revision:graph.graph.revision,pin:stage.diff.digest})
 assert.equal(applied.status,200,JSON.stringify(applied.body))
 assert.equal(applied.body.revision,2)
 assert.equal(applied.body.reviewed,false)
})

test('thread index reports durable completion rounds',async t=>{
 const {post,get,client}=setup(t)
 const {projectId,versionId}=await scope(client)
 const thread=(await post('threads',{kind:'DAG',projectId,versionId,phase:'requirements'})).body
 const path='threads/'+thread.id
 const message=(await post(path+'/messages',{after:0,message:{schemaVersion:1,clientMessageId:'one',event:{kind:'text',text:'note'}}})).body
 const done=await post(path+'/complete',{commandId:'done',expectedRevision:message.revision,expectedCheckpoint:0,throughSeq:1,formPatch:{},targetRevision:thread.targetRevision})
 assert.equal(done.status,200)
 const index=(await get('thread-index',{})).body
 assert.equal(index.items[0].rounds,1)
})
