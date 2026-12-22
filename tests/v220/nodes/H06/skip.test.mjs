import assert from 'node:assert/strict'
import {test} from 'node:test'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createNew,openKnown} from '../../../../apps/tally-host/src/storage/index.ts'
import {createPlanner} from '../../../../apps/tally-host/src/planning/index.ts'
import {proposePhase} from '../../../../packages/tally-engineering-business/src/phase-plans/index.ts'
import {digest} from '../../../../packages/tally-engineering-business/src/tasks/index.ts'
import {ready,LOCAL,KEEP} from '../B02/fixtures.mjs'
import {tables} from './fixture.mjs'

const criteria=await ready()
const businessRef=criteria.criteria[0].proofs[0].ref
const refOf=(over={})=>({kind:'report',refId:'ref-product',label:'approved product',digest:'e'.repeat(64),
  mediaType:'text/markdown',origin:'host',...over})
const ref=refOf(),otherRef=refOf({refId:'ref-architecture',label:'approved architecture',digest:'f'.repeat(64)})
const port={
  github:{blocking:async()=>{throw Error('unexpected GitHub read')},blockedBy:async()=>{throw Error('unexpected GitHub read')}},
  list:async repo=>({repoId:repo.repoId,items:[],next:false}),
  start:async()=>{throw Error('unexpected external write')}
}

function environment(t,{phase='architecture',outputs=[{kind:'architecture',ref,verified:true}],head='a'.repeat(40),
  migrations=tables}={}){
  const directory=mkdtempSync(join(tmpdir(),'tally-h06-skip-')),stores=[]
  const closeAll=()=>{for(const store of stores.splice(0))try{store.close()}catch{}}
  t.after(()=>{closeAll();rmSync(directory,{recursive:true,force:true,maxRetries:50,retryDelay:50})})
  const opened=createNew({directory,namespace:'tally',migrations})
  assert.equal(opened.kind,'opened',JSON.stringify(opened))
  stores.push(opened.store)
  const store=opened.store
  const target={projectId:'TallyProbe',versionId:'v2',phase}
  const key=taskId=>({...target,taskId})
  const spec=(id,...parents)=>({key:key(id),goal:'check-'+id,rev:1,dependsOn:parents.map(key),inputs:[],
    criteria:['observe'],expected:['receipt-'+id],executor:{mode:'agent',adapterId:'codex',profileRevision:1,
      capabilities:['edit'],writeSet:['src/'+id]}})
  const graph={...target,revision:1,policyRevision:1,upstreamDigests:[],nodes:[spec('A01'),spec('A02','A01')]}
  const facts={...target,repo:'team/isolated',repoId:101,actor:'author',head,
    rights:['read','draft','review','approve','freeze','revise','requestReview','publish'],
    policyRevision:1,upstream:[],unresolved:[],active:[],later:['testing'],mutationApproved:null,qualified:true}
  const source={documents:['Product','L2'],proposals:[],blueprints:[],outputs}
  const bind=db=>createPlanner(db,()=>facts,()=>source,port)
  const host=bind(store)
  function design(kind){
    const d=host.docs
    facts.actor='author'
    const first=d.decide(kind,0,'revise','example',{kind,revision:1,content:'observe both directions',sources:['scenario'],
      criteria:['no replay'],head:facts.head})
    d.decide(kind,1,'requestReview','ready',first.digest)
    facts.actor='fixture-review'
    d.decide(kind,2,'review','matched',first.digest)
    facts.actor='fixture-owner'
    d.decide(kind,3,'approve','test only',first.digest)
    d.decide(kind,4,'freeze','test only',first.digest)
    facts.actor='author'
  }
  function reopen(list=tables){
    const next=openKnown({directory,namespace:'tally',migrations:list})
    assert.equal(next.kind,'opened',JSON.stringify(next))
    stores.push(next.store)
    return next.store
  }
  function coldReopen(list=tables){
    closeAll()
    return reopen(list)
  }
  return {directory,stores,store,target,key,graph,facts,source,port,bind,host,design,reopen,coldReopen,closeAll}
}

