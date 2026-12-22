// Profiles and checks through the host's own request path: what a check binds, what a save
// re-verifies, and what is refused before any request leaves the host.
import test from 'node:test'
import assert from 'node:assert/strict'
import {browser,withoutTrace} from '../H01/fixtures.mjs'
import {CREDENTIAL,MODELS,NOW,PORT,SECRET,approve,candidate,checkCommand,checkedProfile,grant,load,openStore,outcome,reopenStore,
  losingOnce,rows,saveCommand,scratch,seedAccount,setup} from './fixtures.mjs'

const GLOBAL_SCOPE={kind:'GLOBAL'}
const cli=(extra={})=>{const {endpoint,...rest}=candidate();return {...rest,source:'CODEX_CLI',model:'gpt-cli',...extra}}
const off=(extra={})=>{const {endpoint,...rest}=candidate();return {...rest,source:'OFF',model:'off',...extra}}
const ok=(reply,status)=>{assert.equal(reply.status,status,JSON.stringify(reply.body));return reply}
const ttl=async()=>(await load('models/index.ts')).CHECK_TTL_MS

test('first start: nothing saved, the models page is empty, resolution is OFF with a repair entry, and no request leaves the host',async()=>{
  const s=await setup()
  try{
    const page=ok(await s.owner.send('GET',MODELS),200).body
    assert.deepEqual([page.data,page.revision,page.scope,page.completeness,page.allowedActions,page.observedAt],
      [[],0,GLOBAL_SCOPE,{status:'complete'},['checkProfile','saveProfile'],NOW])
    const member=ok(await s.alice.send('GET',MODELS),200).body
    assert.deepEqual([member.data,member.allowedActions],[[],[]])
    const expected={ok:false,code:'MODEL_UNAVAILABLE',reason:'NOT_CONFIGURED',action:'saveProfile'}
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)),expected)
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,null)),expected)
    assert.equal(s.gate.calls.length,0)
  }finally{s.space.remove()}
})

test('a check binds its subject, the config digest, the connection and a validity, and returns only statuses, latencies and hints',async()=>{
  const s=await setup()
  try{
    const TTL=await ttl()
    const check=ok(await checkCommand(s.owner,{candidate:candidate()},'check-1'),200).body.check
    assert.deepEqual(Object.keys(check).sort(),
      ['binding','checkedAt','checkId','configDigest','expiresAt','passed','profileId','profileRevision','probes','schemaVersion','subject'].sort())
    assert.deepEqual([check.schemaVersion,check.subject,check.profileId,check.profileRevision,check.passed],[1,s.ownerAccountId,null,null,true])
    assert.deepEqual(check.binding,{host:'127.0.0.1',port:PORT,path:'/v1'})
    assert.deepEqual([check.checkedAt,Date.parse(check.expiresAt)-Date.parse(check.checkedAt)],[NOW,TTL])
    assert.deepEqual(check.probes.map(p=>[p.kind,p.status,p.latencyMs,p.hint,p.ok]),
      [['reach',200,1,null,true],['identity',200,1,null,true],['model',200,1,'MODEL_LISTED',true]])
    assert.match(check.configDigest,/^[a-f0-9]{64}$/)
    // The gateway saw exactly the three fixed probes. Each names the binding and the reference; the
    // module asked the host only whether the reference exists.
    assert.deepEqual(s.gate.calls.map(p=>[p.kind,p.binding.port,p.credentialRef]),[['reach',PORT,CREDENTIAL],['identity',PORT,CREDENTIAL],['model',PORT,CREDENTIAL]])
    assert.deepEqual(s.refs.calls,[['has',CREDENTIAL]])
    // The same config gives the same digest; a new check is a new receipt, readable by its subject alone.
    const again=ok(await checkCommand(s.owner,{candidate:candidate()},'check-2'),200).body.check
    assert.deepEqual([again.configDigest===check.configDigest,again.checkId===check.checkId],[true,false])
    assert.deepEqual(ok(await s.owner.send('GET',`${MODELS}/checks/${check.checkId}`),200).body.check,check)
    assert.equal((await s.alice.send('GET',`${MODELS}/checks/${check.checkId}`)).status,404)
    assert.equal((await s.owner.send('GET',`${MODELS}/checks/${again.checkId}`)).status,200)
  }finally{s.space.remove()}
})

