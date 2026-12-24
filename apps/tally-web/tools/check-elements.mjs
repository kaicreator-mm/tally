// Validate a local checkout of the pinned dependency without installing or executing it.
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import pin from '../src/elements/r3/pin.json' with {type:'json'}
const root=process.argv[2]
assert.ok(root,'Pass the path to a Domain Elements R3 checkout')
const local=name=>readFileSync(new URL('../src/elements/r3/'+name,import.meta.url))
for(const name of ['core','ui']){
 const bytes=readFileSync(join(root,'packages',name,'index.mjs'))
 assert.equal(createHash('sha256').update(bytes).digest('hex'),pin.sha256[name])
 assert.ok(bytes.equals(local(name+'.mjs')),name+' snapshot drift')
}
const entries=JSON.parse(readFileSync(join(root,'packages/cli/catalog.json'),'utf8')).entries
const registry=readFileSync(join(root,'packages/cli/registry.mjs'),'utf8')
assert.equal(local('search.mjs').toString().split('\n').slice(1).join('\n'),registry.slice(registry.indexOf('const tokens ='),registry.indexOf('export function plan(')))
const fields=['id','package','version','symbol','browser','summary','terms','capabilities','inputContract','outputContract','avoid','maturity','skill']
const index=entries.map(e=>Object.fromEntries(fields.filter(k=>k in e).map(k=>[k,e[k]])))
assert.deepEqual(index,JSON.parse(local('index.json')))
console.log(JSON.stringify({ok:true,commit:pin.commit,count:index.length}))
