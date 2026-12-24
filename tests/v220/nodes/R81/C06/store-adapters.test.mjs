import test from 'node:test'
import assert from 'node:assert/strict'
import {openKnown} from '../../../../../apps/tally-host/src/storage/index.ts'
import {registerMigrations} from '../../../../../apps/tally-host/src/routes/index.ts'
import {createContinuityStore} from '../../../../../apps/tally-host/src/continuity/store.ts'
import {openTempStore,NOW,hex64,taskSpecs} from './fixtures.mjs'

const S={projectId:'p1',versionId:'v1',repoId:'r1',ref:'main'}
const TK1={projectId:'p1',versionId:'v1',phase:'implementation',taskId:'T1'}
const TK2={projectId:'p1',versionId:'v1',phase:'implementation',taskId:'T2'}

function handoffRecord(id,requestKey,overrides={}){
  return {
    handoff:{
      schemaVersion:1,handoffId:id,scope:{projectId:'p1',versionId:'v1',repoId:'r1',ref:'main',actor:'u1'},taskKey:TK1,
      baseSha:'a'.repeat(40),planDigest:'b'.repeat(64),goal:'Implement alpha',writeSet:['src/alpha.ts'],
      acceptance:['verify:unit'],sourceRefs:[],previousAttempts:[],gaps:[],returnFormat:'receipt-v1',
    },
    requestKey,requestDigest:hex64('digest-'+requestKey),owner:'u1',revision:0,mode:'execute',lang:'zh-CN',createdAt:NOW,context:{},
    ...overrides,
  }
}

test('Store-backed HandoffStoragePort is atomic under races, idempotent and survives cold reopen',async t=>{
  const migs=registerMigrations()
  const {store,directory}=openTempStore(t,{migrations:migs})
  const cs=createContinuityStore(store)
  const hs=cs.handoffs
  const r1=handoffRecord('ho-1','rk-1')
  assert.equal((await hs.getById('ho-1')),null)
  assert.equal((await hs.getByRequest('rk-1')),null)
  const a=await hs.putIfAbsent(r1)
  assert.equal(a.handoff.handoffId,'ho-1')

  // Same requestKey, different record racing concurrently -> both receive the single winner.
  const contenders=await Promise.all(Array.from({length:8},(_,i)=>hs.putIfAbsent(handoffRecord('ho-race-'+i,'rk-shared'))))
  assert.ok(contenders.every(c=>c.handoff.handoffId===contenders[0].handoff.handoffId))
  assert.equal((await hs.getByRequest('rk-shared')).handoff.handoffId,contenders[0].handoff.handoffId)
  // Same handoffId with another requestKey -> original wins.
  const sameId=await hs.putIfAbsent(handoffRecord('ho-1','rk-other'))
  assert.equal(sameId.requestKey,'rk-1')

  await hs.putIfAbsent(handoffRecord('ho-2','rk-2'))
  assert.equal((await hs.findLatest(S,TK1)).handoff.handoffId,'ho-2')
  assert.equal((await hs.listByScope(S)).length,3)
  assert.equal((await hs.listByScope({...S,projectId:'p-other'})).length,0)
  assert.equal((await hs.getByRequest('rk-none')),null)

  const expectedHo1=await hs.getById('ho-1')
  store.close()
  const reopened=openKnown({directory,namespace:'tally',migrations:migs})
  assert.equal(reopened.kind,'opened')
  t.after(()=>{try{reopened.store.close()}catch{}})
  const hs2=createContinuityStore(reopened.store).handoffs
  assert.deepEqual(await hs2.getById('ho-1'),expectedHo1)
  assert.equal((await hs2.findLatest(S,TK1)).handoff.handoffId,'ho-2')
})

