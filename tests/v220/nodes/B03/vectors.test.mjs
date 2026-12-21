// The verification vectors of PRE_FREEZE, one assertion per vector and per branch.
import test from 'node:test'
import assert from 'node:assert/strict'
import {CANDIDATE,HEX,failed,fix,load,notRun,ok,passing,passed,receipt,required,searchFor,states,observations}
  from './fixtures.mjs'

test('a conflict the host holds decides, whether the request keeps it or leaves it out',async()=>{
  const {classifyEvidence}=await load()
  const held=[...passing().held,
    failed('rec-3','export.snapshot',['rows'],{run:'run-9'}),
    notRun('rec-4','export.snapshot',['rows','single-file'],{run:'run-9'})]
  const kept=ok(classifyEvidence(required(),observations(held,{claimed:held})))
  const leftOut=ok(classifyEvidence(required(),observations(held,{claimed:passing().held})))
  for(const verdict of [kept,leftOut]){
    assert.equal(verdict.outcome,'NOT_PASSED')
    assert.equal(verdict.matrix.find(row=>row.atom==='rows').state,'CONFLICT')
  }
})

test('no contract: the gap is named, and nothing passes whatever the receipts say',async()=>{
  const {classifyEvidence}=await load()
  const verdict=ok(classifyEvidence(required({contract:null}),passing()))
  assert.deepEqual(verdict.blocking.gaps.map(gap=>gap.code),['NO_CONTRACT'])
  assert.equal(verdict.outcome,'NOT_PASSED')
})

test('a source text that is not what the record says is a named gap',async()=>{
  const {classifyEvidence}=await load()
  const evidence=await searchFor({keys:['P36-EXPORT'],surfaces:['keys']})
  const [hit]=evidence.hits.filter(item=>item.key==='P36-EXPORT')
  const obligations=(text)=>[{id:'export.snapshot',atoms:['rows'],source:{kind:'key',key:'P36-EXPORT',text}}]
  const held=[passed('rec-1','export.snapshot',['rows'])]
  const mismatch=ok(classifyEvidence(required({obligations:obligations('改写过的说法'),evidence}),observations(held)))
  assert.deepEqual(mismatch.blocking.gaps.map(gap=>[gap.code,gap.about]),[['SOURCE_MISMATCH','export.snapshot']])
  assert.equal(mismatch.outcome,'NOT_PASSED')
  const verbatim=ok(classifyEvidence(required({obligations:obligations(hit.text),evidence}),observations(held)))
  assert.deepEqual([verbatim.outcome,verbatim.blocking],['PASS',{states:[],gaps:[]}])
})

test('an access that was cut is a named gap, on either side of the evidence',async()=>{
  const {classifyEvidence}=await load()
  const obligations=[{id:'export.snapshot',atoms:['rows'],source:{kind:'key',key:'P36-NOWHERE',text:'whatever'}}]
  const cut=await searchFor({terms:['export']},{maxVisited:2})
  assert.equal(cut.complete,false)
  const truncated=ok(classifyEvidence(required({obligations,evidence:cut}),
    observations([passed('rec-1','export.snapshot',['rows'])])))
  assert.deepEqual(truncated.blocking.gaps.map(gap=>gap.code),['EVIDENCE_INCOMPLETE'])
  const pages=ok(classifyEvidence(required(),observations(passing().held,{complete:false})))
  assert.deepEqual(pages.blocking.gaps.map(gap=>gap.code),['PAGES_MISSING'])
  assert.deepEqual([pages.outcome,states(pages)],
    ['NOT_PASSED',[['rows','PASS'],['single-file','PASS'],['bom','PASS'],['crlf','PASS']]])
})

test('a key the complete search did not return confirms nothing',async()=>{
  const {classifyEvidence}=await load()
  const obligations=[{id:'export.snapshot',atoms:['rows'],source:{kind:'key',key:'P36-NOWHERE',text:'whatever'}}]
  const evidence=await searchFor({keys:['P36-NOWHERE'],surfaces:['keys']})
  const verdict=ok(classifyEvidence(required({obligations,evidence}),
    observations([passed('rec-1','export.snapshot',['rows'])])))
  assert.deepEqual(verdict.blocking.gaps.map(gap=>[gap.code,gap.about]),[['SOURCE_UNCONFIRMED','P36-NOWHERE']])
  assert.equal(verdict.outcome,'NOT_PASSED')
  // With no search at all, a cited key is confirmed by nothing either.
  const unsourced=ok(classifyEvidence(required({obligations}),observations([passed('rec-1','export.snapshot',['rows'])])))
  assert.deepEqual(unsourced.blocking.gaps.map(gap=>gap.code),['SOURCE_UNCONFIRMED'])
})

