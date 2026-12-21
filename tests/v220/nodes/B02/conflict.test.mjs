// The counterexamples of #565 for the decision: a conflict the request drops lifts nothing, and costs
// that do not differ are no tradeoff.
import test from 'node:test'
import assert from 'node:assert/strict'
import {KEEP,LOCAL,allYes,compare,doc,option,ready} from './fixtures.mjs'


test('dropping the conflict the host holds does not lift the option',async()=>{
  const criteria=await ready()
  const conflict={dimension:'ERROR_SET',compatible:'CONFLICT',citations:[doc('ticket')]}
  const shared=option({id:'shared',kind:'abstraction',callers:[
    {repoId:'kaicreator-mm/tally',path:'apps/tally-host/src/entry.ts'},{repoId:'kaicreator-mm/tally',path:'packages/x/src/a.ts'}],
    semantics:[...allYes().filter(seen=>seen.dimension!=='ERROR_SET'),conflict]})
  const held={options:[KEEP,LOCAL,shared]}
  const request=structuredClone(held)
  request.options[2].semantics=request.options[2].semantics.filter(seen=>seen.dimension!=='ERROR_SET')
  const full=await compare(criteria,held),reduced=await compare(criteria,held,request)
  for(const decision of [full,reduced])
    assert.deepEqual(decision.options.map(item=>[item.id,item.standing,item.excluded?.because]),
      [['keep','CANDIDATE',undefined],['local','CANDIDATE',undefined],['shared','EXCLUDED','SEMANTIC_CONFLICT']])
  assert.deepEqual([full.request.dropped,reduced.request.dropped],[[],['shared:ERROR_SET=CONFLICT']])
})

test('two options whose costs do not differ are not a tradeoff',async()=>{
  const criteria=await ready()
  const alike=option({id:'local',kind:'local',costs:{maintenance:KEEP.costs.maintenance,compatibility:KEEP.costs.compatibility}})
  const decision=await compare(criteria,{options:[KEEP,alike]})
  assert.deepEqual([decision.status,decision.tradeoff,decision.chosen],['UNKNOWN',null,null])
  assert.deepEqual(decision.options.map(item=>item.standing),['CANDIDATE','CANDIDATE'])
  assert.ok(decision.undecided.some(text=>text.includes('没有差异')))
})

test('a cost without evidence is unverified, and the decision stays unknown',async()=>{
  const criteria=await ready()
  const local=option({id:'local',kind:'local',costs:{maintenance:{estimate:'中：多一份迁移清单',citations:[]}}})
  const decision=await compare(criteria,{options:[KEEP,local]})
  assert.equal(decision.status,'UNKNOWN')
  assert.deepEqual(decision.counterexamples.filter(item=>item.kind==='UNVERIFIED_COST'),
    [{option:'local',kind:'UNVERIFIED_COST',text:'维护成本没有依据：中：多一份迁移清单'}])
})

test('without a falsifiable condition on each side there is no tradeoff',async()=>{
  const criteria=await ready()
  const local=option({id:'local',kind:'local',falsifiable:[]})
  const decision=await compare(criteria,{options:[KEEP,local]})
  assert.deepEqual([decision.status,decision.tradeoff],['UNKNOWN',null])
  assert.ok(decision.undecided.some(text=>text.includes('local')&&text.includes('可证伪')))
})

test('differing evidenced costs are a tradeoff, and nothing is chosen',async()=>{
  const criteria=await ready()
  const decision=await compare(criteria,{options:[KEEP,LOCAL]})
  assert.deepEqual([decision.status,decision.chosen,decision.undecided,decision.tradeoff],
    ['TRADEOFF',null,[],{between:['keep','local'],differs:{maintenance:true,compatibility:true}}])
  // Only the compatibility costs differ: still a tradeoff, on that side only.
  const partly=option({id:'local',kind:'local',costs:{maintenance:KEEP.costs.maintenance,compatibility:LOCAL.costs.compatibility}})
  assert.deepEqual((await compare(criteria,{options:[KEEP,partly]})).tradeoff,
    {between:['keep','local'],differs:{maintenance:false,compatibility:true}})
})
