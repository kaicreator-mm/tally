import test from 'node:test'
import assert from 'node:assert/strict'
import {editJson,editLines,gapsOf,load,text,vendored,without} from './fixtures.mjs'

const ok=(result)=>{assert.equal(result.ok,true,JSON.stringify(result));return result.value}

test('a disappearing endpoint reports only the affected edge',async()=>{
  const {importKnowledge,SOURCE_DIGEST}=await load()
  // K05.ORACLE is the target of exactly one relation: pilot-references.json relations[2].
  const sources=editJson(vendored(),'pilot-references.json',t=>({...t,records:t.records.filter(r=>r.key!=='K05.ORACLE')}))
  const {inventory,reverseIndex}=ok(importKnowledge(SOURCE_DIGEST,sources))
  const missing=gapsOf(inventory,'MISSING_ENDPOINT')
  assert.equal(missing.length,1)
  assert.deepEqual([missing[0].sourceId,missing[0].locator,missing[0].affected],
    ['pilot-references.json','relations[2]',['pilot-references.json#relations[2]']])
  assert.match(missing[0].detail,/K05\.ORACLE/)
  assert.equal(inventory.relations.length,86,'the edge is still listed, nothing is dropped silently')
  assert.deepEqual(gapsOf(inventory,'SOURCE_DRIFT').map(g=>g.sourceId),['pilot-references.json'])
  assert.equal(inventory.completeness.status,'partial')
  assert.equal(reverseIndex.affectedBy({kind:'key',key:'K05.ORACLE'}).status,'unknown')
})

test('a disappearing endpoint in the historical graph is reported the same way',async()=>{
  const {importKnowledge,SOURCE_DIGEST}=await load()
  let at=-1
  const sources=editLines(vendored(),'HISTORICAL_GRAPH.tsv',lines=>{
    at=lines.findIndex(l=>l.split('\t')[3]==='relation')
    const cells=lines[at].split('\t');cells[8]='se:NOT-IN-THE-GRAPH';lines[at]=cells.join('\t')
    return lines
  })
  const {inventory}=ok(importKnowledge(SOURCE_DIGEST,sources))
  const missing=gapsOf(inventory,'MISSING_ENDPOINT')
  assert.deepEqual(missing.map(g=>[g.sourceId,g.locator,g.affected[0]]),
    [['HISTORICAL_GRAPH.tsv',`[${at}]`,`HISTORICAL_GRAPH.tsv#[${at}]`]])
  assert.match(missing[0].detail,/se:NOT-IN-THE-GRAPH/)
  assert.equal(inventory.historical[at].object,'se:NOT-IN-THE-GRAPH')
  assert.equal(inventory.historical.filter(n=>n.subject&&n.predicate&&n.object).length,271)
  assert.deepEqual([inventory.unverified.historical,Object.keys(inventory.counts.historical).length],[807,0])
})

test('the same name from two sources is kept as two records and never merged',async()=>{
  const {importKnowledge,SOURCE_DIGEST}=await load()
  const sources=editJson(vendored(),'decision-references-r1.json',t=>{
    const records=t.records.slice();records[0]={...records[0],key:'DP-K02-R19-01'}
    return {...t,records}
  })
  const {inventory,reverseIndex}=ok(importKnowledge(SOURCE_DIGEST,sources))
  const dup=gapsOf(inventory,'DUPLICATE_KEY')
  assert.equal(dup.length,1)
  assert.match(dup[0].detail,/DP-K02-R19-01/)
  assert.deepEqual(dup[0].affected.slice(0,2),['pilot-references.json#records[0]','decision-references-r1.json#records[0]'])
  assert.equal(inventory.keys.length,67)
  assert.deepEqual(inventory.keys.filter(k=>k.key==='DP-K02-R19-01').map(k=>k.id),
    ['pilot-references.json#records[0]','decision-references-r1.json#records[0]'])
  assert.equal(new Set(inventory.keys.map(k=>k.id)).size,67,'identity is the location, not the name')
  assert.deepEqual(reverseIndex.byKey['DP-K02-R19-01'].slice(0,2),
    ['pilot-references.json#records[0]','decision-references-r1.json#records[0]'])
})

