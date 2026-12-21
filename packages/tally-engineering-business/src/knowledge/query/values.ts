// Small refusal helpers for the bounded retrieval. Results use the A02 contract's Result<T,Problem>.
import type {Result} from '../../../../tally-contracts/src/index.ts'
export type {Result} from '../../../../tally-contracts/src/index.ts'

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
export function text(x:unknown,path:string):string{
  refuse(typeof x==='string'&&x.trim()!==''&&x.length<=128,path)
  return x as string
}
export function list(x:unknown,path:string,max:number):string[]{
  refuse(Array.isArray(x)&&x.length<=max&&x.length>0,path)
  return x.map((item,i)=>text(item,`${path}[${i}]`))
}
export function count(x:unknown,path:string):number{
  refuse(Number.isSafeInteger(x)&&(x as number)>=1,path)
  return x as number
}
// A request states no verdict and no authority fact, at any depth.
const VERDICTS=['verifier','proof','authorized','passed']
export function refuseVerdicts(value:unknown,path:string):void{
  if(Array.isArray(value))for(const item of value)refuseVerdicts(item,path)
  else if(value!==null&&typeof value==='object')
    for(const [key,nested] of Object.entries(value)){
      refuse(!VERDICTS.includes(key),path+'.'+key)
      refuseVerdicts(nested,path+'.'+key)
    }
}