test('an expired check cannot save: at its expiry the save is refused and the effective revision stays as it was',async()=>{
  const s=await setup()
  try{
    const TTL=await ttl(),config=candidate()
    const check=ok(await checkCommand(s.owner,{candidate:config},'check-1'),200).body.check
    await s.advance(TTL)
    assert.deepEqual(withoutTrace(await saveCommand(s.owner,{candidate:config,checkId:check.checkId},'save-1')),
      {status:409,error:{code:'CHECK_EXPIRED',retryable:false,actions:['checkProfile']}})
    assert.deepEqual(ok(await s.owner.send('GET',MODELS),200).body.data,[])
    // One millisecond inside its validity the same receipt saves.
    await s.advance(-1)
    ok(await saveCommand(s.owner,{candidate:config,checkId:check.checkId},'save-2'),200)
  }finally{s.space.remove()}
})

test('a failed check does not replace the effective revision',async()=>{
  const s=await setup()
  try{
    await checkedProfile(s)
    s.gate.answer=probe=>probe.kind==='identity'?{status:401,latencyMs:1,hint:null}:{status:200,latencyMs:1,hint:probe.kind==='model'?'MODEL_LISTED':null}
    const check=ok(await checkCommand(s.owner,{candidate:candidate({model:'m2'})},'check-2'),200).body.check
    assert.deepEqual([check.passed,check.probes.map(p=>p.ok)],[false,[true,false,true]])
    assert.deepEqual(withoutTrace(await saveCommand(s.owner,{candidate:candidate({model:'m2'}),checkId:check.checkId},'save-2',1)),
      {status:422,error:{code:'CHECK_FAILED',retryable:false,actions:['checkProfile']}})
    const page=ok(await s.owner.send('GET',MODELS),200).body
    assert.deepEqual([page.data.length,page.revision,page.data[0].model],[1,1,'m1'])
  }finally{s.space.remove()}
})

test('a check made for one config does not save another: one changed field invalidates it',async()=>{
  const s=await setup()
  try{
    approve(s.store,8002)
    s.refs.known.add('cred_other')
    const config=candidate()
    const check=ok(await checkCommand(s.owner,{candidate:config},'check-1'),200).body.check
    const changes={model:'m9','parameters.temperature':1,timeoutSec:61,inputLimit:4096,credentialRef:'cred_other','endpoint.port':8002}
    for(const [name,changed] of Object.entries(changes)){
      const next=structuredClone(config)
      if(name==='parameters.temperature')next.parameters.temperature=changed
      else if(name==='endpoint.port')next.endpoint.port=changed
      else next[name]=changed
      const reply=await saveCommand(s.owner,{candidate:next,checkId:check.checkId},`save-${name}`)
      assert.deepEqual([withoutTrace(reply).status,reply.body.error.code],[422,'CHECK_MISMATCH'],name)
    }
    // A reference the host does not hold is refused for its own reason, before the digest is compared.
    const unknown=structuredClone(config)
    unknown.credentialRef='cred_nowhere'
    assert.equal((await saveCommand(s.owner,{candidate:unknown,checkId:check.checkId},'save-cred')).body.error.code,'CREDENTIAL_UNKNOWN')
    assert.deepEqual(ok(await s.owner.send('GET',MODELS),200).body.data,[])
    // The unchanged config still saves on the same receipt.
    ok(await saveCommand(s.owner,{candidate:config,checkId:check.checkId},'save-ok'),200)
  }finally{s.space.remove()}
})

