import {createHash,randomUUID} from 'node:crypto'
import type {Store} from '../storage/index.ts'
import {Refusal} from '../ports/index.ts'
import {llmModel,llmUrlShape} from '../direct-llm/index.ts'
import type {LlmProfile,SecretInput} from '../direct-llm/index.ts'
import {parseTarget} from '../../../../packages/tally-contracts/src/teams/index.ts'
import {digest} from '../../../../packages/tally-engineering-business/src/tasks/index.ts'

type Fence=Readonly<{id:string,generation:number}>
type Project=Readonly<{actor:string,projectId:string}>
type Scope=Project&Readonly<{versionId:string,phase:string}>
type Reply<S,T>={scope:S,value:T}
type Port<S,T,A extends unknown[]=[]>=(scope:S,...args:A)=>Reply<S,T>|Promise<Reply<S,T>>
type Profile={projectId:string,kind:'Agent'|'GitHub'|'CI'|'SDK',alias:string,address:string,port:number,
 credential:'host'|'none'|'device',policy:'OFF'|'INHERIT'|'PIN',revision:number}
type AnyProfile=Profile|LlmProfile
type Pin={path:string,hash:string}
type Document=Pin&{approved:boolean,review:string|null,content:string,sources:string[],tasks:string[],counterexamples:string[]}
type Design={scope:string,revision:string,selected:string[],list:Document[],frozen:boolean}
type Decision={action:'review'|'publish'|'bind'|'supplement'|'comment'|'confirm'|'freeze',revision:string,pins:Pin[],reason?:string}
type Evidence={caseId:string,task:string,expected:string,actual:string,state:string,report:string,candidate:string,qa:string}
type Snapshot={candidate:string|null,tree:string,artifact:string,report:string,target:string,baseline:string}
type Report={runtime:{live:string,checks:{id:string,healthy:boolean}[]},
 history:{source:string,decision:string,actor:string,time:string}[],
 release:Snapshot&{eligible:boolean,independent:boolean,staged:boolean,conflict:boolean,unknown:boolean,
 permit:null|Snapshot&{expires:number},effects:string[]}}
