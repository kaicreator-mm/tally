import test from 'node:test'
import assert from 'node:assert/strict'
import {required,passing,load,ok} from './fixtures.mjs'
const {classifyEvidence,planRecheck}=await load()
test('a missing knowledge key can be returned to planRecheck without changing the verdict',()=>{
  const req=required()
  req.obligations[0].source={kind:'key',key:'a/b',text:'order contract'}
  const verdict=ok(classifyEvidence(req,passing()))
  assert.equal(verdict.outcome,'NOT_PASSED')
  assert.ok(verdict.blocking.gaps.some(g=>g.code==='SOURCE_UNCONFIRMED'&&g.about==='a/b'))
  const plan=ok(planRecheck(verdict,{candidate:req.candidate}))
  assert.deepEqual(plan.gaps,verdict.blocking.gaps)
  assert.equal(plan.first,'EVIDENCE')
})
for(const axis of ['environment','contract','record']){
  test('the verdict digest distinguishes independent evidence with a different '+axis,()=>{
    const req=required(),obs=passing()
    const before=ok(classifyEvidence(req,obs))
    if(axis==='environment'){
      req.environment='linux-ci'
      for(const r of obs.held)r.binding.environment=req.environment
    }else if(axis==='contract'){
      req.contract.version='2'
      for(const r of obs.held)r.binding.contract.version='2'
    }else obs.held[0].record.digest='f'.repeat(64)
    const after=ok(classifyEvidence(req,obs))
    assert.equal(after.outcome,'PASS')
    assert.notEqual(after.digest,before.digest)
  })
}
test('the verdict binds the target even without receipts, and ignores display labels',()=>{
 const r=required(),obs=passing(),before=ok(classifyEvidence(r,obs))
 obs.held[0].record.label='renamed'
 assert.equal(ok(classifyEvidence(r,obs)).digest,before.digest)
 obs.held=[]
 assert.notEqual(ok(classifyEvidence(r,obs)).digest,ok(classifyEvidence({...r,target:'another'},obs)).digest)
})
test('an 8192-row evidence matrix can be submitted for recheck',()=>{
 const r=required(),obs=passing()
 obs.held=[]
 r.obligations=Array.from({length:128},(_,i)=>({id:'item'+i,atoms:Array.from({length:64},(_,j)=>'atom'+j)}))
 const verdict=ok(classifyEvidence(r,obs))
 assert.equal(verdict.matrix.length,8192)
 assert.equal(ok(planRecheck(verdict,{candidate:r.candidate})).previous.matrix.length,8192)
})
test('case-only builder aliases cannot provide independent evidence',()=>{
 const obs=passing()
 for(const r of obs.held)r.by=r.binding.subject.toUpperCase()
 assert.equal(ok(classifyEvidence(required(),obs)).outcome,'NOT_PASSED')
})
test('one missing source per obligation plus a global gap can be rechecked',()=>{
 const r=required(),obs=passing()
 obs.held=[]
 r.complete=false
 r.obligations=Array.from({length:256},(_,i)=>({id:'item'+i,atoms:['x'],source:{kind:'key',key:'src/'+i,text:'contract'}}))
 const verdict=ok(classifyEvidence(r,obs))
 assert.ok(verdict.blocking.gaps.length>=257)
 assert.deepEqual(ok(planRecheck(verdict,{candidate:r.candidate})).gaps,verdict.blocking.gaps)
})
