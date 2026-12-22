import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from './setup.mjs'
import {digest} from '../../../../packages/tally-engineering-business/src/tasks/index.ts'
test('a missing parent directory does not exempt later segments from workspace path validation',async t=>{
 const f=await fixture(t),{proposal,claim}=f.grant
 const path='src/new/note.'
 proposal.node.executor.writeSet=[path]
 proposal.digest=digest(proposal.packet)
 claim.resources=['repo\nbranch\n'+path]
 assert.throws(()=>f.first.spawnScoped('A'))
 assert.equal(f.sends,0)
})
