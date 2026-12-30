import type {Id} from '../values.ts'
import {choose,instant,revision} from '../values.ts'
import {HASH64,exact,handle,object,parse,refuse,refuseVerdicts} from './common.ts'
import type {Execution,Patch,Target} from './graph.ts'
import {executionOf,patchOf,targetOf} from './graph.ts'
import type {ArtifactRef} from './evidence.ts'
import {artifactRefOf} from './evidence.ts'

// One execution intent per checkpoint. A DAG target generates its graph once and only applies patches afterwards;
// a Task target is started by a valid completion round.
export const REQUEST_KINDS=['generateGraph','applyPatch','runTask'] as const
export type RequestKind=typeof REQUEST_KINDS[number]
export type RunRequest={schemaVersion:1,requestId:Id,conversationId:Id,round:number,target:Target,kind:RequestKind,patch?:Patch}
export const parseRunRequest=(x:unknown)=>parse(()=>{
  refuseVerdicts(x,'$')
  const o=object(x,'$'),withPatch=Object.hasOwn(o,'patch')
  exact(o,'schemaVersion requestId conversationId round target kind'+(withPatch?' patch':''))
  refuse(o.schemaVersion===1,'schemaVersion')
  const kind=choose(o.kind,REQUEST_KINDS,'kind')
  refuse((kind==='applyPatch')===withPatch,'patch')
  const round=revision(o.round,'round')
  refuse(round>0,'round')
  const request:RunRequest={schemaVersion:1,requestId:handle(o.requestId,'requestId'),conversationId:handle(o.conversationId,'conversationId'),
    round,target:targetOf(o.target),kind}
  if(kind==='runTask')refuse(request.target.kind==='TASK','target')
  if(withPatch){
    const patch=patchOf(o.patch),t=request.target
    refuse(t.kind==='DAG'&&patch.key.projectId===t.projectId&&patch.key.versionId===t.versionId&&patch.key.phase===t.phase,'patch.key')
    request.patch=patch
  }
  if(kind==='generateGraph')refuse(request.target.kind==='DAG','target')
  return request
})

// What one run actually used and produced. A finished attempt always has an end; a running one never has.
export type Attempt={schemaVersion:1,attemptId:Id,requestId:Id,attemptNo:number,claim:Id,target:Target,executor:Execution,
  profileId:Id,profileRevision:number,policyRevision:number,inputDigest:string,workspace:Id,startedAt:string,
  endedAt?:string,exitCode:number|null,outputs:ArtifactRef[],cancelled?:true}
export const parseAttempt=(x:unknown)=>parse(()=>{
  refuseVerdicts(x,'$')
  const o=object(x,'$'),withEnd=Object.hasOwn(o,'endedAt'),withCancelled=Object.hasOwn(o,'cancelled')
  exact(o,'schemaVersion attemptId requestId attemptNo claim target executor profileId profileRevision policyRevision inputDigest workspace startedAt exitCode outputs'
    +(withEnd?' endedAt':'')+(withCancelled?' cancelled':''))
  refuse(o.schemaVersion===1,'schemaVersion')
  refuse(!withCancelled||(o.cancelled===true&&withEnd),'cancelled')
  const exitCode=o.exitCode
  refuse(exitCode===null||(typeof exitCode==='number'&&Number.isInteger(exitCode)&&exitCode>=0&&exitCode<=255),'exitCode')
  refuse((exitCode!==null)===withEnd,'endedAt')
  refuse(typeof o.inputDigest==='string'&&HASH64.test(o.inputDigest),'inputDigest')
  refuse(Array.isArray(o.outputs),'outputs')
  const attempt:Attempt={schemaVersion:1,attemptId:handle(o.attemptId,'attemptId'),requestId:handle(o.requestId,'requestId'),
    attemptNo:revision(o.attemptNo,'attemptNo'),claim:handle(o.claim,'claim'),target:targetOf(o.target),executor:executionOf(o.executor),
    profileId:handle(o.profileId,'profileId'),profileRevision:revision(o.profileRevision,'profileRevision'),
    policyRevision:revision(o.policyRevision,'policyRevision'),inputDigest:o.inputDigest as string,workspace:handle(o.workspace,'workspace'),
    startedAt:instant(o.startedAt,'startedAt'),exitCode:exitCode as number|null,
    outputs:(o.outputs as unknown[]).map(v=>artifactRefOf(v,'outputs'))}
  refuse(attempt.outputs.every(x=>x.attemptId===attempt.attemptId),'outputs')
  refuse(attempt.attemptNo>=1,'attemptNo')
  if(withCancelled)attempt.cancelled=true
  if(withEnd){
    attempt.endedAt=instant(o.endedAt,'endedAt')
    refuse(Date.parse(attempt.endedAt)>=Date.parse(attempt.startedAt),'endedAt')
  }
  return attempt
})
