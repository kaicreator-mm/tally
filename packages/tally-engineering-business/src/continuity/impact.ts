// R8.1 C03 affected-scope computation (L2 reconciliation rule 3).
// Pure and side-effect free: path/writeSet overlap, per-task plan spec changes, reuse of the existing
// impact() graph contract for before/after Graphs, and transitive dependent closure (same direction
// as business impact closure: seeds flow to tasks that depend on them). Never infers unaffected tasks
// from a truncated path list. Only scope.projectId/versionId tasks enter affected/retained outputs.
import type {TaskKey} from '../../../tally-contracts/src/index.ts'
import type {Scope} from '../../../tally-contracts/src/continuity/index.ts'
import type {Graph} from '../../../tally-contracts/src/teams/index.ts'
import {impact as graphImpact} from '../impact/index.ts'

export type ImpactTaskNode = {
  taskKey: TaskKey
  writeSet: readonly string[]
  dependsOn: readonly TaskKey[]
  criteria?: readonly string[]
  rev?: number
  fingerprint?: string
}

export type ContinuityImpactInput = {
  scope: Scope
  previousHeadSha?: string | null
  currentHeadSha?: string | null
  previousTreeSha?: string | null
  currentTreeSha?: string | null
  changedPaths?: readonly string[]
  dirtyPaths?: readonly string[]
  // False when compare/file listing was truncated or omitted: omissions cannot prove a task unaffected.
  pathsComplete?: boolean
  planChanged?: boolean
  tasks: readonly ImpactTaskNode[]
  previousTasks?: readonly ImpactTaskNode[]
  beforeGraphs?: readonly Graph[]
  afterGraphs?: readonly Graph[]
  sourceAffectedTaskKeys?: readonly TaskKey[]
  mappingFrozen?: boolean
}

export type ImpactDetail = {
  taskKey: TaskKey
  codes: string[]
  paths: string[]
  fromTaskKeys: TaskKey[]
}

export type ContinuityImpactResult = {
  headMoved: boolean
  changedPaths: string[]
  dirtyPaths: string[]
  documentationOnlyDelta: boolean
  seeds: TaskKey[]
  affectedTaskKeys: TaskKey[]
  retainedTaskKeys: TaskKey[]
  removedTaskKeys: TaskKey[]
  details: ImpactDetail[]
  reasons: string[]
  mappingFrozen: boolean
}

const cmpStr=(a:string,b:string)=>a<b?-1:a>b?1:0

export function taskKeyString(k:TaskKey):string{
  return JSON.stringify([k.projectId,k.versionId,k.phase,k.taskId])
}

export function compareTaskKeys(a:TaskKey,b:TaskKey):number{
  return cmpStr(a.projectId,b.projectId)||cmpStr(a.versionId,b.versionId)
    ||cmpStr(a.phase,b.phase)||cmpStr(a.taskId,b.taskId)
}

export function sameTaskKey(a:TaskKey,b:TaskKey):boolean{
  return a.projectId===b.projectId&&a.versionId===b.versionId&&a.phase===b.phase&&a.taskId===b.taskId
}

export function normalizeRepoPath(path:string):string{
  return path.normalize('NFC').replace(/\\/g,'/').replace(/\/{2,}/g,'/').replace(/^(?:\.\/)+/,'').replace(/\/+$/,'')
}

// Write-set entries are literal repo-relative paths or directory prefixes, never globs.
export function writeSetMatchesPath(writeSet:readonly string[],changedPath:string):boolean{
  const raw=normalizeRepoPath(changedPath)
  if(!raw)return false
  const p=raw==='.'?'':raw
  for(const entry of writeSet){
    const w=normalizeRepoPath(entry)
    if(w==='.'||w==='')return true
    if(p===w||p.startsWith(w+'/'))return true
  }
  return false
}

