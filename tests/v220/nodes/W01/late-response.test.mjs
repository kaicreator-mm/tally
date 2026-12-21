// Counterexample of W01: an answer that was asked for before a switch arrives after it. It must not
// reach the page: not the versions of the project left behind, not the tasks of the page left behind,
// not an answer a later request of the same read has superseded, not an answer naming another scope.
import test from 'node:test'
import assert from 'node:assert/strict'
import {deferred,failed,ok,readOf,settle,shellModule,signedIn,version,versionsRead} from './fixtures.mjs'

const tasks=(projectId,versionId,ids)=>readOf({kind:'PROJECT',projectId,versionId},ids.map(taskId=>({taskId})))

test('after switching from P to Q, the versions of P that arrive late do not reach the page',async()=>{
  const {app,http}=await signedIn()
  const late=deferred()
  http.on('GET','/projects/p/versions',()=>late.promise)
  http.on('GET','/projects/q/versions',ok(versionsRead('q','q-v1')))
  app.selectProject('p')
  await settle()
  app.selectProject('q')
  await settle()
  assert.deepEqual(app.getState().catalog.versions,{q:[version('q-v1')]})
  late.resolve(ok(versionsRead('p','p-v1','p-v2')))
  await settle()
  assert.deepEqual(app.getState().catalog.versions,{q:[version('q-v1')]})
  assert.deepEqual(app.getState().selection,{projectId:'q',versionId:null})
})

test('a page of Q does not show the tasks of P: P was asked first and answered last',async()=>{
  const {app,http}=await signedIn()
  const tasksOfP=deferred()
  http.on('GET','/projects/p/versions',ok(versionsRead('p')))
  http.on('GET','/projects/q/versions',ok(versionsRead('q')))
  http.on('GET','/tasks?projectId=p',()=>tasksOfP.promise)
  http.on('GET','/tasks?projectId=q',ok(tasks('q',null,['q-1'])))
  const page=selection=>http.read('/tasks?projectId='+selection.projectId)
  app.selectProject('p')
  const asked=app.read('tasks',page)
  app.selectProject('q')
  assert.equal(await app.read('tasks',page),true)
  tasksOfP.resolve(ok(tasks('p',null,['p-1','p-2'])))
  assert.equal(await asked,false)
  assert.deepEqual(app.getState().reads.tasks.value.data.map(row=>row.taskId),['q-1'])
})

test('a read asks for what is selected at the moment it starts',async()=>{
  const {app,http}=await signedIn()
  http.on('GET','/projects/p/versions',ok(versionsRead('p')))
  http.on('GET','/projects/q/versions',ok(versionsRead('q')))
  http.on('GET','/tasks?projectId=q',ok(tasks('q',null,[])))
  app.selectProject('q')
  assert.equal(await app.read('tasks',selection=>http.read('/tasks?projectId='+selection.projectId)),true)
  assert.deepEqual(http.calls.filter(call=>call[0]==='GET'&&call[1].startsWith('/tasks')).map(call=>call[1]),
    ['/tasks?projectId=q'])
})

test('a refreshed read keeps its latest answer; the one it superseded is dropped',async()=>{
  const {app,http}=await signedIn()
  const first=deferred()
  let asks=0
  http.on('GET','/inbox',()=>{asks+=1;return asks===1?first.promise:ok(readOf({kind:'GLOBAL'},[{id:'new'}]))})
  const older=app.read('inbox',()=>http.read('/inbox'),{expect:'global'})
  const newer=app.read('inbox',()=>http.read('/inbox'),{expect:'global'})
  assert.equal(await newer,true)
  first.resolve(ok(readOf({kind:'GLOBAL'},[{id:'old'}])))
  assert.equal(await older,false)
  assert.deepEqual(app.getState().reads.inbox.value.data,[{id:'new'}])
})

test('an answer that names a scope other than the one asked for is not applied',async()=>{
  const {app,http}=await signedIn()
  http.on('GET','/projects/q/versions',ok(versionsRead('q')))
  app.selectProject('q')
  await settle()
  http.on('GET','/tasks?projectId=q',ok(tasks('p',null,['p-1'])))
  assert.equal(await app.read('tasks',selection=>http.read('/tasks?projectId='+selection.projectId)),false)
  const entry=app.getState().reads.tasks
  assert.deepEqual([entry.phase,entry.value,entry.failure],['failed',undefined,{kind:'bad-reply',code:'SCOPE_MISMATCH'}])
})

