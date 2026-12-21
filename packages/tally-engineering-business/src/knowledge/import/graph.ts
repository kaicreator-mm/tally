// The two graph projections of L2_KNOWLEDGE_CONVERSION §1, read line by line. A row that cannot be read
// is reported at its position and skipped. The five reference tables are read in tables.ts.
import {Bad,ROUTE_OF_TYPE,ROUTES,STANDING_OF_ROUTE,gap,need} from './model.ts'
import type {Gap,HistoricalNode,Route,Standing} from './model.ts'

type Cells9=[string,string,string,string,string,string,string,string,string]
type Cells8=[string,string,string,string,string,string,string,string]

// Lines after the header, or null when the header is not the projection's. The trailing empty line is dropped.
function rows(text:string,header:string):string[]|null{
  const lines=text.split('\n')
  return lines[0]===header?lines.slice(1,lines.at(-1)===''?-1:undefined):null
}

export function parseHistorical(text:string,sourceId:string,verified:boolean):{nodes:HistoricalNode[],gaps:Gap[]}|null{
  const lines=rows(text,'index\tid\ttype\troute\tlifecycle\treview\tsubject\tpredicate\tobject')
  if(!lines)return null
  const nodes:HistoricalNode[]=[],gaps:Gap[]=[]
  lines.forEach((line,row)=>{
    const locator=`[${row}]`,id=`${sourceId}#${locator}`
    try {
      const cells=line.split('\t')
      need(cells.length===9,`expected 9 cells, got ${cells.length}`)
      const [index,nodeId,type,route,lifecycle,review,subject,predicate,object]=cells as unknown as Cells9
      need(index===String(row),`index ${index} is not the row position ${row}`)
      need(nodeId.trim()!=='',`id is not set`)
      need(ROUTE_OF_TYPE[type]!==undefined,`unknown type ${type}`)
      need((ROUTES as readonly string[]).includes(route),`unknown route ${route}`)
      const triple=[subject,predicate,object]
      need(type==='RelationshipAssertion'?triple.every(cell=>cell!==''):triple.every(cell=>cell===''),
        type==='RelationshipAssertion'?'a relationship assertion needs subject, predicate and object':'only a relationship assertion carries a triple')
      const mismatch=route!==ROUTE_OF_TYPE[type]
      const pending=review==='PENDING'
      // A claim stays under review whatever its row says. A row that disagrees with its type is held the same way.
      if(type==='KnowledgeClaim'&&!pending)
        gaps.push(gap('PENDING_ESCALATION',sourceId,locator,`a claim whose review is ${review===''?'not given':review}`,[id]))
      if(mismatch)
        gaps.push(gap('TYPE_ROUTE_MISMATCH',sourceId,locator,`type ${type} is disposed as ${ROUTE_OF_TYPE[type]}, the row says ${route}`,[id]))
      const standing:Standing=mismatch||pending||type==='KnowledgeClaim'?'quarantined':STANDING_OF_ROUTE[route as Route]
      nodes.push({id,sourceId,index:row,nodeId,type,route,lifecycle,review,subject,predicate,object,standing,verified})
    } catch(e) {
      if(!(e instanceof Bad))throw e
      gaps.push(gap('MALFORMED',sourceId,locator,e.message,[id]))
    }
  })
  return {nodes,gaps}
}

export type NavRow={file:string,index:number,from:string,predicate:string,to:string,when:string,qualification:string,basis:string[]}

// NAVIGATION.tsv is an index back into the five tables: file, zero-based relations[index], endpoints, condition, basis.
export function parseNavigation(text:string,sourceId:string):{rows:NavRow[],gaps:Gap[]}|null{
  const lines=rows(text,'file\tindex\tfrom\tpredicate\tto\twhen\tqualification\tbasis')
  if(!lines)return null
  const nav:NavRow[]=[],gaps:Gap[]=[]
  lines.forEach((line,row)=>{
    const locator=`[${row}]`
    try {
      const cells=line.split('\t')
      need(cells.length===8,`expected 8 cells, got ${cells.length}`)
      const [file,index,from,predicate,to,when,qualification,basis]=cells as unknown as Cells8
      need(/^\d+$/.test(index),`index ${index} is not a position`)
      let list:unknown=null
      try{list=JSON.parse(basis)}catch{/* reported below */}
      need(Array.isArray(list)&&list.every(item=>typeof item==='string'),'basis must be a JSON array of keys')
      nav.push({file,index:Number(index),from,predicate,to,when,qualification,basis:list as string[]})
    } catch(e) {
      if(!(e instanceof Bad))throw e
      gaps.push(gap('MALFORMED',sourceId,locator,e.message,[]))
    }
  })
  return {rows:nav,gaps}
}
