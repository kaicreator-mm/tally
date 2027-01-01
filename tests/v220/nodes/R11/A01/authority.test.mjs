import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {
  createSourceLock,createRunSpec,runEffect,parseRunEvent,reduceRunEvent,parseCompare,parseCheckpoint,
  parseRunSpecJSON,parseRunEventJSON,parseCheckpointJSON,parseResultJSON,parseCompareJSON,
  sampleSourceLockInput,sampleRunSpecInput,sampleRunEvent,sampleCheckpoint,sampleResult,sampleCompare,sampleArtifact,
} from '../../../../../packages/tally-contracts/src/r11/index.ts'

test('every declared SourceLock role and purpose has at least one admitted ArtifactPin',()=>{
  const input=structuredClone(sampleSourceLockInput)
  input.artifacts=input.artifacts.filter(x=>x.purpose!=='RETENTION')
  assert.throws(()=>createSourceLock(input),/artifacts/)
  input.purposes=input.purposes.filter(x=>x!=='RETENTION')
  input.roles=input.roles.filter(x=>x!=='RETENTION')
  assert.equal(createSourceLock(input).purposes.includes('RETENTION'),false)
})

test('RunEvent effect is derived from TaskKey graphRevision and attempt',()=>{
  assert.equal(sampleRunEvent.effect,runEffect(sampleRunEvent.attempt))
  const wrong=structuredClone(sampleRunEvent)
  wrong.attempt.attempt++
  assert.equal(parseRunEvent(wrong).ok,false)
  wrong.attempt.attempt=0
  assert.equal(parseRunEvent(wrong).ok,false)
})

test('terminal RunEvent cannot accept a later progress write',()=>{
  const completed={...sampleRunEvent,type:'COMPLETED',actualSteps:8}
  const first=parseRunEvent(completed).value
  assert.throws(()=>reduceRunEvent(first,{...completed,seq:2,type:'PROGRESS'}),/CONFLICT/)
  const lost=parseRunEvent({...sampleRunEvent,type:'LOST'}).value
  assert.throws(()=>reduceRunEvent(lost,{...sampleRunEvent,seq:2,type:'PROGRESS',actualSteps:1}),/CONFLICT/)
  assert.equal(reduceRunEvent(lost,{...sampleRunEvent,seq:2,type:'RESUMED'}).kind,'ACCEPTED')
})

test('Compare binds two distinct arm RunLocks and complete token budgets',()=>{
  assert.equal(parseCompare(sampleCompare).ok,true)
  assert.notEqual(sampleCompare.baselineRunLock,sampleCompare.candidateRunLock)
  assert.equal(parseCompare({...sampleCompare,baselineRunLock:sampleCompare.candidateRunLock}).ok,false)
  const tokens=structuredClone(sampleCompare)
  tokens.directions[0].budget.candidateTokens++
  tokens.directions[0].verdict='CANDIDATE'
  assert.equal(parseCompare(tokens).ok,false)
})

test('all R11 JSON entry points reject duplicate keys',()=>{
  const duplicate='{"schemaVersion":1,"schemaVersion":1}'
  for(const parse of [parseRunSpecJSON,parseRunEventJSON,parseCheckpointJSON,parseResultJSON,parseCompareJSON])
    assert.equal(parse(duplicate).ok,false)
})

test('local conflicts take precedence over sequence-gap readback and LOST terminal evidence',()=>{
  const completed=parseRunEvent({...sampleRunEvent,type:'COMPLETED',actualSteps:8}).value
  assert.throws(()=>reduceRunEvent(completed,{...sampleRunEvent,seq:6,type:'PROGRESS',actualSteps:9}),/CONFLICT/)
  assert.throws(()=>reduceRunEvent(completed,{...sampleRunEvent,seq:6,type:'COMPLETED',actualSteps:2}),/CONFLICT/)
  const lost=parseRunEvent({...sampleRunEvent,type:'LOST',actualSteps:4}).value
  const cancelled={...sampleRunEvent,seq:2,type:'CANCELLED',actualSteps:4}
  assert.equal(parseRunEvent(cancelled).ok,true)
  assert.throws(()=>reduceRunEvent(lost,cancelled),/CONFLICT/)
  const withEvidence={...cancelled,refs:[sampleArtifact('cancel-receipt','a')]}
  assert.equal(reduceRunEvent(lost,withEvidence).kind,'ACCEPTED')
})

test('Checkpoint binds positive byte sizes to each ordered shard',()=>{
  for(const mutate of [x=>{delete x.shardBytes},x=>{x.shardBytes=[0]},x=>{x.shardBytes=[1,2]}]) {
    const input=structuredClone(sampleCheckpoint);mutate(input)
    assert.equal(parseCheckpoint(input).ok,false)
  }
})

test('an incomplete Compare must name why no ranking is allowed',()=>{
  const input=structuredClone(sampleCompare)
  input.directions[0].budget.candidateTokens++
  input.directions[0].verdict='INCOMPLETE'
  input.winner='INCOMPLETE'
  delete input.incompleteReason
  assert.equal(parseCompare(input).ok,false)
  input.incompleteReason='UNEQUAL_TOKEN_BUDGET'
  assert.equal(parseCompare(input).ok,true)
})

test('R10 legacy plan digest can seed an R11 RunSpec without rewriting the old plan',()=>{
  const legacy=JSON.parse(readFileSync(new URL('../../R10/legacy-plan.json',import.meta.url)))
  const run=createRunSpec({...sampleRunSpecInput,planDigest:legacy.planDigest})
  assert.equal(run.planDigest,'0740655dc61f222b3b6059188c67071914b8483ce82410cfec8f84812697fee9')
  assert.equal(parseRunSpecJSON(JSON.stringify(run)).ok,true)
})
