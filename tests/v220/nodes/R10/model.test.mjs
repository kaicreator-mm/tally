import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {specialize} from '../../../../apps/tally-host/src/elements/r8/port.mjs'
import {dataRegistry,registry,resolve,sha} from '../../../../apps/tally-host/src/domains/catalog.ts'
import {valid} from '../../../../apps/tally-host/src/domains/state.ts'

const fit=[{id:'1',group:'a',role:'FIT',origin:'local',direction:'zh-my',source:'你好',target:'မင်္ဂလာပါ'}]
const row={...fit[0],id:'2',group:'b',role:'DEV_SELECTION',source:'早安'}
const spec={device:'cpu',seed:42,steps:6,rank:2,base:'copy-prior-v1',tokenizer:'unicode-char-v1',recovery:false,dev:[row]}
const run=async delta=>(await specialize('cpu-fit',JSON.stringify({spec:{...spec,...delta},fit,inputs:'locked'}))).value

test('model migration preserves prior lock and isolates evaluation',()=>{
 const old=resolve(dataRegistry,'model.finetune',[],'a')
 assert.ok(valid(old))
 assert.deepEqual(old.missing,['training'])
 assert.ok(!resolve(registry,'model.evaluate',[],'a').nodes.some(x=>x.id==='recipe'))
})
test('three DEV input encodings never relabel FIT, final evaluation or retention',async()=>{
 for(const role of ['DEV_SELECTION','FIT','INDEPENDENT_EVAL','RETENTION']){
  const rows=[{...row,role}]
  for(const dev of [rows,JSON.stringify(rows[0]),{role:'DEV_SELECTION',rows,digest:sha(rows)}]){
   if(role==='DEV_SELECTION'){
    const output=await run({dev})
    assert.equal(output.D2,'SKIPPED')
    assert.equal(output.export.artifact_digest,output.E2.candidate)
   }else await assert.rejects(run({dev}))
  }
 }
 for(const bad of [{dev:[{...row,group:'a'}]},{dev:{rows:[row],role:'DEV_SELECTION',digest:''}},
  {device:'cuda'},{rank:0},{steps:33},{base:'fake'},{tokenizer:'other'}])await assert.rejects(run(bad))
})
test('D2 winner, loser, tie, missing score, protocol, candidate and budget matrix',()=>{
 const result=spawnSync(process.platform==='win32'?'python':'python3',['-I','-B','-c',`
import sys
sys.path.insert(0,'apps/tally-host/src/specialization')
from model_cpu import select,digest
def arm(label,loss):
 return dict(label=label,loss=loss,candidate=digest(label),adapter=label,protocol=digest('v1'),updates=4)
s=arm('SFT',1)
d=arm('D2',0)
assert select([s,d],True)==d
assert select([s,arm('D2',2)],True)==s
assert select([s,arm('D2',1)],True)==s
for pair in [[s],[dict(s,protocol=''),dict(d,protocol='')],[s,dict(d,loss=None)],
             [s,dict(d,candidate='wrong')],[s,dict(d,updates=5)],[s,dict(d,protocol='other')]]:
 try: select(pair,True)
 except ValueError: continue
 raise AssertionError(pair)
`],{encoding:'utf8'})
 assert.equal(result.status,0,result.stderr)
})

test('actual D2 wins, loses and rolls back when retention regresses',async()=>{
 const fixture=(id,role,source,target)=>({...row,id,group:id,source,target,role})
 const fit=[fixture('1','FIT','甲','က'),fixture('2','FIT','甲乙','ခ')]
 const compare=async(target,retention=[])=>{
  const dev=[fixture('3','DEV_SELECTION','甲丙',target)]
  const request={fit,inputs:'locked',spec:{...spec,dev,retention,steps:8,seed:1,recovery:true}}
  return (await specialize('cpu-fit',JSON.stringify(request))).value
 }
 const win=await compare('က')
 assert.equal(win.E2.label,'D2')
 assert.equal(win.D2,win.E2.candidate)
 assert.equal((await compare('ခ')).E2.label,'SFT')
 const rollback=await compare('က',[fixture('4','RETENTION','甲丁','ခ')])
 assert.equal(rollback.recovery.receipt.decision,'ROLLBACK_TO_BASELINE')
 assert.equal(rollback.E2.label,'SFT')
 await assert.rejects(compare('က',[fixture('4','RETENTION','甲丙','ခ')]))
})
