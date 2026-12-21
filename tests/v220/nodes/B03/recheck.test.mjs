// planRecheck: what to verify again after a fix, with the earlier verdict left exactly as it was.
import test from 'node:test'
import assert from 'node:assert/strict'
import {CANDIDATE,HEX,failed,fix,load,notRun,ok,passing,passed,receipt,refused,required,observations} from './fixtures.mjs'

const moved={candidate:{repoId:'r-orders',commit:HEX('d'),tree:HEX('e')}}
const partly=[passing().held[0],notRun('rec-2','export.encoding',['bom','crlf'])]

test('on the same candidate, what was not passed is planned again and what was stays',async()=>{
  const {classifyEvidence,planRecheck}=await load()
  const before=ok(classifyEvidence(required(),observations(partly)))
  const untouched=structuredClone(before)
  const plan=ok(planRecheck(before,fix()))
  assert.deepEqual(plan.of,{digest:before.digest,outcome:'NOT_PASSED',candidate:CANDIDATE})
  assert.deepEqual([plan.moved,plan.first,plan.gaps],[false,'ENVIRONMENT',[]])
  assert.deepEqual(plan.items,[
    {obligation:'export.encoding',atom:'bom',before:'NOT_RUN',because:'NOT_PASSED'},
    {obligation:'export.encoding',atom:'crlf',before:'NOT_RUN',because:'NOT_PASSED'}])
  assert.deepEqual(plan.previous,{outcome:'NOT_PASSED',matrix:untouched.matrix})
  assert.deepEqual(before,untouched)
})

test('a new candidate is verified all over, each atom with its reason',async()=>{
  const {classifyEvidence,planRecheck}=await load()
  const before=ok(classifyEvidence(required(),observations(partly)))
  const plan=ok(planRecheck(before,fix({...moved,affects:['export.snapshot']})))
  assert.equal(plan.moved,true)
  assert.deepEqual(plan.items.map(item=>[item.atom,item.before,item.because]),
    [['rows','PASS','AFFECTED'],['single-file','PASS','AFFECTED'],
      ['bom','NOT_RUN','NOT_PASSED'],['crlf','NOT_RUN','NOT_PASSED']])
  // Where nothing is known about the fix, every obligation counts as touched.
  const unknown=ok(planRecheck(before,fix(moved)))
  assert.deepEqual(unknown.items.map(item=>item.because),['AFFECTED','AFFECTED','NOT_PASSED','NOT_PASSED'])
})

test('a passed verdict on the same candidate has nothing left to plan',async()=>{
  const {classifyEvidence,planRecheck}=await load()
  const before=ok(classifyEvidence(required(),passing()))
  const plan=ok(planRecheck(before,fix()))
  assert.deepEqual([plan.items,plan.first,plan.moved,plan.of.outcome],[[],null,false,'PASS'])
})

test('what passed and lies outside the fix still has to be shown to apply to the new candidate',async()=>{
  const {classifyEvidence,planRecheck}=await load()
  const before=ok(classifyEvidence(required(),passing()))
  const plan=ok(planRecheck(before,fix({...moved,affects:['export.snapshot']})))
  assert.deepEqual(plan.items.map(item=>[item.atom,item.before,item.because]),
    [['rows','PASS','AFFECTED'],['single-file','PASS','AFFECTED'],
      ['bom','PASS','APPLICABILITY'],['crlf','PASS','APPLICABILITY']])
  assert.deepEqual([plan.first,plan.previous.outcome,plan.of.digest],[null,'PASS',before.digest])
})

test('the plan starts where the block is: discovery, then evidence, then environment, then the candidate',async()=>{
  const {classifyEvidence,planRecheck}=await load()
  const first=(held)=>ok(planRecheck(ok(classifyEvidence(required(),observations(held))),fix())).first
  const noTests=[passed('rec-1','export.snapshot',['rows','single-file'],{tests:{found:0,ok:0,failed:0,skipped:0}}),
    passing().held[1]]
  assert.equal(first(noTests),'DISCOVERY')
  assert.equal(first([...passing().held,failed('rec-3','export.snapshot',['rows'],{run:'run-9'}),
    notRun('rec-4','export.snapshot',['rows'],{run:'run-9'})]),'EVIDENCE')
  assert.equal(first([receipt({id:'rec-1',atoms:['single-file']}),passing().held[1],
    passed('rec-old','export.snapshot',['rows'],{standing:'stale'})]),'EVIDENCE')
  assert.equal(first([passing().held[0]]),'ENVIRONMENT')
  assert.equal(first([...passing().held,failed('rec-3','export.snapshot',['rows'],{run:'run-9'})]),'CANDIDATE')
  assert.equal(first(passing().held),null)
})

test('a verdict that is not what was concluded is refused',async()=>{
  const {classifyEvidence,planRecheck}=await load()
  const before=ok(classifyEvidence(required(),passing()))
  refused(planRecheck({...before,outcome:'NOT_PASSED'},fix()),'verdict.digest')
  refused(planRecheck({...before,digest:HEX('0',64)},fix()),'verdict.digest')
  // A row changed by hand.
  const tampered=structuredClone(before)
  tampered.matrix[0].state='FAIL'
  refused(planRecheck(tampered,fix()),'verdict.digest')
  // A verdict of another shape altogether, and a fix that claims a power of its own.
  refused(planRecheck({outcome:'PASS'},fix()),'verdict')
  refused(planRecheck(before,{candidate:CANDIDATE,release:true}),'fix')
})

test('a fix may not name an obligation the verdict never judged',async()=>{
  const {classifyEvidence,planRecheck}=await load()
  const before=ok(classifyEvidence(required(),observations([passing().held[0]])))
  refused(planRecheck(before,fix({affects:['nobody']})),'fix.affects[0]')
  refused(planRecheck(before,fix({affects:['export.snapshot','export.snapshot']})),'fix.affects')
})

test('review: a detached failure list cannot change the meaning of a recheck',async()=>{
  const {classifyEvidence,planRecheck}=await load()
  const before=ok(classifyEvidence(required(),observations([...passing().held,
    failed('rec-independent','export.snapshot',['rows'],{run:'third'})])))
  assert.equal(before.failures.length,1)
  refused(planRecheck({...before,failures:[]},fix()),'verdict.digest')
})
