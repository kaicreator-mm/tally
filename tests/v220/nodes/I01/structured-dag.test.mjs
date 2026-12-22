import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {registerMigrations,registerRoutes} from '../../../../apps/tally-host/src/routes/index.ts'
import {createPlanner} from '../../../../apps/tally-host/src/planning/index.ts'
import {createNew} from '../../../../apps/tally-host/src/storage/index.ts'
import {applyPatch,graphDigest} from '../../../../packages/tally-engineering-business/src/impact/index.ts'
import {browser,ORIGIN,PASSWORD} from '../H01/fixtures.mjs'

const reply=(scope,value)=>({scope,value})

function setup(t,services={}){
 const directory=mkdtempSync(join(tmpdir(),'tally-structured-dag-'))
 const {store}=createNew({directory,namespace:'tally',migrations:registerMigrations()})
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true,maxRetries:50,retryDelay:50})})
 const host=registerRoutes(store,{origin:ORIGIN,...services}),client=browser(host)
 const post=(path,body)=>client.send('POST','/api/v1/'+path,body)
 const get=(path,query)=>host.handle({method:'GET',path:'/api/v1/'+path,cookie:client.cookie,query})
 return {store,host,client,post,get}
}

async function login(client,prefix='s'){
 const session=await client.send('POST','/api/v1/session',{name:'alice',password:PASSWORD,firstRun:true})
 const actor=session.body.session.accountId
 const projectId=(await client.command('/api/v1/projects',{commandId:prefix+'p',scope:{kind:'GLOBAL'},action:'createProject',payload:{name:'Orders'}})).body.evidenceRefs[0]
 const versionId=(await client.command('/api/v1/projects/'+projectId+'/versions',{commandId:prefix+'v',
  scope:{kind:'PROJECT',projectId,versionId:null},action:'createVersion',payload:{canonicalVersion:'2.2'}})).body.evidenceRefs[0]
 return {actor,projectId,versionId}
}

function graphFor(scope){
 const key=taskId=>({...scope,taskId})
 const n=(id,...parents)=>({key:key(id),goal:'goal-'+id,rev:1,dependsOn:parents.map(key),inputs:[],criteria:['observe'],
  expected:['artifact-'+id],executor:{mode:'agent',adapterId:'codex',profileRevision:1,capabilities:['edit'],writeSet:['src/'+id]}})
 return {...scope,revision:1,policyRevision:1,upstreamDigests:['c'.repeat(64)],nodes:[n('D1'),n('D2'),n('IT','D1','D2')]}
}

function patchFor(form,scope){
 const key=taskId=>({...scope,taskId})
 const target=String(form.target??'').trim()
 switch(form.action){
  case 'reviseGoal':return {op:'reviseGoal',key:key(target),goal:form.check?form.goal+' · '+form.check:form.goal}
  case 'remove':return {op:'remove',key:key(target)}
  case 'setDependencies':return {op:'setDependencies',key:key(target),
   dependsOn:String(form.dependencies??'').split(',').map(x=>x.trim()).filter(Boolean).map(key)}
  case 'splitTask':return {op:'splitTask',key:key(target),children:[{taskId:String(form.name),goal:String(form.goal)}]}
  default:throw Error('UNSUPPORTED '+form.action)
 }
}

