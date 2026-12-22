// B04 consumes host-held decisions and evidence. It has no executor or side-effect port.
import {canonicalJson,parseRef} from '../../../tally-contracts/src/teams/index.ts'
import type {Phase,Ref,NodeSpec} from '../../../tally-contracts/src/teams/index.ts'
import type {CriteriaDraft,Criterion} from '../requirements/index.ts'
import {compareOptions} from '../decision/index.ts'
import type {Decision,Facts} from '../decision/index.ts'
import type {Verdict} from '../quality/index.ts'
import {digest,materialize,requireFact,valid} from '../tasks/index.ts'
import type {Step,Edge} from '../tasks/index.ts'
export {WorkflowStop} from '../tasks/index.ts'
export type {Step,Edge} from '../tasks/index.ts'

export type Diagnostic={verdict:string,reproduction:string,rejected:string[],next:string,probe:Ref}
export type WorkflowPolicy={
  revision:number,baseline:string,builder:string,reviewer:string,required:string[],
  facts:Facts,factRefs:Ref[],steps:Step[],optional?:boolean,skip?:{reason:string,evidence:Ref},
  readiness:{ready:boolean,verdict:{kind:string,readOnly?:boolean,reason?:string}},
  lastAttempt?:{factsDigest:string},prior?:Verdict,previousCandidate?:Verdict['candidate'],diagnostic?:Diagnostic
}
const routes={
  feature:['W01','W02','W03','W04','W07'],
  fix:['W01','W08','W09','W03','W07'],
  refactor:['W01','W03','W04','W05','W07'],
  maintenance:['W20','W01','W06','W03']
}
const stage:Record<Phase,string[]>={
  requirements:['W02','W03'],architecture:['W04','W05','W06','W07'],
  implementation:['W12','W13','W14'],testing:['W14','W15','W16'],operations:['W17','W18','W19','W20']
}
export type Goal={kind:keyof typeof routes,phase:Phase}
export type Packet=Goal & {
  baseline:string,policyRevision:number,methods:string[],factRefs:Ref[],factsDigest:string,
  decisionDigest:string,criteria:Criterion[],allowed:string[],excluded:Decision['options'],
  counterexamples:Decision['counterexamples'],required:string[],diagnostic:Diagnostic|null,
  node:NodeSpec,edges:Edge[]
}
export type ActionProposal={node:NodeSpec,packet:Packet,digest:string}
function diagnosis(p:WorkflowPolicy):Diagnostic|null{
  const {prior,diagnostic:d}=p
  if(!prior||prior.outcome==='PASS'){
    requireFact(!d,'UNBOUND_DIAGNOSIS')
    return null
  }
  requireFact(prior.failures.length&&!prior.blocking.gaps.length&&
    prior.blocking.states.every(s=>s==='FAIL'),'EVIDENCE_GAP')
  requireFact(p.previousCandidate&&canonicalJson(p.previousCandidate)===canonicalJson(prior.candidate),'STALE_CANDIDATE')
  requireFact(d&&d.verdict===prior.digest&&valid(d.reproduction)&&valid(d.next)&&
    d.rejected.length>0&&d.rejected.every(valid)&&parseRef(d.probe).ok,'DIAGNOSIS_REQUIRED')
  return {verdict:d.verdict,reproduction:d.reproduction,rejected:d.rejected,next:d.next,probe:d.probe}
}

// Labels are for display. Only the retry gate uses this projection, never the action seal.
const unordered=new Set(['options','semantics','citations','proofs','rejected','criteria'])
function progress(value:unknown,field=''):unknown{
  if(Array.isArray(value)){
    const items=value.map(item=>progress(item))
    return unordered.has(field)?[...new Set(items.map(item=>digest(item)))].sort():items
  }
  if(!value||typeof value!=='object')return value
  const ref=parseRef(value)
  if(ref.ok){
    const {label,...identity}=ref.value
    return identity
  }
  return Object.fromEntries(Object.entries(value).map(([key,v])=>[key,progress(v,key)]))
}

export function composeWorkflow(policy:WorkflowPolicy,intent:Goal,c:CriteriaDraft):ActionProposal[]{
  const p=structuredClone(policy)
  requireFact(Object.hasOwn(routes,intent.kind)&&Object.hasOwn(stage,intent.phase),'BAD_GOAL')
  requireFact(c.scheduled&&c.target.versionId&&c.status==='ready'&&c.criteria.length&&!c.questions.length,'CRITERIA_UNRESOLVED')
  requireFact(Number.isSafeInteger(p.revision)&&p.revision>0&&/^[0-9a-f]{40}$/.test(p.baseline),'BAD_BASELINE')
  requireFact(valid(p.builder)&&valid(p.reviewer)&&p.builder.trim().toLowerCase()!==p.reviewer.trim().toLowerCase(),'SELF_REVIEW')
  requireFact(p.required.length&&p.required.every(valid)&&new Set(p.required).size===p.required.length,'OBLIGATIONS')
  requireFact(p.factRefs.length&&p.factRefs.every(r=>parseRef(r).ok),'MISSING_SOURCE')
  const diagnostic=diagnosis(p)
  if(p.skip){
    requireFact(p.optional===true&&valid(p.skip.reason)&&parseRef(p.skip.evidence).ok&&!diagnostic,'SKIP_DENIED')
    return []
  }
  const {ready,verdict}=p.readiness
  requireFact(ready===true&&verdict.kind==='ready'&&verdict.readOnly===false,'NOT_READY',verdict.reason)
  const decision=compareOptions(c,{held:p.facts})
  requireFact(decision.ok,'DECISION_FACTS')
  const d=decision.value
  requireFact(d.status==='SINGLE'||d.status==='TRADEOFF','NO_FEASIBLE_OPTION',d.status)
  const allowed=d.options.filter(x=>x.standing==='CANDIDATE').map(x=>x.id)
  const excluded=d.options.filter(x=>x.standing==='EXCLUDED')
  const refs=[...new Set(p.factRefs.map(ref=>digest(progress(ref))))].sort()
  const factsDigest=digest(progress({facts:p.facts,refs,baseline:p.baseline,criteria:c.criteria,diagnostic}))
  requireFact(factsDigest!==p.lastAttempt?.factsDigest,'NO_PROGRESS')
  const methods=[...new Set([...routes[intent.kind],...(p.steps.length>1?['W10']:[]),'W11',...stage[intent.phase]])]
  const steps=materialize({projectId:c.target.projectId,versionId:c.target.versionId,phase:intent.phase},
    c.revision,p.steps,c.criteria.map(row=>row.id))
  return steps.map(({node,edges})=>{
    const packet:Packet=structuredClone({kind:intent.kind,phase:intent.phase,methods,node,edges,
      baseline:p.baseline,policyRevision:p.revision,factRefs:p.factRefs,factsDigest,
      decisionDigest:d.digest,criteria:c.criteria,allowed,excluded,counterexamples:d.counterexamples,
      required:p.required,diagnostic})
    return {node,packet,digest:digest(packet)}
  })
}
// Host recomputes the expected proposal from current facts. Never take it from the caller.
export const renderInput=(action:ActionProposal)=>canonicalJson(action.packet)
export function checkInput(expected:ActionProposal,wire:string):boolean{
  return canonicalJson(expected.node)===canonicalJson(expected.packet.node)&&
    digest(expected.packet)===expected.digest&&wire===renderInput(expected)
}