function exec(mode,capabilities,writeSet=[]){
  return {mode,adapterId:mode,...(mode==='agent'?{profileRevision:1}:{}),capabilities,writeSet}
}
const businessPolicy={defaultModule:'src/modules',revision:4,baseline:'b'.repeat(40),builder:'a',reviewer:'b',
  required:['noDuplicate'],factRefs:[businessRef],facts:{options:[KEEP,{...LOCAL,readOnlyTriggersWrite:true}]},
  readiness:{ready:true,verdict:{kind:'ready',readOnly:false}},
  profiles:[exec('agent',['document','design','code','unit','test-plan','scripts'],['src/modules','scripts/deploy','scripts/rollback']),
    exec('ci',['integration','startup','system','acceptance','staging','cutover','health']),
    exec('human',['review','approve'])]}
const businessOutputs=['product','architecture','runnable','accepted']
  .map(kind=>({kind,ref:businessRef,verified:true}))
const plan=(phase,change={},policyChanges={},outputs=businessOutputs)=>proposePhase(
  {phase,kind:'fix',goal:'恢复订单导出',criteria,...change},{...businessPolicy,...policyChanges},outputs)

test('proposePhase skip still requires optional authority and exactly matching verified evidence',()=>{
  const skip={reason:'沿用已批准架构',evidence:businessRef}
  const accepted=proposePhase({phase:'architecture',kind:'fix',goal:'恢复订单导出',criteria,skip},
    {...businessPolicy,optional:true},businessOutputs)
  assert.equal(accepted.graph,null)
  assert.equal(accepted.exit,null)
  assert.deepEqual(accepted.actions,[])
  assert.deepEqual(accepted.skip,skip)
  for(const phase of ['implementation','testing'])
    assert.throws(()=>proposePhase({phase,kind:'fix',goal:'恢复订单导出',criteria,skip},
      {...businessPolicy,optional:true},businessOutputs),/SKIP_DENIED/)
  assert.throws(()=>plan('architecture',{skip}),/SKIP_DENIED/)
  assert.throws(()=>plan('architecture',{skip},{optional:true},[]),/SKIP_DENIED/)
  assert.throws(()=>plan('architecture',{skip},{optional:true},
    [{kind:'architecture',ref:businessRef,verified:false}]),/SKIP_DENIED/)
  assert.throws(()=>plan('architecture',{skip},{optional:true},
    [{kind:'product',ref:businessRef,verified:true}]),/SKIP_DENIED/)
  assert.throws(()=>plan('architecture',{skip:{...skip,evidence:{...businessRef,origin:'different'}}},{optional:true}),/SKIP_DENIED/)
  assert.throws(()=>plan('architecture',{skip:{...skip,reason:''}},{optional:true}),/SKIP_DENIED/)
})

test('a business-validated skip is persisted without a graph and read after cold reopen',t=>{
  const env=environment(t)
  const recorded=env.host.recordSkip({reason:'沿用已批准架构',evidence:ref})
  assert.equal(recorded.seq,1)
  assert.equal(recorded.projectId,env.target.projectId)
  assert.equal(recorded.versionId,env.target.versionId)
  assert.equal(recorded.phase,'architecture')
  assert.equal(recorded.reason,'沿用已批准架构')
  assert.deepEqual(recorded.evidence,ref)
  assert.equal(recorded.author,'author')
  assert.equal(recorded.review,null)
  assert.equal(recorded.approval,null)
  assert.equal(recorded.previous,null)
  assert.match(recorded.context,/^[a-f0-9]{64}$/)
  assert.match(recorded.digest,/^[a-f0-9]{64}$/)
  assert.equal(env.host.read(),null)
  assert.deepEqual(env.host.readSkip(),recorded)
  assert.deepEqual(env.host.readSkip(1),recorded)
  // A caller mutating a read model never changes the stored basis.
  env.host.readSkip().reason='tampered'
  assert.equal(env.host.readSkip().reason,'沿用已批准架构')
  const reopened=env.coldReopen()
  assert.equal(reopened.select('SELECT record FROM plan_events',[],10).length,0)
  assert.equal(reopened.select('SELECT record FROM skip_events',[],10).length,1)
  const after=env.bind(reopened)
  assert.deepEqual(after.readSkip(),recorded)
  assert.deepEqual(after.readSkip(1),recorded)
  assert.equal(after.read(),null)
  // No downstream phase record or approval is created by recording this skip.
  const downstreamFacts={...env.facts,phase:'testing'}
  const downstream=createPlanner(reopened,()=>downstreamFacts,()=>env.source,port)
  assert.equal(downstream.read(),null)
  assert.equal(downstream.readSkip(),null)
})

