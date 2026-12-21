// Read-only projections. File access and review records are provided by the trusted host.
// Neither a knowledge reference nor a factory response grants authority to write.
import {createHash} from 'node:crypto'
import {digest,requireFact as check,valid} from '../tasks/index.ts'
type Scope={projectId:string,versionId:string}
type Kind='DKE'|'SAP'|'DIS'|'ECP'
export type Entry={id:string,revision:number,path:string,kind:Kind,digest:string,sourceRefs:string[],depends:string[],reviewRef:string}
export type Manifest=Scope&{id:string,revision:number,entries:Entry[]}
export type Selection=Scope&{taskId:string,ids:string[],read:(path:string)=>Uint8Array|undefined,
  reviews:{ref:string,digest:string,reviewer:string,status:'approved'|'revoked',supplement:string}[]}
type Preview=Entry&{sources:Entry[],binding:string}
export type BoundConstraint=Preview&{reviewer:string,supplement:string,approvalDigest:string}
const scope=(a:Scope,b:Scope)=>valid(a.projectId)&&valid(a.versionId)&&a.projectId===b.projectId&&a.versionId===b.versionId
const unique=(a:string[])=>Array.isArray(a)&&a.every(valid)&&new Set(a).size===a.length
const pathOk=(p:string)=>valid(p)&&!/[\\:%?#\x00-\x1f]/.test(p)&&p.split('/').every(k=>k.trim()===k&&k!==''&&k!=='.'&&k!=='..'&&!k.endsWith('.'))
const revision=(n:number)=>Number.isSafeInteger(n)&&n>0
const norm=(p:string)=>p.normalize('NFC').toLowerCase()
const inside=(p:string,root:string)=>p===root||p.startsWith(root+'/')

export function previewConstraints(manifest:Manifest,s:Selection):Preview[]{
  const {entries,id,projectId,versionId}=structuredClone(manifest)
  check(scope(manifest,s)&&valid(s.taskId)&&valid(id)&&revision(manifest.revision),'SCOPE')
  check(unique(s.ids)&&unique(entries.map(e=>e.id))&&unique(entries.map(e=>norm(e.path))),'DUPLICATE')
  const lookup=new Map(entries.map(e=>[e.id,e]))
  const visited=new Map<string,Entry[]>(),active=new Set<string>()
  function ancestry(name:string):Entry[]{
    const cached=visited.get(name)
    if(cached)return cached
    const e=lookup.get(name)
    check(e&&['DKE','SAP','DIS','ECP'].includes(e.kind),'MISSING_REFERENCE',name)
    check(!active.has(name),'CYCLE',name)
    check(pathOk(e.path)&&revision(e.revision)&&unique(e.depends)&&unique(e.sourceRefs)&&
      e.sourceRefs.length&&valid(e.reviewRef),'INVALID_ENTRY',name)
    active.add(name)
    const parents=new Map<string,Entry>()
    for(const ref of e.depends){
      for(const node of ancestry(ref))parents.set(node.id,node)
      const parent=lookup.get(ref)!
      check(e.kind==='DKE'?parent.kind==='DKE':e.kind==='SAP'?parent.kind==='DKE':
        parent.kind==='SAP'||(e.kind==='ECP'&&parent.kind==='DIS'),'WRONG_SOURCE_KIND')
      parents.set(ref,parent)
    }
    check(e.kind==='DKE'||e.depends.length,'MISSING_SOURCE')
    const bytes=s.read(e.path)
    check(bytes instanceof Uint8Array,'MISSING_FILE',e.path)
    check(createHash('sha256').update(bytes).digest('hex')===e.digest,'DIGEST',e.path)
    active.delete(name)
    const sources=[...parents.values()]
    visited.set(name,sources)
    return sources
  }
  // Bind to the selected scope and the effective closure, not the revision of an unrelated file.
  return s.ids.map(name=>{
    const sources=ancestry(name),entry=lookup.get(name)!
    const binding=digest({manifest:id,projectId,versionId,taskId:s.taskId,selection:[...s.ids].sort(),entry,sources})
    return {...entry,sources,binding}
  })
}

export function resolveBlueprint(manifest:Manifest,s:Selection):BoundConstraint[]{
  return previewConstraints(manifest,s).map(item=>{
    const matching=s.reviews.filter(r=>r.ref===item.reviewRef)
    const record=matching[0]
    check(matching.length===1&&record?.status==='approved'&&record.digest===item.binding&&
      valid(record.reviewer)&&typeof record.supplement==='string','APPROVAL',item.id)
    return {...item,reviewer:record.reviewer,supplement:record.supplement,approvalDigest:digest(record)}
  })
}

type Factory='domain-forge'|'domain-ux'|'domain-simulator'
type Project=Scope&{domainApp:boolean,allowedRoots:string[],tools:Factory[]}
export type Fragment={tool:Factory,selection:Selection,path:string,mode:'agent'|'agent_with_mcp',consumes:string[],produces:string[]}
export function planFactoryTasks(project:Project,manifest:Manifest,parts:Fragment[]){
  if(!project.domainApp)return []
  check(scope(project,manifest)&&unique(parts.map(p=>p.selection.taskId)),'SCOPE')
  const output=new Map<string,string>()
  for(const p of parts){
    check(scope(project,p.selection)&&pathOk(p.path)&&project.allowedRoots.some(root=>pathOk(root)&&inside(p.path,root)),'WRITE_SCOPE')
    check(['domain-forge','domain-ux','domain-simulator'].includes(p.tool)&&project.tools.includes(p.tool)&&
      ['agent','agent_with_mcp'].includes(p.mode),'TOOL')
    check(unique(p.consumes)&&unique(p.produces)&&p.produces.length,'BAD_ARTIFACT')
    for(const name of p.produces){
      check(!output.has(name),'AMBIGUOUS_ARTIFACT',name)
      output.set(name,p.selection.taskId)
    }
  }
  const plans=parts.map(p=>{
    const dependsOn=[...new Set(p.consumes.map(a=>{
      const owner=output.get(a)
      check(owner,'MISSING_ARTIFACT',a)
      return owner
    }))]
    return {taskId:p.selection.taskId,tool:p.tool,mode:p.mode,dependsOn,consumes:[...p.consumes],
      produces:[...p.produces],writeSet:[p.path],constraints:resolveBlueprint(manifest,p.selection)}
  })
  const ordered:typeof plans=[],seen=new Map<string,Set<string>>()
  while(ordered.length<plans.length){
    const size=ordered.length
    for(const p of plans){
      if(seen.has(p.taskId)||p.dependsOn.some(dep=>!seen.has(dep)))continue
      const parents=new Set(p.dependsOn.flatMap(dep=>[dep,...seen.get(dep)!]))
      const path=norm(p.writeSet[0]!)
      for(const other of ordered){
        const otherPath=norm(other.writeSet[0]!)
        check(parents.has(other.taskId)||!(inside(otherPath,path)||inside(path,otherPath)),'WRITE_CONFLICT')
      }
      seen.set(p.taskId,parents)
      ordered.push(p)
    }
    check(ordered.length>size,'CYCLE')
  }
  return ordered
}
