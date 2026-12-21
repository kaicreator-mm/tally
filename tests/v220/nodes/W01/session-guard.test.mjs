// SessionGuard: the first start, the login, the session that expires, the host that cannot be reached,
// and the sign-out. Nothing of the host is asked for before there is a session; a password is used
// once and kept nowhere; an unknown account and a wrong password read the same.
import test from 'node:test'
import assert from 'node:assert/strict'
import {P_Q,deferred,fakeHttp,failed,fakeRoutePort,ok,offline,session,settle,shellModule,signedIn,versionsRead} from './fixtures.mjs'

test('first start: an empty host offers setup, a host with accounts offers login, and nothing else is asked',async()=>{
  for(const [actions,entry] of [[['setup'],'setup'],[['login'],'login']]){
    const http=fakeHttp()
    http.on('GET','/session',failed(401,'SESSION_REQUIRED',{actions}))
    const routePort=await fakeRoutePort()
    const {createShell}=await shellModule()
    const app=createShell({http,routePort})
    app.start()
    await settle()
    assert.deepEqual(app.getState().session,{phase:'anonymous',entry})
    assert.deepEqual(http.calls.map(call=>call[1]),['/session'])
  }
})

test('a failed login keeps the name, never the password, and says one thing for an unknown account and a wrong password',async()=>{
  const http=fakeHttp()
  http.on('GET','/session',failed(401,'SESSION_REQUIRED',{actions:['login']}))
  http.on('POST','/session',failed(401,'AUTH_FAILED',{actions:['login']}))
  const routePort=await fakeRoutePort()
  const {createShell}=await shellModule()
  const app=createShell({http,routePort})
  app.start()
  await settle()
  const pending=app.login('alice','hunter2')
  assert.equal(app.getState().login.pending,true)
  await pending
  const state=app.getState()
  assert.deepEqual(state.session,{phase:'anonymous',entry:'login'})
  assert.deepEqual(state.login,{pending:false,name:'alice',failure:failed(401,'AUTH_FAILED',{actions:['login']}).failure})
  assert.equal(JSON.stringify(state).includes('hunter2'),false)
  assert.deepEqual(http.calls.filter(call=>call[0]==='POST').map(call=>call[2]),[{name:'alice',password:'hunter2'}])
})

test('a closed first run is told apart: the repair is to sign in',async()=>{
  const http=fakeHttp()
  http.on('GET','/session',failed(401,'SESSION_REQUIRED',{actions:['setup']}))
  http.on('POST','/session',failed(403,'FIRST_RUN_CLOSED',{actions:['login']}))
  const routePort=await fakeRoutePort()
  const {createShell}=await shellModule()
  const app=createShell({http,routePort})
  app.start()
  await settle()
  await app.login('alice','long-enough-password',true)
  assert.deepEqual(app.getState().session,{phase:'anonymous',entry:'login'})
  assert.equal(app.getState().login.failure.code,'FIRST_RUN_CLOSED')
})

test('a login the host answers oddly is refused as a bad reply and signs nobody in',async()=>{
  const http=fakeHttp()
  http.on('GET','/session',failed(401,'SESSION_REQUIRED',{actions:['login']}))
  http.on('POST','/session',ok({session:{name:'alice'}}))
  const routePort=await fakeRoutePort()
  const {createShell}=await shellModule()
  const app=createShell({http,routePort})
  app.start()
  await settle()
  await app.login('alice','hunter2')
  assert.equal(app.getState().session.phase,'anonymous')
  assert.deepEqual(app.getState().login.failure,{kind:'bad-reply',code:'BAD_REPLY'})
})

test('a session that expires mid-work returns to the login and comes back to the same page',async()=>{
  const {app,http,routePort}=await signedIn()
  http.on('GET','/projects/p/versions',ok({data:[],scope:{kind:'PROJECT',projectId:'p',versionId:null},revision:0,
    observedAt:'2026-12-21T00:00:00.000Z',completeness:{status:'complete'},allowedActions:[]}))
  app.selectProject('p')
  await settle()
  assert.deepEqual(routePort.current(),{page:'workbench',projectId:'p'})
  assert.equal(await app.read('tasks',()=>failed(401,'SESSION_REQUIRED',{actions:['login']})),false)
  assert.deepEqual(app.getState().session,{phase:'anonymous',entry:'login'})
  assert.deepEqual(app.getState().returnTo,{page:'workbench',projectId:'p'})
  http.on('POST','/session',ok({session:session()}))
  await app.login('alice','hunter2')
  await settle()
  assert.equal(app.getState().session.phase,'signed-in')
  assert.deepEqual(routePort.current(),{page:'workbench',projectId:'p'})
  assert.equal(app.getState().returnTo,null)
})

test('when the host cannot be reached the shell says so, asks nothing else, and a retry resumes',async()=>{
  const http=fakeHttp()
  http.on('GET','/session',offline())
  const routePort=await fakeRoutePort()
  const {createShell}=await shellModule()
  const app=createShell({http,routePort})
  app.start()
  await settle()
  assert.deepEqual(app.getState().session,{phase:'offline'})
  assert.deepEqual(http.calls.map(call=>call[1]),['/session'])
  http.on('GET','/session',ok({session:session()}))
  http.on('GET','/projects',ok(P_Q))
  app.retry()
  await settle()
  assert.equal(app.getState().session.phase,'signed-in')
  assert.deepEqual(http.calls.map(call=>call[1]),['/session','/session','/projects'])
})

