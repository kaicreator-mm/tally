import test from 'node:test'
import assert from 'node:assert/strict'
import {DOMAINS,PLENTY,load,ok} from './fixtures.mjs'

test('each of the eleven domains has hits that point back to a source',async()=>{
  const {searchEvidence}=await load()
  for(const domain of DOMAINS) {
    const result=ok(searchEvidence({owners:[domain]},PLENTY))
    assert.equal(result.complete,true,domain)
    const keys=result.hits.filter(h=>h.surface==='keys'),titles=result.hits.filter(h=>h.surface==='titles')
    assert.ok(keys.length>=1,domain+' keys')
    assert.ok(titles.length>=1,domain+' titles')
    for(const hit of keys) {
      assert.equal(hit.owner,domain)
      assert.match(hit.source.path,/^docs\//)
      assert.match(hit.source.blob,/^[a-f0-9]{40}$/)
      assert.ok(hit.source.lines[0]>=1&&hit.source.lines[0]<=hit.source.lines[1])
    }
    for(const hit of titles) {
      assert.ok(hit.owners.includes(domain))
      assert.deepEqual([typeof hit.heading,typeof hit.chapter,typeof hit.line],['string','string','number'])
      assert.match(hit.source.blob,/^[a-f0-9]{40}$/)
    }
    assert.equal(result.hits.every(h=>h.verified),true)
  }
})

test('a one-hop in the right direction carries its condition and basis',async()=>{
  const {searchEvidence}=await load()
  const out=ok(searchEvidence({keys:['DP-K02-R19-01'],direction:'OUT'},PLENTY))
  assert.equal(out.complete,true)
  const edge=out.hits.find(h=>h.surface==='edges'&&h.id==='pilot-references.json#relations[0]')
  assert.deepEqual([edge.from,edge.predicate,edge.to,edge.when,edge.qualification,edge.basis],
    ['DP-K02-R19-01','CONTEXT_FOR','DP-K03-R19-01','需将架构边界具体化为实现候选','CANDIDATE_NAVIGATION',['DP-K02-R19-01','DP-K03-R19-01']])
  assert.equal(edge.via,undefined,'the edge itself is the evidence')
  const reached=out.hits.find(h=>h.surface==='keys'&&h.key==='DP-K03-R19-01')
  assert.deepEqual(reached.via,[{relationId:'pilot-references.json#relations[0]',direction:'OUT',from:'DP-K02-R19-01',predicate:'CONTEXT_FOR',to:'DP-K03-R19-01'}])
  assert.ok(out.counterexamples.some(c=>c.forHit===reached.id),'a reached key brings its own limit')
  // The opposite direction is a different question and returns different edges.
  const inwards=ok(searchEvidence({keys:['DP-K02-R19-01'],direction:'IN'},PLENTY))
  const outs=out.hits.filter(h=>h.surface==='edges').map(h=>h.id),ins=inwards.hits.filter(h=>h.surface==='edges').map(h=>h.id)
  assert.ok(ins.includes('pilot-references.json#relations[1]')&&!outs.includes('pilot-references.json#relations[1]'))
  assert.ok(outs.includes('pilot-references.json#relations[0]')&&!ins.includes('pilot-references.json#relations[0]'))
  for(const hit of inwards.hits.filter(h=>h.surface==='edges'))assert.equal(hit.to,'DP-K02-R19-01')
})

test('a hop that runs out of budget is reported as cut, never as "no relation"',async()=>{
  const {searchEvidence}=await load()
  const cut=ok(searchEvidence({keys:['DP-K02-R19-01'],direction:'OUT'},{maxVisited:68}))
  assert.equal(cut.complete,false)
  assert.deepEqual(cut.visited,{keys:67,titles:0,nodes:0,edges:1})
  assert.ok(cut.truncations.some(t=>t.surface==='edges'&&t.reason==='VISIT_LIMIT'&&t.visited===1&&t.of===86))
  assert.equal(cut.inventory.complete,true)
})

test('terms match literally, in any case, and a broad browse does not navigate',async()=>{
  const {searchEvidence}=await load()
  const result=ok(searchEvidence({terms:['k05.oracle']},PLENTY))
  assert.ok(result.hits.some(h=>h.surface==='keys'&&h.key==='K05.ORACLE'))
  assert.equal(result.hits.every(h=>JSON.stringify(h).toLowerCase().includes('k05.oracle')),true,'a dot is a dot, not a wildcard')
  const browse=ok(searchEvidence({owners:['K02']},PLENTY))
  assert.equal(browse.visited.edges,0)
  assert.equal(browse.hits.some(h=>h.surface==='edges'),false)
})