test('a check belongs to its subject: another owner can neither save on it nor read it',async()=>{
  const s=await setup()
  try{
    const config=candidate()
    const check=ok(await checkCommand(s.owner,{candidate:config},'check-1'),200).body.check
    seedAccount(s.store,s.hasher,{accountId:'id_owner2',name:'owner2',password:'owner2-pass-1',roles:['owner']})
    const other=browser(s)
    ok(await other.send('POST','/api/v1/session',{name:'owner2',password:'owner2-pass-1'}),200)
    assert.deepEqual(withoutTrace(await saveCommand(other,{candidate:config,checkId:check.checkId},'save-2')),
      {status:404,error:{code:'NOT_FOUND',retryable:false,actions:[]}})
    assert.equal((await other.send('GET',`${MODELS}/checks/${check.checkId}`)).status,404)
    // Nothing was written under the other owner's name.
    assert.equal(rows(s.store,'SELECT count(*) AS n FROM model_profiles')[0].n,0)
  }finally{s.space.remove()}
})

test('a stale expectedRevision is refused and the newest revision stays',async()=>{
  const s=await setup()
  try{
    await checkedProfile(s)
    const config=candidate({model:'m2'})
    const check=ok(await checkCommand(s.owner,{candidate:config},'check-2'),200).body.check
    assert.deepEqual(withoutTrace(await saveCommand(s.owner,{candidate:config,checkId:check.checkId},'save-2',0)),
      {status:409,error:{code:'REVISION_CONFLICT',retryable:false,actions:[]}})
    const page=ok(await s.owner.send('GET',MODELS),200).body
    assert.deepEqual([page.data.length,page.revision,page.data[0].model],[1,1,'m1'])
    // The refused command left no row: the same id may be sent again against the current revision.
    const saved=ok(await saveCommand(s.owner,{candidate:config,checkId:check.checkId},'save-2',1),200).body.profile
    assert.deepEqual([saved.revision,saved.model],[2,'m2'])
  }finally{s.space.remove()}
})

test('a profile on a port the host did not approve is refused before any request, at the check and again at the save',async()=>{
  const s=await setup()
  try{
    const config=candidate({endpoint:{host:'127.0.0.1',port:9001,path:'/v1'}})
    assert.deepEqual(withoutTrace(await checkCommand(s.owner,{candidate:config},'check-1')),
      {status:422,error:{code:'BINDING_NOT_APPROVED',retryable:false,actions:['approveBinding'],path:'payload.candidate.endpoint.port'}})
    assert.equal(s.gate.calls.length,0)
    approve(s.store,9001)
    const check=ok(await checkCommand(s.owner,{candidate:config},'check-1'),200).body.check
    assert.equal(check.passed,true)
    // The approval is withdrawn between the check and the save: the save re-verifies it.
    s.store.transact(s.store.snapshot().revision,tx=>tx.run('DELETE FROM model_bindings WHERE port = ?',[9001]))
    assert.deepEqual(withoutTrace(await saveCommand(s.owner,{candidate:config,checkId:check.checkId},'save-1')),
      {status:422,error:{code:'BINDING_NOT_APPROVED',retryable:false,actions:['approveBinding'],path:'payload.candidate.endpoint.port'}})
    assert.deepEqual(ok(await s.owner.send('GET',MODELS),200).body.data,[])
  }finally{s.space.remove()}
})

test('a CLI profile names a model from the host\'s approved list and is checked by its version probe alone',async()=>{
  const s=await setup()
  try{
    assert.deepEqual(withoutTrace(await checkCommand(s.owner,{candidate:cli({model:'not-approved'})},'check-1')),
      {status:422,error:{code:'MODEL_NOT_APPROVED',retryable:false,actions:['approveModel'],path:'payload.candidate.model'}})
    assert.equal(s.gate.calls.length,0)
    const check=ok(await checkCommand(s.owner,{candidate:cli()},'check-2'),200).body.check
    assert.deepEqual([check.passed,check.binding,check.probes.map(p=>[p.kind,p.status,p.ok])],[true,null,[['version',0,true]]])
    assert.deepEqual(s.gate.calls.map(p=>[p.kind,p.cli,p.binding]),[['version',{executable:'codex',model:'gpt-cli'},null]])
    const saved=ok(await saveCommand(s.owner,{candidate:cli(),checkId:check.checkId},'save-1'),200).body.profile
    assert.deepEqual([saved.source,saved.model,saved.endpoint],['CODEX_CLI','gpt-cli',undefined])
    // A CLI that does not answer its version probe with success fails the check.
    s.gate.answer=probe=>({status:probe.kind==='version'?1:200,latencyMs:1,hint:null})
    const failed=ok(await checkCommand(s.owner,{candidate:cli({model:'gpt-cli'})},'check-3'),200).body.check
    assert.deepEqual([failed.passed,failed.probes.map(p=>[p.kind,p.status,p.ok])],[false,[['version',1,false]]])
  }finally{s.space.remove()}
})

