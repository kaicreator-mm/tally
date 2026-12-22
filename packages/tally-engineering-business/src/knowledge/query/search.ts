// searchEvidence: bounded retrieval over the imported knowledge. The inventory is the authoritative fact
// set; the question is only a projection of where to look. Visits come from one budget shared by the
// scans (keys, then hops, titles, nodes). A cut search, or one standing on an incomplete inventory, is
// reported incomplete and is never read as "nothing there". Nothing here ranks confidence or grants
// execution: a key stays an advisory reference, an edge a candidate navigation, a title a discovery route.
import {BoundedQueryElement,GraphQueryElement} from '@kaicreator/domain-harness'
import {SOURCE_DIGEST,importKnowledge} from '../import/index.ts'
import type {ChapterEntry,Gap,HistoricalNode,Imported,Inventory,NavigationEdge,ReferenceRecord,TitleEntry} from '../import/index.ts'
import {SURFACES,parseBudget,parseQuestion} from './question.ts'
import type {Budget,Direction,Question,Surface} from './question.ts'
import {attempt,record,refuse} from './values.ts'
import type {Result} from './values.ts'

export type Place={path:string,blob:string,lines?:[number,number]}
export type Hop={relationId:string,direction:Direction,from:string,predicate:string,to:string}
export type Hit={
  id:string
  surface:'keys'|'titles'|'nodes'|'edges'
  verified:boolean
  standing:string
  qualification:string
  text:string
  source?:Place
  key?:string
  owner?:string
  when?:string
  materialFacts?:string
  heading?:string
  chapter?:string
  line?:number
  owners?:string[]
  nodeId?:string
  type?:string
  from?:string
  predicate?:string
  to?:string
  basis?:string[]
  via?:Hop[]
}
// The limit or counterexample that the sources attach to a hit, verbatim, with the location of its text.
export type Limit={forHit:string,text:string,source:Place}
export type Cut={surface:'keys'|'titles'|'nodes'|'edges',reason:'VISIT_LIMIT'|'RESULT_LIMIT',visited:number,of:number}
  |{surface:'inventory',reason:'INVENTORY_INCOMPLETE',gaps:string[]}
export type SearchResult={
  hits:Hit[]
  counterexamples:Limit[]
  // True only when the inventory is complete and every requested scan and hop was fully visited.
  complete:boolean
  visited:{keys:number,titles:number,nodes:number,edges:number}
  truncations:Cut[]
  inventory:{sourceDigest:string,complete:boolean,gaps:string[]}
}
export type SearchOptions={inventory?:Imported}

// The pinned sources do not change under a running process, so the default inventory is read once.
let pinned:Imported|undefined
function defaultInventory():Imported{
  if(!pinned){
    const loaded=importKnowledge(SOURCE_DIGEST)
    if(!loaded.ok)throw loaded.error
    pinned=loaded.value
  }
  return pinned
}

const matches=(terms:readonly string[])=>(...texts:string[]):boolean=>
  terms.every(term=>texts.some(value=>value.toLowerCase().includes(term)))
const gapsOf=(inventory:Inventory):string[]=>
  inventory.completeness.status==='complete'?[]:[...new Set(inventory.completeness.gaps.map((gap:Gap)=>gap.code))]

export function searchEvidence(question:unknown,budget:unknown,options:SearchOptions={}):Result<SearchResult>{
  const asked=parseQuestion(question)
  if(!asked.ok)return {ok:false,error:asked.error}
  const allowed=parseBudget(budget)
  if(!allowed.ok)return {ok:false,error:allowed.error}
  return attempt(():SearchResult=>{
    refuse(options!==null&&typeof options==='object'&&!Array.isArray(options),'options')
    if(options.inventory!==undefined){
      const given=record(options.inventory,'options.inventory').inventory
      refuse(given!==null&&typeof given==='object','options.inventory.inventory')
      const inner=given as Inventory
      refuse([inner.keys,inner.relations,inner.titles,inner.historical,inner.chapters].every(Array.isArray)&&inner.completeness!==undefined,
        'options.inventory.inventory')
    }
    return run(asked.value,allowed.value,options.inventory??defaultInventory())
  })
}

