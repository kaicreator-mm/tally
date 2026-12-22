import {canonicalJson,parseGraph,parsePatch,PHASES} from '../../../tally-contracts/src/teams/index.ts'
import type {Graph,NodeSpec,Phase,Patch,TaskKey} from '../../../tally-contracts/src/teams/index.ts'
import {digest,requireFact as check} from '../tasks/index.ts'

type Child={child:string,parent:string}
type Rules={exit:string,children?:Child[],cutover?:string,health?:string[],scriptsOnly?:boolean}
type Guard=Rules & {expectedRevision:number,baseDigest:string,unresolvedEffects:string[],active?:string[],later:Phase[],specs?:NodeSpec[]}
type InputReview={projectId:string,versionId:string,source:Phase,phase:Phase,previous:string,digest:string,
  status:'NEEDS_REVIEW'|'REVIEWED',approval:null,dispatch:false,reason?:string,reviewer?:string}
const id=(n:NodeSpec)=>n.key.taskId as string
const task=(k:TaskKey)=>k.taskId as string
const within=(g:Graph,k:Pick<TaskKey,'projectId'|'versionId'|'phase'>)=>
  g.projectId===k.projectId&&g.versionId===k.versionId&&g.phase===k.phase
const byKey=(g:Graph)=>new Map(g.nodes.map(n=>[id(n),n]))
const overlaps=(a:string,b:string)=>a===b||a.startsWith(b+'/')||b.startsWith(a+'/')
const paths=(n:NodeSpec)=>n.executor.writeSet.map(p=>p.normalize('NFC').toLowerCase())
const semantic=(n:NodeSpec)=>canonicalJson({goal:n.goal,parents:n.dependsOn.map(task).sort(),
  inputs:n.inputs.map(({label,...identity})=>canonicalJson(identity)).sort(),
  expected:[...n.expected].sort(),criteria:[...n.criteria].sort(),executor:{...n.executor,
    writeSet:[...n.executor.writeSet].sort(),capabilities:[...n.executor.capabilities].sort()}})
function graph(input:unknown){
  const v=parseGraph(input)
  check(v.ok,'INVALID_GRAPH')
  return structuredClone(v.value)
}
export const graphDigest=(g:Graph)=>digest(graph(g))

