// The race, in real processes. Each process opens its own connection to one store and claims at
// the same moment, over a file barrier; what each answered is read back from a file, and the rows
// from a connection that took no part. Nothing here is shared in memory.
import test from 'node:test'
import assert from 'node:assert/strict'
import {rows,startRace} from './fixtures.mjs'

test('two processes contend for one resource at the same moment: exactly one holds the lease, the other is refused',async()=>{
  const race=await startRace(2)
  try{
    await race.go()
    const results=await race.results()
    const winners=results.filter(result=>result.ok),losers=results.filter(result=>!result.ok)
    assert.equal(winners.length,1,JSON.stringify(results))
    assert.equal(losers.length,1,JSON.stringify(results))
    assert.deepEqual([losers[0].status,losers[0].code],[409,'LEASE_HELD'])
    assert.notEqual(winners[0].pid,losers[0].pid)
    // The rows, read by a connection that took no part: one lease, one claim, the winner's process.
    assert.deepEqual(rows(race.reader,'SELECT claim_id, generation FROM claim_leases').map(row=>[row.claim_id,row.generation]),
      [[winners[0].claimId,1]])
    const claims=rows(race.reader,'SELECT record FROM claims')
    assert.equal(claims.length,1)
    assert.deepEqual([JSON.parse(claims[0].record).owner.processId,JSON.parse(claims[0].record).generation],[winners[0].pid,1])
  }finally{race.cleanup()}
})
test('five processes, two of them another user: still one lease, and four refusals',async()=>{
  const race=await startRace(5,{subjects:['id_owner','id_owner','id_alice','id_owner','id_alice']})
  try{
    await race.go()
    const results=await race.results()
    assert.equal(results.filter(result=>result.ok).length,1,JSON.stringify(results))
    assert.deepEqual(results.filter(result=>!result.ok).map(result=>result.code),['LEASE_HELD','LEASE_HELD','LEASE_HELD','LEASE_HELD'])
    assert.equal(rows(race.reader,'SELECT count(*) AS n FROM claim_leases WHERE claim_id IS NOT NULL')[0].n,1)
  }finally{race.cleanup()}
})
test('the same request delivered by three processes: one lease, and each process is told whether it is the holder',async()=>{
  const race=await startRace(3,{sameRequest:true})
  try{
    await race.go()
    const results=await race.results()
    assert.ok(results.every(result=>result.ok),JSON.stringify(results))
    assert.equal(results.filter(result=>result.held).length,1,JSON.stringify(results))
    assert.equal(new Set(results.map(result=>result.claimId)).size,1,'one claim for one request')
    assert.equal(rows(race.reader,'SELECT count(*) AS n FROM claims')[0].n,1)
  }finally{race.cleanup()}
})
test('a holder that still runs is not bypassed once its lease ran out; when it dies, the lease is taken over under the revision it was seen at',async()=>{
  const race=await startRace(2,{leaseMs:400,hold:true})
  try{
    await race.go()
    const results=await race.results()
    const winner=results.find(result=>result.ok)
    assert.ok(winner,JSON.stringify(results))
    // The lease runs out while the holder lives. A late process states the right revision and is still refused.
    await new Promise(resolve=>setTimeout(resolve,600))
    const blocked=await race.late({expectedRevision:1})
    assert.deepEqual([blocked.ok,blocked.code],[false,'LEASE_OWNER_ALIVE'],JSON.stringify(blocked))
    // The old revision is refused as moved on, by any process.
    assert.deepEqual((await race.late({expectedRevision:0})).code,'REVISION_CONFLICT')
    // The holder dies without releasing anything.
    await race.kill(winner.slot)
    const taken=await race.late({expectedRevision:1})
    assert.deepEqual([taken.ok,taken.generation,taken.revision],[true,2,2],JSON.stringify(taken))
    const stored=rows(race.reader,'SELECT record FROM claims').map(row=>JSON.parse(row.record))
    const byPid=new Map(stored.map(claim=>[claim.owner.processId,claim.state]))
    assert.deepEqual([byPid.get(winner.pid),byPid.get(taken.pid)],['TAKEN','HELD'])
    assert.deepEqual(rows(race.reader,'SELECT claim_id, generation FROM claim_leases').map(row=>[row.claim_id,row.generation]),[[taken.claimId,2]])
  }finally{race.cleanup()}
})