test('Store-backed ReceiptPreviewStore dedupes requests/clues/decisions by key and scope across restart',async t=>{
  const migs=registerMigrations()
  const {store,directory}=openTempStore(t,{migrations:migs})
  const rp=createContinuityStore(store).receiptPreviews
  const reqKey=JSON.stringify(['u1','p1','v1','req-1'])
  const result={proposal:{previewId:'pv-1'}}
  const put1=await rp.putRequestIfAbsent({requestKey:reqKey,requestDigest:'x'.repeat(64),result,createdAt:NOW})
  assert.deepEqual(put1.result,result)
  const again=await rp.putRequestIfAbsent({requestKey:reqKey,requestDigest:'y'.repeat(64),result:{different:true},createdAt:NOW})
  assert.equal(again.requestDigest,'x'.repeat(64),'existing request row never overwritten')
  assert.deepEqual(await rp.getRequest(reqKey),put1)

  const clue=id=>({
    clueId:id,scope:{projectId:'p1',versionId:'v1',repoId:'r1',ref:'main'},sourceId:'src-1',sourceKind:'report',
    reasonCodes:['UNKNOWN_REPORT_PENDING_VERIFICATION'],status:'PENDING_VERIFICATION',title:'pending',excerpt:'excerpt',
    links:[],claims:[],missing:[],sourceSha:null,treeSha:null,changedPaths:[],anchorRevision:0,createdAt:NOW,
  })
  await rp.putClueIfAbsent(clue('clue-a'))
  await rp.putClueIfAbsent(clue('clue-a'))
  await rp.putClueIfAbsent(clue('clue-b'))
  const otherScopeClue={...clue('clue-c'),scope:{projectId:'p2',versionId:'v1',repoId:'r1',ref:'main'}}
  await rp.putClueIfAbsent(otherScopeClue)
  assert.deepEqual((await rp.listClues(S)).map(c=>c.clueId),['clue-a','clue-b'])
  assert.deepEqual((await rp.listClues({...S,repoId:'r-other'})).map(c=>c.clueId),[])
  assert.deepEqual((await rp.listClues({...S,projectId:'p2'})).map(c=>c.clueId),['clue-c'])

  const mkDecision=(reason,sourceId='src-1')=>({
    decisionId:'pd-'+hex64(reason).slice(0,16),sourceId,action:'INCLUDE',taskKeys:[TK1],decidedBy:'u1',origin:'HUMAN',reason,decidedAt:NOW,
  })
  const d1=mkDecision('first'),d1b={...d1},d2=mkDecision('second','src-2')
  await rp.putDecisionIfAbsent(d1,S)
  await rp.putDecisionIfAbsent(d1b,S) // same decisionId dedupes
  await rp.putDecisionIfAbsent(d2,S)
  const listed=await rp.listDecisions(S)
  assert.equal(listed.length,2)
  assert.ok(listed[0].seq<listed[1].seq)
  assert.equal(listed[0].decision.reason,'first')

  store.close()
  const reopened=openKnown({directory,namespace:'tally',migrations:migs})
  assert.equal(reopened.kind,'opened')
  t.after(()=>{try{reopened.store.close()}catch{}})
  const rp2=createContinuityStore(reopened.store).receiptPreviews
  assert.deepEqual((await rp2.listClues(S)).map(c=>c.clueId),['clue-a','clue-b'])
  assert.equal((await rp2.listDecisions(S)).length,2)
  assert.deepEqual(await rp2.getRequest(reqKey),put1)
})

test('C02 source readers and project remote ports are never invoked inside Store transactions',async t=>{
  const {store}=openTempStore(t,{migrations:registerMigrations()})
  const realTransact=store.transact.bind(store)
  let inTx=false,remoteInsideTx=0
  const wrapped={...store,transact(expected,work){
    return realTransact(expected,tx=>{
      inTx=true
      try{return work(tx)}finally{inTx=false}
    })
  }}
  const {createContinuityService}=await import('../../../../../apps/tally-host/src/continuity/service.ts')
  const {createLocalGitSource}=await import('../../../../../apps/tally-host/src/continuity/sources/local-git.ts')
  const {makeLocalGitRepo,seedRegistry,seedProject,makeRealSessions}=await import('./fixtures.mjs')
  const repo=makeLocalGitRepo(t)
  seedRegistry(store,{rootRef:'ws-main'})
  const gitDir=repo.dir
  const localSrc=createLocalGitSource({workspacePath:()=>gitDir})
  const baseSession=makeRealSessions(store)
  const auth=await baseSession.login('alice',true)
  seedProject(store,{owner:auth.accountId})
  const remoteGuard=async fn=>{
    if(inTx)remoteInsideTx++
    return fn()
  }
  const service=createContinuityService({
    store:wrapped,sessions:baseSession.sessions,
    projects:{...baseSession.ports.projects,find:id=>remoteGuard(()=>baseSession.ports.projects.find(id)),versions:id=>remoteGuard(()=>baseSession.ports.projects.versions(id)),access:(p,a)=>remoteGuard(()=>baseSession.ports.projects.access(p,a))},
    repositories:baseSession.ports.repositories,approvedRoots:baseSession.ports.approvedRoots,
    local:{read:input=>remoteGuard(()=>localSrc.read(input))},
    taskIndex:{scanTasks:()=>remoteGuard(()=>Promise.resolve({data:[],nextCursor:null,completeness:{status:'complete',gaps:[]}}))},
    resolveTasks:()=>taskSpecs(),
    clock:()=>NOW,
  },{origin:'http://127.0.0.1:4179'})
  const ctx=baseSession.ctxFor(auth)
  const proposal=await service.preview(ctx,{projectId:'p1',versionId:'v1',repoId:'r1',ref:'main',local:{alias:'ws-main',read:true},revision:0})
  const snap=await service.apply(ctx,{projectId:'p1',versionId:'v1',repoId:'r1',ref:'main',previewId:proposal.previewId,sourceDigest:proposal.sourceDigest,expectedRevision:0,requestId:'outside-tx-1',decisions:[]})
  assert.equal(snap.revision,1)
  assert.equal(remoteInsideTx,0,'no source/project remote port ran inside a Store transaction')
})
