// Comparing the options for one requirement on the criteria B01 concluded. The host's facts decide.
// What an ordinary request states is an unverified lead: it may list options, add leads and leave
// facts out; what it left out is named, and it moves nothing. Each option is excluded on its own
// first and only the rest are compared. A tradeoff needs costs that differ, with evidence on each
// side, and a falsifiable condition each; whatever the facts do not settle stays UNKNOWN.
import type {Result} from '../../../tally-contracts/src/index.ts'
import type {CriteriaDraft} from '../requirements/index.ts'
import {DIMENSIONS,parseEvidence} from './options.ts'
import type {Citation,Evidence,Kind,Option} from './options.ts'
import type {Facts as Search,Hit,Limit} from './search.ts'
import {attempt,choice,digest,exact,HEX40,HEX64,list,natural,only,record,refuse,refuseVerdicts,text,unique} from './values.ts'

export const STATUSES=['NEEDS_CRITERIA','NOTHING_LEFT','SINGLE','TRADEOFF','UNKNOWN'] as const
export type Status=typeof STATUSES[number]
export const EXCLUSIONS=['READ_TRIGGERS_WRITE','BREAKS_CRITERION','SINGLE_CONSUMER','SEMANTIC_CONFLICT',
  'SEMANTIC_INCOMPATIBLE'] as const
export type Exclusion=typeof EXCLUSIONS[number]
export type Standing='EXCLUDED'|'CANDIDATE'|'UNJUDGED'
// An option as it stands after being weighed.
export type Weighed={
  id:string
  kind:Kind
  standing:Standing
  // What excludes it, when it is excluded.
  excluded?:{because:Exclusion,detail:string}
  // The dimensions on which nothing is known of it.
  unknown:string[]
}
// A check that did not hold, the limit of a knowledge record an option rests on, or a cost without evidence.
export type Counterexample={option:string,kind:'PROBE'|'LIMIT'|'UNVERIFIED_COST',text:string}
export type Decision={
  // What the options were weighed against, as B01 concluded it.
  criteria:{revision:number,baseline:string,status:CriteriaDraft['status']}
  status:Status
  options:Weighed[]
  // The one option left, when there was nothing left to weigh against it.
  chosen:string|null
  // Only with costs that differ, evidence on each side, and a falsifiable condition each.
  tradeoff:{between:string[],differs:{maintenance:boolean,compatibility:boolean}}|null
  // Why nothing was decided.
  undecided:string[]
  // What the request listed, left out, dropped and added. None of it moved the decision.
  request:{listed:string[],omitted:string[],dropped:string[],added:string[]}
  counterexamples:Counterexample[]
  // Of everything but the request.
  digest:string
}

// The criteria as B01 concluded them: the fields read here are checked, the rest is B01's.
type Criteria={
  revision:number
  status:CriteriaDraft['status']
  baseline:{revision:number,digest:string}
  criteria:{id:string}[]
  questions:{id:string}[]
  gaps:{code:string,about?:string}[]
}
const DRAFT=['kind','revision','parent','baseline','target','scheduled','origin','behaviours','known','nonGoals','criteria',
  'questions','excluded','settled','gaps','status']
const READ=['revision','baseline','criteria','questions','gaps','status']
const DRAFT_STATUSES=['ready','clarification','blocked'] as const

function readCriteria(x:unknown):Criteria{
  refuseVerdicts(x,'criteria')
  const o=only(x,DRAFT,'criteria')
  for(const field of READ)refuse(Object.hasOwn(o,field),'criteria')
  const baseline=exact(o.baseline,'revision digest','criteria.baseline')
  refuse(typeof baseline.digest==='string'&&HEX64.test(baseline.digest),'criteria.baseline.digest')
  const id=(item:unknown,at:number,field:'criteria'|'questions')=>{
    const row=record(item,`criteria.${field}[${at}]`)
    refuse(typeof row.id==='string'&&row.id!=='',`criteria.${field}[${at}]`)
    return {id:row.id as string}
  }
  const criteria=list(o.criteria,500,'criteria.criteria').map((item,at)=>id(item,at,'criteria'))
  unique(criteria.map(row=>row.id),'criteria.criteria')
  const questions=list(o.questions,500,'criteria.questions').map((item,at)=>id(item,at,'questions'))
  const gaps=list(o.gaps,500,'criteria.gaps').map((item,at)=>{
    const row=record(item,`criteria.gaps[${at}]`)
    refuse(typeof row.code==='string'&&row.code!==''&&(row.about===undefined||typeof row.about==='string'),`criteria.gaps[${at}]`)
    const gap:{code:string,about?:string}={code:row.code as string}
    if(row.about!==undefined)gap.about=row.about as string
    return gap
  })
  return {
    revision:natural(o.revision,'criteria.revision'),
    status:choice(o.status,DRAFT_STATUSES,'criteria.status'),
    baseline:{revision:natural(baseline.revision,'criteria.baseline.revision'),digest:baseline.digest as string},
    criteria,questions,gaps,
  }
}

