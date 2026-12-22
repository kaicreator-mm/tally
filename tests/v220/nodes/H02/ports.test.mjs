// H01's ports on the SQLite store: what H01 proved against an in-memory stand-in must hold on the
// durable one, including two writes that race.
import test from 'node:test'
import assert from 'node:assert/strict'
import {PASSWORD,bindingFor,browser,catalogOf,hostOver,load,loadPorts,raw,reopenScenario,rows,scenario,withoutTrace} from './fixtures.mjs'

const LIST='/api/v1/projects'
const projectScope=projectId=>({kind:'PROJECT',projectId,versionId:null})
const revisionOf=(store,projectId)=>JSON.parse(rows(store,'SELECT record FROM projects WHERE project_id = ?',projectId)[0].record).revision

test('sessions and projects of H01 run on the SQLite ports and leave durable rows',async()=>{
  const s=await scenario()
  try{
    assert.deepEqual(rows(s.store,'SELECT name FROM accounts ORDER BY name').map(row=>row.name),['alice','owner'])
    assert.equal(rows(s.store,'SELECT count(*) AS n FROM projects')[0].n,2)
    assert.deepEqual(rows(s.store,'SELECT canonical_version FROM versions ORDER BY canonical_version').map(row=>row.canonical_version),
      ['D2','D2','v1','v1'])
    assert.deepEqual(rows(s.store,"SELECT id FROM schema_migrations WHERE module = 'host-core' ORDER BY id").map(row=>row.id),['host-core/1','host-core/2'])
    const list=await s.alice.send('GET',LIST)
    assert.deepEqual([list.body.data.map(p=>p.name),list.body.completeness,list.body.revision],[['P','Q'],{status:'complete'},3])
    // One store is one source: nothing is reported as a gap.
    const {sqlitePorts}=await load()
    assert.deepEqual(await sqlitePorts(s.store).projects.sources(),['local'])
  }finally{s.remove()}
})

test('after a reopen the old cookie still holds, the password still logs in and the projects read the same',async()=>{
  const s=await scenario()
  try{
    const cookie=s.alice.cookie
    const before=(await s.alice.send('GET',LIST)).body.data
    s.store.close()
    const again=await reopenScenario(s)
    assert.equal(again.kind,'opened')
    const host=await hostOver(again.store,s.clock)
    assert.equal((await raw(host,{method:'GET',path:LIST,cookie})).status,200,'the session outlived the process')
    const owner=browser(host)
    assert.equal((await owner.send('POST','/api/v1/session',{name:'owner',password:PASSWORD})).status,200)
    assert.deepEqual((await owner.send('GET',LIST)).body.data,before)
  }finally{s.remove()}
})

test('withdrawal, a replayed write and a lone read behave as in H01, on durable rows',async()=>{
  const s=await scenario()
  try{
    const command={commandId:'alice-version-Q',action:'createVersion',scope:projectScope(s.Q.projectId),
      expectedRevision:3,payload:{canonicalVersion:'R2'}}
    const ack=await s.alice.command(catalogOf(s.Q),command)
    assert.equal(ack.status,202)
    assert.equal((await s.alice.send('GET',ack.headers.location)).status,200)
    s.store.transact(s.store.snapshot().revision,
      tx=>{tx.run('DELETE FROM grants WHERE project_id = ? AND account_id = ?',[s.Q.projectId,'id_alice'])})
    const list=await s.alice.send('GET',LIST)
    assert.deepEqual([list.body.data.map(p=>p.name),list.body.revision],[['P'],3])
    assert.equal((await s.alice.send('GET',ack.headers.location)).status,404)
    const replay=await s.alice.command(catalogOf(s.Q),command)
    assert.deepEqual(withoutTrace(replay),{status:404,error:{code:'NOT_FOUND',retryable:false,actions:[]}})
    const own=await s.alice.send('GET',catalogOf(s.P))
    assert.deepEqual([own.status,own.body.data.map(v=>v.canonicalVersion)],[200,['v1','D2']])
    assert.equal(revisionOf(s.store,s.Q.projectId),4,'the accepted write stayed; nothing was undone')
  }finally{s.remove()}
})

