import {test} from 'node:test'
import assert from 'node:assert/strict'
import {assessDelivery,draftMaintenance,freezeMaintenance,publishMaintenance,deliveryKey} from '../../../../packages/tally-engineering-business/src/delivery/index.ts'
import {inspectPackage} from '../../../../apps/tally-host/src/adapters/delivery/index.ts'
import {classifyEvidence} from '../../../../packages/tally-engineering-business/src/quality/index.ts'
import {required,passing,CANDIDATE} from '../B03/fixtures.mjs'
const quality=classifyEvidence(required(),passing()).value
const bytes=Buffer.from('artifact'),artifact=inspectPackage(bytes)
const subject={project:'orders',version:'v2',target:'prod',candidate:CANDIDATE,report:quality.digest,artifact,
 runtime:'0.11.11',baseline:'old',rollback:'restore1'}
const key=deliveryKey(subject),permit={key,owner:'op',expires:100}
const observed={key,artifact,actual:'v2',receipt:'release',target:'prod'}
const facts={subject,quality,permit,now:20,installed:artifact,closure:true,executed:true,observed}
test('qualification, consent, execution and readback stay separate',()=>{
 assert.equal(assessDelivery({...facts,permit:null}).state,'UNAUTHORIZED')
 assert.equal(assessDelivery({...facts,executed:false}).state,'AUTHORIZED')
 assert.equal(assessDelivery({...facts,observed:null}).state,'UNKNOWN')
 assert.equal(assessDelivery(facts).state,'PUBLISHED')
})
test('target, expiry, stale runtime and different bytes fail closed',()=>{
 for(const change of [{subject:{...subject,target:'other'}},{now:100},{installed:inspectPackage(Buffer.from('legacy'))},
  {closure:false},{subject:{...subject,runtime:'old'}},{observed:{...observed,target:'other'}},{observed:{...observed,actual:'v1'}}])
  assert.notEqual(assessDelivery({...facts,...change}).state,'PUBLISHED')
})
test('maintenance keeps its source, needs separate authority and never retries a lost effect',async()=>{
 const release=assessDelivery(facts)
 const d=draftMaintenance(release,'v3','defect-1','owner')
 assert.throws(()=>freezeMaintenance(d,'owner'))
 const frozen=freezeMaintenance(d,'qa')
 let started=0,receipt=null,claimed=false
 const port={reserve:()=>{if(claimed)return false;claimed=true;return true},send:()=>{started++;throw Error()},read:()=>receipt}
 await assert.rejects(publishMaintenance(frozen,permit,20,port))
 const auth={...permit,key:frozen.digest}
 assert.equal((await publishMaintenance(frozen,auth,20,port)).state,'UNKNOWN')
 receipt={key:frozen.digest,issue:31,project:'orders'}
 assert.equal((await publishMaintenance(frozen,auth,20,port)).state,'OBSERVED')
 assert.equal(started,1);assert.equal(d.release,observed.receipt);assert.equal(release.subject.version,'v2')
})
