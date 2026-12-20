// Each option is excluded on its own first, with what excludes it. Only then are the rest compared.
import test from 'node:test'
import assert from 'node:assert/strict'
import {KEEP,LOCAL,allYes,compare,doc,option,ready,unknown} from './fixtures.mjs'

const standings=(decision)=>decision.options.map(item=>[item.id,item.standing,item.excluded?.because])
const check=(path,holds)=>({criterion:'export.file/snapshot',test:{repoId:'kaicreator-mm/tally',path},holds})
const without=(dimension)=>allYes().filter(seen=>seen.dimension!==dimension)

test('an option where a read-only call can trigger a write is excluded',async()=>{
  const criteria=await ready()
  const local=option({id:'local',kind:'local',readOnlyTriggersWrite:true})
  const decision=await compare(criteria,{options:[KEEP,local]})
  assert.deepEqual(standings(decision),[['keep','CANDIDATE',undefined],['local','EXCLUDED','READ_TRIGGERS_WRITE']])
  assert.deepEqual([decision.status,decision.chosen],['SINGLE','keep'])
})

test('an option that breaks a criterion is excluded, by the check that was run',async()=>{
  const criteria=await ready()
  const local=option({id:'local',kind:'local',probes:[check('tests/v220/nodes/H02/store.test.mjs',false)]})
  const decision=await compare(criteria,{options:[KEEP,local]})
  assert.deepEqual(standings(decision)[1],['local','EXCLUDED','BREAKS_CRITERION'])
  assert.deepEqual(decision.counterexamples.filter(item=>item.kind==='PROBE'),
    [{option:'local',kind:'PROBE',text:'export.file/snapshot 不成立：tests/v220/nodes/H02/store.test.mjs'}])
})

test('a check that holds is no counterexample',async()=>{
  const criteria=await ready()
  const local=option({id:'local',kind:'local',probes:[check('tests/v220/nodes/H02/store.test.mjs',true)]})
  const decision=await compare(criteria,{options:[KEEP,local]})
  assert.deepEqual([standings(decision)[1][1],decision.counterexamples.some(item=>item.kind==='PROBE')],['CANDIDATE',false])
})

test('only one consumer: the abstraction is not pushed',async()=>{
  const criteria=await ready()
  const shared=option({id:'shared',kind:'abstraction',callers:[{repoId:'kaicreator-mm/tally',path:'apps/tally-host/src/entry.ts'}]})
  const decision=await compare(criteria,{options:[KEEP,shared]})
  assert.deepEqual(standings(decision)[1],['shared','EXCLUDED','SINGLE_CONSUMER'])
  assert.deepEqual([decision.status,decision.chosen],['SINGLE','keep'])
})

test('each unqualified option is excluded on its own, then the rest are compared',async()=>{
  const criteria=await ready()
  const breaking={criterion:'export.file',test:{repoId:'kaicreator-mm/tally',path:'tests/v220/nodes/H01/projects.test.mjs'},holds:false}
  const keep=option({probes:[breaking]})
  const shared=option({id:'shared',kind:'abstraction',callers:[{repoId:'kaicreator-mm/tally',path:'a.ts'}]})
  const decision=await compare(criteria,{options:[keep,shared,LOCAL]})
  assert.deepEqual(standings(decision),
    [['keep','EXCLUDED','BREAKS_CRITERION'],['shared','EXCLUDED','SINGLE_CONSUMER'],['local','CANDIDATE',undefined]])
  assert.deepEqual([decision.status,decision.chosen],['SINGLE','local'])
})

test('nothing qualified is left',async()=>{
  const criteria=await ready()
  const decision=await compare(criteria,
    {options:[option({readOnlyTriggersWrite:true}),option({id:'local',kind:'local',readOnlyTriggersWrite:true})]})
  assert.deepEqual([decision.status,decision.chosen,decision.tradeoff],['NOTHING_LEFT',null,null])
})

test('a semantic dimension with no evidence leaves the option standing and the decision unknown',async()=>{
  const criteria=await ready()
  // The costs differ, so only the dimension with nothing known keeps it from being a tradeoff.
  const local=option({id:'local',kind:'local',costs:LOCAL.costs,
    semantics:[...without('CHANGE_AXIS'),unknown('CHANGE_AXIS')]})
  const decision=await compare(criteria,{options:[KEEP,local]})
  assert.deepEqual([decision.status,...standings(decision).map(item=>item[1])],['UNKNOWN','CANDIDATE','CANDIDATE'])
  assert.deepEqual(decision.options[1].unknown,['CHANGE_AXIS 没有依据'])
  assert.deepEqual(decision.undecided,['local：CHANGE_AXIS 没有依据'])
})

test('a known incompatible dimension excludes the option',async()=>{
  const criteria=await ready()
  const incompatible={dimension:'INVARIANT',compatible:'NO',citations:[doc('ticket')]}
  const local=option({id:'local',kind:'local',semantics:[...without('INVARIANT'),incompatible]})
  const decision=await compare(criteria,{options:[KEEP,local]})
  assert.deepEqual(standings(decision)[1],['local','EXCLUDED','SEMANTIC_INCOMPATIBLE'])
})

test('with one option left and one dimension unknown, the decision is still unknown',async()=>{
  const criteria=await ready()
  const local=option({id:'local',kind:'local',semantics:[...without('CLEANUP'),unknown('CLEANUP')]})
  const decision=await compare(criteria,{options:[option({readOnlyTriggersWrite:true}),local]})
  assert.deepEqual([decision.status,decision.chosen],['UNKNOWN',null])
})

test('review: an unverified cost on the only option stays unresolved and is named',async()=>{
  const criteria=await ready()
  const local=option({id:'local',kind:'local',costs:{compatibility:{estimate:'有',citations:[]}}})
  const decision=await compare(criteria,{options:[option({readOnlyTriggersWrite:true}),local]})
  assert.deepEqual([decision.status,decision.chosen],['UNKNOWN',null])
  assert.deepEqual(decision.undecided,['local：兼容成本没有依据'])
  assert.deepEqual(decision.counterexamples.map(item=>[item.kind,item.text]),[['UNVERIFIED_COST','兼容成本没有依据：有']])
})

test('review: two lines of the same consumer do not justify a public abstraction',async()=>{
  const caller={repoId:'kaicreator-mm/tally',path:'apps/tally-host/src/entry.ts'}
  const shared=option({id:'shared',kind:'abstraction',callers:[{...caller,lines:[2,5]},{...caller,lines:[6,9]}]})
  const decision=await compare(await ready(),{options:[KEEP,shared]})
  assert.deepEqual(standings(decision)[1],['shared','EXCLUDED','SINGLE_CONSUMER'])
})

test('review: the last candidate without a falsifiable condition stays undecided',async()=>{
  const local=option({id:'local',kind:'local',falsifiable:[]})
  const decision=await compare(await ready(),{options:[option({readOnlyTriggersWrite:true}),local]})
  assert.deepEqual([decision.status,decision.chosen,decision.tradeoff],['UNKNOWN',null,null])
  assert.deepEqual(decision.undecided,['local：没有可证伪条件'])
})
