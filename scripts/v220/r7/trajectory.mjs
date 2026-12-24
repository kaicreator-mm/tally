import {join} from 'node:path'
import {CandidateCache} from './cache.mjs'
import {CompactAgentElement,SemanticAgentElement,digest,modules} from '../../../packages/tally-engineering-business/v220.ts'
import {trajectory as direct,caps,keyOf} from '../r5/trajectory.mjs'
import {Repository,verify} from '../r5/repository.mjs'
import {contract,observe} from './development.mjs'
export {caps,keyOf}

function fixtureResponse(task,request,scope,broken){
 const obj={}
 if(request.question&&!request.answer)obj.question=task.question
 else if(broken)Object.assign(obj,{policy:task.initial[modules[0]],service:task.reference[modules[1]]})
 else {
  if(scope!=='service')obj.policy=task.reference[modules[0]]
  if(scope!=='policy')obj.service=task.reference[modules[1]]
 }
 return {content:JSON.stringify(obj),model:'FIXTURE',input:0,output:0}
}
export function prepareCompact(task,arm,files,answer,correction,evidence,complete){
 const request={files,requirement:task.spec,contract,examples:task.dev.slice(0,2),
  question:task.question,answer,correction,evidence}
 const agent=arm==='G'?new CompactAgentElement(complete):
  new SemanticAgentElement(complete,task.spec,arm==='B')
 return {agent,request,prepared:agent.prepare(request)}
}
const now=()=>performance.now()
export async function trajectory(opts){
 const {root,task,job,generate,run,log}=opts
 if(job.arm==='A')return direct(opts)
 if(!['B','G','H'].includes(job.arm))throw Error('UNKNOWN_ARM')
 const start=now(),key=keyOf(job)
 const repo=new Repository(join(root,key))
 const initial=repo.commit(task.initial,null,'initial')
 const cache=new CandidateCache()
 cache.remember(initial,task.initial)
 const time={prepare:0,model:0,parse:0,git:now()-start,verify:0}
 const attempts=[],prompts=new Set(),candidates=new Set()
 let rev=initial,final=null,input=0,output=0,status='BUDGET',answer='',correction,evidence
 for(let n=1;n<=caps.calls;n++){
  const begin=now()
  let a,providerError
  const complete=async prompt=>{
   try{
    if(digest(prompt)!==prepared.inputDigest)throw Error('PROMPT_DRIFT')
    log({type:'dispatch',...dispatch})
    const sent=now()
    const res=generate?await generate(prompt):fixtureResponse(task,request,prepared.scope,!final)
    time.model+=now()-sent
    input+=res.input;output+=res.output
    if(input>caps.input||output>caps.output||res.output>2048)throw Error('USAGE_OVERFLOW')
    a={...dispatch,input:res.input,output:res.output,model:res.model,responseDigest:digest(res.content),
     finish:res.finish??null,cache:res.cache??null,requestId:res.requestId??null}
    log({type:'received',...a})
    attempts.push(a)
    return res.content
   }catch(e){providerError=e;throw e}
  }
  const {agent,request,prepared}=prepareCompact(task,job.arm,cache.read(rev),answer,correction,evidence,complete)
  const {inputDigest:buildInputDigest,scope:step}=prepared
  if(prompts.has(buildInputDigest)){status='NO_PROGRESS';break}
  const bytes=Buffer.byteLength(prepared.input)
  if(input+bytes+64>caps.input||output+2048>caps.output||now()-start>=caps.ms)break
  prompts.add(buildInputDigest)
  const taskInputDigest=digest([job,n,rev.tree,step,buildInputDigest])
  const dispatch={key,n,step,taskInputDigest,buildInputDigest,bytes,prior:rev.commit,protocol:7,
   repairOf:evidence?.run??null,diagnosis:evidence?digest(evidence):null,
   correctionOf:correction??null,clarified:!!answer}
  const t=now(),prior=time.model
  time.prepare+=t-begin
  const result=await agent.run(request)
  time.parse+=now()-t-(time.model-prior)
  if(providerError)throw providerError
  if(!a||result.status==='UNKNOWN'||result.status==='REJECT')throw Error('UNCONFIRMED')
  a.code=result.status==='COMPLETE'?'READY':result.reason.code
  if(now()-start>caps.ms)break
  if(result.status==='ASK'){
   if(!task.question||answer||!/inactive|exception|非活跃|未激活|例外|停用/i.test(result.reason.message)){status='ASK';break}
   answer=task.answer;correction=undefined;continue
  }
  if(result.status!=='COMPLETE'){
   status=a.code
   if(correction)break
   correction=a.code
   continue
  }
  correction=undefined
  const candidate=digest(result.value.files)
  if(candidates.has(candidate)){status='NO_PROGRESS';break}
  candidates.add(candidate)
  const write=now()
  rev=repo.commit(result.value.files,rev.commit,'attempt-'+n)
  a.revision=rev
  cache.remember(rev,result.value.files)
  const files=cache.read(rev)
  time.git+=now()-write
  const test=now()
  const dev=observe(run,files,task.dev,job.arm==='H')
  time.verify+=now()-test
  a.development={...dev.result,...rev,taskInputDigest,buildInputDigest}
  log({type:'development',key,n,receipt:a.development})
  final=a
  if(dev.result.passed){status='SUBMITTED';break}
  evidence=dev.evidence
  status='VERIFICATION_FAILED'
 }
 const elapsed=now()-start
 if(elapsed>caps.ms)status='BUDGET'
 const submitted=!!final&&status!=='BUDGET'
 log({type:'lock',key,commit:submitted?rev.commit:null,status})
 const grade=a=>({...verify(run,repo.read(a.revision),task.hidden,'blind'),...a.revision,
   buildInputDigest:a.buildInputDigest,taskInputDigest:a.taskInputDigest})
 const first=attempts.find(a=>a.development)
 const blind=submitted?grade(final):null
 const firstBlind=first?(first===final&&blind?blind:grade(first)):null
 return {key,...job,initial,contract:digest(task),attempts,firstBlind,answerDigest:digest(answer),status,
  passed:!!(blind?.passed&&final.development.passed),blind,time,elapsed,input,output,forkOf:null}
}
