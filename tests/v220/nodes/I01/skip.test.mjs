import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {registerMigrations,registerRoutes} from '../../../../apps/tally-host/src/routes/index.ts'
import {createNew,openKnown} from '../../../../apps/tally-host/src/storage/index.ts'
import {scryptHasher} from '../../../../apps/tally-host/src/session/index.ts'
import {proposePhase} from '../../../../packages/tally-engineering-business/src/phase-plans/index.ts'
import {ready,KEEP} from '../B02/fixtures.mjs'
import {browser,ORIGIN,PASSWORD} from '../H01/fixtures.mjs'

const criteria=await ready(),REPO='team/orders',REPO_ID=101
const refOf=(over={})=>({kind:'report',refId:'ref-evidence',label:'verified artifact',digest:'e'.repeat(64),
 mediaType:'text/markdown',origin:'host',...over})
const productRef=refOf()
const architectureRef=refOf({refId:'ref-architecture',label:'verified architecture',digest:'f'.repeat(64)})
const opsRef=refOf({kind:'file',refId:'ref-ops-waiver',label:'verified ops waiver',digest:'a'.repeat(64)})
const exec=(mode,capabilities,writeSet=[])=>({mode,adapterId:mode,...(mode==='agent'?{profileRevision:1}:{}),capabilities,writeSet})
const rights=['read','draft','review','approve','freeze','revise','requestReview','publish']

function setup(t,state){
 const directory=mkdtempSync(join(tmpdir(),'tally-skip-routes-'))
 const options={directory,namespace:'tally',migrations:registerMigrations()}
 const opened=createNew(options)
 assert.equal(opened.kind,'opened',JSON.stringify(opened))
 const stores=[opened.store]
 t.after(()=>{for(const store of stores.splice(0))try{store.close()}catch{}
  rmSync(directory,{recursive:true,force:true,maxRetries:50,retryDelay:50})})
 const host=()=>registerRoutes(stores[stores.length-1],{origin:ORIGIN,workflows:provider(state)})
 return {directory,options,stores,store:()=>stores[stores.length-1],host,
  reopen:()=>{stores[stores.length-1].close();stores.pop();const next=openKnown(options)
   assert.equal(next.kind,'opened',JSON.stringify(next));stores.push(next.store);return host()}}
}

function provider(state){
 return ctx=>{
  if(!state||ctx.projectId!==state.projectId||ctx.versionId!==state.versionId)return null
  state.contexts.push(JSON.parse(JSON.stringify(ctx)))
  const cfg=state.phases?.[ctx.phase]??{}
  const outputs=cfg.outputs??[]
  const head=cfg.head??state.head
  const policy={defaultModule:'src/modules',revision:1,baseline:head,builder:'a',reviewer:'b',required:['noDuplicate'],optional:true,
   factRefs:[criteria.criteria[0].proofs[0].ref],facts:{options:[KEEP]},
   readiness:{ready:true,verdict:{kind:'ready',readOnly:false}},
   profiles:[exec('agent',['document','design','code','unit','test-plan','scripts'],['src/modules','scripts/deploy','scripts/rollback']),
    exec('ci',['integration','startup','system','acceptance','staging','cutover','health']),
    exec('human',['review','approve'])]}
  const facts=()=>({...ctx,repo:state.repo??REPO,repoId:state.repoId??REPO_ID,actor:ctx.actor,head,rights:cfg.rights??state.rights??rights,
   policyRevision:1,upstream:cfg.upstream??[],unresolved:[],active:[],later:[],qualified:false,mutationApproved:null})
  const phase=()=>{
   const target={kind:'fix',goal:'restore snapshot',phase:ctx.phase,
    criteria:{...criteria,target:{projectId:state.projectId,versionId:state.versionId}}}
   if(cfg.skip)target.skip={reason:cfg.skip.reason,evidence:cfg.skip.evidence??outputs[0]?.ref??productRef}
   return [target,policy,outputs]
  }
  const source=()=>({documents:[],blueprints:[],proposals:proposePhase(...phase()).actions,
   outputs:cfg.sourceOutputs??outputs})
  const exit={requirements:'PRD',architecture:'ARCH',implementation:'IT',testing:'QA',operations:'HEALTH'}[ctx.phase]
  return {phase,rules:()=>({exit,...(ctx.phase==='operations'?{cutover:'SWITCH',health:['HEALTH']}:{})}),
   planner:[()=>facts(),source,{start(){throw Error('unexpected external write')}}]}
 }
}

