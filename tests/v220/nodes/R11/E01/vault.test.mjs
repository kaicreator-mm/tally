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
  assert.throws(()=>vault.recompute(digest),/INPUT_REQUIRED/)
  const full=vault.recompute(digest,make())
  assert.equal(full.ok,true)
  assert.equal(full.recompute,'FULL_CPU_REPLAY')
  assert.equal(full.completeRecompute,true)
  assert.equal(parseCompare(full.compare).ok,true)
  assert.throws(()=>vault.review('0'.repeat(64)),/UNKNOWN_RECORD/)
  assert.throws(()=>vault.recompute('0'.repeat(64),make()),/UNKNOWN_RECORD/)
})

test('vault recompute detects tamper and D2 re-evaluation keeps the actual candidate',()=>{
  const vault=createEvaluationVault()
  const sealed=vault.seal(make())
  const digest=sealed.recordDigest
  const tampered=vault.recompute(digest,make(value=>{value.runs[0].output='changed'}))
  assert.equal(tampered.ok,false)
  assert.ok(tampered.differences.length>0)
  assert.throws(()=>vault.reevaluate(digest,make(value=>{value.candidate.artifact.sha='e'.repeat(64)})),/CANDIDATE_MISMATCH/)
  const again=vault.reevaluate(digest,make())
  assert.equal(again.ok,true)
  assert.equal(again.recompute,'FULL_CPU_REPLAY')
  assert.equal(again.record.candidate.artifact.sha,sealed.candidate.artifact.sha)
  assert.deepEqual(vault.digests(),[digest])
})