async function seeded(t,{freeze=false,proposePatch,specs}={}){
 let state=null
 const hostState={}
 const {store,client,post,get}=setup(t,{
  workflows:ctx=>{
   if(!state||ctx.projectId!==state.scope.projectId||ctx.versionId!==state.scope.versionId||ctx.phase!=='implementation')return null
   if(ctx.actor!==state.actor)return null
   return {phase:()=>[],rules:()=>({exit:'IT'}),planner:[()=>state.facts,()=>state.source,{}],...(specs?{specs:change=>specs(change,state)}:{})}
  },
  proposePatch:proposePatch?((signed,window)=>proposePatch(signed,window,state)):undefined
 })
 const scoped=await login(client)
 const scope={projectId:scoped.projectId,versionId:scoped.versionId,phase:'implementation'}
 const facts={...scope,repo:'team/isolated',repoId:101,actor:scoped.actor,head:'a'.repeat(40),
  rights:['read','draft','review','approve','freeze','revise','requestReview','publish'],
  policyRevision:1,upstream:['c'.repeat(64)],unresolved:[],active:[],later:['testing'],
  mutationApproved:null,qualified:false}
 const source={documents:['Product','L2'],proposals:[],blueprints:[]}
 const graph=graphFor(scope)
 const planner=createPlanner(store,()=>facts,()=>source,{})
 // Freeze the two input documents with separate test personas (not production accounts).
 for(const kind of ['Product','L2']){
  facts.actor=scoped.actor
  const first=planner.docs.decide(kind,0,'revise','example',{kind,revision:1,content:'observe both directions',
   sources:['scenario'],criteria:['no replay'],head:facts.head})
  facts.actor='fixture-review'
  const requested=planner.docs.decide(kind,1,'requestReview','ready',first.digest)
  facts.actor='fixture-owner'
  planner.docs.decide(kind,2,'review','matched',first.digest)
  planner.docs.decide(kind,3,'approve','test only',first.digest)
  planner.docs.decide(kind,4,'freeze','test only',first.digest)
  void requested
 }
 facts.actor=scoped.actor
 const draft=planner.draftGraph(graph,{exit:'IT'})
 if(freeze){
  facts.actor='fixture-review'
  const reviewed=planner.review(draft.digest,'independent review')
  facts.actor='fixture-owner'
  const approved=planner.approve(reviewed.digest,'approved')
  planner.freezeGraph(approved.digest)
  facts.actor=scoped.actor
 }
 state={scope,facts,source,planner,draft,graph,actor:scoped.actor,scoped}
 Object.assign(hostState,state)
 async function sendForm(thread,fields,clientMessageId,commandId){
  const path='threads/'+thread.id
  const message=await post(path+'/messages',{after:thread.last,message:{schemaVersion:1,clientMessageId,event:{kind:'form',formPatch:fields}}})
  assert.equal(message.status,200,JSON.stringify(message.body))
  const complete=await post(path+'/complete',{commandId,expectedRevision:message.body.revision,
   expectedCheckpoint:message.body.checkpoint,throughSeq:message.body.last,formPatch:{},targetRevision:message.body.targetRevision})
  return {message:message.body,complete:complete.body,status:complete.status}
 }
 async function apply(){
  const stage=(await get('stage',scope)).body
  assert.ok(stage?.diff,JSON.stringify(stage))
  const applied=await post('patches',{...scope,action:'patch',revision:stage.graph.revision,pin:stage.diff.digest})
  return {stage,applied}
 }
 return {store,client,post,get,scope,facts,source,planner,draft,graph,state,sendForm,apply}
}

const FULL_FIELDS={action:'reviseGoal',target:'D1',dependencies:'',goal:'revised goal',name:'',check:'criterion',
 agent:'codex',code:'x=1',reason:'why'}

test('planned graph nodes appear in the workbench without fabricating attempts or outbox requests',async t=>{
 const ctx=await seeded(t)
 const response=await ctx.get('tasks',{})
 assert.equal(response.status,200,JSON.stringify(response.body))
 assert.equal(response.body.data.length,3)
 assert.ok(response.body.data.every(row=>row.status==='REQUESTED'&&row.attempts===0&&row.startedAt===null&&row.completedAt===null))
 assert.deepEqual(response.body.data.map(row=>row.key.taskId).sort(),['D1','D2','IT'])
 const detail=await ctx.get('tasks/D1',ctx.scope)
 assert.equal(detail.status,200,JSON.stringify(detail.body))
 assert.equal(detail.body.status,'DRAFT')
 assert.equal(detail.body.planning.reviewed,false)
 assert.equal(ctx.store.select('SELECT request FROM chat_outbox',[],10).length,0)
 const count=await ctx.get('task-count',{})
 assert.equal(count.status,200)
 assert.equal(count.body.total,3)
})

test('without a trusted provider the DAG thread keeps the generic notes fields only',async t=>{
 const {post,client}=setup(t)
 const {projectId,versionId}=await login(client,'n')
 const thread=await post('threads',{kind:'DAG',projectId,versionId,phase:'implementation'})
 assert.equal(thread.status,200,JSON.stringify(thread.body))
 assert.deepEqual(thread.body.fields.map(f=>f.name),['goal','format','reason','notes'])
 assert.equal(thread.body.fields.some(f=>'options' in f),false)
})

