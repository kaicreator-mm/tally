import {config} from '../../../elements/r106/core/config.mjs'
import {memoryStorage} from '../../../elements/r106/core/kv.mjs'
import type {Lang} from '../../../i18n/v220/W02/index.ts'

export type Preferences={language:Lang,background:string,concurrency:number}
const defaults:Preferences={language:'zh-CN',background:'system',concurrency:3}
const fields={
 language:{type:'string',enum:['zh-CN','en']},
 background:{type:'string',enum:['system','light','dark']},
 concurrency:{type:'integer',min:1,max:6}
}
// Only a draft for one mounted account. Host preferences remain authoritative.
export function preferenceDraft(actor:string,initial:Preferences){
 const storage=memoryStorage(new Map(),{host:'tally-web',tenant:'local',actor,kind:'preferences',target:'account'},
  (scope,key)=>scope.actor===actor&&Object.hasOwn(fields,key))
 const draft=config(storage,fields,defaults,initial)
 function read():Preferences{
  return {language:draft.get('language').value,background:draft.get('background').value,concurrency:draft.get('concurrency').value}
 }
 return {
  read,
  edit<K extends keyof Preferences>(key:K,value:Preferences[K]){draft.set(key,value);return read()},
  discard(){for(const key of Object.keys(fields) as (keyof Preferences)[])draft.reset(key);return read()}
 }
}
