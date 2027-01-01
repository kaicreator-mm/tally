// Read-only authoring preview. Produces proposals, never dispatches or approves a task.
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
const read=name=>JSON.parse(readFileSync(new URL(name+'.json',import.meta.url),'utf8'))
const catalog=read('catalog'), sources=read('sources')
const packs=['data','research','model','translation'].map(read)
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const requireThat=(ok,why)=>{if(!ok)throw Error(why)}
const cards=new Map()
for(const pack of packs){
  requireThat(pack.standing==='advisory'&&pack.version===catalog.version,'PACK_VERSION')
  for(const card of pack.cards){
    requireThat(!cards.has(card.id)&&card.needs.length&&card.procedure&&card.limit&&card.evidence&&
      card.sources.length&&card.sources.every(s=>Object.hasOwn(sources,s)),'CARD:'+card.id)
    cards.set(card.id,{...card,domain:pack.domain})
  }
}
for(const [id,s] of Object.entries(catalog.skills))
  requireThat(s.knowledge.length&&s.knowledge.every(k=>cards.has(k))&&s.output&&s.goal,'SKILL:'+id)
const flags=['buildData','generate','translation','modelTrial','tokenizer','distill','preference']
export function preview(request){
  const {type}=request
  if(type==='software.develop')return {type,route:'existing-software',domains:['engineering','software']}
  if(!type||type==='engineering.intake')return {route:'clarify',question:'需要交付数据、模型、软件还是研究结论？'}
  requireThat(typeof type==='string'&&Object.hasOwn(catalog.types,type),'UNKNOWN_TYPE')
  for(const [k,v] of Object.entries(request))if(k!=='type')
    requireThat(flags.includes(k)&&typeof v==='boolean','INVALID_OPTION')
  const f=catalog.types[type],learn=['model.train','model.finetune'].includes(type)
  const dataset=type==='data.dataset'||request.buildData
  requireThat(!request.buildData||learn,'DATA_SCOPE')
  requireThat(!request.generate||dataset,'GENERATION_SCOPE')
  requireThat(!request.modelTrial||type==='research.study','TRIAL_SCOPE')
  requireThat(!request.translation||dataset||f.primary==='model'||request.modelTrial,'TRANSLATION_SCOPE')
  requireThat(!(request.tokenizer||request.distill||request.preference)||type==='model.finetune','RECIPE_SCOPE')
  const nodes=[], inclusion=new Set(['engineering',f.primary])
  function step(id,parents){
    const s=catalog.skills[id]
    requireThat(s&&!nodes.some(n=>n.id===id)&&parents.every(p=>nodes.some(n=>n.id===p)),'GRAPH:'+id)
    const context=s.knowledge.map(key=>cards.get(key))
    for(const c of context)inclusion.add(c.domain)
    const checks=context.map(c=>c.evidence)
    nodes.push({id,parents,goal:s.goal,output:s.output,checks,context})
    return id
  }
  function dataSteps(){
    let last
    for(const id of catalog.types['data.dataset'].steps){
      if(id==='clean'&&request.generate)last=step('generate',[last])
      if(id==='review'&&request.translation)last=step('translation-data',[last])
      if(id==='freeze'&&learn)last=step('isolate',[last])
      last=step(id,last?[last]:[])
    }
    return last
  }
  const upstream=dataset?dataSteps():null
  let last=upstream
  if(f.primary!=='data'){
    last=null
    for(const id of f.steps){
      let deps=last?[last]:[]
      if(id==='bind'&&upstream)deps.push(upstream)
      if(id==='adapt'){
        for(const ext of ['tokenizer','distill'])if(request[ext])deps.push(step(ext,[last]))
      }
      if(id==='select'&&request.preference)deps.push(step('preference',[last]))
      if(id==='run'&&request.modelTrial)deps.push(step('base',[last]))
      if(id==='analyse'&&request.translation)deps=[step('translation-eval',deps)]
      last=step(id,deps)
      if(request.translation&&(id==='test'||id==='benchmark'))last=step('translation-eval',[last])
    }
  }
  const selected=[...inclusion]
  const used=new Set(nodes.flatMap(n=>n.context.flatMap(c=>c.sources)))
  const refs=Object.fromEntries([...used].map(id=>[id,sources[id]]))
  const body={type,version:catalog.version,domains:selected,exit:last,nodes,refs,
    external:[...(learn&&!upstream?['approved FIT view']:[]),...(learn?['DEV_SELECTION']:[]),...(f.primary==='model'?['independent evaluation protocol']:[])],standing:'PLAN_ONLY'}
  return {...body,digest:digest(body)}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(preview(JSON.parse(process.argv[2]||'{}')),null,2))