test('trusted workflows+proposePatch exposes structured DAG fields with meaningful action options',async t=>{
 const seen=[]
 const ctx=await seeded(t,{proposePatch:(signed,window)=>{
  seen.push({form:structuredClone(window.form),items:window.items.length,digest:window.intervalDigest,signed})
  return {revision:signed.revision,intervalDigest:window.intervalDigest,patch:patchFor(window.form,ctx.scope)}
 }})
 const thread=await ctx.post('threads',{kind:'DAG',...ctx.scope})
 assert.equal(thread.status,200,JSON.stringify(thread.body))
 const fields=thread.body.fields
 const names=fields.map(f=>f.name)
 for(const name of ['action','target','dependencies','goal','name','check','agent','code','reason','notes'])
  assert.ok(names.includes(name),'missing field '+name)
 const action=fields.find(f=>f.name==='action')
 assert.ok(Array.isArray(action.options)&&action.options.length>=4)
 for(const op of ['reviseGoal','setDependencies','splitTask','remove'])assert.ok(action.options.includes(op),op)
 const sent=await ctx.sendForm(thread.body,FULL_FIELDS,'structured-1','round-1')
 assert.equal(sent.status,200,JSON.stringify(sent.complete))
 assert.equal(sent.complete.rounds.length,1)
 assert.equal(sent.complete.rounds[0].reason,'REQUESTED')
 assert.equal(seen.length,1)
 assert.deepEqual(seen[0].form,FULL_FIELDS)
 assert.equal(seen[0].items,1)
 assert.equal(seen[0].signed.intervalDigest,seen[0].digest)
 const original=JSON.stringify(ctx.planner.read().graph)
 const {applied}=await ctx.apply()
 assert.equal(applied.status,200,JSON.stringify(applied.body))
 assert.equal(applied.body.revision,2)
 const plan=ctx.planner.read()
 assert.equal(plan.graph.revision,2)
 assert.equal(plan.graph.nodes.find(n=>n.key.taskId==='D1').goal,'revised goal · criterion')
 assert.equal(JSON.stringify(ctx.planner.read(1).graph),original)
})

test('revise/delete/setDependencies apply through the trusted proposal path and preserve prior snapshots',async t=>{
 const cases=[
  {name:'revise',fields:{...FULL_FIELDS,action:'reviseGoal',target:'D1',goal:'new goal',check:'done'},
   check:plan=>plan.graph.nodes.find(n=>n.key.taskId==='D1').goal==='new goal · done'},
  {name:'delete',fields:{...FULL_FIELDS,action:'remove',target:'D1'},
   check:plan=>!plan.graph.nodes.some(n=>n.key.taskId==='D1')&&
    JSON.stringify(plan.graph.nodes.find(n=>n.key.taskId==='IT').dependsOn.map(k=>k.taskId))===JSON.stringify(['D2'])},
  {name:'dependencies',fields:{...FULL_FIELDS,action:'setDependencies',target:'D2',dependencies:'D1'},
   check:plan=>JSON.stringify(plan.graph.nodes.find(n=>n.key.taskId==='D2').dependsOn.map(k=>k.taskId))===JSON.stringify(['D1'])}
 ]
 for(const item of cases){
  const seen=[]
  const ctx=await seeded(t,{proposePatch:(signed,window)=>{
   seen.push(structuredClone(window.form))
   return {revision:signed.revision,intervalDigest:window.intervalDigest,patch:patchFor(window.form,ctx.scope)}
  }})
  const thread=(await ctx.post('threads',{kind:'DAG',...ctx.scope})).body
  const sent=await ctx.sendForm(thread,item.fields,'form-'+item.name,'cmd-'+item.name)
  assert.equal(sent.status,200,item.name+' '+JSON.stringify(sent.complete))
  assert.equal(sent.complete.rounds[0].reason,'REQUESTED',item.name)
  assert.deepEqual(seen,[item.fields],item.name)
  const original=JSON.stringify(ctx.planner.read(1).graph)
  const before=ctx.planner.read().seq
  const {stage,applied}=await ctx.apply()
  assert.equal(stage.diff.approved,true,item.name)
  assert.equal(applied.status,200,item.name+' '+JSON.stringify(applied.body))
  assert.equal(applied.body.revision,2,item.name)
  const plan=ctx.planner.read()
  assert.equal(plan.graph.revision,2,item.name)
  assert.equal(plan.seq,before+1,item.name)
  assert.ok(item.check(plan),item.name)
  assert.equal(JSON.stringify(ctx.planner.read(1).graph),original,item.name)
 }
})

