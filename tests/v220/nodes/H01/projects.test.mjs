// Projects, versions and access. Two repositories carry the same version names and the same task
// number; what keeps them apart is the stable identifier, never a name.
import test from 'node:test'
import assert from 'node:assert/strict'
import {PASSWORD,bindingFor,loadContracts,loadTeams,logText,scenario,withoutTrace} from './fixtures.mjs'

const projectScope=projectId=>({kind:'PROJECT',projectId,versionId:null})
const LIST='/api/v1/projects'
const catalogOf=project=>`${LIST}/${project.projectId}/versions`
const bindingsOf=project=>`${LIST}/${project.projectId}/bindings`

test('the same version names in two repositories are two catalogs with distinct identifiers',async()=>{
  const {alice,P,Q}=await scenario()
  assert.notEqual(P.projectId,Q.projectId)
  assert.notEqual(P.v1,Q.v1)
  assert.notEqual(P.D2,Q.D2)
  const {parseTaskKey}=await loadTeams()
  const key=({projectId,D2})=>parseTaskKey({projectId,versionId:D2,phase:'implementation',taskId:'D2'})
  assert.deepEqual([key(P).ok,key(Q).ok],[true,true])
  assert.notDeepEqual(key(P).value,key(Q).value)
  for(const [project,own] of [[P,P],[Q,Q]]) {
    const page=await alice.send('GET',catalogOf(project))
    assert.deepEqual(page.body.data.map(v=>[v.canonicalVersion,v.versionId]),[['v1',own.v1],['D2',own.D2]])
    assert.deepEqual(page.body.scope,projectScope(project.projectId))
  }
})

test('after access to Q is withdrawn, the list and its revision hold P only',async()=>{
  const {memory,alice,owner,P,Q}=await scenario()
  const {parseRead}=await loadContracts()
  const before=await alice.send('GET',LIST)
  assert.deepEqual(before.body.data.map(p=>p.name),['P','Q'])
  assert.equal(before.body.revision,3)
  memory.revoke(Q.projectId,'id_alice')
  // Q goes on changing. None of it may reach the member.
  assert.equal((await owner.command(catalogOf(Q),{commandId:'version-Q-v2',action:'createVersion',
    scope:projectScope(Q.projectId),expectedRevision:3,payload:{canonicalVersion:'v2'}})).status,202)
  const after=await alice.send('GET',LIST)
  assert.equal(after.status,200)
  assert.equal(parseRead(after.body).ok,true)
  assert.deepEqual(after.body.data.map(p=>p.name),['P'])
  assert.equal(after.body.revision,3,'the revision is that of the visible set, not of the store')
  assert.equal(after.body.observedAt,memory.now)
  const text=JSON.stringify(after.body)
  for(const hidden of [Q.projectId,Q.v1,Q.D2,'"Q"','v2'])assert.equal(text.includes(hidden),false,hidden)
  assert.equal(Object.keys(after.body).sort().join(),'allowedActions,completeness,data,observedAt,revision,scope')
})

test('a write to Q that was accepted before the withdrawal is refused when replayed, and changes nothing',async()=>{
  const {memory,alice,owner,Q}=await scenario()
  const command={commandId:'alice-version-Q',action:'createVersion',scope:projectScope(Q.projectId),
    expectedRevision:3,payload:{canonicalVersion:'R2'}}
  assert.equal((await alice.command(catalogOf(Q),command)).status,202)
  memory.revoke(Q.projectId,'id_alice')
  const revision=async()=>(await owner.send('GET',catalogOf(Q))).body.revision
  const before=await revision()
  const replayed=await alice.command(catalogOf(Q),command)
  assert.equal(replayed.status,404)
  assert.equal(replayed.body.error.code,'NOT_FOUND')
  // A fresh write to the withdrawn target is refused the same way, whatever revision it names.
  for(const expectedRevision of [before,0,99]) {
    const fresh=await alice.command(bindingsOf(Q),{commandId:`alice-bind-Q-${expectedRevision}`,
      action:'bindProject',scope:projectScope(Q.projectId),expectedRevision,payload:bindingFor('Q')})
    assert.equal(fresh.status,404)
    assert.equal(fresh.body.error.code,'NOT_FOUND')
  }
  assert.equal(await revision(),before)
  assert.equal(memory.rows.versions.get(Q.projectId).has('R2'),true,'the accepted write stays; nothing was undone')
})

test('a withdrawn project answers exactly like a project that never existed',async()=>{
  const {memory,alice,Q}=await scenario()
  memory.revoke(Q.projectId,'id_alice')
  const withdrawn=await alice.send('GET',catalogOf(Q))
  const missing=await alice.send('GET',LIST+'/id_never/versions')
  assert.deepEqual(withoutTrace(withdrawn),{status:404,error:{code:'NOT_FOUND',retryable:false,actions:[]}})
  assert.deepEqual(withoutTrace(withdrawn),withoutTrace(missing))
})