test('a disabled candidate has nothing to check: refused before any probe, and so has a stored revision that is off',async()=>{
  const s=await setup()
  try{
    const candidateOff=off()
    for(const [name,config,path] of [['a candidate',candidate({enabled:false}),'payload.candidate.enabled'],['an off source',candidateOff,'payload.candidate.enabled']]){
      const reply=await checkCommand(s.owner,{candidate:config},'c-'+name)
      assert.deepEqual([withoutTrace(reply).status,reply.body.error.code,reply.body.error.path],[422,'INVALID_INPUT',path],name)
    }
    const saved=ok(await saveCommand(s.owner,{candidate:candidateOff},'s1'),200).body.profile
    const stored=await checkCommand(s.owner,{profileId:saved.profileId,revision:1},'c-stored')
    assert.deepEqual([withoutTrace(stored).status,stored.body.error.path],[422,'payload.revision.enabled'])
    assert.equal(s.gate.calls.length,0)
  }finally{s.space.remove()}
})

test('a disabled profile saves without a network check, makes no request, and resolves as disabled',async()=>{
  const s=await setup()
  try{
    const saved=ok(await saveCommand(s.owner,{candidate:candidate({enabled:false})},'save-1'),200).body.profile
    assert.deepEqual([saved.revision,saved.enabled,saved.checkId],[1,false,null])
    assert.equal(s.gate.calls.length,0)
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)),
      {ok:false,code:'MODEL_UNAVAILABLE',reason:'PROFILE_DISABLED',action:'saveProfile'})
    // A profile whose source is OFF is off the same way.
    await checkedProfile(s,{},'c2','s2',1)
    const savedOff=ok(await saveCommand(s.owner,{candidate:off()},'save-3',2),200).body.profile
    assert.deepEqual([savedOff.revision,savedOff.source,savedOff.checkId],[3,'OFF',null])
    assert.equal(outcome(await s.policy.resolveProfile(s.ownerAccountId,null)).reason,'PROFILE_DISABLED')
  }finally{s.space.remove()}
})

test('the same command sent again reads the original result and makes no request; the same id with another payload is a conflict',async()=>{
  const s=await setup()
  try{
    const first=ok(await checkCommand(s.owner,{candidate:candidate()},'check-1'),200).body.check
    const calls=s.gate.calls.length
    assert.deepEqual(ok(await checkCommand(s.owner,{candidate:candidate()},'check-1'),200).body.check,first)
    assert.equal(s.gate.calls.length,calls,'a replayed check probes nothing')
    assert.deepEqual(withoutTrace(await checkCommand(s.owner,{candidate:candidate({model:'m2'})},'check-1')),
      {status:409,error:{code:'COMMAND_CONFLICT',retryable:false,actions:[]}})
    const saved=ok(await saveCommand(s.owner,{candidate:candidate(),checkId:first.checkId},'save-1'),200).body.profile
    assert.deepEqual(ok(await saveCommand(s.owner,{candidate:candidate(),checkId:first.checkId},'save-1'),200).body.profile,saved)
    assert.equal(s.gate.calls.length,calls)
    assert.equal((await saveCommand(s.owner,{candidate:candidate(),checkId:first.checkId},'save-1',1)).status,409)
    assert.equal(rows(s.store,'SELECT count(*) AS n FROM model_profiles')[0].n,1)
  }finally{s.space.remove()}
})