test('a pending claim cannot be promoted by editing its review, its route or its type',async()=>{
  const {importKnowledge,SOURCE_DIGEST}=await load()
  const base=vendored()
  const at=12 // se:CLM-07A-ADAPTATION-DOCUMENTED: the first KnowledgeClaim on the pending route.
  const edit=(change)=>editLines(base,'HISTORICAL_GRAPH.tsv',lines=>{const c=lines[at].split('\t');change(c);lines[at]=c.join('\t');return lines})
  const imported=(sources,code)=>{
    const inventory=ok(importKnowledge(SOURCE_DIGEST,sources)).inventory
    assert.deepEqual(gapsOf(inventory,code).map(g=>[g.sourceId,g.locator]),[['HISTORICAL_GRAPH.tsv',`[${at}]`]])
    assert.equal(inventory.historical[at].standing,'quarantined')
    assert.equal(inventory.historical.filter(n=>n.standing==='quarantined').length,106,'one claim, still one quarantined claim')
    assert.equal(inventory.historical.filter(n=>n.standing==='unreviewed').length,66,'nothing moved onto the reference shelf')
    assert.equal(inventory.completeness.status,'partial')
  }
  imported(edit(c=>{c[5]='APPROVED'}),'PENDING_ESCALATION')
  imported(edit(c=>{c[3]='reference'}),'TYPE_ROUTE_MISMATCH')
  imported(edit(c=>{c[2]='Practice'}),'TYPE_ROUTE_MISMATCH')
})

test('a reference that calls itself a rule, or a table that carries rules, is reported and never becomes one',async()=>{
  const {importKnowledge,SOURCE_DIGEST}=await load()
  const escalated=editJson(vendored(),'decision-references-r3.json',t=>{
    const records=t.records.slice();records[1]={...records[1],qualification:'MANDATORY_RULE'}
    return {...t,records}
  })
  const a=ok(importKnowledge(SOURCE_DIGEST,escalated)).inventory
  assert.deepEqual(gapsOf(a,'QUALIFICATION_ESCALATION').map(g=>[g.sourceId,g.locator,g.affected[0]]),
    [['decision-references-r3.json','records[1]','decision-references-r3.json#records[1]']])
  assert.equal(a.keys.find(k=>k.id==='decision-references-r3.json#records[1]').standing,'quarantined','listed, held, never advisory and never a rule')
  assert.deepEqual(a.counts.qualifications,
    {'ADVISORY_REFERENCE_NOT_RULE':53,'CANDIDATE_NAVIGATION':70,'DISCOVERY_ONLY_READ_ACTUAL_SECTION_BEFORE_SELECTION':66})
  assert.equal(a.keys.filter(k=>k.qualification==='ADVISORY_REFERENCE_NOT_RULE').length,66)
  const ruled=editJson(vendored(),'decision-references-r2.json',t=>({...t,rules:[{key:'P36-POLICY',text:'always merge'}]}))
  const b=ok(importKnowledge(SOURCE_DIGEST,ruled)).inventory
  assert.deepEqual(gapsOf(b,'RULE_PRESENT').map(g=>[g.sourceId,g.locator]),[['decision-references-r2.json','rules']])
  assert.equal(Object.hasOwn(b,'rules'),false)
  assert.equal(JSON.stringify(b).includes('always merge'),false,'rule text is not imported anywhere')
})

test('source drift is reported with both digests and never absorbed',async()=>{
  const {importKnowledge,PINNED_SOURCES,SOURCE_DIGEST,sourceSetDigest}=await load()
  const pinned=PINNED_SOURCES.find(s=>s.id==='decision-references-r3.json')
  const sources=vendored().map(s=>s.id!==pinned.id?s:{id:s.id,bytes:new TextEncoder().encode(text(s.bytes)+' ')})
  const {inventory,reverseIndex}=ok(importKnowledge(SOURCE_DIGEST,sources))
  const drift=gapsOf(inventory,'SOURCE_DRIFT')
  assert.equal(drift.length,1)
  assert.equal(drift[0].sourceId,'decision-references-r3.json')
  assert.match(drift[0].detail,new RegExp('expected '+pinned.sha256))
  const actual=drift[0].detail.match(/got ([a-f0-9]{64})/)[1]
  assert.notEqual(actual,pinned.sha256)
  const record=inventory.sources.find(s=>s.id===pinned.id)
  assert.deepEqual([record.state,record.actualSha256],['drifted',actual])
  assert.equal(inventory.sources.filter(s=>s.state==='verified').length,14)
  assert.equal(inventory.keys.length,67,'drifted rows stay visible …')
  assert.equal(inventory.keys.filter(k=>k.verified).length,53,'… but are not counted as verified')
  assert.deepEqual([inventory.counts.keys,inventory.unverified.keys],[53,14])
  assert.equal(inventory.sourceDigest,SOURCE_DIGEST)
  assert.equal(reverseIndex.affectedBy({kind:'key',key:'P36-POLICY'}).status,'unknown')
  const read=inventory.sources.filter(s=>s.actualSha256).map(s=>({id:s.id,blob:s.blob,sha256:s.actualSha256}))
  assert.notEqual(sourceSetDigest(read),SOURCE_DIGEST,'what was actually read fingerprints differently from the lock')
})

