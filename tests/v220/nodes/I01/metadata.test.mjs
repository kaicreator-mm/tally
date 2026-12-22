import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {registerMigrations,registerRoutes,bindWorkflow} from '../../../../apps/tally-host/src/routes/index.ts'
import {createNew} from '../../../../apps/tally-host/src/storage/index.ts'
import {proposePhase} from '../../../../packages/tally-engineering-business/src/phase-plans/index.ts'
import {ready,KEEP} from '../B02/fixtures.mjs'
import {browser,ORIGIN,PASSWORD} from '../H01/fixtures.mjs'

const criteria=await ready(),baseline='b'.repeat(40),REPO_ID=101,REPO='team/orders'

function setup(t,services={}){
 const directory=mkdtempSync(join(tmpdir(),'tally-metadata-'))
 const {store}=createNew({directory,namespace:'tally',migrations:registerMigrations()})
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true,maxRetries:50,retryDelay:50})})
 const host=registerRoutes(store,{origin:ORIGIN,...services}),client=browser(host)
 const post=(path,body)=>client.send('POST','/api/v1/'+path,body)
 const get=(path,query)=>host.handle({method:'GET',path:'/api/v1/'+path,cookie:client.cookie,query})
 return {store,host,client,post,get}
}

function plannerServices(scope,actor,rights,goal='restore snapshot'){
 const facts={...scope,actor,head:baseline,repo:REPO,repoId:REPO_ID,rights,policyRevision:1,
  upstream:[],unresolved:[],active:[],later:[],qualified:false,mutationApproved:null}
 const policy={revision:1,baseline,builder:'builder',reviewer:'reviewer',required:['snapshot'],
  factRefs:[criteria.criteria[0].proofs[0].ref],facts:{options:[KEEP]},readiness:{ready:true,verdict:{kind:'ready',readOnly:false}},
  profiles:[{mode:'agent',adapterId:'codex',profileRevision:1,capabilities:['document'],writeSet:[]}]}
 const target={projectId:scope.projectId,versionId:scope.versionId}
 const phase=()=>[{kind:'fix',goal,phase:scope.phase,criteria:{...criteria,target}},policy,[]]
 const source=()=>({documents:[],blueprints:[],proposals:proposePhase(...phase()).actions})
 return {phase,rules:()=>({exit:'PRD'}),planner:[()=>facts,source,{start(){throw Error('unexpected external write')}}]}
}

function seedPlan(store,scope){
 const workflow=(actor,rights)=>bindWorkflow(store,null,{actor,...scope},plannerServices(scope,actor,rights))
 // Draft, independent review, approval and freeze through the real planner.
 const author=workflow('author',['read','draft'])
 const draft=author.propose()
 const first=author.planner.draftGraph(draft.graph,plannerServices(scope,'author',['read','draft']).rules())
 const reviewer=workflow('reviewer',['read','review'])
 const reviewed=reviewer.planner.review(first.digest,'independent review')
 const approver=workflow('approver',['read','approve','freeze'])
 const approved=approver.planner.approve(reviewed.digest,'approved')
 const frozen=approver.planner.freezeGraph(approved.digest)
 return {first,frozen}
}

async function login(client,prefix='c'){
 const session=await client.send('POST','/api/v1/session',{name:'alice',password:PASSWORD,firstRun:true})
 const actor=session.body.session.accountId
 const projectId=(await client.command('/api/v1/projects',{commandId:prefix+'p',scope:{kind:'GLOBAL'},action:'createProject',payload:{name:'Orders'}})).body.evidenceRefs[0]
 const versionId=(await client.command('/api/v1/projects/'+projectId+'/versions',{commandId:prefix+'v',
  scope:{kind:'PROJECT',projectId,versionId:null},action:'createVersion',payload:{canonicalVersion:'2.2'}})).body.evidenceRefs[0]
 return {actor,projectId,versionId}
}

