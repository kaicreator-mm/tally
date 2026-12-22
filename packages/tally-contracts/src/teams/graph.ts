import type {Id,Phase,TaskKey} from '../index.ts'
import {PHASES,parseTaskKey} from '../index.ts'
import {choose,revision} from '../values.ts'
import {HASH64,exact,handle,id,object,parse,refuse,repoPath,text,unwrap} from './common.ts'
import type {Ref} from './evidence.ts'
import {refOf} from './evidence.ts'

// One conversation, run or resource per target. DAG and TASK never share a key, and the same task
// number in another project or version stays a different target.
export type Target={kind:'DAG',projectId:Id,versionId:Id,phase:Phase}|{kind:'TASK',key:TaskKey}
const context=(o:Record<string,unknown>)=>({projectId:id(o.projectId,'projectId'),versionId:id(o.versionId,'versionId'),
  phase:choose(o.phase,PHASES,'phase')})
function target(x:unknown):Target{
  const kind=choose(object(x,'target').kind,['TASK','DAG'],'kind')
  if(kind==='TASK')return {kind,key:unwrap(parseTaskKey(exact(x,'kind key').key),'key')}
  return {kind,...context(exact(x,'kind projectId versionId phase'))}
}
export const parseTarget=(x:unknown)=>parse(()=>target(x))
export const targetOf=(x:unknown):Target=>unwrap(parseTarget(x),'target')
export function targetKey(t:Target){
  const c=t.kind==='TASK'?t.key:t
  return JSON.stringify([c.projectId,c.versionId,c.phase,t.kind,t.kind==='TASK'?t.key.taskId:null])
}

const keyString=(k:TaskKey)=>JSON.stringify([k.projectId,k.versionId,k.phase,k.taskId])
function keys(x:unknown,path:string):TaskKey[]{
  refuse(Array.isArray(x),path)
  const list=(x as unknown[]).map(v=>unwrap(parseTaskKey(v),path))
  refuse(new Set(list.map(keyString)).size===list.length,'duplicate')
  return list
}
// Dependencies never leave their own phase or version and never point back at the task.
function within(head:TaskKey,list:TaskKey[],path:string){
  for(const k of list)refuse(k.projectId===head.projectId&&k.versionId===head.versionId&&k.phase===head.phase&&k.taskId!==head.taskId,path)
}
const list=(x:unknown,path:string):Id[]=>{
  refuse(Array.isArray(x),path)
  return (x as unknown[]).map(v=>id(v,path))
}
const goal=(x:unknown,path:string)=>text(x,2000,path)

// One phase per patch. Membership, downstream effects and the stored graph belong to B07 and the Host.
export type Patch=
  |{op:'addTask',key:TaskKey,goal:Id,dependsOn:TaskKey[]}
  |{op:'splitTask',key:TaskKey,children:{taskId:Id,goal:Id}[]}
  |{op:'remove',key:TaskKey}
  |{op:'setDependencies',key:TaskKey,dependsOn:TaskKey[]}
  |{op:'reorder',key:TaskKey,before:TaskKey|null}
  |{op:'reviseGoal',key:TaskKey,goal:Id}
  |{op:'reviewInputs',key:TaskKey,inputs:Ref[],reason:Id}
function patch(x:unknown):Patch{
  const op=choose(object(x,'patch').op,['addTask','splitTask','remove','setDependencies','reorder','reviseGoal','reviewInputs'],'op')
  if(op==='remove')return {op,key:unwrap(parseTaskKey(exact(x,'op key').key),'key')}
  if(op==='reviseGoal'){
    const o=exact(x,'op key goal')
    return {op,key:unwrap(parseTaskKey(o.key),'key'),goal:goal(o.goal,'goal')}
  }
  if(op==='setDependencies'||op==='addTask'){
    const o=exact(x,op==='addTask'?'op key goal dependsOn':'op key dependsOn'),k=unwrap(parseTaskKey(o.key),'key')
    const dependsOn=keys(o.dependsOn,'dependsOn')
    within(k,dependsOn,'dependsOn')
    return op==='addTask'?{op,key:k,goal:goal(o.goal,'goal'),dependsOn}:{op,key:k,dependsOn}
  }
  if(op==='splitTask'){
    const o=exact(x,'op key children'),k=unwrap(parseTaskKey(o.key),'key')
    refuse(Array.isArray(o.children)&&o.children.length>0,'children')
    const children=(o.children as unknown[]).map(v=>{const c=exact(v,'taskId goal');return {taskId:id(c.taskId,'children.taskId'),goal:goal(c.goal,'children.goal')}})
    refuse(new Set(children.map(c=>c.taskId)).size===children.length&&!children.some(c=>c.taskId===k.taskId),'children.taskId')
    return {op,key:k,children}
  }
  if(op==='reorder'){
    const o=exact(x,'op key before')
    const k=unwrap(parseTaskKey(o.key),'key')
    if(o.before!==null){const before=unwrap(parseTaskKey(o.before),'before');within(k,[before],'before')}
    return {op,key:k,before:o.before===null?null:unwrap(parseTaskKey(o.before),'before')}
  }
  const o=exact(x,'op key inputs reason'),k=unwrap(parseTaskKey(o.key),'key')
  refuse(Array.isArray(o.inputs)&&o.inputs.length>0,'inputs')
  return {op,key:k,inputs:(o.inputs as unknown[]).map(v=>refOf(v,'inputs')),reason:text(o.reason,1000,'reason')}
}
export const parsePatch=(x:unknown)=>parse(()=>patch(x))
export const patchOf=(x:unknown):Patch=>unwrap(parsePatch(x),'patch')

