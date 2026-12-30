import {profile,businessContext,currentProof,businessDigest} from './engineering.ts'
// Default local composition. Model outputs are archived proposals, never approved project writes.
// A verifier may be supplied only by the trusted host. The UI never gets an executable port.
import {SemanticAgentElement,CompactAgentElement,type Evidence,type CompactJob,EngineeringWorkflowElement,ProjectPlanElement,StageExitElement,digest,proposePhase,engineeringBlockCode,requireFact,
 type FailureFacts} from '../../../../packages/tally-engineering-business/v220.ts'
import {targetKey,type Phase,type TaskKey,type Ref} from '../../../../packages/tally-contracts/src/teams/index.ts'
import type {Id} from '../ports/index.ts'
import type {DirectLlm} from '../direct-llm/index.ts'
import type {Store} from '../storage/index.ts'
import type {Checkpoint} from '../conversations/index.ts'
import type {SimNodeOutcome} from '../simulation-project/adapter.ts'
import type {ProjectExecutor,Workflows} from './workflow.ts'
import {lastBuildForRepair,latestProof,reserveVerifierRun,type RunProof} from './receipts.ts'

type Verification={projectId:string,versionId:string,task:string,candidate:string,inputDigest:string,buildInputDigest?:string,taskInputDigest?:string,candidateDigest?:string,proposal:string,inputs:string[]}
export type VerifyEngineering=(request:Verification)=>Promise<{
 candidate:string,task:string,run:string,summary:string,development?:Evidence,passed:boolean,failed:string[],reproduction:string
}>
const denied=async()=>{throw Error('EXTERNAL_WRITE_DISABLED')}
const publication={github:{blocking:denied,blockedBy:denied},list:denied,start:denied}
const id=(s:string)=>s as Id
const phases:Phase[]=['requirements','architecture','implementation','testing','operations']
const products=['product','architecture','runnable','accepted']
const exits=['PRD','ARCH','IT','QA','HEALTH']
const tasks=[['PRD'],['ARCH'],['D1','IT'],['Q1','Q2','Q3','QA']]
type SavedPlan={graph:{revision:number},digest:string,inputs:string,author:string,frozen:boolean,review:{actor:string,reason:string}|null,approval:unknown}
type VerifyResult=Awaited<ReturnType<VerifyEngineering>>

