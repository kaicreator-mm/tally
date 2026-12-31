// Wire data only. Runtime code stays in the two static composition roots.
import type {Phase,TaskKey} from './index.ts'
export type Port={capability:string,schema:string,purpose:string,role:string,
  cardinality:'one'|'many',effect:'read'|'write'|'control',runtime:'host'|'worker'}
export type Step={id:string,phase:Phase,parents:string[],skill:string,knowledge:string[]}
export type Card={key:string,topic:string,procedure:string,limit:string,sources:string[]}
export type Manifest={
  id:string,version:string,contract:1,sdk:string,source:string,types:string[],facets:string[],
  outputs:string[],steps:Step[],cards:Card[],rule:string,view:string,
  provides:Port[],requires:Port[],conflicts:string[]
}
export type Resolution={
  type:string,domains:string[],locks:{id:string,version:string,digest:string}[],
  nodes:Step[],bindings:{port:Port,provider:string}[],missing:string[],catalog:string,
  sdk:string,elements:string[],knowledge:Card[],inputs:string,planDigest:string
}
export type Attempt={key:TaskKey,graphRevision:number,attempt:number,provider:string,
  build:string,device:string,inputs:string,checkpoint:string|null}
export type ArtifactPin={project:string,version:string,id:string,kind:string,sha:string,
  schema:string,role:string,purpose:string,reviewDigest:string}
export function unique(values:string[]){
  if(values.some(x=>typeof x!=='string'||!x)||new Set(values).size!==values.length)throw Error('DUPLICATE_OR_EMPTY')
  return [...values].sort()
}
export function canonical(v:unknown):string{
  if(v===null||typeof v==='boolean'||typeof v==='string'||typeof v==='number'&&Number.isFinite(v))return JSON.stringify(v)
  if(Array.isArray(v)&&Object.keys(v).length===v.length)return '['+v.map(canonical).join(',')+']'
  if(v&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype)
    return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical((v as Record<string,unknown>)[k])).join(',')+'}'
  throw Error('NOT_JSON')
}
// Manifest ingestion must reject duplicate keys before JSON.parse collapses them.
export function parseManifestJSON(text:string):unknown{
  const stack:Set<string>[]=[]
  for(const [token] of text.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}]/g)){
    if(token==='{') stack.push(new Set())
    else if(token==='}') stack.pop()
    else if(token.endsWith(':')){
      const name=JSON.parse(token.slice(0,-1))
      if(stack.at(-1)?.has(name))throw Error('DUPLICATE_KEY')
      stack.at(-1)?.add(name)
    }
  }
  const parsed:unknown=JSON.parse(text)
  canonical(parsed)
  return parsed
}
