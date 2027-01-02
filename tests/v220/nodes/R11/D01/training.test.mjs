import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {cpSync,existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {parseCheckpoint,runEffect,sha256} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import {checkpointPath,dev,entry,execute,fit,makeRun,recipe,reload,reloadEntry,request,resultPath,root,train} from './fixture.mjs'

const workspace=t=>{
  const path=mkdtempSync(join(tmpdir(),'tally-r11-d01-'))
  t.after(()=>rmSync(path,{recursive:true,force:true}))
  return path
}
const pausedAt=(path,run=makeRun())=>train(request(path,{run,pause:true}))
const copy=(source,destination)=>cpSync(source,destination,{recursive:true})

test('pause commits a complete step and resume starts at the next step with the exact total',t=>{
  const root=workspace(t),continuous=join(root,'continuous'),interrupted=join(root,'interrupted')
  const full=train(request(continuous))
  assert.equal(full.state,'complete')
  assert.equal(full.resumedAt,0)
  assert.equal(full.actualSteps,6)
  assert.equal(full.actualSteps,full.lock.recipe.steps)
  assert.equal(full.nextStep,7)
  assert.deepEqual(full.completedSteps,[1,2,3,4,5,6])
  const paused=pausedAt(interrupted)
  assert.equal(paused.state,'paused')
  assert.equal(paused.actualSteps,3)
  assert.equal(paused.actualSteps,paused.checkpoint.globalStep)
  assert.equal(paused.nextStep,4)
  assert.equal(paused.checkpoint.globalStep,3)
  assert.equal(parseCheckpoint(paused.checkpoint).ok,true)
  assert.ok(paused.checkpoint.shards.length>=2)
  const resumed=train(request(interrupted,{resume:true}))
  assert.equal(resumed.state,'complete')
  assert.equal(resumed.resumedAt,3)
  assert.equal(resumed.nextStep,7)
  assert.equal(resumed.actualSteps,6)
  assert.equal(resumed.actualSteps,resumed.lock.recipe.steps)
  assert.deepEqual(resumed.completedSteps,[1,2,3,4,5,6])
  for(const field of ['adapter','E1','E2','lock','pin'])assert.deepEqual(resumed[field],full[field],field)
})

test('seed, recipe, base and tokenizer changes cannot consume a paused checkpoint',t=>{
  const root=workspace(t),original=join(root,'original')
  pausedAt(original)
  const current=makeRun()
  for(const [name,run,fixedRecipe] of [
    ['seed',makeRun({seed:43}),recipe],
    ['recipe-id',makeRun({recipe:{...current.recipe,id:'other-recipe'}}),recipe],
    ['recipe-rank',makeRun({}, {rank:4}),{...recipe,rank:4}],
  ]){
    const target=join(root,name);copy(original,target)
    const result=execute(entry,request(target,{run,recipe:fixedRecipe,resume:true}))
    assert.notEqual(result.status,0,name)
    assert.equal(existsSync(resultPath(target)),false,name)
  }
  for(const [name,run,field,value] of [
    ['base',makeRun({base:{...current.base,id:'other-base'}}),'base','other-base'],
    ['tokenizer',makeRun({tokenizer:{...current.tokenizer,id:'other-tokenizer'}}),'tokenizer','other-tokenizer'],
  ]){
    const target=join(root,name);copy(original,target)
    const mapped=request(target,{resume:true})
    const tampered={...mapped,run,spec:{...mapped.spec,[field]:value}}
    const result=execute(entry,tampered)
    assert.notEqual(result.status,0,name)
    assert.match(result.stderr,new RegExp(field),name)
    assert.equal(existsSync(resultPath(target)),false,name)
  }
  const lockTarget=join(root,'runLock');copy(original,lockTarget)
  const lockTampered=structuredClone(request(lockTarget,{resume:true}))
  lockTampered.run.runLock='0'.repeat(64)
  const lockResult=execute(entry,lockTampered)
  assert.notEqual(lockResult.status,0,'runLock')
  assert.match(lockResult.stderr,/runLock|RunSpec/, 'runLock')
  assert.equal(existsSync(resultPath(lockTarget)),false,'runLock')
  const valid=train(request(original,{resume:true}))
  assert.equal(valid.actualSteps,6)
  assert.equal(valid.nextStep,7)
})

test('TS-mapped request feeds entry.py directly and tampered TS output refuses without result',t=>{
  const base=workspace(t),direct=join(base,'direct')
  const mapped=request(direct)
  assert.equal(mapped.action,'train')
  assert.equal(mapped.workDir,direct)
  const done=train(mapped)
  assert.equal(done.state,'complete')
  assert.equal(done.actualSteps,done.lock.recipe.steps)
  assert.equal(done.nextStep,7)
  const cases=[
    ['runLock',req=>{req.run.runLock='0'.repeat(64)},/runLock|RunSpec/],
    ['codeDigest',req=>{req.run=makeRun({codeDigest:'0'.repeat(64)})},/codeDigest/],
    ['base',req=>{req.run=makeRun({base:{...req.run.base,id:'other-base'}});req.spec.base='other-base'},/base/],
    ['tokenizer',req=>{req.run=makeRun({tokenizer:{...req.run.tokenizer,id:'other-tokenizer'}});req.spec.tokenizer='other-tokenizer'},/tokenizer/],
    ['adapter',req=>{req.run=makeRun({adapter:{...req.run.adapter,id:'other-adapter'}})},/adapter/],
    ['precision',req=>{req.precision='BF16'},/precision/],
    ['specSteps',req=>{req.spec.steps=8},/step|budget/],
    ['samplingOrder',req=>{req.samplingOrder=['fit-2','fit-1']},/sampling/],
    ['inputs',req=>{req.inputs='0'.repeat(64)},/inputs|sourceLock/],
    ['workDir',req=>{req.workDir='relative/path'},/workDir/],
  ]
  for(const [name,mutate,expected] of cases){
    const dir=join(base,name),tampered=structuredClone(request(dir))
    mutate(tampered)
    const result=execute(entry,tampered)
    assert.notEqual(result.status,0,name)
    assert.match(result.stderr,expected,name)
    assert.equal(existsSync(resultPath(dir)),false,name)
  }
})

test('incomplete optimizer, missing manifest and corrupted weight shards refuse recovery',t=>{
  const root=workspace(t),original=join(root,'original')
  pausedAt(original)
  for(const name of ['optimizer','manifest','shard']){
    const target=join(root,name);copy(original,target)
    const directory=checkpointPath(target)
    if(name==='optimizer')rmSync(join(directory,'optimizer.json'))
    if(name==='manifest')rmSync(join(directory,'checkpoint.json'))
    if(name==='shard')writeFileSync(join(directory,'weights-0.json'),'{"corrupted":true}\n')
    const result=execute(entry,request(target,{resume:true}))
    assert.notEqual(result.status,0,name)
    assert.match(result.stderr,name==='optimizer'?/optimizer/i:name==='manifest'?/manifest/i:/digest|shard/i)
    assert.equal(existsSync(resultPath(target)),false,name)
  }
  assert.equal(train(request(original,{resume:true})).actualSteps,6)
})

test('independent process reload produces comparable translations for continuous and resumed models',t=>{
  const rootDir=workspace(t),continuous=join(rootDir,'continuous'),interrupted=join(rootDir,'interrupted')
  train(request(continuous))
  pausedAt(interrupted)
  train(request(interrupted,{resume:true}))
  const left=reload(resultPath(continuous)),right=reload(resultPath(interrupted))
  assert.equal(left.scope,'INDEPENDENT_PROCESS_RELOAD')
  assert.equal(right.scope,'INDEPENDENT_PROCESS_RELOAD')
  assert.equal(left.base,'copy-prior-v1')
  assert.equal(left.tokenizer,'unicode-char-v1')
  assert.equal(left.adapter,'low-rank-residual')
  assert.equal(right.base,left.base)
  assert.equal(right.tokenizer,left.tokenizer)
  assert.equal(right.adapter,left.adapter)
  assert.ok(left.translations[0].text.length>0)
  assert.deepEqual(left.translations,right.translations)
  assert.equal(left.score.loss,right.score.loss)
  assert.equal(left.modelDigest,right.modelDigest)
})

test('checkpoint manifest and backend receipt bind the fixed worker, RunSpec and ordered sampling',t=>{
  const dir=join(workspace(t),'paused'),input=request(dir,{pause:true})
  const paused=train(input),contract=paused.checkpoint
  assert.equal(parseCheckpoint(contract).ok,true)
  assert.equal(contract.globalStep,3)
  assert.equal(contract.runLock,input.run.runLock)
  assert.equal(contract.effect,runEffect({key:input.run.key,graphRevision:input.run.graphRevision,attempt:1}))
  assert.equal(contract.scaler,null)
  assert.deepEqual(contract.shards.map(pin=>pin.id),['weights-0','weights-1','state'])
  const files=['weights-0.json','weights-1.json','state.json']
  contract.shards.forEach((pin,index)=>{
    const bytes=readFileSync(join(checkpointPath(dir),files[index]))
    assert.equal(createHash('sha256').update(bytes).digest('hex'),pin.sha)
    assert.equal(bytes.length,contract.shardBytes[index])
  })
  const workerBytes=readFileSync(join(root,'apps','tally-host','src','specialization','worker.py'))
  const codeBytes=readFileSync(join(root,'apps','tally-host','src','specialization','model_cpu.py'))
  const backend=paused.fixedBackend
  assert.equal(backend.worker,'apps/tally-host/src/specialization/worker.py')
  assert.equal(backend.workerDigest,createHash('sha256').update(workerBytes).digest('hex'))
  assert.equal(backend.codeDigest,createHash('sha256').update(codeBytes).digest('hex'))
  assert.equal(backend.trainAction,'cpu-fit')
  assert.equal(backend.reloadAction,'score-dev')
  assert.equal(backend.precision,'FP32')
  assert.equal(backend.adapter,'low-rank-residual')
  assert.equal(backend.base,'copy-prior-v1')
  assert.equal(backend.tokenizer,'unicode-char-v1')
  assert.equal(backend.device,'cpu')
  assert.equal(backend.rank,2)
  assert.equal(backend.seed,42)
  assert.equal(backend.steps,6)
  assert.equal(backend.recovery,false)
  assert.equal(backend.environmentDigest,input.run.environmentDigest)
  assert.equal(backend.samplingOrder,sha256(['fit-1','fit-2']))
  assert.equal(backend.runLock,input.run.runLock)
  assert.equal(backend.effect,contract.effect)
})

test('resume rejects changed fit or DEV, incomplete state files and checkpoint reuse',t=>{
  const base=workspace(t),original=join(base,'original')
  pausedAt(original)
  const cases=[
    ['fit',{fit:[{...fit[0],target:'ခ'},fit[1]]},/FIT/],
    ['dev',{dev:[{...dev[0],source:'甲丁'}]},/checkpoint/i],
    ['scheduler',null,/scheduler/i],
    ['rng',null,/rng/i],
    ['optimizer-content',null,/optimizer/i],
  ]
  for(const [name,delta,expected] of cases){
    const target=join(base,name);copy(original,target)
    if(name==='scheduler')rmSync(join(checkpointPath(target),'scheduler.json'))
    if(name==='rng')writeFileSync(join(checkpointPath(target),'rng.json'),'{')
    if(name==='optimizer-content')writeFileSync(join(checkpointPath(target),'optimizer.json'),'{}')
    const result=execute(entry,request(target,{resume:true,...(delta??{})}))
    assert.notEqual(result.status,0,name)
    assert.match(result.stderr,expected,name)
    assert.equal(existsSync(resultPath(target)),false,name)
  }
  assert.equal(train(request(original,{resume:true})).actualSteps,6)
  const again=execute(entry,request(original,{resume:true}))
  assert.notEqual(again.status,0,'checkpoint reuse')
  assert.match(again.stderr,/result already exists/i)
})

test('independent reload refuses tampered adapter and mismatched DEV provenance',t=>{
  const dir=join(workspace(t),'model'),path=resultPath(dir)
  train(request(dir))
  const original=readFileSync(path)
  const tampered=JSON.parse(original)
  tampered.adapter.weights[0][0][0]+=1
  writeFileSync(path,JSON.stringify(tampered))
  const bad=execute(reloadEntry,{modelPath:path,dev})
  assert.notEqual(bad.status,0,'tampered adapter')
  writeFileSync(path,original)
  const wrongDev=execute(reloadEntry,{modelPath:path,dev:[{...dev[0],source:'甲丁'}]})
  assert.notEqual(wrongDev.status,0,'wrong DEV')
  const valid=reload(path)
  assert.equal(valid.scope,'INDEPENDENT_PROCESS_RELOAD')
  assert.equal(valid.base,'copy-prior-v1')
  assert.equal(valid.tokenizer,'unicode-char-v1')
  assert.equal(valid.adapter,'low-rank-residual')
  assert.equal(valid.translations.length,dev.length)
})
