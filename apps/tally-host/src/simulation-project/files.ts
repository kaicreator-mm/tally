// Static validation of the whitelisted project files before anything is written to disk or committed.
// This is the connect-src / CSP gate of the rehearsal: the project is a pure local static page, so any
// network reach, code evaluation or external origin in the model's output is a hard rejection.
import {Buffer} from 'node:buffer'
import {ALL_FILES,REQUIRED_FILES,MAX_FILE_BYTES,MAX_TOTAL_BYTES,sha256} from './envelopes.ts'
import type {BuiltFile} from './types.ts'

export type FileCheck={ok:boolean,reasons:string[],files:BuiltFile[]}

const NETWORK_RE=/\b(?:fetch\s*\(|XMLHttpRequest|WebSocket|EventSource|navigator\.sendBeacon|import\s*\(|document\.write|new\s+Function\s*\(|\beval\s*\(|Worker\s*\()/
const EXTERNAL_RE=/from\s*["']\s*(?:https?:)?\/\/|import\s*["']\s*(?:https?:)?\/\//

type Attr={name:string,value:string}
function metaTags(html:string){
 const tags:Attr[][]=[]
 for(const m of html.matchAll(/<meta\b([^>]*)>/gi)){
  const attrs:Attr[]=[]
  for(const a of String(m[1]).matchAll(/([a-zA-Z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)){
   attrs.push({name:a[1]!.toLowerCase(),value:(a[2]??a[3]??a[4]??'')})
  }
  tags.push(attrs)
 }
 return tags
}
function checkCspMeta(html:string,reasons:string[]){
 const csp=metaTags(html).map(attrs=>{
  const equiv=attrs.find(a=>a.name==='http-equiv')
  return equiv&&equiv.value.trim().toLowerCase()==='content-security-policy'
    ?attrs.find(a=>a.name==='content')?.value??null:null
 }).find(v=>v!==null&&v!==undefined)
 if(csp===undefined||csp===null){reasons.push('CSP_META_MISSING');return}
 const directives=new Map<string,string[]>()
 for(const part of csp.split(';')){
  const tokens=part.trim().split(/\s+/).filter(Boolean)
  if(tokens.length===0)continue
  directives.set(tokens[0]!.toLowerCase(),tokens.slice(1))
 }
 const bare=(t:string)=>t.replace(/^'/,'').replace(/'$/,'').toLowerCase()
 const def=directives.get('default-src')
 if(!def||!def.some(t=>bare(t)==='self'))reasons.push('CSP_DEFAULT_SRC_NOT_SELF')
 const connect=directives.get('connect-src')
 if(!connect||!connect.some(t=>bare(t)==='none'))reasons.push('CSP_CONNECT_SRC_NOT_NONE')
 for(const [dir,tokens] of directives){
  for(const t of tokens){
   const b=bare(t)
   if(b==='unsafe-inline'||b==='unsafe-eval')reasons.push('CSP_UNSAFE_'+dir.toUpperCase()+':'+t)
   if(/^(?:data|https?):$/.test(b))reasons.push('CSP_REMOTE_SCHEME_'+dir.toUpperCase()+':'+t)
  }
 }
}
function checkIndexHtml(text:string,reasons:string[]){
 checkCspMeta(text,reasons)
 for(const m of text.matchAll(/\b(?:src|href|action|poster|srcdoc)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)){
  const v=(m[1]??m[2]??'').trim().toLowerCase()
  if(/^(?:https?:)?\/\//.test(v)||/^(?:data|javascript|blob):/.test(v))reasons.push('EXTERNAL_REF:'+v.slice(0,60))
 }
 if(/\son[a-z]+\s*=/i.test(text))reasons.push('INLINE_EVENT_HANDLER')
 if(/<iframe|<object|<embed|<base\b/i.test(text))reasons.push('FORBIDDEN_TAG')
 for(const m of text.matchAll(/<script\b([^>]*)>/gi)){
  const attrs=String(m[1]??'')
  const src=/src\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs)
  const type=/type\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs)
  if(!src){reasons.push('INLINE_SCRIPT');continue}
  const value=(src[1]??src[2]??'').trim()
  if(!['app.js','csv.js'].includes(value))reasons.push('SCRIPT_SRC_NOT_ALLOWED:'+value)
  if(!type||(type[1]??type[2]??'').trim().toLowerCase()!=='module')reasons.push('SCRIPT_NOT_MODULE:'+value)
 }
}
function checkAppJs(text:string,reasons:string[]){
 if(NETWORK_RE.test(text))reasons.push('APP_NETWORK_OR_EVAL')
 if(EXTERNAL_RE.test(text))reasons.push('APP_EXTERNAL_IMPORT')
 if(/<\/?script/i.test(text))reasons.push('APP_SCRIPT_TAGS')
}
function checkCsvJs(text:string,reasons:string[]){
 if(/\bimport\b/.test(text))reasons.push('CSVJS_HAS_IMPORT')
 if(!/export\s+(?:async\s+)?(?:function|const|let|var)\s+ordersToCsv\b/.test(text))reasons.push('CSVJS_EXPORT_MISSING')
 if(NETWORK_RE.test(text))reasons.push('CSVJS_NETWORK_OR_EVAL')
}
const TEST_IMPORTS=['node:test','node:assert','node:assert/strict','./csv.js']
function checkCsvTest(text:string,reasons:string[]){
 const specs:string[]=[]
 for(const m of text.matchAll(/import\s+(?:[\w*\s{},$]+\s+from\s+)?["']([^"']+)["']/g))specs.push(m[1]??'')
 for(const m of text.matchAll(/import\s*\(\s*["']([^"']+)["']\s*\)/g))specs.push(m[1]??'')
 for(const m of text.matchAll(/\brequire\s*\(\s*["']([^"']+)["']\s*\)/g))specs.push(m[1]??'')
 for(const s of specs)if(!TEST_IMPORTS.includes(s))reasons.push('TEST_IMPORT_NOT_ALLOWED:'+s)
 if(!/\b(?:test|it)\s*\(/.test(text))reasons.push('TEST_REGISTERS_NOTHING')
 if(NETWORK_RE.test(text))reasons.push('TEST_NETWORK_OR_EVAL')
 if(/createRequire|child_process|node:fs|node:path|node:child_process|node:net|node:http/.test(text))reasons.push('TEST_NODE_ACCESS')
}
function checkStyles(text:string,reasons:string[]){
 if(/@import/i.test(text))reasons.push('CSS_IMPORT')
 if(/url\s*\(\s*["']?\s*(?:https?:)?\/\//i.test(text))reasons.push('CSS_REMOTE_URL')
 if(/url\s*\(\s*["']?\s*data:/i.test(text))reasons.push('CSS_DATA_URL')
}

const PER_FILE:Record<string,(text:string,reasons:string[])=>void>={
 'index.html':checkIndexHtml,
 'styles.css':checkStyles,
 'app.js':checkAppJs,
 'csv.js':checkCsvJs,
 'csv.test.mjs':checkCsvTest,
 'README.md':()=>{},
}

// Full gate: whitelist equality (this alone kills traversal, backslashes, absolute paths, case
// tricks and any extra file), size limits, NUL-free text, then per-file content rules.
export function validateProjectFiles(files:Record<string,string>):FileCheck{
 const reasons:string[]=[]
 const built:BuiltFile[]=[]
 let total=0
 for(const name of Object.keys(files)){
  if(!ALL_FILES.includes(name))reasons.push('FILE_NOT_WHITELISTED:'+name)
 }
 for(const name of REQUIRED_FILES)if(!Object.hasOwn(files,name))reasons.push('FILE_MISSING:'+name)
 if(reasons.length)return {ok:false,reasons,files:[]}
 for(const name of ALL_FILES){
  if(!Object.hasOwn(files,name))continue
  const text=files[name]!
  const bytes=Buffer.byteLength(text,'utf8')
  if(bytes>MAX_FILE_BYTES){reasons.push('FILE_TOO_LARGE:'+name);continue}
  if(text.includes('\0')){reasons.push('FILE_HAS_NUL:'+name);continue}
  total+=bytes
  PER_FILE[name]!(text,reasons)
  built.push({path:name,sha256:sha256(Buffer.from(text,'utf8')),bytes})
 }
 if(total>MAX_TOTAL_BYTES)reasons.push('FILES_TOTAL_TOO_LARGE')
 if(reasons.length)return {ok:false,reasons,files:[]}
 built.sort((a,b)=>a.path<b.path?-1:1)
 return {ok:true,reasons:[],files:built}
}
