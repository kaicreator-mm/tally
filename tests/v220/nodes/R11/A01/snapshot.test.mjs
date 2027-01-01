import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {canonical} from '../../../../../packages/tally-contracts/src/extensions.ts'
import {
  sha256,createSourceLock,createRunSpec,parseRunSpec,parseCheckpoint,sampleSourceLockInput,sampleRunSpecInput,sampleCheckpoint,
} from '../../../../../packages/tally-contracts/src/r11/index.ts'

test('digest implementation matches Node SHA-256 over canonical JSON',()=>{
  for(const value of ['abc',null,true,42,{z:[1,'缅',false],a:{b:null}}])
    assert.equal(sha256(value),createHash('sha256').update(canonical(value)).digest('hex'))
})

test('canonical SourceLock and RunLock snapshots are frozen',()=>{
  const source=createSourceLock(sampleSourceLockInput)
  assert.equal(source.lock,'22d0d242ff045efd81b651822042757e5f0e81a878769b4fcfeadde10ae377e1')
  const run=createRunSpec({...sampleRunSpecInput,sourceLock:source.lock})
  assert.equal(run.runLock,'157c8441d41d7227d43333d3d4dafcbebd63c4034e1a3aa4598de7ecee936d02')
  assert.equal(parseRunSpec(run).ok,true)
})

test('checkpoint manifest detects a syntactically valid shard substitution',()=>{
  assert.equal(parseCheckpoint(sampleCheckpoint).ok,true)
  const changed=structuredClone(sampleCheckpoint)
  changed.shards[0].sha='f'.repeat(64)
  const result=parseCheckpoint(changed)
  assert.equal(result.ok,false)
  if(!result.ok)assert.equal(result.error.path,'manifest')
})