test('the limit a cited record carries travels with the verdict, whoever asks',async()=>{
  const {classifyEvidence}=await load()
  const evidence=await searchFor({terms:['export'],surfaces:['keys']})
  const [hit]=evidence.hits.filter(item=>item.key==='P36-EXPORT')
  const source={kind:'key',key:'P36-EXPORT',text:hit.text}
  const obligations=[
    {id:'export.snapshot',atoms:['rows'],source},
    {id:'export.encoding',atoms:['bom'],source:{...source}},
  ]
  const held=[passed('rec-1','export.snapshot',['rows']),passed('rec-2','export.encoding',['bom'])]
  const verdict=ok(classifyEvidence(required({obligations,evidence,requested:['export.snapshot']}),observations(held)))
  assert.deepEqual(verdict.counterexamples,evidence.counterexamples.filter(limit=>limit.forHit===hit.id))
  assert.ok(verdict.counterexamples.length>0)
  assert.deepEqual(verdict.request.omitted,['export.encoding'])
})

test('an authoritative list that is empty, or not the whole of it, is a named gap',async()=>{
  const {classifyEvidence}=await load()
  const empty=ok(classifyEvidence(required({obligations:[]}),passing()))
  assert.deepEqual([empty.outcome,empty.matrix,empty.blocking.gaps.map(gap=>gap.code)],
    ['NOT_PASSED',[],['EMPTY_REQUIRED']])
  const partial=ok(classifyEvidence(required({complete:false}),passing()))
  assert.deepEqual([partial.outcome,partial.blocking.gaps.map(gap=>gap.code)],['NOT_PASSED',['INCOMPLETE_REQUIRED']])
  assert.deepEqual(states(partial),[['rows','PASS'],['single-file','PASS'],['bom','PASS'],['crlf','PASS']])
})

test('the same run: a trusted failure and a not-run that intersect conflict, and another independent failure stays visible',async()=>{
  const {classifyEvidence}=await load()
  const held=[...passing().held,
    failed('rec-3','export.snapshot',['rows'],{run:'run-9'}),
    notRun('rec-4','export.snapshot',['rows','single-file'],{run:'run-9'}),
    failed('rec-5','export.encoding',['bom'],{run:'run-9'})]
  const verdict=ok(classifyEvidence(required(),observations(held)))
  assert.equal(verdict.outcome,'NOT_PASSED')
  assert.deepEqual(states(verdict),[['rows','CONFLICT'],['single-file','NOT_RUN'],['bom','FAIL'],['crlf','PASS']])
  assert.deepEqual(verdict.conflicts,[{obligation:'export.snapshot',atom:'rows',runs:['run-9']}])
  assert.deepEqual(verdict.failures,[{obligation:'export.encoding',atom:'bom',runs:['run-9']}])
  assert.deepEqual(verdict.blocking.states,['CONFLICT','NOT_RUN','FAIL'])
})

test('different runs, or no shared coverage: each is kept and no conflict is made',async()=>{
  const {classifyEvidence}=await load()
  const apart=[...passing().held,
    failed('rec-3','export.snapshot',['rows'],{run:'run-9'}),
    notRun('rec-4','export.snapshot',['rows'],{run:'run-10'})]
  const runs=ok(classifyEvidence(required(),observations(apart)))
  assert.deepEqual([states(runs)[0],runs.conflicts,runs.failures],
    [['rows','FAIL'],[],[{obligation:'export.snapshot',atom:'rows',runs:['run-9']}]])
  const disjoint=[...passing().held,
    failed('rec-3','export.snapshot',['rows'],{run:'run-9'}),
    notRun('rec-4','export.snapshot',['single-file'],{run:'run-9'})]
  const coverage=ok(classifyEvidence(required(),observations(disjoint)))
  assert.deepEqual([states(coverage).slice(0,2),coverage.conflicts],
    [[['rows','FAIL'],['single-file','NOT_RUN']],[]])
})

