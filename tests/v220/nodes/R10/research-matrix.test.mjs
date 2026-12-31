import test from 'node:test'
import assert from 'node:assert/strict'
import {register,report} from '../../../../packages/tally-research-business/src/study.ts'
import {coverage,missingTerms} from '../../../../packages/tally-translation-business/src/index.ts'

const design={hypothesis:'paired quality and resource comparison',baseline:'baseline',candidate:'candidate',protocol:'study-v1',budget:20,maxFailures:2,minQuality:80,
 samples:[
  {id:'poi-1',scenario:'车站',direction:'zh-my',terms:['ရန်ကုန်']},
  {id:'poi-2',scenario:'车站',direction:'my-zh',terms:['仰光']}
 ]}
const output={'poi-1':'ရန်ကုန်','poi-2':'仰光'}
const runs=design.samples.flatMap(sample=>['baseline','candidate'].map((arm,i)=>({
 sample:sample.id,arm,protocol:design.protocol,budget:design.budget,quality:80+i*10,ms:20-i*5,mib:30-i*5,output:output[sample.id]})))
const accepted=()=>register(JSON.stringify(design),true)
const compare=(rows=runs,d=accepted())=>report(d,JSON.stringify(rows))

test('legal bilingual preregistration freezes the complete design and rejects duplicate samples or a missing direction',()=>{
 assert.deepEqual(accepted(),design)
 for(const change of [
  d=>d.samples.push(d.samples[0]),
  d=>d.samples=d.samples.filter(s=>s.direction==='zh-my'),
  d=>d.samples[0].direction='all',
  d=>d.protocol=' ',
  d=>d.baseline=d.candidate,
  d=>d.maxFailures=5
 ]){
  const value=structuredClone(design);change(value)
  assert.throws(()=>register(JSON.stringify(value),true))
 }
 assert.throws(()=>register(JSON.stringify({...design,samples:[{id:'plain',scenario:'general',direction:'all',terms:['unexpected']}]}),false))
})

test('duplicate arms, unknown samples, protocol and budget drift, illegal or empty metrics fail closed',()=>{
 for(const rows of [
  [runs[0],...runs],
  [{...runs[0],sample:'unknown'},...runs.slice(1)],
  [{...runs[0],arm:'unknown'},...runs.slice(1)],
  [{...runs[0],protocol:'other'},...runs.slice(1)],
  [{...runs[0],budget:21},...runs.slice(1)],
  [{...runs[0],quality:null},...runs.slice(1)],
  [{...runs[0],quality:101},...runs.slice(1)],
  [{...runs[0],ms:null},...runs.slice(1)],
  [{...runs[0],mib:undefined},...runs.slice(1)]
 ])assert.throws(()=>compare(rows))
})

test('missing arms, failures, STOPPED and negative or qualified results retain their distinct semantics',()=>{
 assert.equal(compare(runs.slice(1)).status,'INCOMPLETE')
 assert.deepEqual(compare(runs.slice(1)).missing,[{sample:'poi-1',arm:'baseline'}])
 const failure={sample:'poi-1',arm:'baseline',protocol:design.protocol,budget:design.budget,failure:'synthetic timeout'}
 const incomplete=compare([failure,...runs.slice(1)])
 assert.equal(incomplete.status,'INCOMPLETE')
 assert.equal(incomplete.comparison,null)
 assert.deepEqual(incomplete.failures,[failure])
 const stopped=compare([failure,{...failure,sample:'poi-2'},...runs.slice(4)])
 assert.equal(stopped.status,'STOPPED')
 assert.equal(stopped.failures.length,2)
 assert.equal(stopped.automaticPromotion,false)
 const negative=compare(runs.map((r,i)=>i===1?{...r,quality:79}:r))
 assert.equal(negative.status,'NEGATIVE')
 assert.equal(negative.automaticPromotion,false)
 assert.equal(compare().status,'QUALIFIED')
})

test('direction metrics, scenario coverage, sample families and Unicode NFC terminology stay independent',()=>{
 const result=compare()
 assert.deepEqual(result.comparison.map(x=>x.direction),['zh-my','my-zh'])
 assert.deepEqual(result.comparison.map(x=>x.scenarios),[['车站'],['车站']])
 assert.deepEqual(coverage(design.samples.map(s=>({direction:s.direction,group:s.id}))),[
  {direction:'zh-my',count:1,families:1},{direction:'my-zh',count:1,families:1}])
 const decomposed='ရန်ကုန် e\u0301',composed='ရန်ကုန် é'
 assert.notEqual(decomposed,composed)
 assert.deepEqual(missingTerms([composed],decomposed),[])
 assert.deepEqual(missingTerms(['仰光'],''),['仰光'])
 const missing=compare(runs.map((r,i)=>i===3?{...r,output:''}:r))
 assert.equal(missing.status,'NEGATIVE')
 assert.deepEqual(missing.pairs[1].candidateMissing,['仰光'])
 assert.equal(missing.comparison[1].resources,null)
})

test('one-direction improvement cannot hide regression in the other direction or hide it in a higher average',()=>{
 const directional=compare(runs.map((r,i)=>({...r,quality:[80,100,90,89][i]})))
 assert.equal(directional.status,'NEGATIVE')
 assert.equal(directional.comparison[0].qualityDelta,20)
 assert.equal(directional.comparison[1].qualityDelta,-1)
 assert.equal(directional.comparison[1].resources,null)
 const average=compare(runs.map((r,i)=>({...r,quality:[80,100,80,79][i]})))
 assert.ok(average.pairs.reduce((sum,p)=>sum+p.delta,0)/average.pairs.length>0)
 assert.equal(average.status,'NEGATIVE')
 assert.equal(average.comparison[1].eligible,false)
 assert.equal(average.comparison[1].resources,null)
 assert.equal(average.automaticPromotion,false)
})
