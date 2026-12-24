import test from 'node:test'
import assert from 'node:assert/strict'
import {openKnown,sqlitePorts} from '../../../../../apps/tally-host/src/storage/index.ts'
import {createSessions} from '../../../../../apps/tally-host/src/session/index.ts'
import {asId} from '../../../../../apps/tally-host/src/ports/index.ts'
import {randomUUID} from 'node:crypto'
import {registerMigrations} from '../../../../../apps/tally-host/src/routes/index.ts'
import {createGithubReadPort} from '../../../../../apps/tally-host/src/adapters/github/read.ts'
import {createGithubContinuitySource} from '../../../../../apps/tally-host/src/continuity/sources/github.ts'
import {createLocalGitSource} from '../../../../../apps/tally-host/src/continuity/sources/local-git.ts'
import {createContinuityService} from '../../../../../apps/tally-host/src/continuity/service.ts'
import {parseProposal,parseSnapshot,parseHandoff} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {REPO,ORIGIN,NOW,GH_H1,GH_H2,hex64,fastHasher,makeLocalGitRepo,seedGitHubFake,seedRegistry,seedProject,rebindProject,makeRealSessions,taskKey,taskSpecs,openTempStore} from './fixtures.mjs'

const SCOPE={projectId:'p1',versionId:'v1',repoId:'r1',ref:'main'}
const TK1=taskKey('T1'),TK2=taskKey('T2')

function defaultTaskIndex(){
  return {
    scanTasks:async()=>({data:taskSpecs().map(s=>({key:s.taskKey,name:s.title,status:'PLANNED',attempts:0,updatedAt:null,startedAt:null,completedAt:null})),nextCursor:null,completeness:{status:'complete',gaps:[]}}),
  }
}

async function harness(t,opts={}){
  const migs=registerMigrations()
  const clock={iso:opts.now??NOW,now(){return this.iso}}
  const {store,directory}=openTempStore(t,{migrations:migs})
  const baseSession=makeRealSessions(store,()=>clock.now())
  const alice=await baseSession.login('alice',true)
  const aliceSession2=await baseSession.login('alice',false)
  const bob=await baseSession.login('bob',false)
  const reader=await baseSession.login('reader',false)
  seedRegistry(store,{repoId:'r1',rootRef:'ws-main'})
  seedProject(store,{owner:alice.accountId,grants:{[aliceSession2.accountId]:'write',[bob.accountId]:'write',[reader.accountId]:'read'}})
  const localRepo=makeLocalGitRepo(t)
  const localSrc=createLocalGitSource({workspacePath:(repoId,rootRef)=>repoId==='r1'&&rootRef==='ws-main'?localRepo.dir:null},{now:()=>clock.now()})
  const fake=opts.fake??seedGitHubFake()
  const ghPort=createGithubReadPort(opts.githubTransport??fake.transport,{perPage:50})
  const ghSrc=createGithubContinuitySource(ghPort,{now:()=>clock.now()})
  const faults={}
  const specs=opts.tasks??taskSpecs()
  const servicePorts={
    store,sessions:baseSession.sessions,
    projects:baseSession.ports.projects,
    repositories:baseSession.ports.repositories,
    approvedRoots:baseSession.ports.approvedRoots,
    ...(opts.noGithub?{}:{github:opts.githubSource??ghSrc}),
    ...(opts.noLocal?{}:{local:opts.localSource??localSrc}),
    taskIndex:opts.taskIndex??defaultTaskIndex(),
    resolveTasks:opts.resolveTasks??(()=>specs),
    resolveTask:async(subject,scope,tk)=>{
      const found=specs.find(x=>x.taskKey.taskId===tk.taskId&&x.taskKey.phase===tk.phase)
      if(!found)return null
      return {title:found.title,goal:found.goal,writeSet:found.writeSet,criteria:found.criteria,baseSha:localRepo.head(),planDigest:hex64('plan-1'),revision:1}
    },
    readHead:async()=>({headSha:localRepo.head(),baseSha:localRepo.head(),planDigest:hex64('plan-1')}),
    ...(opts.listEvidence?{listEvidence:opts.listEvidence}:{}),
    clock:()=>clock.now(),
  }
  const service=createContinuityService(servicePorts,{origin:ORIGIN,faults})
  const writeCtx=(who,body,extra={})=>baseSession.ctxFor(who,{method:'POST',path:'/api/v1/continuity/apply',body,...extra})
  const readCtx=(who,extra={})=>baseSession.ctxFor(who,{method:'GET',path:'/api/v1/continuity/state',...extra})
  let currentStore=store
  return {
    get store(){return currentStore},directory,migs,clock,fake,localRepo,faults,service,servicePorts,
    ports:baseSession.ports,login:baseSession.login,
    alice,aliceSession2,bob,reader,writeCtx,readCtx,
    reopenService(extraFaults){
      currentStore.close()
      const re=openKnown({directory,namespace:'tally',migrations:migs})
      assert.equal(re.kind,'opened',JSON.stringify(re))
      t.after(()=>{try{re.store.close()}catch{}})
      currentStore=re.store
      const sp=sqlitePorts(re.store)
      const newSessions=createSessions({
        clock:{now:()=>clock.now()},ids:{next:()=>asId(randomUUID())},log:{write:()=>{}},accounts:sp.accounts,sessions:sp.sessions,
      },{origin:ORIGIN,ttlSeconds:3600,hasher:fastHasher})
      const ps={...servicePorts,store:re.store,sessions:newSessions,projects:sp.projects,repositories:sp.repositories,approvedRoots:sp.approvedRoots}
      return {store:re.store,service:createContinuityService(ps,{origin:ORIGIN,faults:extraFaults??faults})}
    },
  }
}

