export type Problem = {code:'INVALID_INPUT',path:string,retryable:false}
export type Result<T> = {ok:true,value:T}|{ok:false,error:Problem}
export type Id = string & {readonly __brand:'Id'}
export function parse<T>(fn:()=>T):Result<T>{
  try{return {ok:true,value:fn()}}
  catch(e){return {ok:false,error:{code:'INVALID_INPUT',path:e instanceof Invalid?e.message:'$',retryable:false}}}
}
class Invalid extends Error {}
export function requireValue(check:unknown,path:string):asserts check{
  if(!check)throw new Invalid(path)
}
export function object(x:unknown,path:string):Record<string,unknown>{
  requireValue(x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype,path)
  return x as Record<string,unknown>
}
export function exact(x:unknown,fields:string,path='$'){
  const o=object(x,path)
  const wanted=fields?fields.split(' '):[]
  requireValue(Object.keys(o).length===wanted.length && wanted.every(k=>Object.hasOwn(o,k)),path)
  return o
}
export function id(x:unknown,path:string):Id{
  requireValue(typeof x==='string'&&x.trim()!==''&&!/[\x00-\x1f\x7f]/.test(x),path)
  return x as Id
}
export function revision(x:unknown,path:string){
  requireValue(typeof x==='number'&&Number.isSafeInteger(x)&&x>=0,path)
  return x
}
export function choose<const T extends readonly string[]>(x:unknown,values:T,path:string):T[number]{
  requireValue(typeof x==='string'&&values.includes(x),path)
  return x as T[number]
}
export function ids(x:unknown,path:string){
  requireValue(Array.isArray(x),path)
  return x.map(v=>id(v,path))
}
// A UTC instant in the fixed wire form; a normalized but different date is refused.
export function instant(x:unknown,path:string):string{
  requireValue(typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(x)
    &&!Number.isNaN(Date.parse(x))&&new Date(x).toISOString().slice(0,19)===x.slice(0,19),path)
  return x
}
