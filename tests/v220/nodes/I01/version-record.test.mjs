import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {registerMigrations,registerRoutes} from '../../../../apps/tally-host/src/routes/index.ts'
import {bindWorkflow} from '../../../../apps/tally-host/src/routes/workflow.ts'
import {createNew} from '../../../../apps/tally-host/src/storage/index.ts'
import {proposePhase} from '../../../../packages/tally-engineering-business/src/phase-plans/index.ts'
import {ready,KEEP} from '../B02/fixtures.mjs'
import {browser,ORIGIN,PASSWORD} from '../H01/fixtures.mjs'

const criteria=await ready(),baseline='b'.repeat(40),REPO_ID=101,REPO='team/orders'
const reply=(scope,value)=>({scope,value})

function setup(t,services={}){
 const directory=mkdtempSync(join(tmpdir(),'tally-version-record-'))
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
 return {facts,services:{phase,rules:()=>({exit:'PRD'}),planner:[()=>facts,source,{start(){throw Error('unexpected external write')}}]}}
}

function workflow(store,scope,actor,rights){
 const built=plannerServices(scope,actor,rights)
 return bindWorkflow(store,null,{actor,...scope},built.services)
}

function seedPlan(store,scope){
 const author=workflow(store,scope,'author',['read','draft'])
 const draft=author.propose()
 assert.ok(draft.graph)
 const first=author.planner.draftGraph(draft.graph,plannerServices(scope,'author',['read','draft']).services.rules())
 const reviewer=workflow(store,scope,'reviewer',['read','review'])
 const reviewed=reviewer.planner.review(first.digest,'independent review')
 const approver=workflow(store,scope,'approver',['read','approve','freeze'])
 const approved=approver.planner.approve(reviewed.digest,'approved')
 const frozen=approver.planner.freezeGraph(approved.digest)
 return {first,reviewed,approved,frozen}
}

async function login(client,commandPrefix='c'){
 const session=await client.send('POST','/api/v1/session',{name:'alice',password:PASSWORD,firstRun:true})
 const actor=session.body.session.accountId
 const projectId=(await client.command('/api/v1/projects',{commandId:commandPrefix+'p',scope:{kind:'GLOBAL'},action:'createProject',payload:{name:'Orders'}})).body.evidenceRefs[0]
 const versionId=(await client.command('/api/v1/projects/'+projectId+'/versions',{commandId:commandPrefix+'v',
  scope:{kind:'PROJECT',projectId,versionId:null},action:'createVersion',payload:{canonicalVersion:'2.2'}})).body.evidenceRefs[0]
 return {actor,projectId,versionId}
}

