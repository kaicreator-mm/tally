import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {specialize} from '../../../../apps/tally-host/src/elements/r8/port.mjs'
import {dataRegistry,registry,resolve,sha} from '../../../../apps/tally-host/src/domains/catalog.ts'
import {valid} from '../../../../apps/tally-host/src/domains/state.ts'

const fit=[{id:'1',group:'a',role:'FIT',origin:'local',direction:'zh-my',source:'你好',target:'မင်္ဂလာပါ'}]
const row={...fit[0],id:'2',group:'b',role:'DEV_SELECTION',source:'早安'}
const spec={device:'cpu',seed:42,steps:6,rank:2,base:'copy-prior-v1',tokenizer:'unicode-char-v1',recovery:false,dev:[row]}
const run=async(delta,checkpoint,rows=fit)=>(await specialize('cpu-fit',JSON.stringify({spec:{...spec,...delta},fit:rows,inputs:'locked',...(checkpoint?{checkpoint}:{})}))).value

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
    assert.equal(output.D2Reason,'RECOVERY_DISABLED')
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

test('checkpoint identity covers recipe, inputs, weights and single halfway state',async()=>{
 const paused=await run({pause:true})
 assert.equal(paused.state,'paused')
 assert.equal(paused.step,3)
 const full=await run({})
 const resumed=await run({resume:'checkpoint'},paused)
 assert.deepEqual(resumed.E1,full.E1)
 for(const delta of [{seed:43},{rank:1},{steps:8},{dev:[{...row,source:'不同'}]}])
  await assert.rejects(run({...delta,resume:'checkpoint'},paused))
 await assert.rejects(run({resume:'checkpoint'},paused,[{...fit[0],source:'不同'}]))
 await assert.rejects(run({resume:'checkpoint',pause:true},paused))
 for(const change of [p=>p.step++,p=>p.pin='0'.repeat(64),p=>p.digest='0'.repeat(64),
  p=>p.weights[0][0][0]+=1]){
  const checkpoint=structuredClone(paused)
  change(checkpoint)
  await assert.rejects(run({resume:'checkpoint'},checkpoint))
 }
 await assert.rejects(run({dev:[{...row,target:'不存在'}]}))
 await assert.rejects(run({},undefined,[fit[0],{...fit[0],group:'other'}]))
})

test('independent reload rejects adapter, selection, export and comparison tampering',async()=>{
 const model=await run({recovery:true})
 const rescore=async value=>(await specialize('score-dev',JSON.stringify({model:value,dev:[row]}))).value
 const original=await rescore(model)
 assert.equal(original.selection.candidate,model.E2.candidate)
 for(const [name,change] of [
  ['adapter',m=>m.adapter.weights[0][0][0]+=1],['label',m=>m.E2.label=m.E2.label==='SFT'?'D2':'SFT'],
  ['candidate',m=>m.E2.candidate='0'.repeat(64)],['export-artifact',m=>m.export.artifact_digest='0'.repeat(64)],
  ['reload-evidence',m=>m.export.reload_evidence_digest='0'.repeat(64)],['base',m=>m.export.model_digest='0'.repeat(64)],
  ['code',m=>m.lock.code='0'.repeat(64)],['comparison',m=>m.comparison.comparable=false]]){
  const tampered=structuredClone(model)
  change(tampered)
  await assert.rejects(rescore(tampered),name)
 }
 await assert.rejects(specialize('score-dev',JSON.stringify({model,dev:[{...row,source:'不同'}]})))
 for(const [name,change] of [
  ['comparison-digest',m=>m.comparison.result_digest='0'.repeat(64)],
  ['D2-value',m=>m.D2='SKIPPED'],['D2-reason',m=>m.D2Reason='RECOVERY_DISABLED']]){
  const tampered=structuredClone(model)
  change(tampered)
  await assert.rejects(rescore(tampered),name)
 }
 const protocol=structuredClone(model)
 protocol.E2.protocol='0'.repeat(64)
 for(const arm of protocol.E1)arm.protocol=protocol.E2.protocol
 protocol.export.reload_evidence_digest=sha([protocol.E2.protocol,protocol.E2.candidate,protocol.E1[0].loss])
 await assert.rejects(rescore(protocol),'coordinated protocol change')
})

