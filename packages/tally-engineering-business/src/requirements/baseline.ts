// The requirement record a derivation continues: what the project holds to be true, with where each
// statement comes from. A statement without an approval is a draft. A reading is one way to take a
// behaviour where its statement leaves room; a rule rules readings out before anyone is asked.
import type {Ref} from '../../../tally-contracts/src/teams/index.ts'
import {choice,exact,handle,HEX64,list,name,natural,only,record,refOf,refuseVerdicts,text,unique} from './values.ts'
import {refuse} from './values.ts'

export type Citation={kind:'ref',ref:Ref}|{kind:'key',key:string}
export type Approval={versionId:string,ref:Ref}
export type Behaviour={
  id:string
  premise:string
  action:string
  expected:string
  forbidden:string
  citations:Citation[]
  // Absent while the statement is a draft. Present, it names the version and the document that approved it.
  approval?:Approval
}
export type Reading={
  id:string
  behaviour:string
  // The situation the reading is for, and the interpretation.
  when:string
  text:string
  expected:string
  // The known fact an independent check compares the result with.
  observed?:string
  citations:Citation[]
}
export type Rule={id:string,text:string,excludes:string[],citations:Citation[]}
export type Fact={name:string,value:number|string,citations:Citation[]}
// What a decision was made on. The decision holds only while all of it is what it was.
export type DecidedOn={facts:Record<string,number|string>,readings:Record<string,string>,behaviour:string}
export type Decision={reading:string,decidedOn:DecidedOn}
export type Baseline={
  revision:number
  behaviours:Behaviour[]
  readings:Reading[]
  rules:Rule[]
  decisions:Decision[]
  facts:Fact[]
}

const MAX=300
const FACT_NAME=/^[a-z][A-Za-z0-9_]{0,63}$/
const factName=(x:unknown,path:string):string=>{
  refuse(typeof x==='string'&&FACT_NAME.test(x),path)
  return x as string
}
const stored=(x:unknown,path:string):void=>{
  refuse(Number.isSafeInteger(x)||(typeof x==='string'&&x.trim()!==''&&x.length<=200),path)
}

