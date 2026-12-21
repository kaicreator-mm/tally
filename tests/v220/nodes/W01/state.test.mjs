// The state on its own. What the shell promises does not rest on the controller alone: the controller
// guards a selection before it is even attempted, so a state rule lost behind that guard would not
// show. Each rule of the state is put to it directly here.
import test from 'node:test'
import assert from 'node:assert/strict'
import {project,session,shellModule} from './fixtures.mjs'

// Signed in at the implementation page, the catalogue showing projects p and q.
async function atWorkbench(){
  const {initial,reduce}=await shellModule()
  const state=reduce(reduce(initial({page:'implementation'}),{type:'SESSION_OPENED',session:session()}),
    {type:'CATALOG_LOADED',projects:[project('p'),project('q')]})
  return {reduce,state}
}
const withVersions=(reduce,state,projectId,...versionIds)=>reduce(
  reduce(state,{type:'VERSIONS_LOADING',projectId}),{type:'VERSIONS_LOADED',projectId,versions:versionIds.map(id=>({versionId:id,canonicalVersion:id,revision:1}))})

test('the state itself: switching the project clears the version and the versions of the project left behind',async()=>{
  const {reduce,state}=await atWorkbench()
  let held=reduce(state,{type:'SELECT_PROJECT',projectId:'p'})
  held=withVersions(reduce,held,'p','p-v1')
  held=reduce(held,{type:'SELECT_VERSION',versionId:'p-v1'})
  assert.deepEqual([held.selection,held.catalog.versions],[{projectId:'p',versionId:'p-v1'},{p:[{versionId:'p-v1',canonicalVersion:'p-v1',revision:1}]}])
  // Asked for q and not yet answered: nothing of p is left to choose from.
  const switched=reduce(held,{type:'SELECT_PROJECT',projectId:'q'})
  assert.deepEqual([switched.selection,switched.catalog.versions],[{projectId:'q',versionId:null},{}])
  // Selecting the project that is selected changes nothing.
  assert.equal(reduce(switched,{type:'SELECT_PROJECT',projectId:'q'}),switched)
})

test('the state itself: a version is selected only among the versions of its project, and a project only among those the host shows',async()=>{
  const {reduce,state}=await atWorkbench()
  assert.equal(reduce(state,{type:'SELECT_PROJECT',projectId:'nobody'}),state)
  assert.equal(reduce(state,{type:'SELECT_VERSION',versionId:'p-v1'}),state)
  const p=reduce(state,{type:'SELECT_PROJECT',projectId:'p'})
  // Before the versions are in, or naming one the project does not hold: nothing is selected.
  assert.equal(reduce(p,{type:'SELECT_VERSION',versionId:'p-v1'}),p)
  const loaded=withVersions(reduce,p,'p','p-v1')
  assert.equal(reduce(loaded,{type:'SELECT_VERSION',versionId:'q-v1'}),loaded)
  assert.equal(reduce(loaded,{type:'SELECT_VERSION',versionId:'not-there'}),loaded)
  assert.deepEqual(reduce(loaded,{type:'SELECT_VERSION',versionId:'p-v1'}).selection,{projectId:'p',versionId:'p-v1'})
  assert.deepEqual(reduce(loaded,{type:'SELECT_VERSION',versionId:null}).selection,{projectId:'p',versionId:null})
})

test('the state itself: versions of a project other than the one asked arrive nowhere',async()=>{
  const {reduce,state}=await atWorkbench()
  const asking=reduce(state,{type:'SELECT_PROJECT',projectId:'q'})
  assert.equal(reduce(asking,{type:'VERSIONS_LOADED',projectId:'p',versions:[{versionId:'p-v1',canonicalVersion:'p-v1',revision:1}]}),asking)
  assert.equal(reduce(asking,{type:'VERSIONS_FAILED',projectId:'p',failure:{kind:'offline',code:'OFFLINE',retryable:true,actions:['retry']}}),asking)
  assert.deepEqual(reduce(asking,{type:'VERSIONS_LOADED',projectId:'q',versions:[{versionId:'q-v1',canonicalVersion:'q-v1',revision:1}]}).catalog.versions,{q:[{versionId:'q-v1',canonicalVersion:'q-v1',revision:1}]})
})

test('the state itself: a project whose versions can no longer be read is left, and one that merely failed stays selected',async()=>{
  const {reduce,state}=await atWorkbench()
  const asking=reduce(state,{type:'SELECT_PROJECT',projectId:'p'})
  const gone=reduce(asking,{type:'VERSIONS_FAILED',projectId:'p',failure:{kind:'http',status:404,code:'NOT_FOUND',traceId:'t',retryable:false,actions:[]}})
  assert.deepEqual([gone.selection,gone.catalog.versions,gone.catalog.versionsOf],[{projectId:null,versionId:null},{},null])
  const failed=reduce(asking,{type:'VERSIONS_FAILED',projectId:'p',failure:{kind:'offline',code:'OFFLINE',retryable:true,actions:['retry']}})
  assert.deepEqual([failed.selection,failed.catalog.failure.code],[{projectId:'p',versionId:null},'OFFLINE'])
})