function run(q:Question,b:Budget,loaded:Imported):SearchResult{
  const {inventory}=loaded
  const state:SearchResult={
    hits:[],counterexamples:[],complete:true,
    visited:{keys:0,titles:0,nodes:0,edges:0},truncations:[],
    inventory:{sourceDigest:inventory.sourceDigest,complete:inventory.completeness.status==='complete',gaps:gapsOf(inventory)},
  }
  const {hits,truncations,visited}=state
  const seen=new Set<string>()
  const add=(hit:Hit,surface:Surface|'edges'=hit.surface):Hit|undefined=>{
    if(seen.has(hit.id))return hits.find(item=>item.id===hit.id)!
    // SDK limits apply per scan. The consumer supplies one budget for the whole query.
    if(b.maxReturned!==undefined&&hits.length>=b.maxReturned){
      if(!truncations.some(cut=>cut.surface===surface&&cut.reason==='RESULT_LIMIT')){
        const of={keys:inventory.keys.length,edges:inventory.relations.length,titles:inventory.titles.length,nodes:inventory.historical.length}
        truncations.push({surface,reason:'RESULT_LIMIT',visited:visited[surface],of:of[surface]})
      }
      return undefined
    }
    seen.add(hit.id);hits.push(hit)
    return hit
  }
  const terms=q.terms??[]
  const contains=matches(terms)
  const ownerOk=(owners:readonly string[]):boolean=>q.owners===undefined||owners.some(owner=>(q.owners as string[]).includes(owner))
  const surfaces:readonly Surface[]=q.surfaces??SURFACES
  let remaining=b.maxVisited
  const query=new BoundedQueryElement(),graph=new GraphQueryElement()
  const placeOf=(sourceId:string):Place=>{
    const source=inventory.sources.find(item=>item.id===sourceId)
    return source?{path:source.path,blob:source.blob}:{path:'',blob:''}
  }
  // Record what a scan visited and whether it was cut. Its visits are gone from the budget.
  const spend=(surface:'keys'|'titles'|'nodes',res:{visited:number,truncated:boolean,truncationReason?:string},of:number):void=>{
    visited[surface]=res.visited
    remaining-=res.visited
    if(res.truncated)truncations.push({surface,reason:res.truncationReason==='RESULT_LIMIT'?'RESULT_LIMIT':'VISIT_LIMIT',visited:res.visited,of})
  }

  // 1. Reference keys: advisory references only, by term, domain and named key.
  if(surfaces.includes('keys')){
    const candidates=inventory.keys.filter(key=>key.standing==='advisory')
    const res=query.select(candidates,key=>contains(key.key,key.purpose,key.when,key.materialFacts,key.counterexampleOrLimit)
      &&ownerOk([key.owner])&&(q.keys===undefined||(q.keys as string[]).includes(key.key)),
    {maxVisited:remaining,maxReturned:b.maxReturned??Math.min(Number.MAX_SAFE_INTEGER,remaining+1)})
    spend('keys',res,candidates.length)
    for(const key of res.items)add(keyHit(key))
  }

  // 2. One hop from each key hit, in the asked direction. An edge is context to check: its condition and
  //    basis travel with it. A broad browse (no term, no named key) does not navigate.
  const starts=hits.filter(hit=>hit.surface==='keys').map(hit=>hit.key as string)
  if(surfaces.includes('keys')&&(terms.length>0||q.keys!==undefined)&&starts.length>0){
    const edges=inventory.relations.filter(edge=>edge.standing==='navigation')
    const typed=edges.map(edge=>({from:edge.from,to:edge.to,type:edge.predicate}))
    const direction:Direction=q.direction??'BOTH'
    const goes=(edge:NavigationEdge,from:string,to:string):boolean=>direction==='OUT'?edge.from===from&&edge.to===to
      :direction==='IN'?edge.to===from&&edge.from===to
      :(edge.from===from&&edge.to===to)||(edge.to===from&&edge.from===to)
    for(const start of starts){
      const res=graph.search(typed,{start,direction,limits:{maxDepth:1,maxVisited:remaining,maxReturned:b.maxReturned??Math.min(Number.MAX_SAFE_INTEGER,remaining+1)}})
      visited.edges+=res.visited
      remaining-=res.visited
      if(res.truncated){
        truncations.push({surface:'edges',reason:res.truncationReason==='RESULT_LIMIT'?'RESULT_LIMIT':'VISIT_LIMIT',visited:res.visited,of:typed.length})
        break
      }
      for(const path of res.paths){
        const end=path.nodes[1]
        if(end===undefined)continue
        for(const edge of edges.filter(item=>goes(item,start,end))){
          if(!add(edgeHit(edge,placeOf(edge.sourceId))))continue
          const other=edge.from===start?edge.to:edge.from
          const reached=inventory.keys.find(key=>key.key===other&&key.standing==='advisory')
          if(reached){
            const hit=add(keyHit(reached),'edges')
            if(!hit)continue
            hit.via=[...(hit.via??[]),{relationId:edge.id,direction,from:edge.from,predicate:edge.predicate,to:edge.to}]
          }
        }
      }
    }
  }

  // 3. Chapter titles: discovery routes only. The section text owns the meaning.
  if(surfaces.includes('titles')){
    const chapters=new Map(inventory.chapters.map(chapter=>[chapter.id,chapter]))
    const candidates=inventory.titles.filter(title=>title.standing==='discovery')
    const res=query.select(candidates,title=>{
      const chapter=chapters.get(title.chapterId)
      return contains(title.heading,title.chapter,chapter?.title??'')&&ownerOk(chapter?.ownersFromIndex??[])
    },{maxVisited:remaining,maxReturned:b.maxReturned??Math.min(Number.MAX_SAFE_INTEGER,remaining+1)})
    spend('titles',res,candidates.length)
    for(const title of res.items)add(titleHit(title,chapters.get(title.chapterId)))
  }

  // 4. Historical nodes that are not held for review. An owner-scoped question has no hold on them.
  if(surfaces.includes('nodes')){
    const candidates=inventory.historical.filter(node=>node.standing!=='quarantined')
    const res=query.select(candidates,node=>contains(node.nodeId,node.subject,node.predicate,node.object)&&q.owners===undefined,
      {maxVisited:remaining,maxReturned:b.maxReturned??Math.min(Number.MAX_SAFE_INTEGER,remaining+1)})
    spend('nodes',res,candidates.length)
    for(const node of res.items)add(nodeHit(node))
  }

  // 5. The limit of every hit, from the inventory. The request has no say in this list.
  const byId=new Map(inventory.keys.map(key=>[key.id,key]))
  for(const hit of hits){
    if(hit.surface==='keys'){
      const key=byId.get(hit.id) as ReferenceRecord
      state.counterexamples.push({forHit:hit.id,text:key.counterexampleOrLimit,source:{...key.source}})
    } else if(hit.surface==='titles')state.counterexamples.push({forHit:hit.id,text:hit.qualification,source:hit.source as Place})
  }
  if(!state.inventory.complete)truncations.push({surface:'inventory',reason:'INVENTORY_INCOMPLETE',gaps:state.inventory.gaps})
  state.complete=state.inventory.complete&&truncations.length===0
  // The source spans belong to the pinned in-process inventory. Never lend them to a caller.
  return structuredClone(state)
}