test('P stays readable on its own after Q is withdrawn',async()=>{
  const {memory,alice,ownerAccountId,P,Q}=await scenario()
  memory.revoke(Q.projectId,'id_alice')
  const {parseRead}=await loadContracts()
  const page=await alice.send('GET',catalogOf(P))
  assert.equal(page.status,200)
  assert.equal(parseRead(page.body).ok,true)
  assert.deepEqual(page.body.data.map(v=>v.canonicalVersion),['v1','D2'])
  assert.deepEqual(page.body.completeness,{status:'complete'})
  assert.deepEqual(page.body.allowedActions,['bindProject','createVersion'])
  const list=await alice.send('GET',LIST)
  const [seen]=list.body.data
  assert.deepEqual([seen.projectId,seen.access,seen.revision],[P.projectId,'write',3])
  const {boundBy,...binding}=seen.binding
  assert.equal(boundBy,ownerAccountId)
  assert.deepEqual(binding,{repoId:'repo-p',rootRef:'root-p-1',executor:'local-builder',environment:'windows',
    revision:1,boundAt:'2026-12-20T09:00:00.000Z'})
})

test('one source going unreachable leaves the others readable and marks only that page partial',async()=>{
  const {memory,alice,P,Q}=await scenario()
  memory.moveTo(Q.projectId,'remote')
  memory.rows.down.add('remote')
  const page=await alice.send('GET',LIST)
  assert.equal(page.status,200)
  assert.deepEqual(page.body.data.map(p=>p.name),['P'])
  assert.deepEqual(page.body.completeness,{status:'partial',gaps:['source:remote']})
  assert.deepEqual(page.body.allowedActions,[])
  const own=await alice.send('GET',catalogOf(P))
  assert.equal(own.status,200)
  assert.deepEqual(own.body.completeness,{status:'complete'})
  // The catalog of Q sits on the unreachable source: that read alone is retryable.
  const away=await alice.send('GET',catalogOf(Q))
  assert.equal(away.status,503)
  assert.deepEqual(Object.keys(away.body.error).sort(),['actions','code','retryable','traceId'])
  assert.deepEqual([away.body.error.code,away.body.error.retryable,away.body.error.actions],['SOURCE_UNAVAILABLE',true,['retry']])
  memory.rows.down.delete('remote')
  const back=await alice.send('GET',LIST)
  assert.deepEqual([back.body.data.map(p=>p.name),back.body.completeness],[['P','Q'],{status:'complete'}])
})

test('a read-only grant reads and cannot write',async()=>{
  const {memory,alice,P}=await scenario()
  memory.grant(P.projectId,'id_alice','read')
  const page=await alice.send('GET',catalogOf(P))
  assert.deepEqual(page.body.allowedActions,[])
  const list=await alice.send('GET',LIST)
  assert.equal(list.body.data.find(p=>p.projectId===P.projectId).access,'read')
  const write=await alice.command(bindingsOf(P),{commandId:'alice-read-bind',action:'bindProject',
    scope:projectScope(P.projectId),expectedRevision:3,payload:bindingFor('P')})
  assert.equal(write.status,403)
  assert.deepEqual(withoutTrace(write),{status:403,error:{code:'FORBIDDEN',retryable:false,actions:[]}})
})

test('a write against a stale revision is refused and leaves the target as it was',async()=>{
  const {memory,owner,P}=await scenario()
  const stored=async()=>memory.project(P.projectId)
  const reply=await owner.command(bindingsOf(P),{commandId:'stale-bind',action:'bindProject',
    scope:projectScope(P.projectId),expectedRevision:2,payload:bindingFor('P')})
  assert.equal(reply.status,409)
  assert.deepEqual(withoutTrace(reply),{status:409,error:{code:'REVISION_CONFLICT',retryable:false,actions:[]}})
  assert.deepEqual([(await stored()).revision,(await stored()).binding.environment],[3,'windows'])
  assert.equal([...memory.rows.commands.keys()].some(key=>key.endsWith('\nstale-bind')),false,'a refused write leaves no command row')
})