async function login(client,commandPrefix='s'){
 const session=await client.send('POST','/api/v1/session',{name:'alice',password:PASSWORD,firstRun:true})
 const actor=session.body.session.accountId
 const projectId=(await client.command('/api/v1/projects',{commandId:commandPrefix+'p',scope:{kind:'GLOBAL'},action:'createProject',payload:{name:'Orders'}})).body.evidenceRefs[0]
 const versionId=(await client.command('/api/v1/projects/'+projectId+'/versions',{commandId:commandPrefix+'v',
  scope:{kind:'PROJECT',projectId,versionId:null},action:'createVersion',payload:{canonicalVersion:'2.2'}})).body.evidenceRefs[0]
 return {actor,projectId,versionId}
}

function seedAccount(store,{accountId,name,hash,projectId,access='write'}){
 const result=store.transact(store.snapshot().revision,tx=>{
  tx.run('INSERT INTO accounts(account_id,name,password_hash,roles,session_epoch,created_at) VALUES (?,?,?,?,?,?)',
   [accountId,name,hash,JSON.stringify(['member']),0,new Date().toISOString()])
  tx.run('INSERT INTO grants VALUES(?,?,?)',[projectId,accountId,access])
 })
 assert.equal(result.kind,'applied')
}

async function addActors(store,host,projectId,client){
 const hash=scryptHasher().hash(PASSWORD)
 seedAccount(store,{accountId:'reviewer',name:'reviewer',hash,projectId})
 seedAccount(store,{accountId:'approver',name:'approver',hash,projectId})
 seedAccount(store,{accountId:'reader',name:'reader',hash,projectId,access:'read'})
 const reviewer=browser(host),approver=browser(host),reader=browser(host)
 assert.equal((await reviewer.send('POST','/api/v1/session',{name:'reviewer',password:PASSWORD})).status,200)
 assert.equal((await approver.send('POST','/api/v1/session',{name:'approver',password:PASSWORD})).status,200)
 assert.equal((await reader.send('POST','/api/v1/session',{name:'reader',password:PASSWORD})).status,200)
 const as=(c,method,path,body)=>{
  const result=c.send(method,'/api/v1/'+path,body)
  return result.then(r=>({...r,body:r.body}))
 }
 return {reviewer,approver,reader,as,alice:client}
}

