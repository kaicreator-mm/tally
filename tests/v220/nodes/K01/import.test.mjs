import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {editLines,load,recordId,tsv,vendored,without} from './fixtures.mjs'

const ok=(result)=>{assert.equal(result.ok,true,JSON.stringify(result));return result.value}
const fresh=async()=>{const m=await load();return ok(m.importKnowledge(m.SOURCE_DIGEST))}
// The disposition follows the node type (L2_KNOWLEDGE_CONVERSION §1), written here independently of the importer.
const ROUTE_OF_TYPE={Source:'origin',SourceLocator:'origin',Evidence:'origin',KnowledgeClaim:'pending',Domain:'index',Subdomain:'index',
  KnowledgeGraph:'index',TaxonomyView:'index',TaxonomyNode:'index',Concept:'index',RelationshipAssertion:'relation',Principle:'reference',
  Practice:'reference',Pattern:'reference',AntiPattern:'reference',Case:'reference',CoverageGap:'gap',DecisionModel:'decision'}
const STANDING_OF_ROUTE={origin:'provenance',pending:'quarantined',index:'lookup',relation:'triple',reference:'unreviewed',gap:'missing',decision:'candidate'}
const K02_DOC='docs/versions/v2.1.2/software-engineering-knowledge/K02/advanced-engineering-abstraction-boundaries-and-variation-r19.md'

test('the pinned snapshot imports complete: fifteen verified sources and no gap',async()=>{
  const {inventory}=await fresh()
  assert.equal(inventory.sources.length,15)
  assert.equal(inventory.sources.every(s=>s.state==='verified'),true)
  assert.deepEqual(inventory.completeness,{status:'complete'})
  assert.equal(Object.hasOwn(inventory,'gaps'),false,'a complete inventory carries no gap list to misread')
})

test('807 historical dispositions, reconciled row by row with the vendored table',async()=>{
  const {inventory}=await fresh()
  const rows=tsv(vendored().find(s=>s.id==='HISTORICAL_GRAPH.tsv').bytes)
  assert.equal(rows.length,807)
  assert.equal(inventory.historical.length,807)
  rows.forEach((cells,i)=>{
    const node=inventory.historical[i]
    assert.deepEqual([node.id,node.index,node.nodeId,node.type,node.route,node.lifecycle,node.review,node.subject,node.predicate,node.object],
      [`HISTORICAL_GRAPH.tsv#[${i}]`,i,cells[1],cells[2],cells[3],cells[4],cells[5],cells[6],cells[7],cells[8]])
    assert.deepEqual([node.sourceId,node.verified],['HISTORICAL_GRAPH.tsv',true])
  })
  assert.deepEqual(inventory.counts.historical,{relation:271,origin:238,pending:106,index:86,reference:66,gap:29,decision:11})
})

test('271 triples and 106 pending claims; the disposition follows the type and nothing is promoted',async()=>{
  const {inventory}=await fresh()
  const triples=inventory.historical.filter(n=>n.subject&&n.predicate&&n.object)
  assert.equal(triples.length,271)
  assert.equal(inventory.counts.triples,271)
  assert.equal(triples.every(n=>n.type==='RelationshipAssertion'&&n.standing==='triple'),true)
  const pending=inventory.historical.filter(n=>n.review==='PENDING')
  assert.equal(pending.length,106)
  assert.equal(pending.every(n=>n.type==='KnowledgeClaim'&&n.route==='pending'&&n.standing==='quarantined'),true)
  for(const node of inventory.historical)assert.equal(node.standing,STANDING_OF_ROUTE[ROUTE_OF_TYPE[node.type]],node.id)
  const standing={}
  for(const node of inventory.historical)standing[node.standing]=(standing[node.standing]||0)+1
  assert.deepEqual(standing,{triple:271,provenance:238,quarantined:106,lookup:86,unreviewed:66,missing:29,candidate:11})
  assert.equal(new Set(inventory.historical.map(n=>n.nodeId)).size,807)
})

