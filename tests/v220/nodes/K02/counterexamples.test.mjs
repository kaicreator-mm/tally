import test from 'node:test'
import assert from 'node:assert/strict'
import {PLENTY,load,loadImport,ok,vendored} from './fixtures.mjs'
import {editJson} from '../K01/fixtures.mjs'

const K02='DP-K02-R19-01',K02_ID='pilot-references.json#records[0]'

test('counterexamples come from the inventory: leaving one out of the request changes nothing',async()=>{
  const {searchEvidence}=await load()
  const explicit=ok(searchEvidence({keys:[K02,'P36-EFFECT'],direction:'OUT'},PLENTY))
  const omitted=ok(searchEvidence({keys:[K02],direction:'OUT'},PLENTY))
  const limits=(result)=>result.counterexamples.filter(c=>c.forHit===K02_ID)
  assert.ok(limits(explicit).length>=1)
  assert.deepEqual(limits(omitted),limits(explicit))
  const {importKnowledge,SOURCE_DIGEST}=await loadImport()
  const record=ok(importKnowledge(SOURCE_DIGEST)).inventory.keys.find(k=>k.key===K02)
  assert.deepEqual(limits(explicit),[{forHit:K02_ID,text:record.counterexampleOrLimit,source:record.source}])
  assert.deepEqual(explicit.hits.find(h=>h.id===K02_ID).standing,omitted.hits.find(h=>h.id===K02_ID).standing)
})

test('every key hit brings its limit with the location of the original text; every title hit brings the discovery limit',async()=>{
  const {searchEvidence}=await load()
  const result=ok(searchEvidence({owners:['K05']},PLENTY))
  const keys=result.hits.filter(h=>h.surface==='keys')
  assert.ok(keys.length>=1)
  for(const hit of keys) {
    const limits=result.counterexamples.filter(c=>c.forHit===hit.id)
    assert.ok(limits.length>=1,hit.id)
    for(const limit of limits){assert.equal(limit.text.trim()!=='',true);assert.deepEqual(limit.source,hit.source)}
  }
  const titles=result.hits.filter(h=>h.surface==='titles')
  assert.ok(titles.length>=1)
  for(const hit of titles)
    assert.deepEqual(result.counterexamples.filter(c=>c.forHit===hit.id).map(c=>c.text),['DISCOVERY_ONLY_READ_ACTUAL_SECTION_BEFORE_SELECTION'])
  assert.equal(result.counterexamples.every(c=>result.hits.some(h=>h.id===c.forHit)),true,'a limit always belongs to a hit')
})

test('a record held for review is never a hit, and the search says why it is incomplete',async()=>{
  const {searchEvidence}=await load()
  const {importKnowledge,SOURCE_DIGEST}=await loadImport()
  const heldId='decision-references-r3.json#records[1]'
  const sources=editJson(vendored(),'decision-references-r3.json',t=>{
    const records=t.records.slice();records[1]={...records[1],qualification:'MANDATORY_RULE'}
    return {...t,records}
  })
  const inventory=ok(importKnowledge(SOURCE_DIGEST,sources))
  const owner=inventory.inventory.keys.find(k=>k.id===heldId).owner
  const result=ok(searchEvidence({owners:[owner],keys:[inventory.inventory.keys.find(k=>k.id===heldId).key]},PLENTY,{inventory}))
  assert.equal(result.hits.some(h=>h.id===heldId),false)
  assert.equal(result.counterexamples.some(c=>c.forHit===heldId),false)
  assert.deepEqual([result.complete,result.inventory.gaps],[false,['SOURCE_DRIFT','QUALIFICATION_ESCALATION']])
})

test('nothing in a hit outranks what the sources say',async()=>{
  const {searchEvidence}=await load()
  const result=ok(searchEvidence({terms:['policy']},PLENTY))
  assert.ok(result.hits.length>=1)
  for(const hit of result.hits) {
    const allowed=hit.surface==='keys'?['advisory']:hit.surface==='titles'?['discovery']:hit.surface==='edges'?['navigation']
      :['provenance','lookup','triple','unreviewed','missing','candidate']
    assert.ok(allowed.includes(hit.standing),hit.id+' '+hit.standing)
    if(hit.surface==='keys')assert.equal(hit.qualification,'ADVISORY_REFERENCE_NOT_RULE')
    if(hit.surface==='edges')assert.equal(hit.qualification,'CANDIDATE_NAVIGATION')
  }
})