function result(task:string,ok:boolean,code:string,output:string,candidate:string,inputDigest:string):SimNodeOutcome{
 return {ok,state:ok?'CHANGED':'FAILED',op:task,reasons:ok?[]:[code],detail:{output,candidate,inputDigest},
  evidence:[{kind:'artifact',refId:'result-'+inputDigest.slice(0,30),label:task+' result',mediaType:'application/json',
    text:output||JSON.stringify({code})}]}
}
export function projectWorkflows(store:Store,llm:Pick<DirectLlm,'complete'>,verify?:VerifyEngineering,
 compact?:{projectId:string,versionId:string,initial:CompactJob,semantic?:true}):Workflows{
 return c=>{
  const {projectId,versionId,actor}=c,phase=c.phase as Phase,at=phases.indexOf(phase)
  if(at<0)return null
  const scope={project:projectId,version:versionId}
  if(!profile(store,scope).domains.includes('software'))return null
  const repoId=parseInt(digest(['project',projectId]).slice(0,10),16)+10000
  const taskKey=(phase:Phase,task:string):TaskKey=>({projectId:id(projectId),versionId:id(versionId),phase,taskId:id(task)})
  const planAt=(p:Phase):SavedPlan|null=>{
   const scope=digest([repoId,projectId,versionId,p])
   const row=store.select<{record:string}>('SELECT record FROM plan_events WHERE scope=? ORDER BY seq DESC LIMIT 1',[scope],1)[0]
   return row?JSON.parse(row.record):null
  }
  const owner=planAt('requirements')?.author??actor
  const key=targetKey({kind:'DAG',projectId:id(projectId),versionId:id(versionId),phase:'requirements'})
  const intake=()=>store.select<{receipt:string}>(`SELECT c.receipt FROM chat_checkpoint c
    JOIN chat_thread t ON t.id=c.thread WHERE t.actor=? AND t.target_key=? ORDER BY c.round LIMIT 65`,
    [owner,key],65).map(x=>JSON.parse(x.receipt) as Checkpoint)
  const rows=intake()
  const documents=()=>[
   store.select<{content:string}>('SELECT content FROM project_detail WHERE project=? AND version=?',[projectId,versionId],1)[0]?.content,
   store.select<{acceptance:string}>('SELECT acceptance FROM version_acceptance WHERE project=? AND version=?',[projectId,versionId],1)[0]?.acceptance,
  ].filter((s):s is string=>!!s?.trim())
  const source=documents()
  if((!rows.length&&!source.length)||rows.length>64)return null
  const requirements=[...source,...rows.map(r=>r.executionText??r.summary.text)]
  const revision=digest([projectId,versionId,rows.map(r=>r.intervalDigest),requirements])
  const definition=new ProjectPlanElement({projectId,versionId,requirements,revision})
  const chain:RunProof[]=[]
  let upstream:Parameters<typeof proposePhase>[2]=[]
  let stale=false
  let candidate=revision
  let args:Parameters<typeof proposePhase>
  let plan:ReturnType<typeof proposePhase>
  // Reconstruct the proof chain from the latest journal rows. Never promote an untested draft.
  for(let i=0;;i++){
   const p=phases[i]!
   const frozen=planAt(p)
   try{
    args=definition.plan(p,upstream)
    args[0].criteria.revision=frozen?.graph.revision??1
    plan=proposePhase(...args)
    if(frozen&&frozen.inputs!==digest({refs:[],constraints:[],packets:plan.actions.map(a=>a.digest)})){
     if(i!==at)return null
     stale=true
     args[0].criteria.revision++
     plan=proposePhase(...args)
    }
   }catch{return null}
   if(i===at)break
   if(!frozen?.frozen||!frozen.review||!frozen.approval)return null
   const proofs=tasks[i]!.flatMap(t=>currentProof(store,actor,taskKey(p,t))??[])
   if(i<=2)candidate=proofs[0]?.candidate??''
   if(!new StageExitElement(candidate).accepts(proofs,tasks[i]!,frozen.digest))return null
   chain.push(...proofs)
   const ref={kind:'report',label:exits[i]!,refId:'output-'+exits[i],mediaType:'application/json',
    origin:'host',digest:digest(proofs)} as Ref
   upstream=[{kind:products[i]!,verified:true,ref}]
  }
  const facts=()=>({actor,projectId,versionId,phase,head:revision.slice(0,40),repo:'project/'+projectId,
   repoId,rights:['read','draft','review','approve','freeze'],policyRevision:1,upstream:upstream.map(o=>o.ref.digest),
   unresolved:[],active:[],later:[],qualified:false,mutationApproved:null})
  const project:ProjectExecutor={
   stale,candidate,hasVerifier:!!verify,
   handles:task=>!stale&&(['PRD','ARCH','D1','Q1','QA','O1','O2'].includes(task)||!!verify&&['IT','Q2','Q3','O3'].includes(task)),
   prepare(job){
    const task=job.taskId,action=plan.actions.find(x=>x.node.key.taskId===task)!
    const prior=currentProof(store,actor,action.node.key)
    const binding=businessDigest(store,actor,action.node.key)
    const deps=action.node.dependsOn.map(k=>latestProof(store,k)!)
    const pins=businessContext(store,actor,scope,task)
    const inputs=[...chain,...deps].map(r=>r.output)
    inputs.push(...pins)
    const independentReview=planAt(phase)?.review
    if(independentReview)inputs.push(JSON.stringify({review:independentReview.reason}))
    const current=()=>binding!==null&&binding===businessDigest(store,actor,action.node.key)&&digest(pins)===digest(businessContext(store,actor,scope,task))&&digest(source)===digest(documents())&&digest(intake().map(r=>r.intervalDigest))===digest(rows.map(r=>r.intervalDigest))&&
      planAt(phase)?.digest===job.plan&&[...chain,...deps].every(row=>{
       const p=phases[tasks.findIndex(group=>group.includes(row.task))]??phase
       return currentProof(store,actor,taskKey(p,row.task))?.requestId===row.requestId
      })
    const stamp=digest([job,inputs,candidate])
    const rejected=(code:string,blocked?:string)=>({inputDigest:stamp,...(blocked?{blocked}:{}),execute:async()=>result(task,false,code,'',candidate,stamp)})
    if(action.node.executor.mode==='agent'){
     const generation=new EngineeringWorkflowElement(async input=>(await llm.complete({projectId,phase,input})).content)
     let failure:FailureFacts|undefined,development:Evidence|undefined
     const previousBuild=task==='D1'&&prior?.plan===job.plan
      ?(prior.state==='CHANGED'?prior:lastBuildForRepair(store,action.node.key,job.plan)):null
     if(previousBuild){
      const failed=['IT','Q2','Q3'].map(name=>latestProof(store,taskKey(name==='IT'?'implementation':'testing',name)))
       .find(r=>r?.state==='FAILED'&&r.output&&r.candidate===previousBuild.candidate)
      if(failed){
       let observation:VerifyResult
       try{observation=JSON.parse(failed.output)}
       catch{return rejected('HISTORY_INVALID','HISTORY_INVALID')}
       if(!observation||typeof observation.passed!=='boolean'||!Array.isArray(observation.failed))
        return rejected('HISTORY_INVALID','HISTORY_INVALID')
       if(observation.passed===false&&observation.failed.length){
        development=observation.development
        failure={candidate:failed.candidate,report:failed.report,failed:observation.failed,
         observed:observation.summary,reproduction:observation.reproduction}
        inputs.push(previousBuild.output)
       }
      }
     }
     if(task==='D1'&&compact?.projectId===projectId&&compact.versionId===versionId){
      if(!verify)return rejected('NO_VERIFIER','NO_VERIFIER')
      if(compact.semantic&&!requirements.some(text=>text.includes(compact.initial.requirement)))
       return rejected('STALE_CONTEXT','STALE_CONTEXT')
      const complete=async (input:string)=>(await llm.complete({projectId,phase,input})).content
      const agent=compact.semantic?new SemanticAgentElement(complete,compact.initial.requirement):new CompactAgentElement(complete)
      try{
       const files=failure&&previousBuild?JSON.parse(JSON.parse(previousBuild.output).deliverable):compact.initial.files
       if(failure&&(!development||!previousBuild||digest([previousBuild.inputDigest,previousBuild.output])!==failure.candidate))
        return rejected('HISTORY_INVALID','HISTORY_INVALID')
       const request:CompactJob={...compact.initial,files,
        requirement:JSON.stringify({requirements,instruction:job.instruction,design:inputs.slice(0,failure?-1:undefined)}),
        ...(development?{evidence:development}:{})}
       const baseInputDigest=agent.prepare(request).inputDigest
       if(prior?.plan===job.plan&&(prior.baseInputDigest??prior.inputDigest)===baseInputDigest){
        const err=prior.state==='FAILED'&&prior.output?JSON.parse(prior.output):null
        if(prior.correctionUsed||err?.code!=='INVALID_PROPOSAL')return rejected('NO_PROGRESS','NO_PROGRESS')
        request.correction=err.message
       }
       const {inputDigest}=agent.prepare(request)
       return {inputDigest,baseInputDigest,correctionUsed:!!request.correction,execute:async()=>{
        if(!current())return result(task,false,'STALE_CONTEXT','',candidate,inputDigest)
        const r=await agent.run(request)
        if(r.status!=='COMPLETE'){
         const reason=r.status==='FAILED'?{code:'INVALID_PROPOSAL',message:r.reason.code}:r.reason
         const out=result(task,false,reason.code,JSON.stringify(reason),candidate,inputDigest)
         out.detail.workflowStatus=r.status;out.detail.unknown=r.status==='UNKNOWN'
         return out
        }
        if(!current())return result(task,false,'STALE_CONTEXT','',candidate,inputDigest)
        if(development&&digest(r.value.files)===development.candidateDigest)
         return result(task,false,'NO_PROGRESS','',candidate,inputDigest)
        const content=JSON.stringify({deliverable:JSON.stringify(r.value.files),criteria:action.node.criteria,scope:r.value.scope})
        return result(task,true,'',content,digest([inputDigest,content]),inputDigest)
       }}
      }catch{return rejected('INVALID_CONTEXT','INVALID_CONTEXT')}
     }
     const base={compact:true,action,requirements,instruction:job.instruction,upstream:inputs,...(failure?{failure}:{})}
     let request:Parameters<typeof generation.prepare>[0]=base
     let inputDigest,baseInputDigest
     try{
      baseInputDigest=generation.prepare(base).inputDigest
      if(prior?.plan===job.plan&&(prior.baseInputDigest??prior.inputDigest)===baseInputDigest){
       // Only an archived validator failure adds new facts. ASK needs user input.
       // One correction per unchanged base prevents retries feeding their own receipt IDs.
       let error
       try{error=prior.state==='FAILED'&&prior.output?JSON.parse(prior.output):null}
       catch{return rejected('HISTORY_INVALID','HISTORY_INVALID')}
       requireFact(!prior.correctionUsed&&error?.code==='INVALID_PROPOSAL','NO_PROGRESS')
       request={...base,previousInput:prior.inputDigest,correction:{
        previousInput:prior.inputDigest,report:prior.report,
        diagnostic:error.message==='输出格式或判据覆盖不足'?'INVALID_PROPOSAL':error.message}}
      }
      inputDigest=generation.prepare(request).inputDigest
     }
     catch(e){
      const code=engineeringBlockCode(e)
      return {inputDigest:prior?.inputDigest??stamp,blocked:code,execute:async()=>result(task,false,code,'',candidate,stamp)}
     }
     return {inputDigest,baseInputDigest,correctionUsed:!!request.correction,execute:async()=>{
      if(!current())return result(task,false,'STALE_CONTEXT','',candidate,inputDigest)
      const r=await generation.run(request)
      if(r.status!=='COMPLETE'){
       const out=result(task,false,r.reason.code,JSON.stringify(r.reason),candidate,inputDigest)
       out.detail.workflowStatus=r.status
       out.detail.unknown=r.status==='UNKNOWN'
       return out
      }
      if(!current())return result(task,false,'STALE_CONTEXT','',candidate,inputDigest)
      const content=r.value.content
      return result(task,true,'',content,['PRD','ARCH','D1'].includes(task)?digest([inputDigest,content]):candidate,inputDigest)
     }}
    }
    const build=[...chain,...deps].find(r=>r.task==='D1')
    if(!build)return rejected('MISSING_BUILD')
    if(task==='QA'){
     const gate=new StageExitElement(candidate)
     if(!gate.independent(build.actor,actor)||actor!==job.reviewer||
      !gate.accepts(deps,['Q2','Q3'],job.plan)||job.instruction!=='ACCEPT '+candidate)return rejected('QA_REQUIRED')
     return {inputDigest:stamp,execute:async()=>current()
      ?result(task,true,'',JSON.stringify({actor,candidate,stamp}),candidate,stamp)
      :result(task,false,'STALE_CONTEXT','',candidate,stamp)}
    }
    if(!verify)return rejected('NO_VERIFIER')
    return {inputDigest:stamp,execute:async requestId=>{
     const fail=(code:string)=>result(task,false,code,'',build.candidate,stamp)
     if(!current())return fail('STALE_CONTEXT')
     const r=await verify({projectId,versionId,task,candidate:build.candidate,inputDigest:build.inputDigest,buildInputDigest:build.inputDigest,taskInputDigest:stamp,candidateDigest:build.candidate,proposal:build.output,inputs})
     if(!r||r.candidate!==build.candidate||r.task!==task||typeof r.run!=='string'||!r.run.trim()||
      typeof r.summary!=='string'||!r.summary.trim()||!Array.isArray(r.failed)||
      !r.failed.every(s=>typeof s==='string'&&s.trim())||typeof r.passed!=='boolean'||
      typeof r.reproduction!=='string'||!r.reproduction.trim())return fail('INVALID_RECEIPT')
     const receipt:VerifyResult={candidate:r.candidate,task,run:r.run.trim(),summary:r.summary,
      passed:r.passed,failed:[...r.failed],reproduction:r.reproduction}
     if(r.development){
      if(r.development.run!==receipt.run||r.development.kind!=='dev'||digest(r.development.failed)!==digest(receipt.failed))
       return fail('INVALID_RECEIPT')
      receipt.development=r.development
     }
     const conflict=reserveVerifierRun(store,requestId,receipt.run)
     if(conflict){
      const denied=fail(conflict)
      if(conflict==='LEDGER_BUSY'||conflict==='LEDGER_REFUSED'){
       // The verifier already ran. Do not start it again on a storage failure.
       denied.detail.unknown=true
       denied.detail.unconfirmedRun=receipt.run
      }
      return denied
     }
     if(!current())return fail('STALE_CONTEXT')
     return result(task,receipt.passed&&!receipt.failed.length,'VERIFICATION_FAILED',
      JSON.stringify({...receipt,evidenceVersion:2,buildInputDigest:build.inputDigest,
       taskInputDigest:stamp,candidateDigest:build.candidate,verificationOutputDigest:digest(receipt)}),build.candidate,stamp)
    }}
   }
  }
  return {phase:()=>args,rules:()=>phase==='operations'?{exit:'HEALTH',cutover:'SWITCH',health:['HEALTH']}:{exit:exits[at]!},
   planner:[facts,()=>({documents:[],blueprints:[],proposals:plan.actions}),publication],project}
 }
}
