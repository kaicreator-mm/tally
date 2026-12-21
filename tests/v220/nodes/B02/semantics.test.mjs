// What is known of an option on a dimension: a stated compatibility with evidence behind it. A dimension
// it says nothing about, or a claim without evidence, leaves the decision unknown and excludes nothing.
import test from 'node:test'
import assert from 'node:assert/strict'
import {KEEP,allYes,compare,option,ready} from './fixtures.mjs'

test('a dimension an option says nothing about is unknown',async()=>{
  const criteria=await ready()
  const local=option({id:'local',kind:'local',semantics:allYes().slice(0,8)})
  const decision=await compare(criteria,{options:[KEEP,local]})
  assert.deepEqual([decision.status,decision.options[1].standing,decision.chosen],['UNKNOWN','CANDIDATE',null])
  assert.deepEqual(decision.options[1].unknown,['CHANGE_AXIS 没有依据'])
  assert.deepEqual(decision.undecided,['local：CHANGE_AXIS 没有依据'])
})

test('a compatibility claimed without evidence is not known',async()=>{
  const criteria=await ready()
  const claimed={dimension:'CHANGE_AXIS',compatible:'YES',citations:[]}
  const local=option({id:'local',kind:'local',semantics:[...allYes().slice(0,8),claimed]})
  const decision=await compare(criteria,{options:[KEEP,local]})
  assert.deepEqual([decision.status,decision.options[1].unknown],['UNKNOWN',['CHANGE_AXIS 没有依据']])
})

test('a conflict or an incompatibility claimed without evidence excludes nothing and is not known',async()=>{
  const criteria=await ready()
  for(const compatible of ['CONFLICT','NO']){
    const claimed={dimension:'INVARIANT',compatible,citations:[]}
    const local=option({id:'local',kind:'local',semantics:[...allYes().filter(seen=>seen.dimension!=='INVARIANT'),claimed]})
    const decision=await compare(criteria,{options:[KEEP,local]})
    assert.deepEqual([decision.status,decision.options[1].standing,decision.options[1].unknown],
      ['UNKNOWN','CANDIDATE',['INVARIANT 没有依据']],compatible)
  }
})

test('with one option left and a dimension it says nothing about, the decision is unknown',async()=>{
  const criteria=await ready()
  const local=option({id:'local',kind:'local',semantics:allYes().slice(0,8)})
  const decision=await compare(criteria,{options:[option({readOnlyTriggersWrite:true}),local]})
  assert.deepEqual([decision.status,decision.chosen],['UNKNOWN',null])
})
