// The execution snapshot H03 hands to an attempt: immutable data, references only, and a digest over
// every field it carries. The effective limit is part of the resolution.
import test from 'node:test'
import assert from 'node:assert/strict'
import {loadTeams} from '../H01/fixtures.mjs'
import {CREDENTIAL,PORT,SECRET,approve,bindCommand,checkCommand,checkedProfile,load,outcome,setup} from './fixtures.mjs'

const KEYS=['adapter','checkId','configDigest','credentialRef','digest','endpoint','inputLimit','model','policyRevision','profileId',
  'profileRevision','schemaVersion','source','timeoutSec','via']
const ok=(reply,status)=>{assert.equal(reply.status,status,JSON.stringify(reply.body));return reply}

test('the snapshot is immutable data that carries references only, and its digest is the fixed serialization of every other field',async()=>{
  const s=await setup()
  try{
    const r1=await checkedProfile(s)
    const snap=(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)).value
    assert.deepEqual(Object.keys(snap).sort(),KEYS)
    assert.deepEqual([snap.schemaVersion,snap.profileId,snap.profileRevision,snap.policyRevision,snap.source,snap.adapter,snap.model,
      snap.inputLimit,snap.timeoutSec,snap.credentialRef,snap.configDigest,snap.checkId],
      [1,r1.profileId,1,0,'LOCAL_COMPAT','local-compat','m1',8192,60,CREDENTIAL,r1.configDigest,r1.checkId])
    assert.deepEqual(snap.endpoint,{host:'127.0.0.1',port:PORT,path:'/v1'})
    assert.equal(snap.via,'INHERIT','reached as the inherited default')
    assert.equal(Object.isFrozen(snap),true)
    const {canonicalJson,sha256Hex}=await loadTeams()
    const {digest,...facts}=snap
    assert.equal(snap.digest,await sha256Hex(canonicalJson(facts)))
    assert.equal(JSON.stringify(snap).includes(SECRET),false,'a reference, not the credential')
    assert.equal('parameters' in snap,false,'the call snapshot stores references, not the configuration')
  }finally{s.space.remove()}
})

test('the digest changes with any bound fact and stays the same for the same facts',async()=>{
  const s=await setup()
  try{
    const r1=await checkedProfile(s)
    const first=(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)).value
    assert.equal((await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)).value.digest,first.digest)
    // The policy revision is bound: a pin of the very same profile is another snapshot.
    ok(await bindCommand(s.owner,s.P.projectId,{mode:'PIN',profileId:r1.profileId,revision:1},'pin-P'),202)
    const pinned=(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)).value
    assert.deepEqual([pinned.profileRevision,pinned.policyRevision,pinned.via,pinned.digest!==first.digest],[1,1,'PIN',true])
    // The check is bound by its reference: checking the same revision again is another snapshot.
    ok(await checkCommand(s.owner,{profileId:r1.profileId,revision:1},'c-again'),200)
    const rechecked=(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)).value
    assert.deepEqual([rechecked.profileRevision,rechecked.digest!==pinned.digest,rechecked.digest!==first.digest],[1,true,true])
    // The profile revision is bound.
    approve(s.store,8002)
    await checkedProfile(s,{endpoint:{host:'127.0.0.1',port:8002,path:'/v1'}},'c2','s2',1)
    const moved=(await s.policy.resolveProfile(s.ownerAccountId,s.Q.projectId)).value
    assert.deepEqual([moved.profileRevision,moved.endpoint.port,moved.digest!==first.digest],[2,8002,true])
  }finally{s.space.remove()}
})

test('input beyond the effective limit is CONTEXT_INSUFFICIENT with the limit named; input at the limit passes',async()=>{
  const s=await setup()
  try{
    await checkedProfile(s)
    assert.deepEqual(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId,{inputTokens:16384}),
      {ok:false,error:{code:'CONTEXT_INSUFFICIENT',reason:'CONTEXT_INSUFFICIENT',action:null,limit:8192,policyRevision:0}})
    assert.equal((await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId,{inputTokens:8192})).ok,true)
    assert.equal((await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId,{inputTokens:1})).ok,true)
    // A profile saved with a smaller limit names the smaller limit.
    await checkedProfile(s,{inputLimit:4096},'c2','s2',1)
    assert.deepEqual(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId,{inputTokens:8192}),
      {ok:false,error:{code:'CONTEXT_INSUFFICIENT',reason:'CONTEXT_INSUFFICIENT',action:null,limit:4096,policyRevision:0}})
  }finally{s.space.remove()}
})

test('an unavailable resolution says why and where to repair it, and never a profile',async()=>{
  const s=await setup()
  try{
    const before=await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)
    assert.deepEqual(Object.keys(before).sort(),['error','ok'])
    assert.deepEqual(Object.keys(before.error).sort(),['action','code','policyRevision','reason'])
    assert.equal(outcome(before).reason,'NOT_CONFIGURED')
    // A request outside any project carries no policy revision.
    assert.deepEqual((await s.policy.resolveProfile(s.ownerAccountId,null)).error.policyRevision,null)
  }finally{s.space.remove()}
})