test('skip recording rejects disallowed phases, missing or unverified evidence, invalid authority and unknown effects',t=>{
  for(const phase of ['implementation','testing']){
    const env=environment(t,{phase,outputs:[{kind:'architecture',ref,verified:true}]})
    assert.throws(()=>env.host.recordSkip({reason:'跳过',evidence:ref}),/SKIP_DENIED/)
  }
  const env=environment(t)
  assert.throws(()=>env.host.recordSkip({reason:'缺少依据'}),/SKIP_DENIED/)
  assert.throws(()=>env.host.recordSkip({reason:'',evidence:ref}),/SKIP_DENIED/)
  assert.throws(()=>env.host.recordSkip({reason:'   ',evidence:ref}),/SKIP_DENIED/)
  assert.throws(()=>env.host.recordSkip({reason:'坏引用',evidence:{...ref,digest:'short'}}),/SKIP_DENIED/)
  env.source.outputs=[]
  assert.throws(()=>env.host.recordSkip({reason:'缺失产物',evidence:ref}),/SKIP_DENIED/)
  env.source.outputs=[{kind:'architecture',ref,verified:false}]
  assert.throws(()=>env.host.recordSkip({reason:'未核验产物',evidence:ref}),/SKIP_DENIED/)
  env.source.outputs=[{kind:'product',ref,verified:true}]
  assert.throws(()=>env.host.recordSkip({reason:'错误产物类别',evidence:ref}),/SKIP_DENIED/)
  env.source.outputs=[{kind:'architecture',ref:otherRef,verified:true}]
  assert.throws(()=>env.host.recordSkip({reason:'借用其他摘要',evidence:ref}),/SKIP_DENIED/)
  env.source.outputs=[{kind:'architecture',ref,verified:true},{kind:'architecture',ref,verified:true}]
  assert.throws(()=>env.host.recordSkip({reason:'重复依据',evidence:ref}),/SKIP_DENIED/)
  env.source.outputs=[{kind:'architecture',ref,verified:true}]
  env.facts.repoId=0
  assert.throws(()=>env.host.recordSkip({reason:'无效仓库',evidence:ref}),/REPOSITORY/)
  env.facts.repoId=101
  env.facts.unresolved=['missing fact']
  assert.throws(()=>env.host.recordSkip({reason:'未决事实',evidence:ref}),/UNRESOLVED/)
  env.facts.unresolved=[]
  env.facts.active=['A01']
  assert.throws(()=>env.host.recordSkip({reason:'活动冲突',evidence:ref}),/UNRESOLVED/)
  env.facts.active=[]
  const scope=digest([env.facts.repoId,env.facts.projectId,env.facts.versionId,env.facts.phase])
  const stored=env.store.transact(env.store.snapshot().revision,tx=>
    tx.run('INSERT INTO publication_ops VALUES(?,?,?,?,?,NULL)',['op-pending',scope,'$version','issue','request']))
  assert.equal(stored.kind,'applied')
  assert.throws(()=>env.host.recordSkip({reason:'未知写入',evidence:ref}),/UNKNOWN_EFFECT/)
})

