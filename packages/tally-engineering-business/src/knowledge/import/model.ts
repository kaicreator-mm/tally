// Values of the knowledge import: what the sources yield, how a gap is reported, and the small
// refusal helpers. Results use the A02 contract's Result<T,Problem>.
import type {Result} from '../../../../tally-contracts/src/index.ts'
export type {Result} from '../../../../tally-contracts/src/index.ts'
import type {SourceRecord} from './read.ts'

export class Refused extends Error {}
export function refuse(check:unknown,path:string):asserts check{
  if(!check)throw new Refused(path)
}
// A row that is not what it claims to be. The caller adds the location; nothing is invented in its place.
export class Bad extends Error {}
export function need(check:unknown,detail:string):asserts check{
  if(!check)throw new Bad(detail)
}
// An invalid argument is an A02 Problem. Anything else is a defect and propagates.
export function attempt<T>(fn:()=>T):Result<T>{
  try{return {ok:true,value:fn()}}
  catch(e){
    if(!(e instanceof Refused))throw e
    return {ok:false,error:{code:'INVALID_INPUT',path:e.message,retryable:false}}
  }
}

export const ROUTES=['origin','pending','index','relation','reference','gap','decision'] as const
export type Route=typeof ROUTES[number]
// The disposition follows the node type (L2_KNOWLEDGE_CONVERSION §1). A row whose route disagrees is reported.
export const ROUTE_OF_TYPE:Readonly<Record<string,Route>>={
  Source:'origin',SourceLocator:'origin',Evidence:'origin',
  KnowledgeClaim:'pending',
  Domain:'index',Subdomain:'index',KnowledgeGraph:'index',TaxonomyView:'index',TaxonomyNode:'index',Concept:'index',
  RelationshipAssertion:'relation',
  Principle:'reference',Practice:'reference',Pattern:'reference',AntiPattern:'reference',Case:'reference',
  CoverageGap:'gap',
  DecisionModel:'decision',
}
export type Standing='provenance'|'quarantined'|'lookup'|'triple'|'unreviewed'|'missing'|'candidate'
  |'advisory'|'navigation'|'discovery'
export const STANDING_OF_ROUTE:Readonly<Record<Route,Standing>>={origin:'provenance',pending:'quarantined',index:'lookup',
  relation:'triple',reference:'unreviewed',gap:'missing',decision:'candidate'}

// The three qualifications the sources carry. A row with any other text is held for review.
export const ADVISORY='ADVISORY_REFERENCE_NOT_RULE'
export const CANDIDATE_NAVIGATION='CANDIDATE_NAVIGATION'
export const DISCOVERY='DISCOVERY_ONLY_READ_ACTUAL_SECTION_BEFORE_SELECTION'

export type HistoricalNode={id:string,sourceId:string,index:number,nodeId:string,type:string,route:string,lifecycle:string,
  review:string,subject:string,predicate:string,object:string,standing:Standing,verified:boolean}
export type Where={path:string,blob:string,lines:[number,number]}
export type ReferenceRecord={id:string,sourceId:string,index:number,key:string,identityKind:string,owner:string,kind:string,
  source:Where,purpose:string,when:string,materialFacts:string,counterexampleOrLimit:string,qualification:string,
  standing:'advisory'|'quarantined',verified:boolean}
export type NavigationEdge={id:string,sourceId:string,index:number,from:string,predicate:string,to:string,when:string,
  qualification:string,basis:string[],standing:'navigation'|'quarantined',verified:boolean}
export type Place={path:string,blob:string}
export type ChapterEntry={id:string,sourceId:string,index:number,chapter:string,title:string,ownersFromIndex:string[],
  routeLabel:string,indexLine:number,source:Place,qualification:string,standing:'discovery'|'quarantined',verified:boolean,titles:string[]}
export type TitleEntry={id:string,chapterId:string,sourceId:string,chapter:string,line:number,heading:string,source:Place,
  standing:'discovery'|'quarantined',verified:boolean}

