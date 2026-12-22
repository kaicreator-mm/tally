// importKnowledge: read the pinned knowledge sources, compare each with its pin, and build the itemized
// inventory with a reverse usage index. Identity is the location in a source, never a display name.
// Holes are reported where they are; nothing is filled in, merged or promoted.
import {HEX64,gitBlobId,sha256Hex} from './digest.ts'
import {parseHistorical,parseNavigation} from './graph.ts'
import type {NavRow} from './graph.ts'
import {Bad,attempt,gap,refuse} from './model.ts'
import type {Affected,AffectedTarget,ChapterEntry,Completeness,Gap,HistoricalNode,Imported,Inventory,NavigationEdge,
  ReferenceRecord,Result,ReverseIndex,TitleEntry} from './model.ts'
import {PINNED_SOURCES,SOURCE_DIGEST} from './pinned.ts'
import {loadPinnedSources} from './read.ts'
import type {SourceInput,SourceRecord} from './read.ts'
import {parseChapters,parseTable} from './tables.ts'

type Checked={records:SourceRecord[],texts:Map<string,string>,gaps:Gap[],unreadable:(id:string,detail:string)=>void}

// Every pin is compared with the bytes supplied for it. A pin is never trusted on its own, and bytes
// that do not match are reported instead of being taken for the pinned version.
function checkSources(inputs:readonly unknown[]):Checked{
  const supplied=new Map<string,Uint8Array>()
  inputs.forEach((input,i)=>{
    refuse(input!==null&&typeof input==='object'&&!Array.isArray(input),`sources[${i}]`)
    const {id,bytes}=input as Partial<SourceInput>
    refuse(typeof id==='string'&&PINNED_SOURCES.some(pin=>pin.id===id)&&!supplied.has(id),`sources[${i}].id`)
    refuse(bytes instanceof Uint8Array,`sources[${i}].bytes`)
    refuse(Object.keys(input as object).length===2,`sources[${i}]`)
    supplied.set(id as string,bytes as Uint8Array)
  })
  const records:SourceRecord[]=[],texts=new Map<string,string>(),gaps:Gap[]=[]
  const unreadable=(id:string,detail:string):void=>{
    records.find(record=>record.id===id)!.state='unreadable'
    texts.delete(id)
    gaps.push(gap('SOURCE_UNREADABLE',id,null,detail,[]))
  }
  for(const pin of PINNED_SOURCES){
    const bytes=supplied.get(pin.id)
    if(!bytes){
      records.push({...pin,state:'missing',actualSha256:null})
      gaps.push(gap('SOURCE_MISSING',pin.id,null,'not supplied',[]))
      continue
    }
    const sha256=sha256Hex(bytes)
    const verified=sha256===pin.sha256&&gitBlobId(bytes)===pin.blob
    records.push({...pin,state:verified?'verified':'drifted',actualSha256:sha256})
    if(!verified)gaps.push(gap('SOURCE_DRIFT',pin.id,null,`expected ${pin.sha256}, got ${sha256}`,[]))
    try{texts.set(pin.id,new TextDecoder('utf-8',{fatal:true}).decode(bytes))}
    catch{unreadable(pin.id,'not UTF-8 text')}
  }
  return {records,texts,gaps,unreadable}
}

const count=(values:readonly string[]):Record<string,number>=>{
  const out:Record<string,number>={}
  for(const value of values)out[value]=(out[value]??0)+1
  return out
}
const verifiedOnly=<T extends {verified:boolean}>(items:readonly T[]):T[]=>items.filter(item=>item.verified)
const uses=(edge:NavigationEdge,key:string):boolean=>edge.from===key||edge.to===key||edge.basis.includes(key)

