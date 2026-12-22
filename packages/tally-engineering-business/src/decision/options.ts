// What is known of each option for one requirement, as the host holds it: who calls into it, which
// boundary it changes, what the evidence says of its semantics on each dimension, its two costs, what
// would show it wrong, and the checks of the criteria that were run under it. An ordinary request
// states the same shape; what it states is an unverified lead, and decision.ts lets it move nothing.
import type {Ref} from '../../../tally-contracts/src/teams/index.ts'
import {parseFacts} from './search.ts'
import type {Facts as Search} from './search.ts'
import {choice,exact,handle,list,only,record,refOf,refuse,refuseVerdicts,text,unique} from './values.ts'

export const KINDS=['keep','local','abstraction'] as const
export type Kind=typeof KINDS[number]
// The dimensions on which an option is compared with what the criteria expect of the behaviour.
export const DIMENSIONS=['PRECONDITION','POSTCONDITION','INVARIANT','ERROR_SET','SIDE_EFFECT','STATE_OWNER','CLEANUP',
  'VERSIONED_CONSUMER','CHANGE_AXIS'] as const
export type Dimension=typeof DIMENSIONS[number]
export const COMPATIBLE=['YES','NO','UNKNOWN','CONFLICT'] as const
export type Compatible=typeof COMPATIBLE[number]

export type Citation={kind:'ref',ref:Ref}|{kind:'key',key:string}
// A file in a repository: a caller, or the test that was run.
export type Place={repoId:string,path:string,lines?:[number,number]}
export type Cost={estimate:string,citations:Citation[]}
export type Seen={dimension:Dimension,compatible:Compatible,citations:Citation[]}
// A check of one criterion, run under the option: it holds, or it does not.
export type Probe={criterion:string,test:Place,holds:boolean}
export type Option={
  id:string
  kind:Kind
  // The boundary the option changes.
  boundary:string
  callers:Place[]
  // Whether a read-only call could trigger a write under the option.
  readOnlyTriggersWrite:boolean
  semantics:Seen[]
  costs:{maintenance:Cost,compatibility:Cost}
  // What would show the option wrong.
  falsifiable:string[]
  probes?:Probe[]
}
// The options as held, with the search that vouches for the knowledge keys they cite.
export type Facts={options:Option[],search?:Search}
// What the host holds, and what an ordinary request states of the same.
export type Evidence={held:Facts,request?:Facts}

const MAX=200
const PATH=/^[A-Za-z0-9][A-Za-z0-9._/-]{0,511}$/
const REQUIRED=['id','kind','boundary','callers','readOnlyTriggersWrite','semantics','costs','falsifiable']

function place(x:unknown,path:string):Place{
  const o=only(x,['repoId','path','lines'],path)
  refuse(typeof o.repoId==='string'&&PATH.test(o.repoId)&&!o.repoId.split('/').some(part=>!part||part==='.'||part==='..'),`${path}.repoId`)
  refuse(typeof o.path==='string'&&PATH.test(o.path)&&!o.path.includes('..')&&!o.path.split('/').some(part=>!part||part==='.'),`${path}.path`)
  const found:Place={repoId:o.repoId as string,path:o.path as string}
  if(o.lines!==undefined){
    const lines=o.lines
    refuse(Array.isArray(lines)&&lines.length===2&&lines.every(n=>Number.isSafeInteger(n)&&n>=1),`${path}.lines`)
    found.lines=[lines[0] as number,lines[1] as number]
  }
  return found
}
function citation(x:unknown,path:string):Citation{
  const kind=choice(record(x,path).kind,['ref','key'],`${path}.kind`)
  return kind==='ref'
    ?{kind,ref:refOf(exact(x,'kind ref',path).ref,`${path}.ref`)}
    :{kind,key:text(exact(x,'kind key',path).key,200,`${path}.key`)}
}
function cost(x:unknown,path:string):Cost{
  const o=exact(x,'estimate citations',path)
  return {estimate:text(o.estimate,MAX,`${path}.estimate`),
    citations:list(o.citations,16,`${path}.citations`).map((item,at)=>citation(item,`${path}.citations[${at}]`))}
}
function seen(x:unknown,path:string):Seen{
  const o=exact(x,'dimension compatible citations',path)
  return {dimension:choice(o.dimension,DIMENSIONS,`${path}.dimension`),compatible:choice(o.compatible,COMPATIBLE,`${path}.compatible`),
    citations:list(o.citations,16,`${path}.citations`).map((item,at)=>citation(item,`${path}.citations[${at}]`))}
}
// A check names a criterion the criteria hold.
function probe(x:unknown,path:string,hold:readonly string[]):Probe{
  const o=exact(x,'criterion test holds',path)
  refuse(typeof o.criterion==='string'&&hold.includes(o.criterion),`${path}.criterion`)
  refuse(typeof o.holds==='boolean',`${path}.holds`)
  return {criterion:o.criterion as string,test:place(o.test,`${path}.test`),holds:o.holds as boolean}
}
function option(x:unknown,path:string,hold:readonly string[]):Option{
  const o=only(x,[...REQUIRED,'probes'],path)
  for(const field of REQUIRED)refuse(Object.hasOwn(o,field),path)
  refuse(typeof o.readOnlyTriggersWrite==='boolean',`${path}.readOnlyTriggersWrite`)
  const costs=exact(o.costs,'maintenance compatibility',`${path}.costs`)
  const found:Option={
    id:handle(o.id,`${path}.id`),
    kind:choice(o.kind,KINDS,`${path}.kind`),
    boundary:text(o.boundary,MAX,`${path}.boundary`),
    callers:list(o.callers,64,`${path}.callers`).map((item,at)=>place(item,`${path}.callers[${at}]`)),
    readOnlyTriggersWrite:o.readOnlyTriggersWrite as boolean,
    semantics:list(o.semantics,64,`${path}.semantics`).map((item,at)=>seen(item,`${path}.semantics[${at}]`)),
    costs:{maintenance:cost(costs.maintenance,`${path}.costs.maintenance`),
      compatibility:cost(costs.compatibility,`${path}.costs.compatibility`)},
    falsifiable:list(o.falsifiable,32,`${path}.falsifiable`).map((item,at)=>text(item,MAX,`${path}.falsifiable[${at}]`)),
  }
  unique(found.semantics.map(item=>item.dimension),`${path}.semantics`)
  if(o.probes!==undefined)found.probes=list(o.probes,64,`${path}.probes`).map((item,at)=>probe(item,`${path}.probes[${at}]`,hold))
  return found
}
function facts(x:unknown,path:string,hold:readonly string[]):Facts{
  const o=record(x,path)
  refuse(Object.keys(o).every(name=>name==='options'||name==='search'),path)
  refuse(Array.isArray(o.options),`${path}.options`)
  const found:Facts={options:list(o.options,64,`${path}.options`).map((item,at)=>option(item,`${path}.options[${at}]`,hold))}
  unique(found.options.map(item=>item.id),`${path}.options`)
  if(o.search!==undefined)found.search=parseFacts(o.search,`${path}.search`)
  return found}
export function parseEvidence(x:unknown,hold:readonly string[]):Evidence{
  refuseVerdicts(x,'facts')
  const o=record(x,'facts')
  refuse(Object.hasOwn(o,'held'),'facts.held')
  refuse(Object.keys(o).every(name=>name==='held'||name==='request'),'facts')
  const found:Evidence={held:facts(o.held,'facts.held',hold)}
  if(o.request!==undefined)found.request=facts(o.request,'facts.request',hold)
  return found
}