// For absence of a path we require a complete, acyclic graph.
function predecessors(g:Graph){
  const complete=new Map<string,Set<string>>()
  while(complete.size<g.nodes.length){
    const start=complete.size
    for(const n of g.nodes){
      const parents=n.dependsOn.map(task)
      if(complete.has(id(n))||!parents.every(p=>complete.has(p)))continue
      const all=new Set(parents)
      for(const p of parents)for(const a of complete.get(p)!)all.add(a)
      complete.set(id(n),all)
    }
    check(start<complete.size,'INVALID_GRAPH')
  }
  return complete
}
export function validateFlow(input:Graph,rules:Rules){
  const g=graph(input),parents=predecessors(g)
  check(parents.has(rules.exit),'MISSING_EXIT')
  for(const link of rules.children??[])check(parents.get(link.parent)?.has(link.child),'CHILD_ORDER')
  if(g.phase==='operations'&&rules.scriptsOnly)check(!rules.cutover&&!rules.health?.length,'BAD_CUTOVER')
  if(g.phase==='operations'&&!rules.scriptsOnly){
    check(rules.cutover,'MISSING_CUTOVER')
    const gate=rules.cutover
    check(parents.has(gate)&&rules.health?.includes(rules.exit),'BAD_CUTOVER')
    for(const x of parents.keys())if(x!==gate){
      check(rules.health?.includes(x)?parents.get(x)?.has(gate):parents.get(gate)?.has(x),'CUTOVER_ORDER',x)
    }
  }
  const seen:NodeSpec[]=[]
  for(const n of g.nodes){
    check(n.expected.length&&n.criteria.length,'INCOMPLETE_NODE',id(n))
    check(id(n)===rules.exit||parents.get(rules.exit)!.has(id(n)),'ORPHAN',id(n))
    for(const o of seen){
      if(parents.get(id(o))!.has(id(n))||parents.get(id(n))!.has(id(o)))continue
      check(!paths(o).some(p=>paths(n).some(q=>overlaps(p,q))),'WRITE_CONFLICT',id(o)+' / '+id(n))
    }
    seen.push(n)
  }
  return g
}
function closure(g:Graph,seeds:Set<string>){
  const result=new Set(seeds)
  let count=-1
  while(result.size!==count){
    count=result.size
    for(const n of g.nodes)if(n.dependsOn.some(k=>result.has(task(k))))result.add(id(n))
  }
  return result
}
export function impact(before:Graph,after:Graph,phaseGoalOrCriteriaChanged=false){
  const a=graph(before),b=graph(after)
  check(within(a,b),'SCOPE')
  const left=byKey(a),right=byKey(b)
  const added=[...right.keys()].filter(k=>!left.has(k)),removed=[...left.keys()].filter(k=>!right.has(k))
  const all=phaseGoalOrCriteriaChanged||a.policyRevision!==b.policyRevision||
    canonicalJson(a.upstreamDigests)!==canonicalJson(b.upstreamDigests)
  const changed=[...right.keys()].filter(k=>left.has(k)&&(all||semantic(left.get(k)!)!==semantic(right.get(k)!)))
  const seeds=new Set([...added,...changed,...removed])
  const affected=new Set([...closure(a,seeds),...closure(b,seeds)])
  const rerun=[...right.keys()].filter(k=>affected.has(k))
  return {added,removed,changed,rerun,retained:[...right.keys()].filter(k=>!affected.has(k)),
    obligations:rerun.map(k=>({task:right.get(k)!.key,criteria:right.get(k)!.criteria}))}
}