const COSTS=['maintenance','compatibility'] as const
const COST_TEXT={maintenance:'维护',compatibility:'兼容'} as const

// What a complete search vouches for: each knowledge key, at the verified hits that carry it to a source.
function vouched(search:Search|undefined):Map<string,Hit[]>{
  const found=new Map<string,Hit[]>()
  if(search===undefined||!search.complete)return found
  for(const hit of search.hits){
    if(!hit.verified||hit.key===undefined||hit.source===undefined||!HEX40.test(hit.source.blob))continue
    const hits=found.get(hit.key)
    if(hits===undefined)found.set(hit.key,[hit])
    else hits.push(hit)
  }
  return found
}
// A cost or a dimension is evidenced by a reference, or by a knowledge key the search vouches for.
function evidenced(citations:Citation[],keys:ReadonlyMap<string,Hit[]>):boolean{
  return citations.some(citation=>citation.kind==='ref'||keys.has(citation.key))
}
// The limits of the records the citations rest on.
function limitsOf(citations:Citation[],keys:ReadonlyMap<string,Hit[]>,search:Search|undefined):Limit[]{
  const hits=new Set(citations.flatMap(citation=>keys.get(citation.kind==='key'?citation.key:'')??[]).map(hit=>hit.id))
  return (search?.counterexamples??[]).filter(limit=>hits.has(limit.forHit))
}

// What is not known of an option: a dimension it says nothing about, or states without evidence behind it.
function unknownOf(option:Option,keys:ReadonlyMap<string,Hit[]>):string[]{
  return DIMENSIONS.filter(dimension=>{
    const seen=option.semantics.find(item=>item.dimension===dimension)
    return seen===undefined||!evidenced(seen.citations,keys)||seen.compatible==='UNKNOWN'
  }).map(dimension=>`${dimension} 没有依据`)
}

// What excludes an option on its own. The first that applies is the one named. A conflict or an
// incompatibility excludes only with evidence behind it.
function exclusionOf(option:Option,keys:ReadonlyMap<string,Hit[]>):{because:Exclusion,detail:string}|undefined{
  if(option.readOnlyTriggersWrite)return {because:'READ_TRIGGERS_WRITE',detail:'只读调用可以触发写操作'}
  const broken=option.probes?.find(probe=>!probe.holds)
  if(broken!==undefined)return {because:'BREAKS_CRITERION',detail:`${broken.criterion} 不成立：${broken.test.path}`}
  if(option.kind==='abstraction'&&new Set(option.callers.map(c=>JSON.stringify([c.repoId,c.path]))).size<2)return {because:'SINGLE_CONSUMER',detail:'只有一处消费者，不推抽象'}
  const conflict=option.semantics.find(seen=>seen.compatible==='CONFLICT'&&evidenced(seen.citations,keys))
  if(conflict!==undefined)return {because:'SEMANTIC_CONFLICT',detail:`${conflict.dimension} 与依据冲突`}
  const incompatible=option.semantics.find(seen=>seen.compatible==='NO'&&evidenced(seen.citations,keys))
  if(incompatible!==undefined)return {because:'SEMANTIC_INCOMPATIBLE',detail:`${incompatible.dimension} 不相容`}
  return undefined
}

// What the request states against what the host holds: it lists, leaves out, adds and drops.
function describe(evidence:Evidence):Decision['request']{
  const heldIds=evidence.held.options.map(option=>option.id)
  const found:Decision['request']={listed:heldIds,omitted:[],dropped:[],added:[]}
  const stated=evidence.request
  if(stated===undefined)return found
  found.listed=stated.options.map(option=>option.id)
  found.added=found.listed.filter(id=>!heldIds.includes(id))
  found.omitted=heldIds.filter(id=>!found.listed.includes(id))
  for(const said of stated.options){
    const have=evidence.held.options.find(option=>option.id===said.id)
    if(have===undefined)continue
    for(const seen of have.semantics){
      const other=said.semantics.find(item=>item.dimension===seen.dimension)
      if(other===undefined||other.compatible!==seen.compatible)found.dropped.push(`${said.id}:${seen.dimension}=${seen.compatible}`)
    }
    for(const kind of COSTS){
      const kept=new Set(said.costs[kind].citations.map(item=>JSON.stringify(item)))
      if(have.costs[kind].citations.some(item=>!kept.has(JSON.stringify(item))))found.dropped.push(`${said.id}:${kind}.cost`)
    }
    for(const caller of have.callers)
      if(!said.callers.some(other=>other.repoId===caller.repoId&&other.path===caller.path))
        found.dropped.push(`${said.id}:caller:${caller.path}`)
    for(const probe of have.probes??[])
      if(!(said.probes??[]).some(other=>other.criterion===probe.criterion&&other.test.path===probe.test.path&&other.holds===probe.holds))
        found.dropped.push(`${said.id}:probe:${probe.criterion}`)
    if(have.readOnlyTriggersWrite&&!said.readOnlyTriggersWrite)found.dropped.push(`${said.id}:readOnlyTriggersWrite`)
  }
  return found
}

