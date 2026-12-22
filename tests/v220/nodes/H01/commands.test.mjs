// Commands in the contract envelope: identity, replay, scope against path, permission and shape.
import test from 'node:test'
import assert from 'node:assert/strict'
import {ORIGIN,PASSWORD,loadContracts,login,raw,scenario,setup} from './fixtures.mjs'

const LIST='/api/v1/projects'
const create=(client,commandId,name)=>client.command(LIST,{commandId,action:'createProject',scope:{kind:'GLOBAL'},payload:{name}})
const storedNames=memory=>[...memory.rows.sources.get('local').values()].map(project=>project.name)

test('the same command sent twice creates one project and returns the same identifier',async()=>{
  const {host,memory}=await setup()
  const {client}=await login(host,'owner',PASSWORD,{firstRun:true})
  const first=await create(client,'c-create','P')
  assert.equal(first.status,202,JSON.stringify(first.body))
  assert.equal(first.body.state,'ACCEPTED')
  assert.equal(first.headers.location,`/api/v1/operations/${first.body.operationId}`)
  const again=await create(client,'c-create','P')
  assert.equal(again.status,200,'a replay reads the original receipt')
  assert.deepEqual(again.body,{...first.body,state:'SUCCEEDED'})
  assert.deepEqual((await client.send('GET',first.headers.location)).body,again.body)
  assert.deepEqual(storedNames(memory),['P'])
})

test('the same command id with another payload is a conflict',async()=>{
  const {host,memory}=await setup()
  const {client}=await login(host,'owner',PASSWORD,{firstRun:true})
  assert.equal((await create(client,'c-once','P')).status,202)
  const other=await create(client,'c-once','Not P')
  assert.equal(other.status,409)
  assert.deepEqual([other.body.error.code,other.body.error.retryable],['COMMAND_CONFLICT',false])
  assert.deepEqual(storedNames(memory),['P'])
})

test('a command may not state a verdict, an unknown field or another schema',async()=>{
  const {host}=await setup()
  const {client}=await login(host,'owner',PASSWORD,{firstRun:true})
  const base={schemaVersion:1,commandId:'c-bad',scope:{kind:'GLOBAL'},expectedRevision:0,action:'createProject',payload:{name:'P'}}
  for(const [body,path] of [
    [{...base,payload:{name:'P',authorized:true}},'payload.authorized'],
    [{...base,payload:{name:'P',nested:{proof:'x'}}},'payload.nested.proof'],
    [{...base,verifier:'alice'},'$'],
    [{...base,schemaVersion:2},'schemaVersion'],
    [{...base,expectedRevision:-1},'expectedRevision'],
    [{...base,commandId:' '},'commandId'],
    [{...base,action:'publishReviewed'},'scope'],
    [{...base,action:'flyToTheMoon'},'action'],
  ]) {
    const reply=await client.send('POST',LIST,body)
    assert.deepEqual([reply.status,reply.body.error.path],[422,path],JSON.stringify(body))
  }
})

test('the scope must name the path the command was sent to',async()=>{
  const {alice,P,Q}=await scenario()
  const bind={commandId:'c-scope',action:'bindProject',payload:{repoId:'repo-p',rootRef:'root-p-1',executor:'e',environment:'env'}}
  for(const [scope,path] of [
    [{kind:'GLOBAL'},'scope'],
    [{kind:'PROJECT',projectId:Q.projectId,versionId:null},'scope'],
    [{kind:'PROJECT',projectId:P.projectId,versionId:P.v1},'scope'],
    [{kind:'VISIBLE_SET'},'scope'],
  ]) {
    const reply=await alice.command(`${LIST}/${P.projectId}/bindings`,{...bind,scope,expectedRevision:3})
    assert.deepEqual([reply.status,reply.body.error.code,reply.body.error.path],[422,'INVALID_INPUT',path],JSON.stringify(scope))
  }
  // A project write never passes as a global one.
  const global=await alice.command(LIST,{commandId:'c-global',action:'createVersion',scope:{kind:'PROJECT',projectId:P.projectId,versionId:null},
    expectedRevision:3,payload:{canonicalVersion:'X'}})
  assert.equal(global.status,422)
})

