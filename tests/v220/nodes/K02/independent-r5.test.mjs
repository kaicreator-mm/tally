import test from 'node:test'
import assert from 'node:assert/strict'
import {searchEvidence} from '../../../../packages/tally-engineering-business/src/knowledge/query/index.ts'
test('the largest safe visit budget is handled without overflowing the default result limit',()=>{
 const r=searchEvidence({},{maxVisited:Number.MAX_SAFE_INTEGER})
 if(r.ok)assert.equal(r.value.complete,true)
 else assert.equal(r.error.code,'INVALID_INPUT')
})