test('a binding names a known repository and an approved root; a path gets no further than the request',async()=>{
  const {memory,owner,P}=await scenario()
  const stored=async()=>memory.project(P.projectId)
  let n=0
  const bind=payload=>owner.command(bindingsOf(P),{commandId:`probe-${++n}`,action:'bindProject',
    scope:projectScope(P.projectId),expectedRevision:3,payload})
  const refusals=[
    [{...bindingFor('P'),repoId:'repo-nowhere'},'REPOSITORY_UNKNOWN','payload.repoId',['registerRepository']],
    [{...bindingFor('P'),rootRef:'root-p-9'},'ROOT_NOT_APPROVED','payload.rootRef',['approveRoot']],
    [{...bindingFor('P'),repoId:'repo-q'},'ROOT_NOT_APPROVED','payload.rootRef',['approveRoot']],
    [{...bindingFor('P'),token:'client-secret'},'INVALID_INPUT','payload',[]],
    [{...bindingFor('P'),environment:''},'INVALID_INPUT','payload.environment',[]],
  ]
  for(const rootRef of ['D:\\work\\p','/home/u/p','../p','C:/x/p','./p','.'])refusals.push([{...bindingFor('P'),rootRef},'INVALID_INPUT','payload.rootRef',[]])
  for(const [payload,code,path,actions] of refusals) {
    const reply=await bind(payload)
    assert.deepEqual(withoutTrace(reply),{status:422,error:{code,path,retryable:false,actions}},JSON.stringify(payload))
  }
  assert.deepEqual([(await stored()).revision,(await stored()).binding.rootRef],[3,'root-p-1'])
  assert.equal([...memory.rows.commands.keys()].some(key=>key.includes('\nprobe-')),false)
})

test('rebinding re-verifies the root: an approval withdrawn later is refused and the old binding stands',async()=>{
  const {memory,owner,P}=await scenario()
  memory.rows.roots.clear()
  const reply=await owner.command(bindingsOf(P),{commandId:'rebind-p',action:'bindProject',
    scope:projectScope(P.projectId),expectedRevision:3,payload:bindingFor('P')})
  assert.deepEqual(withoutTrace(reply),{status:422,error:{code:'ROOT_NOT_APPROVED',path:'payload.rootRef',retryable:false,actions:['approveRoot']}})
  assert.equal((await memory.project(P.projectId)).binding.rootRef,'root-p-1')
})

test('a rebinding raises the binding revision and is read back by every member',async()=>{
  const {alice,owner,P}=await scenario()
  const reply=await owner.command(bindingsOf(P),{commandId:'rebind-p-2',action:'bindProject',
    scope:projectScope(P.projectId),expectedRevision:3,payload:{...bindingFor('P'),environment:'linux'}})
  assert.equal(reply.status,202)
  assert.deepEqual([reply.body.revision,reply.body.evidenceRefs],[4,[`${P.projectId}@binding:2`]])
  const page=await alice.send('GET',LIST)
  assert.deepEqual([page.body.data[0].revision,page.body.data[0].binding.revision,page.body.data[0].binding.environment],[4,2,'linux'])
})

test('version names are trimmed, unique inside a project and free to repeat across projects',async()=>{
  const {owner,P,Q}=await scenario()
  const create=(project,canonicalVersion,expectedRevision,commandId)=>owner.command(catalogOf(project),
    {commandId,action:'createVersion',scope:projectScope(project.projectId),expectedRevision,payload:{canonicalVersion}})
  assert.equal((await create(P,' v3 ',3,'v3-p')).status,202)
  const page=await owner.send('GET',catalogOf(P))
  assert.equal(page.body.data.at(-1).canonicalVersion,'v3')
  const twice=await create(P,'v3',4,'v3-p-again')
  assert.deepEqual([twice.status,twice.body.error.code],[409,'VERSION_EXISTS'])
  for(const [canonicalVersion,n] of [['',0],['   ',3]]) {
    const reply=await create(P,canonicalVersion,4,`blank-${n}`)
    // The contract names the field itself, as it does for every createVersion payload.
    assert.deepEqual([reply.status,reply.body.error.path],[422,'canonicalVersion'])
  }
  assert.equal((await create(Q,'v3',3,'v3-q')).status,202)
  const catalog=await owner.send('GET',catalogOf(Q))
  assert.deepEqual(catalog.body.data.map(v=>v.canonicalVersion),['v1','D2','v3'])
  assert.notEqual(catalog.body.data.at(-1).versionId,page.body.data.at(-1).versionId)
})

test('the request log holds identifiers and outcomes, never a secret',async()=>{
  const {memory,owner,ownerAccountId,alice}=await scenario()
  const text=logText(memory)
  const secrets=[PASSWORD,'alice-pass-1',...[owner.cookie,alice.cookie].map(pair=>pair.slice('tally_session='.length)),owner.csrf,alice.csrf]
  for(const secret of secrets)assert.equal(text.includes(secret),false,'a secret reached the log')
  const rotated=memory.records.filter(record=>record.event==='session.rotated')
  assert.deepEqual(rotated.map(record=>[record.actor,record.previous]),[[ownerAccountId,null],['id_alice',null]])
  const bound=memory.records.find(record=>record.event==='command'&&record.action==='bindProject')
  assert.deepEqual([bound.repoId,bound.rootRef,bound.outcome,bound.actor],['repo-p','root-p-1','applied',ownerAccountId])
  const allowed=['traceId','method','path','status','code','cause','actor','event','session','previous','action','scope',
    'commandId','outcome','projectId','repoId','rootRef','canonicalVersion','name']
  for(const record of memory.records)for(const key of Object.keys(record))assert.ok(allowed.includes(key),key)
})