function applyBody(p,requestId,overrides={}){
  return {
    projectId:'p1',versionId:'v1',repoId:'r1',ref:'main',
    previewId:p.previewId,sourceDigest:p.sourceDigest,expectedRevision:p.expectedRevision,
    requestId,decisions:[],...overrides,
  }
}

const tableCount=(store,table)=>Number(store.select(`SELECT count(*) AS n FROM ${table}`,[],1)[0].n)

test('preview stages Proposal without touching active view; apply outputs valid Snapshot that survives restart',async t=>{
  const h=await harness(t)
  const beforeAttempts=tableCount(h.store,'attempts')
  const input10={...SCOPE,revision:0,
    sources:[{kind:'githubRef',repository:REPO,ref:'main'},{kind:'issue',number:7,repository:REPO}],
    local:{alias:'ws-main',read:true},
  }
  const p=await h.service.preview(h.writeCtx(h.alice,input10),input10)
  assert.equal(parseProposal(p).ok,true,JSON.stringify(parseProposal(p).error))
  assert.equal(p.expectedRevision,0)
  assert.equal(p.scope.actor,h.alice.accountId,'Host injects actor into scope')
  assert.equal(p.anchor.headSha,GH_H1)

  const uninit=await h.service.state(h.readCtx(h.alice),{...SCOPE})
  assert.equal(uninit.initialized,false,'preview never changes active view')
  assert.ok(uninit.coverage.gaps.includes('CONTINUITY_UNINITIALIZED'))

  const snap=await h.service.apply(h.writeCtx(h.alice),applyBody(p,'apply-1'))
  assert.equal(parseSnapshot(snap).ok,true,JSON.stringify(parseSnapshot(snap).error))
  assert.equal(snap.revision,1)
  assert.equal(snap.previousRevision,null)
  assert.equal(snap.anchor.headSha,GH_H1)

  assert.equal(tableCount(h.store,'attempts'),beforeAttempts,'no Attempt fabricated')
  assert.equal(h.store.select('SELECT count(*) AS n FROM claim_leases WHERE claim_id IS NOT NULL',[],1)[0].n,0)

  const {service:reopened}=h.reopenService()
  const after=await reopened.state(h.readCtx(h.alice),{...SCOPE})
  assert.deepEqual(after,snap,'Snapshot identical after Store close + openKnown + new service')
  assert.equal(parseSnapshot(after).ok,true)

  const retry=await reopened.apply(h.writeCtx(h.alice),applyBody(p,'apply-1'))
  assert.deepEqual(retry,snap,'same requestId + same body after restart returns original Snapshot')
  assert.equal(tableCount(h.store,'continuity_snapshots'),1)
})

