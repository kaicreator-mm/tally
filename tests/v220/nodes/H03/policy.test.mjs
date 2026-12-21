// Project policies through the host's request path: INHERIT, OFF and PIN each take effect for their
// own project; a policy cannot reach into another project; only a project admin binds one; and
// access withdrawn meanwhile ends a resolution on the next call.
import test from 'node:test'
import assert from 'node:assert/strict'
import {withoutTrace} from '../H01/fixtures.mjs'
import {LIST,bindCommand,checkedProfile,grant,losingOnce,outcome,policyPath,revoke,rows,setup} from './fixtures.mjs'

const ok=(reply,status)=>{assert.equal(reply.status,status,JSON.stringify(reply.body));return reply}
const PIN=(profileId,revision)=>({mode:'PIN',profileId,revision})
const available=(source,profileId,profileRevision)=>({status:'AVAILABLE',source,profileId,profileRevision})
const off={status:'MODEL_UNAVAILABLE',reason:'PROJECT_OFF',action:'bindPolicy'}
const projectScope=projectId=>({kind:'PROJECT',projectId,versionId:null})
const policyCount=s=>rows(s.store,'SELECT count(*) AS n FROM model_policies')[0].n

test('a project with no bound policy inherits: its page says so, and the global revision is what resolves',async()=>{
  const s=await setup()
  try{
    const r1=await checkedProfile(s)
    const page=ok(await s.owner.send('GET',policyPath(s.P.projectId)),200).body
    assert.deepEqual(page.data,[{projectId:s.P.projectId,revision:0,mode:'INHERIT',pin:null,effective:available('INHERIT',r1.profileId,1)}])
    assert.deepEqual([page.scope,page.revision,page.observedAt,page.completeness,page.allowedActions],
      [projectScope(s.P.projectId),0,'2026-12-20T09:00:00.000Z',{status:'complete'},['bindPolicy']])
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)),
      {ok:true,revision:1,port:8001,model:'m1',policyRevision:0})
    assert.equal(s.gate.calls.length,3,'reading and resolving probe nothing')
  }finally{s.space.remove()}
})

test('OFF takes effect for that project alone: its resolution is PROJECT_OFF, no request is made, and the other project still inherits',async()=>{
  const s=await setup()
  try{
    await checkedProfile(s)
    const calls=s.gate.calls.length
    const ack=ok(await bindCommand(s.owner,s.P.projectId,{mode:'OFF'},'off-P'),202)
    assert.deepEqual([ack.body.state,ack.body.action,ack.body.scope,ack.body.revision,ack.body.evidenceRefs,ack.body.nextAllowedActions],
      ['ACCEPTED','bindPolicy',projectScope(s.P.projectId),1,[`POLICY:${s.P.projectId}@1`],['bindPolicy']])
    // The receipt is readable where the acknowledgement points, as every project write is.
    const done=ok(await s.owner.send('GET',ack.headers.location),200).body
    assert.deepEqual(done,{...ack.body,state:'SUCCEEDED'})
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)),
      {ok:false,code:'MODEL_UNAVAILABLE',reason:'PROJECT_OFF',action:'bindPolicy'})
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.Q.projectId)),
      {ok:true,revision:1,port:8001,model:'m1',policyRevision:0})
    assert.equal(s.gate.calls.length,calls)
    const page=ok(await s.owner.send('GET',policyPath(s.P.projectId)),200).body
    assert.deepEqual(page.data,[{projectId:s.P.projectId,revision:1,mode:'OFF',pin:null,effective:off}])
    assert.equal(page.revision,1)
  }finally{s.space.remove()}
})

test('a PIN takes effect for the project and leaves another project inheriting',async()=>{
  const s=await setup()
  try{
    const r1=await checkedProfile(s)
    ok(await bindCommand(s.owner,s.P.projectId,PIN(r1.profileId,1),'pin-P'),202)
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)),
      {ok:true,revision:1,port:8001,model:'m1',policyRevision:1})
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.Q.projectId)),
      {ok:true,revision:1,port:8001,model:'m1',policyRevision:0})
    const page=ok(await s.owner.send('GET',policyPath(s.P.projectId)),200).body
    assert.deepEqual(page.data[0].pin,{profileId:r1.profileId,revision:1})
    assert.deepEqual(page.data[0].effective,available('PIN',r1.profileId,1))
    // Back to inheriting moves the policy revision again.
    ok(await bindCommand(s.owner,s.P.projectId,{mode:'INHERIT'},'inherit-P',1),202)
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)),
      {ok:true,revision:1,port:8001,model:'m1',policyRevision:2})
  }finally{s.space.remove()}
})