test('version record returns real goal, plan progress, immutable snapshots, chat fallback and provider runtime',async t=>{
 let projectId,versionId
 const runtimeHistory=[{source:'release',decision:'switch',actor:'ops',time:'2026-12-22T00:00:00.000Z'}]
 const release={candidate:'candidate-1',tree:'tree',artifact:'artifact',report:'report',target:'prod',baseline:'v2.1',
  eligible:true,independent:true,staged:true,conflict:false,unknown:false,permit:null,effects:['switch']}
 const {store,post,get,client}=setup(t,{
  workflows:ctx=>{
   if(ctx.projectId!==projectId||ctx.versionId!==versionId||ctx.phase!=='requirements')return null
   return plannerServices(ctx,ctx.actor,['read']).services
  },
  runtime:scope=>reply(scope,{runtime:{live:'v2.2',checks:[{id:'api',healthy:true}]},history:runtimeHistory,release})
 })
 const scoped=await login(client)
 projectId=scoped.projectId;versionId=scoped.versionId
 const goal='restore snapshot',acceptance='all rows restored'
 assert.equal((await post('project-detail',{projectId,versionId,content:goal,acceptance})).status,200)
 const seeded=seedPlan(store,{projectId,versionId,phase:'requirements'})
 assert.equal(seeded.first.seq,1);assert.equal(seeded.reviewed.seq,2)
 assert.equal(seeded.approved.seq,3);assert.equal(seeded.frozen.seq,4)
 const thread=(await post('threads',{kind:'DAG',projectId,versionId,phase:'testing'})).body
 const path='threads/'+thread.id
 const message=(await post(path+'/messages',{after:0,message:{schemaVersion:1,clientMessageId:'one',event:{kind:'text',text:'note'}}})).body
 const complete=await post(path+'/complete',{commandId:'done',expectedRevision:message.revision,expectedCheckpoint:0,
  throughSeq:1,formPatch:{},targetRevision:thread.targetRevision})
 assert.equal(complete.status,200)
 const response=await get('version-record',{projectId,versionId})
 assert.equal(response.status,200,JSON.stringify(response.body))
 const body=response.body
 assert.equal(body.projectId,projectId);assert.equal(body.versionId,versionId)
 assert.equal(body.project,'Orders');assert.equal(body.version,'2.2');assert.equal(body.goal,goal)
 assert.equal(body.acceptance,acceptance)
 assert.deepEqual(body.phases.map(x=>x.phase),['requirements','architecture','implementation','testing','operations'])
 const requirements=body.phases.find(x=>x.phase==='requirements')
 assert.equal(requirements.source,'plan')
 assert.deepEqual(requirements.plan,{seq:4,revision:1,digest:seeded.first.digest,state:'FROZEN',tasks:seeded.first.graph.nodes.length})
 assert.deepEqual(requirements.chat,{rounds:0,messages:0,checkpoint:0})
 const testing=body.phases.find(x=>x.phase==='testing')
 assert.equal(testing.source,'chat');assert.equal(testing.plan,null)
 assert.deepEqual(testing.chat,{rounds:1,messages:1,checkpoint:1})
 assert.equal(body.snapshots.truncated,false)
 assert.equal(body.snapshots.perPhaseLimit,10)
 assert.deepEqual(body.snapshots.items.map(x=>[x.phase,x.seq,x.state,x.revision]),
  [['requirements',1,'DRAFT',1],['requirements',2,'REVIEWED',1],['requirements',3,'APPROVED',1],['requirements',4,'FROZEN',1]])
 assert.deepEqual(body.snapshots.items[0].graph,seeded.first.graph)
 assert.equal(body.snapshots.items[0].digest,seeded.first.digest)
 assert.equal(body.snapshots.items[0].review,null)
 assert.deepEqual(body.snapshots.items[3].approval,{actor:'approver',reason:'approved'})
 assert.equal(body.snapshots.items[3].graph.nodes.length,seeded.first.graph.nodes.length)
 assert.deepEqual(body.runtime,{available:true,live:'v2.2',checks:[{id:'api',healthy:true}],
  history:runtimeHistory,release})
})

test('version record enforces authentication, scope and read-only access without calling providers',async t=>{
 const calls={workflows:0,runtime:0}
 const {post,get,host,client}=setup(t,{
  workflows:()=>{calls.workflows++;return null},
  runtime:scope=>{calls.runtime++;return reply(scope,{runtime:{live:'v1',checks:[]},history:[],release:{candidate:null,tree:'',artifact:'',report:'',target:'',baseline:'',eligible:false,independent:false,staged:false,conflict:false,unknown:false,permit:null,effects:[]}})}
 })
 const first=await login(client,'a')
 const secondProjectId=(await client.command('/api/v1/projects',{commandId:'bp',scope:{kind:'GLOBAL'},action:'createProject',payload:{name:'Other'}})).body.evidenceRefs[0]
 const secondVersionId=(await client.command('/api/v1/projects/'+secondProjectId+'/versions',{commandId:'bv',
  scope:{kind:'PROJECT',projectId:secondProjectId,versionId:null},action:'createVersion',payload:{canonicalVersion:'9.9'}})).body.evidenceRefs[0]
 const unauth=await host.handle({method:'GET',path:'/api/v1/version-record',query:{projectId:first.projectId,versionId:first.versionId}})
 assert.equal(unauth.status,401)
 assert.equal((await get('version-record',{projectId:first.projectId})).status,422)
 assert.equal((await get('version-record',{versionId:first.versionId})).status,422)
 assert.equal((await get('version-record',{projectId:'',versionId:first.versionId})).status,422)
 assert.equal((await get('version-record',{projectId:'unknown',versionId:first.versionId})).status,403)
 assert.equal((await get('version-record',{projectId:secondProjectId,versionId:first.versionId})).status,404)
 assert.equal((await get('version-record',{projectId:first.projectId,versionId:secondVersionId})).status,404)
 const write=await post('version-record',{projectId:first.projectId,versionId:first.versionId})
 assert.equal(write.status,404)
 assert.deepEqual(calls,{workflows:0,runtime:0})
})