test('certainly stale and of unknown source are told apart, and neither stands in for current evidence',async()=>{
  const {classifyEvidence}=await load()
  const held=[receipt({id:'rec-1',atoms:['single-file']}),passed('rec-2','export.encoding',['crlf']),
    passed('rec-old','export.snapshot',['rows'],{standing:'stale',binding:{commit:HEX('f'),tree:HEX('9')}}),
    passed('rec-lost','export.encoding',['bom'],{standing:'unknown'})]
  const verdict=ok(classifyEvidence(required(),observations(held)))
  assert.deepEqual(states(verdict),[['rows','STALE'],['single-file','PASS'],['bom','UNKNOWN'],['crlf','PASS']])
  assert.deepEqual([verdict.aside.stale,verdict.aside.unknown,verdict.blocking.states],
    [['rec-old'],['rec-lost'],['STALE','UNKNOWN']])
  assert.equal(verdict.outcome,'NOT_PASSED')
})

test('two must-checks and one executed: the gap stays; nothing found: the verification path is fixed first',async()=>{
  const {classifyEvidence,planRecheck}=await load()
  const one=ok(classifyEvidence(required(),observations([passing().held[0]])))
  assert.deepEqual(states(one),[['rows','PASS'],['single-file','PASS'],['bom','MISSING'],['crlf','MISSING']])
  assert.equal(one.outcome,'NOT_PASSED')
  assert.equal(ok(planRecheck(one,fix())).first,'ENVIRONMENT')
  const nothing=ok(classifyEvidence(required(),observations([
    passed('rec-1','export.snapshot',['rows','single-file'],{tests:{found:0,ok:0,failed:0,skipped:0}}),
    passed('rec-2','export.encoding',['bom','crlf'],{tests:{found:0,ok:0,failed:0,skipped:0}})])))
  assert.deepEqual([nothing.outcome,states(nothing)],
    ['NOT_PASSED',[['rows','NO_TESTS'],['single-file','NO_TESTS'],['bom','NO_TESTS'],['crlf','NO_TESTS']]])
  assert.equal(ok(planRecheck(nothing,fix())).first,'DISCOVERY')
})

test('both must-checks matched by independent current passes with nothing pending: a pass, for this candidate only',async()=>{
  const {classifyEvidence}=await load()
  const verdict=ok(classifyEvidence(required(),passing()))
  assert.deepEqual([verdict.outcome,verdict.blocking,verdict.candidate],['PASS',{states:[],gaps:[]},CANDIDATE])
  assert.deepEqual(states(verdict),[['rows','PASS'],['single-file','PASS'],['bom','PASS'],['crlf','PASS']])
  // The same receipts do not vouch for another candidate.
  const other=required({candidate:{repoId:'r-orders',commit:HEX('d'),tree:HEX('e')}})
  assert.equal(ok(classifyEvidence(other,passing())).outcome,'NOT_PASSED')
  // A pass is a statement about evidence. It carries no release, no approval and no authority of its own.
  assert.deepEqual(Object.keys(verdict).sort(),
    ['aside','blocking','candidate','conflicts','counterexamples','digest','failures','matrix','outcome','request'])
})

test('review: two conflicting runs and an independent failure remain visible on one atom',async()=>{
  const {classifyEvidence}=await load()
  const held=[...passing().held]
  for(const run of ['first','second']){
    held.push(failed('failed-'+run,'export.snapshot',['rows'],{run}),notRun('absent-'+run,'export.snapshot',['rows'],{run}))
  }
  held.push(failed('independent','export.snapshot',['rows'],{run:'third'}))
  const v=ok(classifyEvidence(required(),observations(held)))
  assert.deepEqual(v.conflicts,[{obligation:'export.snapshot',atom:'rows',runs:['first','second']}])
  assert.deepEqual(v.failures,[{obligation:'export.snapshot',atom:'rows',runs:['third']}])
  assert.deepEqual(v.blocking.states,['CONFLICT','FAIL'])
})
