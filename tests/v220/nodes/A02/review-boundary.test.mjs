import test from 'node:test'
import assert from 'node:assert/strict'
import {parseProfile} from '../../../../packages/tally-contracts/src/index.ts'
const profile={schemaVersion:1,profileId:'p1',revision:1,source:'CODEX_CLI',model:'m',inputLimit:4096,timeoutSec:30,enabled:true}
for(const field of ['passwd','config.apiKey','config.token','api_token'])test('profile refuses credential field '+field,()=>{
  assert.equal(parseProfile({...profile,parameters:{[field]:'fixture-value'}}).ok,false)
})