test('split and cycle proposals reject without changing the stored graph or consuming approval',async t=>{
 const cases=[
  {name:'split',fields:{...FULL_FIELDS,action:'splitTask',target:'D1',name:'D1a',goal:'split goal',check:'split check'}},
  {name:'cycle',fields:{...FULL_FIELDS,action:'setDependencies',target:'D1',dependencies:'IT'}}
 ]
 for(const item of cases){
  const ctx=await seeded(t,{proposePatch:(signed,window)=>({revision:signed.revision,
   intervalDigest:window.intervalDigest,patch:patchFor(window.form,ctx.scope)})})
  const thread=(await ctx.post('threads',{kind:'DAG',...ctx.scope})).body
  const sent=await ctx.sendForm(thread,item.fields,'form-'+item.name,'cmd-'+item.name)
  assert.equal(sent.status,200,item.name+' '+JSON.stringify(sent.complete))
  assert.equal(sent.complete.rounds[0].reason,'REQUESTED',item.name)
  const before=ctx.planner.read()
  const originalGraph=JSON.stringify(before.graph)
  const {stage,applied}=await ctx.apply()
  assert.equal(stage.diff.approved,true,item.name)
  assert.notEqual(applied.status,200,item.name+' '+JSON.stringify(applied.body))
  const after=ctx.planner.read()
  assert.equal(after.seq,before.seq,item.name)
  assert.equal(after.graph.revision,1,item.name)
  assert.equal(JSON.stringify(after.graph),originalGraph,item.name)
  assert.equal(JSON.stringify(ctx.planner.read(1).graph),originalGraph,item.name)
  const stageAfter=(await ctx.get('stage',ctx.scope)).body
  assert.equal(stageAfter.graph.revision,1,item.name)
  assert.equal(JSON.stringify(stageAfter.graph),originalGraph,item.name)
  assert.equal(ctx.planner.read().review,null,item.name)
  assert.equal(ctx.planner.read().approval,null,item.name)
  assert.equal(ctx.planner.read().frozen,false,item.name)
 }
})

test('successive DAG patches advance targetRevision and preserve each graph revision',async t=>{
 const ctx=await seeded(t,{proposePatch:(signed,window)=>({revision:signed.revision,intervalDigest:window.intervalDigest,patch:patchFor(window.form,ctx.scope)})})
 const thread=(await ctx.post('threads',{kind:'DAG',...ctx.scope})).body
 const first=await ctx.sendForm(thread,{...FULL_FIELDS,action:'reviseGoal',target:'D1',goal:'first-revision'},'seq-1','seq-cmd-1')
 assert.equal(first.status,200,JSON.stringify(first.complete))
 const one=await ctx.apply()
 assert.equal(one.applied.status,200,JSON.stringify(one.applied.body))
 assert.equal(one.applied.body.revision,2)
 const reopened=await ctx.client.send('GET','/api/v1/threads/'+thread.id)
 assert.equal(reopened.body.targetRevision,2)
 const second=await ctx.sendForm(reopened.body,{...FULL_FIELDS,action:'reviseGoal',target:'D2',goal:'second-revision'},'seq-2','seq-cmd-2')
 assert.equal(second.status,200,JSON.stringify(second.complete))
 const two=await ctx.apply()
 assert.equal(two.applied.status,200,JSON.stringify(two.applied.body))
 assert.equal(two.applied.body.revision,3)
 assert.equal(ctx.planner.read().graph.revision,3)
 assert.equal(ctx.planner.read(1).graph.revision,1)
 assert.equal(ctx.planner.read(2).graph.revision,2)
})

