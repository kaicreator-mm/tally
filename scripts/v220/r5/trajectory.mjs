import {join} from 'node:path'
import {performance} from 'node:perf_hooks'
import {digest,FailureDiagnosisElement,RepairDecisionElement} from '../../../packages/tally-engineering-business/v220.ts'
import {prepareAgent,recognizeAgent} from '../../../apps/tally-host/src/routes/engineering-agent.ts'
import {Repository,verify} from './repository.mjs'
import {link} from './bank.mjs'

const architecture="Two pure JavaScript ESM modules. policy.mjs exports a synchronous default function (row)=>boolean. service.mjs begins EXACTLY with "+link+" then a newline and exports a synchronous default function (rows)=>result. No other imports, mutation, I/O or dependencies. Rows have n integer, active boolean, key and owner strings, state and tenant strings, optional boolean consent. Use policy in service."
const now=()=>performance.now()
export const caps={calls:6,input:48000,output:12288,ms:900000,checks:12}
export const forkCaps={calls:1,input:8000,output:2048,ms:900000,checks:1}
export function keyOf(job){return [job.id,job.round,job.arm].join('_')}
function response(task,p,broken){
 const files=Object.fromEntries(p.scope.map(k=>[k,(broken?task.initial:task.reference)[k]]))
 const questions=task.question&&!p.request.requirements.includes(task.answer)?[task.question]:[]
 return {content:JSON.stringify({deliverable:JSON.stringify(files),questions,risks:[],coverage:p.ids,
  checks:p.ids.map(id=>({id,change:'implementation',regressionTest:'normal',negativeTest:'forbidden'}))}),
  model:'FIXTURE',input:0,output:0}
}
export function diagnosis(receipt,task){
 const failed=receipt.failed
 return new FailureDiagnosisElement().diagnose({kind:'development',run:receipt.run,
  candidateDigest:receipt.candidateDigest,failed,observed:'Development checks differ from required policy and/or service output.',
  reproduction:JSON.stringify(failed.slice(0,2).map(k=>task.dev[Number(k.slice(4))]))},receipt.candidateDigest)
}
export async function trajectory({root,task,job,generate,run,log,base}){
 const startTime=now(),key=keyOf(job),arm=base?'A':job.arm
 const repo=new Repository(join(root,key))
 const time={prepare:0,model:0,parse:0,git:0,verify:0}
 let files=base?.files??task.initial
 const initial=repo.commit(files,null,'initial')
 time.git=now()-startTime
 if(base&&base.receipt.candidateDigest!==initial.candidateDigest)throw Error('FORK_DRIFT')
 let rev=initial,answer=base?.answer??'',step=['E','F'].includes(arm)?'policy':'both'
 let feedback=base?'Previous submission failed. Repair it.':''
 let failure=base&&job.arm==='guided'?diagnosis(base.receipt,task):null
 let input=0,output=0,devCount=0,status='BUDGET',final=null
 const budget=base?forkCaps:caps,attempts=[],seen=new Set()
 for(let n=1;n<=budget.calls;n++){
  const before=now()
  const req={arm,spec:task.spec,question:task.question,answer,initial:task.initial,files,architecture,
    examples:task.dev.slice(0,2),checks:task.dev,step,feedback,...(failure?{failure}:{})}
  if(base&&failure)req.feedback+=JSON.stringify(failure)
  const p=prepareAgent(req)
  const prompt=p.input,taskInputDigest=digest([job,n,rev.tree,step,p.inputDigest])
  const bytes=Buffer.byteLength(prompt)
  time.prepare+=now()-before
  if(seen.has(p.inputDigest)){status='NO_PROGRESS';break}
  if(input+bytes+64>budget.input||output+2048>budget.output||now()-startTime>=budget.ms)break
  seen.add(p.inputDigest)
  const dispatch={key,n,step,taskInputDigest,buildInputDigest:p.inputDigest,bytes,prior:rev.commit,
   projection:p.projection??null,planDigest:digest(p.plan),testDigest:digest(p.tests)}
  log({type:'dispatch',...dispatch})
  const sent=now()
  const res=generate?await generate(prompt):response(task,p,!base&&!attempts.some(t=>t.development))
  time.model+=now()-sent
  input+=res.input;output+=res.output
  if(input>budget.input||output>budget.output||res.output>2048)throw Error('USAGE_OVERFLOW')
  const a={...dispatch,input:res.input,output:res.output,model:res.model,responseDigest:digest(res.content),
    finish:res.finish??null,cache:res.cache??null,requestId:res.requestId??null}
  log({type:'received',...a})
  attempts.push(a)
  const parsing=now()
  const result=await recognizeAgent(req,p,res.content)
  time.parse+=now()-parsing
  a.code=result.code
  if(now()-startTime>budget.ms){status='BUDGET';break}
  if(result.code==='CLARIFICATION'){
   if(!task.question||answer||!result.questions.some(q=>/inactive|exception|非活跃|未激活|例外|停用/i.test(q))){status='ASK';break}
   answer=task.answer;continue
  }
  if(result.code!=='READY'){
   status=result.code
   if(new RepairDecisionElement().decide(status,budget.calls-n,false)!=='CORRECT')break
   feedback='Invalid proposal. Supply the requested JSON shape, exact scope, distinct tests and all required fields.'
   continue
  }
  if(task.question&&!answer){status='CLARIFICATION_REQUIRED';break}
  files=result.files
  const writing=now()
  rev=repo.commit(files,rev.commit,'attempt-'+n)
  a.revision=rev
  files=repo.read(rev)
  time.git+=now()-writing
  if(step==='policy'){step='service';feedback='';continue}
  if(++devCount>budget.checks)throw Error('CHECK_CAP')
  const testing=now()
  const dev=verify(run,files,task.dev,'dev')
  time.verify+=now()-testing
  a.development={...dev,...rev,taskInputDigest,buildInputDigest:p.inputDigest}
  log({type:'development',key,n,receipt:a.development})
  final=a
  if(dev.passed){status='SUBMITTED';break}
  status='VERIFICATION_FAILED'
  if(new RepairDecisionElement().decide(status,budget.calls-n,false)!=='REPAIR')break
  step='both';feedback='Development checks failed: '+dev.failed.join(', ')+'. Fix the previous submission.'
  if(arm==='F')failure=diagnosis(a.development,task)
 }
 const elapsed=now()-startTime
 if(elapsed>budget.ms)status='BUDGET'
 const submitted=final?.revision.commit===rev.commit&&status!=='BUDGET'
 log({type:'lock',key,commit:submitted?rev.commit:null,status})
 let blind=null
 if(submitted){
  const locked=repo.read(rev)
  blind={...verify(run,locked,task.hidden,'blind'),...rev,taskInputDigest:final.taskInputDigest,buildInputDigest:final.buildInputDigest}
 }
 const first=attempts.find(a=>a.development)
 const firstBlind=first?(first.revision.commit===blind?.commit?blind:
  {...verify(run,repo.read(first.revision),task.hidden,'blind'),...first.revision,taskInputDigest:first.taskInputDigest,buildInputDigest:first.buildInputDigest}):null
 const passed=!!(blind?.passed&&final.development.passed)
 return {key,...job,initial,contract:digest(task),attempts,firstBlind,answerDigest:digest(answer),status,passed,blind,time,elapsed,input,output,
  forkOf:base?.receipt.run??null}
}
