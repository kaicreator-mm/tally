// The global revision moves, and what each kind of caller sees afterwards: a request that inherits
// takes the new revision; an attempt keeps the snapshot it started with; a project pinned to the old
// revision keeps the old port under its new policy revision; and a forced disable outranks them all.
import test from 'node:test'
import assert from 'node:assert/strict'
import {MODELS,approve,bindCommand,candidate,checkCommand,checkedProfile,load,outcome,rows,saveCommand,setup} from './fixtures.mjs'

const ok=(reply,status)=>{assert.equal(reply.status,status,JSON.stringify(reply.body));return reply}
const on=port=>candidate({endpoint:{host:'127.0.0.1',port,path:'/v1'}})
const ttl=async()=>(await load('models/index.ts')).CHECK_TTL_MS
// The second revision of the line: the same profile on another approved port.
// A CLI profile as a client states it: the contract's fields, without the identity and without an endpoint.
const cli=()=>{
  const {endpoint,...rest}=candidate()
  return {...rest,source:'CODEX_CLI',model:'gpt-cli'}
}
const second=async s=>{approve(s.store,8002);return checkedProfile(s,on(8002),'c2','s2',1)}

test('the global revision moves r1 to r2: a request that inherits takes r2, and the old port stays traceable through the stored revision',async()=>{
  const s=await setup()
  try{
    const r1=await checkedProfile(s),r2=await second(s)
    assert.deepEqual([r1.profileId===r2.profileId,r1.revision,r2.revision,r1.endpoint.port,r2.endpoint.port],[true,1,2,8001,8002])
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,null)),{ok:true,revision:2,port:8002,model:'m1',policyRevision:null})
    // The old revision is still there, exactly as it was saved: an old attempt can name its port.
    const stored=await s.models.revision(r1.profileId,1)
    assert.deepEqual([stored.endpoint.port,stored.configDigest,stored.checkId],[8001,r1.configDigest,r1.checkId])
    assert.deepEqual(await s.models.revision(r1.profileId,2),r2)
    assert.equal(await s.models.revision(r1.profileId,3),null)
    // The redacted difference between the two, as the settings page shows it.
    const {redactedDiff}=await load('models/index.ts')
    assert.deepEqual(redactedDiff(r1,r2),[{field:'endpoint.port',before:8001,after:8002}])
    assert.equal(s.models.current()?.revision,2)
  }finally{s.space.remove()}
})

test('an attempt keeps its snapshot: the one taken under r1 still says r1 and the old port after the line moved to r2',async()=>{
  const s=await setup()
  try{
    await checkedProfile(s)
    const first=await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)
    assert.equal(first.ok,true)
    const snapshot=first.value,digest=snapshot.digest
    await second(s)
    const after=await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)
    assert.deepEqual([snapshot.profileRevision,snapshot.endpoint.port,snapshot.digest,snapshot.model],[1,8001,digest,'m1'])
    assert.deepEqual([after.value.profileRevision,after.value.endpoint.port,after.value.digest!==digest],[2,8002,true])
    assert.equal(Object.isFrozen(snapshot),true,'a snapshot does not change under the caller')
    assert.equal(snapshot.policyRevision,0)
  }finally{s.space.remove()}
})

test('a project pinned to r1 keeps the old port under its policy revision 2 while the rest inherit r2',async()=>{
  const s=await setup()
  try{
    const r1=await checkedProfile(s)
    ok(await bindCommand(s.owner,s.P.projectId,{mode:'INHERIT'},'inherit-P',0),202)
    await second(s)
    ok(await bindCommand(s.owner,s.P.projectId,{mode:'PIN',profileId:r1.profileId,revision:1},'pin-P',1),202)
    // The run under policy revision 2 resolves profile revision 1: the old port, on purpose.
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)),
      {ok:true,revision:1,port:8001,model:'m1',policyRevision:2})
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.Q.projectId)),
      {ok:true,revision:2,port:8002,model:'m1',policyRevision:0})
    const stored=rows(s.store,'SELECT record FROM model_policies WHERE project_id = ?',s.P.projectId)[0].record
    assert.deepEqual(JSON.parse(stored).pin,{profileId:r1.profileId,revision:1})
  }finally{s.space.remove()}
})

test('forced disable outranks the pin: disabling the line makes the pinned project unavailable without fallback, and a later enabled revision restores it',async()=>{
  const s=await setup()
  try{
    const r1=await checkedProfile(s)
    ok(await bindCommand(s.owner,s.P.projectId,{mode:'PIN',profileId:r1.profileId,revision:1},'pin-P'),202)
    // Disabling is a revision of its own: saved without a network check, because nothing needs to be probed.
    const disabled=ok(await saveCommand(s.owner,{candidate:candidate({enabled:false})},'s2',1),200).body.profile
    assert.equal(disabled.revision,2)
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)),
      {ok:false,code:'MODEL_UNAVAILABLE',reason:'PROFILE_DISABLED',action:'saveProfile'})
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.Q.projectId)),
      {ok:false,code:'MODEL_UNAVAILABLE',reason:'PROFILE_DISABLED',action:'saveProfile'})
    assert.equal(s.gate.calls.length,3,'the disable made no request')
    // An enabled revision r3 lifts the forced disable; the pin is lawful again and still names r1.
    await checkedProfile(s,{},'c3','s3',2)
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)),
      {ok:true,revision:1,port:8001,model:'m1',policyRevision:1})
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.Q.projectId)),
      {ok:true,revision:3,port:8001,model:'m1',policyRevision:0})
  }finally{s.space.remove()}
})

