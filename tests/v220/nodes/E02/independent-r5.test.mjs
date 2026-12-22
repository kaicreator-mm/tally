import test from 'node:test'
import assert from 'node:assert/strict'
import {required,passing,CANDIDATE} from '../B03/fixtures.mjs'
import {openStore,scratchHere} from '../H04/fixtures.mjs'
import {sealCandidate,createVerifier,VERIFICATION} from '../../../../apps/tally-host/src/verifier/index.ts'

test('a distinct second candidate cannot be released under the unchanged first head with only the first builder proven',async t=>{
 const tmp=scratchHere();t.after(tmp.remove)
 const {store}=await openStore(tmp.directory,VERIFICATION)
 const first={...CANDIDATE,task:'a',builder:'builder-1',base:'0'.repeat(40),writes:['src/app']}
 const second={...first,task:'b',builder:'builder-2',commit:'1'.repeat(40),tree:'2'.repeat(40),writes:['doc']}
 let allowed=false
 try{
  const candidate=sealCandidate('orders-v1',[first,second],CANDIDATE,['src/app/x'])
  const v=createVerifier(store,()=>({candidate,actor:'verifier-1',independent:true,required:required(),observations:passing()}))
  v.verifyIndependent(candidate,'joint')
  allowed=v.eligible(candidate)
 }catch(e){assert.ok(e instanceof Error)}
 assert.equal(allowed,false)
})