function citation(x:unknown,path:string):Citation{
  const kind=choice(record(x,path).kind,['ref','key'],`${path}.kind`)
  if(kind==='ref')return {kind,ref:refOf(exact(x,'kind ref',path).ref,`${path}.ref`)}
  return {kind,key:text(exact(x,'kind key',path).key,200,`${path}.key`)}
}
// A reading, a rule and a fact each say where they come from.
function citations(x:unknown,path:string):Citation[]{
  const items=list(x,16,path).map((item,at)=>citation(item,`${path}[${at}]`))
  refuse(items.length>0,path)
  return items
}
function behaviour(x:unknown,path:string):Behaviour{
  const o=only(x,['id','premise','action','expected','forbidden','citations','approval'],path)
  const found:Behaviour={
    id:handle(o.id,`${path}.id`),
    premise:text(o.premise,MAX,`${path}.premise`),
    action:text(o.action,MAX,`${path}.action`),
    expected:text(o.expected,MAX,`${path}.expected`),
    forbidden:text(o.forbidden,MAX,`${path}.forbidden`),
    citations:list(o.citations,16,`${path}.citations`).map((item,at)=>citation(item,`${path}.citations[${at}]`)),
  }
  if(o.approval!==undefined){
    const approval=exact(o.approval,'versionId ref',`${path}.approval`)
    found.approval={versionId:handle(approval.versionId,`${path}.approval.versionId`),
      ref:refOf(approval.ref,`${path}.approval.ref`)}
  }
  return found
}
function reading(x:unknown,path:string):Reading{
  const o=only(x,['id','behaviour','when','text','expected','observed','citations'],path)
  const found:Reading={
    id:name(o.id,`${path}.id`),
    behaviour:handle(o.behaviour,`${path}.behaviour`),
    when:text(o.when,MAX,`${path}.when`),
    text:text(o.text,MAX,`${path}.text`),
    expected:text(o.expected,MAX,`${path}.expected`),
    citations:citations(o.citations,`${path}.citations`),
  }
  if(o.observed!==undefined)found.observed=factName(o.observed,`${path}.observed`)
  return found
}
function rule(x:unknown,path:string):Rule{
  const o=exact(x,'id text excludes citations',path)
  return {
    id:handle(o.id,`${path}.id`),
    text:text(o.text,MAX,`${path}.text`),
    excludes:list(o.excludes,64,`${path}.excludes`).map((item,at)=>name(item,`${path}.excludes[${at}]`)),
    citations:citations(o.citations,`${path}.citations`),
  }
}
function fact(x:unknown,path:string):Fact{
  const o=exact(x,'name value citations',path)
  stored(o.value,`${path}.value`)
  return {name:factName(o.name,`${path}.name`),value:o.value as number|string,citations:citations(o.citations,`${path}.citations`)}
}
function decision(x:unknown,path:string):Decision{
  const o=exact(x,'reading decidedOn',path)
  const on=exact(o.decidedOn,'facts readings behaviour',`${path}.decidedOn`)
  const facts=record(on.facts,`${path}.decidedOn.facts`),readings=record(on.readings,`${path}.decidedOn.readings`)
  for(const [key,at] of Object.entries(facts)){
    factName(key,`${path}.decidedOn.facts`)
    stored(at,`${path}.decidedOn.facts.${key}`)
  }
  for(const [id,hash] of Object.entries(readings)){
    name(id,`${path}.decidedOn.readings`)
    refuse(typeof hash==='string'&&HEX64.test(hash),`${path}.decidedOn.readings.${id}`)
  }
  refuse(typeof on.behaviour==='string'&&HEX64.test(on.behaviour),`${path}.decidedOn.behaviour`)
  return {
    reading:name(o.reading,`${path}.reading`),
    decidedOn:{
      facts:on.facts as Record<string,number|string>,
      readings:on.readings as Record<string,string>,
      behaviour:on.behaviour as string,
    },
  }
}

export function parseBaseline(x:unknown):Baseline{
  refuseVerdicts(x,'baseline')
  const o=exact(x,'revision behaviours readings rules decisions facts','baseline')
  const revision=natural(o.revision,'baseline.revision')
  const behaviours=list(o.behaviours,64,'baseline.behaviours').map((item,at)=>behaviour(item,`baseline.behaviours[${at}]`))
  unique(behaviours.map(item=>item.id),'baseline.behaviours')
  const readings=list(o.readings,128,'baseline.readings').map((item,at)=>reading(item,`baseline.readings[${at}]`))
  unique(readings.map(item=>item.id),'baseline.readings')
  readings.forEach((item,at)=>refuse(behaviours.some(known=>known.id===item.behaviour),`baseline.readings[${at}].behaviour`))
  const rules=list(o.rules,64,'baseline.rules').map((item,at)=>rule(item,`baseline.rules[${at}]`))
  unique(rules.map(item=>item.id),'baseline.rules')
  const decisions=list(o.decisions,64,'baseline.decisions').map((item,at)=>decision(item,`baseline.decisions[${at}]`))
  unique(decisions.map(item=>item.reading),'baseline.decisions')
  decisions.forEach((item,at)=>refuse(readings.some(known=>known.id===item.reading),`baseline.decisions[${at}].reading`))
  const questions=decisions.map(item=>{
    const option=readings.find(known=>known.id===item.reading)!
    return JSON.stringify([option.behaviour,option.when])
  })
  unique(questions,'baseline.decisions')
  const facts=list(o.facts,64,'baseline.facts').map((item,at)=>fact(item,`baseline.facts[${at}]`))
  unique(facts.map(item=>item.name),'baseline.facts')
  return {revision,behaviours,readings,rules,decisions,facts}
}