export function isDocumentationPath(path:string):boolean{
  const p=normalizeRepoPath(path)
  if(!p||p==='.')return false
  if(/^[^/]+\.(md|markdown)$/i.test(p))return true
  if(/^(readme|license|licence|changelog|notice)(\.(txt|md|markdown))?$/i.test(p))return true
  if(p.startsWith('docs/')&&/\.(md|markdown)$/i.test(p))return true
  return false
}

const sortedUnique=(items:readonly string[]):string[]=>[...new Set(items)].sort(cmpStr)

function fingerprintOf(n:ImpactTaskNode):string{
  if(typeof n.fingerprint==='string')return n.fingerprint
  return JSON.stringify({
    rev:n.rev??null,
    criteria:[...(n.criteria??[])].sort(cmpStr),
    writeSet:n.writeSet.map(normalizeRepoPath).sort(cmpStr),
    dependsOn:n.dependsOn.map(taskKeyString).sort(cmpStr),
  })
}

type Accum={codes:Set<string>,paths:Set<string>}

function bump(map:Map<string,{taskKey:TaskKey,acc:Accum}>,k:TaskKey,code:string,paths:readonly string[]=[]):void{
  const id=taskKeyString(k)
  const entry=map.get(id)??{taskKey:k,acc:{codes:new Set<string>(),paths:new Set<string>()}}
  entry.acc.codes.add(code)
  for(const p of paths)entry.acc.paths.add(normalizeRepoPath(p))
  map.set(id,entry)
}

function mergeNodes(nodes:readonly ImpactTaskNode[],scope:Scope):Map<string,ImpactTaskNode>{
  const ordered=[...nodes].filter(n=>n.taskKey.projectId===scope.projectId&&n.taskKey.versionId===scope.versionId)
    .map(n=>({node:n,canon:JSON.stringify({
      k:taskKeyString(n.taskKey),ws:[...n.writeSet].map(normalizeRepoPath).sort(cmpStr),
      deps:n.dependsOn.map(taskKeyString).sort(cmpStr),c:[...(n.criteria??[])].sort(cmpStr),
      rev:n.rev??null,fp:n.fingerprint??null,
    })}))
    .sort((a,b)=>cmpStr(a.canon,b.canon))
  const out=new Map<string,ImpactTaskNode>()
  for(const {node} of ordered){
    const id=taskKeyString(node.taskKey)
    const prev=out.get(id)
    if(!prev){
      const copy:ImpactTaskNode={taskKey:{...node.taskKey},writeSet:[...new Set(node.writeSet.map(normalizeRepoPath))].sort(cmpStr),
        dependsOn:[...node.dependsOn],...(node.criteria!==undefined?{criteria:[...node.criteria]}:{}),
        ...(node.rev!==undefined?{rev:node.rev}:{}),...(node.fingerprint!==undefined?{fingerprint:node.fingerprint}:{})}
      out.set(id,copy)
    }else{
      out.set(id,{
        ...prev,
        writeSet:sortedUnique([...prev.writeSet,...node.writeSet.map(normalizeRepoPath)]),
        dependsOn:[...prev.dependsOn,...node.dependsOn.filter(d=>!prev.dependsOn.some(p=>sameTaskKey(p,d)))],
      })
    }
  }
  return out
}

function graphNodesToImpact(graphs:readonly Graph[],scope:Scope):ImpactTaskNode[]{
  const out:ImpactTaskNode[]=[]
  for(const g of graphs){
    if(g.projectId!==scope.projectId||g.versionId!==scope.versionId)continue
    for(const n of g.nodes){
      out.push({taskKey:n.key,writeSet:n.executor.writeSet,dependsOn:n.dependsOn,criteria:n.criteria,rev:n.rev})
    }
  }
  return out
}

