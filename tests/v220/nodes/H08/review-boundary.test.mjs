import test from 'node:test'
import assert from 'node:assert/strict'
import {setup,attempt,a2,key} from './fixtures.mjs'
test('a valid long key and attempt id must allow a second page',async t=>{
 const projectId='p'.repeat(80),versionId='v'.repeat(80),k=key('t'.repeat(80),{projectId,versionId})
 const s=await setup({catalog:{projects:[{projectId,name:'P',versions:['1.0.0'],versionIds:[versionId]}],grants:[[projectId,'id_owner','write']]}})
 t.after(()=>s.space.remove())
 for(const [a,attemptId] of [[attempt(),'a'.repeat(128)],[a2(),'b'.repeat(128)]])await s.service.recordAttempt('id_owner',{...a,attemptId,target:{kind:'TASK',key:k}})
 const first=await s.service.listAttempts('id_owner',k,{limit:1})
 assert.ok(first.nextCursor)
 const second=await s.service.listAttempts('id_owner',k,{limit:1,cursor:first.nextCursor})
 assert.deepEqual([...first.data,...second.data].map(r=>r.attempt.attemptNo),[2,1],'cursor length '+first.nextCursor.length)
})
