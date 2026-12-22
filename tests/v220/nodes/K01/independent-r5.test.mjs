import test from 'node:test'
import assert from 'node:assert/strict'
import {importKnowledge,SOURCE_DIGEST} from '../../../../packages/tally-engineering-business/src/knowledge/import/index.ts'
test('an invalid source row is a structured refusal',()=>{
 const r=importKnowledge(SOURCE_DIGEST,[null])
 assert.equal(r.ok,false)
 assert.equal(r.error.code,'INVALID_INPUT')
})
