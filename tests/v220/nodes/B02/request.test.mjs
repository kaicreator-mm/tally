// What an ordinary request states moves nothing: it may list some options, drop some facts and add
// leads. What it dropped is named.
import test from 'node:test'
import assert from 'node:assert/strict'
import {KEEP,LOCAL,SHARED,compare,load,ok,ready} from './fixtures.mjs'

test('what the request lists or adds moves nothing',async()=>{
  const criteria=await ready()
  const held={options:[KEEP,LOCAL,SHARED]}
  const {compareOptions}=await load()
  const full=ok(compareOptions(criteria,{held}))
  const partial=ok(compareOptions(criteria,{held,request:{options:[KEEP,{...LOCAL,id:'wish'}]}}))
  assert.deepEqual(partial.request,{listed:['keep','wish'],omitted:['local','shared'],dropped:[],added:['wish']})
  const {request:aside,...rest}=partial,{request:asideFull,...restFull}=full
  assert.deepEqual(rest,restFull)
  assert.deepEqual(full.request,{listed:['keep','local','shared'],omitted:[],dropped:[],added:[]})
})

test('what the request drops is named, option by option',async()=>{
  const criteria=await ready()
  const held={options:[KEEP,LOCAL,SHARED]}
  const request=structuredClone(held)
  request.options[1].costs.compatibility.citations=[]
  request.options[2].callers=request.options[2].callers.slice(0,1)
  const decision=await compare(criteria,held,request)
  assert.deepEqual(decision.request.dropped,
    ['local:compatibility.cost','shared:caller:packages/tally-engineering-business/src/quality/evidence.ts'])
  assert.deepEqual(decision.options.map(item=>item.standing),['CANDIDATE','CANDIDATE','CANDIDATE'])
})
