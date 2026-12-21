import test from 'node:test'
import assert from 'node:assert/strict'
import {writeFileSync,readFileSync,mkdirSync,symlinkSync,linkSync} from 'node:fs'
import {join} from 'node:path'
import {openStore,scratchHere} from '../H04/fixtures.mjs'
import {workspaceFiles,PATCHES} from '../../../../apps/tally-host/src/workspace-files/index.ts'
async function make(t){
 const tmp=scratchHere();t.after(tmp.remove)
 const {store,other}=await openStore(tmp.directory,PATCHES)
 const root=join(tmp.directory,'work');mkdirSync(root)
 const path='test.txt',abs=join(root,path)
 writeFileSync(abs,'before')
 const permit={key:{projectId:'p',versionId:'v',taskId:'D2',phase:'implementation'},claim:'c',baseTree:'a'.repeat(40),
  root,writes:[path],isolated:true,exclusive:true}
 const w=workspaceFiles(store,()=>permit)
 const original=w.readText(path)
 const input={...original,key:permit.key,expectedBlob:original.blob,reason:'edit',command:'cmd',text:'after'}
 return {permit,w,reopen:workspaceFiles(other,()=>permit),input,abs}
}
test('reopening the command returns the receipt without reapplying',async t=>{
 const {w,input,reopen,abs}=await make(t)
 const plan=w.proposePatch(input)
 assert.equal(readFileSync(abs,'utf8'),'before')
 const result=w.apply(plan)
 assert.equal(result.state,'APPLIED');assert.equal(readFileSync(abs,'utf8'),'after')
 assert.deepEqual(reopen.apply(plan),result)
 assert.throws(()=>w.apply({...plan,text:'other'}))
})
test('external edits or authority changes after preview preserve the newer bytes',async t=>{
 const {w,input,abs,permit}=await make(t)
 const plan=w.proposePatch(input)
 permit.claim='';assert.throws(()=>w.apply(plan))
 permit.claim='c';writeFileSync(abs,'newer')
 assert.throws(()=>w.apply(plan));assert.equal(readFileSync(abs,'utf8'),'newer')
})
test('binary files, aliases, escapes, off-scope and wrong baselines cannot be applied',async t=>{
 const {w,input,abs,permit}=await make(t)
 for(const path of ['../test.txt','file','sym','hard','/absolute','.git/config']){
  if(path==='sym'){symlinkSync(abs,join(permit.root,path));permit.writes.push(path)}
  if(path==='hard'){linkSync(abs,join(permit.root,path));permit.writes.push(path)}
  assert.throws(()=>w.readText(path))
 }
 assert.throws(()=>w.proposePatch({...input,baseTree:'b'.repeat(40)}))
 const f=await make(t);writeFileSync(f.abs,Buffer.from([0xff,0]));assert.throws(()=>f.w.readText(f.input.path))
})
