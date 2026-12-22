// Isolated synthetic issue list only. No network, no external send.
// Check for a path to reconcile an independently approved title revision on the same issue ID.
// Requires product interpretation if approved revisions are intentionally forbidden.
import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from './fixture.mjs'
test('approved title correction already reflected on same native issue can reconcile without a second POST',async t=>{
 const f=await fixture(t),d=f.freeze()
 await f.nodes(d)
 assert.equal((await f.host.addDependency(d,'A01','A02')).complete,true)
 const old=f.issues[1],id=old.id
 const p=f.host.adjust(d,{op:'reviseGoal',key:f.graph.nodes[0].key,goal:'changed'},{exit:'A02'})
 f.review(p)
 f.host.freezeGraph(p.digest)
 await assert.rejects(f.host.publishTask(p.digest,'A01'),/MUTATION_REVIEW/)
 f.facts.mutationApproved=p.digest
 old.title='[v2][A01] changed'
 const next=await f.host.publishTask(p.digest,'A01')
 assert.equal(f.posts.length,4)
 assert.equal(next.mappings.find(x=>x.task==='A01')?.ticket.id,id)
 assert.equal(next.complete,true)
 assert.equal(f.host.read(4).digest,d)
})
