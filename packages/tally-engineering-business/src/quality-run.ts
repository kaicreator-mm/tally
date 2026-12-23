import {digest,valid,requireFact as check} from './tasks/index.ts'
import type {ActionProposal} from './workflows/index.ts'

export class ContextProjectionElement {
 project(action:ActionProposal,requirements:string[],upstream:string[]){
  const {node,packet}=action
  check(digest(packet)===action.digest&&digest(packet.node)===digest(node),'STALE_PACKET')
  const facts=[...new Set(requirements)]
  const criteria=packet.criteria.map(c=>{
   const index=facts.indexOf(c.expected.text)
   return {id:c.id,expected:index<0?c.expected:{requirementIndex:index},forbidden:c.forbidden,
    premise:c.premise,action:c.action,counterexamples:c.counterexamples}
  })
  check(node.criteria.every(id=>criteria.some(c=>c.id===id)),'MISSING_CONTEXT')
  const view={requirements:facts,upstream:[...new Set(upstream)],engineering:{
   node:{key:node.key,criteria:node.criteria,expected:node.expected,writeSet:node.executor.writeSet},
   criteria,allowed:packet.allowed,excluded:packet.excluded,counterexamples:packet.counterexamples}}
  return {view,manifest:{packet:action.digest,retained:node.criteria,upstream:upstream.map(digest),
   omitted:['baseline','factRefs','factsDigest','decisionDigest','executor.profileRevision'],projectionDigest:digest(view)}}
 }
}
export type FileMap=Record<string,string>
export class ChangeScopeElement {
 validate(files:FileMap,allowed:readonly string[]){
  check(files&&typeof files==='object'&&!Array.isArray(files)&&Object.keys(files).length===allowed.length,'FILE_COUNT')
  for(const name of Object.keys(files)){
   check(/^candidate\/src\/[a-z][a-z0-9-]{0,31}\.mjs$/.test(name)&&allowed.includes(name),'WRITE_SCOPE')
   const source=files[name]
   check(valid(source)&&source.length<=16384&&!source.includes('\0'),'BAD_SOURCE')
  }
  return digest(files)
 }
}
export type WorkUnit={id:string,depends:string[],writes:string[],criteria:string[]}
export class TaskDecompositionElement {
 order(units:WorkUnit[],scope:string[],ids:string[]){
  const pending=new Map(units.map(u=>[u.id,u]))
  const out:WorkUnit[]=[], ancestors=new Map<string,Set<string>>()
  check(pending.size===units.length&&ids.length&&ids.every(id=>units.some(u=>u.criteria.includes(id))),'INCOMPLETE_PLAN')
  while(pending.size){
   const unit=[...pending.values()].find(u=>u.depends.every(d=>ancestors.has(d)))
   check(unit,'CYCLE_OR_MISSING_DEPENDENCY')
   const prior=new Set(unit.depends.flatMap(d=>[d,...ancestors.get(d)!]))
   check(unit.writes.every(p=>scope.includes(p))&&unit.criteria.every(id=>ids.includes(id)),'PLAN_SCOPE')
   check(out.every(u=>prior.has(u.id)||!u.writes.some(p=>unit.writes.includes(p))),'WRITE_CONFLICT')
   ancestors.set(unit.id,prior);out.push(unit);pending.delete(unit.id)
  }
  return out
 }
}
export class RequirementAnalysisElement {
 recognize(spec:string,question?:string,answer?:string){
  check(valid(spec),'MISSING_CONTEXT')
  if(question&&!answer)return {status:'ASK' as const,question}
  return {status:'COMPLETE' as const,requirements:[spec,...(answer?[answer]:[])]}
 }
}
export class AcceptanceCriteriaElement {
 trace(action:ActionProposal){
  const ids=action.node.criteria
  check(new Set(ids).size===ids.length&&ids.length&&ids.every(id=>
   action.packet.criteria.filter(c=>c.id===id&&valid(c.expected.text)&&valid(c.forbidden)).length===1),'UNBOUND_CRITERIA')
  return ids
 }
}
export class ArchitectureConstraintElement {
 plan(files:FileMap,ids:string[]){
  const paths=['candidate/src/policy.mjs','candidate/src/service.mjs']
  new ChangeScopeElement().validate(files,paths)
  return new TaskDecompositionElement().order([
   {id:'policy',depends:[],writes:[paths[0]!],criteria:ids.slice(0,1)},
   {id:'service',depends:['policy'],writes:[paths[1]!],criteria:ids.slice(1)},
   {id:'integration',depends:['service'],writes:[],criteria:ids}
  ],paths,ids)
 }
}
export class TestDesignElement {
 map(ids:string[],rows:unknown[]){
  check(ids.length&&rows.length>=2,'NO_DEVELOPMENT_SUITE')
  return rows.map((row,i)=>({id:'dev-'+i,criteria:ids,caseDigest:digest(row)}))
 }
}
export type DevReceipt={kind:'development',candidateDigest:string,run:string,failed:string[],observed:string,reproduction:string}
export class FailureDiagnosisElement {
 diagnose(receipt:DevReceipt,candidate:string){
  check(receipt.kind==='development'&&receipt.candidateDigest===candidate&&valid(receipt.run)&&
   receipt.failed.length&&receipt.failed.every(k=>/^dev-\d+$/.test(k))&&valid(receipt.observed)&&valid(receipt.reproduction),'UNBOUND_FAILURE')
  return {candidate,report:digest(receipt),failed:receipt.failed,observed:receipt.observed,reproduction:receipt.reproduction}
 }
}
export class RepairDecisionElement {
 decide(code:string,remaining:number,repeated:boolean){
  if(remaining<=0||repeated)return 'STOP'
  switch(code){
   case 'INVALID_PROPOSAL':return 'CORRECT'
   case 'CLARIFICATION':return 'ASK'
   case 'VERIFICATION_FAILED':return 'REPAIR'
   case 'CONTRACT_CHANGED':return 'REPLAN'
   default:return 'REVIEW'
  }
 }
}
export class QualityExperimentElement {
 schedule(ids:string[],arms:string[],repeat:number,seed:string){
  check(ids.length&&new Set(ids).size===ids.length&&arms.length&&new Set(arms).size===arms.length&&Number.isSafeInteger(repeat)&&repeat>0,'INVALID_PLAN')
  const ordered=[...ids].sort((a,b)=>digest([seed,a]).localeCompare(digest([seed,b])))
  return Array.from({length:repeat},(_,round)=>ordered.flatMap((id,i)=>{
   const start=(i+round)%arms.length
   return [...arms.slice(start),...arms.slice(0,start)].map(arm=>({id,round,arm}))
  })).flat()
 }
}