test('splitTask applies only with trusted complete node specifications',async t=>{
 const ctx=await seeded(t,{
  proposePatch:(signed,window)=>({revision:signed.revision,intervalDigest:window.intervalDigest,patch:patchFor(window.form,ctx.scope)}),
  specs:(change,state)=>{
   assert.equal(change.op,'splitTask')
   const parent=state.graph.nodes.find(n=>n.key.taskId==='D1')
   return [{...structuredClone(parent),key:{...parent.key,taskId:'D1a'},goal:'split goal',dependsOn:[],expected:['artifact-D1a']}]
  }
 })
 const thread=(await ctx.post('threads',{kind:'DAG',...ctx.scope})).body
 const sent=await ctx.sendForm(thread,{...FULL_FIELDS,action:'splitTask',target:'D1',name:'D1a',goal:'split goal'},'form-split-valid','cmd-split-valid')
 assert.equal(sent.status,200,JSON.stringify(sent.complete))
 const {applied}=await ctx.apply()
 assert.equal(applied.status,200,JSON.stringify(applied.body))
 assert.equal(applied.body.revision,2)
 const plan=ctx.planner.read()
 assert.ok(plan.graph.nodes.some(n=>n.key.taskId==='D1a'&&n.goal==='split goal'))
 assert.deepEqual(plan.graph.nodes.find(n=>n.key.taskId==='D1').dependsOn.map(k=>k.taskId),['D1a'])
 assert.equal(plan.review,null)
 assert.equal(plan.approval,null)
 const reopened=await ctx.client.send('GET','/api/v1/threads/'+thread.id)
 assert.equal(reopened.body.targetRevision,2)
 const removed=await ctx.sendForm(reopened.body,{...FULL_FIELDS,action:'remove',target:'D1a'},'form-remove-child','cmd-remove-child')
 assert.equal(removed.status,200,JSON.stringify(removed.complete))
 const after=await ctx.apply()
 assert.equal(after.applied.status,200,JSON.stringify(after.applied.body))
 assert.equal(after.applied.body.revision,3)
 assert.equal(ctx.planner.read().graph.nodes.some(n=>n.key.taskId==='D1a'),false)
})

test('three DAG proposals only apply the last valid proposal and reset approval',async t=>{
 const seen=[]
 const ctx=await seeded(t,{freeze:true,proposePatch:(signed,window)=>{
  seen.push(structuredClone(window.form))
  return {revision:signed.revision,intervalDigest:window.intervalDigest,patch:patchFor(window.form,ctx.scope)}
 }})
 const frozen=ctx.planner.read()
 assert.equal(frozen.frozen,true)
 assert.ok(frozen.review&&frozen.approval)
 const thread=(await ctx.post('threads',{kind:'DAG',...ctx.scope})).body
 const first=await ctx.sendForm(thread,{...FULL_FIELDS,action:'reviseGoal',target:'D1',goal:'first-edit'},'three-1','three-cmd-1')
 assert.equal(first.status,200,JSON.stringify(first.complete))
 const second=await ctx.sendForm(first.complete,{...FULL_FIELDS,action:'reviseGoal',target:'D2',goal:'second-edit'},'three-2','three-cmd-2')
 assert.equal(second.status,200,JSON.stringify(second.complete))
 const third=await ctx.sendForm(second.complete,{...FULL_FIELDS,action:'reviseGoal',target:'D2',goal:'final-edit'},'three-3','three-cmd-3')
 assert.equal(third.status,200,JSON.stringify(third.complete))
 assert.equal(seen.length,3)
 assert.deepEqual(seen.map(x=>x.goal),['first-edit','second-edit','final-edit'])
 assert.deepEqual(third.complete.rounds.map(r=>r.reason),['REQUESTED','REQUESTED','REQUESTED'])
 const ids=third.complete.rounds.map(r=>r.requestId)
 assert.equal(new Set(ids).size,3)
 const stage=(await ctx.get('stage',ctx.scope)).body
 assert.equal(stage.reviewed,true)
 assert.equal(stage.diff.approved,true)
 assert.equal(stage.diff.changes.length,3)
 assert.ok(stage.diff.changes.some(x=>x.includes('SUPERSEDED '+ids[0])),JSON.stringify(stage.diff.changes))
 assert.ok(stage.diff.changes.some(x=>x.includes('SUPERSEDED '+ids[1])),JSON.stringify(stage.diff.changes))
 assert.equal(JSON.stringify(ctx.planner.read().graph),JSON.stringify(frozen.graph))
 const applied=await ctx.post('patches',{...ctx.scope,action:'patch',revision:stage.graph.revision,pin:stage.diff.digest})
 assert.equal(applied.status,200,JSON.stringify(applied.body))
 assert.equal(applied.body.revision,2)
 assert.equal(applied.body.reviewed,false)
 const plan=ctx.planner.read()
 assert.equal(plan.graph.nodes.find(n=>n.key.taskId==='D1').goal,'goal-D1')
 assert.equal(plan.graph.nodes.find(n=>n.key.taskId==='D2').goal,'final-edit · criterion')
 assert.equal(plan.review,null)
 assert.equal(plan.approval,null)
 assert.equal(plan.frozen,false)
 assert.equal(JSON.stringify(ctx.planner.read(1).graph),JSON.stringify(frozen.graph))
 for(const [id,state] of [[ids[0],'SUPERSEDED'],[ids[1],'SUPERSEDED'],[ids[2],'REVISED']]){
  const row=ctx.store.select('SELECT body FROM dispatch_requests WHERE id=?',[id],1)[0]
  assert.equal(JSON.parse(row.body).state,state,id)
 }
 assert.equal(JSON.parse(ctx.store.select('SELECT body FROM dispatch_requests WHERE id=?',[ids[0]],1)[0].body).reason,ids[2])
 assert.equal(JSON.parse(ctx.store.select('SELECT body FROM dispatch_requests WHERE id=?',[ids[1]],1)[0].body).reason,ids[2])
})