test('two sessions concurrent apply with different requestIds commit once; same key same body returns original; different body rejected',async t=>{
  const h=await harness(t)
  const p=await h.service.preview(h.writeCtx(h.alice),{...SCOPE,revision:0,local:{alias:'ws-main',read:true}})
  const settled=await Promise.allSettled([
    h.service.apply(h.writeCtx(h.aliceSession2),applyBody(p,'req-race-a')),
    h.service.apply(h.writeCtx(h.bob),applyBody(p,'req-race-b')),
  ])
  const ok=settled.filter(s=>s.status==='fulfilled'),bad=settled.filter(s=>s.status==='rejected')
  assert.equal(ok.length,1,'exactly one concurrent confirm commits: '+JSON.stringify(settled.map(s=>s.status==='rejected'?String(s.reason?.code??s.reason):s.value.revision)))
  assert.equal(bad.length,1)
  assert.equal(bad[0].reason.status,409)
  const winnerSnap=ok[0].value
  assert.equal(winnerSnap.revision,1)
  assert.deepEqual(await h.service.state(h.readCtx(h.alice),{...SCOPE}),winnerSnap)
  assert.equal(tableCount(h.store,'continuity_snapshots'),1)

  const p2=await h.service.preview(h.writeCtx(h.alice),{...SCOPE,revision:1,local:{alias:'ws-main',read:true}})
  const sameBody=applyBody(p2,'req-idem-same')
  const pair=await Promise.all([
    h.service.apply(h.writeCtx(h.alice),sameBody),
    h.service.apply(h.writeCtx(h.alice),sameBody),
  ])
  assert.deepEqual(pair[0],pair[1])
  assert.equal(pair[0].revision,2)
  // Store advances its global revision per transaction by contract; business snapshot + receipt rows commit once.
  const idemKeys=h.store.select("SELECT request_key FROM continuity_apply_receipts WHERE request_id='req-idem-same'",[],10)
  assert.equal(idemKeys.length,1,'single durable receipt row for same requestId')
  assert.equal(tableCount(h.store,'continuity_snapshots'),2)

  await assert.rejects(
    h.service.apply(h.writeCtx(h.alice),applyBody(p2,'req-idem-same',{decisions:[{sourceId:'src-x',action:'EXCLUDE'}]})),
    e=>{assert.equal(e.status,409);assert.match(e.code,/CONFLICT/);return true},
  )
  const {service:reopened}=h.reopenService()
  await assert.rejects(
    reopened.apply(h.writeCtx(h.alice),applyBody(p2,'req-idem-same',{sourceDigest:'0'.repeat(64)})),
    e=>e.status===409,
  )
  assert.deepEqual(await reopened.state(h.readCtx(h.alice),{...SCOPE}),pair[0])
})

