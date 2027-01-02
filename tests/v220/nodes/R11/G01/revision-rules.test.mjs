import test from 'node:test'
import assert from 'node:assert/strict'
import {make} from '../E01/fixtures.mjs'
import {world} from './helpers.mjs'

const ok=(reply,status=200)=>{assert.equal(reply.status,status,JSON.stringify(reply.body));return reply.body}
const RUN_LOCK='ab'.repeat(32)
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function until(fn,timeout=20000){
 const end=Date.now()+timeout
 let last
 while(Date.now()<end){
  try{const value=await fn();if(value)return value}catch(error){last=error}
  await sleep(60)
 }
 throw last??Error('TIMEOUT')
}

test('G01-15 read-only actions keep the R11 revision and every command returns the stored revision',async t=>{
 let now=Date.now()
 const w=await world(t,{r11:{devices:['cpu-0'],now:()=>now}})
 const current=async()=>ok(await w.r11.get(w.scope)).revision
 const readOnly=async(reply,label)=>{
  const body=ok(await reply)
  const stored=await current()
  assert.equal(body.revision,stored,`${label} returned revision must match stored revision`)
  return body
 }
 let rev=await current()
 assert.equal(rev,0)
 const plan=ok(await w.r11.post(w.scope,{action:'plan',revision:rev,kind:'cpu-fixture',runLock:RUN_LOCK,steps:1,taskId:'cpu-fixture',device:'cpu-0'}))
 assert.equal(plan.revision,1)
 assert.equal(await current(),1)
 // Existing plan is idempotent and does not bump.
 const samePlan=ok(await w.r11.post(w.scope,{action:'plan',revision:1,kind:'cpu-fixture',runLock:RUN_LOCK,steps:1,taskId:'cpu-fixture',device:'cpu-0'}))
 assert.equal(samePlan.revision,1)
 assert.equal(await current(),1)
 // Preflight is read-only.
 let body=await readOnly(w.r11.post(w.scope,{action:'preflight',revision:1,planId:plan.planId}),'preflight')
 assert.equal(body.ready,true)
 assert.equal(await current(),1)
 // Submit is a mutation: +1.
 const submitted=ok(await w.r11.post(w.scope,{action:'submit',revision:1,planId:plan.planId,confirm:true}))
 assert.equal(submitted.revision,2)
 assert.equal(await current(),2)
 // Observe (including completion) is read-side reconciliation and must not bump.
 const done=await until(async()=>{
  const watched=await readOnly(w.r11.post(w.scope,{action:'observe',revision:2,effect:submitted.effect,attempt:1}),'observe')
  return watched.state==='complete'?watched:null
 })
 assert.equal(done.state,'complete')
 assert.equal(await current(),2)
 // Deliver mutates once; repeating is idempotent.
 const delivered=ok(await w.r11.post(w.scope,{action:'deliver',revision:2,effect:submitted.effect,attempt:1,confirm:true}))
 assert.equal(delivered.revision,3)
 assert.equal(await current(),3)
 const repeated=ok(await w.r11.post(w.scope,{action:'deliver',revision:3,effect:submitted.effect,attempt:1,confirm:true}))
 assert.equal(repeated.revision,3)
 assert.equal(await current(),3)
 // E01 seal mutates; idempotent seal and every review/recompute action are read-only.
 const sealed=ok(await w.r11.post(w.scope,{action:'evalSeal',revision:3,input:make()}))
 assert.equal(sealed.revision,4)
 const sealedAgain=ok(await w.r11.post(w.scope,{action:'evalSeal',revision:4,input:make()}))
 assert.equal(sealedAgain.revision,4)
 assert.equal(await current(),4)
 assert.equal((await readOnly(w.r11.post(w.scope,{action:'evalReview',revision:4,recordDigest:sealed.recordDigest}),'evalReview')).revision,4)
 assert.equal((await readOnly(w.r11.post(w.scope,{action:'evalRecompute',revision:4,recordDigest:sealed.recordDigest,input:make()}),'evalRecompute')).revision,4)
 assert.equal((await readOnly(w.r11.post(w.scope,{action:'evalReevaluate',revision:4,recordDigest:sealed.recordDigest,input:make()}),'evalReevaluate')).revision,4)
 assert.equal(await current(),4)
 // F01 chat mutations bump; continuation/listing are read-only.
 const sent=ok(await w.r11.post(w.scope,{action:'chatSend',revision:4,messageId:'m1',text:'导入 MM-Dict FIT',timeZone:'Asia/Shanghai',ttlMs:3*24*60*60*1000}))
 assert.equal(sent.revision,5)
 const repeatedSend=ok(await w.r11.post(w.scope,{action:'chatSend',revision:5,messageId:'m1',text:'导入 MM-Dict FIT',timeZone:'Asia/Shanghai',ttlMs:3*24*60*60*1000}))
 assert.equal(repeatedSend.revision,5)
 assert.equal(repeatedSend.code,'ALREADY_RECORDED')
 assert.equal(await current(),5)
 assert.equal((await readOnly(w.r11.post(w.scope,{action:'chatContinue',revision:5}),'chatContinue')).revision,5)
 assert.equal((await readOnly(w.r11.post(w.scope,{action:'chatList',revision:5}),'chatList')).revision,5)
 const archived=ok(await w.r11.post(w.scope,{action:'chatArchive',revision:5,timeZone:'Asia/Shanghai'}))
 assert.equal(archived.revision,6)
 assert.equal(await current(),6)
 const withdrawn=ok(await w.r11.post(w.scope,{action:'chatWithdraw',revision:6,summaryId:archived.summary.summaryId}))
 assert.equal(withdrawn.revision,7)
 const withdrawnAgain=ok(await w.r11.post(w.scope,{action:'chatWithdraw',revision:7,summaryId:archived.summary.summaryId}))
 assert.equal(withdrawnAgain.revision,7)
 assert.equal(await current(),7)
 const sent2=ok(await w.r11.post(w.scope,{action:'chatSend',revision:7,messageId:'m2',text:'训练 8 步',timeZone:'Asia/Shanghai',ttlMs:3*24*60*60*1000}))
 assert.equal(sent2.revision,8)
 const revoked=ok(await w.r11.post(w.scope,{action:'chatRevoke',revision:8,messageId:'m2'}))
 assert.equal(revoked.revision,9)
 assert.equal(await current(),9)
 // GET projection itself never bumps.
 assert.equal(await current(),9)
})