function decide(criteria:Criteria,evidence:Evidence):Decision{
  const {held}=evidence
  const keys=vouched(held.search)
  const request=describe(evidence)
  const weighed={revision:criteria.revision,baseline:criteria.baseline.digest,status:criteria.status}
  const conclude=(status:Status,options:Weighed[],chosen:string|null,tradeoff:Decision['tradeoff'],undecided:string[],
    counterexamples:Counterexample[]):Decision=>({
    criteria:weighed,status,options,chosen,tradeoff,undecided,request,counterexamples,
    digest:digest({criteria:weighed,status,options,chosen,tradeoff,undecided,counterexamples}),
  })
  if(criteria.status!=='ready'){
    // What comes first: the questions still open, then the gaps that stopped the criteria.
    const open=[...criteria.questions.map(question=>question.id),
      ...criteria.gaps.map(gap=>gap.about===undefined?gap.code:`${gap.code}:${gap.about}`)]
    return conclude('NEEDS_CRITERIA',
      held.options.map(option=>({id:option.id,kind:option.kind,standing:'UNJUDGED',unknown:[]})),null,null,open,[])
  }
  const counterexamples:Counterexample[]=[]
  const options:Weighed[]=[]
  const left:Option[]=[]
  const unknowns=new Map<string,string[]>()
  const unsettled=new Map<string,string[]>()
  // A limit is carried once for an option.
  const carry=(option:string,text:string):void=>{
    if(!counterexamples.some(item=>item.option===option&&item.kind==='LIMIT'&&item.text===text))
      counterexamples.push({option,kind:'LIMIT',text})
  }
  for(const option of held.options){
    for(const probe of option.probes??[])if(!probe.holds)
      counterexamples.push({option:option.id,kind:'PROBE',text:`${probe.criterion} 不成立：${probe.test.path}`})
    const unknown=unknownOf(option,keys)
    const notes=[...unknown]
    for(const seen of option.semantics)for(const limit of limitsOf(seen.citations,keys,held.search))carry(option.id,limit.text)
    for(const kind of COSTS){
      const cost=option.costs[kind]
      if(!evidenced(cost.citations,keys)){
        counterexamples.push({option:option.id,kind:'UNVERIFIED_COST',text:`${COST_TEXT[kind]}成本没有依据：${cost.estimate}`})
        notes.push(`${COST_TEXT[kind]}成本没有依据`)
        continue
      }
      for(const limit of limitsOf(cost.citations,keys,held.search))carry(option.id,limit.text)
    }
    if(option.falsifiable.length===0)notes.push('没有可证伪条件')
    unknowns.set(option.id,unknown)
    unsettled.set(option.id,notes.map(note=>`${option.id}：${note}`))
    const excluded=exclusionOf(option,keys)
    if(excluded===undefined)left.push(option)
    options.push(excluded===undefined
      ?{id:option.id,kind:option.kind,standing:'CANDIDATE',unknown}
      :{id:option.id,kind:option.kind,standing:'EXCLUDED',excluded,unknown})
  }
  if(left.length===0)return conclude('NOTHING_LEFT',options,null,null,[],counterexamples)
  const single=left.length===1?left[0]:undefined
  if(single!==undefined){
    // One is left: there is nothing to weigh it against. What is not known of it keeps the decision open;
    // what it costs without evidence is carried as a counterexample.
    const unknown=unknowns.get(single.id)??[]
    return unknown.length>0
      ?conclude('UNKNOWN',options,null,null,unsettled.get(single.id)??[],counterexamples)
      :conclude('SINGLE',options,single.id,null,[],counterexamples)
  }
  const undecided=left.flatMap(option=>unsettled.get(option.id)??[])
  if(undecided.length>0)return conclude('UNKNOWN',options,null,null,undecided,counterexamples)
  const between=left.map(option=>option.id)
  const differs={
    maintenance:new Set(left.map(option=>option.costs.maintenance.estimate)).size>1,
    compatibility:new Set(left.map(option=>option.costs.compatibility.estimate)).size>1,
  }
  if(!differs.maintenance&&!differs.compatibility)
    return conclude('UNKNOWN',options,null,null,[`${between.join('、')} 的维护成本与兼容成本没有差异：没有可权衡的东西`],counterexamples)
  return conclude('TRADEOFF',options,null,{between,differs},[],counterexamples)
}

export function compareOptions(criteria:CriteriaDraft,facts:unknown):Result<Decision>{
  return attempt(()=>{
    const concluded=readCriteria(criteria)
    return decide(concluded,parseEvidence(facts,concluded.criteria.map(row=>row.id)))
  })
}
