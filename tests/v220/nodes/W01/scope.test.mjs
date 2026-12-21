// ScopePicker: the project decides which versions there are; a version is selected only among them; a
// link may restore a selection only from what the host shows right now; access is computed now.
import test from 'node:test'
import assert from 'node:assert/strict'
import {deferred,failed,ok,settle,signedIn,versionsRead} from './fixtures.mjs'

test('a version is selected only among the versions of the selected project',async()=>{
  const {app,http,routePort}=await signedIn()
  const writes=[]
  const open=routePort.open
  routePort.open=route=>{writes.push(route);open(route)}
  http.on('GET','/projects/p/versions',ok(versionsRead('p','p-v1')))
  app.selectProject('p')
  await settle()
  assert.deepEqual(app.getState().selection,{projectId:'p',versionId:null})
  app.selectVersion('p-v1')
  const written=writes.length
  assert.deepEqual(app.getState().selection,{projectId:'p',versionId:'p-v1'})
  // What the project does not hold moves nothing: not the selection, not the location.
  for(const other of ['not-a-version','q-v1','']){
    await app.selectVersion(other)
    assert.deepEqual(app.getState().selection,{projectId:'p',versionId:'p-v1'},other)
    assert.equal(writes.length,written,other)
  }
  assert.equal(routePort.hash,'#/workbench?projectId=p&versionId=p-v1')
})

test('switching the project clears the version and the versions of the project left behind',async()=>{
  const {app,http,routePort}=await signedIn()
  // Every write of the location, so that a selection refused is shown to have moved nothing.
  const writes=[]
  const open=routePort.open
  routePort.open=route=>{writes.push(route);open(route)}
  http.on('GET','/projects/p/versions',ok(versionsRead('p','p-v1')))
  const answering=deferred()
  http.on('GET','/projects/q/versions',()=>answering.promise)
  app.selectProject('p')
  await settle()
  app.selectVersion('p-v1')
  app.selectProject('q')
  // While the versions of q are answering, nothing of p is left to choose from.
  assert.deepEqual([app.getState().catalog.versions,app.getState().selection,writes.length],[{}, {projectId:'q',versionId:null},3])
  answering.resolve(ok(versionsRead('q')))
  await settle()
  assert.deepEqual(app.getState().selection,{projectId:'q',versionId:null})
  assert.deepEqual(app.getState().catalog.versions,{q:[]})
  // A project the host has not shown cannot be selected at all: nothing is asked, nothing is written.
  assert.equal(await app.selectProject('nobody'),undefined)
  assert.equal(await app.selectVersion('p-v1'),undefined)
  assert.deepEqual(app.getState().selection,{projectId:'q',versionId:null})
  assert.equal(writes.length,3)
  assert.equal(routePort.hash,'#/workbench?projectId=q')
  assert.deepEqual(http.calls.filter(call=>call[1].includes('/versions')).map(call=>call[1]),
    ['/projects/p/versions','/projects/q/versions'])
})

test('the selection travels in the location and back: the location names only what is selected',async()=>{
  const {app,http,routePort}=await signedIn()
  http.on('GET','/projects/p/versions',ok(versionsRead('p','p-v1')))
  app.selectProject('p')
  await settle()
  assert.equal(routePort.hash,'#/workbench?projectId=p')
  app.selectVersion('p-v1')
  assert.equal(routePort.hash,'#/workbench?projectId=p&versionId=p-v1')
  app.navigate({page:'implementation',projectId:'p',versionId:'p-v1'})
  assert.equal(routePort.hash,'#/implementation?projectId=p&versionId=p-v1')
})

test('a link naming a visible project and version restores both; one naming anything else selects nothing',async()=>{
  const cases=[
    ['#/implementation?projectId=p&versionId=p-v1',{projectId:'p',versionId:'p-v1'}],
    ['#/implementation?projectId=p&versionId=not-there',{projectId:'p',versionId:null}],
    ['#/implementation?projectId=nobody&versionId=p-v1',{projectId:null,versionId:null}],
    ['#/implementation?versionId=p-v1',{projectId:null,versionId:null}],
    ['#/implementation',{projectId:null,versionId:null}],
  ]
  for(const [hash,expected] of cases){
    // The versions are already answering when the link makes the shell ask for them.
    const {app}=await signedIn({hash,before:http=>{
      http.on('GET','/projects/p/versions',ok(versionsRead('p','p-v1')))
      http.on('GET','/projects/nobody/versions',failed(404,'NOT_FOUND'))
    }})
    await settle()
    assert.deepEqual(app.getState().selection,expected,hash)
  }
})