test('POST plan records a skip, stage returns a distinct skip model, and review/approve work by skip digest',async t=>{
 const state={projectId:'',versionId:'',head:'b'.repeat(40),contexts:[],phases:{}}
 const env=setup(t,state)
 const client=browser(env.host())
 const scoped=await login(client)
 Object.assign(state,{projectId:scoped.projectId,versionId:scoped.versionId})
 state.phases={requirements:{outputs:[{kind:'product',ref:productRef,verified:true}],
  skip:{reason:'沿用已冻结产品文档'}}}
 const actors=await addActors(env.store(),env.host(),scoped.projectId,client)
 const phase='requirements',scope={projectId:scoped.projectId,versionId:scoped.versionId,phase}
 const post=(path,body)=>client.send('POST','/api/v1/'+path,body)
 const get=(path,query)=>env.host().handle({method:'GET',path:'/api/v1/'+path,cookie:client.cookie,query})
 const planned=await post('plan',scope)
 assert.equal(planned.status,200,JSON.stringify(planned.body))
 assert.equal(planned.body.phase,phase)
 assert.equal(planned.body.reason,'沿用已冻结产品文档')
 assert.deepEqual(planned.body.evidence,productRef)
 assert.equal(planned.body.author,scoped.actor)
 assert.equal(planned.body.review,null)
 assert.equal(planned.body.approval,null)
 assert.equal(planned.body.previous,null)
 assert.equal(planned.body.seq,1)
 assert.match(planned.body.digest,/^[a-f0-9]{64}$/)
 assert.equal('graph' in planned.body,false)
 // A second plan cannot silently overwrite the existing skip.
 assert.equal((await post('plan',scope)).status,422)
 assert.equal(env.store().select('SELECT record FROM skip_events',[],10).length,1)
 const stageResponse=await get('stage',scope)
 assert.equal(stageResponse.status,200,JSON.stringify(stageResponse.body))
 const stage=stageResponse.body
 assert.equal(stage.kind,'skip')
 assert.equal(stage.projectId,scoped.projectId)
 assert.equal(stage.versionId,scoped.versionId)
 assert.equal(stage.phase,phase)
 assert.equal(stage.digest,planned.body.digest)
 assert.equal(stage.reason,'沿用已冻结产品文档')
 assert.deepEqual(stage.evidence,productRef)
 assert.equal(stage.review,null)
 assert.equal(stage.approval,null)
 assert.equal(stage.state,'DRAFT')
 assert.equal('graph' in stage,false)
 assert.equal('status' in stage,false)
 assert.equal('diff' in stage,false)
 assert.equal(stage.context,planned.body.context)
 const record=await get('version-record',{projectId:scoped.projectId,versionId:scoped.versionId})
 assert.equal(record.status,200,JSON.stringify(record.body))
 const requirement=record.body.phases.find(x=>x.phase==='requirements')
 assert.equal(requirement.source,'skip')
 assert.equal(requirement.plan,null)
 assert.equal(requirement.skip.digest,planned.body.digest)
 assert.equal(requirement.skip.reason,'沿用已冻结产品文档')
 assert.deepEqual(requirement.skip.evidence,productRef)
 assert.equal(requirement.skip.state,'DRAFT')
 assert.deepEqual(record.body.snapshots.items,[])
 assert.equal(record.body.phases.filter(x=>x.phase!=='requirements').every(x=>x.source==='chat'&&x.plan===null),true)
 // Provider receives the recorded basis/digest on later requests.
 assert.ok(state.contexts.some(ctx=>ctx.phase==='requirements'&&ctx.skip?.digest===planned.body.digest&&
  ctx.skip.reason==='沿用已冻结产品文档'&&ctx.skip.evidence.digest===productRef.digest))
 // Self review, premature approval and freeze are refused by the planner.
 assert.equal((await post('review',{...scope,action:'review',digest:planned.body.digest,reason:'self'})).status,422)
 assert.equal((await actors.approver.send('POST','/api/v1/review',{...scope,action:'approve',digest:planned.body.digest,reason:'early'})).status,422)
 assert.equal((await post('review',{...scope,action:'freeze',digest:planned.body.digest,reason:'no'})).status,422)
 const reviewed=await actors.reviewer.send('POST','/api/v1/review',{...scope,action:'review',digest:planned.body.digest,reason:'independent review'})
 assert.equal(reviewed.status,200,JSON.stringify(reviewed.body))
 assert.equal(reviewed.body.digest,planned.body.digest)
 assert.deepEqual(reviewed.body.review,{actor:'reviewer',reason:'independent review'})
 assert.equal(reviewed.body.approval,null)
 let stageAfter=(await get('stage',scope)).body
 assert.equal(stageAfter.state,'REVIEWED')
 assert.equal(stageAfter.review.actor,'reviewer')
 const approved=await actors.approver.send('POST','/api/v1/review',{...scope,action:'approve',digest:planned.body.digest,reason:'approved'})
 assert.equal(approved.status,200,JSON.stringify(approved.body))
 assert.equal(approved.body.digest,planned.body.digest)
 assert.deepEqual(approved.body.approval,{actor:'approver',reason:'approved'})
 stageAfter=(await get('stage',scope)).body
 assert.equal(stageAfter.state,'APPROVED')
 const recordAfter=(await get('version-record',{projectId:scoped.projectId,versionId:scoped.versionId})).body
 assert.equal(recordAfter.phases.find(x=>x.phase==='requirements').skip.state,'APPROVED')
 assert.equal(recordAfter.phases.find(x=>x.phase==='requirements').skip.review.actor,'reviewer')
 // A later review/approve with a stale or foreign digest never mutates the record.
 assert.equal((await actors.reviewer.send('POST','/api/v1/review',{...scope,action:'review',digest:'f'.repeat(64),reason:'wrong'})).status,422)
})