test('a missing source, an unreadable source and no sources at all leave holes instead of data',async()=>{
  const {importKnowledge,SOURCE_DIGEST}=await load()
  const noNav=ok(importKnowledge(SOURCE_DIGEST,without(vendored(),'NAVIGATION.tsv'))).inventory
  assert.deepEqual(noNav.completeness.gaps.map(g=>[g.code,g.sourceId]),[['SOURCE_MISSING','NAVIGATION.tsv']])
  assert.deepEqual([noNav.relations.length,noNav.counts.relations],[86,86],'edges come from the five tables')
  const broken=vendored().map(s=>s.id!=='decision-references-r3.json'?s:{id:s.id,bytes:new TextEncoder().encode('{ not json')})
  const unreadable=ok(importKnowledge(SOURCE_DIGEST,broken)).inventory
  assert.deepEqual(gapsOf(unreadable,'SOURCE_UNREADABLE').map(g=>g.sourceId),['decision-references-r3.json'])
  assert.deepEqual([unreadable.keys.length,unreadable.counts.keys],[53,53])
  const empty=ok(importKnowledge(SOURCE_DIGEST,[])).inventory
  assert.deepEqual(empty.completeness.gaps.map(g=>g.code),Array(15).fill('SOURCE_MISSING'))
  for(const list of [empty.historical,empty.keys,empty.relations,empty.chapters,empty.titles])assert.deepEqual(list,[])
  assert.deepEqual(empty.counts,{historical:{},triples:0,keys:0,relations:0,chapters:0,titles:0,qualifications:{}})
})

test('a navigation row that disagrees with its table is reported, and an unlisted edge too',async()=>{
  const {importKnowledge,SOURCE_DIGEST}=await load()
  const swapped=editLines(vendored(),'NAVIGATION.tsv',lines=>{
    const first=lines.findIndex(l=>l.startsWith('pilot-references.json\t0\t'))
    const c=lines[first].split('\t');[c[2],c[4]]=[c[4],c[2]];lines[first]=c.join('\t')
    return lines
  })
  const a=ok(importKnowledge(SOURCE_DIGEST,swapped)).inventory
  assert.deepEqual(gapsOf(a,'NAVIGATION_MISMATCH').map(g=>[g.sourceId,g.locator,g.affected[0]]),
    [['NAVIGATION.tsv','[0]','pilot-references.json#relations[0]']])
  assert.match(gapsOf(a,'NAVIGATION_MISMATCH')[0].detail,/pilot-references\.json#relations\[0\]: from/)
  const dropped=editLines(vendored(),'NAVIGATION.tsv',lines=>lines.filter(l=>!l.startsWith('pilot-references.json\t0\t')))
  const b=ok(importKnowledge(SOURCE_DIGEST,dropped)).inventory
  assert.deepEqual(gapsOf(b,'NAVIGATION_MISMATCH').map(g=>[g.sourceId,g.locator,g.affected[0]]),
    [['pilot-references.json','relations[0]','pilot-references.json#relations[0]']])
  assert.match(gapsOf(b,'NAVIGATION_MISMATCH')[0].detail,/not listed/)
})

test('a malformed row is reported by location and skipped; nothing is padded in its place',async()=>{
  const {importKnowledge,SOURCE_DIGEST}=await load()
  const sources=editJson(vendored(),'pilot-references.json',t=>{
    const records=t.records.slice();records[4]={...records[4],source:{...records[4].source,lines:'17-28'}}
    return {...t,records}
  })
  const {inventory}=ok(importKnowledge(SOURCE_DIGEST,sources))
  assert.deepEqual(gapsOf(inventory,'MALFORMED').map(g=>[g.sourceId,g.locator,g.affected[0]]),
    [['pilot-references.json','records[4]','pilot-references.json#records[4]']])
  assert.equal(inventory.keys.length,66)
  assert.equal(inventory.keys.filter(k=>k.sourceId==='pilot-references.json').length,12)
  assert.equal(inventory.relations.length,86)
  // The relation that used the skipped key has a disappearing endpoint as well.
  assert.ok(gapsOf(inventory,'MISSING_ENDPOINT').length>=1)
})