test('a member can neither run a network check nor save a profile: refused before any request',async()=>{
  const s=await setup()
  try{
    assert.deepEqual(withoutTrace(await checkCommand(s.alice,{candidate:candidate()},'alice-check')),
      {status:403,error:{code:'FORBIDDEN',retryable:false,actions:[]}})
    assert.deepEqual(withoutTrace(await saveCommand(s.alice,{candidate:candidate({enabled:false})},'alice-save')),
      {status:403,error:{code:'FORBIDDEN',retryable:false,actions:[]}})
    assert.equal(s.gate.calls.length,0)
    assert.equal(rows(s.store,'SELECT count(*) AS n FROM commands WHERE actor_id = ?','id_alice')[0].n,0,'a refused write records no command')
  }finally{s.space.remove()}
})

test('a write that lost its race is decided again on the newer state: a check and a save landing twice replay instead of conflicting',async()=>{
  const s=await setup()
  try{
    const config=candidate()
    // The decision inside the retried transaction reads through the transaction alone: a read around
    // the busy connection is refused by the store, and answered 500 before this test.
    const restoreCheck=losingOnce(s.store)
    const racedCheck=ok(await checkCommand(s.owner,{candidate:config},'check-race'),200).body.check
    restoreCheck()
    assert.equal(racedCheck.passed,true)
    assert.deepEqual(rows(s.store,"SELECT count(*) AS n FROM commands WHERE command_id = 'check-race'").concat(rows(s.store,'SELECT count(*) AS n FROM model_checks')),
      [{n:1},{n:1}])
    const check=ok(await checkCommand(s.owner,{candidate:config},'check-1'),200).body.check
    const restore=losingOnce(s.store)
    const raced=ok(await saveCommand(s.owner,{candidate:config,checkId:check.checkId},'save-race'),200)
    restore()
    assert.deepEqual([raced.body.profile.revision,raced.body.profile.configDigest,check.configDigest],[1,check.configDigest,check.configDigest])
    assert.equal(rows(s.store,'SELECT count(*) AS n FROM model_profiles')[0].n,1,'the line has one revision, not two')
    assert.equal(ok(await s.owner.send('GET',MODELS),200).body.revision,1)
    // Another payload under the same id landing meanwhile is a conflict, for a check and a save alike.
    for(const [name,id,send] of [['a check','check',()=>checkCommand(s.owner,{candidate:config},'clash-check')],
      ['a save','save',()=>saveCommand(s.owner,{candidate:config,checkId:check.checkId},'clash-save',1)]]){
      const restoreClash=losingOnce(s.store,tx=>tx.run('INSERT INTO commands(actor_id, command_id, digest, receipt) VALUES (?,?,?,?)',
      [s.ownerAccountId,'clash-'+id,'another-digest','{}']))
      const clash=await send()
      restoreClash()
      assert.deepEqual([clash.status,clash.body.error.code],[409,'COMMAND_CONFLICT'],name)
    }
    assert.equal(rows(s.store,'SELECT count(*) AS n FROM model_profiles')[0].n,1)
  }finally{s.space.remove()}
})

test('writes of this task follow the session rules like every other write: another origin or a missing anti-forgery token is refused',async()=>{
  const s=await setup()
  try{
    const payload={candidate:candidate()}
    assert.equal((await s.owner.send('POST',MODELS+'/check',{schemaVersion:1,commandId:'c',scope:GLOBAL_SCOPE,expectedRevision:0,action:'checkProfile',payload},{origin:'http://evil.example'})).status,403)
    assert.equal((await s.owner.send('POST',MODELS+'/check',{schemaVersion:1,commandId:'c',scope:GLOBAL_SCOPE,expectedRevision:0,action:'checkProfile',payload},{csrf:''})).status,403)
    assert.equal((await s.owner.send('GET',MODELS,undefined,{cookie:''})).status,401)
    assert.equal(s.gate.calls.length,0)
  }finally{s.space.remove()}
})

