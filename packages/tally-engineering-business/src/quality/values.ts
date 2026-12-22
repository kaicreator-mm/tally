// Small refusal helpers for the quality module. Results use the A02 contract's Result<T,Problem>.
import {createHash} from 'node:crypto'
import type {Result} from '../../../tally-contracts/src/index.ts'
import {canonicalJson,parseRef} from '../../../tally-contracts/src/teams/index.ts'
import type {Ref} from '../../../tally-contracts/src/teams/index.ts'
export type {Result} from '../../../tally-contracts/src/index.ts'

export class Refused extends Error {}
export function refuse(check:unknown,path:string):asserts check{
  if(!check)throw new Refused(path)
}
// An invalid argument is an A02 Problem. Anything else is a defect and propagates.
export function attempt<T>(fn:()=>T):Result<T>{
  try{return {ok:true,value:fn()}}
  catch(e){
    if(!(e instanceof Refused))throw e
    return {ok:false,error:{code:'INVALID_INPUT',path:e.message,retryable:false}}
  }
}

export function record(x:unknown,path:string):Record<string,unknown>{
  refuse(x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype,path)
  return x as Record<string,unknown>
}
// Exactly these fields, each of them present.
export function exact(x:unknown,fields:string,path:string):Record<string,unknown>{
  const o=record(x,path),wanted=fields.split(' ')
  refuse(Object.keys(o).length===wanted.length&&wanted.every(name=>Object.hasOwn(o,name)),path)
  return o
}
// Only these fields. Which of them are required is for the caller to say.
export function only(x:unknown,fields:readonly string[],path:string):Record<string,unknown>{
  const o=record(x,path)
  refuse(Object.keys(o).every(name=>fields.includes(name)),path)
  return o
}
const CONTROL=/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/
export function text(x:unknown,max:number,path:string):string{
  refuse(typeof x==='string'&&x.trim()!==''&&x.length<=max&&!CONTROL.test(x),path)
  return x as string
}
export function handle(x:unknown,path:string):string{
  refuse(typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(x),path)
  return x as string
}
// A reading is named by its behaviour and its own name, so it may carry a slash.
export function name(x:unknown,path:string):string{
  refuse(typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._/-]{0,159}$/.test(x)&&!x.includes('..'),path)
  return x as string
}
export function natural(x:unknown,path:string):number{
  refuse(Number.isSafeInteger(x)&&(x as number)>=0,path)
  return x as number
}
export function choice<const T extends readonly string[]>(x:unknown,values:T,path:string):T[number]{
  refuse(typeof x==='string'&&values.includes(x),path)
  return x as T[number]
}
export function list(x:unknown,max:number,path:string):unknown[]{
  refuse(Array.isArray(x)&&x.length<=max,path)
  return x as unknown[]
}
export function unique(values:readonly string[],path:string):void{
  refuse(new Set(values).size===values.length,path)
}
export function refOf(x:unknown,path:string):Ref{
  const parsed=parseRef(x)
  if(!parsed.ok)throw new Refused(parsed.error.path==='$'?path:parsed.error.path)
  return parsed.value
}
// What something says, as a digest. A decision is compared with the digests it was made on.
export function digest(value:unknown):string{
  return createHash('sha256').update(canonicalJson(value)).digest('hex')
}
// A request states no verdict and no authority fact, at any depth.
const VERDICTS=['verifier','proof','authorized','passed']
export function refuseVerdicts(value:unknown,path:string,seen={count:0,limit:10000}):void{
  refuse(++seen.count<=seen.limit,path)
  if(Array.isArray(value))for(const item of value)refuseVerdicts(item,path,seen)
  else if(value!==null&&typeof value==='object')
    for(const [key,nested] of Object.entries(value)){
      refuse(!VERDICTS.includes(key),path+'.'+key)
      refuseVerdicts(nested,path+'.'+key,seen)
    }
}
export const HEX40=/^[a-f0-9]{40}$/
export const HEX64=/^[a-f0-9]{64}$/
