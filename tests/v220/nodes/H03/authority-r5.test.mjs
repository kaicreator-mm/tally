import test from 'node:test'
import assert from 'node:assert/strict'
import {setup,revoke,checkedProfile} from './fixtures.mjs'
test('revocation wins while profile resolution is awaiting credentials',async()=>{
 const s=await setup()
try{
 await checkedProfile(s)
 const who='id_alice',project=s.P.projectId
 const prior=await s.policy.resolveProfile(who,project)
 const pending=s.policy.resolveProfile(who,project)
 const tx=revoke(s.store,project,who)
 const mid=await pending,after=await s.policy.resolveProfile(who,project)
 assert.deepEqual([prior.ok,tx.kind,mid.ok,after.ok],[true,'applied',false,false])
 assert.equal(mid.error.reason,'ACCESS_REVOKED')
}finally{s.space.remove()}
})
