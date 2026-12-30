// Reproduce a browser-only snapshot from a local upstream Git checkout.
import {execFileSync} from 'node:child_process'
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {dirname,join} from 'node:path'
import assert from 'node:assert/strict'
const commit='7901d1d765310d78b94c4691b84f06d847528616'
const out='apps/tally-web/src/elements/r107'
const read=p=>execFileSync('git',['-C',process.argv[2],'show',commit+':'+p],{encoding:'utf8'})
const sha256={}
function write(name,body){
 const path=join(out,name)
 mkdirSync(dirname(path),{recursive:true})
 writeFileSync(path,body)
 sha256[name]=createHash('sha256').update(body).digest('hex')
}
for(const file of ['core/fields','core/graph','core/localization','core/config','core/scope','core/kv','core/document','ui/lifecycle','ui/shared','ui/progress','ui/graph']){
 const src=read('packages/'+file+'.mjs')
 write(file+'.mjs',src.replace('@kaicreator/de-core/fields','../core/fields.mjs'))
}
const meta=new Map()
for(const [layer,groups] of Object.entries(JSON.parse(read('docs/r10/groups.json')))){
 for(const [family,,description,ids] of groups)for(const id of ids){
  assert(!meta.has(id),id)
  meta.set(id,{layer,family,description})
 }
}
const rows=[]
for(const row of JSON.parse(read('packages/cli/index.json')).descriptors){
 const {id,aliases,symbol,package:pkg,packageVersion,subpath,inputs,outputs,use,runtime,effects}=row
 assert(meta.has(id),id)
 rows.push({id,aliases,symbol,package:pkg,packageVersion,subpath,inputs,outputs,use,runtime,effects,...meta.get(id)})
 meta.delete(id)
}
assert.equal(meta.size,0)
write('catalog.json',JSON.stringify(rows,null,2)+'\n')
// The existing browser projections are byte-identical. Verify before sharing them.
assert.equal(readFileSync('apps/tally-web/src/elements/r7/core/dag.mjs','utf8').replaceAll('\r\n','\n'),read('packages/core/dag.mjs'))
const shared='apps/tally-web/src/elements/r7/ui/index.mjs'
const projections=read('packages/ui/index.mjs')
assert.equal(readFileSync(shared,'utf8').replaceAll('\r\n','\n'),projections)
const collection=read("packages/ui/collection.mjs")
assert.equal(readFileSync("apps/tally-web/src/elements/r7/ui/collection.mjs","utf8").replaceAll("\r\n","\n"),collection)
const collectionSha256=createHash("sha256").update(collection).digest("hex")
const projectionsSha256=createHash('sha256').update(projections).digest('hex')
write('pin.json',JSON.stringify({repository:'kaicreator-mm/domain-elements',commit,count:rows.length,projectionsSha256,collectionSha256,sha256},null,2)+'\n')