test('sourceDigest, expectedRevision, binding and cross-project decisions are fully checked',async t=>{
  const h=await harness(t)
  const p=await h.service.preview(h.writeCtx(h.alice),{...SCOPE,revision:0,local:{alias:'ws-main',read:true}})

  await assert.rejects(
    h.service.apply(h.writeCtx(h.alice),applyBody(p,'bad-digest',{sourceDigest:'0'.repeat(64)})),
    e=>{assert.equal(e.status,409);assert.match(e.code,/DIGEST/);return true},
  )
  await assert.rejects(
    h.service.apply(h.writeCtx(h.alice),applyBody(p,'bad-rev',{expectedRevision:3})),
    e=>{assert.equal(e.status,409);assert.match(e.code,/REVISION/);return true},
  )
  await assert.rejects(
    h.service.apply(h.writeCtx(h.alice),applyBody(p,'cross-decision',{
      decisions:[{sourceId:'some-source',action:'REMAP',taskKeys:[{projectId:'p-foreign',versionId:'v1',phase:'implementation',taskId:'T1'}]}],
    })),
    e=>{assert.equal(e.status,422);assert.match(e.code,/OUT_OF_SCOPE|INVALID|UNKNOWN/);return true},
  )
  await assert.rejects(
    h.service.apply(h.writeCtx(h.alice),{...applyBody(p,'forged-actor'),actor:'mallory'}),
    e=>e.status===422,
  )
  assert.equal(tableCount(h.store,'continuity_snapshots'),0,'all failed pre-commit checks wrote nothing')

  // REMAP a real staged source to legal same-project task T2; exclude any other conflicting sources so apply is clean.
  const sourceId=p.matches[0]?.sourceId??p.unmatched[0]??p.conflicts[0]?.sourceId
  assert.ok(sourceId,'local preview produced at least one source id')
  const decisions=[
    {sourceId,action:'REMAP',taskKeys:[TK2],reason:'manual remap to T2'},
    ...p.conflicts.filter(c=>String(c.sourceId)!==String(sourceId)).map(c=>({sourceId:String(c.sourceId),action:'EXCLUDE'})),
  ]
  const snap=await h.service.apply(h.writeCtx(h.alice),applyBody(p,'remap-apply',{decisions}))
  assert.equal(snap.revision,1)
  const decRows=h.store.select('SELECT decided_by,action FROM continuity_decisions',[],20)
  assert.ok(decRows.length>=1)
  assert.ok(decRows.every(r=>r.decided_by===h.alice.accountId),'decidedBy comes from authenticated session')
  assert.ok(decRows.some(r=>r.action==='REMAP'))

  // Root-only rebinding on same repoId trips binding revision mismatch (409 BINDING_CHANGED).
  seedRegistry(h.store,{repoId:'r1',rootRef:'ws-alt',rootLabel:'ws-alt'})
  rebindProject(h.store,'p1',{rootRef:'ws-alt'})
  await assert.rejects(
    h.service.apply(h.writeCtx(h.alice),applyBody(p,'after-root-rebind')),
    e=>{assert.equal(e.status,409);assert.equal(e.code,'BINDING_CHANGED');return true},
  )
  // Restore original binding, then change repoId: new binding scope has no snapshot and stale preview cannot apply.
  rebindProject(h.store,'p1',{rootRef:'ws-main'})
  const pFresh=await h.service.preview(h.writeCtx(h.alice),{...SCOPE,revision:1,local:{alias:'ws-main',read:true}})
  seedRegistry(h.store,{repoId:'r2',repoName:'acme/other',rootRef:'ws-other'})
  rebindProject(h.store,'p1',{repoId:'r2',rootRef:'ws-other'})
  await assert.rejects(
    h.service.apply(h.writeCtx(h.alice),applyBody(pFresh,'after-rebind',{expectedRevision:1})),
    e=>{assert.ok(e.status===409||e.status===422);assert.match(e.code,/BINDING|REPOSITORY/);return true},
  )
  const oldBindingState=await h.service.state(h.readCtx(h.alice),{...SCOPE})
  assert.equal(oldBindingState.revision,1,'old binding snapshot untouched')
  const newBindingState=await h.service.state(h.readCtx(h.alice),{...SCOPE,repoId:'r2',ref:'main'})
  assert.equal(newBindingState.initialized,false,'new binding scope has no initialized snapshot from old binding')
})