test('a saved revision whose check has expired is unavailable until that exact revision is checked again',async()=>{
  const s=await setup()
  try{
    const TTL=await ttl(),r1=await checkedProfile(s)
    assert.equal((await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)).ok,true)
    await s.advance(TTL+1)
    assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)),
      {ok:false,code:'MODEL_UNAVAILABLE',reason:'CHECK_STALE',action:'checkProfile'})
    const again=ok(await checkCommand(s.owner,{profileId:r1.profileId,revision:1},'check-again'),200).body.check
    assert.deepEqual([again.profileId,again.profileRevision,again.configDigest],[r1.profileId,1,r1.configDigest])
    const resolved=await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)
    assert.deepEqual([resolved.ok,resolved.value.checkId],[true,again.checkId])
    // A revision that does not exist cannot be checked.
    assert.equal((await checkCommand(s.owner,{profileId:r1.profileId,revision:7},'check-7')).status,404)
  }finally{s.space.remove()}
})

test('input outside the contract is invalid input, named where it is wrong',async()=>{
  const s=await setup()
  try{
    const secret=(...parts)=>parts.join('')
    const cases=[
      ['timeoutSec',candidate({timeoutSec:5}),'payload.candidate.timeoutSec'],
      ['inputLimit',candidate({inputLimit:5000}),'payload.candidate.inputLimit'],
      ['model',candidate({model:'bad name'}),'payload.candidate.model'],
      ['host',candidate({endpoint:{host:'localhost',port:PORT,path:'/v1'}}),'payload.candidate.endpoint'],
      ['port',candidate({endpoint:{host:'127.0.0.1',port:70000,path:'/v1'}}),'payload.candidate.endpoint.port'],
      ['a secret in a parameter',candidate({parameters:{key:secret('sk-','abcdefgh12345')}}),'payload.candidate.parameters.key'],
      ['a secret as the reference',candidate({credentialRef:secret('gh','p_','ABCDEFGHIJKLMNOPQRST')}),'payload.candidate.credentialRef'],
      ['a verdict field at any depth',candidate({verifier:'x'}),'payload.candidate.verifier'],
      ['an unknown field',candidate({foo:'x'}),'payload.candidate'],
      ['the identity the host assigns',candidate({profileId:'p'}),'payload.candidate'],
    ]
    for(const [name,config,path] of cases){
      const reply=await checkCommand(s.owner,{candidate:config},'c-'+name)
      assert.deepEqual([withoutTrace(reply).status,reply.body.error.path],[422,path],name)
    }
    const envelope=[
      ['an unknown field beside the candidate',{candidate:candidate(),passed:true},'payload.passed'],
      ['a missing candidate',{},'payload'],
      ['nothing','profile?','payload'],
    ]
    for(const [name,payload,path] of envelope){
      const reply=await checkCommand(s.owner,payload,'e-'+name)
      assert.deepEqual([withoutTrace(reply).status,reply.body.error.path],[422,path],name)
    }
    const good=await checkCommand(s.owner,{candidate:candidate()},'c-ok')
    assert.equal(good.status,200)
    assert.equal(s.gate.calls.length,3,'only the valid check reached the gateway')
    // The envelope itself: a save sent to the check route, or a project scope on a global route.
    const misplaced=await s.owner.command(MODELS+'/check',{commandId:'x1',action:'saveProfile',scope:GLOBAL_SCOPE,payload:{candidate:candidate()}})
    assert.deepEqual([withoutTrace(misplaced).status,misplaced.body.error.path],[422,'action'])
    const scoped=await s.owner.command(MODELS+'/check',{commandId:'x2',action:'checkProfile',
      scope:{kind:'PROJECT',projectId:s.P.projectId,versionId:null},payload:{candidate:candidate()}})
    assert.deepEqual([withoutTrace(scoped).status,scoped.body.error.path],[422,'scope'])
    assert.equal((await s.owner.send('GET',`${MODELS}/checks/${encodeURIComponent('a/b')}`)).status,404)
  }finally{s.space.remove()}
})