export type Services={
 profiles?:{read:Port<Project,AnyProfile[]>,probe:Port<Project,boolean,[Readonly<AnyProfile>,SecretInput?]>,
  save:Port<Project,boolean,[Readonly<AnyProfile>,Fence,SecretInput?]>},
 bindRepository?:Port<Project,boolean,[string,Fence]>,
 specifications?:Port<Scope,Design>,decideSpec?:Port<Scope,boolean,[Decision,Fence]>,
 evidence?:Port<Scope,Evidence[]>,decideEvidence?:Port<Scope,boolean,[{row:Evidence,action:'return'|'requestAcceptance',reason:string},Fence]>,runtime?:Port<Scope,Report>,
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
// A client proposes the exact fields of one kind. The LLM kind is the host's own direct provider:
// name, full URL and model id, plus — on read rows only — the derived key availability. A key
// value, a policy selector, a host/port pair or a credential kind are not LLM fields.
function profile(projectId:string,x:AnyProfile){
 if(x.kind==='LLM'){
  const y=x as LlmProfile&{hasKey?:unknown,keySource?:unknown}
  const base=['projectId','kind','alias','url','model','revision'] as const
  requireValue(y&&typeof y==='object'&&!Array.isArray(y)&&
   Object.keys(y).every(k=>(base as readonly string[]).includes(k)||k==='hasKey'||k==='keySource')&&
   base.every(k=>Object.hasOwn(y,k)))
  requireValue(y.projectId===projectId&&text(y.alias)&&/^[\p{L}\p{N}._ -]{1,64}$/u.test(y.alias)&&y.alias.trim()&&
   text(y.url)&&llmUrlShape(y.url)&&text(y.model)&&llmModel(y.model)&&
   Number.isSafeInteger(y.revision)&&y.revision>=0&&
   (y.hasKey===undefined||typeof y.hasKey==='boolean')&&
   (y.keySource===undefined||y.keySource===null||y.keySource==='user'||y.keySource==='environment')&&
   (y.hasKey===undefined)===(y.keySource===undefined))
  return Object.freeze({...y}) as Readonly<LlmProfile>
 }
 only(x,'projectId kind alias address port credential policy revision')
 requireValue(x.projectId===projectId&&['Agent','GitHub','CI','SDK'].includes(x.kind)&&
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
 const {action,revision,pins,reason}=input
 const note=action==='supplement'||action==='comment'||action==='confirm'||action==='freeze'
 only(input,'projectId versionId phase action revision pins'+(note?' reason':''))
 if(note)requireValue(text(reason)&&reason.trim()&&reason.length<=4096)
 requireValue((note||action==='review'||action==='bind'||action==='publish')&&Array.isArray(pins)&&pins.length>0)
 if(revision!==d.revision)throw conflict()
 const used=new Set<string>()
 const checked=pins.map(pin=>{
  only(pin,'path hash')
  const f=d.list.find(x=>x.path===pin.path)
  if(!f||pin.hash!==f.hash||used.has(f.path))throw conflict()
  used.add(f.path)
  if(action==='freeze'&&(d.frozen||!f.approved||f.review!==f.hash||!d.selected.includes(f.path)))throw conflict()
  if(action==='publish'&&(!d.frozen||!f.approved||f.review!==f.hash||!f.sources.length||!f.tasks.length||
    [...f.sources,...f.tasks].some(x=>!x.trim())||!d.selected.includes(f.path)))throw conflict()
  return {path:f.path,hash:f.hash}
 })
 if(checked.length!==(action==='publish'||action==='freeze'?d.selected.length:1))throw conflict()
 return {action,revision:d.revision,pins:checked,...(note?{reason:String(reason)}:{})}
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

export function serviceRoutes(ports:Services,store:Store,generation=0){
 // Reserve effects inside the same fenced transaction as other publication intents.
 // Keep an uncertain outcome pending. A later click cannot implicitly replay the effect.
 async function effect<T>(scope:Project,action:string,input:unknown,invoke:(f:Fence)=>Promise<T>){
  const token=Object.freeze({id:'service/'+randomUUID(),generation})
  const key='service/'+digest(scope),seal=digest(input)
  const opened=store.transact(store.snapshot().revision,tx=>{
   if(tx.get('SELECT id FROM publication_ops WHERE scope=? AND receipt IS NULL',[key]))return false
   tx.run('INSERT INTO publication_ops VALUES(?,?,?,?,?,NULL)',[token.id,key,action,'service',seal])
   return true
  })
  if(opened.kind!=='applied'||!opened.value)throw conflict()
  const value=await invoke(token)
  const end=store.transact(store.snapshot().revision,tx=>tx.run(
   'UPDATE publication_ops SET receipt=? WHERE id=? AND request=? AND receipt IS NULL',
   [JSON.stringify({generation,confirmed:value!==false}),token.id,seal]))
  if(end.kind!=='applied'||end.value.changes!==1)throw conflict()
  return value
 }
 // One active proof per subject/project/kind. Restart, failed save and replay all require a fresh probe.
 const checks=new Map<string,{id:string,pin:string,expires:number}>()
 async function settings(actor:string,projectId:string,input:Record<string,unknown>,op:'read'|'check'|'save'|'bind',recheck:()=>Promise<string>){
  const scope=Object.freeze({actor,projectId})
  if(op==='bind'){
   only(input,'projectId action repository')
   requireValue(text(input.repository)&&/^[a-z0-9_-][a-z0-9_.-]*\/[a-z0-9_-][a-z0-9_.-]*$/i.test(input.repository))
   if(!ports.bindRepository)throw unavailable()
   await recheck()
   const bind=ports.bindRepository,repo=input.repository
   if(await effect(scope,'bind',repo,f=>read(scope,bind,repo,f))!==true)throw conflict()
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
  const {checkId,...rest}=input
  requireValue((op==='save')===Object.hasOwn(input,'checkId'))
  // The write-only key exists only as probe/save input. It is lifted out before the profile is
  // judged, never becomes a profile field, and is answered by no read, response, log or record.
  const llm=text(rest.kind)&&rest.kind==='LLM'
  let body:Record<string,unknown>
  const secret:SecretInput={}
  if(llm){
   const {key,removeKey,...fields}=rest
   body=fields
   if(key!==undefined){requireValue(text(key)&&(key===''||/^[\x21-\x7e]{8,256}$/.test(key)))
    if(key!=='')secret.key=key}
   if(removeKey!==undefined){requireValue(removeKey===true);secret.removeKey=true}
   requireValue(!secret.key||!secret.removeKey)
  }else body=rest
  const x=profile(projectId,body as AnyProfile),key=digest([scope,x.kind])
  const current=async()=>(await list()).find(row=>row.kind===x.kind)
  const stored=await current()
  // The LLM kind starts from an implicit unconfigured row at revision 0, so a first save has a
  // basis; every other kind still requires a row the provider actually returned.
  const old=stored??(llm?
   {projectId,kind:'LLM' as const,alias:'',url:'',model:'',revision:0,hasKey:false,keySource:null} as LlmProfile:null)
  if(!old||old.revision!==x.revision)throw conflict()
  const pin=digest([await recheck(),old,x,...(llm?[digest([secret.key??null,secret.removeKey===true])]:[])])
  if(op==='check'){
   requireValue(x.kind==='LLM'||x.policy!=='OFF')
   checks.delete(key)
   if(store.transact(store.snapshot().revision,()=>true).kind!=='applied')throw conflict()
   const passed=await read(scope,port.probe,x,...(llm?[secret]:[]))===true
   const proof={id:randomUUID(),expires:Date.now()+60000,pin}
   if(passed){
    for(const [k,p] of checks)if(p.expires<=Date.now())checks.delete(k)
    if(checks.size>=4096)throw unavailable()
    checks.set(key,proof)
   }
   return {...x,passed,expires:proof.expires,checkId:passed?proof.id:''}
  }
  const check=checks.get(key)
  if(x.kind==='LLM'||x.policy!=='OFF'){
   if(!check||check.id!==checkId||check.expires<=Date.now()||check.pin!==pin)throw conflict()
  }else if(checkId!==null)throw conflict()
  checks.delete(key)
  // The provider records which check the save was bound to; the receipt carries no key material.
  if(llm&&check)secret.check={id:check.id,expires:check.expires}
  const result=await effect(scope,'profile',x,async f=>{
   if(await read(scope,port.save,x,f,...(llm?[secret]:[]))!==true)return false
   const saved=await current()
   if(!saved)throw conflict()
   if(x.kind==='LLM'){
    const y=saved as LlmProfile
    // Availability is the provider's live answer; the proposed fields and the revision must match.
    requireValue(y.alias===x.alias&&y.url===x.url&&y.model===x.model&&y.revision===x.revision+1&&
     typeof y.hasKey==='boolean'&&(y.hasKey?(y.keySource==='user'||y.keySource==='environment'):y.keySource===null))
   }else if(digest(saved)!==digest({...x,revision:x.revision+1}))throw conflict()
   return saved
  })
  if(!result)throw conflict()
  return result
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
   const decide=ports.decideSpec
   if(await effect(scope,'spec/'+command.action,command,f=>read(scope,decide,command,f))!==true)throw conflict()
   return {accepted:true}
  }
  if((path==='evidence'||path==='qa-action')&&ports.evidence){
   requireValue(phase==='testing')
   const rows=await read(scope,ports.evidence)
   requireValue(Array.isArray(rows))
   for(const row of rows)labels(row,'caseId task expected actual state report candidate qa')
   if(path==='qa-action'){
    const decide=ports.decideEvidence
    if(!decide)throw unavailable()
    only(input,'projectId versionId phase row action reason')
    const {action,reason}=input
    requireValue((action==='return'||action==='requestAcceptance')&&text(reason)&&reason.trim()&&reason.length<=4096)
    const matches=rows.filter(r=>digest(r)===digest(input.row))
    const row=matches[0]
    if(matches.length!==1||!row||!row.candidate||!row.report)throw conflict()
    const command={row,action,reason} as const
    await recheck()
    if(await effect(scope,'qa/'+action,command,f=>read(scope,decide,command,f))!==true)throw conflict()
    return {requested:true}
   }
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
 return {settings,stage,effect}
}