test('preview made while project unbound cannot apply before binding via project service',async t=>{
  const h=await harness(t)
  h.store.transact(h.store.snapshot().revision,tx=>{
    const row=tx.get('SELECT record FROM projects WHERE project_id=?',['p1'])
    const p=JSON.parse(row.record);p.binding=null
    tx.run('UPDATE projects SET record=? WHERE project_id=?',[JSON.stringify(p),'p1'])
    return true
  })
  const p=await h.service.preview(h.writeCtx(h.alice),{projectId:'p1',versionId:'v1',repoId:'r1',ref:'main',revision:0,local:{alias:'ws-main',read:true}})
  assert.equal(parseProposal(p).ok,true)
  await assert.rejects(
    h.service.apply(h.writeCtx(h.alice),applyBody(p,'unbound-apply')),
    e=>{assert.equal(e.status,409);assert.match(e.code,/BINDING/);return true},
  )
})

test('pre-commit failure leaves zero half-products and Store reopens clean; post-commit lost ack has queryable receipt',async t=>{
  const h=await harness(t)
  const p1=await h.service.preview(h.writeCtx(h.alice),{...SCOPE,revision:0,local:{alias:'ws-main',read:true}})
  const s1=await h.service.apply(h.writeCtx(h.alice),applyBody(p1,'commit-ok-1'))
  assert.equal(s1.revision,1)

  const pCrash=await h.service.preview(h.writeCtx(h.alice),{...SCOPE,revision:1,local:{alias:'ws-main',read:true}})
  const tables=['continuity_snapshots','continuity_observations','continuity_evidence','continuity_decisions','continuity_apply_receipts']
  const countsBefore=Object.fromEntries(tables.map(t=>[t,tableCount(h.store,t)]))
  const storeRevBefore=h.store.snapshot().revision
  h.faults.beforeCommit=op=>{if(op==='apply')throw new Error('SIMULATED_CRASH_BEFORE_COMMIT')}
  await assert.rejects(
    h.service.apply(h.writeCtx(h.alice),applyBody(pCrash,'commit-crash-1')),
    /SIMULATED_CRASH_BEFORE_COMMIT/,
  )
  h.faults.beforeCommit=null
  assert.equal(h.store.snapshot().revision,storeRevBefore,'failed transaction did not advance Store revision')
  for(const t of tables)assert.equal(tableCount(h.store,t),countsBefore[t],'no partial rows in '+t)

  const {service:reopened}=h.reopenService()
  assert.deepEqual(await reopened.state(h.readCtx(h.alice),{...SCOPE}),s1)

  const crashFaults={afterCommit:op=>{if(op==='apply')throw new Error('LOST_CONNECTION_AFTER_COMMIT')}}
  const {service:withDrop}=h.reopenService(crashFaults)
  const p2=await withDrop.preview(h.writeCtx(h.alice),{...SCOPE,revision:1,local:{alias:'ws-main',read:true}})
  await assert.rejects(
    withDrop.apply(h.writeCtx(h.alice),applyBody(p2,'lost-ack-1')),
    /LOST_CONNECTION_AFTER_COMMIT/,
  )
  const {service:restarted}=h.reopenService({})
  const recovered=await restarted.state(h.readCtx(h.alice),{...SCOPE})
  assert.equal(recovered.revision,2,'committed Snapshot recovered after restart despite lost reply')
  const replay=await restarted.apply(h.writeCtx(h.alice),applyBody(p2,'lost-ack-1'))
  assert.deepEqual(replay,recovered,'retry with same requestId returns committed original Snapshot')

  const receipt=await restarted.getApplyReceipt(h.readCtx(h.alice),{projectId:'p1',versionId:'v1',requestId:'lost-ack-1'})
  assert.equal(receipt.requestId,'lost-ack-1')
  assert.deepEqual(receipt.snapshot,recovered)
  assert.equal(typeof receipt.requestDigest,'string')
  await assert.rejects(
    restarted.getApplyReceipt(h.readCtx(h.bob),{projectId:'p1',versionId:'v1',requestId:'lost-ack-1'}),
    e=>e.status===404,
  )
})

