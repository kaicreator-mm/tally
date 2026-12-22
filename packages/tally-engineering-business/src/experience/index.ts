import {canonicalJson,parseTaskKey} from '../../../tally-contracts/src/teams/index.ts'
import type {TaskKey} from '../../../tally-contracts/src/teams/index.ts'
import {parseVerdict} from '../quality/recheck.ts'
import type {Verdict} from '../quality/index.ts'

export type Experience={
  task:TaskKey,attemptId:string,source:string,author:string,verdict:Verdict|null,
  outcome:'delivered'|'failed'|'refused'|'aborted'|'incomplete'
}
const text=(x:unknown):x is string=>typeof x==='string'&&x.trim().length>0
const unique=(items:string[])=>Array.isArray(items)&&items.every(text)&&new Set(items).size===items.length
const permutation=(items:string[],set:string[])=>unique(items)&&items.length===set.length&&items.every(v=>set.includes(v))

// The source is the host-held digest of the plan for that attempt. Recording learning does not adopt it.
export function recordExperience(log:readonly Experience[],item:Experience):Experience[]{
  const task=parseTaskKey(item.task)
  if(!task.ok||!text(item.attemptId)||!text(item.author)||!/^[0-9a-f]{64}$/.test(item.source)||
    !['delivered','failed','refused','aborted','incomplete'].includes(item.outcome)||
    item.outcome==='delivered'&&item.verdict?.outcome!=='PASS'||
    item.verdict!==null&&(!/^[0-9a-f]{64}$/.test(item.verdict.digest)||!item.verdict.matrix.length))
    throw new Error('INVALID_ATTEMPT')
  if(item.verdict!==null){
    try{parseVerdict(item.verdict)}catch{throw Error('INVALID_ATTEMPT')}
    if(item.outcome==='delivered'&&(item.verdict.matrix.some(x=>x.state!=='PASS')||
      item.verdict.blocking.gaps.length||item.verdict.blocking.states.length||item.verdict.failures.length||item.verdict.conflicts.length))
      throw Error('INVALID_ATTEMPT')
  }
  const known=log.find(row=>row.attemptId===item.attemptId&&canonicalJson(row.task)===canonicalJson(task.value))
  if(known&&canonicalJson(known)!==canonicalJson(item))throw new Error('ATTEMPT_CONFLICT')
  return structuredClone(known?[...log]:[...log,item])
}

export type FixedChecks={revision:string,required:string[],optional:string[],budget:number,
  study?:{id:string,subjects:string[],minimum:number,training:string[],model:string,investigator:string,independent:string}}
// Pairs are supplied by the independent evaluation port, never by the model.
// groups contains the project, family and near-duplicate groups of a subject.
export type Pair={id:string,revision:string,studyId:string,reviewer:string,model:string,groups:string[],
  truth:string[],control:string[],treatment:string[]|null,controlMs:number,treatmentMs:number}
export type Proposal={model:string,revision:string,order:string[]}
export type Evaluation={enabled:boolean,pairs:Pair[]}
export type RankedChecks={required:string[],optional:string[],mode:'DM0'|'DM1',reason:string}
function validate(d:FixedChecks){
  if(!text(d.revision)||!d.required.length||!unique([...d.required,...d.optional])||
    !Number.isSafeInteger(d.budget)||d.budget<0||d.budget>d.optional.length)throw new Error('INVALID_DM0')
}
const totals=()=>({hits:0,misses:0,ms:0,firstHitMs:0})
function score(out:ReturnType<typeof totals>,observed:string[],targets:string[],elapsed:number){
  const found=targets.filter(id=>observed.includes(id))
  out.hits+=found.length
  out.misses+=targets.length-found.length
  out.ms+=elapsed
  if(found.length)out.firstHitMs+=elapsed
  return found
}
// Elapsed time is the time to first discovery, or time exhausted for a miss.
// Both arms use exactly the DM0 budget. Reject an improvement that loses an existing discovery.
export function evaluatePairs(d:FixedChecks,pairs:Pair[]){
  validate(d)
  const s=d.study,control=totals(),treatment=totals()
  const report=(reason:string)=>({reason,denominator:s?.subjects.length??0,observed:pairs.length,control,treatment})
  if(!s||!text(s.id)||!text(s.model)||!text(s.independent)||!text(s.investigator)||
    s.independent.trim().toLowerCase()===s.investigator.trim().toLowerCase()||!unique(s.subjects)||!unique(s.training)||
    !Number.isSafeInteger(s.minimum)||s.minimum<1)return report('UNVERIFIED')
  if(!permutation(pairs.map(x=>x.id),s.subjects))return report('INCOMPLETE')
  if(s.subjects.length<s.minimum)return report('INSUFFICIENT')
  const seen=new Set(s.training)
  let lost=false
  for(const p of pairs){
    if(!p.treatment)return report('INCOMPLETE')
    if(!unique(p.groups)||p.groups.some(g=>seen.has(g))||seen.has(p.id))return report('LEAKAGE')
    if(p.groups.length<3||p.revision!==d.revision||p.studyId!==s.id||p.reviewer!==s.independent||
      p.model!==s.model||canonicalJson(p.control)!==canonicalJson(d.optional)||
      !permutation(p.treatment,d.optional)||!unique(p.truth)||p.truth.some(t=>!d.optional.includes(t))||
      ![p.controlMs,p.treatmentMs].every(ms=>Number.isFinite(ms)&&ms>=0))return report('UNVERIFIED')
    seen.add(p.id)
    for(const group of p.groups)seen.add(group)
    const before=score(control,p.control.slice(0,d.budget),p.truth,p.controlMs)
    const after=score(treatment,p.treatment.slice(0,d.budget),p.truth,p.treatmentMs)
    if(before.some(id=>!after.includes(id)))lost=true
  }
  if(treatment.hits<=control.hits)return report('NO_BENEFIT')
  return report(lost?'REGRESSION':'QUALIFIED')
}

export function rankOptional(dm0:FixedChecks,dm1:Proposal|null,evaluation?:Evaluation):RankedChecks{
  validate(dm0)
  const fallback=(reason:string):RankedChecks=>({required:[...dm0.required],optional:[...dm0.optional],mode:'DM0',reason})
  if(evaluation?.enabled!==true)return fallback('DISABLED')
  if(!dm1)return fallback('REFUSED')
  if(Object.keys(dm1).sort().join()!=='model,order,revision'||dm1.revision!==dm0.revision||
    dm1.model!==dm0.study?.model||!permutation(dm1.order,dm0.optional))return fallback('INVALID_MODEL_RESPONSE')
  const result=evaluatePairs(dm0,evaluation.pairs)
  return result.reason==='QUALIFIED'?{required:[...dm0.required],optional:[...dm1.order],mode:'DM1',reason:result.reason}
    :fallback(result.reason)
}