test('a PIN to a revision the host never saved is refused as an unapproved profile, and the policy stays as it was',async()=>{
  const s=await setup()
  try{
    const r1=await checkedProfile(s)
    const unknown=withoutTrace(await bindCommand(s.owner,s.P.projectId,PIN(r1.profileId,7),'pin-7'))
    assert.deepEqual(unknown,{status:422,error:{code:'PROFILE_UNKNOWN',retryable:false,actions:['saveProfile'],path:'payload.revision'}})
    const elsewhere=withoutTrace(await bindCommand(s.owner,s.P.projectId,PIN('profile_nowhere',1),'pin-x'))
    assert.deepEqual(elsewhere,{status:422,error:{code:'PROFILE_UNKNOWN',retryable:false,actions:['saveProfile'],path:'payload.profileId'}})
    const page=ok(await s.owner.send('GET',policyPath(s.P.projectId)),200).body
    assert.deepEqual([page.data[0].mode,page.data[0].revision],['INHERIT',0])
    assert.equal(policyCount(s),0)
    assert.equal(rows(s.store,"SELECT count(*) AS n FROM commands WHERE command_id IN ('pin-7','pin-x')")[0].n,0)
  }finally{s.space.remove()}
})

test('a policy cannot reach into another project: a foreign field, another project\'s id, or a version is invalid input',async()=>{
  const s=await setup()
  try{
    const r1=await checkedProfile(s)
    const cases=[
      ['the project named in the payload',{mode:'OFF',projectId:s.Q.projectId},'payload'],
      ['a pin that names a project',{...PIN(r1.profileId,1),projectId:s.Q.projectId},'payload'],
      ['a pin without its revision',{mode:'PIN',profileId:r1.profileId},'payload'],
      ['an unknown mode',{mode:'ALWAYS'},'payload.mode'],
      ['the pin named under inherit',{mode:'INHERIT',profileId:r1.profileId,revision:1},'payload'],
      ['a verdict',{mode:'OFF',authorized:true},'payload.authorized'],
    ]
    for(const [name,payload,path] of cases){
      const reply=await bindCommand(s.owner,s.P.projectId,payload,'x-'+name)
      assert.deepEqual([withoutTrace(reply).status,reply.body.error.path],[422,path],name)
    }
    // A project command sent with a global scope, or on another project's route, is refused by the envelope.
    const scoped=await s.owner.command(policyPath(s.P.projectId),{commandId:'x-scope',action:'bindPolicy',scope:{kind:'GLOBAL'},payload:{mode:'OFF'}})
    assert.equal(withoutTrace(scoped).status,422)
    const rerouted=await s.owner.command(policyPath(s.Q.projectId),{commandId:'x-route',action:'bindPolicy',
      scope:projectScope(s.P.projectId),payload:{mode:'OFF'}})
    assert.equal(withoutTrace(rerouted).status,422)
    assert.equal(policyCount(s),0)
  }finally{s.space.remove()}
})

test('only a project admin binds: no access is 404, read-only is 403, and the policy does not change',async()=>{
  const s=await setup()
  try{
    await checkedProfile(s)
    // A project alice may only read, and one she cannot see.
    const R=ok(await s.owner.command(LIST,{commandId:'create-R',action:'createProject',scope:{kind:'GLOBAL'},payload:{name:'R'}}),202).body.evidenceRefs[0]
    const S=ok(await s.owner.command(LIST,{commandId:'create-S',action:'createProject',scope:{kind:'GLOBAL'},payload:{name:'S'}}),202).body.evidenceRefs[0]
    grant(s.store,R,'id_alice','read')
    assert.equal((await bindCommand(s.alice,R,{mode:'OFF'},'alice-R')).status,403)
    assert.equal((await bindCommand(s.alice,S,{mode:'OFF'},'alice-S')).status,404)
    ok(await bindCommand(s.alice,s.P.projectId,{mode:'OFF'},'alice-P'),202)
    assert.equal(rows(s.store,'SELECT count(*) AS n FROM model_policies WHERE project_id IN (?,?)',R,S)[0].n,0)
    assert.equal((await s.alice.send('GET',policyPath(S))).status,404)
    assert.deepEqual(ok(await s.alice.send('GET',policyPath(R)),200).body.allowedActions,[],'a reader is offered no write')
  }finally{s.space.remove()}
})

test('a stale policy revision is a conflict: two writes against one revision race and only one lands',async()=>{
  const s=await setup()
  try{
    await checkedProfile(s)
    const replies=await Promise.all([
      bindCommand(s.owner,s.P.projectId,{mode:'OFF'},'stale-1',0),
      bindCommand(s.owner,s.P.projectId,{mode:'INHERIT'},'stale-2',0),
    ])
    assert.deepEqual(replies.map(reply=>reply.status).sort(),[202,409])
    assert.equal(replies.find(reply=>reply.status===409).body.error.code,'REVISION_CONFLICT')
    assert.equal(ok(await s.owner.send('GET',policyPath(s.P.projectId)),200).body.revision,1)
    assert.equal(rows(s.store,"SELECT count(*) AS n FROM commands WHERE command_id IN ('stale-1','stale-2')")[0].n,1)
  }finally{s.space.remove()}
})

