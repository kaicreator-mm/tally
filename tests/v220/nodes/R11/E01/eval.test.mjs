import test from 'node:test'
import assert from 'node:assert/strict'
import {parseCompare} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import {
  freezeEvaluation,recomputeEvaluation,reviewEvaluation,reevaluateEvaluation,evaluationRecordDigest,
} from '../../../../../packages/tally-research-business/src/r11/index.ts'
import {design,make} from './fixtures.mjs'

const reseal=record=>({...record,recordDigest:evaluationRecordDigest(record)})
const direction=(record,name)=>record.dev.directions.find(d=>d.direction===name)
const detail=(record,name)=>record.dev.pairs.find(d=>d.direction===name)

test('freezes per-arm outputs, metrics and environment and emits FULL_CPU_REPLAY compare',()=>{
  const frozen=freezeEvaluation(make())
  assert.equal(frozen.winner,'CANDIDATE')
  assert.equal(frozen.incompleteReason,null)
  assert.equal(frozen.compare.recompute,'FULL_CPU_REPLAY')
  assert.match(frozen.compare.inputDigest,/^[a-f0-9]{64}$/)
  assert.equal(parseCompare(frozen.compare).ok,true)
  assert.deepEqual(frozen.sampleOrder,design.samples.map(s=>s.id))
  assert.equal(frozen.dev.failureDenominator,4)
  assert.equal(frozen.retention.failureDenominator,2)
  assert.equal(frozen.retention.verdict,'CANDIDATE')
  assert.equal(frozen.dev.directions.length,2)
  for(const item of frozen.dev.directions){
    assert.equal(item.verdict,'CANDIDATE')
    assert.deepEqual(item.sampleIds,design.samples.filter(s=>s.direction===item.direction).map(s=>s.id))
    assert.equal(item.baseline.totalSamples,2)
    assert.equal(item.candidate.totalSamples,2)
    assert.notEqual(item.baseline.outputDigest,item.candidate.outputDigest)
    assert.notEqual(item.baseline.metricDigest,item.candidate.metricDigest)
    assert.deepEqual(item.budget,{baselineSteps:8,candidateSteps:8,baselineTokens:32768,candidateTokens:32768})
  }
  assert.notEqual(frozen.arms.baseline.outputDigest,frozen.arms.candidate.outputDigest)
  assert.notEqual(frozen.arms.baseline.metricDigest,frozen.arms.candidate.metricDigest)
  assert.equal(frozen.arms.baseline.environment.digest,'1'.repeat(64))
  assert.equal(frozen.arms.candidate.environment.digest,'2'.repeat(64))
  assert.equal(frozen.arms.baseline.environment.id,'cpu-eval')
})

test('recompute requires input and read-only review never claims a full recompute',()=>{
  const frozen=freezeEvaluation(make())
  assert.throws(()=>recomputeEvaluation(frozen),/INPUT_REQUIRED/)
  assert.throws(()=>recomputeEvaluation(frozen,null),/INPUT_REQUIRED/)
  const review=reviewEvaluation(frozen)
  assert.equal(review.ok,true)
  assert.equal(review.recompute,'READ_ONLY')
  assert.equal(review.inputDigest,null)
  assert.equal(review.completeRecompute,false)
  assert.deepEqual(review.differences,[])
  assert.equal(parseCompare(review.compare).ok,true)
  assert.equal(review.compare.recompute,'READ_ONLY')
  assert.equal(review.compare.inputDigest,null)
  const full=recomputeEvaluation(frozen,make())
  assert.equal(full.ok,true)
  assert.equal(full.recompute,'FULL_CPU_REPLAY')
  assert.equal(full.completeRecompute,true)
  assert.match(full.inputDigest,/^[a-f0-9]{64}$/)
  assert.deepEqual(full.differences,[])
  assert.equal(parseCompare(full.compare).ok,true)
  const reordered=make(value=>{
    value.runs=[...value.runs].reverse()
    value.retention.runs=[...value.retention.runs].reverse()
  })
  assert.equal(recomputeEvaluation(frozen,reordered).ok,true)
})