test('a global page is not answered by a page of a project, nor a page of a scope by a global one',async()=>{
  const {app,http}=await signedIn()
  http.on('GET','/projects/p/versions',ok(versionsRead('p')))
  app.selectProject('p')
  await settle()
  http.on('GET','/inbox',ok(readOf({kind:'PROJECT',projectId:'p',versionId:null},[],['createVersion'])))
  assert.equal(await app.read('inbox',()=>http.read('/inbox'),{expect:'global'}),false)
  assert.deepEqual([app.getState().reads.inbox.phase,app.getState().reads.inbox.failure],
    ['failed',{kind:'bad-reply',code:'SCOPE_MISMATCH'}])
  assert.equal(app.allowed('savePreferences'),false)
  // The other way round: a page of the scope asked for does not stand in for a global one.
  http.on('GET','/inbox',ok(readOf({kind:'GLOBAL'},[],['savePreferences'])))
  assert.equal(await app.read('inbox',()=>http.read('/inbox')),false)
  assert.deepEqual(app.getState().reads.inbox.failure,{kind:'bad-reply',code:'SCOPE_MISMATCH'})
})

test('switching the version drops an answer read for the version before it',async()=>{
  const {app,http}=await signedIn()
  http.on('GET','/projects/p/versions',ok(versionsRead('p','p-v1','p-v2')))
  app.selectProject('p')
  await settle()
  const old=deferred()
  let asks=0
  http.on('GET','/tasks?projectId=p',()=>{asks+=1;return asks===1?old.promise:ok(tasks('p','p-v2',['v2']))})
  app.selectVersion('p-v1')
  const forV1=app.read('tasks',()=>http.read('/tasks?projectId=p'))
  app.selectVersion('p-v2')
  assert.equal(await app.read('tasks',()=>http.read('/tasks?projectId=p')),true)
  old.resolve(ok(tasks('p','p-v1',['v1'])))
  assert.equal(await forV1,false)
  assert.deepEqual(app.getState().reads.tasks.value.data.map(row=>row.taskId),['v2'])
})

test('a read that fails keeps what it had of the same scope, names the failure, and offers a retry',async()=>{
  const {app,http}=await signedIn()
  http.on('GET','/inbox',ok(readOf({kind:'GLOBAL'},[{id:'kept'}])))
  assert.equal(await app.read('inbox',()=>http.read('/inbox'),{expect:'global'}),true)
  http.on('GET','/inbox',failed(503,'SOURCE_UNAVAILABLE',{retryable:true}))
  assert.equal(await app.read('inbox',()=>http.read('/inbox'),{expect:'global'}),false)
  const entry=app.getState().reads.inbox
  assert.deepEqual([entry.phase,entry.value.data.map(row=>row.id),entry.failure.code,entry.failure.retryable],
    ['failed',['kept'],'SOURCE_UNAVAILABLE',true])
})

test("the state itself drops an answer that is not of its entry: another generation, or another scope",async()=>{
  const {initial,reduce}=await shellModule()
  const scope='PROJECT:p:p-v1'
  const entry=reduce(initial({page:'implementation',projectId:'p',versionId:'p-v1'}),
    {type:'READ_STARTED',key:'tasks',generation:2,scope})
  const page={...readOf({kind:'PROJECT',projectId:'p',versionId:'p-v1'},[{taskId:1}]),allowedActions:['publishTask']}
  const refused={kind:'http',status:503,code:'SOURCE_UNAVAILABLE',traceId:'trace-1',retryable:true,actions:['retry']}
  assert.equal(reduce(entry,{type:'READ_APPLIED',key:'tasks',generation:1,scope,value:page}),entry)
  assert.equal(reduce(entry,{type:'READ_APPLIED',key:'tasks',generation:2,scope:'PROJECT:q:',value:page}),entry)
  assert.equal(reduce(entry,{type:'READ_FAILED',key:'tasks',generation:1,scope,failure:refused}),entry)
  assert.equal(reduce(entry,{type:'READ_FAILED',key:'tasks',generation:2,scope:'PROJECT:q:',failure:refused}),entry)
  assert.equal(reduce(entry,{type:'READ_APPLIED',key:'elsewhere',generation:2,scope,value:page}),entry)
  const applied=reduce(entry,{type:'READ_APPLIED',key:'tasks',generation:2,scope,value:page})
  assert.deepEqual([applied.reads.tasks.phase,applied.allowed[scope]],['ready',['publishTask']])
  assert.equal(reduce(applied,{type:'READ_FAILED',key:'tasks',generation:1,scope,failure:refused}),applied)
})
