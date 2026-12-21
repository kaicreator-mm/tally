// The raw counts of a receipt decide, not the outcome it states.
import test from 'node:test'
import assert from 'node:assert/strict'
import {failed,load,ok,passing,passed,refused,required,states,observations} from './fixtures.mjs'

const withCounts=(tests)=>observations([
  passed('rec-1','export.snapshot',['rows','single-file'],{tests}),
  passing().held[1],
])

test('the raw counts of a receipt decide, not the outcome it states',async()=>{
  const {classifyEvidence}=await load()
  const firstTwo=async(tests)=>states(ok(classifyEvidence(required(),withCounts(tests)))).slice(0,2)
  // Nothing found is not a pass, whatever the receipt says.
  assert.deepEqual(await firstTwo({found:0,ok:0,failed:0,skipped:0}),[['rows','NO_TESTS'],['single-file','NO_TESTS']])
  // Some were not run, or some failed: the counts say so.
  assert.deepEqual(await firstTwo({found:12,ok:10,failed:0,skipped:2}),[['rows','NOT_RUN'],['single-file','NOT_RUN']])
  assert.deepEqual(await firstTwo({found:12,ok:11,failed:1,skipped:0}),[['rows','FAIL'],['single-file','FAIL']])
  // No counts at all is no report.
  assert.deepEqual(await firstTwo(undefined),[['rows','NO_TESTS'],['single-file','NO_TESTS']])
})

test('one receipt that found tests carries the atom, another that found none does not take it away',async()=>{
  const {classifyEvidence}=await load()
  const held=[passed('rec-1','export.snapshot',['rows'],{tests:{found:0,ok:0,failed:0,skipped:0}}),
    passed('rec-3','export.snapshot',['rows']),passing().held[1]]
  const verdict=ok(classifyEvidence(required(),observations(held)))
  assert.deepEqual(states(verdict).slice(0,2),[['rows','PASS'],['single-file','MISSING']])
})

test('a later pass does not erase an earlier failure',async()=>{
  const {classifyEvidence}=await load()
  const held=[...passing().held,failed('rec-3','export.snapshot',['rows'],{run:'run-0'})]
  const verdict=ok(classifyEvidence(required(),observations(held)))
  assert.deepEqual([states(verdict)[0],verdict.outcome,verdict.failures],
    [['rows','FAIL'],'NOT_PASSED',[{obligation:'export.snapshot',atom:'rows',runs:['run-0']}]])
})

test('counts that do not add up are refused',async()=>{
  const {classifyEvidence}=await load()
  for(const tests of [{found:12,ok:12,failed:1,skipped:0},{found:12,ok:11,failed:0,skipped:0}]){
    const held=[{...passed('rec-1','export.snapshot',['rows']),tests}]
    refused(classifyEvidence(required(),observations(held)),'observations.held[0].tests')
  }
  const negative=[{...passed('rec-1','export.snapshot',['rows']),tests:{found:-1,ok:0,failed:0,skipped:0}}]
  refused(classifyEvidence(required(),observations(negative)),'observations.held[0].tests.found')
})

test('a receipt without its original record is refused',async()=>{
  const {classifyEvidence}=await load()
  const {record,...rest}=passed('rec-1','export.snapshot',['rows'])
  refused(classifyEvidence(required(),observations([structuredClone(rest)])),'observations.held[0]')
})
