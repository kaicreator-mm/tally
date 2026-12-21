// The requirement revision chain: each draft is the next revision and says what it was derived from.
import test from 'node:test'
import assert from 'node:assert/strict'
import {EMPTY,EXPORT,FACTS,answered,baseline,doc,failure,load,ok} from './fixtures.mjs'

test('each draft is the next revision of the requirement it continues',async()=>{
  const {deriveCriteria}=await load()
  const r1=ok(deriveCriteria(failure(),baseline(),EMPTY))
  const r2=ok(deriveCriteria(failure(),answered(baseline(),r1,'export.file/snapshot'),EMPTY))
  // A later interruption of the same kind: the record moved on, and so did the fact.
  const moved={...answered(baseline(),r1,'export.file/snapshot'),revision:2,
    facts:FACTS.map(fact=>fact.name==='snapshotRows'?{...fact,value:1300}:fact)}
  const r3=ok(deriveCriteria(failure(),moved,EMPTY))
  assert.deepEqual([r1,r2,r3].map(draft=>[draft.revision,draft.parent,draft.baseline.revision,draft.status]),
    [[1,0,0,'clarification'],[2,1,1,'ready'],[3,2,2,'clarification']])
  // The decision r2 stands on does not reach r3, and the question is put again as it was.
  assert.deepEqual(r3.gaps.map(gap=>gap.code),['DECISION_STALE'])
  assert.equal(r3.criteria.some(criterion=>criterion.id==='export.file/snapshot'),false)
  assert.deepEqual(r1.questions[0].options.map(option=>option.reading),r3.questions[0].options.map(option=>option.reading))
  assert.notEqual(r1.baseline.digest,r3.baseline.digest)
})

test('the digest is of what the record says, not of its number',async()=>{
  const {deriveCriteria}=await load()
  const first=ok(deriveCriteria(failure(),baseline(),EMPTY)).baseline
  assert.match(first.digest,/^[a-f0-9]{64}$/)
  assert.deepEqual(ok(deriveCriteria(failure(),baseline({revision:7}),EMPTY)).baseline,{revision:7,digest:first.digest})
  assert.deepEqual(ok(deriveCriteria(failure(),baseline(),EMPTY)).baseline,first)
  const revise=(over)=>ok(deriveCriteria(failure(),baseline(over),EMPTY)).baseline.digest
  const digests=[first.digest,
    revise({behaviours:[{...EXPORT,forbidden:'另一种禁止结果'}]}),
    revise({facts:[...FACTS,{name:'windowWidth',value:375,citations:[doc('job')]}]}),
    revise({facts:[...FACTS].reverse()})]
  assert.equal(new Set(digests).size,digests.length)
})

test('what a decision was made on is what the draft offers to record',async()=>{
  const {deriveCriteria}=await load()
  const open=ok(deriveCriteria(failure(),baseline(),EMPTY))
  const [keep,rebuild]=open.questions[0].options
  assert.deepEqual(keep.decision.reading,'export.file/snapshot')
  assert.deepEqual(Object.keys(keep.decision.decidedOn.facts).sort(),['latestRows','snapshotRows'])
  assert.deepEqual(Object.keys(keep.decision.decidedOn.readings).sort(),['export.file/latest','export.file/snapshot'])
  assert.match(keep.decision.decidedOn.behaviour,/^[a-f0-9]{64}$/)
  // Both readings of the one question are decided on together, whichever is chosen.
  assert.deepEqual(keep.decision.decidedOn.readings,rebuild.decision.decidedOn.readings)
  assert.deepEqual(keep.decision.decidedOn.behaviour,rebuild.decision.decidedOn.behaviour)
})

test('review: a missing fact in a decision snapshot cannot carry an old answer forward',async()=>{
  const {deriveCriteria}=await load()
  const first=ok(deriveCriteria(failure(),baseline(),EMPTY))
  const held=structuredClone(answered(baseline(),first,'export.file/snapshot'))
  delete held.decisions[0].decidedOn.facts.snapshotRows
  const next=ok(deriveCriteria(failure(),held,EMPTY))
  assert.equal(next.status,'clarification')
  assert.ok(next.gaps.some(gap=>gap.code==='DECISION_STALE'))
})
test('review: opposite answers to one question cannot be settled by input order',async()=>{
  const {deriveCriteria}=await load()
  const first=ok(deriveCriteria(failure(),baseline(),EMPTY))
  const decisions=first.questions[0].options.map(o=>o.decision)
  for(const row of [decisions,[...decisions].reverse()]){
    const result=deriveCriteria(failure(),baseline({decisions:row}),EMPTY)
    assert.equal(result.ok,false)
  }
})
