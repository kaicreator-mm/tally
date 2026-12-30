import test from 'node:test'
import assert from 'node:assert/strict'
import {preferenceDraft} from './preferences.ts'
import {overview} from '../shared/overview.ts'

const initial={language:'zh-CN' as const,background:'light',concurrency:4}
test('preference overrides are isolated and undo restores the Host snapshot',()=>{
 const a=preferenceDraft('owner',initial),b=preferenceDraft('reader',initial)
 a.edit('language','en')
 a.edit('background','dark')
 assert.deepEqual(a.edit('concurrency',6),{language:'en',background:'dark',concurrency:6})
 assert.deepEqual(b.read(),initial)
 assert.deepEqual(preferenceDraft('owner',initial).read(),initial)
 assert.deepEqual(a.discard(),initial)
})
test('invalid preferences and undeclared fields never enter the draft',()=>{
 const d=preferenceDraft('owner',initial)
 for(const n of [0,1.5,7])assert.throws(()=>d.edit('concurrency',n))
 assert.throws(()=>d.edit('background','custom'))
 assert.throws(()=>Reflect.apply(d.edit,null,['password','ignored']))
 assert.deepEqual(d.read(),initial)
})
test('overview labels and counts use the selected dictionary',()=>{
 assert.equal(overview(false).text('missing'),'待补目标')
 assert.equal(overview(true).text('missing'),'Missing goal')
 assert.equal(overview(true).number(1000),'1,000')
})
