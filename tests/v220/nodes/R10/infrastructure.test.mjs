import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {canonical,parseManifestJSON} from '../../../../packages/tally-contracts/src/extensions.ts'
import {catalog,context,manifests,ordered,registry,resolve,sha,suggest} from '../../../../apps/tally-host/src/domains/catalog.ts'
import {createNew,openKnown} from '../../../../apps/tally-host/src/storage/index.ts'
import {executeOnce,cancelObserved,extensionMigration} from '../../../../apps/tally-host/src/domains/state.ts'
import {checkBytes} from '../../../../scripts/v220/sdk-digest.mjs'
import {fileURLToPath} from 'node:url'
const root=new URL('../../../../',import.meta.url)
test('exact SDK core, public entry and UI and host Elements pins',async()=>{
 const path='apps/tally-host/'
 const tgz=fileURLToPath(new URL(path+'dist/vendor/kaicreator-domain-harness-0.11.11.tgz',root))
 assert.equal(checkBytes('core',tgz).kind,'core')
 assert.throws(()=>checkBytes('core',tgz,{core:'wrong',archiveBytes:2000000}))
 for(const dir of ['apps/tally-web/src/elements/r107/','apps/tally-host/src/elements/r108/']){
  const pin=JSON.parse(readFileSync(new URL(dir+'pin.json',root),'utf8'))
  for(const [name,digest] of Object.entries(pin.sha256??pin.hashes))
   assert.equal(createHash('sha256').update(readFileSync(new URL(dir+name,root),'utf8').replaceAll('\r\n','\n')).digest('hex'),digest,name)
 }
 assert.equal(suggest('模型微调').type,'model.finetune')
 assert.equal(suggest('数据集与微调').clarify,true)
 assert.equal(suggest('???').clarify,true)
})
test('canonical JSON, duplicate keys, order and namespace pins',()=>{
 assert.equal(sha({b:0,a:1}),sha({a:1,b:0}))
 assert.notEqual(sha([1,2]),sha([2,1]))
 assert.throws(()=>canonical(NaN))
 assert.throws(()=>parseManifestJSON('{"value":{"a":0,"\\u0061":2}}'))
 assert.deepEqual(parseManifestJSON('{"a":"}","b":[1]}'),{a:'}',b:[1]})
 assert.equal(catalog([...manifests].reverse()).digest,registry.digest)
 assert.throws(()=>catalog([...manifests,manifests[0]]))
 for(const bad of [{version:'latest'},{sdk:'*'},{view:'javascript:'},{types:['foreign.type']}]){
  assert.throws(()=>catalog([{...manifests[0],...bad},...manifests.slice(1)]))
 }
})
test('typed bindings, missing or ambiguous providers, cycle and unknown slot',()=>{
 const base=resolve(registry,'software.development',[],sha([]))
 assert.deepEqual(base.nodes.find(n=>n.id==='QA').parents,['Q2','Q3'])
 const node=base.nodes[0]
 for(const bad of [{parents:[node.id]},{phase:'no'},{parents:['other']}]){
  assert.throws(()=>ordered([{...node,...bad}]))
 }
 assert.throws(()=>resolve(registry,'missing.type',[],sha([])))
 assert.throws(()=>resolve(registry,'data.dataset',['data'],sha([])))
 const models=structuredClone(manifests)
 models.find(m=>m.id==='model').provides=[]
 const required=models.find(m=>m.id==='model').requires
 models[0].provides=required
 assert.equal(resolve(catalog(models),'model.finetune',[],sha([])).bindings.length,1)
 models[1].provides=required
 assert.throws(()=>resolve(catalog(models),'model.finetune',['software'],sha([])),/AMBIGUOUS/)
 models[0].provides=[{...required[0],role:'TEST'}]
 assert.deepEqual(resolve(catalog(models),'model.finetune',[],sha([])).missing,['training'])
})
test('bounded advisory context distinguishes no request, no match, denied and partial',()=>{
 const cards=resolve(registry,'data.dataset',[],sha([])).knowledge
 assert.equal(context(cards,'',true).status,'NOT_REQUIRED')
 assert.equal(context(cards,'数据',false).status,'DENIED')
 assert.equal(context(cards,'absent',true).status,'MISS')
 assert.equal(context(cards,'数据',true,1).status,'TRUNCATED')
 assert.equal(context([{...cards[0],topic:'မြန်မာ'}],'မြန်မာ',true).status,'MATCH')
})
test('durable unknown blocks competing lease and replays observation only after restart',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'r10-'))
 const opts={directory,namespace:'tally',migrations:[extensionMigration]}
 let {store}=createNew(opts)
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true})})
 const a={key:{projectId:'p',versionId:'v',phase:'implementation',taskId:'t'},build:'b',inputs:'i',checkpoint:null,provider:'fixed',attempt:1,graphRevision:1,device:'dev'}
 let starts=0,reads=0,signals=0
 const receipt={sha256:sha('output'),value:'output'}
 const port={lease:{device:'dev',expires:Date.now()+60000},run:async()=>{starts++;throw Error('offline')},observe:async()=>{reads++;return {state:'complete',receipt}},
  identity:async()=>null,cancel:async()=>{signals++}}
 const auth=async()=>{}
 await assert.rejects(executeOnce(store,a,{...port,lease:{device:'dev',expires:0}},auth))
 await assert.rejects(executeOnce(store,{...a,checkpoint:'stale'},{...port,checkpoint:async()=>sha('wrong')},auth))
 await assert.rejects(executeOnce(store,a,port,auth))
 store.close()
 ;({store}=openKnown(opts))
 await assert.rejects(executeOnce(store,{...a,attempt:2},port,auth))
 await assert.rejects(executeOnce(store,{...a,checkpoint:'wrong'},port,auth))
 await assert.rejects(cancelObserved(store,a,port,auth))
 await assert.rejects(executeOnce(store,a,port,async()=>{throw Error('revoked')}))
 assert.deepEqual(await executeOnce(store,a,port,auth),receipt)
 assert.deepEqual(await executeOnce(store,a,port,auth),receipt)
 assert.deepEqual([starts,reads,signals],[1,1,0])
})
import {auditProgress} from '../../../../scripts/v220/r10-elements.mjs'
test('R11.1 progress discovery is inert and incompatible callbacks are rejected',()=>{
 const probe=JSON.parse(readFileSync(new URL('progress.contract.json',import.meta.url),'utf8'))
 assert.equal(auditProgress(probe).version,'0.1.0-alpha.12')
 probe.result.signature.result.methods.pop()
 assert.throws(()=>auditProgress(probe))
})
