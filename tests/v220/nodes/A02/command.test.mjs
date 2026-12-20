import test from 'node:test'
import assert from 'node:assert/strict'
import * as c from '../../../../packages/tally-contracts/src/index.ts'
const project={kind:'PROJECT',projectId:'P',versionId:null}
const create={schemaVersion:1,commandId:'c1',scope:project,expectedRevision:0,action:'createVersion',payload:{canonicalVersion:'v1'}}
const atlas={schemaVersion:1,commandId:'c2',scope:{kind:'GLOBAL'},expectedRevision:0,action:'createProject',payload:{name:'Atlas'}}
const run=(body,route,actions)=>c.parseCommand(body,route,actions)
const refused=(body,route,actions)=>{const r=run(body,route,actions);assert.equal(r.ok,false);return r.error.path}

test('createVersion is legal on its own project route only',()=>{
  const ok=run(create,'P')
  assert.deepEqual([ok.ok,ok.value.action,ok.value.payload,ok.value.expectedRevision],[true,'createVersion',{canonicalVersion:'v1'},0])
  assert.equal(run({...create,payload:{canonicalVersion:'  v1  '}},'P').value.payload.canonicalVersion,'v1')
  for(const route of ['Q',null,{projectId:'P',objectKind:'TASK',id:'T1'}])assert.equal(refused(create,route),'scope')
})
test('a global write never targets a project and nothing ever targets a set',()=>{
  assert.equal(refused({...create,scope:{kind:'GLOBAL'}},'P'),'scope')
  assert.equal(refused({...create,scope:{kind:'VISIBLE_SET'}},null),'scope')
  assert.equal(refused({...create,scope:{...project,versionId:'v1'}},'P'),'scope')
  assert.equal(refused({...create,action:'createProject'},'P'),'scope')
  assert.equal(refused({...atlas,scope:project},null),'scope')
  assert.equal(refused({...atlas,scope:project},'P'),'scope')
  assert.equal(run(atlas,null).ok,true)
  assert.equal(refused(atlas,{projectId:'P'}),'scope')
})
test('the client states no verdict at any depth',()=>{
  for(const body of [{...create,passed:true},{...create,payload:{canonicalVersion:'v1',authorized:true}},
    {...create,payload:{canonicalVersion:'v1',check:{verifier:'me'}}},{...create,payload:{canonicalVersion:'v1',runs:[{proof:'x'}]}}])
    assert.equal(run(body,'P').ok,false)
})
test('envelope fields are exact',()=>{
  for(const [diff,path] of [[{schemaVersion:2},'schemaVersion'],[{expectedRevision:-1},'expectedRevision'],
    [{expectedRevision:1.5},'expectedRevision'],[{commandId:' '},'commandId'],[{action:'unknownAction'},'action'],
    [{action:'constructor'},'action'],[{payload:null},'payload'],[{actor:'nobody'},'$']])
    assert.equal(refused({...create,...diff},'P'),path)
})
test('object actions bind the object route; a task always belongs to a version',()=>{
  const task={kind:'OBJECT',projectId:'P',versionId:'v1',objectKind:'TASK',id:'T1'}
  const route={projectId:'P',objectKind:'TASK',id:'T1'}
  const claim={schemaVersion:1,commandId:'c3',scope:task,expectedRevision:0,action:'claim',payload:{}}
  assert.equal(run(claim,route).ok,true)
  assert.equal(refused(claim,'P'),'scope')
  assert.equal(refused(claim,{...route,id:'T2'}),'scope')
  assert.equal(refused({...claim,action:'freezeGraph'},route),'scope')
  assert.equal(refused({...claim,scope:{...task,versionId:null}},route),'versionId')
  const version={...task,objectKind:'VERSION',id:'v1'}
  assert.equal(run({...claim,scope:version,action:'freezeGraph'},{projectId:'P',objectKind:'VERSION',id:'v1'}).ok,true)
})
test('a caller may add or tighten actions but never widen a built-in scope',()=>{
  const loose={createVersion:{scopes:['VISIBLE_SET'],version:'any'}}
  assert.equal(refused({...create,scope:{kind:'VISIBLE_SET'}},null,loose),'scope')
  const semver=p=>{const v=p.canonicalVersion;if(typeof v!=='string'||!/^\d+\.\d+\.\d+$/.test(v))throw Error('canonicalVersion');return {canonicalVersion:v}}
  const strict={...c.ACTIONS,createVersion:{...c.ACTIONS.createVersion,payload:semver}}
  assert.equal(run(create,'P',strict).ok,false)
  assert.equal(run({...create,payload:{canonicalVersion:'1.0.0'}},'P',strict).ok,true)
  const ping={ping:{scopes:['GLOBAL'],version:'any'}}
  assert.equal(run({schemaVersion:1,commandId:'c4',scope:{kind:'GLOBAL'},expectedRevision:0,action:'ping',payload:{}},null,ping).ok,true)
  assert.equal(refused({schemaVersion:1,commandId:'c4',scope:project,expectedRevision:0,action:'ping',payload:{}},'P',ping),'scope')
})

test('review: the URL version and the version object must both match the scope',()=>{
  const scope={kind:'OBJECT',objectKind:'TASK',projectId:'P',id:'T1',versionId:'v1'}
  const task={...create,action:'start',scope,payload:{}}
  const route={projectId:'P',objectKind:'TASK',id:'T1',versionId:'v1'}
  assert.equal(run(task,route).ok,true)
  assert.equal(run(task,{...route,versionId:'v2'}).ok,false)
  assert.equal(run({...task,action:'freezeGraph',scope:{...scope,objectKind:'VERSION',id:'v2'}},
    {projectId:'P',objectKind:'VERSION',id:'v2'}).ok,false)
})
test('review: overriding an action may not erase the built-in payload validation',()=>{
  const added={...c.ACTIONS,createVersion:{scopes:['PROJECT'],version:'forbidden'}}
  assert.equal(run({...create,payload:{canonicalVersion:'v1',extra:'x'}},'P',added).ok,false)
})
