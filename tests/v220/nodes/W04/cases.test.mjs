import test from 'node:test'
import assert from 'node:assert/strict'
import {layout,canRun} from '../../../../apps/tally-web/src/features/v220/tasks/index.ts'
const n=(taskId,...deps)=>({key:{taskId},dependsOn:deps.map(taskId=>({taskId}))})
test('independent branches are drawn at the same depth, a serial graph is a list',()=>{
 assert.equal(layout([]).mode,'empty')
 assert.equal(layout([n('2','1'),n('1')]).mode,'list')
 const dag=layout([n('a'),n('b'),n('it','a','b')])
 assert.equal(dag.mode,'dag');assert.equal(dag.rows[0].length,2)
 assert.throws(()=>layout([n('a','b'),n('b','a')]))
 assert.throws(()=>layout([n('a','missing')]))
})
test('native gaps, pending checks and unresolved actions never allow a start',()=>{
 const f={gaps:[],reviewed:true,ready:true,state:'READY'}
 assert.ok(canRun(f))
 for(const bad of [{gaps:['A>B']},{ready:false},{reviewed:false},{state:'PAUSE_REQUESTED'}])assert.ok(!canRun({...f,...bad}))
})
