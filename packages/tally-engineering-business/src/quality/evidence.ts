// What a candidate is held to, and what was observed of it. The host holds both, read from the
// authoritative sources. An ordinary request may add leads and a selection, nothing more.
import type {Ref} from '../../../tally-contracts/src/teams/index.ts'
import {choice,exact,handle,HEX40,HEX64,list,natural,only,record,refOf,refuseVerdicts,text,unique} from './values.ts'
import {refuse} from './values.ts'
import {parseFacts} from './search.ts'
import type {Facts} from './search.ts'

export const STATED=['PASS','FAIL','NOT_RUN'] as const
export type Stated=typeof STATED[number]
export const STANDINGS=['current','stale','unknown'] as const
export type Standing=typeof STANDINGS[number]

export type Contract={id:string,version:string}
export type Candidate={repoId:string,commit:string,tree:string}
// What a receipt is bound to. It counts for a candidate only while the candidate's keys equal its own.
export type Binding={
  subject:string
  repoId:string
  commit:string
  tree:string
  contract:Contract
  obligation:string
  target:string
  environment:string
}
export type Tests={found:number,ok:number,failed:number,skipped:number}
export type Observation={
  // The original record, by its digest. A receipt without it is no report.
  id:string
  record:Ref
  binding:Binding
  run:string
  // The coverage atoms the receipt speaks for. None named: the whole obligation.
  atoms:string[]
  outcome:Stated
  // The raw counts of the run. A pass carries them; nothing found is no pass.
  tests?:Tests
  // Who produced it. The candidate's own builder reports, and does not verify.
  by:string
  selfReported:boolean
  // current: vouches for the candidate as it is. stale: certainly of an older version.
  // unknown: its source cannot be verified.
  standing:Standing
}
export type Source={kind:'ref',ref:Ref}|{kind:'key',key:string,text:string}
export type Obligation={
  id:string
  // The coverage atoms it is made of. None: the obligation is one atom of its own.
  atoms:string[]
  // Where it is stated. A knowledge key is confirmed against the search, and its text must be the record's.
  source?:Source
}
export type Required={
  candidate:Candidate
  // The contract the candidate is held to. Null while there is none.
  contract:Contract|null
  target:string
  environment:string
  // What the contract demands, as the authoritative source states it.
  obligations:Obligation[]
  // Whether this is the whole of what the contract demands.
  complete:boolean
  // The bounded search the list was read through.
  evidence?:Facts
  // The obligations an ordinary request selected. Reported, never applied.
  requested?:string[]
}
export type Observations={
  // What the host holds, read from the original records.
  held:Observation[]
  // Whether every page of them was read.
  complete:boolean
  // What an ordinary request states. Leads: nothing here hides, replaces or lifts anything held.
  claimed?:Observation[]
}