test('67 reference keys with location and qualification, 86 navigation edges with condition and basis',async()=>{
  const {inventory}=await fresh()
  assert.equal(inventory.keys.length,67)
  assert.equal(new Set(inventory.keys.map(k=>k.key)).size,67)
  for(const key of inventory.keys) {
    assert.equal(key.qualification,'ADVISORY_REFERENCE_NOT_RULE',key.key)
    assert.equal(key.standing,'advisory')
    assert.match(key.source.path,/^docs\//)
    assert.match(key.source.blob,/^[a-f0-9]{40}$/)
    assert.ok(key.source.lines[0]>=1&&key.source.lines[0]<=key.source.lines[1],key.key)
    assert.equal(key.id,`${key.sourceId}#records[${key.index}]`)
  }
  const nav=tsv(vendored().find(s=>s.id==='NAVIGATION.tsv').bytes)
  assert.equal(inventory.relations.length,86)
  assert.equal(nav.length,86)
  for(const [file,index,from,predicate,to,when,qualification,basis] of nav) {
    const edge=inventory.relations.find(r=>r.sourceId===file&&r.index===Number(index))
    assert.deepEqual([edge.id,edge.from,edge.predicate,edge.to,edge.when,edge.qualification,edge.basis],
      [`${file}#relations[${index}]`,from,predicate,to,when,qualification,JSON.parse(basis)])
    assert.equal(edge.standing,'navigation')
  }
  assert.deepEqual(inventory.counts.qualifications,
    {'ADVISORY_REFERENCE_NOT_RULE':67,'CANDIDATE_NAVIGATION':86,'DISCOVERY_ONLY_READ_ACTUAL_SECTION_BEFORE_SELECTION':66})
  assert.deepEqual([inventory.counts.keys,inventory.counts.relations,inventory.unverified.keys,inventory.unverified.relations],[67,86,0,0])
})

test('66 chapters and 360 titles stay discovery material pointing at their own source',async()=>{
  const {inventory}=await fresh()
  assert.equal(inventory.chapters.length,66)
  assert.equal(new Set(inventory.chapters.map(c=>c.chapter)).size,66)
  assert.equal(inventory.titles.length,360)
  for(const title of inventory.titles) {
    const chapter=inventory.chapters.find(c=>c.id===title.chapterId)
    assert.deepEqual(title.source,chapter.source)
    assert.equal(title.id,`${title.chapterId}.headings[${inventory.chapters.find(c=>c.id===title.chapterId).titles.indexOf(title.id)}]`)
    assert.deepEqual([title.verified,title.standing],[true,'discovery'])
  }
  assert.equal(inventory.chapters.every(c=>c.qualification==='DISCOVERY_ONLY_READ_ACTUAL_SECTION_BEFORE_SELECTION'),true)
  assert.deepEqual([inventory.counts.chapters,inventory.counts.titles],[66,360])
  const owners=new Set([...inventory.keys.map(k=>k.owner),...inventory.chapters.flatMap(c=>c.ownersFromIndex)])
  assert.deepEqual([...owners].sort(),Array.from({length:11},(_,i)=>'K'+String(i+1).padStart(2,'0')))
})

test('the same text from two sources stays two records: titles, and historical ids versus reference keys',async()=>{
  const {importKnowledge,SOURCE_DIGEST}=await load()
  const {inventory}=await fresh()
  const sameTitle=inventory.titles.filter(t=>t.heading==='7. 来源')
  assert.equal(sameTitle.length,2)
  assert.equal(new Set(sameTitle.map(t=>t.chapterId)).size,2)
  assert.notEqual(sameTitle[0].source.blob,sameTitle[1].source.blob)
  const historicalIds=new Set(inventory.historical.map(n=>n.nodeId)),keys=new Set(inventory.keys.map(k=>k.key))
  assert.equal([...historicalIds].filter(id=>keys.has(id)).length,0)
  // Give a historical row the exact text of a reference key: it still belongs to the historical namespace only.
  const sources=editLines(vendored(),'HISTORICAL_GRAPH.tsv',lines=>{const c=lines[0].split('\t');c[1]='DP-K02-R19-01';lines[0]=c.join('\t');return lines})
  const {inventory:edited,reverseIndex}=ok(importKnowledge(SOURCE_DIGEST,sources))
  assert.equal(edited.historical[0].nodeId,'DP-K02-R19-01')
  assert.equal(edited.keys.filter(k=>k.key==='DP-K02-R19-01').length,1)
  assert.equal(reverseIndex.byKey['DP-K02-R19-01'].some(id=>id.startsWith('HISTORICAL_GRAPH.tsv')),false)
})

test('importing the same digest twice is idempotent',async()=>{
  const first=await fresh(),second=await fresh()
  assert.deepEqual(second.inventory,first.inventory)
  assert.deepEqual(second.reverseIndex.byKey,first.reverseIndex.byKey)
  assert.deepEqual(second.reverseIndex.byBlob,first.reverseIndex.byBlob)
  assert.deepEqual(second.reverseIndex.bySource,first.reverseIndex.bySource)
  assert.equal(JSON.stringify(second.inventory),JSON.stringify(first.inventory))
})

test('the source digest is derived from the pinned set, and the vendored bytes reproduce every pin',async()=>{
  const {PINNED_SOURCES,SOURCE_DIGEST,sourceSetDigest}=await load()
  const vend=vendored()
  assert.equal(PINNED_SOURCES.length,15)
  assert.equal(new Set(PINNED_SOURCES.map(s=>s.id)).size,15)
  assert.deepEqual([...PINNED_SOURCES.map(s=>s.id)].sort(),vend.map(s=>s.id))
  for(const pin of PINNED_SOURCES) {
    const bytes=vend.find(s=>s.id===pin.id).bytes
    assert.equal(createHash('sha256').update(bytes).digest('hex'),pin.sha256,pin.id)
    assert.equal(createHash('sha1').update(`blob ${bytes.byteLength}\0`).update(bytes).digest('hex'),pin.blob,pin.id)
  }
  assert.equal(SOURCE_DIGEST,sourceSetDigest(PINNED_SOURCES))
  assert.equal(sourceSetDigest([...PINNED_SOURCES].reverse()),SOURCE_DIGEST,'the set digest does not depend on input order')
})

test('a wrong source digest, an unknown source or a repeated source is refused as an A02 problem',async()=>{
  const {SOURCE_DIGEST,importKnowledge}=await load()
  const refused=(result,path)=>assert.deepEqual(result,{ok:false,error:{code:'INVALID_INPUT',path,retryable:false}})
  refused(importKnowledge('0'.repeat(64)),'sourceDigest')
  refused(importKnowledge(SOURCE_DIGEST.toUpperCase()),'sourceDigest')
  refused(importKnowledge(SOURCE_DIGEST.slice(0,39)),'sourceDigest')
  refused(importKnowledge(SOURCE_DIGEST,[...vendored(),{id:'extra.json',bytes:new Uint8Array()}]),'sources[15].id')
  refused(importKnowledge(SOURCE_DIGEST,[...vendored(),vendored()[0]]),'sources[15].id')
  refused(importKnowledge(SOURCE_DIGEST,[...without(vendored(),'pilot-references.json'),{id:'pilot-references.json'}]),'sources[14].bytes')
})

test('the reverse index names every user of a key, a document and an import source',async()=>{
  const {inventory,reverseIndex}=await fresh()
  assert.deepEqual(reverseIndex.byKey['DP-K02-R19-01'],
    ['pilot-references.json#records[0]','pilot-references.json#relations[0]','pilot-references.json#relations[1]',
      'decision-references-r2.json#relations[0]'])
  const oracle=recordId(vendored(),'pilot-references.json','K05.ORACLE')
  assert.deepEqual(reverseIndex.byKey['K05.ORACLE'],[oracle,'pilot-references.json#relations[2]'])
  assert.equal(Object.keys(reverseIndex.byKey).length,67)
  const there=inventory.keys.filter(k=>k.source.path===K02_DOC)
  assert.equal(there.length,3)
  for(const key of there)assert.ok(reverseIndex.byBlob[key.source.blob].includes(key.id))
  const own=[...inventory.keys,...inventory.relations].filter(i=>i.sourceId==='decision-references-r4.json').map(i=>k2(i))
  assert.deepEqual([...reverseIndex.bySource['decision-references-r4.json']].sort(),own.sort())
  assert.equal(reverseIndex.bySource['HISTORICAL_GRAPH.tsv'].length,807)
  assert.equal(reverseIndex.bySource['chapter-discovery-01.json'].length,12+85)
  assert.deepEqual(reverseIndex.affectedBy({kind:'key',key:'K05.ORACLE'}),{status:'known',items:[oracle,'pilot-references.json#relations[2]']})
  assert.deepEqual(reverseIndex.affectedBy({kind:'key',key:'NO-SUCH-KEY'}),{status:'known',items:[]})
  const doc=reverseIndex.affectedBy({kind:'blob',blob:there[0].source.blob})
  const users=inventory.relations.filter(r=>there.some(k=>[r.from,r.to,...r.basis].includes(k.key))).map(k2)
  assert.deepEqual(doc,{status:'known',items:[...there.map(k2),...users]})
})
const k2=(item)=>item.id

test('a changed source marks its users for re-check; an incomplete index never claims "no impact"',async()=>{
  const {importKnowledge,SOURCE_DIGEST}=await load()
  const {inventory,reverseIndex}=await fresh()
  const pilot=reverseIndex.affectedBy({kind:'source',sourceId:'pilot-references.json'})
  const own=[...inventory.keys,...inventory.relations].filter(i=>i.sourceId==='pilot-references.json').map(k2)
  const pilotKeys=new Set(inventory.keys.filter(k=>k.sourceId==='pilot-references.json').map(k=>k.key))
  const users=inventory.relations.filter(r=>r.sourceId!=='pilot-references.json'&&[r.from,r.to,...r.basis].some(key=>pilotKeys.has(key))).map(k2)
  assert.deepEqual(pilot,{status:'known',items:[...own,...users]})
  assert.deepEqual([own.length,users.includes('decision-references-r2.json#relations[0]')],[25,true])
  const partial=ok(importKnowledge(SOURCE_DIGEST,without(vendored(),'decision-references-r2.json'))).reverseIndex
  for(const target of [{kind:'source',sourceId:'decision-references-r1.json'},{kind:'key',key:'DP-K02-R19-01'},{kind:'key',key:'NO-SUCH-KEY'}]) {
    const affected=partial.affectedBy(target)
    assert.equal(affected.status,'unknown')
    assert.match(affected.reason,/SOURCE_MISSING/)
  }
})

test('review: unknown names in reverse lookup do not inherit JS object properties',async()=>{
  const {reverseIndex}=await fresh()
  for(const key of ['toString','constructor','__proto__'])
    assert.deepEqual(reverseIndex.affectedBy({kind:'key',key}),{status:'known',items:[]})
})
