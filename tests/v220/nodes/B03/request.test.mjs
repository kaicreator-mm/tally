// What an ordinary request may do: select, and add leads. It may not lower the denominator, hide,
// replace or lift anything the host holds.
import test from 'node:test'
import assert from 'node:assert/strict'
import {failed,load,ok,passing,passed,receipt,refused,required,states,observations} from './fixtures.mjs'

test('a request that selects some obligations leaves the others in the denominator',async()=>{
  const {classifyEvidence}=await load()
  const verdict=ok(classifyEvidence(required({requested:['export.snapshot']}),observations([passing().held[0]])))
  assert.deepEqual(verdict.request,{selected:['export.snapshot'],omitted:['export.encoding'],claims:0})
  assert.deepEqual(states(verdict).slice(2),[['bom','MISSING'],['crlf','MISSING']])
  assert.equal(verdict.outcome,'NOT_PASSED')
  // With no selection, everything is selected.
  assert.deepEqual(ok(classifyEvidence(required(),passing())).request,
    {selected:['export.snapshot','export.encoding'],omitted:[],claims:0})
})

test('a request may not name an obligation twice, or one the contract does not demand',async()=>{
  const {classifyEvidence}=await load()
  refused(classifyEvidence(required({requested:['export.snapshot','nobody']}),passing()),'required.requested[1]')
  refused(classifyEvidence(required({requested:['export.snapshot','export.snapshot']}),passing()),'required.requested')
})

test('what a request claims lifts nothing and hides nothing',async()=>{
  const {classifyEvidence}=await load()
  const held=[receipt({id:'rec-1',atoms:['single-file']}),passing().held[1],
    failed('rec-3','export.snapshot',['rows'],{run:'run-9'})]
  const claimed=[passed('rec-9','export.snapshot',['rows'],{run:'run-10'})]
  const verdict=ok(classifyEvidence(required(),observations(held,{claimed})))
  assert.deepEqual(states(verdict).slice(0,2),[['rows','FAIL'],['single-file','PASS']])
  assert.deepEqual([verdict.request.claims,verdict.outcome],[1,'NOT_PASSED'])
  // A receipt that is not held is worth nothing, however many passes it holds.
  const empty=ok(classifyEvidence(required(),observations([],{claimed:passing().held})))
  assert.deepEqual([empty.outcome,empty.request.claims],['NOT_PASSED',2])
})

test('a pass reported by the candidate\'s own builder is not evidence',async()=>{
  const {classifyEvidence}=await load()
  const own=[passed('rec-1','export.snapshot',['rows','single-file'],{by:'builder-1'}),
    passed('rec-2','export.encoding',['bom','crlf'],{selfReported:true})]
  const verdict=ok(classifyEvidence(required(),observations(own)))
  assert.deepEqual(states(verdict),[['rows','MISSING'],['single-file','MISSING'],['bom','MISSING'],['crlf','MISSING']])
  assert.deepEqual([verdict.aside.selfReported,verdict.outcome],[['rec-1','rec-2'],'NOT_PASSED'])
})