// All changes happen to a detached copy. A multi-step edit may attach a new task before validation.
export function applyPatch(input:Graph,raw:Patch|Patch[],guard:Guard){
  const g=graph(input),before=graphDigest(g)
  check(guard.expectedRevision===g.revision&&guard.baseDigest===before,'STALE')
  check(guard.unresolvedEffects.length===0,'UNRESOLVED')
  const patches=Array.isArray(raw)?raw:[raw]
  check(patches.length,'NO_PATCH')
  const children=structuredClone(guard.children??[])
  const removed=new Set<string>(),reordered=new Set<string>()
  const lookup=(target:string)=>{
    const n=g.nodes.find(n=>id(n)===target)
    check(n,'UNKNOWN_TASK',target)
    return n
  }
  function insert(key:TaskKey,goal:NodeSpec['goal'],deps:TaskKey[],at:number){
    const candidates=guard.specs?.filter(n=>id(n)===task(key))
    check(candidates?.length===1&&within(g,candidates[0]!.key),'MISSING_SPEC')
    check(!removed.has(task(key))&&!byKey(g).has(task(key)),'DUPLICATE')
    const n={...structuredClone(candidates[0]!),key,rev:1,goal,dependsOn:deps}
    g.nodes.splice(at,0,n)
    return n
  }
  for(const rawPatch of patches){
    const result=parsePatch(rawPatch)
    check(result.ok,'INVALID_PATCH')
    const p=result.value,key=p.key,k=task(key)
    check(within(g,key),'SCOPE')
    if(p.op==='addTask'){insert(key,p.goal,p.dependsOn,g.nodes.length);continue}
    const n=lookup(k)
    switch(p.op){
      case 'remove':
        check(k!==guard.exit&&k!==guard.cutover,'MISSING_EXIT')
        for(const o of g.nodes)if(o.dependsOn.some(d=>task(d)===k)){
          const inherited=o.dependsOn.flatMap(d=>task(d)===k?n.dependsOn:[d])
          o.dependsOn=[...new Map(inherited.map(x=>[task(x),x])).values()]
        }
        g.nodes.splice(g.nodes.indexOf(n),1)
        removed.add(k)
        break
      case 'splitTask':{
        const original=n.dependsOn
        n.dependsOn=p.children.map(c=>{
          const child=insert({...key,taskId:c.taskId},c.goal,original,g.nodes.indexOf(n))
          check(child.executor.writeSet.every(path=>n.executor.writeSet.some(old=>path===old||path.startsWith(old+'/'))),'WRITE_SCOPE')
          children.push({parent:k,child:id(child)})
          return child.key
        })
        break
      }
      case 'setDependencies':n.dependsOn=p.dependsOn;break
      case 'reviewInputs':n.inputs=p.inputs;break
      case 'reviseGoal':n.goal=p.goal;break
      case 'reorder':
        g.nodes.splice(g.nodes.indexOf(n),1)
        g.nodes.splice(p.before===null?g.nodes.length:g.nodes.indexOf(lookup(task(p.before))),0,n)
        reordered.add(k)
    }
  }
  const retainedChildren=children.filter(link=>!removed.has(link.parent)&&!removed.has(link.child))
  const next=validateFlow(g,{...guard,children:retainedChildren})
  // Preserve the contracts of the approved phase producers and all consuming steps.
  // Auxiliary tasks may still be removed and their direct dependencies inherited.
  const required=/^(?:patch-\d+|unit-\d+|product|architecture|diagram|runnable|accepted|scripts|plan|system-report|acceptance-report|approval|deploy-script|rollback-script|staging-report|active-build|health-report)$/
  const original=predecessors(input),afterParents=predecessors(next),kept=byKey(next)
  for(const producer of input.nodes){
    if(!producer.expected.some(x=>required.test(x)))continue
    const name=id(producer),node=kept.get(name)
    check(node&&producer.expected.every(x=>node.expected.includes(x))&&
      canonicalJson(node.executor)===canonicalJson(producer.executor),'MISSING_PRODUCER',name)
    for(const [consumer,deps] of original)if(deps.has(name)&&kept.has(consumer))
      check(afterParents.get(consumer)?.has(name),'MISSING_DEPENDENCY',consumer)
  }
  const position=new Map(next.nodes.map((n,i)=>[id(n),i]))
  for(const n of next.nodes)for(const d of n.dependsOn){
    if(reordered.has(id(n))||reordered.has(task(d)))check(position.get(task(d))!<position.get(id(n))!,'ORDER')
  }
  const effect=impact(input,next)
  check(!(guard.active??[]).some(k=>effect.rerun.includes(k)||effect.removed.includes(k)),'ACTIVE_CONFLICT')
  for(const n of next.nodes)if(effect.changed.includes(id(n)))n.rev++
  next.revision++
  const after=graphDigest(next)
  const later=PHASES.slice(PHASES.indexOf(next.phase)+1).filter(x=>guard.later.includes(x))
  check(later.length===guard.later.length,'INVALID_LATER_PHASE')
  const review:InputReview[]=effect.removed.length||effect.rerun.length?later.map(phase=>({
    projectId:g.projectId,versionId:g.versionId,phase,source:g.phase,previous:before,digest:after,
    status:'NEEDS_REVIEW',approval:null,dispatch:false})):[]
  return {...effect,next,digest:after,review,children:retainedChildren}
}
export function reviewInputs(queue:InputReview[],answer:Pick<InputReview,'projectId'|'versionId'|'phase'|'source'|'previous'|'digest'> &
    {reason:string,reviewer:string}){
  const copy=structuredClone(queue)
  const row=copy.find(r=>r.status==='NEEDS_REVIEW')
  check(row&&row.phase===answer.phase,'REVIEW_ORDER')
  check(row.projectId===answer.projectId&&row.versionId===answer.versionId&&row.source===answer.source&&
    row.previous===answer.previous&&row.digest===answer.digest,'STALE')
  check(answer.reason.trim()&&answer.reviewer.trim(),'MISSING_REASON')
  Object.assign(row,{status:'REVIEWED',approval:null,dispatch:false,reason:answer.reason,reviewer:answer.reviewer})
  return copy
}
