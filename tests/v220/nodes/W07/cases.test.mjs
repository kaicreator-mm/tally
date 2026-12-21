import test from 'node:test'
import assert from 'node:assert/strict'
import {readPage,safeRef} from '../../../../apps/tally-web/src/features/v220/task-detail/index.ts'
test('pages stay with their attempt and category',()=>{
 const v={attemptId:'a',kind:'log',seq:1,stream:'out'}
 assert.deepEqual(readPage('a','logs',[v]),[v])
 assert.throws(()=>readPage('b','logs',[v]))
 assert.throws(()=>readPage('a','commits',[v]))
})
test('deny expired content, off-scope data and active links',()=>{
 const a={attemptId:'1',refId:'r',digest:'f'.repeat(64),expires:30,allowed:true,kind:'link',value:'https://example.org/'}
 assert.equal(safeRef(a,a,2),true)
 for(const m of [{allowed:false},{expires:1},{value:'javascript:alert(1)'},{digest:'x'},{attemptId:'0'}])assert.equal(safeRef(a,{...a,...m},2),false)
})
