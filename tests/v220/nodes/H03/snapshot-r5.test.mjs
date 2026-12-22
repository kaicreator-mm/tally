import test from 'node:test'
import assert from 'node:assert/strict'
import {setup,checkedProfile} from './fixtures.mjs'

test('an approved endpoint cannot be changed after its snapshot was issued',async()=>{
  const s=await setup()
  try{
    await checkedProfile(s)
    const snap=(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)).value
    const before=snap.endpoint.port
    Reflect.set(snap.endpoint,'port',before+1)
    assert.equal(snap.endpoint.port,before)
  }finally{s.space.remove()}
})