export function computeContinuityImpact(input:ContinuityImpactInput):ContinuityImpactResult{
  const {scope}=input
  const currentMap=mergeNodes([
    ...graphNodesToImpact(input.afterGraphs??[],scope),
    ...input.tasks,
  ],scope)
  const previousProvided=input.previousTasks!==undefined||(input.beforeGraphs!==undefined&&input.beforeGraphs.length>0)
  const previousMap=mergeNodes([
    ...graphNodesToImpact(input.beforeGraphs??[],scope),
    ...(input.previousTasks??[]),
  ],scope)

  const changedPaths=sortedUnique((input.changedPaths??[]).map(normalizeRepoPath).filter(Boolean))
  const dirtyPaths=sortedUnique((input.dirtyPaths??[]).map(normalizeRepoPath).filter(Boolean))
  const pathsComplete=input.pathsComplete??true
  const headMoved=input.previousHeadSha!=null&&input.currentHeadSha!=null&&input.previousHeadSha!==input.currentHeadSha
  const documentationOnlyDelta=changedPaths.length>0&&dirtyPaths.length===0&&changedPaths.every(isDocumentationPath)

  const seedAcc=new Map<string,{taskKey:TaskKey,acc:Accum}>()
  const allAcc=new Map<string,{taskKey:TaskKey,acc:Accum}>()
  const seedIds=new Set<string>()

  const addSeed=(k:TaskKey,code:string,paths:readonly string[]=[])=>{
    const id=taskKeyString(k)
    seedIds.add(id)
    bump(seedAcc,k,code,paths)
    bump(allAcc,k,code,paths)
  }

  if(!pathsComplete){
    for(const n of currentMap.values())addSeed(n.taskKey,'PATHS_INCOMPLETE')
  }

  const allPaths=sortedUnique([...changedPaths,...dirtyPaths])
  for(const n of currentMap.values()){
    const hits=allPaths.filter(p=>writeSetMatchesPath(n.writeSet,p))
    if(hits.length>0){
      addSeed(n.taskKey,'PATH_WRITE_SET_OVERLAP',hits)
      const dHits=hits.filter(h=>dirtyPaths.includes(h))
      if(dHits.length>0)bump(allAcc,n.taskKey,'DIRTY_PATH_OVERLAP',dHits)
      if(seedAcc.has(taskKeyString(n.taskKey)))bump(seedAcc,n.taskKey,'PATH_WRITE_SET_OVERLAP',hits)
    }
  }

  if(input.planChanged===true&&!previousProvided){
    for(const n of currentMap.values())addSeed(n.taskKey,'PLAN_DIGEST_CHANGED')
  }
  if(previousProvided){
    for(const [id,n] of currentMap){
      const prev=previousMap.get(id)
      if(!prev)addSeed(n.taskKey,'TASK_ADDED')
      else if(fingerprintOf(prev)!==fingerprintOf(n))addSeed(n.taskKey,'TASK_SPEC_CHANGED')
    }
  }

  // Reuse the existing business impact() contract over before/after Graphs (validated by parseGraph inside impact()).
  const removedSeeds=new Map<string,TaskKey>()
  if(input.beforeGraphs&&input.afterGraphs){
    for(const after of input.afterGraphs){
      if(after.projectId!==scope.projectId||after.versionId!==scope.versionId)continue
      const before=input.beforeGraphs.find(b=>b.projectId===after.projectId&&b.versionId===after.versionId&&b.phase===after.phase)
      if(!before)continue
      const res=graphImpact(before,after)
      const afterById=new Map<string,TaskKey>(after.nodes.map(n=>[n.key.taskId as string,n.key]))
      for(const taskId of res.rerun){
        const k=afterById.get(taskId)
        if(k)addSeed(k,'GRAPH_IMPACT_RERUN')
      }
      const beforeById=new Map<string,TaskKey>(before.nodes.map(n=>[n.key.taskId as string,n.key]))
      for(const taskId of res.removed){
        const k=beforeById.get(taskId)
        if(k&&k.projectId===scope.projectId&&k.versionId===scope.versionId)removedSeeds.set(taskKeyString(k),k)
      }
    }
  }
  if(previousProvided){
    for(const [id,n] of previousMap){
      if(!currentMap.has(id))removedSeeds.set(id,n.taskKey)
    }
  }

  for(const k of input.sourceAffectedTaskKeys??[]){
    const id=taskKeyString(k)
    if(currentMap.has(id))addSeed(currentMap.get(id)!.taskKey,'EXTERNAL_SOURCE_UPDATED')
  }

  // Transitive dependent closure: dependents of affected tasks (same direction as business impact closure).
  const childrenOf=new Map<string,TaskKey[]>()
  for(const n of currentMap.values()){
    for(const dep of n.dependsOn){
      const dId=taskKeyString(dep)
      const arr=childrenOf.get(dId)??[]
      if(!arr.some(c=>sameTaskKey(c,n.taskKey)))arr.push(n.taskKey)
      childrenOf.set(dId,arr)
    }
  }
  const affectedIds=new Set<string>(seedIds)
  const queue=[...seedIds,...removedSeeds.keys()].sort(cmpStr)
  const processed=new Set<string>()
  while(queue.length>0){
    const cur=queue.shift() as string
    if(processed.has(cur))continue
    processed.add(cur)
    const kids=(childrenOf.get(cur)??[]).slice().sort((a,b)=>compareTaskKeys(a,b))
    for(const child of kids){
      const cId=taskKeyString(child)
      if(!affectedIds.has(cId)){
        affectedIds.add(cId)
        queue.push(cId)
      }
    }
  }

  // Build complete, deterministic per-task details (affected and retained alike).
  const details:ImpactDetail[]=[]
  for(const [id,n] of [...currentMap.entries()].sort((a,b)=>compareTaskKeys(a[1].taskKey,b[1].taskKey))){
    const seedEntry=allAcc.get(id)
    const codes=new Set<string>(seedEntry?seedEntry.acc.codes:[])
    const paths=new Set<string>(seedEntry?seedEntry.acc.paths:[])
    const fromKeys=new Map<string,TaskKey>()
    if(affectedIds.has(id)){
      if(!seedIds.has(id))codes.add('DEPENDENT_OF_AFFECTED')
      for(const dep of n.dependsOn){
        const dId=taskKeyString(dep)
        if(affectedIds.has(dId))fromKeys.set(dId,dep)
      }
    }else{
      codes.add('RETAINED_UNAFFECTED')
    }
    details.push({
      taskKey:{...n.taskKey},
      codes:[...codes].sort(cmpStr),
      paths:[...paths].sort(cmpStr),
      fromTaskKeys:[...fromKeys.values()].sort(compareTaskKeys),
    })
  }

  const sortKeys=(iter:Iterable<TaskKey>)=>[...iter].sort(compareTaskKeys)
  const affectedTaskKeys=sortKeys([...currentMap.entries()].filter(([id])=>affectedIds.has(id)).map(([,n])=>n.taskKey))
  const retainedTaskKeys=sortKeys([...currentMap.entries()].filter(([id])=>!affectedIds.has(id)).map(([,n])=>n.taskKey))
  const seeds=sortKeys([...currentMap.entries()].filter(([id])=>seedIds.has(id)).map(([,n])=>n.taskKey))
  const removedTaskKeys=sortKeys(removedSeeds.values())

  const reasons:string[]=[
    `受影响任务 ${affectedTaskKeys.length} 项（直接种子 ${seeds.length} 项），未受影响保留 ${retainedTaskKeys.length} 项`,
  ]
  if(documentationOnlyDelta)reasons.push('增量仅包含非任务写集命中的文档路径，不重置无关任务')
  if(!pathsComplete)reasons.push('区间文件清单不完整（截断或缺页），无法证明未命中任务不受影响，保守纳入复核')
  if(removedTaskKeys.length>0)reasons.push(`计划移除任务 ${removedTaskKeys.length} 项，其现存依赖方已纳入影响闭包`)
  reasons.sort(cmpStr)

  return {
    headMoved,changedPaths,dirtyPaths,documentationOnlyDelta,
    seeds,affectedTaskKeys,retainedTaskKeys,removedTaskKeys,
    details,reasons,mappingFrozen:input.mappingFrozen??false,
  }
}
