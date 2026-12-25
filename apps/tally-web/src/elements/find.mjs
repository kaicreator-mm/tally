import {search} from './r3/search.mjs'
import {catalog,records} from './search-context.mjs'
import source from './r3/pin.json' with {type:'json'}

export function findElements(query){
 if(!query.trim())return catalog.entries.slice()
 return search(query).map(hit=>records.get(hit.id))
}
export function candidate(query){
 return {source:source.repository,commit:source.commit,adopted:false,candidates:findElements(query).slice(0,5)}
}

// R8.1 C11 reflow helpers over the same locked R8 14-item pool (read-only, adopted=false, browser-safe).
// findElements/candidate above are unchanged; these helpers expose full contracts, avoid boundaries,
// pool metadata and match evaluation without mutating the pinned catalog.
const cloneJson = v => JSON.parse(JSON.stringify(v))

export function elementPool(){
 return catalog.entries.map(e=>cloneJson(e))
}

export function elementPoolInfo(){
 return {repository:source.repository,commit:source.commit,poolSize:catalog.entries.length,adopted:false}
}

export function retrieveElements(query,options={}){
 const meta={repository:source.repository,commit:source.commit,poolSize:catalog.entries.length,adopted:false}
 if(typeof query!=='string'||!query.trim()){
  return {ok:false,error:'QUERY_REQUIRED',query:typeof query==='string'?query:'',...meta,candidates:[],hitIds:[],noHit:true,emptyQuery:true}
 }
 if(query.length>512){
  return {ok:false,error:'QUERY_TOO_LONG',query:query.slice(0,512),...meta,candidates:[],hitIds:[],noHit:true}
 }
 const opts=options&&typeof options==='object'?options:{}
 try{
  const hits=search(query,opts.inputContract!==undefined?{inputContract:opts.inputContract}:{})
  const limit=Number.isSafeInteger(opts.limit)&&opts.limit>0?Math.min(5,Math.floor(opts.limit)):5
  const items=hits.slice(0,limit).map(hit=>{
   const rec=records.get(hit.id)
   return rec?{...cloneJson(rec),score:hit.score}:null
  }).filter(Boolean)
  return {ok:true,query:query.trim(),...meta,candidates:items,hitIds:items.map(i=>i.id),noHit:items.length===0}
 }catch(e){
  const code=e&&typeof e.code==='string'?e.code:'RETRIEVAL_FAILED'
  return {ok:false,error:code,query:query.trim(),...meta,candidates:[],hitIds:[],noHit:true}
 }
}

export function evaluateElementMatch(query,elementId){
 const q=typeof query==='string'?query:''
 const id=typeof elementId==='string'?elementId:''
 const known=id.length>0&&records.has(id)
 const retrieval=retrieveElements(q)
 const elementInResults=known&&retrieval.hitIds.includes(id)
 const verdict=!known?'unknown-element':elementInResults?'hit':retrieval.noHit?'no-hit':'false-match'
 return {query:q,elementId:id,known,verdict,elementInResults,retrieval}
}
