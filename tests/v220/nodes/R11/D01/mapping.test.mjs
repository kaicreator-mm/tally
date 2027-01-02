import test from 'node:test'
import assert from 'node:assert/strict'
import {createFixedTrainingRequest,FIXED_CPU_BACKEND} from '../../../../../packages/tally-model-business/src/r11/index.ts'
import {dev,fit,makeRun,recipe} from './fixture.mjs'

test('R11 RunSpec maps tokenizer, low-rank residual, FP32 and ordered sampling to the fixed worker',()=>{
  const run=makeRun()
  const mapped=createFixedTrainingRequest(run,recipe,fit,dev,[])
  assert.equal(FIXED_CPU_BACKEND.worker,'apps/tally-host/src/specialization/worker.py')
  assert.equal(FIXED_CPU_BACKEND.trainAction,'cpu-fit')
  assert.equal(FIXED_CPU_BACKEND.reloadAction,'score-dev')
  assert.equal(mapped.spec.base,'copy-prior-v1')
  assert.equal(mapped.spec.tokenizer,'unicode-char-v1')
  assert.equal(mapped.spec.device,'cpu')
  assert.equal(mapped.spec.steps,6)
  assert.equal(mapped.spec.rank,2)
  assert.equal(mapped.spec.seed,42)
  assert.equal(mapped.spec.recovery,false)
  assert.equal(mapped.inputs,run.sourceLock)
  assert.deepEqual(mapped.samplingOrder,['fit-1','fit-2'])
  assert.deepEqual(mapped.fit,fit)
  assert.equal(mapped.precision,'FP32')
  assert.equal(mapped.adapter,'low-rank-residual')
})

test('fixed CPU mapper rejects unsupported precision, base, tokenizer and recipe drift',()=>{
  assert.throws(()=>createFixedTrainingRequest(makeRun({precision:'BF16'}),recipe,fit,dev,[]),/precision/)
  assert.throws(()=>createFixedTrainingRequest(makeRun({base:{...makeRun().base,id:'other-base'}}),recipe,fit,dev,[]),/base/)
  assert.throws(()=>createFixedTrainingRequest(makeRun({tokenizer:{...makeRun().tokenizer,id:'other-tokenizer'}}),recipe,fit,dev,[]),/tokenizer/)
  assert.throws(()=>createFixedTrainingRequest(makeRun({adapter:{...makeRun().adapter,id:'other-adapter'}}),recipe,fit,dev,[]),/adapter/)
  assert.throws(()=>createFixedTrainingRequest(makeRun({effectiveBatch:{samples:2,tokens:64}}),recipe,fit,dev,[]),/effectiveBatch/)
  assert.throws(()=>createFixedTrainingRequest(makeRun(),{...recipe,rank:4},fit,dev,[]),/recipe/)
  assert.throws(()=>createFixedTrainingRequest(makeRun(),recipe,[fit[1],fit[0]],dev,[]),/sampling/)
  const reversed={...recipe,samplingOrder:['fit-2','fit-1']}
  assert.throws(()=>createFixedTrainingRequest(makeRun({}, {samplingOrder:reversed.samplingOrder}),reversed,fit,dev,[]),/sampling/)
})