test('one command submitted twice at the same moment: one write, and both read the same receipt',async()=>{
  const s=await scenario()
  try{
    const command={commandId:'alice-once',action:'createVersion',scope:projectScope(s.P.projectId),
      expectedRevision:3,payload:{canonicalVersion:'R3'}}
    const [first,second]=await Promise.all([s.alice.command(catalogOf(s.P),command),s.alice.command(catalogOf(s.P),command)])
    assert.deepEqual([first.status,second.status].sort(),[200,202])
    const ack=first.status===202?first:second,done=ack===first?second:first
    assert.equal(ack.body.state,'ACCEPTED')
    assert.deepEqual(done.body,{...ack.body,state:'SUCCEEDED'})
    assert.deepEqual((await s.alice.send('GET',ack.headers.location)).body,done.body)
    assert.equal(rows(s.store,'SELECT count(*) AS n FROM commands WHERE command_id = ?','alice-once')[0].n,1)
    assert.equal(revisionOf(s.store,s.P.projectId),4)
    assert.equal(rows(s.store,'SELECT count(*) AS n FROM versions WHERE canonical_version = ?','R3')[0].n,1)
  }finally{s.remove()}
})

test('two different commands written against one revision race: one is applied, the other is refused',async()=>{
  const s=await scenario()
  try{
    const commandsBefore=rows(s.store,'SELECT command_id FROM commands').length
    const bind=s.owner.command(`${LIST}/${s.P.projectId}/bindings`,{commandId:'race-bind',action:'bindProject',
      scope:projectScope(s.P.projectId),expectedRevision:3,payload:bindingFor('P')})
    const version=s.owner.command(catalogOf(s.P),{commandId:'race-version',action:'createVersion',
      scope:projectScope(s.P.projectId),expectedRevision:3,payload:{canonicalVersion:'R4'}})
    const replies=await Promise.all([bind,version])
    assert.deepEqual(replies.map(reply=>reply.status).sort(),[202,409])
    assert.equal(replies.find(reply=>reply.status===409).body.error.code,'REVISION_CONFLICT')
    assert.equal(revisionOf(s.store,s.P.projectId),4)
    assert.equal(rows(s.store,'SELECT command_id FROM commands').length,commandsBefore+1,'the refused write left no command row')
  }finally{s.remove()}
})

test('the unique index of versions and the key of commands speak when a write repeats',async()=>{
  const s=await scenario()
  try{
    const {sqlitePorts,DuplicateVersion}=await load()
    const {Refusal}=await loadPorts()
    const {projects}=sqlitePorts(s.store)
    const repeated={versionId:'id_repeat',projectId:s.P.projectId,canonicalVersion:'v1',revision:9,createdBy:'id_x',
      createdAt:'2026-12-20T09:00:00.000Z'}
    const outcome={receipt:{},replayed:false}
    await assert.rejects(projects.submit({actorId:'id_x',commandId:'c1',run:async tx=>{await tx.insertVersion(repeated);return outcome}}),
      error=>error instanceof DuplicateVersion)
    const again={actorId:s.ownerAccountId,commandId:'bind-P',run:async tx=>{
      const prior=await tx.command(s.ownerAccountId,'bind-P')
      await tx.record(s.ownerAccountId,'bind-P','another-digest',prior.receipt)
      return outcome
    }}
    await assert.rejects(projects.submit(again),
      error=>error instanceof Refusal&&[error.status,error.code].join(',')==='409,COMMAND_CONFLICT')
    assert.equal(rows(s.store,'SELECT version_id FROM versions').length,4)
    assert.equal(rows(s.store,'SELECT digest FROM commands WHERE command_id = ?','bind-P')[0].digest.length,64)
  }finally{s.remove()}
})

test('SQLite rejects stale and concurrent duplicate names with a domain refusal',async()=>{
  const s=await scenario()
  try{
    const create=(commandId,name)=>s.owner.command(LIST,{commandId,action:'createProject',scope:{kind:'GLOBAL'},payload:{name}})
    for(const [index,name] of ['p',' P ','Ｐ'].entries()){
      const reply=await create(`stale-name-${index}`,name)
      assert.deepEqual([reply.status,reply.body.error.code],[409,'PROJECT_EXISTS'])
    }
    const replies=await Promise.all([create('sqlite-race-a','Race'),create('sqlite-race-b',' race ')])
    assert.deepEqual(replies.map(reply=>reply.status).sort(),[202,409])
    assert.equal(replies.find(reply=>reply.status===409).body.error.code,'PROJECT_EXISTS')
    assert.equal(rows(s.store,'SELECT count(*) AS n FROM projects')[0].n,3)
    assert.equal(rows(s.store,'SELECT count(*) AS n FROM project_names')[0].n,3)
    assert.equal(rows(s.store,"SELECT count(*) AS n FROM commands WHERE command_id LIKE 'sqlite-race-%'")[0].n,1)
  }finally{s.remove()}
})