test('tampering the non-winning arm fails recompute and resealed records fail review',()=>{
  const frozen=freezeEvaluation(make())
  assert.equal(frozen.winner,'CANDIDATE')
  const tampered=make(value=>{
    value.runs.find(run=>run.sample==='zh-my-1'&&run.arm==='baseline').output='တခြား'
  })
  const result=recomputeEvaluation(frozen,tampered)
  assert.equal(result.ok,false)
  assert.ok(result.differences.includes('arms'))
  assert.ok(result.differences.includes('dev'))
  const raw=structuredClone(frozen)
  raw.arms.baseline.outputDigest='f'.repeat(64)
  assert.equal(reviewEvaluation(raw).ok,false)
  assert.ok(reviewEvaluation(raw).differences.includes('recordDigest'))
  assert.equal(recomputeEvaluation(raw,make()).ok,false)
  const edited=structuredClone(frozen)
  edited.arms.baseline.outputDigest='f'.repeat(64)
  const resigned=reviewEvaluation(reseal(edited))
  assert.equal(resigned.ok,false)
  assert.ok(resigned.differences.includes('arms'))
  const rowEdit=structuredClone(frozen)
  rowEdit.dev.pairs.find(p=>p.direction==='zh-my').rows.find(r=>r.id==='zh-my-1').baseline.outputDigest='e'.repeat(64)
  const rowResult=reviewEvaluation(reseal(rowEdit))
  assert.equal(rowResult.ok,false)
  assert.ok(rowResult.differences.includes('dev'))
})

test('tampering the retention set fails both recompute and sealed review',()=>{
  const frozen=freezeEvaluation(make())
  const tampered=make(value=>{
    value.retention.runs.find(run=>run.sample==='ret-my-zh'&&run.arm==='candidate').quality=10
  })
  const result=recomputeEvaluation(frozen,tampered)
  assert.equal(result.ok,false)
  assert.ok(result.differences.includes('retention'))
  const edited=structuredClone(frozen)
  edited.retention.pairs.find(p=>p.direction==='zh-my').rows[0].candidate.quality=10
  const review=reviewEvaluation(reseal(edited))
  assert.equal(review.ok,false)
  assert.ok(review.differences.includes('retention'))
  const digestEdit=structuredClone(frozen)
  digestEdit.retention.digest='f'.repeat(64)
  assert.equal(reviewEvaluation(reseal(digestEdit)).ok,false)
})

test('tampering sample order fails recompute and sealed review',()=>{
  const frozen=freezeEvaluation(make())
  const reordered=make(value=>{value.design.samples.reverse()})
  const result=recomputeEvaluation(frozen,reordered)
  assert.equal(result.ok,false)
  assert.ok(result.differences.includes('sampleOrder'))
  assert.ok(result.differences.includes('protocolDigest'))
  const edited=structuredClone(frozen)
  edited.sampleOrder.reverse()
  const review=reviewEvaluation(reseal(edited))
  assert.equal(review.ok,false)
  assert.ok(review.differences.includes('sampleOrder'))
})

test('tampering the winner label fails even after the record is resealed',()=>{
  const frozen=freezeEvaluation(make())
  const edited=structuredClone(frozen)
  edited.winner='BASELINE'
  edited.compare.winner='BASELINE'
  edited.incompleteReason='FORCED'
  const resigned=reviewEvaluation(reseal(edited))
  assert.equal(resigned.ok,false)
  assert.ok(resigned.differences.includes('winner'))
  assert.ok(resigned.differences.includes('compare'))
  assert.equal(recomputeEvaluation(reseal(edited),make()).ok,false)
  const directionEdit=structuredClone(frozen)
  directionEdit.compare.directions[0].verdict='BASELINE'
  directionEdit.winner='INCOMPLETE'
  directionEdit.compare.winner='INCOMPLETE'
  directionEdit.incompleteReason='DIRECTION_DISAGREEMENT'
  directionEdit.compare.incompleteReason='DIRECTION_DISAGREEMENT'
  const directionReview=reviewEvaluation(reseal(directionEdit))
  assert.equal(directionReview.ok,false)
  assert.ok(directionReview.differences.includes('dev')||directionReview.differences.includes('compare'))
})

test('tampering the protocol fails recompute, sealed review and a pinned reference',()=>{
  const frozen=freezeEvaluation(make())
  const changed=make(value=>{
    value.design.protocol='tampered-v2'
    for(const run of [...value.runs,...value.retention.runs])run.protocol='tampered-v2'
  })
  const result=recomputeEvaluation(frozen,changed)
  assert.equal(result.ok,false)
  assert.ok(result.differences.includes('protocolDigest'))
  const edited=structuredClone(frozen)
  edited.protocolDigest='f'.repeat(64)
  edited.compare.protocolDigest='f'.repeat(64)
  const review=reviewEvaluation(reseal(edited))
  assert.equal(review.ok,false)
  assert.ok(review.differences.includes('protocolDigest'))
  const pinned=reviewEvaluation(frozen,{protocolDigest:'f'.repeat(64)})
  assert.equal(pinned.ok,false)
  assert.ok(pinned.differences.includes('protocolDigest'))
})

