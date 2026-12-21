import test from 'node:test'
import assert from 'node:assert/strict'
import {canPublish,files} from '../../../../apps/tally-web/src/features/v220/specifications/index.ts'
const a={path:'blueprint/a',hash:'a'.repeat(64),sources:['ticket'],tasks:['D2'],review:'a'.repeat(64),approved:true}
test('an optional blueprint has no effect until selected',()=>{
 assert.equal(canPublish([],[],true),true)
 assert.equal(canPublish([a],[],true),true)
 assert.equal(canPublish([a],[a.path],true),true)
 for(const change of [{hash:'e'.repeat(64)},{sources:[]},{approved:false},{tasks:[]}])
  assert.equal(canPublish([{...a,...change}],[a.path],true),false)
 assert.equal(canPublish([a],['missing'],true),false)
 assert.equal(canPublish([a],[a.path],false),false)
})
test('no duplicate or escaping paths',()=>{
 assert.throws(()=>files([a,a]))
 assert.throws(()=>files([{...a,path:'../private'}]))
})
