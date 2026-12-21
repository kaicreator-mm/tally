import type {Id,Result} from '../values.ts'
import {exact,id,object,parse as rootParse,requireValue} from '../values.ts'

// Teams codecs refuse with a field path. Anything that is not a refusal is reported at the root.
export class Refused extends Error {}
export function refuse(check:unknown,path:string):asserts check{
  if(!check)throw new Refused(path)
}
// A root helper keeps its own, more precise field path instead of collapsing to the root.
const rootPath=(e:unknown):string=>{const r=rootParse(()=>{throw e});return r.ok?'$':r.error.path}
export function parse<T>(fn:()=>T):Result<T>{
  try{return {ok:true,value:fn()}}
  catch(e){return {ok:false,error:{code:'INVALID_INPUT',path:e instanceof Refused?e.message:rootPath(e),retryable:false}}}
}
// Reuse a root parser inside a Teams value, keeping its own more precise path.
export function unwrap<T>(result:Result<T>,path:string):T{
  if(!result.ok)throw new Refused(result.error.path==='$'?path:result.error.path)
  return result.value
}

// A client states no verdict and no authority fact, at any depth.
const VERDICTS=['verifier','proof','authorized','passed']
export function refuseVerdicts(value:unknown,path:string,seen={count:0}):void{
  refuse(++seen.count<=10000,path)
  if(Array.isArray(value)){for(const item of value)refuseVerdicts(item,path,seen)}
  else if(value!==null&&typeof value==='object')
    for(const [key,nested] of Object.entries(value)){
      refuse(!VERDICTS.includes(key),path+'.'+key)
      refuseVerdicts(nested,path+'.'+key,seen)
    }
}

// Material that reaches a model or a log never carries a credential.
const SECRET=/(?:bearer\s|gh[pousr]_[A-Za-z0-9]{10,}|github_pat_|\bsk-[A-Za-z0-9]{12,}|token=|password=|-----BEGIN [A-Z ]*PRIVATE KEY)/i
export function refuseSecrets(value:unknown,path:string):void{
  if(typeof value==='string')refuse(!SECRET.test(value),path)
  else if(Array.isArray(value))for(const item of value)refuseSecrets(item,path)
  else if(value!==null&&typeof value==='object')for(const [key,nested] of Object.entries(value))refuseSecrets(nested,path+'.'+key)
}

export const HASH64=/^[a-f0-9]{64}$/
export const OBJECT_ID=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
// An opaque handle: no separators that could turn it into a path, URL or query.
export const HANDLE=/^[A-Za-z0-9][A-Za-z0-9._-]*$/
export function handle(x:unknown,path:string):Id{
  const value=id(x,path)
  refuse(HANDLE.test(value)&&value.length<=128,path)
  return value
}
export function objectId(x:unknown,path:string):string{
  const value=id(x,path)
  refuse(OBJECT_ID.test(value),path)
  return value
}
// A repository-relative path with a directory part. A bare name, a parent step, a drive or a URL is not a path here.
export function repoPath(x:unknown,path:string):string{
  refuse(typeof x==='string'&&x.length<=512&&!x.includes('\\')&&!x.includes('://')&&!/^[A-Za-z]:/.test(x)&&!x.startsWith('/'),path)
  const parts=(x as string).split('/')
  refuse(parts.length>1&&parts.every(part=>part!==''&&part!=='.'&&part!=='..'),path)
  return x as string
}
export function text(x:unknown,max:number,path:string):Id{
  const value=id(x,path)
  refuse(value.trim().length>0&&value.length<=max,path)
  return value
}
// Root value helpers, re-exported so the Teams codecs import from one place.
export {exact,id,object} from '../values.ts'
