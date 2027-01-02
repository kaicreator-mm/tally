import test from 'node:test'
import assert from 'node:assert/strict'
import {parseCompare,sha256} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import {
  freezeEvaluation,recomputeEvaluation,reviewEvaluation,reevaluateEvaluation,evaluationRecordDigest,
} from '../../../../../packages/tally-research-business/src/r11/index.ts'
import {design,make} from './fixtures.mjs'

const reseal=record=>({...record,recordDigest:evaluationRecordDigest(record)})
const direction=(record,name)=>record.dev.directions.find(d=>d.direction===name)
const detail=(record,name)=>record.dev.pairs.find(d=>d.direction===name)

test('freezes per-arm outputs, metrics, environment and pins with FULL_CPU_REPLAY compare',()=>{
  const frozen=freezeEvaluation(make())
  assert.equal(frozen.winner,'CANDIDATE')
  assert.equal(frozen.incompleteReason,null)
  assert.equal(frozen.dev.status,'COMPLETE')
  assert.equal(frozen.retention.status,'COMPLETE')
  assert.equal(frozen.pins.dev.purpose,'DEV')
  assert.equal(frozen.pins.retention.purpose,'RETENTION')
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
  for(const item of frozen.dev.pairs){
    assert.equal(item.qualityDenominator,item.totalSamples)
    assert.deepEqual(item.scoredSamples,{baseline:item.totalSamples,candidate:item.totalSamples})
    assert.equal(item.scoredPairs,item.totalSamples)
  }
  assert.notEqual(frozen.arms.baseline.outputDigest,frozen.arms.candidate.outputDigest)
  assert.notEqual(frozen.arms.baseline.metricDigest,frozen.arms.candidate.metricDigest)
  assert.equal(frozen.arms.baseline.environment.digest,'1'.repeat(64))
  assert.equal(frozen.arms.candidate.environment.digest,'2'.repeat(64))
  assert.equal(frozen.arms.baseline.environment.id,'cpu-eval')
})

