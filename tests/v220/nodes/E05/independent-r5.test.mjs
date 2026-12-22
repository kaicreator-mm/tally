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
test('the same original client edit survives a lost HTTP reply and a new connection',async t=>{
 const {w,reopen,input,abs}=await make(t)
 const submit=(service,edit)=>service.apply(service.proposePatch(edit))
 const first=submit(w,input)
 assert.equal(first.state,'APPLIED')
 assert.deepEqual(submit(reopen,structuredClone(input)),first)
 assert.throws(()=>submit(reopen,{...input,text:'other'}))
 assert.equal(readFileSync(abs,'utf8'),'after')
})
