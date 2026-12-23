import {readFileSync,mkdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {cases} from './cases.mjs'
import {CandidateAgent,sandbox,fixtureRunner,score,starter} from './agent.mjs'
import {summarize} from './run.mjs'
import {digest} from '../../../packages/tally-engineering-business/v220.ts'

// The embedding host must map the frozen task to a reviewed oracle. A model never selects a case.
export function caseVerifier(options){return bind(options,sandbox(options.image))}
export function fixtureCaseVerifier(options){return bind(options,fixtureRunner)}
function bind({root,projectId,versionId,caseId},run){
 const task=cases.find(x=>x.id===caseId)
 assert.ok(task&&projectId&&versionId)
 mkdirSync(root,{mode:0o700})
 return async request=>{
  assert.ok(request.projectId===projectId&&request.versionId===versionId&&['IT','Q2','Q3'].includes(request.task))
  assert.match(request.candidate,/^[0-9a-f]{64}$/)
  assert.match(request.inputDigest,/^[0-9a-f]{64}$/)
  assert.equal(digest([request.inputDigest,request.proposal]),request.candidate,'CANDIDATE_DRIFT')
  const source=JSON.parse(request.proposal).deliverable
  assert.ok(typeof source==='string'&&source.trim()&&source.length<=16384)
  const dir=randomUUID()
  const agent=new CandidateAgent(join(root,dir),run)
  const result=agent.verify(source,task,1)
  return {task:request.task,candidate:request.candidate,run:result.run,passed:result.passed,failed:result.failed,
   summary:JSON.stringify({dir,caseId,contract:digest(task),...result}),
   reproduction:'Recheck the recorded commit in a fresh sandbox against '+task.id}
 }
}
export function audit(root,replay=false){
 const read=name=>JSON.parse(readFileSync(join(root,name+'.json'),'utf8'))
 const plan=read('plan'),report=read('report')
 assert.ok(['fixture','live'].includes(plan.config.mode))
 assert.equal(plan.starter,digest(starter))
 const run=!replay?null:plan.config.mode==='fixture'?fixtureRunner:sandbox(plan.config.image)
 const selected=cases
 assert.equal(plan.cases,digest(selected))
 assert.deepEqual(plan.order.map(o=>o.id),selected.map(t=>t.id))
 assert.equal(report.plan,digest(plan))
 let last=report.plan
 const events=readFileSync(join(root,'events.jsonl'),'utf8').trim().split('\n').map(line=>{
  const {hash,...event}=JSON.parse(line)
  assert.equal(event.previous,last)
  assert.equal(hash,digest(event))
  last=hash
  return event
 })
 assert.equal(last,report.last)
 const seen=new Set(),rows=[]
 for(const {id,arms} of plan.order){
  assert.deepEqual([...arms].sort(),['direct','tally'])
  assert.deepEqual(arms,(selected.findIndex(t=>t.id===id)+plan.config.seed)%2?['tally','direct']:['direct','tally'])
  const task=selected.find(t=>t.id===id)
  for(const arm of arms){
   const path=id+'-'+arm,row=read(path)
   const git=(...args)=>execFileSync('git',['-C',join(root,path),...args],{encoding:'utf8',windowsHide:true})
   assert.equal(row.model,report.model)
   assert.equal(row.arm,arm)
   assert.equal(row.id,id)
   assert.equal(row.contract,digest(task))
   assert.ok([1,2].includes(row.attempts.length))
   let parent=row.initial.commit
   const check=rev=>{
    assert.match(rev.commit,/^[a-f0-9]{40,64}$/)
    assert.equal(git('rev-parse',rev.commit+'^{tree}').trim(),rev.tree)
    assert.equal(git('ls-tree','-r','--name-only',rev.commit).trim(),'candidate/patch')
    assert.equal(digest(git('show',rev.commit+':candidate/patch')),rev.source)
   }
   check(row.initial)
   assert.equal(row.initial.source,plan.starter)
   for(const [i,a] of row.attempts.entries()){
    assert.equal(a.n,i+1)
    const dispatch=events.shift(),{previous,...event}=events.shift()
    assert.deepEqual({...dispatch,previous:null},{event:'dispatch',id,arm,n:a.n,prompt:a.prompt,previous:null})
    assert.deepEqual(event,{event:'observation',id,arm,...a})
    assert.equal(a.passed,!!a.commit&&!a.failed.length)
    if(a.commit){
     check(a)
     if(run){
      const proof=score(run,git('show',a.commit+':candidate/patch'),task)
      assert.deepEqual(proof.failed,a.failed)
      assert.equal(proof.outputDigest,a.outputDigest)
     }
     assert.equal(git('rev-parse',a.commit+'^').trim(),parent)
     parent=a.commit
     assert.ok(a.run&&!seen.has(a.run))
     seen.add(a.run)
    }
   }
   assert.equal(git('rev-parse','HEAD').trim(),parent)
   assert.equal(git('status','--porcelain'),'')
   assert.equal(row.first,row.attempts[0].passed)
   assert.equal(row.final,row.attempts.at(-1).passed)
   for(const k of ['input','output','ms'])assert.equal(row[k],row.attempts.reduce((s,a)=>s+a[k],0))
   rows.push(row)
  }
 }
 assert.equal(events.length,0)
 assert.deepEqual(report,{mode:plan.config.mode,model:rows[0].model,plan:digest(plan),last,...summarize(rows,selected.map(t=>t.id))})
 return {mode:report.mode,replay,verifiedPairs:report.pairs,verifiedCommits:seen.size}
}
if(process.argv[1]===fileURLToPath(import.meta.url))console.log(audit(resolve(process.argv[2]),process.argv[3]==='--replay'))