test('retention recovery receipt remains bound to actual arms and scores',async()=>{
 const fixture=(id,role,source,target)=>({...row,id,group:id,source,target,role})
 const fitRows=[fixture('1','FIT','甲','က'),fixture('2','FIT','甲乙','ခ')]
 const development=fixture('3','DEV_SELECTION','甲丙','က')
 const retention=fixture('4','RETENTION','甲丁','ခ')
 const model=await run({dev:[development],retention:[retention],steps:8,seed:1,recovery:true},undefined,fitRows)
 const rescore=async value=>(await specialize('score-dev',JSON.stringify({model:value,dev:[development]}))).value
 assert.equal(model.recovery.receipt.decision,'ROLLBACK_TO_BASELINE')
 await rescore(model)
 const replay=async value=>(await specialize('score-dev',JSON.stringify({model:value,fit:fitRows,replay:{dev:[development],retention:[retention]}}))).value
 const replayed=await replay(model)
 assert.equal(replayed.scope,'FULL_CPU_REPLAY')
 assert.ok(!JSON.stringify(replayed).includes(retention.source))
 assert.ok(!JSON.stringify(replayed).includes(retention.target))
 const drift=structuredClone(model)
 drift.E1[1].loss+=.01
 await assert.rejects(replay(drift),'non-winning arm loss drift')
 const retentionDrift=structuredClone(model)
 retentionDrift.recovery.losses[1]+=.01
 await assert.rejects(replay(retentionDrift),'retention loss drift')
 for(const [name,change] of [
  ['recipe',m=>m.lock.recipe.steps+=1],['input lock',m=>m.lock.inputs='0'.repeat(64)],
  ['candidate digest',m=>m.E1[1].candidate='0'.repeat(64)]
 ]){
  const tampered=structuredClone(model);change(tampered)
  await assert.rejects(replay(tampered),name)
 }
 for(const [name,pools,fit] of [
  ['DEV input',{dev:[{...development,source:'篡改'}],retention:[retention]},fitRows],
  ['RETENTION input',{dev:[development],retention:[{...retention,target:'က'}]},fitRows],
  ['FIT input',{dev:[development],retention:[retention]},[{...fitRows[0],source:'篡改'},fitRows[1]]]
 ])await assert.rejects(specialize('score-dev',JSON.stringify({model,fit,replay:pools})),name)
 for(const change of [m=>m.recovery.receipt.decision='CANDIDATE_ONLY',m=>m.recovery.receipt.base_digest='0'.repeat(64),
  m=>m.recovery.losses[0]+=1,m=>m.recovery.receipt.fit_manifest_digest='0'.repeat(64)]){
  const tampered=structuredClone(model)
  change(tampered)
  await assert.rejects(rescore(tampered))
 }
 const tie=await run({dev:[development],retention:[{...retention,target:'က'}],steps:8,seed:1,recovery:true},undefined,[fitRows[0]])
 assert.equal(tie.E2.label,'SFT')
 assert.equal(tie.E1[0].candidate,tie.E1[1].candidate)
 const coordinated=structuredClone(tie)
 coordinated.E2.label='D2'
 coordinated.recovery.receipt.decision='CANDIDATE_ONLY'
 await assert.rejects(rescore(coordinated),'tie cannot become a D2 recovery winner')
 const forged=structuredClone(tie)
 forged.E1[0].loss+=1
 forged.E2.label='D2'
 forged.recovery.receipt.decision='CANDIDATE_ONLY'
 forged.comparison.result_digest=sha(forged.E1)
 await assert.rejects(rescore(forged),'identical candidates cannot fabricate different arm losses')
 const held=structuredClone(tie)
 held.recovery.losses[0]+=1
 held.recovery.receipt.result_digest=sha(held.recovery.losses)
 await assert.rejects(rescore(held),'identical candidates cannot fabricate different retention losses')
 const invalidLabel=structuredClone(tie)
 invalidLabel.E2.label='OTHER'
 invalidLabel.recovery.receipt.decision='CANDIDATE_ONLY'
 await assert.rejects(rescore(invalidLabel),'unknown winner label')
})