test('a skip becomes confirmed only through independent review and approval on current facts and pin',t=>{
  const env=environment(t)
  const draft=env.host.recordSkip({reason:'沿用已批准架构',evidence:ref})
  assert.throws(()=>env.host.approve(draft.digest,'no review'),/REVIEW/)
  assert.throws(()=>env.host.review(draft.digest,'self review'),/INDEPENDENT_REVIEW/)
  env.facts.actor='fixture-review'
  assert.throws(()=>env.host.review(draft.digest,''),/INDEPENDENT_REVIEW/)
  env.facts.head='b'.repeat(40)
  assert.throws(()=>env.host.review(draft.digest,'stale pin'),/STALE/)
  env.facts.head='a'.repeat(40)
  env.source.outputs=[{kind:'architecture',ref,verified:false}]
  assert.throws(()=>env.host.review(draft.digest,'unverified now'),/SKIP_DENIED/)
  env.source.outputs=[{kind:'architecture',ref,verified:true}]
  env.store.transact(env.store.snapshot().revision,tx=>
    tx.run('INSERT INTO publication_ops VALUES(?,?,?,?,?,NULL)',
      ['op-pending',digest([env.facts.repoId,env.facts.projectId,env.facts.versionId,env.facts.phase]),'$version','issue','request']))
  assert.throws(()=>env.host.review(draft.digest,'unknown effect'),/UNKNOWN_EFFECT/)
  env.store.transact(env.store.snapshot().revision,tx=>
    tx.run('DELETE FROM publication_ops WHERE id=?',['op-pending']))
  const reviewed=env.host.review(draft.digest,'independent review')
  assert.equal(reviewed.seq,2)
  assert.deepEqual(reviewed.review,{actor:'fixture-review',reason:'independent review'})
  assert.equal(reviewed.approval,null)
  assert.equal(reviewed.digest,draft.digest)
  env.facts.actor='fixture-owner'
  assert.throws(()=>env.host.approve(draft.digest,''),/REVIEW/)
  assert.throws(()=>env.host.approve('f'.repeat(64),'wrong expected'),/STALE/)
  const approved=env.host.approve(reviewed.digest,'approved')
  assert.equal(approved.seq,3)
  assert.deepEqual(approved.approval,{actor:'fixture-owner',reason:'approved'})
  assert.equal(approved.digest,draft.digest)
  assert.throws(()=>env.host.approve(approved.digest,'again'),/REVIEW/)
})

test('an affected skip is replaced only by reconfirm at the current pin, then reviewed and approved again',t=>{
  const env=environment(t)
  const first=env.host.recordSkip({reason:'沿用已批准架构',evidence:ref})
  env.facts.actor='fixture-review'
  const reviewed=env.host.review(first.digest,'independent review')
  env.facts.actor='fixture-owner'
  const approved=env.host.approve(reviewed.digest,'approved')
  env.facts.actor='author'
  assert.throws(()=>env.host.recordSkip({reason:'直接覆盖',evidence:ref}),/SKIP_EXISTS/)
  env.facts.head='b'.repeat(40)
  env.facts.actor='fixture-review'
  assert.throws(()=>env.host.review(approved.digest,'stale old skip'),/STALE/)
  env.facts.actor='author'
  assert.throws(()=>env.host.reconfirmSkip('f'.repeat(64)),/STALE/)
  assert.throws(()=>env.host.reconfirmSkip(approved.digest,{reason:'新依据',evidence:otherRef}),/SKIP_DENIED/)
  const reconfirmed=env.host.reconfirmSkip(approved.digest,{reason:'沿用并调整架构',evidence:ref})
  assert.equal(reconfirmed.seq,approved.seq+1)
  assert.equal(reconfirmed.previous,approved.digest)
  assert.notEqual(reconfirmed.context,approved.context)
  assert.notEqual(reconfirmed.digest,approved.digest)
  assert.equal(reconfirmed.reason,'沿用并调整架构')
  assert.equal(reconfirmed.review,null)
  assert.equal(reconfirmed.approval,null)
  assert.deepEqual(env.host.readSkip(approved.seq),approved)
  env.facts.actor='fixture-owner'
  assert.throws(()=>env.host.approve(reconfirmed.digest,'premature'),/REVIEW/)
  env.facts.actor='author'
  assert.throws(()=>env.host.review(reconfirmed.digest,'self review'),/INDEPENDENT_REVIEW/)
  env.facts.actor='fixture-review'
  const secondReview=env.host.review(reconfirmed.digest,'independent review again')
  assert.equal(secondReview.digest,reconfirmed.digest)
  assert.equal(secondReview.approval,null)
  env.facts.actor='fixture-owner'
  const secondApproval=env.host.approve(secondReview.digest,'approved again')
  assert.deepEqual(secondApproval.approval,{actor:'fixture-owner',reason:'approved again'})
  assert.equal(secondApproval.digest,reconfirmed.digest)
  assert.equal(env.host.readSkip().digest,reconfirmed.digest)
  env.facts.head='c'.repeat(40)
  env.facts.actor='author'
  const reused=env.host.reconfirmSkip(secondApproval.digest)
  assert.equal(reused.reason,secondApproval.reason)
  assert.deepEqual(reused.evidence,secondApproval.evidence)
  assert.equal(reused.review,null)
  assert.equal(reused.approval,null)
  assert.equal(reused.previous,secondApproval.digest)
})

