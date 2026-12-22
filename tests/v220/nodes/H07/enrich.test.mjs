// Optional enrichment of task rows: real metadata is attached only for rows a source names, and
// absent/empty metadata leaves the projection's own columns untouched. The enricher receives only
// the authorized page, never hidden projects.
import test from 'node:test'
import assert from 'node:assert/strict'
import {ZONE,ask,attempt,finished,key,load,request,setup} from './fixtures.mjs'

const {rowKey}=await load('task-index/index.ts')
const {parseRead}=await import('../../../../packages/tally-contracts/src/index.ts')

test('enrichment adds name and waitingReason only where supplied, leaving other rows untouched',async()=>{
 const K=key('A02'),other=key('A03')
 const seen=[]
 const s=await setup({timeZone:ZONE,data:{
  requests:[request(K,'run_1'),request(other,'run_2')],
  attempts:[attempt(K,{attemptId:'a1',requestId:'run_1'}),attempt(other,{attemptId:'a2',requestId:'run_2'})]
 },enrich:async(subject,rows)=>{
  seen.push([subject,rows.map(row=>row.key.taskId)])
  return new Map([
   [rowKey(K),{name:'Build orders',waitingReason:'REVIEW'}],
   [rowKey(other),{name:'   ',waitingReason:''}]
  ])
 }})
 try{
  const page=await s.index.scanTasks('id_owner',ask())
  assert.deepEqual(seen,[['id_owner',['A02','A03']]])
  const a=page.data.find(row=>row.key.taskId==='A02'),b=page.data.find(row=>row.key.taskId==='A03')
  assert.equal(a.name,'Build orders')
  assert.equal(a.waitingReason,'REVIEW')
  assert.equal('name' in b,false)
  assert.equal('waitingReason' in b,false)
  assert.equal(parseRead(page).ok,true)
 }finally{s.space.remove()}
})

test('an enricher is not called for an empty page and only receives rows the subject may see',async()=>{
 let calls=0
 const s=await setup({timeZone:ZONE,data:{requests:[],attempts:[
  finished(key('A01'),{attemptId:'a1'}),
  finished(key('Q01',{projectId:'id_q',versionId:'id_w1'}),{attemptId:'q1'})
 ]},enrich:async(subject,rows)=>{
  calls++
  assert.equal(subject,'id_alice')
  assert.ok(rows.every(row=>row.key.projectId==='id_p'))
  return new Map([[rowKey(rows[0].key),{name:'Alice sees this'}]])
 }})
 try{
  const page=await s.index.scanTasks('id_alice',ask())
  assert.equal(calls,1)
  assert.deepEqual(page.data.map(row=>[row.key.projectId,row.name]),[['id_p','Alice sees this']])
  const before=calls
  await s.index.scanTasks('id_nobody',ask())
  assert.equal(calls,before,'no rows means nothing to enrich')
 }finally{s.space.remove()}
})
