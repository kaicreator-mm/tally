import assert from 'node:assert/strict'
import test from 'node:test'
import {catalog,preview,confirm,locations} from '../../../../apps/tally-web/src/features/v220/components/index.ts'
const scope={projectId:'orders',versionId:'2'},entry={name:'CSV',source:'factory',dependencies:[],version:'1',digest:'a'.repeat(64),compatible:true}
const newest={...entry,version:'2',digest:'b'.repeat(64)}
const pin=({name,source,version,digest})=>({name,source,version,digest})
const lock={...scope,revision:1,previous:null,roots:[{name:'CSV',version:'1'}],pins:[pin(entry)],digest:'c'.repeat(64)}
const next={...lock,revision:2,previous:lock.digest,pins:[pin(newest)],roots:[{name:'CSV',version:'2'}],digest:'d'.repeat(64)}
const view={...scope,complete:true,entries:[entry,newest],lock}
const change={...scope,name:'CSV',version:'2',expectedRevision:1}
const plan={...next,digest:'e'.repeat(64),affected:[{...scope,taskId:'D2',phase:'testing'}]}
test('absent evidence, an ambiguous catalog or a mismatched scope cannot confirm a pin',()=>{
  for(const bad of [{complete:false},{versionId:'3'},{entries:[entry,entry]},{entries:[{...entry,digest:''}]},
    {lock:{...lock,projectId:'other'}},{lock:{...lock,digest:''}}])assert.throws(()=>catalog(scope,{...view,...bad}))
  assert.match(locations(scope,'CSV & JSON','2'),/CSV%20%26%20JSON/)
})
test('the preview belongs to the selected release and exact affected tasks',()=>{
  assert.equal(preview(view,change,plan).affected[0].taskId,'D2')
  for(const bad of [{affected:[{...plan.affected[0],versionId:'3'}]},{pins:[pin(entry)]},{previous:null},{revision:1},{roots:[]}]){
    assert.throws(()=>preview(view,change,{...plan,...bad}))
  }
  assert.throws(()=>preview({...view,entries:[entry,{...newest,compatible:false}]},change,plan))
})
test('a stale response or lock mismatch never appears applied, old references remain intact',()=>{
  const updated={...view,lock:next}
  assert.deepEqual(confirm(view,change,plan,next,updated).lock,next)
  for(const bad of [view,{...updated,complete:false},{...updated,lock:{...next,digest:lock.digest}},
    {...updated,lock:{...next,pins:[pin(entry)]}},{...updated,entries:[entry]}])assert.throws(()=>confirm(view,change,plan,next,bad))
  assert.equal(view.lock.pins[0].version,'1')
})