test('ambiguous repository contexts never share skip metadata across providers',async t=>{
 const state={projectId:'',versionId:'',head:'b'.repeat(40),contexts:[],phases:{}}
 const env=setup(t,state),client=browser(env.host())
 const scoped=await login(client)
 Object.assign(state,{projectId:scoped.projectId,versionId:scoped.versionId})
 state.phases={requirements:{outputs:[{kind:'product',ref:productRef,verified:true}],skip:{reason:'repository specific basis'}}}
 const scope={projectId:scoped.projectId,versionId:scoped.versionId,phase:'requirements'}
 const post=(path,body)=>client.send('POST','/api/v1/'+path,body)
 const first=await post('plan',scope)
 assert.equal(first.status,200,JSON.stringify(first.body))
 Object.assign(state,{repo:'team/other',repoId:202})
 const second=await post('plan',scope)
 assert.equal(second.status,200,JSON.stringify(second.body))
 assert.notEqual(second.body.context,first.body.context)
 const before=state.contexts.length
 const stage=await env.host().handle({method:'GET',path:'/api/v1/stage',cookie:client.cookie,query:scope})
 assert.equal(stage.status,200,JSON.stringify(stage.body))
 assert.equal(stage.body.digest,second.body.digest)
 const later=state.contexts.slice(before)
 assert.ok(later.length>0)
 assert.ok(later.every(ctx=>ctx.skip===undefined&&ctx.upstreamSkips===undefined),JSON.stringify(later))
})

