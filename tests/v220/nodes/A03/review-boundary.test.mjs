import test from 'node:test'
import assert from 'node:assert/strict'
import {parseContextRef} from '../../../../packages/tally-contracts/src/teams/index.ts'
import {contexts} from './fixtures.mjs'
for(const tail of ['/password=fixture','/token%3Dfixture','#access_token=fixture','?q=Bearer%20fixture'])test('context refuses embedded credential '+tail,()=>{
  assert.equal(parseContextRef({...contexts[2],url:'https://example.invalid/ref'+tail}).ok,false)
})
