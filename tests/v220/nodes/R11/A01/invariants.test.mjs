import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createSourceLock,createCheckpoint,parseCheckpoint,parseCompare,parseRunEvent,reduceRunEvent,
  sampleSourceLockInput,sampleCheckpoint,sampleCompare,sampleRunEvent,sampleArtifact,
} from '../../../../../packages/tally-contracts/src/r11/index.ts'

test('SourceLock rejects an ArtifactPin from another upstream project or version',()=>{
  for(const [key,value] of [['project','OTHER'],['version','v2']]) {
    const input=structuredClone(sampleSourceLockInput)
    input.artifacts[0][key]=value
    assert.throws(()=>createSourceLock(input),/artifacts/)
  }
})

test('Checkpoint preserves shard order as part of committed resume state',()=>{
  const input={...structuredClone(sampleCheckpoint),shards:[sampleArtifact('shard-b','a'),sampleArtifact('shard-a','b')],shardBytes:[2,1]}
  delete input.manifest
  const checkpoint=createCheckpoint(input)
  assert.deepEqual(checkpoint.shards.map(x=>x.id),['shard-b','shard-a'])
  assert.deepEqual(parseCheckpoint(checkpoint).value.shards.map(x=>x.id),['shard-b','shard-a'])
})

test('Compare preserves sample sequence and RunEvent rejects device substitution',()=>{
  const compare=structuredClone(sampleCompare)
  compare.directions[0].sampleIds.reverse()
  const parsed=parseCompare(compare)
  assert.equal(parsed.ok,true)
  assert.deepEqual(parsed.value.directions[0].sampleIds,['sample-2','sample-1'])
  const first=parseRunEvent(sampleRunEvent).value
  const substituted={...sampleRunEvent,deviceUuid:'GPU-ffffffff-ffff-ffff-ffff-ffffffffffff'}
  assert.throws(()=>reduceRunEvent(first,substituted),/CONFLICT/)
})
