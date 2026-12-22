import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openStore,scratchHere} from '../H04/fixtures.mjs'
import {OPERATIONS_RUNTIME,operations,stagingKey} from '../../../../apps/tally-host/src/operations-runtime/index.ts'
async function sandbox(t){
 const tmp=scratchHere(),d=mkdtempSync(join(tmpdir(),'switch-')),path=join(d,'live')
 t.after(()=>{tmp.remove();rmSync(d,{recursive:true,force:true})})
 const {store,other}=await openStore(tmp.directory,OPERATIONS_RUNTIME)
 const stage={repoId:'orders',commit:'a'.repeat(40),tree:'b'.repeat(40),target:'sandbox',artifact:'c'.repeat(64),baseline:'old',
  report:'d'.repeat(64),script:'e'.repeat(64),rollback:'old',checks:['unit'],probes:['read','write'],window:30}
 const pin=stagingKey(stage),authority={stage,release:true,approval:{pin,action:'switch',owner:'ops',expires:600},now:20,
  ci:[{repoId:'orders',commit:stage.commit,pipeline:'100',name:'unit',state:'success'}],staged:pin,compatible:true,rollbackReady:true,isolated:true}
 let writes=0,seen=null,visible=false
 writeFileSync(path,'old')
 const port={read:()=>authority,send:m=>{writes++;writeFileSync(path,m.desired);seen=m;throw Error('lost')},
 readback:()=>visible&&seen?{...seen,actual:readFileSync(path,'utf8')}:null}
 return {a:operations(store,port),b:operations(other,port),pin,authority,count:()=>writes,reveal:()=>{visible=true},actual:()=>readFileSync(path,'utf8')}
}
for(const action of ['recover','rollback'])test('isolated '+action+' starts only after observed switch and write isolation',async t=>{
 const {a,b,pin,authority,count,reveal,actual}=await sandbox(t)
 assert.equal((await a.requestSwitch(pin)).state,'UNKNOWN')
 assert.equal((await b.requestSwitch(pin)).state,'UNKNOWN');assert.equal(count(),1)
 reveal();assert.equal((await a.requestSwitch(pin)).state,'OBSERVED')
 assert.equal(a.observeHealth(pin,{elapsed:35,checks:{read:true}}),'ISOLATE')
 authority.approval.action=action
 assert.equal((await b[action](pin,'read error')).state,'OBSERVED')
 assert.equal(count(),2);assert.equal(actual(),action==='rollback'?'old':authority.stage.artifact)
 assert.equal(b.observeHealth(pin,{elapsed:31,checks:{read:true,write:true}}),'HEALTHY')
})
test('a changed target, missing authorization, unready rollback or wrong CI SHA prevents a switch',async t=>{
 for(const change of [{now:600},{release:false},{rollbackReady:false},{ci:[]},{staged:'other'},{approval:null}]){
  const {a,pin,authority,count}=await sandbox(t);Object.assign(authority,change)
  await assert.rejects(a.requestSwitch(pin));assert.equal(count(),0)
 }
 const {a,pin,authority}=await sandbox(t)
 authority.ci[0].commit='wrong';await assert.rejects(a.requestSwitch(pin))
 authority.stage.target='wrong';await assert.rejects(a.requestSwitch(pin))
})
test('a different report cannot bypass unresolved effects on the same target',async t=>{
 const {a,b,pin,authority,count,reveal}=await sandbox(t)
 assert.equal((await a.requestSwitch(pin)).state,'UNKNOWN')
 authority.stage.report='7'.repeat(64)
 const next=stagingKey(authority.stage)
 authority.staged=authority.approval.pin=next
 await assert.rejects(b.requestSwitch(next),/PENDING|CONFLICT/)
 assert.equal(count(),1)
 reveal()
 assert.equal((await b.requestSwitch(pin)).state,'OBSERVED')
 assert.equal(count(),1)
 assert.equal((await a.requestSwitch(next)).state,'OBSERVED')
 assert.equal(count(),2)
})
test('reconciliation can only read the journalled operation and never initiates a switch',async t=>{
 const {a,b,pin,count,reveal}=await sandbox(t)
 assert.throws(()=>b.reconcile(pin,'switch'),/UNKNOWN/)
 assert.equal(count(),0)
 assert.equal((await a.requestSwitch(pin)).state,'UNKNOWN')
 assert.equal((await b.reconcile(pin,'switch')).state,'UNKNOWN')
 reveal()
 assert.equal((await b.reconcile(pin,'switch')).state,'OBSERVED')
 assert.equal(count(),1)
})
