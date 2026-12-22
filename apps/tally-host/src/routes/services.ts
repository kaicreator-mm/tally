import {createHash,randomUUID} from 'node:crypto'
import {Refusal} from '../ports/index.ts'
import {parseTarget} from '../../../../packages/tally-contracts/src/teams/index.ts'
import {digest} from '../../../../packages/tally-engineering-business/src/tasks/index.ts'

type Project=Readonly<{actor:string,projectId:string}>
type Scope=Project&Readonly<{versionId:string,phase:string}>
type Reply<S,T>={scope:S,value:T}
type Port<S,T,A extends unknown[]=[]>=(scope:S,...args:A)=>Reply<S,T>|Promise<Reply<S,T>>
type Profile={projectId:string,kind:'LLM'|'Agent'|'GitHub'|'CI'|'SDK',alias:string,address:string,port:number,
 credential:'host'|'none'|'device',policy:'OFF'|'INHERIT'|'PIN',revision:number}
type Pin={path:string,hash:string}
type Document=Pin&{approved:boolean,review:string|null,content:string,sources:string[],tasks:string[],counterexamples:string[]}
type Design={scope:string,revision:string,selected:string[],list:Document[],frozen:boolean}
type Decision={action:'review'|'publish'|'bind',revision:string,pins:Pin[]}
type Evidence={caseId:string,task:string,expected:string,actual:string,state:string,report:string,candidate:string,qa:string}
type Snapshot={candidate:string|null,tree:string,artifact:string,report:string,target:string,baseline:string}
type Report={runtime:{live:string,checks:{id:string,healthy:boolean}[]},
 history:{source:string,decision:string,actor:string,time:string}[],
 release:Snapshot&{eligible:boolean,independent:boolean,staged:boolean,conflict:boolean,unknown:boolean,
 permit:null|Snapshot&{expires:number},effects:string[]}}
export type Services={
 profiles?:{read:Port<Project,Profile[]>,probe:Port<Project,boolean,[Readonly<Profile>]>,
  save:Port<Project,boolean,[Readonly<Profile>]>},
 bindRepository?:Port<Project,boolean,[string]>,
 specifications?:Port<Scope,Design>,decideSpec?:Port<Scope,boolean,[Decision]>,
 evidence?:Port<Scope,Evidence[]>,runtime?:Port<Scope,Report>,
 inspect?:Port<Scope,{effects:string[],digest:string},['recover'|'rollback']>
}
const conflict=()=>new Refusal(409,'CONFLICT')
const invalid=()=>new Refusal(422,'INVALID_INPUT')
const unavailable=()=>new Refusal(503,'SOURCE_UNAVAILABLE')
function requireValue(ok:unknown):asserts ok{if(!ok)throw invalid()}
const text=(v:unknown):v is string=>typeof v==='string'
const strings=(v:unknown):v is string[]=>Array.isArray(v)&&v.every(text)
function only(v:unknown,names:string){
 const keys=names.split(' ')
 requireValue(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k)))
}
function labels(v:object,names:string){
 only(v,names)
 requireValue(Object.values(v).every(text))
}
// Never forward a provider response, error, secret or request object verbatim.
async function read<S,T,A extends unknown[]>(scope:S,port:Port<S,T,A>,...args:A):Promise<T>{
 let result:Reply<S,T>
 try{result=structuredClone(await port(scope,...args))}catch{throw unavailable()}
 if(!result?.scope||digest(result.scope)!==digest(scope))throw conflict()
 return result.value
}
function profile(projectId:string,x:Profile){
 only(x,'projectId kind alias address port credential policy revision')
 requireValue(x.projectId===projectId&&['LLM','Agent','GitHub','CI','SDK'].includes(x.kind)&&
  ['host','none','device'].includes(x.credential)&&['OFF','INHERIT','PIN'].includes(x.policy)&&
  Number.isSafeInteger(x.revision)&&x.revision>=0&&Number.isSafeInteger(x.port)&&x.port>=1&&x.port<=65535&&
  text(x.address)&&/^[a-z0-9][a-z0-9.-]{0,252}$/i.test(x.address)&&
  text(x.alias)&&/^[\p{L}\p{N}._ -]{1,64}$/u.test(x.alias)&&x.alias.trim())
 return Object.freeze(x)
}
function design(d:Design){
 only(d,'scope revision selected list frozen')
 requireValue(text(d.scope)&&text(d.revision)&&d.revision.trim()&&strings(d.selected)&&Array.isArray(d.list)&&typeof d.frozen==='boolean')
 const seen=new Set<string>()
 for(const f of d.list){
  only(f,'path hash approved review content sources tasks counterexamples')
  requireValue(text(f.path)&&!seen.has(f.path)&&!f.path.includes('\\')&&!f.path.split('/').some(p=>!p||p==='.'||p==='..')&&
   text(f.content)&&createHash('sha256').update(f.content).digest('hex')===f.hash&&typeof f.approved==='boolean'&&
   (f.review===null||text(f.review))&&strings(f.sources)&&strings(f.tasks)&&strings(f.counterexamples))
  seen.add(f.path)
 }
 requireValue(new Set(d.selected).size===d.selected.length&&d.selected.every(x=>seen.has(x)))
 return d
}
function decision(input:Record<string,unknown>,d:Design):Decision{
 only(input,'projectId versionId phase action revision pins')
 const {action,revision,pins}=input
 requireValue((action==='review'||action==='bind'||action==='publish')&&Array.isArray(pins)&&pins.length>0)
 if(revision!==d.revision)throw conflict()
 const used=new Set<string>()
 const checked=pins.map(pin=>{
  only(pin,'path hash')
  const f=d.list.find(x=>x.path===pin.path)
  if(!f||pin.hash!==f.hash||used.has(f.path))throw conflict()
  used.add(f.path)
  if(action==='publish'&&(!d.frozen||!f.approved||f.review!==f.hash||!f.sources.length||!f.tasks.length||
    [...f.sources,...f.tasks].some(x=>!x.trim())||!d.selected.includes(f.path)))throw conflict()
  return {path:f.path,hash:f.hash}
 })
 if(checked.length!==(action==='publish'?d.selected.length:1))throw conflict()
 return {action,revision:d.revision,pins:checked}
}
function report(x:Report){
 only(x,'runtime history release')
 only(x.runtime,'live checks')
 requireValue(text(x.runtime.live)&&Array.isArray(x.runtime.checks)&&Array.isArray(x.history))
 for(const c of x.runtime.checks){only(c,'id healthy');requireValue(text(c.id)&&typeof c.healthy==='boolean')}
 for(const h of x.history)labels(h,'source decision actor time')
 const r=x.release,base='candidate tree artifact report target baseline'
 only(r,base+' eligible independent staged conflict unknown permit effects')
 requireValue(strings(r.effects)&&[r.eligible,r.independent,r.staged,r.conflict,r.unknown].every(v=>typeof v==='boolean'))
 if(r.permit!==null){only(r.permit,base+' expires');requireValue(Number.isSafeInteger(r.permit.expires))}
 for(const b of [r,r.permit])if(b)requireValue((b.candidate===null||text(b.candidate))&&
  [b.tree,b.artifact,b.report,b.target,b.baseline].every(text))
 return x
}