test('the models page lists every saved revision redacted, oldest first, each with the state of its check',async()=>{
  const s=await setup()
  try{
    const TTL=await ttl()
    const r1=await checkedProfile(s)
    const r2=await checkedProfile(s,{model:'m2'},'c2','s2',1)
    const page=ok(await s.owner.send('GET',MODELS),200).body
    assert.deepEqual([page.data.length,page.revision,page.allowedActions],[2,2,['checkProfile','saveProfile']])
    assert.deepEqual(page.data.map(d=>[d.revision,d.model]),[[1,'m1'],[2,'m2']])
    for(const [at,revision] of [[0,r1],[1,r2]]){
      const view=page.data[at]
      assert.deepEqual(Object.keys(view).sort(),[...Object.keys(revision),'check'].sort())
      assert.deepEqual([view.profileId,view.configDigest,view.credentialRef,view.savedBy],[r1.profileId,revision.configDigest,CREDENTIAL,s.ownerAccountId])
      assert.deepEqual([view.check.checkId,view.check.checkedAt,view.check.expiresAt,view.check.valid],[revision.checkId,NOW,new Date(Date.parse(NOW)+TTL).toISOString(),true])
    }
    assert.equal(JSON.stringify(page).includes(SECRET),false)
    await s.advance(TTL+1)
    assert.deepEqual(ok(await s.owner.send('GET',MODELS),200).body.data.map(d=>d.check.valid),[false,false])
  }finally{s.space.remove()}
})

test('reopening the store keeps the revisions and the checks; a store opened without this task\'s migrations is isolated, and one that never had them gains them on open',async()=>{
  const s=await setup()
  try{
    const r1=await checkedProfile(s)
    s.store.close()
    const again=await reopenStore(s.directory)
    assert.equal(again.kind,'opened')
    assert.deepEqual(rows(again.store,'SELECT profile_id, revision, config_digest FROM model_profiles'),[{profile_id:r1.profileId,revision:1,config_digest:r1.configDigest}])
    assert.equal(rows(again.store,'SELECT passed FROM model_checks')[0].passed,1)
    const {HOST_CORE}=await load('storage/index.ts')
    const narrow=await reopenStore(s.directory,[...HOST_CORE])
    assert.deepEqual([narrow.kind,narrow.reason],['isolated','UNREGISTERED_MIGRATION'])
    // A host that predates this task: its store is created without the tables and receives them when
    // the module is registered later.
    const older=scratch()
    try{
      const first=await openStore(older.directory,[...HOST_CORE])
      first.close()
      const later=await reopenStore(older.directory)
      assert.equal(later.kind,'opened')
      assert.deepEqual(later.store.snapshot().schema,['store/1','host-core/1','host-core/2','models/1','model-policy/1'])
    }finally{older.remove()}
  }finally{s.space.remove()}
})

test('the tables of this task are registered by module, after the host tables, with the keys its rules need',async()=>{
  const s=await setup()
  try{
    assert.deepEqual(rows(s.store,'SELECT id, module FROM schema_migrations ORDER BY rowid'),
      [{id:'store/1',module:'store'},{id:'host-core/1',module:'host-core'},{id:'host-core/2',module:'host-core'},{id:'models/1',module:'models'},{id:'model-policy/1',module:'model-policy'}])
    const table=name=>rows(s.store,"SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",name)[0].sql
    // A revision is one row per (profile, revision); a policy one row per project; a check one row per id.
    assert.match(table('model_profiles'),/PRIMARY KEY\(profile_id, revision\)/)
    assert.match(table('model_checks'),/check_id TEXT NOT NULL PRIMARY KEY/)
    assert.match(table('model_policies'),/project_id TEXT NOT NULL PRIMARY KEY/)
    assert.match(table('model_bindings'),/PRIMARY KEY\(host, port\)/)
    assert.match(table('model_cli_models'),/model TEXT NOT NULL PRIMARY KEY/)
  }finally{s.space.remove()}
})