test('a credential the host can no longer inject leaves every project unavailable without falling back',async()=>{
  const s=await setup()
  try{
    await checkedProfile(s)
    s.refs.known.clear()
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)),
      {ok:false,code:'MODEL_UNAVAILABLE',reason:'CREDENTIAL_UNAVAILABLE',action:'saveProfile'})
    assert.equal(outcome(await s.policy.resolveProfile(s.ownerAccountId,null)).reason,'CREDENTIAL_UNAVAILABLE')
    s.refs.known.add('cred_local_1')
    assert.equal((await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)).ok,true)
  }finally{s.space.remove()}
})

test('a need the check did not verify is unmet until that revision is checked for it; an expired check unmet everything until the same revision is checked again',async()=>{
  const s=await setup()
  try{
    const TTL=await ttl(),r1=await checkedProfile(s)
    const missing={ok:false,code:'MODEL_UNAVAILABLE',reason:'CAPABILITY_MISSING',action:'checkProfile'}
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId,{generation:true})),missing)
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId,{tools:true})),missing)
    const generation=ok(await checkCommand(s.owner,{profileId:r1.profileId,revision:1,probes:['generation']},'c-gen'),200).body.check
    assert.equal(generation.passed,true)
    assert.equal((await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId,{generation:true})).value.checkId,generation.checkId)
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId,{tools:true})),missing)
    const tools=ok(await checkCommand(s.owner,{profileId:r1.profileId,revision:1,probes:['generation','tools']},'c-tools'),200).body.check
    assert.deepEqual([tools.passed,tools.probes.map(p=>p.kind)],[true,['reach','identity','model','generation','tools']])
    assert.equal((await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId,{generation:true,tools:true})).value.checkId,tools.checkId)
    await s.advance(TTL+1)
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)),
      {ok:false,code:'MODEL_UNAVAILABLE',reason:'CHECK_STALE',action:'checkProfile'})
    // Reads and manual revisions are allowed while the model is unavailable.
    assert.equal((await s.owner.send('GET',MODELS)).status,200)
    ok(await bindCommand(s.owner,s.P.projectId,{mode:'OFF'},'off-P'),202)
    ok(await checkCommand(s.owner,{profileId:r1.profileId,revision:1,probes:['generation','tools']},'c-again'),200)
    assert.equal((await s.policy.resolveProfile(s.ownerAccountId,s.Q.projectId,{generation:true,tools:true})).ok,true)
  }finally{s.space.remove()}
})

test('a binding whose approval the host withdrew makes every profile on it unavailable until it is approved again, and a CLI model likewise',async()=>{
  const s=await setup()
  try{
    const r1=await checkedProfile(s)
    assert.equal((await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)).ok,true)
    s.store.transact(s.store.snapshot().revision,tx=>tx.run('DELETE FROM model_bindings WHERE port = ?',[8001]))
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)),
      {ok:false,code:'MODEL_UNAVAILABLE',reason:'NOT_APPROVED',action:'approveBinding'})
    assert.equal(outcome(await s.policy.resolveProfile(s.ownerAccountId,null)).reason,'NOT_APPROVED')
    approve(s.store,8001)
    assert.equal((await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)).ok,true)
    // A CLI profile depends on its model staying on the approved list.
    const config=cli()
    const check=ok(await checkCommand(s.owner,{candidate:config},'c-cli'),200).body.check
    const cliSaved=ok(await saveCommand(s.owner,{candidate:config,checkId:check.checkId},'s-cli',1),200).body.profile
    assert.equal(cliSaved.source,'CODEX_CLI')
    assert.equal((await s.policy.resolveProfile(s.ownerAccountId,null)).ok,true)
    s.store.transact(s.store.snapshot().revision,tx=>tx.run('DELETE FROM model_cli_models WHERE model = ?',['gpt-cli']))
    assert.equal(outcome(await s.policy.resolveProfile(s.ownerAccountId,null)).reason,'NOT_APPROVED')
  }finally{s.space.remove()}
})

test('a failed re-check holds nothing, and a check of another configuration holds nothing for this revision',async()=>{
  const s=await setup()
  try{
    const TTL=await ttl(),r1=await checkedProfile(s)
    await s.advance(TTL+1)
    const stale={ok:false,code:'MODEL_UNAVAILABLE',reason:'CHECK_STALE',action:'checkProfile'}
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)),stale)
    // The service now refuses the credential: the re-check fails and leaves the revision as it was.
    s.gate.answer=probe=>probe.kind==='identity'?{status:401,latencyMs:1,hint:null}:{status:200,latencyMs:1,hint:probe.kind==='model'?'MODEL_LISTED':null}
    const failed=ok(await checkCommand(s.owner,{profileId:r1.profileId,revision:1},'c-failed'),200).body.check
    assert.equal(failed.passed,false)
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)),stale)
    // A passing check of another configuration is not a check of this revision.
    s.gate.answer=probe=>({status:200,latencyMs:1,hint:probe.kind==='model'?'MODEL_LISTED':null})
    const other=ok(await checkCommand(s.owner,{candidate:candidate({model:'m2'})},'c-other'),200).body.check
    assert.equal(other.passed,true)
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)),stale)
  }finally{s.space.remove()}
})

test('changing one field of the config is a new revision with a new digest; the check of the old revision does not cover it',async()=>{
  const s=await setup()
  try{
    const r1=await checkedProfile(s)
    const r2=await checkedProfile(s,{timeoutSec:90},'c2','s2',1)
    assert.notEqual(r1.configDigest,r2.configDigest)
    assert.notEqual(r1.checkId,r2.checkId)
    const {redactedDiff}=await load('models/index.ts')
    assert.deepEqual(redactedDiff(r1,r2),[{field:'timeoutSec',before:60,after:90}])
    // A check receipt for r1 is not a receipt for r2, although both are saved.
    assert.equal(r2.checkId===r1.checkId,false)
  }finally{s.space.remove()}
})
