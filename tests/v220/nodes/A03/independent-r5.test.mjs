import test from 'node:test'
import assert from 'node:assert/strict'
import {parseContextRef,parseAttempt,parseRunRequest,parsePatch} from '../../../../packages/tally-contracts/src/teams/index.ts'
import {contexts,attempts,positives,artifacts,key,targets} from './fixtures.mjs'

const request=kind=>structuredClone(positives.find(x=>x.parse==='parseRunRequest'&&x.value.kind===kind).value)
test('a DAG patch cannot name another project, version or phase',()=>{
  for(const change of [{projectId:'Q'},{versionId:'v2'},{phase:'operations'}]){
    const input=request('applyPatch')
    Object.assign(input.patch.key,change)
    assert.equal(parseRunRequest(input).ok,false)
  }
})
test('a DAG cannot be run as a task',()=>{
  assert.equal(parseRunRequest({...request('runTask'),target:targets[1]}).ok,false)
})
test('an attempt cannot report outputs belonging to another attempt',()=>{
  assert.equal(parseAttempt({...attempts[1],outputs:artifacts}).ok,false)
})
test('a split task child cannot state its own verdict',()=>{
  const child={taskId:'D3',goal:'document',passed:true}
  assert.equal(parsePatch({op:'splitTask',key:key('P'),children:[child]}).ok,false)
})
test('a context link cannot embed a token in the query',()=>{
  assert.equal(parseContextRef({...contexts[2],url:'https://example.invalid/ref?token=fixture'}).ok,false)
})
