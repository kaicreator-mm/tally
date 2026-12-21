import test from 'node:test'
import assert from 'node:assert/strict'
import {rankOptional,recordExperience,evaluatePairs} from '../../../../packages/tally-engineering-business/src/experience/index.ts'
import {load,passing,required,failed} from '../B03/fixtures.mjs'
const base={revision:'r5',required:['lint','unit'],optional:['network','restore'],budget:1,
  study:{id:'S',subjects:['a','b','c'],minimum:3,training:['training'],model:'rank-v1',investigator:'bob',independent:'alice'}}
const data=base.study.subjects.map(id=>({id,revision:'r5',studyId:'S',reviewer:'alice',model:'rank-v1',
  groups:['repo-'+id,'family-'+id,'duplicate-'+id],truth:['restore'],control:['network','restore'],
  treatment:['restore','network'],controlMs:20,treatmentMs:12}))
const dm={model:'rank-v1',revision:'r5',order:['restore','network']}
test('model defaults to off, requires reviewed matched pairs and cannot rewrite an obligation',()=>{
  assert.equal(rankOptional(base,dm).mode,'DM0')
  const ok=rankOptional(base,dm,{enabled:true,pairs:data})
  assert.equal(ok.mode,'DM1')
  assert.deepEqual(ok.required,base.required)
  assert.deepEqual(ok.optional,dm.order)
  ok.required.shift()
  assert.equal(base.required.length,2)
  for(const proposal of [null,{...dm,revision:'r4'},{...dm,order:['restore']},{...dm,order:['restore','restore']},
    {...dm,order:['unit','network']},{...dm,required:[]},{...dm,order:[...dm.order,'extra']}]){
    const out=rankOptional(base,proposal,{enabled:true,pairs:data})
    assert.deepEqual([out.mode,out.required,out.optional],['DM0',base.required,base.optional])
  }
})
test('evaluate complete cohorts, keep inconclusive and unfavourable results',()=>{
  const evaluation=rows=>evaluatePairs(base,rows)
  assert.equal(evaluation(data.slice(1)).reason,'INCOMPLETE')
  assert.equal(evaluation([...data,data[0]]).reason,'INCOMPLETE')
  assert.equal(evaluation(data.map(x=>({...x,groups:['training']}))).reason,'LEAKAGE')
  assert.equal(evaluation(data.map(x=>({...x,reviewer:'bob'}))).reason,'UNVERIFIED')
  assert.equal(evaluation(data.map(x=>({...x,truth:['network']}))).reason,'NO_BENEFIT')
  assert.equal(evaluation(data.map(x=>({...x,truth:[]}))).reason,'NO_BENEFIT')
  assert.equal(evaluation(data.map(x=>({...x,control:dm.order}))).reason,'UNVERIFIED')
  assert.equal(evaluation(data.map(x=>({...x,treatment:null}))).reason,'INCOMPLETE')
  assert.equal(evaluatePairs({...base,study:{...base.study,minimum:4}},data).reason,'INSUFFICIENT')
  assert.throws(()=>rankOptional({...base,optional:['unit']},dm))
})
test('one evaluation must not hide a missed defect',()=>{
  const out=evaluatePairs(base,[{...data[0],truth:['network']},...data.slice(1)])
  assert.equal(out.reason,'REGRESSION')
  assert.equal(out.treatment.hits,2)
  assert.equal(out.control.hits,1)
  assert.equal(out.denominator,3)
})
test('negative attempts survive later success and replays cannot change history',async()=>{
  const {classifyEvidence}=await load()
  const obs=passing()
  obs.held.push(failed('bad','export.snapshot',['rows']))
  const first=classifyEvidence(required(),obs).value
  const second=classifyEvidence(required(),passing()).value
  const input={attemptId:'first',task:{projectId:'p',versionId:'v',phase:'testing',taskId:'Q3'},source:'a'.repeat(64),
    author:'builder',outcome:'failed',verdict:first}
  const history=recordExperience([],input)
  const next=recordExperience(history,{...input,attemptId:'second',outcome:'delivered',verdict:second})
  assert.equal(next.length,2)
  assert.equal(next[0].verdict.outcome,'NOT_PASSED')
  assert.equal(next[1].verdict.outcome,'PASS')
  assert.deepEqual(recordExperience(next,input),next)
  assert.throws(()=>recordExperience(next,{...input,source:'b'.repeat(64)}))
  assert.throws(()=>recordExperience([],{...input,outcome:'delivered'}))
  assert.equal(recordExperience([],{...input,verdict:null,outcome:'refused'})[0].verdict,null)
  assert.equal(history.length,1)
})
