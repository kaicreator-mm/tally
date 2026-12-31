import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const commit='256af868685c7f1c97ff86e5ba825b3fc678d448'
const root='apps/tally-host/src/elements/r108/'
const read=path=>execFileSync('git',['-C',process.argv[2],'show',commit+':packages/'+path],{encoding:'utf8'})
assert.equal(read('file/index.mjs'),readFileSync(root+'../r8/file/index.mjs','utf8').replaceAll('\r\n','\n'))
const hashes={}
for(const name of ['core/graph','core/fields','core/scope','core/kv','core/config','core/record','core/search','exchange/manifest','artifact/index']){
 const path=name+'.mjs'
 const source=read(path).replace('@kaicreator/de-exchange/manifest','../exchange/manifest.mjs').replace('@kaicreator/de-file','../../r8/file/index.mjs')
 mkdirSync(root+name.split('/')[0],{recursive:true})
 writeFileSync(root+path,source)
 hashes[path]=createHash('sha256').update(source).digest('hex')
}
writeFileSync(root+'pin.json',JSON.stringify({repository:'kaicreator-mm/domain-elements',commit,hashes},null,2)+'\n')