test('restore creates a new Snapshot version, preserves all history and never touches git HEAD or remote',async t=>{
  const h=await harness(t)
  const gitHeadBefore=h.localRepo.head()
  const p1=await h.service.preview(h.writeCtx(h.alice),{...SCOPE,revision:0,local:{alias:'ws-main',read:true}})
  const s1=await h.service.apply(h.writeCtx(h.alice),applyBody(p1,'r-1'))
  const p2=await h.service.preview(h.writeCtx(h.alice),{...SCOPE,revision:1,local:{alias:'ws-main',read:true}})
  const s2=await h.service.apply(h.writeCtx(h.alice),applyBody(p2,'r-2'))
  assert.equal(s2.revision,2)
  assert.equal(s2.previousRevision,1)

  const restored=await h.service.restore(h.writeCtx(h.alice),{...SCOPE,targetRevision:1,expectedRevision:2,requestId:'restore-1'})
  assert.equal(parseSnapshot(restored).ok,true,JSON.stringify(parseSnapshot(restored).error))
  assert.equal(restored.revision,3,'restore writes a NEW version, never rewinds counter')
  assert.equal(restored.previousRevision,2)
  assert.equal(restored.anchor.headSha,s1.anchor.headSha,'restored local projection uses target anchor head')
  assert.deepEqual(restored.tasks,s1.tasks,'restored task projection matches target snapshot')

  await assert.rejects(
    h.service.restore(h.writeCtx(h.alice),{...SCOPE,targetRevision:99,expectedRevision:3,requestId:'restore-missing'}),
    e=>{assert.equal(e.status,404);return true},
  )
  await assert.rejects(
    h.service.restore(h.writeCtx(h.alice),{...SCOPE,targetRevision:1,expectedRevision:1,requestId:'restore-stale'}),
    e=>e.status===409,
  )
  const restoredAgain=await h.service.restore(h.writeCtx(h.alice),{...SCOPE,targetRevision:1,expectedRevision:2,requestId:'restore-1'})
  assert.deepEqual(restoredAgain,restored)

  assert.equal(h.localRepo.head(),gitHeadBefore,'restore never checks out or rewrites local git HEAD')
  assert.equal(h.fake.state.refs['heads/main'],GH_H1,'restore never writes remote refs')
  assert.equal(tableCount(h.store,'continuity_snapshots'),3,'all snapshot history rows retained')

  const {service:reopened}=h.reopenService()
  assert.deepEqual(await reopened.state(h.readCtx(h.alice),{...SCOPE}),restored)
})

test('J04 head move refuses stale apply and preserves previous Snapshot until re-preview',async t=>{
  const h=await harness(t)
  const p1=await h.service.preview(h.writeCtx(h.alice),{...SCOPE,revision:0,sources:[{kind:'githubRef',repository:REPO,ref:'main'}]})
  const s1=await h.service.apply(h.writeCtx(h.alice),applyBody(p1,'head-apply-1'))
  assert.equal(s1.revision,1)

  const p2=await h.service.preview(h.writeCtx(h.alice),{...SCOPE,revision:1,sources:[{kind:'githubRef',repository:REPO,ref:'main'}]})
  h.fake.state.refs['heads/main']=GH_H2
  await assert.rejects(
    h.service.apply(h.writeCtx(h.alice),applyBody(p2,'head-moved-apply')),
    e=>{assert.equal(e.status,409);assert.match(e.code,/HEAD|SOURCE/);return true},
  )
  assert.deepEqual(await h.service.state(h.readCtx(h.alice),{...SCOPE}),s1,'stale head confirmation refused and previous Snapshot preserved')

  const p3=await h.service.preview(h.writeCtx(h.alice),{...SCOPE,revision:1,sources:[{kind:'githubRef',repository:REPO,ref:'main'}]})
  assert.equal(p3.anchor.headSha,GH_H2)
  const s3=await h.service.apply(h.writeCtx(h.alice),applyBody(p3,'head-moved-repreview'))
  assert.equal(s3.revision,2)
  assert.equal(s3.anchor.headSha,GH_H2)
  assert.equal(s3.previousRevision,1)
})

