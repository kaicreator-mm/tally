import {software} from '../../tally-software-business/src/index.ts'
import {model} from '../../tally-model-business/src/index.ts'
import {research} from '../../tally-research-business/src/index.ts'
import {data} from '../../tally-data-business/src/index.ts'

const engineering={id:'engineering',steps:['report','milestone'],outputs:['report','milestone'],rule:'Record the objective, supporting facts, limits and acceptance evidence.'}
export const available=[engineering,software,data,model,research]
export function compose(ids:string[]){
 if(!Array.isArray(ids)||!ids.includes('engineering')||new Set(ids).size!==ids.length)throw Error('DOMAIN')
 const packs=available.filter(p=>ids.includes(p.id))
 if(packs.length!==ids.length)throw Error('DOMAIN')
 return {domains:packs.map(p=>p.id),rules:packs.map(p=>p.rule),steps:packs.flatMap(p=>p.steps)}
}
export type Link={project:string,version:string,task:string,kind:string,id:string}
export type Scope={project:string,version:string}
export function waitingCycle(edges:(Scope&{links:Link[]})[],source:Scope,target:Scope){
 const key=(s:Scope)=>JSON.stringify([s.project,s.version])
 const graph=new Map(edges.map(e=>[key(e),e.links.filter(l=>!l.id).map(key)]))
 const stack=[key(target)],seen=new Set<string>()
 while(stack.length){
  const next=stack.pop()!
  if(next===key(source))return true
  if(seen.has(next))continue
  seen.add(next)
  stack.push(...graph.get(next)??[])
 }
 return false
}
