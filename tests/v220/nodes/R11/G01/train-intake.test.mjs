import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {existsSync,mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {parseSourceLock,parseRunSpec,runEffect} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import {makeRun,recipe,fit,dev} from '../D01/fixture.mjs'
import {world,dataRows,tempDir} from './helpers.mjs'

const ok=(reply,status=200)=>{assert.equal(reply.status,status,JSON.stringify(reply.body));return reply.body}
const sha=value=>createHash('sha256').update(value).digest('hex')
const writeJsonl=(path,rows)=>{const text=rows.map(r=>JSON.stringify(r)).join('\n')+'\n';writeFileSync(path,text,'utf8');return sha(text)}
const writeText=(path,text)=>{writeFileSync(path,text,'utf8');return sha(text)}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function until(fn,timeout=30000){
 const end=Date.now()+timeout
 let last
 while(Date.now()<end){
  try{const value=await fn();if(value)return value}catch(error){last=error}
  await sleep(80)
 }
 throw last??Error('TIMEOUT')
}
function runFor(w,overrides={}){
 return makeRun({key:{projectId:w.scope.projectId,versionId:w.scope.versionId,phase:'implementation',taskId:'r11-fixture'},
  sourceLock:'ef'.repeat(32),planDigest:'aa'.repeat(32),graphRevision:1,...overrides})
}
const planBody=run=>({kind:'fixed-train',runSpec:run,recipe,fit,dev,retention:[],device:'cpu-0'})

test('G01-04 fixed train runs through durable worker executeOnce/lease/domain_attempts/r11_workers, delivers once and reloads',async t=>{
 const dir=tempDir(),dataRoot=join(dir,'r11')
 const w=await world(t,{directory:dir,r11:{dataRoot,devices:['cpu-0']}})
 const read=ok(await w.r11.get(w.scope))
 const run=runFor(w)
 assert.equal(parseRunSpec(run).ok,true)
 const badRun=runFor(w,{codeDigest:'0'.repeat(64)})
 ok(await w.r11.post(w.scope,{action:'plan',revision:read.revision,...planBody(badRun)}),422)
 const plan=ok(await w.r11.post(w.scope,{action:'plan',revision:read.revision,...planBody(run)}))
 assert.equal(plan.kind,'fixed-train')
 assert.equal(plan.state,'planned')
 assert.equal(plan.runLock,run.runLock)
 assert.equal(plan.fit,2)
 const pre=ok(await w.r11.post(w.scope,{action:'preflight',revision:plan.revision,planId:plan.planId}))
 assert.equal(pre.ready,true)
 assert.equal(dataRows(w.store,'SELECT effect FROM domain_attempts').length,0,'preflight must not train')
 assert.equal(dataRows(w.store,'SELECT effect FROM r11_workers').length,0)
 assert.equal(dataRows(w.store,'SELECT run_id FROM r11_train_runs').length,0)
 ok(await w.r11.post(w.scope,{action:'train',revision:plan.revision,planId:plan.planId}),422)
 const started=ok(await w.r11.post(w.scope,{action:'train',revision:plan.revision,planId:plan.planId,confirm:true}))
 assert.ok(['running','waiting'].includes(started.state),JSON.stringify(started))
 assert.equal(started.attempt,1)
 const expectedAttempt={key:run.key,graphRevision:run.graphRevision,attempt:1,provider:'r11-fixed-train',
  build:plan.planId,device:'cpu-0',inputs:run.sourceLock,checkpoint:null}
 const effect=runEffect(expectedAttempt)
 assert.equal(started.effect,effect)
 assert.equal(dataRows(w.store,'SELECT effect FROM domain_attempts').length,1)
 assert.equal(dataRows(w.store,'SELECT state FROM domain_attempts WHERE effect=?',[effect])[0].state,'running')
 const workers=dataRows(w.store,'SELECT effect,device,epoch,state FROM r11_workers WHERE effect=?',[effect])
 assert.equal(workers.length,1)
 assert.equal(workers[0].device,'cpu-0')
 const leases=dataRows(w.store,'SELECT device,effect,epoch FROM r11_worker_leases WHERE device=?',['cpu-0'])
 assert.equal(leases.length,1)
 assert.equal(leases[0].effect,effect)
 const timeline=dataRows(w.store,'SELECT type FROM r11_worker_timeline WHERE effect=? ORDER BY seq',[effect]).map(row=>row.type)
 assert.ok(timeline.includes('SUBMIT')&&timeline.includes('DISPATCH'))
 assert.equal(dataRows(w.store,'SELECT effect FROM r11_deliveries').length,0)
 const done=await until(async()=>{
  const body=ok(await w.r11.post(w.scope,{action:'observe',revision:started.revision,effect,attempt:1}))
  return body.state==='complete'?body:null
 })
 assert.equal(done.attempt,1)
 assert.equal(done.effect,effect)
 assert.match(done.receipt.sha256,/^[a-f0-9]{64}$/)
 assert.equal(done.receipt.value.state,'complete')
 assert.equal(done.receipt.value.actualSteps,6)
 assert.match(done.receipt.value.resultDigest,/^[a-f0-9]{64}$/)
 assert.equal(dataRows(w.store,'SELECT state FROM domain_attempts WHERE effect=?',[effect])[0].state,'complete')
 const delivered=ok(await w.r11.post(w.scope,{action:'deliver',revision:started.revision,effect,attempt:1,confirm:true}))
 assert.equal(delivered.resultDigest,done.receipt.sha256)
 assert.equal(delivered.value.actualSteps,6)
 assert.equal(dataRows(w.store,'SELECT effect FROM r11_deliveries').length,1)
 assert.equal(dataRows(w.store,'SELECT id FROM r11_deliveries').length,1)
 assert.equal(dataRows(w.store,'SELECT state FROM r11_plans WHERE id=?',[plan.planId])[0].state,'delivered')
 const again=ok(await w.r11.post(w.scope,{action:'deliver',revision:delivered.revision,effect,attempt:1,confirm:true}))
 assert.equal(again.idempotent,true)
 assert.equal(again.deliveryId,delivered.deliveryId)
 assert.equal(dataRows(w.store,'SELECT id FROM r11_deliveries').length,1)
 const resubmit=ok(await w.r11.post(w.scope,{action:'train',revision:delivered.revision,planId:plan.planId,confirm:true}))
 assert.equal(resubmit.state,'complete')
 assert.equal(resubmit.attempt,1)
 assert.equal(resubmit.effect,effect)
 assert.equal(dataRows(w.store,'SELECT effect FROM domain_attempts').length,1)
 const reloaded=ok(await w.r11.post(w.scope,{action:'reload',revision:delivered.revision,effect,attempt:1}))
 assert.equal(reloaded.revision,delivered.revision)
 assert.equal(reloaded.scope,'INDEPENDENT_PROCESS_RELOAD')
 assert.equal(reloaded.base,'copy-prior-v1')
 assert.equal(reloaded.tokenizer,'unicode-char-v1')
 assert.equal(reloaded.adapter,'low-rank-residual')
 assert.equal(reloaded.translations.length,1)
 assert.match(reloaded.modelDigest,/^[a-f0-9]{64}$/)
 ok(await w.r11.post(w.scope,{action:'reload',revision:delivered.revision,effect,attempt:2}),409)
 await w.restart()
 const view=ok(await w.r11.get(w.scope))
 assert.equal(view.trains.length,1)
 assert.equal(view.trains[0].planId,plan.planId)
 assert.equal(view.trains[0].actualSteps,6)
 assert.equal(view.deliveries.length,1)
 const afterRestart=ok(await w.r11.post(w.scope,{action:'reload',revision:view.revision,effect}))
 assert.equal(afterRestart.revision,view.revision)
 assert.deepEqual(afterRestart.translations,reloaded.translations)
})

test('G01-11 missing worker-entry rejects fixed train before any ledger row',async t=>{
 const dir=tempDir(),missing=join(dir,'missing-worker-entry.ts')
 const w=await world(t,{directory:dir,r11:{dataRoot:join(dir,'r11'),workerEntry:missing,devices:['cpu-0']}})
 const read=ok(await w.r11.get(w.scope))
 const plan=ok(await w.r11.post(w.scope,{action:'plan',revision:read.revision,...planBody(runFor(w))}))
 ok(await w.r11.post(w.scope,{action:'preflight',revision:plan.revision,planId:plan.planId}),503)
 ok(await w.r11.post(w.scope,{action:'train',revision:plan.revision,planId:plan.planId,confirm:true}),503)
 ok(await w.r11.post(w.scope,{action:'submit',revision:plan.revision,planId:plan.planId,confirm:true}),503)
 assert.equal(dataRows(w.store,'SELECT effect FROM domain_attempts').length,0)
 assert.equal(dataRows(w.store,'SELECT effect FROM r11_workers').length,0)
 assert.equal(dataRows(w.store,'SELECT effect FROM r11_worker_leases').length,0)
 assert.equal(existsSync(join(dir,'r11','workers')),false)
})

test('G01-12 train completion and delivery recheck permission after training',async t=>{
 const dir=tempDir(),dataRoot=join(dir,'r11')
 const w=await world(t,{directory:dir,r11:{dataRoot,devices:['cpu-0']}})
 const read=ok(await w.r11.get(w.scope))
 const run=runFor(w)
 const plan=ok(await w.r11.post(w.scope,{action:'plan',revision:read.revision,...planBody(run)}))
 const started=ok(await w.r11.post(w.scope,{action:'train',revision:plan.revision,planId:plan.planId,confirm:true}))
 const resultFile=join(dataRoot,'workers',started.effect,'result.json')
 await until(()=>existsSync(resultFile),30000)
 // Revoke before observing completion: Host must refuse and must not mark the attempt complete.
 w.store.transact(w.store.snapshot().revision,tx=>{tx.run('DELETE FROM grants WHERE project_id=? AND account_id=?',[w.scope.projectId,w.client.accountId])})
 ok(await w.r11.post(w.scope,{action:'observe',revision:started.revision,effect:started.effect,attempt:1}),403)
 assert.equal(dataRows(w.store,'SELECT state FROM domain_attempts WHERE effect=?',[started.effect])[0].state,'running')
 // Restore the grant and finish observation.
 w.store.transact(w.store.snapshot().revision,tx=>{tx.run('INSERT INTO grants(project_id,account_id,access) VALUES(?,?,?)',[w.scope.projectId,w.client.accountId,'write'])})
 const done=ok(await w.r11.post(w.scope,{action:'observe',revision:started.revision,effect:started.effect,attempt:1}))
 assert.equal(done.state,'complete')
 // Revoke before delivery: no delivery row may be written.
 w.store.transact(w.store.snapshot().revision,tx=>{tx.run('DELETE FROM grants WHERE project_id=? AND account_id=?',[w.scope.projectId,w.client.accountId])})
 ok(await w.r11.post(w.scope,{action:'deliver',revision:started.revision,effect:started.effect,attempt:1,confirm:true}),403)
 assert.equal(dataRows(w.store,'SELECT effect FROM r11_deliveries').length,0)
 w.store.transact(w.store.snapshot().revision,tx=>{tx.run('INSERT INTO grants(project_id,account_id,access) VALUES(?,?,?)',[w.scope.projectId,w.client.accountId,'write'])})
 const delivered=ok(await w.r11.post(w.scope,{action:'deliver',revision:started.revision,effect:started.effect,attempt:1,confirm:true}))
 assert.equal(delivered.value.actualSteps,6)
})

test('G01-05 B01 intake runs under the Host root, rejects path escape and never returns corpus text',async t=>{
 const dir=tempDir()
 const intakeRoot=join(dir,'intake')
 mkdirSync(intakeRoot,{recursive:true})
 const w=await world(t,{directory:dir,r11:{dataRoot:join(dir,'r11'),intakeRoot,devices:['cpu-0']}})
 const ZH=['今天我们在菜市场买新鲜的蔬菜和水果','学校图书馆周末延长开放到晚上十点整',
  '医生提醒病人按时服药并且注意休息','明天早上八点乘坐火车前往曼德勒市',
  '邮局工作人员帮助旅客填写国际包裹单','书店位于十字路口东北方向拐角处旁边']
 const MY=['မင်္ဂလာပါ ဒီနေ့ ဈေးမှာ အသီးအနှံစားစရာတွေ ဝယ်ပါမယ်','ကျောင်းစာကြည့်တိုက်ကို သီတင်းပတ်ချဲ့ထွင် နေ့လည် ဆယ်နာရီအထိ ဖွင့်ထားသည်',
  'ဆရာဝန်က ဆေးဝါးကို အချိန်မီ မှန်မှန်သောက်ဖို့ သတိပေးပါတယ်','မနက်ဖြန် နံနက် ရှစ်နာရီ ကားဖြင့် မန္တလေးမြို့သို့ ခရီးသွားမည်',
  'ပို့ဆောင်ရေးဝန်ထမ်းက နိုင်ငံတကာ ကုန်ပို့စာအိတ်ကို လူကြီးမင်းများ ဖြည့်သွင်းပေးသည်','စာအုပ်ဆိုင်သည် လမ်းဆုံး အရှေ့မြောက် ထောင့်တွင် တည်ရှိသည်']
 const fitRows=[
  {id:'fit-1',group:'fam-fit-1',role:'FIT',direction:'zh-my',source:ZH[0],target:MY[0],origin:'local-fixture',training_admitted:true},
  {id:'fit-2',group:'fam-fit-2',role:'FIT',direction:'my-zh',source:MY[1],target:ZH[1],origin:'local-fixture',training_admitted:true},
  {id:'fit-3',group:'fam-fit-3',role:'FIT',direction:'zh-my',source:ZH[2],target:MY[2],origin:'local-fixture',training_admitted:true},
 ]
 const devRows=[{id:'dev-1',group:'fam-dev-1',role:'DEV',direction:'zh-my',source:ZH[4],target:MY[4],origin:'local-fixture'}]
 const retRows=[{id:'ret-1',group:'fam-ret-1',role:'RETENTION',direction:'my-zh',source:MY[5],target:ZH[5],origin:'local-fixture'}]
 const fitSha=writeJsonl(join(intakeRoot,'fit.jsonl'),fitRows)
 const devSha=writeJsonl(join(intakeRoot,'dev.jsonl'),devRows)
 const retSha=writeJsonl(join(intakeRoot,'retention.jsonl'),retRows)
 const reviewSha=writeText(join(intakeRoot,'review.md'),'# Review\nAccepted local review evidence.\n')
 const baseManifest=project=>({
  schema:'tally-r11-intake-v1',project,version:w.scope.versionId,licenseScope:'local-research-only',
  sources:[{id:'synthetic-finetune',kind:'finetune-project',admitted:true,reviewFile:'review.md',
   pools:[
    {name:'fit',role:'FIT',file:'fit.jsonl',sha256:fitSha},
    {name:'dev',role:'DEV',file:'dev.jsonl',sha256:devSha},
    {name:'retention',role:'RETENTION',file:'retention.jsonl',sha256:retSha},
    {name:'sealed-test',role:'SEALED_TEST',file:'sealed-must-never-be-opened.jsonl',sha256:'a'.repeat(64),
     declaredRows:128,families:['fam-sealed-only-1','fam-sealed-only-2']},
   ]}],
 })
 const manifest=baseManifest(w.scope.projectId)
 assert.equal(manifest.sources[0].pools[0].sha256,fitSha)
 assert.ok(reviewSha)
 const read=ok(await w.r11.get(w.scope))
 const escaped=structuredClone(manifest);escaped.sources[0].pools[0].file='../escape.jsonl'
 ok(await w.r11.post(w.scope,{action:'intake',revision:read.revision,manifest:escaped}),422)
 const absolute=structuredClone(manifest);absolute.sources[0].pools[0].file=join(intakeRoot,'fit.jsonl')
 ok(await w.r11.post(w.scope,{action:'intake',revision:read.revision,manifest:absolute}),422)
 assert.equal(dataRows(w.store,'SELECT id FROM r11_intakes').length,0)
 const imported=ok(await w.r11.post(w.scope,{action:'intake',revision:read.revision,manifest}))
 assert.equal(imported.trainingAuthorized,true,JSON.stringify(imported))
 assert.equal(parseSourceLock(imported.sourceLock).ok,true)
 assert.equal(imported.counts.raw>0,true)
 assert.equal(imported.artifactPins.length>=1,true)
 const serialized=JSON.stringify(imported)
 assert.equal(serialized.includes(ZH[0]),false,'raw corpus must not be returned')
 assert.equal(serialized.includes(MY[0]),false,'raw corpus must not be returned')
 const repeat=ok(await w.r11.post(w.scope,{action:'intake',revision:imported.revision,manifest}))
 assert.equal(repeat.idempotent,true)
 assert.equal(repeat.runId,imported.runId)
 assert.equal(repeat.revision,imported.revision)
 assert.equal(dataRows(w.store,'SELECT id FROM r11_intakes').length,1)
 const view=ok(await w.r11.get(w.scope))
 assert.equal(view.intakes.length,1)
 assert.equal(view.intakes[0].runId,imported.runId)
 assert.equal(view.intakes[0].sourceLock.lock,imported.sourceLock.lock)
})
