import test from 'node:test'
import assert from 'node:assert/strict'
import {compose,waitingCycle} from '../../../../packages/tally-engineering-business/src/domains.ts'
import {compare} from '../../../../packages/tally-research-business/src/index.ts'
test('compose only requested domains and reject invalid selections',()=>{
 assert.deepEqual(compose(['engineering','research','model']).steps,['report','recipe','compare'])
 assert.deepEqual(compose(['engineering']).steps,['report'])
 for(const ids of [[],['engineering','x'],['engineering','model','model']])assert.throws(()=>compose(ids))
 assert.deepEqual(compare('[[3,1],[4,4]]'),{count:2,meanDelta:-1,losses:1,ties:1})
 assert.throws(()=>compare('[[1,1e999]]'))
})
test('blocking cycles exclude immutable references',()=>{
 const a={project:'p',version:'1'},b={project:'q',version:'2'}
 for(const id of ['','fixed'])assert.equal(waitingCycle([{...a,links:[{...b,id}]}],b,a),!id)
})