test('the project-name primary key is the final backstop inside one transaction',async()=>{
  const s=await scenario()
  try{
    const {sqlitePorts}=await load()
    const {DuplicateProject}=await loadPorts()
    const {projects}=sqlitePorts(s.store)
    const base={binding:null,revision:0,createdBy:s.ownerAccountId,createdAt:'2026-12-20T09:00:00.000Z'}
    const outcome={receipt:{},replayed:false}
    await assert.rejects(projects.submit({actorId:s.ownerAccountId,commandId:'name-pk-backstop',run:async tx=>{
      await tx.insertProject({...base,projectId:'name-one',name:'Guarded'})
      await tx.insertProject({...base,projectId:'name-two',name:' guarded '})
      return outcome
    }}),error=>error instanceof DuplicateProject)
    assert.equal(rows(s.store,'SELECT count(*) AS n FROM projects')[0].n,2)
    assert.equal(rows(s.store,'SELECT count(*) AS n FROM project_names')[0].n,2)
    assert.equal(rows(s.store,"SELECT count(*) AS n FROM commands WHERE command_id='name-pk-backstop'")[0].n,0)
  }finally{s.remove()}
})

test('a write that fails where it is applied leaves no partial row and no revision behind',async()=>{
  const s=await scenario()
  try{
    const {sqlitePorts}=await load()
    const {projects}=sqlitePorts(s.store)
    const before=s.store.snapshot()
    const record={projectId:'id_partial',name:'Partial',binding:null,revision:0,createdBy:s.ownerAccountId,createdAt:'2026-12-20T09:00:00.000Z'}
    // An identifier that already exists is written without having been read: the database refuses
    // inside the one transaction that would have carried the rest of the write.
    const unit={actorId:s.ownerAccountId,commandId:'partial',run:async tx=>{
      await tx.insertProject({...record,projectId:s.P.projectId})
      await tx.insertProject(record)
      await tx.record(s.ownerAccountId,'partial','d',{schemaVersion:1,operationId:'op',action:'createProject',scope:{kind:'GLOBAL'},
        state:'SUCCEEDED',revision:0,evidenceRefs:['x'],nextAllowedActions:[]})
      return {receipt:{},replayed:false}
    }}
    await assert.rejects(projects.submit(unit))
    assert.deepEqual([s.store.snapshot().revision,rows(s.store,'SELECT project_id FROM projects').length],[before.revision,2])
    assert.equal(rows(s.store,'SELECT command_id FROM commands WHERE command_id = ?','partial').length,0)
  }finally{s.remove()}
})

test('the epoch of an account ends its sessions on the next request, and logout removes the stored session',async()=>{
  const s=await scenario()
  try{
    const sessionsOf=accountId=>rows(s.store,'SELECT token FROM sessions WHERE account_id = ?',accountId).length
    assert.equal(sessionsOf('id_alice'),1)
    s.store.transact(s.store.snapshot().revision,
      tx=>{tx.run('UPDATE accounts SET session_epoch = session_epoch + 1 WHERE account_id = ?',['id_alice'])})
    assert.equal((await s.alice.send('GET','/api/v1/session')).status,401)
    assert.equal(sessionsOf('id_alice'),0)
    assert.equal((await s.owner.send('DELETE','/api/v1/session')).status,200)
    assert.equal(sessionsOf(s.ownerAccountId),0)
  }finally{s.remove()}
})

test('review: revision conflicts stop after the bounded write budget',async()=>{
  const {sqlitePorts}=await load()
  let attempts=0
  const projects=sqlitePorts({snapshot:()=>({revision:0}),transact(){
    if(++attempts>5)throw Error('write exceeded its retry budget')
    return {kind:'conflict'}
  }}).projects
  await assert.rejects(projects.submit({actorId:'alice',commandId:'bounded',run:async tx=>{
    await tx.grant('p','alice','write')
    return {replayed:false}
  }}),e=>e.status===409&&e.code==='REVISION_CONFLICT')
  assert.equal(attempts,5)
})
