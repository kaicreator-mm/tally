import test from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createFixedTrainingRequest,FIXED_CPU_BACKEND,FIXED_CPU_CODE_DIGEST} from '../../../../../packages/tally-model-business/src/r11/index.ts'
import {dev,fit,makeRun,recipe} from './fixture.mjs'

const options={workDir:join(tmpdir(),'tally-r11-d01-mapping')}

test('R11 RunSpec maps tokenizer, low-rank residual, FP32 and ordered sampling into the entry.py request',()=>{
  const run=makeRun()
  const mapped=createFixedTrainingRequest(run,recipe,fit,dev,[],options)
  assert.equal(FIXED_CPU_BACKEND.worker,'apps/tally-host/src/specialization/worker.py')
  assert.equal(FIXED_CPU_BACKEND.trainAction,'cpu-fit')
  assert.equal(FIXED_CPU_BACKEND.reloadAction,'score-dev')
  assert.equal(FIXED_CPU_CODE_DIGEST,run.codeDigest)
  assert.equal(mapped.action,'train')
  assert.equal(mapped.workDir,options.workDir)
  assert.deepEqual(Object.keys(mapped).sort(),['action','adapter','fit','inputs','precision','recipe','run','samplingOrder','spec','workDir'])
  assert.equal(mapped.run.runLock,run.runLock)
  assert.equal(mapped.run.recipe.digest,run.recipe.digest)
  assert.deepEqual(mapped.recipe,recipe)
  assert.equal(mapped.spec.base,'copy-prior-v1')
  assert.equal(mapped.spec.tokenizer,'unicode-char-v1')
  assert.equal(mapped.spec.device,'cpu')
  assert.equal(mapped.spec.steps,6)
  assert.equal(mapped.spec.rank,2)
  assert.equal(mapped.spec.seed,42)
  assert.equal(mapped.spec.recovery,false)
  assert.deepEqual(mapped.spec.dev,dev)
  assert.deepEqual(mapped.spec.retention,[])
  assert.equal(mapped.inputs,run.sourceLock)
  assert.deepEqual(mapped.samplingOrder,['fit-1','fit-2'])
  assert.deepEqual(mapped.fit,fit)
  assert.equal(mapped.precision,'FP32')
  assert.equal(mapped.adapter,'low-rank-residual')
})

test('fixed CPU mapper rejects unsupported precision, base, tokenizer and recipe drift',()=>{
  assert.throws(()=>createFixedTrainingRequest(makeRun({precision:'BF16'}),recipe,fit,dev,[],options),/precision/)
  assert.throws(()=>createFixedTrainingRequest(makeRun({base:{...makeRun().base,id:'other-base'}}),recipe,fit,dev,[],options),/base/)
  assert.throws(()=>createFixedTrainingRequest(makeRun({tokenizer:{...makeRun().tokenizer,id:'other-tokenizer'}}),recipe,fit,dev,[],options),/tokenizer/)
  assert.throws(()=>createFixedTrainingRequest(makeRun({adapter:{...makeRun().adapter,id:'other-adapter'}}),recipe,fit,dev,[],options),/adapter/)
  assert.throws(()=>createFixedTrainingRequest(makeRun({effectiveBatch:{samples:2,tokens:64}}),recipe,fit,dev,[],options),/effectiveBatch/)
  assert.throws(()=>createFixedTrainingRequest(makeRun(),{...recipe,rank:4},fit,dev,[],options),/recipe/)
  assert.throws(()=>createFixedTrainingRequest(makeRun(),recipe,[fit[1],fit[0]],dev,[],options),/sampling/)
  const reversed={...recipe,samplingOrder:['fit-2','fit-1']}
  assert.throws(()=>createFixedTrainingRequest(makeRun({}, {samplingOrder:reversed.samplingOrder}),reversed,fit,dev,[],options),/sampling/)
})

test('fixed CPU mapper validates parseRunSpec, runLock, codeDigest and request options',()=>{
  const run=makeRun()
  assert.throws(()=>createFixedTrainingRequest({...run,runLock:'0'.repeat(64)},recipe,fit,dev,[],options),/runLock|RunSpec/)
  assert.throws(()=>createFixedTrainingRequest(makeRun({codeDigest:'0'.repeat(64)}),recipe,fit,dev,[],options),/codeDigest/)
  assert.throws(()=>createFixedTrainingRequest({...run,extra:true},recipe,fit,dev,[],options),/RunSpec/)
  assert.throws(()=>createFixedTrainingRequest({...run,schemaVersion:2},recipe,fit,dev,[],options),/RunSpec/)
  assert.throws(()=>createFixedTrainingRequest(null,recipe,fit,dev,[],options),/RunSpec/)
  assert.throws(()=>createFixedTrainingRequest(run,recipe,fit,dev,[]),/workDir|options/)
  assert.throws(()=>createFixedTrainingRequest(run,recipe,fit,dev,[],{workDir:''}),/workDir/)
  assert.throws(()=>createFixedTrainingRequest(run,recipe,fit,dev,[],{...options,pause:true,resume:true}),/pause|resume/)
})
