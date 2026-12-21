// The knowledge evidence of a cost: a key is worth what a complete search vouches for, and its limit
// travels with the option.
import test from 'node:test'
import assert from 'node:assert/strict'
import {KEEP,allYes,compare,option,ready,searchFor} from './fixtures.mjs'

const KEY='P36-EXPORT'
const onKey=(key)=>({id:'local',kind:'local',costs:{maintenance:{estimate:'中',citations:[{kind:'key',key}]}}})

test('a cost resting on a knowledge key is evidenced when the search returns it, and its limit travels',async()=>{
  const criteria=await ready()
  const search=await searchFor({terms:['export'],surfaces:['keys']})
  const decision=await compare(criteria,{options:[KEEP,option(onKey(KEY))],search})
  assert.equal(decision.status,'TRADEOFF')
  const [hit]=search.hits.filter(item=>item.key===KEY)
  assert.deepEqual(decision.counterexamples.filter(item=>item.kind==='LIMIT').map(item=>item.text),
    search.counterexamples.filter(limit=>limit.forHit===hit.id).map(limit=>limit.text))
  assert.ok(decision.counterexamples.some(item=>item.kind==='LIMIT'))
})

test('a key the complete search did not return, or no search at all, leaves the cost unverified',async()=>{
  const criteria=await ready()
  const search=await searchFor({keys:['P36-NOWHERE'],surfaces:['keys']})
  assert.deepEqual([search.hits.length,search.complete],[0,true])
  for(const facts of [{options:[KEEP,option(onKey('P36-NOWHERE'))]},{options:[KEEP,option(onKey('P36-NOWHERE'))],search}]){
    const decision=await compare(criteria,facts)
    assert.deepEqual([decision.status,decision.counterexamples.map(item=>item.kind)],['UNKNOWN',['UNVERIFIED_COST']])
  }
})

test('an incomplete search leaves a cost resting on a key unverified',async()=>{
  const criteria=await ready()
  const cut=await searchFor({terms:['export']},{maxVisited:2})
  assert.equal(cut.complete,false)
  const decision=await compare(criteria,{options:[KEEP,option(onKey(KEY))],search:cut})
  assert.equal(decision.status,'UNKNOWN')
})

test('a limit of a record nobody cited is not carried',async()=>{
  const criteria=await ready()
  const search=await searchFor({terms:['export'],surfaces:['keys']})
  const decision=await compare(criteria,{options:[KEEP,option({id:'local',kind:'local'})],search})
  assert.deepEqual(decision.counterexamples.filter(item=>item.kind==='LIMIT'),[])
})

test('a key a cut search returned is not vouched yet, and its limit is not carried',async()=>{
  const criteria=await ready()
  const cut=await searchFor({terms:['export']},{maxVisited:40})
  assert.deepEqual([cut.complete,cut.hits.some(item=>item.key===KEY)],[false,true])
  const decision=await compare(criteria,{options:[KEEP,option(onKey(KEY))],search:cut})
  assert.deepEqual([decision.status,decision.counterexamples.map(item=>item.kind)],['UNKNOWN',['UNVERIFIED_COST']])
})

test('a hit that is not verified, or that has no source at a commit, vouches for nothing',async()=>{
  const criteria=await ready()
  const found=await searchFor({terms:['export'],surfaces:['keys']})
  for(const change of [hit=>{hit.verified=false},hit=>{delete hit.source},hit=>{hit.source.blob='not-a-blob'}]){
    const search=structuredClone(found)
    change(search.hits.find(item=>item.key===KEY))
    const decision=await compare(criteria,{options:[KEEP,option(onKey(KEY))],search})
    assert.deepEqual([decision.status,decision.counterexamples.map(item=>item.kind)],['UNKNOWN',['UNVERIFIED_COST']])
  }
})

test('a limit is carried once for an option, however many of its citations rest on the record',async()=>{
  const criteria=await ready()
  const search=await searchFor({terms:['export'],surfaces:['keys']})
  const cited=[{kind:'key',key:KEY}]
  const rests=allYes().map(seen=>['INVARIANT','CHANGE_AXIS'].includes(seen.dimension)?{...seen,citations:cited}:seen)
  const decision=await compare(criteria,{options:[KEEP,option({id:'local',kind:'local',semantics:rests})],search})
  const [hit]=search.hits.filter(item=>item.key===KEY)
  const limits=decision.counterexamples.filter(item=>item.kind==='LIMIT')
  assert.deepEqual(limits.map(item=>item.text),search.counterexamples.filter(limit=>limit.forHit===hit.id).map(limit=>limit.text))
  assert.equal(limits.length,1)
})

test('a dimension resting on a knowledge key is known only when the search vouches for it',async()=>{
  const criteria=await ready()
  const rests=allYes().map(seen=>seen.dimension==='CHANGE_AXIS'?{...seen,citations:[{kind:'key',key:KEY}]}:seen)
  const local=option({id:'local',kind:'local',semantics:rests})
  const search=await searchFor({terms:['export'],surfaces:['keys']})
  assert.deepEqual((await compare(criteria,{options:[KEEP,local]})).options[1].unknown,['CHANGE_AXIS 没有依据'])
  assert.deepEqual((await compare(criteria,{options:[KEEP,local],search})).options[1].unknown,[])
})

test('a search the request carries vouches for nothing',async()=>{
  const criteria=await ready()
  const search=await searchFor({terms:['export'],surfaces:['keys']})
  const held={options:[KEEP,option(onKey(KEY))]}
  const decision=await compare(criteria,held,{...structuredClone(held),search})
  assert.deepEqual([decision.status,decision.counterexamples.map(item=>item.kind)],['UNKNOWN',['UNVERIFIED_COST']])
})
