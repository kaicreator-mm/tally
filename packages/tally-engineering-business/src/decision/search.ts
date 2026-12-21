// What this module reads from a K02 search: the hits, the limit each source attaches to its hit, and
// whether the search was complete. K02 returns more; nothing here depends on it.
import {list,only,record,refuse} from './values.ts'

export type Place={path:string,blob:string,lines?:[number,number]}
export type Hit={id:string,verified:boolean,standing:string,text:string,key?:string,source?:Place}
export type Limit={forHit:string,text:string,source?:Place}
export type Facts={hits:Hit[],counterexamples:Limit[],complete:boolean}

const TOP=['hits','counterexamples','complete','visited','truncations','inventory']
const LIMIT=['forHit','text','source']

function place(x:unknown,path:string):Place{
  const o=only(x,['path','blob','lines'],path)
  refuse(typeof o.path==='string'&&typeof o.blob==='string',path)
  const found:Place={path:o.path as string,blob:o.blob as string}
  if(Object.hasOwn(o,'lines')){
    const lines=o.lines
    refuse(Array.isArray(lines)&&lines.length===2&&lines.every(n=>Number.isSafeInteger(n)&&n>=1),path+'.lines')
    found.lines=[lines[0] as number,lines[1] as number]
  }
  return found
}
// The fields this module reads are checked. The other fields of a hit are K02's and are left alone.
function hit(x:unknown,path:string):Hit{
  const o=record(x,path)
  refuse(typeof o.id==='string'&&o.id!==''&&typeof o.verified==='boolean'&&typeof o.standing==='string'
    &&typeof o.text==='string',path)
  const found:Hit={id:o.id as string,verified:o.verified as boolean,standing:o.standing as string,text:o.text as string}
  if(o.key!==undefined){
    refuse(typeof o.key==='string'&&o.key!=='',path+'.key')
    found.key=o.key as string
  }
  if(o.source!==undefined)found.source=place(o.source,path+'.source')
  return found
}
export function parseLimit(x:unknown,path:string):Limit{
  const o=only(x,LIMIT,path)
  refuse(typeof o.forHit==='string'&&o.forHit!==''&&typeof o.text==='string',path)
  const found:Limit={forHit:o.forHit as string,text:o.text as string}
  if(o.source!==undefined)found.source=place(o.source,path+'.source')
  return found
}

export function parseFacts(x:unknown,root='facts'):Facts{
  const o=only(x,TOP,root)
  const hits=list(o.hits,2000,`${root}.hits`).map((item,at)=>hit(item,`${root}.hits[${at}]`))
  const counterexamples=list(o.counterexamples,2000,`${root}.counterexamples`)
    .map((item,at)=>parseLimit(item,`${root}.counterexamples[${at}]`))
  refuse(typeof o.complete==='boolean',`${root}.complete`)
  return {hits,counterexamples,complete:o.complete as boolean}
}
