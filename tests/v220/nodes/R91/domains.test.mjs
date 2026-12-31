import test from 'node:test'
import assert from 'node:assert/strict'
import {compose} from '../../../../apps/tally-host/src/domains/official.ts'
import {waitingCycle} from '../../../../packages/tally-engineering-business/src/domains.ts'
import {compare} from '../../../../packages/tally-research-business/src/index.ts'
test('compose only requested domains and reject invalid selections',()=>{
 assert.deepEqual(compose(['engineering','research','model']).steps,['report','milestone','recipe','model-ref','compare'])
 assert.deepEqual(compose(['engineering']).steps,['report','milestone'])
 assert.deepEqual(compose(['engineering','software','data','model','research']).steps,
  ['report','milestone','PRD','ARCH','D1','IT','Q1','Q2','Q3','QA','screen-fit','recipe','model-ref','compare'])
 for(const ids of [[],['engineering','x'],['engineering','model','model']])assert.throws(()=>compose(ids))
 assert.deepEqual(compare('[[3,1],[4,4]]'),{count:2,meanDelta:-1,losses:1,ties:1})
 assert.throws(()=>compare('[[1,1e999]]'))
})
test('blocking cycles exclude immutable references',()=>{
 const a={project:'p',version:'1'},b={project:'q',version:'2'}
 for(const id of ['','fixed'])assert.equal(waitingCycle([{...a,links:[{...b,id}]}],b,a),!id)
 const c={project:'r',version:'3'}
 const profiles=[{...a,links:[{...b,id:''}]},{...b,links:[{...c,id:''}]},{...c,links:[]}]
 assert.equal(waitingCycle(profiles,c,a),true)
 assert.equal(waitingCycle([{...a,links:[{...b,id:'fixed'}]},{...b,links:[{...c,id:''}]},{...c,links:[]}],c,a),false)
})
import {specialize} from '../../../../apps/tally-host/src/elements/r8/port.mjs'
test('model reference requires matching application evidence, never promotes DEV scores',async()=>{
 const a='a'.repeat(64),b='b'.repeat(64)
 const model={base_digest:b,artifact_digest:a,tokenizer_digest:b}
 const evaluation={role:'INDEPENDENT_EVAL',namespace:'application',protocol_digest:b,model_digest:a,manifest_digest:b,result_digest:b}
 const run=patch=>specialize('model-ref',JSON.stringify({model,evaluation:{...evaluation,...patch}}))
 assert.equal((await run({})).value.verification,'REFERENCE_ONLY')
 for(const patch of [{model_digest:b},{namespace:'engineering_fixture'},{role:'DEV_SELECTION'}])await assert.rejects(run(patch))
})