const MAX=200
const objectIdOf=(x:unknown,path:string):string=>{
  refuse(typeof x==='string'&&(HEX40.test(x)||HEX64.test(x)),path)
  return x as string
}
function contract(x:unknown,path:string):Contract{
  const o=exact(x,'id version',path)
  return {id:handle(o.id,`${path}.id`),version:handle(o.version,`${path}.version`)}
}
export function parseCandidate(x:unknown,path:string):Candidate{
  const o=exact(x,'repoId commit tree',path)
  return {repoId:handle(o.repoId,`${path}.repoId`),commit:objectIdOf(o.commit,`${path}.commit`),
    tree:objectIdOf(o.tree,`${path}.tree`)}
}
function binding(x:unknown,path:string):Binding{
  const o=exact(x,'subject repoId commit tree contract obligation target environment',path)
  return {
    subject:handle(o.subject,`${path}.subject`),
    repoId:handle(o.repoId,`${path}.repoId`),
    commit:objectIdOf(o.commit,`${path}.commit`),
    tree:objectIdOf(o.tree,`${path}.tree`),
    contract:contract(o.contract,`${path}.contract`),
    obligation:handle(o.obligation,`${path}.obligation`),
    target:text(o.target,MAX,`${path}.target`),
    environment:text(o.environment,MAX,`${path}.environment`),
  }
}
// The counts of a run. What passed, failed and was not run adds up to what was found.
function tests(x:unknown,path:string):Tests{
  const o=exact(x,'found ok failed skipped',path)
  const found={found:natural(o.found,`${path}.found`),ok:natural(o.ok,`${path}.ok`),
    failed:natural(o.failed,`${path}.failed`),skipped:natural(o.skipped,`${path}.skipped`)}
  refuse(found.ok+found.failed+found.skipped===found.found,path)
  return found
}
function observation(x:unknown,path:string):Observation{
  const o=only(x,['id','record','binding','run','atoms','outcome','tests','by','selfReported','standing'],path)
  for(const field of ['id','record','binding','run','atoms','outcome','by','selfReported','standing'])
    refuse(Object.hasOwn(o,field),path)
  refuse(typeof o.selfReported==='boolean',`${path}.selfReported`)
  const found:Observation={
    id:handle(o.id,`${path}.id`),
    record:refOf(o.record,`${path}.record`),
    binding:binding(o.binding,`${path}.binding`),
    run:handle(o.run,`${path}.run`),
    atoms:list(o.atoms,64,`${path}.atoms`).map((atom,at)=>handle(atom,`${path}.atoms[${at}]`)),
    outcome:choice(o.outcome,STATED,`${path}.outcome`),
    by:handle(o.by,`${path}.by`),
    selfReported:o.selfReported,
    standing:choice(o.standing,STANDINGS,`${path}.standing`),
  }
  unique(found.atoms,`${path}.atoms`)
  if(o.tests!==undefined)found.tests=tests(o.tests,`${path}.tests`)
  return found
}
function source(x:unknown,path:string):Source{
  const kind=choice(record(x,path).kind,['ref','key'],`${path}.kind`)
  if(kind==='ref')return {kind,ref:refOf(exact(x,'kind ref',path).ref,`${path}.ref`)}
  const o=exact(x,'kind key text',path)
  return {kind,key:text(o.key,200,`${path}.key`),text:text(o.text,600,`${path}.text`)}
}
function obligation(x:unknown,path:string):Obligation{
  const o=only(x,['id','atoms','source'],path)
  const found:Obligation={
    id:handle(o.id,`${path}.id`),
    atoms:list(o.atoms,64,`${path}.atoms`).map((atom,at)=>handle(atom,`${path}.atoms[${at}]`)),
  }
  unique(found.atoms,`${path}.atoms`)
  if(o.source!==undefined)found.source=source(o.source,`${path}.source`)
  return found
}
export function parseRequired(x:unknown):Required{
  refuseVerdicts(x,'required')
  const o=only(x,['candidate','contract','target','environment','obligations','complete','evidence','requested'],'required')
  for(const field of ['candidate','target','environment','obligations','complete'])refuse(Object.hasOwn(o,field),'required')
  refuse(typeof o.complete==='boolean','required.complete')
  const obligations=list(o.obligations,256,'required.obligations')
    .map((item,at)=>obligation(item,`required.obligations[${at}]`))
  unique(obligations.map(item=>item.id),'required.obligations')
  const found:Required={
    candidate:parseCandidate(o.candidate,'required.candidate'),
    contract:o.contract===null?null:contract(o.contract,'required.contract'),
    target:text(o.target,MAX,'required.target'),
    environment:text(o.environment,MAX,'required.environment'),
    obligations,
    complete:o.complete as boolean,
  }
  if(o.evidence!==undefined)found.evidence=parseFacts(o.evidence,'required.evidence')
  if(o.requested!==undefined){
    found.requested=list(o.requested,256,'required.requested').map((id,at)=>handle(id,`required.requested[${at}]`))
    unique(found.requested,'required.requested')
    found.requested.forEach((id,at)=>refuse(obligations.some(item=>item.id===id),`required.requested[${at}]`))
  }
  return found
}
export function parseObservations(x:unknown):Observations{
  refuseVerdicts(x,'observations')
  const o=only(x,['held','complete','claimed'],'observations')
  refuse(Array.isArray(o.held),'observations.held')
  refuse(typeof o.complete==='boolean','observations.complete')
  const held=list(o.held,2000,'observations.held').map((item,at)=>observation(item,`observations.held[${at}]`))
  unique(held.map(item=>item.id),'observations.held')
  const found:Observations={held,complete:o.complete as boolean}
  if(o.claimed!==undefined){
    found.claimed=list(o.claimed,2000,'observations.claimed')
      .map((item,at)=>observation(item,`observations.claimed[${at}]`))
    unique(found.claimed.map(item=>item.id),'observations.claimed')
  }
  return found
}