test('business applyPatch splits and edits copied graphs without mutating the original input',()=>{
 const context={projectId:'Atlas',versionId:'2.2',phase:'implementation'}
 const k=taskId=>({...context,taskId})
 const n=(id,...parents)=>({key:k(id),goal:id,rev:1,dependsOn:parents.map(k),inputs:[],criteria:['snapshot'],expected:['artifact-'+id],
  executor:{mode:'agent',adapterId:'codex',profileRevision:1,capabilities:['edit'],writeSet:['src/'+id]}})
 const graph={...context,revision:4,policyRevision:3,upstreamDigests:['a'.repeat(64)],nodes:[
  n('D2'),n('D3'),n('D4'),n('D5','D2'),n('IT','D5','D3','D4')]}
 const rules={expectedRevision:4,baseDigest:graphDigest(graph),exit:'IT',unresolvedEffects:[],later:['testing','operations']}
 const original=JSON.stringify(graph)
 const revise=applyPatch(graph,{op:'reviseGoal',key:k('D2'),goal:'restored'},rules)
 assert.equal(revise.next.revision,5)
 assert.equal(JSON.stringify(graph),original)
 const removed=applyPatch(graph,{op:'remove',key:k('D5')},rules)
 assert.deepEqual(removed.next.nodes.at(-1).dependsOn.map(x=>x.taskId).sort(),['D2','D3','D4'])
 assert.equal(JSON.stringify(graph),original)
 const deps=applyPatch(graph,{op:'setDependencies',key:k('D5'),dependsOn:[k('D2'),k('D3')]},rules)
 assert.deepEqual(deps.next.nodes.find(x=>x.key.taskId==='D5').dependsOn.map(x=>x.taskId),['D2','D3'])
 assert.equal(JSON.stringify(graph),original)
 const child=n('sub');child.executor.writeSet=['src/D2/io']
 const split=applyPatch(graph,{op:'splitTask',key:k('D2'),children:[{taskId:'sub',goal:'save'}]},{...rules,specs:[child]})
 assert.deepEqual(split.next.nodes.find(x=>x.key.taskId==='D2').dependsOn,[k('sub')])
 assert.deepEqual(split.children,[{parent:'D2',child:'sub'}])
 assert.equal(JSON.stringify(graph),original)
 const removedChild=applyPatch(split.next,{op:'remove',key:k('sub')},{...rules,expectedRevision:split.next.revision,
  baseDigest:graphDigest(split.next),children:split.children})
 assert.equal(removedChild.next.nodes.some(n=>n.key.taskId==='sub'),false)
 assert.deepEqual(removedChild.children,[])
 assert.equal(JSON.stringify(graph),original)
 assert.throws(()=>applyPatch(graph,{op:'setDependencies',key:k('D2'),dependsOn:[k('IT')]},rules),/CYCLE|INVALID_GRAPH/)
 assert.equal(JSON.stringify(graph),original)
})