test('J03 partial coverage from rate limit can apply content with diagnostics but never advances watermark',async t=>{
  const h=await harness(t)
  const p1=await h.service.preview(h.writeCtx(h.alice),{...SCOPE,revision:0,sources:[{kind:'githubRef',repository:REPO,ref:'main'}]})
  await h.service.apply(h.writeCtx(h.alice),applyBody(p1,'wm-base'))
  const wmRowsBefore=h.store.select('SELECT * FROM continuity_watermarks',[],10)
  assert.ok(wmRowsBefore.length>=1,'complete read stored github watermark')

  h.fake.state.intercept=url=>{
    if(url.pathname.includes('/issues')||url.pathname.includes('/pulls')){
      return {status:403,headers:{'x-ratelimit-remaining':'0'},body:JSON.stringify({message:'API rate limit exceeded'})}
    }
    return undefined
  }
  const p2=await h.service.preview(h.writeCtx(h.alice),{...SCOPE,revision:1,sources:[{kind:'githubRef',repository:REPO,ref:'main'}]})
  assert.ok(p2.gaps.length>0,'partial read diagnostics appear in Proposal gaps')
  const s2=await h.service.apply(h.writeCtx(h.alice),applyBody(p2,'wm-partial-apply'))
  assert.equal(s2.revision,2,'partial content still applies')
  assert.equal(s2.coverage.status,'partial','incomplete coverage explicit on Snapshot')
  assert.ok(s2.coverage.gaps.length>0)
  const wmRowsAfter=h.store.select('SELECT * FROM continuity_watermarks',[],10)
  assert.deepEqual(wmRowsAfter,wmRowsBefore,'incomplete source read never advances stored watermark')
})

test('C04 handoff and C05 receipt run through C06 service with Store persistence and idempotency',async t=>{
  const h=await harness(t)
  const pkg=await h.service.handoff(h.writeCtx(h.alice),{
    scope:SCOPE,taskKey:TK1,revision:0,requestId:'ho-req-1',mode:'execute',lang:'zh-CN',
  })
  assert.ok(pkg.handoff||parseHandoff(pkg).ok,'handoff result contains valid Handoff')
  const handoff=pkg.handoff??pkg
  assert.equal(parseHandoff(handoff).ok,true)
  assert.equal(handoff.taskKey.taskId,'T1')
  const pkgAgain=await h.service.handoff(h.writeCtx(h.alice),{
    scope:SCOPE,taskKey:TK1,revision:0,requestId:'ho-req-1',mode:'execute',lang:'zh-CN',
  })
  assert.equal((pkgAgain.handoff??pkgAgain).handoffId,handoff.handoffId)
  await assert.rejects(
    h.service.handoff(h.writeCtx(h.alice),{scope:SCOPE,taskKey:TK1,revision:0,requestId:'ho-req-1',mode:'review',lang:'zh-CN'}),
    e=>e.status===409,
  )
  const got=await h.service.getHandoff(h.readCtx(h.alice),{handoffId:handoff.handoffId})
  assert.ok(got)
  assert.equal((got.handoff??got).handoffId,handoff.handoffId)
  const {service:reopened}=h.reopenService()
  const afterRestart=await reopened.getHandoff(h.readCtx(h.alice),{handoffId:handoff.handoffId})
  assert.equal((afterRestart.handoff??afterRestart).handoffId,handoff.handoffId)

  const receiptPreview=await reopened.receipt(h.writeCtx(h.alice),{
    ...SCOPE,handoffId:handoff.handoffId,requestId:'rcpt-svc-1',
    text:'外部 Agent 回报：已完成部分实现，verify:unit FAIL。详见提交。',
  })
  assert.ok(receiptPreview.proposal)
  assert.equal(parseProposal(receiptPreview.proposal).ok,true,JSON.stringify(parseProposal(receiptPreview.proposal).error))
  assert.equal(receiptPreview.canAdvanceWatermark,false)
  const applied=await reopened.apply(h.writeCtx(h.alice),{
    ...SCOPE,previewId:receiptPreview.proposal.previewId,sourceDigest:receiptPreview.proposal.sourceDigest,
    expectedRevision:receiptPreview.proposal.expectedRevision,requestId:'rcpt-apply-1',
    decisions:receiptPreview.proposal.conflicts.map(c=>({sourceId:String(c.sourceId),action:'EXCLUDE'})),
  })
  assert.equal(parseSnapshot(applied).ok,true)
  assert.equal(applied.revision,1)

  const clues=await reopened.receiptClues(h.readCtx(h.alice),{...SCOPE})
  assert.ok(Array.isArray(clues.clues))
})