test('a visible set is never a write target',async()=>{
  const {alice}=await scenario()
  const reply=await alice.command(LIST,{commandId:'c-set',action:'createProject',scope:{kind:'VISIBLE_SET'},payload:{name:'P'}})
  assert.deepEqual([reply.status,reply.body.error.path],[422,'scope'])
})

test('only an owner creates a project; a member is refused and nothing is stored',async()=>{
  const {memory,alice}=await scenario()
  const reply=await create(alice,'alice-create','Hers')
  assert.equal(reply.status,403)
  assert.deepEqual(reply.body.error,{code:'FORBIDDEN',traceId:reply.body.error.traceId,retryable:false,actions:[]})
  assert.deepEqual(storedNames(memory),['P','Q'])
})

test('stale clients cannot create duplicate project names or Unicode/case variants',async()=>{
  const {owner,P}=await scenario()
  for(const [index,name] of ['p',' P ','Ｐ'].entries()){
    const duplicate=await create(owner,`duplicate-${index}`,name)
    assert.deepEqual([duplicate.status,duplicate.body.error.code],[409,'PROJECT_EXISTS'])
  }
  const made=await create(owner,'normalized-project','  Ｎew Project  ')
  assert.equal(made.status,202,JSON.stringify(made.body))
  const list=await owner.send('GET',LIST)
  assert.equal(list.body.data.find(project=>project.projectId===made.body.evidenceRefs[0]).name,'New Project')
  assert.equal(list.body.data.filter(project=>project.name.normalize('NFKC').trim().toLowerCase()==='new project').length,1)
  assert.ok(P.projectId)
})

test('two fresh commands racing with one project name produce exactly one project',async()=>{
  const {owner,P,Q,memory}=await scenario()
  const replies=await Promise.all([create(owner,'race-name-a','Race'),create(owner,'race-name-b',' race ')])
  assert.deepEqual(replies.map(reply=>reply.status).sort(),[202,409])
  assert.equal(replies.find(reply=>reply.status===409).body.error.code,'PROJECT_EXISTS')
  assert.equal([...memory.rows.sources.get('local').values()].filter(project=>project.name==='Race').length,1)
  assert.ok(P.projectId&&Q.projectId)
})

test('every receipt and page is in the shape the contracts accept',async()=>{
  const {owner,alice,P}=await scenario()
  const {parseReceipt,parseRead}=await loadContracts()
  const created=await create(owner,'c-shape','R')
  assert.equal(parseReceipt(created.body).ok,true,JSON.stringify(created.body))
  assert.deepEqual(created.body.nextAllowedActions,['createProject'])
  assert.deepEqual(created.body.scope,{kind:'GLOBAL'})
  const list=await alice.send('GET',LIST)
  assert.equal(parseRead(list.body).ok,true)
  assert.deepEqual([list.body.scope,list.body.allowedActions],[{kind:'VISIBLE_SET'},[]])
  const catalog=await alice.send('GET',`${LIST}/${P.projectId}/versions`)
  assert.equal(parseRead(catalog.body).ok,true)
  const bound=await owner.command(`${LIST}/${P.projectId}/bindings`,{commandId:'c-shape-bind',action:'bindProject',
    scope:{kind:'PROJECT',projectId:P.projectId,versionId:null},expectedRevision:3,
    payload:{repoId:'repo-p',rootRef:'root-p-1',executor:'local-builder',environment:'windows'}})
  assert.equal(parseReceipt(bound.body).ok,true,JSON.stringify(bound.body))
  assert.deepEqual([bound.body.action,bound.body.nextAllowedActions,bound.body.revision],['bindProject',['bindProject','createVersion'],4])
  const versioned=await owner.command(`${LIST}/${P.projectId}/versions`,{commandId:'c-shape-version',action:'createVersion',
    scope:{kind:'PROJECT',projectId:P.projectId,versionId:null},expectedRevision:4,payload:{canonicalVersion:'v9'}})
  assert.equal(parseReceipt(versioned.body).ok,true)
})