export function serviceRoutes(ports:Services){
 // One active proof per subject/project/kind. Restart, failed save and replay all require a fresh probe.
 const checks=new Map<string,{id:string,pin:string,expires:number}>()
 async function settings(actor:string,projectId:string,input:Record<string,unknown>,op:'read'|'check'|'save'|'bind',recheck:()=>Promise<string>){
  const scope=Object.freeze({actor,projectId})
  if(op==='bind'){
   only(input,'projectId action repository')
   requireValue(text(input.repository)&&/^[a-z0-9_-][a-z0-9_.-]*\/[a-z0-9_-][a-z0-9_.-]*$/i.test(input.repository))
   if(!ports.bindRepository)throw unavailable()
   await recheck()
   if(await read(scope,ports.bindRepository,input.repository)!==true)throw conflict()
   return {bound:true}
  }
  const port=ports.profiles
  if(!port)throw unavailable()
  const list=async()=>{
   const rows=await read(scope,port.read)
   requireValue(Array.isArray(rows)&&rows.length<=5&&new Set(rows.map(x=>x.kind)).size===rows.length)
   return rows.map(x=>profile(projectId,x))
  }
  if(op==='read')return list()
  const {checkId,...body}=input
  requireValue((op==='save')===Object.hasOwn(input,'checkId'))
  const x=profile(projectId,body as Profile),key=digest([scope,x.kind])
  const current=async()=>(await list()).find(row=>row.kind===x.kind)
  const old=await current()
  if(!old||old.revision!==x.revision)throw conflict()
  const pin=digest([await recheck(),old,x])
  if(op==='check'){
   requireValue(x.policy!=='OFF')
   checks.delete(key)
   const passed=await read(scope,port.probe,x)===true
   const proof={id:randomUUID(),expires:Date.now()+60000,pin}
   if(passed){
    for(const [k,p] of checks)if(p.expires<=Date.now())checks.delete(k)
    if(checks.size>=4096)throw unavailable()
    checks.set(key,proof)
   }
   return {...x,passed,expires:proof.expires,checkId:passed?proof.id:''}
  }
  const check=checks.get(key)
  if(x.policy==='OFF'?checkId!==null:!check||check.id!==checkId||check.expires<=Date.now()||check.pin!==pin)throw conflict()
  checks.delete(key)
  if(await read(scope,port.save,x)!==true)throw conflict()
  const saved=await current()
  if(!saved||digest(saved)!==digest({...x,revision:x.revision+1}))throw conflict()
  return saved
 }
 async function stage(actor:string,projectId:string,input:Record<string,unknown>,path:string,recheck:()=>Promise<string>){
  const {versionId,phase}=input
  requireValue(text(versionId)&&text(phase)&&parseTarget({kind:'DAG',projectId,versionId,phase}).ok)
  const scope=Object.freeze({actor,projectId,versionId,phase})
  if(path==='specifications'||path==='spec-action'){
   if(!ports.specifications)throw unavailable()
   const d=design(await read(scope,ports.specifications))
   if(path==='specifications')return d
   if(!ports.decideSpec)throw unavailable()
   const command=decision(input,d)
   await recheck()
   if(await read(scope,ports.decideSpec,command)!==true)throw conflict()
   return {accepted:true}
  }
  if(path==='evidence'&&ports.evidence){
   requireValue(phase==='testing')
   const rows=await read(scope,ports.evidence)
   requireValue(Array.isArray(rows))
   for(const row of rows)labels(row,'caseId task expected actual state report candidate qa')
   return rows
  }
  requireValue(path==='runtime'&&phase==='operations')
  if(input.inspect!==undefined){
   requireValue(input.inspect==='recover'||input.inspect==='rollback')
   if(!ports.inspect)throw unavailable()
   const result=await read(scope,ports.inspect,input.inspect)
   only(result,'effects digest')
   requireValue(strings(result.effects)&&text(result.digest)&&result.digest.trim())
   return result
  }
  if(!ports.runtime)throw unavailable()
  return report(await read(scope,ports.runtime))
 }
 return {settings,stage}
}
