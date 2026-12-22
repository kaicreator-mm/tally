import test from 'node:test'
import assert from 'node:assert/strict'
import {parseProfile} from '../../../../packages/tally-contracts/src/index.ts'

const profile={schemaVersion:1,profileId:'p1',revision:1,source:'CODEX_CLI',model:'m',inputLimit:4096,timeoutSec:30,enabled:true}
test('nonfinite profile values cannot be persisted as null',()=>{
  assert.equal(parseProfile({...profile,parameters:JSON.parse('{"v":1e999}')}).ok,false)
})
test('a profile parameter is refused or round-trips without losing a key',()=>{
  const parameters=JSON.parse('{"__proto__":1}')
  const parsed=parseProfile({...profile,parameters})
  if(parsed.ok)assert.deepEqual(JSON.parse(JSON.stringify(parsed.value.parameters)),parameters)
})
test('profile parameters cannot contain a literal credential field',()=>{
  assert.equal(parseProfile({...profile,parameters:{apiKey:'fixture-value'}}).ok,false)
})
