import test from 'node:test'
import assert from 'node:assert/strict'
import {required,passing,passed,CANDIDATE} from '../../../../tests/v220/nodes/B03/fixtures.mjs'
import {openStore,scratchHere} from '../../../../tests/v220/nodes/H04/fixtures.mjs'
import {sealCandidate,createVerifier,VERIFICATION} from '../../../../apps/tally-host/src/verifier/index.ts'
test('each joint contributor needs current in-scope evidence',async()=>{
 const tmp=scratchHere()
try{
 const {store}=await openStore(tmp.directory,VERIFICATION)
 const a={...CANDIDATE,task:'a',builder:'builder-1',base:'0'.repeat(40),writes:['src/app']}
 const b={...a,task:'b',builder:'builder-2',writes:['doc']}
 const candidate=sealCandidate('orders-v1',[a,b],CANDIDATE,['src/app/x','doc/y'])
 for (const status of ['missing','current','stale','unknown','wrong-environment','unrequired']){
  const observations=passing()
  const extra=passed('rec-3','export.snapshot',['rows','single-file'],{binding:{subject:'builder-2'}})
  if(['stale','unknown'].includes(status))extra.standing=status
  if(status==='wrong-environment')extra.binding.environment='other'
  if(status==='unrequired')extra.binding.obligation='not.required'
  if(status!=='missing')observations.held.push(extra)
  const v=createVerifier(store,()=>({candidate,actor:'verifier-1',independent:true,required:required(),observations}))
  if(status==='current'){
   assert.equal(v.verifyIndependent(candidate,status).outcome,'PASS')
   assert.equal(v.eligible(candidate),true)
  }else assert.throws(()=>v.verifyIndependent(candidate,status),/MISSING_CONTRIBUTION/)
 }
}finally{tmp.remove()}
})