test('a missing arm yields INCOMPLETE without dropping the sample from the denominator',()=>{
  const frozen=freezeEvaluation(make(value=>{
    value.runs=value.runs.filter(run=>!(run.sample==='zh-my-2'&&run.arm==='candidate'))
  }))
  assert.equal(frozen.winner,'INCOMPLETE')
  assert.equal(frozen.compare.winner,'INCOMPLETE')
  assert.ok(frozen.incompleteReason)
  assert.equal(parseCompare(frozen.compare).ok,true)
  assert.equal(direction(frozen,'zh-my').verdict,'INCOMPLETE')
  assert.equal(direction(frozen,'my-zh').verdict,'CANDIDATE')
  assert.equal(direction(frozen,'zh-my').baseline.totalSamples,2)
  assert.equal(direction(frozen,'zh-my').candidate.totalSamples,2)
  assert.equal(direction(frozen,'zh-my').candidate.failedSamples,0)
  const zh=detail(frozen,'zh-my')
  assert.equal(zh.verdict,'INCOMPLETE')
  assert.equal(zh.reason,'MISSING_ARM')
  assert.deepEqual(zh.missing,[{sample:'zh-my-2',arm:'candidate'}])
  assert.equal(zh.rows.find(row=>row.id==='zh-my-2').candidate.status,'MISSING')
})

test('directional regression cannot be hidden by the other direction or a positive average',()=>{
  const frozen=freezeEvaluation(make(value=>{
    value.runs.find(run=>run.sample==='my-zh-1'&&run.arm==='candidate').quality=81
  }))
  assert.equal(direction(frozen,'zh-my').verdict,'CANDIDATE')
  assert.equal(direction(frozen,'my-zh').verdict,'BASELINE')
  const my=detail(frozen,'my-zh')
  assert.deepEqual(my.losses,['my-zh-1'])
  assert.equal(my.reason,'REGRESSION')
  assert.equal(my.eligible,false)
  assert.ok(my.meanDelta>0)
  assert.equal(frozen.winner,'INCOMPLETE')
  assert.notEqual(frozen.winner,'CANDIDATE')
  assert.equal(frozen.incompleteReason,'DIRECTION_DISAGREEMENT')
  assert.equal(parseCompare(frozen.compare).ok,true)
  const degraded=freezeEvaluation(make(value=>{
    for(const run of value.runs)if(run.arm==='candidate')run.quality=70
  }))
  assert.equal(degraded.winner,'BASELINE')
  assert.equal(degraded.incompleteReason,null)
  assert.ok(degraded.dev.directions.every(item=>item.verdict==='BASELINE'))
})

test('missing required terminology fails the candidate independently',()=>{
  const frozen=freezeEvaluation(make(value=>{
    value.runs.find(run=>run.sample==='zh-my-1'&&run.arm==='candidate').output='မြို့တော်'
  }))
  const zh=detail(frozen,'zh-my')
  assert.equal(zh.verdict,'BASELINE')
  assert.equal(zh.reason,'TERM_MISSING')
  assert.deepEqual(zh.termMissing,[{sample:'zh-my-1',terms:['ရန်ကုန်']}])
  assert.equal(direction(frozen,'zh-my').candidate.failedSamples,0)
  assert.equal(frozen.winner,'INCOMPLETE')
  assert.equal(parseCompare(frozen.compare).ok,true)
})

test('unequal budgets produce INCOMPLETE instead of a ranking',()=>{
  for(const mutate of [
    value=>{value.budget.candidateSteps=16},
    value=>{value.budget.baselineTokens=32767},
  ]){
    const frozen=freezeEvaluation(make(mutate))
    assert.equal(frozen.winner,'INCOMPLETE')
    assert.equal(frozen.incompleteReason,'BUDGET_MISMATCH')
    assert.ok(frozen.dev.directions.every(item=>item.verdict==='INCOMPLETE'))
    assert.ok(frozen.dev.pairs.every(item=>item.reason==='BUDGET_MISMATCH'))
    assert.equal(parseCompare(frozen.compare).ok,true)
    assert.deepEqual(frozen.budget,frozen.compare.directions[0].budget)
  }
  assert.throws(()=>freezeEvaluation(make(value=>{value.runs[0].budget=33})),/STUDY_INPUT/)
})