test('skip rejects disallowed phases, missing or unverified evidence, and validates reconfirm input',async t=>{
 const state={projectId:'',versionId:'',head:'b'.repeat(40),contexts:[],phases:{}}
 const env=setup(t,state)
 const client=browser(env.host())
 const scoped=await login(client)
 Object.assign(state,{projectId:scoped.projectId,versionId:scoped.versionId})
 const post=(path,body)=>client.send('POST','/api/v1/'+path,body)
 const get=(path,query)=>env.host().handle({method:'GET',path:'/api/v1/'+path,cookie:client.cookie,query})
 const phase='architecture',scope={projectId:scoped.projectId,versionId:scoped.versionId,phase}
 // proposePhase rejects a skip for implementation before any record exists.
 state.phases={implementation:{outputs:[{kind:'architecture',ref:architectureRef,verified:true}],skip:{reason:'skip impl'}}}
 assert.equal((await post('plan',{...scope,phase:'implementation'})).status,422)
 assert.equal(env.store().select('SELECT record FROM skip_events',[],10).length,0)
 // proposePhase accepts its own verified output, but the planner source has none: recordSkip must refuse.
 state.phases={architecture:{outputs:[{kind:'architecture',ref:architectureRef,verified:true}],
  sourceOutputs:[],skip:{reason:'missing source evidence'}}}
 assert.equal((await post('plan',scope)).status,422)
 assert.equal(env.store().select('SELECT record FROM skip_events',[],10).length,0)
 const empty=(await get('stage',scope)).body
 assert.equal(empty.items,null)
 // An unverified source output is also refused.
 state.phases={architecture:{outputs:[{kind:'architecture',ref:architectureRef,verified:true}],
  sourceOutputs:[{kind:'architecture',ref:architectureRef,verified:false}],skip:{reason:'unverified'}}}
 assert.equal((await post('plan',scope)).status,422)
 assert.equal(env.store().select('SELECT record FROM skip_events',[],10).length,0)
 // Record a real skip, then validate the reconfirm route input and evidence basis.
 state.phases={architecture:{outputs:[{kind:'architecture',ref:architectureRef,verified:true}],
  skip:{reason:'沿用架构'}}}
 const created=await post('plan',scope)
 assert.equal(created.status,200,JSON.stringify(created.body))
 const digest=created.body.digest
 const attempts=[
  {digest:'short'},
  {digest,reason:''},
  {digest,reason:'   '},
  {digest,reason:'x'.repeat(4097)},
  {digest,evidence:{kind:'report',refId:'bad'}},
  {digest,evidence:{...architectureRef,digest:'not-hex'}},
  {digest,extra:'no'},
  {digest,phase:'implementation'},
 ]
 for(const body of attempts)assert.equal((await post('skip-reconfirm',{...scope,...body})).status,422,JSON.stringify(body))
 assert.equal(env.store().select('SELECT record FROM skip_events',[],10).length,1)
 // Withdrawing verified evidence invalidates both reconfirm and review/approve.
 state.phases.architecture.sourceOutputs=[]
 assert.equal((await post('skip-reconfirm',{...scope,digest})).status,422)
 assert.equal((await post('review',{...scope,action:'review',digest,reason:'no evidence'})).status,422)
 assert.equal(env.store().select('SELECT record FROM skip_events',[],10).length,1)
 state.phases.architecture.sourceOutputs=undefined
 // Operations uses its own verified evidence kind.
 state.phases.operations={outputs:[{kind:'ops-waiver',ref:opsRef,verified:true}],skip:{reason:'沿用运维豁免'}}
 const ops=await post('plan',{...scope,phase:'operations'})
 assert.equal(ops.status,200,JSON.stringify(ops.body))
 assert.equal(ops.body.phase,'operations')
 assert.deepEqual(ops.body.evidence,opsRef)
})

