import {studyExtension} from '../../../../packages/tally-research-business/src/study.ts'
import {translation,translationCards} from '../../../../packages/tally-translation-business/src/index.ts'
import {modelExtension} from '../../../../packages/tally-model-business/src/extension.ts'
import {datasetExtension} from '../../../../packages/tally-data-business/src/extension.ts'
import {generalSteps,generalCards} from '../../../../packages/tally-engineering-business/src/general.ts'
import {softwareSteps,softwareCards} from '../../../../packages/tally-software-business/src/extension.ts'
import {createHash} from 'node:crypto'
import {BoundedQueryElement,selectNextDecision} from '@kaicreator/domain-harness'
import {canonical,unique,type Card,type Manifest,type Port,type Resolution,type Step} from '../../../../packages/tally-contracts/src/extensions.ts'
import {PHASES} from '../../../../packages/tally-contracts/src/index.ts'
import {available} from './official.ts'
import {advisory} from './advisory.ts'

export const sha=(x:unknown)=>createHash('sha256').update(canonical(x)).digest('hex')
const sdk='0.11.11'
const elements=['7901d1d765310d78b94c4691b84f06d847528616','256af868685c7f1c97ff86e5ba825b3fc678d448']
const types:Record<string,string[]>={engineering:['general'],software:['development'],model:['finetune','evaluate'],data:['dataset'],research:['study']}
const phase=(id:string):Step['phase']=>{
  if(id==='PRD')return 'requirements'
  if(['ARCH','recipe'].includes(id))return 'architecture'
  if(['D1','screen-fit'].includes(id))return 'implementation'
  if(['IT','Q1','Q2','Q3','QA','compare'].includes(id))return 'testing'
  return 'operations'
}
const training:Port={capability:'training',schema:'model.v1',purpose:'fit',role:'FIT',effect:'write',runtime:'worker',cardinality:'one'}
const previous:Manifest[]=available.map(p=>{
  const cards=advisory.filter(c=>c.key.startsWith(p.id+'.'))
  return {id:p.id,version:'0.1.0',contract:1,sdk,source:'tally-'+p.id+'-business',
    types:types[p.id]!.map(t=>p.id+'.'+t),facets:available.map(x=>x.id).filter(x=>x!==p.id&&x!=='engineering'),
    outputs:p.outputs,rule:p.rule,view:'domain.summary',provides:[],requires:p.id==='model'?[training]:[],conflicts:[],
    cards,steps:p.steps.map((id,i)=>{
      const prior=id==='Q3'?['Q1']:id==='QA'?['Q2','Q3']:i?[p.steps[i-1]!]:[]
      return {id,phase:phase(id),parents:prior,skill:p.id+'.'+id,knowledge:cards.slice(0,3).map(c=>c.key)}
    })}
})
// Keep the exact R10.4 descriptors for replay, never silently reissue an old lock.
export const previousRegistry=catalog(previous)
const foundation:Manifest[]=previous.map(p=>{
  if(p.id==='engineering')return {...p,version:'0.2.0',steps:generalSteps,cards:generalCards}
  if(p.id==='software')return {...p,version:'0.2.0',steps:softwareSteps,cards:softwareCards}
  return p
})
export const foundationRegistry=catalog(foundation)
const dataPacks=foundation.map(p=>p.id==='data'?datasetExtension(p):p)
export const dataRegistry=catalog(dataPacks)
const modelPacks=dataPacks.map(p=>p.id==='model'?modelExtension(p):p)
export const modelRegistry=catalog(modelPacks)
export const manifests:Manifest[]=modelPacks.map(base=>{
 const p=base.id==='research'?studyExtension(base):base
 return ['research','data','model'].includes(p.id)?{...p,facets:[...p.facets,'translation']}:p
})
manifests.push({...translation,contract:1,sdk,version:'0.1.0',source:'tally-translation-business',types:[],facets:[],
 cards:translationCards,view:'domain.summary',requires:[],provides:[],conflicts:[]})
