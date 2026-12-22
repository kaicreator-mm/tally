import test from 'node:test'
import assert from 'node:assert/strict'
import {ask,finished,key,request,setup,ZONE} from './fixtures.mjs'

test('countTasks applies the same filters without enriching visible metadata',async()=>{
 const runs=[finished(key('A01')),finished(key('A02')),finished(key('T01',{phase:'testing'}))]
 let enrich=0
 const s=await setup({data:{requests:[request(key('A09'))],attempts:runs},timeZone:ZONE,enrich:()=>{enrich++;return new Map()}})
 try{
  const all=await s.index.countTasks('id_owner',ask())
  assert.equal(all.total,4)
  assert.equal(all.scope.kind,'VISIBLE_SET')
  assert.equal(all.completeness.status,'complete')
  assert.equal((await s.index.countTasks('id_owner',ask({phase:'testing'}))).total,1)
  assert.equal((await s.index.countTasks('id_owner',ask({status:'REQUESTED'}))).total,1)
  assert.equal((await s.index.countTasks('id_owner',ask({projectId:'id_q'}))).total,0)
  assert.equal(enrich,0)
  await s.index.scanTasks('id_owner',ask())
  assert.equal(enrich,1)
 }finally{s.space.remove()}
})