test('tasks rows and thread views carry real planner node goals, preview gaps and catalog names',async t=>{
 let projectId,versionId
 const {store,post,get,client}=setup(t,{
  workflows:ctx=>{
   if(ctx.projectId!==projectId||ctx.versionId!==versionId||ctx.phase!=='requirements')return null
   return plannerServices(ctx,ctx.actor,['read'])
  }
 })
 const scoped=await login(client)
 projectId=scoped.projectId;versionId=scoped.versionId
 const scope={projectId,versionId,phase:'requirements'}
 const seeded=seedPlan(store,scope)
 const node=seeded.first.graph.nodes[0]
 const taskThread=(await post('threads',{kind:'TASK',key:node.key})).body
 const path='threads/'+taskThread.id
 const message=(await post(path+'/messages',{after:0,message:{schemaVersion:1,clientMessageId:'one',event:{kind:'text',text:'run it'}}})).body
 const done=await post(path+'/complete',{commandId:'done',expectedRevision:message.revision,expectedCheckpoint:0,
  throughSeq:message.last,formPatch:{},targetRevision:taskThread.targetRevision})
 assert.equal(done.status,200,JSON.stringify(done.body))
 const tasks=await get('tasks',{})
 assert.equal(tasks.status,200)
 assert.equal(tasks.body.data.length,1)
 assert.equal(tasks.body.data[0].key.taskId,node.key.taskId)
 assert.equal(tasks.body.data[0].name,node.goal)
 assert.equal(tasks.body.data[0].waitingReason,'RUN_AUTHORITY')
 // The thread view and index carry the same real names, and the DAG thread has no taskName.
 const index=await get('thread-index',{})
 assert.equal(index.status,200)
 const taskRow=index.body.items.find(item=>item.id===taskThread.id)
 assert.equal(taskRow.projectName,'Orders')
 assert.equal(taskRow.canonicalVersion,'2.2')
 assert.equal(taskRow.taskName,node.goal)
 const threadView=await client.send('GET','/api/v1/'+path)
 assert.equal(threadView.status,200)
 assert.equal(threadView.body.projectName,'Orders')
 assert.equal(threadView.body.canonicalVersion,'2.2')
 assert.equal(threadView.body.taskName,node.goal)
 const dag=(await post('threads',{kind:'DAG',...scope})).body
 assert.equal(dag.projectName,'Orders')
 assert.equal(dag.canonicalVersion,'2.2')
 assert.equal('taskName' in dag,false)
 const dagIndex=(await get('thread-index',{})).body.items.find(item=>item.id===dag.id)
 assert.equal(dagIndex.projectName,'Orders')
 assert.equal('taskName' in dagIndex,false)
})

test('without a planner, task rows and thread views omit names instead of inventing them',async t=>{
 const {store,post,get,client}=setup(t)
 const scoped=await login(client)
 const scope={projectId:scoped.projectId,versionId:scoped.versionId,phase:'requirements'}
 // A real plan exists in storage, but this host exposes no workflow provider to the routes.
 const seeded=seedPlan(store,scope)
 const node=seeded.first.graph.nodes[0]
 const thread=(await post('threads',{kind:'TASK',key:node.key})).body
 const path='threads/'+thread.id
 const message=(await post(path+'/messages',{after:0,message:{schemaVersion:1,clientMessageId:'one',event:{kind:'text',text:'run it'}}})).body
 assert.equal((await post(path+'/complete',{commandId:'done',expectedRevision:message.revision,expectedCheckpoint:0,
  throughSeq:1,formPatch:{},targetRevision:thread.targetRevision})).status,200)
 const tasks=(await get('tasks',{})).body.data
 assert.equal(tasks.length,1)
 assert.equal('name' in tasks[0],false)
 assert.equal('waitingReason' in tasks[0],false)
 const item=(await get('thread-index',{})).body.items.find(row=>row.id===thread.id)
 assert.equal(item.projectName,'Orders')
 assert.equal(item.canonicalVersion,'2.2')
 assert.equal('taskName' in item,false)
 const view=await client.send('GET','/api/v1/'+path)
 assert.equal(view.body.projectName,'Orders')
 assert.equal(view.body.canonicalVersion,'2.2')
 assert.equal('taskName' in view.body,false)
})
