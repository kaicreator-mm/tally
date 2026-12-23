import {EvidenceBindingElement,type CaseProof,classifyEvidence} from '../../../../packages/tally-engineering-business/v220.ts'
import type {Required,Observations,Candidate,Verdict} from '../../../../packages/tally-engineering-business/v220.ts'
import {digest,requireFact as check,valid} from '../../../../packages/tally-engineering-business/v220.ts'
type Case={id:string,task:string,input:string,expected:string}
type Result={id:string,candidate:Candidate,actual:string,ok:boolean,evidence:string,trace:string[]}
type Facts={proofs?:CaseProof[],pipelines?:CI[],required:Required,observations:Observations,cases:string[],checks:string[],actor:string,builder:string,independent:boolean}
type CI=Candidate&{name:string,passed:boolean,pipeline:string}
type Row=({kind:'case'}&Case|{kind:'result',verdict:string,passed:boolean,disposition:'PASS'|'NEED_EVIDENCE'|'DEFECT',matrix:Verdict['matrix'],blocking:Verdict['blocking']}&Result|
 {kind:'defect',task:string,report:string,diagnosis:ReturnType<typeof diagnose>}|
 {kind:'qa',decision:'ACCEPTED',actor:string,reason:string,pin:string,checks:CI[]})&{digest:string}
export function diagnose(trace:string[]){
 const events=trace.slice(trace.indexOf('revoke')+1)
 const write=events.indexOf('write'),cached=events.indexOf('read-cached-allow'),read=events.indexOf('read-denied')
 const ordered=trace.filter(v=>v==='revoke').length===1&&write>=0&&events.lastIndexOf('write')===write
 if(ordered&&cached>=0&&cached<write&&read<0)return {cause:'STALE_AUTH',excluded:'WRITE_BEFORE_CHECK',next:'bypass cache and recheck row'}
 if(ordered&&read>write&&cached<0)return {cause:'WRITE_BEFORE_CHECK',excluded:'STALE_AUTH',next:'assert check precedes side effect'}
 return {cause:'UNKNOWN',excluded:null,next:'capture ordered revoke, cache, check and write events'}
}
// The host supplies one append-only history per version and the complete trusted evidence set.
export function quality(initial:Row[],read:()=>Facts,persist:(r:Row,expected:number)=>void=()=>{}){
 const log=structuredClone(initial)
 function add<T extends Omit<Row,'digest'>>(event:T){
  const row={...structuredClone(event),digest:digest([log.length,event])}
  persist(structuredClone(row) as unknown as Row,log.length)
  log.push(row as unknown as Row)
  return structuredClone(row)
 }
 const find=(id:string)=>log.find((x):x is Row&Case=>x.kind==='case'&&x.id===id)
 function registerCase(c:Case){
  check(!find(c.id)&&[c.id,c.task,c.input,c.expected].every(valid)&&read().cases.includes(c.id),'CASE')
  return add({...c,kind:'case' as const})
 }
 function evidence(f:Facts){
  const v=classifyEvidence(f.required,f.observations)
  check(v.ok&&f.observations.held.every(o=>o.binding.repoId===f.required.candidate.repoId&&
   o.binding.tree===f.required.candidate.tree&&o.binding.commit===f.required.candidate.commit&&
   o.binding.subject===f.builder&&valid(o.by)&&o.by.trim().toLowerCase()!==f.builder.trim().toLowerCase()&&!o.selfReported),'STALE')
  return v.value
 }
 function bindReport(r:Result){
  const f=read(),v=evidence(f)
  check(find(r.id)&&valid(r.actual)&&typeof r.ok==='boolean'&&/^[a-f0-9]{64}$/.test(r.evidence)&&
   digest(v.candidate)===digest(r.candidate),'REPORT')
  const spec=find(r.id)!
  const bound=new EvidenceBindingElement(f).covers({id:spec.id,task:spec.task,input:spec.input,expected:spec.expected},r)
  const disposition=!r.ok||v.failures.length?'DEFECT':v.outcome==='PASS'&&bound?'PASS':'NEED_EVIDENCE'
  return add({...r,kind:'result' as const,verdict:v.digest,passed:disposition==='PASS',disposition,matrix:v.matrix,blocking:v.blocking})
 }
 function returnDefect(report:string){
  const old=log.find(x=>x.digest===report)
  check(old?.kind==='result'&&old.disposition==='DEFECT','FAILURE')
  const spec=find(old.id)
  check(spec,'UNKNOWN_CASE')
  return add({kind:'defect' as const,task:spec.task,report,diagnosis:diagnose(old.trace)})
 }
 const seal=(f:ReturnType<typeof read>)=>digest([f.actor,f.builder,f.independent,f.required,f.observations,f.cases,f.checks,f.proofs??[],f.pipelines??[],log.map(x=>x.digest)])
 const pin=()=>seal(read())
 function decideAcceptance(expected:string,checks:CI[],reason:string){
  const f=read(),v=evidence(f),c=v.candidate
  check(seal(f)===expected&&v.outcome==='PASS'&&valid(reason)&&valid(f.actor)&&f.independent===true&&
   f.actor.trim().toLowerCase()!==f.builder.trim().toLowerCase(),'NOT_APPROVED')
  const results=log.filter((r):r is Extract<Row,{kind:'result'}>=>r.kind==='result'&&digest(r.candidate)===digest(c))
  const authority=new EvidenceBindingElement(f)
  check(f.cases.length&&new Set(f.cases).size===f.cases.length&&f.cases.every(id=>{
    const c=find(id)
    return c&&results.some(r=>r.id===id&&r.verdict===v.digest&&r.passed&&
      authority.covers({id:c.id,task:c.task,input:c.input,expected:c.expected},r))
   })&&
   results.every(r=>r.passed||r.disposition==='NEED_EVIDENCE'),'RETEST')
  check(authority.measured(checks)&&f.checks.length&&new Set(f.checks).size===f.checks.length&&checks.length===f.checks.length&&
   f.checks.every(name=>checks.some(x=>x.name===name&&valid(x.pipeline)&&x.passed===true&&
    x.repoId===c.repoId&&x.commit===c.commit&&x.tree===c.tree)),'CI')
  check(pin()===expected,'NOT_APPROVED')
  return add({kind:'qa' as const,actor:f.actor,decision:'ACCEPTED' as const,reason,pin:expected,checks})
 }
 return {registerCase,bindReport,returnDefect,decideAcceptance,pin,history:()=>structuredClone(log)}
}
