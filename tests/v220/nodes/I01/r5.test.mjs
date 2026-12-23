import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {ChangeScopeElement,TaskDecompositionElement,QualityExperimentElement,FailureDiagnosisElement,RepairDecisionElement,digest} from '../../../../packages/tally-engineering-business/v220.ts'
import {prepareAgent,recognizeAgent} from '../../../../apps/tally-host/src/routes/engineering-agent.ts'
import {bank,paths} from '../../../../scripts/v220/r5/bank.mjs'
import {fixture,Repository} from '../../../../scripts/v220/r5/repository.mjs'
import {trajectory,keyOf} from '../../../../scripts/v220/r5/trajectory.mjs'
import {analyze} from '../../../../scripts/v220/r5/analysis.mjs'

const task=bank('pilot')[0]
function temporary(t){
 const dir=mkdtempSync(join(tmpdir(),'tally-r5-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 return dir
}
test('R5 sealed bank and balanced rounds',()=>{
 const seen=new Set()
 for(const [stage,n] of [['pilot',12],['ablation',30],['formal',120]]){
  const tasks=bank(stage)
  assert.equal(tasks.length,n)
  for(const task of tasks){
   assert.ok(!seen.has(task.spec));seen.add(task.spec)
   assert.ok(task.hidden.some(([,o])=>o.policy.some(Boolean)))
  }
 }
 const jobs=new QualityExperimentElement().schedule(bank('formal').map(t=>t.id),[...'ACF'],3,'locked')
 assert.equal(new Set(jobs.map(keyOf)).size,1080)
 assert.deepEqual(new Set(jobs.filter(j=>j.id===jobs[0].id).filter((_,i)=>i%3===0).map(j=>j.arm)),new Set('ACF'))
})
test('R5 compact preserves criteria, exact scope, interface and negatives without blind output',async()=>{
 const req={...task,arm:'C',files:task.initial,examples:task.dev.slice(0,2),checks:task.dev,architecture:'unique contract',step:'both',feedback:''}
 const c=prepareAgent(req),b=prepareAgent({...req,arm:'B'})
 assert.deepEqual(c.ids,b.ids)
 assert.ok(c.input.length<b.input.length)
 assert.equal(c.input.split(task.spec).length,2)
 assert.ok(!c.input.includes(JSON.stringify(task.hidden)))
 assert.ok(JSON.parse(c.input).engineering.criteria.every(c=>c.forbidden))
 assert.equal((await recognizeAgent(req,c,'malformed')).code,'INVALID_PROPOSAL')
 assert.equal((await recognizeAgent(req,c,'{"questions":["why?"]}')).code,'CLARIFICATION')
})
test('R5 rejects traversal, extra files, cycles, overlapping writes, blind feedback and stale receipts',()=>{
 for(const path of ['../file','candidate/src/POLICY.mjs','candidate/src/a\\b','candidate/src/extra.mjs']){
  assert.throws(()=>new ChangeScopeElement().validate({...task.initial,[path]:'abc'},paths))
  assert.throws(()=>new ChangeScopeElement().validate({[path]:'x',[paths[1]]:'y'},paths))
 }
 const unit={id:'a',writes:[paths[0]],criteria:['id'],depends:[]}
 for(const units of [[unit,{...unit,id:'b'}],[{...unit,depends:['a']}]])
  assert.throws(()=>new TaskDecompositionElement().order(units,paths,['id']))
 const x={kind:'development',candidateDigest:'a',failed:['dev-0'],run:'r',observed:'x',reproduction:'x'}
 for(const bad of [{kind:'blind'},{candidateDigest:'b'},{failed:['hidden-2']}])
  assert.throws(()=>new FailureDiagnosisElement().diagnose({...x,...bad},'a'))
 assert.equal(new RepairDecisionElement().decide('VERIFICATION_FAILED',0,false),'STOP')
})
test('R5 actual git objects, repair forks and repeated run prevention',async t=>{
 const root=temporary(t),run=fixture(task),events=[]
 const execute=(arm,base)=>trajectory({root,job:{arm,round:0,id:task.id},task,run,log:e=>events.push(e),base})
 const direct=await execute('A'),full=await execute('F')
 const receipt=direct.attempts[0].development
 assert.equal(receipt.passed,false)
 assert.ok(direct.passed&&full.passed)
 assert.equal(full.attempts[0].step,'policy')
 const repo=new Repository(join(root,direct.key),false)
 const files=repo.read(receipt)
 assert.throws(()=>repo.read({...receipt,tree:'0'.repeat(40)}))
 const forks=[]
 for(const arm of ['plain','guided'])forks.push(await execute(arm,{receipt,files,answer:''}))
 assert.equal(forks[0].forkOf,forks[1].forkOf)
 assert.notEqual(forks[0].attempts[0].buildInputDigest,forks[1].attempts[0].buildInputDigest)
 const plan={stage:'repair',mode:'fixture',arms:['plain','guided'],actual:'FIXTURE',jobs:forks.map(({id,round,arm})=>({id,round,arm}))}
 assert.equal(analyze(plan,forks).status,'NOT_LIVE')
 forks[1].blind.run=forks[0].blind.run
 assert.throws(()=>analyze(plan,forks),/REPLAYED_RUN/)
 assert.ok(events.find(e=>e.type==='lock'))
 assert.equal(receipt.candidateDigest,digest(task.initial))
})
test('R5 clarification and non-JSON retries use bounded calls and preserve failures',async t=>{
 const root=temporary(t),task=bank('pilot').find(t=>t.question)
 const job={arm:'C',round:0,id:task.id}
 const r=await trajectory({root,task,job,run:fixture(task),log:()=>{}})
 assert.equal(r.attempts[0].code,'CLARIFICATION')
 assert.ok(r.passed)
 const bad=await trajectory({root,task,job:{...job,arm:'A'},run:fixture(task),log:()=>{},
 generate:async()=>({content:'not JSON',model:'fake',input:2,output:1})})
 assert.equal(bad.status,'NO_PROGRESS')
 assert.equal(bad.passed,false)
 assert.equal(bad.attempts.length,2)
})

import {hostVerifier} from '../../../../scripts/v220/r5/host.mjs'
test('R5 Host binds proposal and D1 input to isolated two-module Git verification',async t=>{
 const verify=hostVerifier({root:join(temporary(t),'host'),caseId:task.id,projectId:'p',versionId:'v',mode:'fixture'})
 const runs=new Set(),trees=new Set()
 for(const taskId of ['IT','Q2','Q3']){
  const proposal=JSON.stringify({deliverable:JSON.stringify(task.reference)})
  const inputDigest=digest('d1'),candidate=digest([inputDigest,proposal])
  const req={task:taskId,projectId:'p',versionId:'v',candidate,candidateDigest:candidate,
   inputDigest,buildInputDigest:inputDigest,taskInputDigest:digest(taskId),proposal}
  await assert.rejects(verify({...req,proposal:'{}'}),/CANDIDATE_DRIFT/)
  const r=await verify(req)
  assert.equal(r.passed,true)
  runs.add(r.run);trees.add(JSON.parse(r.summary).revision.tree)
 }
 assert.equal(runs.size,3);assert.equal(trees.size,1)
})
