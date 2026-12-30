import {useEffect,useState} from 'react'
import {documentBlocks} from '../../../elements/r106/core/document.mjs'

// Keep the plain text fallback during parsing, and render no supplied markup.
function Paragraphs({text}:{text:string}){
 const [blocks,set]=useState<{start:number,text:string}[]>([])
 useEffect(()=>{
  let live=true
  documentBlocks([new TextEncoder().encode(text)]).then(rows=>{if(live)set(rows)},()=>{})
  return ()=>{live=false}
 },[text])
 return blocks.length?<>{blocks.map(b=><p key={b.start}>{b.text}</p>)}</>:<p>{text}</p>
}
export function Brief({entries}:{entries:{label:string,value:string}[]}){
 return <dl className="ux-brief">{entries.map(({label,value})=>
  <div key={label}><dt>{label}</dt><dd><Paragraphs key={value} text={value}/></dd></div>
 )}</dl>
}
