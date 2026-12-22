import test from 'node:test'
import assert from 'node:assert/strict'
import {SHARED,KEEP,ready,load,compare} from './fixtures.mjs'
const c=await ready()
test('path aliases cannot turn one consumer into two',async()=>{
  const path=SHARED.callers[0]
  const {compareOptions}=await load()
  const r=compareOptions(c,{held:{options:[{...SHARED,callers:[path,{...path,path:path.path.replace('/','/./')}]}]}})
  if(r.ok)assert.equal(r.value.options[0].excluded?.because,'SINGLE_CONSUMER')
  else assert.equal(r.error.code,'INVALID_INPUT')
})
test('a trailing space does not differentiate two costs',async()=>{
  const alt=structuredClone(KEEP)
  alt.id='local'
  alt.kind='local'
  alt.costs.maintenance.estimate+=' '
  const r=await compare(c,{options:[KEEP,alt]})
  assert.equal(r.status,'UNKNOWN')
})
test('repository aliases cannot invent a second consumer',async()=>{
 const path=SHARED.callers[0]
 const {compareOptions}=await load()
 for(const repoId of [path.repoId.toUpperCase(),path.repoId.replace('/','/./')]){
  const r=compareOptions(c,{held:{options:[{...SHARED,callers:[path,{...path,repoId}]}]}})
  if(r.ok)assert.equal(r.value.options[0].excluded?.because,'SINGLE_CONSUMER')
  else assert.equal(r.error.code,'INVALID_INPUT')
 }
})