test('the location names only what is selected: a version the project does not hold, or a project the host does not show, is taken out',async()=>{
  const cases=[
    ['#/implementation?projectId=p&versionId=p-v1','#/implementation?projectId=p&versionId=p-v1'],
    ['#/implementation?projectId=p&versionId=not-there','#/implementation?projectId=p'],
    ['#/implementation?projectId=nobody&versionId=p-v1','#/implementation'],
    ['#/implementation?versionId=p-v1','#/implementation'],
    ['#/implementation','#/implementation'],
  ]
  for(const [hash,expected] of cases){
    const {routePort}=await signedIn({hash,before:http=>{
      http.on('GET','/projects/p/versions',ok(versionsRead('p','p-v1')))
      http.on('GET','/projects/nobody/versions',failed(404,'NOT_FOUND'))
    }})
    await settle()
    assert.equal(routePort.hash,expected,hash)
  }
  // The link arrives while the versions of the project are answering: the one it names is taken once
  // they are in and do not hold it, and kept once they are in and do.
  for(const [named,expected] of [['not-there','#/implementation?projectId=p'],['p-v1','#/implementation?projectId=p&versionId=p-v1']]){
    const answering=deferred()
    const {app,routePort}=await signedIn({hash:'#/workbench?projectId=p',before:http=>{http.on('GET','/projects/p/versions',()=>answering.promise)}})
    routePort.open({page:'implementation',projectId:'p',versionId:named})
    assert.equal(routePort.hash,'#/implementation?projectId=p&versionId='+named)
    answering.resolve(ok(versionsRead('p','p-v1')))
    await settle()
    assert.equal(routePort.hash,expected,named)
    assert.equal(app.getState().selection.versionId,named==='p-v1'?'p-v1':null)
  }
  // A project the host has stopped showing is left once its versions say so, and the location forgets it.
  const {app,http,routePort}=await signedIn({hash:'#/implementation?projectId=p&versionId=p-v1',before:http=>{
    http.on('GET','/projects/p/versions',ok(versionsRead('p','p-v1')))}})
  await settle()
  assert.equal(routePort.hash,'#/implementation?projectId=p&versionId=p-v1')
  http.on('GET','/projects/p/versions',failed(404,'NOT_FOUND'))
  http.on('GET','/projects/q/versions',ok(versionsRead('q')))
  app.selectProject('q')
  await settle()
  app.selectProject('p')
  await settle()
  assert.deepEqual(app.getState().selection,{projectId:null,versionId:null})
  assert.equal(routePort.hash,'#/implementation')
})

test('a link selects what it validly names and nothing else: it never leaves another selection in its place',async()=>{
  const {app,routePort}=await signedIn({hash:'#/implementation?projectId=p&versionId=p-v1',before:http=>{
    http.on('GET','/projects/p/versions',ok(versionsRead('p','p-v1','p-v2')))
    http.on('GET','/projects/nobody/versions',failed(404,'NOT_FOUND'))
  }})
  await settle()
  assert.deepEqual(app.getState().selection,{projectId:'p',versionId:'p-v1'})
  // A link naming a version p does not hold does not leave p-v1 selected in its place.
  routePort.open({page:'implementation',projectId:'p',versionId:'not-there'})
  assert.deepEqual(app.getState().selection,{projectId:'p',versionId:null})
  assert.equal(routePort.hash,'#/implementation?projectId=p')
  app.selectVersion('p-v2')
  // A link naming a project the host does not show selects nothing, not the project selected before.
  routePort.open({page:'requirements',projectId:'nobody',versionId:'p-v1'})
  await settle()
  assert.deepEqual(app.getState().selection,{projectId:null,versionId:null})
  assert.equal(routePort.hash,'#/requirements')
  // A link naming a version the project holds selects it, and one naming no version clears it.
  routePort.open({page:'requirements',projectId:'p',versionId:'p-v1'})
  await settle()
  assert.deepEqual(app.getState().selection,{projectId:'p',versionId:'p-v1'})
  routePort.open({page:'requirements',projectId:'p'})
  assert.deepEqual(app.getState().selection,{projectId:'p',versionId:null})
})

test('a project whose versions can no longer be read is left: access is computed now, not remembered',async()=>{
  const {app,http}=await signedIn()
  http.on('GET','/projects/p/versions',failed(404,'NOT_FOUND'))
  app.selectProject('p')
  await settle()
  assert.deepEqual(app.getState().selection,{projectId:null,versionId:null})
  assert.equal(app.getState().catalog.failure.code,'NOT_FOUND')
})

test('a project with no versions can be selected and stays without a version',async()=>{
  const {app,http}=await signedIn()
  http.on('GET','/projects/q/versions',ok(versionsRead('q')))
  app.selectProject('q')
  await settle()
  assert.deepEqual([app.getState().selection,app.getState().catalog.versions],[{projectId:'q',versionId:null},{q:[]}])
})