test('reconfirm creates a new unapproved record and old digest review/approval cannot be reused',async t=>{
 const state={projectId:'',versionId:'',head:'a'.repeat(40),contexts:[],phases:{}}
 const env=setup(t,state)
 const client=browser(env.host())
 const scoped=await login(client)
 Object.assign(state,{projectId:scoped.projectId,versionId:scoped.versionId})
 state.phases={architecture:{outputs:[{kind:'architecture',ref:architectureRef,verified:true}],skip:{reason:'沿用架构'}}}
 const actors=await addActors(env.store(),env.host(),scoped.projectId,client)
 const phase='architecture',scope={projectId:scoped.projectId,versionId:scoped.versionId,phase}
 const post=(path,body)=>client.send('POST','/api/v1/'+path,body)
 const get=(path,query)=>env.host().handle({method:'GET',path:'/api/v1/'+path,cookie:client.cookie,query})
 const first=await post('plan',scope)
 assert.equal(first.status,200,JSON.stringify(first.body))
 const reviewed=await actors.reviewer.send('POST','/api/v1/review',{...scope,action:'review',digest:first.body.digest,reason:'independent'})
 assert.equal(reviewed.status,200)
 const approved=await actors.approver.send('POST','/api/v1/review',{...scope,action:'approve',digest:first.body.digest,reason:'approved'})
 assert.equal(approved.status,200)
 // Head change makes the old pin stale for review/approve, but reconfirm replaces it at the new pin.
 state.head='c'.repeat(40)
 assert.equal((await actors.reviewer.send('POST','/api/v1/review',{...scope,action:'review',digest:first.body.digest,reason:'stale'})).status,422)
 assert.equal((await post('review',{...scope,action:'approve',digest:first.body.digest,reason:'stale'})).status,422)
 const reconfirmed=await post('skip-reconfirm',{...scope,digest:first.body.digest,reason:'沿用并调整架构'})
 assert.equal(reconfirmed.status,200,JSON.stringify(reconfirmed.body))
 assert.equal(reconfirmed.body.seq,approved.body.seq+1)
 assert.equal(reconfirmed.body.previous,first.body.digest)
 assert.notEqual(reconfirmed.body.digest,first.body.digest)
 assert.equal(reconfirmed.body.reason,'沿用并调整架构')
 assert.deepEqual(reconfirmed.body.evidence,architectureRef)
 assert.equal(reconfirmed.body.author,scoped.actor)
 assert.equal(reconfirmed.body.review,null)
 assert.equal(reconfirmed.body.approval,null)
 const stage=(await get('stage',scope)).body
 assert.equal(stage.kind,'skip')
 assert.equal(stage.digest,reconfirmed.body.digest)
 assert.equal(stage.previous,first.body.digest)
 assert.equal(stage.state,'DRAFT')
 assert.equal(stage.review,null)
 assert.equal(stage.approval,null)
 const record=(await get('version-record',{projectId:scoped.projectId,versionId:scoped.versionId})).body
 const skipPhase=record.phases.find(x=>x.phase==='architecture')
 assert.equal(skipPhase.source,'skip')
 assert.equal(skipPhase.skip.digest,reconfirmed.body.digest)
 assert.equal(skipPhase.skip.state,'DRAFT')
 assert.equal(skipPhase.skip.review,null)
 assert.equal(skipPhase.skip.approval,null)
 // Old digest can no longer be reviewed or approved, and the new record needs fresh independence.
 assert.equal((await actors.reviewer.send('POST','/api/v1/review',{...scope,action:'review',digest:first.body.digest,reason:'old'})).status,422)
 assert.equal((await actors.approver.send('POST','/api/v1/review',{...scope,action:'approve',digest:first.body.digest,reason:'old'})).status,422)
 assert.equal((await post('review',{...scope,action:'review',digest:reconfirmed.body.digest,reason:'self'})).status,422)
 assert.equal((await actors.approver.send('POST','/api/v1/review',{...scope,action:'approve',digest:reconfirmed.body.digest,reason:'premature'})).status,422)
 const freshReview=await actors.reviewer.send('POST','/api/v1/review',{...scope,action:'review',digest:reconfirmed.body.digest,reason:'fresh review'})
 assert.equal(freshReview.status,200,JSON.stringify(freshReview.body))
 assert.equal(freshReview.body.digest,reconfirmed.body.digest)
 const freshApproval=await actors.approver.send('POST','/api/v1/review',{...scope,action:'approve',digest:reconfirmed.body.digest,reason:'fresh approval'})
 assert.equal(freshApproval.status,200,JSON.stringify(freshApproval.body))
 assert.deepEqual(freshApproval.body.approval,{actor:'approver',reason:'fresh approval'})
 // A further reconfirm can change the verified evidence only to another verified output.
 const nextRef=refOf({refId:'ref-architecture-2',label:'new architecture',digest:'d'.repeat(64)})
 state.phases.architecture.outputs.push({kind:'architecture',ref:nextRef,verified:true})
 const latest=await post('skip-reconfirm',{...scope,digest:reconfirmed.body.digest,reason:'new evidence',evidence:nextRef})
 assert.equal(latest.status,200,JSON.stringify(latest.body))
 assert.deepEqual(latest.body.evidence,nextRef)
 assert.equal(latest.body.review,null)
 assert.equal(latest.body.approval,null)
 assert.equal(latest.body.previous,reconfirmed.body.digest)
})

