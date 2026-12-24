import {join} from 'node:path'
import {mkdirSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {digest,ChangeScopeElement} from '../../../packages/tally-engineering-business/v220.ts'
import {bank,paths} from './bank.mjs'
import {Repository,docker,fixture} from '../r5/repository.mjs'

// Inject only through the trusted Host composition port. Never expose the blind oracle to repair.
import {contract,observe} from './development.mjs'
export function semanticOptions(opts){
 const task=bank('pilot').find(t=>t.id===opts.caseId)
 assert.ok(task&&!task.question,'USE_RESOLVED_HOST_CASE')
 return {compactAgent:{semantic:true,projectId:opts.projectId,versionId:opts.versionId,initial:{
   files:task.initial,requirement:task.spec,contract,examples:task.dev.slice(0,2)}},verifyEngineering:hostVerifier(opts)}
}
export function hostVerifier({root,projectId,versionId,caseId,image,mode}){
 const t=bank('pilot').find(t=>t.id===caseId)
 assert.ok(t&&projectId&&versionId&&['fixture','docker'].includes(mode))
 const run=mode==='fixture'?((files,inputs)=>{
  const allowed=Object.keys(t.initial).every(k=>files[k]===t.initial[k]||files[k]===t.reference[k])
  assert.ok(allowed&&Object.keys(files).length===2,'UNTRUSTED_FIXTURE')
  return fixture({...t,reference:files})(files,inputs)
 }):docker(image)
 mkdirSync(root,{mode:0o700})
 return async req=>{
  assert.ok(req.projectId===projectId&&req.versionId===versionId&&['IT','Q2','Q3'].includes(req.task))
  assert.equal(req.candidateDigest,req.candidate)
  assert.match(req.taskInputDigest,/^[0-9a-f]{64}$/)
  assert.equal(req.buildInputDigest,req.inputDigest)
  assert.equal(digest([req.buildInputDigest,req.proposal]),req.candidate,'CANDIDATE_DRIFT')
  const files=JSON.parse(JSON.parse(req.proposal).deliverable)
  new ChangeScopeElement().validate(files,paths)
  const dir=randomUUID(),repo=new Repository(join(root,dir))
  const baseline=repo.commit(t.initial,null,'initial')
  const rev=repo.commit(files,baseline.commit,'candidate')
  const suite={IT:t.dev,Q2:t.dev.slice(0,2),Q3:t.dev.slice(2)}[req.task]
  const {result,evidence}=observe(run,repo.read(rev),suite)
  return {...(evidence?{development:evidence}:{}),candidate:req.candidate,task:req.task,run:result.run,passed:result.passed,failed:result.failed,
    summary:JSON.stringify({mode,caseId,dir,baseline,revision:rev,...result}),
    reproduction:'Replay development suite '+req.task+' on '+rev.commit}
 }
}