export type Execution={mode:'agent'|'agent_with_mcp'|'ci'|'human',adapterId:Id,profileRevision?:number,capabilities:Id[],writeSet:string[]}
function execution(x:unknown):Execution{
  const o=object(x,'executor'),withProfile=Object.hasOwn(o,'profileRevision')
  const mode=choose(o.mode,['agent','agent_with_mcp','ci','human'],'executor.mode')
  refuse((mode==='agent'||mode==='agent_with_mcp')===withProfile,'executor.profileRevision')
  exact(o,'mode adapterId capabilities writeSet'+(withProfile?' profileRevision':''),'executor')
  const e:Execution={mode,adapterId:handle(o.adapterId,'executor.adapterId'),capabilities:list(o.capabilities,'executor.capabilities'),
    writeSet:list(o.writeSet,'executor.writeSet').map(p=>repoPath(p,'executor.writeSet'))}
  if(withProfile)e.profileRevision=revision(o.profileRevision,'executor.profileRevision')
  return e
}
export const parseExecution=(x:unknown)=>parse(()=>execution(x))
export const executionOf=(x:unknown):Execution=>unwrap(parseExecution(x),'executor')

export type NodeSpec={key:TaskKey,rev:number,goal:Id,dependsOn:TaskKey[],inputs:Ref[],expected:Id[],criteria:Id[],executor:Execution}
function node(x:unknown):NodeSpec{
  const o=exact(x,'key rev goal dependsOn inputs expected criteria executor')
  const k=unwrap(parseTaskKey(o.key),'key'),dependsOn=keys(o.dependsOn,'dependsOn')
  within(k,dependsOn,'dependsOn')
  refuse(Array.isArray(o.inputs),'inputs')
  return {key:k,rev:revision(o.rev,'rev'),goal:goal(o.goal,'goal'),dependsOn,
    inputs:(o.inputs as unknown[]).map(v=>refOf(v,'inputs')),expected:list(o.expected,'expected'),
    criteria:list(o.criteria,'criteria'),executor:execution(o.executor)}
}
export const parseNodeSpec=(x:unknown)=>parse(()=>node(x))

export type Graph={projectId:Id,versionId:Id,phase:Phase,revision:number,upstreamDigests:string[],nodes:NodeSpec[],policyRevision:number}
// A graph is one phase of one version: ids are unique inside it, nothing dangles, and no dependency cycle exists.
export const parseGraph=(x:unknown)=>parse(()=>{
  const g=exact(x,'projectId versionId phase revision upstreamDigests nodes policyRevision')
  const head=context(g)
  refuse(Array.isArray(g.upstreamDigests),'upstreamDigests')
  for(const d of g.upstreamDigests)refuse(typeof d==='string'&&HASH64.test(d),'upstreamDigests')
  refuse(Array.isArray(g.nodes)&&g.nodes.length>0,'nodes')
  const nodes=(g.nodes as unknown[]).map(node),local=new Set(nodes.map(n=>n.key.taskId))
  refuse(local.size===nodes.length,'nodes.key')
  for(const n of nodes)refuse(n.key.projectId===head.projectId&&n.key.versionId===head.versionId&&n.key.phase===head.phase,'nodes.key')
  for(const n of nodes)for(const d of n.dependsOn)refuse(local.has(d.taskId),'nodes.dependsOn')
  const placed=new Set<string>()
  for(let progress=true;progress;){
    progress=false
    for(const n of nodes)if(!placed.has(n.key.taskId)&&n.dependsOn.every(d=>placed.has(d.taskId))){placed.add(n.key.taskId);progress=true}
  }
  refuse(placed.size===nodes.length,'nodes.dependsOn')
  return {...head,revision:revision(g.revision,'revision'),upstreamDigests:g.upstreamDigests as string[],nodes,policyRevision:revision(g.policyRevision,'policyRevision')}
})

// Fixed-shape serialization for digests. Object keys are sorted; an array is sorted only where the caller names it a set.
export function canonicalJson(value:unknown,sets:string[]=[]):string{
  const sort=(v:unknown,path:string):unknown=>{
    if(Array.isArray(v)){
      const items=v.map(item=>sort(item,path+'[]'))
      return sets.includes(path)?items.map(item=>JSON.stringify(item) as string).sort().map(s=>JSON.parse(s)):items
    }
    if(v!==null&&typeof v==='object'){
      const out:Record<string,unknown>=Object.create(null)
      for(const key of Object.keys(v as object).sort())out[key]=sort((v as Record<string,unknown>)[key],path+'.'+key)
      return out
    }
    return v
  }
  return JSON.stringify(sort(value,'')) as string
}
export async function sha256Hex(text:string):Promise<string>{
  const bytes=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))
  return [...new Uint8Array(bytes)].map(b=>b.toString(16).padStart(2,'0')).join('')
}
