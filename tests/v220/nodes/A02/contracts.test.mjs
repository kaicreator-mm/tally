import test from 'node:test'
import assert from 'node:assert/strict'
import {parseScope,parseCommand,parseReceipt} from '../../../../packages/tally-contracts/src/index.ts'
const project={kind:'PROJECT',projectId:'P',versionId:null}
const create={schemaVersion:1,commandId:'c1',scope:project,expectedRevision:0,action:'createVersion',payload:{canonicalVersion:' v1 '}}
const task={...project,versionId:'v1',kind:'OBJECT',objectKind:'TASK',id:'D2'}
test('parent scope binds the route',()=>{
  assert.equal(parseCommand(create,'P').value.payload.canonicalVersion,'v1')
  assert.equal(parseCommand({...create,action:'createProject',scope:{kind:'GLOBAL'},payload:{name:'Atlas'}},null).ok,true)
  assert.equal(parseCommand(create,'Q').ok,false)
  for(const scope of [{kind:'VISIBLE_SET'},{kind:'GLOBAL'},task]) {
    assert.equal(parseScope(scope).ok,true)
    assert.equal(parseCommand({...create,scope},'P').ok,false)
  }
})
test('reject surplus attributes and invalid IDs',()=>{
  for(const diff of [{passed:true},{payload:{...create.payload,proof:true}},{expectedRevision:-1},{schemaVersion:2},{commandId:' '}])
    assert.equal(parseCommand({...create,...diff},'P').ok,false)
  assert.equal(parseScope({...task,versionId:null}).ok,false)
  assert.equal(parseScope({kind:'GLOBAL',projectId:'P'}).ok,false)
})
test('Git identity requires full object IDs',()=>{
  const git={repoId:'repo',ref:'main',commit:'a'.repeat(40),tree:'b'.repeat(40)}
  assert.equal(parseScope({...task,git}).ok,true)
  assert.equal(parseScope({...task,git:{...git,commit:'abc'}}).ok,false)
})
test('accepted is pending and cannot carry a client verdict',()=>{
  const r={schemaVersion:1,operationId:'op',action:'start',scope:task,state:'ACCEPTED',revision:4,evidenceRefs:[],nextAllowedActions:[]}
  assert.equal(parseReceipt(r).value.state,'ACCEPTED')
  assert.equal(parseReceipt({...r,passed:true}).ok,false)
})
