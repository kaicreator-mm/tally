// Shared helpers for the K01 tests. Fixtures are in-memory copies of the vendored sources;
// the files on disk are never edited.
import {readFileSync,readdirSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
export const pkg=join(dirname(fileURLToPath(import.meta.url)),'../../../../packages/tally-engineering-business')
export const sourcesDir=join(pkg,'src/knowledge/import/sources')
export const load=()=>import(pathToFileURL(join(pkg,'src/knowledge/import/index.ts')).href)
export const TABLES=['pilot-references.json','decision-references-r1.json','decision-references-r2.json','decision-references-r3.json','decision-references-r4.json']
export const CHAPTERS=[1,2,3,4,5,6,7,8].map(n=>'chapter-discovery-0'+n+'.json')
export const text=(bytes)=>new TextDecoder('utf-8',{fatal:true}).decode(bytes)
// Every vendored source as the importer's default reader would hand it over.
export const vendored=()=>readdirSync(sourcesDir).sort().map(id=>({id,bytes:new Uint8Array(readFileSync(join(sourcesDir,id)))}))
export const editJson=(sources,id,change)=>sources.map(s=>s.id!==id?s:{id,bytes:new TextEncoder().encode(JSON.stringify(change(JSON.parse(text(s.bytes))),null,1)+'\n')})
// Edit a TSV copy row by row. `change` receives the data rows only; the header and the trailing newline stay.
export const editLines=(sources,id,change)=>{
  const all=text(sources.find(s=>s.id===id).bytes).split('\n')
  const trailing=all.at(-1)===''?['']:[]
  const out=[all[0],...change(all.slice(1,trailing.length?-1:undefined)),...trailing]
  return sources.map(s=>s.id!==id?s:{id,bytes:new TextEncoder().encode(out.join('\n'))})
}
export const without=(sources,id)=>sources.filter(s=>s.id!==id)
// Split a TSV the plain way; independent of the importer on purpose.
export const tsv=(bytes)=>{const lines=text(bytes).split('\n');return lines.slice(1,lines.at(-1)===''?-1:undefined).map(l=>l.split('\t'))}
export const gapsOf=(inventory,code)=>inventory.completeness.status==='partial'?inventory.completeness.gaps.filter(g=>g.code===code):[]
export const recordId=(sources,id,key)=>{
  const at=JSON.parse(text(sources.find(s=>s.id===id).bytes)).records.findIndex(r=>r.key===key)
  return `${id}#records[${at}]`
}
