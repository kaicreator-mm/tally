import assert from 'node:assert/strict'
import {test} from 'node:test'
import {fixture} from './fixture.mjs'

test('a cyclic draft, a stale approval or an unapproved graph cannot reach GitHub',async t=>{
  const f=await fixture(t)
  const cyclic=structuredClone(f.graph)
  cyclic.nodes[0].dependsOn.push(cyclic.nodes[1].key)
  assert.throws(()=>f.draft(cyclic),/INVALID_GRAPH/)
  const plan=f.draft()
  assert.throws(()=>f.host.freezeGraph(plan.digest),/APPROVAL/)
  f.review(plan)
  f.facts.head='b'.repeat(40)
  assert.throws(()=>f.host.freezeGraph(plan.digest),/STALE/)
  assert.equal(f.posts.length,0)
})
test('independent review and owner are separate, a later design revision revokes publication',async t=>{
  const f=await fixture(t),p=f.draft()
  assert.throws(()=>f.host.review(p.digest,'yes'),/INDEPENDENT/)
  f.review(p)
  f.facts.actor='someone'
  assert.throws(()=>f.host.freezeGraph(p.digest),/APPROVAL/)
  f.facts.actor='fixture-owner'
  f.host.freezeGraph(p.digest)
  const d=f.host.docs.read('L2')
  f.host.docs.decide('L2',5,'revise','new evidence',{...d.doc,revision:2})
  assert.equal(f.host.docs.read('L2',5).stage,'frozen')
  assert.equal(f.host.docs.read('L2').owner,null)
  await assert.rejects(f.host.publishTask(p.digest,'$version'),/DESIGN_REQUIRED/)
  assert.equal(f.posts.length,0)
})
test('lost responses: one version, two tasks, one edge, stable ID and durable two-ended proof',async t=>{
  const f=await fixture(t),d=f.freeze()
  f.mode.lost=true
  await assert.rejects(f.host.publishTask(d,'A02'),/VERSION_FIRST/)
  await f.nodes(d)
  const reopened=f.bind(f.other)
  assert.deepEqual((await reopened.readDiff(d)).missing,['["A01","A02"]'])
  await assert.rejects(reopened.addDependency(d,'A02','A01'),/INVALID_EDGE/)
  const result=await reopened.addDependency(d,'A01','A02')
  assert.equal(result.complete,true)
  assert.equal(f.posts[3].input.blocked,3)
  assert.equal(f.posts[3].input.blockerId,501)
  await reopened.publishTask(d,'A01')
  await f.host.addDependency(d,'A01','A02')
  assert.equal(f.posts.length,4)
  assert.equal(new Set(f.posts.map(x=>x.key)).size,4)
  assert.equal(f.host.read().digest,d)
})
test('an effect lost before submission remains unresolved after restart, including across another command',async t=>{
  const f=await fixture(t),d=f.freeze()
  f.mode.before=true
  assert.equal((await f.host.publishTask(d,'$version')).complete,false)
  const h=f.bind(f.other)
  assert.ok((await h.publishTask(d,'$version')).pending)
  await assert.rejects(h.publishTask(d,'A01'),/UNKNOWN_EFFECT/)
  assert.equal(f.posts.length,1)
})
test('one end, an incomplete page and duplicate or foreign data never become a completed graph',async t=>{
  const f=await fixture(t),d=f.freeze()
  await f.nodes(d)
  f.mode.half=true
  const part=await f.host.addDependency(d,'A01','A02')
  assert.equal(part.complete,false)
  assert.ok(part.gaps.some(x=>x.startsWith('single/')))
  f.mode.half=false
  assert.equal((await f.host.addDependency(d,'A01','A02')).complete,true)
  assert.equal(f.posts.length,4)
  for(const k of ['broken','unreadable']){
    f.mode[k]=true
    assert.equal((await f.host.readDiff(d)).complete,false)
    f.mode[k]=false
  }
  f.edges.push([2,3])
  assert.equal((await f.host.readDiff(d)).complete,false)
  f.edges.pop()
  f.issues[1].id=990
  assert.equal((await f.host.readDiff(d)).complete,false)
})
test('reverse drift blocks the write, a newer frozen source never replaces the old receipt',async t=>{
  const f=await fixture(t),d=f.freeze()
  await f.nodes(d)
  f.edges.push([3,2])
  const diff=await f.host.readDiff(d)
  assert.deepEqual(diff.reverse,['["A02","A01"]'])
  await assert.rejects(f.host.addDependency(d,'A01','A02'),/NATIVE_DRIFT/)
  assert.equal(f.posts.length,3)
  assert.throws(()=>f.draft(),/USE_PATCH/)
  const revised=f.host.adjust(d,{op:'reviseGoal',key:f.graph.nodes[0].key,goal:'changed'},{exit:'A02'})
  assert.equal(revised.approval,null)
  assert.deepEqual(revised.impact.rerun,['A01','A02'])
  assert.equal(revised.impact.review[0].status,'NEEDS_REVIEW')
  assert.equal(f.host.read(4).digest,d)
  f.review(revised);f.host.freezeGraph(revised.digest)
  await assert.rejects(f.host.publishTask(revised.digest,'A01'),/MUTATION_REVIEW/)
  await assert.rejects(f.host.publishTask(d,'A01'),/STALE/)
})
test('refuse revoked or changed authority across reads, reject untrusted packet and scope',async t=>{
  const f=await fixture(t)
  const wrong=structuredClone(f.graph)
  wrong.versionId='other'
  for(const n of wrong.nodes){n.key.versionId='other';for(const k of n.dependsOn)k.versionId='other'}
  assert.throws(()=>f.draft(wrong),/SCOPE/)
  f.source.proposals.push({packet:{baseline:'other'}})
  assert.throws(()=>f.draft(),/PROPOSAL/)
  f.source.proposals=[]
  const d=f.freeze()
  f.facts.qualified=false
  await assert.rejects(f.host.publishTask(d,'$version'),/NOT_APPROVED/)
  f.facts.qualified=true
  const list=f.port.list
  f.port.list=(...args)=>{f.facts.rights=['read'];return list(...args)}
  await assert.rejects(f.host.publishTask(d,'$version'),/FORBIDDEN/)
  assert.equal(f.posts.length,0)
})
test('two live controllers racing for a version cannot both send',async t=>{
  const f=await fixture(t),d=f.freeze(),other=f.bind(f.other)
  const results=await Promise.allSettled([f.host.publishTask(d,'$version'),other.publishTask(d,'$version')])
  assert.equal(f.posts.length,1)
  assert.ok(results.some(r=>r.status==='fulfilled'))
  assert.equal((await other.readDiff(d)).mappings.length,1)
})
test('removing a published task does not silently accept a live stale mapping',async t=>{
  const f=await fixture(t),d=f.freeze()
  await f.nodes(d)
  const p=f.host.adjust(d,{op:'remove',key:f.graph.nodes[0].key},{exit:'A02'})
  f.review(p);f.host.freezeGraph(p.digest)
  const diff=await f.host.readDiff(p.digest)
  assert.equal(diff.complete,false)
  assert.ok(diff.gaps.includes('RETIRED/A01'))
})
test('lost version mapping cannot be recreated under the same operation after a missing page',async t=>{
  const f=await fixture(t),d=f.freeze()
  await f.nodes(d)
  f.issues.splice(0,1)
  const result=await f.host.publishTask(d,'$version')
  assert.equal(result.complete,false)
  assert.equal(f.posts.length,3)
})
import {toRequest} from '../../../../apps/tally-host/src/adapters/task-publication/index.ts'
test('the REST target is the dependent issue number and the body holds the immutable predecessor ID',()=>{
  const r={repo:'team/isolated',repoId:12}
  const edge={...r,kind:'edge',blocked:29,blocker:17,blockerId:812}
  assert.deepEqual(toRequest(r,edge),{method:'POST',path:'/repos/team/isolated/issues/29/dependencies/blocked_by',body:{issue_id:812}})
  assert.throws(()=>toRequest(r,{...edge,repoId:99}),/REPO/)
  assert.throws(()=>toRequest(r,{...edge,blocked:17}),/EDGE/)
})
