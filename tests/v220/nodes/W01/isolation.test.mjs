// Counterexamples of W01 that outlive a page: an unsubmitted confirmation, an allowance read on one
// project, a draft written for one task. None of them may be reused for another object, another action
// or another scope; a draft is kept for its own object and comes back with it.
import test from 'node:test'
import assert from 'node:assert/strict'
import {clientModule,ok,readOf,settle,signedIn,versionsRead} from './fixtures.mjs'

const PAGE='implementation'
const TASK=(projectId,versionId,taskId)=>({projectId,versionId,phase:PAGE,taskId})

// Select a project and one of its versions; unless the test named them already, the host answers the
// versions of each.
async function atVersion(app,http,projectId,versionId){
  if(!http.has('GET',`/projects/${projectId}/versions`))
    http.on('GET',`/projects/${projectId}/versions`,ok(versionsRead(projectId,versionId)))
  app.selectProject(projectId)
  await settle()
  app.selectVersion(versionId)
  await settle()
}

test('a draft belongs to its object: task 12 of P is not task 12 of Q',async()=>{
  const {app,http}=await signedIn()
  const {taskObjectKey}=await clientModule('keys')
  const inP=taskObjectKey(TASK('p','p-v1','12')),inQ=taskObjectKey(TASK('q','q-v1','12'))
  assert.deepEqual([inP.ok,inQ.ok,inP.value===inQ.value],[true,true,false])
  await atVersion(app,http,'p','p-v1')
  app.setDraft(inP.value,{title:'written in P'})
  await atVersion(app,http,'q','q-v1')
  assert.equal(app.getState().drafts[inQ.value],undefined)
  await atVersion(app,http,'p','p-v1')
  assert.deepEqual(app.getState().drafts[inP.value],{title:'written in P'})
  app.clearDraft(inP.value)
  assert.deepEqual(app.getState().drafts,{})
})

test('a key that is not a complete task key names no object',async()=>{
  const {taskObjectKey}=await clientModule('keys')
  for(const value of [{projectId:'p',taskId:'12'},{...TASK('p','p-v1','12'),extra:1},TASK('','p-v1','12'),null])
    assert.equal(taskObjectKey(value).ok,false,JSON.stringify(value))
})

test('an unsubmitted confirmation is bound to one object, one action and one scope, and is used once',async()=>{
  const {app,http}=await signedIn()
  await atVersion(app,http,'p','p-v1')
  const {taskObjectKey}=await clientModule('keys')
  const claimed=taskObjectKey(TASK('p','p-v1','12')).value,other=taskObjectKey(TASK('p','p-v1','13')).value
  app.arm(claimed,'claim')
  assert.equal(app.confirm(other,'claim'),false)
  assert.equal(app.confirm(claimed,'start'),false)
  assert.equal(app.getState().confirmation.objectKey,claimed)
  assert.equal(app.confirm(claimed,'claim'),true)
  assert.equal(app.getState().confirmation,null)
  assert.equal(app.confirm(claimed,'claim'),false)
})

test('a confirmation does not survive a switch of project or of version',async()=>{
  const switches=[
    async(app,http)=>{await atVersion(app,http,'q','q-v1')},
    async(app,http)=>{app.selectVersion('p-v2');await settle()},
  ]
  for(const switch_ of switches){
    const {app,http}=await signedIn()
    http.on('GET','/projects/p/versions',ok(versionsRead('p','p-v1','p-v2')))
    http.on('GET','/projects/q/versions',ok(versionsRead('q','q-v1')))
    await atVersion(app,http,'p','p-v1')
    app.arm('TASK:p/p-v1/implementation/12','claim')
    await switch_(app,http)
    assert.equal(app.confirm('TASK:p/p-v1/implementation/12','claim'),false)
    assert.equal(app.getState().confirmation,null)
  }
})

test('what project P allowed is not allowed in Q, and P has to say so again when it comes back',async()=>{
  const {app,http}=await signedIn()
  http.on('GET','/projects/p/versions',ok(versionsRead('p','p-v1')))
  http.on('GET','/projects/q/versions',ok(readOf({kind:'PROJECT',projectId:'q',versionId:null},[],[])))
  app.selectProject('p')
  await settle()
  assert.equal(app.allowed('createVersion'),true)
  app.selectProject('q')
  await settle()
  assert.equal(app.allowed('createVersion'),false)
  app.selectProject('p')
  assert.equal(app.allowed('createVersion'),false)
  await settle()
  assert.equal(app.allowed('createVersion'),true)
  // With a version selected the action leaves the table as well: it belongs to the project alone.
  app.selectVersion('p-v1')
  assert.equal(app.allowed('createVersion'),false)
})

test('a page that allows what the contract keeps off its scope is a bad reply and grants nothing',async()=>{
  const {app}=await signedIn()
  assert.equal(await app.read('inbox',()=>ok(readOf({kind:'GLOBAL'},[],['createVersion'])),{expect:'global'}),false)
  assert.deepEqual(app.getState().reads.inbox.failure,{kind:'bad-reply',code:'BAD_REPLY'})
  assert.equal(app.allowed('createVersion'),false)
})

test('a global action is allowed on the global scope only once that page says so',async()=>{
  const {app}=await signedIn()
  assert.equal(app.allowed('savePreferences'),false)
  assert.equal(await app.read('inbox',()=>ok(readOf({kind:'GLOBAL'},[],['savePreferences'])),{expect:'global'}),true)
  assert.equal(app.allowed('savePreferences'),true)
})

test('an action the host allowed counts only where the contract keeps it',async()=>{
  const {granted}=await clientModule('keys')
  const project={kind:'PROJECT',projectId:'p',versionId:null}
  assert.equal(granted(project,['createVersion'],'createVersion'),true)
  // A global action on a project page, a project action on the global scope, or one nobody allowed.
  assert.equal(granted(project,['createProject'],'createProject'),false)
  assert.equal(granted({kind:'GLOBAL'},['createVersion'],'createVersion'),false)
  assert.equal(granted(project,[],'createVersion'),false)
})
