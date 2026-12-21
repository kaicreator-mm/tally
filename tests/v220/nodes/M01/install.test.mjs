import test from 'node:test'
import assert from 'node:assert/strict'
import {installed} from '../../cutover/smoke.mjs'
test('relocated production tree starts without a model, retains the project and refuses modified bytes',{timeout:45000},async()=>{
 const result=await installed()
 assert.equal(result.restored,true)
 assert.equal(result.driftRefused,true)
 assert.match(result.pin,/^[a-f0-9]{64}$/)
})
