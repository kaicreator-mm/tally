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
test('a case-only alias is not independent of the investigator',()=>{
  assert.equal(rankOptional({...base,study:{...base.study,investigator:'ALICE'}},dm,{enabled:true,pairs:data}).mode,'DM0')
})
test('a changed verdict outcome cannot override the original failed matrix and digest',async()=>{
  const {classifyEvidence}=await load()
  const obs=passing()
  obs.held.push(failed('bad','export.snapshot',['rows']))
  const first=classifyEvidence(required(),obs).value
  const input={attemptId:'first',task:{projectId:'p',versionId:'v',phase:'testing',taskId:'Q3'},source:'a'.repeat(64),
    author:'builder',outcome:'delivered',verdict:{...first,outcome:'PASS'}}
  assert.throws(()=>recordExperience([],input),/INVALID_ATTEMPT/)
})
