// Envelope parsing for model replies. The model must answer with one JSON document; the host parses,
// validates schema and size limits and computes digests. Keys that smell like self-assessment
// (status/passed/verdict and friends) are deliberately never read: a model cannot grade itself here.
import {createHash} from 'node:crypto'
import type {AcceptanceItem,SpecEnvelope} from './types.ts'

export const MAX_REPLY_BYTES=1024*1024
export const MAX_SPEC_BYTES=64*1024
export const MAX_ACCEPTANCE_ITEMS=24
export const MAX_ITEM_CHARS=2000
export const MAX_FILE_BYTES=256*1024
export const MAX_TOTAL_BYTES=1024*1024
export const SPEC_SECTIONS=['## 需求','## 架构','## 验收'] as const
// Exactly the files a model may hand back. Flat names only: any other key (traversal, absolute
// paths, backslashes, case tricks, extra files) is rejected by strict string equality.
export const REQUIRED_FILES=['index.html','styles.css','app.js','csv.js','csv.test.mjs'] as const
export const OPTIONAL_FILES=['README.md'] as const
export const ALL_FILES=[...REQUIRED_FILES,...OPTIONAL_FILES] as readonly string[]
export const SITE_FILES=['index.html','styles.css','app.js','csv.js'] as const

export function sha256(data:Buffer|string):string{
 return createHash('sha256').update(data).digest('hex')
}
// Canonical JSON for manifests and digests: sorted keys, stable across runs.
export function stableStringify(value:unknown):string{
 const walk=(v:unknown):unknown=>{
  if(Array.isArray(v))return v.map(walk)
  if(v&&typeof v==='object'){
   const out:Record<string,unknown>={}
   for(const k of Object.keys(v as Record<string,unknown>).sort())out[k]=walk((v as Record<string,unknown>)[k])
   return out
  }
  return v
 }
 return JSON.stringify(walk(value))
}

export type Parsed<T>={ok:true,value:T}|{ok:false,reasons:string[]}

const CONTROL=/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/
// Anything that reads like the model grading itself. We do not even look at these keys.
const BANNED=['status','state','passed','pass','failed','fail','verdict','result','score','success','ok']
const bannedKey=(obj:object)=>Object.keys(obj).some(k=>BANNED.includes(k.toLowerCase())||['__proto__','constructor','prototype'].includes(k))

function plain(value:unknown,maxChars:number):value is string{
 return typeof value==='string'&&value.length<=maxChars&&!CONTROL.test(value)
}

// Accept ```json fenced or bare JSON, nothing else.
export function stripFence(text:string):string{
 const t=text.trim()
 const m=/^```[a-zA-Z0-9_-]*\s*\n([\s\S]*?)\n?```$/.exec(t)
 return m&&typeof m[1]==='string'?m[1].trim():t
}
function jsonObject(raw:string):{ok:true,value:Record<string,unknown>}|{ok:false,reasons:string[]}{
 if(Buffer.byteLength(raw,'utf8')>MAX_REPLY_BYTES)return {ok:false,reasons:['REPLY_TOO_LARGE']}
 let value:unknown
 try{value=JSON.parse(stripFence(raw))}catch(err){return {ok:false,reasons:['ENVELOPE_NOT_JSON:'+(err instanceof Error?err.message:'parse')]}}
 if(!value||typeof value!=='object'||Array.isArray(value))return {ok:false,reasons:['ENVELOPE_NOT_OBJECT']}
 const obj=value as Record<string,unknown>
 if(bannedKey(obj))return {ok:false,reasons:['ENVELOPE_CARRIES_SELF_VERDICT']}
 return {ok:true,value:obj}
}

