import {formatLocation} from '../../../shell/route-port.ts'
import {parseTaskKey} from '../../../../../../packages/tally-contracts/src/teams/index.ts'
import type {TaskKey} from '../../../../../../packages/tally-contracts/src/teams/index.ts'

export type Scope={projectId:string,versionId:string}
type Spec={name:string,version:string}
export type Pin=Spec&{source:string,digest:string}
export type Release=Pin&{compatible:boolean,dependencies:Spec[]}
export type Change=Scope&Spec&{expectedRevision:number}
export type Lock=Scope&{revision:number,previous:string|null,digest:string,pins:Pin[],roots:Spec[]}
export type Snapshot=Scope&{complete:true,entries:Release[],lock:Lock|null}
export type Preview=Lock&{affected:TaskKey[]}
export type Ports={
  load(scope:Scope):Promise<Snapshot>
  previewPin(change:Change):Promise<Preview>
  lockComponent(change:Change,digest:string):Promise<Lock>
  readLock(scope:Scope,revision:number):Promise<Lock>
}
const scope=(a:Scope,b:Scope)=>a.projectId===b.projectId&&a.versionId===b.versionId
const valid=(s:string)=>typeof s==='string'&&s.trim().length>0
const hex=(s:string)=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)
const spec=(a:Spec,b:Spec)=>a.name===b.name&&a.version===b.version
export const samePin=(a:Pin,b:Pin)=>spec(a,b)&&a.digest===b.digest&&a.source===b.source
const check=(b:unknown)=>{if(!b)throw Error('STALE')}
const good=(r:Pin)=>valid(r.name)&&valid(r.version)&&valid(r.source)&&hex(r.digest)
const unique=(p:Pin[])=>Array.isArray(p)&&p.length>0&&p.every(good)&&new Set(p.map(x=>x.name)).size===p.length
function samePins(a:Pin[],b:Pin[]){return a.length===b.length&&a.every(x=>b.some(y=>samePin(x,y)))}
export function checkedLock(s:Scope,l:Lock,revision:number){
  check(scope(s,l)&&revision===l.revision&&Number.isSafeInteger(revision)&&revision>0&&hex(l.digest)&&
    (revision===1?l.previous===null:hex(l.previous??''))&&unique(l.pins)&&Array.isArray(l.roots)&&l.roots.length&&
    l.roots.every(x=>l.pins.some(y=>spec(x,y))))
  return l
}
export function catalog(s:Scope,v:Snapshot){
  check(valid(s.projectId)&&valid(s.versionId)&&v.complete===true&&scope(s,v)&&Array.isArray(v.entries))
  for(const e of v.entries)check(good(e)&&typeof e.compatible==='boolean'&&v.entries.filter(x=>spec(e,x)).length===1&&
    Array.isArray(e.dependencies)&&e.dependencies.every(x=>valid(x.name)&&valid(x.version)))
  if(v.lock!==null)checkedLock(s,v.lock,v.lock.revision)
  return v
}
export function preview(v:Snapshot,c:Change,p:Preview){
  catalog(c,v)
  check(c.expectedRevision===(v.lock?.revision??0))
  checkedLock(c,p,c.expectedRevision+1)
  check(p.previous===(v.lock?.digest??null)&&p.roots.some(x=>spec(x,c)))
  const roots=[...(v.lock?.roots??[]).filter(x=>x.name!==c.name),c]
  check(roots.length===p.roots.length&&roots.every(a=>p.roots.some(b=>spec(a,b))))
  const seen=new Set<string>(),stack=new Set<string>()
  function walk(x:Spec){
    const e=v.entries.find(y=>spec(y,x))
    if(!e?.compatible||!p.pins.some(y=>samePin(e,y))||stack.has(e.name))throw Error('STALE')
    if(seen.has(e.name))return
    stack.add(e.name);seen.add(e.name)
    e.dependencies.forEach(walk)
    stack.delete(e.name)
  }
  roots.forEach(walk)
  check(seen.size===p.pins.length&&Array.isArray(p.affected)&&p.affected.every(k=>parseTaskKey(k).ok&&scope(k,c)))
  return p
}
export function confirm(v:Snapshot,c:Change,p:Preview,written:Lock,read:Snapshot){
  preview(v,c,p)
  checkedLock(c,written,p.revision)
  const l=catalog(c,read).lock
  for(const x of [written,l]){
    if(!x||x.digest!==written.digest||x.revision!==p.revision||x.previous!==p.previous||
      !samePins(x.pins,p.pins)||x.roots.length!==p.roots.length||!p.roots.every(a=>x.roots.some(b=>spec(a,b))))throw Error('STALE')
  }
  check(p.pins.every(x=>read.entries.some(y=>y.compatible&&samePin(x,y))))
  return read
}
export function locations(s:Scope,name?:string,version?:string){
  return formatLocation({page:'components',...s})+(name?'&component='+encodeURIComponent(name):'')+
    (version?'&release='+encodeURIComponent(version):'')
}
