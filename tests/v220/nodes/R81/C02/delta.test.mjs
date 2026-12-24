// R8.1 C02 pure delta and coverage helpers: head-change classification never guesses fast-forward
// without evidence, coverage unions preserve the C01 parseCoverage invariants, canonical digests are
// key-order independent, and observation facts round-trip through changeSummary JSON.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  canonicalJson,sha256Hex,digestOf,emptyCoverage,combineCoverage,classifyHeadChange,observationFacts,
} from '../../../../../apps/tally-host/src/continuity/delta.ts'
import {parseObservation} from '../../../../../packages/tally-contracts/src/continuity/index.ts'

const SHA_A='a'.repeat(40),SHA_B='b'.repeat(40),SHA_C='c'.repeat(40)

test('classifyHeadChange: initial, unchanged, fast-forward, divergence, rewind, missing and unconfirmed',()=>{
  assert.deepEqual(classifyHeadChange({previousSha:null,currentSha:SHA_B}),
    {relation:'initial',fastForward:true,reason:null})
  assert.deepEqual(classifyHeadChange({previousSha:SHA_A,currentSha:SHA_A}),
    {relation:'unchanged',fastForward:true,reason:null})
  // GitHub compare base...head: status 'ahead' and behindBy 0 with mergeBase == base means head descends from base.
  assert.deepEqual(classifyHeadChange({
    previousSha:SHA_A,currentSha:SHA_B,
    comparison:{status:'ahead',aheadBy:2,behindBy:0,mergeBaseSha:SHA_A},
  }),{relation:'fast_forward',fastForward:true,reason:null})
  for(const status of ['diverged','behind']){
    const r=classifyHeadChange({
      previousSha:SHA_A,currentSha:SHA_C,
      comparison:{status,aheadBy:1,behindBy:2,mergeBaseSha:SHA_A},
    })
    assert.equal(r.fastForward,false,status)
    assert.equal(r.reason,'NON_FAST_FORWARD')
  }
  // A forged 'ahead' status whose merge base is not previous head is still not fast-forward.
  assert.equal(classifyHeadChange({
    previousSha:SHA_A,currentSha:SHA_B,
    comparison:{status:'ahead',aheadBy:1,behindBy:0,mergeBaseSha:SHA_C},
  }).fastForward,false)
  assert.deepEqual(classifyHeadChange({previousSha:SHA_A,currentSha:null}),
    {relation:'missing',fastForward:false,reason:'REF_NOT_FOUND'})
  // Different heads without successful comparison can never be assumed fast-forward.
  assert.deepEqual(classifyHeadChange({previousSha:SHA_A,currentSha:SHA_B,comparison:null,comparisonFailed:true}),
    {relation:'unknown',fastForward:false,reason:'ANCESTRY_UNCONFIRMED'})
  assert.equal(classifyHeadChange({previousSha:SHA_A,currentSha:SHA_B}).fastForward,false)
})

test('combineCoverage merges unique lists, keeps deleted/invisible disjoint and respects C01 coverage rules',()=>{
  assert.deepEqual(emptyCoverage(),{status:'complete',truncated:false,invisible:[],deleted:[],drafts:[],gaps:[]})
  const merged=combineCoverage([
    {status:'complete',truncated:false,invisible:[],deleted:['d1'],drafts:['p1'],gaps:[]},
    {status:'partial',truncated:true,invisible:['i1','d1'],deleted:['d1'],drafts:['p1'],gaps:['RATE_LIMITED']},
  ])
  assert.equal(merged.status,'partial')
  assert.equal(merged.truncated,true)
  assert.deepEqual(merged.gaps,['RATE_LIMITED'])
  assert.ok(!merged.deleted.some(d=>merged.invisible.includes(d)),'deleted and invisible stay disjoint')
  assert.deepEqual(merged.drafts,['p1'])
  // Complete union never carries gaps or truncated flag.
  const complete=combineCoverage([emptyCoverage(),{status:'complete',truncated:false,invisible:[],deleted:['x'],drafts:[],gaps:[]}])
  assert.deepEqual(complete,{status:'complete',truncated:false,invisible:[],deleted:['x'],drafts:[],gaps:[]})
  // A partial coverage is never produced with empty gaps (parseObservation requires gaps on partial).
  const forcedPartial=combineCoverage([{status:'partial',truncated:true,invisible:[],deleted:[],drafts:[],gaps:[]}])
  assert.ok(forcedPartial.gaps.length>0)
})

test('canonicalJson and digestOf are key-order independent and sha256Hex is 64 lowercase hex',()=>{
  const one=canonicalJson({b:2,a:{d:1,c:[3,2,1]}})
  const two=canonicalJson({a:{c:[3,2,1],d:1},b:2})
  assert.equal(one,two)
  assert.equal(digestOf({b:2,a:1}),digestOf({a:1,b:2}))
  assert.match(sha256Hex('abc'),/^[a-f0-9]{64}$/)
  assert.notEqual(digestOf({a:1}),digestOf({a:2}))
})

test('observationFacts reads structured facts from a valid Observation changeSummary and rejects prose',()=>{
  const base={
    sourceKind:'pr',stableId:'github:pr:acme/widgets:12',sourceRevision:'rev-1',digest:'d'.repeat(64),
    observedAt:'2026-12-25T00:00:00.000Z',
    scope:{projectId:'proj-1',versionId:'ver-1',repoId:'repo-1',ref:'main'},
    locator:'repos/acme/widgets/pulls/12',
    coverage:emptyCoverage(),
    changeSummary:JSON.stringify({number:12,draft:false,headSha:SHA_A}),
    schemaVersion:1,
  }
  const parsed=parseObservation(base)
  assert.equal(parsed.ok,true,JSON.stringify(parsed))
  assert.deepEqual(observationFacts(parsed.value),{number:12,draft:false,headSha:SHA_A})
  assert.equal(observationFacts({...parsed.value,changeSummary:'plain summary'}),null)
  assert.equal(observationFacts({...parsed.value,changeSummary:'[1,2]'}),null)
})
