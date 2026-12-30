import {check,record} from './graph.mjs'
import {validateFields} from './fields.mjs'

const bounds={type:'object',properties:{
  format:{type:'string',enum:['text','markdown']},
  maxBytes:{type:'integer',min:1,max:16777216},
  maxBlocks:{type:'integer',min:1,max:50000}
}}

// Consume a File.read stream or any iterable of UTF-8 byte chunks.
// Keep source lines instead of rendering or executing Markdown.
export async function documentBlocks(chunks,options){
  check(options===undefined||record(options),'OPTIONS')
  check(Object.keys(options??{}).every(key=>['format','parser','maxBytes','maxBlocks'].includes(key)),'OPTIONS')
  const {format='text',parser,maxBytes=4194304,maxBlocks=4096}=options??{}
  validateFields(bounds,{format,maxBytes,maxBlocks})
  if(format==='markdown')check(typeof parser?.parse==='function','PARSER')
  const decoder=new TextDecoder('utf-8',{fatal:true})
  let size=0,text=''
  for await(const chunk of chunks){
    check(chunk instanceof Uint8Array,'CHUNK')
    size+=chunk.byteLength
    check(size<=maxBytes,'LIMIT')
    text+=decoder.decode(chunk,{stream:true})
  }
  text=(text+decoder.decode()).replace(/\r\n?/g,'\n')
  check(!text.includes('\0'),'BINARY')
  const lines=text.split('\n'),blocks=[]
  function add(kind,start,end){
    check(Number.isInteger(start)&&Number.isInteger(end)&&start>=1&&start<=end&&end<=lines.length,'POSITION')
    check(blocks.length<maxBlocks,'LIMIT')
    blocks.push({kind,start,end,text:lines.slice(start-1,end).join('\n')})
  }
  if(format==='text'){
    let start=0
    for(let i=0;i<=lines.length;i++){
      if(lines[i]?.trim()){if(!start)start=i+1}
      else if(start){add('paragraph',start,i);start=0}
    }
  }else{
    const walker=parser.parse(text).walker()
    const kinds=new Set(['heading','paragraph','code_block','html_block','thematic_break'])
    for(let event; (event=walker.next());){
      const {node,entering}=event
      if(entering&&kinds.has(node.type))add(node.type,node.sourcepos[0][0],node.sourcepos[1][0])
    }
  }
  return blocks
}
