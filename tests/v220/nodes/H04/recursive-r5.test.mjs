import test from 'node:test'
import assert from 'node:assert/strict'
import {setup,ownerOf,request} from './fixtures.mjs'

test('a recursive write set cannot be treated as a literal filename',async()=>{
  const s=await setup()
  try{
    await s.claims.acquireLease(s.ownerAccountId,request())
    const other=request({commandId:'other',requestId:'other',writeSet:['apps/web/src/**']})
    await assert.rejects(s.another(ownerOf(4242)).acquireLease('id_alice',other),
      error=>error.code==='LEASE_HELD'||error.code==='INVALID_INPUT')
  }finally{s.space.remove()}
})