test('recompute requires input, read-only review never claims full recompute and returns deep copies',()=>{
  const frozen=freezeEvaluation(make())
  const digestBefore=evaluationRecordDigest(frozen)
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
  review.compare.directions[0].verdict='BASELINE'
  review.compare.directions[0].sampleIds.reverse()
  review.compare.winner='BASELINE'
  review.differences.push('injected')
  const again=reviewEvaluation(frozen)
  assert.equal(again.ok,true)
  assert.equal(again.compare.winner,'CANDIDATE')
  assert.equal(again.compare.directions[0].verdict,'CANDIDATE')
  assert.deepEqual(again.compare.directions[0].sampleIds,['zh-my-1','zh-my-2'])
  assert.deepEqual(again.differences,[])
  assert.equal(evaluationRecordDigest(frozen),digestBefore)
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

test('tampering the non-winning arm fails and failed outcomes carry no usable compare',()=>{
  const frozen=freezeEvaluation(make())
  assert.equal(frozen.winner,'CANDIDATE')
  const tampered=make(value=>{
    value.runs.find(run=>run.sample==='zh-my-1'&&run.arm==='baseline').output='တခြား'
  })
  const result=recomputeEvaluation(frozen,tampered)
  assert.equal(result.ok,false)
  assert.equal(result.compare,null)
  assert.ok(result.differences.includes('arms'))
  assert.ok(result.differences.includes('dev'))
  const raw=structuredClone(frozen)
  raw.arms.baseline.outputDigest='f'.repeat(64)
  const rawReview=reviewEvaluation(raw)
  assert.equal(rawReview.ok,false)
  assert.equal(rawReview.compare,null)
  assert.ok(rawReview.differences.includes('recordDigest'))
  const rawRecompute=recomputeEvaluation(raw,make())
  assert.equal(rawRecompute.ok,false)
  assert.equal(rawRecompute.compare,null)
  const edited=structuredClone(frozen)
  edited.arms.baseline.outputDigest='f'.repeat(64)
  const resigned=reviewEvaluation(reseal(edited))
  assert.equal(resigned.ok,false)
  assert.equal(resigned.compare,null)
  assert.ok(resigned.differences.includes('arms'))
  const rowEdit=structuredClone(frozen)
  rowEdit.dev.pairs.find(p=>p.direction==='zh-my').rows.find(r=>r.id==='zh-my-1').baseline.outputDigest='e'.repeat(64)
  const rowResult=reviewEvaluation(reseal(rowEdit))
  assert.equal(rowResult.ok,false)
  assert.equal(rowResult.compare,null)
  assert.ok(rowResult.differences.includes('dev'))
})

test('tampering the retention set fails both recompute and sealed review',()=>{
  const frozen=freezeEvaluation(make())
  const tampered=make(value=>{
    value.retention.runs.find(run=>run.sample==='ret-my-zh'&&run.arm==='candidate').quality=10
  })
  const result=recomputeEvaluation(frozen,tampered)
  assert.equal(result.ok,false)
  assert.equal(result.compare,null)
  assert.ok(result.differences.includes('retention'))
  const edited=structuredClone(frozen)
  edited.retention.pairs.find(p=>p.direction==='zh-my').rows[0].candidate.quality=10
  const review=reviewEvaluation(reseal(edited))
  assert.equal(review.ok,false)
  assert.equal(review.compare,null)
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
  assert.equal(result.compare,null)
  assert.ok(result.differences.includes('sampleOrder'))
  assert.ok(result.differences.includes('protocolDigest'))
  const edited=structuredClone(frozen)
  edited.sampleOrder.reverse()
  const review=reviewEvaluation(reseal(edited))
  assert.equal(review.ok,false)
  assert.equal(review.compare,null)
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
  assert.equal(resigned.compare,null)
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
  assert.equal(directionReview.compare,null)
  assert.ok(directionReview.differences.includes('dev')||directionReview.differences.includes('compare'))
})

test('tampering protocol, candidate artifact or inputDigest fails; differenceDigest binds them',()=>{
  const frozen=freezeEvaluation(make())
  const changed=make(value=>{
    value.design.protocol='tampered-v2'
    for(const run of [...value.runs,...value.retention.runs])run.protocol='tampered-v2'
  })
  const result=recomputeEvaluation(frozen,changed)
  assert.equal(result.ok,false)
  assert.equal(result.compare,null)
  assert.ok(result.differences.includes('protocolDigest'))
  const edited=structuredClone(frozen)
  edited.protocolDigest='f'.repeat(64)
  edited.compare.protocolDigest='f'.repeat(64)
  const review=reviewEvaluation(reseal(edited))
  assert.equal(review.ok,false)
  assert.equal(review.compare,null)
  assert.ok(review.differences.includes('protocolDigest'))
  const pinned=reviewEvaluation(frozen,{protocolDigest:'f'.repeat(64)})
  assert.equal(pinned.ok,false)
  assert.equal(pinned.compare,null)
  assert.ok(pinned.differences.includes('protocolDigest'))
  const candidateEdit=structuredClone(frozen)
  candidateEdit.candidate.artifact.sha='e'.repeat(64)
  const candidateReview=reviewEvaluation(reseal(candidateEdit))
  assert.equal(candidateReview.ok,false)
  assert.equal(candidateReview.compare,null)
  assert.ok(candidateReview.differences.includes('differenceDigest'))
  const inputEdit=structuredClone(frozen)
  inputEdit.inputDigest='f'.repeat(64)
  const inputReview=reviewEvaluation(reseal(inputEdit))
  assert.equal(inputReview.ok,false)
  assert.equal(inputReview.compare,null)
  assert.ok(inputReview.differences.includes('differenceDigest'))
  const candidateRecompute=recomputeEvaluation(frozen,make(value=>{value.candidate.artifact.sha='e'.repeat(64)}))
  assert.equal(candidateRecompute.ok,false)
  assert.equal(candidateRecompute.compare,null)
})

test('a missing arm yields INCOMPLETE without dropping the sample from the denominator',()=>{
  const frozen=freezeEvaluation(make(value=>{
    value.runs=value.runs.filter(run=>!(run.sample==='zh-my-2'&&run.arm==='candidate'))
  }))
  assert.equal(frozen.winner,'INCOMPLETE')
  assert.equal(frozen.dev.status,'INCOMPLETE')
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
  assert.equal(zh.qualityDenominator,2)
  assert.deepEqual(zh.scoredSamples,{baseline:2,candidate:1})
  assert.equal(zh.scoredPairs,1)
  assert.equal(zh.meanScoredDelta,8)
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
  assert.ok(my.meanScoredDelta>0)
  assert.equal(my.scoredPairs,2)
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

test('failed samples stay in the denominator with empty translation, real ms/mib and failure rate',()=>{
  const frozen=freezeEvaluation(make(value=>{
    const index=value.runs.findIndex(run=>run.sample==='zh-my-2'&&run.arm==='candidate')
    value.runs[index]={sample:'zh-my-2',arm:'candidate',protocol:design.protocol,budget:design.budget,
      failure:'timeout',ms:15,mib:22}
  }))
  const zh=direction(frozen,'zh-my')
  assert.equal(zh.candidate.totalSamples,2)
  assert.equal(zh.candidate.failedSamples,1)
  assert.equal(zh.baseline.failedSamples,0)
  assert.equal(frozen.dev.status,'INCOMPLETE')
  assert.equal(frozen.dev.failureDenominator,4)
  assert.equal(frozen.dev.failures.candidate,1)
  assert.equal(frozen.dev.failureRate.candidate,0.25)
  assert.equal(zh.verdict,'BASELINE')
  const row=frozen.dev.pairs.find(p=>p.direction==='zh-my').rows.find(r=>r.id==='zh-my-2')
  assert.equal(row.candidate.status,'FAILED')
  assert.equal(row.candidate.quality,null)
  assert.equal(row.candidate.ms,15)
  assert.equal(row.candidate.mib,22)
  assert.equal(row.candidate.outputDigest,sha256(''))
  assert.equal(row.delta,null)
  assert.deepEqual(row.candidate.missingTerms,['ဆေးရုံ'])
  const zhDetail=frozen.dev.pairs.find(p=>p.direction==='zh-my')
  assert.equal(zhDetail.reason,'FAILED_SAMPLE')
  assert.equal(zhDetail.qualityDenominator,2)
  assert.deepEqual(zhDetail.scoredSamples,{baseline:2,candidate:1})
  assert.equal(zhDetail.scoredPairs,1)
  assert.equal(zhDetail.meanScoredDelta,8)
  assert.equal(parseCompare(frozen.compare).ok,true)
  const baselineFailure=freezeEvaluation(make(value=>{
    const index=value.runs.findIndex(run=>run.sample==='zh-my-1'&&run.arm==='baseline')
    value.runs[index]={sample:'zh-my-1',arm:'baseline',protocol:design.protocol,budget:design.budget,
      failure:'crash',ms:9,mib:11,output:''}
  }))
  assert.equal(direction(baselineFailure,'zh-my').verdict,'INCOMPLETE')
  assert.equal(detail(baselineFailure,'zh-my').reason,'FAILURES')
  assert.equal(baselineFailure.dev.directions.find(d=>d.direction==='zh-my').baseline.failedSamples,1)
  const failedRow=baselineFailure.dev.pairs.find(p=>p.direction==='zh-my').rows.find(r=>r.id==='zh-my-1')
  assert.equal(failedRow.baseline.ms,9)
  assert.equal(failedRow.baseline.mib,11)
  assert.equal(failedRow.baseline.outputDigest,sha256(''))
  assert.throws(()=>freezeEvaluation(make(value=>{
    const index=value.runs.findIndex(run=>run.sample==='zh-my-2'&&run.arm==='candidate')
    value.runs[index]={sample:'zh-my-2',arm:'candidate',protocol:design.protocol,budget:design.budget,failure:'x',output:'非空'}
  })))
  assert.throws(()=>freezeEvaluation(make(value=>{
    const index=value.runs.findIndex(run=>run.sample==='zh-my-2'&&run.arm==='candidate')
    value.runs[index]={sample:'zh-my-2',arm:'candidate',protocol:design.protocol,budget:design.budget,failure:'x',unknownKey:1}
  })))
})

test('maxFailures STOPPED halts the evaluation instead of ranking',()=>{
  const frozen=freezeEvaluation(make(value=>{
    for(const sample of ['zh-my-2','my-zh-2']){
      const index=value.runs.findIndex(run=>run.sample===sample&&run.arm==='candidate')
      value.runs[index]={sample,arm:'candidate',protocol:design.protocol,budget:design.budget,
        failure:'timeout',ms:10,mib:12}
    }
  }))
  assert.equal(frozen.dev.status,'STOPPED')
  assert.equal(frozen.winner,'INCOMPLETE')
  assert.equal(frozen.incompleteReason,'STOPPED')
  assert.equal(frozen.compare.winner,'INCOMPLETE')
  assert.equal(frozen.compare.incompleteReason,'STOPPED')
  assert.ok(frozen.dev.directions.every(item=>item.verdict==='INCOMPLETE'))
  assert.ok(frozen.dev.pairs.every(item=>item.verdict==='BASELINE'&&item.reason==='FAILED_SAMPLE'))
  assert.equal(parseCompare(frozen.compare).ok,true)
  assert.equal(reviewEvaluation(frozen).ok,true)
})

test('retention regression blocks candidate promotion without altering DEV pair facts',()=>{
  const regressed=freezeEvaluation(make(value=>{
    for(const run of value.retention.runs)if(run.arm==='candidate')run.quality=79
  }))
  assert.equal(regressed.retention.verdict,'BASELINE')
  assert.ok(regressed.retention.pairs.every(item=>item.verdict==='BASELINE'))
  assert.equal(regressed.winner,'INCOMPLETE')
  assert.equal(regressed.incompleteReason,'RETENTION_REGRESSION')
  assert.notEqual(regressed.winner,'CANDIDATE')
  assert.ok(regressed.dev.pairs.every(item=>item.verdict==='CANDIDATE'))
  assert.ok(regressed.dev.directions.every(item=>item.verdict==='INCOMPLETE'))
  assert.equal(regressed.compare.winner,'INCOMPLETE')
  assert.equal(parseCompare(regressed.compare).ok,true)
  assert.equal(reviewEvaluation(regressed).ok,true)
  const partial=freezeEvaluation(make(value=>{
    value.retention.runs.find(run=>run.sample==='ret-my-zh'&&run.arm==='candidate').quality=79
  }))
  assert.equal(partial.retention.verdict,'INCOMPLETE')
  assert.equal(partial.winner,'INCOMPLETE')
  assert.equal(partial.incompleteReason,'RETENTION_INCOMPLETE')
  assert.notEqual(partial.winner,'CANDIDATE')
  assert.equal(parseCompare(partial.compare).ok,true)
})

test('D2 re-evaluation locks candidate, baseline, protocol, order, budget and environment',()=>{
  const frozen=freezeEvaluation(make())
  const same=reevaluateEvaluation(frozen,make())
  assert.equal(same.ok,true)
  assert.equal(same.match,true)
  assert.equal(same.recompute,'FULL_CPU_REPLAY')
  assert.deepEqual(same.differences,[])
  assert.ok(same.record)
  assert.ok(same.compare)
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
  assert.equal(pinned.compare,null)
  assert.ok(pinned.differences.includes('candidate'))
  const good=reviewEvaluation(frozen,{protocolDigest:frozen.protocolDigest,candidate:frozen.candidate})
  assert.equal(good.ok,true)
  for(const [label,mutate] of [
    ['score-drift',value=>{for(const run of value.runs)if(run.arm==='candidate')run.quality=95}],
    ['baseline',value=>{value.baseline.runLock='b'.repeat(64)}],
    ['protocol',value=>{value.design.protocol='r11-e01-v2';for(const run of [...value.runs,...value.retention.runs])run.protocol='r11-e01-v2'}],
    ['sample-order',value=>{value.design.samples.reverse()}],
    ['budget',value=>{value.budget.candidateSteps=16}],
    ['environment',value=>{value.environment.candidate.digest='4'.repeat(64)}],
    ['pins',value=>{value.pins.retention.sha='5'.repeat(64)}],
  ]){
    const result=reevaluateEvaluation(frozen,make(mutate))
    assert.equal(result.ok,false,label)
    assert.equal(result.match,false,label)
    assert.equal(result.record,null,label)
    assert.equal(result.compare,null,label)
    assert.ok(result.differences.length>0,label)
  }
})

test('SEALED_TEST and FIT pins are rejected and DEV/RETENTION pins are bound into the record',()=>{
  for(const mutate of [
    value=>{value.pins.dev.purpose='SEALED_TEST'},
    value=>{value.pins.dev.purpose='FIT'},
    value=>{value.pins.retention.purpose='SEALED_TEST'},
    value=>{value.pins.retention.role='SEALED_TEST'},
    value=>{value.pins.dev.purpose='RETENTION'},
    value=>{value.pins.retention.purpose='DEV'},
    value=>{value.candidate.artifact.purpose='SEALED_TEST'},
    value=>{value.candidate.artifact.role='FIT'},
    value=>{value.candidate.artifact.purpose='BOGUS'},
    value=>{value.pins.extra='x'},
    value=>{value.unknownTopLevel=true},
  ]) assert.throws(()=>freezeEvaluation(make(mutate)))
  const frozen=freezeEvaluation(make())
  const inputTamper=make(value=>{value.pins.retention.sha='5'.repeat(64)})
  const result=recomputeEvaluation(frozen,inputTamper)
  assert.equal(result.ok,false)
  assert.equal(result.compare,null)
  assert.ok(result.differences.includes('pins'))
  const recordTamper=structuredClone(frozen)
  recordTamper.pins.retention.sha='5'.repeat(64)
  const review=reviewEvaluation(reseal(recordTamper))
  assert.equal(review.ok,false)
  assert.equal(review.compare,null)
  assert.ok(review.differences.includes('differenceDigest'))
  const extra=structuredClone(frozen)
  extra.extraTopLevel=true
  const extraReview=reviewEvaluation(reseal(extra))
  assert.equal(extraReview.ok,false)
  assert.equal(extraReview.compare,null)
  assert.ok(extraReview.differences.includes('record'))
})

test('unknown record fields fail recompute and external record/difference pins narrow READ_ONLY review',()=>{
  const frozen=freezeEvaluation(make())
  const extra={...structuredClone(frozen),extraTopLevel:true}
  const extraResult=recomputeEvaluation(extra,make())
  assert.equal(extraResult.ok,false)
  assert.equal(extraResult.compare,null)
  assert.ok(extraResult.differences.includes('record'))
  const missing=structuredClone(frozen)
  delete missing.retention
  const missingResult=recomputeEvaluation(missing,make())
  assert.equal(missingResult.ok,false)
  assert.equal(missingResult.compare,null)
  assert.ok(missingResult.differences.includes('record'))
  const pinned=reviewEvaluation(frozen,{recordDigest:frozen.recordDigest,differenceDigest:frozen.differenceDigest,
    protocolDigest:frozen.protocolDigest,candidate:frozen.candidate})
  assert.equal(pinned.ok,true)
  assert.equal(pinned.compare.winner,'CANDIDATE')
  const badRecord=reviewEvaluation(frozen,{recordDigest:'0'.repeat(64)})
  assert.equal(badRecord.ok,false)
  assert.equal(badRecord.compare,null)
  assert.ok(badRecord.differences.includes('recordDigest'))
  const badDifference=reviewEvaluation(frozen,{differenceDigest:'0'.repeat(64)})
  assert.equal(badDifference.ok,false)
  assert.equal(badDifference.compare,null)
  assert.ok(badDifference.differences.includes('differenceDigest'))
  const edited=structuredClone(frozen)
  edited.candidate.artifact.sha='e'.repeat(64)
  const resigned={...edited,recordDigest:evaluationRecordDigest(edited)}
  assert.equal(reviewEvaluation(resigned).ok,false)
  const pinnedResigned=reviewEvaluation(resigned,{recordDigest:frozen.recordDigest})
  assert.equal(pinnedResigned.ok,false)
  assert.equal(pinnedResigned.compare,null)
  assert.ok(pinnedResigned.differences.includes('recordDigest'))
  assert.throws(()=>freezeEvaluation(make(value=>{value.candidate.artifact.purpose='BOGUS'})))
})

test('metricDigest covers missingTerms and rejects resealed term tampering',()=>{
  const frozen=freezeEvaluation(make())
  const gap=freezeEvaluation(make(value=>{
    value.runs.find(run=>run.sample==='zh-my-1'&&run.arm==='candidate').output='မြို့တော်'
  }))
  assert.notEqual(gap.arms.candidate.metricDigest,frozen.arms.candidate.metricDigest)
  const edited=structuredClone(frozen)
  const row=edited.dev.pairs.find(p=>p.direction==='zh-my').rows.find(r=>r.id==='zh-my-1')
  row.candidate.missingTerms=['ရန်ကုန်']
  const review=reviewEvaluation(reseal(edited))
  assert.equal(review.ok,false)
  assert.equal(review.compare,null)
  assert.ok(review.differences.includes('dev'))
})
