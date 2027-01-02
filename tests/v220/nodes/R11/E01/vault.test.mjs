import test from 'node:test'
import assert from 'node:assert/strict'
import {parseCompare} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import {createEvaluationVault} from '../../../../../apps/tally-host/src/specialization/r11/eval/index.ts'
import {make} from './fixtures.mjs'

test('vault seals private records and serves recompute or read-only results',()=>{
  const vault=createEvaluationVault()
  const sealed=vault.seal(make())
  const digest=sealed.recordDigest
  assert.match(digest,/^[a-f0-9]{64}$/)
  assert.deepEqual(vault.digests(),[digest])
  assert.equal(vault.seal(make()).recordDigest,digest)
  assert.deepEqual(vault.digests(),[digest])
  const serialized=JSON.stringify(sealed)
  assert.equal(serialized.includes('ရန်ကုန် မြို့တော်'),false)
  assert.equal(serialized.includes('ဆေးရုံကြီး'),false)
  assert.equal(serialized.includes('仰光市'),false)
  const review=vault.review(digest)
  assert.equal(review.ok,true)
  assert.equal(review.recompute,'READ_ONLY')
  assert.equal(review.inputDigest,null)
  assert.equal(review.completeRecompute,false)
  assert.equal(parseCompare(review.compare).ok,true)
  review.compare.directions[0].verdict='BASELINE'
  review.compare.directions[0].sampleIds.reverse()
  review.compare.winner='BASELINE'
  assert.equal(review.compare.recompute,'READ_ONLY')
  const again=vault.review(digest)
  assert.equal(again.ok,true)
  assert.equal(again.compare.winner,'CANDIDATE')
  assert.equal(again.compare.directions[0].verdict,'CANDIDATE')
  assert.deepEqual(again.compare.directions[0].sampleIds,['zh-my-1','zh-my-2'])
  assert.equal(parseCompare(again.compare).ok,true)
  const pinned=vault.review(digest,{recordDigest:digest,differenceDigest:sealed.differenceDigest})
  assert.equal(pinned.ok,true)
  const badPin=vault.review(digest,{differenceDigest:'0'.repeat(64)})
  assert.equal(badPin.ok,false)
  assert.equal(badPin.compare,null)
  sealed.dev.pairs[0].rows[0].candidate.quality=1
  assert.equal(vault.review(digest).compare.winner,'CANDIDATE')
  assert.throws(()=>vault.recompute(digest),/INPUT_REQUIRED/)
  const full=vault.recompute(digest,make())
  assert.equal(full.ok,true)
  assert.equal(full.recompute,'FULL_CPU_REPLAY')
  assert.equal(full.completeRecompute,true)
  assert.equal(parseCompare(full.compare).ok,true)
  assert.throws(()=>vault.review('0'.repeat(64)),/UNKNOWN_RECORD/)
  assert.throws(()=>vault.recompute('0'.repeat(64),make()),/UNKNOWN_RECORD/)
})

test('vault recompute detects tamper and D2 re-evaluation keeps the actual candidate and all locks',()=>{
  const vault=createEvaluationVault()
  const sealed=vault.seal(make())
  const digest=sealed.recordDigest
  const tampered=vault.recompute(digest,make(value=>{value.runs[0].output='changed'}))
  assert.equal(tampered.ok,false)
  assert.equal(tampered.compare,null)
  assert.ok(tampered.differences.length>0)
  assert.throws(()=>vault.reevaluate(digest,make(value=>{value.candidate.artifact.sha='e'.repeat(64)})),/CANDIDATE_MISMATCH/)
  const again=vault.reevaluate(digest,make())
  assert.equal(again.ok,true)
  assert.equal(again.recompute,'FULL_CPU_REPLAY')
  assert.ok(again.record)
  assert.ok(again.compare)
  assert.equal(again.record.candidate.artifact.sha,sealed.candidate.artifact.sha)
  again.record.dev.pairs[0].rows[0].candidate.quality=1
  assert.equal(vault.review(digest).compare.winner,'CANDIDATE')
  const drift=vault.reevaluate(digest,make(value=>{for(const run of value.runs)if(run.arm==='candidate')run.quality=95}))
  assert.equal(drift.ok,false)
  assert.equal(drift.match,false)
  assert.equal(drift.record,null)
  assert.equal(drift.compare,null)
  const baseline=vault.reevaluate(digest,make(value=>{value.baseline.runLock='b'.repeat(64)}))
  assert.equal(baseline.ok,false)
  assert.equal(baseline.record,null)
  assert.equal(baseline.compare,null)
  assert.deepEqual(vault.digests(),[digest])
})