test('the same command twice binds once and reads the same receipt; the same id with another payload is a conflict',async()=>{
  const s=await setup()
  try{
    const first=ok(await bindCommand(s.owner,s.P.projectId,{mode:'OFF'},'once'),202)
    const second=ok(await bindCommand(s.owner,s.P.projectId,{mode:'OFF'},'once'),200)
    assert.deepEqual(second.body,{...first.body,state:'SUCCEEDED'})
    assert.equal(second.headers.location,first.headers.location)
    assert.equal(rows(s.store,'SELECT revision FROM model_policies')[0].revision,1)
    assert.equal((await bindCommand(s.owner,s.P.projectId,{mode:'INHERIT'},'once')).status,409)
  }finally{s.space.remove()}
})

test('a write that lost its race is decided again on the newer state: a bind landing twice replays instead of conflicting',async()=>{
  const s=await setup()
  try{
    await checkedProfile(s)
    const restore=losingOnce(s.store)
    const raced=ok(await bindCommand(s.owner,s.P.projectId,{mode:'OFF'},'race'),200)
    restore()
    // The retry read the command the competing request stored, and answered its receipt.
    assert.deepEqual([raced.body.state,raced.body.revision,raced.body.action],['SUCCEEDED',1,'bindPolicy'])
    assert.deepEqual(ok(await s.owner.send('GET',raced.headers.location),200).body,raced.body)
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)),
      {ok:false,code:'MODEL_UNAVAILABLE',reason:'PROJECT_OFF',action:'bindPolicy'})
    assert.deepEqual([policyCount(s),rows(s.store,"SELECT count(*) AS n FROM commands WHERE command_id = 'race'")[0].n],[1,1])
    // After the restore the store behaves as it did.
    ok(await bindCommand(s.owner,s.P.projectId,{mode:'INHERIT'},'after',1),202)
    assert.equal(policyCount(s),1)
    // Another payload under the same id landing meanwhile is a conflict, read inside the transaction.
    const restoreClash=losingOnce(s.store,tx=>tx.run('INSERT INTO commands(actor_id, command_id, digest, receipt) VALUES (?,?,?,?)',
      [s.ownerAccountId,'clash','another-digest','{}']))
    const clash=await bindCommand(s.owner,s.P.projectId,{mode:'OFF'},'clash',2)
    restoreClash()
    assert.deepEqual([clash.status,clash.body.error.code],[409,'COMMAND_CONFLICT'])
    assert.equal(rows(s.store,"SELECT digest FROM commands WHERE command_id = 'clash'")[0].digest,'another-digest','the row that landed is left as it landed')
  }finally{s.space.remove()}
})

test('access withdrawn meanwhile ends the resolution on the next call: the earlier snapshot grants nothing',async()=>{
  const s=await setup()
  try{
    const r1=await checkedProfile(s)
    ok(await bindCommand(s.alice,s.P.projectId,PIN(r1.profileId,1),'alice-pin'),202)
    assert.deepEqual(outcome(await s.policy.resolveProfile('id_alice',s.P.projectId)),
      {ok:true,revision:1,port:8001,model:'m1',policyRevision:1})
    revoke(s.store,s.P.projectId,'id_alice')
    assert.deepEqual(outcome(await s.policy.resolveProfile('id_alice',s.P.projectId)),
      {ok:false,code:'MODEL_UNAVAILABLE',reason:'ACCESS_REVOKED',action:null})
    assert.equal((await s.alice.send('GET',policyPath(s.P.projectId))).status,404)
    // The owner is untouched.
    assert.equal((await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)).ok,true)
  }finally{s.space.remove()}
})

test('reading a policy page needs a live session and names the project in its scope',async()=>{
  const s=await setup()
  try{
    assert.equal((await s.owner.send('GET',policyPath('project_nowhere'))).status,404)
    assert.equal((await s.owner.send('GET',policyPath(s.P.projectId),undefined,{cookie:''})).status,401)
    const forged=await s.owner.send('POST',policyPath(s.P.projectId),{schemaVersion:1,commandId:'c',scope:projectScope(s.P.projectId),
      expectedRevision:0,action:'bindPolicy',payload:{mode:'OFF'}},{origin:'http://evil.example'})
    assert.equal(forged.status,403)
    assert.equal(policyCount(s),0)
  }finally{s.space.remove()}
})