test('planning/2 is additive: existing graph snapshots survive upgrade and cold reopen beside a persisted skip',t=>{
  const oldTables=tables.filter(item=>item.id!=='planning/2')
  assert.equal(oldTables.length,tables.length-1)
  const sourceEnv=environment(t)
  sourceEnv.design('Product')
  sourceEnv.design('L2')
  const draft=sourceEnv.host.draftGraph(sourceEnv.graph,{exit:'A02'})
  const revised=sourceEnv.host.adjust(draft.digest,{op:'reviseGoal',key:sourceEnv.graph.nodes[0].key,goal:'changed'},{exit:'A02'})
  const directory=mkdtempSync(join(tmpdir(),'tally-h06-skip-upgrade-')),stores=[]
  t.after(()=>{for(const store of stores)try{store.close()}catch{}
    rmSync(directory,{recursive:true,force:true,maxRetries:50,retryDelay:50})})
  const legacy=createNew({directory,namespace:'tally',migrations:oldTables})
  assert.equal(legacy.kind,'opened',JSON.stringify(legacy))
  stores.push(legacy.store)
  assert.equal(legacy.store.snapshot().schema.includes('planning/1'),true)
  assert.equal(legacy.store.snapshot().schema.includes('planning/2'),false)
  const scope=digest([sourceEnv.facts.repoId,sourceEnv.facts.projectId,sourceEnv.facts.versionId,sourceEnv.facts.phase])
  const seeded=legacy.store.transact(legacy.store.snapshot().revision,tx=>{
    tx.run('INSERT INTO plan_events VALUES(?,?,?)',[scope,1,JSON.stringify(draft)])
    tx.run('INSERT INTO plan_events VALUES(?,?,?)',[scope,2,JSON.stringify(revised)])
  })
  assert.equal(seeded.kind,'applied')
  legacy.store.close();stores.splice(0)
  function upgrade(){
    const opened=openKnown({directory,namespace:'tally',migrations:tables})
    assert.equal(opened.kind,'opened',JSON.stringify(opened))
    stores.push(opened.store)
    return opened.store
  }
  const upgraded=upgrade()
  assert.equal(upgraded.snapshot().schema.includes('planning/1'),true)
  assert.equal(upgraded.snapshot().schema.includes('planning/2'),true)
  const host=createPlanner(upgraded,()=>sourceEnv.facts,()=>sourceEnv.source,port)
  assert.deepEqual(host.read(1),draft)
  assert.deepEqual(host.read(2),revised)
  assert.deepEqual(host.read(),revised)
  const skipFacts={...sourceEnv.facts,phase:'requirements',actor:'author'}
  const skipSource={documents:[],proposals:[],blueprints:[],outputs:[{kind:'product',ref,verified:true}]}
  const skipHost=createPlanner(upgraded,()=>skipFacts,()=>skipSource,port)
  const skip=skipHost.recordSkip({reason:'沿用已冻结产品文档',evidence:ref})
  assert.equal(skipHost.read(),null)
  assert.equal(skipHost.readSkip().digest,skip.digest)
  upgraded.close();stores.splice(0)
  const reopened=upgrade()
  const hostAgain=createPlanner(reopened,()=>sourceEnv.facts,()=>sourceEnv.source,port)
  const skipAgain=createPlanner(reopened,()=>skipFacts,()=>skipSource,port)
  assert.deepEqual(hostAgain.read(1),draft)
  assert.deepEqual(hostAgain.read(2),revised)
  assert.deepEqual(hostAgain.read(),revised)
  assert.deepEqual(skipAgain.readSkip(),skip)
})