test('skip survives a cold reopen and enforces scope, authentication and read-only access',async t=>{
 const state={projectId:'',versionId:'',head:'b'.repeat(40),contexts:[],phases:{}}
 const env=setup(t,state)
 const client=browser(env.host())
 const scoped=await login(client)
 Object.assign(state,{projectId:scoped.projectId,versionId:scoped.versionId})
 state.phases={requirements:{outputs:[{kind:'product',ref:productRef,verified:true}],skip:{reason:'沿用产品依据'}}}
 const actors=await addActors(env.store(),env.host(),scoped.projectId,client)
 const phase='requirements',scope={projectId:scoped.projectId,versionId:scoped.versionId,phase}
 const post=(path,body)=>client.send('POST','/api/v1/'+path,body)
 const planned=await post('plan',scope)
 assert.equal(planned.status,200,JSON.stringify(planned.body))
 assert.equal((await actors.reviewer.send('POST','/api/v1/review',{...scope,action:'review',digest:planned.body.digest,reason:'independent'})).status,200)
 // Cold reopen keeps both the skip record and its review.
 const host=env.reopen()
 const get=(path,query,cookie=client.cookie)=>host.handle({method:'GET',path:'/api/v1/'+path,cookie,query})
 const reopenedStage=await get('stage',scope)
 assert.equal(reopenedStage.status,200,JSON.stringify(reopenedStage.body))
 assert.equal(reopenedStage.body.kind,'skip')
 assert.equal(reopenedStage.body.digest,planned.body.digest)
 assert.equal(reopenedStage.body.review.actor,'reviewer')
 assert.equal(reopenedStage.body.state,'REVIEWED')
 const reopenedRecord=await get('version-record',{projectId:scoped.projectId,versionId:scoped.versionId})
 assert.equal(reopenedRecord.status,200)
 assert.equal(reopenedRecord.body.phases.find(x=>x.phase==='requirements').source,'skip')
 assert.equal(reopenedRecord.body.phases.find(x=>x.phase==='requirements').skip.review.actor,'reviewer')
 // Unauthenticated, wrong scope and read-only attempts are refused.
 assert.equal((await host.handle({method:'GET',path:'/api/v1/stage',query:scope})).status,401)
 assert.equal((await get('stage',{projectId:'other',versionId:scoped.versionId,phase})).status,403)
 assert.equal((await get('stage',{projectId:scoped.projectId,versionId:'missing',phase})).status,404)
 const reader=browser(host),reopened=browser(host)
 assert.equal((await reader.send('POST','/api/v1/session',{name:'reader',password:PASSWORD})).status,200)
 assert.equal((await reopened.send('POST','/api/v1/session',{name:'alice',password:PASSWORD})).status,200)
 const getReader=(path,query)=>host.handle({method:'GET',path:'/api/v1/'+path,cookie:reader.cookie,query})
 assert.equal((await getReader('stage',scope)).status,200)
 const readerPost=(path,body)=>reader.send('POST','/api/v1/'+path,body)
 assert.equal((await readerPost('plan',scope)).status,403)
 assert.equal((await readerPost('skip-reconfirm',{...scope,digest:planned.body.digest})).status,403)
 assert.equal((await readerPost('review',{...scope,action:'review',digest:planned.body.digest,reason:'read only'})).status,403)
 const reopenedPost=(path,body)=>reopened.send('POST','/api/v1/'+path,body)
 assert.equal((await reopenedPost('skip-reconfirm',{...scope,digest:planned.body.digest,projectId:'other'})).status,403)
 assert.equal((await reopenedPost('skip-reconfirm',{...scope,productId:'other'})).status,422)
})