export type GapCode='SOURCE_MISSING'|'SOURCE_DRIFT'|'SOURCE_UNREADABLE'|'MALFORMED'|'DUPLICATE_KEY'|'DUPLICATE_NODE_ID'
  |'MISSING_ENDPOINT'|'NAVIGATION_MISMATCH'|'TYPE_ROUTE_MISMATCH'|'PENDING_ESCALATION'|'QUALIFICATION_ESCALATION'|'RULE_PRESENT'
// A hole in what was imported. `affected` names the items it touches; a source-level gap names every item of that source.
export type Gap={code:GapCode,sourceId:string,locator:string|null,detail:string,affected:string[]}
export type Completeness={status:'complete'}|{status:'partial',gaps:Gap[]}

export type Inventory={
  // The snapshot the caller asked for. It does not move with what was actually read; `sources` says that.
  sourceDigest:string
  completeness:Completeness
  sources:SourceRecord[]
  // Historical ids and reference keys are separate namespaces and are never merged, whatever their text.
  historical:HistoricalNode[]
  keys:ReferenceRecord[]
  relations:NavigationEdge[]
  chapters:ChapterEntry[]
  titles:TitleEntry[]
  // Verified items only. Rows from a drifted or unreadable source are listed above but not counted.
  counts:{historical:Record<string,number>,triples:number,keys:number,relations:number,chapters:number,titles:number,
    qualifications:Record<string,number>}
  unverified:{historical:number,keys:number,relations:number,chapters:number,titles:number}
}

export type AffectedTarget={kind:'source',sourceId:string}|{kind:'key',key:string}|{kind:'blob',blob:string}
// `unknown` means the index has gaps, so the list may be short. It is never read as "nothing else is affected".
export type Affected={status:'known',items:string[]}|{status:'unknown',reason:string,items:string[]}
export type ReverseIndex={
  bySource:Readonly<Record<string,readonly string[]>>
  byKey:Readonly<Record<string,readonly string[]>>
  byBlob:Readonly<Record<string,readonly string[]>>
  affectedBy:(target:AffectedTarget)=>Affected
}
export type Imported={inventory:Inventory,reverseIndex:ReverseIndex}

export const gap=(code:GapCode,sourceId:string,locator:string|null,detail:string,affected:string[]):Gap=>
  ({code,sourceId,locator,detail,affected})

const CONTROL=/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/
export const HEX40=/^[a-f0-9]{40}$/
export const record=(x:unknown):Record<string,unknown>=>{
  need(x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype,'must be an object')
  return x as Record<string,unknown>
}
export const str=(x:unknown,what:string):string=>{
  need(typeof x==='string'&&x.trim()!==''&&!CONTROL.test(x),`${what} must be a non-empty string`)
  return x as string
}
const free=(x:unknown,what:string):string=>{
  need(typeof x==='string'&&!CONTROL.test(x),`${what} must be a string`)
  return x as string
}
export const natural=(x:unknown,what:string):number=>{
  need(Number.isSafeInteger(x)&&(x as number)>=1,`${what} must be a positive integer`)
  return x as number
}
export const strings=(x:unknown,what:string):string[]=>{
  need(Array.isArray(x),`${what} must be an array`)
  return x.map(v=>str(v,what))
}
const blob=(x:unknown):string=>{
  need(HEX40.test(free(x,'source.blob')),'source.blob must be a 40-digit hex id')
  return x as string
}
// Where a reference sits: document, blob and the line range that carries it.
export const where=(x:unknown):Where=>{
  const o=record(x),lines=o.lines
  need(Array.isArray(lines)&&lines.length===2,'source.lines must be two line numbers')
  const first=natural(lines[0],'source.lines[0]'),last=natural(lines[1],'source.lines[1]')
  need(first<=last,'source.lines must ascend')
  return {path:str(o.path,'source.path'),blob:blob(o.blob),lines:[first,last]}
}
// Where a chapter sits: document and blob.
export const place=(x:unknown):Place=>{
  const o=record(x)
  return {path:str(o.path,'source.path'),blob:blob(o.blob)}
}
