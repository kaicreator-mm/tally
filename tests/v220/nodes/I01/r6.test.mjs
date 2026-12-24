import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {CompactAgentElement,digest,modules} from '../../../../packages/tally-engineering-business/v220.ts'
import {bank} from '../../../../scripts/v220/r5/bank.mjs'
import {fixture} from '../../../../scripts/v220/r5/repository.mjs'
import {observe,contract} from '../../../../scripts/v220/r6/development.mjs'
import {trajectory} from '../../../../scripts/v220/r6/trajectory.mjs'
const task=bank('pilot')[0]
const job={requirement:task.spec,contract,files:task.initial,examples:task.dev.slice(0,2)}
const flat=f=>JSON.stringify({policy:f[modules[0]],service:f[modules[1]]})
const execute=(content,extra={})=>new CompactAgentElement(async()=>content).run({...job,...extra})
test('R6 flat response only, one dispatch, no self-reported checks or arbitrary paths',async()=>{
 let calls=0
 const agent=new CompactAgentElement(async prompt=>{
  calls++
  assert.deepEqual(Object.keys(JSON.parse(prompt).output),['policy','service'])
  return flat(task.reference)
 })
 const out=await agent.run(job)
 assert.equal(calls,1)
 assert.deepEqual(out.value.files,task.reference)
 for(const [raw,code] of [['{','INVALID_JSON'],['{"policy":"x","policy":"y","service":"z"}','DUPLICATE_FIELD'],
  ['{"policy":"x","service":"y","../x":"z"}','WRONG_FIELDS'],['{"policy":{},"service":"x"}','BAD_SOURCE']])
  assert.equal((await execute(raw)).reason.code,code)
})
test('R6 binding, narrow write and development-only counterexample',async()=>{
 const {evidence}=observe(fixture(task),job.files,task.dev)
 assert.equal(evidence.scope,'policy')
 assert.equal(evidence.witness.expected,true)
 assert.equal((await execute(flat(task.reference),{evidence})).reason.code,'WRONG_FIELDS')
 const repaired=await execute(JSON.stringify({policy:task.reference[modules[0]]}),{evidence})
 assert.equal(repaired.value.files[modules[1]],task.initial[modules[1]])
 for(const bad of [{kind:'blind'},{failed:['blind-0']},{candidateDigest:digest('old')}]){
  let calls=0
  const out=await new CompactAgentElement(async()=>{calls++;return '{}'}).run({...job,evidence:{...evidence,...bad}})
  assert.equal(out.status,'REJECT');assert.equal(calls,0)
 }
})
test('R6 service mismatch does not grant policy access',()=>{
 const run=(_,xs)=>JSON.stringify(xs.map((x,i)=>({result:{policy:task.dev[i][1].policy,service:9999}})))
 const {evidence}=observe(run,task.reference,task.dev)
 assert.equal(evidence.scope,'service')
 assert.equal(evidence.witness.observed,9999)
})
function run(t,task,answer){
 const root=mkdtempSync(join(tmpdir(),'r6-'))
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 return trajectory({root,task,job:{id:task.id,arm:'G',round:0},run:fixture(task),log:()=>{},
  generate:async input=>({content:answer(JSON.parse(input)),input:100,output:20,model:'CONTROL'})})
}
test('R6 repeated candidate after failure stops before another commit or verification',async t=>{
 const r=await run(t,task,p=>p.repair?JSON.stringify({policy:task.initial[modules[0]]}):flat(task.initial))
 assert.equal(r.status,'NO_PROGRESS')
 assert.equal(r.attempts.length,2)
 assert.equal(r.attempts[1].revision,undefined)
 assert.equal(r.attempts[1].repairOf,r.attempts[0].development.run)
 assert.equal(r.blind.commit,r.attempts[0].revision.commit)
})
test('R6 answer supplied once, repeat question gets bounded protocol correction',async t=>{
 const q=bank('pilot').find(t=>t.question)
 const row=await run(t,q,p=>p.correction?flat(q.reference):JSON.stringify({question:q.question}))
 assert.deepEqual(row.attempts.map(a=>a.code),['CLARIFICATION','ALREADY_ANSWERED','READY'])
 assert.ok(row.passed)
})
test('R6 diagnostics distinguish missing fields and malformed JSON without emitting model text',async t=>{
 const r=await run(t,task,p=>p.correction?'{}':'secret')
 assert.deepEqual(r.attempts.map(a=>a.code),['INVALID_JSON','WRONG_FIELDS'])
 assert.ok(!JSON.stringify(r).includes('secret'))
 assert.equal(r.blind,null)
})
test('R6 retains development false positive in regression family, never feeds blind oracle back',async t=>{
 const q=bank('pilot').find(t=>t.id==='regression-1')
 const mixed={...q.reference,[modules[0]]:q.initial[modules[0]]}
 const root=mkdtempSync(join(tmpdir(),'r6-oracle-'))
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 const r=await trajectory({root,task:q,job:{id:q.id,arm:'G',round:0},run:fixture({...q,reference:mixed}),log:()=>{}})
 assert.equal(r.attempts.length,1)
 assert.ok(r.attempts[0].development.passed)
 assert.equal(r.passed,false)
 assert.equal(r.blind.failed.length,7)
})
