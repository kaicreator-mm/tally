import test from 'node:test'
import assert from 'node:assert/strict'
import {baseline,answered,failure,load,EMPTY,ok} from './fixtures.mjs'
const {deriveCriteria}=await load()
const draft=(b,target=failure().target)=>ok(deriveCriteria(failure({target}),b,EMPTY))
const chosen=()=>answered(baseline(),draft(baseline()),'export.file/snapshot')
test('a chosen reading is scoped to the project and version on which it was decided',()=>{
  for(const target of [{projectId:'orders',versionId:'V3'},{projectId:'other',versionId:'V2'}]){
    const r=draft(chosen(),target)
    assert.notEqual(r.status,'ready')
    assert.equal(r.criteria.some(c=>c.id==='export.file/snapshot'),false)
  }
})
test('a missing source of the observed fact cannot establish an expected count',()=>{
  const b=chosen()
  b.facts.find(x=>x.name==='snapshotRows').citations=[{kind:'key',key:'missing-anchor'}]
  const r=draft(b)
  assert.equal(r.status,'blocked')
  assert.ok(r.gaps.some(g=>g.code==='SOURCE_UNCONFIRMED'&&g.about==='missing-anchor'))
})