test('version record marks snapshot sequence gaps as incomplete history',async t=>{
 let projectId,versionId
 const {store,post,get,client}=setup(t,{workflows:ctx=>{
  if(ctx.projectId!==projectId||ctx.versionId!==versionId||ctx.phase!=='requirements')return null
  return plannerServices(ctx,ctx.actor,['read']).services
 }})
 const scoped=await login(client,'g')
 projectId=scoped.projectId;versionId=scoped.versionId
 seedPlan(store,{projectId,versionId,phase:'requirements'})
 const changed=store.transact(store.snapshot().revision,tx=>{
  for(let seq=4;seq>=2;seq--)tx.run("UPDATE plan_events SET seq=?,record=json_set(record,'$.seq',?) WHERE seq=?",[seq+1,seq+1,seq])
 })
 assert.equal(changed.kind,'applied')
 assert.deepEqual(store.select('SELECT seq FROM plan_events ORDER BY seq',[],10).map(x=>x.seq),[1,3,4,5])
 const response=await get('version-record',{projectId,versionId})
 assert.equal(response.status,200,JSON.stringify(response.body))
 assert.equal(response.body.snapshots.truncated,true,JSON.stringify(response.body.snapshots))
 assert.deepEqual(response.body.snapshots.items.map(x=>x.seq),[1,3,4,5])
})

test('version record returns the latest bounded snapshots rather than the oldest page',async t=>{
 let projectId,versionId
 const {store,post,get,client}=setup(t,{workflows:ctx=>{
  if(ctx.projectId!==projectId||ctx.versionId!==versionId||ctx.phase!=='requirements')return null
  return plannerServices(ctx,ctx.actor,['read']).services
 }})
 const scoped=await login(client,'l')
 projectId=scoped.projectId;versionId=scoped.versionId
 seedPlan(store,{projectId,versionId,phase:'requirements'})
 const changed=store.transact(store.snapshot().revision,tx=>{
  const first=tx.get('SELECT scope,record FROM plan_events WHERE seq=1',[])
  for(let seq=5;seq<=12;seq++)tx.run("INSERT INTO plan_events VALUES(?,?,?)",[first.scope,seq,
   JSON.stringify({...JSON.parse(first.record),seq,digest:'latest-'+seq})])
 })
 assert.equal(changed.kind,'applied')
 const response=await get('version-record',{projectId,versionId})
 assert.equal(response.status,200,JSON.stringify(response.body))
 assert.equal(response.body.snapshots.truncated,true)
 assert.deepEqual(response.body.snapshots.items.map(x=>x.seq),[3,4,5,6,7,8,9,10,11,12])
 assert.equal(response.body.snapshots.items.at(-1).digest,'latest-12')
})

test('version record without providers exposes durable chat counts and no fabricated releases or snapshots',async t=>{
 const {post,get,client}=setup(t)
 const {projectId,versionId}=await login(client,'n')
 const goal='restore rows'
 assert.equal((await post('project-detail',{projectId,versionId,content:goal})).status,200)
 const thread=(await post('threads',{kind:'DAG',projectId,versionId,phase:'requirements'})).body
 const path='threads/'+thread.id
 const message=(await post(path+'/messages',{after:0,message:{schemaVersion:1,clientMessageId:'a',event:{kind:'text',text:goal}}})).body
 const complete=await post(path+'/complete',{commandId:'done',expectedRevision:message.revision,expectedCheckpoint:0,
  throughSeq:1,formPatch:{},targetRevision:thread.targetRevision})
 assert.equal(complete.status,200)
 const response=await get('version-record',{projectId,versionId})
 assert.equal(response.status,200,JSON.stringify(response.body))
 const body=response.body
 assert.equal(body.project,'Orders');assert.equal(body.version,'2.2');assert.equal(body.goal,goal)
 assert.equal(body.acceptance,null)
 assert.deepEqual(body.phases.map(x=>x.phase),['requirements','architecture','implementation','testing','operations'])
 assert.ok(body.phases.every(x=>x.source==='chat'&&x.plan===null))
 assert.deepEqual(body.phases[0].chat,{rounds:1,messages:1,checkpoint:1})
 assert.deepEqual(body.phases[1].chat,{rounds:0,messages:0,checkpoint:0})
 assert.deepEqual(body.snapshots,{items:[],perPhaseLimit:10,truncated:false})
 assert.equal(body.runtime,null)
 assert.equal(JSON.stringify(body).includes('demo'),false)
})
