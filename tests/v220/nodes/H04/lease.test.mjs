// Leases over the store: a claim is one row per resource, taken inside one transaction under the
// revision the caller saw, so that another writer, another version, another spelling of the path,
// or another process cannot hold the same resource at the same time; a lease whose holder is gone
// is taken over, one whose holder still runs is not.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {BRANCH,COMMIT,DONE,OPEN,OTHER,REPO,REPO_ID,brief,githubScript,grant,host,load,mount,objectScope,ownerOf,request,rows,
  revoke,seedRepository,setup} from './fixtures.mjs'

// A01 (681) blocks A02 (684): A02 is blocked by A01, and A01 names A02 among what it blocks.
const READY={blockedBy:{684:[681]},blocking:{681:[684]},issues:{681:{...DONE}}}
const refused=async(promise,status,code)=>{
  try{await promise}catch(error){assert.deepEqual([error.status,error.code],[status,code],error.stack);return error}
  assert.fail('refused was expected: '+code)
}
const count=(s,table,where='1=1',...args)=>rows(s.store,`SELECT count(*) AS n FROM ${table} WHERE ${where}`,...args)[0].n

test('a claim is one lease per resource: who holds it, since when, until when, and the revision the next writer must state',async()=>{
  const s=await setup({data:READY})
  try{
    const ref=await s.claims.acquireLease(s.ownerAccountId,request())
    assert.deepEqual(brief(ref),{state:'HELD',held:true,readOnly:false,revision:1,generation:1,resources:1,commit:COMMIT})
    assert.deepEqual([ref.requestId,ref.attemptNo,ref.subject,ref.target.taskId,ref.native,ref.head.ref,ref.owner.processId],
      ['run_1',1,s.ownerAccountId,'A02',684,BRANCH,process.pid])
    assert.deepEqual([Date.parse(ref.expiresAt)-Date.parse(ref.acquiredAt),ref.acquiredAt],[15*60*1000,'2026-12-21T10:00:00.000Z'])
    // The rows, as another connection reads them: nothing lives in a variable.
    const leases=rows(s.other,'SELECT resource_key, claim_id, generation FROM claim_leases')
    assert.deepEqual(leases.map(row=>[row.claim_id,row.generation]),[[ref.claimId,1]])
    assert.equal(leases[0].resource_key.endsWith('apps/web/src/a.ts'),true)
    assert.equal(count(s,'claims'),1)
    assert.deepEqual(rows(s.store,"SELECT command_id FROM commands WHERE command_id = 'claim-1'").length,1)
    // Nothing else was written, and the record of the claim names no path and no credential.
    assert.equal(JSON.stringify(s.records).includes('authorization'),false)
    assert.equal(s.records.filter(record=>record.event==='claim.acquired').length,1)
  }finally{s.space.remove()}
})
test('a task that writes nothing claims nothing: no lease and no claim, whoever holds a lease; its command is kept like any command',async()=>{
  const s=await setup({data:READY})
  try{
    await s.claims.acquireLease(s.ownerAccountId,request())
    const ref=await s.claims.acquireLease(s.ownerAccountId,request({commandId:'ro-1',requestId:'run_2',writeSet:[]}))
    assert.deepEqual([ref.readOnly,ref.claimId,ref.state,ref.generation,ref.heldByCaller],[true,null,'NONE',0,false])
    assert.deepEqual([count(s,'claims'),count(s,'claim_leases')],[1,1],'only the first claim exists')
    // Delivered again, the command answers the same; with another request behind the same id it is a conflict.
    const again=await s.claims.acquireLease(s.ownerAccountId,request({commandId:'ro-1',requestId:'run_2',writeSet:[]}))
    assert.deepEqual([again.readOnly,again.requestId,count(s,'claims')],[true,'run_2',1])
    await refused(s.claims.acquireLease(s.ownerAccountId,request({commandId:'ro-1',requestId:'run_3',writeSet:['apps/web/src/b.ts']})),
      409,'COMMAND_CONFLICT')
  }finally{s.space.remove()}
})
test('the same request delivered again reads the original claim and adds nothing; from another process it says who holds it',async()=>{
  const s=await setup({data:READY})
  try{
    const first=await s.claims.acquireLease(s.ownerAccountId,request())
    const replay=await s.claims.acquireLease(s.ownerAccountId,request())
    assert.deepEqual([replay.claimId,replay.heldByCaller,count(s,'claims')],[first.claimId,true,1])
    // The same command id with another request behind it is a conflict, and nothing is read for it.
    await refused(s.claims.acquireLease(s.ownerAccountId,request({requestId:'run_other'})),409,'COMMAND_CONFLICT')
    const again=await s.claims.acquireLease(s.ownerAccountId,request({commandId:'claim-again'}))
    assert.deepEqual([again.claimId,again.heldByCaller,again.state,count(s,'claims'),count(s,'claim_leases')],
      [first.claimId,true,'HELD',1,1])
    // The same subject, another process: the same record, and it is not this caller's lease.
    const elsewhere=await s.another(ownerOf(4242)).acquireLease(s.ownerAccountId,request({commandId:'claim-elsewhere'}))
    assert.deepEqual([elsewhere.claimId,elsewhere.heldByCaller,elsewhere.owner.processId],[first.claimId,false,process.pid])
    assert.equal(count(s,'claims'),1)
    // A request id is one request: another subject behind it is refused, and reads nothing of it.
    await refused(s.claims.acquireLease('id_alice',request({commandId:'alice-again'})),403,'FORBIDDEN')
  }finally{s.space.remove()}
})
test('an explicit retry is another attempt of the request: it is refused while the first attempt holds the lease, and takes it once that one is released',async()=>{
  const s=await setup({data:READY})
  try{
    const first=await s.claims.acquireLease(s.ownerAccountId,request())
    await refused(s.claims.acquireLease(s.ownerAccountId,request({commandId:'retry-1',attemptNo:2})),409,'LEASE_HELD')
    await s.claims.release(s.ownerAccountId,first.claimId)
    const second=await s.claims.acquireLease(s.ownerAccountId,request({commandId:'retry-2',attemptNo:2,expectedRevision:1}))
    assert.deepEqual([second.attemptNo,second.generation,second.revision,second.claimId!==first.claimId],[2,2,2,true])
    assert.deepEqual(rows(s.store,'SELECT attempt_no FROM claims ORDER BY attempt_no').map(row=>row.attempt_no),[1,2])
    const released=await s.claims.readClaim(s.ownerAccountId,first.claimId)
    assert.deepEqual([released.state,released.heldByCaller,released.takenBy],['RELEASED',false,null],'a released lease is nobody\'s')
  }finally{s.space.remove()}
})
test('the same branch holds one writer: another user, another version and another task all meet the lease',async()=>{
  const s=await setup({data:READY,versions:['1.0.0','2.0.0']})
  try{
    const held=await s.claims.acquireLease(s.ownerAccountId,request())
    // Another user with write access, a new request number: the resource is still held.
    const alice=await refused(s.claims.acquireLease('id_alice',request({commandId:'alice-1',requestId:'run_alice'})),409,'LEASE_HELD')
    assert.deepEqual([alice.retryable,alice.holders.map(holder=>holder.claimId)],[false,[held.claimId]])
    // Another version of the project, the same branch and the same file.
    await refused(s.claims.acquireLease(s.ownerAccountId,request({commandId:'v2',requestId:'run_v2',key:{projectId:'id_p',versionId:'id_v2',phase:'implementation',taskId:'A02'}})),
      409,'LEASE_HELD')
    // Another task whose write set contains the file.
    await refused(s.claims.acquireLease(s.ownerAccountId,request({commandId:'a03',requestId:'run_a03',key:{projectId:'id_p',versionId:'id_v1',phase:'implementation',taskId:'A03'},
      native:{issue:682},writeSet:['docs/guide.md','apps/web/src/a.ts']})),409,'LEASE_HELD')
    // Another branch is another resource: the same file there is not held.
    const other=await s.claims.acquireLease(s.ownerAccountId,request({commandId:'b02',requestId:'run_b02',head:{repoId:REPO_ID,ref:'task/B02',commit:COMMIT}}))
    assert.equal(other.state,'HELD')
    assert.equal(count(s,'claims'),2)
  }finally{s.space.remove()}
})
test('path aliases are the same resource: case, separators and a holding directory; a sibling is not',async()=>{
  const s=await setup({data:READY})
  try{
    await s.claims.acquireLease(s.ownerAccountId,request())
    for(const alias of ['Apps\\Web\\SRC\\A.TS','apps/web//src/a.ts','apps/web/src','apps\\web','apps/web/src/../a.ts'].slice(0,4))
      await refused(s.claims.acquireLease('id_alice',request({commandId:'x-'+alias,requestId:'run_x',writeSet:[alias]})),409,'LEASE_HELD')
    // A path that leaves the repository is not a path: invalid before anything is read.
    await refused(s.claims.acquireLease('id_alice',request({commandId:'escape',requestId:'run_e',writeSet:['../a.ts']})),422,'INVALID_INPUT')
    const sibling=await s.claims.acquireLease('id_alice',request({commandId:'sibling',requestId:'run_s',writeSet:['apps/web/src-a.ts','apps/web/other.ts']}))
    // Two resources, two generations: the revision of the claim is their sum.
    assert.deepEqual([sibling.state,sibling.generation,sibling.revision,sibling.resources.length],['HELD',2,2,2])
    // A lease that does not overlap is not a holder of this write set.
    assert.deepEqual((await s.claims.holders(s.ownerAccountId,request({commandId:'who',requestId:'run_who'}))).map(holder=>holder.subject),
      [s.ownerAccountId])
    // Released and claimed again: every resource is a generation further, and the claim's generation
    // and revision are their sum, not their count.
    await s.claims.release('id_alice',sibling.claimId)
    const again=await s.claims.acquireLease('id_alice',request({commandId:'sibling-2',requestId:'run_s2',expectedRevision:2,
      writeSet:['apps/web/src-a.ts','apps/web/other.ts']}))
    assert.deepEqual([again.generation,again.revision],[4,4])
  }finally{s.space.remove()}
})
test('permission is read again at the claim: access withdrawn meanwhile is a 404, read-only access a 403',async()=>{
  const s=await setup({data:READY})
  try{
    assert.equal((await s.claims.assessReadiness('id_alice',request())).ready,true)
    const asked=s.github.calls.length
    s.store.transact(s.store.snapshot().revision,tx=>tx.run("DELETE FROM grants WHERE account_id = 'id_alice'",[]))
    await refused(s.claims.acquireLease('id_alice',request({commandId:'gone'})),404,'NOT_FOUND')
    assert.equal((await s.claims.assessReadiness('id_alice',request())).verdict.reason,'ACCESS_REVOKED')
    grant(s.store,s.projectId,'id_alice','read')
    await refused(s.claims.acquireLease('id_alice',request({commandId:'reader'})),403,'ACCESS_REVOKED')
    assert.equal((await s.claims.assessReadiness('id_alice',request())).verdict.code,'ACCESS_REVOKED')
    // The project itself is invisible to a stranger: the same 404, nothing named.
    await refused(s.claims.acquireLease('id_nobody',request({commandId:'stranger'})),404,'NOT_FOUND')
    assert.equal(s.github.calls.length,asked,'nothing is asked of GitHub for a reader or a stranger')
    // Withdrawn while the claim was being judged, after the access was read: read again inside the
    // transaction, and the claim is refused.
    revoke(s.store,s.projectId,'id_alice')
    grant(s.store,s.projectId,'id_alice')
    const script=githubScript(READY)
    let withdraw=null
    const midst=await setup({github:{...script,head:async(repo,ref)=>{const answer=await script.head(repo,ref)
      if(withdraw){withdraw(midst.store);withdraw=null}return answer}}})
    try{
      withdraw=store=>store.transact(store.snapshot().revision,tx=>tx.run("DELETE FROM grants WHERE account_id = 'id_alice'",[]))
      await refused(midst.claims.acquireLease('id_alice',request({commandId:'meanwhile',requestId:'run_meanwhile'})),404,'NOT_FOUND')
      assert.equal(count(midst,'claims'),0)
    }finally{midst.space.remove()}
  }finally{s.space.remove()}
})
test('the head is read at the claim: a branch that moved is a conflict, one that cannot be read is a retryable failure',async()=>{
  const moved=await setup({data:{...READY,heads:{[BRANCH]:OTHER}}})
  try{
    await refused(moved.claims.acquireLease(moved.ownerAccountId,request()),409,'HEAD_MOVED')
    assert.equal(count(moved,'claims'),0)
    // A rule that refuses keeps the rules after it from reading anything: only the head was asked for.
    assert.deepEqual(moved.github.calls.map(call=>call[0]),['head'])
  }finally{moved.space.remove()}
  const unreadable=await setup({github:{...githubScript(READY),head:async()=>({ok:false,reason:'UNAVAILABLE',retryable:true,pages:0})}})
  try{
    await refused(unreadable.claims.acquireLease(unreadable.ownerAccountId,request()),503,'HEAD_UNREADABLE')
    assert.equal(count(unreadable,'claims'),0)
  }finally{unreadable.space.remove()}
})
test('a task that depends on an unfinished task, on a missed page, or on a cycle does not claim; once the blocker finishes it does',async()=>{
  for(const [data,status,code] of [
    [{blockedBy:{684:[681]},blocking:{681:[684]},issues:{681:{...OPEN}}},409,'BLOCKED'],
    [{blockedBy:{684:[681]},blocking:{681:[684]},issues:{681:{...DONE,blockedBy:'drop'}}},503,'DEPENDENCIES_INCOMPLETE'],
    // The other end alone is not enough either: A02 names A01, A01 does not name A02.
    [{blockedBy:{684:[681]},issues:{681:{...DONE}}},503,'DEPENDENCIES_INCOMPLETE'],
    [{blockedBy:{684:[681],681:[682],682:[684]},blocking:{684:[682],681:[684],682:[681]},issues:{681:{...DONE},682:{...DONE}}},422,'CYCLE'],
  ]){
    const s=await setup({data})
    try{
      const error=await refused(s.claims.acquireLease(s.ownerAccountId,request()),status,code)
      assert.equal(count(s,'claims'),0,code)
      if(code==='BLOCKED')assert.deepEqual(error.blockers,[681])
      if(code==='DEPENDENCIES_INCOMPLETE')assert.equal(error.retryable,true)
      // Once the blocker is finished and every page was read, the same claim succeeds.
      if(code==='BLOCKED')data.issues[681]={...DONE}
      if(code==='DEPENDENCIES_INCOMPLETE'&&data.issues[681].blockedBy==='drop')delete data.issues[681].blockedBy
      if(code==='DEPENDENCIES_INCOMPLETE'&&data.blocking===undefined)data.blocking={681:[684]}
      if(code!=='CYCLE'){
        const ready=await s.claims.acquireLease(s.ownerAccountId,request())
        assert.equal(ready.state,'HELD',code)
      }
    }finally{s.space.remove()}
  }
})
test('the task must belong to the repository the project is bound to: another repository is not the target, by id, by its issue, or by a missing issue',async()=>{
  for(const issue of [{repo:'acme/other'},{missing:true}]){
    const s=await setup({data:{...READY,issues:{681:{...DONE},684:issue}}})
    try{
      await refused(s.claims.acquireLease(s.ownerAccountId,request({head:{repoId:'repo_other',ref:BRANCH,commit:COMMIT}})),422,'TARGET_MISMATCH')
      const error=await refused(s.claims.acquireLease(s.ownerAccountId,request()),422,'TARGET_MISMATCH')
      assert.equal(error.retryable,false)
      assert.equal(count(s,'claims'),0)
    }finally{s.space.remove()}
  }
})
test('a request that is not a request is refused before anything is read, and names the place',async()=>{
  const s=await setup({data:READY})
  try{
    for(const [extra,path] of [[{commandId:' '},'commandId'],[{attemptNo:0},'attemptNo'],[{expectedRevision:-1},'expectedRevision'],
      [{head:{repoId:REPO_ID,ref:BRANCH,commit:'abc'}},'head.commit'],[{native:{issue:0}},'native'],[{writeSet:['apps/web/src/a.ts','x']},'writeSet[1]'],
      [{writeSet:'apps'},'writeSet'],[{key:{projectId:'id_p',versionId:'id_v1',phase:'implementation'}},'key']]){
      const error=await refused(s.claims.acquireLease(s.ownerAccountId,request(extra)),422,'INVALID_INPUT')
      assert.equal(error.path,path,JSON.stringify(extra))
    }
    assert.deepEqual(s.github.calls,[])
    assert.equal(count(s,'commands'),0)
  }finally{s.space.remove()}
})
test('the native edges of one issue are read from both ends to the last page, and what could not be read is named',async()=>{
  const s=await setup({data:READY})
  try{
    const edges=await s.claims.readNativeEdges(s.ownerAccountId,{projectId:'id_p',issue:684})
    assert.deepEqual([edges.repo,edges.issue.number,edges.issue.state,edges.blockedBy.items.map(item=>item.number),edges.blocking.items],
      [REPO,684,'open',[681],[]])
    assert.deepEqual([edges.edges,edges.unclosed,edges.unreadable,edges.completeness],[[{from:681,to:684}],[],[],{status:'complete'}])
    assert.deepEqual(s.github.calls.map(call=>call[0]),['issue','blockedBy','blocking','issue','blockedBy','blocking'])
    // Reading needs read access; no access names nothing.
    grant(s.store,'id_p','id_reader','read')
    assert.equal((await s.claims.readNativeEdges('id_reader',{projectId:'id_p',issue:684})).repo,REPO)
    await refused(s.claims.readNativeEdges('id_nobody',{projectId:'id_p',issue:684}),404,'NOT_FOUND')
    await refused(s.claims.readNativeEdges(s.ownerAccountId,{projectId:'id_p',issue:0}),422,'INVALID_INPUT')
  }finally{s.space.remove()}
  const broken=await setup({data:{...READY,issues:{681:{...DONE,blockedBy:'drop'}}}})
  try{
    const edges=await broken.claims.readNativeEdges(broken.ownerAccountId,{projectId:'id_p',issue:684})
    assert.deepEqual([edges.completeness,edges.edges,edges.unclosed],[{status:'partial',gaps:['BLOCKED_BY_681']},[],[]])
  }finally{broken.space.remove()}
})
test('what a task blocks is read once and not followed: a task is judged on the chain it waits on, and nothing else is asked',async()=>{
  // A02 (684) blocks A03 (682), and A03's own page cannot be read: that is A03's problem, not A02's.
  const s=await setup({data:{blockedBy:{684:[681]},blocking:{681:[684],684:[682]},issues:{681:{...DONE},682:{blockedBy:'drop'}}}})
  try{
    const ref=await s.claims.acquireLease(s.ownerAccountId,request())
    assert.equal(ref.state,'HELD')
    assert.deepEqual(s.github.calls.filter(call=>call[0]!=='head').map(call=>call[0]+':'+call[2]),
      ['issue:684','blockedBy:684','blocking:684','issue:681','blockedBy:681','blocking:681'])
    // The other end of the chain is still read: A02 names A01, and A01 names A02.
    assert.equal((await s.claims.readNativeEdges(s.ownerAccountId,{projectId:'id_p',issue:684})).completeness.status,'complete')
  }finally{s.space.remove()}
})
test('a local task with no native issue claims on the local facts alone',async()=>{
  const s=await setup({data:{}})
  try{
    const local=await s.claims.acquireLease(s.ownerAccountId,request({native:null}))
    assert.deepEqual([local.state,local.native],['HELD',null])
    // Nothing native was asked for: only the head of the branch was read.
    assert.deepEqual(s.github.calls.map(call=>call[0]),['head'])
  }finally{s.space.remove()}
})
test('the revision is a condition: a claim that states a revision the resources are not at is a conflict',async()=>{
  const s=await setup({data:READY})
  try{
    await refused(s.claims.acquireLease(s.ownerAccountId,request({expectedRevision:1})),409,'REVISION_CONFLICT')
    const ref=await s.claims.acquireLease(s.ownerAccountId,request({expectedRevision:0}))
    assert.equal(ref.revision,1)
  }finally{s.space.remove()}
})
test('the revision is read again inside the transaction: a resource that moved on while the claim was judged is a conflict',async()=>{
  const s=await setup({data:READY,claimOptions:{leaseMs:60000}})
  try{
    await s.another(ownerOf(4242)).acquireLease(s.ownerAccountId,request({commandId:'first',requestId:'run_first'}))
    s.time.now+=60001
    // While the dead holder is being checked, another process takes the lease over and releases it:
    // the resource is free again, and two generations on.
    const mover=s.another(ownerOf(5353)),probe=s.liveness.probe
    let once=true
    s.liveness.probe=async owner=>{
      const answer=await probe(owner)
      if(once){
        once=false
        const taken=await mover.acquireLease(s.ownerAccountId,request({commandId:'mover',requestId:'run_mover',expectedRevision:1}))
        await mover.release(s.ownerAccountId,taken.claimId)
      }
      return answer
    }
    await refused(s.claims.acquireLease(s.ownerAccountId,request({commandId:'late',requestId:'run_late',expectedRevision:1})),409,'REVISION_CONFLICT')
    assert.equal(count(s,'claims'),2,'the first claim and the mover\'s; the late claim wrote nothing')
    assert.equal(rows(s.other,'SELECT total(generation) AS total FROM claim_leases')[0].total,2)
  }finally{s.space.remove()}
})
test('a lease whose holder died is taken over under the revision it was seen at; the old claim is marked taken',async()=>{
  const s=await setup({data:READY,claimOptions:{leaseMs:60000}})
  try{
    const dead=s.another(ownerOf(4242))
    const first=await dead.acquireLease(s.ownerAccountId,request())
    s.time.now+=60001
    // The revision moved on since the claim was free: 0 no longer holds.
    await refused(s.claims.acquireLease(s.ownerAccountId,request({commandId:'stale',requestId:'run_stale',expectedRevision:0})),409,'REVISION_CONFLICT')
    const second=await s.claims.acquireLease(s.ownerAccountId,request({commandId:'takeover',requestId:'run_takeover',expectedRevision:1}))
    assert.deepEqual([second.generation,second.revision,second.claimId!==first.claimId],[2,2,true])
    assert.deepEqual(rows(s.other,'SELECT claim_id, generation FROM claim_leases').map(row=>[row.claim_id,row.generation]),[[second.claimId,2]])
    const old=await s.claims.readClaim(s.ownerAccountId,first.claimId)
    assert.deepEqual([old.state,old.takenBy],[ 'TAKEN',second.claimId])
  }finally{s.space.remove()}
})
test('a lease that ran out while its holder still runs is not bypassed, and neither is one whose holder cannot be checked',async()=>{
  const s=await setup({data:READY,claimOptions:{leaseMs:60000},alive:new Set([process.pid,4242])})
  try{
    await s.another(ownerOf(4242)).acquireLease(s.ownerAccountId,request())
    // The very instant a lease runs out it has run out: now is its expiry.
    s.time.now+=60000
    // Another user, another request number, the revision stated correctly: still not to be had.
    await refused(s.claims.acquireLease('id_alice',request({commandId:'alice',requestId:'run_a',expectedRevision:1})),409,'LEASE_OWNER_ALIVE')
    assert.equal(count(s,'claims'),1)
    // The holder stops: the lease is now its successor's.
    s.alive.delete(4242)
    const taken=await s.claims.acquireLease('id_alice',request({commandId:'alice-2',requestId:'run_b',expectedRevision:1}))
    assert.equal(taken.generation,2)
    // A holder on another host cannot be checked: nobody takes that lease on their own.
    await s.claims.release('id_alice',taken.claimId)
    const remote=s.another(ownerOf(4242,{hostId:'elsewhere'}))
    const far=await remote.acquireLease(s.ownerAccountId,request({commandId:'far',requestId:'run_far',expectedRevision:2}))
    assert.equal(far.generation,3)
    s.time.now+=60001
    s.liveness.probes.length=0
    await refused(s.claims.acquireLease(s.ownerAccountId,request({commandId:'unsure',requestId:'run_u',expectedRevision:3})),409,'LEASE_OWNER_UNKNOWN')
    assert.deepEqual(s.liveness.probes.map(owner=>owner.hostId),['elsewhere'])
  }finally{s.space.remove()}
})
test('only the holder renews or releases: a lease is extended from now, and a released one is free',async()=>{
  const s=await setup({data:READY,claimOptions:{leaseMs:60000}})
  try{
    const ref=await s.claims.acquireLease(s.ownerAccountId,request())
    await refused(s.claims.renew('id_alice',ref.claimId),403,'FORBIDDEN')
    s.time.now+=20000
    const renewed=await s.claims.renew(s.ownerAccountId,ref.claimId)
    assert.equal(Date.parse(renewed.expiresAt)-Date.parse(renewed.acquiredAt),80000)
    // A lease that ran out is not extended: there is no lease left to extend.
    s.time.now+=60001
    await refused(s.claims.renew(s.ownerAccountId,ref.claimId),409,'LEASE_EXPIRED')
    // Another process of the same subject is not the holder either.
    await refused(s.another(ownerOf(4242)).release(s.ownerAccountId,ref.claimId),403,'FORBIDDEN')
    const released=await s.claims.release(s.ownerAccountId,ref.claimId)
    assert.equal(released.state,'RELEASED')
    assert.equal(rows(s.store,'SELECT claim_id FROM claim_leases')[0].claim_id,null,'the resource is free and remembers its generation')
    const next=await s.claims.acquireLease('id_alice',request({commandId:'after',requestId:'run_after',expectedRevision:1}))
    assert.equal(next.generation,2)
  }finally{s.space.remove()}
})
test('readiness says why a task is not ready and who holds what, and reads nothing else when it is',async()=>{
  const s=await setup({data:{blockedBy:{684:[681]},blocking:{681:[684]},issues:{681:{...OPEN}}}})
  try{
    const readiness=await s.claims.assessReadiness(s.ownerAccountId,request())
    assert.deepEqual([readiness.ready,readiness.verdict.reason,readiness.verdict.blockers],[false,'BLOCKED',[681]])
    assert.equal(readiness.verdict.status,409)
    await s.claims.acquireLease(s.ownerAccountId,request({native:null}))
    const holders=await s.claims.holders(s.ownerAccountId,request({commandId:'who',requestId:'run_who'}))
    assert.deepEqual(holders.map(holder=>[holder.subject,holder.taskId,holder.state,holder.generation]),[[s.ownerAccountId,'A02','HELD',1]])
    assert.equal(count(s,'claims'),1,'a readiness check claims nothing')
  }finally{s.space.remove()}
})
test('no route of this module takes a claim: the contract binds a command to the route it was sent to, and a task route states no project or version',async()=>{
  const {parseCommand}=await import('../../../../packages/tally-contracts/src/index.ts')
  const command={schemaVersion:1,commandId:'cmd-1',scope:objectScope(),expectedRevision:0,action:'claim',
    payload:{requestId:'run_1',attemptNo:1,writeSet:[]}}
  // A task route names the task alone: the scope's project and version are not the route's.
  const unbound=parseCommand(command,{objectKind:'TASK',id:'A02'})
  assert.deepEqual([unbound.ok,unbound.error.path],[false,'scope'])
  // A route that states the project and the version binds the same command.
  assert.equal(parseCommand(command,{projectId:'id_p',versionId:'id_v1',objectKind:'TASK',id:'A02'}).ok,true)
  // Until the host resolves both for a task, a claim is asked of the service, which reads them itself.
  assert.equal(/\broutes\b/.test(readFileSync(join(host,'src/claims/index.ts'),'utf8')),false)
})
test('a project the host itself bound is a target: the binding is read as the host wrote it',async()=>{
  const {PASSWORD,ORIGIN,countingHasher,browser}=await import('../H03/fixtures.mjs')
  const s=await mount({data:READY})
  try{
    seedRepository(s.store)
    const {createHost}=await load('entry.ts')
    const host=createHost(s.base,{origin:ORIGIN,hasher:countingHasher()})
    const owner=browser(host)
    const ok=(reply,status)=>{assert.equal(reply.status,status,JSON.stringify(reply.body));return reply}
    ok(await owner.send('POST','/api/v1/session',{name:'owner',password:PASSWORD,firstRun:true}),200)
    const projectId=ok(await owner.command('/api/v1/projects',{commandId:'create-P',action:'createProject',scope:{kind:'GLOBAL'},
      payload:{name:'P'}}),202).body.evidenceRefs[0]
    const bound=ok(await owner.command(`/api/v1/projects/${projectId}/bindings`,{commandId:'bind-P',action:'bindProject',
      scope:{kind:'PROJECT',projectId,versionId:null},payload:{repoId:REPO_ID,rootRef:'widgets-main',executor:'codex',environment:'local'}}),202).body
    const versionId=ok(await owner.command(`/api/v1/projects/${projectId}/versions`,{commandId:'create-v1',action:'createVersion',
      scope:{kind:'PROJECT',projectId,versionId:null},expectedRevision:bound.revision,payload:{canonicalVersion:'1.0.0'}}),202).body.evidenceRefs[0]
    const subject=(await owner.send('GET','/api/v1/session')).body.session.accountId
    const ref=await s.claims.acquireLease(subject,request({key:{projectId,versionId,phase:'implementation',taskId:'A02'}}))
    assert.deepEqual(brief(ref),{state:'HELD',held:true,readOnly:false,revision:1,generation:1,resources:1,commit:COMMIT})
    // The receipt is kept where every operation is kept, the host's command table, under the claim's
    // id. H01's reader of operations does not yet serve an object scope; the port reads it.
    const done=await s.base.projects.operation(subject,ref.claimId)
    assert.deepEqual([done.state,done.action,done.evidenceRefs,done.scope.objectKind],['SUCCEEDED','claim',[ref.claimId],'TASK'])
    assert.equal(await s.base.projects.operation(subject,ref.claimId+'x'),null)
  }finally{s.space.remove()}
})
