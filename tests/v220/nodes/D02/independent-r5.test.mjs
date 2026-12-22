import test from 'node:test'
import assert from 'node:assert/strict'
import {openStore,scratchHere} from '../H04/fixtures.mjs'
import {OPERATIONS_RUNTIME,operations,stagingKey} from '../../../../apps/tally-host/src/operations-runtime/index.ts'
test('an earlier receipt cannot prove health while another effect on the same target is unresolved',async t=>{
 const tmp=scratchHere()
 t.after(tmp.remove)
 const {store}=await openStore(tmp.directory,OPERATIONS_RUNTIME)
 const stage={repoId:'orders',commit:'a'.repeat(40),tree:'b'.repeat(40),target:'synthetic',artifact:'c'.repeat(64),baseline:'old',
 report:'d'.repeat(64),script:'e'.repeat(64),rollback:'old',checks:['unit'],probes:['read'],window:30}
 const a=stagingKey(stage),b=stagingKey({...stage,artifact:'f'.repeat(64)})
 // Synthetic history only. The test never requests a switch or invokes a deployment adapter.
 store.transact(store.snapshot().revision,tx=>{
  for(const pin of [a,b]){
   const cmd={pin,action:'switch',desired:pin===a?stage.artifact:'f'.repeat(64),reason:'authorized',target:stage.target}
   tx.run('INSERT INTO switches VALUES(?,?,?,?)',[pin,'switch',JSON.stringify(cmd),pin===a?JSON.stringify({...cmd,actual:stage.artifact}):null])
  }
 })
 const e=operations(store,{read:()=>({stage}),send:()=>assert.fail(),readback:()=>null})
 let status
 try{status=e.observeHealth(a,{elapsed:35,checks:{read:true}})}catch{status='REFUSED'}
 assert.notEqual(status,'HEALTHY')
})