export function importKnowledge(sourceDigest:string,sources?:readonly SourceInput[]):Result<Imported>{
  return attempt(()=>{
    refuse(typeof sourceDigest==='string'&&HEX64.test(sourceDigest),'sourceDigest')
    refuse(sourceDigest===SOURCE_DIGEST,'sourceDigest')
    const inputs=sources===undefined?loadPinnedSources():sources
    refuse(Array.isArray(inputs),'sources')
    const checked=checkSources(inputs)
    const {texts,gaps,unreadable}=checked
    const state=(id:string):string=>checked.records.find(record=>record.id===id)!.state

    // Read each source that could be decoded. A row keeps the state of the source it came from.
    const nodes:HistoricalNode[]=[],keys:ReferenceRecord[]=[],relations:NavigationEdge[]=[]
    const chapters:ChapterEntry[]=[],titles:TitleEntry[]=[]
    let navigation:NavRow[]|null=null
    for(const pin of PINNED_SOURCES){
      const text=texts.get(pin.id)
      if(text===undefined)continue
      const verified=state(pin.id)==='verified'
      if(pin.kind==='historical-graph'){
        const parsed=parseHistorical(text,pin.id,verified)
        if(!parsed){unreadable(pin.id,'not the historical graph projection');continue}
        nodes.push(...parsed.nodes);gaps.push(...parsed.gaps)
      } else if(pin.kind==='navigation'){
        const parsed=parseNavigation(text,pin.id)
        if(!parsed){unreadable(pin.id,'not the navigation projection');continue}
        navigation=parsed.rows;gaps.push(...parsed.gaps)
      } else {
        let data:unknown
        try{data=JSON.parse(text)}catch{unreadable(pin.id,'not JSON');continue}
        try {
          if(pin.kind==='reference-table'){
            const table=parseTable(data,pin.id,verified)
            keys.push(...table.keys);relations.push(...table.relations);gaps.push(...table.gaps)
          } else {
            const files=parseChapters(data,pin.id,verified)
            chapters.push(...files.chapters);titles.push(...files.titles);gaps.push(...files.gaps)
          }
        } catch(e) {
          if(!(e instanceof Bad))throw e
          unreadable(pin.id,e.message)
        }
      }
    }

    // Triples point at nodes of the same graph. An endpoint that is not there is reported, never resolved by name.
    const nodeIds=new Set<string>()
    for(const node of nodes){
      if(nodeIds.has(node.nodeId))
        gaps.push(gap('DUPLICATE_NODE_ID',node.sourceId,`[${node.index}]`,`id ${node.nodeId} appears more than once`,[node.id]))
      nodeIds.add(node.nodeId)
    }
    for(const node of nodes){
      const gone=[node.subject,node.object].filter(end=>end!==''&&!nodeIds.has(end))
      if(gone.length)
        gaps.push(gap('MISSING_ENDPOINT',node.sourceId,`[${node.index}]`,`${gone.join(', ')} not a node of the graph`,[node.id]))
    }

    // A reference key is defined once across the five tables. A second one is a second record, reported.
    const firstByKey=new Map<string,ReferenceRecord>()
    for(const key of keys){
      const first=firstByKey.get(key.key)
      if(first)
        gaps.push(gap('DUPLICATE_KEY',key.sourceId,`records[${key.index}]`,`key ${key.key} is also defined at ${first.id}`,
          [first.id,key.id,...relations.filter(edge=>uses(edge,key.key)).map(edge=>edge.id)]))
      else firstByKey.set(key.key,key)
    }
    for(const edge of relations){
      const gone=[...new Set([edge.from,edge.to,...edge.basis])].filter(key=>!firstByKey.has(key))
      if(gone.length)
        gaps.push(gap('MISSING_ENDPOINT',edge.sourceId,`relations[${edge.index}]`,`no record for ${gone.join(', ')}`,[edge.id]))
    }

    // NAVIGATION.tsv is an index back into the tables. Both directions are compared whenever it could be read.
    if(navigation){
      const listed=new Set<string>()
      for(const [row,entry] of navigation.entries()){
        const id=`${entry.file}#relations[${entry.index}]`,edge=relations.find(item=>item.id===id)
        listed.add(id)
        const differs=edge?(['from','predicate','to','when','qualification','basis'] as const)
          .filter(field=>JSON.stringify(edge[field])!==JSON.stringify(entry[field])):['relation']
        if(differs.length)
          gaps.push(gap('NAVIGATION_MISMATCH','NAVIGATION.tsv',`[${row}]`,
            `${id}: ${edge?differs.join(', ')+' differ from the table':'no such relation in the tables'}`,edge?[edge.id]:[]))
      }
      for(const edge of relations)
        if(!listed.has(edge.id))
          gaps.push(gap('NAVIGATION_MISMATCH',edge.sourceId,`relations[${edge.index}]`,'not listed in NAVIGATION.tsv',[edge.id]))
    }

    // The reverse usage index: import source, reference key and document blob each name the items that depend on them.
    const bySource:Record<string,string[]>=Object.create(null)
    const byKey:Record<string,string[]>=Object.create(null)
    const byBlob:Record<string,string[]>=Object.create(null)
    const add=(index:Record<string,string[]>,key:string,id:string):void=>{(index[key]??=[]).push(id)}
    for(const node of nodes)add(bySource,node.sourceId,node.id)
    for(const key of keys){add(bySource,key.sourceId,key.id);add(byKey,key.key,key.id);add(byBlob,key.source.blob,key.id)}
    for(const edge of relations){
      add(bySource,edge.sourceId,edge.id)
      for(const key of new Set([edge.from,edge.to,...edge.basis]))add(byKey,key,edge.id)
    }
    for(const chapter of chapters){add(bySource,chapter.sourceId,chapter.id);add(byBlob,chapter.source.blob,chapter.id)}
    for(const title of titles){add(bySource,title.sourceId,title.id);add(byBlob,title.source.blob,title.id)}
    for(const record of checked.records)for(const id of bySource[record.id]??[])add(byBlob,record.blob,id)

    const completeness:Completeness=gaps.length?{status:'partial',gaps}:{status:'complete'}
    // A changed source puts every item of that source up for re-check, plus every edge that uses one of its keys.
    const expand=(direct:readonly string[]):string[]=>{
      const items=[...direct],seen=new Set(direct)
      const keyIds=new Set(keys.filter(key=>seen.has(key.id)).map(key=>key.key))
      for(const edge of relations)
        if(!seen.has(edge.id)&&[edge.from,edge.to,...edge.basis].some(key=>keyIds.has(key))){items.push(edge.id);seen.add(edge.id)}
      return items
    }
    const affectedBy=(target:AffectedTarget):Affected=>{
      const direct=target.kind==='source'?bySource[target.sourceId]??[]:target.kind==='key'?byKey[target.key]??[]:byBlob[target.blob]??[]
      const items=expand(direct)
      if(completeness.status==='complete')return {status:'known',items}
      const codes=[...new Set(completeness.gaps.map(item=>item.code))].join(', ')
      return {status:'unknown',reason:`the inventory is incomplete (${codes}); more may be affected`,items}
    }
    for(const item of gaps)if(item.code==='SOURCE_DRIFT')item.affected=bySource[item.sourceId]??[]

    const vNodes=verifiedOnly(nodes),vKeys=verifiedOnly(keys),vRelations=verifiedOnly(relations)
    const vChapters=verifiedOnly(chapters),vTitles=verifiedOnly(titles)
    const inventory:Inventory={
      sourceDigest,completeness,sources:checked.records,historical:nodes,keys,relations,chapters,titles,
      counts:{
        historical:count(vNodes.map(node=>node.route)),
        triples:vNodes.filter(node=>node.subject!==''&&node.predicate!==''&&node.object!=='').length,
        keys:vKeys.length,relations:vRelations.length,chapters:vChapters.length,titles:vTitles.length,
        qualifications:count([...vKeys,...vRelations,...vChapters].map(item=>item.qualification)),
      },
      unverified:{historical:nodes.length-vNodes.length,keys:keys.length-vKeys.length,relations:relations.length-vRelations.length,
        chapters:chapters.length-vChapters.length,titles:titles.length-vTitles.length},
    }
    return {inventory,reverseIndex:{bySource,byKey,byBlob,affectedBy}}
  })
}