test('expired preview is refused on apply, and an identical fresh re-preview refreshes TTL and applies cleanly',async t=>{
  const h=await harness(t)
  const p1=await h.service.preview(h.writeCtx(h.alice),{...SCOPE,revision:0,local:{alias:'ws-main',read:true}})
  h.clock.iso=new Date(Date.parse(NOW)+20*60*1000).toISOString()
  await assert.rejects(
    h.service.apply(h.writeCtx(h.alice),applyBody(p1,'expired-apply')),
    e=>{assert.equal(e.status,409);assert.equal(e.code,'PREVIEW_EXPIRED');return true},
  )
  const uninit=await h.service.state(h.readCtx(h.alice),{...SCOPE})
  assert.equal(uninit.initialized,false,'expired apply left active view untouched')
  const p2=await h.service.preview(h.writeCtx(h.alice),{...SCOPE,revision:0,local:{alias:'ws-main',read:true}})
  assert.equal(p2.previewId,p1.previewId,'identical content keeps deterministic previewId')
  assert.ok(Date.parse(p2.expiresAt)>Date.parse(p1.expiresAt),'re-preview refreshed expiresAt TTL')
  const snap=await h.service.apply(h.writeCtx(h.alice),applyBody(p2,'refreshed-apply'))
  assert.equal(snap.revision,1)
})

test('session, origin, CSRF and project permission checks enforced by real session service',async t=>{
  const h=await harness(t)
  await assert.rejects(
    h.service.preview({request:{method:'POST',path:'/api/v1/continuity/preview',origin:ORIGIN,body:{...SCOPE}},traceId:'trace-anon'},{...SCOPE,sources:[]}),
    e=>e.status===401,
  )
  await assert.rejects(
    h.service.apply(h.writeCtx(h.alice,applyBody({previewId:'pv-x',sourceDigest:'0'.repeat(64),expectedRevision:0},'x'),{csrf:'wrong-csrf-token'})),
    e=>e.status===403&&(e.code==='CSRF_REFUSED'||e.code==='ORIGIN_REFUSED'),
  )
  await assert.rejects(
    h.service.apply(h.writeCtx(h.alice,applyBody({previewId:'pv-x',sourceDigest:'0'.repeat(64),expectedRevision:0},'y'),{origin:'http://evil.example'})),
    e=>e.status===403,
  )

  const outsiderAuth=await h.login('outsider',false)
  await assert.rejects(h.service.state(h.readCtx(outsiderAuth),{...SCOPE}),e=>e.status===404||e.status===403)
  const p=await h.service.preview(h.writeCtx(h.alice),{...SCOPE,revision:0,local:{alias:'ws-main',read:true}})
  await assert.rejects(h.service.apply(h.writeCtx(h.reader),applyBody(p,'reader-apply')),e=>e.status===403)
  await assert.rejects(h.service.restore(h.writeCtx(h.reader),{...SCOPE,targetRevision:1,expectedRevision:0,requestId:'reader-restore'}),e=>e.status===403)
})
