import test from 'node:test'
import assert from 'node:assert/strict'
import {intervalOf} from '../../../../apps/tally-host/src/task-index/interval.ts'
test('Cairo midnight transition excludes the preceding local day and makes a 23-hour interval',()=>{
 const day='2025-04-25'
 const r=intervalOf({from:day,until:day},'Africa/Cairo')
 assert.equal(r.ok,true)
 assert.deepEqual(r.value,{from:'2025-04-24T22:00:00.000Z',until:'2025-04-25T21:00:00.000Z'})
})
