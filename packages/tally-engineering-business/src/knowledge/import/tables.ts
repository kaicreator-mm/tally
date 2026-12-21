// The thirteen consumption tables as data: five reference tables (keys, relations) and eight chapter
// files (chapters, titles). Rows keep their qualification text and file location. Nothing here turns an
// advisory reference, a candidate navigation or a discovery route into a rule: a row that claims more
// is reported, held for review, and keeps its place so that nothing disappears.
import {ADVISORY,CANDIDATE_NAVIGATION,DISCOVERY,Bad,gap,need,natural,place,record,str,strings,where} from './model.ts'
import type {ChapterEntry,Gap,NavigationEdge,ReferenceRecord,TitleEntry} from './model.ts'

const locatorOf=(name:string,index:number):string=>`${name}[${index}]`
const idOf=(sourceId:string,locator:string):string=>`${sourceId}#${locator}`

// Read every row of a list. A row that cannot be read is reported at its index; the other rows are kept.
function each(list:unknown,sourceId:string,name:string,gaps:Gap[],read:(row:unknown,index:number,locator:string)=>void):void{
  if(!Array.isArray(list)){gaps.push(gap('MALFORMED',sourceId,name,'must be an array',[]));return}
  list.forEach((row:unknown,index:number)=>{
    const locator=locatorOf(name,index)
    try{read(row,index,locator)}
    catch(e){
      if(!(e instanceof Bad))throw e
      gaps.push(gap('MALFORMED',sourceId,locator,e.message,[idOf(sourceId,locator)]))
    }
  })
}

export function parseTable(data:unknown,sourceId:string,verified:boolean):{keys:ReferenceRecord[],relations:NavigationEdge[],gaps:Gap[]}{
  const top=record(data)
  const keys:ReferenceRecord[]=[],relations:NavigationEdge[]=[],gaps:Gap[]=[]
  // The five tables carry no mandatory rule. One that appears is counted and left out of the inventory.
  const rules=Array.isArray(top.rules)?top.rules.length:top.rules===undefined?0:1
  if(rules)gaps.push(gap('RULE_PRESENT',sourceId,'rules',`${rules} rule(s) present; rules are not imported`,[]))
  each(top.records,sourceId,'records',gaps,(row,index,locator)=>{
    const o=record(row),id=idOf(sourceId,locator),qualification=str(o.qualification,'qualification')
    const held=qualification!==ADVISORY
    if(held)gaps.push(gap('QUALIFICATION_ESCALATION',sourceId,locator,`a reference whose qualification is ${qualification}`,[id]))
    keys.push({id,sourceId,index,key:str(o.key,'key'),identityKind:str(o.identityKind,'identityKind'),owner:str(o.owner,'owner'),
      kind:str(o.kind,'kind'),source:where(o.source),purpose:str(o.purpose,'purpose'),when:str(o.when,'when'),
      materialFacts:str(o.materialFacts,'materialFacts'),counterexampleOrLimit:str(o.counterexampleOrLimit,'counterexampleOrLimit'),
      qualification,standing:held?'quarantined':'advisory',verified})
  })
  each(top.relations,sourceId,'relations',gaps,(row,index,locator)=>{
    const o=record(row),id=idOf(sourceId,locator),qualification=str(o.qualification,'qualification')
    const held=qualification!==CANDIDATE_NAVIGATION
    if(held)gaps.push(gap('QUALIFICATION_ESCALATION',sourceId,locator,`a navigation whose qualification is ${qualification}`,[id]))
    relations.push({id,sourceId,index,from:str(o.from,'from'),predicate:str(o.predicate,'predicate'),to:str(o.to,'to'),
      when:str(o.when,'when'),qualification,basis:strings(o.basis,'basis'),standing:held?'quarantined':'navigation',verified})
  })
  return {keys,relations,gaps}
}

export function parseChapters(data:unknown,sourceId:string,verified:boolean):{chapters:ChapterEntry[],titles:TitleEntry[],gaps:Gap[]}{
  const top=record(data)
  const chapters:ChapterEntry[]=[],titles:TitleEntry[]=[],gaps:Gap[]=[]
  each(top.entries,sourceId,'entries',gaps,(row,index,locator)=>{
    const o=record(row),id=idOf(sourceId,locator),qualification=str(o.qualification,'qualification')
    const held=qualification!==DISCOVERY
    if(held)gaps.push(gap('QUALIFICATION_ESCALATION',sourceId,locator,`a chapter whose qualification is ${qualification}`,[id]))
    const source=place(o.source),headings:unknown=o.headings
    need(Array.isArray(headings)&&headings.length>0,'headings must be a non-empty array')
    const chapter:ChapterEntry={id,sourceId,index,chapter:str(o.chapter,'chapter'),title:str(o.title,'title'),
      ownersFromIndex:strings(o.ownersFromIndex,'ownersFromIndex'),routeLabel:str(o.routeLabel,'routeLabel'),
      indexLine:natural(o.indexLine,'indexLine'),source,qualification,standing:held?'quarantined':'discovery',verified,titles:[]}
    headings.forEach((heading:unknown,position:number)=>{
      const h=record(heading),titleId=`${id}.headings[${position}]`
      chapter.titles.push(titleId)
      titles.push({id:titleId,chapterId:id,sourceId,chapter:chapter.chapter,line:natural(h.line,'line'),heading:str(h.heading,'heading'),
        source,standing:held?'quarantined':'discovery',verified})
    })
    chapters.push(chapter)
  })
  return {chapters,titles,gaps}
}
