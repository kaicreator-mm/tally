import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {pairError} from './input.ts'
import pin from '../../../elements/r107/pin.json' with {type:'json'}
import catalog from '../../../elements/r107/catalog.json' with {type:'json'}

test('R10.7 snapshot hashes, unique descriptors and consumed entry points',()=>{
 for(const [path,hash] of Object.entries(pin.sha256)){
  const file=new URL('../../../elements/r107/'+path,import.meta.url)
  assert.equal(createHash('sha256').update(readFileSync(file,'utf8').replaceAll('\r\n','\n')).digest('hex'),hash,path)
 }
 const shared=readFileSync(new URL('../../../elements/r7/ui/index.mjs',import.meta.url),'utf8')
 assert.equal(createHash('sha256').update(shared.replaceAll('\r\n','\n')).digest('hex'),pin.projectionsSha256)
 const collection=readFileSync(new URL('../../../elements/r7/ui/collection.mjs',import.meta.url),'utf8')
 assert.equal(createHash('sha256').update(collection.replaceAll('\r\n','\n')).digest('hex'),pin.collectionSha256)
 assert.equal(pin.count,104)
 assert.equal(catalog.length,pin.count)
 assert.equal(new Set(catalog.map(x=>x.id)).size,pin.count)
 for(const id of ['ui.graph.layeredLayout','core.fields.validateSchema','ui.progress.mountProgress','ui.lifecycle.controlledMount','core.config.config','core.localization.localization','core.document.documentBlocks','core.kv.memoryStorage']){
  assert(catalog.some(x=>x.id===id))
 }
})
test('paired input surfaces the first invalid value and preserves long lists',()=>{
 assert.match(pairError('[[3,4],[5,false]]',false),/第 2 组的第 2 项/)
 assert.match(pairError('[[3]]',true),/Pair 1/)
 assert(pairError('[]',true))
 assert(pairError('invalid',false))
 assert.equal(pairError(JSON.stringify(Array(1100).fill([2,-1])),true),'')
})