test('downstream providers see the upstream skip basis/digest but still need fresh review and approval',async t=>{
 const state={projectId:'',versionId:'',head:'b'.repeat(40),contexts:[],phases:{}}
 const env=setup(t,state)
 const client=browser(env.host())
 const scoped=await login(client)
 Object.assign(state,{projectId:scoped.projectId,versionId:scoped.versionId})
 state.phases={requirements:{outputs:[{kind:'product',ref:productRef,verified:true}],skip:{reason:'沿用产品依据'}}}
 const actors=await addActors(env.store(),env.host(),scoped.projectId,client)
 const post=(path,body)=>client.send('POST','/api/v1/'+path,body)
 const get=(path,query)=>env.host().handle({method:'GET',path:'/api/v1/'+path,cookie:client.cookie,query})
 const requirements={projectId:scoped.projectId,versionId:scoped.versionId,phase:'requirements'}
 const architecture={projectId:scoped.projectId,versionId:scoped.versionId,phase:'architecture'}
 const upstream=await post('plan',requirements)
 assert.equal(upstream.status,200,JSON.stringify(upstream.body))
 assert.equal((await actors.reviewer.send('POST','/api/v1/review',{...requirements,action:'review',digest:upstream.body.digest,reason:'review'})).status,200)
 assert.equal((await actors.approver.send('POST','/api/v1/review',{...requirements,action:'approve',digest:upstream.body.digest,reason:'approve'})).status,200)
 // The architecture workflow provider receives the upstream basis/digest, not an inherited approval.
 state.contexts.length=0
 state.phases.architecture={outputs:[{kind:'architecture',ref:architectureRef,verified:true}],
  sourceOutputs:[{kind:'product',ref:productRef,verified:true},{kind:'architecture',ref:architectureRef,verified:true}],
  skip:{reason:'沿用架构依据'}}
 const downstreamStageBefore=(await get('stage',architecture)).body
 assert.equal(downstreamStageBefore.items,null)
 const observed=state.contexts.find(ctx=>ctx.phase==='architecture')
 assert.ok(observed,JSON.stringify(state.contexts))
 assert.equal(observed.skip,undefined)
 assert.equal(observed.upstreamSkips.length,1)
 assert.equal(observed.upstreamSkips[0].phase,'requirements')
 assert.equal(observed.upstreamSkips[0].digest,upstream.body.digest)
 assert.equal(observed.upstreamSkips[0].reason,'沿用产品依据')
 assert.deepEqual(observed.upstreamSkips[0].evidence,productRef)
 assert.equal(observed.upstreamSkips[0].state,'APPROVED')
 const downstream=await post('plan',architecture)
 assert.equal(downstream.status,200,JSON.stringify(downstream.body))
 assert.notEqual(downstream.body.digest,upstream.body.digest)
 assert.equal(downstream.body.author,scoped.actor)
 assert.equal(downstream.body.review,null)
 assert.equal(downstream.body.approval,null)
 const stage=(await get('stage',architecture)).body
 assert.equal(stage.kind,'skip')
 assert.equal(stage.state,'DRAFT')
 assert.equal(stage.review,null)
 assert.equal(stage.approval,null)
 // The upstream approval cannot approve the downstream skip; fresh independence is enforced.
 assert.equal((await post('review',{...architecture,action:'approve',digest:downstream.body.digest,reason:'inherit'})).status,422)
 assert.equal((await actors.reviewer.send('POST','/api/v1/review',{...architecture,action:'approve',digest:downstream.body.digest,reason:'skip review'})).status,422)
 assert.equal((await actors.reviewer.send('POST','/api/v1/review',{...architecture,action:'review',digest:downstream.body.digest,reason:'fresh review'})).status,200)
 assert.equal((await actors.approver.send('POST','/api/v1/review',{...architecture,action:'approve',digest:downstream.body.digest,reason:'fresh approval'})).status,200)
 // A non-skip downstream graph also starts unapproved after upstream skips.
 state.phases.implementation={outputs:[{kind:'product',ref:productRef,verified:true},{kind:'architecture',ref:architectureRef,verified:true}],
  upstream:[architectureRef.digest]}
 const implementation={projectId:scoped.projectId,versionId:scoped.versionId,phase:'implementation'}
 const graphPlan=await post('plan',implementation)
 assert.equal(graphPlan.status,200,JSON.stringify(graphPlan.body))
 assert.ok(graphPlan.body.graph.nodes.length>0)
 const graphStage=(await get('stage',implementation)).body
 assert.equal(graphStage.reviewed,false)
 assert.equal('skip' in graphStage,false)
 assert.ok(Object.values(graphStage.status).some(item=>item.gaps.includes('REVIEW')))
})