test('a tie is an explicit result and never a promotion',()=>{
  const frozen=freezeEvaluation(make(value=>{
    for(const run of value.runs)if(run.arm==='candidate'){
      run.quality=value.runs.find(other=>other.sample===run.sample&&other.arm==='baseline').quality
    }
  }))
  assert.equal(frozen.winner,'TIE')
  assert.equal(frozen.incompleteReason,null)
  assert.ok(frozen.dev.directions.every(item=>item.verdict==='TIE'))
  assert.equal(parseCompare(frozen.compare).ok,true)
  assert.equal(reviewEvaluation(frozen).ok,true)
  assert.equal(reviewEvaluation(frozen).compare.winner,'TIE')
})

test('failed samples stay in the denominator and report failure rate separately',()=>{
  const frozen=freezeEvaluation(make(value=>{
    const index=value.runs.findIndex(run=>run.sample==='zh-my-2'&&run.arm==='candidate')
    value.runs[index]={sample:'zh-my-2',arm:'candidate',protocol:design.protocol,budget:design.budget,failure:'timeout'}
  }))
  const zh=direction(frozen,'zh-my')
  assert.equal(zh.candidate.totalSamples,2)
  assert.equal(zh.candidate.failedSamples,1)
  assert.equal(zh.baseline.failedSamples,0)
  assert.equal(frozen.dev.failureDenominator,4)
  assert.equal(frozen.dev.failures.candidate,1)
  assert.equal(frozen.dev.failureRate.candidate,0.25)
  assert.equal(zh.verdict,'BASELINE')
  const row=frozen.dev.pairs.find(p=>p.direction==='zh-my').rows.find(r=>r.id==='zh-my-2')
  assert.equal(row.candidate.status,'FAILED')
  assert.equal(row.delta,null)
  assert.deepEqual(row.candidate.missingTerms,['ဆေးရုံ'])
  assert.equal(frozen.dev.pairs.find(p=>p.direction==='zh-my').reason,'FAILED_SAMPLE')
  assert.equal(parseCompare(frozen.compare).ok,true)
  const baselineFailure=freezeEvaluation(make(value=>{
    const index=value.runs.findIndex(run=>run.sample==='zh-my-1'&&run.arm==='baseline')
    value.runs[index]={sample:'zh-my-1',arm:'baseline',protocol:design.protocol,budget:design.budget,failure:'crash'}
  }))
  assert.equal(direction(baselineFailure,'zh-my').verdict,'INCOMPLETE')
  assert.equal(detail(baselineFailure,'zh-my').reason,'FAILURES')
  assert.equal(baselineFailure.dev.directions.find(d=>d.direction==='zh-my').baseline.failedSamples,1)
})

test('D2 re-evaluation must reference the same actual candidate',()=>{
  const frozen=freezeEvaluation(make())
  const same=reevaluateEvaluation(frozen,make())
  assert.equal(same.ok,true)
  assert.equal(same.match,true)
  assert.equal(same.recompute,'FULL_CPU_REPLAY')
  assert.deepEqual(same.differences,[])
  assert.equal(same.record.candidate.artifact.sha,frozen.candidate.artifact.sha)
  assert.equal(same.record.candidate.runLock,frozen.candidate.runLock)
  assert.equal(same.record.recordDigest,frozen.recordDigest)
  for(const mutate of [
    value=>{value.candidate.artifact.sha='e'.repeat(64)},
    value=>{value.candidate.runLock='f'.repeat(64)},
  ]){
    assert.throws(()=>reevaluateEvaluation(frozen,make(mutate)),/CANDIDATE_MISMATCH/)
    assert.equal(recomputeEvaluation(frozen,make(mutate)).ok,false)
  }
  const drift=structuredClone(frozen.candidate.artifact)
  drift.sha='e'.repeat(64)
  const pinned=reviewEvaluation(frozen,{candidate:{runLock:frozen.candidate.runLock,artifact:drift}})
  assert.equal(pinned.ok,false)
  assert.ok(pinned.differences.includes('candidate'))
  const good=reviewEvaluation(frozen,{protocolDigest:frozen.protocolDigest,candidate:frozen.candidate})
  assert.equal(good.ok,true)
  const rescored=reevaluateEvaluation(frozen,make(value=>{
    for(const run of value.runs)if(run.arm==='candidate')run.quality=95
  }))
  assert.equal(rescored.ok,true)
  assert.equal(rescored.match,false)
  assert.ok(rescored.differences.length>0)
  assert.equal(rescored.record.candidate.artifact.sha,frozen.candidate.artifact.sha)
  assert.equal(rescored.record.winner,'CANDIDATE')
})
