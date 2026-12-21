// The evidence of a bounded search (K02): what it vouches for, what it cannot say, and what travels along.
import test from 'node:test'
import assert from 'node:assert/strict'
import {EMPTY,READINGS,baseline,failure,load,ok,refused,search} from './fixtures.mjs'

const KEY='P36-EXPORT'
const LOOK={maxVisited:5000}
const found=async(question,look=LOOK)=>{
  const {searchEvidence}=await search()
    const result=searchEvidence(question,look)
  assert.equal(result.ok,true,JSON.stringify(result))
  return result.value
}
const citing=(key)=>READINGS.map(reading=>({...reading,citations:[{kind:'key',key}]}))

test('a cited knowledge key is confirmed by a complete K02 search, with its place and the limit its source attaches',async()=>{
  const {deriveCriteria}=await load()
  const facts=await found({terms:['export'],surfaces:['keys']})
  assert.equal(facts.complete,true)
  const readings=READINGS.map(reading=>({...reading,citations:[...reading.citations,{kind:'key',key:KEY}]}))
  const draft=ok(deriveCriteria(failure(),baseline({readings}),facts))
  assert.deepEqual(draft.gaps,[])
  assert.equal(draft.status,'clarification')
  const {criterion}=draft.questions[0].options[0]
  const [record]=criterion.proofs.filter(proof=>proof.kind==='key')
  const hit=facts.hits.find(hit=>hit.key===KEY)
  assert.deepEqual([record.key,record.hit,record.source.path,record.source.blob],
    [KEY,hit.id,hit.source.path,hit.source.blob])
  // The limits of the records nobody cited stay behind.
  assert.deepEqual(criterion.counterexamples,facts.counterexamples.filter(limit=>limit.forHit===hit.id))
  assert.ok(criterion.counterexamples.length>0&&criterion.counterexamples.length<facts.counterexamples.length)
})

test('the same key, absent from a complete search, vouches for nothing',async()=>{
  const {deriveCriteria}=await load()
  const facts=await found({keys:['P36-NOWHERE'],surfaces:['keys']})
  assert.deepEqual([facts.hits.length,facts.complete],[0,true])
  const readings=[{...READINGS[0],citations:[{kind:'key',key:'P36-NOWHERE'}]},READINGS[1],READINGS[2]]
  const draft=ok(deriveCriteria(failure(),baseline({readings}),facts))
  assert.deepEqual(draft.excluded,[{reading:'export.file/snapshot',by:'unfounded'},
    {reading:'export.file/mixed',by:'rule',rule:'one-scope'}])
  assert.deepEqual(draft.gaps,[{code:'SOURCE_UNCONFIRMED',about:'P36-NOWHERE',detail:'检索没有返回这条带出处、已核实的记录。'}])
  assert.equal(draft.status,'blocked')
})

test('a cut search leaves the requirement blocked: a key it did not return is not read as "nothing there"',async()=>{
  const {deriveCriteria}=await load()
  // The same question, cut short after two visits.
  const cut=await found({terms:['export']},{maxVisited:2})
  assert.equal(cut.complete,false)
  const draft=ok(deriveCriteria(failure(),baseline({readings:citing('P36-NOWHERE')}),cut))
  assert.deepEqual(draft.gaps.map(gap=>gap.code),['EVIDENCE_INCOMPLETE'])
  // Not returned by a cut search is not the same as not there.
  assert.deepEqual(draft.excluded.map(item=>item.by),['unconfirmed','unconfirmed','rule'])
  assert.equal(draft.status,'blocked')
})

test('a hit that was not verified, or that says not where it sits, vouches for nothing',async()=>{
  const {deriveCriteria}=await load()
  const place={path:'docs/x.md',blob:'f'.repeat(40),lines:[3,9]}
  const hit={id:'pilot-references.json#records[0]',verified:true,standing:'advisory',text:'x',key:'K-X',source:place}
  for(const hits of [[{...hit,verified:false}],[{...hit,source:undefined}],[{...hit,source:{path:'docs/x.md',blob:''}}]]){
    const draft=ok(deriveCriteria(failure(),baseline({readings:citing('K-X')}),{hits,counterexamples:[],complete:true}))
    // The rule keeps its own source, so the reading it rules out is still out.
    assert.deepEqual(draft.excluded.map(item=>item.by),['unfounded','unfounded','rule'])
    assert.deepEqual(draft.gaps.map(gap=>gap.code),['SOURCE_UNCONFIRMED'])
    assert.equal(draft.status,'blocked')
  }
  // Next to a verified hit of the same key, the unverified one adds nothing and takes nothing away.
  const verified={...hit,id:'another'}
  const both={hits:[{...hit,verified:false},verified],complete:true,
    counterexamples:[{forHit:'another',text:'READY不等于交付授权',source:place},{forHit:hit.id,text:'未核实记录的限度'}]}
  const draft=ok(deriveCriteria(failure(),baseline({readings:citing('K-X')}),both))
  assert.deepEqual([draft.excluded,draft.gaps,draft.status],
    [[{reading:'export.file/mixed',by:'rule',rule:'one-scope'}],[],'clarification'])
  assert.deepEqual(draft.questions[0].options[0].criterion.counterexamples,[{forHit:'another',text:'READY不等于交付授权',source:place}])
})

test('facts are read as K02 returns them, and nothing else passes as facts',async()=>{
  const {deriveCriteria}=await load()
  refused(deriveCriteria(failure(),baseline(),null),'facts')
  refused(deriveCriteria(failure(),baseline(),{hits:[],counterexamples:[]}),'facts.complete')
  refused(deriveCriteria(failure(),baseline(),{...EMPTY,verdict:'pass'}),'facts')
  refused(deriveCriteria(failure(),baseline(),{hits:[{id:'h',text:'x'}],counterexamples:[],complete:true}),'facts.hits[0]')
  refused(deriveCriteria(failure(),baseline(),{hits:[],counterexamples:[{forHit:'h'}],complete:true}),'facts.counterexamples[0]')
  // K02's own result passes exactly as it is.
  const facts=await found({keys:[KEY],surfaces:['keys']})
  assert.equal(deriveCriteria(failure(),baseline({readings:citing(KEY)}),facts).ok,true)
})