function keyHit(key:ReferenceRecord):Hit{
  return {id:key.id,surface:'keys',verified:key.verified,standing:key.standing,qualification:key.qualification,text:key.purpose,
    source:{...key.source},key:key.key,owner:key.owner,when:key.when,materialFacts:key.materialFacts}
}
function titleHit(title:TitleEntry,chapter:ChapterEntry|undefined):Hit{
  return {id:title.id,surface:'titles',verified:title.verified,standing:title.standing,qualification:chapter?.qualification??'',text:title.heading,
    source:{...title.source},heading:title.heading,chapter:title.chapter,line:title.line,owners:[...(chapter?.ownersFromIndex??[])]}
}
function nodeHit(node:HistoricalNode):Hit{
  return {id:node.id,surface:'nodes',verified:node.verified,standing:node.standing,qualification:'',text:node.nodeId,nodeId:node.nodeId,type:node.type}
}
function edgeHit(edge:NavigationEdge,place:Place):Hit{
  return {id:edge.id,surface:'edges',verified:edge.verified,standing:edge.standing,qualification:edge.qualification,
    text:`${edge.from} ${edge.predicate} ${edge.to}`,source:place,from:edge.from,predicate:edge.predicate,to:edge.to,
    when:edge.when,basis:[...edge.basis]}
}