test('a project may exist without a binding and without versions',async()=>{
  const {host}=await setup()
  const {client}=await login(host,'owner',PASSWORD,{firstRun:true})
  const projectId=(await create(client,'c-bare','Bare')).body.evidenceRefs[0]
  const list=await client.send('GET',LIST)
  assert.deepEqual(list.body.data,[{projectId,name:'Bare',revision:0,access:'write',binding:null}])
  const catalog=await client.send('GET',`${LIST}/${projectId}/versions`)
  assert.deepEqual([catalog.status,catalog.body.data,catalog.body.revision,catalog.body.allowedActions],[200,[],0,['bindProject','createVersion']])
})

test('an unknown route or method is a 404 that runs no handler',async()=>{
  const {host,memory}=await setup()
  for(const [method,path] of [['PUT',LIST],['POST','/api/v1/nothing'],['GET','/api/v2/projects'],
    ['POST',`${LIST}/x/bindings/extra`],['GET',`${LIST}//versions`],['DELETE',LIST]]) {
    const reply=await raw(host,{method,path,origin:ORIGIN})
    assert.equal(reply.status,404,method+' '+path)
    assert.equal(reply.body.error.code,'NOT_FOUND')
  }
  // A segment that decodes to a slash is not an identifier.
  for(const segment of ['%2F','a%2Fb','%00','%']) {
    const reply=await raw(host,{method:'GET',path:`${LIST}/${segment}/versions`,origin:ORIGIN})
    assert.deepEqual([reply.status,reply.body.error.path],[422,'path'],segment)
  }
  assert.equal(memory.rows.commands.size,0)
})

test('a storage crash answers 500 without its message, and a refused write is rolled back',async()=>{
  const {host,memory}=await setup()
  const {client}=await login(host,'owner',PASSWORD,{firstRun:true})
  const sources=memory.projects.sources
  memory.projects.sources=async()=>{throw new Error('E:\\data\\tally.db is locked')}
  const reply=await client.send('GET',LIST)
  assert.equal(reply.status,500)
  assert.deepEqual(Object.keys(reply.body.error).sort(),['actions','code','retryable','traceId'])
  assert.deepEqual([reply.body.error.code,reply.body.error.retryable],['INTERNAL',false])
  assert.equal(JSON.stringify(reply.body).includes('tally.db'),false)
  memory.projects.sources=sources
  // A write whose last step fails leaves no project and no command row.
  const tx=memory.tx
  memory.tx=()=>({...tx(),record:async()=>{throw new Error('disk full')}})
  const failed=await create(client,'c-crash','Crash')
  assert.equal(failed.status,500)
  memory.tx=tx
  assert.deepEqual(storedNames(memory),[])
  assert.equal(memory.rows.commands.size,0)
})

test('review: operation locations resolve for the same actor only, with fresh project access',async()=>{
  const {owner,alice,memory,ownerAccountId}=await scenario()
  const ack=await create(owner,'review-project','Review')
  const path=ack.headers.location
  const read=await owner.send('GET',path)
  assert.equal(read.status,200)
  assert.equal(read.body.operationId,ack.body.operationId)
  assert.equal(read.body.state,'SUCCEEDED')
  assert.equal((await alice.send('GET',path)).status,404)
  assert.equal((await owner.send('GET','/api/v1/operations/missing')).status,404)
  memory.revoke(read.body.evidenceRefs[0],ownerAccountId)
  assert.equal((await owner.send('GET',path)).status,404)
})
test('review: replay identity includes the expected revision',async()=>{
  const {owner,P}=await scenario()
  const path=LIST+'/'+P.projectId+'/versions'
  const command={commandId:'new-version',action:'createVersion',scope:{kind:'PROJECT',projectId:P.projectId,versionId:null},
    expectedRevision:3,payload:{canonicalVersion:'v4'}}
  assert.equal((await owner.command(path,command)).status,202)
  assert.equal((await owner.command(path,{...command,expectedRevision:4})).status,409)
})