test('the state itself: what a page allowed counts for its scope alone, and leaving the scope drops it',async()=>{
  const {reduce,state}=await atWorkbench()
  const entry=reduce(state,{type:'READ_STARTED',key:'tasks',generation:1,scope:'GLOBAL'})
  const allowed=reduce(entry,{type:'READ_APPLIED',key:'tasks',generation:1,scope:'GLOBAL',
    value:{data:[],scope:{kind:'GLOBAL'},revision:1,observedAt:'2026-12-21T00:00:00.000Z',completeness:{status:'complete'},allowedActions:['savePreferences']}})
  assert.deepEqual(allowed.allowed,{GLOBAL:['savePreferences']})
  const p=reduce(allowed,{type:'SELECT_PROJECT',projectId:'p'})
  assert.deepEqual([p.allowed,p.reads],[{},{}])
  // The allowance is not replaced by a later page of the scope: both are kept, each once.
  const again=reduce(reduce(p,{type:'READ_STARTED',key:'tasks',generation:2,scope:'PROJECT:p:'}),
    {type:'READ_APPLIED',key:'tasks',generation:2,scope:'PROJECT:p:',value:{data:[],scope:{kind:'PROJECT',projectId:'p',versionId:null},
      revision:1,observedAt:'2026-12-21T00:00:00.000Z',completeness:{status:'complete'},allowedActions:['createVersion','bindProject']}})
  const third=reduce(again,{type:'READ_STARTED',key:'tasks',generation:3,scope:'PROJECT:p:'})
  const twice=reduce(third,{type:'READ_APPLIED',key:'tasks',generation:3,scope:'PROJECT:p:',value:{data:[],scope:{kind:'PROJECT',projectId:'p',versionId:null},
    revision:2,observedAt:'2026-12-21T00:00:00.000Z',completeness:{status:'complete'},allowedActions:['createVersion','createVersion']}})
  assert.deepEqual(twice.allowed['PROJECT:p:'],['createVersion','bindProject'])
})

test('the state itself: a draft stays with its object across a switch and goes with the session; a confirmation is armed once and used once',async()=>{
  const {reduce,state}=await atWorkbench()
  const drafted=reduce(state,{type:'DRAFT_SET',objectKey:'TASK:p/p-v1/implementation/12',value:{title:'unsent'}})
  const switched=reduce(drafted,{type:'SELECT_PROJECT',projectId:'q'})
  assert.deepEqual(switched.drafts,{'TASK:p/p-v1/implementation/12':{title:'unsent'}})
  assert.deepEqual(reduce(switched,{type:'DRAFT_CLEARED',objectKey:'TASK:p/p-v1/implementation/12'}).drafts,{})
  const armed=reduce(switched,{type:'CONFIRM_ARMED',objectKey:'TASK:p/p-v1/implementation/12',action:'claim',scope:'PROJECT:q:'})
  assert.deepEqual(armed.confirmation,{objectKey:'TASK:p/p-v1/implementation/12',action:'claim',scope:'PROJECT:q:'})
  assert.equal(reduce(armed,{type:'CONFIRM_CLEARED'}).confirmation,null)
  const out=reduce(armed,{type:'SESSION_CLOSED'})
  assert.deepEqual([out.session,out.drafts,out.confirmation,out.allowed,out.reads,out.selection],
    [{phase:'anonymous',entry:'login'},{},null,{},{},{projectId:null,versionId:null}])
})

test('the state itself: a session that ends keeps the page to come back to and nothing else that was held',async()=>{
  const {reduce,state}=await atWorkbench()
  const held=reduce(state,{type:'DRAFT_SET',objectKey:'o',value:1})
  const out=reduce(held,{type:'SESSION_MISSING',entry:'login'})
  assert.deepEqual([out.session,out.returnTo,out.route,out.reads,out.allowed,out.confirmation,out.selection],
    [{phase:'anonymous',entry:'login'},{page:'implementation'},{page:'implementation'},{},{},null,{projectId:null,versionId:null}])
  // The page to come back to is kept while the sign-in is tried again and refused.
  const refused=reduce(out,{type:'LOGIN_STARTED',name:'alice'})
  assert.equal(reduce(refused,{type:'LOGIN_FAILED',failure:{kind:'http',status:401,code:'AUTH_FAILED',traceId:'t',retryable:false,actions:['login']}}).returnTo,
    out.returnTo)
  // A host that cannot be reached, or answers outside the contract, is asked while nothing else is held.
  for(const answer of [{type:'SESSION_OFFLINE'},{type:'SESSION_UNAVAILABLE',failure:{kind:'bad-reply',code:'BAD_REPLY'}}]){
    const checking=reduce(held,{type:'SESSION_CHECKING'})
    assert.deepEqual([checking.reads,checking.drafts,checking.selection,checking.allowed],[{},{},{projectId:null,versionId:null},{}])
    const answered=reduce(checking,answer)
    assert.deepEqual([answered.session.phase,answered.reads,answered.drafts],[answer.type==='SESSION_OFFLINE'?'offline':'unavailable',{},{ }])
  }
})