export function ordered(nodes:Step[]){
  unique(nodes.map(n=>n.id))
  const done=new Set<string>(),result:Step[]=[]
  for(const n of nodes){
    unique(n.parents)
    if(!PHASES.includes(n.phase))throw Error('SLOT')
  }
  while(result.length<nodes.length){
    const next=nodes.filter(n=>!done.has(n.id)&&n.parents.every(p=>done.has(p)))
      .sort((a,b)=>PHASES.indexOf(a.phase)-PHASES.indexOf(b.phase)||(a.id<b.id?-1:1))[0]
    if(!next)throw Error('CYCLE_OR_MISSING')
    if(next.parents.some(p=>PHASES.indexOf(nodes.find(n=>n.id===p)!.phase)>PHASES.indexOf(next.phase)))throw Error('BACK_EDGE')
    result.push(next)
    done.add(next.id)
  }
  return result
}
function normalized(p:Manifest):Manifest{
  if(!/^[a-z][a-z0-9-]*$/.test(p.id)||! /^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/.test(p.version)||
     p.contract!==1||p.sdk!==sdk||p.view!=='domain.summary'||!p.source||!p.rule)throw Error('MANIFEST')
  const keys=unique(p.cards.map(c=>c.key))
  if([...keys,...p.types].some(k=>!k.startsWith(p.id+'.'))||
     p.steps.some(n=>!n.skill.startsWith(p.id+'.')||n.knowledge.some(k=>!keys.includes(k))))throw Error('NAMESPACE')
  for(const port of [...p.requires,...p.provides]){
    if(!['read','write','control'].includes(port.effect)||!['one','many'].includes(port.cardinality)||
       !['host','worker'].includes(port.runtime)||!port.role||!port.purpose||!port.schema||!port.capability)throw Error('PORT')
  }
  unique(p.provides.map(canonical));unique(p.requires.map(canonical))
  return {...p,types:unique(p.types),facets:unique(p.facets),outputs:unique(p.outputs),conflicts:unique(p.conflicts)}
}
export function catalog(source:Manifest[]){
  const ids=unique(source.map(p=>p.id))
  const packs=ids.map(id=>normalized(source.find(p=>p.id===id)!))
  unique(packs.flatMap(p=>p.types))
  if(!ids.includes('engineering'))throw Error('ENGINEERING')
  const locks=packs.map(p=>({id:p.id,version:p.version,digest:sha(p)}))
  return {packs,locks,digest:sha({locks,sdk,elements})}
}
export const registry=catalog(manifests)
export function resolve(cat:ReturnType<typeof catalog>,type:string,facets:string[],inputs:string,experience:Card[]=[]):Resolution{
  const main=cat.packs.find(p=>p.types.includes(type))
  if(!main||facets.some(id=>!main.facets.includes(id)))throw Error('TYPE')
  const domains=unique([...(main.id==='engineering'?[]:['engineering']),main.id,...facets])
  const selected=cat.packs.filter(p=>domains.includes(p.id))
  if(selected.length!==domains.length||selected.some(p=>p.conflicts.some(id=>domains.includes(id))))throw Error('CONFLICT')
  const missing:string[]=[],bindings:Resolution['bindings']=[]
  for(const port of selected.flatMap(p=>p.requires)){
    const providers=selected.filter(p=>p.provides.some(q=>canonical(q)===canonical(port)))
    if(providers.length>1&&port.cardinality==='one')throw Error('AMBIGUOUS')
    if(!providers.length)missing.push(port.capability)
    for(const p of providers)bindings.push({port,provider:p.id})
  }
  const knowledge=[...selected.flatMap(p=>p.id==='engineering'&&main.id!==p.id?[]:p.cards),...experience.filter(c=>domains.includes(c.key.split('.')[0]!))]
  // Shared engineering support must not schedule a second primary workflow.
  const nodes=ordered(selected.flatMap(p=>p.id==='engineering'&&main.id!==p.id&&p.version==='0.2.0'?[]:p.steps))
  if(type==='model.evaluate'&&main.version==='0.2.0'){
    const recipe=nodes.findIndex(n=>n.id==='recipe')
    nodes.splice(recipe,1)
    const score=nodes.findIndex(n=>n.id==='score-dev')
    nodes[score]={...nodes[score]!,parents:['model-budget']}
  }
  const locks=cat.locks.filter(l=>domains.includes(l.id))
  const plan={type,domains,nodes,locks,inputs,knowledge,missing,bindings,catalog:cat.digest,sdk,elements}
  return {...plan,planDigest:sha(plan)}
}
export function context(cards:Card[],term:string,permitted:boolean,budget=6){
  if(!permitted)return {status:'DENIED',items:[]}
  if(!term.trim())return {status:'NOT_REQUIRED',items:[]}
  const query=term.normalize().toLowerCase()
  const hit=new BoundedQueryElement().select(cards,c=>[c.key,c.topic,c.procedure,c.limit].some(s=>s.normalize().toLowerCase().includes(query)),{maxVisited:128,maxReturned:budget})
  return {...hit,status:hit.truncated?'TRUNCATED':hit.items.length?'MATCH':'MISS'}
}
export function suggest(goal:string){
  const matches=[['data.dataset',/数据集|dataset/i],['model.finetune',/微调|fine.?tun/i],['software.development',/软件|software/i],['research.study',/研究|research/i]] as const
  const hits=matches.filter(([,pattern])=>pattern.test(goal)).map(([id])=>id)
  const decision=selectNextDecision([{key:'objective',dependsOn:[],applicable:'yes',required:'yes',
    satisfied:hits.length===1?'yes':hits.length?'conflict':'unknown',priority:1}],{maxItems:5,maxDependencies:5})
  if(!decision.complete)return {type:null,clarify:true}
  return {type:decision.status==='ready'?hits[0]:null,clarify:decision.status!=='ready'}
}
