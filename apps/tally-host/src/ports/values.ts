// Strict reads of the few inbound values the contract's public root does not cover: a login, a
// binding payload, an identifier in a path. They keep the contract's rules and report the place that
// is wrong in the contract's shape.
import type {Id,Result} from '../../../../packages/tally-contracts/src/index.ts'

export class Invalid extends Error {}
export function need(check:unknown,path:string):asserts check{if(!check)throw new Invalid(path)}
export function read<T>(fn:()=>T):Result<T>{
  try{return {ok:true,value:fn()}}
  catch(error){return {ok:false,error:{code:'INVALID_INPUT',path:error instanceof Invalid?error.message:'$',retryable:false}}}
}
// An object with exactly the named fields and no other.
export function shape(x:unknown,fields:readonly string[],path='$'):Record<string,unknown>{
  need(x!==null&&typeof x==='object'&&Array.isArray(x)===false,path)
  const record=x as Record<string,unknown>
  need(Object.keys(record).length===fields.length&&fields.every(field=>Object.hasOwn(record,field)),path)
  return record
}
// An opaque identifier as the contract judges one: not blank, no control character. Null otherwise.
export const asId=(x:unknown):Id|null=>typeof x==='string'&&x.trim()!==''&&!/[\x00-\x1f\x7f]/.test(x)?x as Id:null
export function opaqueId(x:unknown,path:string):Id{
  const id=asId(x)
  if(id===null)throw new Invalid(path)
  return id
}
export const fieldOf=(payload:Record<string,unknown>,name:string):Id=>opaqueId(payload[name],name)
// One comparison rule for project names at the domain and storage boundaries.
export const normalizeProjectName=(name:string):string=>name.normalize('NFKC').trim()
export const projectNameKey=(name:string):string=>normalizeProjectName(name).toLowerCase()