// SPEC envelope: {markdown, acceptance:[{id,title,detail}]}. Extra keys are ignored, not obeyed.
export function parseSpecEnvelope(raw:string,sections:readonly string[]=SPEC_SECTIONS):Parsed<SpecEnvelope>{
 const reasons:string[]=[]
 const box=jsonObject(raw)
 if(!box.ok)return box
 const {markdown,acceptance}=box.value
 if(!plain(markdown,MAX_SPEC_BYTES)){reasons.push('SPEC_MARKDOWN_MISSING_OR_OVERSIZE')}
 else{
  for(const s of sections)if(!markdown.includes(s))reasons.push('SPEC_SECTION_MISSING:'+s)
  if(!/^#{1,6}\s/m.test(markdown))reasons.push('SPEC_HAS_NO_HEADINGS')
 }
 const items:AcceptanceItem[]=[]
 if(!Array.isArray(acceptance)||acceptance.length<1){reasons.push('ACCEPTANCE_NOT_A_LIST')}
 else if(acceptance.length>MAX_ACCEPTANCE_ITEMS)reasons.push('ACCEPTANCE_TOO_MANY:'+String(acceptance.length))
 else{
  const ids=new Set<string>()
  for(const item of acceptance){
   if(!item||typeof item!=='object'||Array.isArray(item)||bannedKey(item)){reasons.push('ACCEPTANCE_ITEM_BAD_SHAPE');continue}
   const it=item as Record<string,unknown>
   const keys=Object.keys(it).sort()
   if(keys.join(',')!=='detail,id,title'){reasons.push('ACCEPTANCE_ITEM_BAD_KEYS:'+keys.join('|'));continue}
   const id=it.id,title=it.title,detail=it.detail
   if(typeof id!=='string'||!/^TS-\d{2,4}$/.test(id)){reasons.push('ACCEPTANCE_ID_BAD:'+JSON.stringify(id));continue}
   if(ids.has(id)){reasons.push('ACCEPTANCE_ID_DUPLICATE:'+id);continue}
   ids.add(id)
   if(!plain(title,200)||title.trim()===''){reasons.push('ACCEPTANCE_TITLE_BAD:'+id);continue}
   if(typeof detail!=='string'||detail.length>MAX_ITEM_CHARS){reasons.push('ACCEPTANCE_DETAIL_BAD:'+id);continue}
   items.push({id,title,detail})
  }
  if(items.length!==acceptance.length)reasons.push('ACCEPTANCE_INCOMPLETE')
 }
 if(reasons.length)return {ok:false,reasons}
 return {ok:true,value:{markdown:markdown as string,acceptance:items}}
}

// BUILD envelope: {files:{<whitelisted name>:<text>}}. Path safety is strict string equality against
// the whitelist; sizes are bounded per file and in total; contents must be NUL-free text.
export function parseImplEnvelope(raw:string):Parsed<{files:Record<string,string>}>{
 const box=jsonObject(raw)
 if(!box.ok)return box
 const files=box.value.files
 if(!files||typeof files!=='object'||Array.isArray(files))return {ok:false,reasons:['FILES_NOT_AN_OBJECT']}
 const obj=files as Record<string,unknown>
 const reasons2:string[]=[]
 const out:Record<string,string>={}
 let total=0
 for(const [name,content] of Object.entries(obj)){
  if(!ALL_FILES.includes(name)){reasons2.push('FILE_NOT_WHITELISTED:'+name);continue}
  if(typeof content!=='string'){reasons2.push('FILE_NOT_TEXT:'+name);continue}
  const bytes=Buffer.byteLength(content,'utf8')
  if(bytes>MAX_FILE_BYTES){reasons2.push('FILE_TOO_LARGE:'+name);continue}
  if(content.includes('\0')){reasons2.push('FILE_HAS_NUL:'+name);continue}
  if(content.length===0){reasons2.push('FILE_EMPTY:'+name);continue}
  total+=bytes
  out[name]=content
 }
 if(total>MAX_TOTAL_BYTES)reasons2.push('FILES_TOTAL_TOO_LARGE')
 for(const name of REQUIRED_FILES)if(!Object.hasOwn(out,name))reasons2.push('FILE_MISSING:'+name)
 const all=[...reasons2]
 if(all.length)return {ok:false,reasons:all}
 return {ok:true,value:{files:out}}
}
