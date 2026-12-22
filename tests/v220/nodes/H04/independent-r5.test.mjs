import test from 'node:test'
import assert from 'node:assert/strict'
import {apiScript,setup,BRANCH,COMMIT,DONE,ownerOf,request,rows} from './fixtures.mjs'
import {createGithub} from '../../../../apps/tally-host/src/adapters/github/client.ts'

async function fixture(data={}) {
  const api=apiScript({...data,heads:{['heads/'+BRANCH]:COMMIT}})
  const s=await setup({github:createGithub(api.transport,{timeoutMs:100})})
  return {s,api}
}

test('one git branch admits one writer across short and fully qualified ref spellings',async()=>{
  const {s,api}=await fixture()
  try{
    const first=await s.claims.acquireLease(s.ownerAccountId,request())
    assert.equal(first.state,'HELD')
    for(const [i,ref] of ['refs/heads/'+BRANCH,'heads/'+BRANCH].entries()){
      const other=request({commandId:'other-'+i,requestId:'req-'+i,head:{...request().head,ref}})
      await assert.rejects(s.another(ownerOf(4242)).acquireLease('id_alice',other),
        error=>error.code==='LEASE_HELD'||error.code==='INVALID_INPUT')
    }
    assert.equal(new Set(api.calls.filter(url=>url.includes('/git/ref/'))).size,1)
    assert.equal(rows(s.store,"SELECT count(*) AS n FROM claims WHERE state='HELD'")[0].n,1)
  }finally{s.space.remove()}
})

test('a dependency cycle below the starting issue blocks acquisition even with closed blockers',async()=>{
  const {s}=await fixture({blockedBy:{684:[681],681:[682],682:[681]},blocking:{681:[684,682],682:[681]},
    issues:{681:DONE,682:DONE}})
  try{
    await assert.rejects(s.claims.acquireLease(s.ownerAccountId,request()),{status:422,code:'CYCLE'})
    assert.equal(rows(s.store,'SELECT count(*) AS n FROM claims')[0].n,0)
  }finally{s.space.remove()}
})
