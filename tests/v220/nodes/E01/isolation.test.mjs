import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from './setup.mjs'

test('a lost start response and a surviving child cannot create a second tree after host restart',async t=>{
  const f=await fixture(t)
  f.broker.start=()=>{f.sends++;throw Error('reply lost')}
  assert.equal(f.first.spawnScoped('A').state,'START_REQUESTED')
  f.live.members.shift()
  const host=f.reopen()
  assert.equal(host.observeTree('A').state,'UNRESOLVED')
  assert.throws(()=>host.spawnScoped('A'),/ALREADY_BOUND/)
  assert.equal(f.sends,1)
})

import {renameSync,mkdirSync,writeFileSync,linkSync} from 'node:fs'
import {join} from 'node:path'
test('a signal is a request until every descendant is observed, stale authorization cannot resume',async t=>{
  const f=await fixture(t),a=f.first
  assert.equal(a.spawnScoped('A').state,'RUNNING')
  assert.deepEqual(f.sent.env,{})
  assert.equal(f.sent.network,'deny')
  assert.equal(a.pause('A').state,'PAUSE_REQUESTED')
  f.live.members[0].paused=true
  assert.equal(a.reconcile('A').state,'PAUSE_REQUESTED')
  f.live.members[1].paused=true
  assert.equal(f.reopen().reconcile('A').state,'PAUSED')
  f.grant.claim.generation++
  assert.throws(()=>a.resume('A'),/STALE_AUTHORITY/)
  f.grant.claim.generation--
  f.grant.authorized=false
  assert.throws(()=>a.resume('A'),/ISOLATED/)
  f.grant.authorized=true
  assert.equal(a.resume('A').state,'RESUME_REQUESTED')
  assert.equal(f.signals,2)
  for(const child of f.live.members)child.paused=false
  assert.equal(a.reconcile('A').state,'RUNNING')
})
test('expired claim, profile drift, unqualified platform, duplicate identity or disallowed resource fails closed',async t=>{
  const f=await fixture(t),run=()=>f.first.spawnScoped('A')
  f.grant.qualified=false;assert.throws(run,/ISOLATED/);f.grant.qualified=true
  f.grant.identity.host='Builder';assert.throws(run,/IDENTITY/);f.grant.identity.host='host'
  f.grant.profile.model='new';assert.throws(run,/PROFILE/);f.grant.profile.model='test'
  f.now+=7200000;assert.throws(run,/CLAIM/);f.now-=7200000
  f.grant.claim.resources=[];assert.throws(run,/WRITE_SET/)
  assert.equal(f.sends,0)
})
test('a second attempt, replaced workspace, linked protected file or PID reuse cannot take over',async t=>{
  const f=await fixture(t),a=f.first
  a.spawnScoped('A')
  f.grant.operationId='op2'
  assert.throws(()=>f.reopen().spawnScoped('B'),/ALREADY_BOUND/)
  f.grant.operationId='op'
  f.live.root.birth='different'
  assert.equal(a.reconcile('A').state,'UNRESOLVED')
  f.live.root.birth='one'
  renameSync(f.workspace,f.workspace+'-old')
  mkdirSync(join(f.workspace,'src'),{recursive:true})
  assert.throws(()=>a.pause('A'),/STALE_AUTHORITY/)
  const marker=join(f.workspace,'protected')
  writeFileSync(marker,'fixture')
  linkSync(marker,join(f.workspace,'src','A'))
  assert.throws(()=>a.spawnScoped('C'),/PATH_ALIAS/)
  assert.equal(f.sends,1)
})
test('cancel is durable, waits for the confined tree to exit and never becomes a pause',async t=>{
 const f=await fixture(t),a=f.first
 a.spawnScoped('A')
 f.broker.signal=()=>{f.signals++;f.live.members=[];f.live.root=null}
 assert.equal(a.cancel('A').state,'CANCEL_REQUESTED')
 assert.equal(f.signals,1)
 f.live.members=[];f.live.root=null;f.live.exit={code:1,logRef:'b'.repeat(64)}
 const done=f.reopen().reconcile('A')
 assert.equal(done.state,'CANCELLED');assert.notEqual(done.endedAt,null)
 assert.throws(()=>a.spawnScoped('B'),/ALREADY_BOUND/)
 assert.equal(f.sends,1)
})
test('a lost cancel signal is visible and can be retried without starting another tree',async t=>{
 const f=await fixture(t),a=f.first
 a.spawnScoped('A')
 f.broker.signal=()=>{f.signals++;throw Error('signal lost')}
 assert.throws(()=>a.cancel('A'),/signal lost/)
 f.broker.signal=()=>{f.signals++;f.live.members=[];f.live.root=null;f.live.exit={code:1,logRef:'c'.repeat(64)}}
 assert.equal(a.cancel('A').state,'CANCELLED')
 assert.equal(f.signals,2);assert.equal(f.sends,1)
})
test('termination requires a complete empty tree with exit evidence, operation binding survives release',async t=>{
  const f=await fixture(t),a=f.first
  a.spawnScoped('A')
  f.live.exit={code:1,logRef:'a'.repeat(64)}
  assert.equal(a.reconcile('A').state,'UNRESOLVED')
  f.live.members=[];f.live.root=null;f.live.complete=false
  assert.equal(a.reconcile('A').state,'UNRESOLVED')
  f.live.complete=true
  assert.equal(a.reconcile('A').state,'EXITED')
  assert.throws(()=>a.spawnScoped('B'),/ALREADY_BOUND/)
  assert.equal(f.sends,1)
})

test('cancel retry needs a fresh confined tree even with a durable pending request',async t=>{
 const f=await fixture(t),a=f.first
 a.spawnScoped('A')
 f.broker.signal=()=>{f.signals++;throw Error('signal lost')}
 assert.throws(()=>a.cancel('A'),/signal lost/)
 const host=f.reopen()
 f.broker.signal=()=>{f.signals++}
 for(const change of [{complete:false},{confined:false},{identity:'other'},{root:{...f.live.root,birth:'different'}}]){
  const saved=structuredClone(f.live)
  Object.assign(f.live,change)
  assert.throws(()=>host.cancel('A'),/NOT_CONFIRMED/)
  assert.equal(host.reconcile('A').state,'CANCEL_REQUESTED')
  assert.equal(f.signals,1)
  Object.assign(f.live,saved)
 }
 assert.equal(host.cancel('A').state,'CANCEL_REQUESTED')
 assert.equal(f.signals,2)
 assert.equal(f.sends,1)
})
