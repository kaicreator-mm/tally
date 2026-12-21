import test from 'node:test'
import assert from 'node:assert/strict'
import {PLENTY,load,loadImport,ok,refused,vendored} from './fixtures.mjs'

test('359 visits do not claim to have seen 360 titles',async()=>{
  const {searchEvidence}=await load()
  const short=ok(searchEvidence({surfaces:['titles']},{maxVisited:359}))
  assert.deepEqual([short.visited.titles,short.complete,short.hits.length],[359,false,359])
  assert.deepEqual(short.truncations,[{surface:'titles',reason:'VISIT_LIMIT',visited:359,of:360}])
  const enough=ok(searchEvidence({surfaces:['titles']},{maxVisited:360}))
  assert.deepEqual([enough.visited.titles,enough.complete,enough.hits.length,enough.truncations],[360,true,360,[]])
})

test('a cut search is never read as zero hits, and its reason is stated',async()=>{
  const {searchEvidence}=await load()
  // The term matches only a late title: the cut search finds nothing and says that it stopped early.
  const late=ok(searchEvidence({surfaces:['titles'],terms:['7. 来源']},{maxVisited:5}))
  assert.deepEqual([late.hits.length,late.complete,late.truncations],[0,false,[{surface:'titles',reason:'VISIT_LIMIT',visited:5,of:360}]])
  const limited=ok(searchEvidence({surfaces:['titles']},{maxVisited:5000,maxReturned:10}))
  assert.deepEqual([limited.hits.length,limited.complete,limited.truncations.map(t=>t.reason)],[10,false,['RESULT_LIMIT']])
  // One budget is shared: keys are scanned first, then titles, then nodes.
  const shared=ok(searchEvidence({},{maxVisited:100}))
  assert.deepEqual(shared.visited,{keys:67,titles:33,nodes:0,edges:0})
  assert.deepEqual(shared.truncations,[{surface:'titles',reason:'VISIT_LIMIT',visited:33,of:360},{surface:'nodes',reason:'VISIT_LIMIT',visited:0,of:701}])
  assert.equal(shared.complete,false)
  const whole=ok(searchEvidence({},{maxVisited:1200}))
  assert.deepEqual([whole.visited,whole.complete,whole.truncations],[{keys:67,titles:360,nodes:701,edges:0},true,[]])
})

test('an incomplete inventory keeps the result incomplete whatever the budget',async()=>{
  const {searchEvidence}=await load()
  const {importKnowledge,SOURCE_DIGEST}=await loadImport()
  // Build the inventory from sources that lack one chapter file.
  const partial=ok(importKnowledge(SOURCE_DIGEST,vendored().filter(s=>s.id!=='chapter-discovery-08.json')))
  const result=ok(searchEvidence({surfaces:['titles']},PLENTY,{inventory:partial}))
  assert.deepEqual(result.inventory,{sourceDigest:SOURCE_DIGEST,complete:false,gaps:['SOURCE_MISSING']})
  assert.equal(result.complete,false)
  assert.deepEqual([result.visited.titles,result.hits.length],[329,329])
  assert.deepEqual(result.truncations,[{surface:'inventory',reason:'INVENTORY_INCOMPLETE',gaps:['SOURCE_MISSING']}])
})

test('a bad question or budget is refused as an A02 problem',async()=>{
  const {searchEvidence}=await load()
  for(const [question,path] of [
    [null,'$'],[[],'$'],['x','$'],[{term:'x'},'$'],[{terms:'x'},'terms'],[{terms:['']},'terms[0]'],[{terms:[1]},'terms[0]'],
    [{terms:Array.from({length:17},(_,i)=>'t'+i)},'terms'],[{owners:['k5']},'owners[0]'],[{owners:['K12']},'owners[0]'],
    [{surfaces:['edges']},'surfaces[0]'],[{direction:'UP'},'direction'],[{keys:[1]},'keys[0]'],
    [{verifier:'me'},'$.verifier'],[{passed:true},'$.passed'],[{counterexamples:false},'$'],[{qualification:'RULE'},'$'],[{confidence:1},'$'],
    [{terms:['a'],withoutCounterexamples:true},'$'],
  ])refused(searchEvidence(question,PLENTY),path)
  for(const [budget,path] of [
    [undefined,'$'],[{},'$'],[{maxVisited:-1},'maxVisited'],[{maxVisited:1.5},'maxVisited'],[{maxVisited:'10'},'maxVisited'],
    [{maxVisited:0},'maxVisited'],[{maxVisited:10,maxReturned:0},'maxReturned'],[{maxVisited:10,extra:1},'$'],
  ])refused(searchEvidence({},budget),path)
})

test('the result shape is exactly this snapshot and carries no confidence or verdict',async()=>{
  const {searchEvidence}=await load()
  const result=ok(searchEvidence({keys:['DP-K02-R19-01'],direction:'OUT'},PLENTY))
  assert.deepEqual(Object.keys(result).sort(),['complete','counterexamples','hits','inventory','truncations','visited'])
  assert.equal(/confidence|trusted|verdict/.test(JSON.stringify(result)),false)
  for(const hit of result.hits)
    for(const key of ['verifier','proof','authorized','passed','confidence','trust'])assert.equal(Object.hasOwn(hit,key),false)
})

test('review: one result limit for all surfaces including navigated hits',async()=>{
  const {searchEvidence}=await load()
  for(const question of [{},{keys:['DP-K02-R19-01'],direction:'OUT',surfaces:['keys']}]){
    const result=ok(searchEvidence(question,{maxVisited:5000,maxReturned:1}))
    assert.equal(result.hits.length,1)
    assert.equal(result.complete,false)
    assert.ok(result.truncations.some(t=>t.reason==='RESULT_LIMIT'))
    assert.deepEqual(result.counterexamples.map(limit=>limit.forHit),[result.hits[0].id])
  }
})
test('review: a result does not expose the cached source line arrays',async()=>{
  const {searchEvidence}=await load()
  const read=()=>ok(searchEvidence({surfaces:['keys']},PLENTY))
  const before=read(),returned=read(),line=before.hits[0].source.lines[0]
  returned.hits[0].source.lines[0]=0
  returned.counterexamples[0].source.lines[0]=0
  assert.equal(read().hits[0].source.lines[0],line)
})
