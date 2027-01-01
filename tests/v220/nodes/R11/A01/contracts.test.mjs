import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createSourceLock,parseSourceLock,parseSourceLockJSON,createRunSpec,parseRunSpec,
  parseRunEvent,reduceRunEvent,parseCheckpoint,parseResult,parseCompare,
  sampleSourceLockInput,sampleRunSpecInput,sampleRunEvent,sampleCheckpoint,sampleResult,sampleCompare,
} from '../../../../../packages/tally-contracts/src/r11/index.ts'

const clone=value=>structuredClone(value)
const reorder=value=>Object.fromEntries(Object.entries(value).reverse())

test('equivalent JSON object and set ordering produces the same SourceLock',async()=>{
  const a=await createSourceLock(sampleSourceLockInput)
  const reordered={
    ...reorder(sampleSourceLockInput),
    artifacts:[...sampleSourceLockInput.artifacts].reverse().map(reorder),
    purposes:[...sampleSourceLockInput.purposes].reverse(),
    roles:[...sampleSourceLockInput.roles].reverse(),
    directions:[...sampleSourceLockInput.directions].reverse(),
    denominators:reorder(sampleSourceLockInput.denominators),
  }
  const b=await createSourceLock(reordered)
  assert.equal(a.lock,b.lock)
  assert.deepEqual(a,b)
  assert.equal(parseSourceLock(a).ok,true)
})

test('version, purpose and data family mutations change SourceLock',async()=>{
  const base=await createSourceLock(sampleSourceLockInput)
  for(const mutate of [
    x=>{x.version+='-next';for(const pin of x.artifacts)pin.version=x.version},
    x=>{x.purposes=['FIT','DEV'];x.roles=['FIT','DEV'];x.artifacts=x.artifacts.filter(a=>a.purpose!=='RETENTION')},
    x=>{x.familyDigest='f'.repeat(64)},
    x=>{x.artifacts[0].sha='e'.repeat(64)},
  ]) {
    const input=clone(sampleSourceLockInput);mutate(input)
    const changed=await createSourceLock(input)
    assert.notEqual(changed.lock,base.lock)
  }
})

test('RunLock binds version, tokenizer, base, recipe, seed and budget',async()=>{
  const source=await createSourceLock(sampleSourceLockInput)
  const input={...sampleRunSpecInput,sourceLock:source.lock}
  const base=await createRunSpec(input)
  for(const mutate of [
    x=>{x.key.versionId+='-next'},
    x=>{x.tokenizer.sha='f'.repeat(64)},
    x=>{x.base.sha='e'.repeat(64)},
    x=>{x.recipe={...x.recipe,digest:'d'.repeat(64)}},
    x=>{x.seed++},
    x=>{x.stepBudget++},
  ]) {
    const next=clone(input);mutate(next)
    const changed=await createRunSpec(next)
    assert.notEqual(changed.runLock,base.runLock)
  }
})

test('strict JSON rejects duplicate keys, non-finite values, missing roles and unknown schemas',async()=>{
  assert.equal((await parseSourceLockJSON('{"schemaVersion":1,"schemaVersion":2}')).ok,false)
  for(const mutate of [
    x=>{x.seed=Number.NaN},
    x=>{x.seed=Number.POSITIVE_INFINITY},
    x=>{x.schemaVersion=2},
    x=>{x.roles=[]},
    x=>{x.artifacts[0].role=''},
    x=>{x.unknown=true},
  ]) {
    if(mutate.toString().includes('seed')) {
      const input={...clone(sampleRunSpecInput),sourceLock:'a'.repeat(64)};mutate(input)
      assert.equal(parseRunSpec(input).ok,false)
    } else {
      const input=clone(sampleSourceLockInput);mutate(input)
      assert.equal(parseSourceLock(input).ok,false)
    }
  }
})

test('a previously locked v1 SourceLock remains readable without rewriting it',async()=>{
  const locked=await createSourceLock(sampleSourceLockInput)
  const before=JSON.stringify(locked)
  const read=parseSourceLock(locked)
  assert.equal(read.ok,true)
  assert.equal(JSON.stringify(read.value),before)
  assert.equal(parseSourceLock({...locked,lock:'0'.repeat(64)}).ok,false)
})

test('RunEvent replay is idempotent while conflicts and gaps fail closed',()=>{
  const first=parseRunEvent(sampleRunEvent)
  assert.equal(first.ok,true)
  assert.deepEqual(reduceRunEvent(first.value,clone(sampleRunEvent)),{kind:'IDEMPOTENT',event:first.value})
  assert.throws(()=>reduceRunEvent(first.value,{...sampleRunEvent,actualSteps:2}),/CONFLICT/)
  assert.deepEqual(reduceRunEvent(first.value,{...sampleRunEvent,seq:3,type:'PROGRESS',actualSteps:1}),{kind:'READ_REQUIRED',fromSeq:2})
  const next={...sampleRunEvent,seq:2,type:'PROGRESS',actualSteps:1}
  assert.equal(reduceRunEvent(first.value,next).kind,'ACCEPTED')
})

test('Checkpoint requires complete optimizer, RNG, runLock and intact shards',()=>{
  assert.equal(parseCheckpoint(sampleCheckpoint).ok,true)
  for(const mutate of [
    x=>{delete x.optimizer},
    x=>{x.runLock='not-a-digest'},
    x=>{x.shards=[]},
    x=>{x.shards[0].sha='broken'},
    x=>{x.scaler=undefined},
  ]) {
    const input=clone(sampleCheckpoint);mutate(input)
    assert.equal(parseCheckpoint(input).ok,false)
  }
})

test('Result separates DEV and RETENTION and preserves failure denominators',()=>{
  const result=parseResult(sampleResult)
  assert.equal(result.ok,true)
  assert.notEqual(result.value.dev.digest,result.value.retention.digest)
  assert.equal(result.value.failureDenominator,4)
  assert.equal(parseResult({...sampleResult,failureDenominator:0}).ok,false)
  assert.equal(parseResult({...sampleResult,dev:sampleResult.retention}).ok,false)
})

test('compare DTO refuses false winners, unequal-budget ranking and incomplete replay claims',()=>{
  assert.equal(parseCompare(sampleCompare).ok,true)
  assert.equal(parseCompare({...sampleCompare,winner:'CANDIDATE'}).ok,false)
  const unequal=clone(sampleCompare)
  unequal.directions[0].budget.candidateSteps++
  unequal.directions[0].verdict='CANDIDATE'
  assert.equal(parseCompare(unequal).ok,false)
  assert.equal(parseCompare({...sampleCompare,recompute:'FULL_CPU_REPLAY',inputDigest:null}).ok,false)
  assert.equal(parseCompare({...sampleCompare,directions:[]}).ok,false)
})