test('a catalogue that cannot be read keeps the shell signed in, names the gap, and is read again on retry',async()=>{
  const http=fakeHttp()
  http.on('GET','/session',ok({session:session()}))
  http.on('GET','/projects',offline())
  const routePort=await fakeRoutePort()
  const {createShell}=await shellModule()
  const app=createShell({http,routePort})
  app.start()
  await settle()
  assert.deepEqual([app.getState().session.phase,app.getState().catalog.phase,app.getState().catalog.failure.code],
    ['signed-in','failed','OFFLINE'])
  http.on('GET','/projects',ok(P_Q))
  app.retry()
  await settle()
  assert.deepEqual([app.getState().catalog.phase,app.getState().catalog.projects.map(row=>row.projectId)],['ready',['p','q']])
})

test('signing out forgets the session, the selection, the reads, the drafts and the confirmation',async()=>{
  const {app,http}=await signedIn()
  http.on('GET','/projects/p/versions',ok({data:[],scope:{kind:'PROJECT',projectId:'p',versionId:null},revision:0,
    observedAt:'2026-12-21T00:00:00.000Z',completeness:{status:'complete'},allowedActions:['createVersion']}))
  app.selectProject('p')
  await settle()
  app.setDraft('TASK:p/p-v1/implementation/12',{title:'kept for its object'})
  app.arm('TASK:p/p-v1/implementation/12','claim')
  http.on('DELETE','/session',ok({closed:true}))
  await app.logout()
  await settle()
  const state=app.getState()
  assert.deepEqual(state.session,{phase:'anonymous',entry:'login'})
  assert.deepEqual([state.drafts,state.confirmation,state.reads,state.allowed,state.selection],[{},null,{},{},{projectId:null,versionId:null}])
  const out=http.calls.find(call=>call[0]==='DELETE')
  assert.deepEqual(out.slice(1),['/session',undefined,'csrf-1'])
})

test('a second login attempt while one is on its way is not sent',async()=>{
  const http=fakeHttp()
  http.on('GET','/session',failed(401,'SESSION_REQUIRED',{actions:['login']}))
  const held=deferred()
  http.on('POST','/session',()=>held.promise)
  const routePort=await fakeRoutePort()
  const {createShell}=await shellModule()
  const app=createShell({http,routePort})
  app.start()
  await settle()
  const first=app.login('alice','hunter2')
  const second=app.login('alice','hunter2')
  // Counted before anything is released, so that a guard that fails is a failure and not a wait.
  assert.equal(http.calls.filter(call=>call[0]==='POST').length,1)
  held.resolve(ok({session:session()}))
  await Promise.all([first,second])
  assert.equal(app.getState().session.phase,'signed-in')
})

test('a missing session heard from the catalogue or from the versions ends the session the same way',async()=>{
  // From the catalogue, as the shell signs in: nothing else is asked for.
  const http=fakeHttp()
  http.on('GET','/session',ok({session:session()}))
  http.on('GET','/projects',failed(401,'SESSION_REQUIRED',{actions:['login']}))
  const routePort=await fakeRoutePort('#/settings')
  const {createShell}=await shellModule()
  const opened=createShell({http,routePort})
  opened.start()
  await settle()
  assert.deepEqual([opened.getState().session,opened.getState().catalog.phase,http.calls.map(call=>call[1])],
    [{phase:'anonymous',entry:'login'},'idle',['/session','/projects']])
  // From the versions of a project, as it is chosen: the page comes back with the project.
  const {app}=await signedIn({http})
  http.on('GET','/projects/q/versions',ok(versionsRead('q')))
  http.on('GET','/projects/p/versions',failed(401,'SESSION_REQUIRED',{actions:['login']}))
  app.selectProject('q')
  await settle()
  app.selectProject('p')
  await settle()
  assert.deepEqual([app.getState().session,app.getState().returnTo,app.getState().selection],
    [{phase:'anonymous',entry:'login'},{page:'workbench',projectId:'p'},{projectId:null,versionId:null}])
})

test('signing out forgets the session even when the host cannot be reached or answers oddly',async()=>{
  for(const answer of [offline(),ok({closed:'maybe'}),failed(500,'INTERNAL')]){
    const {app,http}=await signedIn()
    app.setDraft('TASK:p//implementation/1',{title:'unsent'})
    http.on('DELETE','/session',answer)
    await app.logout()
    assert.deepEqual([app.getState().session,app.getState().drafts,http.calls.filter(call=>call[0]==='DELETE').length],
      [{phase:'anonymous',entry:'login'}, {},1])
  }
})

test('a session answer outside the contract is named by its code, signs nobody in, asks nothing else, and a retry asks again',async()=>{
  const answers=[
    [failed(500,'HOST_DOWN',{retryable:true}),'HOST_DOWN'],
    [ok({session:{name:'alice'}}),'BAD_REPLY'],
    [ok({user:session()}),'BAD_REPLY'],
  ]
  for(const [answer,code] of answers){
    const http=fakeHttp()
    let reply=answer
    http.on('GET','/session',()=>reply)
    http.on('GET','/projects',ok(P_Q))
    const routePort=await fakeRoutePort()
    const {createShell}=await shellModule()
    const app=createShell({http,routePort})
    app.start()
    await settle()
    assert.deepEqual(app.getState().session,{phase:'unavailable',failure:answer.ok?{kind:'bad-reply',code}:answer.failure},
      JSON.stringify(answer))
    assert.deepEqual(http.calls.map(call=>call[1]),['/session'],JSON.stringify(answer))
    reply=ok({session:session()})
    app.retry()
    await settle()
    assert.deepEqual([app.getState().session.phase,http.calls.map(call=>call[1]).slice(1)],['signed-in',['/session','/projects']],
      JSON.stringify(answer))
  }
})
