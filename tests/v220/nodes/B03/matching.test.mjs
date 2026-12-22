// What a receipt counts for: its candidate, contract version, target, environment and obligation.
import test from 'node:test'
import assert from 'node:assert/strict'
import {HEX,failed,load,notRun,ok,passing,passed,receipt,required,states,observations} from './fixtures.mjs'

test('a receipt counts only for the candidate, contract version, target and environment it is bound to',async()=>{
  const {classifyEvidence}=await load()
  const elsewhere=[
    passed('rec-t','export.snapshot',['rows','single-file'],{binding:{target:'warehouse'}}),
    passed('rec-e','export.snapshot',['rows','single-file'],{binding:{environment:'linux-ci'}}),
    passed('rec-c','export.snapshot',['rows','single-file'],{binding:{contract:{id:'acceptance',version:'2'}}}),
    passed('rec-s','export.snapshot',['rows','single-file'],{binding:{commit:HEX('d')}}),
  ]
  const verdict=ok(classifyEvidence(required(),observations([...elsewhere,passing().held[1]])))
  assert.deepEqual(states(verdict),[['rows','MISSING'],['single-file','MISSING'],['bom','PASS'],['crlf','PASS']])
  assert.deepEqual(verdict.aside.outside,['rec-t','rec-e','rec-c','rec-s'])
})

test('a receipt for an obligation the contract does not demand adds nothing to the denominator',async()=>{
  const {classifyEvidence}=await load()
  const held=[...passing().held,passed('rec-x','nobody.demands',['anything'])]
  const verdict=ok(classifyEvidence(required(),observations(held)))
  assert.deepEqual([verdict.outcome,verdict.matrix.length,verdict.aside.unrequired],['PASS',4,['rec-x']])
})

test('a receipt that is certainly of an older version stays in view as stale, wherever its keys point',async()=>{
  const {classifyEvidence}=await load()
  const held=[receipt({id:'rec-1',atoms:['single-file']}),passing().held[1],
    passed('rec-old','export.snapshot',['rows'],{standing:'stale',binding:{commit:HEX('f'),tree:HEX('9')}})]
  const verdict=ok(classifyEvidence(required(),observations(held)))
  assert.deepEqual([states(verdict)[0],verdict.aside.stale],[['rows','STALE'],['rec-old']])
})

test('the conflict is told per subject and per obligation inside one run',async()=>{
  const {classifyEvidence}=await load()
  const subjects=[receipt({id:'rec-1',atoms:['single-file']}),passing().held[1],
    failed('rec-3','export.snapshot',['rows'],{run:'run-9',binding:{subject:'builder-1'}}),
    notRun('rec-4','export.snapshot',['rows'],{run:'run-9',binding:{subject:'builder-2'}})]
  const apart=ok(classifyEvidence(required(),observations(subjects)))
  assert.deepEqual([states(apart)[0],apart.conflicts],[['rows','FAIL'],[]])
  const duties=[...passing().held,
    failed('rec-3','export.snapshot',['rows'],{run:'run-9'}),
    notRun('rec-4','export.encoding',['bom'],{run:'run-9'})]
  const told=ok(classifyEvidence(required(),observations(duties)))
  assert.deepEqual([states(told).slice(0,3),told.conflicts],
    [[['rows','FAIL'],['single-file','PASS'],['bom','NOT_RUN']],[]])
})

test('an obligation without coverage atoms is one atom, named by the obligation',async()=>{
  const {classifyEvidence}=await load()
  const obligations=[{id:'export.file',atoms:[]}]
  const matched=ok(classifyEvidence(required({obligations}),observations([passed('rec-1','export.file',[])])))
  assert.deepEqual([matched.outcome,states(matched)],['PASS',[['export.file','PASS']]])
  const none=ok(classifyEvidence(required({obligations}),observations([])))
  assert.deepEqual([none.outcome,states(none)],['NOT_PASSED',[['export.file','MISSING']]])
})
